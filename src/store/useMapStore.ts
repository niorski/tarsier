import { create } from 'zustand';
import type { SurfaceHeatInfo } from '../data/metroManila';
import type { GreenSpaceCollection, TreeCanopies, MapTheme } from '../map/BasemapAdapter';
import type { HourHeat } from '../thermal/activities';
import type { AirportReading } from '../data/stationReport';
import type { FinePointSummary } from '../thermal/fineTypes';
import type { VersusUsual } from '../thermal/usual';
import type {
  ColorRenderMode,
  ExposureMode,
  HourlyThermalPoint,
  MetricId,
  ProjectionHorizon,
  TemperatureUnit,
  UncertaintyResult,
  UrbanMorphologyCell,
  WindUnit,
} from '../thermal/types';

/** 'feels_like' = forecast metrics; 'surface_heat' = the fixed satellite layer. */
export type MapView = 'feels_like' | 'surface_heat';

export interface HoverReadout {
  lngLat: [number, number];
  point: [number, number];
  /** Value of the active metric, or surface heat in the 'surface_heat' view */
  value: number;
  /** UTCI there in the shade and in direct sun, whichever the map shows; NaN in the 'surface_heat' view */
  shadeC: number;
  sunC: number;
  /** How the hour compares with the season; null outside Metro Manila or too many days ahead */
  versusUsual: VersusUsual | null;
}

export interface InspectedLocationData {
  id: string;
  name: string;
  lngLat: [number, number];
  elevationM: number;
  isRefining: boolean;
  isExactOpenMeteo: boolean;
  morphology: UrbanMorphologyCell;
  timeline: HourlyThermalPoint[];
  /** Metro Manila city containing the point, if any */
  cityName: string | null;
  /** Why this spot is hotter or cooler than the metro at the selected hour; null outside Metro Manila */
  fine: FinePointSummary | null;
  /** How the selected hour compares with the season; null outside Metro Manila or too many days ahead */
  versusUsual: VersusUsual | null;
  /** Share of Metro Manila's land with cooler ground (0..100 %), from satellite; null when there is none */
  surfaceHeatRank: number | null;
}

export interface SavedCompareLocation {
  id: string;
  slotLabel: 'A' | 'B' | 'C';
  name: string;
  lngLat: [number, number];
  elevationM: number;
  /** UTCI over the forecast range */
  hottestC: number;
  coolestC: number;
  nightMeanC: number;
  surfaceHeatRank: number | null;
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
  /** Hour a shared link was made for */
  linkedUtcMs: number;
  horizon: ProjectionHorizon;
  is3D: boolean;
  uhiEnabled: boolean;
  theme: MapTheme;
  mapView: MapView;
  exposureMode: ExposureMode;
}

/**
 * Heat index has a name of its own in links. Links from when it was the main layer all say
 * "layer=heat_index", chosen or not, and now open the main layer.
 */
export const HEAT_INDEX_LINK_NAME = 'pagasa';

