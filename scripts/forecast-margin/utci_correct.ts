/**
 * Works out and checks the station correction, the usual UTCI and the margin of error.
 * See docs/08-forecast-margin.md. Uses the app's own formulas and correction code.
 *
 *   npx rolldown scripts/forecast-margin/utci_correct.ts --platform node --format esm --file utci_correct.mjs
 *   node utci_correct.mjs <folder filled by utci_fetch.py and utci_lead_fetch.py> [--write]
 *
 * --write replaces src/thermal/stationNormals.ts (run it from the root of the repository).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeSolarMRT } from '../../src/thermal/mrt';
import { dewPointC, saturationVaporPressureKPa } from '../../src/thermal/psychrometrics';
import { getSolarPosition } from '../../src/thermal/solar';
import {
  correctToStations,
  dayStep,
  STATIONS,
  yearStep,
  type StationAmounts,
  type StationDay,
  type StationFit,
} from '../../src/thermal/stationCorrection';
import { computeUTCI } from '../../src/thermal/utci';

const folder = process.argv[2]!;
const HOUR = 3_600_000;
const PLACES = [STATIONS.airport, STATIONS.scienceGarden];
const NAMES = ['airport', 'Science Garden'];
/** What the neighbourhood detail adds to the air temperature at each station: [day, night], from fine.ts */
const APP_ADJUSTMENT = [[-0.2, -0.4], [0, 0]] as const;
const SEASON_DAYS = 45;
/** As in src/thermal/usual.ts */
const UNUSUAL_C = 1.5;

type Air = [air: number, dew: number, wind: number];
interface Row {
  utcMs: number;
  day: number;
  hour: number;
  step: number;
  yearMonth: number;
  dayOfYear: number;
  seen: Air;
  forecast: Air | null;
  ghi: number;
  direct: number;
  cloud: number;
}

const rh = (t: number, d: number) => Math.min(100, (100 * saturationVaporPressureKPa(Math.min(d, t))) / saturationVaporPressureKPa(t));
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
const quantile = (a: number[], q: number) => [...a].sort((x, y) => x - y)[Math.floor(q * (a.length - 1))]!;
const isDay = (h: number) => h >= 8 && h < 20;

function utci([air, dew, wind]: Air, r: Pick<Row, 'utcMs' | 'ghi' | 'direct' | 'cloud'>, place: number, fSun: number): number {
  // The archive's sunshine is the average of the hour before
  const { altitudeDeg } = getSolarPosition(PLACES[place]!.lat, PLACES[place]!.lng, r.utcMs - HOUR / 2);
  const rhPct = rh(air, dew);
  const tmrt = computeSolarMRT({
    taC: air,
    rhPct,
    ghiWm2: r.ghi,
    dniWm2: altitudeDeg > 3 ? Math.min(1000, r.direct / Math.sin((altitudeDeg * Math.PI) / 180)) : 0,
    dhiWm2: Math.max(0, r.ghi - r.direct),
    cloudCoverPct: r.cloud,
    solarAltitudeDeg: altitudeDeg,
    fSun,
  });
  return computeUTCI(air, tmrt, wind, rhPct).utciC;
}

const file = JSON.parse(readFileSync(join(folder, 'utci.json'), 'utf8')) as Record<string, (number | null)[][]>;
const rows = ['984290-99999', '984300-99999'].map((id, place) =>
  file[id]!.map((x): Row => {
    const [hourUtc, air, dew, wind, fAir, fDew, fWind, ghi, direct, cloud] = x as number[];
    const utcMs = hourUtc! * HOUR;
    const local = new Date(utcMs + 8 * HOUR);
    const hour = local.getUTCHours();
    return {
      utcMs,
      day: Math.floor(local.getTime() / (24 * HOUR)),
      hour,
      step: Math.floor(((hour + 23) % 24) / 3),
      yearMonth: local.getUTCFullYear() * 100 + local.getUTCMonth() + 1,
      dayOfYear: Math.floor((Date.UTC(2023, local.getUTCMonth(), local.getUTCDate()) - Date.UTC(2023, 0, 1)) / (24 * HOUR)),
      seen: [air!, dew!, wind!],
      forecast: x.slice(4).some((v) => v === null) ? null : [fAir! + APP_ADJUSTMENT[place]![isDay(hour) ? 0 : 1], fDew!, fWind!],
      ghi: ghi ?? NaN,
      direct: direct ?? NaN,
      cloud: cloud ?? NaN,
    };
  })
);

