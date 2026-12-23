/**
 * Pure psychrometric functions in canonical SI / meteorological units:
 * Temperature in °C, Relative Humidity in % (0..100), Vapor Pressure in kPa / hPa.
 * Zero DOM or external imports.
 */

/**
 * Saturation vapor pressure in hPa using the exact polynomial expression
 * used in Bröde et al. (2012) UTCI_approx (Hardy 1998 / ITS-90 formulation).
 */
export function saturationVaporPressureHPaBrode(taC: number): number {
  const tK = taC + 273.15;
  const g =
    -2836.5744 * tK ** -2 +
    -6028.076559 * tK ** -1 +
    19.54263612 +
    -0.02737830188 * tK +
    0.000016261698 * tK ** 2 +
    7.0229056e-10 * tK ** 3 +
    -1.8680009e-13 * tK ** 4 +
    2.7150305 * Math.log(tK);
  // Returns Pa * 0.01 = hPa
  return Math.exp(g) * 0.01;
}

/**
 * Alduchov & Eskridge (1996) / Buck-style saturation vapor pressure in kPa.
 */
export function saturationVaporPressureKPa(taC: number): number {
  return 0.61094 * Math.exp((17.625 * taC) / (taC + 243.04));
}

/**
 * Actual water vapor pressure in kPa from dry-bulb temperature (°C) and RH (%).
 */
export function vaporPressureKPa(taC: number, rhPct: number): number {
  const rh = Math.max(0, Math.min(100, rhPct));
  return (saturationVaporPressureHPaBrode(taC) * (rh / 100)) / 10.0;
}

/**
 * Dew point temperature (°C) via Magnus-Tetens inversion.
 */
export function dewPointC(taC: number, rhPct: number): number {
  const rh = Math.max(0.1, Math.min(100, rhPct));
  const gamma = Math.log(rh / 100) + (17.625 * taC) / (243.04 + taC);
  return (243.04 * gamma) / (17.625 - gamma);
}

/**
 * Wet-bulb temperature (°C) via Stull (2011) empirical arctan formula.
 * Valid across Ta in [-20, 50] °C and RH in [5, 99]% (MAE < 0.3 °C).
 */
export function wetBulbStullC(taC: number, rhPct: number): number {
  const rh = Math.max(1, Math.min(100, rhPct));
  return (
    taC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) +
    Math.atan(taC + rh) -
    Math.atan(rh - 1.676331) +
    0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) -
    4.686035
  );
}

/**
 * Relative humidity (%) after warming or cooling air from `taFromC` to `taToC` while
 * holding its water vapour pressure constant (no moisture added or removed), as for
 * urban heat island warming of the same air mass. Uses the same Bröde (2012)
 * saturation curve as `vaporPressureKPa`, so `vaporPressureKPa(taToC, result)` equals
 * `vaporPressureKPa(taFromC, rhPct)` unless the result has to be capped at 100 %.
 */
export function rhAtConstantVaporPressure(taFromC: number, rhPct: number, taToC: number): number {
  if (taFromC === taToC) return rhPct;
  const rh = Math.max(0, Math.min(100, rhPct));
  const eHPa = saturationVaporPressureHPaBrode(taFromC) * (rh / 100);
  return Math.max(0, Math.min(100, (100 * eHPa) / saturationVaporPressureHPaBrode(taToC)));
}
