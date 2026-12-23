import { describe, expect, it } from 'vitest';
import { utciContinuousColor } from '../../src/thermal/colormaps';

const dist = (a: number[], b: number[]) =>
  Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe('continuous UTCI colour ramp', () => {
  it('changes colour sharply at each heat-stress threshold, not mid-category', () => {
    for (const border of [9, 26, 32, 38, 46]) {
      const jump = dist(utciContinuousColor(border - 0.05), utciContinuousColor(border + 0.05));
      const within = dist(utciContinuousColor(border - 2.1), utciContinuousColor(border - 2.0));
      expect(jump, `border ${border}`).toBeGreaterThan(25);
      expect(jump, `border ${border}`).toBeGreaterThan(within * 10);
    }
  });

  it('still varies within a category (continuous, not categorical)', () => {
    expect(dist(utciContinuousColor(27), utciContinuousColor(31))).toBeGreaterThan(10);
  });
});
