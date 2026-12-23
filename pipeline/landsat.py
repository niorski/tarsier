"""Step 1 (surface heat): per-scene land surface temperature on the 100 m grid.

For every unique Landsat 8 acquisition (Collection 1 Level-1 T1, path 116 row 050, March-May,
2013-2021) this reads only the Metro Manila window over HTTPS, masks cloud, shadow and cirrus from
the BQA band, corrects for the atmosphere with a mono-window algorithm (band 10) using
NDVI-derived emissivity, and averages the 30 m result to the 100 m grid.

Output per scene: cache/scenes/<id>.npz with float32 `lst` (NaN = masked) in the north-up grid,
plus scene statistics in cache/scenes/<id>.json.

Usage: python landsat.py list | fetch | grid  (fetch/grid take optional scene ids)
"""
import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
import requests
from rasterio.enums import Resampling
from rasterio.warp import reproject, transform_bounds
from rasterio.windows import from_bounds
from scipy import ndimage

import common as C

BASE = "https://storage.googleapis.com/gcp-public-data-landsat/LC08/01/116/050/"
LISTING = (
    "https://storage.googleapis.com/storage/v1/b/gcp-public-data-landsat/o"
    "?prefix=LC08/01/116/050/&delimiter=/&maxResults=1000"
)
RAW = C.CACHE / "landsat_raw"
SCENES = C.CACHE / "scenes"
RAW.mkdir(parents=True, exist_ok=True)
SCENES.mkdir(parents=True, exist_ok=True)

# Window to read: grid bounds with a small margin (so edge cells average over a full neighbourhood)
LL_BOUNDS = (C.BOUNDS[0] - 0.01, C.BOUNDS[1] - 0.01, C.BOUNDS[2] + 0.01, C.BOUNDS[3] + 0.01)
BANDS = ("B4", "B5", "B10", "B11", "BQA")

# Atmospheric inputs of the mono-window correction. NOT measured per scene: fixed March-May
# climatological assumptions for Metro Manila, chosen before looking at results. Sensitivity is
# reported in the README.
WATER_VAPOUR = float(os.environ.get("TARSIER_WV", "4.5"))  # g/cm2 (about 45 mm precipitable water)
AIR_TEMP_K = float(os.environ.get("TARSIER_T0", "303.15"))  # near-surface air temperature, 30 C

# Mono-window algorithm of Qin et al. (2001), Int. J. Remote Sensing 22(18), 3719-3746, with the
# Landsat 8 band 10 constants of Wang et al. (2015), Remote Sensing 7(4), 4268-4289 (valid 0-70 C):
#   Ts = [a(1-C-D) + (b(1-C-D)+C+D) Tb - D Ta] / C,  C = eps tau,  D = (1-tau)(1+(1-eps) tau)
#   a = -62.7182, b = 0.4339;  tau = 0.9184 - 0.0652 w  (fitted for w up to ~1.6 g/cm2, so used
#   beyond its fitted range here);  Ta = 17.9769 + 0.91715 T0 (Qin 2001, tropical atmosphere).
# Coefficients are quoted from memory of those papers; they could not be re-checked online.
MW_A, MW_B = -62.7182, 0.4339
TAU = 0.9184 - 0.0652 * WATER_VAPOUR
TA_K = 17.9769 + 0.91715 * AIR_TEMP_K
# Why not a split window with bands 10 and 11? Band 11 in Collection 1 has a larger calibration error
# than band 10 (stray light, only corrected in Collection 2), and the split window amplifies it
# (about 1.4 K of LST per K of Tb10 - Tb11). As a cross-check only, the split-window algorithm of
# Jimenez-Munoz et al. (2014) was run on four scenes: it came out 0.4 to 2.8 K warmer than the
# mono-window result over both water and land (see README). A first single-channel attempt with
# atmospheric-function coefficients recalled from memory gave 49 C over the sea and was dropped.
# Emissivity of bare soil and full vegetation, band 10, as used by Skokovic et al. (2014) and
# Yu et al. (2014) for Landsat 8, with the NDVI threshold method of Sobrino et al. (2004).
EPS_SOIL = 0.9668
EPS_VEG = 0.9863
EPS_WATER = 0.990  # assumption for open water
F_GEOM = 0.55  # Sobrino et al. (2004) geometrical factor for the cavity effect


