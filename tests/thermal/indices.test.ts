import { describe, expect, it } from 'vitest';
import {
  computeApparentTempC,
  computeHeatIndexC,
  computeOutdoorWBGTScreeningC,
} from '../../src/thermal/indices';
import {
  dewPointC,
  saturationVaporPressureKPa,
  vaporPressureKPa,
  wetBulbStullC,
} from '../../src/thermal/psychrometrics';

describe('Psychrometrics & Complementary Temperature Indices', () => {
  it('computes accurate saturation vapor pressure and dew point', () => {
    expect(saturationVaporPressureKPa(20)).toBeCloseTo(2.338, 2);
    expect(vaporPressureKPa(25, 60)).toBeCloseTo(1.9, 1);
    expect(dewPointC(30, 70)).toBeCloseTo(23.9, 0);
    expect(dewPointC(20, 100)).toBeCloseTo(20.0, 1);
  });

  it('computes Stull (2011) wet-bulb within expected meteorological bounds', () => {
    // At 30 °C, 70% RH -> wet-bulb around 25.4 °C
    const tw = wetBulbStullC(30, 70);
    expect(tw).toBeGreaterThan(24.8);
    expect(tw).toBeLessThan(26.1);

    // At 100% RH wet-bulb approaches dry-bulb
    expect(wetBulbStullC(25, 99)).toBeCloseTo(24.9, 0);
  });

  it('computes NOAA Rothfusz Heat Index including low/high RH adjustments and cool Steadman blend', () => {
    // High heat & humidity: Ta=35°C (95°F), RH=60% -> HI ~ 46.8°C
    const hiHot = computeHeatIndexC(35, 60);
    expect(hiHot).toBeGreaterThan(44);
    expect(hiHot).toBeLessThan(49);

    // Dry low-RH adjustment: Ta=36°C, RH=10% -> HI < Ta
    const hiDry = computeHeatIndexC(36, 10);
    expect(hiDry).toBeLessThan(36);

    // Cool Steadman blend (< 26.7°C) stays smooth near Ta
    const hiCool = computeHeatIndexC(18, 50);
    expect(hiCool).toBeCloseTo(17.5, 0);
  });

  it('computes BoM Apparent Temp and Outdoor WBGT screening estimate cleanly', () => {
    const atCalm = computeApparentTempC(30, 70, 0.5);
    const atWindy = computeApparentTempC(30, 70, 6.0);
    expect(atCalm - atWindy).toBeCloseTo(3.85, 1);

    // Outdoor WBGT screening: 33°C air, 65% RH, 55°C MRT, 1.5 m/s -> high heat ~29–32 °C
    const wbgt = computeOutdoorWBGTScreeningC(33, 65, 55, 1.5);
    expect(wbgt).toBeGreaterThan(28.5);
    expect(wbgt).toBeLessThan(32.5);
  });
});
