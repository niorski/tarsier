import type { ExposureMode, MetricId } from './types';
import type { RawWeatherGridPayload } from './workerTypes';

/**
 * Metro Manila neighbourhood grid (~100 m). Built ahead of time by `pipeline/`, loaded by
 * `src/data/metroManila.ts`. Row-major, row 0 = south, rows uniform in Mercator Y; values
 * sit at cell CENTRES (unlike weather grids, whose nodes sit on the bounds).
 */
export interface FineGridSpec {
  /** Outer cell edges [west, south, east, north] in degrees */
  bounds: [number, number, number, number];
  width: number;
  height: number;
}

/** Land-cover fractions are stored 0..LAND_FRACTION_SCALE for 0..1. */
export const LAND_FRACTION_SCALE = 250;

export interface FineLandGrid extends FineGridSpec {
  /** Share of the cell covered by building footprints */
  building: Uint8Array;
  /** Share covered by buildings, roads and pavement (>= building) */
  impervious: Uint8Array;
  /** Share covered by trees, grass, crops or wetland plants */
  vegetation: Uint8Array;
  /** Share covered by water */
  water: Uint8Array;
  /** Mean building height in whole metres (0 = no buildings) */
  heightM: Uint8Array;
}

/**
 * Satellite ground and roof heat as a rank: the share (0..100 %) of Metro Manila's land that is
 * cooler than the cell. NaN where no clear observation exists. Not degrees: see docs/07.
 */
export interface SurfaceHeatGrid extends FineGridSpec {
  rankPct: Float32Array;
}

/** Sent once to the worker; later frame requests reuse it. */
export interface FineLandMessage {
  type: 'fine-land';
  land: FineLandGrid;
}

export interface FineFrameRequest {
  type: 'fine-frame';
  jobId: number;
  /** Raw regional weather (no urban adjustment applied) */
  weather: RawWeatherGridPayload;
  hourIndex: number;
  metric: MetricId;
  uhiEnabled: boolean;
  exposureMode: ExposureMode;
}

export interface FineFrame extends FineGridSpec {
  jobId: number;
  hourIndex: number;
  metric: MetricId;
  /** NaN = no data (missing weather, or outside the weather grid) */
  values: Float32Array;
  /** 1 where UTCI inputs were clamped; null for every other metric */
  flagged: Uint8Array | null;
}

export type FineReasonCode =
  | 'dense_buildings'
  | 'fewer_buildings'
  | 'pavement'
  | 'less_pavement'
  | 'little_greenery'
  | 'green_space'
  | 'near_water';

export interface FineReason {
  code: FineReasonCode;
  /** Air-temperature effect relative to the typical Metro Manila land cell (+ = hotter) */
  effectC: number;
}

/** Why a spot is hotter or cooler than the rest of the metro at one hour. */
export interface FinePointSummary {
  /** Air temperature relative to the mean land cell of the grid, same hour (°C) */
  differenceC: number;
  /** Largest effect first; only effects of at least 0.05 °C */
  reasons: FineReason[];
}
