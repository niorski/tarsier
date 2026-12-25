import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import type { MapTheme, TreeCanopies } from './BasemapAdapter';
import { MERCATOR_M, minCrownPx, packTreeCell, preparedCells, TREE_FLOATS, type PreparedCell } from './treeCanopies';
import { cellMatrix, linkProgram, solidShare } from './treeCanopyLayer';
import {
  MODEL_HEIGHT, PAINT_GLSL, PAINT_UNIFORMS, REACH, setPaint, STANDING_SHEET, sunFrom, TILTS, treePaint, TreeSheet, type Sun,
} from './treeSheets';

const VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;  // across and up the drawing, 0..1
layout(location = 1) in vec4 a_tree;  // x, y, radius (Mercator metres from the cell corner), tone
layout(location = 2) in vec4 a_more;  // zoom it appears at, random 0..1, height, crown shape
layout(location = 3) in float a_ground; // height of the ground
uniform mat4 u_matrix;
uniform vec3 u_eye;                   // the eye, in the metres of the cell
uniform float u_metres_per_px;
uniform float u_min_px;
uniform float u_zoom;
uniform float u_rise;
uniform float u_view_px;              // the eye is this many pixels from the middle of the screen
uniform float u_cell_px;              // width of one drawing on the sheet
uniform vec4 u_sun;                   // towards the sun: east, south, up; and daylight 0..1
out vec2 v_at;
flat out vec4 v_cells;                // columns of the two directions (x, y), rows of the two tilts (z, w)
flat out vec2 v_shift;                // extra columns for the two tilts
flat out vec2 v_mix;                  // share of the second direction, share of the second tilt
flat out vec3 v_sun;                  // the sun as seen from the eye: right, up, towards
flat out vec2 v_crown;                // middle and half height of the crown in the drawing
out float v_tone;
flat out float v_fine;
flat out float v_lod;

const float HEIGHTS[5] = float[5](${MODEL_HEIGHT.map((h) => h.toFixed(1)).join(', ')});
const float TILTS[4] = float[4](${TILTS.map((t) => t.toFixed(1)).join(', ')});

// Without the empty margins: half width by shape, then lowest and highest by tilt
const float HALF_WIDTHS[5] = float[5](1.13, 1.16, 1.13, 1.2, 1.24);
const float LOWEST[4] = float[4](0.06, 0.14, 0.12, 0.06);
const float HIGHEST[4] = float[4](0.93, 0.92, 0.94, 1.0);

