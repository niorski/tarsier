import type { FilterSpecification, LayerSpecification } from 'maplibre-gl';
import type { GreenSpaceCollection, GreenSpaceFeature, MapTheme } from './BasemapAdapter';
import { isDarkMapTheme } from './styles';

/**
 * Green spaces are marked by one clean green line around them, their name, and the trees that
 * really stand in them (see treeCanopyLayer.ts). There is never a fill: colour always means heat.
 *
 * Everything here is plain data (GeoJSON and layer specs), so it can be tested without a map.
 */
export const GREEN_OUTLINE_SOURCE_ID = 'tarsier-green-outline-src';
export const GREEN_NAME_SOURCE_ID = 'tarsier-green-names-src';
export const GREEN_CASING_LAYER_ID = 'tarsier-green-casing';
export const GREEN_LINE_LAYER_ID = 'tarsier-green-line';
export const GREEN_NAME_LAYER_ID = 'tarsier-green-names';
export const GREEN_OUTLINE_LAYER_IDS = [GREEN_CASING_LAYER_ID, GREEN_LINE_LAYER_ID] as const;

/** The green ombre: the outline drifts from deep to mid green and back on its way round. */
export const OUTLINE_DEEP = '#0D4A2D';
export const OUTLINE_MID = '#3B8F4B';
export const OUTLINE_EDGE = '#F4FAE4';

const EARTH_M = 40_075_016.686;
const M_PER_DEG = EARTH_M / 360;

