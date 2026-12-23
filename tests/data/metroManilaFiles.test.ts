import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  decodeLand,
  decodeSurfaceHeat,
  findCityName,
  LAND_PLANES,
  METRO_MANILA_BOUNDS,
  type MetroManilaManifest,
} from '../../src/data/metroManila';
import { LAND_FRACTION_SCALE, type FineGridSpec } from '../../src/thermal/fineTypes';
import type { CityBoundaryCollection } from '../../src/map/BasemapAdapter';

// Reads the committed files from public/data/metro-manila/ exactly as the app does, and checks them
// against places whose character we know. These tests do not change when the pipeline is re-run
// unless the data change.
const DIR = join(__dirname, '../../public/data/metro-manila');
const manifest = JSON.parse(readFileSync(join(DIR, 'manifest.json'), 'utf8')) as MetroManilaManifest;
const gunzip = (file: string) => new Uint8Array(gunzipSync(readFileSync(join(DIR, file))));
const land = decodeLand(manifest, gunzip(manifest.land.file));
const heat = decodeSurfaceHeat(manifest, gunzip(manifest.surfaceHeat.file));
const cities = JSON.parse(readFileSync(join(DIR, manifest.cities.file), 'utf8')) as CityBoundaryCollection;

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

/** Cells in a (2*half+1)-square patch around a point (about 500 m for half = 2). Row 0 = south. */
function patchIndices(spec: FineGridSpec, lat: number, lng: number, half = 2): number[] {
  const [w, s, e, n] = spec.bounds;
  const col = Math.floor(((lng - w) / (e - w)) * spec.width);
  const row = Math.floor(((mercY(lat) - mercY(s)) / (mercY(n) - mercY(s))) * spec.height);
  const out: number[] = [];
  for (let r = row - half; r <= row + half; r++) {
    for (let c = col - half; c <= col + half; c++) {
      if (r >= 0 && r < spec.height && c >= 0 && c < spec.width) out.push(r * spec.width + c);
    }
  }
  return out;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const landMean = (plane: Uint8Array, lat: number, lng: number) =>
  mean(patchIndices(land, lat, lng).map((i) => plane[i]! / LAND_FRACTION_SCALE));
const heatMean = (lat: number, lng: number) => {
  const v = patchIndices(heat, lat, lng)
    .map((i) => heat.valuesC[i]!)
    .filter((x) => !Number.isNaN(x));
  expect(v.length).toBeGreaterThan(0);
  return mean(v);
};
/** Mean height over cells that have buildings */
const heightMean = (lat: number, lng: number) => {
  const v = patchIndices(land, lat, lng)
    .map((i) => land.heightM[i]!)
    .filter((h) => h > 0);
  return v.length ? mean(v) : 0;
};

const LA_MESA: [number, number] = [14.73, 121.08];
const TONDO: [number, number] = [14.615, 120.965];
const CIRCLE: [number, number] = [14.652, 121.05];
const UP_DILIMAN: [number, number] = [14.654, 121.069];
const CUBAO: [number, number] = [14.619, 121.053];
const DIVISORIA: [number, number] = [14.601, 120.972];
const MAKATI: [number, number] = [14.556, 121.024];
const MANILA_BAY: [number, number] = [14.55, 120.92];

describe('Metro Manila data files', () => {
  it('stay inside the download budget', () => {
    const bytes = readdirSync(DIR).reduce((sum, f) => sum + statSync(join(DIR, f)).size, 0);
    expect(bytes).toBeLessThanOrEqual(600 * 1024);
  });

  it('have a consistent manifest', () => {
    expect(manifest.version).toBe(1);
    const [w, s, e, n] = manifest.bounds;
    const [mw, ms, me, mn] = METRO_MANILA_BOUNDS;
    expect(w).toBeGreaterThanOrEqual(mw);
    expect(s).toBeGreaterThanOrEqual(ms);
    expect(e).toBeLessThanOrEqual(me);
    expect(n).toBeLessThanOrEqual(mn);
    expect(LAND_PLANES).toHaveLength(5);
    // About 100 m cells: ground size of one cell at 14.55 N
    const cellEastM = ((e - w) / manifest.width) * 111_320 * Math.cos((14.55 * Math.PI) / 180);
    const cellNorthM =
      ((mercY(n) - mercY(s)) / manifest.height) * 6_378_137 * Math.cos((14.55 * Math.PI) / 180);
    expect(cellEastM).toBeGreaterThan(95);
    expect(cellEastM).toBeLessThan(105);
    expect(cellNorthM).toBeGreaterThan(95);
    expect(cellNorthM).toBeLessThan(105);
    const { sceneCount, firstYear, lastYear, localTime } = manifest.surfaceHeat;
    expect(sceneCount).toBeGreaterThanOrEqual(3);
    expect(firstYear).toBeGreaterThanOrEqual(2013);
    expect(lastYear).toBeLessThanOrEqual(2021);
    expect(localTime).toMatch(/^\d\d:\d\d$/);
  });

  it('hold 17 cities that sit inside the grid', () => {
    expect(cities.features).toHaveLength(17);
    const names = cities.features.map((f) => f.properties.name).sort();
    for (const n of ['Manila', 'Quezon City', 'Pateros', 'Las Piñas', 'Parañaque', 'Makati', 'Taguig']) {
      expect(names).toContain(n);
    }
    expect(new Set(names).size).toBe(17);
    const [w, s, e, n] = manifest.bounds;
    for (const f of cities.features) {
      expect(f.properties.psgc).toMatch(/^\d{9,10}$/);
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const poly of polys) {
        for (const ring of poly) {
          for (const [lng, lat] of ring) {
            expect(lng).toBeGreaterThanOrEqual(w);
            expect(lng).toBeLessThanOrEqual(e);
            expect(lat).toBeGreaterThanOrEqual(s);
            expect(lat).toBeLessThanOrEqual(n);
          }
        }
      }
    }
    expect(findCityName(cities, 120.9842, 14.5995)).toBe('Manila');
    expect(findCityName(cities, 121.0509, 14.6516)).toBe('Quezon City');
    expect(findCityName(cities, 121.0244, 14.5547)).toBe('Makati');
  });

  it('keep land fractions in range with impervious at least building', () => {
    const max = LAND_FRACTION_SCALE;
    let buildings = 0;
    for (let i = 0; i < land.building.length; i++) {
      expect(land.building[i]!).toBeLessThanOrEqual(max);
      expect(land.impervious[i]!).toBeLessThanOrEqual(max);
      expect(land.vegetation[i]!).toBeLessThanOrEqual(max);
      expect(land.water[i]!).toBeLessThanOrEqual(max);
      expect(land.impervious[i]!).toBeGreaterThanOrEqual(land.building[i]!);
      // Heights exist exactly where buildings do
      expect(land.heightM[i]! > 0).toBe(land.building[i]! > 0);
      if (land.building[i]! > 0) buildings++;
    }
    expect(buildings).toBeGreaterThan(land.building.length * 0.2);
    // Fractions should not add up to much more than 1 on average
    let over = 0;
    for (let i = 0; i < land.building.length; i++) {
      if (land.building[i]! + land.vegetation[i]! + land.water[i]! > max * 1.1) over++;
    }
    expect(over / land.building.length).toBeLessThan(0.001);
  });

  it('keep surface heat in a sane range with almost no gaps on land', () => {
    let valid = 0;
    let landCells = 0;
    let landValid = 0;
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < heat.valuesC.length; i++) {
      const v = heat.valuesC[i]!;
      const isLand = land.water[i]! < LAND_FRACTION_SCALE / 2;
      if (isLand) landCells++;
      if (Number.isNaN(v)) continue;
      valid++;
      if (isLand) landValid++;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    expect(valid).toBeGreaterThan(heat.valuesC.length * 0.5);
    expect(landValid / landCells).toBeGreaterThan(0.99);
    expect(min).toBeGreaterThan(20);
    expect(max).toBeLessThan(65);
  });

  it('puts the cool and hot places where they belong', () => {
    // Greenery is cooler than dense neighbourhoods
    expect(heatMean(...LA_MESA)).toBeLessThan(heatMean(...TONDO) - 5);
    const green = (heatMean(...CIRCLE) + heatMean(...UP_DILIMAN)) / 2;
    expect(green).toBeLessThan(heatMean(...CUBAO));
    expect(green).toBeLessThan(heatMean(...DIVISORIA));
    expect(landMean(land.vegetation, ...LA_MESA)).toBeGreaterThan(0.6);
    expect(landMean(land.vegetation, ...CIRCLE)).toBeGreaterThan(landMean(land.vegetation, ...CUBAO));
  });

  it('puts water, buildings and tall buildings where they belong', () => {
    expect(landMean(land.water, ...MANILA_BAY)).toBeGreaterThan(0.95);
    expect(landMean(land.water, ...TONDO)).toBeLessThan(0.05);
    expect(landMean(land.building, ...TONDO)).toBeGreaterThan(0.4);
    expect(landMean(land.impervious, ...TONDO)).toBeGreaterThan(0.8);
    expect(heightMean(...MAKATI)).toBeGreaterThan(heightMean(...TONDO) + 10);
  });
});
