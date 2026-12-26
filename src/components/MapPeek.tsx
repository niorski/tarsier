import React, { useEffect } from 'react';
import { MapPin } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { scalarColor } from '../thermal/colormaps';
import { scalarMetadata } from '../thermal/constants';
import { isLevelMetric, levelAt } from '../thermal/levels';
import { formatFeels, formatTemp } from '../utils/format';
import { COPY } from './copy';
import { otherExposure } from './sunShade';

/** The value at a tapped spot, with a button to pin it. Goes away when the map moves. */
export const MapPeek: React.FC = () => {
  const peek = useMapStore((s) => s.peek);
  const setPeek = useMapStore((s) => s.setPeek);
  const requestPin = useMapStore((s) => s.requestPin);
  const activeMetric = useMapStore((s) => s.activeMetric);
  const mapView = useMapStore((s) => s.mapView);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const colorMode = useMapStore((s) => s.colorMode);
  const colorblindSafe = useMapStore((s) => s.colorblindSafe);
  const exposureMode = useMapStore((s) => s.exposureMode);

  const isOpen = peek !== null;
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPeek(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, setPeek]);

  if (!peek) return null;

  const isGround = mapView === 'surface_heat';
  const metric = isGround ? 'surface_heat' : activeMetric;
  const levelMetric = isLevelMetric(metric) ? metric : null;
  const meta = scalarMetadata(metric);
  const value = peek.readout && Number.isFinite(peek.readout.value) ? peek.readout.value : null;
  const level = levelMetric && value !== null ? levelAt(levelMetric, value) : null;
  const other = metric === 'utci' && peek.readout ? otherExposure(peek.readout, exposureMode) : null;
  const usual = metric === 'utci' ? peek.readout?.versusUsual : null;
  const label = isGround
    ? COPY.ground.title
    : metric === 'utci'
    ? other
      ? COPY.card.feelsWhere[exposureMode]
      : COPY.card.feelsLabel
    : meta.shortName;
  const text =
    value === null
      ? COPY.pin.noValue
      : isGround
      ? `${Math.round(value)}%`
      : levelMetric
      ? formatFeels(levelMetric, value, tempUnit)
      : formatTemp(value, tempUnit, 1, Boolean(meta.isDelta));

  const width = 256;
  const [px, py] = peek.point;
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, px - width / 2));
  // Above the spot, unless that would run under the top bars
  const above = py > 290;

  return (
    <div
      id="hc-map-peek"
      role="status"
      aria-label={COPY.pin.readoutLabel}
      className="pointer-events-none fixed top-0 left-0 z-20"
      style={{ transform: `translate(${left}px, ${above ? py - 10 : py + 10}px)`, width }}
    >
      <span
        aria-hidden="true"
        className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-transparent shadow-[0_0_0_2px_#0f172a]"
        style={{ left: px - left, top: above ? 10 : -10 }}
      />
      <div
        className={`hc-panel-elevated pointer-events-auto rounded-xl p-1.5 pl-2.5 ${above ? '-translate-y-full' : ''}`}
      >
       <div className="flex items-center gap-2">
        {value !== null && (
          <span
            aria-hidden="true"
            className="h-8 w-2 shrink-0 rounded-full border border-black/25"
            style={{ backgroundColor: `rgb(${scalarColor(metric, value, isGround ? 'continuous' : colorMode, colorblindSafe).join(',')})` }}
          />
        )}
        <div className="min-w-0 flex-1 leading-tight">
          <div className="text-xs text-[var(--hc-text-muted)]">{label}</div>
          <div id="hc-peek-value" className="font-mono-num text-base font-bold">
            {text}
          </div>
          {level && <div className="text-xs font-semibold whitespace-nowrap">{level.label}</div>}
        </div>
        {value !== null && (
        <button
          id="hc-peek-pin-btn"
          type="button"
          onClick={() => requestPin(peek.lngLat)}
          className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-2.5 text-xs font-bold text-white hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 dark:bg-slate-100 dark:text-slate-900"
        >
          <MapPin className="h-4 w-4" aria-hidden="true" />
          {COPY.pin.here}
        </button>
        )}
       </div>
       {level && (
         <div className="mt-1 border-t border-black/10 pt-1 pr-1 pb-0.5 text-xs leading-snug dark:border-white/15">
           <p className="m-0">{level.guidance}</p>
           {other && (
             <p id="hc-peek-other" className="m-0 mt-0.5">
               {COPY.card.otherExposure[exposureMode]}: <strong>{formatFeels('utci', other.valueC, tempUnit)}</strong>,{' '}
               {other.level.label.toLowerCase()}.
             </p>
           )}
           {usual && (
             <p id="hc-peek-usual" className="m-0 mt-0.5 text-[var(--hc-text-muted)]">
               {COPY.usual[usual]}
             </p>
           )}
         </div>
       )}
      </div>
    </div>
  );
};
