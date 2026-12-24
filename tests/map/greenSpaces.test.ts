import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GreenSpaceCollection, GreenSpaceFeature } from '../../src/map/BasemapAdapter';
import {
  buildGreenSpaceLayers,
  buildGreenSpaceMapData,
  greenSpaceRings,
  hedgeScales,
  hedgeThickness,
  nameZoom,
  outlineZoom,
  pickLabelFont,
  withoutNames,
} from '../../src/map/greenSpaceLayers';
import { HEDGE_SHAPES, HEDGE_VARIANTS } from '../../src/map/hedgeArt';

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

  it('never fills a green space: only lines, leaf clumps and names', () => {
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
  it('is the same every time, so the hedge never flickers', () => {
    const c = collection(place('a', [box(0, 0, 500, 400)], 20));
    expect(buildGreenSpaceMapData(c)).toEqual(buildGreenSpaceMapData(c));
  });

  it('keeps every clump on the boundary', () => {
    const { hedge } = buildGreenSpaceMapData(collection(place('a', [box(0, 0, 500, 400)], 20)));
    const points = hedge.features.flatMap((f) => f.geometry.coordinates);
    expect(points.length).toBeGreaterThan(100);
    for (const [lng, lat] of points) {
      const x = (lng! - 121) / M_LNG;
      const y = (lat! - LAT) / M_LAT;
      const off = Math.min(Math.abs(x), Math.abs(x - 500), Math.abs(y), Math.abs(y - 400));
      expect(off).toBeLessThan(2);
      expect(x).toBeGreaterThan(-2);
      expect(x).toBeLessThan(502);
    }
  });

  it('mixes silhouettes and tones', () => {
    const { hedge } = buildGreenSpaceMapData(collection(place('a', [box(0, 0, 900, 900)], 81)));
    const variants = new Set(hedge.features.map((f) => f.properties!.v as number));
    expect(variants.size).toBeGreaterThan(HEDGE_VARIANTS / 2);
    for (const v of variants) expect(v).toBeLessThan(HEDGE_VARIANTS);
    expect(new Set(hedge.features.map((f) => f.properties!.shape)).size).toBe(HEDGE_SHAPES);
  });

  it('packs clumps closely enough to overlap at every zoom from 13 to 17', () => {
    const { hedge } = buildGreenSpaceMapData(collection(place('a', [box(0, 0, 900, 900)], 81)));
    for (const zoom of [13, 14, 15, 16, 17]) {
      const mpp = (40_075_016.686 * Math.cos((LAT * Math.PI) / 180)) / (512 * 2 ** zoom);
      const thickness = hedgeThickness(zoom, 450, LAT);
      const covered = hedge.features.reduce(
        (sum, f) => sum + f.geometry.coordinates.length * (f.properties![`t${zoom}`] as number),
        0
      );
      expect(thickness).toBeGreaterThanOrEqual(8);
      expect(thickness).toBeLessThanOrEqual(18);
      // Foliage laid end to end covers the 3.6 km boundary more than once
      expect((covered * mpp) / 3600).toBeGreaterThan(1.4);
    }
  });

  it('never lets the hedge close over a small park or a thin strip', () => {
    for (const zoom of [13, 14, 15, 16, 17, 18]) {
      const mpp = (40_075_016.686 * Math.cos((LAT * Math.PI) / 180)) / (512 * 2 ** zoom);
      // 70 x 70 m park: half width 35 m. 30 m wide strip: about 30 m.
      expect(hedgeThickness(zoom, 35, LAT) * mpp).toBeLessThan(70 * 0.25);
      expect(hedgeThickness(zoom, 30, LAT) * mpp).toBeLessThan(30 * 0.5);
    }
  });

  it('gives gaps inside a place a plain line, not a hedge', () => {
    const outer = box(0, 0, 900, 900);
    const hole = box(300, 300, 200, 200);
    const solid = buildGreenSpaceMapData(collection(place('a', [outer], 81)));
    const holed = buildGreenSpaceMapData(collection(place('a', [outer, hole], 77)));
    expect(holed.outlines.features).toHaveLength(2);
    expect(holed.outlines.features[1]!.properties).toMatchObject({ from: 14, t16: 0 });
    const inHole = (c: number[]) => (c[0]! - 121) / M_LNG > 200 && (c[0]! - 121) / M_LNG < 700 && (c[1]! - LAT) / M_LAT > 200 && (c[1]! - LAT) / M_LAT < 700;
    expect(holed.hedge.features.flatMap((f) => f.geometry.coordinates).filter(inHole)).toHaveLength(0);
    expect(solid.outlines.features).toHaveLength(1);
  });

  it('thins the hedge of campuses and of gardens inside a park', () => {
    const scales = hedgeScales([
      place('campus', [box(0, 0, 3000, 3000)], 900, 'campus'),
      place('oval', [box(100, 100, 400, 400)], 16),
      place('park', [box(5000, 0, 800, 800)], 64),
      place('garden', [box(5100, 100, 100, 100)], 1, 'garden'),
    ]);
    expect(scales.get('park')).toBe(1);
    expect(scales.get('oval')).toBe(1);
    expect(scales.get('campus')).toBeLessThan(1);
    expect(scales.get('garden')).toBeLessThan(1);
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

  it('handles no data', () => {
    expect(buildGreenSpaceMapData(null).hedge.features).toEqual([]);
    expect(greenSpaceRings(null)).toEqual([]);
  });

  it('draws every place in the shipped file and stays a sensible size', () => {
    const file = join(process.cwd(), 'public/data/metro-manila/green-spaces.geojson');
    const shipped = JSON.parse(readFileSync(file, 'utf8')) as GreenSpaceCollection;
    const data = buildGreenSpaceMapData(shipped);
    expect(new Set(data.outlines.features.map((f) => f.properties!.id)).size).toBe(shipped.features.length);
    expect(new Set(data.names.features.map((f) => f.properties!.name)).size).toBe(
      new Set(shipped.features.map((f) => f.properties.name)).size
    );
    expect(greenSpaceRings(shipped)).toHaveLength(data.outlines.features.length);
    const clumps = data.hedge.features.reduce((sum, f) => sum + f.geometry.coordinates.length, 0);
    expect(clumps).toBeLessThan(150_000);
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
