import { describe, expect, it } from 'vitest';
import {
  buildGlobalBackdropGrid,
  buildSnappedGrid,
  isViewportInsideGridCore,
} from '../../src/data/gridSnap';
import {
  generateIsolineContours,
  interpolateBilinearMercator,
  latToMercatorY,
} from '../../src/thermal/interpolate';

describe('Mercator Grid Snapping, Bilinear Interpolation & Marching Squares', () => {
  it('spaces grid rows uniformly in Web Mercator Y and enforces <= 64 point cap', () => {
    const grid = buildSnappedGrid(
      { west: 10, south: 10, east: 50, north: 60, zoom: 4 },
      '48h'
    );
    expect(grid.width * grid.height).toBeLessThanOrEqual(64);
    expect(grid.lats.length).toBe(grid.width * grid.height);

    // Check row Mercator Y spacing uniformity
    const rowMyDiffs: number[] = [];
    for (let y = 0; y < grid.height - 1; y++) {
      const my0 = latToMercatorY(grid.lats[y * grid.width]!);
      const my1 = latToMercatorY(grid.lats[(y + 1) * grid.width]!);
      rowMyDiffs.push(my1 - my0);
    }
    const meanDiff = rowMyDiffs.reduce((a, b) => a + b, 0) / rowMyDiffs.length;
    for (const d of rowMyDiffs) {
      expect(Math.abs(d - meanDiff)).toBeLessThan(0.01);
    }
  });

  it('caps 14-day multi-week grid requests cleanly within quota budget', () => {
    const grid14 = buildSnappedGrid(
      { west: 120.5, south: 14.1, east: 121.4, north: 15.0, zoom: 10 },
      '14d'
    );
    expect(grid14.width * grid14.height).toBeLessThanOrEqual(25);
  });

  it('interpolates bilinearly in Mercator space and handles NaN boundaries gracefully', () => {
    const bounds: [number, number, number, number] = [0, 0, 10, 10];
    // 2x2 grid: SW=10, SE=20, NW=30, NE=40
    const grid = new Float32Array([10, 20, 30, 40]);
    const centerLat = 5.0063; // Mercator midpoint between 0° and 10°
    const mid = interpolateBilinearMercator(grid, 2, 2, bounds, 5, centerLat);
    expect(mid).not.toBeNull();
    expect(mid!).toBeCloseTo(25, 0);

    // Outside bounds -> null
    expect(interpolateBilinearMercator(grid, 2, 2, bounds, 12, 5)).toBeNull();

    // NaN corner fallback still returns finite average of valid neighbors
    const nanGrid = new Float32Array([10, 20, 30, NaN]);
    const edge = interpolateBilinearMercator(nanGrid, 2, 2, bounds, 5, 5);
    expect(edge).toBeCloseTo(20, 1);
  });

  it('extracts valid Marching Squares isoline segments', () => {
    const bounds: [number, number, number, number] = [0, 0, 2, 2];
    const grid = new Float32Array([
      20, 20, 20,
      28, 30, 32,
      36, 38, 40,
    ]);
    const fc = generateIsolineContours(grid, 3, 3, bounds, [26, 34]);
    expect(fc.type).toBe('FeatureCollection');
    expect(fc.features.length).toBeGreaterThan(2);
    expect(fc.features[0]?.geometry.type).toBe('LineString');
  });

  it('produces identical world-locked lattice coordinates across window resizes', () => {
    const narrow = buildSnappedGrid(
      { west: 120.75, south: 14.35, east: 121.25, north: 14.85, zoom: 11 },
      '48h'
    );
    const wide = buildSnappedGrid(
      { west: 120.2, south: 14.1, east: 121.8, north: 15.1, zoom: 11 },
      '48h'
    );

    expect(wide.key).toBe(narrow.key);
    expect(wide.bounds).toEqual(narrow.bounds);
    expect(Array.from(wide.lats)).toEqual(Array.from(narrow.lats));
    expect(Array.from(wide.lngs)).toEqual(Array.from(narrow.lngs));
    expect(isViewportInsideGridCore({ west: 120.9, south: 14.5, east: 121.1, north: 14.7, zoom: 11 }, narrow)).toBe(true);
    expect(isViewportInsideGridCore({ west: 110.0, south: 10.0, east: 130.0, north: 20.0, zoom: 11 }, narrow)).toBe(false);
  });

  it('builds a seamless global backdrop grid spaced uniformly in Mercator Y', () => {
    const g48 = buildGlobalBackdropGrid('48h');
    expect(g48.width * g48.height).toBeLessThanOrEqual(48);
    expect(g48.bounds[0]).toBe(-180);
    expect(g48.bounds[2]).toBe(180);

    const g14 = buildGlobalBackdropGrid('14d');
    expect(g14.width * g14.height).toBeLessThanOrEqual(25);

    const rowMyDiffs: number[] = [];
    for (let y = 0; y < g48.height - 1; y++) {
      const my0 = latToMercatorY(g48.lats[y * g48.width]!);
      const my1 = latToMercatorY(g48.lats[(y + 1) * g48.width]!);
      rowMyDiffs.push(my1 - my0);
    }
    const mean = rowMyDiffs.reduce((a, b) => a + b, 0) / rowMyDiffs.length;
    for (const d of rowMyDiffs) {
      expect(Math.abs(d - mean)).toBeLessThan(0.01);
    }
  });
});
