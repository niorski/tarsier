import React from 'react';
import { Flame, Thermometer } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { COPY } from './copy';

const segmentClass = (active: boolean) =>
  `flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg px-1.5 text-[13px] font-bold sm:px-3 sm:text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 ${
    active
      ? 'bg-slate-900 text-white shadow-sm dark:bg-slate-100 dark:text-slate-900'
      : 'text-[var(--hc-text)] hover:bg-black/5 dark:hover:bg-white/10'
  }`;

/** The two things the map can show, plus the °C / °F choice. Always visible; no taps needed. */
export const LayerSwitch: React.FC = () => {
  const mapView = useMapStore((s) => s.mapView);
  const setMapView = useMapStore((s) => s.setMapView);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const setTempUnit = useMapStore((s) => s.setTempUnit);

  return (
    <div
      id="hc-layer-switch"
      className="pointer-events-none fixed top-[60px] right-2.5 left-2.5 z-30 flex items-center justify-between gap-1.5 md:right-auto md:justify-start"
    >
      <div
        role="group"
        aria-label={COPY.layers.groupLabel}
        className="hc-panel pointer-events-auto flex min-w-0 max-w-[270px] flex-1 items-center gap-1 rounded-xl p-px md:w-[280px] md:flex-none"
      >
        <button
          id="hc-view-feels-like"
          type="button"
          aria-pressed={mapView === 'feels_like'}
          title={COPY.layers.feelsLikeHint}
          onClick={() => setMapView('feels_like')}
          className={segmentClass(mapView === 'feels_like')}
        >
          <Thermometer className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
          <span>{COPY.layers.feelsLike}</span>
        </button>
        <button
          id="hc-view-ground-heat"
          type="button"
          aria-pressed={mapView === 'surface_heat'}
          title={COPY.layers.groundHeatHint}
          onClick={() => setMapView('surface_heat')}
          className={segmentClass(mapView === 'surface_heat')}
        >
          <Flame className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
          <span>{COPY.layers.groundHeat}</span>
        </button>
      </div>

      <div
        role="group"
        aria-label={COPY.units.groupLabel}
        className="hc-panel pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-xl p-px text-sm font-bold"
      >
        {(['C', 'F'] as const).map((u) => (
          <button
            key={u}
            id={`hc-unit-${u.toLowerCase()}`}
            type="button"
            aria-pressed={tempUnit === u}
            onClick={() => setTempUnit(u)}
            className={`flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 ${
              tempUnit === u
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            °{u}
          </button>
        ))}
      </div>
    </div>
  );
};
