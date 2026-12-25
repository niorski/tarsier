import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Building2,
  Camera,
  Check,
  Eye,
  GitCompare,
  Info,
  Mountain,
  Share2,
  SlidersHorizontal,
  Sun,
  TreeDeciduous,
  Umbrella,
  X,
} from 'lucide-react';
import { MAP_THEME_OPTIONS } from '../map/styles';
import { useMapStore } from '../store/useMapStore';
import { METRIC_METADATA, METRIC_ORDER } from '../thermal/constants';
import type { MetricId } from '../thermal/types';
import { COPY } from './copy';
import { ForecastControls } from './TimeScrubber';

interface LayerPanelProps {
  open: boolean;
  onClose: () => void;
  onCaptureSnapshot: () => void;
}

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600';

const Section: React.FC<{ title: string; note?: string; children: React.ReactNode }> = ({
  title,
  note,
  children,
}) => (
  <section className="space-y-2">
    <h3 className="m-0 text-xs font-bold tracking-wider uppercase text-[var(--hc-text-muted)]">{title}</h3>
    {note && <p className="m-0 text-xs leading-relaxed text-[var(--hc-text-muted)]">{note}</p>}
    {children}
  </section>
);

const Segmented: React.FC<{
  label: string;
  options: Array<{ id: string; label: string; active: boolean; onClick: () => void; domId?: string; icon?: React.ReactNode }>;
}> = ({ label, options }) => (
  <div
    role="group"
    aria-label={label}
    className="grid gap-1 rounded-xl bg-black/5 p-0.5 dark:bg-white/5"
    style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
  >
    {options.map((o) => (
      <button
        key={o.id}
        id={o.domId}
        type="button"
        aria-pressed={o.active}
        onClick={o.onClick}
        className={`flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-bold transition ${focusRing} ${
          o.active
            ? 'bg-slate-900 text-white shadow-sm dark:bg-slate-100 dark:text-slate-900'
            : 'hover:bg-black/5 dark:hover:bg-white/10'
        }`}
      >
        {o.icon}
        <span>{o.label}</span>
      </button>
    ))}
  </div>
);

const ToggleRow: React.FC<{
  id: string;
  label: string;
  icon?: React.ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
}> = ({ id, label, icon, checked, onChange }) => (
  <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm">
    <span className="flex items-center gap-2">
      {icon}
      {label}
    </span>
    <input
      id={id}
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="h-5 w-5 shrink-0 accent-orange-700"
    />
  </label>
);

