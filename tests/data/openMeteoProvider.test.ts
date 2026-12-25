import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSnappedGrid } from '../../src/data/gridSnap';
import { ENSEMBLE_MODEL, FORECAST_MODEL, OpenMeteoProvider } from '../../src/data/openMeteoProvider';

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

afterEach(() => vi.unstubAllGlobals());

describe('OpenMeteoProvider requests', () => {
  it('requests the explicit ECMWF model on land cells, in m/s and UTC, and keeps missing wind missing', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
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
    expect(payload.v10Ms[0]).toBe(2);
  });

  it('corrects Metro Manila once, the same on the map and for one place, and leaves other places alone', async () => {
    let refuse = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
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
    const point = await provider.fetchPointDetail(14.56, 121.01, '48h');
    const middle = 3 * grid.width + 3;
    expect(first.payload.taC[middle]).toBeCloseTo(30 + 1.32 * 0.5 + 0.95 * 0.5, 3); // 8 AM: halfway
    expect(again.fromCache).toBe(true);
    expect(again.payload).toBe(first.payload);
    expect(point.taC[0]).toBeCloseTo(first.payload.taC[middle]!, 4);
    expect(point.rhPct[0]).toBeCloseTo(first.payload.rhPct[middle]!, 3);

    const cebu = buildSnappedGrid({ west: 123.88, south: 10.31, east: 123.9, north: 10.33, zoom: 14 });
    expect((await provider.fetchWeatherGrid(cebu, '48h')).payload.taC[0]).toBe(30);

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
