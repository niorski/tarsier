"""Step 7: combine everything and write public/data/metro-manila/.

Run after landsat.py (fetch, grid), osm_tiles.py, osm_raster.py, worldcover.py, cities.py.
"""
import datetime
import gzip
import json

import numpy as np

import common as C
import composite as K
import worldcover as W

SCALE = 250  # land fractions are 0..250 for 0..1 (LAND_FRACTION_SCALE in src/thermal/fineTypes.ts)
DEFAULT_HEIGHT = 5.0  # OpenMapTiles render_height when OSM has neither height nor levels
KNOWN_SHARE_MIN = 0.2


def q(x):
    return np.clip(np.rint(np.nan_to_num(x) * SCALE), 0, SCALE).astype("uint8")


def land_planes():
    wc = W.load()
    osm = dict(np.load(C.CACHE / "osm_fractions.npz"))
    veg_wc = sum(wc[k] for k in ("tree", "shrub", "grass", "crop", "wetland", "mangrove"))
    water = np.clip(np.maximum(wc["water"], osm["water"]), 0, 1)
    building = np.clip(osm["building"], 0, 1)
    # Impervious = OSM buildings + roads (union), raised to WorldCover built-up where that is larger
    # (OSM is thin there), never above the non-water share, never below buildings.
    imperv = np.maximum(osm["impervious"], wc["built"])
    imperv = np.minimum(imperv, np.maximum(1 - water, building))
    imperv = np.maximum(imperv, building)
    veg = np.minimum(veg_wc, np.maximum(0, 1 - building - water))
    b8 = q(building)
    # Mean height: area-weighted mean of the footprints with a real OSM height. Where less than
    # KNOWN_SHARE_MIN of the footprint has one, blend with the default so a single tagged tower does
    # not stand for a whole cell of unknown buildings.
    ks = np.nan_to_num(osm["known_share"])
    hk = np.nan_to_num(osm["h_known_mean"])
    h = np.where(ks >= KNOWN_SHARE_MIN, hk, ks * hk + (1 - ks) * DEFAULT_HEIGHT)
    h8 = np.where(b8 > 0, np.clip(np.rint(h), 1, 255), 0).astype("uint8")
    return dict(building=b8, impervious=q(imperv), vegetation=q(veg), water=q(water), heightM=h8)


def surface_heat():
    r = K.run(verbose=False)
    comp, land = r["comp"], r["land"]
    wc = W.load()
    comp = np.where(wc["water"] >= 0.5, np.nan, comp)  # offsets are fitted over land; no value on water
    ok = np.isfinite(comp)
    lo, hi = float(np.nanmin(comp)), float(np.nanmax(comp))
    offset = float(np.floor(lo * 10) / 10)
    scale = float(np.ceil((hi - offset) / 254 * 1000) / 1000)
    v = np.where(ok, 1 + np.rint((comp - offset) / scale), 0).astype("uint8")
    return comp, v, offset, scale, r


def gz(path, data):
    with open(path, "wb") as f, gzip.GzipFile(fileobj=f, mode="wb", compresslevel=9, mtime=0) as g:
        g.write(data)


def main():
    planes = land_planes()
    land_bytes = b"".join(np.flipud(planes[k]).tobytes() for k in
                          ("building", "impervious", "vegetation", "water", "heightM"))
    gz(C.OUT / "land.binz", land_bytes)
    comp, v, offset, scale, r = surface_heat()
    gz(C.OUT / "surface-heat.binz", np.flipud(v).tobytes())
    dates = sorted(s["date"] for s in r["stats"])
    sel = [s for s in r["stats"]]
    t_utc = np.mean([int(s["centre_time_utc"][:2]) * 60 + int(s["centre_time_utc"][3:5]) for s in sel])
    local = (t_utc + 8 * 60) % (24 * 60)
    manifest = {
        "version": 1,
        "bounds": list(C.BOUNDS),
        "width": C.WIDTH,
        "height": C.HEIGHT,
        "land": {
            "file": "land.binz",
            "sources": [
                "OpenStreetMap contributors (ODbL) via OpenFreeMap vector tiles, z14: building footprints, heights, roads, water",
                "ESA WorldCover 10 m 2021 v200 (CC BY 4.0): built-up, vegetation and water cover",
            ],
        },
        "surfaceHeat": {
            "file": "surface-heat.binz",
            "offsetC": round(offset, 3),
            "scaleC": round(scale, 4),
            "sceneCount": len(sel),
            "firstYear": int(dates[0][:4]),
            "lastYear": int(dates[-1][:4]),
            "localTime": f"{int(local // 60):02d}:{int(local % 60):02d}",
            "sources": [
                "USGS Landsat 8 Collection 1 Level-1 band 10 (public domain), path 116 row 050, March-May, via Google Cloud public data",
            ],
        },
        "cities": {
            "file": "cities.geojson",
            "sources": [
                "faeldon/philippines-json-maps (MIT) from OCHA COD-AB, NAMRIA and PSA (CC BY-IGO), PSGC 2026-3q",
            ],
        },
    }
    (C.OUT / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False) + "\n")
    (C.CACHE / "selected_scenes.json").write_text(json.dumps(r["stats"], indent=1))
    np.savez_compressed(C.CACHE / "final.npz", comp=comp, n=r["n"], **planes)
    print(json.dumps(manifest["surfaceHeat"]))
    for f in sorted(C.OUT.iterdir()):
        print(f.name, f.stat().st_size)


if __name__ == "__main__":
    main()