export const LayerPanel: React.FC<LayerPanelProps> = ({ open, onClose, onCaptureSnapshot }) => {
  const activeMetric = useMapStore((s) => s.activeMetric);
  const setActiveMetric = useMapStore((s) => s.setActiveMetric);
  const mapView = useMapStore((s) => s.mapView);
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
  const showCityOutlines = useMapStore((s) => s.showCityOutlines);
  const setShowCityOutlines = useMapStore((s) => s.setShowCityOutlines);
  const uhiEnabled = useMapStore((s) => s.uhiEnabled);
  const setUhiEnabled = useMapStore((s) => s.setUhiEnabled);
  const exposureMode = useMapStore((s) => s.exposureMode);
  const setExposureMode = useMapStore((s) => s.setExposureMode);
  const theme = useMapStore((s) => s.theme);
  const setTheme = useMapStore((s) => s.setTheme);
  const is3D = useMapStore((s) => s.is3D);
  const buildingTransparency = useMapStore((s) => s.buildingTransparency);
  const setBuildingTransparency = useMapStore((s) => s.setBuildingTransparency);
  const transparencyLabel =
    buildingTransparency > 0 ? `${Math.round(buildingTransparency * 100)}%` : COPY.options.solid;
  const set3D = useMapStore((s) => s.set3D);
  const terrainEnabled = useMapStore((s) => s.terrainEnabled);
  const setTerrainEnabled = useMapStore((s) => s.setTerrainEnabled);
  const compareCount = useMapStore((s) => s.compareLocations.length);
  const isCompareOpen = useMapStore((s) => s.isCompareOpen);
  const setCompareOpen = useMapStore((s) => s.setCompareOpen);
  const setAboutOpen = useMapStore((s) => s.setAboutOpen);
  const showToast = useMapStore((s) => s.showToast);

  const panelRef = useRef<HTMLDivElement>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Move keyboard focus into the panel when it opens
  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    // ...and back to the button that opened it when it closes
    return () => {
      if (document.activeElement === document.body || !document.activeElement) {
        document.getElementById('hc-options-btn')?.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  const handleShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      showToast('info', 'Link to this map copied');
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      showToast('info', 'The link is in your browser address bar');
    }
  };

  const actionBtn = `flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-sm font-semibold transition hover:bg-black/5 dark:hover:bg-white/10 ${focusRing}`;

  return (
    <>
      {/* Dimmed backdrop on phones only */}
      <div
        className="fixed inset-0 z-40 bg-black/40 md:hidden"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        id="hc-options-panel"
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-label={COPY.options.title}
        className="hc-panel-elevated hc-scrollbar fixed inset-x-0 bottom-0 z-50 max-h-[78vh] overflow-y-auto rounded-t-2xl p-4 outline-none md:inset-x-auto md:top-[112px] md:bottom-auto md:left-2.5 md:max-h-[calc(100vh-240px)] md:w-[320px] md:rounded-2xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display m-0 flex items-center gap-2 text-base font-bold">
            <SlidersHorizontal className="h-4 w-4 text-orange-700 dark:text-orange-400" aria-hidden="true" />
            {COPY.options.title}
          </h2>
          <button
            id="hc-options-close"
            type="button"
            onClick={onClose}
            aria-label={COPY.options.done}
            className={`flex h-11 min-w-11 items-center justify-center gap-1 rounded-xl px-3 text-sm font-bold hover:bg-black/5 dark:hover:bg-white/10 ${focusRing}`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>{COPY.options.done}</span>
          </button>
        </div>

        <div className="space-y-5">
          <Section title={COPY.options.sectionMap}>
            <ToggleRow
              id="hc-outlines-toggle"
              label={COPY.options.outlines}
              icon={<Building2 className="h-4 w-4 opacity-80" aria-hidden="true" />}
              checked={showCityOutlines}
              onChange={setShowCityOutlines}
            />
            <ToggleRow
              id="hc-nature-toggle"
              label={COPY.options.nature}
              icon={<TreeDeciduous className="h-4 w-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />}
              checked={showNaturalFeatures}
              onChange={setShowNaturalFeatures}
            />
            <div className="grid grid-cols-2 gap-1.5">
              <button
                id="hc-3d-btn"
                type="button"
                aria-pressed={is3D}
                onClick={() => set3D(!is3D)}
                className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[var(--hc-border-strong)] text-sm font-bold ${focusRing} ${
                  is3D ? 'bg-orange-600/15 ring-2 ring-orange-700/70 dark:ring-orange-400/80' : ''
                }`}
              >
                <Box className="h-4 w-4" aria-hidden="true" />
                {COPY.options.threeD}
              </button>
              <button
                id="hc-terrain-btn"
                type="button"
                aria-pressed={terrainEnabled}
                onClick={() => {
                  const next = !terrainEnabled;
                  setTerrainEnabled(next);
                  if (next && !is3D) set3D(true);
                }}
                className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[var(--hc-border-strong)] text-sm font-bold ${focusRing} ${
                  terrainEnabled ? 'bg-orange-600/15 ring-2 ring-orange-700/70 dark:ring-orange-400/80' : ''
                }`}
              >
                <Mountain className="h-4 w-4" aria-hidden="true" />
                {COPY.options.terrain}
              </button>
            </div>
            {is3D && (
              <div>
                <div className="flex items-center justify-between text-sm">
                  <label htmlFor="hc-building-transparency" className="font-medium">
                    {COPY.options.buildingTransparency}
                  </label>
                  <span className="font-mono-num font-semibold">{transparencyLabel}</span>
                </div>
                <input
                  id="hc-building-transparency"
                  type="range"
                  min={0}
                  max={0.8}
                  step={0.1}
                  value={buildingTransparency}
                  aria-valuetext={transparencyLabel}
                  onChange={(e) => setBuildingTransparency(Number(e.target.value))}
                  className="hc-slider block h-8 w-full"
                />
              </div>
            )}
            <p id="hc-3d-trees-hint" className="m-0 pb-1.5 text-xs leading-snug text-[var(--hc-text-muted)]">
              {COPY.options.solidTreesHint}
            </p>
            <div>
              <div className="mb-1 text-xs font-semibold text-[var(--hc-text-muted)]">{COPY.options.basemap}</div>
              <div className="grid grid-cols-2 gap-1.5">
                {MAP_THEME_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={theme === opt.id}
                    onClick={() => setTheme(opt.id)}
                    className={`flex min-h-11 items-center justify-between gap-1 rounded-xl border px-3 text-left text-sm font-semibold ${focusRing} ${
                      theme === opt.id
                        ? 'border-orange-700/60 bg-orange-600/12'
                        : 'border-[var(--hc-border-strong)]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {theme === opt.id && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                  </button>
                ))}
              </div>
            </div>
          </Section>

          <Section title={COPY.options.sectionLook}>
            <Segmented
              label={COPY.options.sectionLook}
              options={[
                {
                  id: 'continuous',
                  domId: 'hc-mode-continuous',
                  label: COPY.options.gradient,
                  active: colorMode === 'continuous',
                  onClick: () => setColorMode('continuous'),
                },
                {
                  id: 'categorical',
                  domId: 'hc-mode-categorical',
                  label: COPY.options.bands,
                  active: colorMode === 'categorical',
                  onClick: () => setColorMode('categorical'),
                },
              ]}
            />
            <div>
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="hc-opacity-slider" className="font-medium">
                  {COPY.options.opacity}
                </label>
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
                className="hc-slider block h-8 w-full"
              />
            </div>
            <ToggleRow id="hc-contours-toggle" label={COPY.options.contours} checked={showContours} onChange={setShowContours} />
            <ToggleRow
              id="hc-hatch-toggle"
              label={COPY.options.hatch}
              checked={showUncertaintyHatch}
              onChange={setShowUncertaintyHatch}
            />
            <ToggleRow
              id="hc-colorblind-toggle"
              label={COPY.options.colorblind}
              icon={<Eye className="h-4 w-4 opacity-80" aria-hidden="true" />}
              checked={colorblindSafe}
              onChange={setColorblindSafe}
            />
          </Section>

          <Section title={COPY.options.sectionHeatModel}>
            <div className="flex min-h-11 items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2">
                <Building2 className="h-4 w-4 opacity-80" aria-hidden="true" />
                {COPY.options.heatIsland}
              </span>
              <button
                id="hc-uhi-toggle"
                type="button"
                role="switch"
                aria-checked={uhiEnabled}
                aria-label={COPY.options.heatIsland}
                onClick={() => setUhiEnabled(!uhiEnabled)}
                className={`min-h-11 min-w-16 rounded-xl px-3 text-sm font-bold transition ${focusRing} ${
                  uhiEnabled
                    ? 'bg-orange-700 text-white'
                    : 'bg-slate-300 text-slate-900 dark:bg-slate-700 dark:text-slate-100'
                }`}
              >
                {uhiEnabled ? COPY.options.on : COPY.options.off}
              </button>
            </div>
            <Segmented
              label={COPY.options.exposure}
              options={[
                {
                  id: 'sun',
                  domId: 'hc-exposure-sun',
                  label: COPY.options.exposureSun,
                  active: exposureMode === 'sun',
                  onClick: () => setExposureMode('sun'),
                  icon: <Sun className="h-4 w-4 text-amber-600" aria-hidden="true" />,
                },
                {
                  id: 'shade',
                  domId: 'hc-exposure-shade',
                  label: COPY.options.exposureShade,
                  active: exposureMode === 'shade',
                  onClick: () => setExposureMode('shade'),
                  icon: <Umbrella className="h-4 w-4 text-sky-600" aria-hidden="true" />,
                },
              ]}
            />
          </Section>

          <Section title={COPY.options.sectionForecast} note={COPY.options.horizonHint}>
            <ForecastControls />
          </Section>

          <Section title={COPY.options.sectionExpertMeasures} note={COPY.options.sectionExpertNote}>
            <div className="space-y-1">
              {METRIC_ORDER.map((id: MetricId) => {
                const meta = METRIC_METADATA[id];
                const active = mapView === 'feels_like' && activeMetric === id;
                return (
                  <button
                    key={id}
                    id={`hc-layer-${id}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveMetric(id)}
                    className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-left text-sm transition ${focusRing} ${
                      active
                        ? 'bg-orange-600/14 font-bold text-orange-900 ring-1 ring-orange-700/50 dark:text-orange-200'
                        : 'hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <span className="truncate">{meta.name}</span>
                    <span className="font-mono-num ml-2 shrink-0 text-xs opacity-80">{meta.unit}</span>
                  </button>
                );
              })}
            </div>
          </Section>

          <Section title={COPY.options.sectionMore}>
            <div className="space-y-0.5">
              <button
                id="hc-compare-btn"
                type="button"
                onClick={() => setCompareOpen(!isCompareOpen)}
                className={actionBtn}
              >
                <GitCompare className="h-4 w-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                <span className="flex-1 text-left">{COPY.options.compare}</span>
                {compareCount > 0 && (
                  <span className="font-mono-num rounded-full bg-sky-700 px-2 text-xs font-bold text-white">
                    {compareCount}
                  </span>
                )}
              </button>
              <button id="hc-share-btn" type="button" onClick={handleShareLink} className={actionBtn}>
                {copiedLink ? (
                  <Check className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                ) : (
                  <Share2 className="h-4 w-4 opacity-80" aria-hidden="true" />
                )}
                <span className="flex-1 text-left">{COPY.options.share}</span>
              </button>
              <button
                id="hc-export-btn"
                type="button"
                onClick={() => {
                  onClose();
                  onCaptureSnapshot();
                }}
                className={actionBtn}
              >
                <Camera className="h-4 w-4 opacity-80" aria-hidden="true" />
                <span className="flex-1 text-left">{COPY.options.export}</span>
              </button>
              <button
                id="hc-about-btn"
                type="button"
                onClick={() => {
                  onClose();
                  setAboutOpen(true);
                }}
                className={actionBtn}
              >
                <Info className="h-4 w-4 text-orange-700 dark:text-orange-400" aria-hidden="true" />
                <span className="flex-1 text-left">{COPY.options.about}</span>
              </button>
            </div>
          </Section>
        </div>
      </div>
    </>
  );
};