// ------------------------------------------------------------------------------------------- fits

/** Sums per day and 3-hour step, so that any window adds up quickly */
const daily = rows.map((list) => {
  const days = new Map<number, number[][]>();
  for (const r of list) {
    if (!r.forecast) continue;
    let d = days.get(r.day);
    if (!d) days.set(r.day, (d = Array.from({ length: 8 }, () => [0, 0, 0, 0, 0])));
    const s = d[r.step]!;
    s[0]! += r.seen[0] - r.forecast[0];
    s[1]! += r.seen[1] - r.forecast[1];
    s[2]! += r.seen[2];
    s[3]! += r.forecast[2];
    s[4]! += 1;
  }
  return days;
});

function gap(place: number, days: Iterable<number>): StationDay | null {
  const sum = Array.from({ length: 8 }, () => [0, 0, 0, 0, 0]);
  for (const d of days) daily[place]!.get(d)?.forEach((s, b) => s.forEach((v, i) => (sum[b]![i]! += v)));
  if (sum.some((s) => s[4]! < 5)) return null;
  return sum.map((s) => [s[0]! / s[4]!, s[1]! / s[4]!, s[2]! / Math.max(0.1, s[3]!)] as const);
}
const span = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
const cache = new Map<string, StationDay | null>();
const kept = (key: string, make: () => StationDay | null) => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key)!;
};
/** The days before `day`, never `day` itself */
const before = (place: number, day: number, n: number) => kept(`b${place}:${day}:${n}`, () => gap(place, span(day - n, day)));
/** The same season in up to four earlier years */
const season = (place: number, day: number) =>
  kept(`s${place}:${day}`, () =>
    gap(place, [1, 2, 3, 4].flatMap((y) => span(day - Math.round(365.25 * y) - SEASON_DAYS, day - Math.round(365.25 * y) + SEASON_DAYS + 1)))
  );
const plus = (a: StationDay, more: StationDay, less: StationDay): StationDay =>
  a.map((x, i) => [x[0] + more[i]![0] - less[i]![0], x[1] + more[i]![1] - less[i]![1], (x[2] * more[i]![2]) / less[i]![2]] as const);

function follow(airport: StationDay | null, day: number): StationFit | null {
  const g = season(1, day);
  const a = season(0, day);
  return airport && g && a ? { airport, scienceGarden: plus(airport, g, a) } : null;
}

type Fix = (r: Row, place: number) => Air | null;
const withFit = (fit: (day: number) => StationFit | null): Fix => (r, place) => {
  const f = fit(r.day);
  if (!f || !r.forecast) return null;
  const [air, dew, wind] = r.forecast;
  const c = correctToStations(
    { taC: Float32Array.of(air), rhPct: Float32Array.of(rh(air, dew)), v10Ms: Float32Array.of(wind) },
    [r.utcMs],
    [{ ...PLACES[place]!, share: 1 }],
    f
  );
  return [c.taC[0]!, dewPointC(c.taC[0]!, c.rhPct[0]!), c.v10Ms[0]!];
};
/** The correction used until December 2026: one amount for the metro, no wind */
const earlier: Fix = (r) => {
  const s = Math.max(0, Math.min(1, (r.hour - 7) / 2, (21 - r.hour) / 2));
  return r.forecast && [r.forecast[0] + 0.95 + 0.37 * s, r.forecast[1] + 0.54 + 0.55 * s, r.forecast[2]];
};
const live = withFit((day) => follow(before(0, day, 30), day));
const fixes: Record<string, Fix> = {
  'as is': (r) => r.forecast,
  'earlier correction': earlier,
  'new, last 30 days': live,
  'new, last 15 days': withFit((day) => follow(before(0, day, 15), day)),
  'new, no live reports': withFit((day) => follow(before(0, day, 365), day)),
};

// ------------------------------------------------------------------------------------------ check

