import { expect, test, type Page } from '@playwright/test';
import { mockOpenMeteo } from './helpers/openMeteoMock';

const at = (manilaHour: number) => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), manilaHour - 8, 20);
};

async function open(page: Page, view = 'lat=14.5995&lng=120.9842&z=12.0') {
  await page.clock.setFixedTime(at(10));
  const counters = await mockOpenMeteo(page);
  await page.goto(`/#${view}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('#hc-key-spot')).toBeVisible({ timeout: 15_000 });
  await settled(page);
  return counters;
}
/** The number at the centre changes while the forecast and neighbourhood detail load. Wait until it has stopped. */
async function settled(page: Page) {
  const label = page.locator('#hc-key-spot');
  let last = '';
  let since = Date.now();
  await expect
    .poll(async () => {
      const now = await label.innerText();
      if (now !== last) [last, since] = [now, Date.now()];
      return Date.now() - since;
    }, { timeout: 20_000, intervals: [100] })
    .toBeGreaterThan(2000);
}
/** Open-Meteo's own words: an hourly limit is not worth waiting for, so the app gives up at once */
const LIMIT = JSON.stringify({ error: true, reason: 'Hourly API request limit exceeded. Please try again in the next hour.' });
const days = (page: Page) => page.locator('#hc-calendar-days button:enabled');
const degrees = (text: string) => Number(text.match(/(\d+)°/)![1]);

test('the calendar shows two weeks with a margin of error, and a day moves the map', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const counters = await open(page);
  await expect(page.locator('#hc-time-margin')).toContainText('±2°C');

  await page.click('#hc-calendar-btn');
  await expect(page.locator('#hc-calendar-title')).toBeFocused();
  await expect(days(page)).toHaveCount(14, { timeout: 15_000 });
  await expect(page.locator('#hc-calendar-message')).toHaveCount(0);
  const loaded = counters.forecastRequests;

  for (const [day, margin, trust] of [[1, '±2', 'forecast'], [4, '±2', 'rough'], [9, '±2.5', 'season']] as const) {
    const cell = page.locator(`#hc-calendar-days [data-day="${day}"]`);
    await expect(cell).toContainText(margin);
    await expect(cell).toHaveAttribute('data-trust', trust);
    await cell.click();
    await expect(cell).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#hc-calendar-margin')).toContainText(margin);
    await expect(page.locator('#hc-time-margin')).toContainText(margin);
    // The map shows that day's hottest hour, with the same number at its centre
    await expect
      .poll(async () => degrees(await page.locator('#hc-key-spot').innerText()), { timeout: 10_000 })
      .toBe(degrees((await cell.innerText()).split('\n').slice(1).join(' ')));
    // The slider covers that one day
    const [min, max] = await page.locator('#hc-time-slider').evaluate((e: HTMLInputElement) => [+e.min, +e.max]);
    expect(max - min).toBe(23);
  }
  expect(counters.forecastRequests).toBe(loaded); // days and hours come from the one forecast
  expect(errors).toEqual([]);
});

test('an activity can be planned for any day of the calendar', async ({ page }) => {
  await open(page);
  await page.fill('#hc-search-input', 'jogging');
  await page.keyboard.press('Enter');
  await page.click('#hc-best-time-other-day');
  await expect(days(page)).toHaveCount(14, { timeout: 15_000 });
  await expect(page.locator('#hc-best-time')).toHaveCount(0);
  await page.click('#hc-calendar-days [data-day="5"]');
  await page.click('#hc-calendar-best-time');
  await expect(page.locator('#hc-calendar')).toHaveCount(0);
  await expect(page.locator('#hc-best-time-title')).toHaveText('Best time to jog or run');
  await expect(page.locator('#hc-best-time-other-day')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#hc-best-time-list button')).toHaveCount(3);
  await expect(page.locator('#hc-best-time-margin')).toContainText('±2°C');
});

test('outside Metro Manila there is a calendar but no margin of error', async ({ page }) => {
  await open(page, 'lat=10.3157&lng=123.8854&z=11.0');
  await expect(page.locator('#hc-time-margin')).toHaveCount(0);
  await page.click('#hc-calendar-btn');
  await expect(days(page)).toHaveCount(14, { timeout: 15_000 });
  await expect(page.locator('#hc-calendar')).not.toContainText('±');
  await expect(page.locator('#hc-calendar-note')).toContainText('only been checked for Metro Manila');
});

for (const size of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 1280, height: 720 }]) {
  test(`the calendar fits at ${size.width}×${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page);
    await page.click('#hc-calendar-btn');
    await expect(days(page)).toHaveCount(14, { timeout: 15_000 });
    const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
    const panel = await box('#hc-calendar');
    const time = await box('#hc-time-panel');
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(size.width);
    expect(panel.y + panel.height <= time.y + 1 || time.x + time.width <= panel.x + 1).toBe(true);
    for (const b of await page.locator('#hc-calendar button').all()) {
      const r = (await b.boundingBox())!;
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.width).toBeGreaterThanOrEqual(40); // seven columns on a 360 px phone
    }
    // Nothing spills out sideways
    expect(await page.locator('#hc-calendar > div').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test('when the two-week forecast is refused, the map keeps its heat, and reopening the calendar asks again', async ({ page }) => {
  await open(page);
  const label = page.locator('#hc-key-spot');
  const before = await label.innerText();
  const heat = async () => {
    // Average colour of a patch of land away from the panels
    const shot = await page.screenshot({ clip: { x: 690, y: 275, width: 60, height: 60 } });
    return page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const sum = [0, 0, 0];
      for (let i = 0; i < d.length; i++) if (i % 4 < 3) sum[i % 4] = sum[i % 4]! + d[i]! / (d.length / 4);
      return sum;
    }, shot.toString('base64'));
  };
  const drawn = await heat();

  let refuse = true;
  await page.route(/api\.open-meteo\.com\/v1\/forecast.*forecast_days=14/, (route) =>
    refuse ? route.fulfill({ status: 429, body: LIMIT }) : route.fallback()
  );
  await page.click('#hc-calendar-btn');
  await expect(page.locator('#hc-calendar-message')).toHaveText('Some days have no forecast right now.', { timeout: 25_000 });
  await expect(page.getByText('more days could not load')).toBeVisible();
  await expect(days(page)).toHaveCount(2);
  expect(await label.innerText()).toBe(before);
  const kept = await heat();
  expect(Math.max(...kept.map((c, i) => Math.abs(c - drawn[i]!)))).toBeLessThan(4);

  refuse = false;
  await page.click('#hc-calendar-btn');
  await expect(page.locator('#hc-calendar')).toHaveCount(0);
  await page.click('#hc-calendar-btn');
  await expect(days(page)).toHaveCount(14, { timeout: 15_000 });
  await expect(page.locator('#hc-calendar-message')).toHaveCount(0);
});

test('with no forecast at all, no heat is drawn', async ({ page }) => {
  await page.route('**/api.open-meteo.com/**', (route) => route.fulfill({ status: 429, body: LIMIT }));
  await page.route('**/ensemble-api.open-meteo.com/**', (route) => route.fulfill({ status: 429, body: LIMIT }));
  await page.goto('/#lat=14.5995&lng=120.9842&z=12.0', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('no weather data to show')).toBeVisible({ timeout: 25_000 });
});
