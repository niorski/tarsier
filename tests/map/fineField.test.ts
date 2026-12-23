import { describe, expect, it } from 'vitest';
import { scalarMetadata } from '../../src/thermal/constants';
import { buildColormapLUT } from '../../src/thermal/colormaps';
import { mercatorYToLat } from '../../src/thermal/interpolate';
import {
  FINE_EDGE_FADE_CELLS,
  buildOverlayMesh,
  fineCellAt,
  fineEdgeFade,
  fineFieldToRGBA,
  fineTextureUv,
  isValidFineField,
  mercX,
  mercY,
  packFineField,
  samePackedInput,
  type FineFieldSource,
} from '../../src/map/fineField';
import { cityLineWidth, cityRings } from '../../src/map/cityOutline';

const BOUNDS: [number, number, number, number] = [120.85, 14.3, 121.2, 14.82];

function field(w: number, h: number, fill: (c: number, r: number) => number): FineFieldSource {
  const values = new Float32Array(w * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) values[r * w + c] = fill(c, r);
  return { bounds: BOUNDS, width: w, height: h, values, flagged: null, metricId: 'air_temp' };
}

const decode = (buf: Uint8Array, i: number, lo: number, hi: number): number =>
  lo + (((buf[i * 4]! << 8) | buf[i * 4 + 1]!) / 65535) * (hi - lo);

describe('packFineField', () => {
  it('stores row 0 (south) first and puts a north-west hot cell at the last row, first column', () => {
    const w = 12;
    const h = 20;
    const f = field(w, h, (c, r) => (c === 0 && r === h - 1 ? 45 : 30));
    const buf = packFineField(f);
    expect(buf.length).toBe(w * h * 4);
    const nw = (h - 1) * w;
    const [lo, hi] = [14, 46]; // air_temp domain checked loosely below
    expect(buf[nw * 4]! * 256 + buf[nw * 4 + 1]!).toBeGreaterThan(buf[0]! * 256 + buf[1]!);
    expect(decode(buf, nw, lo, hi)).toBeGreaterThan(decode(buf, 0, lo, hi));
    // south-west cell (row 0) and north-east cell are the cool ones
    expect(buf[(w - 1) * 4 + 2]).toBe(255);
    // every texel except the NW one decodes to the same value
    const cool = (buf[0]! << 8) | buf[1]!;
    for (let i = 0; i < w * h; i++) {
      const q = (buf[i * 4]! << 8) | buf[i * 4 + 1]!;
      if (i === nw) expect(q).not.toBe(cool);
      else expect(q).toBe(cool);
    }
  });

  it('marks NaN cells as no coverage and fills their colour from finite neighbours', () => {
    const f = field(8, 8, (c, r) => (c === 3 && r === 3 ? NaN : 20 + r));
    const buf = packFineField(f);
    const i = 3 * 8 + 3;
    expect(buf[i * 4 + 2]).toBe(0);
    expect(buf[i * 4 + 3]).toBe(0);
    // average of the 8 neighbours is 23 (rows 2,3,4 -> 22,23,24), so it is neither 0 nor black
    const q = (buf[i * 4]! << 8) | buf[i * 4 + 1]!;
    const left = (buf[(3 * 8 + 2) * 4]! << 8) | buf[(3 * 8 + 2) * 4 + 1]!;
    expect(q).toBeGreaterThan(0);
    expect(Math.abs(q - left)).toBeLessThan(65535 * 0.02);
    // neighbouring valid cells keep coverage
    expect(buf[(3 * 8 + 2) * 4 + 2]).toBe(255);
  });

  it('leaves isolated NaN texels with no neighbours at zero and treats Infinity as no data', () => {
    const f = field(5, 5, () => NaN);
    f.values[12] = Infinity;
    const buf = packFineField(f);
    expect(buf.every((b) => b === 0)).toBe(true);
  });

  it('carries the flagged mask in alpha and clamps out-of-domain values', () => {
    const f = field(4, 4, () => 1e6);
    f.values[0] = -1e6;
    f.flagged = new Uint8Array(16);
    f.flagged[5] = 1;
    const buf = packFineField(f);
    expect(buf[3]).toBe(0);
    expect(buf[5 * 4 + 3]).toBe(255);
    expect((buf[0]! << 8) | buf[1]!).toBe(0);
    expect((buf[4]! << 8) | buf[5]!).toBe(65535);
  });

  it('reuses the output buffer and does not allocate when sizes match', () => {
    const f = field(10, 10, () => 30);
    const a = packFineField(f);
    const b = packFineField(f, a);
    expect(b).toBe(a);
    const c = packFineField(field(11, 10, () => 30), a);
    expect(c).not.toBe(a);
  });
});

