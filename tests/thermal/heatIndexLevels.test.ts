import { describe, expect, it } from 'vitest';
import { buildColormapLUT, LUT_SIZE, scalarColor } from '../../src/thermal/colormaps';
import { classifyHeatIndex, HEAT_INDEX_LEVELS, scalarMetadata } from '../../src/thermal/constants';
import { formatHeatIndex, formatHeatLevelRange } from '../../src/utils/format';

describe('PAGASA heat index levels', () => {
  it('uses the published whole-degree ranges for the rounded value', () => {
    const at = (c: number) => classifyHeatIndex(c)?.id;
    for (const [c, id] of [
      [26, 'normal'], [27, 'caution'], [32, 'caution'], [33, 'extreme_caution'],
      [41, 'extreme_caution'], [42, 'danger'], [51, 'danger'], [52, 'extreme_danger'],
    ] as const) {
      expect(at(c)).toBe(id);
    }
    expect(at(41.4)).toBe('extreme_caution');
    expect(at(41.6)).toBe('danger');
    expect(classifyHeatIndex(NaN)).toBeNull();
  });

  it('gives the discrete map colours of each level', () => {
    const lut = buildColormapLUT('heat_index', 'categorical');
    const [min, max] = scalarMetadata('heat_index').domain;
    for (const level of HEAT_INDEX_LEVELS) {
      const mid = level.id === 'normal' ? 20 : level.id === 'extreme_danger' ? 54 : (level.minC + level.maxC) / 2;
      const i = Math.round(((mid - min) / (max - min)) * (LUT_SIZE - 1)) * 4;
      expect([...lut.slice(i, i + 3)]).toEqual([...level.rgb]);
    }
  });

  it('gives each level one colour of its own in colour-blind bands', () => {
    const seen = HEAT_INDEX_LEVELS.map((level) => {
      const lo = Number.isFinite(level.minC) ? level.minC : 0;
      const hi = Number.isFinite(level.maxC) ? level.maxC : 56;
      const a = scalarColor('heat_index', lo, 'categorical', true).join();
      expect(scalarColor('heat_index', hi - 0.01, 'categorical', true).join()).toBe(a);
      return a;
    });
    expect(new Set(seen).size).toBe(HEAT_INDEX_LEVELS.length);
  });

  it('prints a whole number that is inside the range printed for its level, in both units', () => {
    for (const unit of ['C', 'F'] as const) {
      const n = (t: string) => t.match(/\d+/g)!.map(Number);
      const ranges = HEAT_INDEX_LEVELS.map((l) => formatHeatLevelRange(l, unit));
      // Neighbouring ranges meet without a gap
      expect(n(ranges[0]!)[0]).toBe(n(ranges[1]!)[0]);
      for (let i = 1; i < 4; i++) expect(n(ranges[i]!)[1]! + 1).toBe(n(ranges[i + 1]!)[0]);
      for (let c = 15; c < 56; c += 0.05) {
        const shown = n(formatHeatIndex(c, unit))[0]!;
        const i = HEAT_INDEX_LEVELS.indexOf(classifyHeatIndex(c)!);
        const [lo, hi] = i === 0 ? [-Infinity, n(ranges[0]!)[0]! - 1] : [n(ranges[i]!)[0]!, n(ranges[i]!)[1] ?? Infinity];
        expect(shown, `${c} °C in ${unit}`).toBeGreaterThanOrEqual(lo);
        expect(shown, `${c} °C in ${unit}`).toBeLessThanOrEqual(hi);
      }
    }
  });
});