const show = (e: number[]) => `${mean(e) >= 0 ? '+' : ''}${mean(e).toFixed(2)} ${mean(e.map(Math.abs)).toFixed(2)}`.padStart(11);
let worse = 0;
const misses = [[[], []], [[], []]] as number[][][]; // [shade, sun][station]
for (const [from, to] of [[202401, 202512], [202602, 202608]] as const) {
  const list = rows.map((l, place) =>
    l.filter((r) => r.yearMonth >= from && r.yearMonth <= to && Object.values(fixes).every((f) => f(r, place)))
  );
  console.log(`\nUTCI, forecast minus measured: average, typical miss (C). ${from} to ${to}, ${list.map((l) => l.length).join(' + ')} hours`);
  console.log(' '.repeat(22), 'airport day  | airport night | ScGarden day | ScGarden night');
  for (const fSun of [0, 1]) {
    const results = Object.entries(fixes).map(([name, fix]) => {
      const parts = [0, 1].flatMap((place) =>
        [true, false].filter((d) => d || !fSun).map((d) =>
          list[place]!
            .filter((r) => (fSun ? r.hour >= 8 && r.hour < 17 : isDay(r.hour) === d))
            .map((r) => utci(fix(r, place)!, r, place, fSun) - utci(r.seen, r, place, fSun))
        )
      );
      console.log((fSun ? 'sun   ' : 'shade ') + name.padEnd(21), parts.map(show).join('  | '));
      if (name === 'new, last 30 days') {
        parts.forEach((p, i) => misses[fSun]![fSun ? i : i < 2 ? 0 : 1]!.push(...p));
      }
      return parts.map((p) => mean(p.map(Math.abs)));
    });
    for (const k of [2, 4]) worse += results[k]!.filter((m, i) => m > results[1]![i]!).length;
  }
}
const recent = rows[0]!.filter((r) => r.yearMonth === 202612 && r.forecast);
if (recent.length > 50) {
  const lastYear = gap(0, span(recent[0]!.day - 480, recent[0]!.day))!;
  const e = (fix: Fix, d: boolean) => show(recent.filter((r) => isDay(r.hour) === d).map((r) => utci(fix(r, 0)!, r, 0, 0) - utci(r.seen, r, 0, 0)));
  const fixed = withFit(() => ({ airport: lastYear, scienceGarden: lastYear }));
  console.log(`\nAirport, shade, 9 to 26 December 2026 (${recent.length} live reports), day | night`);
  console.log('earlier correction   ', e(earlier, true), '|', e(earlier, false));
  console.log('new, no live reports ', e(fixed, true), '|', e(fixed, false));
}
console.log(`\nRESULT: ${worse ? `worse than the earlier correction in ${worse} cases, do not use` : 'a smaller typical miss than the earlier correction at both stations, day and night, sun and shade: use it'}`);

// ------------------------------------------------------------------------------------------ usual

