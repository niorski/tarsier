import type { EnsembleSpreadSample, ProjectionHorizon } from '../thermal/types';
import type {
  ClimateDeltaGridPayload,
  EnsembleSpreadGridPayload,
  RawWeatherGridPayload,
} from '../thermal/workerTypes';
import { TwoTierCache } from './cache';
import { buildEnsembleSubgrid, forecastDaysForHorizon, type SnappedGridSpec } from './gridSnap';
import type { PointForecastDetail, WeatherGridResult, WeatherProvider } from './WeatherProvider';

const DEFAULT_FORECAST_BASE = 'https://api.open-meteo.com/v1/forecast';
const DEFAULT_ENSEMBLE_BASE = 'https://ensemble-api.open-meteo.com/v1/ensemble';
const DEFAULT_CLIMATE_BASE = 'https://climate-api.open-meteo.com/v1/climate';
/**
 * Deterministic forecast model requested explicitly (never `best_match`), so the citation
 * names the model that actually served the data and the ensemble spread comes from the
 * same model family.
 */
export const FORECAST_MODEL = 'ecmwf_ifs';
/** ECMWF IFS 0.25° ensemble (50 perturbed members + control) matching FORECAST_MODEL. */
export const ENSEMBLE_MODEL = 'ecmwf_ifs025';
const NWP_SOURCE_CITATION = 'ECMWF IFS (~9 km) via Open-Meteo';

const FORECAST_TTL_MS = 45 * 60 * 1000;
const ENSEMBLE_TTL_MS = 3 * 60 * 60 * 1000;
const CLIMATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BACKOFF_DELAYS_MS = [2000, 5000, 15000];

interface OpenMeteoLocationHourly {
  time: string[];
  temperature_2m: Array<number | null>;
  relative_humidity_2m: Array<number | null>;
  wind_speed_10m: Array<number | null>;
  shortwave_radiation?: Array<number | null>;
  direct_normal_irradiance?: Array<number | null>;
  diffuse_radiation?: Array<number | null>;
  shortwave_radiation_instant?: Array<number | null>;
  direct_normal_irradiance_instant?: Array<number | null>;
  diffuse_radiation_instant?: Array<number | null>;
  cloud_cover: Array<number | null>;
  [key: string]: unknown;
}

interface OpenMeteoClimateItem {
  latitude: number;
  longitude: number;
  daily?: {
    time: string[];
    temperature_2m_mean_EC_Earth3P_HR?: Array<number | null>;
    temperature_2m_mean_MRI_AGCM3_2_S?: Array<number | null>;
    [key: string]: unknown;
  };
}

interface OpenMeteoForecastItem {
  latitude: number;
  longitude: number;
  elevation?: number;
  hourly: OpenMeteoLocationHourly;
}

export class RateLimitError extends Error {
  constructor(message = 'Weather API rate limit (HTTP 429) reached') {
    super(message);
    this.name = 'RateLimitError';
  }
}

function getForecastBaseUrl(): string {
  const envBase = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_WEATHER_API_BASE;
  return envBase && envBase.trim().length > 0 ? envBase.trim() : DEFAULT_FORECAST_BASE;
}

function getEnsembleBaseUrl(): string {
  const envBase = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_ENSEMBLE_API_BASE;
  return envBase && envBase.trim().length > 0 ? envBase.trim() : DEFAULT_ENSEMBLE_BASE;
}

function getClimateBaseUrl(): string {
  const envBase = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_CLIMATE_API_BASE;
  return envBase && envBase.trim().length > 0 ? envBase.trim() : DEFAULT_CLIMATE_BASE;
}

