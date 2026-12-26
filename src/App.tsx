import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AboutModal } from './components/AboutModal';
import { Attribution } from './components/Attribution';
import { BestTimePanel } from './components/BestTimePanel';
import { CompareDrawer } from './components/CompareDrawer';
import { HoverTooltip } from './components/HoverTooltip';
import { InspectorCard } from './components/InspectorCard';
import { LayerPanel } from './components/LayerPanel';
import { LayerSwitch } from './components/LayerSwitch';
import { LegendHUD } from './components/LegendHUD';
import { MapCanvas } from './components/MapCanvas';
import { MapPeek } from './components/MapPeek';
import { PinButton } from './components/PinButton';
import { TimeScrubber } from './components/TimeScrubber';
import { TopBar } from './components/TopBar';
import type { GeocodeMatch } from './data/geocoder';
import type { BasemapAdapter } from './map/BasemapAdapter';
import { useMapStore } from './store/useMapStore';
import { COPY } from './components/copy';
import { CalendarPanel } from './components/CalendarPanel';
import { SolidTreesNote, solidTreesShown } from './components/SolidTreesNote';
import { marginAt } from './utils/margin';
import { heatLevelColors, scalarColor } from './thermal/colormaps';
import { METRIC_METADATA } from './thermal/constants';
import { isLevelMetric, levelsOf } from './thermal/levels';
import {
  exportMapSnapshotPNG,
  formatLevelRange,
  formatLocalTimeFromLng,
  formatMargin,
  formatMetricTick,
  type SnapshotKey,
} from './utils/format';

/** Title, notes and colour blocks for the saved picture, matching what the map shows now. */
function snapshotKey(): Pick<SnapshotKey, 'title' | 'notes' | 'blocks'> {
  const s = useMapStore.getState();
  if (s.mapView === 'surface_heat') {
    const colors = [0, 25, 50, 75, 100].map(
      (v) => `rgb(${scalarColor('surface_heat', v, 'continuous', s.colorblindSafe).join(', ')})`
    );
    return {
      title: COPY.ground.title,
      notes: [COPY.ground.subtitle, COPY.ground.sceneNoInfo],
      blocks: [0, 1, 2, 3].map((i) => ({
        colors: [colors[i]!, colors[i + 1]!],
        label: i === 0 ? COPY.ground.cool : i === 3 ? COPY.ground.hot : '',
      })),
    };
  }
  const meta = METRIC_METADATA[s.activeMetric];
  const levelMetric = isLevelMetric(s.activeMetric) ? s.activeMetric : null;
  const utcMs = s.timestampsUtcMs[s.hourIndex];
  const margin = levelMetric === 'utci' && utcMs ? marginAt(s.viewportCenter, utcMs, s.referenceNowUtcMs) : null;
  const notes = [
    ...(levelMetric ? [COPY.legend.levelsSubtitle(levelMetric, s.exposureMode)] : []),
    ...(utcMs ? [formatLocalTimeFromLng(utcMs, s.viewportCenter[0]).localLabel] : []),
    margin ? COPY.snapshot.margin(formatMargin(margin.marginC, s.tempUnit)) : COPY.snapshot.likelyOff(s.viewportMeanMissPct),
    ...(solidTreesShown(s) ? [COPY.solidTrees] : []),
    ...(s.fineStatus === 'ready' ? [COPY.snapshot.estimate] : []),
    ...(s.uhiEnabled ? [] : [COPY.snapshot.heatIslandOff]),
    ...(s.activeMetric === 'mrt' || s.activeMetric === 'wbgt' ? [COPY.snapshot.exposure[s.exposureMode]] : []),
  ];
  if (levelMetric) {
    return {
      title: COPY.legend.levelsTitle[levelMetric],
      notes,
      blocks: levelsOf(levelMetric).map((level) => ({
        colors: heatLevelColors(levelMetric, level, s.colorMode, s.colorblindSafe),
        label: formatLevelRange(levelMetric, level, s.tempUnit, true),
      })),
    };
  }
  const n = 8;
  const at = (i: number) => meta.domain[0] + (i / n) * (meta.domain[1] - meta.domain[0]);
  return {
    title: meta.name,
    notes,
    blocks: Array.from({ length: n }, (_, i) => ({
      colors: [0.02, 0.5, 0.98].map(
        (t) => `rgb(${scalarColor(s.activeMetric, at(i + t), s.colorMode, s.colorblindSafe).join(', ')})`
      ),
      label: formatMetricTick(at(i), s.tempUnit, s.activeMetric),
    })),
  };
}

