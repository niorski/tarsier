import { describe, expect, it } from 'vitest';
import { buildColormapLUT } from '../../src/thermal/colormaps';
import { classifyHeatIndex, HEAT_INDEX_LEVELS, scalarMetadata } from '../../src/thermal/constants';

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
      const i = Math.round(((mid - min) / (max - min)) * 255) * 4;
      expect([...lut.slice(i, i + 3)]).toEqual([...level.rgb]);
    }
  });
});
