import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  CustomTerrainRenderInput,
  Map as MapLibreMap,
} from 'maplibre-gl';
import type { MapTheme, TreeCanopies } from './BasemapAdapter';
import {
  MERCATOR_M,
  minCrownPx,
  packTreeCell,
  preparedCells,
  TREE_FLOATS,
  TREES_FROM_ZOOM,
  TREES_FULL_ZOOM,
  type PreparedCell,
} from './treeCanopies';
import {
  FLAT_SHEET, OCTAGON, PAINT_GLSL, PAINT_UNIFORMS, REACH, setPaint, sunFrom, treePaint, TreeSheet, type Sun,
} from './treeSheets';

const VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_tree;  // x, y, radius (Mercator metres from the cell corner), tone
layout(location = 2) in vec4 a_more;  // zoom it appears at, random 0..1, height, crown shape
uniform mat4 u_matrix;                // cell metres to clip space
uniform float u_metres_per_px;
uniform float u_min_px;
uniform float u_zoom;
uniform float u_fade;
uniform vec3 u_sun;                   // towards the sun: east, south; and daylight 0..1
uniform float u_reach;                // shadow length for each metre of height
uniform bool u_shadow;
out vec2 v_uv;
out float v_tone;
out float v_alpha;
out float v_light;
out float v_fine;

