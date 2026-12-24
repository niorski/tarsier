import { describe, expect, it } from 'vitest';
import {
  decodeLand,
  decodeSurfaceHeat,
  findCityName,
  nameCitiesOfTwins,
  type MetroManilaManifest, decodeTrees } from '../../src/data/metroManila';
import type { CityBoundaryCollection, GreenSpaceCollection } from '../../src/map/BasemapAdapter';

const manifest: MetroManilaManifest = {
  version: 1,
  bounds: [120.9, 14.4, 121.1, 14.7],
  width: 2,
  height: 1,
  land: { file: 'land.binz', sources: [] },
  surfaceHeat: {
    file: 'surface-heat.binz',
    sceneCount: 9,
    firstYear: 2014,
    lastYear: 2021,
    localTime: '10:17',
    sources: [],
  },
  greenSpaces: { file: 'green-spaces.geojson', sources: [] },
  trees: { file: 'trees.binz', sources: [] },
  cities: { file: 'cities.geojson', sources: [] },
};

describe('Metro Manila neighbourhood data', () => {
  it('splits land planes in the documented order and rejects a wrong size', () => {
    const land = decodeLand(manifest, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
    expect([...land.building, ...land.impervious]).toEqual([1, 2, 3, 4]);
    expect([...land.vegetation, ...land.water, ...land.heightM]).toEqual([5, 6, 7, 8, 9, 10]);
    expect(() => decodeLand(manifest, new Uint8Array(9))).toThrow(/expected 10/);
  });

  it('decodes surface heat with 0 as no data', () => {
    const heat = decodeSurfaceHeat({ ...manifest, width: 4 }, new Uint8Array([0, 1, 128, 255]));
    expect(heat.rankPct[0]).toBeNaN();
    expect(heat.rankPct[1]).toBe(0);
    expect(heat.rankPct[2]).toBeCloseTo(50, 4);
    expect(heat.rankPct[3]).toBe(100);
  });

  it('finds the city containing a point, honouring holes', () => {
    const square = (a: number, b: number) => [[a, a], [b, a], [b, b], [a, b], [a, a]];
    const cities: CityBoundaryCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: 'Outer', psgc: '1' },
          geometry: { type: 'Polygon', coordinates: [square(0, 10), square(4, 6)] },
        },
        {
          type: 'Feature',
          properties: { name: 'Inner', psgc: '2' },
          geometry: { type: 'MultiPolygon', coordinates: [[square(4, 6)]] },
        },
      ],
    };
    expect(findCityName(cities, 1, 1)).toBe('Outer');
    expect(findCityName(cities, 5, 5)).toBe('Inner');
    expect(findCityName(cities, 11, 5)).toBeNull();
  });
});

describe('decodeTrees', () => {
  const file = () => {
    const bytes = new Uint8Array(8 + 2 * 12 + 3 * 6);
    const v = new DataView(bytes.buffer);
    bytes.set([0x54, 0x52, 0x45, 0x31]);
    v.setUint16(4, 1, true);
    v.setUint16(6, 2, true);
    [[12100000, 1450000, 2], [12105000, 1460000, 1]].forEach(([west, south, n], p) => {
      v.setInt32(8 + p * 12, west!, true);
      v.setInt32(12 + p * 12, south!, true);
      v.setUint32(16 + p * 12, n!, true);
    });
    [[0, 7, 45, 12], [300, 0, 20, 4], [1, 2, 63, 18]].forEach(([dx, dy, r, h], i) => {
      v.setUint16(32 + i * 6, dx!, true);
      v.setUint16(34 + i * 6, dy!, true);
      bytes.set([r!, h!], 36 + i * 6);
    });
    return bytes;
  };

  it('reads positions, sizes and heights place by place', () => {
    const t = decodeTrees(file());
    expect(t.count).toBe(3);
    expect([...t.lng]).toEqual([121, 121.003, 121.05001]);
    expect([...t.lat]).toEqual([14.50007, 14.5, 14.60002]);
    expect(t.crownRadiusM[2]).toBeCloseTo(6.3, 5);
    expect([...t.heightM]).toEqual([12, 4, 18]);
  });

  it('rejects other files and files cut short', () => {
    expect(() => decodeTrees(new Uint8Array(40))).toThrow(/Not a tree file/);
    expect(() => decodeTrees(file().slice(0, -6))).toThrow(/lists 3 trees but holds 2/);
    expect(() => decodeTrees(file().slice(0, 20))).toThrow();
  });
});

describe('nameCitiesOfTwins', () => {
  it('adds the city only to places that share a name', () => {
    const square = (x: number) => [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]];
    const cities = {
      type: 'FeatureCollection',
      features: ['Taguig', 'Makati'].map((name, i) => ({
        type: 'Feature',
        properties: { name },
        geometry: { type: 'Polygon', coordinates: square(i) },
      })),
    } as unknown as CityBoundaryCollection;
    const spaces = {
      type: 'FeatureCollection',
      features: [['Rose', 0.5], ['Rose', 1.5], ['Lily', 0.2]].map(([name, x]) => ({
        type: 'Feature',
        properties: { id: `${name}${x}`, name, kind: 'park', areaHa: 1, labelPoint: [x, 0.5] },
        geometry: { type: 'Polygon', coordinates: square(Number(x)) },
      })),
    } as unknown as GreenSpaceCollection;
    expect(nameCitiesOfTwins(spaces, cities).features.map((f) => f.properties.city)).toEqual([
      'Taguig',
      'Makati',
      undefined,
    ]);
  });
});