describe('fine grid geometry', () => {
  it('maps the outer corners to uv 0/1 and cell centres to texel centres, uniform in Mercator Y', () => {
    const w = 260;
    const h = 500;
    const f = { bounds: BOUNDS, width: w, height: h };
    const [west, south, east, north] = BOUNDS;
    expect(fineTextureUv(BOUNDS, west, south)).toEqual([0, 0]);
    const ne = fineTextureUv(BOUNDS, east, north);
    expect(ne[0]).toBeCloseTo(1, 12);
    expect(ne[1]).toBeCloseTo(1, 12);

    // centre of the north-west cell: uniform Mercator rows, so lat is NOT linear in row
    const ys = mercY(south);
    const yn = mercY(north);
    const rowMercY = (row: number) => ys + ((row + 0.5) / h) * (yn - ys);
    // MapLibre mercator y -> lat
    const latOf = (my: number) => mercatorYToLat((0.5 - my) * 2 * Math.PI);
    const lngOf = (col: number) => west + ((col + 0.5) / w) * (east - west);
    const [u, v] = fineTextureUv(BOUNDS, lngOf(0), latOf(rowMercY(h - 1)));
    expect(u).toBeCloseTo(0.5 / w, 9);
    expect(v).toBeCloseTo((h - 0.5) / h, 9);
    expect(fineCellAt(f, lngOf(0), latOf(rowMercY(h - 1)))).toEqual({ col: 0, row: h - 1 });
    expect(fineCellAt(f, lngOf(w - 1), latOf(rowMercY(0)))).toEqual({ col: w - 1, row: 0 });

    // the geographic mid-latitude is not the middle row because rows are Mercator-uniform
    const midLat = (south + north) / 2;
    const [, vMid] = fineTextureUv(BOUNDS, west, midLat);
    expect(vMid).not.toBeCloseTo(0.5, 6);
    expect(Math.abs(vMid - 0.5)).toBeLessThan(0.01);
    expect(fineCellAt(f, west - 0.001, midLat)).toBeNull();
  });

  it('hot cell in the north-west lands north-west of centre in mercator space (y grows southward)', () => {
    const [west, south, east, north] = BOUNDS;
    const cw = (east - west) / 260;
    const lng = west + 0.5 * cw;
    const lat = north - 0.001;
    const cell = fineCellAt({ bounds: BOUNDS, width: 260, height: 500 }, lng, lat)!;
    expect(cell.col).toBe(0);
    expect(cell.row).toBe(499);
    expect(mercX(lng)).toBeLessThan(mercX((west + east) / 2));
    expect(mercY(lat)).toBeLessThan(mercY((south + north) / 2));
  });
});

