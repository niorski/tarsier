import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSnappedGrid } from '../../src/data/gridSnap';
import { ENSEMBLE_MODEL, FORECAST_MODEL, OpenMeteoProvider } from '../../src/data/openMeteoProvider';
import { interpolateBilinearMercator } from '../../src/thermal/interpolate';
import { correctToStations, stationFit } from '../../src/thermal/stationCorrection';

function forecastBody(count: number, hours: number, windMissingAt?: number) {
  const time = Array.from({ length: hours }, (_, h) =>
    new Date(Date.UTC(2026, 11, 21, h)).toISOString().slice(0, 16)
  );
  const fill = (v: number) => Array.from({ length: hours }, () => v);
  return Array.from({ length: count }, (_, c) => ({
    latitude: 14.6,
    longitude: 121,
    elevation: 10,
    hourly: {
      time,
      temperature_2m: fill(30),
      relative_humidity_2m: fill(70),
      wind_speed_10m: Array.from({ length: hours }, (_, h) =>
        c === 0 && h === windMissingAt ? null : 2
      ),
      shortwave_radiation_instant: fill(500),
      direct_normal_irradiance_instant: fill(400),
      diffuse_radiation_instant: fill(120),
      cloud_cover: fill(20),
    },
  }));
}

/** The airport's report is asked for as well (see stationReport.test.ts); here there is none */
const isReport = (url: string) => !url.includes('open-meteo');
const noReport = () => new Response('Not found', { status: 404 });

afterEach(() => vi.unstubAllGlobals());

