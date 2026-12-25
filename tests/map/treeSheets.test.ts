import { readFileSync, statSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CROWN } from '../../src/map/treeCanopies';
import {
  FLAT_SHEET, MODEL_HEIGHT, OCTAGON, REACH, STANDING_SHEET, standingCell, sunFrom, TILTS, treePaint, TreeSheet,
} from '../../src/map/treeSheets';
import { eyePosition } from '../../src/map/treeSolidLayer';
import { HEAT_INDEX_LEVELS } from '../../src/thermal/constants';

const DIR = 'public/data/trees/';

/** Width and height from the header of a lossy WebP */
function webpSize(file: string): [number, number] {
  const b = readFileSync(DIR + file);
  expect(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 16)).toBe('RIFFWEBPVP8 ');
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}

afterEach(() => vi.unstubAllGlobals());

describe('the sheets of drawings', () => {
  it('have room for every drawing, and stay a small download', () => {
    const [fw, fh] = webpSize(FLAT_SHEET.file);
    expect(fw / FLAT_SHEET.columns).toBe(fh / FLAT_SHEET.rows);
    const [sw, sh] = webpSize(STANDING_SHEET.file);
    expect([sw / STANDING_SHEET.columns, sh / STANDING_SHEET.rows]).toEqual([192, 256]);
    // Phones refuse textures wider or taller than this
    expect(Math.max(fw, fh, sw, sh)).toBeLessThanOrEqual(4096);
    expect(statSync(DIR + FLAT_SHEET.file).size + statSync(DIR + STANDING_SHEET.file).size).toBeLessThan(1.5e6);
  });

  it('are laid out as the script paints them', () => {
    const script = readFileSync('scripts/trees/paint.py', 'utf8');
    expect(script).toContain(`TILTS = (${TILTS.join(', ')})`);
    expect(script).toContain(`REACH = ${REACH} `);
    expect(script).toContain(`DIRECTIONS = ${STANDING_SHEET.directions}\n`);
    const kinds = Object.keys(CROWN) as Array<keyof typeof CROWN>;
    expect(script).toContain(`KINDS = (${kinds.map((k) => `'${k}'`).join(', ')})`);
    expect(script).toContain(`HEIGHT = {${kinds.map((k) => `'${k}': ${MODEL_HEIGHT[CROWN[k]]}`).join(', ')}}`);
  });

  it('give every kind, tilt and direction its own place, all the way round', () => {
    const seen = new Set<string>();
    for (let shape = 0; shape < 5; shape++) {
      for (let tilt = 0; tilt < TILTS.length; tilt++) {
        for (let d = 0; d < 8; d++) {
          const [column, row] = standingCell(shape, tilt, d);
          expect(column).toBeLessThan(STANDING_SHEET.columns);
          expect(row).toBeLessThan(STANDING_SHEET.rows);
          seen.add(`${column},${row}`);
        }
      }
    }
    expect(seen.size).toBe(160);
    expect(standingCell(2, 1, 8)).toEqual(standingCell(2, 1, 0));
    expect(standingCell(2, 1, -1)).toEqual(standingCell(2, 1, 7));
  });

  it('are cut out by an octagon that stays inside the drawing', () => {
    expect(Math.max(...OCTAGON.map(Math.abs))).toBeLessThanOrEqual(1);
  });

  it('fail quietly, and are not asked for again straight away', async () => {
    const fetched = vi.fn(async () => new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetched);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ready = vi.fn();
    const sheet = new TreeSheet('flat.webp', ready, '/trees/');
    sheet.want();
    sheet.want();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    sheet.want();
    expect(fetched).toHaveBeenCalledOnce();
    expect(ready).not.toHaveBeenCalled();
    expect(sheet.ready).toBe(false);
    sheet.want(performance.now() + 60_000);
    expect(fetched).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe('sun and shadow of the trees', () => {
  it('points at the sun: x is east, y is south, as on the map', () => {
    const morning = sunFrom(90, 45);
    expect(morning.x).toBeCloseTo(Math.SQRT1_2);
    expect(morning.y).toBeCloseTo(0);
    // A sun in the north sends shadows south
    expect(sunFrom(0, 45).y).toBeLessThan(0);
    expect(sunFrom(180, 45).y).toBeGreaterThan(0);
  });

  it('gives long shadows late in the day, short ones at noon and none thrown at night', () => {
    expect(sunFrom(270, 20).reach).toBeGreaterThan(sunFrom(270, 60).reach);
    expect(sunFrom(270, 1).reach).toBeLessThanOrEqual(1.8);
    expect(sunFrom(200, 85).reach).toBeLessThan(0.1);
    expect(sunFrom(270, 40).day).toBe(1);
    expect(sunFrom(270, -20).day).toBe(0);
  });
});

describe('tree colours', () => {
  const hue = ([r, g, b]: readonly number[]) => {
    const max = Math.max(r!, g!, b!);
    const c = max - Math.min(r!, g!, b!);
    const h = max === r ? (g! - b!) / c : max === g ? 2 + (b! - r!) / c : 4 + (r! - g!) / c;
    return ((h * 60) + 360) % 360;
  };

  it('are yellow-greens, well away from the blue-green of "Comfortable"', () => {
    const comfortable = HEAT_INDEX_LEVELS[0]!;
    expect(comfortable.label).toBe('Comfortable');
    for (const theme of ['light', 'detailed', 'dark', 'satellite'] as const) {
      const p = treePaint(theme);
      for (const green of [p.pale, p.middle]) expect(hue(comfortable.rgb) - hue(green)).toBeGreaterThan(30);
    }
  });
});

describe('the eye', () => {
  it('is found from the matrix that draws the map', () => {
    // A camera at (10, -20, 30) looking straight down, with a plain perspective
    const f = 1.5;
    const m = [f, 0, 0, 0, 0, f, 0, 0, 0, 0, -1, -1, -10 * f, 20 * f, 29, 30];
    eyePosition(m).forEach((v, i) => expect(v).toBeCloseTo([10, -20, 30][i]!, 5));
  });
});
