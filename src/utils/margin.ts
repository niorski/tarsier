import { touchesMetroManila } from '../data/metroManila';
import { dayGuide, dayOffsetOf, type DayGuide } from '../thermal/calendar';

/** The margin of error was measured at Metro Manila weather stations, so it is shown only there. */
export function hasMarginAt([lng, lat]: [number, number]): boolean {
  return touchesMetroManila(lng, lat, lng, lat);
}

/** Margin of error for a forecast time at a place; null where or when it was not measured. */
export function marginAt(lngLat: [number, number], utcMs: number, nowUtcMs: number): DayGuide | null {
  return hasMarginAt(lngLat) ? dayGuide(Math.max(0, dayOffsetOf(utcMs, lngLat[0], nowUtcMs))) : null;
}
