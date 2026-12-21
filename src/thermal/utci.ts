import { classifyUTCI } from './constants';
import { vaporPressureKPa } from './psychrometrics';
import type { UTCIResult, UTCIValidityFlags } from './types';

/**
 * Exact Bröde et al. (2012) 210-term 6th-order polynomial UTCI_approx.
 * Inputs MUST be pre-clamped to valid polynomial bounds:
 * - ta in [-50, 50] °C
 * - v in [0.5, 17.0] m/s
 * - deltaTtr = tmrt - ta in [-30, 70] °C
 * - pa in [0, 5.0] kPa
 */
function utciPolynomial(ta: number, v: number, dtm: number, pa: number): number {
  const ta2 = ta * ta;
  const ta3 = ta2 * ta;
  const ta4 = ta3 * ta;
  const ta5 = ta4 * ta;
  const ta6 = ta5 * ta;

  const v2 = v * v;
  const v3 = v2 * v;
  const v4 = v3 * v;
  const v5 = v4 * v;
  const v6 = v5 * v;

  const d2 = dtm * dtm;
  const d3 = d2 * dtm;
  const d4 = d3 * dtm;
  const d5 = d4 * dtm;
  const d6 = d5 * dtm;

  const p2 = pa * pa;
  const p3 = p2 * pa;
  const p4 = p3 * pa;
  const p5 = p4 * pa;
  const p6 = p5 * pa;

  return (
    ta +
    0.607562052 +
    -0.0227712343 * ta +
    8.06470249e-4 * ta2 +
    -1.54271372e-4 * ta3 +
    -3.24651735e-6 * ta4 +
    7.32602852e-8 * ta5 +
    1.35959073e-9 * ta6 +
    -2.2583652 * v +
    0.0880326035 * ta * v +
    0.00216844454 * ta2 * v +
    -1.53347087e-5 * ta3 * v +
    -5.72983704e-7 * ta4 * v +
    -2.55090145e-9 * ta5 * v +
    -0.751269505 * v2 +
    -0.00408350271 * ta * v2 +
    -5.21670675e-5 * ta2 * v2 +
    1.94544667e-6 * ta3 * v2 +
    1.14099531e-8 * ta4 * v2 +
    0.158137256 * v3 +
    -6.57263143e-5 * ta * v3 +
    2.22697524e-7 * ta2 * v3 +
    -4.16117031e-8 * ta3 * v3 +
    -0.0127762753 * v4 +
    9.66891875e-6 * ta * v4 +
    2.52785852e-9 * ta2 * v4 +
    4.56306672e-4 * v5 +
    -1.74202546e-7 * ta * v5 +
    -5.91491269e-6 * v6 +
    0.398374029 * dtm +
    1.83945314e-4 * ta * dtm +
    -1.7375451e-4 * ta2 * dtm +
    -7.60781159e-7 * ta3 * dtm +
    3.77830287e-8 * ta4 * dtm +
    5.43079673e-10 * ta5 * dtm +
    -0.0200518269 * v * dtm +
    8.92859837e-4 * ta * v * dtm +
    3.45433048e-6 * ta2 * v * dtm +
    -3.77925774e-7 * ta3 * v * dtm +
    -1.69699377e-9 * ta4 * v * dtm +
    1.69992415e-4 * v2 * dtm +
    -4.99204314e-5 * ta * v2 * dtm +
    2.47417178e-7 * ta2 * v2 * dtm +
    1.07596466e-8 * ta3 * v2 * dtm +
    8.49242932e-5 * v3 * dtm +
    1.35191328e-6 * ta * v3 * dtm +
    -6.21531254e-9 * ta2 * v3 * dtm +
    -4.99410301e-6 * v4 * dtm +
    -1.89489258e-8 * ta * v4 * dtm +
    8.15300114e-8 * v5 * dtm +
    7.5504309e-4 * d2 +
    -5.65095215e-5 * ta * d2 +
    -4.52166564e-7 * ta2 * d2 +
    2.46688878e-8 * ta3 * d2 +
    2.42674348e-10 * ta4 * d2 +
    1.5454725e-4 * v * d2 +
    5.2411097e-6 * ta * v * d2 +
    -8.75874982e-8 * ta2 * v * d2 +
    -1.50743064e-9 * ta3 * v * d2 +
    -1.56236307e-5 * v2 * d2 +
    -1.33895614e-7 * ta * v2 * d2 +
    2.49709824e-9 * ta2 * v2 * d2 +
    6.51711721e-7 * v3 * d2 +
    1.94960053e-9 * ta * v3 * d2 +
    -1.00361113e-8 * v4 * d2 +
    -1.21206673e-5 * d3 +
    -2.1820366e-7 * ta * d3 +
    7.51269482e-9 * ta2 * d3 +
    9.79063848e-11 * ta3 * d3 +
    1.25006734e-6 * v * d3 +
    -1.81584736e-9 * ta * v * d3 +
    -3.52197671e-10 * ta2 * v * d3 +
    -3.3651463e-8 * v2 * d3 +
    1.35908359e-10 * ta * v2 * d3 +
    4.1703262e-10 * v3 * d3 +
    -1.30369025e-9 * d4 +
    4.13908461e-10 * ta * d4 +
    9.22652254e-12 * ta2 * d4 +
    -5.08220384e-9 * v * d4 +
    -2.24730961e-11 * ta * v * d4 +
    1.17139133e-10 * v2 * d4 +
    6.62154879e-10 * d5 +
    4.0386326e-13 * ta * d5 +
    1.95087203e-12 * v * d5 +
    -4.73602469e-12 * d6 +
    5.12733497 * pa +
    -0.312788561 * ta * pa +
    -0.0196701861 * ta2 * pa +
    9.9969087e-4 * ta3 * pa +
    9.51738512e-6 * ta4 * pa +
    -4.66426341e-7 * ta5 * pa +
    0.548050612 * v * pa +
    -0.00330552823 * ta * v * pa +
    -0.0016411944 * ta2 * v * pa +
    -5.16670694e-6 * ta3 * v * pa +
    9.52692432e-7 * ta4 * v * pa +
    -0.0429223622 * v2 * pa +
    0.00500845667 * ta * v2 * pa +
    1.00601257e-6 * ta2 * v2 * pa +
    -1.81748644e-6 * ta3 * v2 * pa +
    -1.25813502e-3 * v3 * pa +
    -1.79330391e-4 * ta * v3 * pa +
    2.34994441e-6 * ta2 * v3 * pa +
    1.29735808e-4 * v4 * pa +
    1.2906487e-6 * ta * v4 * pa +
    -2.28558686e-6 * v5 * pa +
    -0.0369476348 * dtm * pa +
    0.00162325322 * ta * dtm * pa +
    -3.1427968e-5 * ta2 * dtm * pa +
    2.59835559e-6 * ta3 * dtm * pa +
    -4.77136523e-8 * ta4 * dtm * pa +
    8.6420339e-3 * v * dtm * pa +
    -6.87405181e-4 * ta * v * dtm * pa +
    -9.13863872e-6 * ta2 * v * dtm * pa +
    5.15916806e-7 * ta3 * v * dtm * pa +
    -3.59217476e-5 * v2 * dtm * pa +
    3.28696511e-5 * ta * v2 * dtm * pa +
    -7.10542454e-7 * ta2 * v2 * dtm * pa +
    -1.243823e-5 * v3 * dtm * pa +
    -7.385844e-9 * ta * v3 * dtm * pa +
    2.20609296e-7 * v4 * dtm * pa +
    -7.3246918e-4 * d2 * pa +
    -1.87381964e-5 * ta * d2 * pa +
    4.80925239e-6 * ta2 * d2 * pa +
    -8.7549204e-8 * ta3 * d2 * pa +
    2.7786293e-5 * v * d2 * pa +
    -5.06004592e-6 * ta * v * d2 * pa +
    1.14325367e-7 * ta2 * v * d2 * pa +
    2.53016723e-6 * v2 * d2 * pa +
    -1.72857035e-8 * ta * v2 * d2 * pa +
    -3.95079398e-8 * v3 * d2 * pa +
    -3.59413173e-7 * d3 * pa +
    7.04388046e-7 * ta * d3 * pa +
    -1.89309167e-8 * ta2 * d3 * pa +
    -4.79768731e-7 * v * d3 * pa +
    7.96079978e-9 * ta * v * d3 * pa +
    1.62897058e-9 * v2 * d3 * pa +
    3.94367674e-8 * d4 * pa +
    -1.18566247e-9 * ta * d4 * pa +
    3.34678041e-10 * v * d4 * pa +
    -1.15606447e-10 * d5 * pa +
    -2.80626406 * p2 +
    0.548712484 * ta * p2 +
    -0.0039942841 * ta2 * p2 +
    -9.54009191e-4 * ta3 * p2 +
    1.93090978e-5 * ta4 * p2 +
    -0.308806365 * v * p2 +
    0.0116952364 * ta * v * p2 +
    4.95271903e-4 * ta2 * v * p2 +
    -1.90710882e-5 * ta3 * v * p2 +
    0.00210787756 * v2 * p2 +
    -6.98445738e-4 * ta * v2 * p2 +
    2.30109073e-5 * ta2 * v2 * p2 +
    4.1785659e-4 * v3 * p2 +
    -1.27043871e-5 * ta * v3 * p2 +
    -3.04620472e-6 * v4 * p2 +
    0.0514507424 * dtm * p2 +
    -0.00432510997 * ta * dtm * p2 +
    8.99281156e-5 * ta2 * dtm * p2 +
    -7.14663943e-7 * ta3 * dtm * p2 +
    -2.66016305e-4 * v * dtm * p2 +
    2.63789586e-4 * ta * v * dtm * p2 +
    -7.01199003e-6 * ta2 * v * dtm * p2 +
    -1.06823306e-4 * v2 * dtm * p2 +
    3.61341136e-6 * ta * v2 * dtm * p2 +
    2.29748967e-7 * v3 * dtm * p2 +
    3.04788893e-4 * d2 * p2 +
    -6.42070836e-5 * ta * d2 * p2 +
    1.16257971e-6 * ta2 * d2 * p2 +
    7.68023384e-6 * v * d2 * p2 +
    -5.47446896e-7 * ta * v * d2 * p2 +
    -3.5993791e-8 * v2 * d2 * p2 +
    -4.36497725e-6 * d3 * p2 +
    1.68737969e-7 * ta * d3 * p2 +
    2.67489271e-8 * v * d3 * p2 +
    3.23926897e-9 * d4 * p2 +
    -0.0353874123 * p3 +
    -0.22120119 * ta * p3 +
    0.0155126038 * ta2 * p3 +
    -2.63917279e-4 * ta3 * p3 +
    0.0453433455 * v * p3 +
    -0.00432943862 * ta * v * p3 +
    1.45389826e-4 * ta2 * v * p3 +
    2.1750861e-4 * v2 * p3 +
    -6.66724702e-5 * ta * v2 * p3 +
    3.3321714e-5 * v3 * p3 +
    -0.00226921615 * dtm * p3 +
    3.80261982e-4 * ta * dtm * p3 +
    -5.45314314e-9 * ta2 * dtm * p3 +
    -7.96355448e-4 * v * dtm * p3 +
    2.53458034e-5 * ta * v * dtm * p3 +
    -6.31223658e-6 * v2 * dtm * p3 +
    3.02122035e-4 * d2 * p3 +
    -4.77403547e-6 * ta * d2 * p3 +
    1.73825715e-6 * v * d2 * p3 +
    -4.09087898e-7 * d3 * p3 +
    0.614155345 * p4 +
    -0.0616755931 * ta * p4 +
    0.00133374846 * ta2 * p4 +
    0.00355375387 * v * p4 +
    -5.13027851e-4 * ta * v * p4 +
    1.02449757e-4 * v2 * p4 +
    -0.00148526421 * dtm * p4 +
    -4.11469183e-5 * ta * dtm * p4 +
    -6.80434415e-6 * v * dtm * p4 +
    -9.77675906e-6 * d2 * p4 +
    0.0882773108 * p5 +
    -0.00301859306 * ta * p5 +
    0.00104452989 * v * p5 +
    2.47090539e-4 * dtm * p5 +
    0.00148348065 * p6
  );
}

