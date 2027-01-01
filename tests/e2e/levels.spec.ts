import { expect, test, type Page } from "@playwright/test";
import { mockOpenMeteo } from "./helpers/openMeteoMock";
import { settled } from "./helpers/settled";

const START = "/#lat=14.5995&lng=120.9842&z=11.0";

async function loadMap(page: Page, hash = START) {
  const counters = await mockOpenMeteo(page);
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  let forecastRequests = 0;
  page.on("request", (req) => {
    if (req.url().includes("api.open-meteo.com/v1/forecast"))
      forecastRequests++;
  });
  await page.goto(hash, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#hc-map-canvas canvas")).toBeVisible({
    timeout: 15_000,
  });
  // The canvas exists before the map listens to taps
  await expect(page.getByText("Loading basemap…")).toHaveCount(0, { timeout: 15_000 });
  await expect
    .poll(() => counters.forecastOk, { timeout: 18_000 })
    .toBeGreaterThanOrEqual(1);
  await expect(page.getByText("Syncing…")).toHaveCount(0, { timeout: 12_000 });
  await settled(page);
  return { pageErrors, requestCount: () => forecastRequests };
}

interface Rect {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

async function visibleRects(
  page: Page,
  selectors: Record<string, string>,
): Promise<Rect[]> {
  const rects: Rect[] = [];
  for (const [name, sel] of Object.entries(selectors)) {
    const items = await page.locator(sel).all();
    for (const [i, item] of items.entries()) {
      if (!(await item.isVisible())) continue;
      const b = await item.boundingBox();
      if (b && b.width > 0 && b.height > 0) {
        rects.push({
          name: items.length > 1 ? `${name}#${i}` : name,
          x: b.x,
          y: b.y,
          w: b.width,
          h: b.height,
        });
      }
    }
  }
  return rects;
}

function overlaps(a: Rect, b: Rect): boolean {
  const e = 0.5;
  return (
    a.x + a.w - e > b.x &&
    b.x + b.w - e > a.x &&
    a.y + a.h - e > b.y &&
    b.y + b.h - e > a.y
  );
}

function expectNoOverlaps(rects: Rect[]) {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      expect(
        overlaps(rects[i]!, rects[j]!),
        `${rects[i]!.name} overlaps ${rects[j]!.name}: ${JSON.stringify(rects[i])} vs ${JSON.stringify(rects[j])}`,
      ).toBe(false);
    }
  }
}

function uncoveredShare(rects: Rect[], width: number, height: number): number {
  const step = 2;
  let free = 0;
  let total = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      total++;
      if (
        !rects.some(
          (r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h,
        )
      )
        free++;
    }
  }
  return free / total;
}

const PANELS = {
  topbar: "header > div",
  layerSwitch: "#hc-layer-switch > div",
  legend: "#hc-legend-hud",
  time: "#hc-time-panel",
  attribution: "#hc-attribution",
  card: "#hc-inspector-card",
};

