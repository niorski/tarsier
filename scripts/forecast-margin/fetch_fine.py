"""Collects the forecast model that Tarsier requests (ECMWF, about 9 km), at the points the app requests.

    pip install omfiles fsspec s3fs numpy pillow
    python fetch_fine.py <work folder>

app_points.json holds, for each station, the points buildSnappedGrid (src/data/gridSnap.ts) asks for at a
city and a street zoom and for 2 and 14 days, with their weights at the station. Each point is matched to
a model cell and adjusted for height as Open-Meteo documents it. Source: Open-Meteo's public archive (CC BY 4.0).
Elevations: Terrain Tiles on AWS. Writes fine.npz. Hours are the shortest forecasts available, about day 1.
"""
import io, json, math, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import fsspec, numpy as np
from omfiles import OmFileReader
from PIL import Image

ARCHIVE = 'openmeteo/data/ecmwf_ifs'
CHUNKS = range(922, 969)  # blocks of 504 hours: December 2022 to August 2025
VARIABLES = ('temperature_2m', 'dew_point_2m')
LAPSE = 0.0065  # C per metre
fs = fsspec.filesystem('s3', anon=True)


def reader(path):
    return OmFileReader.from_fsspec(fs, f'{ARCHIVE}/{path}.om')


def nearby_cells(lat, lng):
    """The 9 nearest cells of the model's O1280 grid: (distance in km, index)"""
    cells, middle = [], int((90 - lat) / 180 * 2560.35)
    for ring in range(middle - 3, middle + 3):
        n, first = 20 + 4 * ring, sum(20 + 4 * k for k in range(ring))
        ring_lat, k0 = 90 - (ring + 0.5) * 180 / 2560.35, int(lng / 360 * n)
        for k in range(k0 - 2, k0 + 4):
            east = (k * 360 / n - lng) * math.cos(math.radians(lat))
            cells.append((111 * math.hypot(ring_lat - lat, east), first + k))
    return sorted(cells)[:9]


def ground_m(lat, lng, z=10):
    x = (lng + 180) / 360 * 2 ** z
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2 ** z
    data = urllib.request.urlopen(f'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{int(x)}/{int(y)}.png', timeout=30).read()
    r, g, b = Image.open(io.BytesIO(data)).convert('RGB').getpixel((int(x % 1 * 256), int(y % 1 * 256)))
    return max(0.0, r * 256 + g + b / 256 - 32768)


def choose_cell(point, heights):
    """Nearest cell, unless it is sea or over 100 m off: then the land cell nearest in height"""
    lat, lng = point
    ground, cells = ground_m(lat, lng), nearby_cells(lat, lng)
    height = {i: float(np.ravel(heights[0, i])[0]) for _, i in cells}
    first = cells[0][1]
    land = [i for _, i in cells if height[i] > -900]
    if height[first] < -900 or abs(height[first] - ground) > 100:
        first = min(land, key=lambda i: abs(height[i] - ground)) if land else first
    return first, (height[first] - ground) * LAPSE if height[first] > -900 else 0.0


def main():
    folder = Path(sys.argv[1])
    views = json.loads((Path(__file__).parent / 'app_points.json').read_text())
    heights = reader('static/HSURF')
    points = sorted({(a, b) for v in views.values() for a, b, _ in v})
    cell = {p: choose_cell(p, heights) for p in points}
    for p, c in cell.items():
        print(p, c)
    wanted = sorted({c for c, _ in cell.values()})

    def job(item):
        variable, chunk = item
        r = reader(f'{variable}/chunk_{chunk}')
        return item, {i: np.ravel(r[0, i, slice(None)]) for i in wanted}

    with ThreadPoolExecutor(16) as pool:
        got = dict(pool.map(job, [(v, c) for v in VARIABLES for c in CHUNKS]))
    series = {(v, i): np.concatenate([got[v, c][i] for c in CHUNKS]) for v in VARIABLES for i in wanted}
    out = {'first_hour': CHUNKS[0] * 504}
    for name, corners in views.items():
        for v in VARIABLES:  # the height adjustment moves both, so relative humidity stays about the same
            out[f'{name}:{v}'] = sum(w * (series[v, cell[a, b][0]] + cell[a, b][1]) for a, b, w in corners)
    np.savez_compressed(folder / 'fine.npz', **out)
    print(len(out), 'series of', len(next(iter(series.values()))), 'hours')


if __name__ == '__main__':
    main()
