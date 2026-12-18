import { classifyUTCI } from './constants';
import type {
  ActivityRating,
  GoingOutAdvice,
  HourlyThermalPoint,
  LivabilityProfile,
  UHIDecomposition,
} from './types';

function formatShortHour(utcMs: number, lng: number): string {
  const offsetHours = Math.round(lng / 15);
  const d = new Date(utcMs + offsetHours * 3_600_000);
  const h = d.getUTCHours().toString().padStart(2, '0');
  return `${h}:00`;
}

function rateWalk(utciC: number): ActivityRating {
  if (utciC >= 9 && utciC <= 28) return 'Ideal';
  if (utciC >= -5 && utciC <= 36) return 'Caution';
  return 'Avoid';
}

function rateRun(utciC: number): ActivityRating {
  if (utciC >= 5 && utciC <= 24) return 'Ideal';
  if (utciC >= -8 && utciC <= 31.5) return 'Caution';
  return 'Avoid';
}

function rateCommute(utciC: number): ActivityRating {
  if (utciC >= 4 && utciC <= 30) return 'Ideal';
  if (utciC >= -10 && utciC <= 37.5) return 'Caution';
  return 'Avoid';
}

/**
 * Generates actionable Going-Out guidance from the next 24 hours of UTCI + uncertainty.
 */
export function computeGoingOutAdvice(
  timeline: readonly HourlyThermalPoint[],
  currentIdx: number,
  lng: number,
  sunVsShadeDeltaC: number
): GoingOutAdvice {
  const safeCurrent = timeline[Math.min(Math.max(0, currentIdx), Math.max(0, timeline.length - 1))];
  if (!safeCurrent || timeline.length === 0) {
    return {
      bestWindowLabel: '—',
      bestWindowUtciC: 22,
      peakHazardLabel: '—',
      peakHazardUtciC: 22,
      walkRating: 'Ideal',
      runRating: 'Ideal',
      commuteRating: 'Ideal',
      sunVsShadeDeltaC: 0,
      headline: 'No forecast timeline loaded yet.',
      tip: 'Pan or click on the map to inspect local outdoor comfort.',
      reliabilityNote: null,
    };
  }

  const windowSlice = timeline.slice(currentIdx, Math.min(timeline.length, currentIdx + 24));
  const scan = windowSlice.length > 0 ? windowSlice : [safeCurrent];

  // Optimal window minimizes distance from thermoneutral sweet spot (19 °C)
  let bestPoint = scan[0]!;
  let bestPenalty = Infinity;
  let peakPoint = scan[0]!;
  let maxStrain = -Infinity;

  for (const p of scan) {
    const distNeutral = Math.abs(p.utciC - 19);
    if (distNeutral < bestPenalty) {
      bestPenalty = distNeutral;
      bestPoint = p;
    }
    const strain = p.utciC > 26 ? p.utciC - 26 : p.utciC < 9 ? 9 - p.utciC : 0;
    if (strain > maxStrain) {
      maxStrain = strain;
      peakPoint = p;
    }
  }

  const cat = classifyUTCI(safeCurrent.utciC);
  const walkRating = rateWalk(safeCurrent.utciC);
  const runRating = rateRun(safeCurrent.utciC);
  const commuteRating = rateCommute(safeCurrent.utciC);

  const bestWindowLabel = `${formatShortHour(bestPoint.utcMs, lng)} local`;
  const peakHazardLabel = `${formatShortHour(peakPoint.utcMs, lng)} local`;

  let headline = `${cat.shortLabel} at selected hour`;
  if (walkRating === 'Ideal') {
    headline = 'Comfortable outdoor conditions now';
  } else if (safeCurrent.utciC > 38) {
    headline = 'High outdoor heat strain — shift plans cooler';
  } else if (safeCurrent.utciC < 0) {
    headline = 'Cold outdoor strain — bundle against wind';
  }

  let tip = cat.guidance;
  if (sunVsShadeDeltaC >= 3.5 && safeCurrent.utciC > 28) {
    tip = `${cat.guidance} Seeking building/tree shade cuts feels-like stress by ${sunVsShadeDeltaC.toFixed(1)} °C right now.`;
  } else if (safeCurrent.dewPointC >= 22) {
    tip = `${cat.guidance} High dew point (${safeCurrent.dewPointC.toFixed(1)} °C) slows sweat cooling—hydrate proactively.`;
  }

  const reliabilityNote =
    safeCurrent.uncertainty.missProbabilityPct >= 35
      ? `Extended horizon warning: ${safeCurrent.uncertainty.missProbabilityPct}% chance true UTCI differs by >±${safeCurrent.uncertainty.toleranceC.toFixed(0)}°C — verify closer to departure.`
      : null;

  return {
    bestWindowLabel,
    bestWindowUtciC: bestPoint.utciC,
    peakHazardLabel,
    peakHazardUtciC: peakPoint.utciC,
    walkRating,
    runRating,
    commuteRating,
    sunVsShadeDeltaC,
    headline,
    tip,
    reliabilityNote,
  };
}

/**
 * Computes a transparent 0–100 Thermal Livability & Relocation Profile
 * from observed hourly meteorology, urban heat island intensity, and 2035/2050 trajectory.
 */
