import { STEPS_PER_DAY, type StationDay } from '../thermal/stationCorrection';

/**
 * Written every hour by .github/workflows/station-data.yml (scripts/station-job/refresh.mjs), because the
 * airport's own weather feed cannot be read from a web page.
 */
export interface StationReport {
  updatedUtcMs: number;
  /** What to correct the forecast by at the airport, from its reports of about the last two weeks */
  airport: StationDay;
  /** The airport's newest reading */
  latest: AirportReading | null;
}

export interface AirportReading {
  utcMs: number;
  airC: number;
  rhPct: number;
  windMs: number;
}

const DEFAULT_URL = 'https://raw.githubusercontent.com/niorski/tarsier/station-data/airport.json';
const TIMEOUT_MS = 4000;
const REFRESH_MS = 60 * 60 * 1000;
/** Without fresh reports for this long, the average of the last full year is the better guess */
const MAX_AGE_MS = 20 * 24 * 60 * 60 * 1000;

const between = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi;

/** null for anything that is not a report this version can use, so that a bad file never changes the map. */
export function parseStationReport(data: unknown, nowUtcMs: number): StationReport | null {
  const d = data as Partial<Record<keyof StationReport | 'version', unknown>> | null;
  if (!d || d.version !== 1 || !between(d.updatedUtcMs, nowUtcMs - MAX_AGE_MS, nowUtcMs + 60 * 60 * 1000)) return null;
  const steps = d.airport;
  if (!Array.isArray(steps) || steps.length !== STEPS_PER_DAY) return null;
  const sound = steps.every(
    (s) => Array.isArray(s) && s.length === 3 && between(s[0], -6, 6) && between(s[1], -6, 6) && between(s[2], 0.3, 3)
  );
  if (!sound) return null;
  const l = d.latest as Partial<AirportReading> | null;
  const latest =
    l && between(l.utcMs, 0, nowUtcMs + 60 * 60 * 1000) && between(l.airC, 5, 50) && between(l.rhPct, 1, 100) && between(l.windMs, 0, 80)
      ? { utcMs: l.utcMs, airC: l.airC, rhPct: l.rhPct, windMs: l.windMs }
      : null;
  return { updatedUtcMs: d.updatedUtcMs, airport: steps as unknown as StationDay, latest };
}

let asked: { atMs: number; report: Promise<StationReport | null> } | null = null;

/** The newest report, asked for at most once an hour. null when there is none or it cannot be reached. */
export function loadStationReport(): Promise<StationReport | null> {
  const now = Date.now();
  if (!asked || now - asked.atMs > REFRESH_MS) asked = { atMs: now, report: fetchReport() };
  return asked.report;
}

async function fetchReport(): Promise<StationReport | null> {
  const url =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_STATION_REPORT_URL ?? DEFAULT_URL;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok ? parseStationReport(await res.json(), Date.now()) : null;
  } catch {
    return null;
  }
}