void main() {
  float shown = smoothstep(a_more.x - 0.5, a_more.x + 0.05, u_zoom);
  v_alpha = shown * u_fade;
  if (v_alpha <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float real = a_tree.z / u_metres_per_px;
  float px = sqrt(real * real + u_min_px * u_min_px) * mix(0.55, 1.0, shown);
  float r = px * u_metres_per_px;
  v_tone = a_tree.w;
  v_fine = smoothstep(6.0, 17.0, px);
  if (u_shadow && v_fine < 0.15) {  // the shadow of a dab would only be dirt
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // Each tree is one of three drawings of its kind, turned its own way
  float turn = a_more.y * 6.2832;
  float variant = floor(fract(a_more.y * 97.0) * ${FLAT_SHEET.rows}.0);
  vec2 cell = vec2(a_more.w, variant);
  v_uv = (cell + 0.5 + a_corner * 0.5) / vec2(${FLAT_SHEET.columns}.0, ${FLAT_SHEET.rows}.0);
  float c = cos(turn);
  float n = sin(turn);
  vec2 at = vec2(a_corner.x * c - a_corner.y * n, a_corner.x * n + a_corner.y * c) * ${REACH};
  v_light = dot(at, u_sun.xy) * u_sun.z * 0.8;
  if (u_shadow) {
    // The crown's shade falls away from the sun and stretches as it sinks
    float fall = min(a_more.z * u_reach, r * 1.8) * u_sun.z;
    float along = dot(at, u_sun.xy);
    at += u_sun.xy * along * 0.35 * fall / r;
    at -= u_sun.xy * fall * 0.6 / r;
    at *= mix(0.72, 1.0, u_sun.z);
  }
  gl_Position = u_matrix * vec4(a_tree.xy + at * r, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_uv;
in float v_tone;
in float v_alpha;
in float v_light;
in float v_fine;
uniform sampler2D u_sheet;
uniform bool u_shadow;
uniform float u_opacity;
out vec4 color;
${PAINT_GLSL}
void main() {
  if (u_shadow) {
    float a = texture(u_sheet, v_uv, 2.6).b * v_alpha * u_opacity * v_fine * v_fine;
    color = vec4(vec3(0.13, 0.13, 0.17) * a, a);
    return;
  }
  color = paint(texture(u_sheet, v_uv, mix(0.3, -0.4, v_fine)).rgb, v_tone, v_light, v_fine) * v_alpha * u_opacity;
}
`;

const UNIFORMS = [
  'u_matrix', 'u_metres_per_px', 'u_min_px', 'u_zoom', 'u_fade', 'u_opacity', 'u_sun', 'u_reach', 'u_shadow', 'u_sheet',
  ...PAINT_UNIFORMS,
] as const;
type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

/** 3D trees rise between these zooms, where the 3D buildings begin */
export const SOLID_FROM_ZOOM = 14;
export const SOLID_FULL_ZOOM = 14.5;

/** How far the 3D trees have risen, 0..1 */
export function solidShare(zoom: number): number {
  return Math.max(0, Math.min(1, (zoom - SOLID_FROM_ZOOM) / (SOLID_FULL_ZOOM - SOLID_FROM_ZOOM)));
}

interface GpuCell {
  data: PreparedCell;
  vao: WebGLVertexArrayObject | null;
  buffer: WebGLBuffer | null;
}

export function linkProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(gl.getShaderInfoLog(shader) ?? 'shader failed');
    }
    return shader;
  };
  const program = gl.createProgram()!;
  const vs = compile(gl.VERTEX_SHADER, vertex);
  const fs = compile(gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'link failed');
  }
  return program;
}

/** Longest time spent preparing new ground within one frame */
const PREPARE_MS = 5;

/**
 * Tree crowns seen from above, one instanced draw per square of ground on screen. Sizes follow the
 * map, so nothing is recomputed while panning or zooming.
 */
export class TreeCanopyLayer implements CustomLayerInterface {
  readonly id = 'tarsier-green-trees';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;
  /** With 3D terrain on, the map redraws its ground tiles only when this changes. */
  terrainTileRevision = 1;

  private map: MapLibreMap | null = null;
  private program: WebGLProgram | null = null;
  private uniforms: Uniforms | null = null;
  private corners: WebGLBuffer | null = null;
  private trees: TreeCanopies | null = null;
  private cells: GpuCell[] = [];
  private stale: GpuCell[] = [];

  private sheet = new TreeSheet(FLAT_SHEET.file, () => this.redraw());
  private paint = treePaint('light');
  private sun: Sun = sunFrom(165, 55);
  private underSolid = false;

  /** Also redraws the ground tiles that carry the trees when 3D terrain is on. */
  private redraw(): void {
    this.terrainTileRevision++;
    this.map?.triggerRepaint();
  }

  setTheme(theme: MapTheme): void {
    this.paint = treePaint(theme);
    this.redraw();
  }

  setSun(sun: Sun): void {
    if (Object.keys(sun).every((k) => sun[k as keyof Sun] === this.sun[k as keyof Sun])) return;
    this.sun = sun;
    this.redraw();
  }

  /** While 3D trees stand on them, only the shadows of the flat crowns are left. */
  setUnderSolid(on: boolean): void {
    if (on === this.underSolid) return;
    this.underSolid = on;
    this.redraw();
  }

  setTrees(trees: TreeCanopies | null): void {
    if (trees === this.trees) return;
    this.trees = trees;
    this.stale.push(...this.cells);
    this.cells = trees ? preparedCells(trees).map((data) => ({ data, vao: null, buffer: null })) : [];
    this.redraw();
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    // The context may be new (style switch or restore): forget GPU objects, keep the prepared numbers
    for (const cell of this.cells) {
      cell.vao = null;
      cell.buffer = null;
    }
    this.stale = [];
    this.sheet.forget();
    try {
      const program = linkProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
      this.program = program;
      this.uniforms = Object.fromEntries(
        UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])
      ) as Uniforms;
      this.corners = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
      gl.bufferData(gl.ARRAY_BUFFER, OCTAGON, gl.STATIC_DRAW);
    } catch (err) {
      this.program = null;
      console.warn('[Tarsier] Tree layer unavailable:', err);
    }
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    for (const cell of [...this.cells, ...this.stale]) this.free(gl, cell);
    this.stale = [];
    gl.deleteBuffer(this.corners);
    gl.deleteProgram(this.program);
    this.sheet.forget(gl);
    this.corners = null;
    this.program = null;
    this.map = null;
  }

  private free(gl: WebGL2RenderingContext, cell: GpuCell): void {
    gl.deleteVertexArray(cell.vao);
    gl.deleteBuffer(cell.buffer);
    cell.vao = null;
    cell.buffer = null;
  }

  private upload(gl: WebGL2RenderingContext, cell: GpuCell): void {
    cell.vao = gl.createVertexArray();
    cell.buffer = gl.createBuffer();
    gl.bindVertexArray(cell.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, cell.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, cell.data.packed!, gl.STATIC_DRAW);
    const stride = TREE_FLOATS * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(2, 1);
  }

  /** `matrix` takes Mercator 0..1 to clip space; `view` is the visible part in the same units. */
  private draw(
    gl: WebGL2RenderingContext,
    matrix: ArrayLike<number>,
    view: { west: number; north: number; east: number; south: number }
  ): void {
    const { map, program, uniforms, trees } = this;
    if (!map || !program || !uniforms || !trees) return;
    const zoom = map.getZoom();
    if (zoom <= TREES_FROM_ZOOM) return;
    this.sheet.want();
    if (!this.sheet.ready) return;

    gl.activeTexture(gl.TEXTURE0);
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
    const prevCull = gl.isEnabled(gl.CULL_FACE);
    const prevDepth = gl.isEnabled(gl.DEPTH_TEST);
    for (const cell of this.stale) this.free(gl, cell);
    this.stale = [];

    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(program);
    gl.uniform1f(uniforms.u_metres_per_px, MERCATOR_M / (512 * 2 ** zoom));
    gl.uniform1f(uniforms.u_min_px, minCrownPx(zoom));
    gl.uniform1f(uniforms.u_zoom, zoom);
    gl.uniform1f(
      uniforms.u_fade,
      Math.min(1, (zoom - TREES_FROM_ZOOM) / (TREES_FULL_ZOOM - TREES_FROM_ZOOM))
    );
    const { sun } = this;
    const flatLength = Math.hypot(sun.x, sun.y) || 1;
    gl.uniform3f(uniforms.u_sun, sun.x / flatLength, sun.y / flatLength, sun.day);
    gl.uniform1f(uniforms.u_reach, sun.reach);
    gl.uniform1i(uniforms.u_sheet, 0);
    setPaint(gl, uniforms, this.paint);
    const solid = this.underSolid ? solidShare(zoom) : 0;

    const started = performance.now();
    let waiting = false;
    const ready: GpuCell[] = [];
    for (const cell of this.cells) {
      const { data } = cell;
      if (data.east < view.west || data.west > view.east || data.south < view.north || data.north > view.south) {
        continue;
      }
      if (!data.packed) {
        if (performance.now() - started > PREPARE_MS) {
          waiting = true;
          continue;
        }
        data.packed = packTreeCell(trees, data);
      }
      if (data.packed.length === 0) continue;
      if (!cell.vao) this.upload(gl, cell);
      ready.push(cell);
    }
    const prevTexture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    this.sheet.bind(gl);
    // All shadows first, so that none falls on a neighbouring crown
    for (const shadow of [true, false]) {
      const opacity = shadow ? this.paint.shadow * (0.45 + 0.55 * sun.day) : 1 - solid;
      if (opacity <= 0) continue;
      gl.uniform1i(uniforms.u_shadow, shadow ? 1 : 0);
      gl.uniform1f(uniforms.u_opacity, opacity);
      for (const { data, vao } of ready) {
        gl.uniformMatrix4fv(uniforms.u_matrix, false, cellMatrix(matrix, data.west, data.north));
        gl.bindVertexArray(vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, OCTAGON.length / 2, data.packed!.length / TREE_FLOATS);
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, prevTexture);

    gl.bindVertexArray(prevVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.useProgram(prevProgram);
    if (prevCull) gl.enable(gl.CULL_FACE);
    if (prevDepth) gl.enable(gl.DEPTH_TEST);
    if (waiting) {
      this.terrainTileRevision++;
      map.triggerRepaint();
    }
  }

  render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    if (!this.map || !this.trees || gl.isContextLost()) return;
    try {
      const b = this.map.getBounds();
      const x = (lng: number) => (lng + 180) / 360;
      const y = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
      this.draw(gl, options.defaultProjectionData.mainMatrix as ArrayLike<number>, {
        west: x(b.getWest()),
        east: x(b.getEast()),
        north: y(b.getNorth()),
        south: y(b.getSouth()),
      });
    } catch (err) {
      console.warn('[Tarsier] Tree layer render skipped:', err);
    }
  }

  /** With 3D terrain on, layers are drawn onto the ground tile by tile. */
  renderToTerrainTile(gl: WebGL2RenderingContext, options: CustomTerrainRenderInput): void {
    if (!this.trees || gl.isContextLost()) return;
    try {
      const { x, y, z } = options.tileID.canonical;
      const n = 2 ** z;
      // prettier-ignore
      const matrix = [
        2 * n, 0, 0, 0,
        0, -2 * n, 0, 0,
        0, 0, 1, 0,
        -2 * x - 1, 2 * y + 1, 0, 1,
      ];
      this.draw(gl, matrix, { west: x / n, east: (x + 1) / n, north: y / n, south: (y + 1) / n });
    } catch (err) {
      console.warn('[Tarsier] Tree layer terrain render skipped:', err);
    }
  }
}

/**
 * Matrix from metres inside one cell to clip space. The move to the cell happens here in double
 * precision: raw Mercator numbers are too coarse for the GPU when zoomed in and would jitter.
 */
export function cellMatrix(m: ArrayLike<number>, west: number, north: number): Float32Array {
  const s = 1 / MERCATOR_M;
  const out = new Float32Array(16);
  for (let r = 0; r < 4; r++) {
    out[r] = m[r]! * s;
    out[4 + r] = m[4 + r]! * s;
    out[8 + r] = m[8 + r]! * s;
    out[12 + r] = m[r]! * west + m[4 + r]! * north + m[12 + r]!;
  }
  return out;
}
