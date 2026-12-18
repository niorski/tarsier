# Tarsier — Human Thermal Atlas

An interactive, keyless 3D web mapping application and installable PWA that visualizes how hot or cold it actually feels anywhere on Earth — combining **UTCI** and 8 complementary thermal layers, real-time **Urban Heat Island (UHI)** modeling from OpenFreeMap vector morphology, 3D buildings & terrain, explicit **projection error likelihood (`% likely off`)**, and actionable **Going-Out** & **Relocation Livability** tools.

**Live App:** https://niorski.github.io/tarsier/

---

## Key Capabilities

- **9 Thermal Layers**:
  - **UTCI** (Bröde et al. 2012 210-term polynomial with operational clamping, validity flags, and 10 stress categories — validated within `±0.05 °C` against `pythermalcomfort`)
  - **Solar Mean Radiant Temperature (MRT)**, **Outdoor WBGT** *(modeled screening estimate)*, **Heat Index** (NOAA Rothfusz), **Apparent Temp**, **Urban Heat Island (ΔT)**, **Air Temperature (2 m)**, **Wet-Bulb** (Stull 2011), and **Dew Point**
- **Urban Heat Island & 3D Microclimate**:
  - Samples real vector-tile `building`, `landuse`, `landcover`, `park`, and `water` geometry into an Oke / LCZ-informed canopy + radiant UHI model with wind and cloud damping.
  - 3D mode tilts the camera, renders 3D extruded buildings across all 4 styles (`Light`, `Detailed`, `Dark`, `Satellite`), supports keyless **AWS Terrarium 3D terrain**, syncs directional light to solar position, projects dynamic 3D shadows at high zoom, and raycasts 16-azimuth **Sky View Factor (SVF)** + building shade occlusion on clicked points.
- **Projection Uncertainty (`% likely off`) & Multi-Horizon Forecasts**:
  - Seamless switching across **48h**, **7d**, **14d** (31-member GFS Ensemble spread), and **2035 / 2050** (`SSP2-4.5` / `SSP5-8.5`) outlooks.
  - Displays explicit probability that true UTCI deviates by `> ±2.0 °C`, interactive error breakdown popover, `p10–p90` confidence cone, and WebGL2 cartographic uncertainty hatching.
- **Going-Out & Where-to-Move Decision Tools**:
  - Going-Out Advisor (best outdoor window, peak hazard window, Walk/Run/Commute ratings, sun-vs-shade cooling relief).
  - 0–100 Thermal Livability Score, 2035/2050 extreme-heat trajectory, and side-by-side 2–3 location comparison (`A / B / C`).

---

## Local Development

```bash
npm install
npm run dev
```

### Verification Commands

```bash
npm run typecheck   # Strict TypeScript check
npm run test        # Vitest physics, UTCI golden vectors & architecture boundary tests
npm run build       # Production build
npm run build:pages # Production build targeting /tarsier/ GitHub Pages subpath
npm run test:e2e    # Playwright end-to-end smoke suite
```
