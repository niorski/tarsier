import type {
  HeatComparison,
  HeatIndexLevel,
  MetricId,
  MetricMetadata,
  ScalarId,
  ScalarMetadata,
  UTCIStressCategory,
} from './types';

export const STEFAN_BOLTZMANN = 5.670374419e-8; // W m^-2 K^-4
export const HUMAN_LONGWAVE_EMISSIVITY = 0.97;
export const HUMAN_SHORTWAVE_ABSORPTIVITY = 0.7;
export const DEFAULT_GROUND_ALBEDO = 0.2;
export const DEFAULT_GROUND_HEATING_COEFF = 0.015;
export const DEFAULT_UNCERTAINTY_TOLERANCE_C = 2.0;

/**
 * Official 10 UTCI Thermal Stress Categories (Bröde et al. 2012)
 */
export const UTCI_STRESS_CATEGORIES: readonly UTCIStressCategory[] = [
  {
    id: -5,
    minC: -Infinity,
    maxC: -40,
    label: 'Extreme Cold Stress',
    shortLabel: 'Extreme Cold',
    hex: '#2B1C5A',
    rgb: [43, 28, 90],
    guidance: 'Dangerous frostbite & hypothermia risk within minutes; avoid prolonged exposure.',
  },
  {
    id: -4,
    minC: -40,
    maxC: -27,
    label: 'Very Strong Cold Stress',
    shortLabel: 'Very Strong Cold',
    hex: '#084594',
    rgb: [8, 69, 148],
    guidance: 'Full insulated windproof layering required; limit exposed skin.',
  },
  {
    id: -3,
    minC: -27,
    maxC: -13,
    label: 'Strong Cold Stress',
    shortLabel: 'Strong Cold',
    hex: '#2171B5',
    rgb: [33, 113, 181],
    guidance: 'Heavy cold-weather gear and wind protection needed.',
  },
  {
    id: -2,
    minC: -13,
    maxC: 0,
    label: 'Moderate Cold Stress',
    shortLabel: 'Moderate Cold',
    hex: '#4292C6',
    rgb: [66, 146, 198],
    guidance: 'Winter coat, gloves, and warm layers advised.',
  },
  {
    id: -1,
    minC: 0,
    maxC: 9,
    label: 'Slight Cold Stress',
    shortLabel: 'Slight Cold',
    hex: '#9ECAE1',
    rgb: [158, 202, 225],
    guidance: 'Crisp conditions; light jacket or brisk pace keeps comfort balanced.',
  },
  {
    id: 0,
    minC: 9,
    maxC: 26,
    label: 'No Thermal Stress',
    shortLabel: 'Comfortable',
    hex: '#A1D99B',
    rgb: [161, 217, 155],
    guidance: 'Thermoneutral outdoor zone — ideal for walking, running, and commuting.',
  },
  {
    id: 1,
    minC: 26,
    maxC: 32,
    label: 'Moderate Heat Stress',
    shortLabel: 'Moderate Heat',
    hex: '#FDBB84',
    rgb: [253, 187, 132],
    guidance: 'Warm outdoors; bring water and favor shaded routes for vigorous exercise.',
  },
  {
    id: 2,
    minC: 32,
    maxC: 38,
    label: 'Strong Heat Stress',
    shortLabel: 'Strong Heat',
    hex: '#EF6548',
    rgb: [239, 101, 72],
    guidance: 'High heat load in sunlight; reschedule strenuous runs and seek shade.',
  },
  {
    id: 3,
    minC: 38,
    maxC: 46,
    label: 'Very Strong Heat Stress',
    shortLabel: 'Very Strong Heat',
    hex: '#B2182B',
    rgb: [178, 24, 43],
    guidance: 'Severe physiological strain; stay hydrated and minimize direct sun exposure.',
  },
  {
    id: 4,
    minC: 46,
    maxC: Infinity,
    label: 'Extreme Heat Stress',
    shortLabel: 'Extreme Heat',
    hex: '#67001F',
    rgb: [103, 0, 31],
    guidance: 'Critical heat hazard; avoid outdoor exertion and move to cooled shelter.',
  },
] as const;

/** Display label and colour for a UTCI value; a missing (NaN) value reads "No data", never a stress class. */
export function describeUTCI(utciC: number): { label: string; shortLabel: string; hex: string } {
  if (!Number.isFinite(utciC)) return { label: 'No data', shortLabel: 'No data', hex: '#9CA3AF' };
  const cat = classifyUTCI(utciC);
  return { label: cat.label, shortLabel: cat.shortLabel, hex: cat.hex };
}

