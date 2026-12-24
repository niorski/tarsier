import type { FilterSpecification, LayerSpecification } from 'maplibre-gl';
import type { GreenSpaceCollection, GreenSpaceFeature, MapTheme } from './BasemapAdapter';
import {
  CLUMP_BODY_PX,
  clumpEdgeImageId,
  clumpImageId,
  HEDGE_EDGE,
  HEDGE_LINE,
  HEDGE_SHAPES,
  HEDGE_TONES,
  seededRandom,
} from './hedgeArt';
import { isDarkMapTheme } from './styles';

/**
 * Green spaces are marked by a leafy hedge on their boundary and by their name. The inside is
 * never filled: colour inside a park always means heat.
 *
 * Everything here is plain data (GeoJSON and layer specs), so it can be tested without a map.
 */
export const GREEN_OUTLINE_SOURCE_ID = 'tarsier-green-outline-src';
export const GREEN_HEDGE_SOURCE_ID = 'tarsier-green-hedge-src';
export const GREEN_NAME_SOURCE_ID = 'tarsier-green-names-src';
export const GREEN_CASING_LAYER_ID = 'tarsier-green-casing';
export const GREEN_LINE_LAYER_ID = 'tarsier-green-line';
export const GREEN_HEDGE_EDGE_LAYER_ID = 'tarsier-green-hedge-edge';
export const GREEN_HEDGE_LAYER_ID = 'tarsier-green-hedge';
export const GREEN_NAME_LAYER_ID = 'tarsier-green-names';
/** Bottom to top. Names are placed separately, above the basemap's street names. */
export const GREEN_OUTLINE_LAYER_IDS = [
  GREEN_CASING_LAYER_ID,
  GREEN_LINE_LAYER_ID,
  GREEN_HEDGE_EDGE_LAYER_ID,
  GREEN_HEDGE_LAYER_ID,
] as const;

/** Whole zoom levels at which each boundary's hedge thickness is worked out; the map blends between. */
const ZOOMS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20] as const;
/** Hedge thickness in px at those zooms for a place with room to spare. */
const FULL_THICKNESS = [0, 0, 0, 5.5, 8.5, 12, 14.5, 16, 17.5, 27, 40, 56] as const;
/** The hedge takes at most this share of a place's half width, so small parks stay open inside. */
const MAX_SHARE = 0.42;
/** Thinner than this, leaves are only noise: the plain line does the job. */
const MIN_THICKNESS = 4.4;
/** Distance between clumps, as a share of the thickness. */
const SPACING = 0.5;
/** Clumps are not added past this zoom; they just grow, like the real thing. */
const MAX_DENSITY_ZOOM = 17;

const EARTH_M = 40_075_016.686;
const M_PER_DEG = EARTH_M / 360;

