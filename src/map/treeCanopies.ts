import type { TreeCanopies } from './BasemapAdapter';

/**
 * Which tree crowns to draw at which zoom. Pure data, no map or WebGL.
 *
 * Crowns are drawn at their real size, but never smaller than a few pixels, so when zoomed out only
 * some of them fit. Colour on this map means heat, so crowns must leave most of the ground open:
 * a crown is only shown once there is room for it next to the more important ones already there.
 */

/** Trees are not drawn below this zoom; the outline alone marks the place. */
export const TREES_FROM_ZOOM = 12.3;
/** Zoom at which trees have fully faded in. */
export const TREES_FULL_ZOOM = 12.9;

/** [zoom, smallest crown radius in px, largest share of the ground covered where trees are dense] */
const LEVELS: ReadonlyArray<readonly [number, number, number]> = [
  [12.5, 2.0, 0.1],
  [13, 2.2, 0.13],
  [13.5, 2.4, 0.17],
  [14, 2.6, 0.22],
  [14.5, 2.7, 0.27],
  [15, 2.8, 0.31],
  [15.5, 2.9, 0.34],
  [16, 3.0, 0.36],
  [17, 3.2, 0.36],
  [18, 3.4, 0.36],
];
const NEVER = 99;

const EARTH_M = 40_075_016.686;

export function minCrownPx(zoom: number): number {
  if (zoom <= LEVELS[0]![0]) return LEVELS[0]![1];
  for (let i = 1; i < LEVELS.length; i++) {
    const [z1, p1] = LEVELS[i]!;
    const [z0, p0] = LEVELS[i - 1]!;
    if (zoom <= z1) return p0 + ((p1 - p0) * (zoom - z0)) / (z1 - z0);
  }
  return LEVELS[LEVELS.length - 1]![1];
}

/** Drawn radius: real size close up, easing into the smallest visible size when zoomed out. */
export function drawnRadius(real: number, smallest: number): number {
  return Math.sqrt(real * real + smallest * smallest);
}

