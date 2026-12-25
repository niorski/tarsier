import { dewPointC, saturationVaporPressureKPa } from './psychrometrics';

/**
 * The forecast runs cooler and drier than Metro Manila's two weather stations measure. These amounts
 * are added to its air temperature and dew point there. One amount for the whole metro: two stations
 * cannot say how it differs between neighbourhoods. Method and results: docs/08-forecast-margin.md.
 * Rebuild: scripts/forecast-margin/correct.py.
 */
export const STATION_CORRECTION = {
  day: { airC: 1.32, dewPointC: 1.09 },
  night: { airC: 0.95, dewPointC: 0.54 },
} as const;

/** Applied in full this far outside the metro (one step of the map's forecast points)... */
const FULL_DEG = 0.25;
/** ...and gone after this much more, about 50 km, so that the map shows no edge. */
const FADE_DEG = 0.45;
/** Wider steps than this belong to country and world views, which are too coarse for one city. */
const COARSEST_STEP_DEG = 2;

type Bounds = readonly [west: number, south: number, east: number, north: number];

/** 1 in and just around the metro, 0 far from it. `stepDeg` is the spacing of the forecast points. */
export function correctionShare(lng: number, lat: number, metro: Bounds, stepDeg = 0): number {
  const [west, south, east, north] = metro;
  const outside = Math.hypot(Math.max(west - lng, 0, lng - east), Math.max(south - lat, 0, lat - north));
  const full = stepDeg <= COARSEST_STEP_DEG ? Math.max(FULL_DEG, stepDeg) : FULL_DEG;
  return Math.max(0, Math.min(1, 1 - (outside - full) / FADE_DEG));
}

/** 1 by day, 0 by night in Manila, changing over two hours around 8 AM and 8 PM. */
function dayShare(utcMs: number): number {
  const hour = ((utcMs / 3_600_000 + 8) % 24 + 24) % 24;
  return Math.max(0, Math.min(1, (hour - 7) / 2, (21 - hour) / 2));
}

/** Corrected copies of the forecast's air temperature and humidity (hours × points). The input is left as it is. */
export function correctToStations(
  taC: Float32Array,
  rhPct: Float32Array,
  timestampsUtcMs: ArrayLike<number>,
  shares: ArrayLike<number>
): { taC: Float32Array; rhPct: Float32Array } {
  const out = { taC: taC.slice(), rhPct: rhPct.slice() };
  const points = shares.length;
  const { day, night } = STATION_CORRECTION;
  for (let h = 0; h < timestampsUtcMs.length; h++) {
    const d = dayShare(timestampsUtcMs[h]!);
    const airC = night.airC + d * (day.airC - night.airC);
    const dewC = night.dewPointC + d * (day.dewPointC - night.dewPointC);
    for (let p = 0; p < points; p++) {
      const share = shares[p]!;
      const i = h * points + p;
      const ta = taC[i]!;
      if (!(share > 0) || !Number.isFinite(ta)) continue;
      out.taC[i] = ta + share * airC;
      const rh = rhPct[i]!;
      if (!Number.isFinite(rh)) continue;
      const e = saturationVaporPressureKPa(dewPointC(ta, rh) + share * dewC);
      out.rhPct[i] = Math.min(100, (100 * e) / saturationVaporPressureKPa(ta + share * airC));
    }
  }
  return out;
}
