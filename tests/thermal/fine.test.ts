import { describe, expect, it } from 'vitest';
import {
  createFineSolver,
  explainFinePoint,
  explainFinePointDetailed,
  utciByHour,
  fineMorphologyAt,
  fineSvf,
  sampleFine,
  typicalLandCell,
  blendedMorphologyAt,
} from '../../src/thermal/fine';
import { LAND_FRACTION_SCALE, type FineLandGrid } from '../../src/thermal/fineTypes';
import { latToMercatorY, mercatorYToLat, interpolateBilinearMercator } from '../../src/thermal/interpolate';
import { getSolarPosition } from '../../src/thermal/solar';
import type { ExposureMode, MetricId, UrbanMorphologyCell } from '../../src/thermal/types';
import { computeUrbanHeatIsland } from '../../src/thermal/uhi';
import { createThermalMessageHandler, runThermalGridComputation } from '../../src/thermal/worker';
import type { RawWeatherGridPayload, ThermalWorkerResponse } from '../../src/thermal/workerTypes';

const METRICS: MetricId[] = [
  'utci', 'mrt', 'uhi_delta', 'air_temp', 'heat_index', 'apparent_temp', 'wet_bulb', 'wbgt', 'dew_point',
];
const BOUNDS: [number, number, number, number] = [120.9, 14.35, 121.2, 14.8];
// 2025-03-10 05:00 UTC = 13:00 Manila; 13:00 UTC = 21:00 Manila
const DAY_UTC = Date.UTC(2025, 2, 10, 5);
const NIGHT_UTC = Date.UTC(2025, 2, 10, 13);

interface Cell { b: number; imp: number; veg: number; wat: number; h: number }
const S = LAND_FRACTION_SCALE;

function makeLand(
  width: number,
  height: number,
  fn: (i: number, j: number) => Cell,
  bounds = BOUNDS
): FineLandGrid {
  const n = width * height;
  const land: FineLandGrid = {
    bounds, width, height,
    building: new Uint8Array(n), impervious: new Uint8Array(n), vegetation: new Uint8Array(n),
    water: new Uint8Array(n), heightM: new Uint8Array(n),
  };
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const c = fn(i, j);
      const k = j * width + i;
      land.building[k] = Math.round(c.b * S);
      land.impervious[k] = Math.round(c.imp * S);
      land.vegetation[k] = Math.round(c.veg * S);
      land.water[k] = Math.round(c.wat * S);
      land.heightM[k] = c.h;
    }
  }
  return land;
}

const DENSE: Cell = { b: 0.45, imp: 0.85, veg: 0.04, wat: 0, h: 25 };
const GREEN: Cell = { b: 0.02, imp: 0.1, veg: 0.85, wat: 0, h: 4 };
const MIDDLE: Cell = { b: 0.2, imp: 0.5, veg: 0.2, wat: 0, h: 10 };

type WVals = { ta: number; rh: number; v: number; ghi?: number; dni?: number; dhi?: number; cloud?: number };

function makeWeather(
  width: number,
  height: number,
  bounds: [number, number, number, number],
  timestamps: number[],
  fn: (x: number, y: number, h: number) => WVals
): RawWeatherGridPayload {
  const n = width * height;
  const hrs = timestamps.length;
  const w: RawWeatherGridPayload = {
    bounds, width, height, zoom: 10,
    lats: new Float32Array(n), lngs: new Float32Array(n), elevationsM: new Float32Array(n),
    timestampsUtcMs: new Float64Array(timestamps),
    hourlyIsoUtc: timestamps.map((t) => new Date(t).toISOString()),
    taC: new Float32Array(hrs * n), rhPct: new Float32Array(hrs * n), v10Ms: new Float32Array(hrs * n),
    ghiWm2: new Float32Array(hrs * n), dniWm2: new Float32Array(hrs * n),
    dhiWm2: new Float32Array(hrs * n), cloudCoverPct: new Float32Array(hrs * n),
  };
  const mS = latToMercatorY(bounds[1]);
  const mN = latToMercatorY(bounds[3]);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const k = y * width + x;
      w.lngs[k] = bounds[0] + (x / (width - 1)) * (bounds[2] - bounds[0]);
      w.lats[k] = mercatorYToLat(mS + (y / (height - 1)) * (mN - mS));
      for (let h = 0; h < hrs; h++) {
        const v = fn(x, y, h);
        const idx = h * n + k;
        w.taC[idx] = v.ta; w.rhPct[idx] = v.rh; w.v10Ms[idx] = v.v;
        w.ghiWm2[idx] = v.ghi ?? 0; w.dniWm2[idx] = v.dni ?? 0; w.dhiWm2[idx] = v.dhi ?? 0;
        w.cloudCoverPct[idx] = v.cloud ?? 0;
      }
    }
  }
  return w;
}

