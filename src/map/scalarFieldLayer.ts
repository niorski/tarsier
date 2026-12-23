import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  CustomTerrainRenderInput,
  Map as MapLibreMap,
} from 'maplibre-gl';
import { buildColormapLUT } from '../thermal/colormaps';
import { scalarMetadata } from '../thermal/constants';
import { latToMercatorY } from '../thermal/interpolate';
import type { ThermalGridOverlayInput } from './BasemapAdapter';
import {
  FINE_EDGE_FADE_CELLS,
  buildOverlayMesh,
  isValidFineField,
  mercX,
  mercY,
  packFineField,
  samePackedInput,
  unionMercRect,
  type MercRect,
} from './fineField';

const VERTEX_SHADER_FLAT = `#version 300 es
precision highp float;
in vec2 a_pos;  // mercator x/y
in vec2 a_fuv;  // fine-field texture coordinate (exact at the fine corners)
uniform mat4 u_matrix;
out vec2 v_world_merc;
out vec2 v_fine_uv;

void main() {
  v_world_merc = a_pos;
  v_fine_uv = a_fuv;
  gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0);
}
`;

const VERTEX_SHADER_TERRAIN = `#version 300 es
precision highp float;
in vec2 a_uv;
uniform vec4 u_tile_merc; // [tileWest, tileSouth, tileEast, tileNorth]
uniform vec4 u_fine_map;  // fine uv at tile [south-west, north-east] corners: [u0, v0, u1, v1]
out vec2 v_world_merc;
out vec2 v_fine_uv;

void main() {
  vec2 clipPos = a_uv * 2.0 - 1.0;
  float mx = mix(u_tile_merc.x, u_tile_merc.z, a_uv.x);
  float my = mix(u_tile_merc.y, u_tile_merc.w, a_uv.y);
  v_world_merc = vec2(mx, my);
  v_fine_uv = mix(u_fine_map.xy, u_fine_map.zw, a_uv);
  gl_Position = vec4(clipPos, 0.0, 1.0);
}
`;

// Fast dual-texture compositing fragment shader:
// Uses pre-upsampled 64x64 monotone-clamped bicubic scalar textures with hardware bilinear sampling
// so each fragment executes only 1–2 texture reads instead of 16 cubic reads (~4× faster GPU).
const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_world_merc;
in vec2 v_fine_uv;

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
// Fine (~100 m) field, composited over the regional result in the same pass so the regional
// overlay can never show through or double the opacity where the fine field is opaque.
uniform sampler2D u_fine_tex;
uniform sampler2D u_fine_lut_tex;
uniform float u_has_fine;
uniform float u_fine_opacity;
uniform float u_fine_is_categorical;
uniform vec2 u_fine_size;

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

  vec4 regional = vec4(0.0);
  if (totalWeight >= 0.01) {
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
  regional = vec4(finalRgb * alpha, alpha);
  }

  vec4 result = regional;
  if (u_has_fine > 0.5 && v_fine_uv.x >= 0.0 && v_fine_uv.x <= 1.0 && v_fine_uv.y >= 0.0 && v_fine_uv.y <= 1.0) {
    vec4 t = texture(u_fine_tex, v_fine_uv);
    // coverage ramps 1 -> 0 between a data cell and a NaN cell: transparent, no colour bleed
    float coverage = smoothstep(0.3, 0.7, t.b);
    vec2 cells = min(v_fine_uv, 1.0 - v_fine_uv) * u_fine_size;
    float edge = smoothstep(0.0, ${FINE_EDGE_FADE_CELLS.toFixed(1)}, min(cells.x, cells.y));
    float w = coverage * edge;
    if (w > 0.002) {
      float q = (t.r * 65280.0 + t.g * 255.0) / 65535.0;
      float c = clamp(q, 0.0, 1.0);
      if (u_fine_is_categorical > 0.5) {
        c = (floor(c * 255.0) + 0.5) / 256.0;
      }
      vec4 fc = texture(u_fine_lut_tex, vec2(c, 0.5));
      vec3 frgb = fc.rgb;
      if (t.a > 0.5) {
        float d1 = fract((gl_FragCoord.x + gl_FragCoord.y) / 7.0);
        float d2 = fract((gl_FragCoord.x - gl_FragCoord.y) / 7.0);
        float crossLines = max(1.0 - smoothstep(0.0, 0.16, abs(d1 - 0.5)), 1.0 - smoothstep(0.0, 0.16, abs(d2 - 0.5)));
        frgb = mix(frgb, vec3(0.42, 0.45, 0.5), crossLines * 0.6);
      }
      float fa = clamp(fc.a * u_fine_opacity, 0.0, 1.0);
      // premultiplied mix: fine alone where w = 1, regional where w = 0
      result = mix(regional, vec4(frgb * fa, fa), w);
    }
  }

  if (result.a < 0.004) {
    discard;
  }
  fragColor = result;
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
  const [minVal, maxVal] = scalarMetadata(metricId).domain;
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
  tileMerc?: WebGLUniformLocation | null;
  fineMap?: WebGLUniformLocation | null;
  globalTex: WebGLUniformLocation | null;
  detailTex: WebGLUniformLocation | null;
  lutTex: WebGLUniformLocation | null;
  fineTex: WebGLUniformLocation | null;
  fineLutTex: WebGLUniformLocation | null;
  globalMerc: WebGLUniformLocation | null;
  detailMerc: WebGLUniformLocation | null;
  hasGlobal: WebGLUniformLocation | null;
  hasDetail: WebGLUniformLocation | null;
  opacity: WebGLUniformLocation | null;
  showHatch: WebGLUniformLocation | null;
  isCategorical: WebGLUniformLocation | null;
  hasFine: WebGLUniformLocation | null;
  fineOpacity: WebGLUniformLocation | null;
  fineIsCategorical: WebGLUniformLocation | null;
  fineSize: WebGLUniformLocation | null;
}