const sky = new Map<string, { ghi: number; direct: number; cloud: number }>();
{
  const sums = new Map<string, number[]>();
  for (const r of rows[0]!) {
    if (!r.forecast) continue;
    const key = `${r.yearMonth % 100}:${r.hour}`;
    const s = sums.get(key) ?? [0, 0, 0, 0];
    [r.ghi, r.direct, r.cloud, 1].forEach((v, i) => (s[i]! += v));
    sums.set(key, s);
  }
  for (const [key, s] of sums) sky.set(key, { ghi: s[0]! / s[3]!, direct: s[1]! / s[3]!, cloud: s[2]! / s[3]! });
}
/** Median UTCI in the shade at each station, month and 3-hour step, 2016 to 2025 */
const usual = rows.map((list, place) =>
  Array.from({ length: 12 }, (_, m) =>
    Array.from({ length: 8 }, (_, b) => {
      const values = list
        .filter((r) => r.yearMonth < 202601 && r.yearMonth % 100 === m + 1 && r.hour === 3 * b + 2)
        .map((r) => utci(r.seen, { utcMs: r.utcMs, ...sky.get(`${m + 1}:${r.hour}`)! }, place, 0));
      if (values.length < 60) throw new Error(`too few readings: ${NAMES[place]} month ${m + 1} step ${b}: ${values.length}`);
      return quantile(values, 0.5);
    })
  )
);
const usualAt = (place: number, utcMs: number) => {
  const [m0, m1, tm] = yearStep(utcMs);
  const [s0, s1, ts] = dayStep(utcMs);
  const at = (m: number) => usual[place]![m]![s0]! + (usual[place]![m]![s1]! - usual[place]![m]![s0]!) * ts;
  return at(m0) + (at(m1) - at(m0)) * tm;
};
console.log('\nUsual UTCI in the shade (2016 to 2025), 5 AM | 2 PM | 5 PM | 11 PM');
for (const m of [0, 3, 6, 11]) console.log(`month ${m + 1}`.padEnd(9), usual.map((u) => [1, 4, 5, 7].map((b) => u[m]![b]!.toFixed(1)).join(' ')).join('  |  '));
{
  // Does "cooler or warmer than usual" hold up?
  const cases = rows.flatMap((l, place) =>
    l.filter((r) => r.yearMonth >= 202401 && r.yearMonth < 202609 && live(r, place)).map((r) => ({
      said: utci(live(r, place)!, r, place, 0) - usualAt(place, r.utcMs),
      was: utci(r.seen, r, place, 0) - usualAt(place, r.utcMs),
    }))
  );
  for (const limit of [1, 1.5, 2]) {
    const q = cases.filter((c) => Math.abs(c.said) >= limit);
    console.log(
      `said ${limit}+ C from usual: ${((100 * q.length) / cases.length).toFixed(0)}% of hours; on the same side ${((100 * q.filter((c) => c.said * c.was > 0).length) / q.length).toFixed(0)}%; said ${mean(q.map((c) => Math.abs(c.said))).toFixed(1)}, was ${mean(q.map((c) => c.was * Math.sign(c.said))).toFixed(1)}`
    );
  }
}

// ----------------------------------------------------------------------------------------- margin

const within = (lists: number[][], q = 0.8) => {
  // Both stations count equally
  for (let x = 0; ; x += 0.05) if (mean(lists.map((l) => l.filter((e) => Math.abs(e) <= x).length / l.length)) >= q) return x;
};
const [shade, sun] = misses as [number[][], number[][]];
const firstDay = within(shade);
console.log(`\n8 of 10 hours tested on the first day are within: shade ${firstDay.toFixed(2)}, sun (8 AM to 5 PM) ${within(sun).toFixed(2)}; half within ${within(shade, 0.5).toFixed(2)}, ${within(sun, 0.5).toFixed(2)}`);
let margins: number[] = [];
try {
  // Growth with days ahead, from the coarser forecast that is archived for every lead time. It has its own
  // offset from the stations, taken out by season and hour with the first day's forecasts of all other runs.
  const measured = rows.map((l) => new Map(l.map((r) => [r.utcMs, r])));
  const lead = readFileSync(join(folder, 'lead.csv'), 'utf8').trim().split('\n').map((l) => l.split(',').map(Number));
  // Columns: run, step, then four grid points (14.75 and 14.5 N by 121 and 121.25 E) of each variable
  const cases = lead.flatMap(([run, step, ...v]) => {
    const s = String(run);
    const start = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6));
    const utcMs = start + step! * HOUR;
    return [0, 1].flatMap((place) => {
      const r = measured[place]!.get(utcMs);
      if (!r?.forecast) return [];
      const c = place === 0 ? 2 : 0;
      const f: Air = [v[c]!, v[4 + c]!, Math.hypot(v[8 + c]!, v[12 + c]!)];
      return [{ run: start, ahead: Math.floor(step! / 24), place, r, f }];
    });
  });
  const near = (a: number, b: number) => Math.min(Math.abs(a - b), 365 - Math.abs(a - b)) <= SEASON_DAYS;
  const errors = Array.from({ length: 14 }, () => [[], []] as number[][]);
  const sides = Array.from({ length: 14 }, () => [0, 0]);
  const first = cases.filter((c) => c.ahead === 0);
  for (const c of cases) {
    const like = first.filter((o) => o.place === c.place && o.r.hour === c.r.hour && Math.abs(o.r.day - c.r.day) > 1 && near(o.r.dayOfYear, c.r.dayOfYear));
    if (like.length < 8) continue;
    const air = mean(like.map((o) => o.r.seen[0] - o.f[0]));
    const dew = mean(like.map((o) => o.r.seen[1] - o.f[1]));
    const wind = mean(like.map((o) => o.r.seen[2])) / Math.max(0.1, mean(like.map((o) => o.f[2])));
    const p: Air = [c.f[0] + air, c.f[1] + dew, c.f[2] * wind];
    const said = utci(p, c.r, c.place, 0);
    const was = utci(c.r.seen, c.r, c.place, 0);
    errors[c.ahead]![c.place]!.push(said - was);
    const normal = usualAt(c.place, c.r.utcMs);
    if (Math.abs(said - normal) >= UNUSUAL_C) {
      sides[c.ahead]![0]! += 1;
      if ((said - normal) * (was - normal) > 0) sides[c.ahead]![1]! += 1;
    }
  }
  // Against knowing only what is usual for the season, day to day
  console.log('day  pairs  average  80% within  usual for the season instead: 80% within  cooler/warmer than usual: right side');
  const q80 = errors.map((e, d) => {
    const w = within(e);
    const normal = [0, 1].map((place) =>
      cases.filter((c) => c.ahead === d && c.place === place).map((c) => usualAt(place, c.r.utcMs) - utci(c.r.seen, c.r, place, 0))
    );
    console.log(String(d + 1).padStart(3), String(e[0]!.length + e[1]!.length).padStart(6), mean(e.flat()).toFixed(1).padStart(8), w.toFixed(2).padStart(9), within(normal).toFixed(2).padStart(12), `${Math.round((100 * sides[d]![1]!) / sides[d]![0]!)}% of ${sides[d]![0]}`.padStart(40));
    return w;
  });
  let top = 0;
  margins = q80.map((w) => Math.round(10 * (top = Math.max(top, (firstDay * w) / q80[0]!))) / 10);
  console.log('UTCI_MARGIN_C', JSON.stringify(margins));
} catch (err) {
  console.log('no margin by days ahead:', err instanceof Error ? err.message : err);
}

