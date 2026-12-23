# 01 — Product Brief & Functional Requirements

## 1. Vision
Build a fast, visually refined, web-first interactive thermal map app that lets users explore **how hot or cold it actually feels** anywhere on Earth—starting with live and forecast **Universal Thermal Climate Index (UTCI)** and complementary temperature layers rendered as smooth, legible heatmaps with a clear, interactive legend.

Because consumer apps (Google Maps / Apple Maps) do not allow third-party plugins to inject custom layers inside their native apps, this project ships as a **standalone map web application (and installable PWA)** that delivers the familiar pan/zoom/search/satellite map experience while owning the full thermal visualization pipeline.

---

## 2. Target Users & Core Use Cases
- **Urban planners, architects & landscape designers:** Quickly inspect regional heat stress, thermal comfort bands, and diurnal peaks before committing to detailed microclimate studies.
- **Outdoor commuters, runners & event organizers:** Check *feels-like* thermal stress (UTCI, Heat Index, WBGT) across a metro area by hour over the next 48 hours.
- **Climate / environmental researchers & students:** Compare how dry-bulb air temperature differs from solar-adjusted Mean Radiant Temperature (MRT) and physiological UTCI across coastal, inland, and elevated terrain.

---

## 3. Staged Product Scope

### Phase 1 — v1 MVP (City & Regional Live/Forecast Thermal Maps)
1. **Interactive Slippy Map (Zero API Key Startup)**
   - Smooth pan, zoom, pitch/tilt, geolocation ("My Location"), and place search (geocoding).
   - Switchable map styles (Clean Light / Dark Slate / Satellite or Terrain hybrid) with road & city labels rendered **above** the thermal heatmap so geography stays legible.
2. **Multi-Layer Temperature Switcher**
   - **UTCI (Universal Thermal Climate Index, °C)** — default primary layer (continuous temperature ramp OR discrete 10-band physiological stress mode).
   - **Mean Radiant Temperature (Solar-Adjusted Outdoor MRT, °C)** — isolates radiant heat load from sun + sky + ground.
   - **Dry-Bulb Air Temperature (2 m, °C)** — baseline meteorological temperature.
   - **Heat Index / Apparent Temperature (°C)** — familiar humidity-adjusted feels-like reference.
   - **Wet-Bulb Temperature (°C)** — evaporative cooling limit indicator.
   - **Outdoor WBGT (Wet-Bulb Globe Temperature, °C)** — occupational/athletic heat-safety screening index.
   - **Dew Point Temperature (°C)** — mugginess/moisture indicator.
3. **Interactive Legend HUD**
   - Displays active metric title, units (°C / °F toggle), gradient colorbar with readable ticks, and—for UTCI—an expandable or toggleable **10-category thermal stress breakdown** (*Extreme Cold Stress* through *Extreme Heat Stress*).
   - Opacity slider and quick toggle between **Continuous Gradient** and **Discrete Stress Bands** (plus optional isoline contour lines).
   - Shows data timestamp, active spatial resolution note, and data source attribution.
4. **48-Hour Time Scrubber & Playback**
   - Hourly slider (Now through +48 hours, with Play/Pause animation) to watch daytime solar heating and nighttime cooling sweep across the map.
   - Instant layer switching without re-fetching weather data for the current viewport.
5. **Click / Hover Thermal Inspector**
   - Hovering shows a crisp live readout (`UTCI 36.4 °C — Strong Heat Stress`).
   - Clicking/tapping shows the value there; "Pin here" or the "Pin a place" button drops a pin and opens a compact **Thermal Breakdown Card** showing all constituent variables at that coordinate (`Air Temp`, `MRT`, `RH`, `Wind 10 m`, `Solar GHI/DNI`, `UTCI + Stress Category`, and a mini 24h UTCI sparkline).
