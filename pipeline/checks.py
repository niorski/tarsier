"""Quality checks and quick PNG previews (written to the work directory, not the repo).

Reads the committed files back the same way the app does. Run after build.py.
"""
import gzip
import json

import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

import common as C

SPOTS = {
    "La Mesa watershed forest": (14.730, 121.080),
    "Tondo": (14.615, 120.965),
    "Quezon Memorial Circle": (14.652, 121.050),
    "UP Diliman": (14.654, 121.069),
    "Cubao": (14.619, 121.053),
    "Divisoria": (14.601, 120.972),
    "Makati CBD": (14.556, 121.024),
    "Manila Bay (open water)": (14.550, 120.920),
}


def load():
    m = json.loads((C.OUT / "manifest.json").read_text())
    n = m["width"] * m["height"]
    land = np.frombuffer(gzip.decompress((C.OUT / m["land"]["file"]).read_bytes()), "uint8").reshape(5, m["height"], m["width"])
    sh = np.frombuffer(gzip.decompress((C.OUT / m["surfaceHeat"]["file"]).read_bytes()), "uint8").reshape(m["height"], m["width"])
    return m, land, sh


def patch(a, lng, lat, half=2):
    r, c = C.lnglat_to_rc(lng, lat)
    r, c = int(r), int(c)
    return a[max(r - half, 0): r + half + 1, max(c - half, 0): c + half + 1]


def main():
    m, land, sh = load()
    off, sc = m["surfaceHeat"]["offsetC"], m["surfaceHeat"]["scaleC"]
    # file rows are south-first: flip to north-up for the shared lat/lng helper
    land = land[:, ::-1]
    sh = sh[::-1]
    heat = np.where(sh == 0, np.nan, off + (sh.astype("float32") - 1) * sc)
    names = ["building", "impervious", "vegetation", "water"]
    print(f"{'spot':26s} heatC  bld  imp  veg  wat  hM(bld cells)")
    out = {}
    for k, (lat, lng) in SPOTS.items():
        row = [np.nanmean(patch(heat, lng, lat)) if np.isfinite(patch(heat, lng, lat)).any() else np.nan]
        fr = [patch(land[i], lng, lat).mean() / 250 for i in range(4)]
        hp = patch(land[4], lng, lat).astype(float)
        hm = hp[hp > 0].mean() if (hp > 0).any() else 0
        out[k] = row + fr + [hm]
        print(f"{k:26s} {row[0]:6.1f} {fr[0]:.2f} {fr[1]:.2f} {fr[2]:.2f} {fr[3]:.2f} {hm:5.1f}")
    # previews
    fig, ax = plt.subplots(2, 3, figsize=(15, 17))
    titles = ["building", "impervious", "vegetation", "water", "height (m)", "surface heat (C)"]
    data = [land[0] / 250, land[1] / 250, land[2] / 250, land[3] / 250, np.where(land[4] > 0, land[4], np.nan), heat]
    for a, t, d in zip(ax.ravel(), titles, data):
        kw = {}
        if t.startswith("surface"):
            kw = dict(cmap="inferno", vmin=np.nanpercentile(heat, 2), vmax=np.nanpercentile(heat, 98))
        elif t.startswith("height"):
            kw = dict(cmap="viridis", vmin=0, vmax=40)
        else:
            kw = dict(cmap="magma_r", vmin=0, vmax=1)
        im = a.imshow(d, **kw)
        a.set_title(t)
        a.set_xticks([]); a.set_yticks([])
        plt.colorbar(im, ax=a, shrink=0.6)
    fig.tight_layout()
    fig.savefig(C.WORK / "preview_all.png", dpi=70)
    for t, d, kw in (("surface_heat", heat, dict(cmap="inferno", vmin=np.nanpercentile(heat, 2), vmax=np.nanpercentile(heat, 98))),
                     ("building", land[0] / 250, dict(cmap="magma_r", vmin=0, vmax=1)),
                     ("height", np.where(land[4] > 0, land[4], np.nan), dict(cmap="viridis", vmin=0, vmax=40))):
        f2, a2 = plt.subplots(figsize=(7, 13))
        im = a2.imshow(d, **kw); a2.set_xticks([]); a2.set_yticks([]); plt.colorbar(im, ax=a2, shrink=0.5)
        f2.tight_layout(); f2.savefig(C.WORK / f"preview_{t}.png", dpi=90); plt.close(f2)
    landmask = land[3] < 125
    p = np.nanpercentile(heat[landmask & np.isfinite(heat)], [2, 50, 98])
    print("surface heat land p2/p50/p98:", np.round(p, 1))
    print("land cells no data:", float((~np.isfinite(heat[landmask])).mean()))
    print("impervious >= building everywhere:", bool((land[1] >= land[0]).all()))
    print("max sum building+veg+water:", float(((land[0].astype(int) + land[2] + land[3]) / 250).max()),
          " impervious+veg+water mean over land:", float(((land[1].astype(int) + land[2] + land[3]) / 250)[landmask].mean()))


if __name__ == "__main__":
    main()


def completeness():
    """OSM building completeness against WorldCover built-up, overall and per city."""
    import json as _j
    from rasterio import features as F
    import worldcover as W
    wc = W.load()
    osm = np.load(C.CACHE / "osm_fractions.npz")
    fc = _j.loads((C.OUT / "cities.geojson").read_text())
    ids = {f["properties"]["name"]: i + 1 for i, f in enumerate(fc["features"])}
    from rasterio.warp import transform_geom
    lab = F.rasterize([(transform_geom("EPSG:4326", C.CRS, f["geometry"]), ids[f["properties"]["name"]]) for f in fc["features"]],
                      out_shape=(C.HEIGHT, C.WIDTH), transform=C.TRANSFORM, dtype="int16")
    urban = (wc["built"] >= 0.5) & (wc["water"] < 0.5)
    empty = urban & (osm["building"] < 0.02)
    print(f"cells WorldCover built>=0.5: {int(urban.sum())}; OSM building mean there {osm['building'][urban].mean():.2f}; "
          f"OSM nearly empty (<2%) in {empty.sum() / urban.sum():.1%} of them")
    print("per city: urban cells, mean OSM building, share OSM-empty")
    for n, i in ids.items():
        u = urban & (lab == i)
        if u.sum():
            print(f"  {n:12s} {int(u.sum()):5d} {osm['building'][u].mean():.2f} {empty[lab == i].sum() / u.sum():.0%}")
    st = _j.loads((C.CACHE / "osm_stats.json").read_text())
    print("OSM footprint area km2", round(st["area_m2"] / 1e6, 1), "share with real height (area)",
          f"{st['known_area_m2'] / st['area_m2']:.1%}", "features", st["buildings"], "real", st["known_n"])


if __name__ == "__main__":
    completeness()
