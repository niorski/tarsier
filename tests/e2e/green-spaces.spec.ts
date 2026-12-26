import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { mockOpenMeteo } from './helpers/openMeteoMock';

/**
 * Green spaces are drawn by the map itself, so these checks look at the picture: what the Options
 * toggle takes away is exactly what we drew. (Layer specs are covered in tests/map/greenSpaces.test.ts.)
 */
const ZOOM = 16;
/** Mild weather at every hour, so that the ground under the trees is yellow whenever this runs */
const MILD = { steadyAirC: 26 };
const VIEW = { width: 1440, height: 900 };

interface Feature {
  properties: { id: string; labelPoint: [number, number] };
  geometry: { type: string; coordinates: number[][][] };
}
const park = (
  JSON.parse(readFileSync('public/data/metro-manila/green-spaces.geojson', 'utf8')) as { features: Feature[] }
).features.find((f) => f.properties.id === 'quezon-memorial-circle')!;
const CENTER = park.properties.labelPoint;

function toScreen([lng, lat]: number[]): { x: number; y: number } {
  const world = 512 * 2 ** ZOOM;
  const mx = (deg: number) => ((deg + 180) / 360) * world;
  const my = (deg: number) =>
    ((1 - Math.log(Math.tan(Math.PI / 4 + (deg * Math.PI) / 360)) / Math.PI) / 2) * world;
  return {
    x: VIEW.width / 2 + mx(lng!) - mx(CENTER[0]),
    y: VIEW.height / 2 + my(lat!) - my(CENTER[1]),
  };
}

/** RGB pixels of a small square of the page. */
async function patch(page: Page, at: { x: number; y: number }, w: number, h: number): Promise<number[]> {
  const png = await page.screenshot({ clip: { x: at.x - w / 2, y: at.y - h / 2, width: w, height: h } });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return Array.from(ctx.getImageData(0, 0, img.width, img.height).data).filter((_, i) => i % 4 !== 3);
  }, png.toString('base64'));
}

/** Share of pixels that are clearly green: more green than both red and blue. */
function greenShare(rgb: number[]): number {
  let green = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    if (rgb[i + 1]! > rgb[i]! + 18 && rgb[i + 1]! > rgb[i + 2]! + 18) green++;
  }
  return green / (rgb.length / 3);
}
function changedShare(a: number[], b: number[]): number {
  let changed = 0;
  for (let i = 0; i < a.length; i += 3) {
    if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) > 24) changed++;
  }
  return changed / (a.length / 3);
}

async function toggleNature(page: Page, on: boolean) {
  await page.click('#hc-options-btn');
  const toggle = page.locator('#hc-nature-toggle');
  await toggle.click();
  if (on) await expect(toggle).toBeChecked();
  else await expect(toggle).not.toBeChecked();
  await page.keyboard.press('Escape');
}

// The boundary point nearest the middle right of the view: nothing of the interface sits there
const edge = park.geometry.coordinates[0]!
  .map(toScreen)
  .filter((p) => p.x > VIEW.width / 2)
  .reduce((best, p) => (Math.abs(p.y - VIEW.height / 2) < Math.abs(best.y - VIEW.height / 2) ? p : best));
const name = { x: VIEW.width / 2, y: VIEW.height / 2 };
const inside = { x: VIEW.width / 2 + 40, y: VIEW.height / 2 + 150 };
const outside = { x: edge.x + 110, y: edge.y };
const NAME_AREA = [300, 150] as const; // the name moves aside when a city label is in the way

async function expectGreenSpace(page: Page) {
  await expect
    .poll(async () => greenShare(await patch(page, edge, 16, 16)), { timeout: 20_000 })
    .toBeGreaterThan(0.12);
}

