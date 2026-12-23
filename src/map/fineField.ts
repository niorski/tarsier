/**
 * Pure helpers for the ~100 m "fine" heat field (no DOM, no WebGL, no map SDK).
 *
 * Grid convention (docs/07-metro-manila-heatmap.md):
 *  - bounds are outer cell EDGES, values sit at cell CENTRES (a texture samples this natively)
 *  - row 0 = south, rows are uniform in Mercator Y, row-major
 *  - NaN = no data
 *
 * Texture layout (RGBA8, one texel per cell, uploaded at the grid's own resolution):
 *  R,G = 16-bit normalised value (decoded in the shader; linear filtering of R and G separately is
 *        exact because the decode is a linear function)
 *  B   = coverage, 255 where there is data, 0 where NaN (filtered linearly: gives a soft, bleed-free edge)
 *  A   = 255 where the value is flagged (outside the formula's valid domain), else 0
 * NaN texels carry the average of their finite neighbours in R,G so that linear filtering never
 * drags colours toward black at the edge of a hole.
 */
import { LUT_SIZE } from '../thermal/colormaps';
import { scalarMetadata } from '../thermal/constants';
import { latToMercatorY } from '../thermal/interpolate';
import type { ScalarId } from '../thermal/types';

/** Outer edge of the grid fades out over this many cells. */
export const FINE_EDGE_FADE_CELLS = 4;

export interface FineFieldSource {
  bounds: [number, number, number, number];
  width: number;
  height: number;
  values: Float32Array;
  flagged: Uint8Array | null;
  metricId: ScalarId;
}

export function isValidFineField(input: FineFieldSource | null | undefined): input is FineFieldSource {
  if (!input) return false;
  const { width, height, values, bounds } = input;
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= 2 &&
    height >= 2 &&
    values.length >= width * height &&
    bounds[2] > bounds[0] &&
    bounds[3] > bounds[1]
  );
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Opacity multiplier of cell (col,row) caused by the outer-edge fade (0..1). */
export function fineEdgeFade(col: number, row: number, width: number, height: number): number {
  const d = Math.min(col + 0.5, width - col - 0.5, row + 0.5, height - row - 0.5);
  return smoothstep(0, FINE_EDGE_FADE_CELLS, d);
}

/** Pack the field into `out` (RGBA8, width*height*4). Reuses `out` when its size matches. */
export function packFineField(input: FineFieldSource, out?: Uint8Array | null): Uint8Array {
  const { width: w, height: h, values, flagged, metricId } = input;
  const n = w * h;
  const buf = out && out.length === n * 4 ? out : new Uint8Array(n * 4);
  const [minVal, maxVal] = scalarMetadata(metricId).domain;
  const scale = 65535 / Math.max(1e-6, maxVal - minVal);

  for (let y = 0; y < h; y++) {
    const rowBase = y * w;
    for (let x = 0; x < w; x++) {
      const i = rowBase + x;
      const o = i * 4;
      const v = values[i]!;
      if (Number.isFinite(v)) {
        let q = Math.round((v - minVal) * scale);
        q = q < 0 ? 0 : q > 65535 ? 65535 : q;
        buf[o] = q >> 8;
        buf[o + 1] = q & 255;
        buf[o + 2] = 255;
        buf[o + 3] = flagged && flagged[i] ? 255 : 0;
        continue;
      }
      // No data: transparent, but colour the texel like its neighbours so filtering cannot bleed.
      let sum = 0;
      let count = 0;
      const y0 = y > 0 ? y - 1 : y;
      const y1 = y < h - 1 ? y + 1 : y;
      const x0 = x > 0 ? x - 1 : x;
      const x1 = x < w - 1 ? x + 1 : x;
      for (let yy = y0; yy <= y1; yy++) {
        for (let xx = x0; xx <= x1; xx++) {
          if (xx === x && yy === y) continue;
          const nv = values[yy * w + xx]!;
          if (Number.isFinite(nv)) {
            sum += nv;
            count++;
          }
        }
      }
      if (count > 0) {
        let q = Math.round((sum / count - minVal) * scale);
        q = q < 0 ? 0 : q > 65535 ? 65535 : q;
        buf[o] = q >> 8;
        buf[o + 1] = q & 255;
      } else {
        buf[o] = 0;
        buf[o + 1] = 0;
      }
      buf[o + 2] = 0;
      buf[o + 3] = 0;
    }
  }
  return buf;
}

/**
 * Colourised RGBA (straight alpha) at the grid's own resolution, for the 2D canvas fallback.
 * Image rows run top to bottom, so grid row 0 (south) is written to the LAST image row.
 * Edge fade and NaN transparency are baked into alpha; flagged cells are tinted grey.
 * `lut` is the RGBA table from buildColormapLUT.
 */
export function fineFieldToRGBA(
  input: FineFieldSource,
  lut: Uint8Array,
  out: Uint8ClampedArray
): void {
  const { width: w, height: h, values, flagged, metricId } = input;
  const [minVal, maxVal] = scalarMetadata(metricId).domain;
  const span = Math.max(1e-6, maxVal - minVal);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = ((h - 1 - y) * w + x) * 4;
      const v = values[i]!;
      if (!Number.isFinite(v)) {
        out[o] = 0;
        out[o + 1] = 0;
        out[o + 2] = 0;
        out[o + 3] = 0;
        continue;
      }
      const norm = Math.max(0, Math.min(1, (v - minVal) / span));
      const li = Math.round(norm * (LUT_SIZE - 1)) * 4;
      let r = lut[li]!;
      let g = lut[li + 1]!;
      let b = lut[li + 2]!;
      if (flagged && flagged[i]) {
        r = r * 0.4 + 107 * 0.6;
        g = g * 0.4 + 115 * 0.6;
        b = b * 0.4 + 128 * 0.6;
      }
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = Math.round(lut[li + 3]! * fineEdgeFade(x, y, w, h));
    }
  }
}

