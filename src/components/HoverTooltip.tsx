import React from 'react';
import { useMapStore } from '../store/useMapStore';
import { scalarColor } from '../thermal/colormaps';
import { classifyHeatIndex, scalarMetadata } from '../thermal/constants';
import { formatTemp } from '../utils/format';
import { COPY } from './copy';

/** Small readout that follows the pointer on devices with a mouse. */
export const HoverTooltip: React.FC = () => {
  const hover = useMapStore((s) => s.hoverReadout);
  const activeMetric = useMapStore((s) => s.activeMetric);
  const mapView = useMapStore((s) => s.mapView);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const colorMode = useMapStore((s) => s.colorMode);
  const colorblindSafe = useMapStore((s) => s.colorblindSafe);

  const peek = useMapStore((s) => s.peek);

  // Touch screens send a fake pointer move on tap; the card already shows the value
  if (!hover || !window.matchMedia('(hover: hover)').matches) return null;

  // The readout of a tapped spot already says it
  if (peek && Math.hypot(peek.point[0] - hover.point[0], peek.point[1] - hover.point[1]) < 60) return null;

  const isGround = mapView === 'surface_heat';
  const isLevels = !isGround && activeMetric === 'heat_index';
  const meta = scalarMetadata(isGround ? 'surface_heat' : activeMetric);
  const level = isLevels ? classifyHeatIndex(hover.value) : null;
  const label = isGround ? COPY.ground.title : isLevels ? COPY.layers.feelsLike : meta.shortName;
  const x = Math.min(window.innerWidth - 230, Math.max(12, hover.point[0] + 16));
  const y = Math.min(window.innerHeight - 90, Math.max(72, hover.point[1] - 18));

  return (
    <div
      id="hc-hover-tooltip"
      className="hc-tooltip-fast pointer-events-none fixed top-0 left-0 z-30 rounded-xl px-2.5 py-1.5 text-sm"
      style={{ transform: `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)` }}
    >
      <div className="flex items-center gap-2">
        {level && (
          <span
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-full border border-black/30"
            style={{
              backgroundColor: `rgb(${scalarColor('heat_index', hover.value, colorMode, colorblindSafe).join(',')})`,
            }}
          />
        )}
        <span className="font-semibold">{label}</span>
        <span className="font-mono-num font-bold">
          {isGround ? `${Math.round(hover.value)}%` : formatTemp(hover.value, tempUnit, 1, Boolean(meta.isDelta))}
        </span>
      </div>
      {level && <div className="text-xs font-semibold">{level.label}</div>}
      {isGround && (
        <div className="text-xs">
          {COPY.card.groundRank(Math.round(hover.value))}
        </div>
      )}
    </div>
  );
};