/** Counters for the fine field texture (used by tests and the perf harness). */
export interface FineLayerStats {
  packs: number;
  uploads: number;
  textureCreates: number;
  lastPackMs: number;
  lastUploadMs: number;
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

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
  private meshVbo: WebGLBuffer | null = null;
  private meshIbo: WebGLBuffer | null = null;
  private meshIndexCount = 0;
  private meshKey = '';
  private buffersToDelete: WebGLBuffer[] = [];

  private globalTexture: WebGLTexture | null = null;
  private detailTexture: WebGLTexture | null = null;
  private lutTexture: WebGLTexture | null = null;
  private fineTexture: WebGLTexture | null = null;
  private fineLutTexture: WebGLTexture | null = null;

  private pendingDetail: ThermalGridOverlayInput | null = null;
  private pendingGlobal: ThermalGridOverlayInput | null = null;
  private pendingFine: ThermalGridOverlayInput | null = null;
  private detailDirty = false;
  private globalDirty = false;
  private lutDirty = false;
  private lastLutKey = '';

  private fineBuf: Uint8Array | null = null;
  private finePackDirty = false;
  private fineUploadDirty = false;
  private fineLutDirty = false;
  private lastFineLutKey = '';
  private fineAlloc: { w: number; h: number } | null = null;
  private fineMerc: MercRect = [0, 1, 1, 0];
  private fineStats: FineLayerStats = {
    packs: 0,
    uploads: 0,
    textureCreates: 0,
    lastPackMs: 0,
    lastUploadMs: 0,
  };

  private detailMerc: [number, number, number, number] = [0, 1, 1, 0];
  private globalMerc: [number, number, number, number] = [0, 0.9, 1, 0.1];

  getFineStats(): FineLayerStats {
    return { ...this.fineStats };
  }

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

  /**
   * High-resolution field. Texture is repacked and uploaded only when the values/flags array or the
   * metric changes; colour mode, opacity and colour-blind changes only touch the LUT / uniforms.
   */
  setFineOverlay(input: ThermalGridOverlayInput | null): void {
    if (!isValidFineField(input)) {
      this.pendingFine = null;
      this.finePackDirty = false;
      this.fineUploadDirty = false;
      this.lastFineLutKey = '';
    } else {
      if (!samePackedInput(this.pendingFine, input)) {
        this.finePackDirty = true;
      }
      this.pendingFine = input;
      const lutKey = `${input.metricId}:${input.colorMode}:${input.colorblindSafe ? 'cb' : 'std'}`;
      if (lutKey !== this.lastFineLutKey) {
        this.fineLutDirty = true;
        this.lastFineLutKey = lutKey;
      }
      const [west, south, east, north] = input.bounds;
      this.fineMerc = [mercX(west), mercY(south), mercX(east), mercY(north)];
    }
    this.terrainTileRevision++;
    this.map?.triggerRepaint();
  }

  private hasAnything(): boolean {
    return Boolean(this.pendingDetail || this.pendingGlobal || this.pendingFine);
  }

