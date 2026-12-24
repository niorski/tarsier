# Tarsier: a heat map for Metro Manila

Tarsier shows **where it feels hot in Metro Manila, down to the neighbourhood**. Open it and you see a heat map. Tap a place for the numbers. Tap again for the reasons.

**Live app:** https://niorski.github.io/tarsier/

It is a free public-good and portfolio project. It is **not an official PAGASA product**; follow [PAGASA](https://www.pagasa.dost.gov.ph/) for warnings.

## From map to numbers

1. **The map.** Heat index in PAGASA's five levels (Comfortable, Caution, Extreme Caution, Danger, Extreme Danger), with shading inside each level so parks and dense blocks stand out.
2. **One tap.** How hot it feels at that spot. Tapping leaves nothing on the map.
3. **Pin a place.** Press "Pin here" on a tapped spot, or "Pin a place" and then the map. The card says what the level means, how much shade helps, and the best and hottest times to be outside.
4. **Why here?** Why the spot is hotter or cooler (packed buildings, pavement, few trees, water nearby), and every measurement behind it.

Green spaces are marked with an outline and small trees, never a colour fill: colour on this map always means heat.

A second layer, **Ground heat**, shows how hot the ground and roofs get, seen by satellite.

## How the map is made, and what it can't tell you

| Layer | How | Limits |
|---|---|---|
| Feels like | Live regional forecast (Open-Meteo, ECMWF ~9 km), adjusted on a ~100 m grid for buildings, pavement, greenery and water | An **estimate**, not a measurement. The forecast sets the overall level; land data only spreads it between neighbourhoods. Not yet checked against weather stations |
| Ground heat | 11 clear dry-season mornings from Landsat 8, 2013–2021 | A **rank** ("hotter than 85% of Metro Manila"), never degrees, and never what people feel |

Neighbourhood detail covers the 17 cities of Metro Manila. Elsewhere the app shows the regional forecast only. If the weather service is unavailable it says so; it never invents values.

The method, file formats and wording rules are in [docs/07-metro-manila-heatmap.md](docs/07-metro-manila-heatmap.md). The land and satellite files come from [pipeline/](pipeline/README.md).

## For experts

Under **Options**: UTCI, mean radiant temperature, outdoor WBGT (modelled screening estimate), apparent temperature, urban heat island, air temperature, wet-bulb and dew point; 3D buildings and terrain; forecast range up to 14 days with a rough "chance this is off" figure; contours; colour-blind friendly colours; and side-by-side comparison of places.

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

Rules for contributors are in [AGENTS.md](AGENTS.md).

## Sources

Open-Meteo and ECMWF (weather) · © OpenStreetMap contributors via OpenFreeMap (map, buildings, roads) · ESA WorldCover 2021 (greenery, water, built-up land) · USGS/NASA Landsat 8 (ground heat) · City outlines: NAMRIA and PSA through OCHA, via faeldon/philippines-json-maps