test('a park has a green outline and a name but no fill, and the toggle hides them', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await mockOpenMeteo(page);
  await page.setViewportSize(VIEW);
  await page.goto(`/#lat=${CENTER[1]}&lng=${CENTER[0]}&z=${ZOOM}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  await expectGreenSpace(page);
  await page.waitForTimeout(1500);

  const on = {
    edge: await patch(page, edge, 16, 16),
    name: await patch(page, name, ...NAME_AREA),
    inside: await patch(page, inside, 90, 90),
  };
  await toggleNature(page, false);
  await expect.poll(async () => greenShare(await patch(page, edge, 16, 16))).toBeLessThan(0.02);
  await page.waitForTimeout(800);

  expect(changedShare(on.edge, await patch(page, edge, 16, 16))).toBeGreaterThan(0.2);
  expect(changedShare(on.name, await patch(page, name, ...NAME_AREA))).toBeGreaterThan(0.015);
  // The Circle is full of trees, so this patch is empty only if they were not drawn
  expect(greenShare(on.inside)).toBeGreaterThan(0.04);
  // Trees may cover part of the ground, but most of the heat stays visible: there is no fill
  expect(changedShare(on.inside, await patch(page, inside, 90, 90))).toBeLessThan(0.45);

  await toggleNature(page, true);
  await expectGreenSpace(page);
  expect(errors).toEqual([]);
});

test('the outline survives switching the map style', async ({ page }) => {
  await mockOpenMeteo(page);
  await page.setViewportSize(VIEW);
  await page.goto(`/#lat=${CENTER[1]}&lng=${CENTER[0]}&z=${ZOOM}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  await expectGreenSpace(page);

  for (const style of ['Satellite', 'Light']) {
    const before = await patch(page, outside, 90, 90);
    await page.click('#hc-options-btn');
    await page.getByRole('button', { name: new RegExp(`^${style}`) }).click();
    await page.keyboard.press('Escape');
    // The new basemap is up once the streets beside the park look different
    await expect
      .poll(async () => changedShare(before, await patch(page, outside, 90, 90)), { timeout: 20_000 })
      .toBeGreaterThan(0.5);
    await expectGreenSpace(page);
  }
});

