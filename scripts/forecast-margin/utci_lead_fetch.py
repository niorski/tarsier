"""Past forecasts 1 to 14 days ahead, for how the UTCI margin of error grows. See docs/08-forecast-margin.md.

    pip install eccodes numpy
    python utci_lead_fetch.py <work folder> [days between forecasts, default 5]

ECMWF open data (CC BY 4.0), 00 UTC runs, 0.25 degrees, copy kept by Google Cloud. Only the air temperature,
dew point and wind messages are read. Writes lead.csv. Can be stopped and started again.
"""
import csv, datetime as dt, json, sys, threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fetch import FORECASTS, get, values_c

FIRST, LAST = dt.date(2024, 3, 5), dt.date(2026, 8, 5)
HOURS_UTC = (6, 18)  # 2 PM and 2 AM in Manila
PARAMS = ('2t', '2d', '10u', '10v')


def main():
    folder = Path(sys.argv[1])
    every = int(sys.argv[2]) if len(sys.argv) > 2 else 5
    out = folder / 'lead.csv'
    done = {(r[0], int(r[1])) for r in csv.reader(out.open())} if out.exists() else set()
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
            if entry['param'] in PARAMS:
                start = entry['_offset']
                message = get(base + '.grib2', f"bytes={start}-{start + entry['_length'] - 1}")
                if not message:
                    return
                kelvin = 0 if entry['param'].startswith('2') else 273.15  # values_c takes 273.15 off
                found[entry['param']] = [round(v + kelvin, 2) for v in values_c(message)]
        if len(found) == len(PARAMS):
            with lock, out.open('a', newline='') as f:
                csv.writer(f).writerow([day, step, *(v for p in PARAMS for v in found[p])])

    days = [(FIRST + dt.timedelta(n)).strftime('%Y%m%d') for n in range(0, (LAST - FIRST).days + 1, every)]
    jobs = [(d, h + 24 * k) for d in days for k in range(14) for h in HOURS_UTC]
    with ThreadPoolExecutor(32) as pool:
        list(pool.map(job, [j for j in jobs if j not in done]))
    print(sum(1 for _ in out.open()), 'forecasts')


if __name__ == '__main__':
    main()