describe('edge fade', () => {
  it('is 1 in the interior, small at the outermost cell and monotone toward the interior', () => {
    const w = 60;
    const h = 60;
    expect(fineEdgeFade(30, 30, w, h)).toBe(1);
    expect(fineEdgeFade(0, 30, w, h)).toBeGreaterThan(0);
    expect(fineEdgeFade(0, 30, w, h)).toBeLessThan(0.1);
    let prev = 0;
    for (let c = 0; c <= FINE_EDGE_FADE_CELLS + 1; c++) {
      const v = fineEdgeFade(c, 30, w, h);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    expect(fineEdgeFade(FINE_EDGE_FADE_CELLS, 30, w, h)).toBe(1);
    expect(fineEdgeFade(w - 1, h - 1, w, h)).toBe(fineEdgeFade(0, 0, w, h));
  });
});

describe('fineFieldToRGBA (2D fallback)', () => {
  it('makes NaN cells fully transparent, fades the outer edge and tints flagged cells', () => {
    const w = 20;
    const h = 20;
    const f = field(w, h, (c, r) => (c === 10 && r === 10 ? NaN : 35));
    f.flagged = new Uint8Array(w * h);
    f.flagged[8 * w + 8] = 1;
    const lut = buildColormapLUT('air_temp', 'continuous', false);
    const out = new Uint8ClampedArray(w * h * 4);
    fineFieldToRGBA(f, lut, out);
    // image rows run top (north) to bottom (south): grid row r is image row h - 1 - r
    const at = (c: number, r: number) => ((h - 1 - r) * w + c) * 4;
    expect(out[at(10, 10) + 3]).toBe(0);
    expect(out[at(5, 5) + 3]).toBe(255);
    expect(out[at(0, 5) + 3]).toBeLessThan(40);
    const plain = out.slice(at(5, 5), at(5, 5) + 3);
    const tinted = out.slice(at(8, 8), at(8, 8) + 3);
    expect(Array.from(tinted)).not.toEqual(Array.from(plain));
  });

  it('puts a north-west hot cell in the top-left pixel of the image', () => {
    const w = 16;
    const h = 24;
    const [lo, hi] = scalarMetadata('surface_heat').domain;
    const f = field(w, h, (c, r) => (c === 0 && r === h - 1 ? hi : lo));
    const lut = buildColormapLUT('surface_heat', 'continuous', false);
    const out = new Uint8ClampedArray(w * h * 4);
    fineFieldToRGBA({ ...f, metricId: 'surface_heat' }, lut, out);
    const hot = Array.from(out.slice(0, 3));
    const cool = Array.from(out.slice(((h - 1) * w + w - 1) * 4, ((h - 1) * w + w - 1) * 4 + 3));
    expect(hot).not.toEqual(cool);
    expect(Array.from(out.slice(((h - 1) * w) * 4, ((h - 1) * w) * 4 + 3))).toEqual(cool);
  });
});

describe('buildOverlayMesh', () => {
  it('gives exact 0/1 texture coordinates at the fine corners inside a world-sized plane', () => {
    const fine: [number, number, number, number] = [0.8, 0.5, 0.8007, 0.499];
    const plane: [number, number, number, number] = [-1, 0.9, 2, 0.1];
    const mesh = buildOverlayMesh(plane, fine);
    const verts = mesh.vertices;
    const found = new Map<string, [number, number]>();
    for (let i = 0; i < verts.length; i += 4) {
      found.set(`${verts[i]!.toFixed(6)},${verts[i + 1]!.toFixed(6)}`, [verts[i + 2]!, verts[i + 3]!]);
    }
    expect(found.get('0.800000,0.500000')).toEqual([0, 0]); // south-west corner
    expect(found.get('0.800700,0.499000')).toEqual([1, 1]); // north-east corner
    expect(mesh.indices.length % 3).toBe(0);
    expect(Math.max(...mesh.indices)).toBeLessThan(verts.length / 4);
    // outer texture coordinates stay outside 0..1 (discarded in the shader)
    expect(verts[2]!).toBeLessThan(0);
  });

  it('works without a fine field', () => {
    const mesh = buildOverlayMesh([0.1, 0.6, 0.2, 0.5], null);
    expect(mesh.indices.length).toBe(12 * 12 * 6);
  });
});

describe('inputs and outlines', () => {
  it('validates sizes and detects an unchanged values array', () => {
    const f = field(6, 6, () => 30);
    expect(isValidFineField(f)).toBe(true);
    expect(isValidFineField({ ...f, width: 1 })).toBe(false);
    expect(isValidFineField({ ...f, values: new Float32Array(3) })).toBe(false);
    expect(isValidFineField(null)).toBe(false);
    expect(samePackedInput(f, { ...f })).toBe(true);
    expect(samePackedInput(f, { ...f, values: new Float32Array(36) })).toBe(false);
    expect(samePackedInput(f, { ...f, metricId: 'utci' })).toBe(false);
  });

  it('keeps city outlines thin and growing slowly with zoom', () => {
    expect(cityLineWidth(2)).toBeLessThanOrEqual(0.5);
    expect(cityLineWidth(10.6)).toBeLessThan(0.8);
    expect(cityLineWidth(14)).toBeLessThanOrEqual(1.0);
    expect(cityLineWidth(20)).toBeLessThanOrEqual(1.5);
    expect(cityLineWidth(12)).toBeGreaterThan(cityLineWidth(10));
  });

  it('collects polygon and multipolygon rings', () => {
    const ring = [[0, 0], [1, 0], [1, 1], [0, 0]];
    const rings = cityRings({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { name: 'A', psgc: '1' }, geometry: { type: 'Polygon', coordinates: [ring, ring] } },
        { type: 'Feature', properties: { name: 'B', psgc: '2' }, geometry: { type: 'MultiPolygon', coordinates: [[ring], [ring]] } },
      ],
    });
    expect(rings.length).toBe(4);
    expect(cityRings(null)).toEqual([]);
  });
});
