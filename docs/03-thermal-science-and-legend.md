# 03 — Thermal Science, Temperature Layers & Legend Specification

This document defines the exact physical equations, unit conventions, validity bounds, color ramps, and legend behavior for every temperature layer in the application.

---

## 1. Canonical Internal Units (Strict Rule)

All calculations inside `src/thermal/` MUST operate exclusively in these canonical SI / meteorological units. Conversion to °F or km/h/mph happens **only** in React UI formatting helpers.

| Variable | Symbol | Canonical Unit | Source in Open-Meteo (v1) |
| :--- | :---: | :--- | :--- |
| Air Temperature (2 m) | `Ta` | `°C` | `temperature_2m` |
| Relative Humidity (2 m) | `RH` | `%` (`0..100`) | `relative_humidity_2m` |
| Wind Speed (10 m) | `v10` | `m/s` | `wind_speed_10m` (**MUST pass `wind_speed_unit=ms`**) |
| Global Horizontal Irradiance | `GHI` | `W/m²` | `shortwave_radiation` |
| Direct Normal Irradiance | `DNI` | `W/m²` | `direct_normal_irradiance` |
| Diffuse Horizontal Irradiance | `DHI` | `W/m²` | `diffuse_radiation` |
| Cloud Cover | `N` | `%` (`0..100`) | `cloud_cover` |
| Water Vapor Pressure | `pa` | `kPa` (`1 kPa = 10 hPa`) | Derived from `Ta`, `RH` |
| Mean Radiant Temperature | `Tmrt` | `°C` | Derived (`src/thermal/mrt.ts`) |

> **Critical Unit Trap:** Open-Meteo returns `wind_speed_10m` in **km/h** by default unless `wind_speed_unit=ms` is passed in the query string, and the Bröde (2012) UTCI polynomial expects vapor pressure `pa` in **kPa** (NOT hPa or Pa) and wind speed at **10 m height** in **m/s**. Always enforce these units in types and tests.

---

## 2. Core Psychrometrics (`src/thermal/psychrometrics.ts`)

1. **Saturation Vapor Pressure (`es_kPa`, Buck / Magnus-Tetens / Bröde):**
   - For exact parity with the official `UTCI_approx` Fortran/Python reference, compute saturation vapor pressure in **hPa** using the polynomial/Magnus formula inside `utci.ts`, then convert `pa_kPa = (es_hPa * (RH / 100)) / 10.0`.
   - Standard Buck/Alduchov-Eskridge check (`Ta` in °C):
     $$e_s(T_a) = 0.61094 \cdot \exp\left(\frac{17.625 \cdot T_a}{T_a + 243.04}\right) \quad [\text{kPa}]$$
2. **Dew Point Temperature (`Td`, °C):**
   $$\gamma = \ln\left(\frac{\max(RH, 0.1)}{100}\right) + \frac{17.625 \cdot T_a}{243.04 + T_a}, \quad T_d = \frac{243.04 \cdot \gamma}{17.625 - \gamma}$$
3. **Wet-Bulb Temperature (`Tw`, °C — Stull 2011 empirical formula):**
   - Valid for `Ta ∈ [-20, 50] °C` and `RH ∈ [5, 99]%` (mean absolute error `< 0.3 °C`):
     $$T_w = T_a \arctan\!\left(0.151977 \sqrt{RH + 8.313659}\right) + \arctan(T_a + RH) - \arctan(RH - 1.676331) + 0.00391838 \cdot RH^{3/2} \arctan(0.023101 \cdot RH) - 4.686035$$
   - Cross-checkable against Open-Meteo's `wet_bulb_temperature_2m` when available.

---

## 3. Outdoor Solar-Adjusted Mean Radiant Temperature (`src/thermal/mrt.ts`)

UTCI requires `Tmrt`. Setting `Tmrt = Ta` (shade-only) dramatically underestimates daytime outdoor heat stress (often by 8–15 °C UTCI in direct sunlight).

### Unified v1 (Open-Sky) & v2 (3D-Shaded) Model
Model a standing human cylinder/ellipsoid (`ε_p = 0.97`, shortwave absorptivity `α_k = 0.70`, Stefan-Boltzmann `σ = 5.670374419e-8 W·m⁻²·K⁻⁴`, default ground albedo `ρ_g = 0.20`):

