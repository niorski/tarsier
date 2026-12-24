import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GreenSpaceCollection, GreenSpaceFeature } from '../../src/map/BasemapAdapter';
import {
  buildGreenSpaceLayers,
  buildGreenSpaceMapData,
  greenSpaceRings,
  nameZoom,
  outlineWeights,
  outlineZoom,
  pickLabelFont,
  withoutNames,
} from '../../src/map/greenSpaceLayers';

const M_LAT = 1 / 111_320;
const LAT = 14.6;
const M_LNG = M_LAT / Math.cos((LAT * Math.PI) / 180);

/** A w x h metre rectangle whose south-west corner is x, y metres from a fixed point. */
function box(x: number, y: number, w: number, h: number): number[][] {
  const at = (dx: number, dy: number) => [121 + (x + dx) * M_LNG, LAT + (y + dy) * M_LAT];
  return [at(0, 0), at(w, 0), at(w, h), at(0, h), at(0, 0)];
}

function place(
  id: string,
  rings: number[][][],
  areaHa: number,
  kind: GreenSpaceFeature['properties']['kind'] = 'park'
): GreenSpaceFeature {
  const r = rings[0]!;
  const labelPoint: [number, number] = [(r[0]![0]! + r[2]![0]!) / 2, (r[0]![1]! + r[2]![1]!) / 2];
  return {
    type: 'Feature',
    properties: { id, name: `Park ${id}`, kind, areaHa, labelPoint },
    geometry: { type: 'Polygon', coordinates: rings },
  };
}
const collection = (...features: GreenSpaceFeature[]): GreenSpaceCollection => ({
  type: 'FeatureCollection',
  features,
});

describe('green space layers', () => {
  const layers = buildGreenSpaceLayers({ theme: 'light', visible: true, font: ['Noto Sans Bold'] });

  it('never fills a green space: only lines and names', () => {
    for (const layer of layers) {
      expect(['line', 'symbol']).toContain(layer.type);
      expect(JSON.stringify(layer)).not.toMatch(/fill|pattern/);
    }
  });

  it('starts hidden when the Options toggle is off', () => {
    for (const layer of buildGreenSpaceLayers({ theme: 'light', visible: false, font: ['X'] })) {
      expect(layer.layout?.visibility).toBe('none');
    }
  });

  it('uses dark names on light maps and pale names on dark ones', () => {
    const colour = (theme: 'light' | 'dark' | 'satellite') =>
      buildGreenSpaceLayers({ theme, visible: true, font: ['X'] }).at(-1)!.paint as Record<string, unknown>;
    expect(colour('dark')['text-color']).toBe(colour('satellite')['text-color']);
    expect(colour('dark')['text-color']).not.toBe(colour('light')['text-color']);
  });
});

