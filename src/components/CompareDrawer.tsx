import React from 'react';
import { GitCompare, Trash2, X } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { formatHeatIndex } from '../utils/format';
import { COPY } from './copy';

export const CompareDrawer: React.FC = () => {
  const isCompareOpen = useMapStore((s) => s.isCompareOpen);
  const setCompareOpen = useMapStore((s) => s.setCompareOpen);
  const locations = useMapStore((s) => s.compareLocations);
  const removeCompareLocation = useMapStore((s) => s.removeCompareLocation);
  const requestFlyTo = useMapStore((s) => s.requestFlyTo);
  const tempUnit = useMapStore((s) => s.tempUnit);

  if (!isCompareOpen) return null;

  return (
    <section
      id="hc-compare-drawer"
      aria-label={COPY.compare.title}
      className="fixed inset-x-2.5 bottom-2.5 z-40 mx-auto max-w-[650px] md:top-[66px] md:bottom-auto"
    >
      <div className="hc-panel-elevated rounded-2xl p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitCompare className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <div>
              <h3 className="font-display m-0 text-sm font-bold">
                {COPY.compare.title}
              </h3>
              <p className="text-xs opacity-80">
                {COPY.compare.intro}
              </p>
            </div>
          </div>

          <button
            id="hc-close-compare-btn"
            type="button"
            onClick={() => setCompareOpen(false)}
            className="rounded-lg p-1.5 opacity-65 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/5"
            aria-label={COPY.compare.close}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {locations.length === 0 ? (
          <div className="hc-subtle-box rounded-xl p-4 text-center text-xs opacity-75">
            {COPY.compare.empty}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-black/10 text-[11px] opacity-80 dark:border-white/10">
                  <th className="pb-2 pr-2">{COPY.compare.place}</th>
                  <th className="pb-2 pr-2">{COPY.compare.hottest}</th>
                  <th className="pb-2 pr-2">{COPY.compare.coolest}</th>
                  <th className="pb-2 pr-2">{COPY.compare.night}</th>
                  <th className="pb-2">{COPY.compare.ground}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/8 dark:divide-white/8">
                {locations.map((loc) => (
                  <tr key={loc.id} className="align-middle">
                    <td className="py-2.5 pr-2">
                      <div className="flex items-center gap-1.5">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[10px] font-bold text-white dark:bg-slate-100 dark:text-slate-900">
                          {loc.slotLabel}
                        </span>
                        <button
                          type="button"
                          onClick={() => requestFlyTo(loc.lngLat, 12)}
                          className="text-left font-semibold hover:underline"
                        >
                          <span>{loc.name}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => removeCompareLocation(loc.id)}
                          className="rounded p-1 opacity-50 hover:opacity-100"
                          aria-label={`Remove ${loc.name}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                    {[loc.hottestC, loc.coolestC, loc.nightMeanC].map((c, i) => (
                      <td key={i} className="font-mono-num py-2.5 pr-2">
                        {formatHeatIndex(c, tempUnit)}
                      </td>
                    ))}
                    <td className="py-2.5">
                      {loc.surfaceHeatRank === null
                        ? '—'
                        : COPY.compare.groundRank(Math.round(loc.surfaceHeatRank))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="m-0 mt-2 text-xs opacity-80">{COPY.compare.groundNote}</p>
          </div>
        )}
      </div>
    </section>
  );
};
