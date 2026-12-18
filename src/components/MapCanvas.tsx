import React, { useEffect, useRef, useState } from 'react';
import { useThermalController } from '../hooks/useThermalController';
import type { BasemapAdapter } from '../map/BasemapAdapter';
import { Canvas2DFallbackAdapter } from '../map/Canvas2DFallbackAdapter';
import { MapLibreAdapter } from '../map/MapLibreAdapter';
import { useMapStore } from '../store/useMapStore';

interface MapCanvasProps {
  onAdapterReady: (adapter: BasemapAdapter | null) => void;
  onRegisterInspector: (fn: (lngLat: [number, number], name?: string) => void) => void;
}

export const MapCanvas: React.FC<MapCanvasProps> = ({
  onAdapterReady,
  onRegisterInspector,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const adapterRef = useRef<BasemapAdapter | null>(null);
  const [mountVersion, setMountVersion] = useState(0);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const initialCenter = useMapStore((s) => s.initialCenter);
  const initialZoom = useMapStore((s) => s.initialZoom);
  const theme = useMapStore((s) => s.theme);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let cancelled = false;
    let activeAdapter: BasemapAdapter | null = null;
    let fallbackStarted = false;
    setFatalError(null);
    setMountVersion(0);

    async function switchToCanvas2D(
      container: HTMLElement,
      reason: string,
      preserveViewport?: { center: [number, number]; zoom: number }
    ) {
      if (cancelled || fallbackStarted) return;
      fallbackStarted = true;

      const prev = activeAdapter;
      if (prev) {
        try {
          prev.unmount();
        } catch {
          // Ignore partial cleanup failure
        }
      }
      if (cancelled) return;

      const storeState = useMapStore.getState();
      const targetCenter = preserveViewport?.center ?? storeState.viewportCenter ?? initialCenter;
      const targetZoom = preserveViewport?.zoom ?? storeState.viewportZoom ?? initialZoom;
      const targetTheme = storeState.theme ?? theme;

      const fallback = new Canvas2DFallbackAdapter();
      activeAdapter = fallback;
      adapterRef.current = fallback;

      try {
        await fallback.mount(container, targetCenter, targetZoom, targetTheme);
        if (cancelled) return;
        onAdapterReady(fallback);
        setMountVersion((v) => v + 1);
        useMapStore
          .getState()
          .showToast('info', `${reason} — switched to 2D Canvas compatibility mode`);
      } catch (fallbackErr) {
        if (cancelled) return;
        const msg =
          fallbackErr instanceof Error
            ? fallbackErr.message
            : 'Unable to initialize interactive map canvas';
        setFatalError(msg);
        useMapStore.getState().showToast('error', `Map failed to initialize: ${msg}`);
      }
    }

    async function mountWithFailover(container: HTMLElement) {
      const primary = new MapLibreAdapter({
        onFatalFallback: (reason) => {
          const vp = primary.getViewportBounds();
          void switchToCanvas2D(
            container,
            reason,
            vp ? { center: vp.center, zoom: vp.zoom } : undefined
          );
        },
      });
      activeAdapter = primary;
      adapterRef.current = primary;

      try {
        await primary.mount(container, initialCenter, initialZoom, theme);
        if (cancelled || fallbackStarted) return;
        onAdapterReady(primary);
        setMountVersion((v) => v + 1);
        return;
      } catch (primaryErr) {
        const msg =
          primaryErr instanceof Error && primaryErr.message.toLowerCase().includes('worker')
            ? 'Map worker unavailable'
            : 'WebGL2 unavailable';
        console.warn(
          '[Tarsier] MapLibre initialization failed — falling back to 2D Canvas renderer:',
          primaryErr
        );
        await switchToCanvas2D(container, msg);
      }
    }

    void mountWithFailover(el);

    return () => {
      cancelled = true;
      onAdapterReady(null);
      try {
        activeAdapter?.unmount();
      } catch {
        // Ignore unmount errors
      }
      adapterRef.current = null;
      setMountVersion(0);
    };
  }, [retryNonce]);

  const mountedReady = mountVersion > 0;
  const { inspectCoordinate } = useThermalController(adapterRef, mountedReady, mountVersion);

  useEffect(() => {
    onRegisterInspector(inspectCoordinate);
  }, [inspectCoordinate, onRegisterInspector]);

  return (
    <>
      <div
        ref={containerRef}
        id="hc-map-canvas"
        className="fixed inset-0 h-full w-full"
        aria-label="Tarsier Interactive Thermal Map"
      />

      {!mountedReady && !fatalError && (
        <div
          className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center"
          aria-live="polite"
        >
          <div className="hc-panel flex items-center gap-2.5 rounded-full px-4 py-2 text-xs font-medium shadow-lg">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-amber-500" />
            <span>Loading basemap…</span>
          </div>
        </div>
      )}

      {fatalError && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-slate-950/85 p-4"
          role="alert"
        >
          <div className="hc-panel-elevated max-w-md rounded-2xl p-5 text-center shadow-2xl">
            <h2 className="font-display text-base font-semibold">Unable to initialize map</h2>
            <p className="mt-1.5 text-xs text-[var(--hc-text-muted)]">{fatalError}</p>
            <button
              type="button"
              onClick={() => setRetryNonce((n) => n + 1)}
              className="mt-4 rounded-xl bg-[var(--hc-accent)] px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90"
            >
              Retry Map Load
            </button>
          </div>
        </div>
      )}
    </>
  );
};
