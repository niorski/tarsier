import React, { useState } from 'react';
import { ChevronDown, ChevronUp, HelpCircle, Info } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { buildLegendGradientCSS, heatLevelColors, keyPosition, normalizeMetricValue } from '../thermal/colormaps';
import { METRIC_METADATA, scalarMetadata } from '../thermal/constants';
import { isLevelMetric, levelAt, levelsOf, type LevelMetric } from '../thermal/levels';
import { formatFeels, formatHour, formatLevelRange, formatMetricTick, formatTemp, formatWind } from '../utils/format';
import { COPY } from './copy';
import { GreenSpacesList, GreenSpacesToggle, useGreenSpacesInView } from './GreenSpacesInView';
import { GreenSpaceMark } from './GreenSpaceMark';

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600';

/** Relative widths of the five level blocks; "Comfortable" and "Very strong" need more room. */
const LEVEL_WIDTHS: Record<LevelMetric, readonly number[]> = {
  utci: [1, 1, 1, 1.1, 1],
  heat_index: [1.25, 1, 1, 1, 1],
};
/** An airport reading older than this says little about now */
const READING_MAX_AGE_MS = 3 * 60 * 60 * 1000;

/** Where a value sits across the five level blocks (0..1). */
function levelBarPosition(metric: LevelMetric, valueC: number): number {
  const widths = LEVEL_WIDTHS[metric];
  const sum = (w: readonly number[]) => w.reduce((a, b) => a + b, 0);
  const { level, along } = keyPosition(metric, valueC);
  return (sum(widths.slice(0, level)) + along * widths[level]!) / sum(widths);
}

const Needle: React.FC<{ leftPct: number; text: string }> = ({ leftPct, text }) => (
  <div
    id="hc-legend-needle"
    className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 transition-[left] duration-75"
    style={{ left: `${(leftPct * 100).toFixed(2)}%` }}
  >
    <div className="font-mono-num mb-0.5 rounded bg-slate-900 px-1.5 py-0.5 text-xs font-bold whitespace-nowrap text-white shadow dark:bg-slate-100 dark:text-slate-900">
      {text}
    </div>
    <div className="mx-auto h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent border-t-slate-900 dark:border-t-slate-100" />
  </div>
);

