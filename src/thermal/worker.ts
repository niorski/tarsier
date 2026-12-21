import { computeAuxiliaryIndices } from './indices';
import { rhAtConstantVaporPressure } from './psychrometrics';
import { computeSolarMRT } from './mrt';
import { getSolarPosition } from './solar';
import type { EnsembleSpreadSample, MetricId, UrbanMorphologyCell } from './types';
import {
  computeUrbanHeatIsland,
  RURAL_OPEN_MORPHOLOGY,
  STANDARD_URBAN_CORE_MORPHOLOGY,
} from './uhi';
import { computeForecastUncertainty, projectClimateHorizon } from './uncertainty';
import { computeUTCI, isOutsideUtciDomain } from './utci';
import type {
  ClimateDeltaGridPayload,
  EnsembleSpreadGridPayload,
  ThermalComputeRequest,
  ThermalWorkerResponse,
} from './workerTypes';

function sampleClimateDeltaBilinear(
  deltaGrid: ClimateDeltaGridPayload | null | undefined,
  year: 2035 | 2050,
  u: number,
  v: number
): { deltaSsp585C: number; spreadC: number } | null {
  if (!deltaGrid || deltaGrid.year !== year || deltaGrid.width < 1 || deltaGrid.height < 1) {
    return null;
  }
  const dw = deltaGrid.width;
  const dh = deltaGrid.height;
  const gx = Math.max(0, Math.min(dw - 1, u * (dw - 1)));
  const gy = Math.max(0, Math.min(dh - 1, v * (dh - 1)));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(dw - 1, x0 + 1);
  const y1 = Math.min(dh - 1, y0 + 1);
  const tx = gx - x0;
  const ty = gy - y0;

  const bilerp = (arr: Float32Array): number | null => {
    const a = arr[y0 * dw + x0] ?? NaN;
    const b = arr[y0 * dw + x1] ?? NaN;
    const c = arr[y1 * dw + x0] ?? NaN;
    const d = arr[y1 * dw + x1] ?? NaN;
    if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(d)) {
      return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }
    const valid = [a, b, c, d].filter((val) => Number.isFinite(val));
    if (valid.length === 0) return null;
    return valid.reduce((acc, val) => acc + val, 0) / valid.length;
  };

  const dVal = bilerp(deltaGrid.deltaSsp585C);
  if (dVal === null) return null;
  const sVal = bilerp(deltaGrid.modelSpreadC) ?? 0.45;
  return { deltaSsp585C: dVal, spreadC: sVal };
}

function sampleEnsembleNearestOrBilinear(
  ensemble: EnsembleSpreadGridPayload | null,
  hourIdx: number,
  u: number,
  v: number
): EnsembleSpreadSample | null {
  if (!ensemble || ensemble.width < 1 || ensemble.height < 1) return null;
  const ew = ensemble.width;
  const eh = ensemble.height;
  const maxHours = Math.floor(ensemble.sigmaTaC.length / (ew * eh));
  if (hourIdx >= maxHours) return null;

  const gx = Math.max(0, Math.min(ew - 1, u * (ew - 1)));
  const gy = Math.max(0, Math.min(eh - 1, v * (eh - 1)));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(ew - 1, x0 + 1);
  const y1 = Math.min(eh - 1, y0 + 1);
  const tx = gx - x0;
  const ty = gy - y0;

  const hOffset = hourIdx * ew * eh;
  const bilerp = (arr: Float32Array): number => {
    const a = arr[hOffset + y0 * ew + x0] ?? 0;
    const b = arr[hOffset + y0 * ew + x1] ?? a;
    const c = arr[hOffset + y1 * ew + x0] ?? a;
    const d = arr[hOffset + y1 * ew + x1] ?? a;
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  };

  return {
    sigmaTaC: bilerp(ensemble.sigmaTaC),
    sigmaRhPct: bilerp(ensemble.sigmaRhPct),
    sigmaV10Ms: bilerp(ensemble.sigmaV10Ms),
    sigmaGhiWm2: bilerp(ensemble.sigmaGhiWm2),
  };
}