// ------------------------------------------------------------------------------------------ write

if (process.argv.includes('--write')) {
  const d2 = (a: StationAmounts) => `[${a.map((v) => Number(v.toFixed(2))).join(', ')}]`;
  const table = (days: StationDay[]) => days.map((d) => `  [${d.map(d2).join(', ')}],`).join('\n');
  const monthly = (place: number) =>
    Array.from({ length: 12 }, (_, m) => {
      const middle = Math.floor((Date.UTC(2023, m, 15) - Date.UTC(2023, 0, 1)) / (24 * HOUR));
      const days = new Set(rows[place]!.filter((r) => Math.min(Math.abs(r.dayOfYear - middle), 365 - Math.abs(r.dayOfYear - middle)) <= SEASON_DAYS).map((r) => r.day));
      return gap(place, days)!;
    });
  const zero = Array.from({ length: 8 }, () => [0, 0, 1] as const);
  const a = monthly(0);
  const g = monthly(1);
  const archived = rows[0]!.filter((r) => r.forecast && r.yearMonth < 202609);
  const end = archived.at(-1)!.day;
  writeFileSync(
    'src/thermal/stationNormals.ts',
    `import type { StationDay } from './stationCorrection';

/**
 * Written by scripts/forecast-margin/utci_correct.ts: do not edit by hand. See docs/08-forecast-margin.md.
 * Steps of 3 hours, centred on 2, 5, 8, 11 AM and 2, 5, 8, 11 PM in Manila. Months from January.
 */

/** Airport, average of the last full year measured: [air °C, dew point °C, wind factor] per step */
export const AIRPORT_LAST_YEAR: StationDay = [
  ${gap(0, span(end - 364, end + 1))!.map(d2).join(', ')},
];

/** What Science Garden needs beyond the airport's amounts, per month and step (wind: times) */
export const SCIENCE_GARDEN_OFFSET: readonly StationDay[] = [
${table(a.map((x, m) => plus(zero, g[m]!, x)))}
];

/** Median UTCI in the shade under open sky, 2016 to 2025 (°C), per month and step: airport, Science Garden */
export const USUAL_SHADE_UTCI_C: readonly (readonly (readonly number[])[])[] = [
${usual.map((u) => `  [\n${u.map((m) => `    [${m.map((v) => v.toFixed(1)).join(', ')}],`).join('\n')}\n  ],`).join('\n')}
];
`
  );
  console.log('\nwrote src/thermal/stationNormals.ts');
}
