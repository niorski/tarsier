import { classifyUTCI, DEFAULT_UNCERTAINTY_TOLERANCE_C } from './constants';
import { computeAuxiliaryIndices } from './indices';
import { computeSolarMRT } from './mrt';
import { getSolarPosition } from './solar';
import { computeUTCI, isOutsideUtciDomain } from './utci';
import type {
  ClimateScenario,
  ConfidenceTier,
  EnsembleSpreadSample,
  UncertaintyResult,
  UncertaintySource,
} from './types';

/**
 * Complementary error function erfc(x) via Abramowitz & Stegun 7.1.26 (error < 1.5e-7).
 */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const ans =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t *
                                  (1.48851587 +
                                    t * (-0.82215223 + t * 0.17087277))))))))
    );
  return x >= 0 ? ans : 2 - ans;
}

function normalCdf(x: number, mean: number, sigma: number): number {
  if (sigma <= 1e-6) return x >= mean ? 1 : 0;
  return 0.5 * erfc(-(x - mean) / (Math.SQRT2 * sigma));
}

function confidenceTierFromPct(missPct: number): ConfidenceTier {
  if (missPct < 15) return 'Very High';
  if (missPct < 30) return 'High';
  if (missPct < 50) return 'Moderate';
  if (missPct < 70) return 'Low';
  return 'Speculative';
}

export interface UncertaintyInput {
  utciC: number;
  leadHours: number;
  cloudCoverPct: number;
  ghiWm2: number;
  uhiEnabled: boolean;
  zoom?: number;
  ensembleSpread?: EnsembleSpreadSample | null;
  toleranceC?: number;
  isClimateProjection?: boolean;
  climateYear?: 2035 | 2050;
  climateScenario?: ClimateScenario;
  cmip6SpreadC?: number | null;
}

/**
 * Quantifies honest forecast or climate projection uncertainty and computes:
 * - missProbabilityPct: % likelihood actual UTCI differs by > toleranceC (default 2.0 °C)
 * - bandShiftProbabilityPct: % likelihood true UTCI shifts into another stress category
 * - p10C / p50C / p90C confidence interval
 */
