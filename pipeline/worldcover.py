"""Step 3 (land): ESA WorldCover 2021 v200 (10 m) averaged to the 100 m grid, as class fractions."""
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.warp import reproject
from rasterio.windows import from_bounds

import common as C

URL = ("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
       "ESA_WorldCover_10m_2021_v200_N12E120_Map.tif")
OUTF = C.CACHE / "worldcover_fractions.npz"
CLASSES = {"tree": 10, "shrub": 20, "grass": 30, "crop": 40, "built": 50, "bare": 60,
           "snow": 70, "water": 80, "wetland": 90, "mangrove": 95, "moss": 100}


def build():
    m = 0.002
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif"):
        with rasterio.open("/vsicurl/" + URL) as s:
            b = (C.BOUNDS[0] - m, C.BOUNDS[1] - m, C.BOUNDS[2] + m, C.BOUNDS[3] + m)
            w = from_bounds(*b, transform=s.transform).round_offsets().round_lengths()
            a = s.read(1, window=w)
            tf = s.window_transform(w)
            crs = s.crs
    print("worldcover window", a.shape, "classes", dict(zip(*np.unique(a, return_counts=True))))
    out = {}
    for name, code in CLASSES.items():
        src = (a == code).astype("float32")
        dst = np.zeros((C.HEIGHT, C.WIDTH), "float32")
        reproject(src, dst, src_transform=tf, src_crs=crs, dst_transform=C.TRANSFORM,
                  dst_crs=C.CRS, resampling=Resampling.average)
        out[name] = dst
    np.savez_compressed(OUTF, **out)
    return out


def load():
    if not OUTF.exists():
        build()
    return dict(np.load(OUTF))


if __name__ == "__main__":
    f = build()
    for k, v in f.items():
        print(k, round(float(v.mean()), 4))
