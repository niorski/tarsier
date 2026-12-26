import { describe, expect, it } from 'vitest';
import { buildColormapLUT, heatLevelColors, keyPosition, LUT_SIZE, scalarColor } from '../../src/thermal/colormaps';
import { classifyHeatIndex, HEAT_INDEX_LEVELS, scalarMetadata, UTCI_STRESS_CATEGORIES } from '../../src/thermal/constants';
import { isDangerousLevel, levelAt, levelsOf, type LevelMetric } from '../../src/thermal/levels';
import { formatFeels, formatLevelRange } from '../../src/utils/format';

const METRICS: LevelMetric[] = ['utci', 'heat_index'];
/** A value well inside each of the five levels of the key */
const MIDDLES = { utci: [20, 29, 35, 42, 48], heat_index: [20, 29.5, 37, 46.5, 54] };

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
});

describe('UTCI heat stress levels', () => {
  it('uses the published classes', () => {
    expect(levelsOf('utci').map((l) => [l.label, l.minC, l.maxC])).toEqual([
      ['No heat stress', 9, 26],
      ['Moderate heat stress', 26, 32],
      ['Strong heat stress', 32, 38],
      ['Very strong heat stress', 38, 46],
      ['Extreme heat stress', 46, Infinity],
    ]);
    expect(levelAt('utci', 26)?.label).toBe('No heat stress');
    expect(levelAt('utci', 26.1)?.label).toBe('Moderate heat stress');
    expect(levelAt('utci', 5)?.label).toBe('Slight cold stress');
    expect(levelAt('utci', NaN)).toBeNull();
  });

  it('calls only the two hottest levels dangerous', () => {
    for (const metric of METRICS) {
      expect(levelsOf(metric).map((l) => isDangerousLevel(metric, l))).toEqual([false, false, false, true, true]);
    }
  });
});

describe.each(METRICS)('levels of %s on the map and in the key', (metric) => {
  const levels = levelsOf(metric);

  it('have the discrete map colours', () => {
    const lut = buildColormapLUT(metric, 'categorical');
    const [min, max] = scalarMetadata(metric).domain;
    const rgbs = metric === 'utci' ? UTCI_STRESS_CATEGORIES.slice(5).map((c) => c.rgb) : HEAT_INDEX_LEVELS.map((l) => l.rgb);
    MIDDLES[metric].forEach((c, n) => {
      const i = Math.round(((c - min) / (max - min)) * (LUT_SIZE - 1)) * 4;
      expect([...lut.slice(i, i + 3)], levels[n]!.label).toEqual([...rgbs[n]!]);
      expect(heatLevelColors(metric, levels[n]!, 'categorical', false)[0]).toBe(`rgb(${rgbs[n]!.join(', ')})`);
    });
  });

  it('have one colour each in colour-blind bands', () => {
    const seen = levels.map((level) => {
      const lo = Number.isFinite(level.minC) ? level.minC : 0;
      const hi = Number.isFinite(level.maxC) ? level.maxC : 56;
      const a = scalarColor(metric, lo + 0.01, 'categorical', true).join();
      expect(scalarColor(metric, hi - 0.01, 'categorical', true).join()).toBe(a);
      return a;
    });
    expect(new Set(seen).size).toBe(levels.length);
  });

  it('put the needle over the right block, moving only to the right', () => {
    let last = -1;
    for (let c = 10; c < 56; c += 0.1) {
      const { level, along } = keyPosition(metric, c);
      expect(levels[level]!.id, `${c}`).toBe(levelAt(metric, c)!.id);
      expect(along).toBeGreaterThanOrEqual(0);
      expect(along).toBeLessThanOrEqual(1);
      expect(level + along).toBeGreaterThanOrEqual(last - 1e-9);
      last = level + along;
    }
  });

  it('print a whole number that is inside the range printed for its level, in both units', () => {
    const n = (t: string) => t.match(/\d+/g)!.map(Number);
    // PAGASA's whole degrees do not overlap; the classes of UTCI share their borders
    const step = metric === 'heat_index' ? 1 : 0;
    for (const unit of ['C', 'F'] as const) {
      const ranges = levels.map((l) => formatLevelRange(metric, l, unit));
      expect(ranges[0]).toMatch(step ? /^below / : /^up to /);
      expect(n(ranges[0]!)[0]).toBe(n(ranges[1]!)[0]);
      for (let i = 1; i < 4; i++) expect(n(ranges[i]!)[1]! + step).toBe(n(ranges[i + 1]!)[0]);
      for (let c = 15; c < 56; c += 0.05) {
        const shown = n(formatFeels(metric, c, unit))[0]!;
        const i = levels.indexOf(levels.find((l) => l.id === levelAt(metric, c)!.id)!);
        const [lo, hi] = i === 0 ? [-Infinity, n(ranges[0]!)[0]! - step] : [n(ranges[i]!)[0]!, n(ranges[i]!)[1] ?? Infinity];
        expect(shown, `${c} °C in ${unit}`).toBeGreaterThanOrEqual(lo);
        expect(shown, `${c} °C in ${unit}`).toBeLessThanOrEqual(hi);
      }
    }
    expect(formatLevelRange('utci', levels[4]!, 'C', true)).toMatch(/^\d+°C\+$/);
    expect(formatFeels(metric, NaN, 'C')).toBe('—');
  });
});
