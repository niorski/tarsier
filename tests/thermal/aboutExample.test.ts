import { describe, expect, it } from 'vitest';
import { computeUtciExample, UTCI_EXAMPLE_INPUT } from '../../src/components/about/utciExample';
import { classifyUTCI } from '../../src/thermal/constants';

/** Locks the About page's worked example, so its words and the map's maths cannot drift apart. */
describe('About page UTCI example', () => {
  const ex = computeUtciExample();

  it('gives the numbers the page was written around', () => {
    expect(UTCI_EXAMPLE_INPUT).toMatchObject({ taC: 33, rhPct: 60, v10Ms: 1.5 });
    expect(ex.sun.tmrtC).toBeCloseTo(58.3, 1);
    expect(ex.sun.utciC).toBeCloseTo(40.7, 1);
    expect(ex.shade.tmrtC).toBeCloseTo(38.8, 1);
    expect(ex.shade.utciC).toBeCloseTo(36.2, 1);
    expect(ex.heatIndexC).toBeCloseTo(39.5, 1);
  });

  it('shows shade one stress level below the sun', () => {
    expect(ex.sun.stress).toBe('Very Strong Heat Stress');
    expect(ex.shade.stress).toBe('Strong Heat Stress');
    expect(classifyUTCI(ex.sun.utciC).label).toBe(ex.sun.stress);
    expect(ex.heatIndexLabel).toBe('Extreme Caution');
  });
});
