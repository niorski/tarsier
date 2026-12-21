import React from 'react';
import { useMapStore } from '../store/useMapStore';
import { describeUTCI, METRIC_METADATA } from '../thermal/constants';
import { formatTemp } from '../utils/format';

export const HoverTooltip: React.FC = () => {
  const hover = useMapStore((s) => s.hoverReadout);
  const activeMetric = useMapStore((s) => s.activeMetric);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const uhiEnabled = useMapStore((s) => s.uhiEnabled);
  const viewportZoom = useMapStore((s) => s.viewportZoom);

  if (!hover) return null;

  const meta = METRIC_METADATA[activeMetric];
  const utciCat = describeUTCI(hover.utciC);
  const x = Math.min(window.innerWidth - 230, Math.max(12, hover.point[0] + 16));
  const y = Math.min(window.innerHeight - 90, Math.max(72, hover.point[1] - 18));

  return (
    <div
      id="hc-hover-tooltip"
      className="hc-tooltip-fast pointer-events-none fixed top-0 left-0 z-30 rounded-xl px-2.5 py-1.5 text-xs"
      style={{ transform: `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)` }}
    >
      <div className="flex items-center gap-2">
        <span
          className="inline-block h-2.5 w-2.5 rounded-full border border-black/15"
          style={{ backgroundColor: utciCat.hex }}
        />
        <span className="font-semibold">{meta.shortName}</span>
        <span className="font-mono-num font-bold">
          {formatTemp(hover.value, tempUnit, 1, Boolean(meta.isDelta))}
        </span>
      </div>
      <div className="mt-0.5 flex items-center gap-2 text-[10px] opacity-75">
        <span>{activeMetric === 'utci' ? utciCat.shortLabel : `UTCI ${utciCat.shortLabel}`}</span>
        {uhiEnabled &&
          (viewportZoom >= 11.5 || activeMetric === 'uhi_delta') &&
          Math.abs(hover.uhiDeltaC) >= 0.1 && (
            <span className="font-mono-num">
              • UHI {formatTemp(hover.uhiDeltaC, tempUnit, 1, true)}
            </span>
          )}
        <span className="font-mono-num">• ~{hover.missProbabilityPct}% err</span>
      </div>
    </div>
  );
};
