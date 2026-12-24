import { describe, expect, it } from 'vitest';
import { featureBox, greenSpaceCamera, greenSpacesInView, viewBounds } from '../../src/components/greenSpacesView';
import type { GreenSpaceFeature } from '../../src/map/BasemapAdapter';

function space(id: string, ...rings: number[][][]): GreenSpaceFeature {
  return {
    type: 'Feature',
    properties: { id, name: id, kind: 'park', areaHa: 1, labelPoint: [0, 0] },
    geometry: { type: 'Polygon', coordinates: rings },
  };
}
const square = (w: number, s: number, e: number, n: number) => [
  [w, s],
  [e, s],
  [e, n],
  [w, n],
  [w, s],
];

const view = { west: 121, south: 14.5, east: 121.1, north: 14.6 };
const ids = (features: GreenSpaceFeature[]) => greenSpacesInView(features, view).map((f) => f.properties.id);

describe('green spaces in view', () => {
  it('keeps those with any part on screen, in the given order', () => {
    const inside = space('inside', square(121.02, 14.52, 121.03, 14.53));
    const edge = space('edge', square(121.09, 14.59, 121.2, 14.7));
    const around = space('around', square(120.9, 14.4, 121.2, 14.7));
    const across = space('across', square(120.9, 14.54, 121.2, 14.55));
    const away = space('away', square(121.2, 14.52, 121.3, 14.53));
    expect(ids([around, away, edge, across, inside])).toEqual(['around', 'edge', 'across', 'inside']);
  });

  it('looks at the shape, not only its box', () => {
    // An L whose box covers the view while the shape stays outside it
    const bent = space('bent', [
      [120.9, 14.4],
      [121.2, 14.4],
      [121.2, 14.45],
      [120.95, 14.45],
      [120.95, 14.7],
      [120.9, 14.7],
      [120.9, 14.4],
    ]);
    const holed = space('holed', square(120.9, 14.4, 121.2, 14.7), square(120.99, 14.49, 121.11, 14.61));
    expect(ids([bent, holed])).toEqual([]);
  });

  it('works out the view from centre and zoom', () => {
    const b = viewBounds([121, 14.6], 11, 390, 844);
    expect((b.west + b.east) / 2).toBeCloseTo(121, 6);
    expect(b.east - b.west).toBeCloseTo((390 / (512 * 2 ** 11)) * 360, 6);
    expect(b.north).toBeGreaterThan(14.6);
    expect(b.south).toBeLessThan(14.6);
  });

  it('chooses a camera that shows the whole space, within sensible zooms', () => {
    for (const [w, h] of [[390, 844], [1280, 800]] as const) {
      const park = space('park', square(121.03, 14.55, 121.05, 14.6));
      const camera = greenSpaceCamera(park, w, h);
      const shown = viewBounds(camera.center, camera.zoom, w, h);
      const box = featureBox(park);
      expect(shown.west).toBeLessThan(box.west);
      expect(shown.east).toBeGreaterThan(box.east);
      expect(shown.south).toBeLessThan(box.south);
      expect(shown.north).toBeGreaterThan(box.north);
    }
    expect(greenSpaceCamera(space('dot', square(121, 14.6, 121.00001, 14.60001)), 390, 844).zoom).toBe(17);
    expect(greenSpaceCamera(space('huge', square(120, 14, 122, 16)), 390, 844).zoom).toBe(11);
  });
});