void main() {
  float shown = smoothstep(a_more.x - 0.5, a_more.x + 0.05, u_zoom) * u_rise;
  if (shown <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  int shape = int(a_more.w + 0.5);
  float real = a_tree.z / u_metres_per_px;
  float px = sqrt(real * real + u_min_px * u_min_px);
  float r = px * u_metres_per_px * mix(0.6, 1.0, shown);
  float tall = max(a_more.z * min(px / real, 1.5), r * 0.9) * shown;

  // Where the eye is, seen from this tree
  vec3 foot = vec3(a_tree.xy, a_ground);
  vec3 eye = u_eye - foot - vec3(0.0, 0.0, 0.6 * tall);
  float flat_eye = max(length(eye.xy), 1e-3);
  vec2 away = -eye.xy / flat_eye;
  float e = clamp(atan(eye.z, flat_eye), 0.05, 1.5);
  vec3 right = vec3(-away.y, away.x, 0.0);
  vec3 up = vec3(away * sin(e), cos(e));

  // The two nearest directions and tilts; the change-over is short, so drawings rarely overlap
  float turn = fract((atan(away.x, -away.y)) / 6.2832 + a_more.y) * ${STANDING_SHEET.directions}.0;
  float d0 = floor(turn);
  v_mix.x = smoothstep(0.42, 0.58, turn - d0);
  float deg = degrees(e);
  int t0 = deg < TILTS[1] ? 0 : deg < TILTS[2] ? 1 : 2;
  v_mix.y = smoothstep(0.38, 0.62, (deg - TILTS[t0]) / (TILTS[t0 + 1] - TILTS[t0]));
  float line = float(shape * ${TILTS.length} + t0);
  v_cells = vec4(d0, mod(d0 + 1.0, ${STANDING_SHEET.directions}.0), floor(line / 2.0), floor((line + 1.0) / 2.0));
  v_shift = ${STANDING_SHEET.directions}.0 * vec2(mod(line, 2.0), mod(line + 1.0, 2.0));

  // The same edges as frame() in scripts/trees/paint.py, stretched to the height of this tree
  float h = HEIGHTS[shape];
  float low = -${REACH} * sin(e) - 0.06;
  float high = h * cos(e) + ${(REACH - 0.1).toFixed(2)} * sin(e) + 0.1;
  float k = clamp(tall / r, 0.6 * h, 1.7 * h) / h;
  float stretch = mix(1.0, k, cos(e));
  vec2 part = vec2(
    0.5 + (a_corner.x - 0.5) * HALF_WIDTHS[shape] / ${REACH},
    mix(min(LOWEST[t0], LOWEST[t0 + 1]), max(HIGHEST[t0], HIGHEST[t0 + 1]), a_corner.y)
  );
  float y = mix(low, high, part.y);
  float x = (part.x * 2.0 - 1.0) * ${REACH};
  vec3 at = foot + r * (right * x + up * y * stretch);

  v_at = part;
  v_tone = a_tree.w;
  v_fine = smoothstep(6.0, 17.0, px);
  v_crown = vec2((h * 0.62 * cos(e) - low) / (high - low), (0.38 * h * cos(e) + sin(e)) / (high - low));
  v_sun = vec3(dot(u_sun.xyz, right), dot(u_sun.xyz, up), dot(u_sun.xyz, normalize(eye))) * u_sun.w;
  gl_Position = u_matrix * vec4(at, 1.0);
  // Which size of the sheet fits the size on the screen, a little sharper than exact
  float wide = 2.0 * ${REACH} * r / length(eye) * u_view_px;
  v_lod = max(0.0, log2(u_cell_px / max(wide, 1.0)) - 0.4);
  // One depth for the whole tree, that of its middle: a flat drawing must not cut into the ground
  vec4 middle = u_matrix * vec4(foot + vec3(0.0, 0.0, 0.5 * tall), 1.0);
  gl_Position.z = middle.z / middle.w * gl_Position.w;
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_at;
in float v_tone;
flat in float v_fine;
flat in float v_lod;
flat in vec4 v_cells;
flat in vec2 v_shift;
flat in vec2 v_mix;
flat in vec3 v_sun;
flat in vec2 v_crown;
uniform sampler2D u_sheet;
uniform bool u_solid_only;
out vec4 color;
${PAINT_GLSL}
vec3 drawing(float column, float row) {
  vec2 at = vec2(v_at.x, 1.0 - v_at.y);
  vec2 size = vec2(${STANDING_SHEET.columns}.0, ${STANDING_SHEET.rows}.0);
  return textureLod(u_sheet, (vec2(column, row) + at) / size, v_lod).rgb;
}

vec3 turned(float shift, float row) {
  vec3 s = drawing(v_cells.x + shift, row);
  return v_mix.x > 0.0 ? mix(s, drawing(v_cells.y + shift, row), v_mix.x) : s;
}

void main() {
  // Most trees need one drawing only; the rest are on their way from one to the next
  vec3 s = v_mix.y < 1.0 ? turned(v_shift.x, v_cells.z) : turned(v_shift.y, v_cells.w);
  if (v_mix.y > 0.0 && v_mix.y < 1.0) s = mix(s, turned(v_shift.y, v_cells.w), v_mix.y);
  if (u_solid_only) {
    if (max(s.b, s.r) < 0.55) discard;
    color = vec4(0.0);
    return;
  }
  // Light on a rounded crown
  vec2 q = vec2((v_at.x - 0.5) * 2.0 * ${REACH}, (v_at.y - v_crown.x) / v_crown.y);
  vec3 facing = vec3(q, sqrt(max(0.0, 1.0 - dot(q, q))));
  color = paint(s, v_tone, dot(facing, v_sun) * 1.1 - 0.35 * length(v_sun), v_fine);
}
`;

const UNIFORMS = [
  'u_matrix', 'u_eye', 'u_metres_per_px', 'u_min_px', 'u_zoom', 'u_rise', 'u_view_px', 'u_cell_px', 'u_sun', 'u_sheet', 'u_solid_only',
  ...PAINT_UNIFORMS,
] as const;
type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

/** Where the eye is: the one point that the matrix sends to the middle of the screen at no distance. */
export function eyePosition(m: ArrayLike<number>): [number, number, number] {
  const row = (r: number) => [m[r]!, m[4 + r]!, m[8 + r]!, m[12 + r]!] as const;
  const [a, b, c] = [row(0), row(1), row(3)];
  const det = (i: number, j: number, k: number) =>
    a[i]! * (b[j]! * c[k]! - b[k]! * c[j]!) - a[j]! * (b[i]! * c[k]! - b[k]! * c[i]!) + a[k]! * (b[i]! * c[j]! - b[j]! * c[i]!);
  const d = det(0, 1, 2);
  return [-det(3, 1, 2) / d, -det(0, 3, 2) / d, -det(0, 1, 3) / d];
}

interface GpuCell {
  data: PreparedCell;
  vao: WebGLVertexArrayObject | null;
  buffer: WebGLBuffer | null;
  groundBuffer: WebGLBuffer | null;
  ground: Float32Array | null;
  /** The groundVersion these heights were read at */
  groundRead: number;
}

const PREPARE_MS = 5;

/**
 * The same trees standing up, shown together with the 3D buildings. Each is a drawing that faces the
 * eye, chosen for the side and height it is seen from. Positions, heights and crown widths come from
 * the data; the shapes are only a representation.
 */
export class TreeSolidLayer implements CustomLayerInterface {
  readonly id = 'tarsier-green-trees-3d';
  readonly type = 'custom' as const;
  /** Shares its depth with the 3D buildings, so each hides what stands behind it. */
  readonly renderingMode = '3d' as const;

  private map: MapLibreMap | null = null;
  private program: WebGLProgram | null = null;
  private uniforms: Uniforms | null = null;
  private corners: WebGLBuffer | null = null;
  private sheet = new TreeSheet(STANDING_SHEET.file, () => {
    this.map?.triggerRepaint();
    this.onDrawingsReady();
  });
  private paint = treePaint('light');
  private sun: Sun = sunFrom(165, 55);
  private trees: TreeCanopies | null = null;
  private cells: GpuCell[] = [];
  private stale: GpuCell[] = [];
  private groundVersion = 0;

  /** `onDrawingsReady`: the flat trees may now give way to the standing ones. */
  constructor(private readonly onDrawingsReady: () => void = () => undefined) {}

  get ready(): boolean {
    return this.sheet.ready;
  }

  setTheme(theme: MapTheme): void {
    this.paint = treePaint(theme);
    this.map?.triggerRepaint();
  }

  setSun(sun: Sun): void {
    this.sun = sun;
    this.map?.triggerRepaint();
  }

  setTrees(trees: TreeCanopies | null): void {
    if (trees === this.trees) return;
    this.trees = trees;
    this.stale.push(...this.cells);
    this.cells = (trees ? preparedCells(trees) : []).map((data) => ({
      data,
      vao: null,
      buffer: null,
      groundBuffer: null,
      ground: null,
      groundRead: -1,
    }));
    this.map?.triggerRepaint();
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    for (const cell of this.cells) Object.assign(cell, { vao: null, buffer: null, groundBuffer: null, ground: null, groundRead: -1 });
    this.stale = [];
    this.sheet.forget();
    map.on('terrain', this.groundChanged);
    map.on('moveend', this.groundChanged);
    map.on('sourcedata', this.terrainLoaded);
    try {
      const program = linkProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
      this.program = program;
      this.uniforms = Object.fromEntries(
        UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])
      ) as Uniforms;
      this.corners = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    } catch (err) {
      this.program = null;
      console.warn('[Tarsier] 3D tree layer unavailable:', err);
    }
  }

  onRemove(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    map.off('terrain', this.groundChanged);
    map.off('moveend', this.groundChanged);
    map.off('sourcedata', this.terrainLoaded);
    for (const cell of [...this.cells, ...this.stale]) this.free(gl, cell);
    this.stale = [];
    gl.deleteBuffer(this.corners);
    this.sheet.forget(gl);
    gl.deleteProgram(this.program);
    this.corners = null;
    this.program = null;
    this.map = null;
  }

  private free(gl: WebGL2RenderingContext, cell: GpuCell): void {
    gl.deleteVertexArray(cell.vao);
    gl.deleteBuffer(cell.buffer);
    gl.deleteBuffer(cell.groundBuffer);
    cell.vao = null;
    cell.buffer = null;
    cell.groundBuffer = null;
  }

  /** Ground height under each tree, in the units of the cell; true when it moved visibly. */
  private measureGround(cell: GpuCell): boolean {
    const { map } = this;
    const packed = cell.data.packed;
    if (!map || !packed) return false;
    const n = packed.length / TREE_FLOATS;
    const next = new Float32Array(n);
    if (map.getTerrain()) {
      for (let k = 0; k < n; k++) {
        const x = cell.data.west + packed[k * TREE_FLOATS]! / MERCATOR_M;
        const y = cell.data.north + packed[k * TREE_FLOATS + 1]! / MERCATOR_M;
        const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
        next[k] = (map.queryTerrainElevation([x * 360 - 180, lat]) ?? 0) / Math.cos((lat * Math.PI) / 180);
      }
    }
    const before = cell.ground;
    const moved = !before || before.length !== n || next.some((v, k) => Math.abs(v - before[k]!) > 0.5);
    if (moved) cell.ground = next;
    return moved;
  }

  /** Terrain was switched, more of it loaded, or the view now uses a finer or coarser version. */
  private groundChanged = (): void => {
    this.groundVersion++;
    this.map?.triggerRepaint();
  };

  private terrainLoaded = (e: { sourceId?: string }): void => {
    if (this.map?.getTerrain()?.source === e.sourceId) this.groundChanged();
  };

  private upload(gl: WebGL2RenderingContext, cell: GpuCell): void {
    cell.vao = gl.createVertexArray();
    cell.buffer = gl.createBuffer();
    cell.groundBuffer = gl.createBuffer();
    gl.bindVertexArray(cell.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, cell.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, cell.data.packed!, gl.STATIC_DRAW);
    const stride = TREE_FLOATS * 4;
    for (const [at, offset] of [[1, 0], [2, 16]] as const) {
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, 4, gl.FLOAT, false, stride, offset);
      gl.vertexAttribDivisor(at, 1);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, cell.groundBuffer);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(3, 1);
  }

  render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    const { map, program, uniforms, trees } = this;
    if (!map || !program || !uniforms || !trees || gl.isContextLost()) return;
    const zoom = map.getZoom();
    const rise = solidShare(zoom);
    if (rise <= 0) return;
    this.sheet.want();
    if (!this.sheet.ready) return;
    try {
      gl.activeTexture(gl.TEXTURE0);
      const prevTexture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
      const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
      const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
      const prevCull = gl.isEnabled(gl.CULL_FACE);
      for (const cell of this.stale) this.free(gl, cell);
      this.stale = [];

      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(program);
      gl.uniform1f(uniforms.u_metres_per_px, MERCATOR_M / (512 * 2 ** zoom));
      gl.uniform1f(uniforms.u_min_px, minCrownPx(zoom));
      gl.uniform1f(uniforms.u_zoom, zoom);
      gl.uniform1f(uniforms.u_rise, rise);
      gl.uniform4f(uniforms.u_sun, this.sun.x, this.sun.y, this.sun.z, this.sun.day);
      gl.uniform1i(uniforms.u_sheet, 0);
      setPaint(gl, uniforms, this.paint);
      gl.uniform1f(uniforms.u_cell_px, this.sheet.cellPx(STANDING_SHEET.columns));
      const halfView = (map.getVerticalFieldOfView() * Math.PI) / 360;
      gl.uniform1f(uniforms.u_view_px, gl.drawingBufferHeight / 2 / Math.tan(halfView));

      const b = map.getBounds();
      const mx = (lng: number) => (lng + 180) / 360;
      const my = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
      const [west, east, north, south] = [mx(b.getWest()), mx(b.getEast()), my(b.getNorth()), my(b.getSouth())];
      const matrix = options.defaultProjectionData.mainMatrix as ArrayLike<number>;
      const started = performance.now();
      let waiting = false;
      const ready: GpuCell[] = [];
      for (const cell of this.cells) {
        const { data } = cell;
        if (data.east < west || data.west > east || data.south < north || data.north > south) continue;
        if (!data.packed || !cell.vao) {
          if (performance.now() - started > PREPARE_MS) {
            waiting = true;
            continue;
          }
          data.packed ??= packTreeCell(trees, data);
          if (data.packed.length === 0) continue;
          this.upload(gl, cell);
        }
        if (cell.groundRead !== this.groundVersion) {
          if (cell.ground && performance.now() - started > PREPARE_MS) {
            waiting = true; // keep the old heights for one more frame
          } else {
            if (this.measureGround(cell)) {
              gl.bindBuffer(gl.ARRAY_BUFFER, cell.groundBuffer);
              gl.bufferData(gl.ARRAY_BUFFER, cell.ground, gl.DYNAMIC_DRAW);
            }
            cell.groundRead = this.groundVersion;
          }
        }
        ready.push(cell);
      }

      this.sheet.bind(gl);
      // Solid parts settle the depth first; the colour pass then keeps soft edges and open gaps
      for (const colour of [false, true]) {
        gl.colorMask(colour, colour, colour, colour);
        gl.depthMask(!colour);
        gl.uniform1i(uniforms.u_solid_only, colour ? 0 : 1);
        for (const cell of ready) {
          const m = cellMatrix(matrix, cell.data.west, cell.data.north);
          gl.uniformMatrix4fv(uniforms.u_matrix, false, m);
          gl.uniform3fv(uniforms.u_eye, eyePosition(m));
          gl.bindVertexArray(cell.vao);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, cell.data.packed!.length / TREE_FLOATS);
        }
      }

      gl.bindTexture(gl.TEXTURE_2D, prevTexture);
      gl.depthMask(true);
      gl.colorMask(true, true, true, true);
      gl.bindVertexArray(prevVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.useProgram(prevProgram);
      if (prevCull) gl.enable(gl.CULL_FACE);
      if (waiting) map.triggerRepaint();
    } catch (err) {
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
      console.warn('[Tarsier] 3D tree layer render skipped:', err);
    }
  }
}
