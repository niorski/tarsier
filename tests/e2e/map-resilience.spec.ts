import { expect, test } from '@playwright/test';
import { mockOpenMeteo } from './helpers/openMeteoMock';

test.describe('Tarsier basemap failover & zero-WebGL resilience', () => {
  test('fails over cleanly to CARTO CDN when tiles.openfreemap.org is blocked', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await mockOpenMeteo(page);

    let cartoRequests = 0;
    await page.route('**/*openfreemap.org/**', (route) => route.abort('failed'));
    page.on('request', (req) => {
      if (req.url().includes('basemaps.cartocdn.com')) {
        cartoRequests++;
      }
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    await expect(page.locator('#hc-map-canvas canvas')).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => cartoRequests, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
    await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });

    // Hover map to verify thermal grid computed and mounted smoothly on failover basemap
    const box = await page.locator('#hc-map-canvas').boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.5);
      await expect(page.locator('#hc-hover-tooltip')).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('#hc-legend-needle')).toBeVisible({ timeout: 15_000 });
    }

    expect(pageErrors).toEqual([]);
  });

  test('fails over cleanly to 2D Canvas renderer when maplibre-gl-worker.mjs is blocked', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await mockOpenMeteo(page);

    let rasterLabelTiles = 0;
    await page.route('**/maplibre-gl-worker.mjs*', (route) => route.abort('failed'));
    page.on('request', (req) => {
      if (req.url().includes('Gray_Reference') || req.url().includes('World_Boundaries_and_Places')) {
        rasterLabelTiles++;
      }
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    await expect(page.locator('#hc-map-canvas canvas.tarsier-canvas2d-fallback')).toBeVisible({
      timeout: 15_000,
    });
    await expect.poll(() => rasterLabelTiles, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
    await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 15_000 });

    const box = await page.locator('#hc-map-canvas').boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.5);
      await expect(page.locator('#hc-hover-tooltip')).toBeVisible({ timeout: 15_000 });
    }

    expect(pageErrors).toEqual([]);
  });

  test('automatically falls back to 2D Canvas renderer when WebGL2 is unavailable', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await mockOpenMeteo(page);

    // Simulate a browser with Hardware Acceleration / WebGL2 disabled
    await page.addInitScript(() => {
      const origGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        contextId: string,
        ...args: unknown[]
      ) {
        if (contextId === 'webgl2' || contextId === 'webgl' || contextId === 'experimental-webgl') {
          return null;
        }
        return (origGetContext as (...a: unknown[]) => unknown).call(this, contextId, ...args);
      } as typeof HTMLCanvasElement.prototype.getContext;
    });

    let baseTileCount = 0;
    let labelTileCount = 0;
    page.on('request', (req) => {
      if (req.url().includes('Gray_Base') || req.url().includes('World_Street_Map')) baseTileCount++;
      if (req.url().includes('Gray_Reference') || req.url().includes('World_Boundaries_and_Places')) {
        labelTileCount++;
      }
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    // Verify 2D Canvas fallback mounted cleanly with zero fatal error
    const fallbackCanvas = page.locator('#hc-map-canvas canvas.tarsier-canvas2d-fallback');
    await expect(fallbackCanvas).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Loading basemap…')).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(() => baseTileCount, { timeout: 12_000 }).toBeGreaterThanOrEqual(1);
    await expect.poll(() => labelTileCount, { timeout: 12_000 }).toBeGreaterThanOrEqual(1);

    // Wait for thermal overlay + tile render, verify non-blank canvas pixels, hover & click inspector
    const box = await fallbackCanvas.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.48);
      await expect(page.locator('#hc-hover-tooltip')).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('#hc-legend-needle')).toBeVisible({ timeout: 15_000 });

      await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.48);
      await page.click('#hc-peek-pin-btn');
      await expect(page.locator('#hc-inspector-card')).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('#hc-card-level')).toBeVisible();
    }

    // Verify canvas actually painted colorful non-solid thermal/basemap pixels
    const distinctColors = await page.evaluate(() => {
      const c = document.querySelector('#hc-map-canvas canvas.tarsier-canvas2d-fallback') as HTMLCanvasElement | null;
      if (!c) return 0;
      const ctx = c.getContext('2d');
      if (!ctx) return 0;
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      const seen = new Set<string>();
      for (let i = 0; i < data.length; i += 4 * 97) {
        seen.add(`${(data[i] ?? 0) >> 4},${(data[i + 1] ?? 0) >> 4},${(data[i + 2] ?? 0) >> 4}`);
        if (seen.size > 40) break;
      }
      return seen.size;
    });
    expect(distinctColors).toBeGreaterThan(8);

    expect(pageErrors).toEqual([]);
  });

  test('shows "no data" and no thermal values when Open-Meteo is unreachable (never invented data)', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    let forecastAttempts = 0;
    await page.route('**/*open-meteo.com/**', (route) => {
      forecastAttempts++;
      return route.abort('failed');
    });

    await page.goto('/#lat=14.5995&lng=120.9842&z=11.0', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#hc-map-canvas canvas')).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => forecastAttempts, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);

    const notice = page.locator('#hc-data-status-notice');
    await expect(notice).toBeVisible({ timeout: 15_000 });
    await expect(notice).toHaveAttribute('data-status', 'unavailable');
    await expect(page.locator('#hc-legend-hud')).not.toContainText(/climatology/i);

    // Hovering the map shows no thermal reading: there is no data to read
    const box = await page.locator('#hc-map-canvas').boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.5);
      await page.waitForTimeout(800);
      await expect(page.locator('#hc-hover-tooltip')).toHaveCount(0);
    }

    expect(pageErrors).toEqual([]);
  });
});