export function computeForecastUncertainty(input: UncertaintyInput): UncertaintyResult {
  const toleranceC = input.toleranceC ?? DEFAULT_UNCERTAINTY_TOLERANCE_C;
  const safeLead = Math.max(0, input.leadHours);

  // 1. Observational + sub-grid UTCI representativeness floor (~1.05 °C baseline, +0.35 °C with urban UHI)
  const zoomPenalty = input.zoom && input.zoom >= 14 ? 0.3 : 0;
  const uhiPenalty = input.uhiEnabled ? 0.35 : 0;
  const sigmaObsC = Math.sqrt(1.05 * 1.05 + zoomPenalty * zoomPenalty + uhiPenalty * uhiPenalty);

  // 2. Atmospheric model / scenario uncertainty
  let sigmaModelC = 0;
  let source: UncertaintySource = 'skill-decay';

  if (input.isClimateProjection) {
    source = 'climate-scenario';
    const yearsAhead = input.climateYear === 2050 ? 24 : 9;
    const scenarioSpread = input.climateScenario === 'ssp585' ? 0.65 : 0.4;
    const gcmExtra =
      input.cmip6SpreadC !== null && input.cmip6SpreadC !== undefined && Number.isFinite(input.cmip6SpreadC)
        ? Math.min(1.4, input.cmip6SpreadC * 0.6)
        : 0;
    // Multi-model GCM + internal weather variability + emissions uncertainty
    sigmaModelC = Math.hypot(1.9 + (yearsAhead / 24) * 1.65 + scenarioSpread, gcmExtra);
  } else if (
    input.ensembleSpread &&
    (input.ensembleSpread.sigmaTaC > 0 ||
      input.ensembleSpread.sigmaGhiWm2 > 0 ||
      input.ensembleSpread.sigmaV10Ms > 0)
  ) {
    source = 'ensemble';
    // Propagate 51-member ECMWF ensemble spreads into approximate UTCI sigma
    const sTa = input.ensembleSpread.sigmaTaC;
    const sRh = input.ensembleSpread.sigmaRhPct;
    const sV = input.ensembleSpread.sigmaV10Ms;
    const sGhi = input.ensembleSpread.sigmaGhiWm2;
    const rawEnsUtci = Math.sqrt(
      Math.pow(1.1 * sTa, 2) +
        Math.pow(0.09 * sRh, 2) +
        Math.pow(1.0 * sV, 2) +
        Math.pow(0.009 * sGhi, 2)
    );
    // Blend with synoptic chaos floor for multi-day lead time
    const synopticFloor = 0.45 * Math.pow(1 + safeLead / 20, 0.8);
    sigmaModelC = Math.max(rawEnsUtci, synopticFloor);
  } else {
    // Lorenz/WMO calibrated UTCI skill-decay curve across 0..336h
    sigmaModelC = 0.48 * Math.pow(1 + safeLead / 16, 0.84);
  }

  // 3. Broken-cloud / convective solar uncertainty during daylight
  let sigmaRegimeC = 0;
  if (input.ghiWm2 > 120 && input.cloudCoverPct >= 20 && input.cloudCoverPct <= 80) {
    const cloudPeak = 1 - Math.abs(input.cloudCoverPct - 50) / 35;
    sigmaRegimeC = 0.55 * Math.max(0, cloudPeak);
  }

  const sigmaC = Math.sqrt(
    sigmaObsC * sigmaObsC + sigmaModelC * sigmaModelC + sigmaRegimeC * sigmaRegimeC
  );

  // P(|error| > toleranceC) = erfc(toleranceC / (sqrt(2) * sigmaC))
  const rawMissPct = 100 * erfc(toleranceC / (Math.SQRT2 * sigmaC));
  const missProbabilityPct = Math.max(5, Math.min(95, Math.round(rawMissPct)));

  // Probability that actual UTCI lands outside the predicted stress category
  const cat = classifyUTCI(input.utciC);
  const pBelow = Number.isFinite(cat.minC) ? normalCdf(cat.minC, input.utciC, sigmaC) : 0;
  const pAbove = Number.isFinite(cat.maxC) ? 1 - normalCdf(cat.maxC, input.utciC, sigmaC) : 0;
  const bandShiftProbabilityPct = Math.max(1, Math.min(92, Math.round((pBelow + pAbove) * 100)));

  const p10C = input.utciC - 1.28155 * sigmaC;
  const p50C = input.utciC;
  const p90C = input.utciC + 1.28155 * sigmaC;
  const confidenceTier = confidenceTierFromPct(missProbabilityPct);

  let summary = '';
  if (input.isClimateProjection) {
    summary = `${missProbabilityPct}% scenario & GCM variance (>±${toleranceC.toFixed(0)}°C) for ${input.climateYear ?? 2050} multi-model projection.`;
  } else if (source === 'ensemble') {
    summary = `~${missProbabilityPct}% likely off (>±${toleranceC.toFixed(0)}°C), a rough estimate from 51-member ECMWF ensemble spread & sub-grid terrain.`;
  } else {
    summary = `~${missProbabilityPct}% likely off (>±${toleranceC.toFixed(0)}°C), a rough estimate from lead time & cloud variability.`;
  }

  return {
    sigmaC,
    sigmaObsC,
    sigmaModelC,
    sigmaRegimeC,
    p10C,
    p50C,
    p90C,
    missProbabilityPct,
    bandShiftProbabilityPct,
    toleranceC,
    confidenceTier,
    source,
    summary,
  };
}

export interface ClimateProjectionParams {
  taC: number;
  rhPct: number;
  v10Ms: number;
  ghiWm2: number;
  dniWm2: number;
  dhiWm2: number;
  cloudCoverPct: number;
  lat: number;
  lng: number;
  utcMs: number;
  uhiAirDeltaC: number;
  groundAlbedo: number;
  groundHeatingCoeff: number;
  fSun: number;
  svf: number;
  year: 2035 | 2050;
  scenario: ClimateScenario;
  /** Optional live CMIP6 HighResMIP delta (°C) vs 2018-2022 baseline (SSP5-8.5 reference) */
  cmip6DeltaSsp585C?: number | null;
  /** Optional inter-model spread (°C) between EC-Earth3P-HR and MRI-AGCM3-2-S */
  cmip6SpreadC?: number | null;
}

/**
 * Projects future regional warming (CMIP6 HighResMIP deltas when available, otherwise
 * IPCC AR6 latitude-weighted amplification + urban compounding) over observed local
 * baseline weather for 2035 and 2050 relocation planning.
 */
