import { create } from 'zustand';
import type { MapTheme } from '../map/BasemapAdapter';
import type {
  ClimateScenario,
  ColorRenderMode,
  ExposureMode,
  GoingOutAdvice,
  HourlyThermalPoint,
  LivabilityProfile,
  MetricId,
  MicroclimateRayResult,
  ProjectionHorizon,
  TemperatureUnit,
  UHIDecomposition,
  UncertaintyResult,
  UrbanMorphologyCell,
  WindUnit,
} from '../thermal/types';

export interface HoverReadout {
  lngLat: [number, number];
  point: [number, number];
  value: number;
  utciC: number;
  uhiDeltaC: number;
  missProbabilityPct: number;
}

export interface InspectedLocationData {
  id: string;
  name: string;
  lngLat: [number, number];
  elevationM: number;
  isRefining: boolean;
  isExactOpenMeteo: boolean;
  morphology: UrbanMorphologyCell;
  uhi: UHIDecomposition;
  microclimate: MicroclimateRayResult;
  timeline: HourlyThermalPoint[];
  advice: GoingOutAdvice;
  livability: LivabilityProfile;
}

export interface SavedCompareLocation {
  id: string;
  slotLabel: 'A' | 'B' | 'C';
  name: string;
  lngLat: [number, number];
  elevationM: number;
  utciPeakC: number;
  utciMinC: number;
  nightRecoveryMeanC: number;
  uhiDeltaC: number;
  dewPointMeanC: number;
  livability: LivabilityProfile;
  missProbabilityPct: number;
}

export interface ToastNotice {
  id: number;
  kind: 'info' | 'warning' | 'error';
  message: string;
}

interface InitialUrlParams {
  lat: number;
  lng: number;
  zoom: number;
  metric: MetricId;
  hourIndex: number;
  horizon: ProjectionHorizon;
  is3D: boolean;
  uhiEnabled: boolean;
  theme: MapTheme;
}

