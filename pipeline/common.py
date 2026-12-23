"""Shared grid definition and paths for the Metro Manila pipeline.

The grid is defined in Web Mercator (EPSG:3857) so that rows are uniform in Mercator Y, which is
what the app expects. Cell size is chosen so a cell is ~100 m on the ground at 14.55 N.
Arrays inside the pipeline are kept NORTH-UP (row 0 = north) and flipped only when written.
"""
import math
import os
import tempfile
from pathlib import Path

import numpy as np
from rasterio.transform import from_origin

# Work directory (downloads, caches, intermediate arrays, previews). Never inside the repo.
WORK = Path(os.environ.get("TARSIER_WORK", Path(tempfile.gettempdir()) / "tarsier-pipeline"))
CACHE = WORK / "cache"
OUT = Path(__file__).resolve().parent.parent / "public" / "data" / "metro-manila"
for p in (CACHE, OUT):
    p.mkdir(parents=True, exist_ok=True)

R = 6378137.0
CELL_GROUND_M = 100.0
REF_LAT = 14.55
WEST, EAST = 120.90, 121.14
SOUTH, NORTH_WANTED = 14.34, 14.79


def merc_x(lng):
    return R * math.radians(lng)


def merc_y(lat):
    return R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def lat_from_y(y):
    return math.degrees(2 * math.atan(math.exp(y / R)) - math.pi / 2)


# Cell size in Mercator metres: 100 m on the ground at REF_LAT.
CELL = CELL_GROUND_M / math.cos(math.radians(REF_LAT))
WIDTH = round((merc_x(EAST) - merc_x(WEST)) / CELL)
HEIGHT = math.ceil((merc_y(NORTH_WANTED) - merc_y(SOUTH)) / CELL)
X0 = merc_x(WEST)
Y0 = merc_y(SOUTH)
X1 = X0 + WIDTH * CELL
Y1 = Y0 + HEIGHT * CELL
# Bounds as written to the manifest (6 decimals). Rows are uniform in Mercator Y between them.
BOUNDS = (
    round(WEST, 6),
    round(SOUTH, 6),
    round(math.degrees(X1 / R), 6),
    round(lat_from_y(Y1), 6),
)
# North-up affine transform of the grid in EPSG:3857
TRANSFORM = from_origin(X0, Y1, CELL, CELL)
CRS = "EPSG:3857"


def cell_centres():
    """lng, lat of cell centres in north-up order (row 0 = north)."""
    lng = (X0 + (np.arange(WIDTH) + 0.5) * CELL) / R * 180 / math.pi
    ys = Y1 - (np.arange(HEIGHT) + 0.5) * CELL
    lat = np.degrees(2 * np.arctan(np.exp(ys / R)) - math.pi / 2)
    return lng, lat


def lnglat_to_rc(lng, lat):
    """Fractional (row, col) in the north-up grid."""
    return (Y1 - merc_y(lat)) / CELL, (merc_x(lng) - X0) / CELL


if __name__ == "__main__":
    print("size", WIDTH, HEIGHT, "cell merc m", CELL)
    print("bounds", BOUNDS)