export function projectClimateHorizon(params: ClimateProjectionParams): {
  taProjectedC: number;
  rhProjectedPct: number;
  tmrtProjectedC: number;
  utciProjectedC: number;
  heatIndexProjectedC: number;
  apparentTempProjectedC: number;
  wetBulbProjectedC: number;
  wbgtProjectedC: number;
  dewPointProjectedC: number;
  /** UTCI inputs were clamped into the polynomial's fitted domain (isOutsideUtciDomain) */
  utciOutsideDomain: boolean;
  warmingDeltaC: number;
  uncertainty: UncertaintyResult;
} {
  const urbanCompound = params.uhiAirDeltaC > 0 ? 1 + Math.min(0.22, params.uhiAirDeltaC * 0.05) : 1;
  let warmingDeltaC: number;

  if (
    params.cmip6DeltaSsp585C !== null &&
    params.cmip6DeltaSsp585C !== undefined &&
    Number.isFinite(params.cmip6DeltaSsp585C)
  ) {
    // IPCC AR6 WG1 Table SPM.1 scenario scaling relative to HighResMIP SSP5-8.5 trajectory
    const scenarioRatio =
      params.scenario === 'ssp585' ? 1.0 : params.year === 2035 ? 0.85 : 0.72;
    warmingDeltaC = Math.max(0.0, params.cmip6DeltaSsp585C) * scenarioRatio * urbanCompound;
  } else {
    // IPCC AR6 global-mean warming delta relative to 2025 baseline + latitude amplification
    const baseGlobalDelta =
      params.year === 2035
        ? params.scenario === 'ssp585'
          ? 0.55
          : 0.42
        : params.scenario === 'ssp585'
        ? 1.55
        : 0.98;

    const absLat = Math.abs(params.lat);
    const polarAmp = absLat > 45 ? 1 + ((absLat - 45) / 45) * 0.65 : 1 + (absLat / 45) * 0.12;
    warmingDeltaC = baseGlobalDelta * polarAmp * urbanCompound;
  }

  const taProjectedC = params.taC + warmingDeltaC;
  // Clausius-Clapeyron holds specific humidity roughly near constant / slight RH dip over land
  const rhProjectedPct = Math.max(8, Math.min(98, params.rhPct - warmingDeltaC * 0.65));

  const solarPos = getSolarPosition(params.lat, params.lng, params.utcMs);
  const tmrtProjectedC = computeSolarMRT({
    taC: taProjectedC,
    rhPct: rhProjectedPct,
    ghiWm2: params.ghiWm2,
    dniWm2: params.dniWm2,
    dhiWm2: params.dhiWm2,
    cloudCoverPct: params.cloudCoverPct,
    solarAltitudeDeg: solarPos.altitudeDeg,
    fSun: params.fSun,
    svf: params.svf,
    groundAlbedo: params.groundAlbedo,
    groundHeatingCoeff: params.groundHeatingCoeff,
  });

  const utciRes = computeUTCI(taProjectedC, tmrtProjectedC, params.v10Ms, rhProjectedPct);
  const aux = computeAuxiliaryIndices(taProjectedC, rhProjectedPct, tmrtProjectedC, params.v10Ms);

  const uncertainty = computeForecastUncertainty({
    utciC: utciRes.utciC,
    leadHours: params.year === 2050 ? 200_000 : 80_000,
    cloudCoverPct: params.cloudCoverPct,
    ghiWm2: params.ghiWm2,
    uhiEnabled: params.uhiAirDeltaC > 0,
    isClimateProjection: true,
    climateYear: params.year,
    climateScenario: params.scenario,
    cmip6SpreadC: params.cmip6SpreadC,
  });

  return {
    taProjectedC,
    rhProjectedPct,
    tmrtProjectedC,
    utciProjectedC: utciRes.utciC,
    heatIndexProjectedC: aux.heatIndexC,
    apparentTempProjectedC: aux.apparentTempC,
    wetBulbProjectedC: aux.wetBulbC,
    wbgtProjectedC: aux.wbgtC,
    dewPointProjectedC: aux.dewPointC,
    utciOutsideDomain: isOutsideUtciDomain(utciRes.flags),
    warmingDeltaC,
    uncertainty,
  };
}
