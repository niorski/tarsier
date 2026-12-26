import { classifyHeatIndex, classifyUTCI, HEAT_INDEX_LEVELS, UTCI_STRESS_CATEGORIES } from './constants';
import type { ScalarId } from './types';

/** The measures shown as named levels instead of a plain scale. UTCI is the app's main one. */
export type LevelMetric = 'utci' | 'heat_index';

export interface HeatLevel {
  id: string;
  minC: number;
  maxC: number;
  label: string;
  /** For tight spaces such as the key */
  shortLabel: string;
  guidance: string;
}

export function isLevelMetric(metric: ScalarId): metric is LevelMetric {
  return metric === 'utci' || metric === 'heat_index';
}

const UTCI_LEVELS: readonly HeatLevel[] = UTCI_STRESS_CATEGORIES.map((c) => ({
  id: `utci_${c.id}`,
  minC: c.minC,
  maxC: c.maxC,
  label: c.label,
  shortLabel: c.shortLabel,
  guidance: c.guidance,
}));
const HEAT_LEVELS: Record<LevelMetric, readonly HeatLevel[]> = {
  // The five classes from "no stress" up; the cold ones only occur far from Metro Manila
  utci: UTCI_LEVELS.slice(5),
  heat_index: HEAT_INDEX_LEVELS.map((l) => ({ ...l, shortLabel: l.label })),
};

/** The five levels in the key, coolest first. */
export function levelsOf(metric: LevelMetric): readonly HeatLevel[] {
  return HEAT_LEVELS[metric];
}

/** The level of a value, cold classes included; null when there is no value. */
export function levelAt(metric: LevelMetric, valueC: number): HeatLevel | null {
  if (!Number.isFinite(valueC)) return null;
  if (metric === 'utci') return UTCI_LEVELS[classifyUTCI(valueC).id + 5]!;
  const level = classifyHeatIndex(valueC);
  return HEAT_LEVELS.heat_index.find((l) => l.id === level?.id) ?? null;
}

/** Too hot to recommend any hour: UTCI "very strong" and up, or PAGASA "Danger" and up. */
export function isDangerousLevel(metric: LevelMetric, level: HeatLevel): boolean {
  return level.minC >= (metric === 'utci' ? 38 : 41);
}
