import {
  DEFAULT_GROUND_ALBEDO,
  DEFAULT_GROUND_HEATING_COEFF,
  HUMAN_LONGWAVE_EMISSIVITY,
  HUMAN_SHORTWAVE_ABSORPTIVITY,
  STEFAN_BOLTZMANN,
} from './constants';
import { vaporPressureKPa } from './psychrometrics';
import { projectionFactorFp } from './solar';

export interface SolarMRTParams {
  taC: number;
  /** Relative humidity (%) of the same air, used for clear-sky longwave emissivity */
  rhPct: number;
  ghiWm2: number;
  dniWm2: number;
  dhiWm2: number;
  cloudCoverPct: number;
  solarAltitudeDeg: number;
  /** Direct sun exposure factor: 1 = open sunlit, 0 = full shade */
  fSun?: number;
  /** Hemispherical Sky View Factor [0.15..1.0] */
  svf?: number;
  /** Ground albedo [0.10..0.40] */
  groundAlbedo?: number;
  /** Ground sunlit heating slope °C / (W/m²) */
  groundHeatingCoeff?: number;
}

/**
 * Clear-sky atmospheric emissivity (Brutsaert 1975): 1.24·(e/T)^(1/7), e in hPa, T in K.
 * Depends on humidity, unlike temperature-only formulas, so dry climates get the lower
 * incoming longwave (and cooler night Tmrt) they should. Missing RH is treated as dry air.
 */
export function clearSkyEmissivityBrutsaert(taC: number, rhPct: number): number {
  const taK = taC + 273.15;
  const eHPa = vaporPressureKPa(taC, Number.isFinite(rhPct) ? rhPct : 0) * 10;
  return Math.max(0.5, Math.min(0.99, 1.24 * Math.pow(Math.max(eHPa, 0.01) / taK, 1 / 7)));
}

/**
 * Computes outdoor Solar-Adjusted Mean Radiant Temperature (Tmrt, °C)
 * unifying v1 Open-Sky exposure (fSun=1, svf=1) and v2 3D-Shaded + UHI morphology.
 * Follows SolarCal / Thorsson / Di Napoli ERA5-HEAT formulation.
 */
export function computeSolarMRT(params: SolarMRTParams): number {
  const {
    taC,
    rhPct,
    ghiWm2,
    dniWm2,
    dhiWm2,
    cloudCoverPct,
    solarAltitudeDeg,
    fSun = 1.0,
    svf = 1.0,
    groundAlbedo = DEFAULT_GROUND_ALBEDO,
    groundHeatingCoeff = DEFAULT_GROUND_HEATING_COEFF,
  } = params;

  const clampedFSun = Math.max(0, Math.min(1, fSun));
  const clampedSvf = Math.max(0.15, Math.min(1, svf));
  const cloudFrac = Math.max(0, Math.min(1, cloudCoverPct / 100));

  const ghi = Math.max(0, ghiWm2);
  const dni = Math.max(0, dniWm2);
  const dhi = Math.max(0, dhiWm2);

  // 1. Longwave radiant fluxes (W/m²)
  const taK = taC + 273.15;
  // Clear-sky emissivity (Brutsaert 1975) from vapour pressure, adjusted for cloud cover.
  // Temperature-only formulas (e.g. Idso-Jackson) overstate sky longwave in dry air.
  const epsSky0 = clearSkyEmissivityBrutsaert(taC, rhPct);
  const epsSky = Math.min(0.99, epsSky0 + (1 - epsSky0) * 0.8 * cloudFrac * cloudFrac);

  const lDown = epsSky * STEFAN_BOLTZMANN * Math.pow(taK, 4);

  // Sunlit ground surface warming (clamped to realistic [0, 22] °C surface excess)
  const deltaTg = Math.max(0, Math.min(22, clampedFSun * groundHeatingCoeff * ghi));
  const tgK = taC + deltaTg + 273.15;
  const lUp = 0.95 * STEFAN_BOLTZMANN * Math.pow(tgK, 4);

  // Surrounding urban canyon wall longwave emission
  const lWall = 0.95 * STEFAN_BOLTZMANN * Math.pow(taK, 4);

  const lAbs = 0.5 * clampedSvf * lDown + 0.5 * (1 - clampedSvf) * lWall + 0.5 * lUp;

  // 2. Shortwave radiant fluxes (W/m²)
  const fp = solarAltitudeDeg > 0 ? projectionFactorFp(solarAltitudeDeg) : 0;
  // Ground reflection attenuates in full building shade since direct GHI is blocked locally
  const effectiveGhiForGround = clampedFSun * ghi + (1 - clampedFSun) * dhi;
  const sAbs =
    clampedFSun * fp * dni +
    0.5 * clampedSvf * dhi +
    0.5 * groundAlbedo * effectiveGhiForGround;

  // 3. Mean Radiant Temperature (°C)
  const radiantTerm = Math.max(
    1e-3,
    (lAbs + (HUMAN_SHORTWAVE_ABSORPTIVITY / HUMAN_LONGWAVE_EMISSIVITY) * sAbs) / STEFAN_BOLTZMANN
  );
  return Math.pow(radiantTerm, 0.25) - 273.15;
}
