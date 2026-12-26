import { useEffect, useRef } from 'react';
import {
  buildGlobalBackdropGrid,
  buildSnappedGrid,
  forecastDaysForHorizon,
  isViewportInsideGridCore,
  type SnappedGridSpec,
} from '../data/gridSnap';
import {
  findCityName,
  loadMetroManila, loadTrees,
  touchesMetroManila,
  type MetroManilaData,
} from '../data/metroManila';
import { openMeteoProvider, RateLimitError } from '../data/openMeteoProvider';
import { loadStationReport } from '../data/stationReport';
import type {
  BasemapAdapter,
  MapPin,
  ThermalGridOverlayInput,
  ViewportBounds,
} from '../map/BasemapAdapter';
import { formatFeels, formatTemp } from '../utils/format';
import { HEAT_INDEX_LINK_NAME, useMapStore, type HoverReadout, type InspectedLocationData } from '../store/useMapStore';
import { FineFrameLoader } from './fineFrameLoader';
import { METRIC_METADATA } from '../thermal/constants';
import { blendedMorphologyAt, explainFinePoint, sampleFine, typicalLandCell, utciByHour } from '../thermal/fine';
import type { HourHeat } from '../thermal/activities';
import type { FineFrame } from '../thermal/fineTypes';
import { computeAuxiliaryIndices } from '../thermal/indices';
import { rhAtConstantVaporPressure } from '../thermal/psychrometrics';
import {
  generateIsolineContours,
  interpolateBilinearMercator,
} from '../thermal/interpolate';
import { computeBuildingShadowAndSVF, projectBuildingShadowsGeoJSON } from '../thermal/microclimate';
import { computeSolarMRT } from '../thermal/mrt';
import { getSolarPosition } from '../thermal/solar';
import type { HourlyThermalPoint, MetricId, ProjectionHorizon } from '../thermal/types';
import { computeUrbanHeatIsland } from '../thermal/uhi';
import { computeForecastUncertainty } from '../thermal/uncertainty';
import { computeUTCI } from '../thermal/utci';
import { versusUsual, type VersusUsual } from '../thermal/usual';
import { runThermalGridComputation } from '../thermal/worker';
import type {
  ComputedThermalGrid,
  EnsembleSpreadGridPayload,
  RawWeatherGridPayload,
  ThermalComputeRequest,
  ThermalWorkerResponse,
} from '../thermal/workerTypes';

const VIEWPORT_DEBOUNCE_MS = 450;
/** Below this zoom the metro is a dot, so its ~100 m detail is not loaded */
const METRO_DETAIL_MIN_ZOOM = 8;

function getContourLevelsForMetric(metricId: MetricId): number[] {
  switch (metricId) {
    case 'utci':
      return [-27, -13, 0, 9, 26, 32, 38, 46];
    case 'heat_index':
      return [27, 33, 42, 52];
    case 'uhi_delta':
      return [0, 1, 2, 3, 4];
    case 'mrt':
      return [0, 15, 30, 45, 60];
    case 'wet_bulb':
    case 'wbgt':
      return [15, 22, 26, 29, 32];
    default:
      return [-10, 0, 10, 20, 25, 30, 35, 40];
  }
}

