import type { Page } from '@playwright/test';

/**
 * Deterministic Open-Meteo stand-in so browser tests never depend on the live API's
 * latency or quota (live checks are done by hand). Coordinates and forecast length follow
 * the request, like the real API.
 */
export function buildMockForecastResponse(urlStr: string, steadyAirC?: number) {
  const url = new URL(urlStr);
  const lats = (url.searchParams.get('latitude') ?? '14.6').split(',').map(Number);
  const lngs = (url.searchParams.get('longitude') ?? '121.0').split(',').map(Number);
  const days = Number(url.searchParams.get('forecast_days') ?? '2');
  const hours = Math.max(24, days * 24);

  const start = new Date();
  start.setUTCMinutes(0, 0, 0);
  start.setUTCHours(0);
  const times: string[] = [];
  for (let h = 0; h < hours; h++) {
    const t = new Date(start.getTime() + h * 3_600_000);
    times.push(t.toISOString().slice(0, 16));
  }

  return lats.map((lat, i) => {
    const lng = lngs[i] ?? lngs[0] ?? 121.0;
    // Steep coastal/spatial gradient so any coordinate drift on resize triggers a > 0.3 °C shift
    const rawBase =
      29.0 + Math.sin(lng * 0.05) * 4.0 + (lng - 120.8) * 3.5 - (lat - 14.5) * 1.5;
    // The 14-day forecast differs from the short one, so a card left on old data is noticed
    const baseTa = Math.max(-30, Math.min(42, rawBase + (days > 7 ? 4 : 0)));

    const temperature_2m: number[] = [];
    const relative_humidity_2m: number[] = [];
    const wind_speed_10m: number[] = [];
    const shortwave_radiation_instant: number[] = [];
    const direct_normal_irradiance_instant: number[] = [];
    const diffuse_radiation_instant: number[] = [];
    const cloud_cover: number[] = [];

    for (let h = 0; h < hours; h++) {
      // Hours of the place itself, so that the mock's sun is up when the real one is
      const hourOfDay = (((h + Math.round(lng / 15)) % 24) + 24) % 24;
      const diurnal = Math.sin(((hourOfDay - 6) / 24) * Math.PI * 2);
      const sun = Math.max(0, Math.sin(((hourOfDay - 6) / 12) * Math.PI));
      temperature_2m.push(steadyAirC ?? Number((baseTa + diurnal * 3.5).toFixed(2)));
      relative_humidity_2m.push(steadyAirC ? 65 : Math.round(Math.max(35, Math.min(92, 68 - diurnal * 14))));
      wind_speed_10m.push(Number((1.8 + Math.max(0, Math.cos(lat * 0.1)) * 1.8).toFixed(2)));
      const ghi = Math.round(sun * 760);
      shortwave_radiation_instant.push(ghi);
      direct_normal_irradiance_instant.push(Math.round(ghi * 0.72));
      diffuse_radiation_instant.push(Math.round(ghi * 0.28));
      cloud_cover.push(Math.round(25 + (Math.abs(Math.sin(lng * 0.2)) * 35)));
    }

    return {
      latitude: lat,
      longitude: lng,
      elevation: lng > 120.95 ? 12 : 0,
      hourly: {
        time: times,
        temperature_2m,
        relative_humidity_2m,
        wind_speed_10m,
        shortwave_radiation_instant,
        direct_normal_irradiance_instant,
        diffuse_radiation_instant,
        cloud_cover,
      },
    };
  });
}

export interface OpenMeteoMockCounters {
  forecastRequests: number;
  forecastOk: number;
}

/** Routes forecast, ensemble and airport report requests to deterministic mock responses. */
export async function mockOpenMeteo(
  page: Page,
  {
    airportReport = null,
    steadyAirC,
  }: {
    /** Content of airport.json; missing by default */
    airportReport?: object | null;
    /** The same temperature at every place and hour, for tests that look at colours */
    steadyAirC?: number;
  } = {}
): Promise<OpenMeteoMockCounters> {
  await page.route('**/station-data/airport.json', (route) =>
    airportReport
      ? route.fulfill({ status: 200, contentType: 'text/plain', body: JSON.stringify(airportReport) })
      : route.fulfill({ status: 404, body: 'Not found' })
  );
  const counters: OpenMeteoMockCounters = { forecastRequests: 0, forecastOk: 0 };
  await page.route('**/api.open-meteo.com/v1/forecast**', async (route) => {
    counters.forecastRequests++;
    const body = buildMockForecastResponse(route.request().url(), steadyAirC);
    counters.forecastOk++;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.route('**/ensemble-api.open-meteo.com/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
  return counters;
}
