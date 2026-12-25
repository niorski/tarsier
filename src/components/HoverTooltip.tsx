import React from 'react';
import { useMapStore } from '../store/useMapStore';
import { scalarColor } from '../thermal/colormaps';
import { classifyHeatIndex, comparisonFor, scalarMetadata } from '../thermal/constants';
import { formatTemp } from '../utils/format';
import { COPY } from './copy';

const WIDTH = 236;
const HEIGHT = 84;

/** True when nothing of the interface covers the map at these corners. */
function isOverMap(x: number, y: number): boolean {
  return [
    [x, y],
    [x + WIDTH, y],
    [x, y + HEIGHT],
    [x + WIDTH, y + HEIGHT],
  ].every(([cx, cy]) => document.elementFromPoint(cx!, cy!)?.closest('#hc-map-canvas'));
}

/** Beside the pointer, on whichever side is free; null where every side would cover the controls. */
function placeBeside([px, py]: [number, number]): [number, number] | null {
  for (const y of [py - 18, py + 18, py - HEIGHT - 12]) {
    for (const x of [px + 16, px - WIDTH - 16]) {
      if (isOverMap(x, y)) return [x, y];
    }
  }
  return null;
}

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
  const comparison = isLevels ? comparisonFor(hover.value) : null;
  // The key still marks the value when there is no room for the label
  const at = placeBeside(hover.point);
  if (!at) return null;
  const [x, y] = at;

  return (
    <div
      id="hc-hover-tooltip"
      className="hc-tooltip-fast pointer-events-none fixed top-0 left-0 z-30 max-w-[236px] rounded-xl px-2.5 py-1.5 text-sm"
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
      {comparison && (
        <div id="hc-hover-comparison" className="text-xs leading-snug">
          {COPY.card.comparison(comparison)}
        </div>
      )}
      {isGround && (
        <div className="text-xs">
          {COPY.card.groundRank(Math.round(hover.value))}
        </div>
      )}
    </div>
  );
};
