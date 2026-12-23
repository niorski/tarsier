"""Step 4 (land): rasterise OSM buildings, roads and water from the cached z14 tiles.

Each tile is decoded and burned into a 5 m super-sampled raster (20 x 20 per 100 m cell), then
averaged. Buildings are clipped to the tile's own extent first so the tile buffers are not counted
twice (only matters for the statistics; burning into a mask is idempotent).
"""
import json
import math
import warnings

import mapbox_vector_tile as mvt
import numpy as np
import shapely
from rasterio import features
from rasterio.transform import from_origin
from shapely.geometry import shape

import common as C
import osm_tiles as T

warnings.filterwarnings("ignore", category=DeprecationWarning)
SS = 20  # super-sampling factor
SUB = C.CELL / SS
SH, SW = C.HEIGHT * SS, C.WIDTH * SS
# Real road widths (m) by OpenMapTiles class. ASSUMPTIONS (typical carriageway incl. shoulders),
# not measured. Paths, tracks, rail, ferries are ignored.
ROAD_WIDTH_M = {"motorway": 22, "trunk": 18, "primary": 14, "secondary": 12, "tertiary": 10,
                "minor": 7, "busway": 7, "raceway": 7, "service": 4}
M_PER_GROUND_M = C.CELL / C.CELL_GROUND_M  # Mercator metres per ground metre at 14.55 N
AIRFIELD_MARGIN_M = 150  # grass and shoulders around runways, taxiways and aprons (assumption)
DEFAULT_HEIGHT = 5  # OpenMapTiles render_height when OSM has neither height nor levels


def to_merc(geom, tx, ty, extent):
    ox, oy = T.tile_origin(tx, ty)
    k = T.TILE_M / extent
    def f(c):
        out = np.empty_like(c, dtype="float64")
        out[:, 0] = ox + c[:, 0] * k
        out[:, 1] = oy - c[:, 1] * k
        return out
    return shapely.transform(geom, f)


def tile_window(tx, ty):
    ox, oy = T.tile_origin(tx, ty)
    c0 = max(0, math.floor((ox - C.X0) / SUB))
    c1 = min(SW, math.ceil((ox + T.TILE_M - C.X0) / SUB))
    r0 = max(0, math.floor((C.Y1 - oy) / SUB))
    r1 = min(SH, math.ceil((C.Y1 - (oy - T.TILE_M)) / SUB))
    return r0, r1, c0, c1


def burn(shapes, r0, r1, c0, c1, dtype, out):
    if not shapes:
        return
    tf = from_origin(C.X0 + c0 * SUB, C.Y1 - r0 * SUB, SUB, SUB)
    a = features.rasterize(shapes, out_shape=(r1 - r0, c1 - c0), transform=tf, dtype=dtype, fill=0)
    view = out[r0:r1, c0:c1]
    np.maximum(view, a, out=view)


