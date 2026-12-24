import { describe, expect, it } from 'vitest';
import {
  decodeLand,
  decodeSurfaceHeat,
  findCityName,
  type MetroManilaManifest,
} from '../../src/data/metroManila';
import type { CityBoundaryCollection } from '../../src/map/BasemapAdapter';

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
