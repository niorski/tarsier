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
  zoomBand: 'global' | 'continental' | 'regional' | 'metro' | 'city';
  zoom: number;
  width: number;
  height: number;
  snapStepDeg: number;
  /** [west, south, east, north] in degrees (rows spaced uniformly in Mercator Y) */
  bounds: [number, number, number, number];
  /** Row-major latitudes (row 0 = south, row H-1 = north, spaced uniformly in Mercator Y) */
  lats: Float32Array;
  /** Row-major longitudes */
  lngs: Float32Array;
  /** Canonical cache key independent of viewport width/height */
  key: string;
}

const MAX_LAT_NORM = 80;
const GLOBAL_WEST = -180;
const GLOBAL_EAST = 180;
const GLOBAL_SOUTH = -70;
const GLOBAL_NORTH = 72;

function toMercNormX(lngDeg: number): number {
  return (lngDeg + 180) / 360;
}

function fromMercNormX(mx: number): number {
  return mx * 360 - 180;
}

function toMercNormY(latDeg: number): number {
  // 0 = North pole (+85.05°), 1 = South pole (-85.05°)
  return 0.5 - latToMercatorY(latDeg) / (2 * Math.PI);
}

function fromMercNormY(my: number): number {
  const clamped = Math.max(0.0001, Math.min(0.9999, my));
  return mercatorYToLat((0.5 - clamped) * 2 * Math.PI);
}

const MIN_MERC_Y = toMercNormY(MAX_LAT_NORM); // north limit (~0.07)
const MAX_MERC_Y = toMercNormY(-MAX_LAT_NORM); // south limit (~0.93)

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
 * Fixed global thermal backdrop covering [-180, 180] longitude and [-70°, 72°] latitude
 * spaced uniformly in Web Mercator Y (<= 48 coords for 48h/2035/2050, <= 30 for 7d, <= 25 for 14d).
 */
export function buildGlobalBackdropGrid(horizon: ProjectionHorizon = '48h'): SnappedGridSpec {
  const width = horizon === '14d' ? 5 : horizon === '7d' ? 6 : 8;
  const height = horizon === '14d' ? 5 : horizon === '7d' ? 5 : 6;
  if (width * height > 64) {
    throw new Error(`Global backdrop grid count ${width * height} exceeds hard cap of 64`);
  }

  const mySouth = latToMercatorY(GLOBAL_SOUTH);
  const myNorth = latToMercatorY(GLOBAL_NORTH);
  const total = width * height;
  const lats = new Float32Array(total);
  const lngs = new Float32Array(total);

  for (let y = 0; y < height; y++) {
    const ty = height > 1 ? y / (height - 1) : 0.5;
    const lat = Number(mercatorYToLat(mySouth + ty * (myNorth - mySouth)).toFixed(4));
    for (let x = 0; x < width; x++) {
      const tx = width > 1 ? x / (width - 1) : 0.5;
      // Avoid duplicate +180 / -180 endpoints slightly inset to satisfy strict API bounds
      const lng = Number((GLOBAL_WEST + tx * (GLOBAL_EAST - GLOBAL_WEST)).toFixed(4));
      const idx = y * width + x;
      lats[idx] = lat;
      lngs[idx] = Math.max(-179.9, Math.min(179.9, lng));
    }
  }

  return {
    zoomBand: 'global',
    zoom: 2,
    width,
    height,
    snapStepDeg: 360 / (width - 1),
    bounds: [GLOBAL_WEST, GLOBAL_SOUTH, GLOBAL_EAST, GLOBAL_NORTH],
    lats,
    lngs,
    key: `global:${width}x${height}`,
  };
}

/**
 * Selects a discrete World-Locked Mercator lattice step purely from zoom level.
 * Independent of window width, height, or aspect ratio so resizing the browser
 * never shifts sampled coordinates or thermal values.
 */
function pickLatticeTier(zoom: number): {
  zoomBand: SnappedGridSpec['zoomBand'];
  baseStepM: number;
  tierId: string;
} {
  if (zoom <= 3.5) {
    return { zoomBand: 'global', baseStepM: 0, tierId: 'global' };
  }
  if (zoom <= 5.8) {
    return { zoomBand: 'continental', baseStepM: 1 / 24, tierId: 'cont24' };
  }
  if (zoom <= 8.0) {
    return { zoomBand: 'regional', baseStepM: 1 / 96, tierId: 'reg96' };
  }
  if (zoom <= 10.2) {
    return { zoomBand: 'metro', baseStepM: 1 / 384, tierId: 'metro384' };
  }
  if (zoom <= 12.4) {
    return { zoomBand: 'metro', baseStepM: 1 / 1536, tierId: 'metro1536' };
  }
  return { zoomBand: 'city', baseStepM: 1 / 4096, tierId: 'city4096' };
}

/**
 * Builds a World-Locked Canonical Mercator Lattice aligned purely to zoom tier
 * and world-space integer multiples of `2 * stepM`.
 * - Resizing the browser window yields the EXACT SAME grid key & coordinates.
 * - Panning inside the inner core requires 0 refetches and produces 0.00 °C shift.
 * - Overlapping shifted blocks share identical world lattice nodes.
 * - Rows are strictly uniform in Web Mercator Y (row 0 = South, row H-1 = North).
 * - Hard cap <= 64 coordinates per batch (<= 25 for 14d, <= 36 for 7d).
 */
