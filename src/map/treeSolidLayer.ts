import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import type { TreeCanopies } from './BasemapAdapter';
import { MERCATOR_M, minCrownPx, packTreeCell, preparedCells, TREE_FLOATS, type PreparedCell } from './treeCanopies';
import { cellMatrix, linkProgram, solidShare, TREE_OPACITY } from './treeCanopyLayer';

/** Points around and rings up a crown. Fourteen points give a palm its seven fronds. */
const AROUND = 14;
const RINGS = 6;

const VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_point; // unit sphere, or trunk (z 0..1) when w is 1
layout(location = 1) in vec4 a_tree;  // x, y, radius (Mercator metres from the cell corner), tone
layout(location = 2) in vec4 a_more;  // zoom it appears at, random 0..1, height, crown shape
layout(location = 3) in float a_ground; // height of the ground
uniform mat4 u_matrix;
uniform float u_metres_per_px;
uniform float u_min_px;
uniform float u_zoom;
uniform float u_rise;
out float v_tone;
out float v_trunk;
out float v_light;
out float v_up;

void main() {
  float shown = smoothstep(a_more.x - 0.5, a_more.x + 0.05, u_zoom) * u_rise;
  if (shown <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float shape = a_more.w;
  float real = a_tree.z / u_metres_per_px;
  float px = sqrt(real * real + u_min_px * u_min_px);
  float r = px * u_metres_per_px * mix(0.6, 1.0, shown);
  float tall = a_more.z * min(px / real, 1.5) * shown;
  tall = max(tall, r * 0.9 * shown);

  vec3 p = a_point.xyz;
  float a = atan(p.y, p.x);
  float turn = a_more.y * 6.2832;
  float base = 0.28;                        // where the crown starts, as a share of the height
  if (shape < 0.5) {                        // round, gently uneven
    p.xy *= 1.0 + 0.07 * cos(3.0 * a + turn);
  } else if (shape < 1.5) {                 // broad and flat like an umbrella
    base = 0.5;
    p.xy *= 1.08 + 0.09 * cos(5.0 * a + turn);
    p.z = p.z > 0.0 ? p.z * 0.9 : p.z * 0.55;
  } else if (shape < 2.5) {                 // slender
    base = 0.16;
    p.xy *= vec2(0.82, 0.7) * (1.0 - 0.22 * p.z);
  } else if (shape < 3.5) {                 // a low clump
    base = 0.04;
    float lump = 0.16 * cos(3.0 * a + turn) + 0.1 * cos(4.0 * p.z + 2.0 * a);
    p *= 1.0 + lump;
  }
  float crown = tall * (1.0 - base) * 0.5;  // half the crown's height
  float z = tall * base + crown * (1.0 + p.z);
  vec2 flat_xy = p.xy * r;
  vec3 facing = normalize(vec3(a_point.xy, a_point.z + 0.15));
  if (shape > 3.5) {                        // palm: seven drooping fronds on a long trunk
    base = 0.86;
    float frond = mod(floor(a / 6.2832 * 14.0 + 14.5), 2.0);
    float reach = length(a_point.xy) * mix(0.3, 1.2, frond);
    flat_xy = normalize(a_point.xy + 1e-5) * reach * r;
    z = tall * (0.97 - 0.3 * reach * reach + 0.05 * a_point.z);
    facing = vec3(0.0, 0.0, 0.7);
  }
  if (a_point.w > 0.5) {
    float thick = max(0.09 * r, 0.7 * u_metres_per_px);
    flat_xy = a_point.xy * thick;
    z = a_point.z * tall * (base + 0.1);
    facing = vec3(a_point.xy, 0.2);
  }
  float c = cos(turn);
  float n = sin(turn);
  vec2 turned = vec2(flat_xy.x * c - flat_xy.y * n, flat_xy.x * n + flat_xy.y * c);
  vec2 out_xy = vec2(facing.x * c - facing.y * n, facing.x * n + facing.y * c);
  v_light = dot(vec3(out_xy, facing.z), vec3(-0.42, -0.5, 0.75));
  v_up = clamp(z / max(tall, 1e-3), 0.0, 1.0);
  v_tone = a_tree.w;
  v_trunk = a_point.w;
  gl_Position = u_matrix * vec4(a_tree.xy + turned, a_ground + z, 1.0);
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in float v_tone;
in float v_trunk;
in float v_light;
in float v_up;
uniform float u_opacity;
out vec4 color;

const vec3 DEEP = vec3(0.106, 0.357, 0.220);
const vec3 MIDDLE = vec3(0.239, 0.561, 0.298);
const vec3 FRESH = vec3(0.698, 0.855, 0.463);
const vec3 TRUNK = vec3(0.42, 0.36, 0.28);

void main() {
  // The same ombre as the flat trees, fresher towards the top and the light
  float t = clamp(0.62 * v_tone + 0.26 * v_up + 0.24 * v_light, 0.0, 1.0);
  vec3 green = t < 0.5 ? mix(DEEP, MIDDLE, t * 2.0) : mix(MIDDLE, FRESH, t * 2.0 - 1.0);
  vec3 c = mix(green, TRUNK, step(0.5, v_trunk));
  color = vec4(c * u_opacity, u_opacity);
}
`;

const UNIFORMS = ['u_matrix', 'u_metres_per_px', 'u_min_px', 'u_zoom', 'u_rise', 'u_opacity'] as const;
type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

/** One crown and one trunk: unit shapes the shader bends into each tree. */
export function treeMesh(): { points: Float32Array; triangles: Uint16Array } {
  const points: number[] = [];
  const triangles: number[] = [];
  const band = (start: number, around: number, rings: number) => {
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < around; i++) {
        const a = start + j * around + i;
        const b = start + j * around + ((i + 1) % around);
        triangles.push(a, b, a + around, b, b + around, a + around);
      }
    }
  };
  for (let j = 0; j <= RINGS; j++) {
    const up = -Math.PI / 2 + (Math.PI * j) / RINGS;
    for (let i = 0; i < AROUND; i++) {
      const a = (2 * Math.PI * i) / AROUND;
      points.push(Math.cos(up) * Math.cos(a), Math.cos(up) * Math.sin(a), Math.sin(up), 0);
    }
  }
  band(0, AROUND, RINGS);
  const trunk = points.length / 4;
  for (const z of [0, 1]) {
    for (let i = 0; i < 5; i++) {
      const a = (2 * Math.PI * i) / 5;
      points.push(Math.cos(a), Math.sin(a), z, 1);
    }
  }
  band(trunk, 5, 1);
  return { points: Float32Array.from(points), triangles: Uint16Array.from(triangles) };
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
 * The same trees standing up, shown together with the 3D buildings. Positions, heights and crown
 * widths come from the data; the shapes are only a representation.
 */
export class TreeSolidLayer implements CustomLayerInterface {
  readonly id = 'tarsier-green-trees-3d';
  readonly type = 'custom' as const;
  /** Shares its depth with the 3D buildings, so each hides what stands behind it. */
  readonly renderingMode = '3d' as const;

  private map: MapLibreMap | null = null;
  private program: WebGLProgram | null = null;
  private uniforms: Uniforms | null = null;
  private points: WebGLBuffer | null = null;
  private triangles: WebGLBuffer | null = null;
  private triangleCount = 0;
  private trees: TreeCanopies | null = null;
  private cells: GpuCell[] = [];
  private stale: GpuCell[] = [];
  private groundVersion = 0;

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
    map.on('terrain', this.groundChanged);
    map.on('moveend', this.groundChanged);
    map.on('sourcedata', this.terrainLoaded);
    try {
      const program = linkProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
      this.program = program;
      this.uniforms = Object.fromEntries(
        UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])
      ) as Uniforms;
      const mesh = treeMesh();
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
      gl.bindVertexArray(null);
      this.points = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.points);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.points, gl.STATIC_DRAW);
      this.triangles = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.triangles);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.triangles, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
      gl.bindVertexArray(vao);
      this.triangleCount = mesh.triangles.length;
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
    gl.deleteBuffer(this.points);
    gl.deleteBuffer(this.triangles);
    gl.deleteProgram(this.program);
    this.points = null;
    this.triangles = null;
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
    gl.bindBuffer(gl.ARRAY_BUFFER, this.points);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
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
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.triangles);
  }

  render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    const { map, program, uniforms, trees } = this;
    if (!map || !program || !uniforms || !trees || gl.isContextLost()) return;
    const zoom = map.getZoom();
    const rise = solidShare(zoom);
    if (rise <= 0) return;
    try {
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
      gl.uniform1f(uniforms.u_opacity, TREE_OPACITY);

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

      // Depth first, colour second: each pixel gets one see-through layer, however trees overlap
      for (const colour of [false, true]) {
        gl.colorMask(colour, colour, colour, colour);
        for (const cell of ready) {
          gl.uniformMatrix4fv(uniforms.u_matrix, false, cellMatrix(matrix, cell.data.west, cell.data.north));
          gl.bindVertexArray(cell.vao);
          gl.drawElementsInstanced(
            gl.TRIANGLES,
            this.triangleCount,
            gl.UNSIGNED_SHORT,
            0,
            cell.data.packed!.length / TREE_FLOATS
          );
        }
      }

      gl.colorMask(true, true, true, true);
      gl.bindVertexArray(prevVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.useProgram(prevProgram);
      if (prevCull) gl.enable(gl.CULL_FACE);
      if (waiting) map.triggerRepaint();
    } catch (err) {
      gl.colorMask(true, true, true, true);
      console.warn('[Tarsier] 3D tree layer render skipped:', err);
    }
  }
}