export function runThermalGridComputation(req: ThermalComputeRequest) {
  const { weather, ensemble, climateDelta, morphology, options } = req;
  const { width, height, bounds } = weather;
  const hoursCount = weather.timestampsUtcMs.length;
  const cellCount = width * height;
  const totalCount = hoursCount * cellCount;

  const metrics: Record<MetricId, Float32Array> = {
    utci: new Float32Array(totalCount),
    mrt: new Float32Array(totalCount),
    uhi_delta: new Float32Array(totalCount),
    air_temp: new Float32Array(totalCount),
    heat_index: new Float32Array(totalCount),
    apparent_temp: new Float32Array(totalCount),
    wet_bulb: new Float32Array(totalCount),
    wbgt: new Float32Array(totalCount),
    dew_point: new Float32Array(totalCount),
  };

  const missProbabilityPct = new Float32Array(totalCount);
  const utciFlagged = new Uint8Array(totalCount);
  const sigmaC = new Float32Array(totalCount);
  const hourlyMeanMissPct = new Float32Array(hoursCount);
  const hourlyMeanSigmaC = new Float32Array(hoursCount);

  const isClimate = options.horizon === '2035' || options.horizon === '2050';
  const climateYear: 2035 | 2050 = options.horizon === '2035' ? 2035 : 2050;
  const fSun = options.exposureMode === 'sun' ? 1.0 : 0.0;
  let usedCmip6Any = false;

  for (let h = 0; h < hoursCount; h++) {
    const utcMs = weather.timestampsUtcMs[h]!;
    const leadHours = Math.max(0, (utcMs - options.referenceNowUtcMs) / 3_600_000);
    let missSum = 0;
    let sigmaSum = 0;
    let validCount = 0;

    for (let y = 0; y < height; y++) {
      const vNorm = height > 1 ? y / (height - 1) : 0.5;
      for (let x = 0; x < width; x++) {
        const uNorm = width > 1 ? x / (width - 1) : 0.5;
        const cellIdx = y * width + x;
        const idx = h * cellCount + cellIdx;

        const taRaw = weather.taC[idx]!;
        const rhRaw = weather.rhPct[idx]!;
        const v10Raw = weather.v10Ms[idx]!;
        const ghiRaw = weather.ghiWm2[idx]!;
        const dniRaw = weather.dniWm2[idx]!;
        const dhiRaw = weather.dhiWm2[idx]!;
        const cloudRaw = weather.cloudCoverPct[idx]!;

        // Any missing core input (incl. wind) makes the cell "no data" instead of an invented value
        if (!Number.isFinite(taRaw) || !Number.isFinite(rhRaw) || !Number.isFinite(v10Raw)) {
          (Object.keys(metrics) as MetricId[]).forEach((m) => {
            metrics[m][idx] = NaN;
          });
          missProbabilityPct[idx] = NaN;
          sigmaC[idx] = NaN;
          continue;
        }

        const lat = weather.lats[cellIdx]!;
        const lng = weather.lngs[cellIdx]!;
        const solar = getSolarPosition(lat, lng, utcMs);
        const utcDate = new Date(utcMs);
        const utcHour = utcDate.getUTCHours() + utcDate.getUTCMinutes() / 60;
        const localSolarHour = ((utcHour + lng / 15) % 24 + 24) % 24;

        const morph: UrbanMorphologyCell =
          morphology?.cells[cellIdx] ?? RURAL_OPEN_MORPHOLOGY;

        const uhi = computeUrbanHeatIsland({
          morphology: morph,
          taC: taRaw,
          v10Ms: v10Raw,
          cloudCoverPct: cloudRaw,
          ghiWm2: ghiRaw,
          solarAltitudeDeg: solar.altitudeDeg,
          localSolarHour,
        });

        // For non-detailed regional/global cells, preserve NWP Ta identically (0.0 °C bias),
        // while still populating the UHI ΔT map layer with Oke LCZ 2–3 Heat Trap Potential.
        if (morph.hasVectorDetail) {
          metrics.uhi_delta[idx] = uhi.totalAirDeltaC;
        } else {
          const potentialUhi = computeUrbanHeatIsland({
            morphology: STANDARD_URBAN_CORE_MORPHOLOGY,
            taC: taRaw,
            v10Ms: v10Raw,
            cloudCoverPct: cloudRaw,
            ghiWm2: ghiRaw,
            solarAltitudeDeg: solar.altitudeDeg,
            localSolarHour,
          });
          metrics.uhi_delta[idx] = potentialUhi.totalAirDeltaC;
        }

        const uhiAirDelta = options.uhiEnabled && morph.hasVectorDetail ? uhi.totalAirDeltaC : 0;
        const taEffective = taRaw + uhiAirDelta;
        // UHI warms the same air mass without adding moisture: hold vapour pressure, lower RH
        const rhEffective = rhAtConstantVaporPressure(taRaw, rhRaw, taEffective);
        const svfEffective = options.uhiEnabled && morph.hasVectorDetail ? uhi.svfEffective : 1.0;
        const groundAlbedo = options.uhiEnabled && morph.hasVectorDetail ? uhi.groundAlbedo : 0.2;
        const groundHeatingCoeff =
          options.uhiEnabled && morph.hasVectorDetail ? uhi.groundHeatingCoeff : 0.015;

        if (isClimate) {
          const cmipSample = sampleClimateDeltaBilinear(climateDelta, climateYear, uNorm, vNorm);
          if (cmipSample) usedCmip6Any = true;
          const proj = projectClimateHorizon({
            taC: taEffective,
            rhPct: rhEffective,
            v10Ms: v10Raw,
            ghiWm2: ghiRaw,
            dniWm2: dniRaw,
            dhiWm2: dhiRaw,
            cloudCoverPct: cloudRaw,
            lat,
            lng,
            utcMs,
            uhiAirDeltaC: uhiAirDelta,
            groundAlbedo,
            groundHeatingCoeff,
            fSun,
            svf: svfEffective,
            year: climateYear,
            scenario: options.climateScenario,
            cmip6DeltaSsp585C: cmipSample?.deltaSsp585C ?? null,
            cmip6SpreadC: cmipSample?.spreadC ?? null,
          });
          metrics.air_temp[idx] = proj.taProjectedC;
          metrics.mrt[idx] = proj.tmrtProjectedC;
          metrics.utci[idx] = proj.utciProjectedC;
          metrics.heat_index[idx] = proj.heatIndexProjectedC;
          metrics.apparent_temp[idx] = proj.apparentTempProjectedC;
          metrics.wet_bulb[idx] = proj.wetBulbProjectedC;
          metrics.wbgt[idx] = proj.wbgtProjectedC;
          metrics.dew_point[idx] = proj.dewPointProjectedC;
          utciFlagged[idx] = proj.utciOutsideDomain ? 1 : 0;
          missProbabilityPct[idx] = proj.uncertainty.missProbabilityPct;
          sigmaC[idx] = proj.uncertainty.sigmaC;
          missSum += proj.uncertainty.missProbabilityPct;
          sigmaSum += proj.uncertainty.sigmaC;
          validCount++;
        } else {
          const tmrt = computeSolarMRT({
            taC: taEffective,
            rhPct: rhEffective,
            ghiWm2: ghiRaw,
            dniWm2: dniRaw,
            dhiWm2: dhiRaw,
            cloudCoverPct: cloudRaw,
            solarAltitudeDeg: solar.altitudeDeg,
            fSun,
            svf: svfEffective,
            groundAlbedo,
            groundHeatingCoeff,
          });

          const utciRes = computeUTCI(taEffective, tmrt, v10Raw, rhEffective);
          const aux = computeAuxiliaryIndices(taEffective, rhEffective, tmrt, v10Raw);

          metrics.air_temp[idx] = taEffective;
          metrics.mrt[idx] = tmrt;
          metrics.utci[idx] = utciRes.utciC;
          metrics.heat_index[idx] = aux.heatIndexC;
          metrics.apparent_temp[idx] = aux.apparentTempC;
          metrics.wet_bulb[idx] = aux.wetBulbC;
          metrics.wbgt[idx] = aux.wbgtC;
          metrics.dew_point[idx] = aux.dewPointC;
          utciFlagged[idx] = isOutsideUtciDomain(utciRes.flags) ? 1 : 0;

          const ensSample = sampleEnsembleNearestOrBilinear(ensemble, h, uNorm, vNorm);
          const unc = computeForecastUncertainty({
            utciC: utciRes.utciC,
            leadHours,
            cloudCoverPct: cloudRaw,
            ghiWm2: ghiRaw,
            uhiEnabled: options.uhiEnabled && morph.hasVectorDetail,
            zoom: weather.zoom,
            ensembleSpread: ensSample,
          });

          missProbabilityPct[idx] = unc.missProbabilityPct;
          sigmaC[idx] = unc.sigmaC;
          missSum += unc.missProbabilityPct;
          sigmaSum += unc.sigmaC;
          validCount++;
        }
      }
    }

    hourlyMeanMissPct[h] = validCount > 0 ? missSum / validCount : 0;
    hourlyMeanSigmaC[h] = validCount > 0 ? sigmaSum / validCount : 0;
  }

  return {
    jobId: req.jobId,
    bounds,
    width,
    height,
    hoursCount,
    timestampsUtcMs: weather.timestampsUtcMs,
    hourlyIsoUtc: weather.hourlyIsoUtc,
    metrics,
    missProbabilityPct,
    utciFlagged,
    sigmaC,
    hourlyMeanMissPct,
    hourlyMeanSigmaC,
    usedEnsemble: Boolean(ensemble && !isClimate),
    usedCmip6: usedCmip6Any && isClimate,
  };
}

