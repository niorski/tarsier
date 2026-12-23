"""Step 5 (surface heat): offset-adjusted median composite of the per-scene LST grids.

Scenes differ in overall warmth (weather on the day) and each has different cloud gaps, so a median
of absolute values leaves cloud-shaped patches. Instead each scene gets an offset o_i (its typical
difference from the composite over the cells it sees), the composite is the per-cell median of
(scene - o_i), and the whole thing is shifted so the median offset is zero (the composite then sits
at the level of a typical scene). Offsets and composite are solved by alternating, 6 iterations.
Cells with fewer than MIN_SCENES clear scenes stay NaN. Gaps are never filled.
"""
import json

import numpy as np

import common as C
import landsat as L
import worldcover as W

MIN_SCENES = 3
MIN_LAND_VALID = 0.4  # a scene is used only if it is clear over at least this share of land cells
# Open-water quality gate. Manila Bay surface water is about 28-31 C in March-May, so a scene whose
# clear open-water cells read below MIN_WATER_C has haze or thin cloud that the BQA band missed
# (readings of 16-24 C were common). Such scenes are dropped. Chosen before looking at the composite.
MIN_WATER_C = 26.0
MIN_WATER_VALID = 0.3


def load():
    ids, arrs, stats = [], [], []
    for f in sorted(L.SCENES.glob("*.npz")):
        ids.append(f.stem)
        arrs.append(np.load(f)["lst"])
        stats.append(json.loads(f.with_suffix(".json").read_text()))
    return ids, np.stack(arrs), stats


def land_mask():
    wc = W.load()
    return wc["water"] < 0.5


def run(verbose=True):
    ids, S, stats = load()
    land = land_mask()
    wc = W.load()
    open_water = wc["water"] > 0.99
    keep = []
    for i, s in enumerate(S):
        lv = float(np.isfinite(s[land]).mean())
        wv = float(np.isfinite(s[open_water]).mean())
        wm = float(np.nanmean(s[open_water])) if wv > 0 else float("nan")
        stats[i].update(land_valid=lv, water_valid=wv, water_c=wm)
        if lv >= MIN_LAND_VALID and wv >= MIN_WATER_VALID and wm >= MIN_WATER_C:
            keep.append(i)
    if verbose:
        print(f"{len(keep)} of {len(ids)} scenes pass (land clear >= {MIN_LAND_VALID:.0%}, "
              f"open water >= {MIN_WATER_C} C)")
        for i in keep:
            print("  ", ids[i][17:25], f"land valid {stats[i]['land_valid']:.2f} water {stats[i]['water_c']:.1f}")
    S = S[keep]
    ids = [ids[i] for i in keep]
    stats = [stats[i] for i in keep]
    off = np.zeros(len(ids))
    comp = None
    for it in range(6):
        adj = S - off[:, None, None]
        comp = np.nanmedian(adj, axis=0)
        for i in range(len(ids)):
            d = S[i] - comp
            ok = np.isfinite(d)
            off[i] = np.median(d[ok & land]) if (ok & land).any() else 0.0
        shift = np.median(off)
        off -= shift
        comp = comp + shift
        # comp is in the level of the median scene
    adj = S - off[:, None, None]
    comp = np.nanmedian(adj, axis=0)
    n = np.isfinite(adj).sum(axis=0)
    comp = np.where(n >= MIN_SCENES, comp, np.nan).astype("float32")
    # typical scene median over land (same level as composite by construction)
    scene_med = [float(np.nanmedian(S[i][land])) for i in range(len(ids))]
    if verbose:
        print("scene offsets (C):", np.round(off, 2).tolist())
        print("scene land medians (C):", np.round(scene_med, 1).tolist())
    return dict(ids=ids, stats=stats, comp=comp, n=n, off=off, scene_med=scene_med, S=S, land=land)


if __name__ == "__main__":
    r = run()
    comp, n, land = r["comp"], r["n"], r["land"]
    print("land cells with data:", float(np.isfinite(comp[land]).mean()))
    print("composite land percentiles 2/50/98:", np.nanpercentile(comp[land], [2, 50, 98]))

