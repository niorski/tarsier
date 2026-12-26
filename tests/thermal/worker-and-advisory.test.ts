import { describe, expect, it } from 'vitest';
import { computeGoingOutAdvice } from '../../src/thermal/advisory';
import { computeUrbanHeatIsland } from '../../src/thermal/uhi';
import { runThermalGridComputation } from '../../src/thermal/worker';
import type { ThermalComputeRequest } from '../../src/thermal/workerTypes';

describe('Thermal Worker Batch Computation & Going-Out Advisor', () => {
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

    // The other exposure comes along, and equals the map after switching to it
    const shade = runThermalGridComputation({ ...req, options: { ...req.options, exposureMode: 'shade' } });
    expect(res.otherUtciC).toEqual(shade.metrics.utci);
    expect(shade.otherUtciC).toEqual(res.metrics.utci);
    expect(res.otherUtciC[0]!).toBeLessThan(res.metrics.utci[0]!);
  });

  it('marks cells with missing wind as no data and flags UTCI outside its valid domain', () => {
    const cells = 3; // 3x1 grid: [normal, missing wind, hot & very humid (pa > 5 kPa)]
    const nowMs = Date.UTC(2026, 5, 21, 4, 0, 0);
    const req: ThermalComputeRequest = {
      type: 'compute',
      jobId: 2,
      weather: {
        bounds: [120.8, 14.5, 121.2, 14.7],
        width: 3,
        height: 1,
        zoom: 11,
        lats: new Float32Array(cells).fill(14.6),
        lngs: new Float32Array(cells).fill(121.0),
        elevationsM: new Float32Array(cells).fill(10),
        timestampsUtcMs: new Float64Array([nowMs]),
        hourlyIsoUtc: [new Date(nowMs).toISOString()],
        taC: new Float32Array([31, 31, 40]),
        rhPct: new Float32Array([60, 60, 92]),
        v10Ms: new Float32Array([2, NaN, 2]),
        ghiWm2: new Float32Array(cells).fill(700),
        dniWm2: new Float32Array(cells).fill(600),
        dhiWm2: new Float32Array(cells).fill(150),
        cloudCoverPct: new Float32Array(cells).fill(10),
      },
      ensemble: null,
      morphology: null,
      options: {
        uhiEnabled: false,
        exposureMode: 'sun',
        horizon: '48h',
        referenceNowUtcMs: nowMs,
      },
    };

    const res = runThermalGridComputation(req);
    expect(Number.isFinite(res.metrics.utci[0]!)).toBe(true);
    expect(res.utciFlagged[0]).toBe(0);
    // Missing wind: no invented calm-air value
    expect(Number.isNaN(res.metrics.utci[1]!)).toBe(true);
    expect(Number.isNaN(res.metrics.wbgt[1]!)).toBe(true);
    // Vapour pressure above the 5 kPa fitted limit is clamped and flagged
    expect(res.utciFlagged[2]).toBe(1);
  });

  it('produces coherent Going-Out advice', () => {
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
      const utciC = h === 6 ? 40 : h >= 10 && h <= 15 ? 39 : 24;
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
        utciSunC: utciC,
        utciShadeC: utciC - 6,
        shadedByBuildingM: null,
        // Hottest by heat index at another hour than by UTCI: the advice goes by UTCI
        heatIndexC: h === 3 ? 41 : 33,
        apparentTempC: 30,
        wetBulbC: 24,
        wbgtC: 28,
        dewPointC: 21,
        uhiDeltaC: uhi.totalAirDeltaC,
        uhi,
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

    const advice = computeGoingOutAdvice(timeline, 12, 121.0);
    expect(advice.runRating).toBe('Avoid');
    expect(advice.sunVsShadeDeltaC).toBe(6.0);
    expect(advice.bestUtciC).toBe(24);
    // Never recommends the middle of the night
    const manilaHour = new Date(advice.bestUtcMs! + 8 * 3_600_000).getUTCHours();
    expect(manilaHour).toBeGreaterThanOrEqual(5);
    expect(manilaHour).toBeLessThanOrEqual(21);
    // Near the end of the data it still looks at a full day, not only the hours that are left
    expect(computeGoingOutAdvice(timeline, 23, 121.0).hottestUtcMs).toBe(Date.UTC(2026, 5, 21, 6));

    // Shade advice does not depend on the exposure setting
    const inShade = timeline.map((p) => ({ ...p, utciC: p.utciShadeC }));
    expect(computeGoingOutAdvice(inShade, 12, 121.0).sunVsShadeDeltaC).toBe(6.0);
  });
});
