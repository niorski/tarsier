import { levelAt, type HeatLevel } from '../thermal/levels';
import type { ExposureMode } from '../thermal/types';

/** UTCI for the exposure the map does not show; null when the sun makes no difference, as after dark. */
export function otherExposure(
  { shadeC, sunC }: { shadeC: number; sunC: number },
  shown: ExposureMode
): { valueC: number; level: HeatLevel } | null {
  const valueC = shown === 'shade' ? sunC : shadeC;
  const level = levelAt('utci', valueC);
  return level && Math.abs(sunC - shadeC) >= 0.5 ? { valueC, level } : null;
}
