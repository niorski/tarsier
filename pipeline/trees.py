"""Trees inside the named green spaces, from measured canopy height -> trees.binz.

    python green_spaces.py     # first: writes the park outlines
    python trees.py            # then: writes trees.binz and each park's canopyPct

Source: Meta / WRI Canopy Height Maps v2 (CC BY 4.0), about 1.2 m, Cloud Optimized GeoTIFFs read
over HTTPS by window. Buildings and water come from the OpenStreetMap tiles that osm_tiles.py caches
(missing ones are downloaded). Set CURL_CA_BUNDLE and SSL_CERT_FILE if a proxy re-signs TLS.
"""

import gzip
import json
import math
import os
import struct
import sys
import threading
from concurrent.futures import ThreadPoolExecutor

import mapbox_vector_tile as mvt
import numpy as np
import rasterio
import shapely
from rasterio import features
from rasterio.transform import from_origin
from rasterio.windows import Window
from scipy import ndimage
from shapely.geometry import shape

import common as C
import osm_tiles as T

BASE = ('/vsicurl/https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/'
        'dinov3_global_chm_v2_ml3/chm/')
QUADKEYS = ('1323031202', '1323031220')  # the two zoom 10 tiles that cover every green space
os.environ.setdefault('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')

TREE_M = 3  # canopy at least this tall counts as a tree
MIN_PATCH_M2 = 8  # smaller canopy patches are noise
BUILDING_PAD_M = 2.5  # footprints grown by this: crowns and roofs blur into each other
BIG_HA = 300  # larger places are read at half resolution
MAX_TREES = 43_600
HUGE_HA = 1200  # La Mesa watershed
HUGE_TREES = 7_500  # at most about a quarter of all trees
EDGE_M = 2.0
EDGE_OVER_M = 1.6  # how far a crown may reach past its canopy
MIN_RADIUS_M = 3.6
MAX_RADIUS_M = 10.0
HUGE_MAX_RADIUS_M = 11.0
MAX_GROW = 2.1  # a crown may stand for a small clump, but never spills past its canopy
MARGIN_M = 30
SMALL_HA = 3  # little parks are seen close up: tighter and finer, at little cost to the total
SMALL_SPACING = 1.3
SMALL_MAX_RADIUS_M = 7.0
SMALL_MIN_RADIUS_M = 2.4
MANGROVES = {'las-pinasparanaque-wetland-park'}  # trees stand in what the map draws as water
SPACING = 1.6  # centres at least 0.8 x this x (sum of radii) apart; 1.25 = just touching
HUGE_SPACING = 2.0
DEG = 1e5  # positions are stored in units of 1e-5 degrees


def ground_m(lat):
    return math.cos(math.radians(lat))


local = threading.local()


def dataset(key):
    if not hasattr(local, 'open'):
        local.open = {}
    if key not in local.open:
        local.open[key] = rasterio.open(f'{BASE}{key}.tif')
    return local.open[key]


def read_chm(park):
    """Canopy height in whole metres over the park's box: (array, west, north, pixel size) in Mercator."""
    cache = C.CACHE / 'chm' / f"{park['id']}.npz"
    if cache.exists():
        z = np.load(cache)
        return z['h'], float(z['x0']), float(z['y1']), float(z['px'])
    w, s, e, n = park['geom'].bounds
    step = 2 if park['ha'] > BIG_HA else 1
    out = None
    for key in QUADKEYS:
        d = dataset(key)
        res = d.res[0]
        x0 = math.floor((C.merc_x(w) - MARGIN_M) / res) * res
        y1 = math.ceil((C.merc_y(n) + MARGIN_M) / res) * res
        width = math.ceil((C.merc_x(e) + MARGIN_M - x0) / (res * step))
        height = math.ceil((y1 - C.merc_y(s) + MARGIN_M) / (res * step))
        window = Window((x0 - d.bounds.left) / res, (d.bounds.top - y1) / res, width * step, height * step)
        window = window.round_offsets().round_lengths()
        if (window.col_off >= d.width or window.row_off >= d.height
                or window.col_off + window.width <= 0 or window.row_off + window.height <= 0):
            continue
        a = d.read(1, window=window, boundless=True, fill_value=0, out_shape=(height, width))
        out = a if out is None else np.maximum(out, a)
    px = res * step
    cache.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(cache, h=out, x0=x0, y1=y1, px=px)
    return out, x0, y1, px


