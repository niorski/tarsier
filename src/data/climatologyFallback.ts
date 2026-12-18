import { getSolarPosition } from '../thermal/solar';
import type { ProjectionHorizon } from '../thermal/types';
import type { RawWeatherGridPayload } from '../thermal/workerTypes';
import { forecastDaysForHorizon, type SnappedGridSpec } from './gridSnap';
import type { PointForecastDetail } from './WeatherProvider';

/**
 * Generates an explicitly disclosed astronomical + latitude climatology fallback grid
 * ONLY when Open-Meteo returns HTTP 429 (quota exhaustion) and no cached grid exists.
 * Keeps all canonical SI units (°C, %, m/s, W/m²) and UTC timestamps deterministic.
 */
function syntheticCellMeteo(
  lat: number,
  lng: number,
  utcMs: number
): {
  taC: number;
  rhPct: number;
  v10Ms: number;
  ghiWm2: number;
  dniWm2: number;
  dhiWm2: number;
  cloudCoverPct: number;
} {
  const date = new Date(utcMs);
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);
  const doy = Math.floor((utcMs - startOfYear) / 86_400_000) + 1;
  // Seasonal cosine (+1 summer in NH / winter in SH)
  const seasonCos = -Math.cos(((doy + 10) / 365) * 2 * Math.PI) * (lat >= 0 ? 1 : -1);

  const absLat = Math.abs(lat);
  const latRad = (absLat * Math.PI) / 180;
  // Realistic cosine zonal-mean surface temperature (~28.5°C equator, ~27°C Manila, ~16°C Tokyo, ~11°C Paris, ~4°C Reykjavik)
  const annualMeanTa = -8.5 + 37.0 * Math.pow(Math.cos(latRad), 1.35);
  const seasonalAmp = 1.6 + 13.5 * Math.pow(Math.sin(latRad), 1.4);
  const spatialWave = 1.0 * Math.sin(lat * 3.2 + lng * 2.4) + 0.55 * Math.cos(lng * 4.1);

  const utcHour = date.getUTCHours() + date.getUTCMinutes() / 60;
  const localSolarHour = ((utcHour + lng / 15) % 24 + 24) % 24;
  // Diurnal temperature peaks around 14:30 local, trough around 05:00 local
  const diurnalPhase = ((localSolarHour - 14.5) / 24) * 2 * Math.PI;
  const diurnalAmp = absLat < 20 ? 4.2 : 5.6;
  const taC = annualMeanTa + seasonalAmp * seasonCos + diurnalAmp * Math.cos(diurnalPhase) + spatialWave;

  // Higher humidity in tropics & overnight; lower midday
  const baseRh = absLat < 22 ? 74 : absLat < 38 ? 55 : 68;
  const rhPct = Math.max(18, Math.min(94, baseRh - 16 * Math.cos(diurnalPhase) - spatialWave * 2));

  const v10Ms = Math.max(0.7, 2.4 + 1.1 * Math.sin(localSolarHour * 0.26 + lng * 0.3) + (absLat > 50 ? 2.2 : 0));
  const cloudCoverPct = Math.max(
    10,
    Math.min(85, 32 + 20 * Math.sin(lat * 1.9 + utcMs / 43_200_000))
  );
  const cloudTrans = 1 - 0.55 * Math.pow(cloudCoverPct / 100, 1.5);

  const solar = getSolarPosition(lat, lng, utcMs);
  let ghiWm2 = 0;
  let dniWm2 = 0;
  let dhiWm2 = 0;
  if (solar.isDaylight && solar.altitudeDeg > 0) {
    const sinAlt = Math.sin((solar.altitudeDeg * Math.PI) / 180);
    const clearGhi = 1040 * Math.pow(sinAlt, 1.18);
    ghiWm2 = Math.max(0, clearGhi * cloudTrans);
    const diffuseFrac = Math.min(0.82, 0.16 + 0.62 * (cloudCoverPct / 100));
    dhiWm2 = ghiWm2 * diffuseFrac;
    const directHoriz = Math.max(0, ghiWm2 - dhiWm2);
    dniWm2 = Math.min(950, directHoriz / Math.max(0.08, sinAlt));
  }

  return { taC, rhPct, v10Ms, ghiWm2, dniWm2, dhiWm2, cloudCoverPct };
}

