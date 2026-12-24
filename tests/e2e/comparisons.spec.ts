import { expect, test, type Page } from '@playwright/test';
import { HEAT_INDEX_LEVELS } from '../../src/thermal/constants';
import { mockOpenMeteo } from './helpers/openMeteoMock';

const START = '/#lat=14.5995&lng=120.9842&z=11.0';

async function open(page: Page) {
  await page.goto(START, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#hc-map-canvas canvas')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
}

async function tapMiddle(page: Page) {
  const box = (await page.locator('#hc-map-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.5);
}

test('the comparison appears with the safety guidance, and only for the heat index', async ({ page }) => {
  await mockOpenMeteo(page);
  await open(page);
  await expect(page.getByText('Syncing…')).toHaveCount(0, { timeout: 12_000 });
  const peek = page.locator('#hc-map-peek');
  await expect(async () => {
    await tapMiddle(page);
    await expect(page.locator('#hc-peek-pin-btn')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });

  const levelName = (await peek.locator('.font-semibold').first().innerText()).trim();
  const level = HEAT_INDEX_LEVELS.find((l) => l.label === levelName)!;
  const sentence = `Feels a bit like ${level.comparison}.`;
  await expect(peek).toContainText(level.guidance);
  await expect(page.locator('#hc-peek-comparison')).toHaveText(sentence);

  await page.locator('#hc-peek-pin-btn').click();
  const card = page.locator('#hc-inspector-card');
  const shownLevel = HEAT_INDEX_LEVELS.find((l) => l.label === levelName)!;
  await expect(card).toContainText(shownLevel.guidance);
  await expect(page.locator('#hc-card-comparison')).toHaveText(sentence);
  await expect(page.locator('p.sr-only[role="status"]')).toContainText(`${level.guidance} ${sentence}`);

  await page.locator('#hc-view-ground-heat').click();
  await expect(page.locator('#hc-card-comparison')).toHaveCount(0);
  await expect(card).not.toContainText('Feels a bit like');
});

test('"Pin here" is hidden where there is no value', async ({ page }) => {
  await page.route('**/*open-meteo.com/**', (route) => route.fulfill({ status: 500, body: 'down' }));
  await open(page);
  await expect(async () => {
    await tapMiddle(page);
    await expect(page.locator('#hc-peek-value')).toHaveText('No data here', { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(page.locator('#hc-peek-pin-btn')).toHaveCount(0);
});

test('choosing a listed green space moves the map without a pin or card', async ({ page }) => {
  await mockOpenMeteo(page);
  await open(page);
  const toggle = page.locator('#hc-green-list-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
  await toggle.click();
  const first = page.locator('[data-green-space]').first();
  expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const before = new URL(page.url()).hash;
  const zoomOf = () => Number(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('z'));
  await page.locator('[data-green-space]').nth(1).click();
  await expect.poll(() => new URL(page.url()).hash, { timeout: 10_000 }).not.toBe(before);
  await expect.poll(zoomOf, { timeout: 10_000 }).toBeGreaterThan(12);
  await expect(page.locator('.hc-pin-marker')).toHaveCount(0);
  await expect(page.locator('#hc-inspector-card')).toHaveCount(0);
  await expect(page.locator('#hc-map-peek')).toHaveCount(0);

  await page.locator('#hc-options-btn').click();
  await page.getByText('Green spaces and water').click();
  await expect(page.locator('#hc-green-list-toggle')).toHaveCount(0);
  await expect(page.locator('#hc-green-list')).toHaveCount(0);
});
