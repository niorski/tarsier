# 02 — System Architecture & Tech Stack

## 1. Recommended Stack (v1)

| Layer | Technology | Why |
| :--- | :--- | :--- |
| **App Framework** | React 19 + TypeScript (strict) + Vite | Fast HMR, strong typing for scientific units, clean SPA/PWA build |
| **Styling & UI** | Tailwind CSS + Lucide icons | Crisp glassmorphism HUD panels, responsive desktop & mobile layouts |
| **State Management** | Zustand | Minimal boilerplate for active layer, timestamp, opacity, viewport, and inspector state |
| **Map Engine** | `maplibre-gl` (v5+) | Open-source WebGL2 vector map engine; free vector styles via OpenFreeMap; supports 3D extrusions for Phase 2 |
| **GPU Overlay** | `@deck.gl/core`, `@deck.gl/layers`, `@deck.gl/maplibre` (`MapLibreOverlay`) **or** custom MapLibre `CustomLayerInterface` WebGL2 shader | Smooth bilinear/bicubic scalar field interpolation interleaved **below** map labels (`beforeId`) |
| **Thermal Kernel** | Pure TypeScript module (`src/thermal/`) executed inside a **Web Worker** | Zero main-thread jank when computing 48 hours × N grid cells × 7 metrics |
| **Weather Data** | Open-Meteo Forecast API (multi-coordinate batch) | Free keyless non-commercial access, hourly solar (`GHI`/`DNI`/`DHI`), `Ta`, `RH`, `wind_speed_10m` |
| **Geocoding** | Photon (Komoot) or Nominatim (debounced) | Free OSM-backed place search without API keys |
| **Testing** | Vitest (unit & physics validation) + Playwright (E2E visual smoke) | Guarantees scientific correctness and unbroken map/legend rendering |

---

## 2. High-Level Data Flow

```mermaid
flowchart LR
    UI["HUD Controls\n(Layer, Time, Units, Opacity)"] --> Store["Zustand Store"]
    Map["Map Adapter\n(MapLibre GL JS)"] -- "debounced bounds + zoom" --> GridMgr["Grid Tile & Cache Manager"]
    GridMgr -- "snapped lat/lon grid" --> WeatherAPI["Weather Provider\n(Open-Meteo)"]
    WeatherAPI -- "hourly arrays" --> Cache["IndexedDB / Memory LRU Cache"]
    Cache --> Worker["Thermal Web Worker\n(SolarPos -> MRT -> UTCI/WBGT/HI)"]
    Worker -- "Float32Array grids\n(hour x metric)" --> Renderer["Scalar Field GPU Renderer\n(Interleaved below labels)"]
    Store --> Renderer
    Renderer --> Map
    Worker -- "point bilinear sample" --> Inspector["Hover Tooltip & Pin Inspector"]
    Store --> Legend["Dynamic Legend HUD"]
```

---

## 3. Basemap Adapter Pattern (Future-Proofing for Google Maps & Apple Maps)

Even though v1 launches on **MapLibre GL JS + OpenFreeMap** (free, keyless), keep all basemap-specific code behind a small adapter interface (`src/map/BasemapAdapter.ts`) so the thermal kernel, weather provider, legend, and HUD controls remain **100% provider-agnostic**.

```ts
// src/map/BasemapAdapter.ts
export interface ViewportBounds {
  west: number;
  south: number;
  east: number;
  north: number;
  zoom: number;
  center: [number, number]; // [lng, lat]
}

export interface ThermalGridOverlayInput {
  bounds: [number, number, number, number]; // [west, south, east, north]
  width: number;
  height: number;
  values: Float32Array;     // row-major scalar values in canonical °C (NaN = missing)
  metricId: string;
  colorMode: 'continuous' | 'categorical';
  opacity: number;
  showContours: boolean;
}

export interface BasemapAdapter {
  readonly providerId: 'maplibre' | 'google' | 'apple';
  mount(container: HTMLElement, initialCenter: [number, number], initialZoom: number): Promise<void>;
  unmount(): void;
  setStyle(theme: 'light' | 'dark' | 'satellite'): void;
  flyTo(lngLat: [number, number], zoom?: number): void;
  setThermalOverlay(input: ThermalGridOverlayInput | null): void;
  onViewportSettled(cb: (bounds: ViewportBounds) => void): () => void;
  onPointerMove(cb: (lngLat: [number, number] | null) => void): () => void;
  onClick(cb: (lngLat: [number, number], point: [number, number]) => void): () => void;
  onViewChange(cb: () => void): () => void;
}
```

### How Each Basemap Maps to This Adapter
1. **`MapLibreAdapter` (v1 Default):** Uses `maplibre-gl` + OpenFreeMap styles (`positron`, `liberty`, `dark`) and renders `ThermalGridOverlayInput` via a WebGL2 custom layer or `@deck.gl/maplibre` `MapLibreOverlay({ interleaved: true })` inserted directly before the first symbol/label layer.
2. **`GoogleMapsAdapter` (Optional Later):** Uses `@googlemaps/js-api-loader` + `@deck.gl/google-maps` (`GoogleMapsOverlay` over `WebGLOverlayView` with a Vector Map ID).
3. **`AppleMapKitAdapter` (Optional Later):** Uses Apple `MapKit JS` + a custom `TileOverlay` (drawing interpolated RGBA canvas tiles per `z/x/y` from the same `Float32Array` field).

