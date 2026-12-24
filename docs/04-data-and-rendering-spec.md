# 04 — Data Pipeline, Caching & Map Rendering Specification

## 1. Weather Data Provider Contract (v1: Open-Meteo)

### Multi-Coordinate Batch Request
Open-Meteo supports querying an entire grid of coordinates in a single HTTP `GET` request by passing comma-separated `latitude` and `longitude` arrays:

```http
GET https://api.open-meteo.com/v1/forecast
  ?latitude=14.30,14.30,...,14.80
  &longitude=120.80,120.90,...,121.30
  &hourly=temperature_2m,relative_humidity_2m,wind_speed_10m,shortwave_radiation,direct_normal_irradiance,diffuse_radiation,cloud_cover
  &wind_speed_unit=ms
  &timezone=UTC
  &forecast_days=2
```

- **Required flags:**
  - `wind_speed_unit=ms` — **mandatory** (Open-Meteo defaults to `km/h`; omitting this breaks UTCI wind physics by 3.6×).
  - `timezone=UTC` — keeps solar position math (`solar.ts`) deterministic across all map locations; convert to local time only in the UI timeline display.
  - `forecast_days=2` — gives 48 hourly frames while keeping API call weight tiny.
- **Response shape:** When `>= 2` coordinates are passed, Open-Meteo returns a JSON **array** in the exact order of `(latitude[i], longitude[i])`. When `1` coordinate is passed, it returns a single JSON **object**—always normalize to an array in `openMeteoProvider.ts`.

### Call-Weight Budget & Rate-Limit Protection
Open-Meteo's free non-commercial tier (no API key) enforces per-IP weighted limits: **600 / min**, **5,000 / hr**, **10,000 / day**, weighted as:

$$\text{Weight} = n_{\text{locations}} \times \left(\frac{n_{\text{days}}}{14}\right) \times \left(\frac{n_{\text{variables}}}{10}\right)$$

With our v1 defaults (`7 × 7 = 49` grid points, `2` days, `7` hourly variables):

$$\text{Weight per viewport fetch} = 49 \times \frac{2}{14} \times \frac{7}{10} = \mathbf{4.9\text{ weighted calls}}$$

That yields **~2,000 uncached viewport refreshes per day** per IP on the free tier.

#### Mandatory Anti-Throttling Guardrails
1. **Viewport Debounce:** Wait `450 ms` after `moveend` before issuing a weather grid fetch.
2. **Request Cancellation:** Cancel stale in-flight fetches with `AbortController` whenever the user pans/zooms again.
3. **Snapped Geographic Grid (`src/data/gridSnap.ts`):**
   - Quantize viewport bounds onto fixed grid increments based on zoom band so small pans reuse cached data instead of re-fetching:
     - `z <= 5` (Continental): `8 × 8` grid, snapped to `2.0°`
     - `z 6–8` (Regional): `7 × 7` grid, snapped to `0.5°`
     - `z 9–11` (Metro): `7 × 7` grid, snapped to `0.1°`
     - `z >= 12` (City / District): `6 × 6` grid, snapped to `0.025°` *(display a subtle scale note when `z >= 14`: regional weather model scale ~1–11 km; street-level 3D shading comes in Phase 2)*
   - Pad bounds by 1 cell on all sides so slight panning never reveals hard heatmap edges.
   - **Hard cap:** Never send more than `64` coordinates in one batch request.
4. **Two-Tier Cache (`src/data/cache.ts`):**
   - **L1:** In-memory LRU cache (`max 32` grids) for instant back/forth zooming.
   - **L2:** `IndexedDB` cache keyed by `(provider, zoomBand, snappedBoundsKey, utcHourBucket)` with a **45-minute TTL**.
5. **Graceful `429` Handling:** On HTTP `429`, keep displaying the last valid grid, back off exponentially (`2s → 5s → 15s`), and show a non-intrusive toast (*"Weather API busy — showing cached data"*).

> **Licensing Reminder:** Open-Meteo's free endpoint is strictly for **non-commercial use** (CC BY 4.0 attribution required in map footer). Before commercial release, switch `VITE_WEATHER_API_BASE` to an Open-Meteo commercial API plan or a self-hosted Open-Meteo / backend proxy.

---

## 2. Why You MUST NOT Use a Point-Density `HeatmapLayer`

> **Architectural Rule:** Do **not** use MapLibre's built-in `heatmap` layer type or deck.gl's `HeatmapLayer` for temperatures.

Point-density layers perform **kernel density estimation (KDE)**—they *sum* overlapping point values. Two nearby points at `30 °C` would visually add up to `60 °C` when you zoom out, making the legend scientifically meaningless.

Temperature fields (`UTCI`, `MRT`, `Ta`, `WBGT`, etc.) are **intensive scalar fields** and MUST be rendered as an **interpolated raster / WebGL scalar field**.

---

## 3. GPU Scalar Field Rendering Architecture (`src/map/scalarFieldLayer.ts`)

### Mercator Projection Alignment (Critical for Zoomed-Out Accuracy)
Web Mercator (`EPSG:3857`) stretches latitude non-linearly near the poles. If you sample weather points at uniform *degrees* of latitude and slap them onto a flat rectangle, the heatmap drifts vertically at low zoom (`z < 7`).

