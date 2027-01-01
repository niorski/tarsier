import { expect, test, type Page } from '@playwright/test';
import { mockOpenMeteo } from './helpers/openMeteoMock';
import { settled } from './helpers/settled';

const START = '/#lat=14.5995&lng=120.9842&z=12.0';
/** Local time is fixed so that "today" always has hours left */
const at = (manilaHour: number) => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), manilaHour - 8, 20);
};

async function open(page: Page, manilaHour = 10) {
  await page.clock.setFixedTime(at(manilaHour));
  const counters = await mockOpenMeteo(page);
  await page.goto(START, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#hc-map-canvas canvas')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('#hc-key-spot')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#hc-fine-status')).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
  await settled(page);
  return counters;
}
async function choose(page: Page, text: string, id: string) {
  await page.fill('#hc-search-input', text);
  await page.click(`[data-activity="${id}"]`);
  await expect(page.locator('#hc-best-time')).toBeVisible();
}
const rows = (page: Page) => page.locator('#hc-best-time-list button');
const degrees = (text: string) => Number(text.match(/(\d+)°/)![1]);

test('typing an activity lists its coolest hours, and an hour moves the map without new requests', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const counters = await open(page);
  const before = counters.forecastRequests;

  await choose(page, 'laundry', 'laundry');
  await expect(page.locator('#hc-best-time-title')).toHaveText('Best time to dry laundry');
  await expect(page.locator('#hc-best-time-title')).toBeFocused();
  await expect(page.locator('#hc-best-time-place')).toHaveText('Map centre, Manila');
  await expect(rows(page)).toHaveCount(3);
  await page.click('#hc-best-time [data-day="1"]');
  await page.click('#hc-best-time-all');
  await expect(rows(page)).toHaveCount(11); // 7 AM to 5 PM
  const temps = (await rows(page).allInnerTexts()).map(degrees);
  expect(temps).toEqual([...temps].sort((a, b) => a - b));

  // The map goes to that hour, and shows the same number at its centre
  for (const i of [0, 5, 10]) {
    const row = rows(page).nth(i);
    const hour = (await row.innerText()).match(/\d+ [AP]M/)![0];
    await row.click();
    await expect(row).toHaveAttribute('aria-current', 'time');
    await expect(page.locator('#hc-time-panel')).toContainText(`Tomorrow, ${hour}`);
    await expect
      .poll(async () => degrees(await page.locator('#hc-key-spot').innerText()), { timeout: 10_000 })
      .toBe(degrees(await row.innerText()));
  }
  expect(counters.forecastRequests).toBe(before);

  await page.click('#hc-best-time-close');
  await expect(page.locator('#hc-best-time')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the pin decides the place, and the pinned card agrees and comes back', async ({ page }) => {
  await open(page);
  await expect(async () => {
    await page.mouse.click(620, 420);
    await page.click('#hc-peek-pin-btn', { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  const place = await page.locator('#hc-inspector-place').innerText();
  await page.fill('#hc-search-input', 'takbo');
  await page.keyboard.press('Enter');
  await expect(page.locator('#hc-best-time-title')).toHaveText('Best time to jog or run');
  await expect(page.locator('#hc-best-time-place')).toHaveText(place);
  await expect(page.locator('#hc-inspector-card')).toHaveCount(0);
  await expect(page.locator('.hc-pin-marker')).toHaveCount(1);
  await page.click('#hc-best-time-close');
  await expect(page.locator('#hc-inspector-card')).toBeVisible();
});

test('late in the evening it opens on tomorrow', async ({ page }) => {
  await open(page, 23);
  await choose(page, 'jogging', 'run');
  await expect(page.locator('#hc-best-time [data-day="1"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#hc-best-time [data-day="0"]')).toBeDisabled();
  await expect(rows(page)).toHaveCount(3);
});

test('no forecast: says so and shows no ranking', async ({ page }) => {
  await page.route('**/*open-meteo.com/**', (route) => route.fulfill({ status: 500, body: 'down' }));
  await page.goto(START, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  await choose(page, 'walk', 'walk');
  await expect(page.locator('#hc-best-time-message')).toHaveText('No forecast for this place right now.');
  await expect(rows(page)).toHaveCount(0);
});

test('place search still works beside activities', async ({ page }) => {
  await open(page);
  await page.click('#hc-search-input');
  await expect(page.locator('[data-activity]')).toHaveCount(4);
  await page.fill('#hc-search-input', 'Makati');
  await expect(page.locator('[data-activity]')).toHaveCount(0);
});

for (const [width, height] of [
  [360, 640],
  [390, 844],
  [768, 1024],
] as const) {
  test(`fits the screen with nothing overlapping at ${width}x${height}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 768, isMobile: width < 768 });
    const page = await context.newPage();
    await open(page);
    await choose(page, 'laundry', 'laundry');
    await page.click('#hc-best-time-all');
    const panel = (await page.locator('#hc-best-time').boundingBox())!;
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(width);
    const over = (a: typeof panel, b: typeof panel) =>
      a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
    for (const sel of ['#hc-layer-switch > div', '#hc-time-panel', '#hc-attribution', '#hc-legend-hud', '#hc-pin-btn']) {
      const box = await page.locator(sel).first().boundingBox();
      if (box) expect(over(panel, box), sel).toBe(false);
    }
    for (const b of await page.locator('#hc-best-time button').all()) {
      expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await context.close();
  });
}