// Web Worker message listener (only active when running inside a DedicatedWorkerGlobalScope)
const workerSelf =
  typeof self !== 'undefined' && typeof (self as unknown as { postMessage?: unknown }).postMessage === 'function'
    ? (self as unknown as {
        onmessage: ((ev: MessageEvent<ThermalComputeRequest>) => void) | null;
        postMessage: (msg: ThermalWorkerResponse, transfer?: Transferable[]) => void;
      })
    : null;

if (workerSelf && typeof window === 'undefined') {
  workerSelf.onmessage = (event: MessageEvent<ThermalComputeRequest>) => {
    const req = event.data;
    if (!req || req.type !== 'compute') return;
    try {
      const result = runThermalGridComputation(req);
      const transferables: Transferable[] = [
        result.timestampsUtcMs.buffer,
        result.missProbabilityPct.buffer,
        result.utciFlagged.buffer,
        result.sigmaC.buffer,
        result.hourlyMeanMissPct.buffer,
        result.hourlyMeanSigmaC.buffer,
        ...Object.values(result.metrics).map((arr) => arr.buffer),
      ];
      workerSelf.postMessage({ type: 'computed', result }, transferables);
    } catch (err) {
      workerSelf.postMessage({
        type: 'error',
        jobId: req.jobId,
        message: err instanceof Error ? err.message : 'Thermal worker computation failed',
      });
    }
  };
}
