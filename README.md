# Tarsier: a heat map for Metro Manila

Tarsier shows **where it feels hot in Metro Manila, down to the neighbourhood**. Open it and you see a heat map. Tap a place for the numbers. Tap again for the reasons.

**Live app:** https://niorski.github.io/tarsier/

It is a free public-good and portfolio project. It is **not an official PAGASA product**; follow [PAGASA](https://www.pagasa.dost.gov.ph/) for warnings.

## From map to numbers

1. **The map.** UTCI, a "feels like" temperature that counts heat, humidity, wind and sun, shown for the shade. The colours follow its heat stress classes, with shading inside each class so parks and dense blocks stand out.
2. **One tap.** How hot it feels at that spot, in the shade and in direct sun, and whether that is cooler or warmer than usual for the date and hour. Tapping leaves nothing on the map.
3. **Pin a place.** Press "Pin here" on a tapped spot, or "Pin a place" and then the map. The card also says what the level means, and the best and hottest times to be outside.
4. **Why here?** Why the spot is hotter or cooler (packed buildings, pavement, few trees, water nearby), and every measurement behind it.

Green spaces are marked with an outline and hand-drawn-style trees (painted by `scripts/trees/paint.py`), never a colour fill: colour on this map always means heat.

A second layer, **Ground heat**, shows how hot the ground and roofs get, seen by satellite.

## How the map is made, and what it can't tell you

| Layer | How | Limits |
|---|---|---|
| Feels like | Live regional forecast (Open-Meteo, ECMWF ~9 km), adjusted on a ~100 m grid for buildings, pavement, greenery and water | An **estimate**, not a measurement. The forecast, corrected to two weather stations, sets the overall level; land data only spreads it between neighbourhoods. The spread itself has not been checked against measurements |
| Ground heat | 11 clear dry-season mornings from Landsat 8, 2013–2021 | A **rank** ("hotter than 85% of Metro Manila"), never degrees, and never what people feel |

Neighbourhood detail covers the 17 cities of Metro Manila. Elsewhere the app shows the regional forecast only. If the weather service is unavailable it says so; it never invents values.

The method, file formats and wording rules are in [docs/07-metro-manila-heatmap.md](docs/07-metro-manila-heatmap.md). The land and satellite files come from [pipeline/](pipeline/README.md).

The correction to Metro Manila's weather stations, the "cooler or warmer than usual" line and the margin of error are explained, with test results, in [docs/08-forecast-margin.md](docs/08-forecast-margin.md). An hourly GitHub Actions job (`.github/workflows/station-data.yml`) reads the airport's latest reports for it.

## For experts

Under **Options**: the map in direct sun instead of shade; heat index in PAGASA's five levels, mean radiant temperature, outdoor WBGT (modelled screening estimate), apparent temperature, urban heat island, air temperature, wet-bulb and dew point; 3D buildings and terrain; forecast range up to 14 days with a rough "chance this is off" figure; contours; colour-blind friendly colours; and side-by-side comparison of places.

## How it is built

A static web app with no backend and no API keys: React, TypeScript, MapLibre and a WebGL heat layer, with the heat calculations in a web worker. It installs on a phone as an app.

```bash
npm install
npm run dev
```

```bash
npm run typecheck   # types
npm run test        # heat formulas against published values, data files, map maths
npm run build       # production build
npm run test:e2e    # browser tests (simulated weather)
```

GitHub runs these checks on every pull request and on `main`. When they all pass on `main`, it publishes the app to the live site (`.github/workflows/test-and-publish.yml`).

Rules for contributors are in [AGENTS.md](AGENTS.md).

## Sources

The app's **About** page explains how to read the map and how UTCI is worked out.

| What | Source | Licence |
|---|---|---|
| Weather | [Open-Meteo](https://open-meteo.com/) ([ECMWF model](https://open-meteo.com/en/docs/ecmwf-api), [ensemble](https://open-meteo.com/en/docs/ensemble-api)), [ECMWF](https://www.ecmwf.int/) | CC BY 4.0 |
| Map, buildings, roads | [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) via [OpenFreeMap](https://openfreemap.org/) | ODbL |
| Green space outlines | [Overture Maps](https://overturemaps.org/) ([attribution](https://docs.overturemaps.org/attribution/)), from OpenStreetMap | ODbL |
| Trees in green spaces | [Meta and WRI canopy height maps v2](https://registry.opendata.aws/dataforgood-fb-forestsv2/), imagery © 2016 Vantor | CC BY 4.0 |
| Weather station readings | [NOAA GHCNh](https://www.ncei.noaa.gov/products/global-historical-climatology-network-hourly), [US Aviation Weather Center](https://aviationweather.gov/) | Public domain |
| Greenery, water, built-up land | [ESA WorldCover 2021](https://esa-worldcover.org/en) | CC BY 4.0 |
| Ground heat | [Landsat 8](https://www.usgs.gov/landsat-missions/landsat-8), USGS and NASA | Public domain |
| City outlines | [NAMRIA and PSA through OCHA](https://data.humdata.org/dataset/cod-ab-phl), via [faeldon/philippines-json-maps](https://github.com/faeldon/philippines-json-maps) | CC BY-IGO, MIT |
| Backup and satellite map tiles | [CARTO](https://carto.com/attribution/), [Esri World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9) | Provider terms |

Methods: [PAGASA heat index](https://www.pagasa.dost.gov.ph/weather/heat-index) · [heat index formula](https://www.wpc.ncep.noaa.gov/html/heatindex_equation.shtml) · [UTCI](https://www.utci.org/) ([Bröde et al. 2012](https://doi.org/10.1007/s00484-011-0454-1)) · [Di Napoli et al. 2020](https://doi.org/10.1007/s00484-020-01900-5) · [Brutsaert 1975](https://doi.org/10.1029/WR011i005p00742) · [Stull 2011](https://doi.org/10.1175/JAMC-D-11-0143.1) · [Outdoor WBGT](https://www.osha.gov/otm/section-3-health-hazards/chapter-4) · [Oke 1982](https://doi.org/10.1002/qj.49710845502) · [Stewart and Oke 2012](https://doi.org/10.1175/BAMS-D-11-00019.1)