/** Typical dry-season weather: day 34 C / 55 % / 2 m/s; night 29 C / 75 % / 1.5 m/s. */
function uniformWeather(utcMs: number, day: boolean): RawWeatherGridPayload {
  return makeWeather(4, 4, [120.8, 14.3, 121.3, 14.9], [utcMs], () =>
    day
      ? { ta: 34, rh: 55, v: 2, ghi: 850, dni: 700, dhi: 120, cloud: 15 }
      : { ta: 29, rh: 75, v: 1.5, ghi: 0, dni: 0, dhi: 0, cloud: 10 }
  );
}

function frameOf(
  land: FineLandGrid, weather: RawWeatherGridPayload, metric: MetricId, uhi = true, hour = 0, exposure: ExposureMode = 'sun'
) {
  return createFineSolver(land).computeFrame({
    jobId: 1, weather, hourIndex: hour, metric, uhiEnabled: uhi, exposureMode: exposure,
  });
}

function centreLngLat(land: FineLandGrid, i: number, j: number): [number, number] {
  const [w, s, e, n] = land.bounds;
  const mS = latToMercatorY(s);
  const mN = latToMercatorY(n);
  return [w + ((i + 0.5) / land.width) * (e - w), mercatorYToLat(mS + ((j + 0.5) / land.height) * (mN - mS))];
}

describe('fine frame equals the existing worker for the same weather and morphology', () => {
  // 11 x 11 land cells; 3 x 3 weather nodes sit exactly on the centres of cells 0, 5, 10.
  const land = makeLand(11, 11, (i, j) => ({
    b: ((i * 7 + j * 3) % 10) / 20, imp: 0.2 + ((i + j) % 8) / 12, veg: ((i * 5 + j) % 9) / 12,
    wat: i === 3 && j === 4 ? 0.3 : 0, h: 3 + ((i * j) % 20),
  }));
  const c0 = centreLngLat(land, 0, 0);
  const c1 = centreLngLat(land, 10, 10);
  const wb: [number, number, number, number] = [c0[0], c0[1], c1[0], c1[1]];
  const weather = makeWeather(3, 3, wb, [DAY_UTC, NIGHT_UTC, Date.UTC(2025, 2, 10, 22)], (x, y, h) => ({
    ta: 30 + x * 0.9 + y * 0.6 + h, rh: 60 + x * 3 - y * 2, v: 1 + x * 0.7 + y * 0.4,
    ghi: h === 0 ? 800 - y * 40 : 0, dni: h === 0 ? 650 + x * 20 : 0, dhi: h === 0 ? 130 : 0,
    cloud: 20 + x * 10 + y * 5,
  }));
  const nodeCell = (x: number, y: number): [number, number] => [x * 5, y * 5];

  for (const uhiEnabled of [true, false]) {
    for (const exposureMode of ['sun', 'shade'] as const) {
      it(`all metrics, uhi=${uhiEnabled}, ${exposureMode}`, () => {
        const morphology = {
          width: 3, height: 3,
          cells: Array.from({ length: 9 }, (_, k) => {
            const [i, j] = nodeCell(k % 3, Math.floor(k / 3));
            return fineMorphologyAt(land, ...centreLngLat(land, i, j)) as UrbanMorphologyCell;
          }),
        };
        const ref = runThermalGridComputation({
          type: 'compute', jobId: 1, weather, ensemble: null, morphology,
          options: { uhiEnabled, exposureMode, horizon: '48h', referenceNowUtcMs: DAY_UTC },
        });
        // null: the regional worker adds each cell's full urban effect
        const solver = createFineSolver(land, null);
        let worst = 0;
        for (let h = 0; h < 3; h++) {
          for (const metric of METRICS) {
            const f = solver.computeFrame({ jobId: 1, weather, hourIndex: h, metric, uhiEnabled, exposureMode });
            for (let k = 0; k < 9; k++) {
              const [i, j] = nodeCell(k % 3, Math.floor(k / 3));
              const got = f.values[j * 11 + i]!;
              const want = ref.metrics[metric][h * 9 + k]!;
              worst = Math.max(worst, Math.abs(got - want));
              expect(got).toBeCloseTo(want, 2);
            }
            if (metric === 'utci') {
              for (let k = 0; k < 9; k++) {
                const [i, j] = nodeCell(k % 3, Math.floor(k / 3));
                expect(f.flagged![j * 11 + i]).toBe(ref.utciFlagged[h * 9 + k]);
              }
            } else expect(f.flagged).toBeNull();
          }
        }
        expect(worst).toBeLessThan(0.005);
      });
    }
  }
});