function parseInitialHash(): Partial<InitialUrlParams> {
  if (typeof window === 'undefined') return {};
  const raw = window.location.hash.replace(/^#/, '');
  // "#about" opens a page and says nothing about the map (without this it reads as latitude 0)
  if (!raw || raw === 'about') return {};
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
    'apparent_temp',
    'wet_bulb',
    'wbgt',
    'dew_point',
  ];
  if (layer && validMetrics.includes(layer)) out.metric = layer;
  if (sp.get('layer') === HEAT_INDEX_LINK_NAME) out.metric = 'heat_index';

  const t = Date.parse(`${sp.get('t') ?? ''}:00:00Z`);
  if (Number.isFinite(t)) out.linkedUtcMs = t;

  const horizon = sp.get('horizon') as ProjectionHorizon | null;
  if (horizon && ['48h', '7d', '14d'].includes(horizon)) {
    out.horizon = horizon;
  }

  if (sp.get('view') === 'surface') out.mapView = 'surface_heat';
  if (sp.get('sun') === '1') out.exposureMode = 'sun';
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
  /** 0 = solid 3D buildings that hide what stands behind them, up to 0.8 */
  buildingTransparency: number;
  terrainEnabled: boolean;

  // Layer & rendering
  mapView: MapView;
  showCityOutlines: boolean;
  /** Metro Manila neighbourhood detail: 'outside' = the view does not touch Metro Manila */
  fineStatus: 'outside' | 'loading' | 'ready' | 'error';
  /** Satellite scene dates for the legend; null until loaded */
  surfaceHeatInfo: SurfaceHeatInfo | null;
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
  hourIndex: number;
  /** Hour asked for by a shared link; ignored once it is in the past */
  linkedUtcMs: number | null;
  hoursCount: number;
  hourlyIsoUtc: string[];
  timestampsUtcMs: number[];
  isPlaying: boolean;
  referenceNowUtcMs: number;

  // Viewport summary uncertainty
  viewportMeanMissPct: number;
  viewportMeanSigmaC: number;
  usedEnsemble: boolean;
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
  /** Newest reading of the airport's weather station, for the key; null when there is none */
  airportReading: AirportReading | null;
  toast: ToastNotice | null;

  // Inspection, comparison & about modal
  hoverReadout: HoverReadout | null;
  /** Activity whose coolest hours are listed; null while that panel is closed */
  activityId: string | null;
  /** The two-week calendar is open */
  calendarOpen: boolean;
  /** Day picked in the calendar or the best-time list (0 = today); null until one is picked */
  planDay: number | null;
  /** Hourly UTCI the calendar and the list are worked out from; `timeline` is empty where there is no forecast */
  bestTimePlace: { pinned: boolean; name: string | null; lngLat: [number, number]; timeline: HourHeat[] } | null;
  /** What the map shows at its centre, for the line in the key */
  centerReadout: HoverReadout | null;
  /** Small readout left by a tap; it is not a pin. `readout` is null where there is no data. */
  peek: { lngLat: [number, number]; point: [number, number]; readout: HoverReadout | null } | null;
  /** The next tap drops the pin */
  isPlacingPin: boolean;
  pinRequest: { lngLat: [number, number]; seq: number } | null;
  inspected: InspectedLocationData | null;
  inspectorTab: 'going_out' | 'uhi';
  compareLocations: SavedCompareLocation[];
  isCompareOpen: boolean;
  greenSpaces: GreenSpaceCollection | null;
  treeCanopies: TreeCanopies | null;
  isAboutOpen: boolean;

  // Actions
  setTheme: (theme: MapTheme) => void;
  set3D: (enabled: boolean) => void;
  setBuildingTransparency: (transparency: number) => void;
  setTerrainEnabled: (enabled: boolean) => void;
  setMapView: (view: MapView) => void;
  setShowCityOutlines: (show: boolean) => void;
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
  setActivityId: (activityId: string | null) => void;
  setCalendarOpen: (open: boolean) => void;
  setPlanDay: (planDay: number | null) => void;
  setHoverReadout: (hover: HoverReadout | null) => void;
  setPeek: (peek: MapStoreState['peek']) => void;
  setPlacingPin: (on: boolean) => void;
  requestPin: (lngLat: [number, number]) => void;
  setInspected: (data: InspectedLocationData | null) => void;
  setInspectorTab: (tab: 'going_out' | 'uhi') => void;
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
  buildingTransparency: 0,
  terrainEnabled: false,

  mapView: hashInit.mapView ?? 'feels_like',
  showCityOutlines: true,
  fineStatus: 'outside',
  surfaceHeatInfo: null,
  activeMetric: hashInit.metric ?? 'utci',
  colorMode: 'continuous',
  colorblindSafe: false,
  opacity: 0.8,
  showContours: false,
  showUncertaintyHatch: true,
  showNaturalFeatures: true,
  uhiEnabled: hashInit.uhiEnabled ?? true,
  exposureMode: hashInit.exposureMode ?? 'shade',

  tempUnit: 'C',
  windUnit: 'ms',

  horizon: hashInit.horizon ?? '48h',
  hourIndex: 0,
  linkedUtcMs: hashInit.linkedUtcMs ?? null,
  hoursCount: 48,
  hourlyIsoUtc: [],
  timestampsUtcMs: [],
  isPlaying: false,
  referenceNowUtcMs: Date.now(),

  viewportMeanMissPct: 11,
  viewportMeanSigmaC: 1.05,
  usedEnsemble: false,
  activeUncertaintySample: null,

  isFetchingWeather: false,
  isComputingWorker: false,
  weatherDataStatus: 'live',
  weatherFetchedAtMs: null,
  lastUpdatedLabel: '',
  airportReading: null,
  toast: null,

  hoverReadout: null,
  activityId: null,
  calendarOpen: false,
  planDay: null,
  bestTimePlace: null,
  centerReadout: null,
  peek: null,
  isPlacingPin: false,
  pinRequest: null,
  inspected: null,
  inspectorTab: 'going_out',
  compareLocations: [],
  isCompareOpen: false,
  greenSpaces: null,
  treeCanopies: null,
  isAboutOpen:
    typeof window !== 'undefined' && window.location.hash.replace(/^#/, '') === 'about',

  setTheme: (theme) => set({ theme }),
  set3D: (is3D) => set({ is3D }),
  setBuildingTransparency: (buildingTransparency) => set({ buildingTransparency }),
  setTerrainEnabled: (terrainEnabled) => set({ terrainEnabled }),
  setMapView: (mapView) => set({ mapView }),
  setShowCityOutlines: (showCityOutlines) => set({ showCityOutlines }),
  setActiveMetric: (activeMetric) => set({ activeMetric, mapView: 'feels_like' }),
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
      viewportMeanMissPct: meta.viewportMeanMissPct,
      viewportMeanSigmaC: meta.viewportMeanSigmaC,
      hourIndex: Math.min(s.hourIndex, Math.max(0, meta.hoursCount - 1)),
    })),
  setStatusFlags: (flags) => set((s) => ({ ...s, ...flags })),
  showToast: (kind, message) => set({ toast: { id: Date.now(), kind, message } }),
  clearToast: () => set({ toast: null }),
  setActivityId: (activityId) =>
    set({ activityId, calendarOpen: false, planDay: null, bestTimePlace: null, peek: null }),
  setCalendarOpen: (calendarOpen) => {
    // The calendar needs the longest forecast; the slider and map then reach every day on it
    if (calendarOpen) get().setHorizon('14d');
    set({ calendarOpen, peek: null });
  },
  setPlanDay: (planDay) => set({ planDay }),
  setHoverReadout: (hoverReadout) => set({ hoverReadout }),
  setPeek: (peek) => set({ peek }),
  setPlacingPin: (isPlacingPin) => set({ isPlacingPin, peek: null }),
  requestPin: (lngLat) => set((s) => ({ pinRequest: { lngLat, seq: (s.pinRequest?.seq ?? 0) + 1 } })),
  setInspected: (inspected) => set({ inspected }),
  setInspectorTab: (inspectorTab) => set({ inspectorTab }),
  setAboutOpen: (isAboutOpen) => {
    // A leftover "#about" (no map state to replace it) would stop the same link working again
    if (!isAboutOpen && typeof window !== 'undefined' && window.location.hash === '#about') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    set({ isAboutOpen });
  },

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

    const byHour = inspected.timeline.filter((p) => Number.isFinite(p.utciC));
    const values = byHour.map((p) => p.utciC);
    const nights = byHour.filter((p) => p.ghiWm2 < 15).map((p) => p.utciC);
    const name = inspected.cityName ? `${inspected.cityName} (${inspected.name})` : inspected.name;

    const nextList = [...compareLocations];
    if (!freeSlot && nextList.length >= 3) {
      nextList.shift();
    }
    const reassignedSlot = freeSlot ?? slots[nextList.length] ?? 'C';
    const entry: SavedCompareLocation = {
      id: inspected.id,
      slotLabel: reassignedSlot,
      name,
      lngLat: inspected.lngLat,
      elevationM: inspected.elevationM,
      hottestC: values.length ? Math.max(...values) : NaN,
      coolestC: values.length ? Math.min(...values) : NaN,
      nightMeanC: nights.length ? nights.reduce((a, b) => a + b, 0) / nights.length : NaN,
      surfaceHeatRank: inspected.surfaceHeatRank,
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
        message: `Saved ${name} to compare`,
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

// "#about" typed or linked while the app is open. The map keeps its own state in the hash, so put
// that back straight away and open the page over it.
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', (e) => {
    if (window.location.hash !== '#about') return;
    const previous = new URL(e.oldURL).hash;
    if (previous && previous !== '#about') window.history.replaceState(null, '', previous);
    useMapStore.getState().setAboutOpen(true);
  });
}
