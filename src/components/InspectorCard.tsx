import React from 'react';
import {
  Activity,
  Building2,
  GitCompare,
  Home,
  MapPin,
  Sun,
  Trees,
  Umbrella,
  Waves,
  Wind,
  X,
} from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { describeUTCI } from '../thermal/constants';
import type { ActivityRating, HourlyThermalPoint } from '../thermal/types';
import { convertTempFromC, formatTemp, formatWind } from '../utils/format';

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
          UTCI Trajectory & p10–p90 Confidence Cone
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

export const InspectorCard: React.FC = () => {
  const inspected = useMapStore((s) => s.inspected);
  const setInspected = useMapStore((s) => s.setInspected);
  const inspectorTab = useMapStore((s) => s.inspectorTab);
  const setInspectorTab = useMapStore((s) => s.setInspectorTab);
  const hourIndex = useMapStore((s) => s.hourIndex);
  const setHourIndex = useMapStore((s) => s.setHourIndex);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const windUnit = useMapStore((s) => s.windUnit);
  const exposureMode = useMapStore((s) => s.exposureMode);
  const setExposureMode = useMapStore((s) => s.setExposureMode);
  const pinInspectedToCompare = useMapStore((s) => s.pinInspectedToCompare);
  const horizon = useMapStore((s) => s.horizon);

  if (!inspected) return null;

  const safeIdx = Math.min(hourIndex, Math.max(0, inspected.timeline.length - 1));
  const pt = inspected.timeline[safeIdx] ?? inspected.timeline[0];
  if (!pt) return null;

  const utciCat = describeUTCI(pt.utciC);
  const sunShadeDelta = pt.utciC - pt.utciShadeC;

  return (
    <aside
      id="hc-inspector-card"
      aria-label="Location Thermal Inspector"
      className="fixed inset-x-2.5 bottom-2.5 z-30 max-h-[62vh] md:inset-x-auto md:top-[66px] md:right-2.5 md:bottom-auto md:w-[374px] md:max-h-[calc(100vh-238px)]"
    >
      <div className="hc-panel-elevated flex max-h-full flex-col overflow-hidden rounded-2xl">
        {/* Header */}
        <div className="border-b border-black/10 px-3.5 py-2.5 dark:border-white/10">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-orange-600" />
                <h2 className="font-display m-0 truncate text-sm font-bold">{inspected.name}</h2>
              </div>
              <div className="font-mono-num mt-0.5 flex flex-wrap items-center gap-2 text-[10px] opacity-65">
                <span>
                  {inspected.lngLat[1].toFixed(4)}°, {inspected.lngLat[0].toFixed(4)}°
                </span>
                <span>• Elev {inspected.elevationM} m</span>
                <span>• {inspected.isExactOpenMeteo ? 'Exact point' : 'Grid interp'}</span>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                id="hc-pin-compare-btn"
                type="button"
                onClick={pinInspectedToCompare}
                className="flex items-center gap-1 rounded-lg bg-sky-600/14 px-2 py-1 text-[11px] font-semibold text-sky-700 transition hover:bg-sky-600/22 dark:text-sky-300"
                title="Save this coordinate to Compare locations"
              >
                <GitCompare className="h-3 w-3" />
                <span>Compare</span>
              </button>
              <button
                id="hc-close-inspector-btn"
                type="button"
                onClick={() => setInspected(null)}
                className="rounded-lg p-1 opacity-65 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/5"
                aria-label="Close inspector"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Primary UTCI Readout + Sun/Shade Quick Toggle */}
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span
                className="font-mono-num rounded-xl px-2.5 py-1 text-lg font-bold text-white shadow-sm"
                style={{ backgroundColor: utciCat.hex }}
              >
                {formatTemp(pt.utciC, tempUnit, 1)}
              </span>
              <div>
                <div className="text-xs font-bold">{utciCat.label}</div>
                <div className="font-mono-num text-[10px] opacity-70">
                  ~{pt.uncertainty.missProbabilityPct}% likely off (&gt;±2°C, rough estimate) •{' '}
                  {Math.round(convertTempFromC(pt.uncertainty.p10C, tempUnit))}..
                  {Math.round(convertTempFromC(pt.uncertainty.p90C, tempUnit))}°{tempUnit}
                </div>
              </div>
            </div>

            <button
              id="hc-inspector-shade-btn"
              type="button"
              onClick={() => setExposureMode(exposureMode === 'sun' ? 'shade' : 'sun')}
              className="hc-subtle-box flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold transition hover:opacity-85"
              title="Toggle Open Sun vs. Shade Preview"
            >
              {exposureMode === 'sun' ? (
                <>
                  <Sun className="h-3 w-3 text-amber-500" />
                  <span>Sun</span>
                </>
              ) : (
                <>
                  <Umbrella className="h-3 w-3 text-sky-500" />
                  <span>Shade</span>
                </>
              )}
            </button>
          </div>

          {/* Tabs */}
          <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl bg-black/5 p-0.5 text-[11px] font-semibold dark:bg-white/5">
            <button
              id="hc-tab-going-out"
              type="button"
              onClick={() => setInspectorTab('going_out')}
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                inspectorTab === 'going_out'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'opacity-65 hover:opacity-100'
              }`}
            >
              <Activity className="h-3 w-3" />
              <span>Going Out</span>
            </button>
            <button
              id="hc-tab-uhi"
              type="button"
              onClick={() => setInspectorTab('uhi')}
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                inspectorTab === 'uhi'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'opacity-65 hover:opacity-100'
              }`}
            >
              <Building2 className="h-3 w-3" />
              <span>Heat Island</span>
            </button>
            <button
              id="hc-tab-livability"
              type="button"
              onClick={() => setInspectorTab('livability')}
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                inspectorTab === 'livability'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'opacity-65 hover:opacity-100'
              }`}
            >
              <Home className="h-3 w-3" />
              <span>Move / Live</span>
            </button>
          </div>
        </div>

        {/* Scrollable Tab Body */}
        <div className="hc-scrollbar flex-1 space-y-2.5 overflow-y-auto p-3.5 text-xs">
          {inspectorTab === 'going_out' && (
            <>
              {/* Constituent Variables */}
              <div className="grid grid-cols-3 gap-1.5">
                <div className="hc-subtle-box rounded-lg p-2">
                  <div className="text-[10px] opacity-65">Air Temp (UHI)</div>
                  <div className="font-mono-num font-bold">{formatTemp(pt.taUhiC, tempUnit, 1)}</div>
                </div>
                <div className="hc-subtle-box rounded-lg p-2">
                  <div className="text-[10px] opacity-65">Solar MRT</div>
                  <div className="font-mono-num font-bold">{formatTemp(pt.tmrtC, tempUnit, 1)}</div>
                </div>
                <div className="hc-subtle-box rounded-lg p-2">
                  <div className="text-[10px] opacity-65">Dew Point</div>
                  <div className="font-mono-num font-bold">
                    {formatTemp(pt.dewPointC, tempUnit, 1)}
                  </div>
                </div>
                <div className="hc-subtle-box rounded-lg p-2">
                  <div className="text-[10px] opacity-65">Humidity</div>
                  <div className="font-mono-num font-bold">{Math.round(pt.rhPct)}%</div>
                </div>
                <div className="hc-subtle-box rounded-lg p-2">
                  <div className="text-[10px] opacity-65">Wind 10 m</div>
                  <div className="font-mono-num font-bold">{formatWind(pt.v10Ms, windUnit)}</div>
                </div>
                <div className="hc-subtle-box rounded-lg p-2">
                  <div className="text-[10px] opacity-65">Solar GHI</div>
                  <div className="font-mono-num font-bold">{Math.round(pt.ghiWm2)} W/m²</div>
                </div>
              </div>

              {/* Going-Out Advisor */}
              <div className="hc-subtle-box space-y-2 rounded-xl p-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold">{inspected.advice.headline}</span>
                  {sunShadeDelta >= 2 && (
                    <span className="font-mono-num rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                      Shade −{sunShadeDelta.toFixed(1)}°
                    </span>
                  )}
                </div>
                <p className="text-[11px] leading-relaxed opacity-80">{inspected.advice.tip}</p>

                <div className="grid grid-cols-3 gap-1.5 text-center text-[10px] font-semibold">
                  <div className={`rounded-lg py-1 ${ratingBadgeClass(inspected.advice.walkRating)}`}>
                    Walk: {inspected.advice.walkRating}
                  </div>
                  <div className={`rounded-lg py-1 ${ratingBadgeClass(inspected.advice.runRating)}`}>
                    Run: {inspected.advice.runRating}
                  </div>
                  <div
                    className={`rounded-lg py-1 ${ratingBadgeClass(inspected.advice.commuteRating)}`}
                  >
                    Commute: {inspected.advice.commuteRating}
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-black/8 pt-1.5 text-[10px] dark:border-white/10">
                  <span>
                    Best window: <strong>{inspected.advice.bestWindowLabel}</strong> (
                    {formatTemp(inspected.advice.bestWindowUtciC, tempUnit, 1)})
                  </span>
                  <span>
                    Peak: <strong>{inspected.advice.peakHazardLabel}</strong>
                  </span>
                </div>

                {inspected.advice.reliabilityNote && (
                  <div className="rounded-lg bg-amber-500/15 px-2 py-1.5 text-[10px] text-amber-800 dark:text-amber-200">
                    {inspected.advice.reliabilityNote}
                  </div>
                )}
              </div>

              {/* Confidence Fan Sparkline */}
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
                  <span className="text-[11px] font-semibold opacity-75">Local Climate Zone</span>
                  <span className="font-bold text-orange-700 dark:text-orange-300">
                    {inspected.uhi.lczLabel}
                  </span>
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="opacity-75">Total Air UHI Anomaly</span>
                  <span className="font-mono-num text-base font-bold">
                    {formatTemp(inspected.uhi.totalAirDeltaC, tempUnit, 2, true)}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] opacity-75">
                  <span>3D Canyon Shadow Check</span>
                  <span className="font-semibold">
                    {inspected.microclimate.inBuildingShadow
                      ? `In Shadow (${Math.round(inspected.microclimate.castingBuildingHeightM ?? 12)} m building)`
                      : 'Open to Direct Sun'}
                  </span>
                </div>
              </div>

              {/* Vector Morphology Bars */}
              <div className="hc-subtle-box space-y-2 rounded-xl p-2.5">
                <div className="text-[10px] font-semibold tracking-wider uppercase opacity-60">
                  Vector Tile Morphology & Canyon Geometry
                </div>
                {[
                  {
                    icon: Building2,
                    label: 'Building Footprint Density',
                    pct: Math.round(inspected.morphology.buildingDensity * 100),
                    color: 'bg-orange-600',
                  },
                  {
                    icon: Trees,
                    label: 'Park & Vegetation Cover',
                    pct: Math.round(inspected.morphology.vegetationFraction * 100),
                    color: 'bg-emerald-600',
                  },
                  {
                    icon: Waves,
                    label: 'Water Body Cooling',
                    pct: Math.round(inspected.morphology.waterFraction * 100),
                    color: 'bg-sky-600',
                  },
                  {
                    icon: Sun,
                    label: 'Sky View Factor (SVF)',
                    pct: Math.round(inspected.uhi.svfEffective * 100),
                    color: 'bg-amber-500',
                  },
                ].map((bar) => (
                  <div key={bar.label}>
                    <div className="mb-0.5 flex items-center justify-between text-[11px]">
                      <span className="flex items-center gap-1.5">
                        <bar.icon className="h-3 w-3 opacity-65" />
                        {bar.label}
                      </span>
                      <span className="font-mono-num font-semibold">{bar.pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                      <div className={`h-full ${bar.color}`} style={{ width: `${bar.pct}%` }} />
                    </div>
                  </div>
                ))}
              </div>

              {/* Meteorological UHI Modulation */}
              <div className="hc-subtle-box space-y-1 rounded-xl p-2.5 text-[11px]">
                <div className="flex justify-between">
                  <span className="flex items-center gap-1 opacity-75">
                    <Wind className="h-3 w-3" /> Wind Ventilation Damping
                  </span>
                  <span className="font-mono-num font-semibold">
                    {Math.round(inspected.uhi.windDampingFactor * 100)}% retention
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="opacity-75">Canopy Heat Storage</span>
                  <span className="font-mono-num font-semibold">
                    +{inspected.uhi.canopyDeltaC.toFixed(2)} °C
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="opacity-75">Park + Water Cooling Offset</span>
                  <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-300">
                    −{(inspected.uhi.parkCoolingC + inspected.uhi.waterCoolingC).toFixed(2)} °C
                  </span>
                </div>
              </div>
            </>
          )}

          {inspectorTab === 'livability' && (
            <>
              <div className="hc-subtle-box flex items-center justify-between gap-3 rounded-xl p-3">
                <div>
                  <div className="text-[10px] font-semibold tracking-wider uppercase opacity-60">
                    Thermal Livability Score
                  </div>
                  <div className="mt-0.5 text-sm font-bold">{inspected.livability.verdict}</div>
                  <p className="mt-1 text-[11px] leading-snug opacity-75">
                    {inspected.livability.summary}
                  </p>
                </div>
                <div className="font-mono-num flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-xl font-bold text-white dark:bg-slate-100 dark:text-slate-900">
                  {inspected.livability.score}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <div className="hc-subtle-box rounded-lg p-2">
                  <div className="text-[10px] opacity-65">Comfort Hours</div>
                  <div className="font-mono-num font-bold">
                    {inspected.livability.comfortHoursPct}% of window
                  </div>
                </div>
                <div className="hc-subtle-box rounded-lg p-2">
                  <div className="text-[10px] opacity-65">Overnight Recovery</div>
                  <div className="font-mono-num font-bold">
                    {formatTemp(inspected.livability.nightRecoveryMeanC, tempUnit, 1)}
                  </div>
                </div>
                <div className="hc-subtle-box rounded-lg p-2">
                  <div className="text-[10px] opacity-65">Humid Heat Burden</div>
                  <div className="font-mono-num font-bold">
                    {inspected.livability.humidBurdenPct}% muggy hrs
                  </div>
                </div>
                <div className="hc-subtle-box rounded-lg p-2">
                  <div className="text-[10px] opacity-65">Urban Heat Penalty</div>
                  <div className="font-mono-num font-bold">
                    −{inspected.livability.uhiPenaltyPts} pts
                  </div>
                </div>
              </div>

              {/* 2035 & 2050 Trajectory */}
              <div className="hc-subtle-box space-y-1.5 rounded-xl p-2.5 text-[11px]">
                <div className="flex items-center justify-between font-bold">
                  <span>Relocation Climate Horizon</span>
                  <span className="text-[10px] font-medium opacity-65">
                    {horizon === '2035' || horizon === '2050' ? 'Active Map' : 'Projected'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="opacity-75">2035 Mean UTCI Est.</span>
                  <span className="font-mono-num font-semibold">
                    {formatTemp(inspected.livability.projected2035UtciMeanC, tempUnit, 1)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="opacity-75">2050 Mean UTCI Est.</span>
                  <span className="font-mono-num font-semibold">
                    {formatTemp(inspected.livability.projected2050UtciMeanC, tempUnit, 1)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-black/8 pt-1.5 dark:border-white/10">
                  <span className="opacity-75">2050 Strong-Heat Days/yr</span>
                  <span className="font-mono-num font-semibold">
                    ~{inspected.livability.extremeHeatDays2050Est}d (
                    {inspected.livability.extremeHeatDays2050Range[0]}–
                    {inspected.livability.extremeHeatDays2050Range[1]}d)
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={pinInspectedToCompare}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
              >
                <GitCompare className="h-3.5 w-3.5" />
                Add to Location Comparison
              </button>
            </>
          )}
        </div>
      </div>
    </aside>
  );
};
