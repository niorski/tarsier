# 07 — Metro Manila neighbourhood heatmap

## Goal
Tarsier is a heat map first. At a glance, an ordinary person sees **where** it is hot in Metro
Manila. Tapping a spot shows its number; pinning it opens the details and why it is hotter or cooler there.

## Why a second grid
Regional weather nodes are ~25 km apart with the whole metro in view, and ~9.5 km apart at street
zoom. They tell us how hot the hour is, not which neighbourhood is hotter. So the map uses two inputs:

| Input | Resolution | Changes | Source |
|---|---|---|---|
| Weather | regional | hourly | Open-Meteo (existing requests, never more) |
| Land grid | ~100 m | never (static file) | `pipeline/` → `public/data/metro-manila/` |

`src/thermal/fine.ts` interpolates the raw weather to each land cell, runs the existing urban heat
model on that cell, then computes the chosen metric.

**The forecast sets the level; land data only redistributes it.** The ~9 km forecast already
averages over the city's own land, so the solver subtracts the effect of the typical metro land cell.
Dense blocks read above the forecast and green areas below it, and the metro as a whole stays at the
forecast. Adding every cell's full effect would warm the whole metro and could push it into a higher
PAGASA level.

A third input, **satellite surface heat**, is a separate view. It is measured, does not change by the
hour, and is ground and roof temperature, not what people feel. It never feeds the forecast layers
until it has been calibrated.

**Surface heat is shown as a rank, never in degrees.** Converting the satellite reading to a
temperature needs the clarity of the air, which was not measured. Two plausible assumptions move the
typical value from 42 °C to 51 °C, but move a cell's rank by a median of 0.6 points out of 100. So
the value is the share (0–100 %) of the 17 cities' land that is cooler than the cell.

## Grid conventions
- Bounds are outer cell **edges**; values are at cell **centres** (weather grids differ: nodes sit on
  the bounds).
- Row 0 = south; rows are uniform in Mercator Y; row-major.
- Bounds stay inside `METRO_MANILA_BOUNDS` in `src/data/metroManila.ts` and cover all 17 cities.
- `NaN` = no data. Never fill gaps with invented values.

## Files in `public/data/metro-manila/`
Types and decoding: `src/data/metroManila.ts` (`MetroManilaManifest`).

| File | Content |
|---|---|
| `manifest.json` | bounds, size, encodings, scene count and years, sources |
| `land.binz` | gzip of 5 uint8 planes: building, impervious, vegetation, water (0–250 = 0–1), heightM |
| `surface-heat.binz` | gzip of 1 uint8 plane: 0 = no data, else rank % = `(v - 1) * 100 / 254` |
| `cities.geojson` | 17 LGUs, properties `name` ("Quezon City", "Pateros") and `psgc`; simplified |

Total download budget: 600 KB. Many users are on prepaid data.

## Functions in `src/thermal/fine.ts`
```ts
createFineSolver(land: FineLandGrid, reference = typicalLandCell(land)): FineSolver;
interface FineSolver {
  land: FineLandGrid;
  /** One hour, one metric. Same physics as runThermalGridComputation. */
  computeFrame(req: Omit<FineFrameRequest, 'type'>): FineFrame;
}
/** NaN-aware bilinear sample at cell centres; null outside bounds or where there is no data */
sampleFine(spec: FineGridSpec, values: Float32Array, lng: number, lat: number): number | null;
/** Land cell at a point as an UrbanMorphologyCell; null outside bounds */
fineMorphologyAt(land: FineLandGrid, lng: number, lat: number): UrbanMorphologyCell | null;
/** Why a point is hotter or cooler; null outside bounds or with missing weather */
explainFinePoint(land: FineLandGrid, weather: RawWeatherGridPayload, hourIndex: number,
  lng: number, lat: number): FinePointSummary | null;
```
Worker: `fine-land` stores the solver; `fine-frame` answers
`{ type: 'fine-computed', frame: FineFrame }` with transferred buffers.

## Map methods
See `BasemapAdapter`: `setFineOverlay` and `setCityBoundaries`. The surface heat view reuses
`setFineOverlay` with `metricId: 'surface_heat'`. Layer order, bottom to top: basemap, regional
overlay, fine overlay, natural features and roads as today, city outlines, labels.

## Store fields
`mapView`, `showCityOutlines`, `fineStatus`, `surfaceHeatInfo`, `inspected.cityName`,
`inspected.fine`, `inspected.surfaceHeatRank`. Components only read and set these. The controller
(`useThermalController.ts`) loads data, calls the solver, and pushes frames to the map.

## Wording rules
- The default colour is UTCI in the shade, in its heat stress classes (`UTCI_STRESS_CATEGORIES`), shaded inside each
  class. Heat index in PAGASA levels (`HEAT_INDEX_LEVELS`) is one of the options.
- Always say whether a UTCI number is for the shade or for direct sun, except when the two are equal.
- Neighbourhood detail is an **estimate from buildings, greenery and water**, not a measurement.
- Surface heat is a rank ("hotter than 85% of Metro Manila"). Never show it in °C or °F.
- Surface heat always says "Ground and roof temperature, not what you feel".
- Tarsier is not an official PAGASA product. Do not imply it is.
