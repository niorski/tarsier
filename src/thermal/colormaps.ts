import { HEAT_INDEX_LEVELS, scalarMetadata, UTCI_STRESS_CATEGORIES } from './constants';
import type { ColorRenderMode, ScalarId } from './types';

interface ColorStop {
  value: number;
  rgb: readonly [number, number, number];
}

/**
 * Continuous UTCI ramp built from the official stress categories: each category shades from
 * a lighter to a darker tint of its own colour, then steps to the next category's colour
 * exactly at the threshold (9, 26, 32, 38, 46 °C …), so colour edges match stress classes.
 */
const UTCI_DOMAIN: readonly [number, number] = [-40, 50];
const UTCI_BORDER_EPS = 1e-3;

function tint(rgb: readonly [number, number, number], towards: number, amount: number): [number, number, number] {
  return [
    Math.round(rgb[0] + (towards - rgb[0]) * amount),
    Math.round(rgb[1] + (towards - rgb[1]) * amount),
    Math.round(rgb[2] + (towards - rgb[2]) * amount),
  ];
}

function buildUtciContinuousStops(): ColorStop[] {
  const stops: ColorStop[] = [];
  for (const cat of UTCI_STRESS_CATEGORIES) {
    const lo = Math.max(UTCI_DOMAIN[0], cat.minC);
    const hi = Math.min(UTCI_DOMAIN[1], cat.maxC);
    if (!(hi > lo)) continue;
    stops.push({ value: lo + (stops.length ? UTCI_BORDER_EPS : 0), rgb: tint(cat.rgb, 255, 0.22) });
    stops.push({ value: hi, rgb: tint(cat.rgb, 0, 0.12) });
  }
  return stops;
}

const UTCI_CONTINUOUS_STOPS: readonly ColorStop[] = buildUtciContinuousStops();

/** Exposed for tests: the continuous UTCI ramp's colour at a value (°C). */
export function utciContinuousColor(valueC: number): [number, number, number] {
  return interpolateStops(UTCI_CONTINUOUS_STOPS, valueC);
}

/**
 * Heat index ramp anchored to PAGASA levels. Each level runs through a wide lightness range so
 * neighbourhood differences of 1–2 °C stay visible inside one level. The colour family changes at
 * the level edge, and a level never starts so pale that it looks cooler than the level below.
 */
const HEAT_INDEX_STOPS: readonly ColorStop[] = [
  { value: -20, rgb: [49, 27, 146] },
  { value: 0, rgb: [56, 140, 235] },
  { value: 15, rgb: [110, 205, 210] },
  { value: 26.5, rgb: [134, 199, 154] },
  { value: 26.501, rgb: [255, 250, 200] },
  { value: 32.5, rgb: [252, 211, 50] },
  { value: 32.501, rgb: [255, 176, 78] },
  { value: 37, rgb: [232, 112, 22] },
  { value: 41.5, rgb: [158, 52, 4] },
  { value: 41.501, rgb: [226, 38, 48] },
  { value: 46.5, rgb: [178, 14, 42] },
  { value: 51.5, rgb: [112, 6, 34] },
  { value: 51.501, rgb: [112, 18, 104] },
  { value: 56, rgb: [58, 6, 62] },
];

/** Satellite surface heat uses its own purple-to-yellow family so it never reads as a danger level. */
const SURFACE_HEAT_STOPS: readonly ColorStop[] = [
  { value: 0, rgb: [22, 18, 70] },
  { value: 20, rgb: [84, 28, 122] },
  { value: 40, rgb: [158, 47, 127] },
  { value: 60, rgb: [222, 82, 103] },
  { value: 80, rgb: [252, 150, 98] },
  { value: 100, rgb: [252, 236, 174] },
];

const AIR_TEMP_STOPS: readonly ColorStop[] = [
  { value: -20, rgb: [49, 27, 146] },
  { value: -5, rgb: [37, 99, 235] },
  { value: 5, rgb: [56, 189, 248] },
  { value: 18, rgb: [110, 231, 183] },
  { value: 28, rgb: [251, 191, 36] },
  { value: 35, rgb: [249, 115, 22] },
  { value: 45, rgb: [185, 28, 28] },
];

const MRT_STOPS: readonly ColorStop[] = [
  { value: -10, rgb: [49, 46, 129] },
  { value: 10, rgb: [59, 130, 246] },
  { value: 25, rgb: [134, 239, 172] },
  { value: 40, rgb: [250, 204, 21] },
  { value: 55, rgb: [234, 88, 12] },
  { value: 70, rgb: [159, 18, 57] },
];