export const App: React.FC = () => {
  const adapterRef = useRef<BasemapAdapter | null>(null);
  const inspectorFnRef = useRef<((lngLat: [number, number], name?: string) => void) | null>(null);

  const toast = useMapStore((s) => s.toast);
  const clearToast = useMapStore((s) => s.clearToast);
  const theme = useMapStore((s) => s.theme);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const closeOptions = useCallback(() => setOptionsOpen(false), []);
  const toggleOptions = useCallback(() => setOptionsOpen((o) => !o), []);

  useEffect(() => {
    document.documentElement.dataset.theme =
      theme === 'dark' || theme === 'satellite' ? 'dark' : 'light';
  }, [theme]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => clearToast(), 4200);
    return () => clearTimeout(t);
  }, [toast, clearToast]);

  // Keyboard shortcuts (Space = Play/Pause, 3 = 3D, U = heat island, Enter on the map = its centre)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input, textarea, select')) return;
      const s = useMapStore.getState();
      if (s.isAboutOpen) return; // the page covers the map: leave its keys to scrolling
      if (e.code === 'Space') {
        // Space presses the focused button or link, as everywhere else
        if (target?.closest('button, a, summary, [role="button"]')) return;
        e.preventDefault();
        s.setIsPlaying(!s.isPlaying);
      } else if (e.key === 'Enter' && target instanceof HTMLCanvasElement) {
        s.requestPin(s.viewportCenter);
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
      state.showToast('warning', 'The map is not ready yet');
      return;
    }
    try {
      await exportMapSnapshotPNG(dataUrl, {
        ...snapshotKey(),
        credits: COPY.snapshot.credits,
        scale: Math.max(1, window.devicePixelRatio || 1),
      });
      state.showToast('info', 'Map saved as a picture');
    } catch {
      state.showToast('error', 'The picture could not be saved');
    }
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden select-none">
      <MapCanvas
        onAdapterReady={handleAdapterReady}
        onRegisterInspector={handleRegisterInspector}
      />

      <TopBar
        optionsOpen={optionsOpen}
        onToggleOptions={toggleOptions}
        onSelectLocation={handleSelectLocation}
      />
      <LayerSwitch />
      <LayerPanel
        open={optionsOpen}
        onClose={closeOptions}
        onCaptureSnapshot={handleCaptureSnapshot}
      />

      {/* Bottom stack: place card (phones), key, time slider, credits. They share one column so they never overlap. */}
      <div
        id="hc-bottom-dock"
        className="pointer-events-none fixed inset-x-2.5 top-[112px] bottom-2.5 z-20 flex flex-col justify-end gap-1"
      >
        <div className="flex min-h-0 flex-col justify-end gap-1 md:flex-row-reverse md:items-end md:justify-between">
          <div className="flex min-h-0 w-full flex-col justify-end gap-1 md:max-h-full md:w-[380px] md:shrink-0">
            <PinButton />
            <InspectorCard />
            <BestTimePanel />
            <CalendarPanel />
            <LegendHUD />
          </div>
          <TimeScrubber />
        </div>
        <SolidTreesNote />
        <Attribution />
      </div>

      <HoverTooltip />
      <MapPeek />
      <CompareDrawer />
      <AboutModal />

      {toast && (
        <div
          role="status"
          className={`hc-panel-elevated fixed top-[112px] left-1/2 z-50 max-w-[92vw] -translate-x-1/2 rounded-full px-4 py-2 text-sm font-semibold ${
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
