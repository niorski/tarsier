import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  airportAmounts,
  airportPoints,
  forecastAt,
  humidityPct,
  readings,
  stepOf,
  // @ts-expect-error a plain script without types
} from '../../scripts/station-job/refresh.mjs';
import { parseStationReport } from '../../src/data/stationReport';
import { saturationVaporPressureKPa } from '../../src/thermal/psychrometrics';

const NOW = Date.UTC(2026, 11, 26, 2);
const LAST = NOW / 3_600_000;
const HOURS = Array.from({ length: 384 }, (_, i) => LAST - i);
const reports = HOURS.map((h) => ({ obsTime: h * 3600, temp: 28, dewp: 23, wspd: 6 }));
const forecast = new Map(HOURS.map((h) => [h, { air: 27, dew: 22.5, wind: 4 }]));

describe('hourly job for the airport station', () => {
  it('works out what the app expects', () => {
    const airport = airportAmounts(readings(reports), forecast);
    // 1 °C measured above the forecast, plus what the neighbourhood detail takes off by night and by day
    expect(airport[0]).toEqual([1.4, 0.5, 0.77]);
    expect(airport[4]).toEqual([1.2, 0.5, 0.77]);
    expect(parseStationReport({ version: 1, updatedUtcMs: NOW, airport, latest: null }, NOW)?.airport).toEqual(airport);
  });

  it('puts the hours in the same steps as the app', () => {
    const local = (h: number) => (h - 8 + 24) % 24;
    expect([1, 2, 3, 4, 13, 14, 15, 22, 23, 0].map((h) => stepOf(local(h)))).toEqual([0, 0, 0, 1, 4, 4, 4, 7, 7, 7]);
  });

  it('uses only sound reports on the hour, the newest of each', () => {
    const seen = readings([
      { obsTime: LAST * 3600 + 300, temp: 30, dewp: 24, wspd: 5 },
      { obsTime: LAST * 3600, temp: 29, dewp: 24, wspd: 5 },
      { obsTime: LAST * 3600 - 1800, temp: 29, dewp: 24, wspd: 5 },
      { obsTime: (LAST - 1) * 3600, temp: null, dewp: 24, wspd: 5 },
      { obsTime: (LAST - 2) * 3600, temp: 20, dewp: 24, wspd: 5 },
    ]);
    expect([...seen.keys()]).toEqual([LAST]);
    expect(seen.get(LAST)).toMatchObject({ air: 30, dew: 24 });
    expect(seen.get(LAST).wind).toBeCloseTo(2.572, 3);
  });

  it('stops instead of publishing on little or strange data', () => {
    expect(() => airportAmounts(readings(reports.slice(0, 96)), forecast)).toThrow(/readings for step/);
    const strange = readings(reports.map((r) => ({ ...r, temp: 40 })));
    expect(() => airportAmounts(strange, forecast)).toThrow(/out of range/);
  });

  it('blends the forecast points as the app does and leaves out hours with a gap', () => {
    const views = JSON.parse(readFileSync('scripts/forecast-margin/app_points.json', 'utf8'));
    const points = airportPoints(views) as Array<{ lat: number; lng: number; weight: number }>;
    expect(points.reduce((sum, p) => sum + p.weight, 0)).toBeCloseTo(1, 2);
    const place = (air: Array<number | null>) => ({
      hourly: { time: [3600, 7200], temperature_2m: air, dew_point_2m: [20, 20], wind_speed_10m: [2, 2] },
    });
    const out = forecastAt([place([20, 20]), place([30, null])], [0.25, 0.75]);
    expect([...out.keys()]).toEqual([1]);
    expect(out.get(1).air).toBe(27.5);
  });

  it('gives the same humidity as the app, to a whole per cent or so', () => {
    for (const [t, d] of [[29, 23], [25, 24], [33, 21]] as const) {
      expect(Math.abs(humidityPct(t, d) - (100 * saturationVaporPressureKPa(d)) / saturationVaporPressureKPa(t))).toBeLessThan(0.5);
    }
  });
});
