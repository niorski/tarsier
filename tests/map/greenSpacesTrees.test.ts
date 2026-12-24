import { describe, expect, it } from 'vitest';
import type { TreeCanopies } from '../../src/map/BasemapAdapter';
import {
  CROWN,
  crownShape,
  crownTone,
  drawnRadius,
  minCrownPx,
  packTreeCell,
  revealZooms,
  treeCells,
  TREE_FLOATS,
  TREES_FROM_ZOOM,
} from '../../src/map/treeCanopies';
import { cellMatrix, solidShare, TREE_OPACITY } from '../../src/map/treeCanopyLayer';
import { treeMesh } from '../../src/map/treeSolidLayer';

const LAT = 14.7;
const mpp = (zoom: number) => (40_075_016.686 * Math.cos((LAT * Math.PI) / 180)) / (512 * 2 ** zoom);

function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** A closed forest: far more crowns than ground, largest first. */
function forest(sideM: number, count: number) {
  const r = random(7);
  const radius = Float32Array.from({ length: count }, () => 1.5 + 6 * r() ** 2).sort().reverse();
  return {
    x: Float64Array.from({ length: count }, () => r() * sideM),
    y: Float64Array.from({ length: count }, () => r() * sideM),
    radius,
  };
}

/** Share of the ground under drawn crowns, measured on a fine raster away from the edges. */
function covered(f: ReturnType<typeof forest>, reveal: Float32Array, zoom: number, sideM: number): number {
  const step = 1;
  const n = Math.floor(sideM / step);
  const raster = new Uint8Array(n * n);
  for (let i = 0; i < f.x.length; i++) {
    if (reveal[i]! > zoom) continue;
    const r = drawnRadius(f.radius[i]!, minCrownPx(zoom) * mpp(zoom)) / step;
    const cx = f.x[i]! / step;
    const cy = f.y[i]! / step;
    for (let a = Math.max(0, Math.ceil(cx - r)); a <= Math.min(n - 1, cx + r); a++) {
      for (let b = Math.max(0, Math.ceil(cy - r)); b <= Math.min(n - 1, cy + r); b++) {
        if ((a - cx) ** 2 + (b - cy) ** 2 <= r * r) raster[a * n + b] = 1;
      }
    }
  }
  return raster.reduce((sum, v) => sum + v, 0) / raster.length;
}