def list_scenes():
    """Unique acquisitions, March-May, L1TP T1: newest processing date for each acquisition date."""
    d = requests.get(LISTING, timeout=60).json()
    best = {}
    for pre in d["prefixes"]:
        sid = pre.rstrip("/").split("/")[-1]
        m = re.match(r"LC08_L1TP_116050_(\d{8})_(\d{8})_01_T1$", sid)
        if not m or m.group(1)[4:6] not in ("03", "04", "05"):
            continue
        acq, proc = m.groups()
        if acq not in best or proc > best[acq][0]:
            best[acq] = (proc, sid)
    return [v[1] for k, v in sorted(best.items())]


def read_mtl(sid):
    txt = requests.get(f"{BASE}{sid}/{sid}_MTL.txt", timeout=60).text
    out = {}
    for line in txt.splitlines():
        if "=" in line:
            k, v = [s.strip() for s in line.split("=", 1)]
            out[k] = v.strip('"')
    return out


def fetch_scene(sid):
    f = RAW / f"{sid}.npz"
    if f.exists():
        return sid
    env = rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".TIF",
        GDAL_HTTP_MAX_RETRY="4",
        GDAL_HTTP_RETRY_DELAY="2",
    )
    arrays, tf = {}, None
    with env:
        for b in BANDS:
            with rasterio.open(f"/vsicurl/{BASE}{sid}/{sid}_{b}.TIF") as s:
                bnds = transform_bounds("EPSG:4326", s.crs, *LL_BOUNDS)
                w = from_bounds(*bnds, transform=s.transform).round_offsets().round_lengths()
                arrays[b] = s.read(1, window=w)
                tf = s.window_transform(w)
                crs = s.crs.to_string()
    mtl = read_mtl(sid)
    np.savez_compressed(
        f, **arrays, transform=np.array(tf)[:6], crs=crs, mtl=json.dumps(mtl)
    )
    return sid


def bqa_masks(bqa):
    """Collection 1 BQA. Returns bad (cloud, shadow, cirrus at medium or high confidence, or fill)."""
    cloud_bit = (bqa >> 4) & 1
    cloud_conf = (bqa >> 5) & 3
    shadow_conf = (bqa >> 7) & 3
    cirrus_conf = (bqa >> 11) & 3
    fill = (bqa & 1) == 1
    bad = (cloud_bit == 1) | (cloud_conf >= 2) | (shadow_conf >= 2) | (cirrus_conf >= 2) | fill
    return bad, fill


def mono_window_lst(dn10, dn11, dn4, dn5, mtl):
    """Land surface temperature (degC) at 30 m from raw digital numbers (band 10 only)."""
    f = lambda k: float(mtl[k])
    L10 = f("RADIANCE_MULT_BAND_10") * dn10.astype("float32") + f("RADIANCE_ADD_BAND_10")
    L11 = f("RADIANCE_MULT_BAND_11") * dn11.astype("float32") + f("RADIANCE_ADD_BAND_11")
    with np.errstate(all="ignore"):
        tb10 = f("K2_CONSTANT_BAND_10") / np.log(f("K1_CONSTANT_BAND_10") / L10 + 1)
        tb11 = f("K2_CONSTANT_BAND_11") / np.log(f("K1_CONSTANT_BAND_11") / L11 + 1)
        sun = np.sin(np.radians(f("SUN_ELEVATION")))
        red = (f("REFLECTANCE_MULT_BAND_4") * dn4 + f("REFLECTANCE_ADD_BAND_4")) / sun
        nir = (f("REFLECTANCE_MULT_BAND_5") * dn5 + f("REFLECTANCE_ADD_BAND_5")) / sun
        ndvi = (nir - red) / (nir + red)
        pv = np.clip((ndvi - 0.2) / (0.5 - 0.2), 0, 1) ** 2
        mixed = EPS_VEG * pv + EPS_SOIL * (1 - pv) + (1 - EPS_SOIL) * (1 - pv) * F_GEOM * EPS_VEG
        eps = np.where(ndvi < 0.2, EPS_SOIL, np.where(ndvi > 0.5, EPS_VEG, mixed))
        water = (ndvi < 0.05) & (nir < 0.04)
        eps = np.where(water, EPS_WATER, eps)
        c = eps * TAU
        d = (1 - TAU) * (1 + (1 - eps) * TAU)
        lst_k = (MW_A * (1 - c - d) + (MW_B * (1 - c - d) + c + d) * tb10 - d * TA_K) / c
    return lst_k - 273.15, tb10 - 273.15, water, tb10 - tb11


