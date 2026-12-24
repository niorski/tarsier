# Margin of error of the forecast

The calendar and the time slider show a margin of error (±) for each day ahead in Metro Manila. This
page says where it comes from. The values are in `FORECAST_MARGIN_C` (`src/thermal/calendar.ts`).

## Method

- **Forecasts:** ECMWF open data (CC BY 4.0), 00 UTC runs on every second day and some days between, from
  5 March 2024 to 10 August 2025, 0.25° grid. Runs before November 2024 end at 10 days, so days 11 to 14
  rest on about half as many cases.
- **Measurements:** NOAA Integrated Surface Database, stations Ninoy Aquino airport (WMO 98429) and
  Science Garden, Quezon City (WMO 98430), at 2 PM and 2 AM.
- For both, the heat index is worked out from temperature and dew point with the formula Tarsier uses.
- **Margin:** the distance that 80% of the forecasts stayed within. It includes the forecast's steady
  cool offset. The published values are the table's, never smaller than for an earlier day.
- **Usual for the season:** a smooth yearly curve through the same stations' readings of 2017 to 2023.
  The last column compares day-to-day errors after removing each side's average offset. Positive
  means that the forecast was closer than the seasonal value.

Reproduce it with `scripts/forecast-margin/fetch.py` and `compare.py`.

## Result (heat index, °C)

```
day  pairs  average  80% within  better than usual for the season (90% range)
  1   1143    -1.9        4.1       +18% (+5 to +30)
  2   1141    -2.1        4.4       +13% (-1 to +23)
  3   1143    -2.1        4.8        -1% (-17 to +12)
  4   1140    -2.2        4.7        -2% (-20 to +12)
  5   1150    -2.0        4.7       -11% (-34 to +7)
  6   1144    -2.0        4.8        -3% (-22 to +11)
  7   1147    -2.0        4.9       -19% (-34 to -5)
  8   1144    -2.0        4.9       -11% (-26 to +1)
  9   1149    -2.0        4.9       -14% (-32 to -1)
 10   1148    -2.1        5.1       -23% (-41 to -10)
 11    610    -1.9        4.7       -37% (-62 to -18)
 12    601    -1.8        4.5       -27% (-46 to -13)
 13    605    -1.9        4.7       -49% (-72 to -27)
 14    602    -1.6        5.0       -39% (-58 to -25)
```

Day 1 is today.

- **Days 1 and 2:** the forecast adds information beyond the season.
- **Days 3 to 6:** about even with the seasonal value.
- **Day 7 on:** no better, and mostly worse, than the seasonal value.
- The margin grows little with time because Manila's heat changes little from day to day. Much of it is
  already there on the first day: local showers, sea breeze, and the difference between a grid square
  and a station.

## The forecast runs cool

On average the forecast heat index was about 2 °C below the stations. The finer ECMWF model that
Tarsier requests (`ecmwf_ifs`, about 9 km), read from Open-Meteo's public archive for part of the same
period (11 blocks of three weeks), shows the same: 2.5 to 2.7 °C at the airport and 0.9 to 2.1 °C at
Science Garden, depending on the grid point. Tarsier does not correct this yet.

## Limits

- Two stations and 17 months, one of them the end of an El Niño.
- Tested on the 0.25° version of the forecast, not on Tarsier's own map values. The neighbourhood
  detail was not tested.
- The heat index is for the shade.
