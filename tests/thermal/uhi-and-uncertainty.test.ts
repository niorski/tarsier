import { describe, expect, it } from 'vitest';
import { computeBuildingShadowAndSVF, projectBuildingShadowsGeoJSON } from '../../src/thermal/microclimate';
import type { BuildingFootprint, SolarPosition, UrbanMorphologyCell } from '../../src/thermal/types';
import { computeUrbanHeatIsland, RURAL_OPEN_MORPHOLOGY } from '../../src/thermal/uhi';
import {
  computeForecastUncertainty,
  projectClimateHorizon,
} from '../../src/thermal/uncertainty';

const DENSE_CORE: UrbanMorphologyCell = {
  buildingDensity: 0.48,
  meanHeightM: 28,
  imperviousFraction: 0.78,
  vegetationFraction: 0.04,
  waterFraction: 0,
  svf: 0.45,
  hasVectorDetail: true,
};

const CITY_PARK: UrbanMorphologyCell = {
  buildingDensity: 0.02,
  meanHeightM: 4,
  imperviousFraction: 0.1,
  vegetationFraction: 0.85,
  waterFraction: 0.05,
  svf: 0.92,
  hasVectorDetail: true,
};

describe('Urban Heat Island, 3D Microclimate & Projection Uncertainty', () => {
  it('models strong nocturnal UHI in dense urban core suppressed by high wind or overcast clouds', () => {
    const calmClearNight = computeUrbanHeatIsland({
      morphology: DENSE_CORE,
      taC: 27,
      v10Ms: 0.6,
      cloudCoverPct: 5,
      ghiWm2: 0,
      solarAltitudeDeg: -30,
      localSolarHour: 22,
    });

    const windyNight = computeUrbanHeatIsland({
      morphology: DENSE_CORE,
      taC: 27,
      v10Ms: 8.5,
      cloudCoverPct: 5,
      ghiWm2: 0,
      solarAltitudeDeg: -30,
      localSolarHour: 22,
    });

    const cloudyNight = computeUrbanHeatIsland({
      morphology: DENSE_CORE,
      taC: 27,
      v10Ms: 0.6,
      cloudCoverPct: 95,
      ghiWm2: 0,
      solarAltitudeDeg: -30,
      localSolarHour: 22,
    });

    const parkCool = computeUrbanHeatIsland({
      morphology: CITY_PARK,
      taC: 27,
      v10Ms: 0.8,
      cloudCoverPct: 10,
      ghiWm2: 650,
      solarAltitudeDeg: 55,
      localSolarHour: 13,
    });

    const rural = computeUrbanHeatIsland({
      morphology: RURAL_OPEN_MORPHOLOGY,
      taC: 27,
      v10Ms: 2.0,
      cloudCoverPct: 20,
      ghiWm2: 0,
      solarAltitudeDeg: -20,
      localSolarHour: 22,
    });

    expect(calmClearNight.totalAirDeltaC).toBeGreaterThan(2.5);
    expect(calmClearNight.totalAirDeltaC).toBeGreaterThan(windyNight.totalAirDeltaC);
    expect(calmClearNight.totalAirDeltaC).toBeGreaterThan(cloudyNight.totalAirDeltaC);
    expect(parkCool.totalAirDeltaC).toBeLessThan(0);
    expect(rural.totalAirDeltaC).toBe(0);
  });

  it('grows projection miss probability monotonically with forecast lead time and scenario horizon', () => {
    const nowUnc = computeForecastUncertainty({
      utciC: 31,
      leadHours: 0,
      cloudCoverPct: 10,
      ghiWm2: 500,
      uhiEnabled: true,
    });
    const h24Unc = computeForecastUncertainty({
      utciC: 31,
      leadHours: 24,
      cloudCoverPct: 10,
      ghiWm2: 500,
      uhiEnabled: true,
    });
    const d7Unc = computeForecastUncertainty({
      utciC: 31,
      leadHours: 168,
      cloudCoverPct: 45,
      ghiWm2: 500,
      uhiEnabled: true,
    });
    const d14Unc = computeForecastUncertainty({
      utciC: 31,
      leadHours: 336,
      cloudCoverPct: 45,
      ghiWm2: 500,
      uhiEnabled: true,
    });

    expect(nowUnc.missProbabilityPct).toBeGreaterThanOrEqual(5);
    expect(nowUnc.missProbabilityPct).toBeLessThan(20);
    expect(h24Unc.missProbabilityPct).toBeGreaterThan(nowUnc.missProbabilityPct);
    expect(d7Unc.missProbabilityPct).toBeGreaterThan(h24Unc.missProbabilityPct);
    expect(d14Unc.missProbabilityPct).toBeGreaterThan(d7Unc.missProbabilityPct);
    expect(d14Unc.missProbabilityPct).toBeGreaterThanOrEqual(55);

    const p2050Ssp2 = projectClimateHorizon({
      taC: 31,
      rhPct: 70,
      v10Ms: 2,
      ghiWm2: 700,
      dniWm2: 600,
      dhiWm2: 140,
      cloudCoverPct: 20,
      lat: 14.6,
      lng: 121.0,
      utcMs: Date.UTC(2026, 4, 15, 4, 0),
      uhiAirDeltaC: 2.0,
      groundAlbedo: 0.14,
      groundHeatingCoeff: 0.022,
      fSun: 1,
      svf: 0.7,
      year: 2050,
      scenario: 'ssp245',
    });

    const p2050Ssp5 = projectClimateHorizon({
      taC: 31,
      rhPct: 70,
      v10Ms: 2,
      ghiWm2: 700,
      dniWm2: 600,
      dhiWm2: 140,
      cloudCoverPct: 20,
      lat: 14.6,
      lng: 121.0,
      utcMs: Date.UTC(2026, 4, 15, 4, 0),
      uhiAirDeltaC: 2.0,
      groundAlbedo: 0.14,
      groundHeatingCoeff: 0.022,
      fSun: 1,
      svf: 0.7,
      year: 2050,
      scenario: 'ssp585',
    });

    expect(p2050Ssp5.taProjectedC).toBeGreaterThan(p2050Ssp2.taProjectedC);
    expect(p2050Ssp5.uncertainty.missProbabilityPct).toBeGreaterThanOrEqual(50);

    // CMIP6 HighResMIP delta scaling propagates model warming & inter-model spread
    const cmipLow = projectClimateHorizon({
      taC: 31,
      rhPct: 70,
      v10Ms: 2,
      ghiWm2: 700,
      dniWm2: 600,
      dhiWm2: 140,
      cloudCoverPct: 20,
      lat: 14.6,
      lng: 121.0,
      utcMs: Date.UTC(2026, 4, 15, 4, 0),
      uhiAirDeltaC: 0,
      groundAlbedo: 0.18,
      groundHeatingCoeff: 0.015,
      fSun: 1,
      svf: 1,
      year: 2050,
      scenario: 'ssp245',
      cmip6DeltaSsp585C: 1.5,
      cmip6SpreadC: 0.6,
    });
    const cmipHigh = projectClimateHorizon({
      taC: 31,
      rhPct: 70,
      v10Ms: 2,
      ghiWm2: 700,
      dniWm2: 600,
      dhiWm2: 140,
      cloudCoverPct: 20,
      lat: 14.6,
      lng: 121.0,
      utcMs: Date.UTC(2026, 4, 15, 4, 0),
      uhiAirDeltaC: 0,
      groundAlbedo: 0.18,
      groundHeatingCoeff: 0.015,
      fSun: 1,
      svf: 1,
      year: 2050,
      scenario: 'ssp585',
      cmip6DeltaSsp585C: 1.5,
      cmip6SpreadC: 0.6,
    });
    expect(cmipHigh.taProjectedC).toBeGreaterThan(cmipLow.taProjectedC);
    expect(cmipHigh.taProjectedC).toBeCloseTo(32.5, 1);
  });

  it('raycasts 3D building shadows and Sky View Factor accurately', () => {
    // Tall building directly South of target (0.0002° south ~ 22 m away, 45 m tall)
    const towerSouth: BuildingFootprint = {
      id: 'b1',
      heightM: 45,
      minHeightM: 0,
      ring: [
        [120.9998, 14.5997],
        [121.0002, 14.5997],
        [121.0002, 14.5999],
        [120.9998, 14.5999],
        [120.9998, 14.5997],
      ],
    };

    // Sun in the South (azimuth 180°, altitude 35°) -> shadow cast North onto target (121.0, 14.6)
    const sunSouth: SolarPosition = {
      azimuthDeg: 180,
      altitudeDeg: 35,
      zenithDeg: 55,
      isDaylight: true,
    };

    const rayHit = computeBuildingShadowAndSVF(121.0, 14.6, [towerSouth], sunSouth);
    expect(rayHit.inBuildingShadow).toBe(true);
    expect(rayHit.fSun).toBe(0);
    expect(rayHit.svf).toBeLessThan(0.95);

    // Sun in the North (azimuth 0°) -> building is behind target, no shadow cast
    const sunNorth: SolarPosition = {
      azimuthDeg: 0,
      altitudeDeg: 35,
      zenithDeg: 55,
      isDaylight: true,
    };
    const rayMiss = computeBuildingShadowAndSVF(121.0, 14.6, [towerSouth], sunNorth);
    expect(rayMiss.inBuildingShadow).toBe(false);
    expect(rayMiss.fSun).toBe(1);

    const shadows = projectBuildingShadowsGeoJSON([towerSouth], sunSouth);
    expect(shadows.features.length).toBeGreaterThan(0);
  });
});
