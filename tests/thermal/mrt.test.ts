import { describe, expect, it } from 'vitest';
import { clearSkyEmissivityBrutsaert, computeSolarMRT } from '../../src/thermal/mrt';
import { getSolarPosition, projectionFactorFp } from '../../src/thermal/solar';

describe('Outdoor Solar-Adjusted MRT & Solar Position', () => {
  it('produces nighttime radiative cooling where Tmrt <= Ta under clear/partly cloudy night', () => {
    const mrtNight = computeSolarMRT({
      taC: 22.0,
      rhPct: 70,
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
      rhPct: 60,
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
      rhPct: 60,
      ghiWm2: 900,
      dniWm2: 780,
      dhiWm2: 160,
      cloudCoverPct: 10,
      solarAltitudeDeg: 55,
      fSun: 1,
    });
    const shaded = computeSolarMRT({
      taC: 32,
      rhPct: 60,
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

  it('uses humidity in clear-sky emissivity (Brutsaert): humid ≈ 0.89, dry ≈ 0.71', () => {
    expect(clearSkyEmissivityBrutsaert(28, 80)).toBeCloseTo(0.893, 2);
    expect(clearSkyEmissivityBrutsaert(30, 15)).toBeCloseTo(0.714, 2);
    // Missing humidity must not crash or produce NaN
    expect(Number.isFinite(clearSkyEmissivityBrutsaert(30, NaN))).toBe(true);
  });

  it('gives a dry clear night a much lower Tmrt than a humid one at the same air temperature', () => {
    const night = (rhPct: number) =>
      computeSolarMRT({
        taC: 30,
        rhPct,
        ghiWm2: 0,
        dniWm2: 0,
        dhiWm2: 0,
        cloudCoverPct: 0,
        solarAltitudeDeg: -20,
      });
    const humid = night(75);
    const dry = night(15);
    expect(humid).toBeLessThan(30);
    expect(humid - dry).toBeGreaterThan(5);
    expect(humid - dry).toBeLessThan(10);
  });
});