/** Smooth, repeatable 0..1 variation over about 80 m, so trees gather in loose groups. */
function patchiness(x: number, y: number): number {
  const at = (i: number, j: number) => {
    let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const u = x / 80;
  const v = y / 80;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const f = u - i;
  const g = v - j;
  const s = f * f * (3 - 2 * f);
  const t = g * g * (3 - 2 * g);
  return (
    (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t
  );
}

/**
 * Zoom at which each crown appears. `x`, `y` and `radius` are in metres, most important tree first.
 * Once shown, a crown stays shown at every higher zoom.
 */
export function revealZooms(x: Float64Array, y: Float64Array, radius: Float32Array, lat: number): Float32Array {
  const n = x.length;
  const reveal = new Float32Array(n).fill(NEVER);
  const drawn = new Float64Array(n);
  const patch = new Float64Array(n);
  let widest = 0;
  for (let i = 0; i < n; i++) {
    patch[i] = patchiness(x[i]!, y[i]!);
    widest = Math.max(widest, radius[i]!);
  }
  for (const [zoom, smallestPx, share] of LEVELS) {
    const mpp = (EARTH_M * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
    const smallest = smallestPx * mpp;
    // Discs dropped at random until none fit cover 2.19 (r / spacing)^2 of the ground
    const spacing = Math.sqrt(2.19 / share);
    const size = drawnRadius(widest, smallest) * spacing * 1.3;
    const grid = new Map<number, number[]>();
    const key = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768);
    const place = (i: number) => {
      const k = key(Math.floor(x[i]! / size), Math.floor(y[i]! / size));
      const cell = grid.get(k);
      if (cell) cell.push(i);
      else grid.set(k, [i]);
    };
    for (let i = 0; i < n; i++) {
      drawn[i] = drawnRadius(radius[i]!, smallest);
      if (reveal[i]! < zoom) place(i);
    }
    for (let i = 0; i < n; i++) {
      if (reveal[i]! < zoom) continue;
      const cx = Math.floor(x[i]! / size);
      const cy = Math.floor(y[i]! / size);
      // Closer together inside a group, further apart between groups
      const loose = spacing * (0.42 + 1.0 * patch[i]!);
      let fits = true;
      for (let a = cx - 1; a <= cx + 1 && fits; a++) {
        for (let b = cy - 1; b <= cy + 1 && fits; b++) {
          for (const j of grid.get(key(a, b)) ?? []) {
            const gap = (loose * (drawn[i]! + drawn[j]!)) / 2;
            if ((x[i]! - x[j]!) ** 2 + (y[i]! - y[j]!) ** 2 < gap * gap) {
              fits = false;
              break;
            }
          }
        }
      }
      if (fits) {
        reveal[i] = zoom;
        place(i);
      }
    }
  }
  return reveal;
}

/** Place in the deep-to-fresh ombre: 0 = deep (tall trees), 1 = fresh (shrubs and low trees). */
export function crownTone(heightM: number): number {
  return Math.max(0, Math.min(1, 1 - (heightM - 2) / 16));
}

/** Crown shapes; the numbers are the ones the shaders use. */
export const CROWN = { round: 0, broad: 1, tall: 2, clump: 3, palm: 4 } as const;
export type CrownShape = (typeof CROWN)[keyof typeof CROWN];

/**
 * A plausible shape for a tree of this size. The data holds height and crown width, not species, so
 * this gives variety that fits the proportions; it does not say what grows there.
 */
export function crownShape(heightM: number, radiusM: number, random: number): CrownShape {
  if (heightM < 5) return random < 0.7 ? CROWN.clump : CROWN.round;
  const slender = heightM / (2 * radiusM);
  if (slender > 1) return random < 0.45 ? CROWN.palm : random < 0.85 ? CROWN.tall : CROWN.round;
  if (slender < 0.7) return random < 0.55 ? CROWN.broad : random < 0.8 ? CROWN.clump : CROWN.round;
  if (random < 0.14) return CROWN.palm;
  if (random < 0.36) return CROWN.tall;
  if (random < 0.58) return CROWN.broad;
  return random < 0.8 ? CROWN.clump : CROWN.round;
}

/** Trees of one square of ground, ready to become one draw call. */
export interface TreeCell {
  /** Outer edges including the crowns, as Mercator 0..1 */
  west: number;
  north: number;
  east: number;
  south: number;
  /** Indices into the full set, most important first */
  trees: number[];
}

export const TREE_FLOATS = 8;
const CELL = 1 / 2 ** 16; // about 600 m

const mercX = (lng: number) => (lng + 180) / 360;
const mercY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;

export function treeCells(trees: TreeCanopies): TreeCell[] {
  const cells = new Map<string, TreeCell>();
  const margin = 40 / EARTH_M;
  for (let i = 0; i < trees.count; i++) {
    const cx = Math.floor(mercX(trees.lng[i]!) / CELL);
    const cy = Math.floor(mercY(trees.lat[i]!) / CELL);
    const id = `${cx}/${cy}`;
    let cell = cells.get(id);
    if (!cell) {
      cell = {
        west: cx * CELL - margin,
        north: cy * CELL - margin,
        east: (cx + 1) * CELL + margin,
        south: (cy + 1) * CELL + margin,
        trees: [],
      };
      cells.set(id, cell);
    }
    cell.trees.push(i);
  }
  return [...cells.values()];
}

/**
 * Per-crown numbers for the renderer, tallest last so tall trees lie over low ones:
 * offset from the cell's west and north edge in metres of Mercator, radius in the same metres,
 * tone, zoom it appears at, a random number, height in the same metres, and crown shape.
 */
export function packTreeCell(trees: TreeCanopies, cell: TreeCell): Float32Array {
  const n = cell.trees.length;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const radius = new Float32Array(n);
  const lat = n > 0 ? trees.lat[cell.trees[0]!]! : 0;
  const toGround = Math.cos((lat * Math.PI) / 180);
  cell.trees.forEach((t, i) => {
    x[i] = (mercX(trees.lng[t]!) - cell.west) * EARTH_M * toGround;
    y[i] = (mercY(trees.lat[t]!) - cell.north) * EARTH_M * toGround;
    radius[i] = trees.crownRadiusM[t]!;
  });
  const reveal = revealZooms(x, y, radius, lat);
  const order = Array.from({ length: n }, (_, i) => i)
    .filter((i) => reveal[i]! < NEVER)
    .sort((a, b) => trees.heightM[cell.trees[a]!]! - trees.heightM[cell.trees[b]!]!);
  const out = new Float32Array(order.length * TREE_FLOATS);
  order.forEach((i, k) => {
    const random = Math.abs(Math.sin(x[i]! * 12.9898 + y[i]! * 78.233) * 43758.5453) % 1;
    const height = trees.heightM[cell.trees[i]!]!;
    out.set(
      [
        x[i]! / toGround,
        y[i]! / toGround,
        radius[i]! / toGround,
        crownTone(height),
        reveal[i]!,
        random,
        height / toGround,
        crownShape(height, radius[i]!, (random * 7919) % 1),
      ],
      k * TREE_FLOATS
    );
  });
  return out;
}

export interface PreparedCell extends TreeCell {
  packed: Float32Array | null;
}

const prepared = new WeakMap<TreeCanopies, PreparedCell[]>();

/** The cells of a tree set, shared by the flat and the 3D layer so each is worked out once. */
export function preparedCells(trees: TreeCanopies): PreparedCell[] {
  let cells = prepared.get(trees);
  if (!cells) {
    cells = treeCells(trees).map((c) => ({ ...c, packed: null }));
    prepared.set(trees, cells);
  }
  return cells;
}

export const MERCATOR_M = EARTH_M;
