import React, { useState } from 'react';
import { AlertTriangle, HelpCircle, Moon, Pause, Play, Sun } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { getSolarPosition } from '../thermal/solar';
import type { ClimateScenario, ProjectionHorizon } from '../thermal/types';
import { formatLeadOffset, formatLocalTimeFromLng } from '../utils/format';

const HORIZON_OPTIONS: ReadonlyArray<{ id: ProjectionHorizon; label: string; sub: string }> = [
  { id: '48h', label: '48h', sub: 'Live Hourly' },
  { id: '7d', label: '7d', sub: 'Extended' },
  { id: '14d', label: '14d', sub: 'Long Range' },
  { id: '2035', label: '2035', sub: 'Climate' },
  { id: '2050', label: '2050', sub: 'Climate' },
];

function missBadgeClass(pct: number): string {
  if (pct < 18) {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  if (pct < 38) {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
  }
  if (pct < 60) {
    return 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30';
  }
  return 'bg-rose-500/18 text-rose-700 dark:text-rose-300 border-rose-500/35';
}

export const TimeScrubber: React.FC = () => {
  const horizon = useMapStore((s) => s.horizon);
  const setHorizon = useMapStore((s) => s.setHorizon);
  const climateScenario = useMapStore((s) => s.climateScenario);
  const setClimateScenario = useMapStore((s) => s.setClimateScenario);
  const hourIndex = useMapStore((s) => s.hourIndex);
  const hoursCount = useMapStore((s) => s.hoursCount);
  const setHourIndex = useMapStore((s) => s.setHourIndex);
  const isPlaying = useMapStore((s) => s.isPlaying);
  const setIsPlaying = useMapStore((s) => s.setIsPlaying);
  const timestampsUtcMs = useMapStore((s) => s.timestampsUtcMs);
  const viewportCenter = useMapStore((s) => s.viewportCenter);
  const referenceNowUtcMs = useMapStore((s) => s.referenceNowUtcMs);
  const viewportMeanMissPct = useMapStore((s) => s.viewportMeanMissPct);
  const viewportMeanSigmaC = useMapStore((s) => s.viewportMeanSigmaC);
  const usedEnsemble = useMapStore((s) => s.usedEnsemble);
  const usedCmip6 = useMapStore((s) => s.usedCmip6);
  const isFetchingWeather = useMapStore((s) => s.isFetchingWeather);
  const isComputingWorker = useMapStore((s) => s.isComputingWorker);

  const [showUncPopover, setShowUncPopover] = useState(false);

  const activeUtcMs = timestampsUtcMs[hourIndex] ?? Date.now();
  const leadHours = Math.max(0, (activeUtcMs - referenceNowUtcMs) / 3_600_000);
  const timeFormatted = formatLocalTimeFromLng(activeUtcMs, viewportCenter[0]);
  const solar = getSolarPosition(viewportCenter[1], viewportCenter[0], activeUtcMs);
  const isClimate = horizon === '2035' || horizon === '2050';

  return (
    <section
      aria-label="Projection Timeline and Uncertainty"
      className="fixed bottom-2.5 left-2.5 z-20 w-[calc(100vw-20px)] md:w-[min(540px,calc(100vw-385px))]"
    >
      <div className="hc-panel relative rounded-2xl px-3.5 py-2.5">
        {/* Top Row: Horizon Switcher + Uncertainty Probability Meter */}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 rounded-xl bg-black/5 p-0.5 dark:bg-white/5">
            {HORIZON_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                id={`hc-horizon-${opt.id}`}
                type="button"
                onClick={() => setHorizon(opt.id)}
                className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                  horizon === opt.id
                    ? 'bg-slate-900 text-white shadow-sm dark:bg-slate-100 dark:text-slate-900'
                    : 'opacity-70 hover:opacity-100'
                }`}
                title={`${opt.sub} projection`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {isClimate && (
            <div className="flex items-center gap-1 rounded-lg bg-black/5 p-0.5 text-[10px] font-semibold dark:bg-white/5">
              {(['ssp245', 'ssp585'] as ClimateScenario[]).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setClimateScenario(sc)}
                  className={`rounded px-1.5 py-0.5 transition ${
                    climateScenario === sc
                      ? 'bg-orange-600 text-white'
                      : 'opacity-65 hover:opacity-100'
                  }`}
                >
                  {sc === 'ssp245' ? 'SSP2-4.5' : 'SSP5-8.5'}
                </button>
              ))}
            </div>
          )}

          {/* Projection Error Probability Badge */}
          <button
            id="hc-uncertainty-badge"
            type="button"
            onClick={() => setShowUncPopover((v) => !v)}
            className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${missBadgeClass(
              viewportMeanMissPct
            )}`}
            title="Rough estimate (not checked against observations) of the chance the actual UTCI differs by more than ±2.0 °C from this projection"
          >
            {viewportMeanMissPct >= 45 && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
            <span className="font-mono-num">~{viewportMeanMissPct}% likely off</span>
            <HelpCircle className="h-3 w-3 opacity-70" />
          </button>
        </div>

        {/* Uncertainty Breakdown Popover */}
        {showUncPopover && (
          <div className="hc-panel-elevated absolute bottom-full left-0 z-40 mb-2 w-72 rounded-xl p-3 text-xs sm:w-80 md:left-[268px]">
            <div className="mb-1.5 flex items-center justify-between font-bold">
              <span>Projection Error Likelihood</span>
              <button
                type="button"
                onClick={() => setShowUncPopover(false)}
                className="text-[11px] opacity-60 hover:opacity-100"
              >
                Close
              </button>
            </div>
            <p className="mb-2 text-[11px] leading-relaxed opacity-80">
              Probability true UTCI deviates by <strong>&gt; ±2.0 °C</strong> from this projection:
              <strong className="font-mono-num ml-1">{viewportMeanMissPct}%</strong> (1σ spread ≈ ±
              <span className="font-mono-num">{viewportMeanSigmaC.toFixed(2)} °C</span>).
            </p>
            <div className="hc-subtle-box space-y-1 rounded-lg p-2 text-[11px]">
              <div className="flex justify-between">
                <span className="opacity-70">Horizon Source:</span>
                <span className="font-semibold">
                  {isClimate
                    ? usedCmip6
                      ? `CMIP6 HighResMIP ${horizon} (${climateScenario.toUpperCase()})`
                      : `IPCC AR6 ${horizon} (${climateScenario.toUpperCase()})`
                    : usedEnsemble
                    ? '51-Member ECMWF Ensemble'
                    : 'Skill-Decay + Cloud Model'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="opacity-70">Lead Offset:</span>
                <span className="font-mono-num font-semibold">
                  {isClimate ? `${horizon} Outlook` : formatLeadOffset(leadHours)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="opacity-70">Map Reliability:</span>
                <span className="font-semibold">
                  {viewportMeanMissPct < 20
                    ? 'High confidence'
                    : viewportMeanMissPct < 45
                    ? 'Moderate — track trends'
                    : 'Low — scenario guidance only'}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Scrubber Row */}
        <div className="flex items-center gap-2.5">
          <button
            id="hc-play-btn"
            type="button"
            onClick={() => setIsPlaying(!isPlaying)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
            aria-label={isPlaying ? 'Pause forecast timeline' : 'Play forecast timeline'}
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 ml-0.5" />}
          </button>

          <div className="min-w-0 flex-1">
            <input
              id="hc-time-slider"
              type="range"
              min={0}
              max={Math.max(0, hoursCount - 1)}
              step={1}
              value={hourIndex}
              onChange={(e) => {
                setIsPlaying(false);
                setHourIndex(Number(e.target.value));
              }}
              className="hc-slider w-full"
              aria-label="Forecast Hour Slider"
            />
            <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 truncate font-medium">
                {solar.isDaylight ? (
                  <Sun className="h-3 w-3 shrink-0 text-amber-500" />
                ) : (
                  <Moon className="h-3 w-3 shrink-0 text-sky-400" />
                )}
                <span className="truncate">
                  {isClimate ? `${horizon} Diurnal Cycle • ${timeFormatted.localLabel}` : timeFormatted.localLabel}
                </span>
              </div>
              <div className="font-mono-num shrink-0 text-[10px] opacity-65">
                {isFetchingWeather || isComputingWorker ? 'Syncing…' : isClimate ? climateScenario.toUpperCase() : formatLeadOffset(leadHours)}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
