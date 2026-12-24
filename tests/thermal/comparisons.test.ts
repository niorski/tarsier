import { describe, expect, it } from 'vitest';
import { COPY } from '../../src/components/copy';
import { HEAT_INDEX_LEVELS } from '../../src/thermal/constants';

describe('everyday comparisons', () => {
  it('gives every level a short scene of its own beside its safety guidance', () => {
    for (const level of HEAT_INDEX_LEVELS) {
      expect(level.guidance.length, level.id).toBeGreaterThan(0);
      expect(level.comparison.length, level.id).toBeGreaterThan(0);
      expect(level.comparison.length, level.id).toBeLessThanOrEqual(50);
      // A feeling, never a measurement
      expect(level.comparison).not.toMatch(/\d|°|degrees/);
    }
    expect(new Set(HEAT_INDEX_LEVELS.map((l) => l.comparison)).size).toBe(HEAT_INDEX_LEVELS.length);
  });

  it('is always worded as a feeling', () => {
    expect(COPY.card.comparison('a cool January morning')).toBe('Feels a bit like a cool January morning.');
  });
});