---

## 4. Recommended Repository Structure

```text
thermal-maps/
├── AGENTS.md                        # Repo engineering & scientific guardrails
├── README.md
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
├── .env.example
├── docs/                            # Starter specifications (01..06)
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── store/
│   │   └── useMapStore.ts           # Active metric, hour index, units, opacity, pin state
│   ├── thermal/                     # PURE TS, zero DOM/Map dependencies (fully unit-tested)
│   │   ├── types.ts                 # MetricId, ThermalInputs, ThermalOutputs, ValidityFlags
│   │   ├── constants.ts             # UTCI stress thresholds, color stops, physical constants
│   │   ├── psychrometrics.ts        # Saturation vapor pressure, dew point, Stull wet-bulb
│   │   ├── solar.ts                 # Solar altitude/azimuth (NOAA/Spencer), clear-sky checks
│   │   ├── mrt.ts                   # Outdoor SolarCal / Thorsson-style MRT from GHI/DNI/DHI + Ta
│   │   ├── utci.ts                  # Bröde (2012) 210-term polynomial + validity clamping/flags
│   │   ├── indices.ts               # Heat Index (Rothfusz), Apparent Temp, Outdoor WBGT
│   │   ├── colormaps.ts             # Continuous & discrete RGBA LUT generators (1024-entry textures)
│   │   ├── interpolate.ts           # Bilinear/bicubic point sampling & Marching Squares contours
│   │   └── worker.ts                # Web Worker entry point for batch grid computation
│   ├── data/
│   │   ├── WeatherProvider.ts       # Provider interface
│   │   ├── openMeteoProvider.ts     # Batch multi-coord fetcher + call-weight guard + 429 retry
│   │   ├── gridSnap.ts              # Viewport -> snapped lat/lon grid quantization
│   │   ├── cache.ts                 # In-memory LRU + IndexedDB TTL cache (30–60 min)
│   │   └── geocoder.ts              # Photon / Nominatim search with debounce & abort
│   ├── map/
│   │   ├── BasemapAdapter.ts        # Provider-agnostic map interface
│   │   ├── MapLibreAdapter.ts       # v1 MapLibre GL JS + OpenFreeMap implementation
│   │   ├── scalarFieldLayer.ts      # WebGL2 / deck.gl interpolated heatmap + contour overlay
│   │   └── styles.ts                # Basemap style URLs & attribution definitions
│   └── components/
│       ├── MapCanvas.tsx            # Mounts BasemapAdapter & wires store subscriptions
│       ├── TopBar.tsx               # Search bar, My Location, Map theme, °C/°F toggle
│       ├── LayerPanel.tsx           # Metric switcher, Continuous/Bands toggle, Opacity, Contours
│       ├── LegendHUD.tsx            # Gradient/categorical colorbar, dynamic ticks, stress badge
│       ├── TimeScrubber.tsx         # 48h hourly slider + Play/Pause + Local/UTC time readout
│       ├── InspectorCard.tsx        # Clicked-point breakdown (Ta, MRT, RH, Wind, UTCI, sparkline)
│       └── HoverTooltip.tsx         # Lightweight cursor value readout
└── tests/
    ├── thermal/
    │   ├── utci.test.ts             # Golden tests vs pythermalcomfort / Bröde (2012)
    │   ├── mrt.test.ts              # Nighttime MRT (~sky temp), sunlit peak, boundary checks
    │   ├── indices.test.ts          # Heat Index, Wet-Bulb, WBGT, Apparent Temp benchmarks
    │   └── interpolate.test.ts      # Bilinear sampling & NaN edge handling
    └── e2e/
        └── map-smoke.spec.ts        # Playwright smoke test (renders canvas + legend + layer switch)
```

---

## 5. Phase 2 Architectural Evolution (Street-Level 3D-Shaded UTCI)

When you are ready for Phase 2 (`z >= 15`), the architecture extends cleanly without rewriting v1:
1. **3D Building Geometry Source:** Enable OpenFreeMap / Overture Maps `building` fill-extrusion tiles (height + footprint polygons).
2. **GPU Shadow & SVF Pass:** Render building footprints into an offscreen shadow-map / heightfield texture at the current solar altitude & azimuth to produce per-pixel:
   - `f_sun ∈ {0, 1}` (direct sun hit vs. building shadow)
   - `svf ∈ [0, 1]` (hemispherical Sky View Factor from horizon rays around each pixel)
3. **Microclimate Shader / Worker Pass:** Feed the regional weather grid (`Ta`, `RH`, `v_10m`, `DNI`, `DHI`, `GHI`) + per-pixel `(f_sun, svf)` into the exact same MRT + UTCI pipeline:
   - Shaded pixels zero out the direct shortwave beam (`DNI * 0`) and reduce diffuse sky view (`DHI * svf`), naturally producing realistic 10–25 °C lower MRT and lower UTCI on the shady side of the street.
4. **Optional Backend Proxy (Cloudflare Workers / FastAPI):** Only needed once you go public/commercial (to proxy a paid Open-Meteo/ECMWF key, share cached tiles across users, or serve pre-tiled ERA5-HEAT global rasters).
