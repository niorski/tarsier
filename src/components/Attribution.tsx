import React from 'react';
import { useMapStore } from '../store/useMapStore';
import { COPY } from './copy';

/** Map credits, always visible at the bottom of the screen. */
export const Attribution: React.FC = () => {
  const setAboutOpen = useMapStore((s) => s.setAboutOpen);
  return (
    <div
      id="hc-attribution"
      className="hc-panel pointer-events-auto flex flex-nowrap items-center justify-end gap-x-2 self-end rounded-lg px-2 py-0 text-[11px] leading-tight max-[399px]:gap-x-1 max-[399px]:px-1 max-[399px]:text-[10px] text-[var(--hc-text-muted)]"
    >
      <span className="min-[360px]:whitespace-nowrap">© OpenStreetMap, OpenFreeMap<span className="max-[479px]:hidden">, Overture Maps, CARTO, Esri</span>, Open-Meteo</span>
      <button
        type="button"
        data-about-opener
        onClick={() => setAboutOpen(true)}
        className="whitespace-nowrap font-semibold text-orange-800 underline decoration-dotted underline-offset-2 hover:opacity-85 focus-visible:outline-2 focus-visible:outline-orange-600 dark:text-orange-300"
      >
        {COPY.legend.aboutLink}
      </button>
    </div>
  );
};
