import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  decodeLand,
  decodeSurfaceHeat,
  findCityName,
  LAND_PLANES,
  METRO_MANILA_BOUNDS,
  type MetroManilaManifest,
} from '../../src/data/metroManila';
import { explainFinePointDetailed } from '../../src/thermal/fine';
import type { RawWeatherGridPayload } from '../../src/thermal/workerTypes';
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
    .map((i) => heat.rankPct[i]!)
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
    // What a phone downloads: the .binz files are already compressed, servers compress the text ones
    const bytes = readdirSync(DIR).reduce((sum, f) => {
      const raw = readFileSync(join(DIR, f));
      return sum + (f.endsWith('.binz') ? raw.length : gzipSync(raw).length);
    }, 0);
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
    // Count the bad cells and check once: an expect per cell is too slow for 130,000 cells
    const bad = { building: 0, impervious: 0, vegetation: 0, water: 0, imperviousBelowBuilding: 0, height: 0 };
    for (let i = 0; i < land.building.length; i++) {
      const building = land.building[i]!;
      if (!(building <= max)) bad.building++;
      if (!(land.impervious[i]! <= max)) bad.impervious++;
      if (!(land.vegetation[i]! <= max)) bad.vegetation++;
      if (!(land.water[i]! <= max)) bad.water++;
      if (!(land.impervious[i]! >= building)) bad.imperviousBelowBuilding++;
      // Heights exist exactly where buildings do
      if (land.heightM[i]! > 0 !== building > 0) bad.height++;
      if (building > 0) buildings++;
    }
    expect(bad).toEqual({ building: 0, impervious: 0, vegetation: 0, water: 0, imperviousBelowBuilding: 0, height: 0 });
    expect(buildings).toBeGreaterThan(land.building.length * 0.2);
    // Fractions should not add up to much more than 1 on average
    let over = 0;
    for (let i = 0; i < land.building.length; i++) {
      if (land.building[i]! + land.vegetation[i]! + land.water[i]! > max * 1.1) over++;
    }
    expect(over / land.building.length).toBeLessThan(0.001);
  });

  it('rank surface heat from 0 to 100 with almost no gaps on land', () => {
    let valid = 0;
    let landCells = 0;
    let landValid = 0;
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < heat.rankPct.length; i++) {
      const v = heat.rankPct[i]!;
      const isLand = land.water[i]! < LAND_FRACTION_SCALE / 2;
      if (isLand) landCells++;
      if (Number.isNaN(v)) continue;
      valid++;
      if (isLand) landValid++;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    expect(valid).toBeGreaterThan(heat.rankPct.length * 0.5);
    expect(landValid / landCells).toBeGreaterThan(0.99);
    expect(min).toBe(0);
    expect(max).toBe(100);
  });

  it('puts the cool and hot places where they belong', () => {
    // Greenery is cooler than dense neighbourhoods
    expect(heatMean(...LA_MESA)).toBeLessThan(heatMean(...TONDO) - 40);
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

describe('reasons shown on the card', () => {
  it('point the same way as the difference they explain, all over Metro Manila', () => {
    const [w, south, e, n] = land.bounds;
    const four = (v: number) => new Float32Array(4).fill(v);
    // Manila at 2 PM and at 10 PM
    const cases = [
      { utcH: 6, ta: 33.6, wind: 2.8, ghi: 780 },
      { utcH: 14, ta: 29, wind: 1.6, ghi: 0 },
    ];
    let checked = 0;
    let opposite = 0;
    let silent = 0;
    for (const c of cases) {
      const weather = {
        bounds: [w - 0.1, south - 0.1, e + 0.1, n + 0.1],
        width: 2,
        height: 2,
        timestampsUtcMs: new Float64Array([Date.UTC(2026, 3, 20, c.utcH)]),
        taC: four(c.ta), rhPct: four(60), v10Ms: four(c.wind), cloudCoverPct: four(20),
        ghiWm2: four(c.ghi), dniWm2: four(c.ghi * 0.75), dhiWm2: four(c.ghi * 0.2),
      } as unknown as RawWeatherGridPayload;
      for (let lat = south + 0.004; lat < n; lat += 0.008) {
        for (let lng = w + 0.004; lng < e; lng += 0.008) {
          if (!findCityName(cities, lng, lat)) continue;
          const d = explainFinePointDetailed(land, weather, 0, lng, lat)!;
          checked++;
          if (Math.abs(d.differenceC) < 0.1) continue;
          const sum = d.reasons.reduce((a, r) => a + r.effectC, 0);
          if (d.reasons.length === 0) silent++;
          else if (Math.sign(sum) !== Math.sign(d.differenceC)) opposite++;
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(opposite / checked).toBeLessThan(0.005);
    expect(silent / checked).toBeLessThan(0.01);
  });
});