function metresPerPixel(zoom: number, lat: number): number {
  return (EARTH_M * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

/** Half width in metres of a square of this area and perimeter; the full width of a long strip. */
function halfWidth(areaM2: number, perimeterM: number): number {
  return perimeterM > 0 ? (2 * areaM2) / perimeterM : 0;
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
  length: number;
  lat0: number;
}

function metricRing(ring: number[][]): MetricRing {
  const [lng0, lat0] = ring[0] as [number, number];
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  const pts = ring.map(([lng, lat]) => [(lng! - lng0) * kx, (lat! - lat0) * M_PER_DEG] as [number, number]);
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 0.01) pts.push([first[0], first[1]]);
  let length = 0;
  for (let i = 1; i < pts.length; i++) {
    length += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  }
  return { coords: ring, pts, length, lat0 };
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

export interface GreenSpaceMapData {
  outlines: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  names: GeoJSON.FeatureCollection<GeoJSON.Point>;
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

/** A name sits inside once there is this much room (px from the middle to the side), else beside. */
const NAME_INSIDE_PX = 74;
/** Ground a name set below or above a place may cover, in px from the place's edge. */
const NAME_HALF_WIDTH_PX = 60;
const NAME_HEIGHT_PX = 58;

type NamePlace = 'inside' | 'below' | 'above';

/** Whether a name next to the edge point would sit on one of these places, and seem to be its name. */
function landsOn(others: GreenSpaceFeature[], edge: [number, number], place: NamePlace, zoom: number): boolean {
  const degLat = metresPerPixel(zoom, edge[1]) / M_PER_DEG;
  const degLng = degLat / Math.cos((edge[1] * Math.PI) / 180);
  const away = place === 'below' ? -1 : 1;
  for (const o of others) {
    for (let i = -4; i <= 4; i++) {
      for (let j = 1; j <= 4; j++) {
        const lng = edge[0] + (i / 4) * NAME_HALF_WIDTH_PX * degLng;
        const lat = edge[1] + away * (j / 4) * NAME_HEIGHT_PX * degLat;
        if (contains(o, [lng, lat])) return true;
      }
    }
  }
  return false;
}

function namesFor(
  f: GreenSpaceFeature,
  halfWidthM: number,
  south: [number, number],
  north: [number, number],
  all: GreenSpaceFeature[]
): Array<GeoJSON.Feature<GeoJSON.Point>> {
  const { name, areaHa, labelPoint } = f.properties;
  const from = nameZoom(areaHa);
  const mppAtZero = metresPerPixel(0, labelPoint[1]);
  const inside = Math.max(from, Math.ceil(Math.log2((NAME_INSIDE_PX * mppAtZero) / Math.max(halfWidthM, 1))));
  const spots = { below: south, above: north, inside: labelPoint };
  // The place itself and anything around it are not mistaken for another place
  const others = all.filter((o) => o !== f && !contains(o, labelPoint));
  const out: Array<GeoJSON.Feature<GeoJSON.Point>> = [];
  const add = (place: NamePlace, a: number, b: number) => {
    const last = out[out.length - 1]?.properties;
    if (last?.place === place) last.until = b;
    else {
      out.push({
        type: 'Feature',
        properties: { name, areaHa, place, from: a, until: b },
        geometry: { type: 'Point', coordinates: spots[place] },
      });
    }
  };
  for (let z = from; z < inside; z++) {
    add((['below', 'above'] as const).find((p) => !landsOn(others, spots[p], p, z)) ?? 'inside', z, z + 1);
  }
  add('inside', inside, 99);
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
 * Line weight of each place, as a share of the full weight. Where one place lies inside another two
 * equal lines would compete: a campus is mostly buildings with parks in it, so the campus gets the
 * light line, and a garden inside a park gives way to the park.
 */
export function outlineWeights(features: GreenSpaceFeature[]): Map<string, number> {
  const weights = new Map<string, number>();
  for (const f of features) {
    const { id, kind, areaHa, labelPoint } = f.properties;
    const insidePark = features.some(
      (o) => o.properties.kind !== 'campus' && o.properties.areaHa > areaHa && contains(o, labelPoint)
    );
    weights.set(id, kind === 'campus' ? 0.75 : insidePark ? 0.75 : 1);
  }
  return weights;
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
  const names: GreenSpaceMapData['names']['features'] = [];
  const features = collection?.features ?? [];
  const weights = outlineWeights(features);
  for (const f of features) {
    const { id, areaHa } = f.properties;
    let widest = 0;
    let south: [number, number] = f.properties.labelPoint;
    let north = south;
    let southOf = 0;
    for (const polygon of polygonsOf(f)) {
      const { rings, outerArea, halfWidthM: half } = measurePolygon(polygon);
      if (rings.length === 0) continue;
      if (outerArea > southOf) {
        southOf = outerArea;
        widest = half;
        south = polygon[0]!.reduce((low, c) => (c[1]! < low[1]! ? c : low)) as [number, number];
        north = polygon[0]!.reduce((top, c) => (c[1]! > top[1]! ? c : top)) as [number, number];
      }
      rings.forEach((ring, i) => {
        // The gaps inside a place (a building, a pond) get a lighter line
        const hole = i > 0;
        outlines.push({
          type: 'Feature',
          properties: {
            id,
            from: outlineZoom(areaHa, half, ring.lat0, hole),
            weight: hole ? 0.6 : (weights.get(id) ?? 1),
          },
          geometry: { type: 'LineString', coordinates: ring.coords },
        });
      });
    }
    names.push(...namesFor(f, widest, south, north, features));
  }
  return {
    outlines: { type: 'FeatureCollection', features: outlines },
    names: { type: 'FeatureCollection', features: names },
  };
}

const SHOWN = ['<=', ['get', 'from'], ['zoom']];

/** [zoom, line width px] for a place at full weight */
export const OUTLINE_WIDTH_STOPS: ReadonlyArray<readonly [number, number]> = [
  [9, 1.3],
  [12, 1.9],
  [14, 2.6],
  [16, 3.4],
  [18, 4.4],
];
const CASING_EXTRA_PX = 1.8;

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
  const outline = (id: string, extra: number, paint: Record<string, unknown>) => ({
    id,
    type: 'line',
    source: GREEN_OUTLINE_SOURCE_ID,
    minzoom: 9,
    filter: SHOWN as FilterSpecification,
    layout: { 'line-join': 'round', 'line-cap': 'round', visibility },
    paint: {
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        ...OUTLINE_WIDTH_STOPS.flatMap(([z, w]) => [z, ['+', extra, ['*', w, ['get', 'weight']]]]),
      ],
      ...paint,
    },
  });
  return [
    outline(GREEN_CASING_LAYER_ID, CASING_EXTRA_PX, { 'line-color': OUTLINE_EDGE, 'line-opacity': 0.9 }),
    outline(GREEN_LINE_LAYER_ID, 0, {
      'line-gradient': [
        'interpolate',
        ['linear'],
        ['line-progress'],
        ...[0, OUTLINE_DEEP, 0.25, OUTLINE_MID, 0.5, OUTLINE_DEEP, 0.75, OUTLINE_MID, 1, OUTLINE_DEEP],
      ],
    }),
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
          'above',
          ['literal', ['bottom', [0, -0.8], 'bottom-left', [-1.5, -0.8], 'bottom-right', [1.5, -0.8]]],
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
