import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Building2,
  ChevronDown,
  ChevronUp,
  GitCompare,
  MapPin,
  Sun,
  Thermometer,
  Trees,
  Umbrella,
  Waves,
  Wind,
  X,
} from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { computeGoingOutAdvice } from '../thermal/advisory';
import { scalarColor } from '../thermal/colormaps';
import { classifyHeatIndex, comparisonFor, describeUTCI } from '../thermal/constants';
import type { ActivityRating, HourlyThermalPoint } from '../thermal/types';
import {
  convertTempFromC,
  formatDeltaSize,
  formatFriendlyTime,
  formatHeatIndex,
  formatHeatLevelRange,
  formatTemp,
  formatWind,
} from '../utils/format';
import { COPY } from './copy';

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600';

/** Black or white text, whichever reads better on the given colour (WCAG relative luminance). */
function readableTextOn(rgb: readonly [number, number, number]): string {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  // Slate text has a luminance of about 0.009; take the pair with the higher contrast ratio
  return (lum + 0.05) / 0.059 > 1.05 / (lum + 0.05) ? '#0f172a' : '#ffffff';
}

function ratingBadgeClass(r: ActivityRating): string {
  if (r === 'Ideal') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  if (r === 'Caution') return 'bg-amber-500/16 text-amber-700 dark:text-amber-300';
  return 'bg-rose-500/16 text-rose-700 dark:text-rose-300';
}

const UncertaintyFanSparkline: React.FC<{
  timeline: readonly HourlyThermalPoint[];
  activeIdx: number;
  tempUnit: 'C' | 'F';
  onSelectHour: (idx: number) => void;
}> = ({ timeline, activeIdx, tempUnit, onSelectHour }) => {
  const sample = timeline.slice(0, Math.min(timeline.length, 72));
  if (sample.length < 2) return null;

  const w = 320;
  const h = 88;
  const padX = 8;
  const padY = 10;

  let minT = Infinity;
  let maxT = -Infinity;
  for (const p of sample) {
    // Hours with missing inputs (NaN) are skipped rather than poisoning the scale
    if (Number.isFinite(p.uncertainty.p10C)) minT = Math.min(minT, p.uncertainty.p10C);
    if (Number.isFinite(p.uncertainty.p90C)) maxT = Math.max(maxT, p.uncertainty.p90C);
  }
  if (!Number.isFinite(minT) || !Number.isFinite(maxT)) return null;
  const span = Math.max(6, maxT - minT);

  const toX = (i: number) => padX + (i / (sample.length - 1)) * (w - padX * 2);
  const toY = (c: number) => h - padY - ((c - minT) / span) * (h - padY * 2);

  const finiteIdx = sample
    .map((p, i) => (Number.isFinite(p.utciC) && Number.isFinite(p.uncertainty.p10C) ? i : -1))
    .filter((i) => i >= 0);
  const p50Points = finiteIdx.map((i) => `${toX(i).toFixed(1)},${toY(sample[i]!.utciC).toFixed(1)}`);
  const upper = finiteIdx.map(
    (i) => `${toX(i).toFixed(1)},${toY(sample[i]!.uncertainty.p90C).toFixed(1)}`
  );
  const lower = [...finiteIdx]
    .reverse()
    .map((i) => `${toX(i).toFixed(1)},${toY(sample[i]!.uncertainty.p10C).toFixed(1)}`);
  const fanPolygon = [...upper, ...lower].join(' ');

  const clampedActive = Math.min(sample.length - 1, Math.max(0, activeIdx));
  const activePoint = sample[clampedActive]!;
  const ax = toX(clampedActive);
  const ay = Number.isFinite(activePoint.utciC) ? toY(activePoint.utciC) : h / 2;

  return (
    <div className="hc-subtle-box rounded-xl p-2.5">
      <div className="mb-1 flex items-center justify-between text-[10px]">
        <span className="font-semibold opacity-80">
          Feels-like trend and likely range (UTCI)
        </span>
        <span className="font-mono-num opacity-65">
          {Math.round(convertTempFromC(minT, tempUnit))}°..
          {Math.round(convertTempFromC(maxT, tempUnit))}°{tempUnit}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="h-22 w-full cursor-pointer overflow-visible"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
          const idx = Math.round(relX * (sample.length - 1));
          onSelectHour(Math.max(0, Math.min(sample.length - 1, idx)));
        }}
      >
        {/* Shaded uncertainty cone */}
        <polygon points={fanPolygon} fill="rgba(234, 88, 12, 0.16)" />
        {/* Median p50 line */}
        <polyline
          fill="none"
          stroke="#EA580C"
          strokeWidth="2"
          strokeLinejoin="round"
          points={p50Points.join(' ')}
        />
        {/* Active hour indicator */}
        <line
          x1={ax}
          y1={padY / 2}
          x2={ax}
          y2={h - padY / 2}
          stroke="currentColor"
          strokeOpacity="0.3"
          strokeDasharray="3 3"
        />
        <circle cx={ax} cy={ay} r="4" fill="#EA580C" stroke="#FFFFFF" strokeWidth="1.5" />
      </svg>
    </div>
  );
};