export function classifyUTCI(utciC: number): UTCIStressCategory {
  for (const cat of UTCI_STRESS_CATEGORIES) {
    if (utciC > cat.minC && utciC <= cat.maxC) {
      return cat;
    }
    if (cat.id === -5 && utciC <= -40) {
      return cat;
    }
    if (cat.id === 4 && utciC > 46) {
      return cat;
    }
  }
  return UTCI_STRESS_CATEGORIES[5]!; // No Thermal Stress fallback
}

export const METRIC_METADATA: Record<MetricId, MetricMetadata> = {
  utci: {
    id: 'utci',
    name: 'UTCI (Feels-Like)',
    shortName: 'UTCI',
    group: 'comfort',
    unit: '°C',
    domain: [-40, 50],
    ticks: [-27, -13, 0, 9, 26, 32, 38, 46],
    description:
      'Universal Thermal Climate Index combining air temperature, wind, humidity, and solar/thermal radiation.',
  },
  mrt: {
    id: 'mrt',
    name: 'Solar Mean Radiant Temp',
    shortName: 'Solar MRT',
    group: 'comfort',
    unit: '°C',
    domain: [-10, 70],
    ticks: [-10, 5, 20, 35, 50, 65],
    description:
      'Radiant heat load felt by a standing human from direct sun, diffuse sky, ground reflection, and surfaces.',
  },
  wbgt: {
    id: 'wbgt',
    name: 'Outdoor WBGT',
    shortName: 'WBGT',
    group: 'comfort',
    unit: '°C',
    domain: [0, 36],
    ticks: [10, 18, 24, 28, 31, 34],
    description: 'Wet-Bulb Globe Temperature screening index weighting evaporative cooling, radiation, and air temp.',
    disclaimer:
      'Modeled screening estimate (open-sky or morphology-adjusted), not certified occupational instrumentation.',
  },
  heat_index: {
    id: 'heat_index',
    name: 'Heat Index',
    shortName: 'Heat Index',
    group: 'comfort',
    unit: '°C',
    domain: [-20, 56],
    ticks: [0, 15, 27, 33, 42, 52],
    description:
      'How hot it feels in the shade from heat and humidity (NOAA Rothfusz), in PAGASA levels.',
  },
  apparent_temp: {
    id: 'apparent_temp',
    name: 'Apparent Temp (Shade)',
    shortName: 'Apparent',
    group: 'comfort',
    unit: '°C',
    domain: [-20, 45],
    ticks: [-10, 5, 18, 28, 35, 42],
    description: 'Australian BoM / Steadman shade feels-like incorporating vapor pressure and 10 m wind cooling.',
  },
  uhi_delta: {
    id: 'uhi_delta',
    name: 'Urban Heat Island (ΔT)',
    shortName: 'UHI ΔT',
    group: 'urban',
    unit: 'Δ°C',
    domain: [-1.5, 5.5],
    ticks: [-1, 0, 1, 2, 3, 4, 5],
    isDelta: true,
    description:
      'Modelled warmth of the city air compared with open countryside, from buildings, pavement, parks, water, wind and cloud. The forecast already includes part of this, so it is not the amount added to the other layers.',
  },
  air_temp: {
    id: 'air_temp',
    name: 'Air Temperature (2 m)',
    shortName: 'Air Temp',
    group: 'atmospheric',
    unit: '°C',
    domain: [-20, 45],
    ticks: [-15, 0, 15, 25, 35, 42],
    description: 'Standard 2 m dry-bulb meteorological air temperature (with optional UHI morphology adjustment).',
  },
  wet_bulb: {
    id: 'wet_bulb',
    name: 'Wet-Bulb Temperature',
    shortName: 'Wet-Bulb',
    group: 'atmospheric',
    unit: '°C',
    domain: [0, 36],
    ticks: [5, 15, 22, 27, 31, 35],
    description: 'Evaporative cooling limit (Stull 2011). Sustained values ≥ 31 °C signal severe humid heat stress.',
  },
  dew_point: {
    id: 'dew_point',
    name: 'Dew Point',
    shortName: 'Dew Point',
    group: 'atmospheric',
    unit: '°C',
    domain: [-10, 30],
    ticks: [-5, 5, 12, 18, 22, 26],
    description: 'Atmospheric moisture comfort indicator (< 16 °C crisp, 21–24 °C oppressive, > 24 °C severe mugginess).',
  },
};

