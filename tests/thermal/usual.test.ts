import { describe, expect, it } from 'vitest';
import { STATIONS } from '../../src/thermal/stationCorrection';
import { describeVersusUsual, usualShadeUtciC, versusUsual } from '../../src/thermal/usual';
import type { RawWeatherGridPayload } from '../../src/thermal/workerTypes';

const HOUR = 3_600_000;
const manila = (month: number, day: number, hour: number) => Date.UTC(2026, month - 1, day, hour - 8);
const { airport, scienceGarden } = STATIONS;

/** The same weather everywhere around the metro, for ten days from 26 December */
function weather(taC: number): RawWeatherGridPayload {
  const hours = 240;
  const fill = (v: number) => new Float32Array(hours * 4).fill(v);
  const start = manila(12, 26, 0);
  return {
    bounds: [120.9, 14.3, 121.2, 14.8], width: 2, height: 2, zoom: 11,
    lats: Float32Array.of(14.3, 14.3, 14.8, 14.8), lngs: Float32Array.of(120.9, 121.2, 120.9, 121.2),
    elevationsM: new Float32Array(4),
    timestampsUtcMs: Float64Array.from({ length: hours }, (_, h) => start + h * HOUR), hourlyIsoUtc: [],
    taC: fill(taC), rhPct: fill(75), v10Ms: fill(2), ghiWm2: fill(0), dniWm2: fill(0), dhiWm2: fill(0), cloudCoverPct: fill(50),
  };
}

describe('usual UTCI for the date and hour', () => {
  it('is what the season and the hour suggest, at both stations', () => {
    for (const s of [airport, scienceGarden]) {
      const at = (m: number, h: number) => usualShadeUtciC(s.lng, s.lat, manila(m, 15, h));
      expect(at(5, 14)).toBeGreaterThan(at(1, 14) + 3); // May is hotter than January
      expect(at(1, 14)).toBeGreaterThan(at(1, 5) + 4); // the afternoon is hotter than dawn
      expect(at(1, 5)).toBeGreaterThan(20);
      expect(at(5, 14)).toBeLessThan(40);
    }
  });

  it('changes smoothly through the day and the year, and between the stations', () => {
    for (let h = 0; h < 24 * 366; h++) {
      const t = manila(1, 1, 0) + h * HOUR;
      expect(Math.abs(usualShadeUtciC(121, 14.5, t + HOUR) - usualShadeUtciC(121, 14.5, t))).toBeLessThan(1.6);
    }
    const t = manila(12, 26, 2);
    const [a, g] = [airport, scienceGarden].map((s) => usualShadeUtciC(s.lng, s.lat, t));
    const makati = usualShadeUtciC(121.02, 14.555, t);
    expect(makati).toBeGreaterThan(Math.min(a!, g!));
    expect(makati).toBeLessThan(Math.max(a!, g!));
  });

  it('is put in words, never "usual" for a clear difference', () => {
    expect([-4, -2, -1, 0, 1.4, 1.5, 3].map(describeVersusUsual)).toEqual([
      'much_cooler', 'cooler', 'usual', 'usual', 'usual', 'warmer', 'much_warmer',
    ]);
    expect(describeVersusUsual(NaN)).toBeNull();
  });
});

describe('an hour compared with usual', () => {
  const now = manila(12, 26, 0);
  const at = (taC: number, hour: number) => versusUsual(weather(taC), hour, 121.02, 14.555, now);

  it('says cooler for a chilly evening and warmer for a hot one', () => {
    expect(at(21, 20)).toBe('much_cooler');
    expect(at(27, 20)).toBe('usual');
    expect(at(31, 20)).toBe('much_warmer');
  });

  it('says nothing more than six days ahead, or without weather', () => {
    expect(at(21, 6 * 24)).not.toBeNull();
    expect(at(21, 6 * 24 + 1)).toBeNull();
    expect(at(NaN, 20)).toBeNull();
    expect(versusUsual(weather(25), 20, 123.9, 10.3, now)).toBeNull(); // Cebu
  });
});
