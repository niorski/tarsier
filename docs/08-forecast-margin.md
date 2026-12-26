# Correction, "than usual" and margin of error of the forecast

In Metro Manila, Tarsier brings the forecast closer to what weather stations measure, says whether an hour
is cooler or warmer than usual, and shows a margin of error (±) for each day ahead. All three are worked out
for **UTCI**, the app's main number. This page says where they come from.

| What | Where in the code |
|---|---|
| Correction | `src/thermal/stationCorrection.ts`, amounts in `src/thermal/stationNormals.ts` |
| Latest airport reports | `scripts/station-job/refresh.mjs`, `.github/workflows/station-data.yml`, `src/data/stationReport.ts` |
| Cooler or warmer than usual | `src/thermal/usual.ts` |
| Margin of error | `FORECAST_MARGIN_C` in `src/thermal/calendar.ts` |
| Fit, check and tables below | `scripts/forecast-margin/utci_correct.ts` |

## Data

- **Forecast:** the model Tarsier requests (`ecmwf_ifs`, about 9 km), at the points it requests, blended as it
  blends them, plus its neighbourhood adjustment. January 2023 to December 2026, shortest lead times, from
  Open-Meteo's public archive (CC BY 4.0). For the days ahead: ECMWF open data (CC BY 4.0), 0.25°, one run
  in every five days from March 2024 to August 2026.
- **Measurements:** hourly air temperature, dew point and wind at Ninoy Aquino airport (WMO 98429) and Science
  Garden, Quezon City (WMO 98430), from NOAA's GHCNh archive, 2016 to August 2026. For December 2026, the
  airport's live reports from the US Aviation Weather Center.
- Nobody measures sunshine there, so "measured UTCI" uses measured temperature, humidity and wind with the
  **forecast's** sunshine and cloud. Errors in those are not in the tables.

## The correction

Air temperature and dew point are added to, and wind is multiplied, all three together. There is one set of
amounts for each three hours of the day:

- **Airport:** the average gap between its reports and the forecast over about the last two weeks. The job
  below works it out every hour. Without it: the average of the last full year measured.
- **Science Garden:** has no public live reports. It follows the airport's amounts plus the usual difference
  between the two stations at that time of year (45 days either side, in earlier years).
- **In between:** a blend by distance (inverse square), on points 5 km apart. Outside the metro the correction
  fades out over about 50 km. Saved forecasts are kept uncorrected.

**Why the earlier correction was replaced.** It was fitted on heat index, which leaves out wind. It added one
amount of heat and humidity for the whole metro. For UTCI it was too warm by day and, at the airport, too cool
at night.

### Check

Each day was corrected only with what was known before that day. UTCI in °C, forecast minus measured:
average, then typical miss (mean absolute error). Day is 8 AM to 8 PM; sun is 8 AM to 5 PM.

2024 and 2025 (17,378 hours at the airport, 5,844 at Science Garden):

| | Airport day | Airport night | Science Garden day | Science Garden night |
|---|---|---|---|---|
| Shade, forecast as it is | -1.65, 2.01 | -2.51, 2.60 | -1.51, 1.83 | -1.17, 1.52 |
| Shade, earlier correction | +0.13, 1.32 | -1.29, 1.60 | +0.15, 1.33 | +0.05, 1.21 |
| Shade, new, last 30 days | +0.08, 1.27 | -0.06, 1.05 | +0.03, 0.97 | +0.24, 0.89 |
| Shade, new, last 15 days | +0.05, 1.29 | -0.08, 1.06 | +0.01, 1.00 | +0.24, 0.90 |
| Shade, new, no live reports | +0.22, 1.27 | -0.09, 1.06 | +0.10, 0.96 | +0.21, 0.91 |
| Sun, earlier correction | +0.33, 1.36 | | +0.24, 1.32 | |
| Sun, new, last 15 days | +0.10, 1.35 | | +0.02, 0.98 | |

February to August 2026 (4,597 and 1,324 hours):

| | Airport day | Airport night | Science Garden day | Science Garden night |
|---|---|---|---|---|
| Shade, forecast as it is | -1.00, 1.46 | -1.99, 2.12 | -0.87, 1.38 | -0.38, 1.35 |
| Shade, earlier correction | +0.76, 1.26 | -0.76, 1.22 | +0.75, 1.41 | +0.84, 1.43 |
| Shade, new, last 30 days | +0.05, 1.13 | -0.21, 1.04 | -0.09, 0.92 | +0.40, 1.02 |
| Shade, new, last 15 days | +0.05, 1.12 | -0.17, 1.02 | -0.09, 0.92 | +0.43, 1.03 |
| Shade, new, no live reports | +0.31, 1.12 | +0.10, 1.00 | +0.14, 0.91 | +0.67, 1.11 |
| Sun, earlier correction | +1.06, 1.43 | | +1.04, 1.52 | |
| Sun, new, last 15 days | +0.13, 1.21 | | -0.01, 0.97 | |

