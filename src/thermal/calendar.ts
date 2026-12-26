import type { HourHeat } from './activities';

/** Days shown in the planning calendar, today included: as far as the forecast goes. */
export const CALENDAR_DAYS = 14;

/**
 * How far past forecasts of UTCI in Metro Manila, corrected as in stationCorrection.ts, were from UTCI
 * worked out from what weather stations then measured: 8 times out of 10, no further than this. One
 * value per day ahead, today first. For the shade; in the sun it is about 0.2 more on the first day.
 * Method, sources and full table: docs/08-forecast-margin.md. Rebuild: scripts/forecast-margin.
 */
export const FORECAST_MARGIN_C: readonly number[] = [1.7, 1.7, 1.8, 2, 2, 2, 2.1, 2.1, 2.1, 2.2, 2.4, 2.4, 2.4, 2.5];

/** How much a day's forecast says beyond what is usual for the season, from the same comparison. */
export type DayTrust = 'forecast' | 'rough' | 'season';

export interface DayGuide {
  marginC: number;
  trust: DayTrust;
}

/** null for days the comparison does not cover. */
export function dayGuide(dayOffset: number): DayGuide | null {
  const marginC = FORECAST_MARGIN_C[dayOffset];
  if (marginC === undefined) return null;
  return { marginC, trust: dayOffset < 2 ? 'forecast' : dayOffset < 6 ? 'rough' : 'season' };
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Start of a local day (0 = today) in UTC. Local time follows longitude, as everywhere in the app. */
export function localMidnightUtcMs(lng: number, dayOffset: number, nowUtcMs: number): number {
  const offsetMs = Math.round(lng / 15) * HOUR_MS;
  return Math.floor((nowUtcMs + offsetMs) / DAY_MS) * DAY_MS - offsetMs + dayOffset * DAY_MS;
}

/** Which local day a time falls on: 0 today, 1 tomorrow, negative when past. */
export function dayOffsetOf(utcMs: number, lng: number, nowUtcMs: number): number {
  return Math.floor((utcMs - localMidnightUtcMs(lng, 0, nowUtcMs)) / DAY_MS);
}

export interface CalendarDay {
  dayOffset: number;
  startUtcMs: number;
  /** null when the forecast does not cover the day's hours still to come */
  hottest: HourHeat | null;
  coolest: HourHeat | null;
}

/** Hottest and coolest hour of each day the forecast reaches. Today counts only the hours that are not over yet. */
export function calendarDays(timeline: readonly HourHeat[], lng: number, nowUtcMs: number): CalendarDay[] {
  const byTime = new Map(timeline.map((h) => [h.utcMs, h.feelsC]));
  const days = Array.from({ length: CALENDAR_DAYS }, (_, dayOffset) => {
    const startUtcMs = localMidnightUtcMs(lng, dayOffset, nowUtcMs);
    let hottest: HourHeat | null = null;
    let coolest: HourHeat | null = null;
    for (let h = 0; h < 24; h++) {
      const utcMs = startUtcMs + h * HOUR_MS;
      if (utcMs + HOUR_MS <= nowUtcMs) continue;
      const feelsC = byTime.get(utcMs) ?? NaN;
      // A gap could hide the hottest hour, so a day with one shows no numbers
      if (!Number.isFinite(feelsC)) return { dayOffset, startUtcMs, hottest: null, coolest: null };
      if (!hottest || feelsC > hottest.feelsC) hottest = { utcMs, feelsC };
      if (!coolest || feelsC < coolest.feelsC) coolest = { utcMs, feelsC };
    }
    return { dayOffset, startUtcMs, hottest, coolest };
  });
  // Between midnight and 8 AM the forecast stops short of the last day: leave that day out
  if (!days.at(-1)!.hottest && days.at(-2)!.hottest) days.pop();
  return days;
}
