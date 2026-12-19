import { expect, test } from '@playwright/test';

function buildMockForecastResponse(urlStr: string) {
  const url = new URL(urlStr);
  const lats = (url.searchParams.get('latitude') ?? '14.6').split(',').map(Number);
  const lngs = (url.searchParams.get('longitude') ?? '121.0').split(',').map(Number);
  const days = Number(url.searchParams.get('forecast_days') ?? '2');
  const hours = Math.max(24, days * 24);

  const start = new Date();
  start.setUTCMinutes(0, 0, 0);
  start.setUTCHours(0);
  const times: string[] = [];
  for (let h = 0; h < hours; h++) {
    const t = new Date(start.getTime() + h * 3_600_000);
    times.push(t.toISOString().slice(0, 16));
  }

  return lats.map((lat, i) => {
    const lng = lngs[i] ?? lngs[0] ?? 121.0;
    // Steep coastal/spatial gradient so any coordinate drift on resize triggers a > 0.3 °C shift
    const rawBase =
      27.0 + Math.sin(lng * 0.05) * 4.0 + (lng - 120.8) * 3.5 - (lat - 14.5) * 1.5;
    const baseTa = Math.max(-30, Math.min(42, rawBase));

    const temperature_2m: number[] = [];
    const relative_humidity_2m: number[] = [];
    const wind_speed_10m: number[] = [];
    const shortwave_radiation_instant: number[] = [];
    const direct_normal_irradiance_instant: number[] = [];
    const diffuse_radiation_instant: number[] = [];
    const cloud_cover: number[] = [];

    for (let h = 0; h < hours; h++) {
      const hourOfDay = h % 24;
      const diurnal = Math.sin(((hourOfDay - 6) / 24) * Math.PI * 2);
      const sun = Math.max(0, Math.sin(((hourOfDay - 6) / 12) * Math.PI));
      temperature_2m.push(Number((baseTa + diurnal * 3.5).toFixed(2)));
      relative_humidity_2m.push(Math.round(Math.max(35, Math.min(92, 68 - diurnal * 14))));
      wind_speed_10m.push(Number((1.8 + Math.max(0, Math.cos(lat * 0.1)) * 1.8).toFixed(2)));
      const ghi = Math.round(sun * 760);
      shortwave_radiation_instant.push(ghi);
      direct_normal_irradiance_instant.push(Math.round(ghi * 0.72));
      diffuse_radiation_instant.push(Math.round(ghi * 0.28));
      cloud_cover.push(Math.round(25 + (Math.abs(Math.sin(lng * 0.2)) * 35)));
    }

    return {
      latitude: lat,
      longitude: lng,
      elevation: lng > 120.95 ? 12 : 0,
      hourly: {
        time: times,
        temperature_2m,
        relative_humidity_2m,
        wind_speed_10m,
        shortwave_radiation_instant,
        direct_normal_irradiance_instant,
        diffuse_radiation_instant,
        cloud_cover,
      },
    };
  });
}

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
  await page.waitForTimeout(450);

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
  await expect(page.locator('#hc-natural-legend')).toBeVisible();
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
  await expect(page.locator('#hc-about-modal')).toContainText('CMIP6');
  await expect(page.locator('#hc-about-modal')).toContainText('UTCI');
  await page.keyboard.press('Escape');
  await expect(page.locator('#hc-about-modal')).toHaveCount(0);

  // Reopen & close via button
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