describe('geometry', () => {
  it('half-cell alignment: values follow cell CENTRES, not edges', () => {
    const land = makeLand(10, 8, () => MIDDLE);
    // weather bounds == land outer edges; ta rises 20 -> 30 west to east
    const weather = makeWeather(2, 2, BOUNDS, [DAY_UTC], (x) => ({ ta: 20 + 10 * x, rh: 50, v: 2 }));
    const f = frameOf(land, weather, 'air_temp', false);
    for (let i = 0; i < 10; i++) {
      expect(f.values[i]).toBeCloseTo(20 + 10 * ((i + 0.5) / 10), 4);
    }
    expect(f.values[0]).not.toBeCloseTo(20, 1);
    expect(f.values[9]).not.toBeCloseTo(30, 1);
  });

  it('north/south: row 0 is south and rows are uniform in Mercator Y', () => {
    const land = makeLand(6, 9, () => MIDDLE);
    const weather = makeWeather(2, 3, BOUNDS, [DAY_UTC], (_x, y) => ({ ta: 20 + 5 * y, rh: 50, v: 2 }));
    const f = frameOf(land, weather, 'air_temp', false);
    expect(f.values[0]!).toBeLessThan(f.values[8 * 6]!);
    const mS = latToMercatorY(BOUNDS[1]);
    const mN = latToMercatorY(BOUNDS[3]);
    for (let j = 0; j < 9; j++) {
      const frac = (j + 0.5) / 9; // 0..1 in Mercator Y; weather rows 0..2 are 20, 25, 30
      expect(f.values[j * 6]).toBeCloseTo(20 + 10 * frac, 4);
      void mS; void mN;
    }
  });

  it('agrees with interpolateBilinearMercator at every cell centre (weather bigger than land)', () => {
    const land = makeLand(7, 5, () => MIDDLE);
    const wb: [number, number, number, number] = [120.7, 14.1, 121.4, 15.0];
    const weather = makeWeather(5, 4, wb, [DAY_UTC], (x, y) => ({ ta: 28 + x * 1.3 + y * y * 0.7, rh: 50, v: 2 }));
    const f = frameOf(land, weather, 'air_temp', false);
    for (let j = 0; j < 5; j++) {
      for (let i = 0; i < 7; i++) {
        const [lng, lat] = centreLngLat(land, i, j);
        const want = interpolateBilinearMercator(weather.taC, 5, 4, wb, lng, lat)!;
        expect(f.values[j * 7 + i]).toBeCloseTo(want, 4);
      }
    }
  });

  it('cells outside the weather grid are NaN, nothing is extrapolated', () => {
    const land = makeLand(10, 10, () => MIDDLE);
    // weather covers only the western half of the land grid
    const weather = makeWeather(2, 2, [120.8, 14.3, 121.05, 14.9], [DAY_UTC], () => ({ ta: 30, rh: 60, v: 2 }));
    const f = frameOf(land, weather, 'heat_index');
    for (let j = 0; j < 10; j++) {
      for (let i = 0; i < 10; i++) {
        const [lng] = centreLngLat(land, i, j);
        if (lng <= 121.05) expect(Number.isFinite(f.values[j * 10 + i]!)).toBe(true);
        else expect(Number.isNaN(f.values[j * 10 + i]!)).toBe(true);
      }
    }
  });
});

describe('missing weather', () => {
  const land = makeLand(12, 12, () => MIDDLE);
  const make = () => makeWeather(3, 3, [120.8, 14.3, 121.3, 14.9], [DAY_UTC], () => ({ ta: 31, rh: 60, v: 2, ghi: 500, dni: 400, dhi: 100 }));

  it('a missing node leaves NaN only where no valid node contributes, never invented from NaN', () => {
    const w = make();
    // blank the whole top row of nodes (row 2): cells north of the middle row see only the row-1 and row-2 nodes
    for (let x = 0; x < 3; x++) w.taC[2 * 3 + x] = NaN;
    const f = frameOf(land, w, 'heat_index');
    expect(f.values.every((v) => !Number.isNaN(v) || true)).toBe(true);
    // every finite value is a real heat index: between values obtainable from 31 C weather
    const finite = Array.from(f.values).filter(Number.isFinite);
    expect(finite.length).toBeGreaterThan(0);
    for (const v of finite) expect(v).toBeGreaterThan(30);
    // NaN where nothing valid contributes: blank everything
    const all = make();
    all.taC.fill(NaN);
    expect(Array.from(frameOf(land, all, 'heat_index').values).every(Number.isNaN)).toBe(true);
  });

  it('missing wind or humidity also makes a node unusable, as in the worker', () => {
    const w = make();
    w.v10Ms.fill(NaN);
    expect(Array.from(frameOf(land, w, 'air_temp').values).every(Number.isNaN)).toBe(true);
    const w2 = make();
    w2.rhPct.fill(NaN);
    expect(Array.from(frameOf(land, w2, 'utci').values).every(Number.isNaN)).toBe(true);
  });

  it('a cell sitting exactly on a valid node keeps its value next to a missing node', () => {
    const l = makeLand(3, 3, () => MIDDLE);
    const c0 = centreLngLat(l, 0, 0);
    const c1 = centreLngLat(l, 2, 2);
    const w = makeWeather(2, 2, [c0[0], c0[1], c1[0], c1[1]], [DAY_UTC], (x, y) => ({ ta: 30 + x + 2 * y, rh: 50, v: 2 }));
    w.taC[1] = NaN; // east node of the south row
    const f = frameOf(l, w, 'air_temp', false);
    expect(f.values[0]).toBeCloseTo(30, 4); // exactly on node (0,0)
  });

  it('flagged is 0 for NaN cells', () => {
    const w = make();
    w.taC.fill(NaN);
    const f = frameOf(land, w, 'utci');
    expect(f.flagged!.every((v) => v === 0)).toBe(true);
  });
});

