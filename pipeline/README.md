# Metro Manila neighbourhood data pipeline

Builds the static files in `public/data/metro-manila/` (contract: `docs/07-metro-manila-heatmap.md`,
decoding: `src/data/metroManila.ts`). The committed files are the output; you only need to re-run
this to change the data.

## Run

```sh
python3 -m venv venv && . venv/bin/activate && pip install -r pipeline/requirements.txt
export TARSIER_WORK=/some/scratch/dir        # downloads and caches (about 1 GB); never inside the repo
export CURL_CA_BUNDLE=/path/to/ca-bundle.crt # only if a proxy re-signs TLS
cd pipeline
python landsat.py fetch      # Landsat windows, 47 acquisitions (a few minutes)
python landsat.py grid       # per-scene surface temperature on the 100 m grid
python osm_tiles.py          # 264 vector tiles at z14, 4 at a time
python osm_raster.py         # buildings, roads, water to 5 m rasters, then 100 m fractions
python worldcover.py         # WorldCover class fractions
python cities.py             # city outlines (downloads a 94 MB zip once)
python build.py              # composite, quantise, write manifest.json, land.binz, surface-heat.binz
python green_spaces.py       # named green spaces from Overture Maps (about 1 minute; set SSL_CERT_FILE behind a proxy)
python trees.py              # after green_spaces.py: trees.binz and canopyPct (about 10 minutes)
python checks.py             # real-world checks and PNG previews (in $TARSIER_WORK)
```

## Grid

259 x 501 cells, about 100 m. Defined in Web Mercator (`common.py`) so rows are uniform in Mercator Y
and cells are square there (103.3 Mercator m = 100 m on the ground at 14.55 N; true size varies about
2% across the area). Bounds `[120.9, 14.34, 121.140373, 14.790024]` are outer cell edges, inside
`METRO_MANILA_BOUNDS`, and contain all 17 cities. Values sit at cell centres. Arrays are processed
north-up and flipped to row 0 = south when written.

## Sources and licences

| Data | Source | Licence |
|---|---|---|
| Buildings, roads, water | OpenStreetMap via OpenFreeMap vector tiles (z14, OpenMapTiles schema) | ODbL, (c) OpenStreetMap contributors |
| Vegetation, built-up, water | ESA WorldCover 10 m 2021 v200 | CC BY 4.0 |
| Surface heat | Landsat 8 Collection 1 Level-1, path 116 row 050, band 10 (plus 4, 5, BQA), Google Cloud public bucket `gcp-public-data-landsat` | USGS, public domain |
| Named green spaces | Overture Maps 2026-12-16.0, base theme `land_use` and `land` (all rows used come from OpenStreetMap) | ODbL, (c) OpenStreetMap contributors |
| Trees in green spaces | Meta / WRI Canopy Height Maps v2, about 1.2 m, zoom 10 tiles 1323031202 and 1323031220 (images 2018-2019) | CC BY 4.0 |
| City outlines | `faeldon/philippines-json-maps` release `geojson-hires` (PSGC 2026-3q). Repo is MIT; its boundaries come from OCHA COD-AB by NAMRIA and PSA | MIT for the repo; boundaries CC BY-IGO: credit NAMRIA and PSA through OCHA COD-AB |

## Method

### Land fractions (`land.binz`)
Five uint8 planes (0-250 = 0-1; heightM in whole metres), each 259 x 501, row 0 = south.

* **building**: OSM footprints burned into a 5 m raster (20 x 20 per cell), then averaged. Buildings
  are clipped to each tile's own extent first, so tile buffers are not counted twice.
* **impervious**: union of OSM buildings and roads (burned together, so overlap is not double
  counted), raised to the WorldCover built-up fraction where that is larger (OSM thin), capped at the
  non-water share, never below `building`. Road width is an assumption by class: motorway 22 m,
  trunk 18, primary 14, secondary 12, tertiary 10, minor 7, service 4; paths, tracks, rail, tunnels
  ignored.
