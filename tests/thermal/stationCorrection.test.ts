import { describe, expect, it } from 'vitest';
import { METRO_MANILA_BOUNDS as METRO } from '../../src/data/metroManila';
import { interpolateBilinearMercator } from '../../src/thermal/interpolate';
import { dewPointC } from '../../src/thermal/psychrometrics';
import {
  airportShare,
  correctedMetroWeather,
  correctionShare,
  correctToStations,
  dayStep,
  STATIONS,
  stationFit,
  STEPS_PER_DAY,
  yearStep,
  type StationDay,
} from '../../src/thermal/stationCorrection';
import type { RawWeatherGridPayload } from '../../src/thermal/workerTypes';

const { airport, scienceGarden } = STATIONS;
const HOUR = 3_600_000;
const manila = (hour: number) => Date.UTC(2026, 3, 15) + (hour - 8) * HOUR;
const FIT = stationFit(null, manila(12));
const one = (ta: number, rh: number, v: number, hour: number, at: { lng: number; lat: number } = airport, share = 1) => {
  const out = correctToStations(
    { taC: Float32Array.of(ta), rhPct: Float32Array.of(rh), v10Ms: Float32Array.of(v) },
    [manila(hour)],
    [{ ...at, share }],
    FIT
  );
  return { ta: out.taC[0]!, rh: out.rhPct[0]!, v: out.v10Ms[0]! };
};

describe('correction to the Metro Manila stations', () => {
  it('is full in the metro, fades out and is gone far away', () => {
    expect(correctionShare(airport.lng, airport.lat, METRO)).toBe(1);
    expect(correctionShare(scienceGarden.lng, scienceGarden.lat, METRO)).toBe(1);
    const south = [14.33, 14.2, 14.0, 13.8, 13.6, 13.4].map((lat) => correctionShare(121, lat, METRO));
    expect(south[0]).toBe(1);
    expect(south.at(-1)).toBe(0);
    for (let i = 1; i < south.length; i++) expect(south[i]!).toBeLessThanOrEqual(south[i - 1]!);
    expect(south[3]!).toBeGreaterThan(0);
    expect(south[3]!).toBeLessThan(1);
    expect(correctionShare(123.89, 10.32, METRO)).toBe(0); // Cebu
    // Every forecast point next to the metro is corrected in full, however far apart the points are
    expect(correctionShare(121.16 + 0.9, 14.5, METRO, 0.94)).toBe(1);
    // World views have no point near enough to stand for the city
    expect(correctionShare(125, 14.5, METRO, 51)).toBe(0);
  });

  it('gives each station its own amounts for air, humidity and wind, for the time of day', () => {
    for (const [place, day] of [[airport, FIT.airport], [scienceGarden, FIT.scienceGarden]] as const) {
      for (let step = 0; step < STEPS_PER_DAY; step++) {
        const [air, dew, wind] = day[step]!;
        const out = one(29, 65, 3, 2 + step * 3, place);
        expect(out.ta - 29).toBeCloseTo(air, 4);
        expect(dewPointC(out.ta, out.rh) - dewPointC(29, 65)).toBeCloseTo(dew, 2);
        expect(out.v).toBeCloseTo(3 * wind, 4);
      }
    }
  });

  it('changes without a jump through the day, midnight included', () => {
    for (let h = 0; h < 24; h += 0.25) {
      const [a, b] = [one(28, 75, 3, h), one(28, 75, 3, h + 0.25)];
      expect(Math.abs(a.ta - b.ta)).toBeLessThan(0.15);
      expect(Math.abs(a.v - b.v)).toBeLessThan(0.15);
    }
    expect(dayStep(manila(0.5))).toEqual([7, 0, 0.5]);
    expect(dayStep(manila(14))).toEqual([4, 5, 0]);
  });

  it('blends the stations by distance in between', () => {
    expect(airportShare(airport.lng, airport.lat)).toBe(1);
    expect(airportShare(scienceGarden.lng, scienceGarden.lat)).toBe(0);
    const makati = airportShare(121.02, 14.555);
    expect(makati).toBeGreaterThan(0.6);
    expect(makati).toBeLessThan(0.9);
    const [a, m, g] = [airport, { lng: 121.02, lat: 14.555 }, scienceGarden].map((p) => one(28, 75, 3, 2, p).ta);
    expect(m!).toBeLessThan(a!);
    expect(m!).toBeGreaterThan(g!);
  });

  it('keeps humidity at 100% at most, missing values missing, and the input as it was', () => {
    expect(one(24, 100, 2, 2).rh).toBeLessThanOrEqual(100);
    const input = {
      taC: Float32Array.of(30, NaN, 30, 30, 30),
      rhPct: Float32Array.of(70, 70, NaN, 70, 70),
      v10Ms: Float32Array.of(3, 3, 3, 3, NaN),
    };
    const places = [1, 1, 1, 0, 1].map((share) => ({ ...airport, share }));
    const out = correctToStations(input, [manila(12)], places, FIT);
    expect(out.taC[1]).toBeNaN();
    expect(out.rhPct[1]).toBe(70);
    expect(out.taC[2]).toBeGreaterThan(30);
    expect(out.rhPct[2]).toBeNaN();
    expect([out.taC[3], out.rhPct[3], out.v10Ms[3]]).toEqual([30, 70, 3]);
    expect(out.v10Ms[4]).toBeNaN();
    expect([input.taC[0], input.rhPct[0], input.v10Ms[0]]).toEqual([30, 70, 3]);
  });
});

