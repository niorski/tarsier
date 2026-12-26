"""Collects what utci_correct.ts needs. See docs/08-forecast-margin.md.

    pip install omfiles fsspec s3fs numpy pillow
    python utci_fetch.py <work folder>

Forecast: the model and the points that Tarsier requests, as in fetch_fine.py, with wind and sunshine too,
January 2023 to today. Stations: NOAA GHCNh hourly archive (public domain) and, for the airport's last two
weeks, its live reports from the US Aviation Weather Center. Writes utci.json.
"""
import csv, datetime as dt, io, json, math, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

import fetch_fine as ff

FIRST_CHUNK = 922  # December 2022; blocks of 504 hours since 1970
VARIABLES = ('temperature_2m', 'dew_point_2m', 'wind_u_component_10m', 'wind_v_component_10m',
             'shortwave_radiation', 'direct_radiation', 'cloud_cover')
STATIONS = {'984290-99999': 'RPI0000RPLL', '984300-99999': 'RPM00098430'}  # airport, Science Garden
YEARS = range(2016, dt.date.today().year + 1)
GHCNH = 'https://noaa-ghcnh-pds.s3.amazonaws.com/hourly/access/by-year'
METAR = 'https://aviationweather.gov/api/data/metar?ids=RPLL&format=json&hours=400'


def get(url):
    for attempt in range(4):
        try:
            return urllib.request.urlopen(url, timeout=90).read()
        except OSError:
            time.sleep(1 + attempt)
    raise SystemExit(f'could not read {url}')


def forecast():
    """Hourly series at each station: the app's four views averaged"""
    views = json.loads((Path(__file__).parent / 'app_points.json').read_text())
    heights = ff.reader('static/HSURF')
    points = sorted({(a, b) for v in views.values() for a, b, _ in v})
    with ThreadPoolExecutor(8) as pool:
        cell = dict(zip(points, pool.map(lambda p: ff.choose_cell(p, heights), points)))
    wanted = sorted({c for c, _ in cell.values()})
    chunks = range(FIRST_CHUNK, int(time.time() // 3600 // 504) + 1)

    def job(item):
        variable, chunk = item
        for _ in range(3):
            try:
                r = ff.reader(f'{variable}/chunk_{chunk}')
                return item, {i: np.ravel(r[0, i, slice(None)]) for i in wanted}
            except Exception as err:
                last = err
        print('missing', item, last)
        return item, {i: np.full(504, np.nan) for i in wanted}

    with ThreadPoolExecutor(24) as pool:
        got = dict(pool.map(job, [(v, c) for v in VARIABLES for c in chunks]))
    out = {}
    for station in STATIONS:
        for v in VARIABLES:
            total = 0
            for name, corners in views.items():
                if name.startswith(station):
                    for a, b, w in corners:
                        c, lift = cell[a, b]
                        x = np.concatenate([got[v, k][c] for k in chunks])
                        total = total + w / 4 * (x + (lift if v in VARIABLES[:2] else 0))
            out[station, v] = total
        out[station, 'wind'] = np.hypot(out[station, VARIABLES[2]], out[station, VARIABLES[3]])
    return chunks[0] * 504, out


def archive(station):
    """Hour since 1970: air temperature, dew point, wind. On the hour only."""
    out = {}

    def year(y):
        try:
            return urllib.request.urlopen(f'{GHCNH}/{y}/psv/GHCNh_{STATIONS[station]}_{y}.psv', timeout=120).read().decode(errors='ignore')
        except OSError:
            return ''

    with ThreadPoolExecutor(6) as pool:
        texts = list(pool.map(year, YEARS))
    for text in texts:
        for d in csv.DictReader(io.StringIO(text), delimiter='|'):
            try:
                t, dew, wind = float(d['temperature']), float(d['dew_point_temperature']), float(d['wind_speed'])
            except ValueError:
                continue
            if d['temperature_Quality_Code'] in ('2', '3', '6', '7') or not 10 < t < 45 or dew > t + 0.5 or not 0 <= wind < 30:
                continue
            at = dt.datetime.fromisoformat(d['DATE']).replace(tzinfo=dt.timezone.utc)
            if at.minute == 0:
                out[int(at.timestamp() // 3600)] = (t, min(dew, t), wind)
    return out


def live():
    out = {}
    for m in json.loads(get(METAR)):
        if m.get('temp') is None or m.get('dewp') is None or m.get('wspd') is None:
            continue
        hour = round(m['obsTime'] / 3600)
        if abs(m['obsTime'] - hour * 3600) <= 600:
            out.setdefault(hour, (m['temp'], m['dewp'], round(m['wspd'] * 0.514444, 2)))
    return out


def main():
    folder = Path(sys.argv[1])
    first, fc = forecast()
    result = {'columns': ['hour', 'air', 'dew', 'wind', 'fcAir', 'fcDew', 'fcWind', 'ghi', 'direct', 'cloud']}
    for station in STATIONS:
        seen = archive(station)
        print(station, len(seen), 'readings, last', dt.datetime.fromtimestamp(max(seen) * 3600, dt.timezone.utc))
        if station.startswith('98429'):
            seen = {**live(), **seen}
        rows = []
        for hour, reading in sorted(seen.items()):
            i = hour - first
            f = [float(fc[station, v][i]) if 0 <= i < len(fc[station, v]) else math.nan
                 for v in ('temperature_2m', 'dew_point_2m', 'wind', 'shortwave_radiation', 'direct_radiation', 'cloud_cover')]
            rows.append([hour, *reading, *(None if math.isnan(x) else round(x, 2) for x in f)])
        result[station] = rows
    (folder / 'utci.json').write_text(json.dumps(result))
    print({s: len(result[s]) for s in STATIONS})


if __name__ == '__main__':
    main()
