"""Step 6: city (LGU) outlines of Metro Manila from faeldon/philippines-json-maps (release zip).

The repository is MIT. Its boundaries come from OCHA's COD-AB (NAMRIA and PSA), licence CC BY-IGO,
matched to PSGC 2026-3q codes. We use the high-resolution GeoJSON from the latest release (the
medium files in latest/ keep too few vertices). The 17 polygons are then simplified together with
shapely.coverage_simplify (GEOS), which keeps shared borders identical on both sides, and rounded to
5 decimals (~1 m).
"""
import io
import json
import zipfile

import requests
import shapely
from shapely.geometry import mapping, shape

import common as C

ZIP_URL = "https://github.com/faeldon/philippines-json-maps/releases/latest/download/geojson-hires.zip"
MEMBER = "geojson/provdists/hires/municities-provdist-{code}.0.1.json"
TOLERANCE_DEG = 0.0002  # about 22 m
# NCR districts holding the 16 cities and 1 municipality (PSGC 2026-3q)
DISTRICTS = ["1303900000", "1307400000", "1307500000", "1307600000"]


def clean_name(n):
    n = n[len("City of "):] if n.startswith("City of ") else n
    return n[:-len(" City")] if n.endswith(" City") and n != "Quezon City" else n


def ring(r):
    out = []
    for x, y in r:
        p = [round(x, 5), round(y, 5)]
        if not out or out[-1] != p:
            out.append(p)
    return out


def polygon(rings):
    rs = [ring(r) for r in rings]
    return [r for r in rs if len(r) >= 4]


def load_features():
    z = C.CACHE / "geojson-hires.zip"
    if not z.exists():
        z.write_bytes(requests.get(ZIP_URL, timeout=600).content)
    feats = []
    with zipfile.ZipFile(z) as zf:
        for code in DISTRICTS:
            feats += json.loads(zf.read(MEMBER.format(code=code)))["features"]
    return feats


def build():
    feats = load_features()
    geoms = [shape(f["geometry"]) for f in feats]
    simple = shapely.coverage_simplify(geoms, TOLERANCE_DEG)
    out = []
    for f, g in zip(feats, simple):
        p = f["properties"]
        m = mapping(g)
        polys = [m["coordinates"]] if m["type"] == "Polygon" else m["coordinates"]
        polys = [pp for pp in (polygon(poly) for poly in polys) if pp]
        geom = ({"type": "Polygon", "coordinates": polys[0]} if len(polys) == 1
                else {"type": "MultiPolygon", "coordinates": polys})
        out.append({"type": "Feature",
                    "properties": {"name": clean_name(p["adm3_en"]), "psgc": str(p["adm3_psgc"])},
                    "geometry": geom})
    out.sort(key=lambda f: f["properties"]["name"])
    return {"type": "FeatureCollection", "features": out}


if __name__ == "__main__":
    fc = build()
    out = C.OUT / "cities.geojson"
    out.write_text(json.dumps(fc, separators=(",", ":"), ensure_ascii=False))
    print(len(fc["features"]), "cities", out.stat().st_size, "bytes")
    print([f["properties"]["name"] for f in fc["features"]])