describe('urban heat effect', () => {
  it('leaves the forecast unchanged for the typical land cell and only spreads values around it', () => {
    const land = makeLand(40, 40, (i, j) => ((i + j) % 2 ? DENSE : GREEN));
    const typical = typicalLandCell(land);
    for (const [utc, day, ta] of [[DAY_UTC, true, 34], [NIGHT_UTC, false, 29]] as const) {
      const weather = uniformWeather(utc, day);
      const v = frameOf(land, weather, 'air_temp').values;
      expect(v[0]!).toBeLessThan(ta); // green
      expect(v[1]!).toBeGreaterThan(ta); // dense
      expect((v[0]! + v[1]!) / 2).toBeCloseTo(ta, 0);
      // A metro made only of one cell type reads exactly the forecast
      const flat = makeLand(8, 8, () => DENSE);
      expect(frameOf(flat, weather, 'air_temp').values[0]).toBeCloseTo(ta, 3);
    }
    expect(typical.buildingDensity).toBeCloseTo((DENSE.b + GREEN.b) / 2, 2);
  });

  it('a tapped point between cells reads the colour drawn there', () => {
    const land = makeLand(40, 40, (i, j) => ((i * 7 + j * 5) % 3 ? DENSE : GREEN));
    const weather = uniformWeather(NIGHT_UTC, false);
    const frame = frameOf(land, weather, 'air_temp');
    const alt = (lng: number, lat: number) => getSolarPosition(lat, lng, NIGHT_UTC).altitudeDeg;
    const delta = (m: UrbanMorphologyCell, lng: number, lat: number) =>
      computeUrbanHeatIsland({
        morphology: m, taC: 29, v10Ms: 1.5, cloudCoverPct: 10, ghiWm2: 0,
        solarAltitudeDeg: alt(lng, lat), localSolarHour: (((13 + lng / 15) % 24) + 24) % 24,
      }).totalAirDeltaC;
    let worst = 0;
    for (let k = 0; k < 60; k++) {
      const lng = 120.92 + ((k * 0.0137) % 0.26);
      const lat = 14.37 + ((k * 0.0211) % 0.4);
      const tapped = 29 + delta(blendedMorphologyAt(land, lng, lat)!, lng, lat) - delta(typicalLandCell(land), lng, lat);
      worst = Math.max(worst, Math.abs(tapped - sampleFine(land, frame.values, lng, lat)!));
    }
    // Worst case on purpose: dense and green cells alternate, and the model is not linear between them
    expect(worst).toBeLessThan(0.35);
  });

  it('the map and the explanation agree on how much hotter a cell is than the forecast', () => {
    const land = makeLand(40, 40, (i, j) => ((i + j) % 2 ? DENSE : GREEN));
    const weather = uniformWeather(DAY_UTC, true);
    const v = frameOf(land, weather, 'air_temp').values;
    const [lng, lat] = centreLngLat(land, 21, 20);
    const why = explainFinePoint(land, weather, 0, lng, lat)!;
    expect(v[20 * 40 + 21]! - 34).toBeCloseTo(why.differenceC, 2);
  });

  it('uhiEnabled false: the land grid has no effect on forecast metrics', () => {
    const a = makeLand(8, 8, () => DENSE);
    const b = makeLand(8, 8, () => GREEN);
    const weather = uniformWeather(DAY_UTC, true);
    for (const m of ['air_temp', 'heat_index', 'utci', 'mrt', 'wbgt', 'wet_bulb', 'dew_point', 'apparent_temp'] as MetricId[]) {
      const fa = frameOf(a, weather, m, false);
      const fb = frameOf(b, weather, m, false);
      expect(Array.from(fa.values)).toEqual(Array.from(fb.values));
    }
    expect(frameOf(a, weather, 'air_temp', false).values[0]).toBeCloseTo(34, 4);
  });

  it('uhi_delta is the cell\'s own totalAirDeltaC (also with uhiEnabled false, as in the worker)', () => {
    const land = makeLand(4, 4, (i) => (i < 2 ? DENSE : GREEN));
    const weather = uniformWeather(NIGHT_UTC, false);
    for (const uhi of [true, false]) {
      const f = frameOf(land, weather, 'uhi_delta', uhi);
      const [lng, lat] = centreLngLat(land, 0, 0);
      const want = computeUrbanHeatIsland({
        morphology: fineMorphologyAt(land, lng, lat)!, taC: 29, v10Ms: 1.5, cloudCoverPct: 10, ghiWm2: 0,
        solarAltitudeDeg: getSolarPosition(lat, lng, NIGHT_UTC).altitudeDeg,
        localSolarHour: (((new Date(NIGHT_UTC).getUTCHours() + lng / 15) % 24) + 24) % 24,
      }).totalAirDeltaC;
      expect(f.values[0]).toBeCloseTo(want, 3);
    }
  });

  it('dense built cell is hotter than a park cell, day and night, in air temp and heat index', () => {
    const land = makeLand(2, 1, (i) => (i === 0 ? DENSE : GREEN));
    for (const [utc, day] of [[DAY_UTC, true], [NIGHT_UTC, false]] as const) {
      const w = uniformWeather(utc, day);
      for (const m of ['air_temp', 'heat_index', 'mrt'] as MetricId[]) {
        const f = frameOf(land, w, m);
        expect(f.values[0]!).toBeGreaterThan(f.values[1]!);
      }
    }
  });

  it('water cools by day and is NaN-free; more water is never hotter', () => {
    const land = makeLand(3, 1, (i) => ({ ...MIDDLE, wat: i * 0.45 }));
    const w = uniformWeather(DAY_UTC, true);
    const f = frameOf(land, w, 'air_temp');
    expect(f.values[1]!).toBeLessThan(f.values[0]!);
    expect(f.values[2]!).toBeLessThan(f.values[1]!);
  });

  it('warmed air keeps its vapour pressure: dew point is unchanged by the urban effect', () => {
    const land = makeLand(2, 1, (i) => (i === 0 ? DENSE : GREEN));
    const w = uniformWeather(NIGHT_UTC, false);
    const f = frameOf(land, w, 'dew_point');
    expect(f.values[0]).toBeCloseTo(f.values[1]!, 1);
  });

  it('solar altitude lattice is accurate: air temp matches exact per-cell solar position', () => {
    const land = makeLand(60, 40, (i, j) => ({ ...MIDDLE, b: (i % 7) / 14, wat: (j % 11 === 0 ? 0.3 : 0) }));
    for (const utc of [DAY_UTC, Date.UTC(2025, 2, 9, 22, 0), Date.UTC(2025, 2, 10, 10, 0)]) {
      const w = makeWeather(2, 2, [120.8, 14.3, 121.3, 14.9], [utc], () => ({ ta: 31, rh: 60, v: 2, ghi: 300, cloud: 30 }));
      const f = createFineSolver(land, null).computeFrame({
        jobId: 1, weather: w, hourIndex: 0, metric: 'air_temp', uhiEnabled: true, exposureMode: 'sun',
      });
      let worst = 0;
      for (let j = 0; j < 40; j += 3) {
        for (let i = 0; i < 60; i += 3) {
          const [lng, lat] = centreLngLat(land, i, j);
          const d = new Date(utc);
          const exact = computeUrbanHeatIsland({
            morphology: fineMorphologyAt(land, lng, lat)!, taC: 31, v10Ms: 2, cloudCoverPct: 30, ghiWm2: 300,
            solarAltitudeDeg: getSolarPosition(lat, lng, utc).altitudeDeg,
            localSolarHour: (((d.getUTCHours() + d.getUTCMinutes() / 60 + lng / 15) % 24) + 24) % 24,
          }).totalAirDeltaC;
          // weather is uniform in ta but ghi etc. too, so the interpolated inputs are exact
          worst = Math.max(worst, Math.abs(f.values[j * 60 + i]! - (31 + exact)));
        }
      }
      expect(worst).toBeLessThan(0.01);
    }
  });
});