**Clean Solution:** In `gridSnap.ts`, compute `mercatorY(south)` and `mercatorY(north)`, space the grid rows **uniformly in Mercator Y**, and invert `mercatorYToLat()` when building the Open-Meteo coordinate list. Now linear UV texture sampling on screen matches geographic coordinates **exactly at every zoom level** with zero shader distortion!

### Rendering Implementation Options

#### Option A (Recommended): MapLibre Custom WebGL2 Shader Layer (`CustomLayerInterface`)
- **How it works:**
  1. Upload the current hour's `W × H` `Float32Array` scalar grid as a `R32F` WebGL2 texture (with `OES_texture_float_linear` or manual smooth bicubic/bilinear sampling in GLSL so it works on **every** desktop & mobile GPU including Safari/iOS).
  2. Upload the active `1024 × 1` `RGBA8` colormap LUT texture (`src/thermal/colormaps.ts`), sampled at texel centres so level edges stay sharp.
  3. Fragment shader evaluates bicubic Catmull-Rom (or bilinear) temperature `T` from the grid texture, checks `isnan(T)`, normalizes `u = clamp((T - minT) / (maxT - minT), 0.0, 1.0)`, samples `color = texture(u_lut, vec2(u, 0.5))`, and outputs `vec4(color.rgb, color.a * u_opacity)`.
- **Why it is ideal:**
  - Switching between Continuous Gradient vs. Discrete UTCI Stress Bands, changing palettes, adjusting opacity, or scrubbing hours takes **`< 1 ms`** on the GPU.
  - Zero extra heavy bundle dependencies; plugs straight into `map.addLayer(customLayer, firstLabelLayerId)`.

#### Option B (Fastest Day-1 Prototype): `@deck.gl/maplibre` `MapLibreOverlay` + `BitmapLayer`
- Compute an upsampled `256 × 256` RGBA canvas from the `W × H` grid inside the Web Worker and render with:
  ```ts
  new MapLibreOverlay({
    interleaved: true,
    layers: [
      new BitmapLayer({
        id: 'thermal-scalar-bitmap',
        bounds: [west, south, east, north],
        image: bitmapImage,
        opacity,
        beforeId: firstLabelLayerId,
      }),
    ],
  });
  ```
- Easy to get running in an hour, and already sets up `deck.gl` if you later want 3D building extrusions or wind particle animations in Phase 2.

### Layer Stacking Order (Readability Rule)
Always insert the thermal overlay **before the first symbol/label layer** in the MapLibre style (`firstLabelLayerId = map.getStyle().layers.find(l => l.type === 'symbol')?.id`):

```text
Top    ▲  City / Street / POI Text Labels (crisp, never tinted by heatmap)
       │  Pinned Inspector Marker & Contour Labels
       │  Optional Isoline Contours (GeoJSON line layer, e.g. 26°C, 32°C, 38°C)
       │  Thermal Scalar Heatmap Layer (opacity 0.55–0.75)
       │  Roads, Water, Landuse, 3D Buildings (v2)
Bottom ▼  Map Background
```

---

## 4. Isoline Contours & Cursor Inspection

### Isoline Contours (`src/thermal/interpolate.ts`)
- Run lightweight **Marching Squares** on the `W × H` scalar grid in the Web Worker to emit a GeoJSON `FeatureCollection` of `LineString` contours at key thresholds:
  - UTCI contours: `-27, -13, 0, 9, 26, 32, 38, 46 °C`
  - General temperature contours: every `2 °C` or `5 °C` depending on viewport range.
- Render as a thin translucent MapLibre `line` layer (`#0f172a` on light theme, `#f8fafc` on dark theme, `line-opacity: 0.35`) with subtle `symbol` contour labels.

### Hover Readout & Click Inspector
- **On Pointer Move (`60 fps`, zero network calls):**
  - Convert cursor `(lng, lat)` to grid `(u, v)` in Mercator space and run `interpolateBilinear(activeGrid, u, v)`.
  - Update the cursor tooltip (`UTCI 35.8 °C • Strong Heat Stress`) AND move the live marker needle on `LegendHUD`.
- **On Click / Tap:** show the value at the spot (`MapPeek`), no pin and no network calls.
- **On Pin ("Pin here" or "Pin a place" then a tap):**
  - Immediately open `InspectorCard` using interpolated grid values for all 7 metrics + 48h sparkline (zero perceived latency).
  - In parallel, fire a single-coordinate Open-Meteo request (`weight = 0.1` calls) for that exact `(lat, lon)` to refine the card with exact local elevation and un-interpolated hourly values.

---

## 5. Free Basemap & Geocoding Defaults (Zero API Key)

| Service | Default URL / Source | Attribution Required |
| :--- | :--- | :--- |
| **Vector Basemap (Light)** | `https://tiles.openfreemap.org/styles/positron` | `© OpenFreeMap • © OpenMapTiles • © OpenStreetMap contributors` |
| **Vector Basemap (Detailed)** | `https://tiles.openfreemap.org/styles/liberty` | Same as above |
| **Vector Basemap (Dark)** | `https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json` *(or custom dark OpenFreeMap style)* | `© CARTO • © OpenStreetMap contributors` |
| **Place Search / Geocoder** | `https://photon.komoot.io/api/?q={query}&limit=5` (debounce `350 ms`) | `Search by Photon (OSM)` |
| **Weather Grid** | `https://api.open-meteo.com/v1/forecast` | `Weather data by Open-Meteo.com (CC BY 4.0)` |