6. **Honest Resolution & Validity Guardrails**
   - Clearly indicates when a metric is out of polynomial validity bounds (clamped + badge) or when zoom exceeds weather-grid resolution ("Regional weather scale (~1–11 km); street-level shading arrives in v2").

### Phase 2 — v2 (Street-Level 3D-Shaded Microclimate UTCI)
- Load 3D building footprints + heights (OpenStreetMap / Overture Maps) at high zoom (`z >= 15`).
- Compute real-time **solar shadow masks** and **Sky View Factor (SVF)** on the GPU to separate sunlit streets from shaded canyons.
- Recompute pixel-level **Solar MRT → UTCI** showing realistic 10–25 °C thermal differences between sunny and shaded sidewalks.
- Optional **Commercial Basemap Adapters** (Google Maps Platform or Apple MapKit JS) and **Backend Weather Tile Proxy** for high-traffic public deployment.

---

## 4. Explicit v1 Non-Goals (Keep MVP Focused)
- No user accounts, auth, or database in v1 (pure client-side SPA + browser cache; optional serverless proxy only if rate limits require it).
- No native iOS/Android App Store binaries in v1 (responsive mobile web + PWA first).
- No computational fluid dynamics (CFD) wind solving or building energy simulation inside the browser.
- No misleading "fake street-level precision" from coarse weather grids (do not fabricate sharp building shadows before Phase 2 geometry exists).

---

## 5. UX Layout Blueprint

```text
+-----------------------------------------------------------------------+
| [ Search city or coords... ] [ My Loc ]     [ Map Style ] [ °C | °F ] |
|                                                                       |
| +----------------------+                                              |
| | Layer Selector       |                                              |
| | (o) UTCI (Feels)     |                 INTERACTIVE MAP              |
| | ( ) Solar MRT        |          (Scalar Thermal Heatmap Layer       |
| | ( ) Air Temp (2m)    |           interleaved below map labels)      |
| | ( ) Heat Index       |                                              |
| | ( ) Wet-Bulb         |                          [ Pin ]             |
| | ( ) Outdoor WBGT     |                     +---------------------+  |
| | ( ) Dew Point        |                     | Inspector Card      |  |
| |----------------------|                     | 37.2°C Strong Heat  |  |
| | Mode: [Grad|Bands]   |                     | Ta 32.1 | MRT 51.4  |  |
| | Opacity: [====o--]   |                     | RH 68%  | Wind 2.1  |  |
| | [x] Contours         |                     | [24h sparkline]     |  |
| +----------------------+                     +---------------------+  |
|                                                                       |
| +-----------------------------------+  +---------------------------+  |
| | [>]  Today 14:00 Local            |  | UTCI (°C) — Strong Heat   |  |
| | |--------o----------------------| |  | [====COLORBAR GRADIENT===]|  |
| | Now            +24h          +48h |  | -20  0   9  26  32  38 46+|  |
| +-----------------------------------+  +---------------------------+  |
+-----------------------------------------------------------------------+
```

- **Mobile adaptation (`< 768px`):** Layer Selector and Inspector collapse into swipeable bottom sheets; Time Scrubber + compact Legend stack cleanly at the bottom without obscuring the map center.

---

## 6. v1 Acceptance Criteria
- [ ] First load renders a live MapLibre basemap + UTCI heatmap + legend with **zero API keys configured**.
- [ ] Switching between all 7 temperature layers updates the heatmap and legend in `< 100 ms` from cached grid data.
- [ ] Scrubbing the 48-hour timeline updates the heatmap smoothly at `>= 30 fps` without additional network calls.
- [ ] UTCI outputs pass unit tests against `pythermalcomfort` / `ladybug_comfort` reference vectors within `±0.1 °C`.
- [ ] Map labels (cities, roads, landmarks) remain crisp and readable over the heatmap at all opacity settings.
- [ ] Panning/zooming rapidly never triggers HTTP 429 floods (debounced fetch + snapped geographic cache).