  /** Mercator rectangle the flat pass draws: world strip with a global backdrop, else regional ∪ fine. */
  private computePlane(): MercRect | null {
    if (this.pendingGlobal) return [-1.0, toMapLibreMercatorY(-82), 2.0, toMapLibreMercatorY(82)];
    let plane: MercRect | null = this.pendingDetail ? [...this.detailMerc] : null;
    if (this.pendingFine) plane = plane ? unionMercRect(plane, this.fineMerc) : [...this.fineMerc];
    return plane;
  }

  private cacheUniforms(
    gl: WebGL2RenderingContext,
    prog: WebGLProgram,
    isFlat: boolean
  ): CachedUniforms {
    const loc = (n: string) => gl.getUniformLocation(prog, n);
    return {
      matrix: isFlat ? loc('u_matrix') : null,
      tileMerc: !isFlat ? loc('u_tile_merc') : null,
      fineMap: !isFlat ? loc('u_fine_map') : null,
      globalTex: loc('u_global_tex'),
      detailTex: loc('u_detail_tex'),
      lutTex: loc('u_lut_tex'),
      fineTex: loc('u_fine_tex'),
      fineLutTex: loc('u_fine_lut_tex'),
      globalMerc: loc('u_global_merc'),
      detailMerc: loc('u_detail_merc'),
      hasGlobal: loc('u_has_global'),
      hasDetail: loc('u_has_detail'),
      opacity: loc('u_opacity'),
      showHatch: loc('u_show_hatch'),
      isCategorical: loc('u_is_categorical'),
      hasFine: loc('u_has_fine'),
      fineOpacity: loc('u_fine_opacity'),
      fineIsCategorical: loc('u_fine_is_categorical'),
      fineSize: loc('u_fine_size'),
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

    // Flat plane mesh: rebuilt (tiny) whenever the plane or fine bounds change, see ensureMesh()
    this.meshVbo = gl.createBuffer()!;
    this.meshIbo = gl.createBuffer()!;
    this.meshKey = '';
    this.meshIndexCount = 0;

    this.flatVao = gl.createVertexArray();
    gl.bindVertexArray(this.flatVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshVbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.meshIbo);
    const posLoc = gl.getAttribLocation(this.flatProgram, 'a_pos');
    const fuvLoc = gl.getAttribLocation(this.flatProgram, 'a_fuv');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(fuvLoc);
    gl.vertexAttribPointer(fuvLoc, 2, gl.FLOAT, false, 16, 8);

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

    this.buffersToDelete = [this.meshVbo, this.meshIbo, quadBuf];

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
    this.fineTexture = makeLinearTex();
    this.fineLutTexture = makeLinearTex();
    this.fineStats.textureCreates++;
    this.fineAlloc = null;

    gl.bindVertexArray(prevVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, prevBuf);
    this.detailDirty = Boolean(this.pendingDetail);
    this.globalDirty = Boolean(this.pendingGlobal);
    this.lutDirty = Boolean(this.pendingDetail || this.pendingGlobal);
    // Replay after a style switch / context restore: re-upload the retained packed buffer
    if (this.pendingFine) {
      if (this.fineBuf) this.fineUploadDirty = true;
      else this.finePackDirty = true;
      this.fineLutDirty = true;
    }
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    if (this.flatProgram) gl.deleteProgram(this.flatProgram);
    if (this.terrainProgram) gl.deleteProgram(this.terrainProgram);
    if (this.flatVao) gl.deleteVertexArray(this.flatVao);
    if (this.terrainVao) gl.deleteVertexArray(this.terrainVao);
    if (this.globalTexture) gl.deleteTexture(this.globalTexture);
    if (this.detailTexture) gl.deleteTexture(this.detailTexture);
    if (this.lutTexture) gl.deleteTexture(this.lutTexture);
    if (this.fineTexture) gl.deleteTexture(this.fineTexture);
    if (this.fineLutTexture) gl.deleteTexture(this.fineLutTexture);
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
    this.fineTexture = null;
    this.fineLutTexture = null;
    this.fineAlloc = null;
    this.meshVbo = null;
    this.meshIbo = null;
    this.buffersToDelete = [];
    this.gl = null;
    this.map = null;
  }

  private ensureMesh(gl: WebGL2RenderingContext): void {
    const plane = this.computePlane();
    if (!plane || !this.flatVao || !this.meshVbo || !this.meshIbo) return;
    const fine = this.pendingFine ? this.fineMerc : null;
    const key = `${plane.join(',')}|${fine ? fine.join(',') : ''}`;
    if (key === this.meshKey) return;
    const mesh = buildOverlayMesh(plane, fine);
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
    gl.bindVertexArray(this.flatVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshVbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.meshIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(prevVao);
    this.meshIndexCount = mesh.indices.length;
    this.meshKey = key;
  }

  private syncFine(gl: WebGL2RenderingContext): void {
    if (!this.fineTexture || !this.fineLutTexture) return;
    const fine = this.pendingFine;

    if (!fine) {
      // Release the texel memory when the fine field is switched off
      if (this.fineAlloc) {
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, this.fineTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        this.fineAlloc = null;
      }
      this.fineBuf = null;
      return;
    }

    if (this.finePackDirty) {
      const t0 = now();
      this.fineBuf = packFineField(fine, this.fineBuf);
      this.fineStats.lastPackMs = now() - t0;
      this.fineStats.packs++;
      this.finePackDirty = false;
      this.fineUploadDirty = true;
    }

    if (this.fineUploadDirty && this.fineBuf) {
      const t0 = now();
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.fineTexture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
      const a = this.fineAlloc;
      if (a && a.w === fine.width && a.h === fine.height) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, fine.width, fine.height, gl.RGBA, gl.UNSIGNED_BYTE, this.fineBuf);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fine.width, fine.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.fineBuf);
        this.fineAlloc = { w: fine.width, h: fine.height };
      }
      this.fineStats.lastUploadMs = now() - t0;
      this.fineStats.uploads++;
      this.fineUploadDirty = false;
    }

