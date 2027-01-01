import { expect, type Page } from '@playwright/test';

/**
 * The key's number changes, and the key changes size, while the forecast and neighbourhood detail load.
 * Waits until the forecast is in and the key has kept its words and its place for two seconds.
 */
export async function settled(page: Page): Promise<void> {
  const key = page.locator('#hc-legend-hud');
  // The address gains the hour once the forecast has loaded
  await expect(page).toHaveURL(/[&]t=/, { timeout: 15_000 });
  let last = '';
  let since = Date.now();
  await expect
    .poll(async () => {
      const now = (await key.innerText()) + JSON.stringify(await key.boundingBox());
      if (now !== last) [last, since] = [now, Date.now()];
      return Date.now() - since;
    }, { timeout: 20_000, intervals: [100] })
    .toBeGreaterThan(2000);
}
