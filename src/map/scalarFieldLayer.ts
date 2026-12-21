import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  CustomTerrainRenderInput,
  Map as MapLibreMap,
} from 'maplibre-gl';
import { buildColormapLUT } from '../thermal/colormaps';
import { METRIC_METADATA } from '../thermal/constants';
import { latToMercatorY } from '../thermal/interpolate';
import type { ThermalGridOverlayInput } from './BasemapAdapter';

const VERTEX_SHADER_FLAT = `#version 300 es
precision highp float;
in vec2 a_uv;
uniform mat4 u_matrix;
uniform vec4 u_plane_merc; // [minMx, southMy, maxMx, northMy]
out vec2 v_world_merc;

void main() {
  float mx = mix(u_plane_merc.x, u_plane_merc.z, a_uv.x);
  float my = mix(u_plane_merc.y, u_plane_merc.w, a_uv.y);
  v_world_merc = vec2(mx, my);
  gl_Position = u_matrix * vec4(mx, my, 0.0, 1.0);
}
`;

const VERTEX_SHADER_TERRAIN = `#version 300 es
precision highp float;
in vec2 a_uv;
uniform vec4 u_tile_merc; // [tileWest, tileSouth, tileEast, tileNorth]
out vec2 v_world_merc;

void main() {
  vec2 clipPos = a_uv * 2.0 - 1.0;
  float mx = mix(u_tile_merc.x, u_tile_merc.z, a_uv.x);
  float my = mix(u_tile_merc.y, u_tile_merc.w, a_uv.y);
  v_world_merc = vec2(mx, my);
  gl_Position = vec4(clipPos, 0.0, 1.0);
}
`;

// Fast dual-texture compositing fragment shader:
// Uses pre-upsampled 64x64 monotone-clamped bicubic scalar textures with hardware bilinear sampling
// so each fragment executes only 1–2 texture reads instead of 16 cubic reads (~4× faster GPU).
const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_world_merc;

uniform sampler2D u_global_tex;
uniform sampler2D u_detail_tex;
uniform sampler2D u_lut_tex;
uniform vec4 u_global_merc; // [minMx, southMy, maxMx, northMy]
uniform vec4 u_detail_merc; // [westMx, southMy, eastMx, northMy]
uniform float u_has_global;
uniform float u_has_detail;
uniform float u_opacity;
uniform float u_show_hatch;
uniform float u_is_categorical;

out vec4 fragColor;

vec3 decodeTex(vec4 raw) {
  float val = (raw.r * 65280.0 + raw.g * 255.0) / 65535.0;
  return vec3(val, raw.b, raw.a);
}

