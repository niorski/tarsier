import type { CityBoundaryCollection, GreenSpaceCollection, TreeCanopies } from '../map/BasemapAdapter';
import type { FineGridSpec, FineLandGrid, SurfaceHeatGrid } from '../thermal/fineTypes';

/** Describes the files in public/data/metro-manila/, written by pipeline/. */
export interface MetroManilaManifest extends FineGridSpec {
  version: 1;
  land: {
    /** Gzipped bytes: five uint8 planes in LAND_PLANES order, each width × height */
    file: string;
    sources: string[];
  };
  surfaceHeat: {
    /** Gzipped bytes: one uint8 plane; 0 = no data, else rank % = (value - 1) * 100 / 254 */
    file: string;
    sceneCount: number;
    firstYear: number;
    lastYear: number;
    /** Local time of the satellite pass, e.g. "10:17" */
    localTime: string;
    sources: string[];
  };
  cities: { file: string; sources: string[] };
  greenSpaces: { file: string; sources: string[] };
  /** Gzipped bytes, see decodeTrees */
  trees: { file: string; sources: string[] };
}

export type SurfaceHeatInfo = Pick<
  MetroManilaManifest['surfaceHeat'],
  'sceneCount' | 'firstYear' | 'lastYear' | 'localTime'
>;

export const LAND_PLANES = ['building', 'impervious', 'vegetation', 'water', 'heightM'] as const;

export interface MetroManilaData {
  manifest: MetroManilaManifest;
  land: FineLandGrid;
  surfaceHeat: SurfaceHeatGrid;
  cities: CityBoundaryCollection;
  /** null when the file could not load: the heat map works without it */
  greenSpaces: GreenSpaceCollection | null;
}

/** Outer edge of the area the neighbourhood data covers; the manifest must stay inside it. */
export const METRO_MANILA_BOUNDS: [number, number, number, number] = [120.88, 14.33, 121.16, 14.8];

export function touchesMetroManila(west: number, south: number, east: number, north: number): boolean {
  const [w, s, e, n] = METRO_MANILA_BOUNDS;
  return west < e && east > w && south < n && north > s;
}

/**
 * Tree crowns inside the green spaces: "TRE1", uint16 version and place count, then per place
 * int32 west and south corner (1e-5 degrees) and uint32 tree count, then six bytes per tree in the
 * same order: uint16 east and north offset (1e-5 degrees), crown radius (0.1 m) and height (m).
 * Each place lists its most prominent trees first.
 */
export function decodeTrees(bytes: Uint8Array): TreeCanopies {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 8 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'TRE1' || view.getUint16(4, true) !== 1) {
    throw new Error('Not a tree file this version can read');
  }
  const places = view.getUint16(6, true);
  const bodyStart = 8 + places * 12;
  const count = (bytes.length - bodyStart) / 6;
  let listed = 0;
  for (let p = 0; p < places && bodyStart <= bytes.length; p++) listed += view.getUint32(16 + p * 12, true);
  if (listed !== count) throw new Error(`Tree file lists ${listed} trees but holds ${count}`);
  const trees: TreeCanopies = {
    count,
    lng: new Float64Array(count),
    lat: new Float64Array(count),
    crownRadiusM: new Float32Array(count),
    heightM: new Float32Array(count),
  };
  let i = 0;
  for (let p = 0; p < places; p++) {
    const west = view.getInt32(8 + p * 12, true);
    const south = view.getInt32(12 + p * 12, true);
    const end = i + view.getUint32(16 + p * 12, true);
    for (; i < end; i++) {
      const at = bodyStart + i * 6;
      trees.lng[i] = (west + view.getUint16(at, true)) / 1e5;
      trees.lat[i] = (south + view.getUint16(at + 2, true)) / 1e5;
      trees.crownRadiusM[i] = bytes[at + 4]! / 10;
      trees.heightM[i] = bytes[at + 5]!;
    }
  }
  return trees;
}

export function decodeLand(manifest: MetroManilaManifest, bytes: Uint8Array): FineLandGrid {
  const { bounds, width, height } = manifest;
  const n = width * height;
  if (bytes.length !== n * LAND_PLANES.length) {
    throw new Error(`Land grid has ${bytes.length} bytes, expected ${n * LAND_PLANES.length}`);
  }
  const plane = (i: number) => bytes.slice(i * n, (i + 1) * n);
  return {
    bounds,
    width,
    height,
    building: plane(0),
    impervious: plane(1),
    vegetation: plane(2),
    water: plane(3),
    heightM: plane(4),
  };
}

