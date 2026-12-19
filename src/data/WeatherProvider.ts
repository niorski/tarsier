import type {
  ClimateDeltaGridPayload,
  EnsembleSpreadGridPayload,
  RawWeatherGridPayload,
} from '../thermal/workerTypes';
import type { EnsembleSpreadSample, ProjectionHorizon } from '../thermal/types';
import type { SnappedGridSpec } from './gridSnap';

export interface PointForecastDetail {
  lat: number;
  lng: number;
  elevationM: number;
  timestampsUtcMs: Float64Array;
  hourlyIsoUtc: string[];
  taC: Float32Array;
  rhPct: Float32Array;
  v10Ms: Float32Array;
  ghiWm2: Float32Array;
  dniWm2: Float32Array;
  dhiWm2: Float32Array;
  cloudCoverPct: Float32Array;
  ensembleSpreadHourly: Array<EnsembleSpreadSample | null>;
  sourceCitation?: string;
}

export interface WeatherProvider {
  readonly id: string;
  fetchWeatherGrid(
    grid: SnappedGridSpec,
    horizon: ProjectionHorizon,
    signal?: AbortSignal
  ): Promise<{ payload: RawWeatherGridPayload; fromCache: boolean }>;

  fetchEnsembleSpreadGrid(
    grid: SnappedGridSpec,
    horizon: ProjectionHorizon,
    signal?: AbortSignal
  ): Promise<EnsembleSpreadGridPayload | null>;

  fetchClimateDeltaGrid?(
    grid: SnappedGridSpec,
    year: 2035 | 2050,
    signal?: AbortSignal
  ): Promise<ClimateDeltaGridPayload | null>;

  fetchPointDetail(
    lat: number,
    lng: number,
    horizon: ProjectionHorizon,
    signal?: AbortSignal
  ): Promise<PointForecastDetail>;
}
