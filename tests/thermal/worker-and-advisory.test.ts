import { describe, expect, it } from 'vitest';
import { computeGoingOutAdvice, computeLivabilityProfile } from '../../src/thermal/advisory';
import { computeUrbanHeatIsland } from '../../src/thermal/uhi';
import { runThermalGridComputation } from '../../src/thermal/worker';
import type { ThermalComputeRequest } from '../../src/thermal/workerTypes';

describe('Thermal Worker Batch Computation & Going-Out / Livability Advisors', () => {
  it('computes all 9 metrics and uncertainty grids in batch across hours', () => {
    const hours = 6;
    const width = 3;
    const height = 3;
    const cells = width * height;
    const total = hours * cells;

    const nowMs = Date.UTC(2026, 5, 21, 0, 0, 0);
    const timestamps = new Float64Array(hours);
    const isoList: string[] = [];
    for (let h = 0; h < hours; h++) {
      timestamps[h] = nowMs + h * 3_600_000;
      isoList.push(new Date(timestamps[h]!).toISOString());
    }

    const req: ThermalComputeRequest = {
      type: 'compute',
      jobId: 1,
      weather: {
        bounds: [120.8, 14.4, 121.2, 14.8],
        width,
        height,
        zoom: 11,
        lats: new Float32Array(cells).fill(14.6),
        lngs: new Float32Array(cells).fill(121.0),
        elevationsM: new Float32Array(cells).fill(15),
        timestampsUtcMs: timestamps,
        hourlyIsoUtc: isoList,
        taC: new Float32Array(total).fill(31),
        rhPct: new Float32Array(total).fill(68),
        v10Ms: new Float32Array(total).fill(1.5),
        ghiWm2: new Float32Array(total).fill(720),
        dniWm2: new Float32Array(total).fill(620),
        dhiWm2: new Float32Array(total).fill(140),
        cloudCoverPct: new Float32Array(total).fill(20),
      },
      ensemble: null,
      morphology: null,
      options: {
        uhiEnabled: true,
        exposureMode: 'sun',
        horizon: '48h',
        climateScenario: 'ssp245',
        referenceNowUtcMs: nowMs,
      },
    };

    const res = runThermalGridComputation(req);
    expect(res.hoursCount).toBe(hours);
    expect(res.metrics.utci.length).toBe(total);
    expect(res.metrics.wbgt.length).toBe(total);
    expect(res.metrics.uhi_delta.length).toBe(total);
    expect(res.missProbabilityPct[0]!).toBeGreaterThanOrEqual(5);
    expect(res.metrics.utci[0]!).toBeGreaterThan(30);
    expect(res.metrics.mrt[0]!).toBeGreaterThan(res.metrics.air_temp[0]!);
  });

  it('produces coherent Going-Out advice and 0-100 Livability profiles', () => {
    const uhi = computeUrbanHeatIsland({
      morphology: {
        buildingDensity: 0.35,
        meanHeightM: 18,
        imperviousFraction: 0.65,
        vegetationFraction: 0.1,
        waterFraction: 0,
        svf: 0.65,
        hasVectorDetail: true,
      },
      taC: 29,
      v10Ms: 1.5,
      cloudCoverPct: 20,
      ghiWm2: 500,
      solarAltitudeDeg: 45,
      localSolarHour: 13,
    });

    const timeline = Array.from({ length: 24 }, (_, h) => {
      const utciC = h >= 10 && h <= 15 ? 39 : 24;
      return {
        utcMs: Date.UTC(2026, 5, 21, h, 0, 0),
        isoUtc: '',
        taC: 28,
        taUhiC: 29.5,
        rhPct: 65,
        v10Ms: 1.5,
        ghiWm2: h >= 6 && h <= 17 ? 600 : 0,
        dniWm2: 500,
        dhiWm2: 120,
        cloudCoverPct: 20,
        tmrtC: 45,
        utciC,
        utciShadeC: utciC - 6,
        heatIndexC: 33,
        apparentTempC: 30,
        wetBulbC: 24,
        wbgtC: 28,
        dewPointC: 21,
        uhiDeltaC: uhi.totalAirDeltaC,
        uncertainty: {
          sigmaC: 1.2,
          sigmaObsC: 0.7,
          sigmaModelC: 0.8,
          sigmaRegimeC: 0.2,
          p10C: utciC - 1.5,
          p50C: utciC,
          p90C: utciC + 1.5,
          missProbabilityPct: 14,
          bandShiftProbabilityPct: 12,
          toleranceC: 2,
          confidenceTier: 'Very High' as const,
          source: 'skill-decay' as const,
          summary: '',
        },
      };
    });

    const advice = computeGoingOutAdvice(timeline, 12, 121.0, 6.0);
    expect(advice.runRating).toBe('Avoid');
    expect(advice.sunVsShadeDeltaC).toBe(6.0);
    expect(advice.bestWindowUtciC).toBe(24);

    const livability = computeLivabilityProfile(timeline, uhi, 14.6);
    expect(livability.score).toBeGreaterThanOrEqual(8);
    expect(livability.score).toBeLessThanOrEqual(98);
    expect(livability.extremeHeatDays2050Est).toBeGreaterThanOrEqual(
      livability.extremeHeatDaysCurrentEst
    );
  });
});