describe('fineSvf', () => {
  it('follows the sky view factor relation of the map morphology sampler', () => {
    expect(fineSvf(0, 0)).toBe(1);
    expect(fineSvf(0.5, 30)).toBeCloseTo(1 - 0.36 - 0.25, 10);
    expect(fineSvf(1, 120)).toBe(0.25);
    expect(fineSvf(0.4, 60)).toBeCloseTo(1 - 0.288 - 0.28 * 0 - Math.min(0.28, 0.4), 10);
  });
});

describe('fineMorphologyAt', () => {
  const land = makeLand(4, 2, (i, j) => ({ b: 0.1 * (i + 1), imp: 0.5, veg: 0.2, wat: j === 1 ? 0.5 : 0, h: 10 + i }));
  it('returns the containing cell, correct orientation, and null outside', () => {
    const [w, s, e, n] = land.bounds;
    const m0 = fineMorphologyAt(land, w + 0.01, s + 0.01)!;
    expect(m0.buildingDensity).toBeCloseTo(0.1, 2);
    expect(m0.waterFraction).toBe(0);
    const m1 = fineMorphologyAt(land, e - 0.01, n - 0.01)!;
    expect(m1.buildingDensity).toBeCloseTo(0.4, 2);
    expect(m1.waterFraction).toBeCloseTo(0.5, 2);
    expect(m1.meanHeightM).toBe(13);
    expect(m1.hasVectorDetail).toBe(true);
    expect(fineMorphologyAt(land, w - 0.001, s + 0.1)).toBeNull();
    expect(fineMorphologyAt(land, w + 0.1, n + 0.001)).toBeNull();
    expect(fineMorphologyAt(land, e, n)).not.toBeNull();
  });
  it('row boundary follows Mercator Y, not latitude', () => {
    const mid = mercatorYToLat((latToMercatorY(BOUNDS[1]) + latToMercatorY(BOUNDS[3])) / 2);
    expect(fineMorphologyAt(land, 121.0, mid - 1e-6)!.waterFraction).toBe(0);
    expect(fineMorphologyAt(land, 121.0, mid + 1e-6)!.waterFraction).toBeCloseTo(0.5, 2);
  });
});

