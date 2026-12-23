import { classifyUTCI } from './constants';
import type {
  ActivityRating,
  GoingOutAdvice,
  HourlyThermalPoint,
} from './types';

function localHour(utcMs: number, lng: number): number {
  return new Date(utcMs + Math.round(lng / 15) * 3_600_000).getUTCHours();
}

/** Hours when people would plan to be outside; "best time: 2 AM" helps nobody. */
const WAKING_FROM_H = 5;
const WAKING_TO_H = 21;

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
 * Generates actionable Going-Out guidance for the selected hour from a full day of forecast around it.
 */
export function computeGoingOutAdvice(
  timeline: readonly HourlyThermalPoint[],
  currentIdx: number,
  lng: number
): GoingOutAdvice {
  const safeCurrent = timeline[Math.min(Math.max(0, currentIdx), Math.max(0, timeline.length - 1))];
  if (!safeCurrent || timeline.length === 0) {
    return {
      bestUtcMs: null,
      bestWindowUtciC: 22,
      hottestUtcMs: null,
      walkRating: 'Ideal',
      runRating: 'Ideal',
      commuteRating: 'Ideal',
      sunVsShadeDeltaC: 0,
      headline: 'No forecast timeline loaded yet.',
      tip: 'Pan or click on the map to inspect local outdoor comfort.',
      reliabilityNote: null,
    };
  }

  // The next 24 hours, or the last 24 available when the selected hour is close to the end
  const from = Math.max(0, Math.min(currentIdx, timeline.length - 24));
  const scan = timeline.slice(from, from + 24);
  const sunShade = safeCurrent.utciSunC - safeCurrent.utciShadeC;
  const sunVsShadeDeltaC = Number.isFinite(sunShade) ? sunShade : 0;

  // Optimal window minimizes distance from thermoneutral sweet spot (19 °C)
  const waking = scan.filter((p) => {
    const h = localHour(p.utcMs, lng);
    return h >= WAKING_FROM_H && h <= WAKING_TO_H;
  });
  let bestPoint = waking[0] ?? scan[0]!;
  let bestPenalty = Infinity;
  let hottest: HourlyThermalPoint | null = null;

  for (const p of waking.length > 0 ? waking : scan) {
    const distNeutral = Math.abs(p.utciC - 19);
    if (distNeutral < bestPenalty) {
      bestPenalty = distNeutral;
      bestPoint = p;
    }
  }
  for (const p of scan) {
    if (Number.isFinite(p.heatIndexC) && (!hottest || p.heatIndexC > hottest.heatIndexC)) hottest = p;
  }

  const cat = classifyUTCI(safeCurrent.utciC);
  const walkRating = rateWalk(safeCurrent.utciC);
  const runRating = rateRun(safeCurrent.utciC);
  const commuteRating = rateCommute(safeCurrent.utciC);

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
    bestUtcMs: Number.isFinite(bestPoint.utciC) ? bestPoint.utcMs : null,
    bestWindowUtciC: bestPoint.utciC,
    hottestUtcMs: hottest?.utcMs ?? null,
    walkRating,
    runRating,
    commuteRating,
    sunVsShadeDeltaC,
    headline,
    tip,
    reliabilityNote,
  };
}
