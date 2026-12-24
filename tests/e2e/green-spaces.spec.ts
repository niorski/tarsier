import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { mockOpenMeteo } from './helpers/openMeteoMock';

/**
 * Green spaces are drawn by the map itself, so these checks look at the picture: what the Options
 * toggle takes away is exactly what we drew. (Layer specs are covered in tests/map/greenSpaces.test.ts.)
 */
const ZOOM = 16;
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
const inside = { x: VIEW.width / 2 + 120, y: VIEW.height / 2 + 90 };

async function expectGreenSpace(page: Page) {
  await expect
    .poll(async () => greenShare(await patch(page, edge, 16, 16)), { timeout: 20_000 })
    .toBeGreaterThan(0.35);
}

test('a park has a green hedge and a name but nothing drawn inside, and the toggle hides both', async ({ page }) => {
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
    name: await patch(page, name, 120, 44),
    inside: await patch(page, inside, 60, 60),
  };
  await toggleNature(page, false);
  await expect.poll(async () => greenShare(await patch(page, edge, 16, 16))).toBeLessThan(0.02);
  await page.waitForTimeout(800);

  expect(changedShare(on.edge, await patch(page, edge, 16, 16))).toBeGreaterThan(0.35);
  expect(changedShare(on.name, await patch(page, name, 120, 44))).toBeGreaterThan(0.12);
  // The heat inside the park looks the same with and without the green space layer
  expect(changedShare(on.inside, await patch(page, inside, 60, 60))).toBeLessThan(0.01);

  await toggleNature(page, true);
  await expectGreenSpace(page);
  expect(errors).toEqual([]);
});

test('the hedge survives switching the map style', async ({ page }) => {
  await mockOpenMeteo(page);
  await page.setViewportSize(VIEW);
  await page.goto(`/#lat=${CENTER[1]}&lng=${CENTER[0]}&z=${ZOOM}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  await expectGreenSpace(page);

  for (const style of ['Satellite', 'Light']) {
    await page.click('#hc-options-btn');
    await page.getByRole('button', { name: new RegExp(`^${style}`) }).click();
    await page.keyboard.press('Escape');
    // Wait until the new basemap is up: a spot inside the park changes with the style
    await page.waitForTimeout(1500);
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
