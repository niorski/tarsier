"""Collects past ECMWF forecasts and station readings for Metro Manila. See docs/08-forecast-margin.md.

    pip install eccodes numpy
    python fetch.py <work folder> [days between forecasts, default 2]

Forecasts: ECMWF open data (CC BY 4.0), 00 UTC runs, 0.25 degrees, copy kept by Google Cloud.
Only the 2 m temperature and dew point messages are read. Stations: NOAA Integrated Surface Database.
Can be stopped and started again.
"""
import csv, datetime as dt, json, sys, threading, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import eccodes as ec

FORECASTS = 'https://storage.googleapis.com/ecmwf-open-data'
STATIONS = 'https://noaa-isd-pds.s3.amazonaws.com/data'
STATION_IDS = ('984290-99999', '984300-99999')  # Ninoy Aquino airport, Science Garden
FIRST, LAST = dt.date(2024, 3, 5), dt.date(2025, 8, 10)
LATS, LNGS = (14.75, 14.5), (121.0, 121.25)
HOURS_UTC = (6, 18)  # 2 PM and 2 AM in Manila


def get(url, byte_range=None):
    for attempt in range(4):
        try:
            headers = {'Range': byte_range} if byte_range else {}
            return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=40).read()
        except urllib.error.HTTPError as err:
            if err.code in (403, 404):
                return None
        except OSError:
            pass
        time.sleep(1 + attempt)
    return None


def values_c(message):
    h = ec.codes_new_from_message(message)
    try:
        lat1 = ec.codes_get(h, 'latitudeOfFirstGridPointInDegrees')
        lng1 = ec.codes_get(h, 'longitudeOfFirstGridPointInDegrees')
        ni, d = ec.codes_get(h, 'Ni'), ec.codes_get(h, 'iDirectionIncrementInDegrees')
        v = ec.codes_get_values(h)
        return [
            round(float(v[round((lat1 - a) / d) * ni + round(((o - lng1) % 360) / d) % ni]) - 273.15, 2)
            for a in LATS for o in LNGS
        ]
    finally:
        ec.codes_release(h)


def main():
    folder = Path(sys.argv[1])
    every = int(sys.argv[2]) if len(sys.argv) > 2 else 2
    folder.mkdir(parents=True, exist_ok=True)
    for station in STATION_IDS:
        for year in range(2017, 2026):
            path = folder / f'{station}-{year}.gz'
            if not path.exists() and (data := get(f'{STATIONS}/{year}/{station}-{year}.gz')):
                path.write_bytes(data)

    out = folder / 'forecasts.csv'
    done = set()
    if out.exists():
        done = {(r[0], int(r[1])) for r in csv.reader(out.open())}
    lock = threading.Lock()

    def job(item):
        day, step = item
        base = f'{FORECASTS}/{day}/00z/ifs/0p25/oper/{day}000000-{step}h-oper-fc'
        index = get(base + '.index')
        if not index:
            return  # steps past 240 hours are published from November 2024 on
        found = {}
        for line in index.decode().splitlines():
            entry = json.loads(line)
            if entry['param'] in ('2t', '2d'):
                start = entry['_offset']
                message = get(base + '.grib2', f"bytes={start}-{start + entry['_length'] - 1}")
                if not message:
                    return
                found[entry['param']] = values_c(message)
        if len(found) == 2:
            with lock, out.open('a', newline='') as f:
                csv.writer(f).writerow([day, step, *found['2t'], *found['2d']])

    days = [(FIRST + dt.timedelta(n)).strftime('%Y%m%d') for n in range(0, (LAST - FIRST).days + 1, every)]
    jobs = [(d, h + 24 * k) for k in range(14) for h in HOURS_UTC for d in days]
    with ThreadPoolExecutor(12) as pool:
        list(pool.map(job, [j for j in jobs if j not in done]))


if __name__ == '__main__':
    main()
