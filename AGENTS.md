# AGENTS.md — Engineering Rules & Guardrails

Keep this file at the root of the new Thermal Maps repository. All contributors and coding agents must follow these rules.

## 1. Architecture & Boundaries
- **Keep `src/thermal/` 100% pure TypeScript** with zero DOM, React, MapLibre, or network imports so it runs identically in Web Workers and Vitest.
- **Keep all map SDK code inside `src/map/` behind `BasemapAdapter`**. React components and Zustand stores must never import `maplibre-gl` (or Google/Apple SDKs) directly.
- **Keep all weather API code inside `src/data/` behind `WeatherProvider`** so Open-Meteo can be swapped for a commercial API or backend proxy without touching UI or rendering code.

## 2. Non-Negotiable Scientific & Unit Guardrails
- **Canonical internal units only:** Temperature in `°C`, Relative Humidity in `% (0..100)`, Wind Speed at 10 m height in `m/s`, Vapor Pressure in `kPa`, Irradiance in `W/m²`. Convert to `°F` or `km/h` **only** at display formatting time.
- **Always pass `wind_speed_unit=ms` and `timezone=UTC`** on every Open-Meteo request (Open-Meteo defaults to `km/h`).
- **Never extrapolate the Bröde (2012) UTCI polynomial outside its valid domain:**
  - `Ta ∈ [-50, 50] °C`, `Tmrt - Ta ∈ [-30, 70] °C`, `v10 ∈ [0.5, 17.0] m/s`, `pa ∈ [0, 5.0] kPa`.
  - Always clamp calm wind `< 0.5 m/s` to `0.5 m/s`, clamp out-of-range inputs, and return explicit validity flags (`clamped`, `flags`) rather than silently emitting garbage values.
- **Never fabricate fake precision:** In v1 (regional weather grids), always disclose open-sky exposure and regional weather resolution (`~1–11 km`), and label Outdoor WBGT as a *modeled screening estimate*.
- **Metro Manila neighbourhood detail** (~100 m, `docs/07-metro-manila-heatmap.md`) is modelled from land data: label it an estimate. Satellite surface heat is a separate, measured layer: always label it ground and roof temperature, never feels-like.

## 3. Non-Negotiable Rendering & Rate-Limit Rules
- **NEVER use point-density `HeatmapLayer` (KDE) for temperature fields.** Temperatures are intensive scalar values, not point counts; always render them as an interpolated raster or WebGL scalar field (`scalarFieldLayer.ts`).
- **Always space grid rows uniformly in Mercator Y** when sampling viewport weather grids so linear texture sampling aligns accurately at all zoom levels.
- **Always interleave the thermal overlay below map text labels** (`firstLabelLayerId`) so city and street names remain sharp and readable.
- **Protect free API quotas:** Debounce viewport fetches (`>= 450 ms`), cancel stale requests via `AbortController`, cap grid requests at `<= 64` points, snap bounds to zoom-band grids, and cache results (L1 memory + L2 IndexedDB).

## 4. Verification Before Marking Any Task Done
1. `npm run typecheck` passes with zero errors.
2. `npm run test` passes, including all UTCI / MRT / psychrometric golden validation benchmarks.
3. `npm run build` succeeds cleanly.
4. Confirm in browser that labels render above the heatmap, hovering updates the legend needle smoothly, and switching metrics does not trigger duplicate API requests.