/**
 * Computes Universal Thermal Climate Index (UTCI, °C) with strict operational clamping
 * to the Bröde et al. (2012) fitted domain and returns explicit validity flags.
 */
/**
 * True when an input had to be clamped into the Bröde (2012) fitted domain, so the value is
 * an extrapolation the polynomial was not fitted for. Calm-wind clamping (< 0.5 m/s → 0.5)
 * is the standard UTCI convention and is not counted.
 */
export function isOutsideUtciDomain(flags: UTCIValidityFlags): boolean {
  return (
    flags.ta_out_of_range ||
    flags.dmrt_out_of_range ||
    flags.wind_high_clamped ||
    flags.pa_out_of_range
  );
}

export function computeUTCI(
  taC: number,
  tmrtC: number,
  v10Ms: number,
  rhPct: number
): UTCIResult {
  // Never substitute invented inputs: a missing value yields NaN with an explicit flag.
  if (
    !Number.isFinite(taC) ||
    !Number.isFinite(tmrtC) ||
    !Number.isFinite(v10Ms) ||
    !Number.isFinite(rhPct)
  ) {
    return {
      utciC: NaN,
      category: classifyUTCI(NaN),
      clamped: false,
      flags: {
        ta_out_of_range: false,
        dmrt_out_of_range: false,
        wind_calm_clamped: false,
        wind_high_clamped: false,
        pa_out_of_range: false,
        missing_input: true,
      },
    };
  }
  const safeTaRaw = taC;
  const safeTmrtRaw = tmrtC;
  const safeV10Raw = v10Ms;
  const safeRhRaw = Math.max(0, Math.min(100, rhPct));

  const taOut = safeTaRaw < -50 || safeTaRaw > 50;
  const ta = Math.max(-50, Math.min(50, safeTaRaw));

  const dmrtRaw = safeTmrtRaw - safeTaRaw;
  const dmrtOut = dmrtRaw < -30 || dmrtRaw > 70;
  const dtm = Math.max(-30, Math.min(70, dmrtRaw));

  const windCalmClamped = safeV10Raw < 0.5;
  const windHighClamped = safeV10Raw > 17.0;
  const v = Math.max(0.5, Math.min(17.0, safeV10Raw));

  const paRaw = vaporPressureKPa(ta, safeRhRaw);
  const paOut = paRaw < 0 || paRaw > 5.0;
  const pa = Math.max(0, Math.min(5.0, paRaw));

  const utciC = utciPolynomial(ta, v, dtm, pa);
  const flags: UTCIValidityFlags = {
    ta_out_of_range: taOut,
    dmrt_out_of_range: dmrtOut,
    wind_calm_clamped: windCalmClamped,
    wind_high_clamped: windHighClamped,
    pa_out_of_range: paOut,
    missing_input: false,
  };
  const clamped =
    taOut || dmrtOut || windCalmClamped || windHighClamped || paOut;

  return {
    utciC,
    category: classifyUTCI(utciC),
    clamped,
    flags,
  };
}