/**
 * PAGASA heat index levels: Caution 27–32, Extreme Caution 33–41, Danger 42–51,
 * Extreme Danger 52 °C and above.
 */
export const HEAT_INDEX_LEVELS: readonly HeatIndexLevel[] = [
  {
    id: 'normal',
    minC: -Infinity,
    maxC: 26.5,
    rangeLabel: 'below 27',
    label: 'Comfortable',
    hex: '#86C79A',
    rgb: [134, 199, 154],
    guidance: 'Little heat risk for most people.',
  },
  {
    id: 'caution',
    minC: 26.5,
    maxC: 32.5,
    rangeLabel: '27–32',
    label: 'Caution',
    hex: '#FDE047',
    rgb: [253, 224, 71],
    guidance: 'Long activity outdoors can tire you out. Drink water often.',
  },
  {
    id: 'extreme_caution',
    minC: 32.5,
    maxC: 41.5,
    rangeLabel: '33–41',
    label: 'Extreme Caution',
    hex: '#F59E0B',
    rgb: [245, 158, 11],
    guidance: 'Heat cramps and heat exhaustion are possible. Rest in the shade.',
  },
  {
    id: 'danger',
    minC: 41.5,
    maxC: 51.5,
    rangeLabel: '42–51',
    label: 'Danger',
    hex: '#DC2626',
    rgb: [220, 38, 38],
    guidance: 'Heat cramps and heat exhaustion are likely. Staying active outdoors can lead to heat stroke.',
  },
  {
    id: 'extreme_danger',
    minC: 51.5,
    maxC: Infinity,
    rangeLabel: '52 and above',
    label: 'Extreme Danger',
    hex: '#7F1D1D',
    rgb: [127, 29, 29],
    guidance: 'Heat stroke is highly likely. Stay somewhere cool.',
  },
];

/**
 * Everyday objects of roughly that temperature, one every few degrees. Edges sit at .5 like the
 * levels, and every level edge is also an edge here, so an object never spans two colours.
 * An aid to imagination, not a measurement.
 */
export const HEAT_COMPARISONS: readonly HeatComparison[] = [
  { minC: -Infinity, maxC: 23.5, object: 'a shaded tile floor at dawn' },
  { minC: 23.5, maxC: 26.5, object: 'a swimming pool in the morning' },
  { minC: 26.5, maxC: 29.5, object: 'a glass of water left out' },
  { minC: 29.5, maxC: 32.5, object: 'a phone in your pocket' },
  { minC: 32.5, maxC: 36.5, object: 'a warm cup of water' },
  { minC: 36.5, maxC: 41.5, object: 'a hot shower' },
  { minC: 41.5, maxC: 46.5, object: 'an overheating phone' },
  { minC: 46.5, maxC: 51.5, object: 'a hot laptop on your lap' },
  { minC: 51.5, maxC: Infinity, object: 'a fresh cup of coffee' },
];

/** The everyday object for a heat index value; null when there is no value. */
export function comparisonFor(heatIndexC: number): string | null {
  if (!Number.isFinite(heatIndexC)) return null;
  return HEAT_COMPARISONS.find((c) => heatIndexC >= c.minC && heatIndexC < c.maxC)?.object ?? null;
}

/** PAGASA level for a heat index value; null when there is no value. */
export function classifyHeatIndex(heatIndexC: number): HeatIndexLevel | null {
  if (!Number.isFinite(heatIndexC)) return null;
  return HEAT_INDEX_LEVELS.find((l) => heatIndexC >= l.minC && heatIndexC < l.maxC) ?? null;
}

export const SURFACE_HEAT_METADATA: ScalarMetadata = {
  id: 'surface_heat',
  name: 'Ground & Roof Heat (satellite)',
  shortName: 'Surface heat',
  group: 'urban',
  unit: '%',
  domain: [0, 100],
  ticks: [0, 25, 50, 75, 100],
  description:
    'How hot the ground and roofs are compared with the rest of Metro Manila, seen by satellite on clear dry-season mornings.',
  disclaimer: 'Ground and roof temperature, not what you feel.',
};

export function scalarMetadata(id: ScalarId): ScalarMetadata {
  return id === 'surface_heat' ? SURFACE_HEAT_METADATA : METRIC_METADATA[id];
}

export const METRIC_ORDER: readonly MetricId[] = [
  'utci',
  'mrt',
  'uhi_delta',
  'wbgt',
  'heat_index',
  'apparent_temp',
  'air_temp',
  'wet_bulb',
  'dew_point',
];