tile_cache: dict = {}
tile_url = None


def tile_shapes(tx, ty):
    """(buildings, water) polygons of one OpenStreetMap tile, in Mercator metres."""
    global tile_url
    if (tx, ty) not in tile_cache:
        path = T.DIR / f'{T.Z}_{tx}_{ty}.pbf'
        if not path.exists():
            tile_url = tile_url or T.requests.get(T.TILEJSON, timeout=60).json()['tiles'][0]
            T.fetch((tile_url, tx, ty))
        raw = path.read_bytes()
        decoded = mvt.decode(raw, default_options={'y_coord_down': True}) if raw else {}
        found = []
        for layer in ('building', 'water'):
            data = decoded.get(layer, {})
            extent = data.get('extent', 4096)
            origin = np.array(T.tile_origin(tx, ty))
            flip = np.array([T.TILE_M / extent, -T.TILE_M / extent])
            found.append([shapely.transform(shape(f['geometry']), lambda c: origin + c * flip)
                          for f in data.get('features', [])
                          if f['properties'].get('class') != 'swimming_pool'])
        tile_cache[tx, ty] = found
    return tile_cache[tx, ty]


def osm_masks(x0, y1, px, shape_, pad_px):
    height, width = shape_
    half = math.pi * C.R
    buildings, water = [], []
    for tx in range(int((x0 + half) // T.TILE_M), int((x0 + width * px + half) // T.TILE_M) + 1):
        for ty in range(int((half - y1) // T.TILE_M), int((half - y1 + height * px) // T.TILE_M) + 1):
            b, w = tile_shapes(tx, ty)
            buildings += b
            water += w
    transform = from_origin(x0, y1, px, px)

    def burn(geoms):
        geoms = [g for g in geoms if not g.is_empty]
        if not geoms:
            return np.zeros(shape_, bool)
        return features.rasterize(geoms, out_shape=shape_, transform=transform, dtype='uint8') > 0

    built = burn(buildings)
    if pad_px:
        built = ndimage.binary_dilation(built, iterations=pad_px)
    return built, burn(water)


def analyse(park, smaller):
    """Canopy mask and cover of one park; `smaller` are outlines of parks nested in it."""
    h, x0, y1, px = read_chm(park)
    lat = park['geom'].centroid.y
    pixel = px * ground_m(lat)  # ground metres
    merc = shapely.transform(park['geom'], lambda c: np.column_stack(
        [[C.merc_x(v) for v in c[:, 0]], [C.merc_y(v) for v in c[:, 1]]]))
    transform = from_origin(x0, y1, px, px)
    inside = features.rasterize([merc], out_shape=h.shape, transform=transform, dtype='uint8') > 0
    buildings, water = osm_masks(x0, y1, px, h.shape, round(BUILDING_PAD_M / pixel))
    if park['id'] in MANGROVES:
        water &= h < TREE_M
    canopy = (h >= TREE_M) & inside & ~buildings & ~water
    labels, count = ndimage.label(canopy)
    if count:
        sizes = np.bincount(labels.ravel())
        canopy &= sizes[labels] >= MIN_PATCH_M2 / pixel**2
    land = inside & ~(water & ~canopy)
    pct = 100 * canopy.sum() / max(1, land.sum())
    # Trees are only placed where no smaller green space claims the ground
    if smaller:
        claimed = features.rasterize(
            [shapely.transform(g, lambda c: np.column_stack(
                [[C.merc_x(v) for v in c[:, 0]], [C.merc_y(v) for v in c[:, 1]]])) for g in smaller],
            out_shape=h.shape, transform=transform, dtype='uint8') > 0
        canopy &= ~claimed
    return dict(h=h, x0=x0, y1=y1, px=px, pixel=pixel, canopy=canopy, pct=float(pct))


def candidates(a, grow, max_radius, min_radius=None):
    """Possible crown centres, widest canopy first: (row, col, radius_m, height_m)."""
    h, canopy, pixel = a['h'], a['canopy'], a['pixel']
    if not canopy.any():
        return np.empty((0, 4))
    if 'edge' not in a:  # metres from each canopy pixel to open ground
        a['edge'] = ndimage.distance_transform_edt(canopy).astype(np.float32) * pixel
        a['labels'], count = ndimage.label(canopy)
        a['core'] = np.concatenate([[0], ndimage.maximum(a['edge'], a['labels'], np.arange(1, count + 1))])
    edge = a['edge']
    # A centre keeps a little inside its patch (as far as the patch allows), so that no crown
    # hangs over a fairway, lawn or roof
    deep = canopy & (edge >= np.minimum(a['core'][a['labels']], EDGE_M) - 1e-3)
    rng = np.random.default_rng(1)
    rows, cols = np.nonzero(deep)
    heights = h[rows, cols].astype(np.float32)
    jitter = rng.uniform(0.82, 1.18, rows.size)
    radius = np.minimum((1.8 + 0.2 * heights) * grow * jitter, edge[rows, cols] + EDGE_OVER_M)
    radius = np.clip(radius, min_radius or MIN_RADIUS_M, max_radius)
    order = np.argsort(-(radius + rng.random(rows.size) * 1.5), kind='stable')
    return np.column_stack([rows, cols, radius, heights])[order]


def pick(cand, pixel, spacing):
    """Greedy thinning: keep a candidate unless an earlier crown is too close."""
    cell = 0.8 * spacing * 25  # at least the widest gap two crowns can need
    grid: dict = {}
    out = []
    # Some neighbours stand a little closer and some further, so the planting does not look ruled
    uneven = np.random.default_rng(2).uniform(0.88, 1.18, len(cand))
    for (row, col, r, height), k in zip(cand.tolist(), uneven.tolist()):
        x, y = col * pixel, row * pixel
        i, j = int(x // cell), int(y // cell)
        near = (t for di in (-1, 0, 1) for dj in (-1, 0, 1) for t in grid.get((i + di, j + dj), ()))
        if any((x - a) ** 2 + (y - b) ** 2 < (0.8 * spacing * k * (r + s)) ** 2 for a, b, s in near):
            continue
        grid.setdefault((i, j), []).append((x, y, r))
        out.append((row, col, r, height))
    return out


def to_positions(park, a, picked):
    """(x, y, radius, height) with x, y in stored units, keeping only centres inside the outline."""
    if not picked:
        return []
    p = np.array(picked)
    x = a['x0'] + (p[:, 1] + 0.5) * a['px']
    y = a['y1'] - (p[:, 0] + 0.5) * a['px']
    lng = np.round(x / C.R * 180 / math.pi * DEG).astype(np.int64)
    lat = np.round((2 * np.arctan(np.exp(y / C.R)) - math.pi / 2) * 180 / math.pi * DEG).astype(np.int64)
    # Not on the line itself: a point exactly on it may count as outside elsewhere
    ok = shapely.contains_xy(park['geom'].buffer(-0.3 / DEG), lng / DEG, lat / DEG)
    radius = p[:, 2]
    return [(int(lng[k]), int(lat[k]), float(radius[k]), int(p[k, 3])) for k in np.nonzero(ok)[0]]


def prominent_first(trees, lat):
    """Tallest and widest first, but the first pass skips neighbours so any prefix is spread out."""
    trees = sorted(trees, key=lambda t: (-t[2] * t[3], t[0], t[1]))
    kx, ky = 111_320 * ground_m(lat) / DEG, 110_600 / DEG
    result, rest = [], trees
    for gap in (32.0, 16.0, 8.0):
        grid: dict = {}
        for t in result:
            grid.setdefault((int(t[0] * kx // gap), int(t[1] * ky // gap)), []).append(t)
        later = []
        for t in rest:
            x, y = t[0] * kx, t[1] * ky
            i, j = int(x // gap), int(y // gap)
            if any((x - u[0] * kx) ** 2 + (y - u[1] * ky) ** 2 < gap**2
                   for di in (-1, 0, 1) for dj in (-1, 0, 1) for u in grid.get((i + di, j + dj), ())):
                later.append(t)
            else:
                grid.setdefault((i, j), []).append(t)
                result.append(t)
        rest = later
    return result + rest


def encode(per_park):
    """See pipeline/README.md, "Trees"."""
    head = [b'TRE1', struct.pack('<HH', 1, len(per_park))]
    body = []
    for trees in per_park:
        x0 = min((t[0] for t in trees), default=0)
        y0 = min((t[1] for t in trees), default=0)
        head.append(struct.pack('<iiI', x0, y0, len(trees)))
        body += [struct.pack('<HHBB', t[0] - x0, t[1] - y0, round(t[2] * 10), min(t[3], 255))
                 for t in trees]
    return gzip.compress(b''.join(head + body), 9, mtime=0)


def main() -> None:
    path = C.OUT / 'green-spaces.geojson'
    collection = json.loads(path.read_text(encoding='utf-8'))
    parks = [dict(id=f['properties']['id'], ha=f['properties']['areaHa'],
                  geom=shapely.make_valid(shape(f['geometry']))) for f in collection['features']]
    with ThreadPoolExecutor(6) as ex:
        for i, _ in enumerate(ex.map(read_chm, parks)):
            if i % 25 == 0:
                print('canopy height', i, '/', len(parks), file=sys.stderr, flush=True)

    assert MANGROVES <= {p['id'] for p in parks}, 'MANGROVES names a park that is not in the outlines'

    tree_index = shapely.STRtree([p['geom'] for p in parks])
    analysed = []
    for i, park in enumerate(parks):
        smaller = [parks[j]['geom'] for j in tree_index.query(park['geom'], predicate='intersects')
                   if j > i]  # features are sorted by area, largest first
        analysed.append(analyse(park, smaller))

    # The huge forest is sampled more sparsely, on its own share of the budget; every other place
    # shares one spacing, the smallest that fits what is left.
    huge = [i for i, p in enumerate(parks) if p['ha'] > HUGE_HA]
    small = [i for i, p in enumerate(parks) if p['ha'] <= SMALL_HA]
    others = [i for i in range(len(parks)) if i not in huge and i not in small]
    per_park: list = [[] for _ in parks]

    def fill(indices, budget, spacing, grow, max_radius, min_radius=None):
        """Plant these places, widening their spacing until they fit the budget."""
        while True:
            for i in indices:
                park, a = parks[i], analysed[i]
                picked = pick(candidates(a, grow, max_radius, min_radius), a['pixel'], spacing)
                per_park[i] = to_positions(park, a, picked)
            total = sum(len(per_park[i]) for i in indices)
            print('spacing', round(spacing, 2), 'crown size', round(grow, 2), 'trees', total,
                  file=sys.stderr, flush=True)
            if total <= budget:
                return spacing, grow
            spacing *= max(1.02, (total / budget) ** 0.55)

    huge_fit = fill(huge, HUGE_TREES, HUGE_SPACING, MAX_GROW, HUGE_MAX_RADIUS_M)
    fill(small, MAX_TREES, SMALL_SPACING, MAX_GROW, SMALL_MAX_RADIUS_M, SMALL_MIN_RADIUS_M)
    used = sum(map(len, per_park))
    fit = fill(others, MAX_TREES - used, SPACING, MAX_GROW, MAX_RADIUS_M)

    per_park = [prominent_first(t, p['geom'].centroid.y) for t, p in zip(per_park, parks)]
    data = encode(per_park)
    (C.OUT / 'trees.binz').write_bytes(data)

    for f, a in zip(collection['features'], analysed):
        f['properties']['canopyPct'] = round(a['pct'])
    path.write_text(json.dumps(collection, ensure_ascii=False, separators=(',', ':')) + '\n',
                    encoding='utf-8')
    print(sum(map(len, per_park)), 'trees,', len(data), 'bytes gzipped; spacing and crown size',
          [round(v, 2) for v in fit], 'huge forest', [round(v, 2) for v in huge_fit])


if __name__ == '__main__':
    main()