describe('OpenMeteoProvider requests', () => {
  it('requests the explicit ECMWF model on land cells, in m/s and UTC, and keeps missing wind missing', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (isReport(url)) return noReport();
        urls.push(url);
        const n = new URL(url).searchParams.get('latitude')!.split(',').length;
        return new Response(JSON.stringify(forecastBody(n, 3, 1)), { status: 200 });
      })
    );

    const provider = new OpenMeteoProvider();
    const grid = buildSnappedGrid({ west: 120.9, south: 14.5, east: 121.1, north: 14.7, zoom: 11 });
    const { payload } = await provider.fetchWeatherGrid(grid, '48h');

    const params = new URL(urls[0]!).searchParams;
    expect(params.get('models')).toBe(FORECAST_MODEL);
    expect(params.has('cell_selection')).toBe(false); // Open-Meteo default "land"
    expect(params.get('wind_speed_unit')).toBe('ms');
    expect(params.get('timezone')).toBe('UTC');
    expect(payload.sourceCitation).toContain('ECMWF IFS');

    const cells = grid.width * grid.height;
    expect(Number.isNaN(payload.v10Ms[1 * cells + 0]!)).toBe(true); // hour 1, cell 0: null wind
    expect(payload.v10Ms[0]).toBeGreaterThan(0);
  });

  it('corrects Metro Manila once, the same on the map and for one place, and leaves other places alone', async () => {
    let refuse = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (isReport(url)) return noReport();
        if (refuse) return new Response('{}', { status: 400 });
        if (url.includes('ensemble')) return new Response('[]', { status: 200 });
        const n = new URL(url).searchParams.get('latitude')!.split(',').length;
        return new Response(JSON.stringify(forecastBody(n, 3)), { status: 200 });
      })
    );
    const provider = new OpenMeteoProvider();
    const grid = buildSnappedGrid({ west: 121.0, south: 14.55, east: 121.02, north: 14.57, zoom: 14 });
    const first = await provider.fetchWeatherGrid(grid, '48h');
    const again = await provider.fetchWeatherGrid(grid, '48h');
    const middle = 3 * grid.width + 3;
    const [lng, lat] = [first.payload.lngs[middle]!, first.payload.lats[middle]!];
    const point = await provider.fetchPointDetail(lat, lng, '48h');
    const expected = correctToStations(
      { taC: Float32Array.of(30), rhPct: Float32Array.of(70), v10Ms: Float32Array.of(2) },
      [first.payload.timestampsUtcMs[0]!],
      [{ lng, lat, share: 1 }],
      stationFit(null, first.payload.timestampsUtcMs[0]!)
    );
    expect(first.payload.taC[middle]).toBeCloseTo(expected.taC[0]!, 3);
    expect(first.payload.rhPct[middle]).toBeCloseTo(expected.rhPct[0]!, 2);
    expect(first.payload.v10Ms[middle]).toBeCloseTo(expected.v10Ms[0]!, 3);
    expect(expected.taC[0]).not.toBe(30);
    // Closer points over the metro come with it, and agree
    const metro = first.payload.metro!;
    const onMetro = interpolateBilinearMercator(
      metro.taC.subarray(0, metro.width * metro.height), metro.width, metro.height, metro.bounds, lng, lat
    );
    expect(Math.abs(onMetro! - first.payload.taC[middle]!)).toBeLessThan(0.15);
    expect(again.fromCache).toBe(true);
    expect(again.payload).toBe(first.payload);
    expect(point.taC[0]).toBeCloseTo(first.payload.taC[middle]!, 1);
    expect(point.rhPct[0]).toBeCloseTo(first.payload.rhPct[middle]!, 0);
    expect(point.v10Ms[0]).toBeCloseTo(first.payload.v10Ms[middle]!, 1);

    const cebu = buildSnappedGrid({ west: 123.88, south: 10.31, east: 123.9, north: 10.33, zoom: 14 });
    const far = (await provider.fetchWeatherGrid(cebu, '48h')).payload;
    expect([far.taC[0], far.v10Ms[0], far.metro]).toEqual([30, 2, undefined]);

    // A saved forecast shown after a refusal is corrected once as well
    refuse = true;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 3_600_000 });
    const saved = await provider.fetchWeatherGrid(grid, '48h');
    vi.useRealTimers();
    expect(saved.staleFetchedAtMs).toBeDefined();
    expect(saved.payload.taC[middle]).toBeCloseTo(first.payload.taC[middle]!, 4);
  });

  it('takes ensemble spread from the matching ECMWF ensemble with instantaneous radiation', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (isReport(url)) return noReport();
        urls.push(url);
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );
    const provider = new OpenMeteoProvider();
    const grid = buildSnappedGrid({ west: 120.9, south: 14.5, east: 121.1, north: 14.7, zoom: 11 });
    await provider.fetchEnsembleSpreadGrid(grid, '7d');

    const params = new URL(urls[0]!).searchParams;
    expect(params.get('models')).toBe(ENSEMBLE_MODEL);
    expect(params.get('hourly')).toContain('shortwave_radiation_instant');
    expect(params.has('cell_selection')).toBe(false);
  });

  it('on a failed refresh returns the last good forecast with its fetch time, never invented data', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const t0 = Date.UTC(2026, 11, 21, 3, 10);
      vi.setSystemTime(t0);
      let online = true;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          if (!online) throw new TypeError('Failed to fetch');
          if (isReport(url)) return noReport();
          const n = new URL(url).searchParams.get('latitude')!.split(',').length;
          return new Response(JSON.stringify(forecastBody(n, 3)), { status: 200 });
        })
      );
      const provider = new OpenMeteoProvider();
      const grid = buildSnappedGrid({ west: 120.9, south: 14.5, east: 121.1, north: 14.7, zoom: 11 });
      const live = await provider.fetchWeatherGrid(grid, '48h');
      expect(live.staleFetchedAtMs).toBeUndefined();

      // An hour later (new cache bucket) Open-Meteo is unreachable
      vi.setSystemTime(t0 + 65 * 60 * 1000);
      online = false;
      const stale = await provider.fetchWeatherGrid(grid, '48h');
      expect(stale.staleFetchedAtMs).toBe(t0);
      expect(stale.payload.taC[0]).toBe(30); // the real earlier forecast, unchanged

      // A grid that was never fetched has nothing real to show: the provider throws
      const other = buildSnappedGrid({ west: 2.2, south: 48.7, east: 2.5, north: 49.0, zoom: 11 });
      await expect(provider.fetchWeatherGrid(other, '48h')).rejects.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });
});