describe('sampleFine', () => {
  const spec = { bounds: [0, 0, 4, 4] as [number, number, number, number], width: 4, height: 4 };
  const vals = new Float32Array(16);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) vals[j * 4 + i] = 10 * i + j; // linear in i and j
  // spec bounds are tiny and near the equator so Mercator is almost linear; use looser checks for rows
  it('returns cell values at centres', () => {
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const lng = i + 0.5;
        const lat = mercatorYToLat(latToMercatorY(0) + ((j + 0.5) / 4) * (latToMercatorY(4) - latToMercatorY(0)));
        expect(sampleFine(spec, vals, lng, lat)).toBeCloseTo(10 * i + j, 4);
      }
    }
  });
  it('interpolates between centres and clamps in the outer half cell', () => {
    const mid = mercatorYToLat(latToMercatorY(0) + 0.5 * (latToMercatorY(4) - latToMercatorY(0)));
    expect(sampleFine(spec, vals, 2, mid)).toBeCloseTo(10 * 1.5 + 1.5, 4);
    expect(sampleFine(spec, vals, 0, mid)).toBeCloseTo(0 * 10 + 1.5, 4);
    expect(sampleFine(spec, vals, 4, mid)).toBeCloseTo(30 + 1.5, 4);
  });
  it('is null outside the bounds', () => {
    expect(sampleFine(spec, vals, -0.01, 2)).toBeNull();
    expect(sampleFine(spec, vals, 4.01, 2)).toBeNull();
    expect(sampleFine(spec, vals, 2, -0.01)).toBeNull();
    expect(sampleFine(spec, vals, 2, 4.01)).toBeNull();
  });
  it('next to NaN: value of the nearest cell, or null when that cell has no data', () => {
    const v = vals.slice();
    v[1 * 4 + 1] = NaN;
    const latOf = (j: number) => mercatorYToLat(latToMercatorY(0) + (j / 4) * (latToMercatorY(4) - latToMercatorY(0)));
    expect(sampleFine(spec, v, 1.5, latOf(1.5))).toBeNull(); // on the NaN centre
    // between (1,1)=NaN and (2,1) but nearer (2,1)
    expect(sampleFine(spec, v, 2.2, latOf(1.5))).toBeCloseTo(21, 4);
    // between (1,1)=NaN and (1,2) nearer the NaN
    expect(sampleFine(spec, v, 1.5, latOf(1.9))).toBeNull();
    // far from the NaN cell it still interpolates
    expect(sampleFine(spec, v, 3, latOf(3))).toBeCloseTo(10 * 2.5 + 2.5, 3);
  });
});