function metresPerPixel(zoom: number, lat: number): number {
  return (EARTH_M * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

/** Half width in metres of a square of this area and perimeter; the full width of a long strip. */
function halfWidth(areaM2: number, perimeterM: number): number {
  return perimeterM > 0 ? (2 * areaM2) / perimeterM : 0;
}

/** `scale` thins the hedge of a place that shares its ground with another (see `hedgeScales`). */
export function hedgeThickness(zoom: number, halfWidthM: number, lat: number, scale = 1): number {
  const i = ZOOMS.indexOf(zoom as (typeof ZOOMS)[number]);
  if (i < 0) return 0;
  const t = Math.min(scale * FULL_THICKNESS[i]!, (MAX_SHARE * halfWidthM) / metresPerPixel(zoom, lat));
  return t < MIN_THICKNESS ? 0 : t;
}

/**
 * Whole zoom from which a boundary is drawn. Small places, thin strips and gaps inside places wait
 * until you zoom in, so the metro view stays calm.
 */
export function outlineZoom(areaHa: number, halfWidthM: number, lat: number, hole = false): number {
  const byArea = areaHa >= 100 ? 9 : areaHa >= 40 ? 10 : areaHa >= 12 ? 11 : areaHa >= 2 ? 12 : 13;
  let zoom = Math.max(byArea, hole ? 14 : 0);
  while (zoom < 15 && halfWidthM / metresPerPixel(zoom, lat) < 3) zoom++;
  return zoom;
}

interface MetricRing {
  coords: number[][];
  /** Metres from the ring's first point */
  pts: Array<[number, number]>;
  at: number[];
  length: number;
  lng0: number;
  lat0: number;
}

function metricRing(ring: number[][]): MetricRing {
  const [lng0, lat0] = ring[0] as [number, number];
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  const pts = ring.map(([lng, lat]) => [(lng! - lng0) * kx, (lat! - lat0) * M_PER_DEG] as [number, number]);
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 0.01) pts.push([first[0], first[1]]);
  const at = [0];
  for (let i = 1; i < pts.length; i++) {
    at.push(at[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  }
  return { coords: ring, pts, at, length: at[at.length - 1]!, lng0, lat0 };
}

function ringArea(r: MetricRing): number {
  let a = 0;
  for (let i = 1; i < r.pts.length; i++) {
    a += r.pts[i - 1]![0] * r.pts[i]![1] - r.pts[i]![0] * r.pts[i - 1]![1];
  }
  return Math.abs(a) / 2;
}

function polygonsOf(f: GreenSpaceFeature): number[][][][] {
  return f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
}

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

export interface GreenSpaceMapData {
  outlines: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  hedge: GeoJSON.FeatureCollection<GeoJSON.MultiPoint>;
  names: GeoJSON.FeatureCollection<GeoJSON.Point>;
}

const sizeKey = (zoom: number) => `t${zoom}`;
const round = (n: number, digits: number) => Number(n.toFixed(digits));

/**
 * Clumps for one boundary. They are laid out in rounds: a sparse first round, then each later round
 * fills the gaps of the ones before. A round starts at size zero and grows as you zoom in, so the
 * hedge gets denser smoothly instead of jumping between zoom levels.
 */
function hedgeForRing(
  ring: MetricRing,
  halfWidthM: number,
  scale: number,
  firstShown: number,
  seed: number,
  out: Array<GeoJSON.Feature<GeoJSON.MultiPoint>>
): void {
  const thickness = ZOOMS.map((z) => hedgeThickness(z, halfWidthM, ring.lat0, scale));
  const wanted = ZOOMS.map((z, i) => SPACING * thickness[i]! * metresPerPixel(z, ring.lat0));
  const firstZoom = thickness.findIndex((t) => t > 0);
  if (firstZoom < 0 || ring.length <= 0) return;

  const rnd = seededRandom(seed);
  const base = Math.max(4, Math.ceil(ring.length / wanted[firstZoom]!));
  const lastDense = ZOOMS.indexOf(MAX_DENSITY_ZOOM);
  const finest = Math.min(...wanted.slice(firstZoom, lastDense + 1).filter((w) => w > 0));
  const phase = [rnd() * 6.283, rnd() * 6.283, rnd() * 6.283];
  // Tone drifts between deep and fresh green about every 250 m, with some clumps out of step
  const waves = Math.max(1, Math.round(ring.length / 600));

  let seg = 1;
  for (let level = 0; level < 12; level++) {
    const count = level === 0 ? base : base * 2 ** (level - 1);
    const spacing = ring.length / (base * 2 ** level);
    const previous = level === 0 ? Infinity : spacing * 2;
    if (level > 0 && previous <= finest) break;

    const sizes: Record<string, number> = {};
    let from = 0;
    ZOOMS.forEach((z, i) => {
      let grown = 0;
      if (thickness[i]! > 0) {
        const need = wanted[Math.min(i, Math.max(lastDense, firstZoom))]!;
        const full = level === 0 || z > MAX_DENSITY_ZOOM;
        grown = full ? 1 : Math.max(0, Math.min(1, Math.log2(previous / need)));
      }
      const size = round(thickness[i]! * grown, 2);
      sizes[sizeKey(z)] = size;
      if (size > 0 && from === 0) from = Math.max(z - 1, firstShown);
    });
    if (from === 0) continue;

    const byVariant = new Map<number, number[][]>();
    seg = 1;
    for (let i = 0; i < count; i++) {
      const slot = level === 0 ? i : i + 0.5;
      const step = ring.length / count;
      const s = (((slot + (rnd() - 0.5) * 0.24) * step) % ring.length + ring.length) % ring.length;
      if (s < ring.at[seg - 1]!) seg = 1;
      while (seg < ring.at.length - 1 && ring.at[seg]! < s) seg++;
      const a = ring.pts[seg - 1]!;
      const b = ring.pts[seg]!;
      const len = ring.at[seg]! - ring.at[seg - 1]!;
      const f = len > 0 ? (s - ring.at[seg - 1]!) / len : 0;
      const x = a[0] + (b[0] - a[0]) * f;
      const y = a[1] + (b[1] - a[1]) * f;

      const u = (s / ring.length) * 2 * Math.PI;
      const drift =
        0.62 * Math.sin(u * waves + phase[0]!) +
        0.38 * Math.sin(u * (waves * 2 + 1) + phase[1]!) +
        (rnd() - 0.5) * 0.7;
      const tone = drift < -0.36 ? 0 : drift < 0.4 ? 1 : HEDGE_TONES - 1;
      const variant = Math.floor(rnd() * HEDGE_SHAPES) * HEDGE_TONES + tone;
      const coords = byVariant.get(variant) ?? [];
      coords.push([
        round(ring.lng0 + x / (M_PER_DEG * Math.cos((ring.lat0 * Math.PI) / 180)), 6),
        round(ring.lat0 + y / M_PER_DEG, 6),
      ]);
      byVariant.set(variant, coords);
    }
    for (const [variant, coordinates] of byVariant) {
      out.push({
        type: 'Feature',
        properties: { v: variant, shape: Math.floor(variant / HEDGE_TONES), tone: variant % HEDGE_TONES, from, ...sizes },
        geometry: { type: 'MultiPoint', coordinates },
      });
    }
  }
}

/** Zoom from which a name may appear: big places first. */
export function nameZoom(areaHa: number): number {
  if (areaHa >= 400) return 10;
  if (areaHa >= 100) return 11;
  if (areaHa >= 40) return 12;
  if (areaHa >= 12) return 13;
  if (areaHa >= 2) return 14;
  return 15;
}

/** A name sits inside once there is this much room (px from the middle to the side), else below. */
const NAME_INSIDE_PX = 74;

function namesFor(
  f: GreenSpaceFeature,
  halfWidthM: number,
  south: [number, number]
): Array<GeoJSON.Feature<GeoJSON.Point>> {
  const { name, areaHa, labelPoint } = f.properties;
  const from = nameZoom(areaHa);
  const mppAtZero = metresPerPixel(0, labelPoint[1]);
  const inside = Math.max(from, Math.ceil(Math.log2((NAME_INSIDE_PX * mppAtZero) / Math.max(halfWidthM, 1))));
  const at = (place: 'inside' | 'below', coordinates: [number, number], a: number, b: number) => ({
    type: 'Feature' as const,
    properties: { name, areaHa, place, from: a, until: b },
    geometry: { type: 'Point' as const, coordinates },
  });
  const out: Array<GeoJSON.Feature<GeoJSON.Point>> = [];
  if (inside > from) out.push(at('below', south, from, inside));
  out.push(at('inside', labelPoint, inside, 99));
  return out;
}

function contains(f: GreenSpaceFeature, [x, y]: [number, number]): boolean {
  let inside = false;
  for (const polygon of polygonsOf(f)) {
    const ring = polygon[0] ?? [];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i] as [number, number];
      const [xj, yj] = ring[j] as [number, number];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/**
 * Where one place lies inside another, two full hedges would tangle. A campus is mostly buildings
 * with parks in it, so the campus gets the thin hedge; a garden inside a park gives way to the park.
 */
export function hedgeScales(features: GreenSpaceFeature[]): Map<string, number> {
  const scales = new Map<string, number>();
  for (const f of features) {
    const { id, kind, areaHa, labelPoint } = f.properties;
    const insidePark = features.some(
      (o) => o.properties.kind !== 'campus' && o.properties.areaHa > areaHa && contains(o, labelPoint)
    );
    scales.set(id, kind === 'campus' ? 0.6 : insidePark ? 0.7 : 1);
  }
  return scales;
}

function measurePolygon(polygon: number[][][]) {
  const rings = polygon.filter((r) => r.length >= 3).map(metricRing);
  const outerArea = rings[0] ? ringArea(rings[0]) : 0;
  const area = rings.slice(1).reduce((sum, r) => sum - ringArea(r), outerArea);
  const perimeter = rings.reduce((sum, r) => sum + r.length, 0);
  return { rings, outerArea, halfWidthM: halfWidth(Math.max(area, 0), perimeter) };
}

/** Boundaries with the zoom each one appears at, for the plain 2D renderer. */
export function greenSpaceRings(
  collection: GreenSpaceCollection | null
): Array<{ pts: number[][]; from: number }> {
  return (collection?.features ?? []).flatMap((f) =>
    polygonsOf(f).flatMap((polygon) => {
      const { rings, halfWidthM } = measurePolygon(polygon);
      return rings.map((r, i) => ({
        pts: r.coords,
        from: outlineZoom(f.properties.areaHa, halfWidthM, r.lat0, i > 0),
      }));
    })
  );
}

export function buildGreenSpaceMapData(collection: GreenSpaceCollection | null): GreenSpaceMapData {
  const outlines: GreenSpaceMapData['outlines']['features'] = [];
  const hedge: GreenSpaceMapData['hedge']['features'] = [];
  const names: GreenSpaceMapData['names']['features'] = [];
  const features = collection?.features ?? [];
  const scales = hedgeScales(features);
  for (const f of features) {
    const { id, areaHa } = f.properties;
    const scale = scales.get(id) ?? 1;
    let widest = 0;
    let south: [number, number] = f.properties.labelPoint;
    let southOf = 0;
    polygonsOf(f).forEach((polygon, p) => {
      const { rings, outerArea, halfWidthM: half } = measurePolygon(polygon);
      if (rings.length === 0) return;
      if (outerArea > southOf) {
        southOf = outerArea;
        widest = half;
        south = polygon[0]!.reduce((low, c) => (c[1]! < low[1]! ? c : low)) as [number, number];
      }
      rings.forEach((ring, i) => {
        // The gaps inside a place (a building, a pond) get the plain line only
        const hole = i > 0;
        const from = outlineZoom(areaHa, half, ring.lat0, hole);
        const sizes: Record<string, number> = {};
        for (const z of ZOOMS) {
          sizes[sizeKey(z)] = hole ? 0 : round(hedgeThickness(z, half, ring.lat0, scale), 2);
        }
        outlines.push({
          type: 'Feature',
          properties: { id, from, ...sizes },
          geometry: { type: 'LineString', coordinates: ring.coords },
        });
        if (!hole) hedgeForRing(ring, half, scale, from, hashId(`${id}/${p}`), hedge);
      });
    });
    names.push(...namesFor(f, widest, south));
  }
  // Drawn in this order, so fresh green foliage lies on top of the deep green
  hedge.sort((a, b) => a.properties!.tone - b.properties!.tone);
  return {
    outlines: { type: 'FeatureCollection', features: outlines },
    hedge: { type: 'FeatureCollection', features: hedge },
    names: { type: 'FeatureCollection', features: names },
  };
}

/** Blends a per-place number between whole zooms: `make` turns the thickness into the value. */
function byZoom(make: (thickness: unknown, zoom: number) => unknown): unknown {
  return ['interpolate', ['linear'], ['zoom'], ...ZOOMS.flatMap((z) => [z, make(['get', sizeKey(z)], z)])];
}

const SHOWN = ['<=', ['get', 'from'], ['zoom']];

/** The plain line: all there is when zoomed out, and the dark core of the hedge when zoomed in. */
const LINE_WIDTH = [1.3, 1.5, 1.7, 1.8, 1.9, 2, 2.1, 2.2, 2.4, 2.6, 3, 3.6];

export interface GreenNameStyle {
  text: string;
  halo: string;
}
export function greenNameStyle(theme: MapTheme): GreenNameStyle {
  return isDarkMapTheme(theme)
    ? { text: '#D3F5B4', halo: 'rgba(3, 24, 14, 0.92)' }
    : { text: '#0B4326', halo: 'rgba(250, 255, 240, 0.94)' };
}

export function buildGreenSpaceLayers(options: {
  theme: MapTheme;
  visible: boolean;
  font: string[];
}): LayerSpecification[] {
  const visibility = options.visible ? 'visible' : 'none';
  const name = greenNameStyle(options.theme);
  const lineWidth = (extra: number) =>
    byZoom((t, z) => ['+', LINE_WIDTH[ZOOMS.indexOf(z as (typeof ZOOMS)[number])]! + extra, ['*', 0.5, t]]);
  const outline = (id: string, color: string, extra: number) => ({
    id,
    type: 'line',
    source: GREEN_OUTLINE_SOURCE_ID,
    minzoom: 9,
    filter: SHOWN as FilterSpecification,
    layout: { 'line-join': 'round', 'line-cap': 'round', visibility },
    paint: { 'line-color': color, 'line-width': lineWidth(extra) },
  });
  const clumps = (id: string, image: (detail: 's' | 'l') => unknown) => ({
    id,
    type: 'symbol',
    source: GREEN_HEDGE_SOURCE_ID,
    minzoom: 11,
    filter: SHOWN as FilterSpecification,
    layout: {
      visibility,
      'icon-image': ['step', ['zoom'], image('s'), 14, image('l')],
      'icon-size': byZoom((t) => ['/', t, CLUMP_BODY_PX]),
      'symbol-z-order': 'source',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'icon-padding': 0,
      'icon-pitch-alignment': 'viewport',
      'icon-rotation-alignment': 'viewport',
    },
  });
  return [
    outline(GREEN_CASING_LAYER_ID, HEDGE_EDGE, 1.8),
    outline(GREEN_LINE_LAYER_ID, HEDGE_LINE, 0),
    clumps(GREEN_HEDGE_EDGE_LAYER_ID, (d) => ['concat', clumpEdgeImageId('', d), ['get', 'shape']]),
    clumps(GREEN_HEDGE_LAYER_ID, (d) => ['concat', clumpImageId('', d), ['get', 'v']]),
    {
      id: GREEN_NAME_LAYER_ID,
      type: 'symbol',
      source: GREEN_NAME_SOURCE_ID,
      minzoom: 10,
      filter: ['all', SHOWN, ['>', ['get', 'until'], ['zoom']]],
      layout: {
        visibility,
        'symbol-sort-key': ['-', 0, ['get', 'areaHa']],
        'text-field': ['get', 'name'],
        'text-font': options.font,
        'text-size': [
          'interpolate',
          ['linear'],
          ['zoom'],
          10,
          ['step', ['get', 'areaHa'], 10.5, 100, 11.5],
          16,
          ['step', ['get', 'areaHa'], 12.5, 10, 13.5, 100, 15],
        ],
        'text-max-width': 8,
        'text-line-height': 1.15,
        'text-letter-spacing': 0.01,
        // Tried in turn when another name is in the way
        'text-variable-anchor-offset': [
          'match',
          ['get', 'place'],
          'below',
          ['literal', ['top', [0, 0.8], 'top-left', [-1.5, 0.8], 'top-right', [1.5, 0.8]]],
          ['literal', ['center', [0, 0], 'top', [0, 1.5], 'bottom', [0, -1.5]]],
        ],
        'text-padding': 6,
      },
      paint: {
        'text-color': name.text,
        'text-halo-color': name.halo,
        'text-halo-width': 1.7,
        'text-halo-blur': 0.3,
      },
    },
  ] as unknown as LayerSpecification[];
}

type StyleLayer = { id: string; type: string; 'source-layer'?: string; layout?: Record<string, unknown> };

/**
 * A font the current style's glyph server is known to have: the one its own labels use. Upright
 * place names are the best match. MapLibre draws the text itself if the download fails.
 */
export function pickLabelFont(layers: ReadonlyArray<StyleLayer>): string[] {
  const stacks: string[][] = [];
  for (const layer of layers) {
    if (layer.type !== 'symbol' || layer.id.startsWith('tarsier-')) continue;
    const font = layer.layout?.['text-font'];
    if (Array.isArray(font) && font.length > 0 && font.every((f) => typeof f === 'string' && f !== 'literal')) {
      stacks.push(font as string[]);
    }
  }
  const upright = stacks.filter((s) => !/italic|oblique/i.test(s[0]!));
  return (
    upright.find((s) => /bold|semibold|medium/i.test(s[0]!)) ?? upright[0] ?? stacks[0] ?? ['Noto Sans Bold']
  );
}

const NAME_KEYS = ['name:en', 'name_en', 'name:latin', 'name'];

/**
 * The basemap's place-of-interest filter with our green spaces taken out, so no name shows twice.
 * Handles both filter dialects: newer expressions and the older form CARTO's styles use.
 */
export function withoutNames(filter: unknown, names: string[]): FilterSpecification {
  const text = JSON.stringify(filter ?? null);
  const isExpression = filter === undefined || filter === null || /\["(get|geometry-type|zoom|literal)"/.test(text);
  const extra = isExpression
    ? [['!', ['in', ['coalesce', ...NAME_KEYS.map((k) => ['get', k]), ''], ['literal', names]]]]
    : NAME_KEYS.map((k) => ['!in', k, ...names]);
  return (filter ? ['all', filter, ...extra] : ['all', ...extra]) as unknown as FilterSpecification;
}
