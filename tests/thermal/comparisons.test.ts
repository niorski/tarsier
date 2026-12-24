import { describe, expect, it } from 'vitest';
import { COPY } from '../../src/components/copy';
import { classifyHeatIndex, comparisonFor, HEAT_COMPARISONS, HEAT_INDEX_LEVELS } from '../../src/thermal/constants';

describe('everyday objects for the heat index', () => {
  it('covers every temperature once, with no gap and no overlap', () => {
    expect(HEAT_COMPARISONS[0]!.minC).toBe(-Infinity);
    expect(HEAT_COMPARISONS.at(-1)!.maxC).toBe(Infinity);
    for (let i = 1; i < HEAT_COMPARISONS.length; i++) {
      expect(HEAT_COMPARISONS[i]!.minC).toBe(HEAT_COMPARISONS[i - 1]!.maxC);
    }
  });

  it('changes object exactly at each edge', () => {
    for (const { minC, object } of HEAT_COMPARISONS.slice(1)) {
      expect(comparisonFor(minC)).toBe(object);
      expect(comparisonFor(minC - 0.01)).not.toBe(object);
    }
  });

  it('never lets an object span two heat levels', () => {
    const edges = HEAT_COMPARISONS.map((c) => c.minC);
    for (const level of HEAT_INDEX_LEVELS) expect(edges, level.id).toContain(level.minC);
    for (const c of HEAT_COMPARISONS) {
      const from = Number.isFinite(c.minC) ? c.minC : -40;
      const to = Number.isFinite(c.maxC) ? c.maxC - 0.01 : 80;
      expect(classifyHeatIndex(from)).toBe(classifyHeatIndex(to));
    }
  });

  it('uses short objects of their own, never numbers', () => {
    for (const { object } of HEAT_COMPARISONS) {
      expect(object.length, object).toBeLessThanOrEqual(40);
      expect(object).not.toMatch(/\d|°|degrees/);
    }
    expect(new Set(HEAT_COMPARISONS.map((c) => c.object)).size).toBe(HEAT_COMPARISONS.length);
  });

  it('says nothing without a value', () => {
    expect(comparisonFor(NaN)).toBeNull();
  });

  it('is worded as a feeling', () => {
    expect(COPY.card.comparison('a warm cup of water')).toBe('Feels like a warm cup of water.');
  });
});