const WET_BULB_WBGT_STOPS: readonly ColorStop[] = [
  { value: 0, rgb: [71, 85, 105] },
  { value: 15, rgb: [20, 184, 166] },
  { value: 22, rgb: [74, 222, 128] },
  { value: 26, rgb: [250, 204, 21] },
  { value: 29, rgb: [249, 115, 22] },
  { value: 32, rgb: [220, 38, 38] },
  { value: 36, rgb: [131, 24, 67] },
];

const UHI_DELTA_STOPS: readonly ColorStop[] = [
  { value: -1.5, rgb: [14, 116, 144] },
  { value: -0.4, rgb: [103, 232, 249] },
  { value: 0.0, rgb: [226, 232, 240] },
  { value: 0.9, rgb: [253, 224, 71] },
  { value: 2.0, rgb: [249, 115, 22] },
  { value: 3.5, rgb: [220, 38, 38] },
  { value: 5.5, rgb: [127, 29, 29] },
];

const DEW_POINT_STOPS: readonly ColorStop[] = [
  { value: -10, rgb: [59, 130, 246] },
  { value: 4, rgb: [56, 189, 248] },
  { value: 13, rgb: [134, 239, 172] },
  { value: 19, rgb: [250, 204, 21] },
  { value: 23, rgb: [249, 115, 22] },
  { value: 30, rgb: [190, 18, 60] },
];

const COLORBLIND_PERCEPTUAL_STOPS: readonly ColorStop[] = [
  { value: 0.0, rgb: [0, 32, 76] },
  { value: 0.2, rgb: [35, 92, 135] },
  { value: 0.4, rgb: [53, 155, 142] },
  { value: 0.6, rgb: [176, 204, 88] },
  { value: 0.78, rgb: [246, 169, 44] },
  { value: 0.92, rgb: [219, 77, 36] },
  { value: 1.0, rgb: [128, 12, 34] },
];

function interpolateStops(
  stops: readonly ColorStop[],
  value: number
): [number, number, number] {
  if (value <= stops[0]!.value) return [...stops[0]!.rgb];
  const last = stops[stops.length - 1]!;
  if (value >= last.value) return [...last.rgb];

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    if (value >= a.value && value <= b.value) {
      const t = (value - a.value) / Math.max(1e-6, b.value - a.value);
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * t),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * t),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * t),
      ];
    }
  }
  return [...last.rgb];
}

function getContinuousStops(metricId: ScalarId): readonly ColorStop[] {
  switch (metricId) {
    case 'utci':
      return UTCI_CONTINUOUS_STOPS;
    case 'mrt':
      return MRT_STOPS;
    case 'wet_bulb':
    case 'wbgt':
      return WET_BULB_WBGT_STOPS;
    case 'uhi_delta':
      return UHI_DELTA_STOPS;
    case 'dew_point':
      return DEW_POINT_STOPS;
    case 'heat_index':
      return HEAT_INDEX_STOPS;
    case 'surface_heat':
      return SURFACE_HEAT_STOPS;
    case 'air_temp':
    case 'apparent_temp':
    default:
      return AIR_TEMP_STOPS;
  }
}

