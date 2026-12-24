import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { MetroManilaManifest } from '../../src/data/metroManila';
import type { GreenSpaceCollection } from '../../src/map/BasemapAdapter';

// Reads the committed trees.binz by the format in pipeline/README.md and checks it against the
// outlines it belongs to.
const DIR = join(__dirname, '../../public/data/metro-manila');
const manifest = JSON.parse(readFileSync(join(DIR, 'manifest.json'), 'utf8')) as MetroManilaManifest & {
  trees: { file: string; sources: string[] };
};
const { features } = JSON.parse(
  readFileSync(join(DIR, manifest.greenSpaces.file), 'utf8')
) as GreenSpaceCollection;
const file = join(DIR, manifest.trees.file);
const bytes = gunzipSync(readFileSync(file));

interface Tree {
  lng: number;
  lat: number;
  radiusM: number;
  heightM: number;
}

function decode() {
  const count = bytes.readUInt16LE(6);
  let offset = 8 + 12 * count;
  const parks: Tree[][] = [];
  for (let p = 0; p < count; p++) {
    const lng0 = bytes.readInt32LE(8 + 12 * p);
    const lat0 = bytes.readInt32LE(12 + 12 * p);
    const n = bytes.readUInt32LE(16 + 12 * p);
    const trees: Tree[] = [];
    for (let i = 0; i < n; i++, offset += 6) {
      trees.push({
        lng: (lng0 + bytes.readUInt16LE(offset)) / 1e5,
        lat: (lat0 + bytes.readUInt16LE(offset + 2)) / 1e5,
        radiusM: bytes.readUInt8(offset + 4) / 10,
        heightM: bytes.readUInt8(offset + 5),
      });
    }
    parks.push(trees);
  }
  return { parks, end: offset };
}

const { parks, end } = decode();

/** Even-odd test over every ring, so holes count as outside */
function inside(rings: number[][][], x: number, y: number): boolean {
  let hit = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i] as [number, number];
      const [xj, yj] = ring[j] as [number, number];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
  }
  return hit;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('tree data file', () => {
  it('follows the format and stays within its budget', () => {
    expect(bytes.subarray(0, 4).toString()).toBe('TRE1');
    expect(bytes.readUInt16LE(4)).toBe(1);
    expect(parks).toHaveLength(features.length);
    expect(end).toBe(bytes.length);
    expect(statSync(file).size).toBeLessThan(200_000);
    const total = parks.reduce((n, p) => n + p.length, 0);
    expect(total).toBeGreaterThan(20_000);
    expect(total).toBeLessThanOrEqual(45_000);
    // The huge forest (the largest place) does not use up the budget
    expect(parks[0]!.length).toBeLessThan(total / 4);
  });

  it('has sensible sizes', () => {
    for (const tree of parks.flat()) {
      expect(tree.radiusM).toBeGreaterThanOrEqual(2);
      expect(tree.radiusM).toBeLessThanOrEqual(12);
      expect(tree.heightM).toBeGreaterThanOrEqual(3);
      expect(tree.heightM).toBeLessThanOrEqual(60);
    }
  });

  it('puts every tree inside its own green space', () => {
    const outside: string[] = [];
    features.forEach((f, p) => {
      const g = f.geometry;
      const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
      for (const t of parks[p]!) {
        if (!polygons.some((rings) => inside(rings, t.lng, t.lat))) outside.push(f.properties.name);
      }
    });
    expect(outside).toEqual([]);
  });

  it('lists the most prominent trees first', () => {
    const size = (t: Tree) => t.radiusM * t.heightM;
    for (const trees of parks.filter((p) => p.length >= 40)) {
      const quarter = Math.floor(trees.length / 4);
      expect(mean(trees.slice(0, quarter).map(size))).toBeGreaterThan(mean(trees.slice(-quarter).map(size)));
    }
  });

  it('gives each green space its canopy share', () => {
    for (const f of features) {
      const pct = (f.properties as { canopyPct?: number }).canopyPct;
      expect(pct).toBeGreaterThanOrEqual(0);
      expect(pct).toBeLessThanOrEqual(100);
    }
  });
});