function utcHourBucket(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}-${d.getUTCHours()}`;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const REQUEST_TIMEOUT_MS = 15_000;

async function fetchJsonWithBackoff<T>(url: string, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; attempt <= BACKOFF_DELAYS_MS.length; attempt++) {
    const attemptCtrl = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => attemptCtrl.abort();
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    signal?.addEventListener('abort', onCallerAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      attemptCtrl.abort();
    }, REQUEST_TIMEOUT_MS);

    let res: Response;
    try {
      res = await fetch(url, { signal: attemptCtrl.signal });
    } catch (err) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (timedOut) {
        throw new Error('Open-Meteo request timed out');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onCallerAbort);
    }

    if (res.ok) {
      return (await res.json()) as T;
    }
    if (res.status === 429) {
      let reason = '';
      try {
        const body = (await res.json()) as { reason?: string };
        reason = body.reason ?? '';
      } catch {
        reason = '';
      }
      // Daily or hourly quota caps won't clear in seconds — fail fast so caller can show cached/fallback data
      if (/daily|hourly/i.test(reason) || attempt >= BACKOFF_DELAYS_MS.length) {
        throw new RateLimitError(reason || 'Weather API rate limit (HTTP 429) reached');
      }
      const retryAfterSec = Number(res.headers.get('Retry-After'));
      const delayMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(15_000, retryAfterSec * 1000)
          : BACKOFF_DELAYS_MS[attempt]!;
      await sleepWithAbort(delayMs, signal);
      continue;
    }
    throw new Error(`Open-Meteo HTTP ${res.status}: ${res.statusText}`);
  }
  throw new RateLimitError();
}

function normalizeArrayResponse(data: OpenMeteoForecastItem | OpenMeteoForecastItem[]): OpenMeteoForecastItem[] {
  return Array.isArray(data) ? data : [data];
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  const mean = sum / values.length;
  let sq = 0;
  for (const v of values) {
    const d = v - mean;
    sq += d * d;
  }
  return Math.sqrt(sq / values.length);
}

function extractEnsembleSpreadHourly(
  hourly: Record<string, unknown>,
  hoursCount: number
): EnsembleSpreadSample[] {
  const keys = Object.keys(hourly);
  const taKeys = keys.filter((k) => k.startsWith('temperature_2m_member'));
  const rhKeys = keys.filter((k) => k.startsWith('relative_humidity_2m_member'));
  const vKeys = keys.filter((k) => k.startsWith('wind_speed_10m_member'));
  // Instantaneous radiation, matching the deterministic forecast's `*_instant` fields
  const ghiKeys = keys.filter((k) => k.startsWith('shortwave_radiation_instant_member'));

  const out: EnsembleSpreadSample[] = new Array(hoursCount);
  for (let h = 0; h < hoursCount; h++) {
    const collect = (memberKeys: string[]): number[] => {
      const vals: number[] = [];
      for (const mk of memberKeys) {
        const arr = hourly[mk];
        if (Array.isArray(arr)) {
          const v = arr[h];
          if (typeof v === 'number' && Number.isFinite(v)) vals.push(v);
        }
      }
      return vals;
    };

    out[h] = {
      sigmaTaC: stdDev(collect(taKeys)),
      sigmaRhPct: stdDev(collect(rhKeys)),
      sigmaV10Ms: stdDev(collect(vKeys)),
      sigmaGhiWm2: stdDev(collect(ghiKeys)),
    };
  }
  return out;
}

export class OpenMeteoProvider implements WeatherProvider {
  readonly id = 'open-meteo';
  private forecastCache = new TwoTierCache<RawWeatherGridPayload>();
  private ensembleCache = new TwoTierCache<EnsembleSpreadGridPayload>();
  private climateCache = new TwoTierCache<ClimateDeltaGridPayload>();
  /**
   * Last successfully fetched forecast per grid, kept for the forecast's own length so a
   * failed refresh can show real (older, disclosed) data instead of nothing or invented data.
   */
  private lastGoodCache = new TwoTierCache<{ payload: RawWeatherGridPayload; fetchedAtMs: number }>();
  private inFlightGrids = new Map<string, Promise<RawWeatherGridPayload>>();

  async fetchWeatherGrid(
    grid: SnappedGridSpec,
    horizon: ProjectionHorizon,
    signal?: AbortSignal
  ): Promise<WeatherGridResult> {
    const days = forecastDaysForHorizon(horizon);
    const lastGoodKey = `${this.id}:lastgood-v1:${days}d:${grid.key}`;
    try {
      const res = await this.fetchWeatherGridLive(grid, days, signal);
      if (!res.fromCache) {
        void this.lastGoodCache.set(
          lastGoodKey,
          { payload: res.payload, fetchedAtMs: Date.now() },
          days * 24 * 60 * 60 * 1000
        );
      }
      return res;
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
      const lastGood = await this.lastGoodCache.get(lastGoodKey);
      if (lastGood) {
        return { payload: lastGood.payload, fromCache: true, staleFetchedAtMs: lastGood.fetchedAtMs };
      }
      throw err;
    }
  }

  private async fetchWeatherGridLive(
    grid: SnappedGridSpec,
    days: number,
    signal?: AbortSignal
  ): Promise<WeatherGridResult> {
    if (grid.lats.length > 64) {
      throw new Error(`Refusing to query ${grid.lats.length} coordinates (> 64 cap)`);
    }

    const cacheKey = `${this.id}:forecast-v3:${days}d:${grid.key}:${utcHourBucket()}`;
    const cached = await this.forecastCache.get(cacheKey);
    if (cached) {
      return { payload: cached, fromCache: true };
    }

    const pending = this.inFlightGrids.get(cacheKey);
    if (pending) {
      const payload = await pending;
      return { payload, fromCache: true };
    }

    const task = (async (): Promise<RawWeatherGridPayload> => {
      const latParam = Array.from(grid.lats).map((v) => v.toFixed(4)).join(',');
      const lngParam = Array.from(grid.lngs).map((v) => v.toFixed(4)).join(',');

      const params = new URLSearchParams({
        latitude: latParam,
        longitude: lngParam,
        hourly: [
          'temperature_2m',
          'relative_humidity_2m',
          'wind_speed_10m',
          'shortwave_radiation_instant',
          'direct_normal_irradiance_instant',
          'diffuse_radiation_instant',
          'cloud_cover',
        ].join(','),
        models: FORECAST_MODEL,
        wind_speed_unit: 'ms',
        timezone: 'UTC',
        forecast_days: String(days),
      });

      const url = `${getForecastBaseUrl()}?${params.toString()}`;
      const raw = await fetchJsonWithBackoff<OpenMeteoForecastItem | OpenMeteoForecastItem[]>(
        url,
        signal
      );
      const items = normalizeArrayResponse(raw);
      const first = items[0];
      if (!first || !first.hourly || !first.hourly.time) {
        throw new Error('Malformed Open-Meteo response');
      }

      const hoursCount = first.hourly.time.length;
      const cellCount = grid.width * grid.height;
      const total = hoursCount * cellCount;

      const hourlyIsoUtc = first.hourly.time.map((t) => (t.endsWith('Z') ? t : `${t}:00Z`));
      const timestampsUtcMs = new Float64Array(hoursCount);
      for (let h = 0; h < hoursCount; h++) {
        timestampsUtcMs[h] = Date.parse(hourlyIsoUtc[h]!);
      }

      const elevationsM = new Float32Array(cellCount);
      const taC = new Float32Array(total);
      const rhPct = new Float32Array(total);
      const v10Ms = new Float32Array(total);
      const ghiWm2 = new Float32Array(total);
      const dniWm2 = new Float32Array(total);
      const dhiWm2 = new Float32Array(total);
      const cloudCoverPct = new Float32Array(total);

      for (let c = 0; c < cellCount; c++) {
        const item = items[c];
        elevationsM[c] = item?.elevation ?? 0;
        const hData = item?.hourly;
        for (let h = 0; h < hoursCount; h++) {
          const outIdx = h * cellCount + c;
          const ta = hData?.temperature_2m?.[h];
          const rh = hData?.relative_humidity_2m?.[h];
          const v10 = hData?.wind_speed_10m?.[h];
          const ghi =
            hData?.shortwave_radiation_instant?.[h] ?? hData?.shortwave_radiation?.[h];
          const dni =
            hData?.direct_normal_irradiance_instant?.[h] ?? hData?.direct_normal_irradiance?.[h];
          const dhi =
            hData?.diffuse_radiation_instant?.[h] ?? hData?.diffuse_radiation?.[h];
          const cld = hData?.cloud_cover?.[h];

          taC[outIdx] = typeof ta === 'number' ? ta : NaN;
          rhPct[outIdx] = typeof rh === 'number' ? rh : NaN;
          v10Ms[outIdx] = typeof v10 === 'number' ? v10 : NaN;
          ghiWm2[outIdx] = typeof ghi === 'number' ? ghi : 0;
          dniWm2[outIdx] = typeof dni === 'number' ? dni : 0;
          dhiWm2[outIdx] = typeof dhi === 'number' ? dhi : 0;
          cloudCoverPct[outIdx] = typeof cld === 'number' ? cld : 0;
        }
      }

      const payload: RawWeatherGridPayload = {
        bounds: grid.bounds,
        width: grid.width,
        height: grid.height,
        zoom: grid.zoom,
        lats: grid.lats,
        lngs: grid.lngs,
        elevationsM,
        timestampsUtcMs,
        hourlyIsoUtc,
        taC,
        rhPct,
        v10Ms,
        ghiWm2,
        dniWm2,
        dhiWm2,
        cloudCoverPct,
        sourceCitation: NWP_SOURCE_CITATION,
      };

      await this.forecastCache.set(cacheKey, payload, FORECAST_TTL_MS);
      return payload;
    })();

    this.inFlightGrids.set(cacheKey, task);
    try {
      const payload = await task;
      return { payload, fromCache: false };
    } finally {
      this.inFlightGrids.delete(cacheKey);
    }
  }

  async fetchEnsembleSpreadGrid(
    grid: SnappedGridSpec,
    horizon: ProjectionHorizon,
    signal?: AbortSignal
  ): Promise<EnsembleSpreadGridPayload | null> {
    if (horizon === '2035' || horizon === '2050') return null;

    const days = forecastDaysForHorizon(horizon);
    const subgrid = buildEnsembleSubgrid(grid);
    const cacheKey = `${this.id}:ensemble-v2:${days}d:${subgrid.key}:${utcHourBucket()}`;
    const cached = await this.ensembleCache.get(cacheKey);
    if (cached) return cached;

    try {
      const latParam = Array.from(subgrid.lats).map((v) => v.toFixed(4)).join(',');
      const lngParam = Array.from(subgrid.lngs).map((v) => v.toFixed(4)).join(',');

      const params = new URLSearchParams({
        latitude: latParam,
        longitude: lngParam,
        hourly: [
          'temperature_2m',
          'relative_humidity_2m',
          'wind_speed_10m',
          'shortwave_radiation_instant',
        ].join(','),
        models: ENSEMBLE_MODEL,
        wind_speed_unit: 'ms',
        timezone: 'UTC',
        forecast_days: String(days),
      });

      const url = `${getEnsembleBaseUrl()}?${params.toString()}`;
      const raw = await fetchJsonWithBackoff<OpenMeteoForecastItem | OpenMeteoForecastItem[]>(
        url,
        signal
      );
      const items = normalizeArrayResponse(raw);
      const first = items[0];
      if (!first?.hourly?.time) return null;

      const hoursCount = first.hourly.time.length;
      const cellCount = subgrid.width * subgrid.height;
      const total = hoursCount * cellCount;

      const sigmaTaC = new Float32Array(total);
      const sigmaRhPct = new Float32Array(total);
      const sigmaV10Ms = new Float32Array(total);
      const sigmaGhiWm2 = new Float32Array(total);

      for (let c = 0; c < cellCount; c++) {
        const item = items[c];
        if (!item?.hourly) continue;
        const spreadHourly = extractEnsembleSpreadHourly(item.hourly, hoursCount);
        for (let h = 0; h < hoursCount; h++) {
          const outIdx = h * cellCount + c;
          const s = spreadHourly[h]!;
          sigmaTaC[outIdx] = s.sigmaTaC;
          sigmaRhPct[outIdx] = s.sigmaRhPct;
          sigmaV10Ms[outIdx] = s.sigmaV10Ms;
          sigmaGhiWm2[outIdx] = s.sigmaGhiWm2;
        }
      }

      const payload: EnsembleSpreadGridPayload = {
        width: subgrid.width,
        height: subgrid.height,
        sigmaTaC,
        sigmaRhPct,
        sigmaV10Ms,
        sigmaGhiWm2,
      };
      await this.ensembleCache.set(cacheKey, payload, ENSEMBLE_TTL_MS);
      return payload;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      return null; // Graceful fallback to skill-decay uncertainty
    }
  }

  /**
   * Fetches real CMIP6 HighResMIP multi-model warming anomalies (EC-Earth3P-HR + MRI-AGCM3-2-S)
   * comparing the active calendar month in 2018-2022 baseline vs 2033-2037 (2035) or 2046-2050 (2050).
   */
  async fetchClimateDeltaGrid(
    grid: SnappedGridSpec,
    year: 2035 | 2050,
    signal?: AbortSignal
  ): Promise<ClimateDeltaGridPayload | null> {
    const subgrid = buildEnsembleSubgrid(grid);
    const monthNum = new Date().getUTCMonth() + 1;
    const monthStr = String(monthNum).padStart(2, '0');
    const cacheKey = `${this.id}:cmip6:${year}:m${monthStr}:${subgrid.key}`;
    const cached = await this.climateCache.get(cacheKey);
    if (cached) return cached;

    try {
      const latParam = Array.from(subgrid.lats).map((v) => v.toFixed(3)).join(',');
      const lngParam = Array.from(subgrid.lngs).map((v) => v.toFixed(3)).join(',');
      const models = 'EC_Earth3P_HR,MRI_AGCM3_2_S';

      const baseParams = new URLSearchParams({
        latitude: latParam,
        longitude: lngParam,
        start_date: '2018-01-01',
        end_date: '2022-12-31',
        models,
        daily: 'temperature_2m_mean',
      });
      const futParams = new URLSearchParams({
        latitude: latParam,
        longitude: lngParam,
        start_date: year === 2035 ? '2033-01-01' : '2046-01-01',
        end_date: year === 2035 ? '2037-12-31' : '2050-12-31',
        models,
        daily: 'temperature_2m_mean',
      });

      const [rawBase, rawFut] = await Promise.all([
        fetchJsonWithBackoff<OpenMeteoClimateItem | OpenMeteoClimateItem[]>(
          `${getClimateBaseUrl()}?${baseParams.toString()}`,
          signal
        ),
        fetchJsonWithBackoff<OpenMeteoClimateItem | OpenMeteoClimateItem[]>(
          `${getClimateBaseUrl()}?${futParams.toString()}`,
          signal
        ),
      ]);

      const baseItems = Array.isArray(rawBase) ? rawBase : [rawBase];
      const futItems = Array.isArray(rawFut) ? rawFut : [rawFut];
      const cellCount = subgrid.width * subgrid.height;
      const deltaSsp585C = new Float32Array(cellCount);
      const modelSpreadC = new Float32Array(cellCount);

      const monthMean = (
        times: string[] | undefined,
        vals: Array<number | null> | undefined
      ): number | null => {
        if (!times || !vals) return null;
        let sum = 0;
        let count = 0;
        for (let i = 0; i < times.length; i++) {
          const t = times[i];
          const v = vals[i];
          if (t && t.slice(5, 7) === monthStr && typeof v === 'number' && Number.isFinite(v)) {
            sum += v;
            count++;
          }
        }
        return count >= 10 ? sum / count : null;
      };

      let validCells = 0;
      for (let c = 0; c < cellCount; c++) {
        const bi = baseItems[c]?.daily;
        const fi = futItems[c]?.daily;
        const bEc = monthMean(bi?.time, bi?.temperature_2m_mean_EC_Earth3P_HR);
        const fEc = monthMean(fi?.time, fi?.temperature_2m_mean_EC_Earth3P_HR);
        const bMri = monthMean(bi?.time, bi?.temperature_2m_mean_MRI_AGCM3_2_S);
        const fMri = monthMean(fi?.time, fi?.temperature_2m_mean_MRI_AGCM3_2_S);

        const deltas: number[] = [];
        if (bEc !== null && fEc !== null) deltas.push(fEc - bEc);
        if (bMri !== null && fMri !== null) deltas.push(fMri - bMri);

        if (deltas.length > 0) {
          const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
          // Clamp individual grid cell noise to physically plausible regional warming range [-0.2, 4.5] °C
          deltaSsp585C[c] = Math.max(-0.2, Math.min(4.5, mean));
          modelSpreadC[c] = deltas.length === 2 ? Math.abs(deltas[0]! - deltas[1]!) : 0.45;
          validCells++;
        } else {
          deltaSsp585C[c] = NaN;
          modelSpreadC[c] = NaN;
        }
      }

      if (validCells < 3) return null;

      const payload: ClimateDeltaGridPayload = {
        year,
        width: subgrid.width,
        height: subgrid.height,
        bounds: grid.bounds,
        deltaSsp585C,
        modelSpreadC,
      };
      await this.climateCache.set(cacheKey, payload, CLIMATE_TTL_MS);
      return payload;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      return null; // Graceful fallback to IPCC AR6 analytical amplification
    }
  }

  async fetchPointDetail(
    lat: number,
    lng: number,
    horizon: ProjectionHorizon,
    signal?: AbortSignal
  ): Promise<PointForecastDetail> {
    const days = forecastDaysForHorizon(horizon);
    const params = new URLSearchParams({
      latitude: lat.toFixed(5),
      longitude: lng.toFixed(5),
      hourly: [
        'temperature_2m',
        'relative_humidity_2m',
        'wind_speed_10m',
        'shortwave_radiation_instant',
        'direct_normal_irradiance_instant',
        'diffuse_radiation_instant',
        'cloud_cover',
      ].join(','),
      models: FORECAST_MODEL,
      wind_speed_unit: 'ms',
      timezone: 'UTC',
      forecast_days: String(days),
    });

    const forecastPromise = fetchJsonWithBackoff<OpenMeteoForecastItem | OpenMeteoForecastItem[]>(
      `${getForecastBaseUrl()}?${params.toString()}`,
      signal
    );

    const ensParams = new URLSearchParams({
      latitude: lat.toFixed(5),
      longitude: lng.toFixed(5),
      hourly: [
        'temperature_2m',
        'relative_humidity_2m',
        'wind_speed_10m',
        'shortwave_radiation_instant',
      ].join(','),
      models: ENSEMBLE_MODEL,
      wind_speed_unit: 'ms',
      timezone: 'UTC',
      forecast_days: String(days),
    });

    const ensPromise =
      horizon === '2035' || horizon === '2050'
        ? Promise.resolve(null)
        : fetchJsonWithBackoff<OpenMeteoForecastItem | OpenMeteoForecastItem[]>(
            `${getEnsembleBaseUrl()}?${ensParams.toString()}`,
            signal
          ).catch(() => null);

    const [rawForecast, rawEns] = await Promise.all([forecastPromise, ensPromise]);
    const item = normalizeArrayResponse(rawForecast)[0];
    if (!item?.hourly?.time) {
      throw new Error('Empty point forecast from Open-Meteo');
    }

    const hoursCount = item.hourly.time.length;
    const hourlyIsoUtc = item.hourly.time.map((t) => (t.endsWith('Z') ? t : `${t}:00Z`));
    const timestampsUtcMs = new Float64Array(hoursCount);
    const taC = new Float32Array(hoursCount);
    const rhPct = new Float32Array(hoursCount);
    const v10Ms = new Float32Array(hoursCount);
    const ghiWm2 = new Float32Array(hoursCount);
    const dniWm2 = new Float32Array(hoursCount);
    const dhiWm2 = new Float32Array(hoursCount);
    const cloudCoverPct = new Float32Array(hoursCount);

    for (let h = 0; h < hoursCount; h++) {
      timestampsUtcMs[h] = Date.parse(hourlyIsoUtc[h]!);
      taC[h] = item.hourly.temperature_2m[h] ?? NaN;
      rhPct[h] = item.hourly.relative_humidity_2m[h] ?? NaN;
      v10Ms[h] = item.hourly.wind_speed_10m[h] ?? NaN;
      ghiWm2[h] =
        item.hourly.shortwave_radiation_instant?.[h] ?? item.hourly.shortwave_radiation?.[h] ?? 0;
      dniWm2[h] =
        item.hourly.direct_normal_irradiance_instant?.[h] ??
        item.hourly.direct_normal_irradiance?.[h] ??
        0;
      dhiWm2[h] =
        item.hourly.diffuse_radiation_instant?.[h] ?? item.hourly.diffuse_radiation?.[h] ?? 0;
      cloudCoverPct[h] = item.hourly.cloud_cover[h] ?? 0;
    }

    let ensembleSpreadHourly: Array<EnsembleSpreadSample | null> = new Array(hoursCount).fill(null);
    if (rawEns) {
      const ensItem = normalizeArrayResponse(rawEns)[0];
      if (ensItem?.hourly) {
        ensembleSpreadHourly = extractEnsembleSpreadHourly(ensItem.hourly, hoursCount);
      }
    }

    return {
      lat: item.latitude,
      lng: item.longitude,
      elevationM: item.elevation ?? 0,
      timestampsUtcMs,
      hourlyIsoUtc,
      taC,
      rhPct,
      v10Ms,
      ghiWm2,
      dniWm2,
      dhiWm2,
      cloudCoverPct,
      ensembleSpreadHourly,
      sourceCitation: NWP_SOURCE_CITATION,
    };
  }
}

export const openMeteoProvider = new OpenMeteoProvider();
