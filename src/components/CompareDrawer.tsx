import React from 'react';
import { GitCompare, MapPin, Trash2, X } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { formatTemp } from '../utils/format';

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
      aria-label="Relocation Thermal Comparison"
      className="fixed inset-x-2.5 bottom-2.5 z-40 mx-auto max-w-[650px] md:top-[66px] md:bottom-auto"
    >
      <div className="hc-panel-elevated rounded-2xl p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitCompare className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <div>
              <h3 className="font-display m-0 text-sm font-bold">
                Relocation Thermal Comparison
              </h3>
              <p className="text-[11px] opacity-65">
                Compare up to 3 neighborhoods or cities across peak stress, night cooling, UHI, and 2050 trajectory.
              </p>
            </div>
          </div>

          <button
            id="hc-close-compare-btn"
            type="button"
            onClick={() => setCompareOpen(false)}
            className="rounded-lg p-1.5 opacity-65 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/5"
            aria-label="Close comparison drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {locations.length === 0 ? (
          <div className="hc-subtle-box rounded-xl p-4 text-center text-xs opacity-75">
            Click any location on the map and select <strong>Compare</strong> to pin candidates A, B, and C here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-black/10 text-[10px] tracking-wider uppercase opacity-60 dark:border-white/10">
                  <th className="pb-2 pr-3">Location</th>
                  <th className="pb-2 pr-3">Livability</th>
                  <th className="pb-2 pr-3">Peak / Min UTCI</th>
                  <th className="pb-2 pr-3">Night Recovery</th>
                  <th className="pb-2 pr-3">UHI ΔT</th>
                  <th className="pb-2 pr-3">2050 Heat Days</th>
                  <th className="pb-2">Error Risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/8 dark:divide-white/8">
                {locations.map((loc) => (
                  <tr key={loc.id} className="align-middle">
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[10px] font-bold text-white dark:bg-slate-100 dark:text-slate-900">
                          {loc.slotLabel}
                        </span>
                        <button
                          type="button"
                          onClick={() => requestFlyTo(loc.lngLat, 12)}
                          className="flex items-center gap-1 font-semibold hover:underline"
                        >
                          <MapPin className="h-3 w-3 opacity-60" />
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
                    <td className="font-mono-num py-2.5 pr-3 font-bold">
                      {loc.livability.score}/100
                    </td>
                    <td className="font-mono-num py-2.5 pr-3">
                      {formatTemp(loc.utciPeakC, tempUnit, 1)} /{' '}
                      {formatTemp(loc.utciMinC, tempUnit, 1)}
                    </td>
                    <td className="font-mono-num py-2.5 pr-3">
                      {formatTemp(loc.nightRecoveryMeanC, tempUnit, 1)}
                    </td>
                    <td className="font-mono-num py-2.5 pr-3">
                      {formatTemp(loc.uhiDeltaC, tempUnit, 1, true)}
                    </td>
                    <td className="font-mono-num py-2.5 pr-3">
                      ~{loc.livability.extremeHeatDays2050Est}d/yr
                    </td>
                    <td className="font-mono-num py-2.5">
                      ~{loc.missProbabilityPct}% off
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
