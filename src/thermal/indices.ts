import { dewPointC, vaporPressureKPa, wetBulbStullC } from './psychrometrics';

function cToF(c: number): number {
  return (c * 9) / 5 + 32;
}

function fToC(f: number): number {
  return ((f - 32) * 5) / 9;
}

/**
 * NOAA / Rothfusz Heat Index (°C) with Steadman lower blend (< 80°F)
 * and official low-RH and high-RH adjustments.
 */
export function computeHeatIndexC(taC: number, rhPct: number): number {
  const rh = Math.max(0, Math.min(100, rhPct));
  const tF = cToF(taC);

  // Steadman simplified check first
  const steadmanF = 0.5 * (tF + 61.0 + (tF - 68.0) * 1.2 + rh * 0.094);
  if ((steadmanF + tF) * 0.5 < 80.0) {
    return fToC(steadmanF);
  }

  let hiF =
    -42.379 +
    2.04901523 * tF +
    10.14333127 * rh -
    0.22475541 * tF * rh -
    0.00683783 * tF * tF -
    0.05481717 * rh * rh +
    0.00122874 * tF * tF * rh +
    0.00085282 * tF * rh * rh -
    0.00000199 * tF * tF * rh * rh;

  if (rh < 13 && tF >= 80 && tF <= 112) {
    hiF -= ((13 - rh) / 4) * Math.sqrt((17 - Math.abs(tF - 95)) / 17);
  } else if (rh > 85 && tF >= 80 && tF <= 87) {
    hiF += ((rh - 85) / 10) * ((87 - tF) / 5);
  }

  return fToC(hiF);
}

/**
 * Australian BoM / Steadman shade Apparent Temperature (°C):
 * AT = Ta + 0.33 * e_hPa - 0.70 * v10 - 4.00
 */
export function computeApparentTempC(taC: number, rhPct: number, v10Ms: number): number {
  const eHpa = vaporPressureKPa(taC, rhPct) * 10.0;
  const v = Math.max(0, v10Ms);
  return taC + 0.33 * eHpa - 0.7 * v - 4.0;
}

/**
 * Modeled standard 150 mm black-globe temperature Tg (°C) inverted from Mean Radiant Temperature,
 * Air Temperature, and wind speed (ISO 7243 / Liljegren-style convective/radiative balance).
 */
export function computeModeledBlackGlobeC(
  taC: number,
  tmrtC: number,
  v10Ms: number
): number {
  const vPed = Math.max(0.25, v10Ms * 0.67);
  // Convective coefficient for 0.15 m sphere vs radiative heat exchange coefficient (~5.8 W/m²K)
  const hConv = 6.3 * Math.pow(vPed, 0.6) / Math.pow(0.15, 0.4);
  const hRad = 5.8;
  const weightRad = hRad / (hRad + hConv);
  return taC + weightRad * (tmrtC - taC);
}

/**
 * Outdoor WBGT screening estimate (°C): 0.7*Tw + 0.2*Tg + 0.1*Ta.
 * Must always be disclosed in UI as a modeled screening estimate, not certified instrumentation.
 */
export function computeOutdoorWBGTScreeningC(
  taC: number,
  rhPct: number,
  tmrtC: number,
  v10Ms: number
): number {
  const tw = wetBulbStullC(taC, rhPct);
  const tg = computeModeledBlackGlobeC(taC, tmrtC, v10Ms);
  return 0.7 * tw + 0.2 * tg + 0.1 * taC;
}

export function computeAuxiliaryIndices(
  taC: number,
  rhPct: number,
  tmrtC: number,
  v10Ms: number
): {
  heatIndexC: number;
  apparentTempC: number;
  wetBulbC: number;
  wbgtC: number;
  dewPointC: number;
} {
  const wetBulbC = wetBulbStullC(taC, rhPct);
  const tg = computeModeledBlackGlobeC(taC, tmrtC, v10Ms);
  return {
    heatIndexC: computeHeatIndexC(taC, rhPct),
    apparentTempC: computeApparentTempC(taC, rhPct, v10Ms),
    wetBulbC,
    wbgtC: 0.7 * wetBulbC + 0.2 * tg + 0.1 * taC,
    dewPointC: dewPointC(taC, rhPct),
  };
}