export function decodeSurfaceHeat(manifest: MetroManilaManifest, bytes: Uint8Array): SurfaceHeatGrid {
  const { bounds, width, height } = manifest;
  if (bytes.length !== width * height) {
    throw new Error(`Surface heat grid has ${bytes.length} bytes, expected ${width * height}`);
  }
  const rankPct = new Float32Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    rankPct[i] = bytes[i] === 0 ? NaN : ((bytes[i]! - 1) * 100) / 254;
  }
  return { bounds, width, height, rankPct };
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

export function findCityName(
  cities: CityBoundaryCollection,
  lng: number,
  lat: number
): string | null {
  for (const f of cities.features) {
    const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const [outer, ...holes] of polygons) {
      if (outer && inRing(outer, lng, lat) && !holes.some((h) => inRing(h, lng, lat))) {
        return f.properties.name;
      }
    }
  }
  return null;
}

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

/** Files are named .binz so servers do not add their own gzip handling. */
async function fetchGzipped(url: string): Promise<Uint8Array> {
  const res = await fetchOk(url);
  const raw = new Uint8Array(await res.arrayBuffer());
  if (raw[0] !== 0x1f || raw[1] !== 0x8b) return raw; // already decompressed on the way
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** null when it cannot load, or when the browser still holds a manifest from before green spaces */
async function loadGreenSpaces(
  manifest: Partial<MetroManilaManifest>,
  baseUrl: string
): Promise<GreenSpaceCollection | null> {
  if (!manifest.greenSpaces) return null;
  try {
    return (await (await fetchOk(baseUrl + manifest.greenSpaces.file)).json()) as GreenSpaceCollection;
  } catch {
    return null;
  }
}

/** Places that share their name with another one get their city, so lists can tell them apart. */
export function nameCitiesOfTwins(
  greenSpaces: GreenSpaceCollection,
  cities: CityBoundaryCollection
): GreenSpaceCollection {
  const count = new Map<string, number>();
  for (const { properties: p } of greenSpaces.features) count.set(p.name, (count.get(p.name) ?? 0) + 1);
  return {
    ...greenSpaces,
    features: greenSpaces.features.map((f) => {
      const city = count.get(f.properties.name)! > 1 ? findCityName(cities, ...f.properties.labelPoint) : null;
      return city ? { ...f, properties: { ...f.properties, city } } : f;
    }),
  };
}

let pending: Promise<MetroManilaData> | null = null;

/** Loads the neighbourhood data once; a failed load can be retried by calling again. */
export function loadMetroManila(
  baseUrl = `${import.meta.env.BASE_URL}data/metro-manila/`
): Promise<MetroManilaData> {
  pending ??= (async () => {
    const manifest = (await (await fetchOk(`${baseUrl}manifest.json`)).json()) as MetroManilaManifest;
    const [land, heat, cities, greenSpaces] = await Promise.all([
      fetchGzipped(baseUrl + manifest.land.file),
      fetchGzipped(baseUrl + manifest.surfaceHeat.file),
      fetchOk(baseUrl + manifest.cities.file).then((r) => r.json() as Promise<CityBoundaryCollection>),
      loadGreenSpaces(manifest, baseUrl),
    ]);
    return {
      manifest,
      land: decodeLand(manifest, land),
      surfaceHeat: decodeSurfaceHeat(manifest, heat),
      cities,
      greenSpaces: greenSpaces && nameCitiesOfTwins(greenSpaces, cities),
    };
  })().catch((err: unknown) => {
    pending = null;
    throw err;
  });
  return pending;
}

/** Loaded on its own, so the map never waits for the trees. null when the file could not load. */
export async function loadTrees(
  manifest: MetroManilaManifest,
  baseUrl = `${import.meta.env.BASE_URL}data/metro-manila/`
): Promise<TreeCanopies | null> {
  try {
    return decodeTrees(await fetchGzipped(baseUrl + manifest.trees.file));
  } catch {
    return null;
  }
}