function formatClock(epochMs: number): string {
  return new Date(epochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

interface MapPoint {
  lngLat: [number, number];
  point: [number, number];
}

function withinBounds(p: [number, number], b: [number, number, number, number]): boolean {
  return p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
}

export function useThermalController(
  adapterRef: React.RefObject<BasemapAdapter | null>,
  isReady: boolean,
  mountVersion = 0
) {
  const workerRef = useRef<Worker | null>(null);
  const pendingWorkerReqRef = useRef<ThermalComputeRequest | null>(null);
  const lastPointerInfoRef = useRef<{ lngLat: [number, number]; point: [number, number] } | null>(null);
  const hoverRafRef = useRef<number | null>(null);
  const pendingHoverInfoRef = useRef<{ lngLat: [number, number]; point: [number, number] } | null>(null);

  const jobCounterRef = useRef(0);
  const globalJobCounterRef = useRef(1_000_000);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const globalAbortRef = useRef<AbortController | null>(null);
  const pointAbortRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const lastGridSpecRef = useRef<SnappedGridSpec | null>(null);
  const lastFetchedHorizonRef = useRef<ProjectionHorizon | null>(null);
  const lastGlobalHorizonRef = useRef<ProjectionHorizon | null>(null);
  const lastWeatherRef = useRef<RawWeatherGridPayload | null>(null);
  /** When lastWeatherRef's forecast was fetched (epoch ms) */
  const lastWeatherFetchedAtRef = useRef<number | null>(null);
  const lastGlobalWeatherRef = useRef<RawWeatherGridPayload | null>(null);
  const lastEnsembleRef = useRef<EnsembleSpreadGridPayload | null>(null);
  const computedGridRef = useRef<ComputedThermalGrid | null>(null);
  const globalGridRef = useRef<ComputedThermalGrid | null>(null);
  /** Weather the open card was built from */
  const inspectedWeatherRef = useRef<RawWeatherGridPayload | null>(null);
  const lastShadowSignatureRef = useRef<string>('');
  const metroDataRef = useRef<MetroManilaData | null>(null);
  const fineLoaderRef = useRef<FineFrameLoader | null>(null);
  fineLoaderRef.current ??= new FineFrameLoader(
    () => workerRef.current,
    () => {
      pushFineOverlay();
      refreshReadouts();
    }
  );

  // Subscribe to store slices
  const theme = useMapStore((s) => s.theme);
  const is3D = useMapStore((s) => s.is3D);
  const terrainEnabled = useMapStore((s) => s.terrainEnabled);
  const activeMetric = useMapStore((s) => s.activeMetric);
  const colorMode = useMapStore((s) => s.colorMode);
  const colorblindSafe = useMapStore((s) => s.colorblindSafe);
  const opacity = useMapStore((s) => s.opacity);
  const buildingTransparency = useMapStore((s) => s.buildingTransparency);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const showContours = useMapStore((s) => s.showContours);
  const showUncertaintyHatch = useMapStore((s) => s.showUncertaintyHatch);
  const showNaturalFeatures = useMapStore((s) => s.showNaturalFeatures);
  const uhiEnabled = useMapStore((s) => s.uhiEnabled);
  const exposureMode = useMapStore((s) => s.exposureMode);
  const mapView = useMapStore((s) => s.mapView);
  const showCityOutlines = useMapStore((s) => s.showCityOutlines);
  const fineStatus = useMapStore((s) => s.fineStatus);
  const horizon = useMapStore((s) => s.horizon);
  const hourIndex = useMapStore((s) => s.hourIndex);
  const isPlaying = useMapStore((s) => s.isPlaying);
  const viewportCenter = useMapStore((s) => s.viewportCenter);
  const viewportZoom = useMapStore((s) => s.viewportZoom);
  const timestampsUtcMs = useMapStore((s) => s.timestampsUtcMs);
  const flyToRequest = useMapStore((s) => s.flyToRequest);
  const pinRequest = useMapStore((s) => s.pinRequest);
  const greenSpaces = useMapStore((s) => s.greenSpaces);
  const treeCanopies = useMapStore((s) => s.treeCanopies);
  const inspected = useMapStore((s) => s.inspected);
  const activityId = useMapStore((s) => s.activityId);
  const calendarOpen = useMapStore((s) => s.calendarOpen);
  const compareLocations = useMapStore((s) => s.compareLocations);

  /** Value of a metric and UTCI for both exposures at a point of a regional grid; null outside it. */
  function sampleFromGrid(grid: ComputedThermalGrid, lng: number, lat: number, hourIdx: number, metric: MetricId) {
    const h = Math.min(hourIdx, Math.max(0, grid.hoursCount - 1));
    const cellCount = grid.width * grid.height;
    const at = (field: Float32Array) =>
      interpolateBilinearMercator(
        field.subarray(h * cellCount, (h + 1) * cellCount),
        grid.width,
        grid.height,
        grid.bounds,
        lng,
        lat
      );
    const value = at(grid.metrics[metric]);
    return value === null ? null : { value, utciC: at(grid.metrics.utci) ?? NaN, otherUtciC: at(grid.otherUtciC) ?? NaN };
  }

  /** The forecast for one place: on closer points in Metro Manila (see correctedMetroWeather). */
  function weatherFor(lngLat: [number, number]): RawWeatherGridPayload | null {
    const weather = lastWeatherRef.current;
    return weather?.metro && withinBounds(lngLat, weather.metro.bounds) ? weather.metro : weather;
  }

  /** How this place at the hour on screen compares with the season, in Metro Manila only. */
  function versusUsualAt(lngLat: [number, number]): VersusUsual | null {
    const metro = lastWeatherRef.current?.metro;
    const { hourIndex, referenceNowUtcMs } = useMapStore.getState();
    if (!metro || !withinBounds(lngLat, metro.bounds)) return null;
    const h = Math.max(0, Math.min(metro.timestampsUtcMs.length - 1, hourIndex));
    return versusUsual(metro, h, lngLat[0], lngLat[1], referenceNowUtcMs);
  }

  /** What the map shows at a point, exactly as coloured there; null where there is no data. */
  function readMapAt(info: MapPoint): HoverReadout | null {
    const s = useMapStore.getState();
    let lng = info.lngLat[0];
    while (lng < -180) lng += 360;
    while (lng > 180) lng -= 360;
    const lat = info.lngLat[1];

    if (s.mapView === 'surface_heat') {
      const heat = s.fineStatus === 'ready' ? metroDataRef.current?.surfaceHeat : null;
      const value = heat ? sampleFine(heat, heat.rankPct, lng, lat) : null;
      return value === null
        ? null
        : { lngLat: [lng, lat], point: info.point, value, shadeC: NaN, sunC: NaN, versusUsual: null };
    }

    // Prefer high-resolution regional grid; seamlessly fall back to global backdrop outside bounds
    const hit = [computedGridRef.current, globalGridRef.current]
      .map((grid) => grid && sampleFromGrid(grid, lng, lat, s.hourIndex, s.activeMetric))
      .find((r) => r);
    if (!hit) return null;

    const frame = visibleFineFrame();
    const fineVal = frame ? sampleFine(frame, frame.values, lng, lat) : null;
    const value = fineVal ?? hit.value;
    const inShade = s.exposureMode === 'shade';
    let [shadeC, sunC] = inShade ? [hit.utciC, hit.otherUtciC] : [hit.otherUtciC, hit.utciC];
    const metro = metroDataRef.current;
    const weather = weatherFor([lng, lat]);
    if (fineVal !== null && metro && weather) {
      const h = Math.min(s.hourIndex, weather.timestampsUtcMs.length - 1);
      const fine = utciByHour(metro.land, weather, lng, lat, s.uhiEnabled, h)?.[0];
      if (fine) ({ shadeC, sunC } = fine);
      // The one the map shows reads exactly as coloured
      if (s.activeMetric === 'utci') {
        if (inShade) shadeC = value;
        else sunC = value;
      }
    }
    return { lngLat: [lng, lat], point: info.point, value, shadeC, sunC, versusUsual: versusUsualAt([lng, lat]) };
  }

  function updateHoverFromPointer(info: MapPoint | null) {
    useMapStore.getState().setHoverReadout(info && readMapAt(info));
  }

  /** After the map data or the hour changed: bring the hover label and the tap readout up to date. */
  function refreshReadouts() {
    if (lastPointerInfoRef.current) updateHoverFromPointer(lastPointerInfoRef.current);
    const { peek, setPeek } = useMapStore.getState();
    if (peek) setPeek({ ...peek, readout: readMapAt(peek) });
    refreshCenter();
  }

  function refreshCenter() {
    const { viewportCenter } = useMapStore.getState();
    useMapStore.setState({ centerReadout: readMapAt({ lngLat: viewportCenter, point: [0, 0] }) });
    refreshBestTime();
  }

  /** Hourly UTCI at a point from the forecast already loaded, as the map colours it. */
  function heatTimelineAt([lng, lat]: [number, number]): HourHeat[] {
    const weather = weatherFor([lng, lat]);
    const metro = metroDataRef.current;
    const { uhiEnabled, exposureMode } = useMapStore.getState();
    const fine = metro && weather ? utciByHour(metro.land, weather, lng, lat, uhiEnabled) : null;
    if (fine) {
      return fine.map((f, h) => ({
        utcMs: weather!.timestampsUtcMs[h]!,
        feelsC: exposureMode === 'shade' ? f.shadeC : f.sunC,
      }));
    }
    for (const grid of [computedGridRef.current, globalGridRef.current]) {
      if (!grid || !withinBounds([lng, lat], grid.bounds)) continue;
      return Array.from({ length: grid.hoursCount }, (_, h) => ({
        utcMs: grid.timestampsUtcMs[h]!,
        feelsC: sampleFromGrid(grid, lng, lat, h, 'utci')?.value ?? NaN,
      }));
    }
    return [];
  }

  /** The place and hours behind the calendar and the "best time" list: the pin, or else the middle of the map. */
  function refreshBestTime() {
    const { activityId, calendarOpen, inspected: pin, viewportCenter } = useMapStore.getState();
    if (!activityId && !calendarOpen) return;
    const metro = metroDataRef.current;
    const named = pin && !/^-?\d/.test(pin.name) ? pin.name : null;
    useMapStore.setState({
      bestTimePlace: pin
        ? { pinned: true, name: named ?? pin.cityName ?? pin.name, lngLat: pin.lngLat, timeline: pin.timeline.map((p) => ({ utcMs: p.utcMs, feelsC: p.utciC })) }
        : {
            pinned: false,
            name: metro ? findCityName(metro.cities, ...viewportCenter) : null,
            lngLat: viewportCenter,
            timeline: heatTimelineAt(viewportCenter),
          },
    });
  }

  // 1. Initialize dedicated Thermal Web Worker with automatic main-thread fallback
  useEffect(() => {
    try {
      const worker = new Worker(new URL('../thermal/worker.ts', import.meta.url), {
        type: 'module',
      });
      workerRef.current = worker;
      worker.onmessage = (ev: MessageEvent<ThermalWorkerResponse>) => {
        const msg = ev.data;
        if (msg.type === 'fine-computed') {
          fineLoaderRef.current?.handleFrame(msg.frame);
          return;
        }
        if (msg.type === 'error') {
          if (fineLoaderRef.current?.handleError(msg.jobId)) {
            useMapStore.setState({ fineStatus: 'error' });
            return;
          }
          useMapStore.getState().setStatusFlags({ isComputingWorker: false });
          return;
        }
        if (msg.type === 'computed') {
          if (msg.result.jobId >= 1_000_000) {
            if (msg.result.jobId === globalJobCounterRef.current) {
              globalGridRef.current = msg.result;
              pushFrameToAdapter(useMapStore.getState().hourIndex);
              refreshReadouts();
            }
          } else if (msg.result.jobId === jobCounterRef.current) {
            pendingWorkerReqRef.current = null;
            applyComputedGrid(msg.result);
          }
        }
      };
      worker.onerror = () => {
        console.warn('[Tarsier] Thermal Web Worker failed — switching to main-thread calculation');
        worker.terminate();
        workerRef.current = null;
        fineLoaderRef.current?.handleWorkerLost();
        const pending = pendingWorkerReqRef.current;
        pendingWorkerReqRef.current = null;
        if (pending && pending.jobId === jobCounterRef.current) {
          const res = runThermalGridComputation(pending);
          applyComputedGrid(res);
        }
      };
      return () => {
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, []);

  // Helper to apply computed detail grid into store & map layers
  function applyComputedGrid(result: ComputedThermalGrid) {
    computedGridRef.current = result;
    const store = useMapStore.getState();

    // Pick initial hour closest to current UTC hour when first loading
    let currentHourIdx = store.hourIndex;
    if (store.hourlyIsoUtc.length === 0 && result.timestampsUtcMs.length > 0) {
      const nowMs = Math.max(Date.now(), store.linkedUtcMs ?? 0);
      let bestIdx = 0;
      let bestDiff = Infinity;
      for (let i = 0; i < result.timestampsUtcMs.length; i++) {
        const diff = Math.abs(result.timestampsUtcMs[i]! - nowMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      currentHourIdx = bestIdx;
      store.setHourIndex(bestIdx);
    }

    const safeIdx = Math.min(currentHourIdx, Math.max(0, result.hoursCount - 1));
    store.setTimelineMeta({
      hoursCount: result.hoursCount,
      hourlyIsoUtc: result.hourlyIsoUtc,
      timestampsUtcMs: Array.from(result.timestampsUtcMs),
      usedEnsemble: result.usedEnsemble,
      viewportMeanMissPct: Math.round(result.hourlyMeanMissPct[safeIdx] ?? 12),
      viewportMeanSigmaC: Number((result.hourlyMeanSigmaC[safeIdx] ?? 1.1).toFixed(2)),
    });
    store.setStatusFlags({
      isComputingWorker: false,
      lastUpdatedLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });

    pushFrameToAdapter(safeIdx);
    refreshReadouts();
    refreshInspected();
  }

  /**
   * Rebuilds the open card when the data under it changed, so it never disagrees with the map.
   * Outside Metro Manila the card has its own exact forecast, which a map move does not change.
   */
  function refreshInspected(landChanged = false) {
    const cur = useMapStore.getState().inspected;
    const weather = lastWeatherRef.current;
    if (!cur) return;
    if (!landChanged) {
      if (!weather || weather === inspectedWeatherRef.current) return;
      const onMap =
        metroDataRef.current &&
        blendedMorphologyAt(metroDataRef.current.land, cur.lngLat[0], cur.lngLat[1]) &&
        withinBounds(cur.lngLat, weather.bounds);
      const wrongRange = !cur.isRefining && cur.timeline.length !== weather.timestampsUtcMs.length;
      if (!onMap && !wrongRange) return;
    } else if (!touchesMetroManila(cur.lngLat[0], cur.lngLat[1], cur.lngLat[0], cur.lngLat[1])) {
      return;
    }
    void inspectCoordinate(cur.lngLat, cur.name);
  }

  /** Drops the regional grid (e.g. no data for this view) and redraws without it. */
  function clearDetailGrid() {
    computedGridRef.current = null;
    lastWeatherRef.current = null;
    lastWeatherFetchedAtRef.current = null;
    lastGridSpecRef.current = null;
    lastEnsembleRef.current = null;
    fineLoaderRef.current?.clear();
    pushFrameToAdapter(useMapStore.getState().hourIndex, false);
  }

  /** Neighbourhood frame matching the metric on screen (an older hour may show briefly). */
  function visibleFineFrame(): FineFrame | null {
    const { fineStatus, activeMetric } = useMapStore.getState();
    // Zoomed out or failed: a frame from earlier would stay behind at the wrong hour
    if (fineStatus !== 'ready') return null;
    const frame = fineLoaderRef.current?.visible() ?? null;
    return frame && frame.metric === activeMetric ? frame : null;
  }

  function pushFineOverlay() {
    const adapter = adapterRef.current;
    if (!adapter) return;
    const state = useMapStore.getState();
    const heat = metroDataRef.current?.surfaceHeat;
    const look = {
      missProbabilityPct: null,
      colorblindSafe: state.colorblindSafe,
      opacity: state.opacity,
      showUncertaintyHatch: state.showUncertaintyHatch,
    };
    let overlay: ThermalGridOverlayInput | null = null;
    if (state.mapView === 'surface_heat') {
      if (heat && state.fineStatus === 'ready') {
        overlay = {
          ...look,
          bounds: heat.bounds,
          width: heat.width,
          height: heat.height,
          values: heat.rankPct,
          flagged: null,
          metricId: 'surface_heat',
          colorMode: 'continuous',
        };
      }
    } else {
      const frame = visibleFineFrame();
      if (frame) {
        overlay = {
          ...look,
          bounds: frame.bounds,
          width: frame.width,
          height: frame.height,
          values: frame.values,
          flagged: frame.flagged,
          metricId: frame.metric,
          colorMode: state.colorMode,
        };
      }
    }
    adapter.setFineOverlay(overlay);
  }

  /** Asks for the neighbourhood frame of the current hour and metric (no network). */
  function requestFineFrame(hourIdx: number) {
    const weather = lastWeatherRef.current;
    const state = useMapStore.getState();
    if (!weather || state.mapView !== 'feels_like' || state.fineStatus !== 'ready') return;
    fineLoaderRef.current?.request({
      weather: weather.metro ?? weather,
      hourIndex: Math.max(0, Math.min(weather.timestampsUtcMs.length - 1, hourIdx)),
      metric: state.activeMetric,
      uhiEnabled: state.uhiEnabled,
      exposureMode: state.exposureMode,
    });
  }

  /** Loads the static neighbourhood files the first time the view reaches Metro Manila. */
  function ensureMetroData(vp: ViewportBounds) {
    const inView =
      vp.zoom >= METRO_DETAIL_MIN_ZOOM && touchesMetroManila(vp.west, vp.south, vp.east, vp.north);
    const store = useMapStore;
    if (!inView) {
      store.setState({ fineStatus: 'outside' });
      return;
    }
    if (metroDataRef.current) {
      store.setState({ fineStatus: 'ready' });
      return;
    }
    if (store.getState().fineStatus === 'loading') return;
    store.setState({ fineStatus: 'loading' });
    loadMetroManila().then(
      (data) => {
        metroDataRef.current = data;
        fineLoaderRef.current?.setLand(data.land);
        store.setState((st) => ({
          surfaceHeatInfo: data.manifest.surfaceHeat,
          greenSpaces: data.greenSpaces,
          // The view may have left Metro Manila while this was loading
          fineStatus: st.fineStatus === 'loading' ? 'ready' : st.fineStatus,
        }));
        refreshInspected(true);
        void loadTrees(data.manifest).then((treeCanopies) => store.setState({ treeCanopies }));
      },
      () => {
        store.setState({ fineStatus: 'error' });
        refreshInspected(true);
      }
    );
  }

  function pushFrameToAdapter(frameHourIdx: number, allowShadowUpdate = true) {
    const adapter = adapterRef.current;
    const detailGrid = computedGridRef.current;
    const globalGrid = globalGridRef.current;
    if (!adapter) return;
    const state = useMapStore.getState();
    requestFineFrame(frameHourIdx);
    pushFineOverlay();
    if (state.mapView === 'surface_heat' || (!detailGrid && !globalGrid)) {
      adapter.setThermalOverlay(null, null);
      adapter.setContours(null, state.theme);
      return;
    }

    const makeOverlay = (g: ComputedThermalGrid) => {
      const cellCount = g.width * g.height;
      const h = Math.max(0, Math.min(g.hoursCount - 1, frameHourIdx));
      const start = h * cellCount;
      const end = start + cellCount;
      return {
        bounds: g.bounds,
        width: g.width,
        height: g.height,
        values: g.metrics[state.activeMetric].subarray(start, end),
        missProbabilityPct: g.missProbabilityPct.subarray(start, end),
        flagged: state.activeMetric === 'utci' ? g.utciFlagged.subarray(start, end) : null,
        metricId: state.activeMetric,
        colorMode: state.colorMode,
        colorblindSafe: state.colorblindSafe,
        opacity: state.opacity,
        showUncertaintyHatch: state.showUncertaintyHatch,
      };
    };

    const detailOverlay = detailGrid ? makeOverlay(detailGrid) : null;
    const globalOverlay = globalGrid ? makeOverlay(globalGrid) : null;
    adapter.setThermalOverlay(detailOverlay, globalOverlay);

    const activeForContours = detailOverlay ?? globalOverlay;
    if (state.showContours && activeForContours) {
      const contours = generateIsolineContours(
        activeForContours.values,
        activeForContours.width,
        activeForContours.height,
        activeForContours.bounds,
        getContourLevelsForMetric(state.activeMetric)
      );
      adapter.setContours(contours, state.theme);
    } else {
      adapter.setContours(null, state.theme);
    }

    const refGrid = detailGrid ?? globalGrid!;
    const safeH = Math.max(0, Math.min(refGrid.hoursCount - 1, frameHourIdx));
    const utcMs = refGrid.timestampsUtcMs[safeH] ?? Date.now();
    const [centerLng, centerLat] = state.viewportCenter;
    const solarPos = getSolarPosition(centerLat, centerLng, utcMs);
    adapter.setSunPosition(solarPos.azimuthDeg, solarPos.altitudeDeg);

    if (!allowShadowUpdate) return;

    const shadowSig = `${state.is3D}:${state.viewportZoom >= 14.5}:${safeH}:${centerLat.toFixed(3)},${centerLng.toFixed(3)}`;
    if (shadowSig !== lastShadowSignatureRef.current && !state.isPlaying) {
      lastShadowSignatureRef.current = shadowSig;
      if (state.is3D && state.viewportZoom >= 14.5) {
        const buildings = adapter.getViewportBuildings(65);
        const shadows = projectBuildingShadowsGeoJSON(buildings, solarPos);
        adapter.setBuildingShadows(shadows);
      } else {
        adapter.setBuildingShadows(null);
      }
    }
  }

  function dispatchGlobalWorkerCompute(globalWeather: RawWeatherGridPayload) {
    const state = useMapStore.getState();
    const jobId = ++globalJobCounterRef.current;
    const req: ThermalComputeRequest = {
      type: 'compute',
      jobId,
      weather: { ...globalWeather, metro: undefined },
      ensemble: null,
      morphology: null,
      options: {
        uhiEnabled: false,
        exposureMode: state.exposureMode,
        horizon: state.horizon,
        referenceNowUtcMs: state.referenceNowUtcMs,
      },
    };
    if (workerRef.current) {
      workerRef.current.postMessage(req);
    } else {
      globalGridRef.current = runThermalGridComputation(req);
      pushFrameToAdapter(state.hourIndex, false);
    }
  }

  function dispatchWorkerCompute(
    weather: RawWeatherGridPayload,
    ensemble: EnsembleSpreadGridPayload | null
  ) {
    const adapter = adapterRef.current;
    const state = useMapStore.getState();
    const morphology =
      adapter && state.viewportZoom >= 11.5
        ? adapter.sampleUrbanMorphologyGrid(weather.bounds, weather.width, weather.height)
        : null;

    const jobId = ++jobCounterRef.current;
    state.setStatusFlags({ isComputingWorker: true });

    const req: ThermalComputeRequest = {
      type: 'compute',
      jobId,
      weather: { ...weather, metro: undefined },
      ensemble,
      morphology,
      options: {
        uhiEnabled: state.uhiEnabled,
        exposureMode: state.exposureMode,
        horizon: state.horizon,
        referenceNowUtcMs: state.referenceNowUtcMs,
      },
    };

    if (workerRef.current) {
      pendingWorkerReqRef.current = req;
      workerRef.current.postMessage(req);
    } else {
      pendingWorkerReqRef.current = null;
      const res = runThermalGridComputation(req);
      applyComputedGrid(res);
    }
  }

  async function ensureGlobalBackdrop(targetHorizon: ProjectionHorizon) {
    if (lastGlobalWeatherRef.current && lastGlobalHorizonRef.current === targetHorizon) {
      dispatchGlobalWorkerCompute(lastGlobalWeatherRef.current);
      return;
    }

    globalAbortRef.current?.abort();
    const ctrl = new AbortController();
    globalAbortRef.current = ctrl;

    const gSpec = buildGlobalBackdropGrid(targetHorizon);
    try {
      const gRes = await openMeteoProvider.fetchWeatherGrid(gSpec, targetHorizon, ctrl.signal);
      if (ctrl.signal.aborted) return;
      lastGlobalWeatherRef.current = gRes.payload;
      lastGlobalHorizonRef.current = targetHorizon;
      dispatchGlobalWorkerCompute(gRes.payload);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      // No live or previously fetched backdrop: draw none rather than an invented field.
      // (The provider already returned the last good backdrop if it had one.)
    }
  }

  async function fetchAndComputeForViewport(vp: ViewportBounds, forceHorizon?: ProjectionHorizon) {
    const state = useMapStore.getState();
    const targetHorizon = forceHorizon ?? state.horizon;
    const gridSpec = buildSnappedGrid(vp, targetHorizon);
    const horizonChanged = lastFetchedHorizonRef.current !== targetHorizon;

    // Ensure seamless global backdrop is always loaded/cached for this horizon
    void ensureGlobalBackdrop(targetHorizon);
    ensureMetroData(vp);

    // World-Locked stability fast path: if viewport is comfortably inside the inner core
    // of the current lattice tier AND horizon is unchanged, do ZERO refetching & ZERO shifts!
    if (
      lastGridSpecRef.current &&
      !horizonChanged &&
      lastWeatherRef.current &&
      lastGridSpecRef.current.zoomBand === gridSpec.zoomBand &&
      lastGridSpecRef.current.snapStepDeg === gridSpec.snapStepDeg &&
      isViewportInsideGridCore(vp, lastGridSpecRef.current)
    ) {
      return;
    }

    if (
      lastGridSpecRef.current?.key === gridSpec.key &&
      !horizonChanged &&
      lastWeatherRef.current
    ) {
      dispatchWorkerCompute(lastWeatherRef.current, lastEnsembleRef.current);
      return;
    }

    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    state.setStatusFlags({ isFetchingWeather: true });

    try {
      const weatherRes = await openMeteoProvider.fetchWeatherGrid(
        gridSpec,
        targetHorizon,
        controller.signal
      );
      if (controller.signal.aborted) return;

      lastGridSpecRef.current = gridSpec;
      lastFetchedHorizonRef.current = targetHorizon;
      lastWeatherRef.current = weatherRes.payload;
      lastWeatherFetchedAtRef.current = weatherRes.staleFetchedAtMs ?? Date.now();
      lastEnsembleRef.current = null;

      if (weatherRes.payload.metro) {
        void loadStationReport().then((r) => useMapStore.setState({ airportReading: r?.latest ?? null }));
      }

      // Immediately render fast deterministic + skill-decay thermal field
      dispatchWorkerCompute(weatherRes.payload, null);
      if (weatherRes.staleFetchedAtMs !== undefined) {
        state.setStatusFlags({
          isFetchingWeather: false,
          weatherDataStatus: 'cached',
          weatherFetchedAtMs: weatherRes.staleFetchedAtMs,
        });
        state.showToast(
          'warning',
          `Open-Meteo unavailable — showing the forecast fetched at ${formatClock(weatherRes.staleFetchedAtMs)}`
        );
      } else {
        state.setStatusFlags({
          isFetchingWeather: false,
          weatherDataStatus: 'live',
          weatherFetchedAtMs: lastWeatherFetchedAtRef.current,
        });
      }

      openMeteoProvider
        .fetchEnsembleSpreadGrid(gridSpec, targetHorizon, controller.signal)
        .then((ensPayload) => {
          if (controller.signal.aborted || !ensPayload) return;
          if (lastWeatherRef.current === weatherRes.payload) {
            lastEnsembleRef.current = ensPayload;
            dispatchWorkerCompute(weatherRes.payload, ensPayload);
          }
        })
        .catch(() => undefined);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      state.setStatusFlags({ isFetchingWeather: false });

      const reason =
        err instanceof RateLimitError ? 'Open-Meteo is rate-limiting requests (429)' : 'Open-Meteo unavailable';

      if (lastWeatherRef.current) {
        const longer = forecastDaysForHorizon(targetHorizon) > forecastDaysForHorizon(lastFetchedHorizonRef.current ?? targetHorizon);
        // Keep the previously fetched (real) grid on screen, disclosed as cached. The next move of the
        // map, or opening the calendar again, asks for the wanted forecast range once more.
        state.setStatusFlags({
          weatherDataStatus: 'cached',
          weatherFetchedAtMs: lastWeatherFetchedAtRef.current,
        });
        state.showToast(
          'warning',
          `${reason} — ${
            longer ? 'more days could not load, so this is' : 'still showing'
          } the earlier forecast${
            lastWeatherFetchedAtRef.current ? ` from ${formatClock(lastWeatherFetchedAtRef.current)}` : ''
          }`
        );
      } else {
        // Nothing real to show for this view: clear the overlay instead of inventing a field
        clearDetailGrid();
        state.setStatusFlags({ weatherDataStatus: 'unavailable', weatherFetchedAtMs: null });
        state.showToast('error', `${reason} — no weather data to show for this view`);
      }
    }
  }

  // 2. Wire BasemapAdapter events once mounted (and re-wire seamlessly if runtime failover swaps adapters)
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!isReady || !adapter) return;

    adapter.setNaturalFeaturesVisible(useMapStore.getState().showNaturalFeatures);

    if (computedGridRef.current || globalGridRef.current) {
      pushFrameToAdapter(useMapStore.getState().hourIndex);
    }

    const initialVp = adapter.getViewportBounds();
    if (initialVp) {
      useMapStore.getState().setViewportInfo(initialVp.center, initialVp.zoom);
      fetchAndComputeForViewport(initialVp);
    }

    const unsubSettled = adapter.onViewportSettled((vp) => {
      useMapStore.getState().setViewportInfo(vp.center, vp.zoom);
      refreshCenter();
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        fetchAndComputeForViewport(vp);
      }, VIEWPORT_DEBOUNCE_MS);
    });

    const unsubStyleReady = adapter.onStyleReady(() => {
      const s = useMapStore.getState();
      adapter.setNaturalFeaturesVisible(s.showNaturalFeatures);
      pushFrameToAdapter(s.hourIndex);
    });

    const unsubMove = adapter.onPointerMove((info) => {
      lastPointerInfoRef.current = info;
      pendingHoverInfoRef.current = info;
      if (hoverRafRef.current === null) {
        hoverRafRef.current = requestAnimationFrame(() => {
          hoverRafRef.current = null;
          updateHoverFromPointer(pendingHoverInfoRef.current);
        });
      }
    });

    // A plain tap only reads the map. A pin is dropped when asked for: "Pin a place", then tap.
    const unsubClick = adapter.onClick((lngLat, point) => {
      const s = useMapStore.getState();
      if (s.isPlacingPin) dropPin(lngLat);
      else s.setPeek({ lngLat, point, readout: readMapAt({ lngLat, point }) });
    });
    const unsubViewChange = adapter.onViewChange(() => {
      if (useMapStore.getState().peek) useMapStore.getState().setPeek(null);
    });

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (hoverRafRef.current !== null) cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = null;
      fetchAbortRef.current?.abort();
      globalAbortRef.current?.abort();
      pointAbortRef.current?.abort();
      unsubSettled();
      unsubStyleReady();
      unsubMove();
      unsubClick();
      unsubViewChange();
    };
  }, [isReady, mountVersion]);

  /** Drops the pin and opens its card. */
  function dropPin(lngLat: [number, number]) {
    useMapStore.getState().setPlacingPin(false);
    void inspectCoordinate(lngLat);
    // On phones the card covers the lower half: keep the pin visible above it
    if (window.innerWidth < 768) adapterRef.current?.keepVisible(lngLat, { top: 0.18, bottom: 0.44 });
  }

  // 3. Point Inspector builder (instant grid preview + single-point exact Open-Meteo refinement)
  async function inspectCoordinate(lngLat: [number, number], customName?: string) {
    const adapter = adapterRef.current;
    const rawWeather = lastWeatherRef.current;
    const state = useMapStore.getState();

    const metro = metroDataRef.current;
    // Same land blend as the map, so the tapped number agrees with the colour under the finger
    const landCell = metro ? blendedMorphologyAt(metro.land, lngLat[0], lngLat[1]) : null;
    const landTypical = metro && landCell ? typicalLandCell(metro.land) : null;
    const cityName = metro ? findCityName(metro.cities, lngLat[0], lngLat[1]) : null;
    const surfaceHeatRank = metro
      ? sampleFine(metro.surfaceHeat, metro.surfaceHeat.rankPct, lngLat[0], lngLat[1])
      : null;
    const morphology = landCell
      ? landCell
      : adapter
      ? adapter.sampleUrbanMorphologyAt(lngLat)
      : {
          buildingDensity: 0.1,
          meanHeightM: 8,
          imperviousFraction: 0.25,
          vegetationFraction: 0.3,
          waterFraction: 0,
          svf: 0.9,
          hasVectorDetail: false,
        };

    const buildings = adapter ? adapter.getNearbyBuildings(lngLat, 160) : [];
    const curHourIdx = Math.min(state.hourIndex, Math.max(0, state.hoursCount - 1));
    const currentUtcMs = state.timestampsUtcMs[curHourIdx] ?? Date.now();
    const solarNow = getSolarPosition(lngLat[1], lngLat[0], currentUtcMs);
    const micro = computeBuildingShadowAndSVF(lngLat[0], lngLat[1], buildings, solarNow);
    const svfCombined = buildings.length > 0 ? micro.svf : morphology.svf;

    const buildTimelineFromArrays = (
      timestamps: Float64Array,
      isoList: string[],
      taArr: Float32Array,
      rhArr: Float32Array,
      v10Arr: Float32Array,
      ghiArr: Float32Array,
      dniArr: Float32Array,
      dhiArr: Float32Array,
      cldArr: Float32Array,
      ensHourly?: Array<import('../thermal/types').EnsembleSpreadSample | null>
    ): HourlyThermalPoint[] => {
      const timeline: HourlyThermalPoint[] = [];

      for (let h = 0; h < timestamps.length; h++) {
        const utcMs = timestamps[h]!;
        const taBase = taArr[h] ?? NaN;
        const rh = rhArr[h] ?? NaN;
        const v10 = v10Arr[h] ?? NaN;
        const ghi = ghiArr[h] ?? 0;
        const dni = dniArr[h] ?? 0;
        const dhi = dhiArr[h] ?? 0;
        const cld = cldArr[h] ?? NaN;

        const solar = getSolarPosition(lngLat[1], lngLat[0], utcMs);
        const utcDate = new Date(utcMs);
        const utcH = utcDate.getUTCHours() + utcDate.getUTCMinutes() / 60;
        const localSolarHour = ((utcH + lngLat[0] / 15) % 24 + 24) % 24;
        const pointRay = computeBuildingShadowAndSVF(lngLat[0], lngLat[1], buildings, solar);
        const pointSvf = buildings.length > 0 ? pointRay.svf : morphology.svf;

        const uhi = computeUrbanHeatIsland({
          morphology: landCell ?? { ...morphology, svf: pointSvf },
          taC: taBase,
          v10Ms: v10,
          cloudCoverPct: cld,
          ghiWm2: ghi,
          solarAltitudeDeg: solar.altitudeDeg,
          localSolarHour,
        });

        // In Metro Manila the forecast already includes the typical cell's warmth (see fine.ts)
        const includedC = landTypical
          ? computeUrbanHeatIsland({
              morphology: landTypical,
              taC: taBase,
              v10Ms: v10,
              cloudCoverPct: cld,
              ghiWm2: ghi,
              solarAltitudeDeg: solar.altitudeDeg,
              localSolarHour,
            }).totalAirDeltaC
          : 0;
        const uhiAir = state.uhiEnabled ? uhi.totalAirDeltaC - includedC : 0;
        const taEff = taBase + uhiAir;
        // Hold vapour pressure constant under UHI warming (RH drops as the air warms)
        const rhEff = rhAtConstantVaporPressure(taBase, rh, taEff);
        // On the neighbourhood map the card uses the map's own openness to the sky, so the two agree
        const svfEff = !state.uhiEnabled ? 1.0 : landCell ? uhi.svfEffective : pointSvf;
        const albedo = state.uhiEnabled ? uhi.groundAlbedo : 0.2;
        const gHeat = state.uhiEnabled ? uhi.groundHeatingCoeff : 0.015;
        const radiation = {
          taC: taEff,
          rhPct: rhEff,
          ghiWm2: ghi,
          dniWm2: dni,
          dhiWm2: dhi,
          cloudCoverPct: cld,
          solarAltitudeDeg: solar.altitudeDeg,
          svf: svfEff,
          groundAlbedo: albedo,
          groundHeatingCoeff: gHeat,
        };
        const tmrtInSun = computeSolarMRT({ ...radiation, fSun: 1 });
        const tmrtShade = computeSolarMRT({ ...radiation, fSun: 0 });

        const utciInSun = computeUTCI(taEff, tmrtInSun, v10, rhEff);
        const utciShade = computeUTCI(taEff, tmrtShade, v10, rhEff);
        const inShade = state.exposureMode === 'shade';
        const tmrt = inShade ? tmrtShade : tmrtInSun;
        const utci = inShade ? utciShade : utciInSun;
        const aux = computeAuxiliaryIndices(taEff, rhEff, tmrt, v10);
        const leadH = Math.max(0, (utcMs - state.referenceNowUtcMs) / 3_600_000);
        const unc = computeForecastUncertainty({
          utciC: utci.utciC,
          leadHours: leadH,
          cloudCoverPct: cld,
          ghiWm2: ghi,
          uhiEnabled: state.uhiEnabled,
          zoom: state.viewportZoom,
          ensembleSpread: ensHourly?.[h] ?? null,
        });

        timeline.push({
          utcMs,
          isoUtc: isoList[h] ?? '',
          taC: taBase,
          taUhiC: taEff,
          rhPct: rhEff,
          v10Ms: v10,
          ghiWm2: ghi,
          dniWm2: dni,
          dhiWm2: dhi,
          cloudCoverPct: cld,
          tmrtC: tmrt,
          utciC: utci.utciC,
          utciSunC: utciInSun.utciC,
          utciShadeC: utciShade.utciC,
          shadedByBuildingM:
            solar.altitudeDeg > 0 && pointRay.inBuildingShadow ? pointRay.castingBuildingHeightM ?? 12 : null,
          heatIndexC: aux.heatIndexC,
          apparentTempC: aux.apparentTempC,
          wetBulbC: aux.wetBulbC,
          wbgtC: aux.wbgtC,
          dewPointC: aux.dewPointC,
          uhiDeltaC: uhi.totalAirDeltaC,
          uhi,
          uncertainty: unc,
        });
      }
      return timeline;
    };

    const pinId = `pin-${lngLat[0].toFixed(4)}-${lngLat[1].toFixed(4)}`;
    const displayName =
      customName ?? `${lngLat[1].toFixed(3)}°, ${lngLat[0].toFixed(3)}°`;

    // Instant interpolated preview from regional grid (or global backdrop if clicked outside regional bounds)
    const insideGrid = Boolean(rawWeather && withinBounds(lngLat, rawWeather.bounds));
    const previewWeather = insideGrid ? weatherFor(lngLat) : lastGlobalWeatherRef.current ?? rawWeather;
    // On the neighbourhood map the card reads the same weather as the colours. A separate forecast
    // for the exact point could put the number in a different level from the map, and costs a request.
    // While the land file is still loading, wait for it: refreshInspected() comes back here.
    const landComing =
      !metro &&
      state.fineStatus === 'loading' &&
      touchesMetroManila(lngLat[0], lngLat[1], lngLat[0], lngLat[1]);
    const matchesMap = Boolean((landCell || landComing) && insideGrid);
    inspectedWeatherRef.current = rawWeather;

    // The reasons are for the hour on screen now, which may have moved since the tap
    const explainNow = () => {
      const h = useMapStore.getState().hourIndex;
      const weather = weatherFor(lngLat);
      return metro && weather
        ? explainFinePoint(
            metro.land,
            weather,
            Math.max(0, Math.min(weather.timestampsUtcMs.length - 1, h)),
            lngLat[0],
            lngLat[1]
          )
        : null;
    };

    if (previewWeather) {
      const hCount = previewWeather.timestampsUtcMs.length;
      const cellCount = previewWeather.width * previewWeather.height;
      const interp = (arr: Float32Array) => {
        const out = new Float32Array(hCount);
        for (let h = 0; h < hCount; h++) {
          const slice = arr.subarray(h * cellCount, (h + 1) * cellCount);
          out[h] =
            interpolateBilinearMercator(
              slice,
              previewWeather.width,
              previewWeather.height,
              previewWeather.bounds,
              lngLat[0],
              lngLat[1]
            ) ?? NaN;
        }
        return out;
      };

      const elev =
        interpolateBilinearMercator(
          previewWeather.elevationsM,
          previewWeather.width,
          previewWeather.height,
          previewWeather.bounds,
          lngLat[0],
          lngLat[1]
        ) ?? 0;

      const timeline = buildTimelineFromArrays(
        previewWeather.timestampsUtcMs,
        previewWeather.hourlyIsoUtc,
        interp(previewWeather.taC),
        interp(previewWeather.rhPct),
        interp(previewWeather.v10Ms),
        interp(previewWeather.ghiWm2),
        interp(previewWeather.dniWm2),
        interp(previewWeather.dhiWm2),
        interp(previewWeather.cloudCoverPct)
      );

      const preview: InspectedLocationData = {
        id: pinId,
        name: displayName,
        lngLat,
        elevationM: Math.round(elev),
        isRefining: !matchesMap,
        isExactOpenMeteo: false,
        morphology: { ...morphology, svf: svfCombined },
        timeline,
        cityName,
        fine: explainNow(),
        versusUsual: versusUsualAt(lngLat),
        surfaceHeatRank,
      };
      useMapStore.getState().setInspected(preview);
    }

    // Precision single-point Open-Meteo + Ensemble refinement
    pointAbortRef.current?.abort();
    if (matchesMap) return;
    const ptController = new AbortController();
    pointAbortRef.current = ptController;
    try {
      const exact = await openMeteoProvider.fetchPointDetail(
        lngLat[1],
        lngLat[0],
        state.horizon,
        ptController.signal
      );
      if (ptController.signal.aborted) return;

      const timeline = buildTimelineFromArrays(
        exact.timestampsUtcMs,
        exact.hourlyIsoUtc,
        exact.taC,
        exact.rhPct,
        exact.v10Ms,
        exact.ghiWm2,
        exact.dniWm2,
        exact.dhiWm2,
        exact.cloudCoverPct,
        exact.ensembleSpreadHourly
      );

      const refined: InspectedLocationData = {
        id: pinId,
        name: displayName,
        lngLat,
        elevationM: Math.round(exact.elevationM),
        isRefining: false,
        isExactOpenMeteo: true,
        morphology: { ...morphology, svf: svfCombined },
        timeline,
        cityName,
        fine: explainNow(),
        versusUsual: versusUsualAt(lngLat),
        surfaceHeatRank,
      };
      useMapStore.getState().setInspected(refined);
    } catch {
      if (ptController.signal.aborted) return;
      // Keep the preview interpolated from real grid data if there is one; never synthesize
      const cur = useMapStore.getState().inspected;
      if (cur && cur.id === pinId) {
        useMapStore.getState().setInspected({ ...cur, isRefining: false });
      } else {
        useMapStore
          .getState()
          .showToast('error', 'Open-Meteo unavailable — no forecast for this point');
      }
    }
  }

  // 4. Reactive effects (zero extra weather fetches on metric/mode/opacity/hour/theme switches)
  useEffect(() => {
    adapterRef.current?.setStyle(theme);
    document.documentElement.dataset.theme =
      theme === 'dark' || theme === 'satellite' ? 'dark' : 'light';
  }, [theme]);

  useEffect(() => {
    if (!isReady) return;
    adapterRef.current?.set3DMode(is3D);
    pushFrameToAdapter(hourIndex);
  }, [isReady, is3D]);

  useEffect(() => {
    if (!isReady) return;
    adapterRef.current?.setBuildingTransparency(buildingTransparency);
  }, [isReady, mountVersion, buildingTransparency]);

  useEffect(() => {
    if (!isReady) return;
    adapterRef.current?.setTerrainEnabled(terrainEnabled);
  }, [isReady, terrainEnabled]);

  useEffect(() => {
    if (!isReady) return;
    adapterRef.current?.setNaturalFeaturesVisible(showNaturalFeatures);
  }, [isReady, showNaturalFeatures]);

  useEffect(() => {
    if (flyToRequest) {
      adapterRef.current?.flyTo(flyToRequest.lngLat, flyToRequest.zoom);
    }
  }, [flyToRequest]);

  useEffect(() => {
    if (pinRequest) dropPin(pinRequest.lngLat);
  }, [pinRequest]);

  // GPU-only frame update (< 1 ms, zero network calls)
  useEffect(() => {
    const grid = computedGridRef.current;
    if (grid) {
      const safeIdx = Math.min(hourIndex, Math.max(0, grid.hoursCount - 1));
      useMapStore.setState({
        viewportMeanMissPct: Math.round(grid.hourlyMeanMissPct[safeIdx] ?? 12),
        viewportMeanSigmaC: Number((grid.hourlyMeanSigmaC[safeIdx] ?? 1.1).toFixed(2)),
      });
    }
    pushFrameToAdapter(hourIndex);
    refreshReadouts();
  }, [activeMetric, mapView, fineStatus, colorMode, colorblindSafe, opacity, showContours, showUncertaintyHatch, hourIndex]);

  // City outlines (re-applied after a style switch or adapter failover by the adapter's own replay)
  useEffect(() => {
    if (!isReady) return;
    const cities = metroDataRef.current?.cities ?? null;
    adapterRef.current?.setCityBoundaries(showCityOutlines ? cities : null, theme);
  }, [isReady, mountVersion, showCityOutlines, theme, fineStatus]);

  // Named green spaces (the adapter re-applies them after a style switch)
  useEffect(() => {
    if (!isReady) return;
    adapterRef.current?.setGreenSpaces(greenSpaces);
  }, [isReady, mountVersion, greenSpaces]);

  useEffect(() => {
    if (!isReady) return;
    adapterRef.current?.setTreeCanopies(treeCanopies);
  }, [isReady, mountVersion, treeCanopies]);

  // The list of best hours follows the activity and the pin
  useEffect(() => {
    refreshBestTime();
  }, [activityId, calendarOpen, inspected]);

  // Keep "why is it hotter here" and "than usual" in step with the selected hour
  useEffect(() => {
    const metro = metroDataRef.current;
    const cur = useMapStore.getState().inspected;
    const weather = cur && weatherFor(cur.lngLat);
    if (!cur || !weather || !weather.timestampsUtcMs.length) return;
    const h = Math.max(0, Math.min(weather.timestampsUtcMs.length - 1, hourIndex));
    const fine = cur.fine && metro ? explainFinePoint(metro.land, weather, h, cur.lngLat[0], cur.lngLat[1]) : cur.fine;
    useMapStore.getState().setInspected({ ...cur, fine, versusUsual: versusUsualAt(cur.lngLat) });
  }, [hourIndex]);

  // Re-run Web Worker locally when UHI or exposure changes (no API fetch)
  useEffect(() => {
    if (lastWeatherRef.current) {
      dispatchWorkerCompute(lastWeatherRef.current, lastEnsembleRef.current);
      if (inspected) {
        inspectCoordinate(inspected.lngLat, inspected.name);
      }
    }
    if (lastGlobalWeatherRef.current) {
      dispatchGlobalWorkerCompute(lastGlobalWeatherRef.current);
    }
  }, [uhiEnabled, exposureMode]);

  // Fetch / recompute when horizon changes
  useEffect(() => {
    const vp = adapterRef.current?.getViewportBounds();
    if (vp) {
      fetchAndComputeForViewport(vp, horizon);
      if (inspected) {
        inspectCoordinate(inspected.lngLat, inspected.name);
      }
    }
  }, [horizon]);

  // Opening the calendar again after its longer forecast was refused asks for it once more
  useEffect(() => {
    if (!calendarOpen || useMapStore.getState().isFetchingWeather) return;
    if (!lastWeatherRef.current || lastFetchedHorizonRef.current === horizon) return;
    const vp = adapterRef.current?.getViewportBounds();
    if (vp) fetchAndComputeForViewport(vp, horizon);
  }, [calendarOpen]);

  // 30+ fps / smooth timeline playback timer
  useEffect(() => {
    if (!isPlaying) return;
    const intervalMs = horizon === '48h' ? 240 : 170;
    const timer = setInterval(() => {
      useMapStore.getState().stepHourIndex();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isPlaying, horizon]);

  // Keep map pins synced (primary inspected + compare pins A/B/C)
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!adapter) return;
    const pins: MapPin[] = [];
    for (const c of compareLocations) {
      pins.push({
        id: `cmp-${c.id}`,
        lngLat: c.lngLat,
        kind: 'compare',
        label: c.slotLabel,
      });
    }
    if (inspected) {
      const meta = METRIC_METADATA[activeMetric];
      const pt = inspected.timeline[Math.min(hourIndex, Math.max(0, inspected.timeline.length - 1))];
      const val = pt
        ? activeMetric === 'utci'
          ? pt.utciC
          : activeMetric === 'mrt'
          ? pt.tmrtC
          : activeMetric === 'uhi_delta'
          ? pt.uhiDeltaC
          : activeMetric === 'air_temp'
          ? pt.taUhiC
          : activeMetric === 'heat_index'
          ? pt.heatIndexC
          : activeMetric === 'apparent_temp'
          ? pt.apparentTempC
          : activeMetric === 'wet_bulb'
          ? pt.wetBulbC
          : activeMetric === 'wbgt'
          ? pt.wbgtC
          : pt.dewPointC
        : 0;
      const rank = inspected.surfaceHeatRank;
      const label =
        mapView === 'surface_heat'
          ? rank === null
            ? 'No reading'
            : `Hotter than ${Math.round(rank)}%`
          : activeMetric === 'utci'
          ? `Feels like ${formatFeels('utci', val, tempUnit)}`
          : activeMetric === 'heat_index'
          ? `${meta.shortName} ${formatFeels('heat_index', val, tempUnit)}`
          : `${meta.shortName} ${formatTemp(val, tempUnit, 1, Boolean(meta.isDelta))}`;
      pins.push({
        id: 'primary-pin',
        lngLat: inspected.lngLat,
        kind: 'primary',
        label,
      });
    }
    adapter.setPins(pins);
  }, [inspected, compareLocations, activeMetric, mapView, tempUnit, hourIndex, mountVersion]);

  // Keep URL hash cleanly synced
  useEffect(() => {
    if (isPlaying) return;
    const state = useMapStore.getState();
    const utcMs = state.timestampsUtcMs[hourIndex];
    const params = new URLSearchParams({
      lat: state.viewportCenter[1].toFixed(4),
      lng: state.viewportCenter[0].toFixed(4),
      z: state.viewportZoom.toFixed(1),
      layer: activeMetric === 'heat_index' ? HEAT_INDEX_LINK_NAME : activeMetric,
      view: mapView === 'surface_heat' ? 'surface' : 'feels',
      ...(utcMs ? { t: new Date(utcMs).toISOString().slice(0, 13) } : {}),
      horizon,
      '3d': is3D ? '1' : '0',
      uhi: uhiEnabled ? '1' : '0',
      ...(exposureMode === 'sun' ? { sun: '1' } : {}),
      theme,
    });
    window.history.replaceState(null, '', `#${params.toString()}`);
  }, [activeMetric, mapView, hourIndex, horizon, is3D, uhiEnabled, exposureMode, theme, viewportCenter, viewportZoom, isPlaying, timestampsUtcMs]);

  return { inspectCoordinate };
}
