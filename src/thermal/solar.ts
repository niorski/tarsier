import type { SolarPosition } from './types';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Computes solar altitude and azimuth from geographic coordinates and UTC timestamp (ms)
 * using the NOAA Solar Calculation algorithm (Spencer / Meeus).
 */
export function getSolarPosition(latDeg: number, lngDeg: number, utcMs: number): SolarPosition {
  const date = new Date(utcMs);
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((utcMs - startOfYear) / 86_400_000) + 1;
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;

  // Fractional year gamma (radians)
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);

  // Equation of time (minutes)
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  // Solar declination angle (radians)
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const trueSolarTimeMin = ((utcHours * 60 + eqTime + 4 * lngDeg) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarTimeMin / 4 - 180;
  const hourAngleRad = hourAngleDeg * DEG_TO_RAD;
  const latRad = Math.max(-89.9, Math.min(89.9, latDeg)) * DEG_TO_RAD;

  const cosZenith = Math.max(
    -1,
    Math.min(
      1,
      Math.sin(latRad) * Math.sin(decl) +
        Math.cos(latRad) * Math.cos(decl) * Math.cos(hourAngleRad)
    )
  );
  const zenithRad = Math.acos(cosZenith);
  const zenithDeg = zenithRad * RAD_TO_DEG;
  const altitudeDeg = 90 - zenithDeg;

  let azimuthDeg = 180;
  const sinZenith = Math.sin(zenithRad);
  if (sinZenith > 1e-6) {
    const cosAz = Math.max(
      -1,
      Math.min(
        1,
        (Math.sin(latRad) * cosZenith - Math.sin(decl)) / (Math.cos(latRad) * sinZenith)
      )
    );
    const baseAzDeg = Math.acos(cosAz) * RAD_TO_DEG;
    azimuthDeg = hourAngleDeg > 0 ? (baseAzDeg + 180) % 360 : (540 - baseAzDeg) % 360;
  }

  return {
    altitudeDeg,
    azimuthDeg,
    zenithDeg,
    isDaylight: altitudeDeg > 0,
  };
}

/**
 * Standing human direct-beam projection factor f_p(beta) (Fanger / Di Napoli ERA5-HEAT).
 * Returns 0 when the sun is at or below the horizon (altitudeDeg <= 0).
 */
export function projectionFactorFp(altitudeDeg: number): number {
  if (altitudeDeg <= 0) return 0;
  const beta = Math.min(90, Math.max(0, altitudeDeg));
  const rad = beta * (0.998 - (beta * beta) / 50000) * DEG_TO_RAD;
  return Math.max(0, 0.308 * Math.cos(rad));
}