test.describe("Three levels of detail", () => {
  test("a tap only reads the map; a pin is dropped when asked for", async ({
    page,
  }) => {
    await loadMap(page);
    const box = (await page.locator("#hc-map-canvas").boundingBox())!;
    const tap = (fx: number, fy: number) =>
      page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    const card = page.locator("#hc-inspector-card");
    const pins = page.locator(".hc-pin-marker");
    const peek = page.locator("#hc-map-peek");

    // A tap shows the number and leaves no pin
    await tap(0.45, 0.5);
    await expect(page.locator("#hc-peek-value")).toHaveText(/^\d+°C$/);
    await expect(card).toHaveCount(0);
    await expect(pins).toHaveCount(0);

    // Moving the map clears the readout
    await page.mouse.wheel(0, -200);
    await expect(peek).toHaveCount(0);

    // Pin mode can be cancelled, and then a tap still does not pin
    await page.click("#hc-pin-btn");
    await expect(page.locator("#hc-pin-btn")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator("#hc-pin-btn")).toHaveAttribute("aria-pressed", "false");
    await tap(0.45, 0.5);
    await expect(peek).toBeVisible();
    await expect(pins).toHaveCount(0);

    // Button, then tap: one pin, its card, and pin mode is off again
    await page.click("#hc-pin-btn");
    await tap(0.4, 0.45);
    await expect(card).toBeVisible();
    await expect(pins).toHaveCount(1);
    const place = await card.innerText();

    // Later taps leave the pin and its card alone
    await tap(0.3, 0.55);
    await expect(peek).toBeVisible();
    await expect(pins).toHaveCount(1);
    expect(await card.innerText()).toBe(place);

    // Closing the card takes the pin away
    await page.click("#hc-close-inspector-btn");
    await expect(pins).toHaveCount(0);
  });

  test("level 1 is a plain-word legend and time; level 2 is one tap; level 3 is a second tap", async ({
    page,
  }) => {
    const { pageErrors } = await loadMap(page);

    // Level 1: nothing tapped, no card, no expert controls
    await expect(page.locator("#hc-inspector-card")).toHaveCount(0);
    await expect(page.locator("#hc-options-panel")).toHaveCount(0);
    const legend = page.locator("#hc-legend-hud");
    for (const word of [
      "No stress",
      "Moderate",
      "Strong",
      "Very strong",
      "Extreme",
    ]) {
      await expect(legend).toContainText(word);
    }
    for (const range of ["26–32°C", "32–38°C", "38–46°C", "46°C+"]) {
      await expect(legend).toContainText(range);
    }
    await expect(legend).toContainText("UTCI heat stress, in the shade");
    await expect(legend).not.toContainText(/MRT|UHI|NWP/);
    // Time in words
    await expect(page.locator("#hc-time-label")).toHaveText(
      /^(Today|Tomorrow|[A-Z][a-z]{2}( [A-Z][a-z]{2} \d+)?), \d{1,2}(:\d{2})? (AM|PM)$/,
    );

    // Ranges follow the unit setting
    await page.click("#hc-unit-f");
    await expect(legend).toContainText("90–100°F");
    await expect(legend).toContainText("79–90°F");
    await page.click("#hc-unit-c");
    await expect(legend).toContainText("32–38°C");

    // The marker follows the pointer
    const box = (await page.locator("#hc-map-canvas").boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.48);
    await expect(page.locator("#hc-legend-needle")).toBeVisible({
      timeout: 5000,
    });

    // Level 2
    await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.48);
    await page.click("#hc-peek-pin-btn");
    const card = page.locator("#hc-inspector-card");
    await expect(card).toBeVisible({ timeout: 8000 });
    await expect(page.locator("#hc-inspector-place")).not.toHaveText("");
    await expect(page.locator("#hc-card-value")).toHaveText(/\d+°C/);
    await expect(page.locator("#hc-card-level")).toHaveText(
      /No heat stress|(Moderate|Strong|Very strong|Extreme) heat stress/,
    );
    await expect(page.locator("#hc-card-other")).toHaveText(/^In direct sun: \d+°C, .+ heat stress\.|^No sun at this hour/);
    await expect(card).toContainText("Best time to be outside");
    await expect(card).toContainText("Hottest time");
    await expect(page.locator("#hc-card-details")).toHaveCount(0);
    // Inside Metro Manila the button explains the neighbourhood, in plain words
    await expect(page.locator("#hc-card-more-btn")).toContainText(
      /Why is it (hotter|cooler|like this) here\?/,
    );

    // Level 3
    await page.click("#hc-card-more-btn");
    await expect(page.locator("#hc-card-details")).toBeVisible();
    await expect(page.locator("#hc-card-details")).toContainText(
      "All the numbers",
    );
    await expect(page.locator("#hc-why-reasons")).toContainText(
      /Tightly packed buildings|Lots of pavement|Few trees|Trees and grass|Close to water/,
    );
    await expect(page.locator("#hc-card-details")).not.toContainText(
      /NaN|undefined/,
    );
    await expect(page.locator("#hc-tab-going-out")).toBeVisible();
    await page.click("#hc-tab-uhi");
    await expect(page.locator("#hc-card-details")).toContainText(
      "Local Climate Zone",
    );

    await page.click("#hc-close-inspector-btn");
    await expect(card).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test("layer switch: Ground heat makes no extra weather requests and says what it is", async ({
    page,
  }) => {
    const { requestCount, pageErrors } = await loadMap(page);
    const before = requestCount();

    await expect(page.locator("#hc-view-feels-like")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.click("#hc-view-ground-heat");
    await expect(page.locator("#hc-view-ground-heat")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const legend = page.locator("#hc-legend-hud");
    await expect(legend).toContainText(
      "Ground and roof temperature, not what you feel",
    );
    await expect(legend).toContainText("Landsat 8");
    await expect(legend).toContainText(/20\d\d/);
    await expect(legend).toContainText("Cooler ground");
    await expect(legend).toContainText("Hotter ground");
    // A rank, never degrees
    await expect(legend).not.toContainText("°");
    // Slider does not apply to a layer that does not change by the hour
    await expect(page.locator("#hc-time-slider")).toHaveCount(0);

    await page.waitForTimeout(500);
    expect(requestCount()).toBe(before);

    // Tapping shows where the spot ranks, not a temperature
    const box = (await page.locator("#hc-map-canvas").boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.48);
    await page.click("#hc-peek-pin-btn");
    await expect(page.locator("#hc-inspector-card")).toBeVisible({
      timeout: 8000,
    });
    await expect(page.locator("#hc-card-level")).toContainText(
      /hotter than \d+% of Metro Manila|No satellite reading here/,
    );
    await expect(page.locator("#hc-card-value")).not.toContainText("°");
    await page.click("#hc-close-inspector-btn");

    await page.click("#hc-view-feels-like");
    await expect(page.locator("#hc-time-slider")).toBeVisible();
    await expect(legend).toContainText("How hot it feels");
    expect(pageErrors).toEqual([]);
  });

  test("says when neighbourhood detail is ready", async ({ page }) => {
    await loadMap(page);
    await expect(page.locator("#hc-fine-status")).toHaveAttribute(
      "data-status",
      "ready",
    );
    await expect(page.locator("#hc-legend-hud")).toContainText(
      "Neighbourhood detail is an estimate from buildings, trees and water.",
    );
  });

  test("says honestly when the view is outside Metro Manila, including for Ground heat", async ({
    page,
  }) => {
    await loadMap(page, "/#lat=35.68&lng=139.76&z=9.0");
    const status = page.locator("#hc-fine-status");
    await expect(status).toHaveAttribute("data-status", "outside");
    await expect(status).toContainText("Regional forecast only");
    await page.click("#hc-view-ground-heat");
    await expect(page.locator("#hc-ground-nodata")).toContainText(
      "No ground heat data for this view",
    );
  });

  test("expert controls sit behind one named button and work with a keyboard", async ({
    page,
  }) => {
    await loadMap(page);
    const options = page.locator("#hc-options-btn");
    await expect(options).toContainText("Options");
    await expect(options).toHaveAttribute("aria-expanded", "false");
    await options.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#hc-options-panel")).toBeVisible();
    for (const id of [
      "#hc-outlines-toggle",
      "#hc-contours-toggle",
      "#hc-hatch-toggle",
      "#hc-mode-continuous",
      "#hc-opacity-slider",
      "#hc-3d-btn",
      "#hc-exposure-sun",
      "#hc-horizon-14d",
      "#hc-margin-info",
      "#hc-layer-utci",
    ]) {
      await expect(page.locator(id), id).toBeAttached();
    }
    await expect(page.locator("#hc-outlines-toggle")).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(page.locator("#hc-options-panel")).toHaveCount(0);
  });

  test("tap targets are at least 44 px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loadMap(page);
    for (const sel of [
      "#hc-options-btn",
      "#hc-my-location-btn",
      "#hc-view-feels-like",
      "#hc-view-ground-heat",
      "#hc-unit-c",
      "#hc-unit-f",
      "#hc-play-btn",
      "#hc-legend-more-toggle",
    ]) {
      const b = (await page.locator(sel).boundingBox())!;
      expect(b.height, `${sel} height`).toBeGreaterThanOrEqual(43.5);
      expect(b.width, `${sel} width`).toBeGreaterThanOrEqual(43.5);
    }
  });
});

test.describe("Layout without overlaps", () => {
  const sizes: Array<[number, number]> = [
    [360, 740],
    [390, 844],
    [768, 1024],
    [1440, 900],
  ];

  for (const [width, height] of sizes) {
    test.describe(`${width} x ${height}`, () => {
      // Phones have touch and no hover; wide screens have a mouse
      test.use({
        viewport: { width, height },
        hasTouch: width < 768,
        isMobile: width < 768,
      });

      test("key, slider, card and credits do not overlap", async ({ page }) => {
        const { pageErrors } = await loadMap(page);

        let rects = await visibleRects(page, PANELS);
        expect(rects.map((r) => r.name)).toEqual(
          expect.arrayContaining([
            "legend",
            "time",
            "attribution",
            "layerSwitch#0",
            "topbar#0",
          ]),
        );
        expectNoOverlaps(rects);
        for (const r of rects) {
          expect(r.x, `${r.name} inside viewport`).toBeGreaterThanOrEqual(0);
          expect(r.x + r.w, `${r.name} inside viewport`).toBeLessThanOrEqual(
            width + 0.5,
          );
          expect(r.y + r.h, `${r.name} inside viewport`).toBeLessThanOrEqual(
            height + 0.5,
          );
        }

        if (width === 390) {
          const free = uncoveredShare(rects, width, height);
          expect(
            free,
            `uncovered share ${free.toFixed(3)} with ${JSON.stringify(rects.map((r) => [r.name, Math.round(r.w), Math.round(r.h)]))}`,
          ).toBeGreaterThanOrEqual(0.7);
        }

        // After a tap: the card joins the stack and still nothing overlaps
        const box = (await page.locator("#hc-map-canvas").boundingBox())!;
        await page.mouse.click(
          box.x + box.width * 0.55,
          box.y + box.height * 0.45,
        );
        await page.click("#hc-peek-pin-btn");
        await expect(page.locator("#hc-inspector-card")).toBeVisible({
          timeout: 8000,
        });
        await page.waitForTimeout(200);
        rects = await visibleRects(page, PANELS);
        expectNoOverlaps(rects);

        // Level 3 stays inside the screen and still does not overlap
        await page.click("#hc-card-more-btn");
        await page.waitForTimeout(300);
        rects = await visibleRects(page, PANELS);
        expectNoOverlaps(rects);
        const card = rects.find((r) => r.name === "card")!;
        expect(card.y).toBeGreaterThanOrEqual(0);

        // The options sheet fits the screen
        await page.click("#hc-close-inspector-btn");
        await page.click("#hc-options-btn");
        const panel = (await page.locator("#hc-options-panel").boundingBox())!;
        expect(panel.x).toBeGreaterThanOrEqual(0);
        expect(panel.x + panel.width).toBeLessThanOrEqual(width + 0.5);
        expect(panel.y + panel.height).toBeLessThanOrEqual(height + 0.5);

        expect(pageErrors).toEqual([]);
      });
    });
  }
});

test.describe("The card and the map stay in step", () => {
  // The offline worker fetches data files itself, out of reach of page.route
  test.use({ serviceWorkers: "block" });

  const setHour = (page: Page, value: number) =>
    page.locator("#hc-time-panel input[type=range]").evaluate((el, v) => {
      const input = el as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(v));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
  const tap = async (page: Page, x = 700, y = 420) => {
    await page.mouse.move(x, y);
    await page.mouse.click(x, y);
    await page.click("#hc-peek-pin-btn");
    await expect(page.locator("#hc-inspector-card")).toBeVisible();
    await page.waitForTimeout(400);
  };
  /** UTCI shown under the pointer, in whole degrees like the card */
  const hovered = async (page: Page) => {
    await page.mouse.move(690, 410);
    await page.mouse.move(700, 420);
    await page.waitForTimeout(250);
    const text = (await page.locator("#hc-hover-tooltip").textContent()) ?? "";
    return Number(text.match(/-?\d+/)![0]);
  };
  const cardValue = async (page: Page) =>
    Number(((await page.locator("#hc-card-value").textContent()) ?? "").match(/-?\d+/)![0]);

  test("moving the slider updates everything on an open card", async ({ page }) => {
    await loadMap(page);
    await setHour(page, 12);
    await tap(page);
    await setHour(page, 26);
    await page.waitForTimeout(500);
    const moved = await page.locator("#hc-inspector-card").innerText();
    await page.locator("#hc-close-inspector-btn").click();
    await tap(page);
    expect(moved).toBe(await page.locator("#hc-inspector-card").innerText());
  });

  test("a longer forecast range keeps the open card and the map equal", async ({ page }) => {
    await loadMap(page);
    await tap(page);
    await page.click("#hc-options-btn");
    await page.getByRole("button", { name: /14d/ }).click();
    await expect(page.getByText("Syncing…")).toHaveCount(0, { timeout: 12_000 });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1200);
    // Both are rounded, so they can differ by one
    expect(Math.abs((await hovered(page)) - (await cardValue(page)))).toBeLessThanOrEqual(1);
  });

  test("zooming out never leaves an old hour painted over Manila", async ({ page }) => {
    await loadMap(page, "/#lat=14.5995&lng=120.9842&z=8.4");
    await setHour(page, 5); // 1 PM
    await expect(page.locator("#hc-fine-status")).toHaveAttribute("data-status", "ready");
    await page.mouse.move(720, 450);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 240);
    await expect(page.locator("#hc-fine-status")).toHaveAttribute("data-status", "outside", { timeout: 10_000 });
    const read = async (hour: number) => {
      await setHour(page, hour);
      await page.waitForTimeout(400);
      return page.locator("#hc-hover-tooltip").textContent();
    };
    await page.mouse.move(721, 451);
    expect(await read(5)).not.toBe(await read(20)); // and 4 AM
  });

  test("the space bar presses the focused button instead of starting playback", async ({ page }) => {
    await loadMap(page);
    await page.locator("#hc-options-btn").focus();
    await page.keyboard.press("Space");
    await expect(page.locator("#hc-options-panel")).toBeVisible();
    await expect(page.locator("#hc-play-btn")).toHaveAttribute("aria-label", /Play/);
    await page.keyboard.press("Escape");
    await expect(page.locator("#hc-options-btn")).toBeFocused();
  });

  test("a tap made before the land file arrives is completed when it does", async ({ page }) => {
    let release = () => {};
    const tapped = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/data/metro-manila/land.binz", async (route) => {
      await tapped;
      await route.continue();
    });
    const { requestCount } = await loadMap(page);
    await expect(page.locator("#hc-fine-status")).toHaveAttribute("data-status", "loading");
    const before = requestCount();
    await tap(page);
    release();
    await expect(page.locator("#hc-fine-status")).toHaveAttribute("data-status", "ready", { timeout: 10_000 });
    await expect(page.locator("#hc-inspector-place")).not.toContainText("°");
    expect(requestCount()).toBe(before);
  });

  test("a shared link opens at its hour, and follows the map", async ({ page }) => {
    const t = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 13);
    await loadMap(page, `${START}&t=${t}`);
    await expect.poll(() => page.evaluate(() => window.location.hash)).toContain(`t=${t}`);
    await page.mouse.move(640, 360);
    await page.mouse.down();
    await page.mouse.move(500, 300, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => window.location.hash)).not.toContain("lng=120.9842");
  });
});