function parseInitialHash(): Partial<InitialUrlParams> {
  if (typeof window === 'undefined') return {};
  const raw = window.location.hash.replace(/^#/, '');
  if (!raw) return {};
  const sp = new URLSearchParams(raw);
  const out: Partial<InitialUrlParams> = {};

  const lat = Number(sp.get('lat'));
  const lng = Number(sp.get('lng'));
  const z = Number(sp.get('z'));
  if (Number.isFinite(lat) && lat >= -82 && lat <= 82) out.lat = lat;
  if (Number.isFinite(lng) && lng >= -180 && lng <= 180) out.lng = lng;
  if (Number.isFinite(z) && z >= 1 && z <= 20) out.zoom = z;

  const layer = sp.get('layer') as MetricId | null;
  const validMetrics: MetricId[] = [
    'utci',
    'mrt',
    'uhi_delta',
    'air_temp',
    'heat_index',
    'apparent_temp',
    'wet_bulb',
    'wbgt',
    'dew_point',
  ];
  if (layer && validMetrics.includes(layer)) out.metric = layer;

  const h = Number(sp.get('h'));
  if (Number.isFinite(h) && h >= 0) out.hourIndex = Math.floor(h);

  const horizon = sp.get('horizon') as ProjectionHorizon | null;
  if (horizon && ['48h', '7d', '14d', '2035', '2050'].includes(horizon)) {
    out.horizon = horizon;
  }

  if (sp.get('3d') === '1') out.is3D = true;
  if (sp.get('uhi') === '0') out.uhiEnabled = false;

  const theme = sp.get('theme') as MapTheme | null;
  if (theme && ['light', 'detailed', 'dark', 'satellite'].includes(theme)) out.theme = theme;

  return out;
}

const envDefaults = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
const DEFAULT_LAT = Number(envDefaults?.VITE_DEFAULT_LAT ?? 14.5995);
const DEFAULT_LNG = Number(envDefaults?.VITE_DEFAULT_LNG ?? 120.9842);
const DEFAULT_ZOOM = Number(envDefaults?.VITE_DEFAULT_ZOOM ?? 11);

const hashInit = parseInitialHash();

export interface MapStoreState {
  // Camera & viewport
  initialCenter: [number, number];
  initialZoom: number;
  viewportCenter: [number, number];
  viewportZoom: number;
  flyToRequest: { lngLat: [number, number]; zoom?: number; seq: number } | null;

  // Map appearance & 3D
  theme: MapTheme;
  is3D: boolean;
  terrainEnabled: boolean;

  // Layer & rendering
  activeMetric: MetricId;
  colorMode: ColorRenderMode;
  colorblindSafe: boolean;
  opacity: number;
  showContours: boolean;
  showUncertaintyHatch: boolean;
  showNaturalFeatures: boolean;
  uhiEnabled: boolean;
  exposureMode: ExposureMode;

  // Units
  tempUnit: TemperatureUnit;
  windUnit: WindUnit;

  // Time & projection horizon
  horizon: ProjectionHorizon;
  climateScenario: ClimateScenario;
  hourIndex: number;
  hoursCount: number;
  hourlyIsoUtc: string[];
  timestampsUtcMs: number[];
  isPlaying: boolean;
  referenceNowUtcMs: number;

  // Viewport summary uncertainty
  viewportMeanMissPct: number;
  viewportMeanSigmaC: number;
  usedEnsemble: boolean;
  usedCmip6: boolean;
  activeUncertaintySample: UncertaintyResult | null;

  // Data status
  isFetchingWeather: boolean;
  isComputingWorker: boolean;
  /**
   * Where the weather on screen comes from: 'live' (fresh), 'cached' (last good forecast
   * shown because the refresh failed; see weatherFetchedAtMs) or 'unavailable' (nothing
   * real to show, so no overlay is drawn). Never synthetic.
   */
  weatherDataStatus: 'live' | 'cached' | 'unavailable';
  /** When the forecast on screen was fetched (epoch ms), if known */
  weatherFetchedAtMs: number | null;
  lastUpdatedLabel: string;
  toast: ToastNotice | null;

  // Inspection, comparison & about modal
  hoverReadout: HoverReadout | null;
  inspected: InspectedLocationData | null;
  inspectorTab: 'going_out' | 'uhi' | 'livability';
  compareLocations: SavedCompareLocation[];
  isCompareOpen: boolean;
  isAboutOpen: boolean;

  // Actions
  setTheme: (theme: MapTheme) => void;
  set3D: (enabled: boolean) => void;
  setTerrainEnabled: (enabled: boolean) => void;
  setActiveMetric: (metric: MetricId) => void;
  setColorMode: (mode: ColorRenderMode) => void;
  setColorblindSafe: (enabled: boolean) => void;
  setOpacity: (opacity: number) => void;
  setShowContours: (show: boolean) => void;
  setShowUncertaintyHatch: (show: boolean) => void;
  setShowNaturalFeatures: (show: boolean) => void;
  setUhiEnabled: (enabled: boolean) => void;
  setExposureMode: (mode: ExposureMode) => void;
  setTempUnit: (unit: TemperatureUnit) => void;
  setWindUnit: (unit: WindUnit) => void;
  setHorizon: (horizon: ProjectionHorizon) => void;
  setClimateScenario: (scenario: ClimateScenario) => void;
  setHourIndex: (idx: number) => void;
  stepHourIndex: () => void;
  setIsPlaying: (playing: boolean) => void;
  requestFlyTo: (lngLat: [number, number], zoom?: number) => void;
  setViewportInfo: (center: [number, number], zoom: number) => void;
  setTimelineMeta: (meta: {
    hoursCount: number;
    hourlyIsoUtc: string[];
    timestampsUtcMs: number[];
    usedEnsemble: boolean;
    usedCmip6?: boolean;
    viewportMeanMissPct: number;
    viewportMeanSigmaC: number;
  }) => void;
  setStatusFlags: (flags: {
    isFetchingWeather?: boolean;
    isComputingWorker?: boolean;
    weatherDataStatus?: 'live' | 'cached' | 'unavailable';
    weatherFetchedAtMs?: number | null;
    lastUpdatedLabel?: string;
  }) => void;
  showToast: (kind: ToastNotice['kind'], message: string) => void;
  clearToast: () => void;
  setHoverReadout: (hover: HoverReadout | null) => void;
  setInspected: (data: InspectedLocationData | null) => void;
  setInspectorTab: (tab: 'going_out' | 'uhi' | 'livability') => void;
  pinInspectedToCompare: () => void;
  removeCompareLocation: (id: string) => void;
  setCompareOpen: (open: boolean) => void;
  setAboutOpen: (open: boolean) => void;
}

export const useMapStore = create<MapStoreState>((set, get) => ({
  initialCenter: [hashInit.lng ?? DEFAULT_LNG, hashInit.lat ?? DEFAULT_LAT],
  initialZoom: hashInit.zoom ?? DEFAULT_ZOOM,
  viewportCenter: [hashInit.lng ?? DEFAULT_LNG, hashInit.lat ?? DEFAULT_LAT],
  viewportZoom: hashInit.zoom ?? DEFAULT_ZOOM,
  flyToRequest: null,

  theme: hashInit.theme ?? 'light',
  is3D: hashInit.is3D ?? false,
  terrainEnabled: false,

  activeMetric: hashInit.metric ?? 'utci',
  colorMode: 'continuous',
  colorblindSafe: false,
  opacity: 0.68,
  showContours: false,
  showUncertaintyHatch: true,
  showNaturalFeatures: true,
  uhiEnabled: hashInit.uhiEnabled ?? true,
  exposureMode: 'sun',

  tempUnit: 'C',
  windUnit: 'ms',

  horizon: hashInit.horizon ?? '48h',
  climateScenario: 'ssp245',
  hourIndex: hashInit.hourIndex ?? 0,
  hoursCount: 48,
  hourlyIsoUtc: [],
  timestampsUtcMs: [],
  isPlaying: false,
  referenceNowUtcMs: Date.now(),

  viewportMeanMissPct: 11,
  viewportMeanSigmaC: 1.05,
  usedEnsemble: false,
  usedCmip6: false,
  activeUncertaintySample: null,

  isFetchingWeather: false,
  isComputingWorker: false,
  weatherDataStatus: 'live',
  weatherFetchedAtMs: null,
  lastUpdatedLabel: '',
  toast: null,

  hoverReadout: null,
  inspected: null,
  inspectorTab: 'going_out',
  compareLocations: [],
  isCompareOpen: false,
  isAboutOpen:
    typeof window !== 'undefined' && window.location.hash.replace(/^#/, '') === 'about',

  setTheme: (theme) => set({ theme }),
  set3D: (is3D) => set({ is3D }),
  setTerrainEnabled: (terrainEnabled) => set({ terrainEnabled }),
  setActiveMetric: (activeMetric) => set({ activeMetric }),
  setColorMode: (colorMode) => set({ colorMode }),
  setColorblindSafe: (colorblindSafe) => set({ colorblindSafe }),
  setOpacity: (opacity) => set({ opacity }),
  setShowContours: (showContours) => set({ showContours }),
  setShowUncertaintyHatch: (showUncertaintyHatch) => set({ showUncertaintyHatch }),
  setShowNaturalFeatures: (showNaturalFeatures) => set({ showNaturalFeatures }),
  setUhiEnabled: (uhiEnabled) => set({ uhiEnabled }),
  setExposureMode: (exposureMode) => set({ exposureMode }),
  setTempUnit: (tempUnit) => set({ tempUnit }),
  setWindUnit: (windUnit) => set({ windUnit }),
  setHorizon: (horizon) =>
    set((s) => ({
      horizon,
      isPlaying: false,
      hourIndex: horizon === s.horizon ? s.hourIndex : Math.min(s.hourIndex, horizon === '7d' ? 167 : horizon === '14d' ? 335 : 47),
    })),
  setClimateScenario: (climateScenario) => set({ climateScenario }),
  setHourIndex: (hourIndex) =>
    set((s) => ({
      hourIndex: Math.max(0, Math.min(Math.max(0, s.hoursCount - 1), hourIndex)),
    })),
  stepHourIndex: () =>
    set((s) => ({
      hourIndex: s.hoursCount > 0 ? (s.hourIndex + 1) % s.hoursCount : 0,
    })),
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  requestFlyTo: (lngLat, zoom) =>
    set((s) => ({
      flyToRequest: { lngLat, zoom, seq: (s.flyToRequest?.seq ?? 0) + 1 },
    })),
  setViewportInfo: (viewportCenter, viewportZoom) => set({ viewportCenter, viewportZoom }),
  setTimelineMeta: (meta) =>
    set((s) => ({
      hoursCount: meta.hoursCount,
      hourlyIsoUtc: meta.hourlyIsoUtc,
      timestampsUtcMs: meta.timestampsUtcMs,
      usedEnsemble: meta.usedEnsemble,
      usedCmip6: meta.usedCmip6 ?? false,
      viewportMeanMissPct: meta.viewportMeanMissPct,
      viewportMeanSigmaC: meta.viewportMeanSigmaC,
      hourIndex: Math.min(s.hourIndex, Math.max(0, meta.hoursCount - 1)),
    })),
  setStatusFlags: (flags) => set((s) => ({ ...s, ...flags })),
  showToast: (kind, message) => set({ toast: { id: Date.now(), kind, message } }),
  clearToast: () => set({ toast: null }),
  setHoverReadout: (hoverReadout) => set({ hoverReadout }),
  setInspected: (inspected) => set({ inspected }),
  setInspectorTab: (inspectorTab) => set({ inspectorTab }),
  setAboutOpen: (isAboutOpen) => set({ isAboutOpen }),

  pinInspectedToCompare: () => {
    const { inspected, compareLocations } = get();
    if (!inspected) return;

    const existing = compareLocations.find(
      (c) =>
        Math.abs(c.lngLat[0] - inspected.lngLat[0]) < 0.002 &&
        Math.abs(c.lngLat[1] - inspected.lngLat[1]) < 0.002
    );
    if (existing) {
      set({ isCompareOpen: true });
      return;
    }

    const slots: Array<'A' | 'B' | 'C'> = ['A', 'B', 'C'];
    const usedSlots = new Set(compareLocations.map((c) => c.slotLabel));
    const freeSlot = slots.find((sl) => !usedSlots.has(sl));

    const utcis = inspected.timeline.map((p) => p.utciC);
    const utciPeakC = utcis.length > 0 ? Math.max(...utcis) : 25;
    const utciMinC = utcis.length > 0 ? Math.min(...utcis) : 18;
    const dewMean =
      inspected.timeline.length > 0
        ? inspected.timeline.reduce((a, b) => a + b.dewPointC, 0) / inspected.timeline.length
        : 16;
    const meanMiss =
      inspected.timeline.length > 0
        ? Math.round(
            inspected.timeline.reduce((a, b) => a + b.uncertainty.missProbabilityPct, 0) /
              inspected.timeline.length
          )
        : 18;

    const nextList = [...compareLocations];
    if (!freeSlot && nextList.length >= 3) {
      nextList.shift();
    }
    const reassignedSlot = freeSlot ?? slots[nextList.length] ?? 'C';
    const entry: SavedCompareLocation = {
      id: inspected.id,
      slotLabel: reassignedSlot,
      name: inspected.name,
      lngLat: inspected.lngLat,
      elevationM: inspected.elevationM,
      utciPeakC,
      utciMinC,
      nightRecoveryMeanC: inspected.livability.nightRecoveryMeanC,
      uhiDeltaC: inspected.uhi.totalAirDeltaC,
      dewPointMeanC: dewMean,
      livability: inspected.livability,
      missProbabilityPct: meanMiss,
    };
    nextList.push(entry);
    // Keep canonical slot letters A, B, C
    const normalized = nextList.map((item, i) => ({
      ...item,
      slotLabel: slots[i] ?? 'C',
    }));
    set({
      compareLocations: normalized,
      isCompareOpen: normalized.length >= 2,
      toast: {
        id: Date.now(),
        kind: 'info',
        message: `Pinned "${inspected.name}" as Slot ${normalized[normalized.length - 1]!.slotLabel} for relocation comparison`,
      },
    });
  },

  removeCompareLocation: (id) =>
    set((s) => {
      const slots: Array<'A' | 'B' | 'C'> = ['A', 'B', 'C'];
      const filtered = s.compareLocations
        .filter((c) => c.id !== id)
        .map((c, i) => ({ ...c, slotLabel: slots[i] ?? 'C' }));
      return {
        compareLocations: filtered,
        isCompareOpen: filtered.length > 0 ? s.isCompareOpen : false,
      };
    }),

  setCompareOpen: (isCompareOpen) => set({ isCompareOpen }),
}));