describe('trees in green spaces', () => {
  const side = 1200;
  const f = forest(side, 30_000);
  const reveal = revealZooms(f.x, f.y, f.radius, LAT);

  it('leaves at least 60 percent of the heat visible even in a closed forest', () => {
    for (const zoom of [12.5, 13, 13.5, 14, 14.5, 15, 15.5, 16, 16.5, 17, 18, 19]) {
      expect(covered(f, reveal, zoom, side), `zoom ${zoom}`).toBeLessThan(0.4);
    }
    // ... while still reading as forest close up
    expect(covered(f, reveal, 16, side)).toBeGreaterThan(0.25);
  });

  it('adds trees while zooming in, starting with the largest', () => {
    const shown = (zoom: number) => Array.from(reveal).filter((z) => z <= zoom).length;
    expect(shown(13)).toBeGreaterThan(0);
    for (const [a, b] of [[13, 14], [14, 15], [15, 16]] as const) expect(shown(b)).toBeGreaterThan(shown(a));
    expect(reveal[0]).toBeLessThan(13);
    expect(Math.min(...reveal)).toBeGreaterThan(TREES_FROM_ZOOM);
  });

  it('shows every tree of an open lawn close up', () => {
    const r = random(3);
    const x = Float64Array.from({ length: 40 }, (_, i) => (i % 8) * 40 + r() * 5);
    const y = Float64Array.from({ length: 40 }, (_, i) => Math.floor(i / 8) * 40 + r() * 5);
    expect(Math.max(...revealZooms(x, y, new Float32Array(40).fill(4), LAT))).toBeLessThanOrEqual(16);
  });

  it('draws crowns at their real size close up', () => {
    expect(drawnRadius(5 / mpp(19), minCrownPx(19))).toBeCloseTo(5 / mpp(19), 0);
    expect(drawnRadius(5 / mpp(13), minCrownPx(13))).toBeGreaterThan(2);
  });

  it('makes tall trees deep green and shrubs fresh green', () => {
    expect(crownTone(20)).toBe(0);
    expect(crownTone(2)).toBe(1);
    expect(crownTone(6)).toBeGreaterThan(crownTone(12));
  });

  it('mixes all five shapes, with none taking over, and keeps shrubs low', () => {
    const r = random(11);
    const seen = new Map<number, number>();
    const n = 5000;
    // Sizes as they are in the data: 3 to 24 m tall, crowns 4 to 11 m in radius
    for (let i = 0; i < n; i++) {
      const shape = crownShape(3 + 21 * r(), 4 + 7 * r() ** 2, r());
      seen.set(shape, (seen.get(shape) ?? 0) + 1);
    }
    expect([...seen.keys()].sort()).toEqual(Object.values(CROWN).sort());
    for (const count of seen.values()) expect(count / n).toBeLessThan(0.4);
    for (let i = 0; i < 100; i++) {
      expect([CROWN.clump, CROWN.round]).toContain(crownShape(4, 4, r()));
      expect(crownShape(20, 4, r())).not.toBe(CROWN.broad);
    }
  });

  it('is see-through, and stands up where the 3D buildings begin', () => {
    expect(TREE_OPACITY).toBeCloseTo(0.7);
    expect([13, 14, 14.25, 14.5, 18].map(solidShare)).toEqual([0, 0, 0.5, 1, 1]);
  });

  it('has a closed 3D shape whose triangles all point at real corners', () => {
    const { points, triangles } = treeMesh();
    expect(triangles.length % 3).toBe(0);
    expect(Math.max(...triangles)).toBeLessThan(points.length / 4);
  });

  const trees: TreeCanopies = {
    count: 3,
    lng: Float64Array.from([121.0751, 121.0752, 121.2]),
    lat: Float64Array.from([14.7101, 14.7102, 14.5]),
    crownRadiusM: Float32Array.from([6, 3, 4]),
    heightM: Float32Array.from([18, 4, 9]),
  };

  it('groups trees by square of ground and packs the tallest last, the same way every time', () => {
    const cells = treeCells(trees);
    expect(cells.map((c) => c.trees)).toEqual([[0, 1], [2]]);
    const packed = packTreeCell(trees, cells[0]!);
    expect(packed).toHaveLength(2 * TREE_FLOATS);
    expect(packed[3]).toBeGreaterThan(packed[TREE_FLOATS + 3]!);
    expect(packTreeCell(trees, cells[0]!)).toEqual(packed);
    // The tallest is drawn last and keeps its height, in the same stretched metres as its radius
    expect(packed[TREE_FLOATS + 6]! / packed[TREE_FLOATS + 2]!).toBeCloseTo(18 / 6, 3);
  });

  it('places crowns to within a few centimetres although GPU numbers are coarse', () => {
    const cell = treeCells(trees)[0]!;
    const packed = packTreeCell(trees, cell);
    // Scale of zoom 20 around a point nearby, as the map would pass it
    const s = 512 * 2 ** 20;
    const at = [(121.075 + 180) / 360, 0.4588];
    const m = [s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1, 0, -at[0]! * s, -at[1]! * s, 0, 1];
    const out = cellMatrix(m, cell.west, cell.north);
    const last = packed.length - TREE_FLOATS; // the tallest tree, number 0
    const px = out[0]! * packed[last]! + out[12]!;
    expect(px).toBeCloseTo(((121.0751 + 180) / 360 - at[0]!) * s, 0);
  });
});