* **vegetation**: WorldCover tree, shrub, grass, crop, wetland and mangrove, limited to what is left
  after buildings and water. Street trees over roads can therefore push `impervious + vegetation`
  above 1 (mean over land 1.00).
* **water**: larger of WorldCover water and OSM water polygons (ocean, rivers, lakes, ponds; pools
  skipped).
* **heightM**: area-weighted mean of footprints that have a real OSM height or level count
  (`render_height` other than the tile default of 5 m). Where less than 20% of a cell's building
  area has a real height, it is blended with the 5 m default in proportion to the unknown share, so
  one tagged tower does not stand for a whole cell. Where none is known the value is 5. 0 = no building.

### Surface heat (`surface-heat.binz`)
One uint8 plane: 0 = no data, else rank % = `(v - 1) * 100 / 254`: the share of the 17 cities' land
cells that are cooler than this cell. **It is a rank on purpose, not a temperature** (see Limits).

1. For each acquisition (47 unique dates, March-May 2013-2021, newest processing kept) read only the
   Metro Manila window from the cloud-optimised GeoTIFFs.
2. Mask fill, cloud, cloud shadow and cirrus at medium or high confidence from BQA, dilate by 4
   pixels (120 m).
3. Brightness temperature from band 10, emissivity from NDVI (Sobrino et al. 2004 threshold method,
   soil 0.9668, vegetation 0.9863 as used by Skokovic et al. 2014 and Yu et al. 2014; open water 0.990),
   then the **mono-window** atmospheric correction (Qin et al. 2001 with Landsat 8 constants of Wang
   et al. 2015: a = -62.7182, b = 0.4339, tau = 0.9184 - 0.0652 w, Ta = 17.9769 + 0.91715 T0).
   Atmospheric inputs are fixed assumptions (w = 4.5 g/cm2, T0 = 30 C), not measurements.
4. Average the clear 30 m pixels into 100 m cells (cell needs at least half clear).
5. Quality gate: a scene is kept only if it is clear over at least 40% of land and its clear
   open-water cells (WorldCover water > 99%) average at least 26 C. Manila Bay is about 28-31 C in
   these months, and many scenes read 16-24 C over water: haze or thin cloud that BQA missed.
   11 of 47 scenes pass.
