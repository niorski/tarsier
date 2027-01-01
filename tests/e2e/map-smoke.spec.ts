import { expect, test } from '@playwright/test';
import { settled } from './helpers/settled';
import { mockOpenMeteo } from './helpers/openMeteoMock';

test('Tarsier renders 2D/3D thermal map, legend needle, zero duplicate layer fetches, uncertainty scaling & inspector/compare flows', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await mockOpenMeteo(page);

  let forecastRequestCount = 0;
  let forecastResponseCount = 0;
  page.on('request', (req) => {
    if (req.url().includes('api.open-meteo.com/v1/forecast')) {
      forecastRequestCount++;
    }
  });
  page.on('response', (res) => {
    if (res.url().includes('api.open-meteo.com/v1/forecast') && (res.ok() || res.status() === 429)) {
      forecastResponseCount++;
    }
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });

  // Verify core branding, canvas, legend, layers, and timeline render
  await expect(page.getByText('TARSIER')).toBeVisible();
  await expect(page.locator('#hc-map-canvas canvas')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('#hc-legend-hud')).toBeVisible();
  // Expert controls are behind one button until asked for
  await expect(page.locator('#hc-uncertainty-badge')).toHaveCount(0);
  await page.click('#hc-options-btn');
  await expect(page.locator('#hc-options-panel')).toBeVisible();
  await expect(page.locator('#hc-margin-info')).toBeVisible();

  // Wait deterministically for initial weather grid fetch response & Web Worker completion
  await expect.poll(() => forecastResponseCount, { timeout: 18_000 }).toBeGreaterThanOrEqual(1);
  await expect(page.getByText('Syncing…')).toHaveCount(0, { timeout: 12_000 });
  await settled(page);
  const initialForecastCount = forecastRequestCount;

  // Switch across multiple metrics — MUST trigger zero additional weather API fetches
  await page.click('#hc-layer-mrt');
  await expect(page.locator('#hc-legend-hud')).toContainText('Solar Mean Radiant Temp');

  await page.click('#hc-layer-uhi_delta');
  await expect(page.locator('#hc-legend-hud')).toContainText('Urban Heat Island');

  await page.click('#hc-layer-wbgt');
  await expect(page.locator('#hc-legend-hud')).toContainText('Modeled screening estimate');

  await page.click('#hc-layer-utci');
  await page.waitForTimeout(300);
  expect(forecastRequestCount).toBe(initialForecastCount);

  // The key explains the UTCI heat stress levels
  await page.click('#hc-options-close');
  await expect(page.locator('#hc-options-panel')).toHaveCount(0);
  await page.click('#hc-legend-more-toggle');
  await expect(page.locator('#hc-legend-levels li')).toHaveCount(5);
  await expect(page.locator('#hc-legend-levels')).toContainText('Extreme heat stress');
  await expect(page.locator('#hc-legend-levels')).toContainText('No heat stress');
  await page.click('#hc-legend-more-toggle');

  // Hover across map center -> Legend needle & HoverTooltip should appear and move
  const box = await page.locator('#hc-map-canvas').boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.48);
    await expect(page.locator('#hc-hover-tooltip')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#hc-legend-needle')).toBeVisible({ timeout: 5000 });

    // Click map -> the place card opens (level 2); one more tap opens the numbers (level 3)
    await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.48);
    await page.click('#hc-peek-pin-btn');
    await expect(page.locator('#hc-inspector-card')).toBeVisible({ timeout: 5000 });
    await page.click('#hc-card-more-btn');
    await expect(page.locator('#hc-inspector-card')).toContainText('Going out');

    await page.click('#hc-tab-uhi');
    await expect(page.locator('#hc-inspector-card')).toContainText('Local Climate Zone');

    // Pin first location to Compare
    await page.click('#hc-pin-compare-btn');

    // Click a second spot and pin to Compare -> CompareDrawer opens automatically
    await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.55);
    await page.click('#hc-peek-pin-btn');
    await page.waitForTimeout(300);
    await page.click('#hc-card-more-btn');
    await page.click('#hc-pin-compare-btn');
    await expect(page.locator('#hc-compare-drawer')).toBeVisible({ timeout: 5000 });
    await page.click('#hc-close-compare-btn');
  }

  // Test horizon progression & uncertainty % increase (48h -> 14d); these live under Options
  await page.click('#hc-options-btn');
  // Only UTCI has a measured margin; the others have the rough estimate
  await expect(page.locator('#hc-margin-info')).toContainText('±2°C');
  await page.click('#hc-layer-mrt');
  const pct48 = Number((await page.locator('#hc-uncertainty-badge').innerText()).match(/(\d+)%/)?.[1] ?? 0);
  await page.click('#hc-horizon-14d');
  await page.waitForTimeout(1800);
  await page.keyboard.press('Escape');
  await page.click('#hc-calendar-btn');
  await page.click('#hc-calendar-days [data-day="10"]');
  // The calendar lists UTCI, so the map shows that layer
  await expect(page.locator('#hc-legend-title')).toHaveText('How hot it feels');
  await page.click('#hc-calendar-close');
  await page.click('#hc-options-btn');
  await expect(page.locator('#hc-margin-info')).toContainText('±2.5°C');
  await page.click('#hc-layer-mrt');
  await expect
    .poll(async () => Number((await page.locator('#hc-uncertainty-badge').innerText()).match(/(\d+)%/)?.[1] ?? 0))
    .toBeGreaterThan(pct48);

  // Climate horizons and the relocation score are no longer offered
  await expect(page.locator('#hc-horizon-2035, #hc-horizon-2050, #hc-tab-livability')).toHaveCount(0);

  // Toggle 3D mode
  await page.click('#hc-3d-btn');
  await expect(page.locator('#hc-3d-btn')).toHaveAttribute('aria-pressed', 'true');

  expect(pageErrors).toEqual([]);
});
