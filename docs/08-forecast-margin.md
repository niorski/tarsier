# Correction and margin of error of the forecast

In Metro Manila, Tarsier corrects the forecast to weather stations and shows a margin of error (±) for
each day ahead. This page says where both come from. The amounts are in `STATION_CORRECTION`
(`src/thermal/stationCorrection.ts`) and `FORECAST_MARGIN_C` (`src/thermal/calendar.ts`).

## The correction

The forecast that Tarsier requests (`ecmwf_ifs`, about 9 km) reads cooler than the two stations. Added in
Metro Manila:

| | Air temperature | Dew point |
|---|---|---|
| Day | +1.32 °C | +1.09 °C |
| Night | +0.95 °C | +0.54 °C |

It changes from night to day over two hours around 8 AM and 8 PM, and fades out over about 50 km around
the metro. Saved forecasts are kept uncorrected.

**How it was chosen** (`scripts/forecast-margin/fetch_fine.py`, `correct.py`):

- Compared: the points Tarsier requests, blended as it blends them, plus its neighbourhood adjustment,
  with hourly readings at both stations. Forecasts are from Open-Meteo's public archive (CC BY 4.0), the
  shortest lead times only.
- Fitted on July 2024 to August 2025: a scale times the average gap, both stations counted equally,
  with neither station made worse.
- Confirmed on January 2023 to June 2024, downloaded only after the rule was fixed. Used only because it
  brought the forecast closer at both stations there too.

Heat index, forecast minus station, on the confirming period (°C):

| | Airport: average | typical miss | Science Garden: average | typical miss |
|---|---|---|---|---|
| Hottest hour, as is | -3.75 | 3.77 | -1.61 | 1.81 |
| Hottest hour, corrected | -0.84 | 1.30 | +1.37 | 1.63 |
| Night hours, as is | -3.86 | 3.88 | -1.41 | 1.90 |
| Night hours, corrected | -1.84 | 2.13 | +0.58 | 1.66 |

**An earlier version did not pass.** Splitting only the July 2024 to August 2025 days in two, and using
the average of the three nearest model points, made Science Garden slightly worse on the later half
(hottest hour 1.69 to 1.82 °C). The final rule uses the app's own points and a longer, unseen period. The
gain at Science Garden is small; most of it is at the airport.

**What it cannot do:** two stations cannot tell how the gap differs between neighbourhoods, so there is one
amount for the metro. The airport still reads cool, most of all at night, and Science Garden slightly warm.

## Margin of error: method

- **Forecasts:** ECMWF open data (CC BY 4.0), 00 UTC runs on every second day and some days between, from
  5 March 2024 to 10 August 2025, 0.25° grid. Runs before November 2024 end at 10 days, so days 11 to 14
  rest on about half as many cases.
- **Measurements:** NOAA Integrated Surface Database, stations Ninoy Aquino airport (WMO 98429) and
  Science Garden, Quezon City (WMO 98430), at 2 PM and 2 AM.
- For both, the heat index is worked out from temperature and dew point with the formula Tarsier uses.
- **Margin:** the distance that 80% of the forecasts stayed within. The published values are the
  table's corrected ones, never smaller than for an earlier day.
- **Correction in this test:** this coarser forecast has its own gap to the stations, so it is corrected by
  the same rule with its own amounts (first line of the table).
- **Check:** for the first day, the model and points that Tarsier uses, corrected, give the same 3.2 °C
  over all hours of January 2023 to August 2025.
- **Usual for the season:** a smooth yearly curve through the same stations' readings of 2017 to 2023.
  The last column compares day-to-day errors after removing each side's average offset. Positive
  means that the forecast was closer than the seasonal value.

Reproduce it with `scripts/forecast-margin/fetch.py` and `compare.py`.

## Result (heat index, °C)

```
added at 2 PM and 2 AM (air, dew point): [1.47 0.6 ] [0.61 0.31]
            as forecast          corrected (hotter: share of the misses beyond the 80%)
day  pairs  average  80% within  average  80% within  hotter  better than usual for the season (90% range)
  1   1143    -1.9        4.1     +0.2        3.2     42%       +18% (+5 to +30)
  2   1141    -2.1        4.4     +0.1        3.5     47%       +13% (-1 to +23)
  3   1143    -2.1        4.8     -0.0        3.6     49%        -1% (-17 to +12)
  4   1140    -2.2        4.7     -0.0        3.6     52%        -2% (-20 to +12)
  5   1150    -2.0        4.7     +0.1        3.6     47%       -11% (-34 to +7)
  6   1144    -2.0        4.8     +0.2        3.7     43%        -3% (-22 to +11)
  7   1147    -2.0        4.9     +0.2        3.8     46%       -19% (-34 to -5)
  8   1144    -2.0        4.9     +0.1        4.1     45%       -11% (-26 to +1)
  9   1149    -2.0        4.9     +0.1        3.9     41%       -14% (-32 to -1)
 10   1148    -2.1        5.1     -0.0        4.2     50%       -23% (-41 to -10)
 11    610    -1.9        4.7     +0.1        3.8     48%       -37% (-62 to -18)
 12    601    -1.8        4.5     +0.1        4.1     45%       -27% (-46 to -13)
 13    605    -1.9        4.7     +0.1        3.8     45%       -49% (-72 to -27)
 14    602    -1.6        5.0     +0.4        4.2     35%       -39% (-58 to -25)
```

Day 1 is today.

- **Days 1 and 2:** the forecast adds information beyond the season.
- **Days 3 to 6:** about even with the seasonal value.
- **Day 7 on:** no better, and mostly worse, than the seasonal value.
- The margin grows little with time because Manila's heat changes little from day to day. Much of it is
  already there on the first day: local showers, sea breeze, and the difference between a grid square
  and a station.

## Limits

- Two stations and 17 months, one of them the end of an El Niño.
- Days 2 to 14 are tested on the 0.25° version of the forecast, not on Tarsier's own map values. The
  neighbourhood detail is tested only at the two stations.
- The heat index is for the shade.
