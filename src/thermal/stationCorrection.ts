import { latToMercatorY, mercatorYToLat } from './interpolate';
import { dewPointC, saturationVaporPressureKPa } from './psychrometrics';
import { AIRPORT_LAST_YEAR, SCIENCE_GARDEN_OFFSET } from './stationNormals';
import type { RawWeatherGridPayload } from './workerTypes';

/**
 * The forecast's air temperature, dew point and wind are off at Metro Manila's two weather stations, by
 * amounts that differ between the two and through the day. They are brought to what the stations
 * measured over the last 30 days, blended by distance in between. Method, test and results:
 * docs/08-forecast-margin.md. Rebuild: scripts/forecast-margin/utci_correct.ts.
 */

/** What to add to air temperature and dew point (°C), and what to multiply the wind by */
export type StationAmounts = readonly [airC: number, dewPointC: number, windFactor: number];
/** One entry per 3 hours, centred on 2, 5, 8, 11 AM and 2, 5, 8, 11 PM in Manila */
export type StationDay = readonly StationAmounts[];
export const STEPS_PER_DAY = 8;

export interface StationFit {
  airport: StationDay;
  scienceGarden: StationDay;
}

export const STATIONS = {
  airport: { lng: 121.0194, lat: 14.5086 },
  scienceGarden: { lng: 121.044, lat: 14.645 },
} as const;

/** Position in a day of 3-hour steps: the step before, the step after, and how far between them */
export function dayStep(utcMs: number): [before: number, after: number, t: number] {
  const hour = ((utcMs / 3_600_000 + 8) % 24 + 24) % 24;
  const p = ((hour - 2) / 3 + STEPS_PER_DAY) % STEPS_PER_DAY;
  const i = Math.floor(p);
  return [i, (i + 1) % STEPS_PER_DAY, p - i];
}

/** Position in a year of monthly values that each stand for the middle of their month */
export function yearStep(utcMs: number): [before: number, after: number, t: number] {
  const d = new Date(utcMs + 8 * 3_600_000);
  const daysInMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const p = d.getUTCMonth() + (d.getUTCDate() - 0.5) / daysInMonth - 0.5;
  const i = Math.floor(p);
  return [(i + 12) % 12, (i + 1) % 12, p - i];
}

/**
 * Amounts for both stations at this time of year. `airport` comes from its live reports; without them,
 * the last full year's average stands in. Science Garden has no live reports, so it follows the airport
 * plus the usual difference between the two.
 */
export function stationFit(airport: StationDay | null, utcMs: number): StationFit {
  const base = airport ?? AIRPORT_LAST_YEAR;
  const [m0, m1, t] = yearStep(utcMs);
  return {
    airport: base,
    scienceGarden: base.map(([air, dew, wind], step) => {
      const a = SCIENCE_GARDEN_OFFSET[m0]![step]!;
      const b = SCIENCE_GARDEN_OFFSET[m1]![step]!;
      return [
        air + a[0] + (b[0] - a[0]) * t,
        dew + a[1] + (b[1] - a[1]) * t,
        wind * (a[2] + (b[2] - a[2]) * t),
      ] as const;
    }),
  };
}

/** How much a place follows the airport rather than Science Garden (0 to 1), by distance */
export function airportShare(lng: number, lat: number): number {
  const d2 = (s: { lng: number; lat: number }) =>
    ((lng - s.lng) * Math.cos((14.6 * Math.PI) / 180)) ** 2 + (lat - s.lat) ** 2;
  const a = d2(STATIONS.airport);
  const g = d2(STATIONS.scienceGarden);
  return g / Math.max(1e-12, a + g);
}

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

export interface CorrectedPlace {
  lng: number;
  lat: number;
  /** How much of the correction applies here, see correctionShare */
  share: number;
}

type Correctable = Pick<RawWeatherGridPayload, 'taC' | 'rhPct' | 'v10Ms'>;

/**
 * Corrected copies of the forecast's air temperature, humidity and wind (hours × places). The input is
 * left as it is, and missing values stay missing.
 */
export function correctToStations(
  { taC, rhPct, v10Ms }: Correctable,
  timestampsUtcMs: ArrayLike<number>,
  places: readonly CorrectedPlace[],
  fit: StationFit
): Correctable {
  const out = { taC: taC.slice(), rhPct: rhPct.slice(), v10Ms: v10Ms.slice() };
  const toAirport = places.map((p) => airportShare(p.lng, p.lat));
  for (let h = 0; h < timestampsUtcMs.length; h++) {
    const [s0, s1, t] = dayStep(timestampsUtcMs[h]!);
    const at = (day: StationDay, k: number) => day[s0]![k]! + (day[s1]![k]! - day[s0]![k]!) * t;
    const airport = [0, 1, 2].map((k) => at(fit.airport, k));
    const garden = [0, 1, 2].map((k) => at(fit.scienceGarden, k));
    for (let p = 0; p < places.length; p++) {
      const { share } = places[p]!;
      if (!(share > 0)) continue;
      const amount = (k: number) => garden[k]! + toAirport[p]! * (airport[k]! - garden[k]!);
      const i = h * places.length + p;
      const ta = taC[i]!;
      const rh = rhPct[i]!;
      const airC = ta + share * amount(0);
      out.taC[i] = airC;
      out.v10Ms[i] = v10Ms[i]! * (1 + share * (amount(2) - 1));
      const e = saturationVaporPressureKPa(dewPointC(ta, rh) + share * amount(1));
      // Without an air temperature there is nothing to work the new humidity out from
      if (Number.isFinite(e)) out.rhPct[i] = Math.min(100, (100 * e) / saturationVaporPressureKPa(airC));
    }
  }
  return out;
}

