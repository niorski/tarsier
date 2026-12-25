import { describe, expect, it } from 'vitest';
import { METRO_MANILA_BOUNDS as METRO } from '../../src/data/metroManila';
import { computeHeatIndexC } from '../../src/thermal/indices';
import { dewPointC } from '../../src/thermal/psychrometrics';
import { STATION_CORRECTION, correctionShare, correctToStations } from '../../src/thermal/stationCorrection';

const manila = (hour: number) => Date.UTC(2026, 3, 15, hour - 8);
const one = (ta: number, rh: number, hour: number, share = 1) => {
  const out = correctToStations(Float32Array.of(ta), Float32Array.of(rh), [manila(hour)], [share]);
  return { ta: out.taC[0]!, rh: out.rhPct[0]! };
};

describe('correction to the Metro Manila stations', () => {
  it('is full in the metro, fades out and is gone far away', () => {
    expect(correctionShare(121.02, 14.51, METRO)).toBe(1); // airport
    expect(correctionShare(121.04, 14.65, METRO)).toBe(1); // Science Garden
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

  it('adds the published amounts by day and by night, with no jump between them', () => {
    const day = one(32, 60, 14);
    expect(day.ta - 32).toBeCloseTo(STATION_CORRECTION.day.airC, 4);
    expect(dewPointC(day.ta, day.rh) - dewPointC(32, 60)).toBeCloseTo(STATION_CORRECTION.day.dewPointC, 3);
    const night = one(26, 85, 2);
    expect(night.ta - 26).toBeCloseTo(STATION_CORRECTION.night.airC, 4);
    expect(dewPointC(night.ta, night.rh) - dewPointC(26, 85)).toBeCloseTo(STATION_CORRECTION.night.dewPointC, 3);
    for (const h of [7, 8, 9, 19, 20, 21]) {
      const ta = one(28, 75, h).ta - 28;
      expect(ta).toBeGreaterThanOrEqual(STATION_CORRECTION.night.airC - 1e-4);
      expect(ta).toBeLessThanOrEqual(STATION_CORRECTION.day.airC + 1e-4);
    }
    expect(one(28, 75, 8).ta - one(28, 75, 7).ta).toBeLessThan(0.25);
    // About 3 °C on the heat index of a hot afternoon
    const rise = computeHeatIndexC(day.ta, day.rh) - computeHeatIndexC(32, 60);
    expect(rise).toBeGreaterThan(2.5);
    expect(rise).toBeLessThan(4);
  });

  it('keeps humidity at 100% at most, missing values missing, and the input as it was', () => {
    expect(one(24, 100, 2).rh).toBeLessThanOrEqual(100);
    const ta = Float32Array.of(30, NaN, 30, 30);
    const rh = Float32Array.of(70, 70, NaN, 70);
    const out = correctToStations(ta, rh, [manila(12)], [1, 1, 1, 0]);
    expect(out.taC[1]).toBeNaN();
    expect(out.rhPct[1]).toBe(70);
    expect(out.taC[2]).toBeGreaterThan(31);
    expect(out.rhPct[2]).toBeNaN();
    expect([out.taC[3], out.rhPct[3]]).toEqual([30, 70]);
    expect([ta[0], rh[0]]).toEqual([30, 70]);
  });
});