/** MapLibre mercator coordinates (0..1, y grows southward). */
export function mercX(lngDeg: number): number {
  return (lngDeg + 180) / 360;
}
export function mercY(latDeg: number): number {
  return 0.5 - latToMercatorY(latDeg) / (2 * Math.PI);
}

/**
 * Texture coordinate of a lng/lat inside the fine grid. u from west, v from SOUTH (row 0),
 * both 0..1 across the outer cell edges. Rows are uniform in Mercator Y, so v is linear in it.
 */
export function fineTextureUv(
  bounds: [number, number, number, number],
  lng: number,
  lat: number
): [number, number] {
  const [west, south, east, north] = bounds;
  const u = (lng - west) / (east - west);
  const ys = mercY(south);
  const yn = mercY(north);
  const v = (ys - mercY(lat)) / (ys - yn);
  return [u, v];
}

/** Fractional cell index (col,row) of a lng/lat; cell centres are at integer + 0.5. */
export function fineCellAt(
  input: Pick<FineFieldSource, 'bounds' | 'width' | 'height'>,
  lng: number,
  lat: number
): { col: number; row: number } | null {
  const [u, v] = fineTextureUv(input.bounds, lng, lat);
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return null;
  return { col: Math.floor(u * input.width), row: Math.floor(v * input.height) };
}

export type MercRect = [number, number, number, number]; // [west, south(y), east, north(y)]

export function unionMercRect(a: MercRect, b: MercRect): MercRect {
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2]), Math.min(a[3], b[3])];
}

export interface OverlayMesh {
  /** Interleaved per vertex: mercX, mercY, fineU, fineV */
  vertices: Float32Array;
  indices: Uint16Array;
}

/**
 * Plane mesh covering `plane` (mercator rect). When `fine` is given its edges are mesh lines, so the
 * fine texture coordinate at the fine corners is exactly 0/1 and no float32 precision is lost
 * interpolating across a world-sized quad. Fine texture coordinates outside 0..1 are discarded
 * by the shader.
 */
export function buildOverlayMesh(plane: MercRect, fine: MercRect | null, maxSegFraction = 1 / 12): OverlayMesh {
  const [pW, pS, pE, pN] = plane;
  const spanX = pE - pW;
  const spanY = pN - pS; // negative: north has the smaller mercator y

  const breaks = (fineA: number | null, fineB: number | null, p0: number, span: number): number[] => {
    const t = new Set<number>([0, 1]);
    for (const f of [fineA, fineB]) {
      if (f === null) continue;
      const frac = (f - p0) / span;
      if (frac > 0 && frac < 1) t.add(frac);
    }
    const sorted = [...t].sort((a, b) => a - b);
    const out: number[] = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i]!;
      const b = sorted[i + 1]!;
      const pieces = Math.max(1, Math.ceil((b - a) / maxSegFraction));
      for (let k = 0; k < pieces; k++) out.push(a + ((b - a) * k) / pieces);
    }
    out.push(1);
    return out;
  };

  const xs = breaks(fine ? fine[0] : null, fine ? fine[2] : null, pW, spanX);
  const ys = breaks(fine ? fine[1] : null, fine ? fine[3] : null, pS, spanY);
  const nx = xs.length;
  const ny = ys.length;
  const vertices = new Float32Array(nx * ny * 4);

  const snap = (v: number): number => (Math.abs(v) < 1e-9 ? 0 : Math.abs(v - 1) < 1e-9 ? 1 : v);
  let p = 0;
  for (let j = 0; j < ny; j++) {
    const my = pS + ys[j]! * spanY;
    for (let i = 0; i < nx; i++) {
      const mx = pW + xs[i]! * spanX;
      vertices[p++] = mx;
      vertices[p++] = my;
      if (fine) {
        vertices[p++] = snap((mx - fine[0]) / (fine[2] - fine[0]));
        vertices[p++] = snap((fine[1] - my) / (fine[1] - fine[3]));
      } else {
        vertices[p++] = -1;
        vertices[p++] = -1;
      }
    }
  }
  const indices = new Uint16Array((nx - 1) * (ny - 1) * 6);
  let q = 0;
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const i00 = j * nx + i;
      const i10 = i00 + 1;
      const i01 = i00 + nx;
      const i11 = i01 + 1;
      indices[q++] = i00;
      indices[q++] = i10;
      indices[q++] = i11;
      indices[q++] = i00;
      indices[q++] = i11;
      indices[q++] = i01;
    }
  }
  return { vertices, indices };
}

/** Cheap identity check: same buffers and settings that affect the packed texture. */
export function samePackedInput(a: FineFieldSource | null, b: FineFieldSource | null): boolean {
  return (
    !!a &&
    !!b &&
    a.values === b.values &&
    a.flagged === b.flagged &&
    a.metricId === b.metricId &&
    a.width === b.width &&
    a.height === b.height
  );
}