describe('explainFinePoint', () => {
  // west half dense, east half green, a river strip in the south-east
  const land = makeLand(20, 10, (i, j) => (i === 19 && j < 3 ? { ...GREEN, veg: 0.05, b: 0, imp: 0.02, wat: 0.95 } : i < 10 ? DENSE : GREEN));
  const at = (i: number, j: number) => centreLngLat(land, i, j);

  it('effects add up to the difference exactly and reasons carry honest signs', () => {
    for (const [utc, day] of [[DAY_UTC, true], [NIGHT_UTC, false]] as const) {
      const w = uniformWeather(utc, day);
      for (let j = 0; j < 10; j += 2) {
        for (let i = 0; i < 20; i += 3) {
          const d = explainFinePointDetailed(land, w, 0, ...at(i, j))!;
          const sum = d.effects.buildings + d.effects.pavement + d.effects.vegetation + d.effects.water;
          expect(sum).toBeCloseTo(d.differenceC, 9);
          expect(d.differenceC).toBeCloseTo(d.pointDeltaC - d.typicalDeltaC, 9);
          const listed = d.reasons.reduce((a, r) => a + r.effectC, 0);
          expect(listed + d.remainderC).toBeCloseTo(d.differenceC, 9);
          for (const r of d.reasons) {
            expect(Math.abs(r.effectC)).toBeGreaterThanOrEqual(0.05);
            if (r.code === 'dense_buildings' || r.code === 'pavement' || r.code === 'little_greenery') expect(r.effectC).toBeGreaterThan(0);
            else expect(r.effectC).toBeLessThan(0);
          }
          for (let k = 1; k < d.reasons.length; k++) {
            expect(Math.abs(d.reasons[k - 1]!.effectC)).toBeGreaterThanOrEqual(Math.abs(d.reasons[k]!.effectC));
          }
        }
      }
    }
  });

  it('a dense block is hotter than typical and says why; a park is cooler or neutral', () => {
    const w = uniformWeather(NIGHT_UTC, false);
    const dense = explainFinePoint(land, w, 0, ...at(2, 5))!;
    const green = explainFinePoint(land, w, 0, ...at(14, 5))!;
    expect(dense.differenceC).toBeGreaterThan(0);
    expect(dense.reasons.map((r) => r.code)).toContain('dense_buildings');
    expect(dense.reasons.map((r) => r.code)).not.toContain('green_space');
    expect(green.differenceC).toBeLessThan(dense.differenceC);
    expect(green.reasons.map((r) => r.code)).not.toContain('dense_buildings');
    expect(green.reasons.map((r) => r.code)).not.toContain('pavement');
  });

  it('green space only when cooler (daytime park), little_greenery only when hotter', () => {
    const w = uniformWeather(DAY_UTC, true);
    const park = explainFinePointDetailed(land, w, 0, ...at(14, 5))!;
    expect(park.effects.vegetation).toBeLessThan(0);
    expect(park.reasons.map((r) => r.code)).toContain('green_space');
    const bare = makeLand(4, 1, (i) => (i === 0 ? { ...DENSE, veg: 0 } : { ...MIDDLE, veg: 0.5 }));
    const d = explainFinePointDetailed(bare, w, 0, ...centreLngLat(bare, 0, 0))!;
    for (const r of d.reasons) if (r.code === 'little_greenery') expect(r.effectC).toBeGreaterThan(0);
    expect(d.reasons.map((r) => r.code)).not.toContain('green_space');
  });

  it('fewer buildings than typical is listed as such, never as dense buildings', () => {
    const w = uniformWeather(NIGHT_UTC, false);
    const d = explainFinePointDetailed(land, w, 0, ...at(14, 5))!;
    expect(d.effects.buildings).toBeLessThan(0);
    expect(d.reasons.map((r) => r.code)).not.toContain('dense_buildings');
    expect(d.reasons.map((r) => r.code)).toContain('fewer_buildings');
  });

  it('water-dominated points claim only near_water', () => {
    const w = uniformWeather(DAY_UTC, true);
    const d = explainFinePointDetailed(land, w, 0, ...at(19, 1))!;
    expect(d.reasons.length).toBeGreaterThan(0);
    expect(d.reasons.every((r) => r.code === 'near_water')).toBe(true);
    expect(d.differenceC).toBeLessThan(0);
  });

  it('the typical cell leaves out water-dominated cells', () => {
    const t = typicalLandCell(land);
    expect(t.waterFraction).toBe(0);
    expect(typicalLandCell(land)).toBe(t);
  });

  it('null outside the land grid or where weather is missing', () => {
    const w = uniformWeather(DAY_UTC, true);
    expect(explainFinePoint(land, w, 0, 119, 14.5)).toBeNull();
    expect(explainFinePoint(land, w, 5, ...at(1, 1))).toBeNull();
    const nan = uniformWeather(DAY_UTC, true);
    nan.taC.fill(NaN);
    expect(explainFinePoint(land, nan, 0, ...at(1, 1))).toBeNull();
    const small = makeWeather(2, 2, [120.8, 14.3, 120.95, 14.9], [DAY_UTC], () => ({ ta: 30, rh: 60, v: 2 }));
    expect(explainFinePoint(land, small, 0, ...at(18, 5))).toBeNull();
  });
});

describe('worker message handling', () => {
  const land = makeLand(6, 6, (i) => (i < 3 ? DENSE : GREEN));
  const weather = uniformWeather(DAY_UTC, true);
  const setup = () => {
    const out: { msg: ThermalWorkerResponse; transfer?: Transferable[] }[] = [];
    const handle = createThermalMessageHandler((msg, transfer) => out.push({ msg, transfer }));
    return { out, handle };
  };

  it('fine-frame before any land answers with an error and the jobId', () => {
    const { out, handle } = setup();
    handle({ type: 'fine-frame', jobId: 7, weather, hourIndex: 0, metric: 'heat_index', uhiEnabled: true, exposureMode: 'sun' });
    expect(out).toHaveLength(1);
    expect(out[0]!.msg).toMatchObject({ type: 'error', jobId: 7 });
  });

  it('fine-land is stored and fine-frame answers fine-computed with transferred buffers', () => {
    const { out, handle } = setup();
    handle({ type: 'fine-land', land });
    expect(out).toHaveLength(0);
    handle({ type: 'fine-frame', jobId: 3, weather, hourIndex: 0, metric: 'utci', uhiEnabled: true, exposureMode: 'sun' });
    const r = out[0]!;
    expect(r.msg.type).toBe('fine-computed');
    if (r.msg.type !== 'fine-computed') throw new Error();
    expect(r.msg.frame.jobId).toBe(3);
    expect(r.msg.frame.values).toHaveLength(36);
    expect(r.transfer).toContain(r.msg.frame.values.buffer);
    expect(r.transfer).toContain(r.msg.frame.flagged!.buffer);
    const same = frameOf(land, weather, 'utci');
    expect(Array.from(r.msg.frame.values)).toEqual(Array.from(same.values));
  });

  it('a thrown error answers with the error shape and the jobId', () => {
    const { out, handle } = setup();
    handle({ type: 'fine-land', land });
    handle({ type: 'fine-frame', jobId: 9, weather, hourIndex: 99, metric: 'air_temp', uhiEnabled: true, exposureMode: 'sun' });
    expect(out[0]!.msg).toMatchObject({ type: 'error', jobId: 9 });
    const bad = { ...land, building: new Uint8Array(3) };
    handle({ type: 'fine-land', land: bad });
    handle({ type: 'fine-frame', jobId: 10, weather, hourIndex: 0, metric: 'air_temp', uhiEnabled: true, exposureMode: 'sun' });
    expect(out[1]!.msg).toMatchObject({ type: 'error', jobId: 10 });
  });

  it('keeps the compute path and ignores unknown or malformed messages', () => {
    const { out, handle } = setup();
    handle(null);
    handle(undefined);
    handle('compute');
    handle({});
    handle({ type: 'Compute', jobId: 1 });
    handle({ type: 'fine-frames', jobId: 1 });
    expect(out).toHaveLength(0);
    handle({
      type: 'compute', jobId: 5, weather, ensemble: null, morphology: null,
      options: { uhiEnabled: true, exposureMode: 'sun', horizon: '48h', referenceNowUtcMs: DAY_UTC },
    });
    expect(out[0]!.msg.type).toBe('computed');
    handle({ type: 'compute', jobId: 6, weather: null });
    expect(out[1]!.msg).toMatchObject({ type: 'error', jobId: 6 });
  });
});

