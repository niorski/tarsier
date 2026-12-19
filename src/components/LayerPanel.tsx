import React, { useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Eye,
  SlidersHorizontal,
  Sun,
  TreeDeciduous,
  Umbrella,
} from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { METRIC_METADATA, METRIC_ORDER } from '../thermal/constants';
import type { MetricId } from '../thermal/types';

export const LayerPanel: React.FC = () => {
  const activeMetric = useMapStore((s) => s.activeMetric);
  const setActiveMetric = useMapStore((s) => s.setActiveMetric);
  const colorMode = useMapStore((s) => s.colorMode);
  const setColorMode = useMapStore((s) => s.setColorMode);
  const colorblindSafe = useMapStore((s) => s.colorblindSafe);
  const setColorblindSafe = useMapStore((s) => s.setColorblindSafe);
  const opacity = useMapStore((s) => s.opacity);
  const setOpacity = useMapStore((s) => s.setOpacity);
  const showContours = useMapStore((s) => s.showContours);
  const setShowContours = useMapStore((s) => s.setShowContours);
  const showUncertaintyHatch = useMapStore((s) => s.showUncertaintyHatch);
  const setShowUncertaintyHatch = useMapStore((s) => s.setShowUncertaintyHatch);
  const showNaturalFeatures = useMapStore((s) => s.showNaturalFeatures);
  const setShowNaturalFeatures = useMapStore((s) => s.setShowNaturalFeatures);
  const uhiEnabled = useMapStore((s) => s.uhiEnabled);
  const setUhiEnabled = useMapStore((s) => s.setUhiEnabled);
  const exposureMode = useMapStore((s) => s.exposureMode);
  const setExposureMode = useMapStore((s) => s.setExposureMode);

  const [collapsedDesktop, setCollapsedDesktop] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const groups: Array<{ key: 'comfort' | 'urban' | 'atmospheric'; title: string }> = [
    { key: 'comfort', title: 'Human Thermal Comfort' },
    { key: 'urban', title: 'Urban Morphology' },
    { key: 'atmospheric', title: 'Atmospheric Baseline' },
  ];

  const renderPanelContent = () => (
    <div className="space-y-3">
      {/* Metric Groups */}
      {groups.map((grp) => {
        const items = METRIC_ORDER.filter((id) => METRIC_METADATA[id].group === grp.key);
        return (
          <div key={grp.key}>
            <div className="mb-1 px-1 text-[10px] font-semibold tracking-wider uppercase opacity-55">
              {grp.title}
            </div>
            <div className="space-y-1">
              {items.map((id: MetricId) => {
                const meta = METRIC_METADATA[id];
                const active = activeMetric === id;
                return (
                  <button
                    key={id}
                    id={`hc-layer-${id}`}
                    type="button"
                    onClick={() => setActiveMetric(id)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                      active
                        ? 'bg-orange-600/14 font-semibold text-orange-700 ring-1 ring-orange-600/35 dark:text-orange-300'
                        : 'hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <span className="truncate">{meta.name}</span>
                    <span className="font-mono-num ml-2 shrink-0 text-[10px] opacity-60">
                      {meta.unit}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}

      {/* Urban Heat Island & Exposure Controls */}
      <div className="hc-subtle-box space-y-2 rounded-xl p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <Building2 className="h-3.5 w-3.5 text-orange-600 dark:text-orange-400" />
            <span>Urban Heat Island</span>
          </div>
          <button
            id="hc-uhi-toggle"
            type="button"
            role="switch"
            aria-checked={uhiEnabled}
            onClick={() => setUhiEnabled(!uhiEnabled)}
            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
              uhiEnabled
                ? 'bg-orange-600 text-white'
                : 'bg-slate-300 text-slate-800 dark:bg-slate-700 dark:text-slate-200'
            }`}
          >
            {uhiEnabled ? 'ON' : 'OFF'}
          </button>
        </div>

        <div>
          <div className="mb-1 text-[10px] font-medium opacity-65">Exposure Context</div>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-black/5 p-0.5 text-[11px] font-semibold dark:bg-white/5">
            <button
              id="hc-exposure-sun"
              type="button"
              onClick={() => setExposureMode('sun')}
              className={`flex items-center justify-center gap-1 rounded-md py-1 transition ${
                exposureMode === 'sun'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'opacity-65 hover:opacity-100'
              }`}
            >
              <Sun className="h-3 w-3 text-amber-500" />
              Open Sun
            </button>
            <button
              id="hc-exposure-shade"
              type="button"
              onClick={() => setExposureMode('shade')}
              className={`flex items-center justify-center gap-1 rounded-md py-1 transition ${
                exposureMode === 'shade'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'opacity-65 hover:opacity-100'
              }`}
            >
              <Umbrella className="h-3 w-3 text-sky-500" />
              Shade Preview
            </button>
          </div>
        </div>
      </div>

      {/* Render Mode & Visual Controls */}
      <div className="space-y-2.5 border-t border-black/10 pt-2.5 dark:border-white/10">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-black/5 p-0.5 text-[11px] font-semibold dark:bg-white/5">
          <button
            id="hc-mode-continuous"
            type="button"
            onClick={() => setColorMode('continuous')}
            className={`rounded-md py-1 transition ${
              colorMode === 'continuous'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                : 'opacity-65 hover:opacity-100'
            }`}
          >
            Gradient
          </button>
          <button
            id="hc-mode-categorical"
            type="button"
            onClick={() => setColorMode('categorical')}
            className={`rounded-md py-1 transition ${
              colorMode === 'categorical'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                : 'opacity-65 hover:opacity-100'
            }`}
          >
            Stress Bands
          </button>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="font-medium opacity-75">Overlay Opacity</span>
            <span className="font-mono-num font-semibold">{Math.round(opacity * 100)}%</span>
          </div>
          <input
            id="hc-opacity-slider"
            type="range"
            min={0.15}
            max={0.95}
            step={0.05}
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
            className="hc-slider w-full"
            aria-label="Heatmap Opacity"
          />
        </div>

        <div className="space-y-1.5 text-xs">
          <label className="flex cursor-pointer items-center justify-between">
            <span className="flex items-center gap-1.5 opacity-85">
              <TreeDeciduous className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Parks, Water & Nature
            </span>
            <input
              id="hc-nature-toggle"
              type="checkbox"
              checked={showNaturalFeatures}
              onChange={(e) => setShowNaturalFeatures(e.target.checked)}
              className="h-3.5 w-3.5 accent-emerald-600"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between">
            <span className="flex items-center gap-1.5 opacity-85">
              <SlidersHorizontal className="h-3.5 w-3.5 opacity-65" />
              Isoline Contours
            </span>
            <input
              id="hc-contours-toggle"
              type="checkbox"
              checked={showContours}
              onChange={(e) => setShowContours(e.target.checked)}
              className="h-3.5 w-3.5 accent-orange-600"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between">
            <span className="flex items-center gap-1.5 opacity-85">
              <SlidersHorizontal className="h-3.5 w-3.5 opacity-65" />
              Uncertainty Hatching
            </span>
            <input
              id="hc-hatch-toggle"
              type="checkbox"
              checked={showUncertaintyHatch}
              onChange={(e) => setShowUncertaintyHatch(e.target.checked)}
              className="h-3.5 w-3.5 accent-orange-600"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between">
            <span className="flex items-center gap-1.5 opacity-85">
              <Eye className="h-3.5 w-3.5 opacity-65" />
              Colorblind-Safe Scale
            </span>
            <input
              id="hc-colorblind-toggle"
              type="checkbox"
              checked={colorblindSafe}
              onChange={(e) => setColorblindSafe(e.target.checked)}
              className="h-3.5 w-3.5 accent-orange-600"
            />
          </label>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Floating Panel */}
      <aside className="fixed top-[66px] left-2.5 z-20 hidden w-[252px] md:block">
        <div className="hc-panel rounded-2xl">
          <button
            type="button"
            onClick={() => setCollapsedDesktop((c) => !c)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-bold tracking-wide uppercase"
          >
            <span className="flex items-center gap-2">
              <SlidersHorizontal className="h-3.5 w-3.5 text-orange-600 dark:text-orange-400" />
              Thermal Layers
            </span>
            {collapsedDesktop ? (
              <ChevronDown className="h-4 w-4 opacity-60" />
            ) : (
              <ChevronUp className="h-4 w-4 opacity-60" />
            )}
          </button>

          {!collapsedDesktop && (
            <div className="hc-scrollbar max-h-[calc(100vh-255px)] overflow-y-auto px-3 pb-3">
              {renderPanelContent()}
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Compact Pill + Bottom Sheet */}
      <div className="fixed bottom-[152px] left-2.5 z-20 md:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="hc-panel flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-orange-600" />
          <span>{METRIC_METADATA[activeMetric].shortName}</span>
          {uhiEnabled && <span className="rounded bg-orange-600/15 px-1 text-[10px]">+UHI</span>}
        </button>
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex items-end bg-black/40 md:hidden">
          <div className="hc-panel-elevated hc-scrollbar max-h-[75vh] w-full overflow-y-auto rounded-t-2xl p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-bold tracking-wider uppercase">
                Thermal Layers & Controls
              </span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg px-2.5 py-1 text-xs font-semibold opacity-75"
              >
                Done
              </button>
            </div>
            {renderPanelContent()}
          </div>
        </div>
      )}
    </>
  );
};