export function computeLivabilityProfile(
  timeline: readonly HourlyThermalPoint[],
  uhi: UHIDecomposition,
  lat: number
): LivabilityProfile {
  if (timeline.length === 0) {
    return {
      score: 70,
      verdict: 'Balanced Climate',
      comfortHoursPct: 60,
      nightRecoveryMeanC: 20,
      humidBurdenPct: 20,
      uhiPenaltyPts: 0,
      projected2035UtciMeanC: 24,
      projected2050UtciMeanC: 25,
      extremeHeatDaysCurrentEst: 10,
      extremeHeatDays2050Est: 18,
      extremeHeatDays2050Range: [12, 26],
      summary: 'Awaiting local meteorological series.',
    };
  }

  let comfortCount = 0;
  let humidCount = 0;
  let heatHoursCount = 0;
  let nightUtciSum = 0;
  let nightCount = 0;
  let utciSum = 0;
  let peakDailyMax = -Infinity;

  for (const p of timeline) {
    utciSum += p.utciC;
    if (p.utciC > peakDailyMax) peakDailyMax = p.utciC;
    if (p.utciC >= 9 && p.utciC <= 26) comfortCount++;
    if (p.dewPointC >= 21 || p.wetBulbC >= 26) humidCount++;
    if (p.utciC >= 32) heatHoursCount++;
    if (p.ghiWm2 < 15) {
      nightUtciSum += p.utciC;
      nightCount++;
    }
  }

  const n = timeline.length;
  const comfortHoursPct = Math.round((comfortCount / n) * 100);
  const humidBurdenPct = Math.round((humidCount / n) * 100);
  const meanUtciC = utciSum / n;
  const nightRecoveryMeanC = nightCount > 0 ? nightUtciSum / nightCount : meanUtciC - 3;

  // Penalize tropical nights (night UTCI > 25 °C prevents indoor passive cooling)
  const nightPenalty = Math.max(0, (nightRecoveryMeanC - 23.5) * 3.8);
  const extremeHeatPenalty = (heatHoursCount / n) * 28;
  const coldPenalty = meanUtciC < 5 ? (5 - meanUtciC) * 1.9 : 0;
  const humidPenalty = (humidBurdenPct / 100) * 14;
  const uhiPenaltyPts = Math.round(Math.max(0, uhi.totalAirDeltaC) * 3.5);

  const rawScore =
    86 -
    nightPenalty -
    extremeHeatPenalty -
    coldPenalty -
    humidPenalty -
    uhiPenaltyPts +
    comfortHoursPct * 0.18;
  const score = Math.max(8, Math.min(98, Math.round(rawScore)));

  let verdict = 'Moderate Comfort';
  if (score >= 80) verdict = 'Prime Thermal Comfort';
  else if (score >= 65) verdict = 'Favorable with Midday Caution';
  else if (score >= 48) verdict = 'High Heat / Humidity Strain';
  else verdict = 'Severe Thermal Exposure';

  // Estimate regional warming trajectory (lat-weighted SSP2-4.5 / SSP5-8.5 midpoint)
  const absLat = Math.abs(lat);
  const latFactor = absLat > 45 ? 1.35 : 1.05;
  const delta2035 = 0.55 * latFactor;
  const delta2050 = 1.28 * latFactor;
  const projected2035UtciMeanC = meanUtciC + delta2035;
  const projected2050UtciMeanC = meanUtciC + delta2050;

  // Heuristic annual strong-heat-day translation anchored to local peak & latitude seasonality
  const seasonSpanFactor = absLat < 22 ? 260 : absLat < 38 ? 140 : 65;
  const currentExceed = Math.max(0, Math.min(1, (peakDailyMax - 30) / 14));
  const futureExceed = Math.max(0, Math.min(1, (peakDailyMax + delta2050 * 1.25 - 30) / 14));
  const extremeHeatDaysCurrentEst = Math.round(currentExceed * seasonSpanFactor);
  const extremeHeatDays2050Est = Math.max(
    extremeHeatDaysCurrentEst,
    Math.round(futureExceed * seasonSpanFactor)
  );
  const extremeHeatDays2050Range: [number, number] = [
    Math.max(0, Math.round(extremeHeatDays2050Est * 0.72)),
    Math.min(365, Math.round(extremeHeatDays2050Est * 1.32 + 4)),
  ];

  const summary =
    nightRecoveryMeanC > 24
      ? `Warm nights (${nightRecoveryMeanC.toFixed(1)}°C) limit passive overnight cooling; UHI adds ${uhi.totalAirDeltaC >= 0 ? '+' : ''}${uhi.totalAirDeltaC.toFixed(1)}°C locally.`
      : `Good overnight thermal recovery (${nightRecoveryMeanC.toFixed(1)}°C) with ${comfortHoursPct}% comfortable hours in current sample.`;

  return {
    score,
    verdict,
    comfortHoursPct,
    nightRecoveryMeanC,
    humidBurdenPct,
    uhiPenaltyPts,
    projected2035UtciMeanC,
    projected2050UtciMeanC,
    extremeHeatDaysCurrentEst,
    extremeHeatDays2050Est,
    extremeHeatDays2050Range,
    summary,
  };
}
