import { classifyUTCI, DEFAULT_UNCERTAINTY_TOLERANCE_C } from './constants';
import type {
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
}

/**
 * Quantifies forecast uncertainty and computes:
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

  // 2. Atmospheric model uncertainty
  let sigmaModelC = 0;
  let source: UncertaintySource = 'skill-decay';

  if (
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
  if (source === 'ensemble') {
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