The new correction has a smaller typical miss than the earlier one everywhere in both tables, which was the
condition for using it.

- **15 days or 30:** no real difference. The airport's live feed reaches back about 16 days, so that is used.
- **Live reports or last year's average:** the typical miss is about the same today. The live reports keep the average
  closer to zero in 2026, and they guard against a change in the forecast model, which a yearly average would
  follow only slowly.

## The hourly job

`.github/workflows/station-data.yml` runs every hour from the default branch. The airport's feed cannot be read
from a web page (it sends no CORS header), so the job reads it, works out the airport's amounts and puts one
file, `airport.json`, on the `station-data` branch. The app reads it from raw.githubusercontent.com.

The job stops without publishing when it has too few readings or amounts out of range. The app ignores a file
that is over 20 days old, out of range or missing, and uses last year's average. The newest reading is shown in the
key, under "More", for three hours.

## Cooler or warmer than usual

UTCI's classes are the same worldwide, so an evening that feels chilly in Manila can still be "moderate heat
stress". The app therefore also compares each hour with the median UTCI in the shade at the two stations for that
month and time of day, 2016 to 2025. It compares open ground with open ground, so a dense block is not called
warmer than usual for being dense.

- "Cooler" or "warmer" from 1.5 °C, "much" from 3 °C.
- On the first day, 89% of the hours called cooler or warmer were on that side when measured. Days 2 to 6: 79 to
  83%. After that it falls to 66 to 79%, so nothing is said beyond six days.
- The app gives words, not degrees: forecasts overstate the difference (on average 2.6 °C said, 1.9 °C measured).

## Margin of error

The distance from measured UTCI that 80% of the forecasts stayed within, in the shade, both stations together.

- **First day:** the forecast Tarsier shows, all hours tested: 1.65 °C in the shade and 1.80 °C in the sun. Half
  were within 0.85 and 0.90 °C.
- **Later days:** the 0.25° forecasts at 2 PM and 2 AM, less each station's own average offset for the season.
  This is a coarser forecast with a wider margin of its own (1.85 on day 1), so its growth from day to day is
  applied to the first day's 1.65. A day never gets less than the day before it.

| Day | Pairs | 80% within | 80% within when only the usual for the season is known | Published |
|---|---|---|---|---|
| 1 (today) | 690 | 1.85 | 2.30 | 1.7 |
| 2 | 688 | 1.95 | 2.25 | 1.7 |
| 3 | 684 | 2.00 | 2.15 | 1.8 |
| 4 | 678 | 2.20 | 2.15 | 2.0 |
| 5 | 685 | 2.15 | 2.30 | 2.0 |
| 6 | 689 | 2.10 | 2.30 | 2.0 |
| 7 | 686 | 2.35 | 2.30 | 2.1 |
| 8 | 682 | 2.30 | 2.15 | 2.1 |
| 9 | 676 | 2.40 | 2.15 | 2.1 |
| 10 | 683 | 2.50 | 2.30 | 2.2 |
| 11 | 486 | 2.65 | 2.40 | 2.4 |
| 12 | 483 | 2.60 | 2.25 | 2.4 |
| 13 | 483 | 2.65 | 2.05 | 2.4 |
| 14 | 478 | 2.85 | 2.20 | 2.5 |

The app rounds the margin up to half a degree. From about day 7 the forecast is no better than knowing what is
usual for the season.

## Rebuild

```bash
python scripts/forecast-margin/utci_fetch.py work
```

```bash
python scripts/forecast-margin/utci_lead_fetch.py work
```

```bash
npx rolldown scripts/forecast-margin/utci_correct.ts --platform node --format esm --file utci_correct.mjs
```

```bash
node utci_correct.mjs work --write
```

The last one prints every table on this page and writes `src/thermal/stationNormals.ts`.

## Limits

- **Two stations.** Nothing measures the heat in Makati or most other cities for this map, so the numbers there are
  a blend that has not been checked.
- Science Garden's part always comes from past years.
- Neighbourhood detail adds its own uncertainty, which has not been measured.
- Days 2 to 14 are tested on the coarser 0.25° forecast.
- Heat index and the other measurements use the same corrected weather but have no margin of their own.
