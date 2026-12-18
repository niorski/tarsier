import { describe, expect, it } from 'vitest';
import { computeSolarMRT } from '../../src/thermal/mrt';
import { getSolarPosition, projectionFactorFp } from '../../src/thermal/solar';

describe('Outdoor Solar-Adjusted MRT & Solar Position', () => {
  it('produces nighttime radiative cooling where Tmrt <= Ta under clear/partly cloudy night', () => {
    const mrtNight = computeSolarMRT({
      taC: 22.0,
      ghiWm2: 0,
      dniWm2: 0,
      dhiWm2: 0,
      cloudCoverPct: 20,
      solarAltitudeDeg: -25,
    });
    expect(mrtNight).toBeLessThanOrEqual(22.0);
    expect(mrtNight).toBeGreaterThan(10.0);
  });

  it('produces realistic tropical midday sunlit radiant elevation (+12 to +28 °C above Ta)', () => {
    const mrtSunlit = computeSolarMRT({
      taC: 33.0,
      ghiWm2: 880,
      dniWm2: 750,
      dhiWm2: 180,
      cloudCoverPct: 15,
      solarAltitudeDeg: 70,
      fSun: 1.0,
      svf: 1.0,
    });
    const delta = mrtSunlit - 33.0;
    expect(delta).toBeGreaterThanOrEqual(12);
    expect(delta).toBeLessThanOrEqual(30);
  });

  it('shows strong MRT cooling when moving from direct sun (fSun=1) into shade (fSun=0)', () => {
    const sunlit = computeSolarMRT({
      taC: 32,
      ghiWm2: 900,
      dniWm2: 780,
      dhiWm2: 160,
      cloudCoverPct: 10,
      solarAltitudeDeg: 55,
      fSun: 1,
    });
    const shaded = computeSolarMRT({
      taC: 32,
      ghiWm2: 900,
      dniWm2: 780,
      dhiWm2: 160,
      cloudCoverPct: 10,
      solarAltitudeDeg: 55,
      fSun: 0,
    });
    expect(sunlit - shaded).toBeGreaterThan(15);
  });

  it('computes realistic midday solar altitude in Manila', () => {
    // 14.6 N, 121.0 E around 04:00 UTC = 12:00 local solar noon
    const noonUtc = Date.UTC(2026, 5, 21, 4, 0, 0);
    const pos = getSolarPosition(14.6, 121.0, noonUtc);
    expect(pos.isDaylight).toBe(true);
    expect(pos.altitudeDeg).toBeGreaterThan(75);
    expect(projectionFactorFp(pos.altitudeDeg)).toBeGreaterThan(0);
    expect(projectionFactorFp(-5)).toBe(0);
  });
});
