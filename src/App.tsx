import React, { useCallback, useEffect, useRef } from 'react';
import { AboutModal } from './components/AboutModal';
import { CompareDrawer } from './components/CompareDrawer';
import { HoverTooltip } from './components/HoverTooltip';
import { InspectorCard } from './components/InspectorCard';
import { LayerPanel } from './components/LayerPanel';
import { LegendHUD } from './components/LegendHUD';
import { MapCanvas } from './components/MapCanvas';
import { TimeScrubber } from './components/TimeScrubber';
import { TopBar } from './components/TopBar';
import type { GeocodeMatch } from './data/geocoder';
import type { BasemapAdapter } from './map/BasemapAdapter';
import { useMapStore } from './store/useMapStore';
import { buildColormapLUT } from './thermal/colormaps';
import { METRIC_METADATA } from './thermal/constants';
import { exportMapSnapshotPNG, formatMetricTick } from './utils/format';

export const App: React.FC = () => {
  const adapterRef = useRef<BasemapAdapter | null>(null);
  const inspectorFnRef = useRef<((lngLat: [number, number], name?: string) => void) | null>(null);

  const toast = useMapStore((s) => s.toast);
  const clearToast = useMapStore((s) => s.clearToast);
  const theme = useMapStore((s) => s.theme);

  useEffect(() => {
    document.documentElement.dataset.theme =
      theme === 'dark' || theme === 'satellite' ? 'dark' : 'light';
  }, [theme]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => clearToast(), 4200);
    return () => clearTimeout(t);
  }, [toast, clearToast]);

  // Keyboard shortcuts (Space = Play/Pause, 3 = 3D, U = UHI)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      const s = useMapStore.getState();
      if (e.code === 'Space') {
        e.preventDefault();
        s.setIsPlaying(!s.isPlaying);
      } else if (e.key === '3') {
        s.set3D(!s.is3D);
      } else if (e.key.toLowerCase() === 'u') {
        s.setUhiEnabled(!s.uhiEnabled);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleAdapterReady = useCallback((adapter: BasemapAdapter | null) => {
    adapterRef.current = adapter;
  }, []);

  const handleRegisterInspector = useCallback(
    (fn: (lngLat: [number, number], name?: string) => void) => {
      inspectorFnRef.current = fn;
    },
    []
  );

  const handleSelectLocation = useCallback((match: GeocodeMatch) => {
    setTimeout(() => {
      inspectorFnRef.current?.([match.lng, match.lat], match.name);
    }, 350);
  }, []);

  const handleCaptureSnapshot = useCallback(async () => {
    const adapter = adapterRef.current;
    const state = useMapStore.getState();
    const dataUrl = await adapter?.captureCanvasDataUrl();
    if (!dataUrl) {
      state.showToast('warning', 'Map canvas not ready for snapshot export');
      return;
    }
    const meta = METRIC_METADATA[state.activeMetric];
    try {
      await exportMapSnapshotPNG(dataUrl, {
        title: meta.name,
        subtitle: `${state.horizon.toUpperCase()} • ${state.uhiEnabled ? 'UHI Active' : 'Regional Open-Sky'}`,
        lut: buildColormapLUT(
          state.activeMetric,
          state.colorMode,
          state.colorblindSafe
        ),
        minLabel: formatMetricTick(meta.domain[0], state.tempUnit, state.activeMetric),
        maxLabel: formatMetricTick(meta.domain[1], state.tempUnit, state.activeMetric),
        uncertaintyPct: state.viewportMeanMissPct,
      });
      state.showToast('info', 'Exported thermal map snapshot PNG');
    } catch {
      state.showToast('error', 'Failed to export PNG snapshot');
    }
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden select-none">
      <MapCanvas
        onAdapterReady={handleAdapterReady}
        onRegisterInspector={handleRegisterInspector}
      />

      <TopBar
        onCaptureSnapshot={handleCaptureSnapshot}
        onSelectLocation={handleSelectLocation}
      />

      <LayerPanel />
      <TimeScrubber />
      <LegendHUD />
      <HoverTooltip />
      <InspectorCard />
      <CompareDrawer />
      <AboutModal />

      {toast && (
        <div
          role="status"
          className={`hc-panel-elevated fixed top-[106px] left-1/2 z-50 -translate-x-1/2 rounded-full px-4 py-2 text-xs font-semibold sm:top-[66px] ${
            toast.kind === 'error'
              ? 'border-rose-500/40 text-rose-600 dark:text-rose-300'
              : toast.kind === 'warning'
              ? 'border-amber-500/40 text-amber-700 dark:text-amber-300'
              : ''
          }`}
        >
          {toast.message}
        </div>
      )}
    </main>
  );
};

export default App;
