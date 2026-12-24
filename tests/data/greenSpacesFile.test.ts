import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { METRO_MANILA_BOUNDS, type MetroManilaManifest } from '../../src/data/metroManila';
import type { GreenSpaceCollection, GreenSpaceKind } from '../../src/map/BasemapAdapter';

// Checks the committed green space file exactly as the app reads it.
const DIR = join(__dirname, '../../public/data/metro-manila');
const manifest = JSON.parse(readFileSync(join(DIR, 'manifest.json'), 'utf8')) as MetroManilaManifest;
const file = join(DIR, manifest.greenSpaces.file);
const { features } = JSON.parse(readFileSync(file, 'utf8')) as GreenSpaceCollection;

const KINDS: GreenSpaceKind[] = ['park', 'garden', 'woodland', 'golf_course', 'memorial_park', 'campus'];

const polygonsOf = (g: GreenSpaceCollection['features'][number]['geometry']) =>
  g.type === 'Polygon' ? [g.coordinates] : g.coordinates;

/** Even-odd test over every ring, so holes count as outside */
function contains(rings: number[][][], [x, y]: [number, number]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i] as [number, number];
      const [xj, yj] = ring[j] as [number, number];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

describe('green space data file', () => {
  it('stays small', () => {
    expect(statSync(file).size).toBeLessThan(350 * 1024);
  });

  it('names every place once', () => {
    expect(features.length).toBeGreaterThan(100);
    for (const f of features) expect(f.properties.name.trim()).not.toBe('');
    expect(new Set(features.map((f) => f.properties.id)).size).toBe(features.length);
    const names = features.map((f) => f.properties.name);
    for (const name of ['Rizal Park', 'Quezon Memorial Circle', 'Ayala Triangle Gardens']) {
      expect(names).toContain(name);
    }
  });

  it('uses known kinds and lists the largest first', () => {
    let previous = Infinity;
    for (const f of features) {
      expect(KINDS).toContain(f.properties.kind);
      expect(f.properties.areaHa).toBeGreaterThanOrEqual(0.4);
      expect(f.properties.areaHa).toBeLessThanOrEqual(previous);
      previous = f.properties.areaHa;
    }
  });

  it('has closed rings inside Metro Manila', () => {
    const [w, s, e, n] = METRO_MANILA_BOUNDS;
    for (const f of features) {
      for (const ring of polygonsOf(f.geometry).flat()) {
        expect(ring.length).toBeGreaterThanOrEqual(4);
        expect(ring[0]).toEqual(ring[ring.length - 1]);
        for (const [lng, lat] of ring as [number, number][]) {
          expect(lng).toBeGreaterThanOrEqual(w);
          expect(lng).toBeLessThanOrEqual(e);
          expect(lat).toBeGreaterThanOrEqual(s);
          expect(lat).toBeLessThanOrEqual(n);
        }
      }
    }
  });

  it('puts each label inside its own shape', () => {
    for (const f of features) {
      const inside = polygonsOf(f.geometry).some((rings) => contains(rings, f.properties.labelPoint));
      expect(inside, f.properties.name).toBe(true);
    }
  });
});