export function buildClimatologyFallbackGrid(
  grid: SnappedGridSpec,
  horizon: ProjectionHorizon
): RawWeatherGridPayload {
  const days = forecastDaysForHorizon(horizon);
  const hoursCount = days * 24;
  const cellCount = grid.width * grid.height;
  const total = hoursCount * cellCount;

  const now = new Date();
  const baseUtcMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    0,
    0,
    0
  );

  const timestampsUtcMs = new Float64Array(hoursCount);
  const hourlyIsoUtc: string[] = new Array(hoursCount);
  for (let h = 0; h < hoursCount; h++) {
    const ts = baseUtcMs + h * 3_600_000;
    timestampsUtcMs[h] = ts;
    hourlyIsoUtc[h] = new Date(ts).toISOString();
  }

  const elevationsM = new Float32Array(cellCount).fill(25);
  const taC = new Float32Array(total);
  const rhPct = new Float32Array(total);
  const v10Ms = new Float32Array(total);
  const ghiWm2 = new Float32Array(total);
  const dniWm2 = new Float32Array(total);
  const dhiWm2 = new Float32Array(total);
  const cloudCoverPct = new Float32Array(total);

  for (let h = 0; h < hoursCount; h++) {
    const utcMs = timestampsUtcMs[h]!;
    for (let c = 0; c < cellCount; c++) {
      const m = syntheticCellMeteo(grid.lats[c]!, grid.lngs[c]!, utcMs);
      const outIdx = h * cellCount + c;
      taC[outIdx] = m.taC;
      rhPct[outIdx] = m.rhPct;
      v10Ms[outIdx] = m.v10Ms;
      ghiWm2[outIdx] = m.ghiWm2;
      dniWm2[outIdx] = m.dniWm2;
      dhiWm2[outIdx] = m.dhiWm2;
      cloudCoverPct[outIdx] = m.cloudCoverPct;
    }
  }

  return {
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
  };
}

export function buildClimatologyFallbackPoint(
  lat: number,
  lng: number,
  horizon: ProjectionHorizon
): PointForecastDetail {
  const days = forecastDaysForHorizon(horizon);
  const hoursCount = days * 24;
  const now = new Date();
  const baseUtcMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    0,
    0,
    0
  );

  const timestampsUtcMs = new Float64Array(hoursCount);
  const hourlyIsoUtc: string[] = new Array(hoursCount);
  const taC = new Float32Array(hoursCount);
  const rhPct = new Float32Array(hoursCount);
  const v10Ms = new Float32Array(hoursCount);
  const ghiWm2 = new Float32Array(hoursCount);
  const dniWm2 = new Float32Array(hoursCount);
  const dhiWm2 = new Float32Array(hoursCount);
  const cloudCoverPct = new Float32Array(hoursCount);

  for (let h = 0; h < hoursCount; h++) {
    const ts = baseUtcMs + h * 3_600_000;
    timestampsUtcMs[h] = ts;
    hourlyIsoUtc[h] = new Date(ts).toISOString();
    const m = syntheticCellMeteo(lat, lng, ts);
    taC[h] = m.taC;
    rhPct[h] = m.rhPct;
    v10Ms[h] = m.v10Ms;
    ghiWm2[h] = m.ghiWm2;
    dniWm2[h] = m.dniWm2;
    dhiWm2[h] = m.dhiWm2;
    cloudCoverPct[h] = m.cloudCoverPct;
  }

  return {
    lat,
    lng,
    elevationM: 25,
    timestampsUtcMs,
    hourlyIsoUtc,
    taC,
    rhPct,
    v10Ms,
    ghiWm2,
    dniWm2,
    dhiWm2,
    cloudCoverPct,
    ensembleSpreadHourly: new Array(hoursCount).fill(null),
  };
}
