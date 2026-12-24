/**
 * The About page's worked example: one hot Manila noon, in the sun and in the shade. Only the
 * weather inputs are written here; every result comes from the same functions the map uses.
 */
import { classifyHeatIndex } from '../../thermal/constants';
import { computeHeatIndexC } from '../../thermal/indices';
import { computeSolarMRT } from '../../thermal/mrt';
import { getSolarPosition } from '../../thermal/solar';
import { computeUTCI } from '../../thermal/utci';

export const UTCI_EXAMPLE_INPUT = {
  taC: 33,
  rhPct: 60,
  v10Ms: 1.5,
  ghiWm2: 900,
  dniWm2: 750,
  dhiWm2: 180,
  cloudCoverPct: 20,
  lat: 14.6,
  lng: 121.0,
  /** 12:00 in Manila on 15 April */
  utcMs: Date.UTC(2026, 3, 15, 4, 0),
} as const;

function side(fSun: 0 | 1) {
  const i = UTCI_EXAMPLE_INPUT;
  const tmrtC = computeSolarMRT({
    taC: i.taC,
    rhPct: i.rhPct,
    ghiWm2: i.ghiWm2,
    dniWm2: i.dniWm2,
    dhiWm2: i.dhiWm2,
    cloudCoverPct: i.cloudCoverPct,
    solarAltitudeDeg: getSolarPosition(i.lat, i.lng, i.utcMs).altitudeDeg,
    fSun,
  });
  const utci = computeUTCI(i.taC, tmrtC, i.v10Ms, i.rhPct);
  return { tmrtC, utciC: utci.utciC, stress: utci.category.label };
}

export function computeUtciExample() {
  const heatIndexC = computeHeatIndexC(UTCI_EXAMPLE_INPUT.taC, UTCI_EXAMPLE_INPUT.rhPct);
  return {
    sun: side(1),
    shade: side(0),
    heatIndexC,
    heatIndexLabel: classifyHeatIndex(heatIndexC)!.label,
  };
}
