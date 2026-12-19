import type { UHIDecomposition, UrbanMorphologyCell } from './types';

export interface UHIInputs {
  morphology: UrbanMorphologyCell;
  taC: number;
  v10Ms: number;
  cloudCoverPct: number;
  ghiWm2: number;
  solarAltitudeDeg: number;
  localSolarHour: number; // 0..24
}

export const RURAL_OPEN_MORPHOLOGY: UrbanMorphologyCell = {
  buildingDensity: 0,
  meanHeightM: 0,
  imperviousFraction: 0.05,
  vegetationFraction: 0.45,
  waterFraction: 0,
  svf: 1.0,
  hasVectorDetail: false,
};

/**
 * Representative LCZ 2–3 urban fabric used ONLY on the UHI (ΔT) map layer at regional
 * zooms (< 11.5) to display honest Oke meteorological Urban Heat Trap Potential.
 */
export const STANDARD_URBAN_CORE_MORPHOLOGY: UrbanMorphologyCell = {
  buildingDensity: 0.36,
  meanHeightM: 18,
  imperviousFraction: 0.68,
  vegetationFraction: 0.08,
  waterFraction: 0,
  svf: 0.62,
  hasVectorDetail: true,
};

function classifyLCZ(m: UrbanMorphologyCell): string {
  if (!m.hasVectorDetail) return 'Regional Background (NWP)';
  if (m.waterFraction >= 0.45) return 'Water / Coastal Corridor';
  if (m.vegetationFraction >= 0.45 && m.buildingDensity < 0.12) return 'Urban Park / Vegetated';
  if (m.buildingDensity >= 0.42 && m.meanHeightM >= 22) return 'LCZ 1–2: Compact High/Mid-Rise';
  if (m.buildingDensity >= 0.30) return 'LCZ 3: Compact Low-Rise';
  if (m.buildingDensity >= 0.16 && m.meanHeightM >= 15) return 'LCZ 4: Open High-Rise';
  if (m.buildingDensity >= 0.12 || m.imperviousFraction >= 0.38) return 'LCZ 5–6: Open Urban Fabric';
  if (m.imperviousFraction >= 0.2) return 'LCZ 9: Sparsely Built Suburban';
  return 'Natural / Rural Open';
}

/**
 * Computes physically grounded Urban Heat Island (UHI) air temperature delta &
 * surface/radiant modifiers following Oke (1973, 1982) & Stewart-Oke LCZ dynamics.
 * Neutral NWP background cells (!hasVectorDetail) return exact 0.0 °C anomaly so
 * regional weather values are never systematically biased cold or warm.
 */
