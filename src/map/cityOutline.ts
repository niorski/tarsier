import type { CityBoundaryCollection, MapTheme } from './BasemapAdapter';
import { isDarkMapTheme } from './styles';

/** Thin city (LGU) outline styling shared by the MapLibre and Canvas2D adapters. */
export interface CityOutlineStyle {
  line: string;
  casing: string;
}

export function cityOutlineStyle(theme: MapTheme): CityOutlineStyle {
  if (isDarkMapTheme(theme)) {
    return { line: 'rgba(248, 250, 252, 0.72)', casing: 'rgba(2, 6, 23, 0.32)' };
  }
  return { line: 'rgba(30, 41, 59, 0.62)', casing: 'rgba(255, 255, 255, 0.34)' };
}

/** [zoom, width px] stops: subtle at metro zoom, never heavier than a major road at street zoom. */
export const CITY_LINE_WIDTH_STOPS: ReadonlyArray<readonly [number, number]> = [
  [8, 0.4],
  [10.5, 0.7],
  [14, 1.0],
  [17, 1.3],
];
export const CITY_CASING_EXTRA_PX = 1.4;

export function cityLineWidth(zoom: number): number {
  const s = CITY_LINE_WIDTH_STOPS;
  if (zoom <= s[0]![0]) return s[0]![1];
  for (let i = 1; i < s.length; i++) {
    const [z1, w1] = s[i]!;
    const [z0, w0] = s[i - 1]!;
    if (zoom <= z1) return w0 + ((w1 - w0) * (zoom - z0)) / (z1 - z0);
  }
  return s[s.length - 1]![1];
}

/** Outer and inner rings of every polygon as flat lists of [lng, lat] rings. */
export function cityRings(geojson: CityBoundaryCollection | null): number[][][] {
  const rings: number[][][] = [];
  if (!geojson) return rings;
  for (const f of geojson.features) {
    const g = f.geometry;
    if (g.type === 'Polygon') rings.push(...g.coordinates);
    else if (g.type === 'MultiPolygon') for (const poly of g.coordinates) rings.push(...poly);
  }
  return rings;
}