    if (this.fineLutDirty) {
      const lut = buildColormapLUT(fine.metricId, fine.colorMode, fine.colorblindSafe);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, this.fineLutTexture);
      const filter = fine.colorMode === 'categorical' ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
      this.fineLutDirty = false;
    }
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

    this.syncFine(gl);
  }

  private bindSharedUniforms(gl: WebGL2RenderingContext, u: CachedUniforms): void {
    const active = this.pendingDetail ?? this.pendingGlobal;
    const fine = this.pendingFine;
    if (!active && !fine) return;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.globalTexture);
    gl.uniform1i(u.globalTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.detailTexture);
    gl.uniform1i(u.detailTex, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTexture);
    gl.uniform1i(u.lutTex, 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.fineTexture);
    gl.uniform1i(u.fineTex, 3);

    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.fineLutTexture);
    gl.uniform1i(u.fineLutTex, 4);

    gl.uniform4fv(u.globalMerc, this.globalMerc);
    gl.uniform4fv(u.detailMerc, this.detailMerc);
    gl.uniform1f(u.hasGlobal, this.pendingGlobal ? 1 : 0);
    gl.uniform1f(u.hasDetail, this.pendingDetail ? 1 : 0);
    gl.uniform1f(u.opacity, active?.opacity ?? 0);
    gl.uniform1f(u.showHatch, active?.showUncertaintyHatch ? 1 : 0);
    gl.uniform1f(u.isCategorical, active?.colorMode === 'categorical' ? 1 : 0);

    gl.uniform1f(u.hasFine, fine && this.fineAlloc ? 1 : 0);
    gl.uniform1f(u.fineOpacity, fine?.opacity ?? 0);
    gl.uniform1f(u.fineIsCategorical, fine?.colorMode === 'categorical' ? 1 : 0);
    gl.uniform2f(u.fineSize, fine?.width ?? 1, fine?.height ?? 1);
  }

  render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    if (!this.hasAnything() || !this.flatProgram || !this.flatVao || !this.flatUniforms) {
      return;
    }
    if (gl.isContextLost()) return;
    try {
      this.syncTextures(gl);
      this.ensureMesh(gl);
      if (this.meshIndexCount === 0) return;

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
      this.bindSharedUniforms(gl, this.flatUniforms);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(this.flatVao);
      gl.drawElements(gl.TRIANGLES, this.meshIndexCount, gl.UNSIGNED_SHORT, 0);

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
      !this.hasAnything() ||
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
        const overlaps = (r: readonly number[]): boolean =>
          !(tileEast < r[0]! || tileWest > r[2]! || tileSouth < r[3]! || tileNorth > r[1]!);
        const hitsDetail = Boolean(this.pendingDetail) && overlaps(this.detailMerc);
        const hitsFine = Boolean(this.pendingFine) && overlaps(this.fineMerc);
        if (!hitsDetail && !hitsFine) return;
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
      // Fine texture coordinates at the tile corners, computed in float64 here
      const [fW, fS, fE, fN] = this.fineMerc;
      gl.uniform4f(
        this.terrainUniforms.fineMap ?? null,
        (tileWest - fW) / (fE - fW),
        (fS - tileSouth) / (fS - fN),
        (tileEast - fW) / (fE - fW),
        (fS - tileNorth) / (fS - fN)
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