const METRO_STEP_DEG = 0.05;

/**
 * The same forecast on closely spaced points over the metro, corrected at each. The forecast's own points
 * can be further apart than the two stations, so correcting only those would mix the stations together.
 * null when the forecast does not reach the metro.
 */
export function correctedMetroWeather(
  raw: RawWeatherGridPayload,
  metro: Bounds,
  fit: StationFit
): RawWeatherGridPayload | null {
  const west = Math.max(raw.bounds[0], metro[0]);
  const south = Math.max(raw.bounds[1], metro[1]);
  const east = Math.min(raw.bounds[2], metro[2]);
  const north = Math.min(raw.bounds[3], metro[3]);
  if (!(east > west) || !(north > south) || raw.width < 2 || raw.height < 2) return null;

  const width = Math.max(2, Math.ceil((east - west) / METRO_STEP_DEG) + 1);
  const height = Math.max(2, Math.ceil((north - south) / METRO_STEP_DEG) + 1);
  const count = width * height;
  const lats = new Float32Array(count);
  const lngs = new Float32Array(count);
  const places: CorrectedPlace[] = [];
  // Where each new point sits among the forecast's points: the four around it and their weights
  const from = new Int32Array(count * 4);
  const weight = new Float64Array(count * 4);
  const my0 = latToMercatorY(raw.bounds[1]);
  const mySpan = latToMercatorY(raw.bounds[3]) - my0;
  const myS = latToMercatorY(south);
  const myN = latToMercatorY(north);
  for (let y = 0; y < height; y++) {
    const my = myS + (y / (height - 1)) * (myN - myS);
    const gy = Math.max(0, Math.min(raw.height - 1, ((my - my0) / mySpan) * (raw.height - 1)));
    const y0 = Math.min(raw.height - 2, Math.floor(gy));
    for (let x = 0; x < width; x++) {
      const lng = west + (x / (width - 1)) * (east - west);
      const gx = Math.max(
        0,
        Math.min(raw.width - 1, ((lng - raw.bounds[0]) / (raw.bounds[2] - raw.bounds[0])) * (raw.width - 1))
      );
      const x0 = Math.min(raw.width - 2, Math.floor(gx));
      const i = y * width + x;
      lngs[i] = lng;
      lats[i] = mercatorYToLat(my);
      places.push({ lng, lat: lats[i]!, share: 1 });
      const tx = gx - x0;
      const ty = gy - y0;
      const corner = y0 * raw.width + x0;
      from.set([corner, corner + 1, corner + raw.width, corner + raw.width + 1], i * 4);
      weight.set([(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty], i * 4);
    }
  }

  const hours = raw.timestampsUtcMs.length;
  const rawCount = raw.width * raw.height;
  const core = [raw.taC, raw.rhPct, raw.v10Ms];
  /** Same rule as the map: a missing forecast point is left out, and its neighbours count equally */
  const usable = new Uint8Array(rawCount);
  const series = {
    taC: new Float32Array(hours * count),
    rhPct: new Float32Array(hours * count),
    v10Ms: new Float32Array(hours * count),
    ghiWm2: new Float32Array(hours * count),
    dniWm2: new Float32Array(hours * count),
    dhiWm2: new Float32Array(hours * count),
    cloudCoverPct: new Float32Array(hours * count),
  };
  const names = Object.keys(series) as Array<keyof typeof series>;
  const w = new Float64Array(4);
  for (let h = 0; h < hours; h++) {
    const base = h * rawCount;
    for (let n = 0; n < rawCount; n++) usable[n] = core.every((a) => Number.isFinite(a[base + n]!)) ? 1 : 0;
    for (let i = 0; i < count; i++) {
      let used = 0;
      let good = 0;
      for (let k = 0; k < 4; k++) {
        w[k] = weight[i * 4 + k]!;
        if (w[k]! > 0) {
          used++;
          if (usable[from[i * 4 + k]!]) good++;
        }
      }
      if (good < used) for (let k = 0; k < 4; k++) w[k] = w[k]! > 0 && usable[from[i * 4 + k]!] ? 1 / good : 0;
      for (const name of names) {
        let sum = good > 0 ? 0 : NaN;
        for (let k = 0; k < 4 && good > 0; k++) if (w[k]! > 0) sum += w[k]! * raw[name][base + from[i * 4 + k]!]!;
        series[name][h * count + i] = sum;
      }
    }
  }
  return {
    ...raw,
    bounds: [west, south, east, north],
    width,
    height,
    lats,
    lngs,
    elevationsM: Float32Array.from({ length: count }, (_, i) =>
      [0, 1, 2, 3].reduce((s, k) => s + weight[i * 4 + k]! * raw.elevationsM[from[i * 4 + k]!]!, 0)
    ),
    ...series,
    ...correctToStations(series, raw.timestampsUtcMs, places, fit),
  };
}