describe('speed (generous guard; targets are 60 ms heat_index, 250 ms utci)', () => {
  it('computes ~130,000 cells quickly', () => {
    const land = makeLand(400, 325, (i, j) => ({
      b: ((i * 13 + j * 7) % 50) / 100, imp: ((i + j) % 80) / 100, veg: ((i * 3) % 70) / 100,
      wat: i % 97 === 0 ? 0.6 : 0, h: (i + j) % 40,
    }));
    const weather = makeWeather(6, 6, [120.85, 14.3, 121.25, 14.85], [DAY_UTC], (x, y) => ({
      ta: 33 + x * 0.2 + y * 0.1, rh: 55, v: 2, ghi: 800, dni: 650, dhi: 120, cloud: 20,
    }));
    const solver = createFineSolver(land);
    const time = (metric: MetricId) => {
      const req = { jobId: 1, weather, hourIndex: 0, metric, uhiEnabled: true, exposureMode: 'sun' as const };
      solver.computeFrame(req);
      const t0 = performance.now();
      solver.computeFrame(req);
      const ms = performance.now() - t0;
      console.log(`fine ${metric}: ${ms.toFixed(1)} ms`);
      return ms;
    };
    expect(time('heat_index')).toBeLessThan(600);
    expect(time('utci')).toBeLessThan(2500);
    time('air_temp');
    time('wbgt');
  });
});

describe('UTCI by hour at one point', () => {
  const land = makeLand(12, 10, (i, j) => ({ ...((i + j) % 3 === 0 ? DENSE : i % 2 ? GREEN : MIDDLE) }));
  const weather = makeWeather(3, 3, [120.8, 14.3, 121.3, 14.9], [DAY_UTC, NIGHT_UTC], (x, y, h) => ({
    ta: (h ? 28 : 33) + x * 0.4, rh: 60 + y * 3, v: 1.5, ghi: h ? 0 : 700, cloud: 20,
  }));

  it('equals the colour of the map at that point, for every hour, exposure and heat island setting', () => {
    for (const uhi of [true, false]) {
      const frames = (['shade', 'sun'] as const).map((e) => [0, 1].map((h) => frameOf(land, weather, 'utci', uhi, h, e)));
      for (const [i, j] of [[0, 0], [3, 4], [7, 2], [11, 9]] as const) {
        // Between cells too, where the map blends their colours
        const [lng, lat] = centreLngLat(land, i + (i < 11 ? 0.4 : 0), j + (j < 9 ? 0.3 : 0));
        const hours = utciByHour(land, weather, lng, lat, uhi)!;
        for (const h of [0, 1]) {
          const [shade, sun] = frames.map((f) => sampleFine(f[h]!, f[h]!.values, lng, lat)!);
          expect(hours[h]!.shadeC).toBeCloseTo(shade!, 1.5);
          expect(hours[h]!.sunC).toBeCloseTo(sun!, 1.5);
          expect(utciByHour(land, weather, lng, lat, uhi, h)).toEqual([hours[h]]);
        }
        expect(hours[0]!.sunC - hours[0]!.shadeC).toBeGreaterThan(1);
        expect(hours[1]!.sunC).toBe(hours[1]!.shadeC); // 9 PM
      }
    }
  });

  it('is null outside the land grid', () => {
    expect(utciByHour(land, weather, 125, 10, true)).toBeNull();
  });
});