export function normalizeMetricValue(metricId: ScalarId, value: number): number {
  const [min, max] = scalarMetadata(metricId).domain;
  return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

export function denormalizeMetricValue(metricId: ScalarId, norm: number): number {
  const [min, max] = scalarMetadata(metricId).domain;
  return min + Math.max(0, Math.min(1, norm)) * (max - min);
}

/** Entries in a colour table. Fine enough (under 0.1 °C for heat index) that level edges land where they should. */
export const LUT_SIZE = 1024;

/** Heat index at which the first level's own colours start; below this it is all "Comfortable". */
export const COMFORTABLE_FROM_C = 15;

/**
 * Colour-blind friendly heat levels, from the low to the high end of each: blues while heat risk is
 * small, then yellow, orange and dark red. Green is left out because it reads as "safe".
 */
const HEAT_INDEX_COLORBLIND: ReadonlyArray<readonly [ColorStop['rgb'], ColorStop['rgb']]> = [
  [[0, 32, 76], [28, 84, 132]],
  [[120, 190, 232], [186, 222, 240]],
  [[250, 234, 110], [222, 178, 30]],
  [[240, 134, 20], [196, 76, 0]],
  [[140, 16, 40], [70, 0, 24]],
];

function heatIndexColorblind(valueC: number, wholeLevel: boolean): [number, number, number] {
  const i = Math.max(0, HEAT_INDEX_LEVELS.findIndex((l) => valueC >= l.minC && valueC < l.maxC));
  const level = HEAT_INDEX_LEVELS[i]!;
  const lo = Number.isFinite(level.minC) ? level.minC : COMFORTABLE_FROM_C;
  const hi = Number.isFinite(level.maxC) ? level.maxC : scalarMetadata('heat_index').domain[1];
  const [a, b] = HEAT_INDEX_COLORBLIND[i]!;
  const t = wholeLevel ? 0.5 : (valueC - lo) / (hi - lo);
  return interpolateStops([{ value: 0, rgb: a }, { value: 1, rgb: b }], t);
}

/** The one colour rule: the map, legend, place card and pointer label all use it. */
export function scalarColor(
  metricId: ScalarId,
  value: number,
  mode: ColorRenderMode,
  colorblindSafe = false
): [number, number, number] {
  const [minVal, maxVal] = scalarMetadata(metricId).domain;
  const norm = Math.max(0, Math.min(1, (value - minVal) / (maxVal - minVal)));
  const bands = mode === 'categorical';
  const utciBand = () => {
    const i = UTCI_STRESS_CATEGORIES.findIndex((cat) => value > cat.minC && value <= cat.maxC);
    return i >= 0 ? i : value <= -40 ? 0 : UTCI_STRESS_CATEGORIES.length - 1;
  };

  if (colorblindSafe && metricId === 'heat_index') return heatIndexColorblind(value, bands);
  if (colorblindSafe) {
    const t = !bands
      ? norm
      : metricId === 'utci'
      ? utciBand() / (UTCI_STRESS_CATEGORIES.length - 1)
      : Math.floor(norm * 9.999) / 9;
    return interpolateStops(COLORBLIND_PERCEPTUAL_STOPS, t);
  }
  if (!bands) return interpolateStops(getContinuousStops(metricId), value);
  if (metricId === 'utci') return [...UTCI_STRESS_CATEGORIES[utciBand()]!.rgb];
  if (metricId === 'heat_index') {
    return [...HEAT_INDEX_LEVELS.find((l) => value >= l.minC && value < l.maxC)!.rgb];
  }
  // Discrete stepped bands (8 evenly spaced thermal tiers)
  const step = Math.floor(norm * 7.999) / 7;
  return interpolateStops(getContinuousStops(metricId), minVal + step * (maxVal - minVal));
}

/** RGBA8 lookup table with LUT_SIZE entries for O(1) GPU colour sampling. */
export function buildColormapLUT(
  metricId: ScalarId,
  mode: ColorRenderMode,
  colorblindSafe = false
): Uint8Array {
  const lut = new Uint8Array(LUT_SIZE * 4);
  const [minVal, maxVal] = scalarMetadata(metricId).domain;
  for (let i = 0; i < LUT_SIZE; i++) {
    const value = minVal + (i / (LUT_SIZE - 1)) * (maxVal - minVal);
    lut.set([...scalarColor(metricId, value, mode, colorblindSafe), 255], i * 4);
  }
  return lut;
}

/** Five colours from the low to the high end of one heat index level, as the map draws them. */
export function heatLevelColors(
  level: { minC: number; maxC: number },
  mode: ColorRenderMode,
  colorblindSafe = false
): string[] {
  const lo = Number.isFinite(level.minC) ? level.minC : COMFORTABLE_FROM_C;
  const hi = Number.isFinite(level.maxC) ? level.maxC : scalarMetadata('heat_index').domain[1];
  return [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const rgb = scalarColor('heat_index', lo + 0.01 + t * (hi - lo - 0.02), mode, colorblindSafe);
    return `rgb(${rgb.join(', ')})`;
  });
}

/**
 * Generates a CSS linear-gradient string directly from the lookup table
 * so LegendHUD matches the WebGL2 shader pixel-for-pixel.
 */
export function buildLegendGradientCSS(
  metricId: ScalarId,
  mode: ColorRenderMode,
  colorblindSafe = false
): string {
  const lut = buildColormapLUT(metricId, mode, colorblindSafe);
  const stops: string[] = [];
  // Dense enough that category edges in the continuous UTCI ramp stay sharp in the legend
  const sampleCount = mode === 'categorical' ? 64 : 96;
  for (let i = 0; i <= sampleCount; i++) {
    const idx = Math.round((i / sampleCount) * (LUT_SIZE - 1));
    const o = idx * 4;
    const pct = ((i / sampleCount) * 100).toFixed(1);
    stops.push(`rgb(${lut[o]}, ${lut[o + 1]}, ${lut[o + 2]}) ${pct}%`);
  }
  return `linear-gradient(to right, ${stops.join(', ')})`;
}