export function buildSnappedGrid(
  viewport: ViewportBoundsInput,
  horizon: ProjectionHorizon = '48h'
): SnappedGridSpec {
  const tier = pickLatticeTier(viewport.zoom);
  if (tier.zoomBand === 'global') {
    return buildGlobalBackdropGrid(horizon);
  }

  const dim = horizon === '14d' ? 5 : horizon === '7d' ? 6 : 8;
  const width = dim;
  const height = dim;
  if (width * height > 64) {
    throw new Error(`Grid coordinate count ${width * height} exceeds hard cap of 64`);
  }

  // Keep the same generous overscan world span across 48h (8x8), 7d (6x6), and 14d (5x5)
  const stepM = tier.baseStepM * (7 / (dim - 1));
  const spanM = stepM * (dim - 1);
  const blockStrideM = 2 * stepM;

  // Compute viewport center safely across antimeridian wraps
  let rawWest = viewport.west;
  let rawEast = viewport.east;
  if (!Number.isFinite(rawWest) || !Number.isFinite(rawEast)) {
    rawWest = -10;
    rawEast = 10;
  }
  let centerLng = (rawWest + rawEast) * 0.5;
  while (centerLng < -180) centerLng += 360;
  while (centerLng > 180) centerLng -= 360;

  const rawSouth = Math.max(-MAX_LAT_NORM, Math.min(MAX_LAT_NORM, viewport.south));
  const rawNorth = Math.max(rawSouth + 0.02, Math.min(MAX_LAT_NORM, viewport.north));
  const centerMy = (toMercNormY(rawNorth) + toMercNormY(rawSouth)) * 0.5;
  const centerMx = toMercNormX(centerLng);

  // Snap block origin to nearest integer multiple of blockStrideM centered on viewport center
  const idealMx0 = centerMx - spanM * 0.5;
  const idealMyNorth = centerMy - spanM * 0.5;

  let mx0 = Math.round(idealMx0 / blockStrideM) * blockStrideM;
  let myNorth = Math.round(idealMyNorth / blockStrideM) * blockStrideM;

  // Clamp normalized Mercator bounds inside [-179.5°, +179.5°] and [-80°, +80°]
  const minMx = toMercNormX(-179.5);
  const maxMx0 = toMercNormX(179.5) - spanM;
  mx0 = Math.max(minMx, Math.min(maxMx0, mx0));

  const maxMyNorth = MAX_MERC_Y - spanM;
  myNorth = Math.max(MIN_MERC_Y, Math.min(maxMyNorth, myNorth));

  const mx1 = mx0 + spanM;
  const mySouth = myNorth + spanM; // larger norm Y = further South

  const west = Number(fromMercNormX(mx0).toFixed(5));
  const east = Number(fromMercNormX(mx1).toFixed(5));
  const north = Number(fromMercNormY(myNorth).toFixed(5));
  const south = Number(fromMercNormY(mySouth).toFixed(5));

  const myRadSouth = latToMercatorY(south);
  const myRadNorth = latToMercatorY(north);

  const total = width * height;
  const lats = new Float32Array(total);
  const lngs = new Float32Array(total);

  for (let y = 0; y < height; y++) {
    const ty = height > 1 ? y / (height - 1) : 0.5;
    const lat = Number(mercatorYToLat(myRadSouth + ty * (myRadNorth - myRadSouth)).toFixed(5));
    for (let x = 0; x < width; x++) {
      const tx = width > 1 ? x / (width - 1) : 0.5;
      const lng = Number((west + tx * (east - west)).toFixed(5));
      const idx = y * width + x;
      lats[idx] = lat;
      lngs[idx] = lng;
    }
  }

  const snapStepDeg = Number((stepM * 360).toFixed(5));
  const ix = Math.round(mx0 / blockStrideM);
  const iy = Math.round(myNorth / blockStrideM);
  const key = `${tier.tierId}:${width}x${height}:${ix},${iy}`;

  return {
    zoomBand: tier.zoomBand,
    zoom: viewport.zoom,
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
 * Checks whether the current viewport lies comfortably inside the inner core
 * of an already-loaded World-Locked grid (so small pans & window resizes
 * trigger zero duplicate API calls and zero thermal shifts).
 */
export function isViewportInsideGridCore(
  vp: ViewportBoundsInput,
  grid: SnappedGridSpec,
  marginFraction = 0.14
): boolean {
  if (grid.zoomBand === 'global') {
    return vp.zoom <= 3.5;
  }
  const [gWest, gSouth, gEast, gNorth] = grid.bounds;
  const lonSpan = gEast - gWest;
  const padLon = lonSpan * marginFraction;

  const myNorth = toMercNormY(gNorth);
  const mySouth = toMercNormY(gSouth);
  const mySpan = mySouth - myNorth;
  const padMy = mySpan * marginFraction;

  const vpMyNorth = toMercNormY(Math.min(MAX_LAT_NORM, vp.north));
  const vpMySouth = toMercNormY(Math.max(-MAX_LAT_NORM, vp.south));

  // If viewport spans wider than the grid core, we need a new tier/grid
  if (vp.west < gWest + padLon || vp.east > gEast - padLon) return false;
  if (vpMyNorth < myNorth + padMy || vpMySouth > mySouth - padMy) return false;
  return true;
}

/**
 * Builds a lightweight 3x3 (9-point) uniform Mercator Y subgrid for querying
 * Open-Meteo's 51-member ECMWF ensemble spread or CMIP6 HighResMIP climate deltas.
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
      lngs[idx] = Math.max(-179.9, Math.min(179.9, lng));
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
