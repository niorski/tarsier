export type MetricId =
  | 'utci'
  | 'mrt'
  | 'uhi_delta'
  | 'air_temp'
  | 'heat_index'
  | 'apparent_temp'
  | 'wet_bulb'
  | 'wbgt'
  | 'dew_point';

/** Everything the map can paint: forecast metrics plus the satellite surface-heat layer. */
export type ScalarId = MetricId | 'surface_heat';

export type TemperatureUnit = 'C' | 'F';
export type WindUnit = 'ms' | 'kmh' | 'mph';
export type ColorRenderMode = 'continuous' | 'categorical';
export type ExposureMode = 'sun' | 'shade';
export type ProjectionHorizon = '48h' | '7d' | '14d';

export interface UTCIValidityFlags {
  ta_out_of_range: boolean;
  dmrt_out_of_range: boolean;
  wind_calm_clamped: boolean;
  wind_high_clamped: boolean;
  pa_out_of_range: boolean;
  /** An input (Ta, Tmrt, wind or RH) was missing or non-finite; utciC is NaN */
  missing_input: boolean;
}

export interface UTCIStressCategory {
  id: -5 | -4 | -3 | -2 | -1 | 0 | 1 | 2 | 3 | 4;
  minC: number;
  maxC: number;
  label: string;
  shortLabel: string;
  hex: string;
  rgb: readonly [number, number, number];
  guidance: string;
}

export interface UTCIResult {
  utciC: number;
  category: UTCIStressCategory;
  clamped: boolean;
  flags: UTCIValidityFlags;
}

export interface SolarPosition {
  altitudeDeg: number;
  azimuthDeg: number;
  zenithDeg: number;
  isDaylight: boolean;
}

export interface UrbanMorphologyCell {
  /** Fraction [0, 1] covered by building footprints */
  buildingDensity: number;
  /** Mean building height in meters */
  meanHeightM: number;
  /** Fraction [0, 1] impervious roads/plazas/pavement */
  imperviousFraction: number;
  /** Fraction [0, 1] parks, greenery, forest, grass */
  vegetationFraction: number;
  /** Fraction [0, 1] rivers, lakes, coast, water bodies */
  waterFraction: number;
  /** Effective Sky View Factor [0.15, 1.0] */
  svf: number;
  /** Whether real vector tile features informed this cell */
  hasVectorDetail: boolean;
}

export interface BuildingFootprint {
  id: string;
  /** Exterior ring in [lng, lat] coordinates */
  ring: Array<[number, number]>;
  /** Height in meters */
  heightM: number;
  minHeightM: number;
}

export interface MicroclimateRayResult {
  fSun: number;
  svf: number;
  inBuildingShadow: boolean;
  castingBuildingHeightM: number | null;
}

export interface UHIDecomposition {
  canopyDeltaC: number;
  radiantSurfaceGain: number;
  groundAlbedo: number;
  groundHeatingCoeff: number;
  parkCoolingC: number;
  waterCoolingC: number;
  windDampingFactor: number;
  cloudDampingFactor: number;
  svfEffective: number;
  lczLabel: string;
  totalAirDeltaC: number;
}

export interface EnsembleSpreadSample {
  sigmaTaC: number;
  sigmaRhPct: number;
  sigmaV10Ms: number;
  sigmaGhiWm2: number;
}

export type ConfidenceTier = 'Very High' | 'High' | 'Moderate' | 'Low' | 'Speculative';
export type UncertaintySource = 'ensemble' | 'skill-decay';

export interface UncertaintyResult {
  sigmaC: number;
  sigmaObsC: number;
  sigmaModelC: number;
  sigmaRegimeC: number;
  p10C: number;
  p50C: number;
  p90C: number;
  /** % likelihood actual UTCI differs from forecast by > toleranceC (default 2.0 °C) */
  missProbabilityPct: number;
  /** % likelihood true UTCI shifts into a different stress category */
  bandShiftProbabilityPct: number;
  toleranceC: number;
  confidenceTier: ConfidenceTier;
  source: UncertaintySource;
  summary: string;
}

export interface HourlyThermalPoint {
  utcMs: number;
  isoUtc: string;
  taC: number;
  taUhiC: number;
  rhPct: number;
  v10Ms: number;
  ghiWm2: number;
  dniWm2: number;
  dhiWm2: number;
  cloudCoverPct: number;
  tmrtC: number;
  utciC: number;
  /** Full sun (less any building shadow) and full shade, whatever exposure is selected */
  utciSunC: number;
  utciShadeC: number;
  /** Height of the building shading this spot; null in direct sun or at night */
  shadedByBuildingM: number | null;
  heatIndexC: number;
  apparentTempC: number;
  wetBulbC: number;
  wbgtC: number;
  dewPointC: number;
  uhiDeltaC: number;
  uhi: UHIDecomposition;
  uncertainty: UncertaintyResult;
}

export type ActivityRating = 'Ideal' | 'Caution' | 'Avoid';

export interface GoingOutAdvice {
  /** Coolest waking hour by heat index within a full day of the selected hour; null without a forecast */
  bestUtcMs: number | null;
  bestHeatIndexC: number;
  /** Hour with the highest heat index in the same day-long window */
  hottestUtcMs: number | null;
  walkRating: ActivityRating;
  runRating: ActivityRating;
  commuteRating: ActivityRating;
  sunVsShadeDeltaC: number;
  headline: string;
  tip: string;
  reliabilityNote: string | null;
}

export interface MetricMetadata {
  id: MetricId;
  name: string;
  shortName: string;
  group: 'comfort' | 'urban' | 'atmospheric';
  /** '%' is only used by satellite surface heat, which is a rank */
  unit: '°C' | 'Δ°C' | '%';
  domain: [number, number];
  ticks: number[];
  description: string;
  isDelta?: boolean;
  disclaimer?: string;
}

export type ScalarMetadata = Omit<MetricMetadata, 'id'> & { id: ScalarId };

/** PAGASA heat index level. Edges sit at .5 so the level always matches the rounded number shown. */
export interface HeatIndexLevel {
  id: 'normal' | 'caution' | 'extreme_caution' | 'danger' | 'extreme_danger';
  minC: number;
  maxC: number;
  /** Whole-degree range as PAGASA publishes it */
  rangeLabel: string;
  label: string;
  hex: string;
  rgb: readonly [number, number, number];
  guidance: string;
}

/** An everyday object that stands for a few degrees of heat index */
export interface HeatComparison {
  minC: number;
  maxC: number;
  object: string;
}
