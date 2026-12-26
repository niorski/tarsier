/**
 * Works out the airport part of the station correction from its latest reports, and writes airport.json for
 * the app (see src/data/stationReport.ts and docs/08-forecast-margin.md). Run every hour by
 * .github/workflows/station-data.yml, because the airport's feed cannot be read from a web page.
 *
 *   node scripts/station-job/refresh.mjs <folder to write to>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOUR_MS = 3_600_000;
const MANILA_HOURS = 8;
const STEPS = 8;
/** About as far back as the airport's feed goes (400 reports) */
const PAST_DAYS = 17;
/** Of the last two weeks' readings per 3-hour step (up to about 48), fewer than this say too little */
const MIN_READINGS = 15;
const KNOT_MS = 0.514444;
/** What the neighbourhood detail adds to the air temperature at the airport by day and night, as in utci_correct.ts */
const NEIGHBOURHOOD_C = { day: -0.2, night: -0.4 };

const METAR_URL = 'https://aviationweather.gov/api/data/metar?ids=RPLL&format=json&hours=400';

const localHour = (hour) => (hour + MANILA_HOURS) % 24;
/** 0 to 7: the 3 hours around 2, 5, 8, 11 AM and 2, 5, 8, 11 PM in Manila */
export const stepOf = (hour) => Math.floor(((localHour(hour) + 23) % 24) / 3);

/** Airport reports on the hour: hour since 1970 → air and dew point (°C), wind (m/s) */
export function readings(reports) {
  const out = new Map();
  for (const m of reports) {
    if (![m.obsTime, m.temp, m.dewp, m.wspd].every(Number.isFinite)) continue;
    if (m.temp < 10 || m.temp > 45 || m.dewp > m.temp + 0.5 || m.wspd < 0 || m.wspd > 60) continue;
    const hour = Math.round(m.obsTime / 3600);
    if (Math.abs(m.obsTime - hour * 3600) > 600 || out.has(hour)) continue;
    out.set(hour, { utcMs: m.obsTime * 1000, air: m.temp, dew: Math.min(m.dewp, m.temp), wind: m.wspd * KNOT_MS });
  }
  return out;
}

/** The forecast at the airport as the app blends it: hour since 1970 → air, dew point, wind */
export function forecastAt(responses, weights) {
  const out = new Map();
  const [first] = responses;
  first.hourly.time.forEach((seconds, i) => {
    const blend = (name) => responses.reduce((sum, r, p) => sum + weights[p] * (r.hourly[name][i] ?? NaN), 0);
    const row = { air: blend('temperature_2m'), dew: blend('dew_point_2m'), wind: blend('wind_speed_10m') };
    if (Object.values(row).every(Number.isFinite)) out.set(Math.round(seconds / 3600), row);
  });
  return out;
}

/** What to add to air and dew point and multiply the wind by, for each 3-hour step. Throws when in doubt. */
export function airportAmounts(seen, forecast) {
  const sums = Array.from({ length: STEPS }, () => ({ air: 0, dew: 0, seenWind: 0, wind: 0, n: 0 }));
  for (const [hour, s] of seen) {
    const f = forecast.get(hour);
    if (!f) continue;
    const local = localHour(hour);
    const sum = sums[stepOf(hour)];
    sum.air += s.air - f.air - (local >= 8 && local < 20 ? NEIGHBOURHOOD_C.day : NEIGHBOURHOOD_C.night);
    sum.dew += s.dew - f.dew;
    sum.seenWind += s.wind;
    sum.wind += f.wind;
    sum.n += 1;
  }
  return sums.map((s, step) => {
    if (s.n < MIN_READINGS) throw new Error(`only ${s.n} readings for step ${step}`);
    const amounts = [s.air / s.n, s.dew / s.n, s.seenWind / Math.max(0.1, s.wind)].map((v) => Number(v.toFixed(2)));
    // The limits of parseStationReport in src/data/stationReport.ts
    const [air, dew, wind] = amounts;
    if (Math.abs(air) > 6 || Math.abs(dew) > 6 || wind < 0.3 || wind > 3) throw new Error(`step ${step} is out of range: ${amounts}`);
    return amounts;
  });
}

/** Relative humidity from air and dew point: Magnus formula over water */
export function humidityPct(air, dew) {
  const e = (t) => Math.exp((17.625 * t) / (243.04 + t));
  return Math.min(100, (100 * e(dew)) / e(air));
}

/** The app's forecast points around the airport and their weights, its four usual views averaged */
export function airportPoints(views) {
  const own = Object.entries(views).filter(([name]) => name.startsWith('984290'));
  return own.flatMap(([, corners]) => corners.map(([lat, lng, weight]) => ({ lat, lng, weight: weight / own.length })));
}

async function getJson(url) {
  let failure;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((done) => setTimeout(done, 5000 * attempt));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (res.ok) return await res.json();
      failure = `HTTP ${res.status}`;
    } catch (err) {
      failure = err.message;
    }
  }
  throw new Error(`could not read ${new URL(url).host}: ${failure}`);
}

async function main(folder) {
  const views = JSON.parse(readFileSync(new URL('../forecast-margin/app_points.json', import.meta.url), 'utf8'));
  const points = airportPoints(views);
  const query = new URLSearchParams({
    latitude: points.map((p) => p.lat).join(','),
    longitude: points.map((p) => p.lng).join(','),
    hourly: 'temperature_2m,dew_point_2m,wind_speed_10m',
    models: 'ecmwf_ifs',
    wind_speed_unit: 'ms',
    timezone: 'UTC',
    timeformat: 'unixtime',
    past_days: String(PAST_DAYS),
    forecast_days: '1',
  });
  const [reports, responses] = await Promise.all([
    getJson(METAR_URL),
    getJson(`https://api.open-meteo.com/v1/forecast?${query}`),
  ]);
  const seen = readings(reports);
  const airport = airportAmounts(seen, forecastAt(responses, points.map((p) => p.weight)));
  const newest = seen.get(Math.max(...seen.keys()));
  const report = {
    version: 1,
    updatedUtcMs: Date.now(),
    airport,
    latest: {
      utcMs: newest.utcMs,
      airC: newest.air,
      rhPct: Math.round(humidityPct(newest.air, newest.dew)),
      windMs: Number(newest.wind.toFixed(1)),
    },
    source: 'Airport reports: US Aviation Weather Center. Forecast: ECMWF through Open-Meteo.com (CC BY 4.0).',
  };
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'airport.json'), `${JSON.stringify(report)}\n`);
  console.log(`${seen.size} readings, latest ${new Date(newest.utcMs).toISOString()}`, JSON.stringify(report.latest));
  console.log(JSON.stringify(airport));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('usage: node refresh.mjs <folder to write to>');
  await main(process.argv[2]);
}
