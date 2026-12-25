import React, { useState } from 'react';
import { AlertTriangle, CalendarDays, HelpCircle, Moon, Pause, Play, Sun } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { dayOffsetOf, localMidnightUtcMs } from '../thermal/calendar';
import { getSolarPosition } from '../thermal/solar';
import type { ProjectionHorizon } from '../thermal/types';
import { formatFriendlyTime, formatLeadOffset, formatMargin } from '../utils/format';
import { marginAt } from '../utils/margin';
import { COPY } from './copy';

const HORIZON_OPTIONS: ReadonlyArray<{ id: ProjectionHorizon; label: string; sub: string }> = [
  { id: '48h', label: '48h', sub: COPY.options.horizon48 },
  { id: '7d', label: '7d', sub: COPY.options.horizon7 },
  { id: '14d', label: '14d', sub: COPY.options.horizon14 },
];

function missBadgeClass(pct: number): string {
  if (pct < 18) {
    return 'bg-emerald-500/15 text-emerald-900 dark:text-emerald-200 border-emerald-600/40';
  }
  if (pct < 38) {
    return 'bg-amber-500/15 text-amber-900 dark:text-amber-200 border-amber-600/40';
  }
  if (pct < 60) {
    return 'bg-orange-500/15 text-orange-900 dark:text-orange-200 border-orange-600/40';
  }
  return 'bg-rose-500/18 text-rose-900 dark:text-rose-200 border-rose-600/45';
}

