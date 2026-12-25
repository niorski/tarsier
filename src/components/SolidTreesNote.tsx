import React from 'react';
import { useMapStore } from '../store/useMapStore';
import { COPY } from './copy';

/** Zoom where the trees start to stand up; the same as SOLID_FROM_ZOOM in src/map/treeCanopyLayer.ts */
const FROM_ZOOM = 14;

export function solidTreesShown(s: {
  is3D: boolean;
  showNaturalFeatures: boolean;
  viewportZoom: number;
  fineStatus: string;
}): boolean {
  return s.is3D && s.showNaturalFeatures && s.viewportZoom > FROM_ZOOM && s.fineStatus === 'ready';
}

/** Disclaimer on the map while trees are drawn in 3D. */
export const SolidTreesNote: React.FC = () => {
  const shown = useMapStore(solidTreesShown);
  if (!shown) return null;
  return (
    <p
      id="hc-solid-trees-note"
      className="hc-panel pointer-events-auto m-0 self-end rounded-lg px-2 py-0.5 text-[11px] leading-tight font-semibold"
    >
      {COPY.solidTrees}
    </p>
  );
};
