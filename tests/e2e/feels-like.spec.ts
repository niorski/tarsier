import { expect, test, type Page } from '@playwright/test';
import { levelsOf } from '../../src/thermal/levels';
import { mockOpenMeteo } from './helpers/openMeteoMock';
import { settled } from './helpers/settled';

const START = '/#lat=14.5995&lng=120.9842&z=11.0';
/** Local time is fixed: sun and shade only differ by day */
const at = (manilaHour: number) => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), manilaHour - 8, 20);
};
const USUAL = /(Much cooler|Cooler|About|Much warmer|Warmer)( than)? usual/;
const degrees = (text: string) => Number(text.match(/(\d+)°/)![1]);

async function open(page: Page, hasForecast = true) {
  await page.goto(START, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#hc-map-canvas canvas')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  if (hasForecast) await settled(page);
}

async function tapMiddle(page: Page) {
  const box = (await page.locator('#hc-map-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.5);
}

async function peekAt(page: Page, manilaHour: number) {
  await page.clock.setFixedTime(at(manilaHour));
  await mockOpenMeteo(page);
  await open(page);
  await expect(page.locator('#hc-fine-status')).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
  await expect(async () => {
    await tapMiddle(page);
    await expect(page.locator('#hc-peek-pin-btn')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}

test('a tapped and a pinned place show UTCI in the shade and in the sun, and how that compares with usual', async ({ page }) => {
  await peekAt(page, 14);
  const peek = page.locator('#hc-map-peek');
  await expect(peek).toContainText('Feels like, in the shade');
  const shade = degrees(await page.locator('#hc-peek-value').innerText());
  const sun = degrees(await page.locator('#hc-peek-other').innerText());
  expect(sun).toBeGreaterThan(shade);
  await expect(page.locator('#hc-peek-other')).toContainText('In direct sun');
  await expect(page.locator('#hc-peek-usual')).toHaveText(USUAL);

  await page.locator('#hc-peek-pin-btn').click();
  const card = page.locator('#hc-inspector-card');
  await expect(card).toContainText('Feels like, in the shade');
  const shownLevel = (await page.locator('#hc-card-level').innerText()).split('\n')[0]!.trim();
  const onCard = degrees(await page.locator('#hc-card-value').innerText());
  expect(Math.abs(onCard - shade)).toBeLessThanOrEqual(1);
  expect(Math.abs(degrees(await page.locator('#hc-card-other').innerText()) - sun)).toBeLessThanOrEqual(1);
  // The advice goes with the level in words
  const level = levelsOf('utci').find((l) => l.label === shownLevel)!;
  await expect(card).toContainText(level.guidance);
  await expect(page.locator('#hc-card-usual')).toHaveText(USUAL);
  await expect(page.locator('p.sr-only[role="status"]')).toContainText(/Feels like \d+°C, .+ heat stress\./);
});

test('after dark there is one number, because sun and shade feel the same', async ({ page }) => {
  await peekAt(page, 20);
  await expect(page.locator('#hc-peek-other')).toHaveCount(0);
  await page.locator('#hc-peek-pin-btn').click();
  await expect(page.locator('#hc-card-other')).toHaveText('No sun at this hour, so sun and shade feel the same.');
});

test('the whole map can be switched to direct sun, without new requests, and the link remembers it', async ({ page }) => {
  await page.clock.setFixedTime(at(13));
  const counters = await mockOpenMeteo(page);
  await open(page);
  await expect(page.locator('#hc-fine-status')).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
  const spot = page.locator('#hc-key-spot');
  await expect(spot).toHaveText(/^Centre: \d+°C, (no stress|moderate|strong|very strong|extreme)\. /, { timeout: 15_000 });
  await expect(spot).toHaveText(USUAL);
  const shade = degrees(await spot.innerText());
  const requests = counters.forecastRequests;

  await page.click('#hc-options-btn');
  await page.click('#hc-exposure-sun');
  await page.keyboard.press('Escape');
  await expect(page.locator('#hc-legend-hud')).toContainText('UTCI heat stress, in direct sun');
  await expect.poll(async () => degrees(await spot.innerText()), { timeout: 10_000 }).toBeGreaterThan(shade);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toContain('sun=1');
  expect(counters.forecastRequests).toBe(requests);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#hc-legend-hud')).toContainText('UTCI heat stress, in direct sun', { timeout: 15_000 });
});

test('heat index is one of the options, in PAGASA levels', async ({ page }) => {
  await mockOpenMeteo(page);
  await open(page);
  await page.click('#hc-options-btn');
  await page.click('#hc-layer-heat_index');
  await page.keyboard.press('Escape');
  const legend = page.locator('#hc-legend-hud');
  await expect(page.locator('#hc-legend-title')).toHaveText('Heat index');
  await expect(legend).toContainText('Extreme Caution');
  await expect(legend).toContainText('33–41°C');
  await expect(page.locator('#hc-key-spot')).not.toHaveText(USUAL);

  // A link to it opens it again
  await expect.poll(() => page.evaluate(() => window.location.hash)).toContain('layer=pagasa');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#hc-legend-title')).toHaveText('Heat index', { timeout: 15_000 });
});

test('a link saved when heat index was the main layer opens UTCI', async ({ page }) => {
  await mockOpenMeteo(page);
  await page.goto(`${START}&layer=heat_index&view=feels`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#hc-legend-hud')).toContainText('UTCI heat stress, in the shade', { timeout: 15_000 });
});

test('the latest airport reading is in the key while it is fresh', async ({ page }) => {
  const report = (hoursOld: number) => ({
    version: 1,
    updatedUtcMs: Date.now() - hoursOld * 3_600_000,
    airport: Array.from({ length: 8 }, () => [1, 0.5, 0.8]),
    latest: { utcMs: Date.now() - hoursOld * 3_600_000, airC: 24, rhPct: 78, windMs: 3 },
  });
  await mockOpenMeteo(page, { airportReport: report(1) });
  await open(page);
  await page.click('#hc-legend-more-toggle');
  await expect(page.locator('#hc-airport-reading')).toHaveText(
    /^Measured at Manila airport at \d+(:\d+)? [AP]M: 24°C, humidity 78%, wind .+\.$/,
    { timeout: 15_000 }
  );

  await page.unroute('**/station-data/airport.json');
  await mockOpenMeteo(page, { airportReport: report(9) });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#hc-key-spot')).toBeVisible({ timeout: 15_000 });
  await page.click('#hc-legend-more-toggle');
  await expect(page.locator('#hc-airport-reading')).toHaveCount(0);
});

test('"Pin here" is hidden where there is no value', async ({ page }) => {
  await page.route('**/*open-meteo.com/**', (route) => route.fulfill({ status: 500, body: 'down' }));
  await open(page, false);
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

test('the mouse label never sits on or behind the controls', async ({ page }) => {
  await mockOpenMeteo(page);
  await open(page);
  const label = page.locator('#hc-hover-tooltip');
  await expect(async () => {
    await page.mouse.move(700, 420);
    await page.mouse.move(705, 425);
    await expect(label).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });

  // The strip of map above the search box used to push the label down behind the Options panel
  await page.click('#hc-options-btn');
  await page.mouse.move(705, 425);
  await expect(label).toBeVisible();
  await page.mouse.move(15, 4, { steps: 4 });
  await expect(label).toHaveCount(0);
  await page.mouse.move(705, 425, { steps: 4 });
  await expect(label).toBeVisible();
  await page.mouse.move(150, 300, { steps: 8 });
  await expect(label).toHaveCount(0);
});
