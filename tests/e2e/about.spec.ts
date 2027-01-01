import { expect, test, type Page } from '@playwright/test';
import { mockOpenMeteo } from './helpers/openMeteoMock';
import { settled } from './helpers/settled';

const VIEW = '#lat=14.5995&lng=120.9842&z=11.0';

async function open(page: Page, width: number, height: number, hash = VIEW) {
  await mockOpenMeteo(page);
  await page.setViewportSize({ width, height });
  await page.goto(`/${hash}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#hc-map-canvas canvas')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 20_000 });
}

const modal = (page: Page) => page.locator('#hc-about-modal');

test('opens from the header button, closes with Escape and returns focus', async ({ page }) => {
  await open(page, 1280, 800);
  await expect(page.locator('#hc-about-phone-btn')).toBeHidden();
  await page.click('#hc-about-header-btn');
  await expect(modal(page)).toBeVisible();
  await expect(page.locator('#hc-close-about-btn')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);
  await expect(page.locator('#hc-about-header-btn')).toBeFocused();
});

test('says the main map shows UTCI in the shade, explains it, and links safely', async ({ page }) => {
  await open(page, 1280, 800);
  await page.click('#hc-about-header-btn');
  await expect(modal(page)).toContainText('The main map colours');
  await expect(modal(page)).toContainText('The main colours show UTCI');
  await expect(page.locator('#hc-about-levels li')).toHaveCount(5);
  await expect(modal(page)).toContainText('cooler or warmer than usual');
  await expect(modal(page).getByRole('heading', { name: 'How UTCI is worked out' })).toBeVisible();
  await expect(page.locator('#hc-utci-example-sun')).toHaveText('41°C');
  await expect(page.locator('#hc-utci-example-shade')).toHaveText('36°C');
  await expect(modal(page)).toContainText('not a PAGASA product');

  const links = await modal(page)
    .locator('a')
    .evaluateAll((els) =>
      els.map((a) => ({
        href: a.getAttribute('href') ?? '',
        target: a.getAttribute('target'),
        rel: a.getAttribute('rel') ?? '',
      }))
    );
  expect(links.length).toBeGreaterThan(15);
  for (const link of links) {
    expect(link.href).toMatch(/^https:\/\//);
    expect(link.target, link.href).toBe('_blank');
    expect(link.rel, link.href).toContain('noreferrer');
  }

  // The table of contents moves the page without touching the map's address
  const hash = await page.evaluate(() => window.location.hash);
  await modal(page).getByRole('button', { name: 'Sources' }).click();
  await expect(modal(page).getByRole('heading', { name: 'Where the data comes from' })).toBeInViewport();
  expect(await page.evaluate(() => window.location.hash)).toBe(hash);
});

test('#about opens the page on load and while the app is open', async ({ page }) => {
  await open(page, 1280, 800, '#about');
  await expect(modal(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);

  // The map still starts over Manila, not at latitude 0
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/lat=14\.\d+&lng=12[01]\./);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toContain('&t=');
  const before = await page.evaluate(() => window.location.hash);
  await page.evaluate(() => {
    window.location.hash = 'about';
  });
  await expect(modal(page)).toBeVisible();
  await page.click('#hc-close-about-btn');
  await expect(modal(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.location.hash)).toBe(before);
});

for (const [width, height] of [
  [360, 740],
  [390, 844],
] as const) {
  test(`phone button works and the bottom rows do not overlap at ${width}px`, async ({ page }) => {
    await open(page, width, height);
    await settled(page);
    const about = page.locator('#hc-about-phone-btn');
    await expect(page.locator('#hc-about-header-btn')).toBeHidden();

    const boxes = async () => {
      const out: { x: number; y: number; width: number; height: number }[] = [];
      for (const sel of ['#hc-about-phone-btn', '#hc-pin-btn', '#hc-legend-hud', '#hc-attribution']) {
        const loc = page.locator(sel);
        if (await loc.isVisible()) out.push((await loc.boundingBox())!);
      }
      return out;
    };
    const rows = await boxes();
    expect(rows.length).toBe(4);
    for (const [i, a] of rows.entries()) {
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.x + a.width).toBeLessThanOrEqual(width);
      for (const b of rows.slice(i + 1)) {
        const overlap =
          a.x < b.x + b.width - 0.5 &&
          b.x < a.x + a.width - 0.5 &&
          a.y < b.y + b.height - 0.5 &&
          b.y < a.y + a.height - 0.5;
        expect(overlap, JSON.stringify([a, b])).toBe(false);
      }
    }
    const aboutBox = (await about.boundingBox())!;
    const pinBox = (await page.locator('#hc-pin-btn').boundingBox())!;
    expect(aboutBox.height).toBeGreaterThanOrEqual(44);
    expect(aboutBox.x).toBeLessThan(20);
    expect(aboutBox.y).toBeCloseTo(pinBox.y, 0);

    await about.click();
    await expect(modal(page)).toBeVisible();
    // Full-height sheet with no sideways scrolling
    const body = page.locator('#hc-about-body');
    expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await expect(modal(page)).toHaveCount(0);
    await expect(about).toBeFocused();

    await page.click('#hc-pin-btn');
    await expect(about).toHaveCount(0);
    const placing = (await page.locator('#hc-pin-btn').boundingBox())!;
    expect(placing.height).toBeLessThanOrEqual(45);
    expect(placing.x).toBeGreaterThanOrEqual(0);
  });
}

test('map shortcuts rest while the page is open', async ({ page }) => {
  await open(page, 1280, 800);
  await page.click('#hc-about-header-btn');
  await expect(modal(page)).toBeVisible();
  // The address gains the hour once the forecast has loaded
  await expect(page).toHaveURL(/[&]t=/);
  const url = page.url();
  await modal(page).getByRole('heading', { name: 'How UTCI is worked out' }).click();
  for (const key of ['Space', 'u', '3']) await page.keyboard.press(key);
  await page.waitForTimeout(600);
  expect(page.url()).toBe(url);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Play/ }).first()).toBeVisible();
});
