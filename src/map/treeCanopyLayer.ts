import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  CustomTerrainRenderInput,
  Map as MapLibreMap,
} from 'maplibre-gl';
import type { TreeCanopies } from './BasemapAdapter';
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
uniform vec2 u_up;                    // cos and sin of the map's bearing
out vec2 v_p;
out float v_px;
out float v_tone;
out float v_alpha;
flat out float v_random;
flat out float v_shape;

void main() {
  float shown = smoothstep(a_more.x - 0.5, a_more.x + 0.05, u_zoom);
  v_alpha = shown * u_fade;
  if (v_alpha <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float real = a_tree.z / u_metres_per_px;
  float px = sqrt(real * real + u_min_px * u_min_px) * mix(0.55, 1.0, shown);
  v_px = px;
  v_tone = a_tree.w;
  v_random = a_more.y;
  v_shape = a_more.w;
  float grow = 1.3 + 1.0 / px;
  v_p = a_corner * grow;
  // Keep the light at the top of the screen when the map is turned
  vec2 turned = vec2(v_p.x * u_up.x - v_p.y * u_up.y, v_p.x * u_up.y + v_p.y * u_up.x);
  gl_Position = u_matrix * vec4(a_tree.xy + turned * px * u_metres_per_px, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_p;
in float v_px;
in float v_tone;
in float v_alpha;
uniform float u_opacity;
flat in float v_random;
flat in float v_shape;
out vec4 color;

const vec3 DEEP = vec3(0.106, 0.357, 0.220);
const vec3 MIDDLE = vec3(0.239, 0.561, 0.298);
const vec3 FRESH = vec3(0.698, 0.855, 0.463);

void main() {
  // Distance outside the crown's edge, in crown radii
  float turn = v_random * 6.2832;
  float c = cos(turn);
  float n = sin(turn);
  vec2 q = vec2(v_p.x * c - v_p.y * n, v_p.x * n + v_p.y * c);
  float dist = length(q);
  float a = atan(q.y, q.x);
  float outside;
  if (v_shape < 0.5) {                      // round, gently uneven
    outside = dist - (1.0 + 0.06 * cos(3.0 * a) + 0.04 * cos(5.0 * a + turn));
  } else if (v_shape < 1.5) {               // broad, with a scalloped rim
    outside = dist - (1.0 + 0.13 * abs(cos(3.5 * a)) - 0.05);
  } else if (v_shape < 2.5) {               // slender, seen as an oval
    outside = (length(q / vec2(1.08, 0.72)) - 1.0) * 0.8;
  } else if (v_shape < 3.5) {               // a clump of three
    outside = min(min(length(q - vec2(-0.36, 0.2)) - 0.66, length(q - vec2(0.42, 0.26)) - 0.56),
                  length(q - vec2(0.04, -0.42)) - 0.6);
  } else {                                  // palm: seven fronds
    outside = (dist - mix(0.42, 1.2, pow(abs(cos(3.5 * a)), 1.6))) * 0.6;
  }
  float cover = smoothstep(0.9, -0.9, outside * v_px);
  // One smooth ombre across the crown, fresher towards the light
  float t = clamp(0.06 + 0.88 * v_tone + 0.17 * dot(v_p, vec2(-0.5, -0.86)), 0.0, 1.0);
  vec3 green = t < 0.5 ? mix(DEEP, MIDDLE, t * 2.0) : mix(MIDDLE, FRESH, t * 2.0 - 1.0);
  float alpha = cover * v_alpha * u_opacity;
  color = vec4(green * alpha, alpha);
}
`;

const UNIFORMS = ['u_matrix', 'u_metres_per_px', 'u_min_px', 'u_zoom', 'u_fade', 'u_up', 'u_opacity'] as const;
type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

/** See-through, so the heat colour still shows under the trees */
export const TREE_OPACITY = 0.7;
/** What is left of the flat crowns under the 3D trees: a soft shadow */
const SHADOW_OPACITY = 0.28;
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

  private underSolid = false;

  /** While 3D trees stand on them, the flat crowns fade to a shadow. */
  setUnderSolid(on: boolean): void {
    if (on === this.underSolid) return;
    this.underSolid = on;
    this.terrainTileRevision++;
    this.map?.triggerRepaint();
  }

  setTrees(trees: TreeCanopies | null): void {
    if (trees === this.trees) return;
    this.trees = trees;
    this.stale.push(...this.cells);
    this.cells = trees ? preparedCells(trees).map((data) => ({ data, vao: null, buffer: null })) : [];
    this.terrainTileRevision++;
    this.map?.triggerRepaint();
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    // The context may be new (style switch or restore): forget GPU objects, keep the prepared numbers
    for (const cell of this.cells) {
      cell.vao = null;
      cell.buffer = null;
    }
    this.stale = [];
    try {
      const program = linkProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
      this.program = program;
      this.uniforms = Object.fromEntries(
        UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])
      ) as Uniforms;
      this.corners = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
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
    const solid = this.underSolid ? solidShare(zoom) : 0;
    gl.uniform1f(uniforms.u_opacity, TREE_OPACITY + (SHADOW_OPACITY - TREE_OPACITY) * solid);
    const bearing = (map.getBearing() * Math.PI) / 180;
    gl.uniform2f(uniforms.u_up, Math.cos(bearing), Math.sin(bearing));

    const started = performance.now();
    let waiting = false;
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
      gl.uniformMatrix4fv(uniforms.u_matrix, false, cellMatrix(matrix, data.west, data.north));
      gl.bindVertexArray(cell.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, data.packed.length / TREE_FLOATS);
    }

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