1. **Solar Position (`src/thermal/solar.ts`):**
   - Compute solar altitude angle `β` (degrees) and azimuth from `(lat, lon, utcTimestamp)`.
   - Standing human direct-beam projection factor `f_p(β)` (Fanger / Di Napoli ERA5-HEAT):
     $$f_p(\beta) = 0.308 \cdot \cos\!\left(\beta \cdot \left(0.998 - \frac{\beta^2}{50000}\right)\right)$$
     *(For `β <= 0°`, set direct beam contribution to `0`.)*
2. **Longwave Radiant Fluxes (`W/m²`):**
   - Downwelling clear-sky emissivity `ε_sky0 = 1 - 0.261 · exp(-7.77e-4 · Ta²)` (Idso-Jackson) or Brunt-type humidity emissivity, cloud-adjusted with cloud fraction `c = N / 100`:
     $$\varepsilon_{\text{sky}} = \varepsilon_{\text{sky0}} + (1 - \varepsilon_{\text{sky0}}) \cdot 0.8 \cdot c^2$$
   - Sky longwave: `L_down = ε_sky · σ · (Ta + 273.15)^4`
   - Ground surface temperature approximation (sunlit surface warming):
     $$T_g \approx T_a + f_{\text{sun}} \cdot 0.015 \cdot \text{GHI} \quad (\text{clamped } \Delta T_g \in [0, 15]\text{ °C})$$
   - Ground upwelling longwave: `L_up = 0.95 · σ · (Tg + 273.15)^4`
   - Surrounding urban wall longwave (used in v2 when `svf < 1`): `L_wall = 0.95 · σ · (Ta + 273.15)^4`
   - Combined longwave absorbed per unit surface area:
     $$L_{\text{abs}} = 0.5 \cdot \text{svf} \cdot L_{\text{down}} + 0.5 \cdot (1 - \text{svf}) \cdot L_{\text{wall}} + 0.5 \cdot L_{\text{up}}$$
3. **Shortwave Radiant Fluxes (`W/m²`):**
   $$S_{\text{abs}} = f_{\text{sun}} \cdot f_p(\beta) \cdot \text{DNI} + 0.5 \cdot \text{svf} \cdot \text{DHI} + 0.5 \cdot \rho_g \cdot \text{GHI}$$
4. **Resulting Mean Radiant Temperature (`°C`):**
   $$T_{\text{mrt}} = \left(\frac{L_{\text{abs}} + \frac{\alpha_k}{\varepsilon_p} S_{\text{abs}}}{\sigma}\right)^{1/4} - 273.15$$

- **v1 Open-Sky Defaults:** `f_sun = 1.0`, `svf = 1.0` (represents a person standing outdoors exposed to the sky).
- **v2 Street-Level 3D Extension:** Inject per-pixel `f_sun ∈ [0, 1]` and `svf ∈ [0, 1]` from the 3D building shadow/SVF shader into this exact equation—zero math duplication.
- **Disclose in UI:** The map shows UTCI in the shade (`f_sun = 0`) unless the user switches to direct sun. The key and the place card always say which one it is, and the card gives both numbers.

---

## 4. Universal Thermal Climate Index (`src/thermal/utci.ts`)

Implement the official **Bröde et al. (2012)** 210-term 6th-order polynomial regression (`UTCI_approx`) ported directly from the reference Fortran/Python implementation (`utci.org` / `ladybug-comfort` / `pythermalcomfort`).

### Strict Validity Bounds & Operational Clamping
Never extrapolate the polynomial outside its fitted domain—it diverges violently outside these bounds:

| Input | Valid Polynomial Range | Handling When Out of Range |
| :--- | :--- | :--- |
| `Ta` | `-50.0 °C` to `+50.0 °C` | Clamp to `[-50, 50]`, set flag `ta_out_of_range` |
| `ΔTmrt = Tmrt - Ta` | `-30.0 °C` to `+70.0 °C` | Clamp to `[-30, 70]`, set flag `dmrt_out_of_range` |
| `v10` (10 m wind) | `0.5 m/s` to `17.0 m/s` | Clamp calm winds `< 0.5` → `0.5` (standard UTCI procedure); clamp `> 17.0` → `17.0` and set `wind_high_clamped` |
| `pa` (vapor pressure) | `0.0 kPa` to `5.0 kPa` (`0..50 hPa`) | Clamp to `[0, 5.0]`, set flag `pa_out_of_range` |

