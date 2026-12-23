"""Step 2 (land): download OpenFreeMap vector tiles (OpenStreetMap data) at z14 into the cache."""
import math
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import requests

import common as C

Z = 14
TILEJSON = "https://tiles.openfreemap.org/planet"
DIR = C.CACHE / "tiles"
DIR.mkdir(parents=True, exist_ok=True)
N = 2**Z
TILE_M = 2 * math.pi * C.R / N


def tile_range():
    x0 = int((C.X0 + math.pi * C.R) // TILE_M)
    x1 = int((C.X1 + math.pi * C.R) // TILE_M)
    y0 = int((math.pi * C.R - C.Y1) // TILE_M)
    y1 = int((math.pi * C.R - C.Y0) // TILE_M)
    return range(x0, x1 + 1), range(y0, y1 + 1)


def tile_origin(tx, ty):
    """Mercator coordinates of the tile's north-west corner."""
    return -math.pi * C.R + tx * TILE_M, math.pi * C.R - ty * TILE_M


def fetch(args):
    url_t, tx, ty = args
    f = DIR / f"{Z}_{tx}_{ty}.pbf"
    if f.exists():
        return f
    for attempt in range(5):
        r = requests.get(url_t.format(z=Z, x=tx, y=ty), timeout=60)
        if r.status_code == 200:
            f.write_bytes(r.content)
            return f
        if r.status_code in (204, 404):
            f.write_bytes(b"")
            return f
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"tile {tx},{ty}: HTTP {r.status_code}")


def tiles():
    xs, ys = tile_range()
    return [(tx, ty) for tx in xs for ty in ys]


if __name__ == "__main__":
    tj = requests.get(TILEJSON, timeout=60).json()
    url_t = tj["tiles"][0]
    print("tile url", url_t)
    jobs = [(url_t, tx, ty) for tx, ty in tiles()]
    print(len(jobs), "tiles")
    with ThreadPoolExecutor(4) as ex:
        for i, f in enumerate(ex.map(fetch, jobs)):
            if i % 50 == 0:
                print(i, f.name, f.stat().st_size, flush=True)
