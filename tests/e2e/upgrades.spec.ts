import { expect, test } from '@playwright/test';
import { settled } from './helpers/settled';
import { buildMockForecastResponse } from './helpers/openMeteoMock';

test('resize invariance, seamless zoom-out backdrop, natural features toggle, and About modal work reliably', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  let forecastReqCount = 0;
  let forecastOkCount = 0;

  await page.route('**/api.open-meteo.com/v1/forecast**', async (route) => {
    forecastReqCount++;
    const body = buildMockForecastResponse(route.request().url());
    forecastOkCount++;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });

  await page.route('**/ensemble-api.open-meteo.com/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#lat=14.5995&lng=120.9842&z=11.0', { waitUntil: 'domcontentloaded' });

  await expect(page.locator('#hc-map-canvas canvas')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => forecastOkCount, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await expect(page.getByText('Syncing…')).toHaveCount(0, { timeout: 12_000 });
  await settled(page);

  // Measure center hover readout before resizing
  const boxBefore = await page.locator('#hc-map-canvas').boundingBox();
  expect(boxBefore).not.toBeNull();
  await page.mouse.move(boxBefore!.x + boxBefore!.width * 0.5, boxBefore!.y + boxBefore!.height * 0.5);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await expect(page.locator('#hc-hover-tooltip')).toBeVisible({ timeout: 5_000 });
  const tipBefore = await page.locator('#hc-hover-tooltip').innerText();
  const valBefore = Number(tipBefore.match(/(-?\d+(?:\.\d+)?)\s*°/)?.[1] ?? NaN);
  expect(Number.isFinite(valBefore)).toBe(true);

  const countBeforeResize = forecastReqCount;

  // Resize window significantly -> World-Locked grid MUST NOT refetch or shift readings
  await page.setViewportSize({ width: 1180, height: 740 });
  await expect
    .poll(() =>
      page
        .locator('#hc-map-canvas canvas')
        .evaluate((c) => (c as HTMLCanvasElement).clientWidth)
    )
    .toBe(1180);
  await page.waitForTimeout(700);
  expect(forecastReqCount).toBe(countBeforeResize);

  const boxAfter = await page.locator('#hc-map-canvas').boundingBox();
  expect(boxAfter).not.toBeNull();
  await page.mouse.move(boxAfter!.x + boxAfter!.width * 0.5, boxAfter!.y + boxAfter!.height * 0.5);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await expect(page.locator('#hc-hover-tooltip')).toBeVisible({ timeout: 5_000 });
  const tipAfter = await page.locator('#hc-hover-tooltip').innerText();
  const valAfter = Number(tipAfter.match(/(-?\d+(?:\.\d+)?)\s*°/)?.[1] ?? NaN);
  expect(Number.isFinite(valAfter)).toBe(true);
  expect(
    Math.abs(valAfter - valBefore),
    `Expected resize stability (before="${tipBefore.replace(/\n/g, ' ')}", after="${tipAfter.replace(/\n/g, ' ')}")`
  ).toBeLessThanOrEqual(0.1);

  // Verify natural features legend & toggle
  await page.click('#hc-legend-more-toggle');
  await expect(page.locator('#hc-natural-legend')).toBeVisible();
  await page.click('#hc-options-btn');
  const natureToggle = page.locator('#hc-nature-toggle');
  await expect(natureToggle).toBeVisible();
  await expect(natureToggle).toBeChecked();
  await natureToggle.click();
  await expect(natureToggle).not.toBeChecked();
  await natureToggle.click();
  await expect(natureToggle).toBeChecked();

  // Verify About modal opens cleanly, cites sources in plain language, and closes via Escape
  await page.click('#hc-about-btn');
  await expect(page.locator('#hc-about-modal')).toBeVisible();
  await expect(page.locator('#hc-about-modal')).toContainText('Open-Meteo');
  await expect(page.locator('#hc-about-modal')).not.toContainText('CMIP6');
  await expect(page.locator('#hc-about-modal')).toContainText('UTCI');
  await expect(page.locator('#hc-about-modal')).toContainText('PAGASA');
  await expect(page.locator('#hc-about-modal')).toContainText('not a PAGASA product');
  for (const source of ['OpenStreetMap', 'ESA WorldCover', 'Landsat 8', 'NAMRIA']) {
    await expect(page.locator('#hc-about-modal')).toContainText(source);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('#hc-about-modal')).toHaveCount(0);

  // Reopen & close via button
  await page.click('#hc-options-btn');
  await page.click('#hc-about-btn');
  await expect(page.locator('#hc-about-modal')).toBeVisible();
  await page.click('#hc-close-about-btn');
  await expect(page.locator('#hc-about-modal')).toHaveCount(0);

  // Verify seamless zoom-out global backdrop responds anywhere across the world
  await page.goto('/#lat=14.6&lng=121.0&z=2.8', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#hc-map-canvas canvas')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Syncing…')).toHaveCount(0, { timeout: 12_000 });
  await page.waitForTimeout(800);
  const worldBox = await page.locator('#hc-map-canvas').boundingBox();
  expect(worldBox).not.toBeNull();
  // Hover far west/east of Manila (outside regional detail box) -> global backdrop returns readout
  await page.mouse.move(worldBox!.x + worldBox!.width * 0.25, worldBox!.y + worldBox!.height * 0.45);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await expect(page.locator('#hc-hover-tooltip')).toBeVisible({ timeout: 8_000 });

  expect(pageErrors).toEqual([]);
});