*Phase 2 note:* When using pedestrian-height wind `v_ped` (1.1 m), scale to 10 m using the UTCI reference log-profile factor `v10 = v_ped * 1.5` before applying the polynomial.

### Official 10 UTCI Thermal Stress Categories

| ID | UTCI Range (°C) | Official Category Label | Hex Color | RGB |
| :---: | :--- | :--- | :---: | :--- |
| `4` | `> +46` | Extreme Heat Stress | `#67001F` | `(103, 0, 31)` |
| `3` | `+38 to +46` | Very Strong Heat Stress | `#B2182B` | `(178, 24, 43)` |
| `2` | `+32 to +38` | Strong Heat Stress | `#EF6548` | `(239, 101, 72)` |
| `1` | `+26 to +32` | Moderate Heat Stress | `#FDBB84` | `(253, 187, 132)` |
| `0` | `+9 to +26` | **No Thermal Stress** | `#A1D99B` | `(161, 217, 155)` |
| `-1` | `0 to +9` | Slight Cold Stress | `#9ECAE1` | `(158, 202, 225)` |
| `-2` | `-13 to 0` | Moderate Cold Stress | `#4292C6` | `(66, 146, 198)` |
| `-3` | `-27 to -13` | Strong Cold Stress | `#2171B5` | `(33, 113, 181)` |
| `-4` | `-40 to -27` | Very Strong Cold Stress | `#084594` | `(8, 69, 148)` |
| `-5` | `< -40` | Extreme Cold Stress | `#2B1C5A` | `(43, 28, 90)` |

---

## 5. Additional v1 Temperature Layers (`src/thermal/indices.ts`)

| Metric ID | Layer Name | Formula / Source | Valid Range & Notes |
| :--- | :--- | :--- | :--- |
| `utci` | **Feels like (UTCI)** | Bröde et al. (2012) polynomial | Primary layer, in the shade by default; the app words the classes as in `UTCI_STRESS_CATEGORIES` ("Strong heat stress", "No heat stress") |
| `mrt` | **Solar MRT** | Outdoor SolarCal / radiant balance (`src/thermal/mrt.ts`) | `-30` to `+75 °C`; peaks strongly in midday sun |
| `air_temp` | **Air Temp (2 m)** | Raw `temperature_2m` | Baseline meteorological dry-bulb |
| `heat_index` | **Heat Index** | NOAA Rothfusz regression (with low/high RH adjustments) + Steadman blend when `HI < 26.7 °C` | Most meaningful for `Ta >= 26.7 °C, RH >= 40%`; below that equals Steadman feels-like |
| `apparent_temp` | **Apparent Temp** | Australian BoM / Steadman shade formula: `Ta + 0.33·e_hPa - 0.70·v10 - 4.00` | Simple shade-based wind + humidity feels-like |
| `wet_bulb` | **Wet-Bulb Temp** | Stull (2011) from `Ta`, `RH` | Highlights humid heat danger (`>= 31 °C` severe, `35 °C` theoretical limit) |
| `wbgt` | **Outdoor WBGT** | Screening estimate: `0.7·Tw + 0.2·Tg + 0.1·Ta` (where `Tg` is modeled black-globe temp from `Tmrt`, `Ta`, `v10`) | **Must include UI disclaimer:** modeled screening estimate, not certified occupational safety instrumentation |
| `dew_point` | **Dew Point** | Magnus-Tetens from `Ta`, `RH` | Comfort guide: `<16` comfortable, `21–24` oppressive, `>24` miserable |

---

## 6. Color Scales & Legend HUD Specification

### Palette Definitions (`src/thermal/colormaps.ts`)
Build a **1024-entry RGBA lookup table (LUT)** texture per metric + mode so the GPU shader samples colors in O(1):