describe('amounts for both stations', () => {
  it('follow the airport reports, with the usual difference to Science Garden', () => {
    const reported: StationDay = FIT.airport.map(([a, d, w]) => [a - 0.7, d + 0.2, w * 0.6] as const);
    const now = stationFit(reported, manila(12));
    expect(now.airport).toEqual(reported);
    now.scienceGarden.forEach(([a, d, w], i) => {
      const [a0, d0, w0] = FIT.scienceGarden[i]!;
      expect([a - a0, d - d0, w / w0].map((v) => Number(v.toFixed(6)))).toEqual([-0.7, 0.2, 0.6]);
    });
  });

  it('move smoothly from month to month and over New Year', () => {
    expect(yearStep(Date.UTC(2026, 6, 16, 4) - 8 * HOUR)).toEqual([6, 7, 0]); // the middle of July
    expect(yearStep(Date.UTC(2026, 11, 31, 4)).slice(0, 2)).toEqual([11, 0]);
    expect(yearStep(Date.UTC(2027, 0, 1, 4)).slice(0, 2)).toEqual([11, 0]);
    let last = stationFit(null, Date.UTC(2026, 0, 1, 4)).scienceGarden[0]![0];
    for (let d = 1; d <= 366; d++) {
      const air = stationFit(null, Date.UTC(2026, 0, 1 + d, 4)).scienceGarden[0]![0];
      expect(Math.abs(air - last)).toBeLessThan(0.05);
      last = air;
    }
  });
});

describe('corrected forecast on closer points over the metro', () => {
  /** Forecast points about 25 km apart, warmer to the east */
  const width = 4;
  const height = 4;
  const lngs = Float32Array.from({ length: 16 }, (_, i) => 120.7 + (i % width) * 0.25);
  const lats = Float32Array.from({ length: 16 }, (_, i) => 14.2 + Math.floor(i / width) * 0.25);
  const make = (change?: (r: RawWeatherGridPayload) => void): RawWeatherGridPayload => {
    const fill = (v: number) => new Float32Array(32).fill(v);
    const raw: RawWeatherGridPayload = {
      bounds: [120.7, 14.2, 121.45, 14.95], width, height, zoom: 10, lats, lngs, elevationsM: new Float32Array(16),
      timestampsUtcMs: Float64Array.of(manila(2), manila(14)), hourlyIsoUtc: ['', ''],
      taC: Float32Array.from({ length: 32 }, (_, i) => 28 + (i % width)), rhPct: fill(70), v10Ms: fill(3),
      ghiWm2: fill(400), dniWm2: fill(300), dhiWm2: fill(100), cloudCoverPct: fill(40),
    };
    change?.(raw);
    return raw;
  };
  const at = (w: RawWeatherGridPayload, field: 'taC' | 'v10Ms' | 'ghiWm2', p: { lng: number; lat: number }, h = 0) =>
    interpolateBilinearMercator(
      w[field].subarray(h * w.width * w.height, (h + 1) * w.width * w.height), w.width, w.height, w.bounds, p.lng, p.lat
    )!;

  it('gives each station its own amounts, though both sit between the same forecast points', () => {
    const raw = make();
    const metro = correctedMetroWeather(raw, METRO, FIT)!;
    for (const [place, day] of [[airport, FIT.airport], [scienceGarden, FIT.scienceGarden]] as const) {
      for (const [h, step] of [[0, 0], [1, 4]] as const) {
        // The points are 5 km apart, so a station's own amounts are blunted a little
        expect(Math.abs(at(metro, 'taC', place, h) - at(raw, 'taC', place, h) - day[step]![0])).toBeLessThan(0.15);
        expect(Math.abs(at(metro, 'v10Ms', place, h) / 3 - day[step]![2])).toBeLessThan(0.05);
      }
      expect(at(metro, 'ghiWm2', place)).toBeCloseTo(400, 2);
    }
    expect(raw.taC[0]).toBe(28);
    expect(metro.bounds[0]).toBeGreaterThanOrEqual(METRO[0] - 1e-6);
  });

  it('leaves out a missing forecast point as the map does, and stays empty without any', () => {
    const hole = correctedMetroWeather(make((r) => (r.taC[1 * width + 1] = NaN)), METRO, FIT)!;
    expect(Number.isFinite(at(hole, 'taC', airport))).toBe(true);
    const none = correctedMetroWeather(make((r) => r.v10Ms.fill(NaN)), METRO, FIT)!;
    expect(none.taC.every(Number.isNaN)).toBe(true);
  });

  it('is left out where the forecast does not reach the metro', () => {
    expect(correctedMetroWeather(make((r) => (r.bounds = [123.7, 10.2, 124, 10.5])), METRO, FIT)).toBeNull();
  });
});
