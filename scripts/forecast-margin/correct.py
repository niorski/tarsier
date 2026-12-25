"""How much to correct the forecast for Metro Manila. See docs/08-forecast-margin.md.

    python correct.py <work folder filled by fetch.py and fetch_fine.py>

The rule, fixed before the confirming period was downloaded:
1. Forecast = what the app shows at the station: the points it requests, blended as it blends them, averaged
   over four views (city and street zoom, 2 and 14 days), plus the app's own neighbourhood adjustment.
2. Gap = station minus forecast, for air temperature and dew point, averaged over each station and then over
   both, from July 2024 on. Day and night separately.
3. Correction = scale x gap. The scale is the one with the smallest average miss (both stations counted
   equally) for which neither station gets worse. Day is judged by the hottest hour, night by every hour.
4. It is used only if it also makes neither station worse on the days before July 2024.
"""
import datetime as dt, sys
from pathlib import Path

import numpy as np

from compare import readings

STATIONS = {'984290-99999': 'airport', '984300-99999': 'Science Garden'}
# What the app's neighbourhood detail adds to the air temperature at the station: (day, night), in C
APP_ADJUSTMENT = {'984290-99999': (-0.2, -0.4), '984300-99999': (0.0, 0.0)}
VIEWS = ('z11:48h', 'z11:14d', 'z14:48h', 'z14:14d')
SCALES = np.round(np.arange(0, 2.01, 0.1), 1)
SPLIT = dt.date(2024, 7, 1).toordinal()
T, DEW, SEEN_T, SEEN_DEW = 2, 3, 4, 5


def heat_index(t_c, dew):
    """compare.heat_index for arrays"""
    e = lambda x: np.exp(17.62 * x / (243.12 + x))
    rh = np.clip(100 * e(np.minimum(dew, t_c)) / e(t_c), 1, 100)
    t = t_c * 9 / 5 + 32
    simple = (0.5 * (t + 61 + (t - 68) * 1.2 + rh * 0.094) + t) / 2
    h = (-42.379 + 2.04901523 * t + 10.14333127 * rh - 0.22475541 * t * rh - 0.00683783 * t * t
         - 0.05481717 * rh * rh + 0.00122874 * t * t * rh + 0.00085282 * t * rh * rh - 0.00000199 * t * t * rh * rh)
    h = h + np.where((rh > 85) & (t >= 80) & (t <= 87), (rh - 85) / 10 * (87 - t) / 5, 0)
    return (np.where(simple < 80, simple, h) - 32) * 5 / 9


def is_day(rows):
    return (rows[:, 1] >= 8) & (rows[:, 1] < 20)


def load(folder, station, views=VIEWS):
    """Rows of local day number, local hour, forecast air and dew, measured air and dew"""
    data, rows = np.load(folder / 'fine.npz'), []
    t, dew = (np.mean([data[f'{station}:{w}:{v}'] for w in views], axis=0) for v in ('temperature_2m', 'dew_point_2m'))
    for at, (seen_t, seen_dew) in readings(folder, station).items():
        i = int((at - dt.datetime(1970, 1, 1)).total_seconds() // 3600) - int(data['first_hour'])
        if 0 <= i < len(t) and np.isfinite(t[i]) and np.isfinite(dew[i]):
            local = at + dt.timedelta(hours=8)
            add = APP_ADJUSTMENT[station][0 if 8 <= local.hour < 20 else 1]
            rows.append((local.toordinal(), local.hour, t[i] + add, dew[i], seen_t, seen_dew))
    return np.array(rows)


def misses(rows, add, part):
    """Forecast minus measured heat index: the hottest hour of each day, or every night hour"""
    f = heat_index(rows[:, T] + add[0], rows[:, DEW] + add[1])
    o = heat_index(rows[:, SEEN_T], rows[:, SEEN_DEW])
    if part == 'night':
        return (f - o)[~is_day(rows)]
    out = []
    for day in np.unique(rows[:, 0]):
        k = (rows[:, 0] == day) & (rows[:, 1] >= 9) & (rows[:, 1] <= 17)
        if k.sum() >= 3:
            out.append(f[k].max() - o[k].max())
    return np.array(out)


def describe(rows, add, part):
    m = misses(rows, add, part)
    return f'{len(m):5d} average {m.mean():+.2f} miss {abs(m).mean():.2f} 80% {np.quantile(abs(m), 0.8):.1f} | '


def main():
    folder = Path(sys.argv[1])
    rows = {s: load(folder, s) for s in STATIONS}
    fit = [r[r[:, 0] >= SPLIT] for r in rows.values()]
    confirm = [r[r[:, 0] < SPLIT] for r in rows.values()]
    print('from', dt.date.fromordinal(int(min(r[0, 0] for r in confirm))), 'to', dt.date.fromordinal(int(max(r[-1, 0] for r in fit))))
    print('Columns:', ', '.join(STATIONS.values()))
    adds = {}
    for part, keep in (('hottest hour', is_day), ('night', lambda r: ~is_day(r))):
        gap = np.mean([(r[keep(r)][:, 4:6] - r[keep(r)][:, 2:4]).mean(axis=0) for r in fit], axis=0)
        miss = {k: [abs(misses(r, k * gap, part)).mean() for r in fit] for k in SCALES}
        k = min((k for k in SCALES if all(a <= b for a, b in zip(miss[k], miss[0]))), key=lambda k: np.mean(miss[k]))
        add = adds[part] = k * gap
        print(f'\n{part}: gap air {gap[0]:+.2f} dew {gap[1]:+.2f}, scale {k}: air {add[0]:+.2f} dew {add[1]:+.2f}')
        for name, half in (('fit', fit), ('confirm', confirm)):
            for label, a in (('as is', np.zeros(2)), ('corrected', add)):
                print(f'{name:8s}{label:10s}', *(describe(r, a, part) for r in half))
        ok = all(abs(misses(r, add, part)).mean() <= abs(misses(r, np.zeros(2), part)).mean() for r in confirm)
        print('RESULT:', 'use it' if ok and k else 'do not use it')

    # The margin on the first day, over all hours measured, both stations counted equally
    fixed = []
    for r in rows.values():
        a = np.where(is_day(r)[:, None], adds['hottest hour'], adds['night'])
        fixed.append(heat_index(r[:, T] + a[:, 0], r[:, DEW] + a[:, 1]) - heat_index(r[:, SEEN_T], r[:, SEEN_DEW]))
    level = min(x for x in np.arange(0, 9, 0.05) if np.mean([(abs(f) <= x).mean() for f in fixed]) >= 0.8)
    print(f'\nall hours corrected: 80% within {level:.1f};', 'average', *(f'{f.mean():+.2f}' for f in fixed))
    big = np.concatenate([f[abs(f) > level] for f in fixed])
    print(f'of the misses beyond that, {100 * (big < 0).mean():.0f}% were hotter than forecast')


if __name__ == '__main__':
    main()