def to_grid(arr, valid, src_tf, src_crs):
    """Average valid 30 m pixels into the 100 m grid. Returns (mean, valid fraction)."""
    dst_sum = np.zeros((C.HEIGHT, C.WIDTH), "float32")
    dst_cnt = np.zeros((C.HEIGHT, C.WIDTH), "float32")
    a = np.where(valid, arr, 0).astype("float32")
    for src, dst in ((a, dst_sum), (valid.astype("float32"), dst_cnt)):
        reproject(
            src, dst, src_transform=src_tf, src_crs=src_crs,
            dst_transform=C.TRANSFORM, dst_crs=C.CRS, resampling=Resampling.average,
        )
    with np.errstate(all="ignore"):
        mean = np.where(dst_cnt > 0, dst_sum / dst_cnt, np.nan)
    return mean, dst_cnt


def grid_scene(sid, dilate=4, min_valid=0.5):
    z = np.load(RAW / f"{sid}.npz")
    mtl = json.loads(str(z["mtl"]))
    tf = rasterio.Affine(*z["transform"])
    crs = str(z["crs"])
    bqa = z["BQA"]
    bad, fill = bqa_masks(bqa)
    bad |= z["B10"] == 0
    bad |= z["B11"] == 0
    bad_d = ndimage.binary_dilation(bad, iterations=dilate)
    lst, tb10, water, dtb = mono_window_lst(z["B10"], z["B11"], z["B4"], z["B5"], mtl)
    valid = ~bad_d & np.isfinite(lst) & (lst > 0) & (lst < 80)
    # Fraction of 30 m pixels flagged by the BQA (before dilation), for reporting
    inside = ~fill
    lst_g, cnt = to_grid(lst, valid, tf, crs)
    tb_g, _ = to_grid(tb10, valid, tf, crs)
    water_g, _ = to_grid(water.astype("float32"), inside, tf, crs)
    # Cell kept if at least half of its 30 m footprint is clear
    lst_g = np.where(cnt >= min_valid, lst_g, np.nan)  # cnt = clear share of the cell
    stats = dict(
        id=sid,
        date=mtl["DATE_ACQUIRED"],
        centre_time_utc=mtl["SCENE_CENTER_TIME"][:8],
        scene_cloud=float(mtl["CLOUD_COVER"]),
        window_masked=float(bad_d[inside].mean()) if inside.any() else 1.0,
        sun_elevation=float(mtl["SUN_ELEVATION"]),
    )
    np.savez_compressed(SCENES / f"{sid}.npz", lst=lst_g, tb10=np.where(np.isnan(lst_g), np.nan, tb_g),
                        water=water_g.astype("float32"))
    (SCENES / f"{sid}.json").write_text(json.dumps(stats))
    return stats


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "list"
    ids = sys.argv[2:] or list_scenes()
    if cmd == "list":
        print(len(ids)); print("\n".join(ids))
    elif cmd == "fetch":
        with ThreadPoolExecutor(4) as ex:
            for sid in ex.map(fetch_scene, ids):
                print("fetched", sid, flush=True)
    elif cmd == "grid":
        for sid in ids:
            s = grid_scene(sid)
            print(s["date"], f"scene cloud {s['scene_cloud']:.0f}% window masked {s['window_masked']*100:.0f}%", flush=True)
