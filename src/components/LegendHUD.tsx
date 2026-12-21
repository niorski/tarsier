import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Info } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { buildLegendGradientCSS, normalizeMetricValue } from '../thermal/colormaps';
import { METRIC_METADATA, UTCI_STRESS_CATEGORIES } from '../thermal/constants';
import { formatMetricTick, formatTemp } from '../utils/format';

export const LegendHUD: React.FC = () => {
  const activeMetric = useMapStore((s) => s.activeMetric);
  const colorMode = useMapStore((s) => s.colorMode);
  const colorblindSafe = useMapStore((s) => s.colorblindSafe);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const uhiEnabled = useMapStore((s) => s.uhiEnabled);
  const exposureMode = useMapStore((s) => s.exposureMode);
  const hoverReadout = useMapStore((s) => s.hoverReadout);
  const viewportZoom = useMapStore((s) => s.viewportZoom);
  const horizon = useMapStore((s) => s.horizon);
  const weatherDataStatus = useMapStore((s) => s.weatherDataStatus);
  const weatherFetchedAtMs = useMapStore((s) => s.weatherFetchedAtMs);
  const usedCmip6 = useMapStore((s) => s.usedCmip6);
  const setAboutOpen = useMapStore((s) => s.setAboutOpen);

  const [stressKeyOpen, setStressKeyOpen] = useState(false);

  const meta = METRIC_METADATA[activeMetric];
  const gradientCSS = buildLegendGradientCSS(activeMetric, colorMode, colorblindSafe);
  const [minDomain, maxDomain] = meta.domain;

  const hoverNorm =
    hoverReadout !== null ? normalizeMetricValue(activeMetric, hoverReadout.value) : null;

  const resolutionLabel =
    activeMetric === 'uhi_delta' && viewportZoom < 11.5
      ? 'Urban Heat Trap Potential (LCZ 2–3 ref)'
      : viewportZoom >= 11.5 && uhiEnabled
      ? 'Open-sky + OSM UHI • ECMWF IFS ~9 km model'
      : 'Regional weather model • ECMWF IFS ~9 km';

  const exposureLabel =
    exposureMode === 'shade' ? 'Shade preview' : resolutionLabel;

  const fetchedClock =
    weatherFetchedAtMs !== null
      ? new Date(weatherFetchedAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : null;
  const dataNotice =
    weatherDataStatus === 'unavailable'
      ? 'No weather data for this view: Open-Meteo could not be reached.'
      : weatherDataStatus === 'cached'
      ? `Showing an earlier forecast${fetchedClock ? ` fetched at ${fetchedClock}` : ''}: Open-Meteo could not be reached.`
      : null;

  const sourceLine = horizon === '2035' || horizon === '2050'
    ? usedCmip6
      ? 'CMIP6 HighResMIP (EC-Earth3P • MRI)'
      : 'IPCC AR6 + Open-Meteo Baseline'
    : 'ECMWF IFS ~9 km via Open-Meteo';

  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <>
      <aside
        id="hc-legend-hud"
        aria-label="Thermal Map Legend"
        className="fixed right-2.5 bottom-2.5 z-20 hidden w-[360px] md:block"
      >
        <div className="hc-panel rounded-2xl p-3">
          {/* Header */}
          <div className="mb-1.5 flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <span>{meta.name}</span>
                <span className="font-mono-num rounded bg-black/8 px-1.5 py-0.5 text-[10px] dark:bg-white/10">
                  {meta.isDelta ? `Δ°${tempUnit}` : `°${tempUnit}`}
                </span>
              </div>
              <div className="text-[10px] opacity-65">{exposureLabel}</div>
            </div>

            <button
              id="hc-stress-key-toggle"
              type="button"
              onClick={() => setStressKeyOpen((o) => !o)}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold transition hover:bg-black/5 dark:hover:bg-white/5"
            >
              <span>{activeMetric === 'utci' ? '10 Stress Bands' : 'Metric Info'}</span>
              {stressKeyOpen ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronUp className="h-3 w-3" />
              )}
            </button>
          </div>

          {/* Colorbar with Live 60fps Hover Needle */}
          <div className="relative pt-3 pb-1">
            {hoverNorm !== null && hoverReadout && (
              <div
                id="hc-legend-needle"
                className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 transition-[left] duration-75"
                style={{ left: `${(hoverNorm * 100).toFixed(2)}%` }}
              >
                <div className="font-mono-num mb-0.5 rounded bg-slate-900 px-1 py-0 text-[9px] font-bold text-white shadow dark:bg-slate-100 dark:text-slate-900">
                  {formatTemp(hoverReadout.value, tempUnit, 1, Boolean(meta.isDelta))}
                </div>
                <div className="mx-auto h-0 w-0 border-x-[4px] border-t-[5px] border-x-transparent border-t-slate-900 dark:border-t-slate-100" />
              </div>
            )}

            <div
              className="h-3.5 w-full rounded-md border border-black/15 dark:border-white/20"
              style={{ background: gradientCSS }}
            />

            {/* Ticks */}
            <div className="font-mono-num relative mt-1 h-4 text-[10px] opacity-75">
              {meta.ticks.map((tick) => {
                const pct = ((tick - minDomain) / (maxDomain - minDomain)) * 100;
                if (pct < 2 || pct > 98) return null;
                return (
                  <span
                    key={tick}
                    className="absolute -translate-x-1/2"
                    style={{ left: `${pct.toFixed(1)}%` }}
                  >
                    {formatMetricTick(tick, tempUnit, activeMetric)}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Lightweight Illustrated Natural Features Strip */}
          <div
            id="hc-natural-legend"
            className="mt-1 flex items-center justify-between gap-2 border-t border-black/8 pt-1.5 text-[9.5px] opacity-80 dark:border-white/10"
          >
            <span className="flex items-center gap-1" title="Parks, forests & green spaces tend to be cooler">
              <svg viewBox="0 0 16 16" className="h-3 w-3 shrink-0" aria-hidden="true">
                <circle cx="8" cy="6.2" r="4.3" fill="#16A34A" fillOpacity="0.85" />
                <rect x="7" y="9.8" width="2" height="4" rx="0.5" fill="#15803D" />
              </svg>
              <span>Parks & Woods</span>
            </span>
            <span className="flex items-center gap-1" title="Oceans, bays, lakes & rivers moderate heat">
              <svg viewBox="0 0 16 16" className="h-3 w-3 shrink-0" aria-hidden="true">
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
              <span>Water & Rivers</span>
            </span>
            <span className="flex items-center gap-1" title="Higher elevation ridges cool air temperatures">
              <svg viewBox="0 0 16 16" className="h-3 w-3 shrink-0" aria-hidden="true">
                <path
                  d="M1.5 12.5L6 5.5l3 4.2 2-2.7 3.5 5.5z"
                  fill="#64748B"
                  fillOpacity="0.35"
                  stroke="#475569"
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                />
              </svg>
              <span>Higher Ground</span>
            </span>
          </div>

          {/* Expandable 10-band UTCI key or metric explanation */}
          {stressKeyOpen && (
            <div className="hc-subtle-box hc-scrollbar mt-2 max-h-48 overflow-y-auto rounded-xl p-2 text-[11px]">
              {activeMetric === 'utci' ? (
                <div className="space-y-1">
                  {[...UTCI_STRESS_CATEGORIES].reverse().map((cat) => (
                    <div key={cat.id} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm border border-black/15"
                          style={{ backgroundColor: cat.hex }}
                        />
                        <span className="font-medium">{cat.label}</span>
                      </div>
                      <span className="font-mono-num text-[10px] opacity-70">
                        {!Number.isFinite(cat.minC)
                          ? `< ${formatMetricTick(cat.maxC, tempUnit, 'utci')}`
                          : !Number.isFinite(cat.maxC)
                          ? `> ${formatMetricTick(cat.minC, tempUnit, 'utci')}`
                          : `${formatMetricTick(cat.minC, tempUnit, 'utci')}..${formatMetricTick(
                              cat.maxC,
                              tempUnit,
                              'utci'
                            )}`}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="leading-relaxed opacity-85">{meta.description}</p>
              )}
            </div>
          )}

          {dataNotice && (
            <div
              id="hc-data-status-notice"
              data-status={weatherDataStatus}
              className="mt-2 flex items-start gap-1.5 rounded-lg bg-rose-500/12 px-2 py-1.5 text-[10px] font-semibold text-rose-800 dark:text-rose-200"
            >
              <Info className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{dataNotice}</span>
            </div>
          )}

          {/* Validity hatch key (renderers cross-hatch cells outside the formula's valid range) */}
          <div
            id="hc-validity-hatch-key"
            className="mt-2 flex items-start gap-1.5 text-[10px] opacity-75"
          >
            <span
              aria-hidden="true"
              className="mt-0.5 inline-block h-3 w-3 shrink-0 rounded-sm border border-black/15"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(45deg, rgba(107,115,128,0.75) 0 1px, transparent 1px 4px), repeating-linear-gradient(-45deg, rgba(107,115,128,0.75) 0 1px, transparent 1px 4px)',
              }}
            />
            <span>
              Grey cross-hatch: next to missing data
              {activeMetric === 'utci' ? ', or outside the range the UTCI formula is valid for' : ''}.
              Treat those values as unreliable.
            </span>
          </div>

          {/* Honest Disclaimers & Explicit Data Citations Footer */}
          {meta.disclaimer && (
            <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-500/12 px-2 py-1.5 text-[10px] text-amber-800 dark:text-amber-200">
              <Info className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{meta.disclaimer}</span>
            </div>
          )}

          <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-black/8 pt-1.5 text-[9.5px] opacity-70 dark:border-white/10">
            <span className="truncate">{sourceLine}</span>
            <button
              type="button"
              onClick={() => setAboutOpen(true)}
              className="shrink-0 font-semibold text-orange-700 underline decoration-dotted underline-offset-2 hover:opacity-85 dark:text-orange-300"
            >
              About & Sources
            </button>
          </div>
          <div className="mt-0.5 text-[9px] opacity-55">
            Basemap: © OpenStreetMap • OpenFreeMap / CARTO / Esri
          </div>
        </div>
      </aside>

      {/* Mobile Compact Legend Pill + Sheet */}
      <div className="fixed right-2.5 bottom-[152px] z-20 md:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="hc-panel flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-semibold"
        >
          <span>{meta.shortName}</span>
          <span
            className="inline-block h-2.5 w-14 rounded-full border border-black/15"
            style={{ background: gradientCSS }}
          />
          <span className="font-mono-num opacity-75">°{tempUnit}</span>
        </button>
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex items-end bg-black/40 md:hidden">
          <div className="hc-panel-elevated max-h-[75vh] w-full overflow-y-auto rounded-t-2xl p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold">
                {meta.name} ({meta.isDelta ? `Δ°${tempUnit}` : `°${tempUnit}`})
              </span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg px-2 py-1 text-xs font-semibold opacity-75"
              >
                Done
              </button>
            </div>
            <div
              className="h-3.5 w-full rounded-md border border-black/15"
              style={{ background: gradientCSS }}
            />
            <div className="font-mono-num mt-1 flex justify-between text-[10px] opacity-75">
              <span>{formatMetricTick(minDomain, tempUnit, activeMetric)}</span>
              <span>{formatMetricTick((minDomain + maxDomain) / 2, tempUnit, activeMetric)}</span>
              <span>{formatMetricTick(maxDomain, tempUnit, activeMetric)}</span>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-3 text-[11px] opacity-85">
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" /> Parks & Woods
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-sky-500" /> Water & Rivers
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-500/60" /> Higher Ground
              </span>
            </div>
            <p className="mt-2 text-[11px] opacity-80">{meta.description}</p>
            <div className="mt-2 flex items-center justify-between text-[10px] opacity-70">
              <span>{sourceLine}</span>
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  setAboutOpen(true);
                }}
                className="font-semibold text-orange-700 underline dark:text-orange-300"
              >
                About & Sources
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
