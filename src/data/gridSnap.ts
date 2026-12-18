import { latToMercatorY, mercatorYToLat } from '../thermal/interpolate';
import type { ProjectionHorizon } from '../thermal/types';

export interface ViewportBoundsInput {
  west: number;
  south: number;
  east: number;
  north: number;
  zoom: number;
}

export interface SnappedGridSpec {
  zoomBand: 'continental' | 'regional' | 'metro' | 'city';
  zoom: number;
  width: number;
  height: number;
  snapStepDeg: number;
  /** [west, south, east, north] including 1-cell padding */
  bounds: [number, number, number, number];
  /** Row-major latitudes (row 0 = south, row H-1 = north, spaced uniformly in Mercator Y) */
  lats: Float32Array;
  /** Row-major longitudes */
  lngs: Float32Array;
  /** Canonical cache key */
  key: string;
}

export function forecastDaysForHorizon(horizon: ProjectionHorizon): number {
  switch (horizon) {
    case '7d':
      return 7;
    case '14d':
      return 14;
    case '48h':
    case '2035':
    case '2050':
    default:
      return 2;
  }
}

/**
 * Quantizes viewport bounds onto zoom-band grid increments with 1-cell border padding,
 * spaces grid rows UNIFORMLY in Web Mercator Y, and enforces <= 64 coordinates per batch.
 */
export function buildSnappedGrid(
  viewport: ViewportBoundsInput,
  horizon: ProjectionHorizon = '48h'
): SnappedGridSpec {
  const z = viewport.zoom;
  let zoomBand: SnappedGridSpec['zoomBand'] = 'city';
  let snapStepDeg = 0.025;
  let baseDim = 6;

  if (z <= 5) {
    zoomBand = 'continental';
    snapStepDeg = 2.0;
    baseDim = 8;
  } else if (z <= 8) {
    zoomBand = 'regional';
    snapStepDeg = 0.5;
    baseDim = 7;
  } else if (z <= 11) {
    zoomBand = 'metro';
    snapStepDeg = 0.1;
    baseDim = 7;
  } else {
    zoomBand = 'city';
    snapStepDeg = 0.025;
    baseDim = 6;
  }

  // Keep API call weight modest for 7-day & 14-day multi-week horizons
  let dim = baseDim;
  if (horizon === '7d') dim = Math.min(dim, 6);
  if (horizon === '14d') dim = Math.min(dim, 5);

  const width = Math.min(8, Math.max(2, dim));
  const height = Math.min(8, Math.max(2, dim));
  if (width * height > 64) {
    throw new Error(`Grid coordinate count ${width * height} exceeds hard cap of 64`);
  }

  // Clamp geographic extremes and handle zoomed-out wrap cleanly
  let rawWest = Math.max(-179, Math.min(179, viewport.west));
  let rawEast = Math.max(-179, Math.min(179, viewport.east));
  if (rawEast <= rawWest) {
    rawWest = -170;
    rawEast = 170;
  }
  const rawSouth = Math.max(-80, Math.min(80, viewport.south));
  const rawNorth = Math.max(rawSouth + 0.05, Math.min(82, viewport.north));

  // Snap bounds & pad by 1 cell increment on all sides
  const snapDown = (v: number) => Math.floor(v / snapStepDeg) * snapStepDeg;
  const snapUp = (v: number) => Math.ceil(v / snapStepDeg) * snapStepDeg;

  const lonSpan = Math.max(snapStepDeg, rawEast - rawWest);
  const latSpan = Math.max(snapStepDeg, rawNorth - rawSouth);
  const padLon = Math.max(snapStepDeg, lonSpan * 0.14);
  const padLat = Math.max(snapStepDeg, latSpan * 0.14);

  const west = Math.max(-179.5, snapDown(rawWest - padLon));
  const east = Math.min(179.5, snapUp(rawEast + padLon));
  const south = Math.max(-82, snapDown(rawSouth - padLat));
  const north = Math.min(82, snapUp(rawNorth + padLat));

  const mySouth = latToMercatorY(south);
  const myNorth = latToMercatorY(north);

  const total = width * height;
  const lats = new Float32Array(total);
  const lngs = new Float32Array(total);

  for (let y = 0; y < height; y++) {
    const ty = height > 1 ? y / (height - 1) : 0.5;
    const my = mySouth + ty * (myNorth - mySouth);
    const lat = Number(mercatorYToLat(my).toFixed(4));
    for (let x = 0; x < width; x++) {
      const tx = width > 1 ? x / (width - 1) : 0.5;
      const lng = Number((west + tx * (east - west)).toFixed(4));
      const idx = y * width + x;
      lats[idx] = lat;
      lngs[idx] = lng;
    }
  }

  const key = `${zoomBand}:${width}x${height}:${west.toFixed(3)},${south.toFixed(3)},${east.toFixed(3)},${north.toFixed(3)}`;

  return {
    zoomBand,
    zoom: z,
    width,
    height,
    snapStepDeg,
    bounds: [west, south, east, north],
    lats,
    lngs,
    key,
  };
}

/**
 * Builds a lightweight 3x3 (9-point) uniform Mercator Y subgrid for querying
 * Open-Meteo's 31-member GFS Ensemble spread without hurting rate limits.
 */
export function buildEnsembleSubgrid(mainGrid: SnappedGridSpec): SnappedGridSpec {
  const width = 3;
  const height = 3;
  const [west, south, east, north] = mainGrid.bounds;
  const mySouth = latToMercatorY(south);
  const myNorth = latToMercatorY(north);

  const lats = new Float32Array(width * height);
  const lngs = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {
    const my = mySouth + (y / (height - 1)) * (myNorth - mySouth);
    const lat = Number(mercatorYToLat(my).toFixed(4));
    for (let x = 0; x < width; x++) {
      const lng = Number((west + (x / (width - 1)) * (east - west)).toFixed(4));
      const idx = y * width + x;
      lats[idx] = lat;
      lngs[idx] = lng;
    }
  }

  return {
    ...mainGrid,
    width,
    height,
    lats,
    lngs,
    key: `ens:${mainGrid.key}`,
  };
}