export const LegendHUD: React.FC = () => {
  const mapView = useMapStore((s) => s.mapView);
  const activeMetric = useMapStore((s) => s.activeMetric);
  const colorMode = useMapStore((s) => s.colorMode);
  const colorblindSafe = useMapStore((s) => s.colorblindSafe);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const hoverReadout = useMapStore((s) => s.hoverReadout);
  const centerReadout = useMapStore((s) => s.centerReadout);
  const weatherDataStatus = useMapStore((s) => s.weatherDataStatus);
  const weatherFetchedAtMs = useMapStore((s) => s.weatherFetchedAtMs);
  const fineStatus = useMapStore((s) => s.fineStatus);
  const surfaceHeatInfo = useMapStore((s) => s.surfaceHeatInfo);
  const exposureMode = useMapStore((s) => s.exposureMode);
  const windUnit = useMapStore((s) => s.windUnit);
  const airportReading = useMapStore((s) => s.airportReading);
  const hasInspected = useMapStore((s) => s.inspected !== null || s.activityId !== null || s.calendarOpen);

  const [moreOpen, setMoreOpen] = useState(false);
  const [scaleOpen, setScaleOpen] = useState(false);
  const [greenOpen, setGreenOpen] = useState(false);
  const greenSpaces = useGreenSpacesInView();

  const isGround = mapView === 'surface_heat';
  const levelMetric = !isGround && isLevelMetric(activeMetric) ? activeMetric : null;
  const scalarId = isGround ? 'surface_heat' : activeMetric;
  const meta = scalarMetadata(scalarId);
  const [minDomain, maxDomain] = meta.domain;
  const gradientCSS = buildLegendGradientCSS(scalarId, isGround ? 'continuous' : colorMode, colorblindSafe);

  const hoverValue = hoverReadout !== null && Number.isFinite(hoverReadout.value) ? hoverReadout.value : null;
  const hoverLevel = levelMetric && hoverValue !== null ? levelAt(levelMetric, hoverValue) : null;
  // One spot in words: under the pointer, or else the middle of the map
  const spot = hoverValue !== null ? hoverReadout : centerReadout;
  const spotLevel = levelMetric && spot ? levelAt(levelMetric, spot.value) : null;
  const usual = levelMetric === 'utci' ? spot?.versusUsual : null;
  const reading =
    airportReading && fineStatus !== 'outside' && Date.now() - airportReading.utcMs < READING_MAX_AGE_MS
      ? airportReading
      : null;
  // Ground heat is a 0-100 rank, never degrees
  const needleText =
    hoverValue !== null
      ? isGround
        ? `${Math.round(hoverValue)}%`
        : levelMetric
        ? formatFeels(levelMetric, hoverValue, tempUnit)
        : formatTemp(hoverValue, tempUnit, 0, Boolean(meta.isDelta))
      : '';

  const fetchedClock =
    weatherFetchedAtMs !== null
      ? new Date(weatherFetchedAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : null;
  const dataNotice =
    weatherDataStatus === 'unavailable'
      ? COPY.weather.unavailable
      : weatherDataStatus === 'cached'
      ? COPY.weather.cached(fetchedClock)
      : null;

  const fineLine =
    fineStatus === 'loading'
      ? COPY.status.loading
      : fineStatus === 'error'
      ? COPY.status.error
      : fineStatus === 'outside'
      ? COPY.status.outside
      : COPY.legend.neighbourhoodEstimate;

  const title = isGround ? COPY.ground.title : levelMetric ? COPY.legend.levelsTitle[levelMetric] : meta.name;
  const subtitle = isGround
    ? COPY.ground.seenBySatellite
    : levelMetric
    ? COPY.legend.levelsSubtitle(levelMetric, exposureMode)
    : COPY.legend.expertTitle;

  const groundNoData =
    fineStatus === 'outside'
      ? COPY.ground.noDataOutside
      : fineStatus === 'loading'
      ? COPY.ground.noDataLoading
      : fineStatus === 'error'
      ? COPY.ground.noDataError
      : null;

  const groundScene = surfaceHeatInfo
    ? COPY.ground.scene(
        surfaceHeatInfo.firstYear === surfaceHeatInfo.lastYear
          ? String(surfaceHeatInfo.firstYear)
          : `${surfaceHeatInfo.firstYear}–${surfaceHeatInfo.lastYear}`,
        surfaceHeatInfo.sceneCount,
        surfaceHeatInfo.localTime
      )
    : COPY.ground.sceneNoInfo;

  return (
    <aside
      id="hc-legend-hud"
      aria-label={COPY.legend.ariaLabel}
      className={`pointer-events-auto w-full shrink-0 ${hasInspected ? 'max-md:hidden' : ''}`}
    >
      <div className="hc-panel rounded-2xl px-3 pt-1 pb-1.5">
        {/* Header: the buttons float in the corner so the header stays two lines tall */}
        <div className={`relative min-h-8 ${greenSpaces ? 'pr-20' : 'pr-11'}`}>
          <p className="m-0 text-xs leading-snug text-[var(--hc-text-muted)]">
            <span id="hc-legend-title" className="mr-1.5 text-sm leading-tight font-bold text-[var(--hc-text)]">
              {title}
            </span>
            {isGround ? (
              <span>{subtitle}</span>
            ) : (
              <span
                className="inline-block"
                id="hc-fine-status"
                data-status={fineStatus}
                role={fineStatus === 'ready' ? undefined : 'status'}
              >
                {fineStatus === 'ready' ? subtitle : fineLine}
              </span>
            )}
          </p>
          {spotLevel && levelMetric && (
            <p id="hc-key-spot" className="m-0 text-[11px] leading-snug">
              <span className="text-[var(--hc-text-muted)]">
                {hoverValue !== null ? COPY.keySpot.pointer : COPY.keySpot.middle}:
              </span>{' '}
              <span className="font-semibold">
                {COPY.keySpot.text(formatFeels(levelMetric, spot!.value, tempUnit), spotLevel.shortLabel)}
              </span>
              {usual && <span> {COPY.usualShort[usual]}</span>}
            </p>
          )}
          {greenSpaces && (
            <GreenSpacesToggle
              count={greenSpaces.length}
              open={greenOpen}
              onToggle={() => {
                setGreenOpen((o) => !o);
                setMoreOpen(false);
              }}
            />
          )}
          <button
            id="hc-legend-more-toggle"
            type="button"
            aria-expanded={moreOpen}
            aria-label={moreOpen ? COPY.legend.lessInfo : COPY.legend.moreInfo}
            title={moreOpen ? COPY.legend.lessInfo : COPY.legend.moreInfo}
            onClick={() => {
              setMoreOpen((o) => !o);
              setGreenOpen(false);
            }}
            className={`absolute -top-2 -right-2 flex h-11 w-11 items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/10 ${focusRing}`}
          >
            <HelpCircle className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Colour key */}
        {levelMetric ? (
          <div className="relative mt-0.5 [@media(hover:hover)]:pt-6">
            {hoverValue !== null && (
              <Needle
                leftPct={levelBarPosition(levelMetric, hoverValue)}
                text={needleText}
              />
            )}
            <ol
              aria-label={COPY.legend.levelsAriaLabel}
              className="m-0 grid list-none gap-1 p-0"
              style={{ gridTemplateColumns: LEVEL_WIDTHS[levelMetric].map((w) => `${w}fr`).join(' ') }}
            >
              {levelsOf(levelMetric).map((level) => {
                const active = hoverLevel?.id === level.id;
                return (
                  <li key={level.id} className="min-w-0 text-center" data-level={level.id}>
                    <div
                      className={`h-3.5 rounded-md border border-black/25 dark:border-white/30 ${
                        active ? 'ring-2 ring-slate-900 ring-offset-1 dark:ring-white' : ''
                      }`}
                      style={{
                        background: `linear-gradient(to right, ${heatLevelColors(levelMetric, level, colorMode, colorblindSafe).join(', ')})`,
                      }}
                      aria-hidden="true"
                    />
                    <div
                      className={`mt-1 text-[11px] leading-tight break-normal ${
                        active ? 'font-extrabold' : 'font-bold'
                      }`}
                    >
                      {level.shortLabel}
                    </div>
                    <div className="font-mono-num text-[11px] leading-tight text-[var(--hc-text-muted)]">
                      {formatLevelRange(levelMetric, level, tempUnit, true)}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : (
          <div className="relative mt-0.5 [@media(hover:hover)]:pt-6">
            {hoverValue !== null && (
              <Needle
                leftPct={normalizeMetricValue(scalarId, hoverValue)}
                text={needleText}
              />
            )}
            <div
              className="h-3.5 w-full rounded-md border border-black/25 dark:border-white/30"
              style={{ background: gradientCSS }}
              aria-hidden="true"
            />
            <div className="font-mono-num relative mt-1 h-4 text-xs text-[var(--hc-text-muted)]">
              {(isGround ? [0, 50, 100] : meta.ticks).map((tick) => {
                const pct = ((tick - minDomain) / (maxDomain - minDomain)) * 100;
                if (!isGround && (pct < 6 || pct > 94)) return null;
                return (
                  <span
                    key={tick}
                    className={`absolute ${
                      isGround && pct <= 0 ? '' : isGround && pct >= 100 ? '-translate-x-full' : '-translate-x-1/2'
                    }`}
                    style={{ left: `${pct.toFixed(1)}%` }}
                  >
                    {isGround ? `${tick}%` : formatMetricTick(tick, tempUnit, activeMetric)}
                  </span>
                );
              })}
            </div>
            {isGround && (
              <div className="mt-0.5 flex justify-between text-xs font-semibold">
                <span>{COPY.ground.cool}</span>
                <span>{COPY.ground.hot}</span>
              </div>
            )}
          </div>
        )}

        {/* Plain notes */}
        {isGround && (
          <div className="mt-1.5 space-y-1 text-xs leading-snug">
            <p id="hc-ground-note" className="m-0 font-semibold">
              {COPY.ground.subtitle}
            </p>
            <p className="m-0 text-[var(--hc-text-muted)]">{groundScene}</p>
            {groundNoData && (
              <p id="hc-ground-nodata" className="m-0 font-semibold text-amber-900 dark:text-amber-200">
                {groundNoData}
              </p>
            )}
          </div>
        )}

        {!levelMetric && !isGround && (
          <>
            <div className="mt-1 flex items-start justify-between gap-2">
              <p className="m-0 text-xs leading-snug text-[var(--hc-text-muted)]">{COPY.legend.expertNote}</p>
              <button
                id="hc-scale-info-toggle"
                type="button"
                aria-expanded={scaleOpen}
                onClick={() => setScaleOpen((o) => !o)}
                className={`flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/10 ${focusRing}`}
              >
                <span>{scaleOpen ? COPY.legend.expertInfoClose : COPY.legend.expertInfoOpen}</span>
                {scaleOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
              </button>
            </div>
            {scaleOpen && (
              <p className="hc-subtle-box m-0 mt-1 rounded-xl p-2 text-xs leading-relaxed">
                {METRIC_METADATA[activeMetric].description}
              </p>
            )}
            {METRIC_METADATA[activeMetric].disclaimer && (
              <div className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-amber-500/15 px-2 py-1.5 text-xs text-amber-950 dark:text-amber-100">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{METRIC_METADATA[activeMetric].disclaimer}</span>
              </div>
            )}
          </>
        )}

        {/* Honest status lines */}
        {dataNotice && !isGround && (
          <div
            id="hc-data-status-notice"
            data-status={weatherDataStatus}
            role="status"
            className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-rose-500/15 px-2 py-1.5 text-xs font-semibold text-rose-950 dark:text-rose-100"
          >
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{dataNotice}</span>
          </div>
        )}
        {!isGround && fineStatus === 'ready' && (
          <p className="m-0 mt-1 text-xs leading-snug text-[var(--hc-text-muted)] max-md:hidden">
            {COPY.legend.neighbourhoodEstimate}
          </p>
        )}

        {/* More */}
        {moreOpen && (
          <div
            id="hc-legend-more"
            className="hc-subtle-box hc-scrollbar mt-2 max-h-[34vh] space-y-2 overflow-y-auto rounded-xl p-2.5 text-xs leading-relaxed"
          >
            {!isGround && reading && (
              <p id="hc-airport-reading" className="m-0 font-semibold">
                {COPY.airport(
                  formatHour(reading.utcMs, 121),
                  formatTemp(reading.airC, tempUnit, 0),
                  `${Math.round(reading.rhPct)}%`,
                  formatWind(reading.windMs, windUnit)
                )}
              </p>
            )}
            {levelMetric && (
              <>
                <ul id="hc-legend-levels" className="m-0 list-none space-y-1 p-0">
                  {levelsOf(levelMetric).map((level) => (
                    <li key={level.id}>
                      <strong>{level.label}</strong> ({formatLevelRange(levelMetric, level, tempUnit)}): {level.guidance}
                    </li>
                  ))}
                </ul>
                <p className="m-0">{COPY.legend.levelsSource[levelMetric]}</p>
              </>
            )}
            {usual && <p className="m-0">{COPY.usualNote}</p>}
            {!isGround && fineStatus === 'ready' && (
              <p className="m-0 md:hidden">{COPY.legend.neighbourhoodEstimate}</p>
            )}
            <div
              id="hc-natural-legend"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-black/10 pt-2 dark:border-white/15"
            >
              <span className="flex items-center gap-1.5">
                <GreenSpaceMark />
                {COPY.legend.natureStrip.parks}
              </span>
              <span className="flex items-center gap-1.5">
                <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                  <path
                    d="M1.5 6.5c1.8-1.8 3.6-1.8 5.2 0s3.4 1.8 5.2 0c1-.9 1.8-1.2 2.6-1"
                    fill="none"
                    stroke="#0284C7"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                  <path
                    d="M1.5 11c1.8-1.8 3.6-1.8 5.2 0s3.4 1.8 5.2 0c1-.9 1.8-1.2 2.6-1"
                    fill="none"
                    stroke="#38BDF8"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
                {COPY.legend.natureStrip.water}
              </span>
              <span className="flex items-center gap-1.5">
                <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                  <path
                    d="M1.5 12.5L6 5.5l3 4.2 2-2.7 3.5 5.5z"
                    fill="#64748B"
                    fillOpacity="0.35"
                    stroke="#475569"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                </svg>
                {COPY.legend.natureStrip.high}
              </span>
            </div>
            {!isGround && (
              <div id="hc-validity-hatch-key" className="flex items-start gap-1.5">
                <span
                  aria-hidden="true"
                  className="mt-0.5 inline-block h-3.5 w-3.5 shrink-0 rounded-sm border border-black/25"
                  style={{
                    backgroundImage:
                      'repeating-linear-gradient(45deg, rgba(107,115,128,0.75) 0 1px, transparent 1px 4px), repeating-linear-gradient(-45deg, rgba(107,115,128,0.75) 0 1px, transparent 1px 4px)',
                  }}
                />
                <span>{COPY.legend.hatchKey}</span>
              </div>
            )}
          </div>
        )}

        {greenOpen && greenSpaces && (
          <GreenSpacesList
            spaces={greenSpaces}
            compact={hasInspected}
            onGo={() => {
              // On phones the open list hides most of the map, so make room for the place
              if (!window.matchMedia('(max-width: 767px)').matches) return;
              setGreenOpen(false);
              document.getElementById('hc-green-list-toggle')?.focus();
            }}
          />
        )}
      </div>
    </aside>
  );
};