export function computeUrbanHeatIsland(inputs: UHIInputs): UHIDecomposition {
  const { morphology, v10Ms, cloudCoverPct, ghiWm2, solarAltitudeDeg, localSolarHour } = inputs;

  // Oke wind-speed suppression: strong ventilation flushes urban canyon heat
  const safeWind = Math.max(0.5, v10Ms);
  const windDampingFactor = Math.min(1.0, Math.pow(0.5 / safeWind, 0.52));

  // Oke cloud-cover suppression: overcast skies trap rural longwave cooling, shrinking UHI delta
  const c = Math.max(0, Math.min(1, cloudCoverPct / 100));
  const cloudDampingFactor = Math.max(0.28, 1 - 0.68 * c * c);

  // When no local vector urban morphology exists, preserve NWP baseline identically (0.0 °C bias)
  if (!morphology.hasVectorDetail) {
    return {
      canopyDeltaC: 0,
      radiantSurfaceGain: 0,
      groundAlbedo: 0.2,
      groundHeatingCoeff: 0.015,
      parkCoolingC: 0,
      waterCoolingC: 0,
      windDampingFactor,
      cloudDampingFactor,
      svfEffective: 1.0,
      lczLabel: 'Regional Background (NWP)',
      totalAirDeltaC: 0,
    };
  }

  // Diurnal canopy thermal inertia curve:
  // Canopy UHI peaks 2-5 hours after sunset (20:00-02:00 local) and minimizes mid-morning (09:00-12:00).
  const hour = ((localSolarHour % 24) + 24) % 24;
  let diurnalCanopyFactor = 0.58;
  if (hour >= 19 || hour < 5) {
    diurnalCanopyFactor = 1.0; // nocturnal canyon heat release
  } else if (hour >= 16 && hour < 19) {
    diurnalCanopyFactor = 0.72 + ((hour - 16) / 3) * 0.28;
  } else if (hour >= 5 && hour < 10) {
    diurnalCanopyFactor = 1.0 - ((hour - 5) / 5) * 0.62;
  } else {
    // Daytime convective mixing 10:00..16:00
    diurnalCanopyFactor = 0.38 + (solarAltitudeDeg > 0 ? 0.14 : 0);
  }

  // Canyon geometry & thermal mass capacity (max ~4.8 °C under calm clear night in dense core)
  const heightNorm = Math.min(1, morphology.meanHeightM / 35);
  const canyonFactor = 1 - Math.max(0.15, Math.min(1, morphology.svf));
  const urbanMass =
    0.58 * Math.min(1, morphology.buildingDensity / 0.55) +
    0.27 * Math.min(1, morphology.imperviousFraction / 0.7) +
    0.15 * heightNorm;

  const potentialMaxUhiC =
    (3.4 * urbanMass + 1.8 * canyonFactor) * (1 - 0.25 * morphology.vegetationFraction);
  const canopyDeltaC = Math.max(
    0,
    potentialMaxUhiC * windDampingFactor * cloudDampingFactor * diurnalCanopyFactor
  );

  // Evapotranspiration cooling relative to neutral rural background (vegFraction ~0.45):
  // Urban parks/forests above 0.45 produce genuine Park Cool Island negative anomalies.
  const excessVeg = Math.max(0, morphology.vegetationFraction - 0.45) / 0.55;
  const vegPeakFactor = ghiWm2 > 120 ? 1.15 : 0.75;
  const parkCoolingC =
    Math.min(1.6, 1.45 * Math.pow(excessVeg, 0.85) * vegPeakFactor) *
    (0.55 + 0.45 * windDampingFactor);

  // Water body daytime cooling & slight nighttime buffering
  const isDay = solarAltitudeDeg > 2;
  const waterCoolingC =
    morphology.waterFraction * (isDay ? 1.45 : 0.45) * (0.6 + 0.4 * Math.min(1, safeWind / 3));

  const totalAirDeltaC = Math.max(-1.8, Math.min(5.5, canopyDeltaC - parkCoolingC - waterCoolingC));

  // Surface / radiant UHI modifiers for MRT:
  // Dense dark asphalt lowers albedo (0.12 vs 0.20) & heats more strongly under GHI
  const groundAlbedo = Math.max(
    0.11,
    Math.min(
      0.28,
      0.20 -
        0.08 * morphology.imperviousFraction +
        0.05 * morphology.vegetationFraction -
        0.05 * morphology.waterFraction
    )
  );
  const groundHeatingCoeff = Math.max(
    0.004,
    0.015 +
      0.011 * morphology.imperviousFraction -
      0.008 * morphology.vegetationFraction -
      0.011 * morphology.waterFraction
  );

  const radiantSurfaceGain =
    ghiWm2 > 0
      ? Math.max(0, (groundHeatingCoeff - 0.015) * ghiWm2)
      : Math.max(0, canopyDeltaC * 0.45);

  return {
    canopyDeltaC,
    radiantSurfaceGain,
    groundAlbedo,
    groundHeatingCoeff,
    parkCoolingC,
    waterCoolingC,
    windDampingFactor,
    cloudDampingFactor,
    svfEffective: morphology.svf,
    lczLabel: classifyLCZ(morphology),
    totalAirDeltaC,
  };
}