def main():
    bld = np.zeros((SH, SW), "uint16")   # 0 none, 1 building of unknown height, h+1 known height h
    road = np.zeros((SH, SW), "uint8")
    water = np.zeros((SH, SW), "uint8")
    opened = np.zeros((SH, SW), "uint8")  # mapped as open on purpose: airfields and cemeteries
    st = dict(tiles=0, buildings=0, area_m2=0.0, known_area_m2=0.0, known_n=0, default_n=0)
    ground = 1.0 / M_PER_GROUND_M**2  # Mercator m2 -> ground m2
    for tx, ty in T.tiles():
        raw = (T.DIR / f"{T.Z}_{tx}_{ty}.pbf").read_bytes()
        if not raw:
            continue
        st["tiles"] += 1
        d = mvt.decode(raw, y_coord_down=True)
        r0, r1, c0, c1 = tile_window(tx, ty)
        if r1 <= r0 or c1 <= c0:
            continue
        if "building" in d:
            ext = d["building"].get("extent", 4096)
            shapes = []
            for f in d["building"]["features"]:
                g = shape(f["geometry"])
                g = shapely.clip_by_rect(g, 0, 0, ext, ext)
                if g.is_empty or g.area == 0:
                    continue
                gm = to_merc(g, tx, ty, ext)
                h = f["properties"].get("render_height") or 0
                known = h > 0 and h != DEFAULT_HEIGHT
                val = int(min(h, 254)) + 1 if known else 1
                a = gm.area * ground
                st["buildings"] += 1
                st["area_m2"] += a
                if known:
                    st["known_area_m2"] += a
                    st["known_n"] += 1
                else:
                    st["default_n"] += 1
                shapes.append((gm, val))
            burn(shapes, r0, r1, c0, c1, "uint16", bld)
        if "transportation" in d:
            ext = d["transportation"].get("extent", 4096)
            shapes = []
            for f in d["transportation"]["features"]:
                p = f["properties"]
                if p.get("brunnel") == "tunnel":
                    continue
                w = ROAD_WIDTH_M.get(p.get("class"))
                if w is None:
                    continue
                g = shape(f["geometry"])
                if g.geom_type in ("LineString", "MultiLineString"):
                    gm = to_merc(g, tx, ty, ext).buffer(w * M_PER_GROUND_M / 2, cap_style="flat")
                else:  # road area polygons
                    gm = to_merc(g, tx, ty, ext)
                if not gm.is_empty:
                    shapes.append((gm, 1))
            burn(shapes, r0, r1, c0, c1, "uint8", road)
        if "water" in d:
            ext = d["water"].get("extent", 4096)
            shapes = []
            for f in d["water"]["features"]:
                if f["properties"].get("class") == "swimming_pool":
                    continue
                shapes.append((to_merc(shape(f["geometry"]), tx, ty, ext), 1))
            burn(shapes, r0, r1, c0, c1, "uint8", water)
        shapes = []
        for f in d.get("aeroway", {}).get("features", []):
            if f["properties"].get("class") in ("runway", "taxiway", "apron"):
                gm = to_merc(shape(f["geometry"]), tx, ty, d["aeroway"].get("extent", 4096))
                shapes.append((gm.buffer(AIRFIELD_MARGIN_M * M_PER_GROUND_M), 1))
        for f in d.get("landuse", {}).get("features", []):
            if f["properties"].get("class") == "cemetery":
                shapes.append((to_merc(shape(f["geometry"]), tx, ty, d["landuse"].get("extent", 4096)), 1))
        burn(shapes, r0, r1, c0, c1, "uint8", opened)

    def block_mean(a):
        return a.reshape(C.HEIGHT, SS, C.WIDTH, SS).mean(axis=(1, 3), dtype="float32")

    is_b = bld > 0
    known = bld > 1
    hk = np.where(known, bld.astype("float32") - 1, 0)
    n_known = known.reshape(C.HEIGHT, SS, C.WIDTH, SS).sum(axis=(1, 3))
    h_known_sum = hk.reshape(C.HEIGHT, SS, C.WIDTH, SS).sum(axis=(1, 3))
    n_all = is_b.reshape(C.HEIGHT, SS, C.WIDTH, SS).sum(axis=(1, 3))
    out = dict(
        building=block_mean(is_b.astype("uint8")),
        impervious=block_mean((is_b | (road > 0)).astype("uint8")),
        road=block_mean(road),
        water=block_mean(water),
        open_land=block_mean(opened),
        h_known_mean=np.where(n_known > 0, h_known_sum / np.maximum(n_known, 1), np.nan).astype("float32"),
        known_share=np.where(n_all > 0, n_known / np.maximum(n_all, 1), np.nan).astype("float32"),
    )
    np.savez_compressed(C.CACHE / "osm_fractions.npz", **out)
    (C.CACHE / "osm_stats.json").write_text(json.dumps(st))
    print(st)
    for k, v in out.items():
        print(k, float(np.nanmean(v)))


if __name__ == "__main__":
    main()