1. **UTCI Scale (`-40 °C` to `+50 °C` domain):**
   - **Discrete Bands Mode:** Crisp flat steps matching the exact 10 official UTCI stress category colors in Section 4.
   - **Continuous Gradient Mode:** Smooth piecewise-linear interpolation anchored directly at the UTCI category midpoints/thresholds so a user's visual intuition stays consistent when toggling between Gradient and Bands.
   - **Colorblind-Safe Option:** Provide a toggleable **Turbo / Viridis-like perceptual option** or distinct contour labels for accessibility.
2. **Air Temperature & Apparent Temp (`-20 °C` to `+45 °C`):**
   - Deep violet (`-20`) → Cobalt (`-5`) → Sky cyan (`5`) → Soft mint (`18`) → Warm amber (`28`) → Coral orange (`35`) → Crimson (`45+`).
3. **Solar MRT (`-10 °C` to `+70 °C`):**
   - Indigo (`-10`) → Steel blue (`10`) → Sage (`25`) → Gold (`40`) → Orange-red (`55`) → Deep magenta-crimson (`70+`).
4. **Wet-Bulb & Outdoor WBGT (`0 °C` to `+36 °C`):**
   - Cool slate-blue (`0`) → Teal (`15`) → Green (`22`) → Yellow (`26`) → Orange (`29`) → Red (`32`) → Dark magenta (`35+`, critical heat limit).

### Legend HUD Requirements (`src/components/LegendHUD.tsx`)
- **Pinned bottom-right** (desktop) / collapsible bottom bar (mobile) with frosted glass backdrop (`backdrop-blur`) that adapts automatically to Light and Dark map themes.
- Shows:
  1. Metric title + canonical unit (`UTCI (°C)` or `UTCI (°F)`).
  2. Colorbar (`>= 240 px` wide on desktop) with crisp tick marks matching meaningful physical thresholds (for UTCI: `-27, -13, 0, 9, 26, 32, 38, 46`).
  3. **Live Cursor Needle:** While hovering over the map, a small triangle indicator slides dynamically along the colorbar to show exactly where the hovered point sits on the scale!
  4. **Levels:** UTCI and heat index show five named levels with their ranges; "More" explains each one.
  5. **Data Provenance Footer:** Timestamp + `"Regional Open-Sky Model • Open-Meteo"` (or `"Street-Level 3D Shaded"` in v2).

---

## 7. Mandatory Physics Validation Benchmarks (`tests/thermal/`)

Before wiring the UI, write Vitest unit tests verifying `src/thermal/` against published reference values (`pythermalcomfort` / `ladybug_comfort` / Bröde 2012):

| Test Case | `Ta` (°C) | `Tmrt` (°C) | `v10` (m/s) | `RH` (%) | Expected UTCI (°C) | Tolerance |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Reference Neutral | `20.0` | `20.0` | `0.5` | `50` | `20.0` | `±0.1 °C` |
| Warm Sunlit | `30.0` | `40.0` | `1.0` | `60` | `~36.8` *(verify exact against `pythermalcomfort`)* | `±0.15 °C` |
| Cold Windy | `-5.0` | `-5.0` | `5.0` | `80` | `~-14.8` *(verify exact against `pythermalcomfort`)* | `±0.15 °C` |
| Calm Wind Clamp | `25.0` | `25.0` | `0.0` | `50` | Must equal `v10 = 0.5` result (`25.0`), no NaN | Exact |
| High Wind Clamp | `10.0` | `10.0` | `30.0` | `50` | Must clamp to `v10 = 17.0` + flag `wind_high_clamped = true` | Exact |
| Nighttime MRT | `22.0` | *(computed)* | `2.0` | `60`, `GHI=0` | `Tmrt <= Ta` (clear sky radiative cooling) | Physical bound |
| Tropical Midday MRT | `33.0` | *(computed)* | `2.0` | `70`, `DNI=750, DHI=180, alt=70°` | `Tmrt` noticeably `> Ta` (`+12` to `+28 °C`) | Physical bound |

> **Verification Tip:** During Milestone 1, run a quick one-off Python script with `pythermalcomfort` (or `ladybug-comfort`) on 20 diverse `(Ta, Tmrt, v10, RH)` grid points to generate a JSON golden fixture (`tests/thermal/fixtures/utci_golden.json`), and assert that the TypeScript `utci()` function matches all 20 points within `±0.05 °C`.
