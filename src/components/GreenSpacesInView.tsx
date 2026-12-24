import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { touchesMetroManila } from '../data/metroManila';
import type { GreenSpaceFeature } from '../map/BasemapAdapter';
import { useMapStore } from '../store/useMapStore';
import { COPY } from './copy';
import { greenSpaceCamera, greenSpacesInView, viewBounds } from './greenSpacesView';
import { GreenSpaceMark } from './GreenSpaceMark';

/** Names shown before "Show all". */
const FIRST = 8;

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-orange-600';

function subscribeResize(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

/** The named green spaces on screen, largest first; null where the list has nothing to offer. */
export function useGreenSpacesInView(): GreenSpaceFeature[] | null {
  const collection = useMapStore((s) => s.greenSpaces);
  const shown = useMapStore((s) => s.showNaturalFeatures);
  const center = useMapStore((s) => s.viewportCenter);
  const zoom = useMapStore((s) => s.viewportZoom);
  const width = useSyncExternalStore(subscribeResize, () => window.innerWidth);
  const height = useSyncExternalStore(subscribeResize, () => window.innerHeight);

  return useMemo(() => {
    if (!collection || !shown) return null;
    const view = viewBounds(center, zoom, width, height);
    if (!touchesMetroManila(view.west, view.south, view.east, view.north)) return null;
    return greenSpacesInView(collection.features, view);
  }, [collection, shown, center, zoom, width, height]);
}

/** Sits in the key's header so that the closed list takes no room from the map. */
export const GreenSpacesToggle: React.FC<{ count: number; open: boolean; onToggle: () => void }> = ({
  count,
  open,
  onToggle,
}) => (
  <button
    id="hc-green-list-toggle"
    type="button"
    aria-expanded={open}
    aria-label={COPY.greenSpaces.toggle(count)}
    title={COPY.greenSpaces.toggle(count)}
    onClick={onToggle}
    className={`absolute -top-2 right-9 flex h-11 w-11 flex-col items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/10 ${focusRing} ${
      open ? 'bg-black/10 dark:bg-white/15' : ''
    }`}
  >
    <span className="flex items-center gap-0.5">
      <GreenSpaceMark />
      <span className="font-mono-num text-[11px] leading-none font-bold">{count}</span>
    </span>
    <span className="mt-0.5 text-[11px] leading-none font-semibold">{COPY.greenSpaces.short}</span>
  </button>
);

interface ListProps {
  spaces: GreenSpaceFeature[];
  /** A place card is open, so leave it more room */
  compact: boolean;
  onGo: () => void;
}

/** Choosing a name moves the map there; it drops no pin. */
export const GreenSpacesList: React.FC<ListProps> = ({ spaces, compact, onGo }) => {
  const requestFlyTo = useMapStore((s) => s.requestFlyTo);
  const [all, setAll] = useState(false);
  const listed = all ? spaces : spaces.slice(0, FIRST);

  return (
    <section
      id="hc-green-list"
      aria-label={COPY.greenSpaces.title}
      className={`hc-subtle-box hc-scrollbar mt-2 overflow-y-auto rounded-xl p-1 ${
        compact ? 'max-h-32' : 'max-h-[34vh]'
      }`}
    >
      <h3 className="m-0 px-1.5 pt-1 text-xs font-bold">
        {COPY.greenSpaces.title}{' '}
        <span className="font-mono-num font-semibold text-[var(--hc-text-muted)]">({spaces.length})</span>
      </h3>
      {spaces.length === 0 ? (
        <p className="m-0 p-1.5 text-xs">{COPY.greenSpaces.none}</p>
      ) : (
        <>
          <p className="m-0 px-1.5 py-0.5 text-xs text-[var(--hc-text-muted)]">{COPY.greenSpaces.hint}</p>
          <ul className="m-0 list-none p-0">
            {listed.map((f) => (
              <li key={f.properties.id}>
                <button
                  type="button"
                  data-green-space={f.properties.id}
                  onClick={() => {
                    const camera = greenSpaceCamera(f, window.innerWidth, window.innerHeight);
                    requestFlyTo(camera.center, camera.zoom);
                    onGo();
                  }}
                  className={`flex min-h-11 w-full flex-col justify-center rounded-lg px-1.5 py-1 text-left leading-tight hover:bg-black/5 dark:hover:bg-white/10 ${focusRing}`}
                >
                  <span className="text-sm font-semibold">{f.properties.name}</span>
                  <span className="text-xs text-[var(--hc-text-muted)]">
                    {COPY.greenSpaces.kinds[f.properties.kind]}
                    {f.properties.city && `, ${f.properties.city}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {spaces.length > FIRST && (
            <button
              id="hc-green-list-all"
              type="button"
              aria-expanded={all}
              onClick={() => setAll((a) => !a)}
              className={`flex min-h-11 w-full items-center justify-center rounded-lg text-xs font-bold underline hover:bg-black/5 dark:hover:bg-white/10 ${focusRing}`}
            >
              {all ? COPY.greenSpaces.showFewer : COPY.greenSpaces.showAll(spaces.length)}
            </button>
          )}
        </>
      )}
    </section>
  );
};
