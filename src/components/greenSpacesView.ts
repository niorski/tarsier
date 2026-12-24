/** Which green spaces are on screen, and where to move the map to show one. Pure: no DOM, store or map SDK. */
import type { GreenSpaceFeature, ViewportBounds } from '../map/BasemapAdapter';

/** MapLibre and the canvas fallback both use 512 px tiles. */
const TILE_PX = 512;

export type Box = Pick<ViewportBounds, 'west' | 'south' | 'east' | 'north'>;

/** Web Mercator position as a fraction of the world, x east and y south. */
function mercX(lng: number): number {
  return (lng + 180) / 360;
}
function mercY(lat: number): number {
  const s = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
}
function latFromY(y: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
}

/** The flat, north-up view around `center` in a map of the given size. Tilt is ignored. */
export function viewBounds(center: [number, number], zoom: number, widthPx: number, heightPx: number): Box {
  const world = TILE_PX * 2 ** zoom;
  const dx = widthPx / 2 / world;
  const dy = heightPx / 2 / world;
  const y = mercY(center[1]);
  return {
    west: center[0] - dx * 360,
    east: center[0] + dx * 360,
    north: latFromY(y - dy),
    south: latFromY(y + dy),
  };
}

function polygonsOf(f: GreenSpaceFeature): number[][][][] {
  return f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
}

const boxes = new WeakMap<GreenSpaceFeature, Box>();

export function featureBox(f: GreenSpaceFeature): Box {
  let box = boxes.get(f);
  if (!box) {
    box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
    for (const [outer] of polygonsOf(f)) {
      for (const [lng, lat] of (outer ?? []) as [number, number][]) {
        box.west = Math.min(box.west, lng);
        box.east = Math.max(box.east, lng);
        box.south = Math.min(box.south, lat);
        box.north = Math.max(box.north, lat);
      }
    }
    boxes.set(f, box);
  }
  return box;
}

/** Whether the segment a-b passes through the box (Liang-Barsky clipping). */
function segmentHits(a: number[], b: number[], v: Box): boolean {
  const dx = b[0]! - a[0]!;
  const dy = b[1]! - a[1]!;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [-dx, a[0]! - v.west],
    [dx, v.east - a[0]!],
    [-dy, a[1]! - v.south],
    [dy, v.north - a[1]!],
  ] as const) {
    if (p === 0) {
      if (q < 0) return false;
    } else if (p < 0) t0 = Math.max(t0, q / p);
    else t1 = Math.min(t1, q / p);
  }
  return t0 <= t1;
}

function inRing(ring: number[][], lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function isInView(f: GreenSpaceFeature, v: Box): boolean {
  const b = featureBox(f);
  if (b.west > v.east || b.east < v.west || b.south > v.north || b.north < v.south) return false;
  // The box touches: check the shape itself, as a long or curved one may still be off screen
  const lng = (v.west + v.east) / 2;
  const lat = (v.south + v.north) / 2;
  return polygonsOf(f).some((rings) => {
    if (rings.some((ring) => ring.some((p, i) => segmentHits(p, ring[(i + 1) % ring.length]!, v)))) return true;
    // No edge crosses the screen: it is either wholly inside this shape or wholly outside it
    const [outer, ...holes] = rings;
    return Boolean(outer) && inRing(outer!, lng, lat) && !holes.some((h) => inRing(h, lng, lat));
  });
}

/** The features with any part on screen, in the order given (the data is largest first). */
export function greenSpacesInView(features: readonly GreenSpaceFeature[], view: Box): GreenSpaceFeature[] {
  return features.filter((f) => isInView(f, view));
}

/**
 * Centre and zoom that show a whole green space. Only the middle of the screen is used, because
 * the bars at the top and bottom cover the rest.
 */
export function greenSpaceCamera(
  f: GreenSpaceFeature,
  widthPx: number,
  heightPx: number
): { center: [number, number]; zoom: number } {
  const b = featureBox(f);
  const top = mercY(b.north);
  const bottom = mercY(b.south);
  const fitX = (widthPx * 0.6) / (TILE_PX * Math.max(1e-9, mercX(b.east) - mercX(b.west)));
  const fitY = (heightPx * 0.4) / (TILE_PX * Math.max(1e-9, bottom - top));
  const zoom = Math.log2(Math.min(fitX, fitY));
  return {
    center: [(b.west + b.east) / 2, latFromY((top + bottom) / 2)],
    zoom: Math.round(Math.max(11, Math.min(17, zoom)) * 10) / 10,
  };
}
