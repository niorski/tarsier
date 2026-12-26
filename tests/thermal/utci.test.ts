import { describe, expect, it } from 'vitest';
import { computeUTCI } from '../../src/thermal/utci';
import goldenVectors from './fixtures/utci_golden.json';

/** The published names of the ten classes, coldest first; the app words them more simply */
const CLASS_IDS = [
  'extreme cold stress', 'very strong cold stress', 'strong cold stress', 'moderate cold stress', 'slight cold stress',
  'no thermal stress', 'moderate heat stress', 'strong heat stress', 'very strong heat stress', 'extreme heat stress',
];

describe('Bröde (2012) UTCI polynomial & clamping validation', () => {
  it('matches all 24 pythermalcomfort reference vectors within ±0.05 °C', () => {
    for (const v of goldenVectors) {
      const res = computeUTCI(v.ta, v.tmrt, v.v10, v.rh);
      const diff = Math.abs(res.utciC - v.expected_utci);
      expect(diff, `${v.name}: got ${res.utciC}, expected ${v.expected_utci}`).toBeLessThanOrEqual(
        0.05
      );
      expect(res.category.id).toBe(CLASS_IDS.indexOf(v.stress_category.toLowerCase()) - 5);
    }
  });

  it('clamps calm wind < 0.5 m/s identically to v10 = 0.5 m/s without NaN', () => {
    const calm = computeUTCI(25, 25, 0.0, 50);
    const bound = computeUTCI(25, 25, 0.5, 50);
    expect(calm.utciC).toBeCloseTo(bound.utciC, 6);
    expect(calm.clamped).toBe(true);
    expect(calm.flags.wind_calm_clamped).toBe(true);
    expect(Number.isFinite(calm.utciC)).toBe(true);
  });

  it('clamps high wind > 17.0 m/s to 17.0 m/s and raises wind_high_clamped flag', () => {
    const extreme = computeUTCI(10, 10, 30.0, 50);
    const bound = computeUTCI(10, 10, 17.0, 50);
    expect(extreme.utciC).toBeCloseTo(bound.utciC, 6);
    expect(extreme.clamped).toBe(true);
    expect(extreme.flags.wind_high_clamped).toBe(true);
  });

  it('clamps out-of-range Ta, delta Tmrt, and vapor pressure pa with explicit flags', () => {
    const hotExtreme = computeUTCI(58, 140, 1.0, 99);
    expect(hotExtreme.clamped).toBe(true);
    expect(hotExtreme.flags.ta_out_of_range).toBe(true);
    expect(hotExtreme.flags.dmrt_out_of_range).toBe(true);
    expect(hotExtreme.flags.pa_out_of_range).toBe(true);
    expect(Number.isFinite(hotExtreme.utciC)).toBe(true);

    const coldExtreme = computeUTCI(-60, -100, 2.0, 20);
    expect(coldExtreme.clamped).toBe(true);
    expect(coldExtreme.flags.ta_out_of_range).toBe(true);
    expect(coldExtreme.flags.dmrt_out_of_range).toBe(true);
    expect(Number.isFinite(coldExtreme.utciC)).toBe(true);
  });

  it('classifies all 10 official UTCI stress categories cleanly', () => {
    expect(computeUTCI(-43, -43, 1.0, 40).category.id).toBe(-5);
    expect(computeUTCI(-26, -26, 2.0, 60).category.id).toBe(-4);
    expect(computeUTCI(-10, -10, 3.0, 70).category.id).toBe(-3);
    expect(computeUTCI(-1, -1, 2.5, 60).category.id).toBe(-2);
    expect(computeUTCI(5, 5, 1.5, 50).category.id).toBe(-1);
    expect(computeUTCI(20, 20, 0.5, 50).category.id).toBe(0);
    expect(computeUTCI(28, 32, 1.2, 55).category.id).toBe(1);
    expect(computeUTCI(32, 42, 1.0, 60).category.id).toBe(2);
    expect(computeUTCI(38, 52, 1.0, 60).category.id).toBe(3);
    expect(computeUTCI(45, 72, 1.0, 60).category.id).toBe(4);
  });

  it('returns NaN with a missing_input flag instead of inventing inputs', () => {
    for (const args of [
      [NaN, 30, 2, 60],
      [30, NaN, 2, 60],
      [30, 30, NaN, 60],
      [30, 30, 2, NaN],
    ] as const) {
      const res = computeUTCI(args[0], args[1], args[2], args[3]);
      expect(Number.isNaN(res.utciC)).toBe(true);
      expect(res.flags.missing_input).toBe(true);
    }
    expect(computeUTCI(30, 30, 2, 60).flags.missing_input).toBe(false);
  });
});