describe('green space map data', () => {
  it('draws one line per boundary, lighter and later around gaps inside a place', () => {
    const outer = box(0, 0, 900, 900);
    const hole = box(300, 300, 200, 200);
    const { features } = buildGreenSpaceMapData(collection(place('a', [outer, hole], 77))).outlines;
    expect(features.map((f) => f.properties)).toEqual([
      { id: 'a', from: 10, weight: 1 },
      { id: 'a', from: 14, weight: 0.6 },
    ]);
    expect(features[0]!.geometry.coordinates).toEqual(outer);
  });

  it('thins the line of campuses and of gardens inside a park', () => {
    const weights = outlineWeights([
      place('campus', [box(0, 0, 3000, 3000)], 900, 'campus'),
      place('oval', [box(100, 100, 400, 400)], 16),
      place('park', [box(5000, 0, 800, 800)], 64),
      place('garden', [box(5100, 100, 100, 100)], 1, 'garden'),
    ]);
    expect(weights.get('park')).toBe(1);
    expect(weights.get('oval')).toBe(1);
    expect(weights.get('campus')).toBeLessThan(1);
    expect(weights.get('garden')).toBeLessThan(1);
  });

  it('shows big places first, and thin strips later than their area suggests', () => {
    expect(outlineZoom(2400, 900, LAT)).toBeLessThan(outlineZoom(30, 250, LAT));
    expect(outlineZoom(30, 250, LAT)).toBeLessThan(outlineZoom(0.5, 35, LAT));
    expect(outlineZoom(22, 25, LAT)).toBeGreaterThan(outlineZoom(22, 230, LAT));
    expect(nameZoom(500)).toBeLessThan(nameZoom(30));
    expect(nameZoom(30)).toBeLessThan(nameZoom(0.5));
  });

  it('names each place once at any zoom, below it first and inside it once there is room', () => {
    const c = collection(place('a', [box(0, 0, 500, 400)], 20), place('b', [box(900, 0, 60, 60)], 0.4));
    const { names } = buildGreenSpaceMapData(c);
    for (let zoom = 15; zoom <= 20; zoom++) {
      const shown = names.features.filter((f) => f.properties!.from <= zoom && f.properties!.until > zoom);
      expect(shown.map((f) => f.properties!.name).sort()).toEqual(['Park a', 'Park b']);
    }
    const small = names.features.filter((f) => f.properties!.name === 'Park b');
    expect(small.map((f) => f.properties!.place)).toEqual(['below', 'inside']);
  });

  it('moves a name above, then inside, rather than onto a neighbour', () => {
    const placesOf = (...neighbours: GreenSpaceFeature[]) =>
      buildGreenSpaceMapData(collection(place('a', [box(0, 0, 60, 60)], 0.4), ...neighbours))
        .names.features.filter((f) => f.properties!.name === 'Park a')
        .map((f) => f.properties!.place);
    const below = place('south', [box(-400, -420, 900, 400)], 36);
    const above = place('north', [box(-400, 80, 900, 400)], 36);
    expect(placesOf(below)).toEqual(['above', 'inside']);
    expect(placesOf(below, above)).toEqual(['inside']);
    // A campus around the place is no reason to move
    expect(placesOf(place('campus', [box(-900, -900, 2000, 2000)], 400, 'campus'))).toEqual(['below', 'inside']);
  });

  it('never prints a shipped name in the middle of another place', () => {
    const file = join(process.cwd(), 'public/data/metro-manila/green-spaces.geojson');
    const shipped = JSON.parse(readFileSync(file, 'utf8')) as GreenSpaceCollection;
    const rings = shipped.features.map((f) => ({
      f,
      outer: f.geometry.type === 'Polygon' ? [f.geometry.coordinates[0]!] : f.geometry.coordinates.map((p) => p[0]!),
    }));
    const within = (ring: number[][], x: number, y: number) =>
      ring.reduce((odd, [xi, yi], i) => {
        const [xj, yj] = ring[(i || ring.length) - 1]!;
        return yi! > y !== yj! > y && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi! ? !odd : odd;
      }, false);
    const at = (x: number, y: number) =>
      rings.filter((r) => r.outer.some((o) => within(o, x, y))).map((r) => r.f.properties.name);
    const wrong: string[] = [];
    for (const n of buildGreenSpaceMapData(shipped).names.features) {
      const { name, place: where, from } = n.properties!;
      if (where === 'inside') continue;
      const [x, y] = n.geometry.coordinates as [number, number];
      const middle = ((where === 'below' ? -30 : 30) * 360) / (512 * 2 ** from);
      const own = at(...shipped.features.find((f) => f.properties.name === name)!.properties.labelPoint);
      const hit = at(x, y + middle).filter((o) => !own.includes(o));
      if (hit.length) wrong.push(`${name} on ${hit.join(', ')} at zoom ${from}`);
    }
    expect(wrong).toEqual([]);
  });

  it('handles no data', () => {
    expect(buildGreenSpaceMapData(null).outlines.features).toEqual([]);
    expect(greenSpaceRings(null)).toEqual([]);
  });

  it('draws every place in the shipped file', () => {
    const file = join(process.cwd(), 'public/data/metro-manila/green-spaces.geojson');
    const shipped = JSON.parse(readFileSync(file, 'utf8')) as GreenSpaceCollection;
    const data = buildGreenSpaceMapData(shipped);
    expect(new Set(data.outlines.features.map((f) => f.properties!.id)).size).toBe(shipped.features.length);
    expect(new Set(data.names.features.map((f) => f.properties!.name)).size).toBe(
      new Set(shipped.features.map((f) => f.properties.name)).size
    );
    expect(greenSpaceRings(shipped)).toHaveLength(data.outlines.features.length);
  });
});

describe('basemap labels', () => {
  const label = (id: string, font?: unknown) => ({ id, type: 'symbol', layout: { 'text-font': font } });

  it('picks a font the current style already uses', () => {
    expect(
      pickLabelFont([label('a', ['Noto Sans Italic']), label('b', ['Noto Sans Regular']), label('c', ['Noto Sans Bold'])])
    ).toEqual(['Noto Sans Bold']);
    // CARTO styles name several fonts per label
    expect(pickLabelFont([label('a', ['Montserrat Medium', 'Open Sans Bold'])])).toEqual([
      'Montserrat Medium',
      'Open Sans Bold',
    ]);
    expect(pickLabelFont([label('tarsier-contours-label', ['Nope']), label('icon')])).toEqual(['Noto Sans Bold']);
  });

  it('takes our names out of the basemap in both filter dialects', () => {
    const modern = withoutNames(['==', ['get', 'class'], 'park'], ['Rizal Park']);
    expect(JSON.stringify(modern)).toContain('["literal",["Rizal Park"]]');
    const legacy = withoutNames(['==', 'class', 'park'], ['Rizal Park']);
    expect(legacy).toContainEqual(['!in', 'name', 'Rizal Park']);
    expect(JSON.stringify(legacy)).not.toContain('"get"');
    expect(JSON.stringify(withoutNames(undefined, ['Rizal Park']))).toContain('Rizal Park');
  });
});