void main() {
  float totalWeight = 0.0;
  float scalarVal = 0.0;
  float missProb = 0.0;
  float validity = 1.0; // blue channel: ~0.5 = flagged (outside valid domain / next to missing data)

  // 1. Sample seamless global thermal backdrop (hardware REPEAT wraps smoothly across antimeridian)
  if (u_has_global > 0.5) {
    float gSpanY = max(1e-7, u_global_merc.y - u_global_merc.w);
    float gv = (u_global_merc.y - v_world_merc.y) / gSpanY;
    float polarWeight = smoothstep(-0.12, 0.0, gv) * smoothstep(1.12, 1.0, gv);
    if (polarWeight > 0.005) {
      vec3 gSample = decodeTex(texture(u_global_tex, vec2(v_world_merc.x, clamp(gv, 0.0, 1.0))));
      if (gSample.y > 0.25) {
        scalarVal = gSample.x;
        missProb = gSample.z;
        validity = gSample.y;
        totalWeight = polarWeight;
      }
    }
  }

  // 2. Seamlessly blend regional/metro/city detail scalar field BEFORE LUT colorization
  if (u_has_detail > 0.5) {
    float dSpanX = max(1e-7, u_detail_merc.z - u_detail_merc.x);
    float dSpanY = max(1e-7, u_detail_merc.y - u_detail_merc.w);
    float du = (v_world_merc.x - u_detail_merc.x) / dSpanX;
    float dv = (u_detail_merc.y - v_world_merc.y) / dSpanY;

    // Support wrapped world copies (e.g., Pacific view showing +1 or -1 world shift)
    if (du < 0.0) du = (v_world_merc.x + 1.0 - u_detail_merc.x) / dSpanX;
    if (du > 1.0) du = (v_world_merc.x - 1.0 - u_detail_merc.x) / dSpanX;

    if (du >= 0.0 && du <= 1.0 && dv >= 0.0 && dv <= 1.0) {
      vec3 dSample = decodeTex(texture(u_detail_tex, vec2(du, dv)));
      if (dSample.y > 0.25) {
        float featherX = dSpanX < 0.95
          ? smoothstep(0.0, 0.14, du) * smoothstep(1.0, 0.86, du)
          : 1.0;
        float featherY = smoothstep(0.0, 0.14, dv) * smoothstep(1.0, 0.86, dv);
        float feather = featherX * featherY;

        if (totalWeight > 0.5) {
          scalarVal = mix(scalarVal, dSample.x, feather);
          missProb = mix(missProb, dSample.z, feather);
          validity = mix(validity, dSample.y, feather);
        } else {
          scalarVal = dSample.x;
          missProb = dSample.z;
          validity = dSample.y;
          totalWeight = feather;
        }
      }
    }
  }

  if (totalWeight < 0.01) {
    discard;
  }

  float lutCoord = clamp(scalarVal, 0.0, 1.0);
  if (u_is_categorical > 0.5) {
    lutCoord = (floor(lutCoord * 255.0) + 0.5) / 256.0;
  }
  vec4 color = texture(u_lut_tex, vec2(lutCoord, 0.5));
  vec3 finalRgb = color.rgb;

  // Cartographic uncertainty hatch when forecast miss probability exceeds 22%
  if (u_show_hatch > 0.5 && missProb > 0.22) {
    float strength = clamp((missProb - 0.22) / 0.55, 0.0, 1.0);
    float diag = fract((gl_FragCoord.x + gl_FragCoord.y) / 11.0);
    float lineMask = 1.0 - smoothstep(0.0, 0.22, abs(diag - 0.5));
    finalRgb = mix(finalRgb, vec3(0.98, 0.99, 1.0), lineMask * strength * 0.28);
  }

  // Validity hatch (always on): cross-hatched grey where the value is outside the formula's
  // valid domain or interpolated next to missing data
  if (validity < 0.75) {
    float d1 = fract((gl_FragCoord.x + gl_FragCoord.y) / 7.0);
    float d2 = fract((gl_FragCoord.x - gl_FragCoord.y) / 7.0);
    float cross = max(1.0 - smoothstep(0.0, 0.16, abs(d1 - 0.5)), 1.0 - smoothstep(0.0, 0.16, abs(d2 - 0.5)));
    finalRgb = mix(finalRgb, vec3(0.42, 0.45, 0.5), cross * 0.6);
  }

  float alpha = clamp(color.a * u_opacity * totalWeight, 0.0, 1.0);
  fragColor = vec4(finalRgb * alpha, alpha);
}
`;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Unable to create WebGL shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Unable to create WebGL program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) || 'Unknown program link error';
    gl.deleteProgram(prog);
    throw new Error(info);
  }
  return prog;
}

function toMapLibreMercatorY(latDeg: number): number {
  return 0.5 - latToMercatorY(latDeg) / (2 * Math.PI);
}

function toMapLibreMercatorX(lngDeg: number): number {
  return (lngDeg + 180) / 360;
}

function catmullRomClamped(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  const raw =
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  const lo = Math.min(p1, p2);
  const hi = Math.max(p1, p2);
  return Math.max(lo, Math.min(hi, raw));
}

/**
 * Performs a single CPU monotone-clamped bicubic upsample to 64x64 RGBA8 (16-bit packed scalar)
 * once per grid update so GPU rendering stays ultra-fast with zero ringing artifacts.
 */
/** Blue-channel validity codes: 0 = no data (discarded), 128 = flagged (hatched), 255 = valid */
const TEX_VALID = 255;
const TEX_FLAGGED = 128;

function packUpsampledGridToRGBA8(input: ThermalGridOverlayInput): {
  width: number;
  height: number;
  rgba: Uint8Array;
} {
  const { width: sw, height: sh, values, missProbabilityPct, flagged, metricId } = input;
  const [minVal, maxVal] = METRIC_METADATA[metricId].domain;
  const span = Math.max(1e-6, maxVal - minVal);

  const dw = 64;
  const dh = 64;
  const rgba = new Uint8Array(dw * dh * 4);

  const sampleVal = (ix: number, iy: number): number => {
    const cx = Math.max(0, Math.min(sw - 1, ix));
    const cy = Math.max(0, Math.min(sh - 1, iy));
    return values[cy * sw + cx]!;
  };

  const sampleFlag = (ix: number, iy: number): number => {
    if (!flagged) return 0;
    const cx = Math.max(0, Math.min(sw - 1, ix));
    const cy = Math.max(0, Math.min(sh - 1, iy));
    return flagged[cy * sw + cx] ? 1 : 0;
  };

  const sampleMiss = (ix: number, iy: number): number => {
    if (!missProbabilityPct) return 0;
    const cx = Math.max(0, Math.min(sw - 1, ix));
    const cy = Math.max(0, Math.min(sh - 1, iy));
    const m = missProbabilityPct[cy * sw + cx] ?? 0;
    return Number.isFinite(m) ? m : 0;
  };

  for (let py = 0; py < dh; py++) {
    // Texel centres: texel py covers [py, py+1]/dh of the grid span, sampled at its centre
    const v = (py + 0.5) / dh;
    const gy = v * (sh - 1);
    const y0 = Math.floor(gy);
    const fy = gy - y0;

    for (let px = 0; px < dw; px++) {
      const u = (px + 0.5) / dw;
      const gx = u * (sw - 1);
      const x0 = Math.floor(gx);
      const fx = gx - x0;

      const c00 = sampleVal(x0, y0);
      const c10 = sampleVal(x0 + 1, y0);
      const c01 = sampleVal(x0, y0 + 1);
      const c11 = sampleVal(x0 + 1, y0 + 1);
      const o = (py * dw + px) * 4;

      if (
        !Number.isFinite(c00) ||
        !Number.isFinite(c10) ||
        !Number.isFinite(c01) ||
        !Number.isFinite(c11)
      ) {
        const finite = [c00, c10, c01, c11].filter((n) => Number.isFinite(n));
        if (finite.length === 0) {
          rgba[o + 2] = 0;
          continue;
        }
        const avg = finite.reduce((a, b) => a + b, 0) / finite.length;
        const norm = Math.max(0, Math.min(1, (avg - minVal) / span));
        const q16 = Math.round(norm * 65535);
        rgba[o] = (q16 >> 8) & 0xff;
        rgba[o + 1] = q16 & 0xff;
        // Next to missing data: draw, but flagged (hatched) so the gap isn't hidden
        rgba[o + 2] = TEX_FLAGGED;
        rgba[o + 3] = 0;
        continue;
      }

      // Check surrounding stencil finiteness before monotone bicubic
      const s00 = sampleVal(x0 - 1, y0 - 1);
      const s10 = sampleVal(x0, y0 - 1);
      const s20 = sampleVal(x0 + 1, y0 - 1);
      const s30 = sampleVal(x0 + 2, y0 - 1);
      const s01 = sampleVal(x0 - 1, y0);
      const s31 = sampleVal(x0 + 2, y0);
      const s02 = sampleVal(x0 - 1, y0 + 1);
      const s32 = sampleVal(x0 + 2, y0 + 1);
      const s03 = sampleVal(x0 - 1, y0 + 2);
      const s13 = sampleVal(x0, y0 + 2);
      const s23 = sampleVal(x0 + 1, y0 + 2);
      const s33 = sampleVal(x0 + 2, y0 + 2);

      let val: number;
      if (
        Number.isFinite(s00) &&
        Number.isFinite(s30) &&
        Number.isFinite(s03) &&
        Number.isFinite(s33) &&
        Number.isFinite(s10) &&
        Number.isFinite(s20) &&
        Number.isFinite(s01) &&
        Number.isFinite(s31) &&
        Number.isFinite(s02) &&
        Number.isFinite(s32) &&
        Number.isFinite(s13) &&
        Number.isFinite(s23)
      ) {
        const r0 = catmullRomClamped(s00, s10, s20, s30, fx);
        const r1 = catmullRomClamped(s01, c00, c10, s31, fx);
        const r2 = catmullRomClamped(s02, c01, c11, s32, fx);
        const r3 = catmullRomClamped(s03, s13, s23, s33, fx);
        val = catmullRomClamped(r0, r1, r2, r3, fy);
      } else {
        val = (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy;
      }

      const norm = Math.max(0, Math.min(1, (val - minVal) / span));
      const q16 = Math.round(norm * 65535);
      rgba[o] = (q16 >> 8) & 0xff;
      rgba[o + 1] = q16 & 0xff;
      const flagFrac =
        (sampleFlag(x0, y0) * (1 - fx) + sampleFlag(x0 + 1, y0) * fx) * (1 - fy) +
        (sampleFlag(x0, y0 + 1) * (1 - fx) + sampleFlag(x0 + 1, y0 + 1) * fx) * fy;
      rgba[o + 2] = flagFrac >= 0.5 ? TEX_FLAGGED : TEX_VALID;

      const m00 = sampleMiss(x0, y0);
      const m10 = sampleMiss(x0 + 1, y0);
      const m01 = sampleMiss(x0, y0 + 1);
      const m11 = sampleMiss(x0 + 1, y0 + 1);
      const miss = (m00 * (1 - fx) + m10 * fx) * (1 - fy) + (m01 * (1 - fx) + m11 * fx) * fy;
      rgba[o + 3] = Math.max(0, Math.min(255, Math.round((miss / 100) * 255)));
    }
  }

  return { width: dw, height: dh, rgba };
}

interface CachedUniforms {
  matrix?: WebGLUniformLocation | null;
  planeMerc?: WebGLUniformLocation | null;
  tileMerc?: WebGLUniformLocation | null;
  globalTex: WebGLUniformLocation | null;
  detailTex: WebGLUniformLocation | null;
  lutTex: WebGLUniformLocation | null;
  globalMerc: WebGLUniformLocation | null;
  detailMerc: WebGLUniformLocation | null;
  hasGlobal: WebGLUniformLocation | null;
  hasDetail: WebGLUniformLocation | null;
  opacity: WebGLUniformLocation | null;
  showHatch: WebGLUniformLocation | null;
  isCategorical: WebGLUniformLocation | null;
}

export class ScalarFieldLayer implements CustomLayerInterface {
  readonly id = 'tarsier-scalar-field';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;
  terrainTileRevision = 1;

  private map: MapLibreMap | null = null;
  private gl: WebGL2RenderingContext | null = null;

  private flatProgram: WebGLProgram | null = null;
  private terrainProgram: WebGLProgram | null = null;
  private flatUniforms: CachedUniforms | null = null;
  private terrainUniforms: CachedUniforms | null = null;
  private flatVao: WebGLVertexArrayObject | null = null;
  private terrainVao: WebGLVertexArrayObject | null = null;
  private flatIndexCount = 0;
  private buffersToDelete: WebGLBuffer[] = [];

  private globalTexture: WebGLTexture | null = null;
  private detailTexture: WebGLTexture | null = null;
  private lutTexture: WebGLTexture | null = null;

  private pendingDetail: ThermalGridOverlayInput | null = null;
  private pendingGlobal: ThermalGridOverlayInput | null = null;
  private detailDirty = false;
  private globalDirty = false;
  private lutDirty = false;
  private lastLutKey = '';

  private detailMerc: [number, number, number, number] = [0, 1, 1, 0];
  private globalMerc: [number, number, number, number] = [0, 0.9, 1, 0.1];

  setOverlay(
    detail: ThermalGridOverlayInput | null,
    globalBackdrop?: ThermalGridOverlayInput | null
  ): void {
    this.pendingDetail = detail;
    this.detailDirty = true;
    if (globalBackdrop !== undefined) {
      this.pendingGlobal = globalBackdrop;
      this.globalDirty = true;
    }

    const activeMetaSource = detail ?? this.pendingGlobal;
    const lutKey = activeMetaSource
      ? `${activeMetaSource.metricId}:${activeMetaSource.colorMode}:${activeMetaSource.colorblindSafe ? 'cb' : 'std'}`
      : '';
    if (lutKey !== this.lastLutKey) {
      this.lutDirty = true;
      this.lastLutKey = lutKey;
    }

    if (detail) {
      const [west, south, east, north] = detail.bounds;
      this.detailMerc = [
        toMapLibreMercatorX(west),
        toMapLibreMercatorY(south),
        toMapLibreMercatorX(east),
        toMapLibreMercatorY(north),
      ];
    }
    if (this.pendingGlobal) {
      const [west, south, east, north] = this.pendingGlobal.bounds;
      this.globalMerc = [
        toMapLibreMercatorX(west),
        toMapLibreMercatorY(south),
        toMapLibreMercatorX(east),
        toMapLibreMercatorY(north),
      ];
    }

    this.terrainTileRevision++;
    this.map?.triggerRepaint();
  }

  private cacheUniforms(
    gl: WebGL2RenderingContext,
    prog: WebGLProgram,
    isFlat: boolean
  ): CachedUniforms {
    return {
      matrix: isFlat ? gl.getUniformLocation(prog, 'u_matrix') : null,
      planeMerc: isFlat ? gl.getUniformLocation(prog, 'u_plane_merc') : null,
      tileMerc: !isFlat ? gl.getUniformLocation(prog, 'u_tile_merc') : null,
      globalTex: gl.getUniformLocation(prog, 'u_global_tex'),
      detailTex: gl.getUniformLocation(prog, 'u_detail_tex'),
      lutTex: gl.getUniformLocation(prog, 'u_lut_tex'),
      globalMerc: gl.getUniformLocation(prog, 'u_global_merc'),
      detailMerc: gl.getUniformLocation(prog, 'u_detail_merc'),
      hasGlobal: gl.getUniformLocation(prog, 'u_has_global'),
      hasDetail: gl.getUniformLocation(prog, 'u_has_detail'),
      opacity: gl.getUniformLocation(prog, 'u_opacity'),
      showHatch: gl.getUniformLocation(prog, 'u_show_hatch'),
      isCategorical: gl.getUniformLocation(prog, 'u_is_categorical'),
    };
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    this.gl = gl;

    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
    const prevBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null;

    try {
      this.flatProgram = linkProgram(gl, VERTEX_SHADER_FLAT, FRAGMENT_SHADER);
      this.terrainProgram = linkProgram(gl, VERTEX_SHADER_TERRAIN, FRAGMENT_SHADER);
      this.flatUniforms = this.cacheUniforms(gl, this.flatProgram, true);
      this.terrainUniforms = this.cacheUniforms(gl, this.terrainProgram, false);
    } catch (err) {
      console.error('[Tarsier] ScalarFieldLayer shader init failed:', err);
      this.flatProgram = null;
      this.terrainProgram = null;
      return;
    }

    // Lightweight 12x12 subdivided mesh covering 3 world copies across antimeridian
    const segs = 12;
    const verts = new Float32Array((segs + 1) * (segs + 1) * 2);
    let vp = 0;
    for (let y = 0; y <= segs; y++) {
      const v = y / segs;
      for (let x = 0; x <= segs; x++) {
        verts[vp++] = x / segs;
        verts[vp++] = v;
      }
    }
    const indices = new Uint16Array(segs * segs * 6);
    let ip = 0;
    const stride = segs + 1;
    for (let y = 0; y < segs; y++) {
      for (let x = 0; x < segs; x++) {
        const i00 = y * stride + x;
        const i10 = i00 + 1;
        const i01 = i00 + stride;
        const i11 = i01 + 1;
        indices[ip++] = i00;
        indices[ip++] = i10;
        indices[ip++] = i11;
        indices[ip++] = i00;
        indices[ip++] = i11;
        indices[ip++] = i01;
      }
    }
    this.flatIndexCount = indices.length;

    const uvBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

    const idxBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

    this.flatVao = gl.createVertexArray();
    gl.bindVertexArray(this.flatVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    const flatAttrLoc = gl.getAttribLocation(this.flatProgram, 'a_uv');
    gl.enableVertexAttribArray(flatAttrLoc);
    gl.vertexAttribPointer(flatAttrLoc, 2, gl.FLOAT, false, 0, 0);

    const quadVerts = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
    const quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);

    this.terrainVao = gl.createVertexArray();
    gl.bindVertexArray(this.terrainVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    const terrainAttrLoc = gl.getAttribLocation(this.terrainProgram, 'a_uv');
    gl.enableVertexAttribArray(terrainAttrLoc);
    gl.vertexAttribPointer(terrainAttrLoc, 2, gl.FLOAT, false, 0, 0);

    this.buffersToDelete = [uvBuf, idxBuf, quadBuf];

    const makeLinearTex = (wrapS: number = gl.CLAMP_TO_EDGE) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return t;
    };

    this.globalTexture = makeLinearTex(gl.REPEAT);
    this.detailTexture = makeLinearTex();
    this.lutTexture = makeLinearTex();

    gl.bindVertexArray(prevVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, prevBuf);
    this.detailDirty = Boolean(this.pendingDetail);
    this.globalDirty = Boolean(this.pendingGlobal);
    this.lutDirty = Boolean(this.pendingDetail || this.pendingGlobal);
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    if (this.flatProgram) gl.deleteProgram(this.flatProgram);
    if (this.terrainProgram) gl.deleteProgram(this.terrainProgram);
    if (this.flatVao) gl.deleteVertexArray(this.flatVao);
    if (this.terrainVao) gl.deleteVertexArray(this.terrainVao);
    if (this.globalTexture) gl.deleteTexture(this.globalTexture);
    if (this.detailTexture) gl.deleteTexture(this.detailTexture);
    if (this.lutTexture) gl.deleteTexture(this.lutTexture);
    for (const buf of this.buffersToDelete) gl.deleteBuffer(buf);

    this.flatProgram = null;
    this.terrainProgram = null;
    this.flatUniforms = null;
    this.terrainUniforms = null;
    this.flatVao = null;
    this.terrainVao = null;
    this.globalTexture = null;
    this.detailTexture = null;
    this.lutTexture = null;
    this.buffersToDelete = [];
    this.gl = null;
    this.map = null;
  }

  private syncTextures(gl: WebGL2RenderingContext): void {
    if (!this.globalTexture || !this.detailTexture || !this.lutTexture) return;

    if (this.globalDirty && this.pendingGlobal) {
      const packed = packUpsampledGridToRGBA8(this.pendingGlobal);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.globalTexture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        packed.width,
        packed.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        packed.rgba
      );
      this.globalDirty = false;
    }

    if (this.detailDirty && this.pendingDetail) {
      const packed = packUpsampledGridToRGBA8(this.pendingDetail);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.detailTexture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        packed.width,
        packed.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        packed.rgba
      );
      this.detailDirty = false;
    }

    const active = this.pendingDetail ?? this.pendingGlobal;
    if (this.lutDirty && active) {
      const lut = buildColormapLUT(active.metricId, active.colorMode, active.colorblindSafe);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.lutTexture);
      const filter = active.colorMode === 'categorical' ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
      this.lutDirty = false;
    }
  }

  private bindSharedUniforms(gl: WebGL2RenderingContext, u: CachedUniforms): void {
    const active = this.pendingDetail ?? this.pendingGlobal;
    if (!active) return;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.globalTexture);
    gl.uniform1i(u.globalTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.detailTexture);
    gl.uniform1i(u.detailTex, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTexture);
    gl.uniform1i(u.lutTex, 2);

    gl.uniform4fv(u.globalMerc, this.globalMerc);
    gl.uniform4fv(u.detailMerc, this.detailMerc);
    gl.uniform1f(u.hasGlobal, this.pendingGlobal ? 1 : 0);
    gl.uniform1f(u.hasDetail, this.pendingDetail ? 1 : 0);
    gl.uniform1f(u.opacity, active.opacity);
    gl.uniform1f(u.showHatch, active.showUncertaintyHatch ? 1 : 0);
    gl.uniform1f(u.isCategorical, active.colorMode === 'categorical' ? 1 : 0);
  }

  render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    if ((!this.pendingDetail && !this.pendingGlobal) || !this.flatProgram || !this.flatVao || !this.flatUniforms) {
      return;
    }
    if (gl.isContextLost()) return;
    try {
      this.syncTextures(gl);

      const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
      const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
      const prevCull = gl.isEnabled(gl.CULL_FACE);
      const prevDepth = gl.isEnabled(gl.DEPTH_TEST);

      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DEPTH_TEST);

      gl.useProgram(this.flatProgram);
      const rawMatrix = options.defaultProjectionData?.mainMatrix ?? options.modelViewProjectionMatrix;
      const matrix = rawMatrix instanceof Float32Array ? rawMatrix : new Float32Array(rawMatrix);
      gl.uniformMatrix4fv(this.flatUniforms.matrix ?? null, false, matrix);

      // Span 3 continuous world copies horizontally and ±82° vertically when global backdrop is active
      const planeBounds: [number, number, number, number] = this.pendingGlobal
        ? [-1.0, toMapLibreMercatorY(-82), 2.0, toMapLibreMercatorY(82)]
        : this.detailMerc;
      gl.uniform4fv(this.flatUniforms.planeMerc ?? null, planeBounds);
      this.bindSharedUniforms(gl, this.flatUniforms);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(this.flatVao);
      gl.drawElements(gl.TRIANGLES, this.flatIndexCount, gl.UNSIGNED_SHORT, 0);

      gl.bindVertexArray(prevVao);
      gl.useProgram(prevProgram);
      gl.activeTexture(gl.TEXTURE0);
      if (prevCull) gl.enable(gl.CULL_FACE);
      if (prevDepth) gl.enable(gl.DEPTH_TEST);
    } catch (err) {
      console.warn('[Tarsier] ScalarFieldLayer render skipped:', err);
    }
  }

  renderToTerrainTile(gl: WebGL2RenderingContext, options: CustomTerrainRenderInput): void {
    if (
      (!this.pendingDetail && !this.pendingGlobal) ||
      !this.terrainProgram ||
      !this.terrainVao ||
      !this.terrainUniforms
    ) {
      return;
    }
    if (gl.isContextLost()) return;
    try {
      this.syncTextures(gl);

      const { x, y, z } = options.tileID.canonical;
      const n = Math.pow(2, z);
      const tileWest = x / n;
      const tileEast = (x + 1) / n;
      const tileNorth = y / n;
      const tileSouth = (y + 1) / n;

      if (!this.pendingGlobal) {
        const [mW, mS, mE, mN] = this.detailMerc;
        if (tileEast < mW || tileWest > mE || tileSouth < mN || tileNorth > mS) {
          return;
        }
      }

      const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
      const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
      const prevCull = gl.isEnabled(gl.CULL_FACE);
      const prevDepth = gl.isEnabled(gl.DEPTH_TEST);

      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DEPTH_TEST);

      gl.useProgram(this.terrainProgram);
      gl.uniform4f(
        this.terrainUniforms.tileMerc ?? null,
        tileWest,
        tileSouth,
        tileEast,
        tileNorth
      );
      this.bindSharedUniforms(gl, this.terrainUniforms);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(this.terrainVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindVertexArray(prevVao);
      gl.useProgram(prevProgram);
      gl.activeTexture(gl.TEXTURE0);
      if (prevCull) gl.enable(gl.CULL_FACE);
      if (prevDepth) gl.enable(gl.DEPTH_TEST);
    } catch (err) {
      console.warn('[Tarsier] ScalarFieldLayer terrain render skipped:', err);
    }
  }

  getGLContext(): WebGL2RenderingContext | null {
    return this.gl;
  }
}