const PlaceCard: React.FC = () => {
  const inspected = useMapStore((s) => s.inspected);
  const setInspected = useMapStore((s) => s.setInspected);
  const inspectorTab = useMapStore((s) => s.inspectorTab);
  const setInspectorTab = useMapStore((s) => s.setInspectorTab);
  const hourIndex = useMapStore((s) => s.hourIndex);
  const setHourIndex = useMapStore((s) => s.setHourIndex);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const windUnit = useMapStore((s) => s.windUnit);
  const mapView = useMapStore((s) => s.mapView);
  const colorMode = useMapStore((s) => s.colorMode);
  const colorblindSafe = useMapStore((s) => s.colorblindSafe);
  const activeMetric = useMapStore((s) => s.activeMetric);
  const uhiEnabled = useMapStore((s) => s.uhiEnabled);
  const referenceNowUtcMs = useMapStore((s) => s.referenceNowUtcMs);
  const pinInspectedToCompare = useMapStore((s) => s.pinInspectedToCompare);

  const listingHours = useMapStore((s) => s.activityId !== null || s.calendarOpen);
  // Level 3 is open for one place at a time; tapping a new place goes back to level 2.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  const justExpanded = expandedId !== null;
  useEffect(() => {
    // On phones the sheet is short, so bring the new section into view; larger screens already show it
    if (justExpanded && window.matchMedia('(max-width: 767px)').matches) {
      detailsRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [justExpanded, expandedId]);

  // The list of best hours takes the card's place; the pin stays
  if (!inspected || listingHours) return null;

  const safeIdx = Math.min(hourIndex, Math.max(0, inspected.timeline.length - 1));
  const pt = inspected.timeline[safeIdx] ?? inspected.timeline[0];
  if (!pt) return null;

  const expanded = expandedId === inspected.id;
  const isGround = mapView === 'surface_heat';
  const utciCat = describeUTCI(pt.utciC);
  const level = classifyHeatIndex(pt.heatIndexC);
  const comparison = comparisonFor(pt.heatIndexC);
  const place = inspected.cityName ?? inspected.name;
  const subPlace = inspected.cityName && inspected.name !== inspected.cityName ? inspected.name : null;
  // With the heat island effect off, the number on the card has no neighbourhood part to explain
  const fine = uhiEnabled ? inspected.fine : null;
  const advice = computeGoingOutAdvice(inspected.timeline, safeIdx, inspected.lngLat[0]);
  const clock = (utcMs: number | null) =>
    utcMs === null ? '—' : formatFriendlyTime(utcMs, inspected.lngLat[0], referenceNowUtcMs);
  const diff = fine ? fine.differenceC : 0;
  const direction: 'hotter' | 'cooler' | 'same' = !fine
    ? 'same'
    : diff >= 0.05
    ? 'hotter'
    : diff <= -0.05
    ? 'cooler'
    : 'same';

  // Big number: ground temperature in the Ground heat layer, otherwise the heat index.
  let bigValueC: number | null = null;
  let bigColor: readonly [number, number, number] | null = null;
  let bigWord = '';
  let bigRange = '';
  let groundRankPct: number | null = null;
  let bigNote = '';
  if (isGround) {
    bigValueC = null;
    const rank = inspected.surfaceHeatRank;
    if (rank !== null && Number.isFinite(rank)) {
      groundRankPct = Math.round(rank);
      bigColor = scalarColor('surface_heat', rank, 'continuous', colorblindSafe);
      bigWord = COPY.card.groundRank(groundRankPct);
      bigNote = COPY.card.groundNote;
    } else {
      bigWord = COPY.card.groundNoData;
    }
  } else {
    bigValueC = Number.isFinite(pt.heatIndexC) ? pt.heatIndexC : null;
    if (level) {
      bigColor = scalarColor('heat_index', pt.heatIndexC, colorMode, colorblindSafe);
      bigWord = level.label;
      bigRange = formatHeatLevelRange(level, tempUnit);
      bigNote = level.guidance;
    } else {
      bigWord = COPY.card.noValue;
    }
  }

  const shadeDelta = advice.sunVsShadeDeltaC;
  const shadeText =
    Number.isFinite(shadeDelta) && shadeDelta >= 1
      ? COPY.card.shadeCooler(formatDeltaSize(shadeDelta, tempUnit))
      : COPY.card.shadeSame;

  const whyLabel =
    direction === 'hotter'
      ? COPY.card.whyHotter
      : direction === 'cooler'
      ? COPY.card.whyCooler
      : COPY.card.whySame;

  const sunShadeDeltaForBadge = shadeDelta;

  return (
    <aside
      id="hc-inspector-card"
      aria-label={COPY.card.ariaLabel}
      className="pointer-events-auto flex min-h-0 w-full max-w-full shrink flex-col max-h-[62vh] md:max-h-none"
    >
      <div className="hc-panel-elevated flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl">
        <div className="hc-scrollbar min-h-0 flex-1 overflow-y-auto">
          {/* Level 2: the glance at one place */}
          <div className="px-3.5 pt-2 pb-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 pt-1.5">
                <div className="flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 shrink-0 text-orange-700 dark:text-orange-400" aria-hidden="true" />
                  <h2 id="hc-inspector-place" className="font-display m-0 truncate text-lg font-bold">
                    {place}
                  </h2>
                </div>
                {subPlace && <div className="truncate pl-5.5 text-xs text-[var(--hc-text-muted)]">{subPlace}</div>}
              </div>
              <button
                id="hc-close-inspector-btn"
                type="button"
                onClick={() => setInspected(null)}
                className={`-mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/10 ${focusRing}`}
                aria-label={COPY.card.close}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-1.5 flex items-center gap-3">
              <div
                id="hc-card-value"
                className="font-mono-num shrink-0 rounded-2xl border border-black/20 px-3 py-1.5 text-3xl leading-none font-extrabold"
                style={
                  bigColor
                    ? { backgroundColor: `rgb(${bigColor.join(',')})`, color: readableTextOn(bigColor) }
                    : undefined
                }
              >
                {isGround
                  ? groundRankPct !== null
                    ? `${groundRankPct}%`
                    : '—'
                  : bigValueC !== null
                  ? formatHeatIndex(bigValueC, tempUnit)
                  : '—'}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--hc-text-muted)]">
                  {isGround ? '' : COPY.card.heatIndexLabel}
                </div>
                <div id="hc-card-level" className="text-lg leading-tight font-bold">
                  {bigWord}
                </div>
                {bigRange && <div className="font-mono-num text-xs text-[var(--hc-text-muted)]">{bigRange}</div>}
              </div>
            </div>

            {bigNote && <p className="m-0 mt-2 text-sm leading-snug">{bigNote}</p>}
            {!isGround && activeMetric === 'heat_index' && comparison && (
              <p id="hc-card-comparison" className="m-0 mt-1 text-sm leading-snug text-[var(--hc-text-muted)] italic">
                {COPY.card.comparison(comparison)}
              </p>
            )}

            {isGround && !Number.isFinite(pt.heatIndexC) ? null : isGround ? (
              <p className="m-0 mt-1 text-xs text-[var(--hc-text-muted)]">
                {COPY.card.heatIndexLabel} {formatHeatIndex(pt.heatIndexC, tempUnit)}
                {level ? ` (${level.label})` : ''}
              </p>
            ) : null}

            {/* Sun versus shade */}
            <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-sky-500/10 px-2.5 py-2 text-sm leading-snug">
              <span className="mt-0.5 flex shrink-0 items-center gap-0.5" aria-hidden="true">
                <Sun className="h-4 w-4 text-amber-600" />
                <Umbrella className="h-4 w-4 text-sky-700 dark:text-sky-300" />
              </span>
              <span>
                <strong>{COPY.card.sunShade}.</strong> {shadeText}
              </span>
            </div>

            {/* Best and worst time */}
            <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
              <div className="hc-subtle-box rounded-xl px-2.5 py-1.5">
                <div className="text-xs text-[var(--hc-text-muted)]">{COPY.card.bestTime}</div>
                <div id="hc-card-best" className="font-bold">
                  {clock(advice.bestUtcMs)}
                </div>
              </div>
              <div className="hc-subtle-box rounded-xl px-2.5 py-1.5">
                <div className="text-xs text-[var(--hc-text-muted)]">{COPY.card.worstTime}</div>
                <div id="hc-card-worst" className="font-bold">
                  {clock(advice.hottestUtcMs)}
                </div>
              </div>
            </div>

            {advice.reliabilityNote && (
              <div className="mt-2 rounded-lg bg-amber-500/15 px-2 py-1.5 text-xs text-amber-950 dark:text-amber-100">
                {advice.reliabilityNote}
              </div>
            )}

            <button
              id="hc-card-more-btn"
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpandedId(expanded ? null : inspected.id)}
              className={`mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-3 text-sm font-bold text-white transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 ${focusRing}`}
            >
              <span>{expanded ? COPY.card.hideDetails : fine && !isGround ? whyLabel : COPY.card.seeNumbers}</span>
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          </div>

          {/* Level 3: why, then every number */}
          {expanded && (
            <div id="hc-card-details" ref={detailsRef} className="space-y-3 border-t border-black/10 px-3.5 py-3 text-sm dark:border-white/10">
              {fine && (
                <section aria-label={COPY.why.title} className="space-y-2">
                  <h3 className="m-0 text-sm font-bold">{COPY.why.title}</h3>
                  <p className="m-0 leading-snug">
                    {direction === 'hotter'
                      ? COPY.why.hotterSummary(formatDeltaSize(diff, tempUnit))
                      : direction === 'cooler'
                      ? COPY.why.coolerSummary(formatDeltaSize(diff, tempUnit))
                      : COPY.why.similarSummary}
                  </p>
                  {fine.reasons.length === 0 ? (
                    <p className="m-0 text-[var(--hc-text-muted)]">
                      {direction === 'same' ? COPY.why.noReasons : COPY.why.smallReasons}
                    </p>
                  ) : (
                    <ul id="hc-why-reasons" className="m-0 list-none space-y-1.5 p-0">
                      {fine.reasons.map((r) => {
                        const hot = r.effectC > 0;
                        return (
                          <li
                            key={r.code}
                            className="hc-subtle-box flex items-center justify-between gap-2 rounded-xl px-2.5 py-2"
                          >
                            <span className="font-semibold">{COPY.why.reasons[r.code]}</span>
                            <span className="font-mono-num shrink-0 text-right text-xs font-bold">
                              {hot ? '+' : '−'}
                              {formatDeltaSize(r.effectC, tempUnit)}{' '}
                              <span className="font-semibold">{hot ? COPY.why.hotterWord : COPY.why.coolerWord}</span>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <p className="m-0 text-xs text-[var(--hc-text-muted)]">{COPY.why.estimate}</p>
                </section>
              )}

              <section aria-label={COPY.details.title} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="m-0 text-sm font-bold">{COPY.details.title}</h3>
                  <button
                    id="hc-pin-compare-btn"
                    type="button"
                    onClick={pinInspectedToCompare}
                    className={`flex min-h-11 items-center gap-1.5 rounded-xl bg-sky-700/15 px-3 text-xs font-bold text-sky-900 transition hover:bg-sky-700/25 dark:text-sky-200 ${focusRing}`}
                  >
                    <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{COPY.details.pin}</span>
                  </button>
                </div>

                <div className="font-mono-num flex flex-wrap items-center gap-x-3 text-xs text-[var(--hc-text-muted)]">
                  <span>
                    {inspected.lngLat[1].toFixed(4)}°, {inspected.lngLat[0].toFixed(4)}°
                  </span>
                  <span>Elev {inspected.elevationM} m</span>
                  <span>{inspected.isExactOpenMeteo ? 'Exact point' : 'Same data as the map'}</span>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <Thermometer className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    <strong>{utciCat.label}</strong> (UTCI {formatTemp(pt.utciC, tempUnit, 1)}) • ~
                    {pt.uncertainty.missProbabilityPct}% likely off
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/5 p-0.5 text-xs font-bold dark:bg-white/5">
                  <button
                    id="hc-tab-going-out"
                    type="button"
                    aria-pressed={inspectorTab === 'going_out'}
                    onClick={() => setInspectorTab('going_out')}
                    className={`flex min-h-11 items-center justify-center gap-1 rounded-lg transition ${focusRing} ${
                      inspectorTab === 'going_out'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                        : 'hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                  >
                    <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{COPY.details.tabGoingOut}</span>
                  </button>
                  <button
                    id="hc-tab-uhi"
                    type="button"
                    aria-pressed={inspectorTab === 'uhi'}
                    onClick={() => setInspectorTab('uhi')}
                    className={`flex min-h-11 items-center justify-center gap-1 rounded-lg transition ${focusRing} ${
                      inspectorTab === 'uhi'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                        : 'hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                  >
                    <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{COPY.details.tabHeatIsland}</span>
                  </button>
                </div>

                <div className="space-y-2.5 text-xs">
                  {inspectorTab === 'going_out' && (
                    <>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[
                          ['Air temp (UHI)', formatTemp(pt.taUhiC, tempUnit, 1)],
                          ['Solar MRT', formatTemp(pt.tmrtC, tempUnit, 1)],
                          ['Dew point', formatTemp(pt.dewPointC, tempUnit, 1)],
                          ['Humidity', Number.isFinite(pt.rhPct) ? `${Math.round(pt.rhPct)}%` : '—'],
                          ['Wind 10 m', formatWind(pt.v10Ms, windUnit)],
                          ['Solar GHI', Number.isFinite(pt.ghiWm2) ? `${Math.round(pt.ghiWm2)} W/m²` : '—'],
                        ].map(([label, value]) => (
                          <div key={label} className="hc-subtle-box rounded-lg p-2">
                            <div className="text-[11px] text-[var(--hc-text-muted)]">{label}</div>
                            <div className="font-mono-num font-bold">{value}</div>
                          </div>
                        ))}
                      </div>

                      <div className="hc-subtle-box space-y-2 rounded-xl p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold">{advice.headline}</span>
                          {sunShadeDeltaForBadge >= 2 && (
                            <span className="font-mono-num shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-sky-900 dark:text-sky-200">
                              Shade −{formatDeltaSize(sunShadeDeltaForBadge, tempUnit)}
                            </span>
                          )}
                        </div>
                        <p className="m-0 leading-relaxed">{advice.tip}</p>
                        <div className="grid grid-cols-3 gap-1.5 text-center text-[11px] font-semibold">
                          <div className={`rounded-lg py-1 ${ratingBadgeClass(advice.walkRating)}`}>
                            Walk: {advice.walkRating}
                          </div>
                          <div className={`rounded-lg py-1 ${ratingBadgeClass(advice.runRating)}`}>
                            Run: {advice.runRating}
                          </div>
                          <div className={`rounded-lg py-1 ${ratingBadgeClass(advice.commuteRating)}`}>
                            Commute: {advice.commuteRating}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-black/10 pt-1.5 dark:border-white/15">
                          <span>
                            Best window: <strong>{clock(advice.bestUtcMs)}</strong> (
                            {formatHeatIndex(advice.bestHeatIndexC, tempUnit)} heat index)
                          </span>
                          <span>
                            Peak: <strong>{clock(advice.hottestUtcMs)}</strong>
                          </span>
                        </div>
                      </div>

                      <UncertaintyFanSparkline
                        timeline={inspected.timeline}
                        activeIdx={safeIdx}
                        tempUnit={tempUnit}
                        onSelectHour={setHourIndex}
                      />
                    </>
                  )}

                  {inspectorTab === 'uhi' && (
                    <>
                      <div className="hc-subtle-box rounded-xl p-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[var(--hc-text-muted)]">Local Climate Zone</span>
                          <span className="font-bold text-orange-900 dark:text-orange-200">{pt.uhi.lczLabel}</span>
                        </div>
                        <div className="mt-2 flex items-baseline justify-between">
                          <span>{COPY.details.cityWarmth}</span>
                          <span className="font-mono-num text-base font-bold">
                            {formatTemp(pt.uhi.totalAirDeltaC, tempUnit, 2, true)}
                          </span>
                        </div>
                        <p className="m-0 mt-0.5 text-[11px] leading-snug text-[var(--hc-text-muted)]">
                          {COPY.details.cityWarmthNote}
                        </p>
                        <div className="mt-1.5 flex items-center justify-between gap-2">
                          <span>{COPY.details.sunCheck}</span>
                          <span className="font-semibold">
                            {!(pt.ghiWm2 > 0)
                              ? COPY.details.sunDown
                              : pt.shadedByBuildingM !== null
                              ? COPY.details.sunBlocked(Math.round(pt.shadedByBuildingM))
                              : COPY.details.sunOpen}
                          </span>
                        </div>
                      </div>

                      <div className="hc-subtle-box space-y-2 rounded-xl p-2.5">
                        <div className="text-[11px] font-semibold tracking-wider uppercase text-[var(--hc-text-muted)]">
                          Vector Tile Morphology & Canyon Geometry
                        </div>
                        {[
                          {
                            icon: Building2,
                            label: 'Building Footprint Density',
                            pct: Math.round(inspected.morphology.buildingDensity * 100),
                            color: 'bg-orange-700',
                          },
                          {
                            icon: Trees,
                            label: 'Park & Vegetation Cover',
                            pct: Math.round(inspected.morphology.vegetationFraction * 100),
                            color: 'bg-emerald-700',
                          },
                          {
                            icon: Waves,
                            label: 'Water Body Cooling',
                            pct: Math.round(inspected.morphology.waterFraction * 100),
                            color: 'bg-sky-700',
                          },
                          {
                            icon: Sun,
                            label: 'Sky View Factor (SVF)',
                            pct: Math.round(pt.uhi.svfEffective * 100),
                            color: 'bg-amber-600',
                          },
                        ].map((bar) => (
                          <div key={bar.label}>
                            <div className="mb-0.5 flex items-center justify-between">
                              <span className="flex items-center gap-1.5">
                                <bar.icon className="h-3.5 w-3.5 opacity-75" aria-hidden="true" />
                                {bar.label}
                              </span>
                              <span className="font-mono-num font-semibold">{bar.pct}%</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/15">
                              <div className={`h-full ${bar.color}`} style={{ width: `${bar.pct}%` }} />
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="hc-subtle-box space-y-1 rounded-xl p-2.5">
                        <div className="flex justify-between">
                          <span className="flex items-center gap-1">
                            <Wind className="h-3.5 w-3.5" aria-hidden="true" /> Wind Ventilation Damping
                          </span>
                          <span className="font-mono-num font-semibold">
                            {Math.round(pt.uhi.windDampingFactor * 100)}% retention
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Canopy Heat Storage</span>
                          <span className="font-mono-num font-semibold">
                            +{formatDeltaSize(pt.uhi.canopyDeltaC, tempUnit, 2)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Park + Water Cooling Offset</span>
                          <span className="font-mono-num font-semibold text-emerald-900 dark:text-emerald-300">
                            −{formatDeltaSize(pt.uhi.parkCoolingC + pt.uhi.waterCoolingC, tempUnit, 2)}
                          </span>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};

export const InspectorCard: React.FC = () => {
  const inspected = useMapStore((s) => s.inspected);
  const mapView = useMapStore((s) => s.mapView);
  const activeMetric = useMapStore((s) => s.activeMetric);
  const id = inspected?.id;
  const [spoken, setSpoken] = useState('');
  // Say the result once per place; the slider would otherwise make a screen reader talk nonstop
  useEffect(() => {
    const { inspected: at, hourIndex, tempUnit } = useMapStore.getState();
    if (!at) {
      setSpoken('');
      return;
    }
    const pt = at.timeline[Math.min(hourIndex, at.timeline.length - 1)];
    const level = pt ? classifyHeatIndex(pt.heatIndexC) : null;
    const rank = at.surfaceHeatRank;
    const value =
      mapView === 'surface_heat'
        ? rank === null
          ? COPY.card.groundNoData
          : COPY.card.groundRank(Math.round(rank))
        : pt && level
        ? `${COPY.card.heatIndexLabel} ${formatHeatIndex(pt.heatIndexC, tempUnit)}, ${level.label}. ${level.guidance}${
            activeMetric === 'heat_index' ? ` ${COPY.card.comparison(comparisonFor(pt.heatIndexC) ?? '')}` : ''
          }`
        : COPY.card.noValue;
    setSpoken(`${at.cityName ?? at.name}. ${value}`);
  }, [id, mapView, activeMetric]);

  return (
    <>
      <p className="sr-only" role="status">
        {spoken}
      </p>
      <PlaceCard />
    </>
  );
};
