# 06 — Phased Implementation Roadmap

Build vertically in small, verifiable milestones. Never wire UI onto unvalidated thermal math, and never skip golden unit tests for UTCI.

---

## Phase 1 — v1 MVP (Global City & Regional Thermal Maps)

### Milestone 0 — Repo Scaffold & Keyless Basemap
**Goal:** Clean TypeScript/Vite app rendering a smooth MapLibre GL JS map with light/dark theme switching and zero API keys.
- [ ] Initialize Vite + React + TypeScript + Tailwind v4 + Zustand + Vitest.
- [ ] Implement `src/map/BasemapAdapter.ts` and `src/map/MapLibreAdapter.ts` using OpenFreeMap (`positron` / `liberty`) and dark style.
- [ ] Add `TopBar` with working **My Location** (browser Geolocation API), **Map Style** switcher, and **°C / °F** toggle.
- [ ] Verify clean `npm run typecheck`, `npm run build`, and zero console errors on desktop & mobile viewports.

### Milestone 1 — Pure Thermal Math Kernel + Golden Validation Tests
**Goal:** Scientifically accurate, zero-DOM thermal calculation engine verified against published references.
- [ ] Implement `src/thermal/psychrometrics.ts` (`es_kPa`, `dewPoint`, `wetBulbStull`).
- [ ] Implement `src/thermal/solar.ts` (solar altitude & azimuth from lat/lon/UTC).
- [ ] Implement `src/thermal/mrt.ts` (unified open-sky + `f_sun`/`svf` outdoor Solar MRT).
- [ ] Implement `src/thermal/utci.ts` (official Bröde et al. 2012 210-term polynomial + strict range clamping & flags + 10 UTCI stress categories).
- [ ] Implement `src/thermal/indices.ts` (Heat Index Rothfusz, Apparent Temp, Outdoor WBGT screening estimate).
- [ ] Implement `src/thermal/colormaps.ts` (256-entry RGBA LUTs for continuous & discrete modes across all 7 layers).
- [ ] Pass Vitest golden test suite (`tests/thermal/`) matching `pythermalcomfort` / `ladybug_comfort` within `±0.1 °C`.

### Milestone 2 — Live Weather Grid Pipeline, Snapping & Caching
**Goal:** Fast, rate-limit-safe Open-Meteo data ingestion with Web Worker batch solving.
- [ ] Implement `src/data/gridSnap.ts` (zoom-band snapping + **uniform Mercator Y spacing** + 1-cell padding + 64-point cap).
- [ ] Implement `src/data/openMeteoProvider.ts` (batch multi-coord fetch with `wind_speed_unit=ms`, `timezone=UTC`, `AbortController`, and 429 exponential backoff).
- [ ] Implement `src/data/cache.ts` (L1 memory LRU + L2 IndexedDB with 45-minute TTL).
- [ ] Wire `src/thermal/worker.ts` to transform raw Open-Meteo hourly arrays into compact `Float32Array` grids for all 48 hours × 7 metrics off the main thread.
- [ ] Implement `src/data/geocoder.ts` (debounced Photon place search in `TopBar`).

### Milestone 3 — GPU Scalar Heatmap, Dynamic Legend, Time Scrubber & Inspector
**Goal:** Full interactive thermal mapping experience matching the Product Brief.
- [ ] Implement `src/map/scalarFieldLayer.ts` (WebGL2 custom layer or `MapLibreOverlay` `BitmapLayer`) interleaved **before** the first symbol/label layer.
- [ ] Add `LayerPanel` (7 temperature layers, Continuous vs. Discrete Stress Bands toggle, Opacity slider, Isoline Contours toggle).
- [ ] Add `LegendHUD` (adaptive glass styling, crisp °C/°F ticks, **live hover cursor needle**, expandable 10-band UTCI stress reference, provenance & scale note).
- [ ] Add `TimeScrubber` (48-hour slider, Play/Pause animation at `>= 30 fps`, local time display).
- [ ] Add `HoverTooltip` (instant bilinear cursor readout) + `InspectorCard` (click-to-pin full variable breakdown, sun vs. shade quick toggle, 24h UTCI sparkline, high-precision single-point fetch).
- [ ] Add Marching Squares isoline contour overlay (`src/thermal/interpolate.ts`).

### Milestone 4 — Polish, Mobile UX, PWA & Deployment
**Goal:** Production-ready web app that feels native on phones and desktops.
- [ ] Responsive mobile bottom-sheet layout for `LayerPanel` and `InspectorCard`.
- [ ] Add PWA manifest + offline app-shell caching so users can *"Add to Home Screen"* on iOS & Android.
- [ ] Add URL hash sharing (`#layer=utci&lat=14.60&lng=120.98&z=11&h=14`) and PNG snapshot export (map + legend composited).
- [ ] Add Playwright E2E smoke test (`tests/e2e/map-smoke.spec.ts`) verifying map canvas, legend, layer switching, and click inspector.
- [ ] Deploy static build to Cloudflare Pages / Vercel / Netlify.

---

## Phase 2 — v2 Street-Level 3D-Shaded UTCI & Commercial Readiness

### Milestone 5 — 3D Buildings & GPU Solar Shadow / SVF Engine
- [ ] Enable 3D building footprints + heights at `z >= 15` (OpenFreeMap / Overture Maps building tiles).
- [ ] Render offscreen building heightfield / shadow map at current solar azimuth & altitude to compute per-pixel `f_sun ∈ [0, 1]` and Sky View Factor `svf ∈ [0, 1]`.
- [ ] Feed `(f_sun, svf)` into the existing `mrt.ts` + `utci.ts` pipeline (in GLSL / WebGPU) to reveal true 10–25 °C sunny vs. shaded street UTCI contrast.
- [ ] Add optional tree canopy / land-cover albedo mask (parks vs. asphalt) where OSM landuse/vegetation tags exist.

### Milestone 6 — Optional Commercial Basemaps & Production Weather Proxy
- [ ] Implement `GoogleMapsAdapter.ts` (`@deck.gl/google-maps`) and/or `AppleMapKitAdapter.ts` (`MapKit JS`) behind the existing `BasemapAdapter` interface if commercial basemaps are desired.
- [ ] Add a lightweight edge proxy (Cloudflare Worker / FastAPI) to hold commercial Open-Meteo or ERA5-HEAT credentials and share cached weather tiles across all users.
