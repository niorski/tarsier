import { weatherAtPoint } from './fine';
import { computeSolarMRT } from './mrt';
import { getSolarPosition } from './solar';
import { airportShare, dayStep, yearStep } from './stationCorrection';
import { USUAL_SHADE_UTCI_C } from './stationNormals';
import { computeUTCI } from './utci';
import type { RawWeatherGridPayload } from './workerTypes';

/** Usual UTCI in the shade in Metro Manila for this date and hour, from station readings of 2016 to 2025. */
export function usualShadeUtciC(lng: number, lat: number, utcMs: number): number {
  const [m0, m1, tm] = yearStep(utcMs);
  const [s0, s1, ts] = dayStep(utcMs);
  const at = (station: number) => {
    const month = (m: number) => {
      const steps = USUAL_SHADE_UTCI_C[station]![m]!;
      return steps[s0]! + (steps[s1]! - steps[s0]!) * ts;
    };
    return month(m0) + (month(m1) - month(m0)) * tm;
  };
  return at(1) + airportShare(lng, lat) * (at(0) - at(1));
}

export type VersusUsual = 'much_cooler' | 'cooler' | 'usual' | 'warmer' | 'much_warmer';

/** Smaller differences are often on the wrong side of usual when checked against the stations */
const UNUSUAL_C = 1.5;
const VERY_UNUSUAL_C = 3;

export function describeVersusUsual(differenceC: number): VersusUsual | null {
  if (!Number.isFinite(differenceC)) return null;
  const size = Math.abs(differenceC);
  if (size < UNUSUAL_C) return 'usual';
  const warmer = differenceC > 0;
  return size < VERY_UNUSUAL_C ? (warmer ? 'warmer' : 'cooler') : warmer ? 'much_warmer' : 'much_cooler';
}

/** Beyond this the forecast is on the right side of usual too rarely to say so (docs/08-forecast-margin.md) */
const MAX_DAYS_AHEAD = 6;

/**
 * How an hour compares with what is usual for its date and time of day. Uses the forecast for open
 * ground in the shade, as the stations stand, so a dense block is not called "warmer than usual" just
 * for being dense. Only for Metro Manila: `weather` is the corrected forecast of that area.
 */
export function versusUsual(
  weather: RawWeatherGridPayload,
  hourIndex: number,
  lng: number,
  lat: number,
  nowUtcMs: number
): VersusUsual | null {
  const w = weatherAtPoint(weather, hourIndex, lng, lat);
  const utcMs = weather.timestampsUtcMs[hourIndex];
  if (!w || utcMs === undefined || utcMs - nowUtcMs > MAX_DAYS_AHEAD * 86_400_000) return null;
  const tmrt = computeSolarMRT({
    taC: w.ta,
    rhPct: w.rh,
    ghiWm2: w.ghi,
    dniWm2: w.dni,
    dhiWm2: w.dhi,
    cloudCoverPct: w.cloud,
    solarAltitudeDeg: getSolarPosition(lat, lng, utcMs).altitudeDeg,
    fSun: 0,
  });
  return describeVersusUsual(computeUTCI(w.ta, tmrt, w.v10, w.rh).utciC - usualShadeUtciC(lng, lat, utcMs));
}
