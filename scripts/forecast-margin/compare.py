"""Margin of error of the heat index forecast by day ahead. See docs/08-forecast-margin.md.

    python compare.py <work folder filled by fetch.py>
"""
import csv, datetime as dt, gzip, sys
from pathlib import Path

import numpy as np

# Station: column of the nearest forecast grid point in forecasts.csv
STATIONS = {'984290-99999': 2, '984300-99999': 0}
# From correct.py, for 2 PM and 2 AM in Manila (6 and 18 UTC)
SCALE = {6: 1.2, 18: 0.8}
BAD_QUALITY = set('2367')


def humidity(t, dew):
    e = lambda x: np.exp(17.62 * x / (243.12 + x))
    return min(100.0, max(1.0, 100 * e(min(dew, t)) / e(t)))


def heat_index(t_c, rh):
    """NWS heat index, the same formula as computeHeatIndexC in src/thermal/indices.ts"""
    t = t_c * 9 / 5 + 32
    simple = (0.5 * (t + 61 + (t - 68) * 1.2 + rh * 0.094) + t) / 2
    if simple < 80:
        return (simple - 32) * 5 / 9
    h = (-42.379 + 2.04901523 * t + 10.14333127 * rh - 0.22475541 * t * rh - 0.00683783 * t * t
         - 0.05481717 * rh * rh + 0.00122874 * t * t * rh + 0.00085282 * t * rh * rh - 0.00000199 * t * t * rh * rh)
    if rh < 13 and 80 <= t <= 112:
        h -= (13 - rh) / 4 * np.sqrt((17 - abs(t - 95)) / 17)
    elif rh > 85 and 80 <= t <= 87:
        h += (rh - 85) / 10 * (87 - t) / 5
    return (h - 32) * 5 / 9


def readings(folder, station):
    """Air temperature and dew point by hour (UTC)"""
    out = {}
    for path in sorted(folder.glob(f'{station}-*.gz')):
        for line in gzip.open(path, 'rt', errors='ignore'):
            minute = int(line[25:27])
            t, dew = int(line[87:92]), int(line[93:98])
            if 5 < minute < 55 or abs(t) > 600 or abs(dew) > 600 or {line[92], line[98]} & BAD_QUALITY:
                continue
            at = dt.datetime.strptime(line[15:27], '%Y%m%d%H%M') + dt.timedelta(minutes=30)
            out.setdefault(at.replace(minute=0), (t / 10, dew / 10))
    return out


def correction(rows, measured, hour):
    """Air and dew point to add at this hour, by the rule in correct.py: scale x average gap of the two
    stations from July 2024 on. This 0.25 degree forecast has its own gap, so it is worked out here."""
    gaps = []
    for station, col in STATIONS.items():
        g = [(measured[station][at][0] - v[col], measured[station][at][1] - v[col + 4])
             for day, step, v in rows
             if step % 24 == hour and (at := dt.datetime.strptime(day, '%Y%m%d') + dt.timedelta(hours=step)) in measured[station]
             and at >= dt.datetime(2024, 7, 1)]
        gaps.append(np.mean(g, axis=0))
    return SCALE[hour] * np.mean(gaps, axis=0)


def observations(folder, station):
    return {at: heat_index(t, humidity(t, dew)) for at, (t, dew) in readings(folder, station).items()}


def seasonal(day_of_year):
    w = 2 * np.pi * np.atleast_1d(day_of_year) / 365.25
    return np.stack([np.ones_like(w), np.cos(w), np.sin(w), np.cos(2 * w), np.sin(2 * w)], 1)


def main():
    folder = Path(sys.argv[1])
    rows = [(r[0], int(r[1]), [float(x) for x in r[2:]]) for r in csv.reader((folder / 'forecasts.csv').open())]
    pairs = {}
    measured = {s: readings(folder, s) for s in STATIONS}
    add = {hour: correction(rows, measured, hour) for hour in (6, 18)}
    print('added at 2 PM and 2 AM (air, dew point):', *(np.round(a, 2) for a in add.values()))
    for station, col in STATIONS.items():
        obs = observations(folder, station)
        for hour in (6, 18):
            # "Usual for the season": a smooth yearly curve through 2017-2023, before the forecasts tested
            past = [(k.timetuple().tm_yday, v) for k, v in obs.items() if k.hour == hour and k.year < 2024]
            curve = np.linalg.lstsq(seasonal([d for d, _ in past]), np.array([v for _, v in past]), rcond=None)[0]
            for day, step, v in rows:
                at = dt.datetime.strptime(day, '%Y%m%d') + dt.timedelta(hours=step)
                if step % 24 != hour or at not in obs:
                    continue
                error = heat_index(v[col], humidity(v[col], v[col + 4])) - obs[at]
                t = v[col] + add[hour][0]
                fixed = heat_index(t, humidity(t, v[col + 4] + add[hour][1])) - obs[at]
                usual = (seasonal(at.timetuple().tm_yday) @ curve)[0] - obs[at]
                pairs.setdefault(step // 24 + 1, []).append((station + str(hour), day[:6], error, usual, fixed))

    rng = np.random.default_rng(1)
    print('            as forecast          corrected (hotter: share of the misses beyond the 80%)')
    print('day  pairs  average  80% within  average  80% within  hotter  better than usual for the season (90% range)')
    for ahead in sorted(pairs):
        group, month, error, usual, fixed = (np.array(c) for c in zip(*pairs[ahead]))
        # Skill ignores steady offsets: they could be corrected and say nothing about the day
        e, u = error.copy(), usual.copy()
        for g in np.unique(group):
            e[group == g] -= e[group == g].mean()
            u[group == g] -= u[group == g].mean()
        skill = lambda i: 1 - (e[i] ** 2).mean() / (u[i] ** 2).mean()
        months = np.unique(month)
        boot = [skill(np.concatenate([np.flatnonzero(month == m) for m in rng.choice(months, len(months))]))
                for _ in range(300)]
        lo, hi = np.quantile(boot, [0.05, 0.95])
        print(f'{ahead:3d}  {len(error):5d}  {error.mean():+6.1f}  {np.quantile(abs(error), 0.8):9.1f}  {fixed.mean():+7.1f}  {np.quantile(abs(fixed), 0.8):9.1f}  {100 * (fixed[abs(fixed) > np.quantile(abs(fixed), 0.8)] < 0).mean():5.0f}%'
              f'  {100 * skill(slice(None)):+8.0f}% ({100 * lo:+.0f} to {100 * hi:+.0f})')


if __name__ == '__main__':
    main()
