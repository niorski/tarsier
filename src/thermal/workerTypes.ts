import type {
  ClimateScenario,
  ExposureMode,
  MetricId,
  ProjectionHorizon,
  UrbanMorphologyCell,
} from './types';

export interface RawWeatherGridPayload {
  bounds: [number, number, number, number]; // [west, south, east, north]
  width: number;
  height: number;
  zoom: number;
  lats: Float32Array;
  lngs: Float32Array;
  elevationsM: Float32Array;
  timestampsUtcMs: Float64Array;
  hourlyIsoUtc: string[];
  /** Each array has length = hours * width * height */
  taC: Float32Array;
  rhPct: Float32Array;
  v10Ms: Float32Array;
  ghiWm2: Float32Array;
  dniWm2: Float32Array;
  dhiWm2: Float32Array;
  cloudCoverPct: Float32Array;
  /** Optional source attribution string describing the model blend */
  sourceCitation?: string;
}

export interface EnsembleSpreadGridPayload {
  width: number;
  height: number;
  /** Length = hours * width * height */
  sigmaTaC: Float32Array;
  sigmaRhPct: Float32Array;
  sigmaV10Ms: Float32Array;
  sigmaGhiWm2: Float32Array;
}

export interface ClimateDeltaGridPayload {
  year: 2035 | 2050;
  width: number;
  height: number;
  bounds: [number, number, number, number];
  /** Mean CMIP6 warming delta (°C) vs 2018-2022 baseline for SSP5-8.5 reference */
  deltaSsp585C: Float32Array;
  /** Inter-model spread (°C) between EC-Earth3P-HR and MRI-AGCM3-2-S */
  modelSpreadC: Float32Array;
}

export interface UrbanMorphologyGridPayload {
  width: number;
  height: number;
  cells: UrbanMorphologyCell[];
}

export interface ThermalComputeRequest {
  type: 'compute';
  jobId: number;
  weather: RawWeatherGridPayload;
  ensemble: EnsembleSpreadGridPayload | null;
  climateDelta?: ClimateDeltaGridPayload | null;
  morphology: UrbanMorphologyGridPayload | null;
  options: {
    uhiEnabled: boolean;
    exposureMode: ExposureMode;
    horizon: ProjectionHorizon;
    climateScenario: ClimateScenario;
    referenceNowUtcMs: number;
  };
}

export interface ComputedThermalGrid {
  jobId: number;
  bounds: [number, number, number, number];
  width: number;
  height: number;
  hoursCount: number;
  timestampsUtcMs: Float64Array;
  hourlyIsoUtc: string[];
  /** MetricId -> Float32Array(hoursCount * width * height) */
  metrics: Record<MetricId, Float32Array>;
  /** Forecast error likelihood % (0..100), Float32Array(hoursCount * width * height) */
  missProbabilityPct: Float32Array;
  /**
   * 1 where UTCI inputs fell outside the Bröde (2012) fitted domain and were clamped
   * (see isOutsideUtciDomain), else 0. Uint8Array(hoursCount * width * height)
   */
  utciFlagged: Uint8Array;
  /** Total uncertainty sigma (°C), Float32Array(hoursCount * width * height) */
  sigmaC: Float32Array;
  /** Mean uncertainty across viewport per hour */
  hourlyMeanMissPct: Float32Array;
  hourlyMeanSigmaC: Float32Array;
  /** Whether real ensemble spread was applied */
  usedEnsemble: boolean;
  /** Whether live CMIP6 HighResMIP warming deltas were applied */
  usedCmip6?: boolean;
}

export interface ThermalWorkerSuccess {
  type: 'computed';
  result: ComputedThermalGrid;
}

export interface ThermalWorkerError {
  type: 'error';
  jobId: number;
  message: string;
}

export type ThermalWorkerResponse = ThermalWorkerSuccess | ThermalWorkerError;
