import { classifyUTCI } from './constants';
import type {
  ActivityRating,
  GoingOutAdvice,
  HourlyThermalPoint,
} from './types';

function localHour(utcMs: number, lng: number): number {
  return new Date(utcMs + Math.round(lng / 15) * 3_600_000).getUTCHours();
}

function formatShortHour(utcMs: number, lng: number): string {
  const h = localHour(utcMs, lng);
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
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
  const waking = scan.filter((p) => {
    const h = localHour(p.utcMs, lng);
    return h >= WAKING_FROM_H && h <= WAKING_TO_H;
  });
  let bestPoint = waking[0] ?? scan[0]!;
  let bestPenalty = Infinity;
  let peakPoint = scan[0]!;
  let maxStrain = -Infinity;

  for (const p of waking.length > 0 ? waking : scan) {
    const distNeutral = Math.abs(p.utciC - 19);
    if (distNeutral < bestPenalty) {
      bestPenalty = distNeutral;
      bestPoint = p;
    }
  }
  for (const p of scan) {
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

  const bestWindowLabel = formatShortHour(bestPoint.utcMs, lng);
  const peakHazardLabel = formatShortHour(peakPoint.utcMs, lng);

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