6. Composite: scenes differ in warmth, so each gets an offset (its median difference from the
   composite over land it sees), the composite is the per-cell median of scene minus offset, the
   offsets are re-solved 6 times, and the result is shifted so the median offset is zero (a typical
   scene's level). At least 3 clear scenes per cell, otherwise no data. Nothing is filled. Open water
   (WorldCover water >= 50%) is no data, because offsets are fitted over land.
7. Replace each value by its rank among the land cells of the 17 cities. The intermediate degrees
   stay in the cache and are not published.

Retained scenes: 2013-04-25, 2015-03-30, 2015-05-01, 2016-04-17, 2016-05-03, 2018-03-06, 2018-05-09,
2019-03-25, 2019-04-26, 2021-05-01, 2021-05-17 (pass at about 10:16 local time).

### Named green spaces (`green-spaces.geojson`)
`green_spaces.py` keeps named parks, gardens, woodland, golf courses and cemeteries of 0.45 ha or
more that are at least half inside the 17 cities, plus a hand-picked list of campuses and clubs that
are green on the ground. Pieces with one name within 600 m become one place; shapes are simplified by
3 m, and parts and holes under 0.2 ha are dropped. The exclusion lists in the script record what was
removed after comparing outlines with satellite imagery (compounds, mall roofs, paved or bare lots,
strips too narrow to draw, cemeteries packed with tombs); re-check them when changing the release.
Outlines are only as accurate and complete as OpenStreetMap.

## Trees (`trees.binz`)

Gzipped, little-endian. Park `i` is feature `i` of `green-spaces.geojson`, so rebuild both together.

| Part | Fields |
|---|---|
| header, 8 bytes | `"TRE1"`, uint16 version (1), uint16 park count |
| park table, 12 bytes each | int32 lng0, int32 lat0 (1e-5 degrees), uint32 tree count |
| trees, 6 bytes each, park after park | uint16 dx, uint16 dy (1e-5 degrees), uint8 radius (0.1 m), uint8 height (m) |

`lng = (lng0 + dx) / 1e5`, `lat = (lat0 + dy) / 1e5`. Within a park the trees run from most to least
prominent (height x radius), in passes that first skip close neighbours, so any prefix of the list is
spread over the park: thin by drawing a prefix. A park nested in a larger one owns its ground: the
larger park has no trees there. `canopyPct` (share of the park's land under canopy of 3 m or more,
nested parks included) is a property of each outline; `green_spaces.py` removes it, so run `trees.py`
after it.

* A circle is a crown or a small clump, not a surveyed tree. Radius follows the measured height and
  is held close to the measured canopy, so lawns, fairways and roofs stay empty.
* The huge forest (La Mesa) is a sparse sample on its own budget; little parks are planted tighter.
* Buildings (OpenStreetMap footprints, grown 2.5 m) and mapped water are left out, except the
  mangroves of the Las Pinas-Paranaque wetland. Buildings missing from OpenStreetMap can carry trees.
* The canopy images date from 2018-2019. Places cleared or rebuilt since (Southlinks, part of the
  Quezon Memorial Circle) still show the trees they had.

## Limits (read before trusting numbers)

* **Surface heat is ground and roof temperature at about 10:15 on clear days, not air temperature or
  what people feel.** Landsat's thermal sensor is 100 m native, resampled to 30 m.
* **Degrees are not published because they could not be verified.** The transmittance formula is
  quoted from memory, was fitted for much drier air than Manila's, and is probably too high here.
  Lowering transmittance from 0.625 to 0.42 (a plausible value for humid tropical air) moves the land
  median from 42.4 to 51.2 C. Open water moves by under 2.5 C, so the water check cannot detect this.
* **The rank barely depends on it.** Between those two transmittances a cell's rank moves by a median
  of 0.6 points (99th percentile 3.3, maximum 4.0; correlation 0.999). To publish degrees later, check
  the formula against Wang et al. (2015) and use measured water vapour for each scene.
* Collection 1 band 10 has residual stray-light error (up to about 2 K), which can affect ranks of
  cells with similar temperatures.
* Cross-check: the split-window algorithm of Jimenez-Munoz et al. (2014) (bands 10 and 11) gave
  results 0.4 to 2.8 K warmer than the mono-window values on four scenes. It was not used because
  band 11 is less reliable in Collection 1 and the split window amplifies its error.
* Open water averaged 27.8 C across the 11 retained scenes (26.1 to 29.6), inside the expected
  27-32 C range, with the gate above applied.
* Cloud masking is imperfect in humid air; 36 of 47 scenes failed the gate. Cells
  keep at least 3 scenes (median 8).
* OSM footprints miss buildings in places. Where WorldCover built-up >= 50% (60,738 cells), OSM is
  nearly empty (< 2%) in 7.8% of them; worst in Caloocan (34% of its built-up cells). Left alone,
  those neighbourhoods would read up to about 2.7 C too cool in heat index. There `building` is
  **estimated** as built-up share x 0.40 (the median ratio in mapped cells), height 5 m. Airfields and
  cemeteries are left open. Partly mapped cells are not corrected, so `building` can still be low.
* Only 8.7% of OSM building footprint area has a real height or level count; the rest uses the tile
  default. Heights are therefore a rough guide, good for towers, weak for low-rise.
* City outlines are simplified with a 0.0002 degree (about 22 m) tolerance; the source has tiny
  slivers between some cities (the largest gap is about 0.01 km2).