test('the 2D fallback draws a green outline that the toggle hides', async ({ page }) => {
  await mockOpenMeteo(page);
  await page.route('**/maplibre-gl-worker.mjs*', (route) => route.abort('failed'));
  await page.setViewportSize(VIEW);
  await page.goto(`/#lat=${CENTER[1]}&lng=${CENTER[0]}&z=${ZOOM}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('canvas.tarsier-canvas2d-fallback')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => greenShare(await patch(page, edge, 16, 16)), { timeout: 20_000 }).toBeGreaterThan(0.12);
  await toggleNature(page, false);
  await expect.poll(async () => greenShare(await patch(page, edge, 16, 16))).toBeLessThan(0.02);
});

test('a tower hides the trees and outline behind it, also after a style switch', async ({ page }) => {
  await mockOpenMeteo(page, MILD);
  await page.setViewportSize({ width: 1000, height: 660 });
  // Makati, tilted, looking at Manila South Cemetery with a tower standing in front of it
  await page.goto('/#lat=14.5615&lng=121.0205&z=15.3&3d=1', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  const tower = { x: 491, y: 260 };
  const trees = { x: 430, y: 225 };
  const grey = async () => {
    const rgb = await patch(page, tower, 16, 60);
    let n = 0;
    // The heat colours are far from grey, so this is true only once the building is drawn
    for (let i = 0; i < rgb.length; i += 3) {
      if (Math.abs(rgb[i]! - rgb[i + 1]!) < 30 && rgb[i + 2]! >= rgb[i]!) n++;
    }
    return n / (rgb.length / 3);
  };
  for (const style of [null, 'Detailed']) {
    if (style) {
      await page.click('#hc-options-btn');
      await page.getByRole('button', { name: new RegExp(`^${style}`) }).click();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(1500);
    }
    await expect
      .poll(async () => greenShare(await patch(page, trees, 50, 40)), { timeout: 20_000 })
      .toBeGreaterThan(0.1);
    await expect.poll(grey, { timeout: 20_000 }).toBeGreaterThan(0.97);
    expect(greenShare(await patch(page, tower, 16, 60))).toBeLessThan(0.01);
  }
});

test('trees stand up with 3D buildings, also on 3D terrain, with a disclaimer', async ({ page }) => {
  await mockOpenMeteo(page, MILD);
  await page.setViewportSize({ width: 1000, height: 660 });
  await page.goto('/#lat=14.6505&lng=121.0750&z=16.2', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  const note = page.locator('#hc-solid-trees-note');
  await expect(note).toHaveCount(0);

  await page.click('#hc-options-btn');
  await expect(page.locator('#hc-3d-trees-hint')).toContainText('do not reflect the actual existing vegetation');
  await page.click('#hc-3d-btn');
  await expect(note).toContainText('do not reflect the actual existing vegetation');
  // Flat shadows are too faint to count as green: only standing trees do
  const campus = { x: 260, y: 430 };
  const green = async () => greenShare(await patch(page, campus, 300, 120));
  await page.keyboard.press('Escape'); // the panel covers that spot
  await expect.poll(green, { timeout: 20_000 }).toBeGreaterThan(0.1);

  await page.click('#hc-options-btn');
  await page.click('#hc-terrain-btn');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);
  await expect.poll(green, { timeout: 30_000 }).toBeGreaterThan(0.1);

  await page.click('#hc-options-btn');
  await page.click('#hc-3d-btn');
  await expect(note).toHaveCount(0);
});

test('buildings are solid until made see-through, and then show the 3D trees behind them', async ({ page }) => {
  const counters = await mockOpenMeteo(page, MILD);
  await page.setViewportSize({ width: 1000, height: 660 });
  await page.goto('/#lat=14.5822&lng=120.9785&z=17', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  const slider = page.locator('#hc-building-transparency');
  const set = async (value: string) => {
    await page.click('#hc-options-btn');
    await slider.fill(value);
    await page.keyboard.press('Escape');
  };
  await page.click('#hc-options-btn');
  await expect(slider).toHaveCount(0);
  await page.click('#hc-3d-btn');
  await expect(slider).toHaveValue('0');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Solid');
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '10%');
  await slider.fill('0');
  await page.keyboard.press('Escape');

  // A building on yellow (warm) ground with a tree behind it, at the edge of Rizal Park. Only the tree
  // standing behind it can turn this spot green: its flat shadow is too faint, and no outline runs there.
  const spot = () => patch(page, { x: 545, y: 495 }, 30, 30);
  const green = async () => greenShare(await spot());
  const solid = async () => {
    const rgb = await spot();
    let grey = 0;
    for (let k = 0; k < rgb.length; k += 3) if (rgb[k + 2]! >= rgb[k]! && rgb[k + 1]! - rgb[k]! < 18) grey++;
    return grey / (rgb.length / 3);
  };
  await expect.poll(solid, { timeout: 20_000 }).toBeGreaterThan(0.97);
  await page.waitForTimeout(1000);
  const requests = counters.forecastRequests;
  await set('0.8');
  await expect.poll(green, { timeout: 20_000 }).toBeGreaterThan(0.5);
  expect(counters.forecastRequests).toBe(requests);

  // Kept through a style switch
  await page.click('#hc-options-btn');
  await page.getByRole('button', { name: /^Detailed/ }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);
  await expect.poll(green, { timeout: 20_000 }).toBeGreaterThan(0.5);

  await set('0');
  // This style draws a small place icon on part of the spot
  await expect.poll(solid, { timeout: 20_000 }).toBeGreaterThan(0.8);
});

test.describe('the sheets of tree drawings', () => {
  // The service worker would fetch them itself, out of sight of the test
  test.use({ serviceWorkers: 'block' });

  test('each loads only when needed, and a failed one leaves outlines and names', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await mockOpenMeteo(page);
    const asked: string[] = [];
    await page.route('**/data/trees/*.webp', (route) => {
      asked.push(route.request().url().split('/').pop()!);
      return route.abort('failed');
    });
    await page.setViewportSize(VIEW);
    await page.goto(`/#lat=${CENTER[1]}&lng=${CENTER[0]}&z=11`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
    await page.waitForTimeout(3000);
    expect(asked).toEqual([]);

    await page.goto('about:blank');
    await page.goto(`/#lat=${CENTER[1]}&lng=${CENTER[0]}&z=${ZOOM}`, { waitUntil: 'domcontentloaded' });
    await expectGreenSpace(page);
    await expect.poll(() => asked, { timeout: 15_000 }).toEqual(['flat.webp']);
    await page.waitForTimeout(3000); // time enough for trees to appear, if there were any
    expect(greenShare(await patch(page, inside, 90, 90))).toBeLessThan(0.01);
    await page.click('#hc-options-btn');
    await page.click('#hc-3d-btn');
    await expect.poll(() => asked, { timeout: 15_000 }).toEqual(['flat.webp', 'standing.webp']);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1500);
    expect(asked).toHaveLength(2);
    expect(errors).toEqual([]);
  });
});
