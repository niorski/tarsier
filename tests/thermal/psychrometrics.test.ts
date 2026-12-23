import { describe, expect, it } from 'vitest';
import { computeAuxiliaryIndices } from '../../src/thermal/indices';
import { rhAtConstantVaporPressure, vaporPressureKPa } from '../../src/thermal/psychrometrics';
import { computeUTCI } from '../../src/thermal/utci';

describe('rhAtConstantVaporPressure (UHI warming keeps moisture, lowers RH)', () => {
  it('conserves vapour pressure when air warms', () => {
    const rh2 = rhAtConstantVaporPressure(32, 65, 34.5);
    expect(rh2).toBeCloseTo(56.5, 1);
    expect(vaporPressureKPa(34.5, rh2)).toBeCloseTo(vaporPressureKPa(32, 65), 6);
  });

  it('returns the input unchanged when temperature does not change', () => {
    expect(rhAtConstantVaporPressure(28, 71.3, 28)).toBe(71.3);
  });

  it('caps at 100 % when cooling below the dew point', () => {
    expect(rhAtConstantVaporPressure(30, 95, 25)).toBe(100);
  });

  it('removes the overstatement the audit found for 32 → 34.5 °C at RH 65 %', () => {
    const rhHeld = 65;
    const rhFixed = rhAtConstantVaporPressure(32, rhHeld, 34.5);
    const tmrt = 60;
    const v10 = 2;
    const utciHeld = computeUTCI(34.5, tmrt, v10, rhHeld).utciC;
    const utciFixed = computeUTCI(34.5, tmrt, v10, rhFixed).utciC;
    const auxHeld = computeAuxiliaryIndices(34.5, rhHeld, tmrt, v10);
    const auxFixed = computeAuxiliaryIndices(34.5, rhFixed, tmrt, v10);

    // Holding RH fixed overstated each index by about these amounts
    expect(utciHeld - utciFixed).toBeGreaterThan(0.9);
    expect(utciHeld - utciFixed).toBeLessThan(1.3);
    expect(auxHeld.heatIndexC - auxFixed.heatIndexC).toBeCloseTo(3.9, 0);
    expect(auxHeld.wetBulbC - auxFixed.wetBulbC).toBeCloseTo(1.5, 0);
    expect(auxHeld.wbgtC - auxFixed.wbgtC).toBeCloseTo(1.1, 0);
  });
});