/** Expert controls: how far ahead the slider goes, and how sure the forecast is. Lives in Options. */
export const ForecastControls: React.FC = () => {
  const horizon = useMapStore((s) => s.horizon);
  const setHorizon = useMapStore((s) => s.setHorizon);
  const viewportMeanMissPct = useMapStore((s) => s.viewportMeanMissPct);
  const viewportMeanSigmaC = useMapStore((s) => s.viewportMeanSigmaC);
  const usedEnsemble = useMapStore((s) => s.usedEnsemble);
  const timestampsUtcMs = useMapStore((s) => s.timestampsUtcMs);
  const hourIndex = useMapStore((s) => s.hourIndex);
  const referenceNowUtcMs = useMapStore((s) => s.referenceNowUtcMs);
  const viewportCenter = useMapStore((s) => s.viewportCenter);
  const activeMetric = useMapStore((s) => s.activeMetric);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const [showUnc, setShowUnc] = useState(false);

  const activeUtcMs = timestampsUtcMs[hourIndex] ?? Date.now();
  const leadHours = Math.max(0, (activeUtcMs - referenceNowUtcMs) / 3_600_000);
  const margin = activeMetric === 'heat_index' ? marginAt(viewportCenter, activeUtcMs, referenceNowUtcMs) : null;

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label={COPY.options.sectionForecast}
        className="grid grid-cols-3 gap-1 rounded-xl bg-black/5 p-0.5 dark:bg-white/5"
      >
        {HORIZON_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            id={`hc-horizon-${opt.id}`}
            type="button"
            aria-pressed={horizon === opt.id}
            onClick={() => setHorizon(opt.id)}
            title={opt.sub}
            className={`min-h-11 rounded-lg px-2 py-1 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-orange-600 ${
              horizon === opt.id
                ? 'bg-slate-900 text-white shadow-sm dark:bg-slate-100 dark:text-slate-900'
                : 'hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            <span className="block">{opt.label}</span>
            <span className="block text-[11px] font-medium opacity-85">{opt.sub}</span>
          </button>
        ))}
      </div>

      {margin ? (
        <p id="hc-margin-info" className="hc-subtle-box m-0 rounded-xl px-3 py-2 text-xs leading-relaxed">
          <strong>{COPY.options.margin(formatMargin(margin.marginC, tempUnit))}</strong> {COPY.calendar.trust[margin.trust]}
        </p>
      ) : (
        <>
          <button
            id="hc-uncertainty-badge"
            type="button"
            aria-expanded={showUnc}
            onClick={() => setShowUnc((v) => !v)}
            className={`flex min-h-11 w-full items-center gap-2 rounded-xl border px-3 py-1.5 text-left text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-orange-600 ${missBadgeClass(
              viewportMeanMissPct
            )}`}
          >
            {viewportMeanMissPct >= 45 && <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />}
            <span className="min-w-0 flex-1">
              <span className="font-mono-num">~{viewportMeanMissPct}% likely off</span>
            </span>
            <HelpCircle className="h-4 w-4 shrink-0 opacity-80" aria-hidden="true" />
          </button>

          {showUnc && (
            <div className="hc-subtle-box space-y-1 rounded-xl p-2.5 text-xs leading-relaxed">
              <p>{COPY.options.likelyOff(viewportMeanMissPct)}</p>
              <p className="opacity-85">{COPY.options.likelyOffInfo}</p>
              <div className="font-mono-num opacity-85">
                Spread about ±{viewportMeanSigmaC.toFixed(2)} °C • {formatLeadOffset(leadHours)} •{' '}
                {usedEnsemble ? '51-run ensemble' : 'single forecast run'}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export const TimeScrubber: React.FC = () => {
  const mapView = useMapStore((s) => s.mapView);
  const hourIndex = useMapStore((s) => s.hourIndex);
  const hoursCount = useMapStore((s) => s.hoursCount);
  const setHourIndex = useMapStore((s) => s.setHourIndex);
  const isPlaying = useMapStore((s) => s.isPlaying);
  const setIsPlaying = useMapStore((s) => s.setIsPlaying);
  const timestampsUtcMs = useMapStore((s) => s.timestampsUtcMs);
  const viewportCenter = useMapStore((s) => s.viewportCenter);
  const referenceNowUtcMs = useMapStore((s) => s.referenceNowUtcMs);
  const isFetchingWeather = useMapStore((s) => s.isFetchingWeather);
  const horizon = useMapStore((s) => s.horizon);
  const activeMetric = useMapStore((s) => s.activeMetric);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const calendarOpen = useMapStore((s) => s.calendarOpen);
  const setCalendarOpen = useMapStore((s) => s.setCalendarOpen);
  const isComputingWorker = useMapStore((s) => s.isComputingWorker);

  // Ground heat does not change by the hour, so the slider is not shown for it.
  if (mapView === 'surface_heat') return null;

  const activeUtcMs = timestampsUtcMs[hourIndex] ?? Date.now();
  const timeLabel = formatFriendlyTime(activeUtcMs, viewportCenter[0], referenceNowUtcMs);
  const solar = getSolarPosition(viewportCenter[1], viewportCenter[0], activeUtcMs);
  const syncing = isFetchingWeather || isComputingWorker;
  const margin = activeMetric === 'heat_index' ? marginAt(viewportCenter, activeUtcMs, referenceNowUtcMs) : null;
  // Over a week or two the calendar picks the day and the slider covers just that day
  let first = 0;
  let last = Math.max(0, hoursCount - 1);
  if (horizon !== '48h' && hoursCount > 48) {
    const day = dayOffsetOf(activeUtcMs, viewportCenter[0], referenceNowUtcMs);
    const from = localMidnightUtcMs(viewportCenter[0], day, referenceNowUtcMs);
    const start = Math.round((from - timestampsUtcMs[0]!) / 3_600_000);
    first = Math.max(0, start);
    last = Math.min(last, start + 23);
  }

  return (
    <section
      id="hc-time-panel"
      aria-label="Forecast time"
      className="pointer-events-auto w-full md:w-[min(520px,calc(100vw-420px))] md:shrink-0"
    >
      <div className="hc-panel flex items-center gap-2 rounded-2xl px-2 py-0.5">
        <button
          id="hc-play-btn"
          type="button"
          onClick={() => setIsPlaying(!isPlaying)}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white transition hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 dark:bg-slate-100 dark:text-slate-900"
          aria-label={isPlaying ? COPY.time.pause : COPY.time.play}
        >
          {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2 text-sm leading-tight">
            <div id="hc-time-label" className="flex min-w-0 items-center gap-1.5 font-bold">
              {solar.isDaylight ? (
                <Sun className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-300" aria-hidden="true" />
              )}
              <span className="truncate">{timeLabel}</span>
            </div>
            {syncing ? (
              <div className="shrink-0 text-xs opacity-80">{COPY.time.syncing}</div>
            ) : (
              margin && (
                <span
                  id="hc-time-margin"
                  title={COPY.time.marginHint}
                  className="font-mono-num shrink-0 text-xs font-semibold text-[var(--hc-text-muted)]"
                >
                  <span className="sr-only">{COPY.time.marginName} </span>
                  {formatMargin(margin.marginC, tempUnit)}
                </span>
              )
            )}
          </div>
          <input
            id="hc-time-slider"
            type="range"
            min={first}
            max={last}
            step={1}
            value={hourIndex}
            onChange={(e) => {
              setIsPlaying(false);
              setHourIndex(Number(e.target.value));
            }}
            className="hc-slider -mt-0.5 block h-6 w-full"
            aria-label={COPY.time.sliderLabel}
            aria-valuetext={timeLabel}
          />
        </div>

        <button
          id="hc-calendar-btn"
          type="button"
          aria-pressed={calendarOpen}
          aria-label={COPY.calendar.button}
          title={COPY.calendar.button}
          onClick={() => setCalendarOpen(!calendarOpen)}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 ${
            calendarOpen ? 'bg-orange-600/15 ring-2 ring-orange-700/70 dark:ring-orange-400/80' : 'hover:bg-black/5 dark:hover:bg-white/10'
          }`}
        >
          <CalendarDays className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
};
