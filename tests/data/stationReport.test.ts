import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseStationReport } from '../../src/data/stationReport';

const NOW = Date.UTC(2026, 11, 26, 3);
const DAY = 86_400_000;
const good = () => ({
  version: 1,
  updatedUtcMs: NOW - 3_600_000,
  airport: Array.from({ length: 8 }, () => [1, 0.5, 0.8]),
  latest: { utcMs: NOW - 3_600_000, airC: 29, rhPct: 70, windMs: 2.1 },
});

describe('report of the airport station', () => {
  it('reads what the hourly job writes', () => {
    const r = parseStationReport(good(), NOW)!;
    expect(r.airport[3]).toEqual([1, 0.5, 0.8]);
    expect(r.latest).toEqual(good().latest);
  });

  it('is refused whole when anything about the correction is wrong', () => {
    const bad: unknown[] = [
      null, 'x', {}, { ...good(), version: 2 },
      { ...good(), updatedUtcMs: NOW - 21 * DAY },
      { ...good(), updatedUtcMs: NOW + DAY },
      { ...good(), airport: good().airport.slice(1) },
      { ...good(), airport: [...good().airport.slice(1), [9, 0, 1]] },
      { ...good(), airport: [...good().airport.slice(1), [1, 0, 0]] },
      { ...good(), airport: [...good().airport.slice(1), [1, null, 1]] },
    ];
    for (const b of bad) expect(parseStationReport(b, NOW), JSON.stringify(b)).toBeNull();
  });

  it('keeps the correction when only the latest reading is unusable', () => {
    for (const latest of [null, { ...good().latest, airC: 99 }, { utcMs: NOW }]) {
      expect(parseStationReport({ ...good(), latest }, NOW)).toMatchObject({ latest: null, updatedUtcMs: good().updatedUtcMs });
    }
  });
});

describe('asking for the report', () => {
  afterEach(() => vi.unstubAllGlobals());
  const ask = async (answer: () => Promise<Response>) => {
    vi.resetModules();
    const fetched = vi.fn(answer);
    vi.stubGlobal('fetch', fetched);
    const { loadStationReport } = await import('../../src/data/stationReport');
    return { results: await Promise.all([loadStationReport(), loadStationReport()]), fetched };
  };

  it('asks once and shares the answer', async () => {
    const body = { ...good(), updatedUtcMs: Date.now() };
    const { results, fetched } = await ask(async () => new Response(JSON.stringify(body)));
    expect(results[0]?.airport).toHaveLength(8);
    expect(results[1]).toBe(results[0]);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('gives nothing, and never fails, when the report is missing, broken or out of reach', async () => {
    for (const answer of [
      async () => new Response('Not found', { status: 404 }),
      async () => new Response('<html>'),
      async () => Promise.reject(new TypeError('Failed to fetch')),
    ]) {
      expect((await ask(answer)).results[0]).toBeNull();
    }
  });
});
