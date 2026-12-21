import { useEffect, useRef } from 'react';
import {
  buildClimatologyFallbackGrid,
  buildClimatologyFallbackPoint,
} from '../data/climatologyFallback';
import {
  buildGlobalBackdropGrid,
  buildSnappedGrid,
  isViewportInsideGridCore,
  type SnappedGridSpec,
} from '../data/gridSnap';
import { openMeteoProvider, RateLimitError } from '../data/openMeteoProvider';
import type { BasemapAdapter, MapPin, ViewportBounds } from '../map/BasemapAdapter';
import { useMapStore, type InspectedLocationData } from '../store/useMapStore';
import { computeGoingOutAdvice, computeLivabilityProfile } from '../thermal/advisory';
import { METRIC_METADATA } from '../thermal/constants';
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
import { computeForecastUncertainty, projectClimateHorizon } from '../thermal/uncertainty';
import { computeUTCI } from '../thermal/utci';
import { runThermalGridComputation } from '../thermal/worker';
import type {
  ClimateDeltaGridPayload,
  ComputedThermalGrid,
  EnsembleSpreadGridPayload,
  RawWeatherGridPayload,
  ThermalComputeRequest,
  ThermalWorkerResponse,
} from '../thermal/workerTypes';

const VIEWPORT_DEBOUNCE_MS = 450;

function getContourLevelsForMetric(metricId: MetricId): number[] {
  switch (metricId) {
    case 'utci':
      return [-27, -13, 0, 9, 26, 32, 38, 46];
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

function horizonFamilyOf(h: ProjectionHorizon | null): string {
  if (!h) return '';
  if (h === '48h' || h === '2035' || h === '2050') return '48h-family';
  return h;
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
  const lastGlobalHorizonFamilyRef = useRef<string>('');
  const lastWeatherRef = useRef<RawWeatherGridPayload | null>(null);
  const lastGlobalWeatherRef = useRef<RawWeatherGridPayload | null>(null);
  const lastEnsembleRef = useRef<EnsembleSpreadGridPayload | null>(null);
  const lastClimateDeltaRef = useRef<ClimateDeltaGridPayload | null>(null);
  const computedGridRef = useRef<ComputedThermalGrid | null>(null);
  const globalGridRef = useRef<ComputedThermalGrid | null>(null);
  const lastShadowSignatureRef = useRef<string>('');

  // Subscribe to store slices
  const theme = useMapStore((s) => s.theme);
  const is3D = useMapStore((s) => s.is3D);
  const terrainEnabled = useMapStore((s) => s.terrainEnabled);
  const activeMetric = useMapStore((s) => s.activeMetric);
  const colorMode = useMapStore((s) => s.colorMode);
  const colorblindSafe = useMapStore((s) => s.colorblindSafe);
  const opacity = useMapStore((s) => s.opacity);
  const showContours = useMapStore((s) => s.showContours);
  const showUncertaintyHatch = useMapStore((s) => s.showUncertaintyHatch);
  const showNaturalFeatures = useMapStore((s) => s.showNaturalFeatures);
  const uhiEnabled = useMapStore((s) => s.uhiEnabled);
  const exposureMode = useMapStore((s) => s.exposureMode);
  const horizon = useMapStore((s) => s.horizon);
  const climateScenario = useMapStore((s) => s.climateScenario);
  const hourIndex = useMapStore((s) => s.hourIndex);
  const isPlaying = useMapStore((s) => s.isPlaying);
  const flyToRequest = useMapStore((s) => s.flyToRequest);
  const inspected = useMapStore((s) => s.inspected);
  const compareLocations = useMapStore((s) => s.compareLocations);

  function sampleFromGrid(
    grid: ComputedThermalGrid,
    lng: number,
    lat: number,
    hourIdx: number,
    metric: MetricId,
    fallbackMiss: number
  ) {
    const h = Math.min(hourIdx, Math.max(0, grid.hoursCount - 1));
    const cellCount = grid.width * grid.height;
    const start = h * cellCount;
    const end = start + cellCount;

    const val = interpolateBilinearMercator(
      grid.metrics[metric].subarray(start, end),
      grid.width,
      grid.height,
      grid.bounds,
      lng,
      lat
    );
    if (val === null) return null;

    const utciVal =
      interpolateBilinearMercator(
        grid.metrics.utci.subarray(start, end),
        grid.width,
        grid.height,
        grid.bounds,
        lng,
        lat
      ) ?? val;

    const uhiVal =
      interpolateBilinearMercator(
        grid.metrics.uhi_delta.subarray(start, end),
        grid.width,
        grid.height,
        grid.bounds,
        lng,
        lat
      ) ?? 0;

    const missVal =
      interpolateBilinearMercator(
        grid.missProbabilityPct.subarray(start, end),
        grid.width,
        grid.height,
        grid.bounds,
        lng,
        lat
      ) ?? fallbackMiss;

    return { val, utciVal, uhiVal, missVal };
  }

  function updateHoverFromPointer(
    info: { lngLat: [number, number]; point: [number, number] } | null
  ) {
    if (!info) {
      useMapStore.getState().setHoverReadout(null);
      return;
    }

    const s = useMapStore.getState();
    let lng = info.lngLat[0];
    while (lng < -180) lng += 360;
    while (lng > 180) lng -= 360;
    const lat = info.lngLat[1];

    // Prefer high-resolution regional grid; seamlessly fall back to global backdrop outside bounds
    let hit = computedGridRef.current
      ? sampleFromGrid(
          computedGridRef.current,
          lng,
          lat,
          s.hourIndex,
          s.activeMetric,
          s.viewportMeanMissPct
        )
      : null;

    if (!hit && globalGridRef.current) {
      hit = sampleFromGrid(
        globalGridRef.current,
        lng,
        lat,
        s.hourIndex,
        s.activeMetric,
        s.viewportMeanMissPct
      );
    }

    if (!hit) {
      useMapStore.getState().setHoverReadout(null);
      return;
    }

    useMapStore.getState().setHoverReadout({
      lngLat: [lng, lat],
      point: info.point,
      value: hit.val,
      utciC: hit.utciVal,
      uhiDeltaC: hit.uhiVal,
      missProbabilityPct: Math.round(hit.missVal),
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
        if (msg.type === 'error') {
          useMapStore.getState().setStatusFlags({ isComputingWorker: false });
          return;
        }
        if (msg.type === 'computed') {
          if (msg.result.jobId >= 1_000_000) {
            if (msg.result.jobId === globalJobCounterRef.current) {
              globalGridRef.current = msg.result;
              pushFrameToAdapter(useMapStore.getState().hourIndex);
              if (lastPointerInfoRef.current) {
                updateHoverFromPointer(lastPointerInfoRef.current);
              }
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
      const nowMs = Date.now();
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
      usedCmip6: Boolean(result.usedCmip6),
      viewportMeanMissPct: Math.round(result.hourlyMeanMissPct[safeIdx] ?? 12),
      viewportMeanSigmaC: Number((result.hourlyMeanSigmaC[safeIdx] ?? 1.1).toFixed(2)),
    });
    store.setStatusFlags({
      isComputingWorker: false,
      lastUpdatedLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });

    pushFrameToAdapter(safeIdx);
    if (lastPointerInfoRef.current) {
      updateHoverFromPointer(lastPointerInfoRef.current);
    }
  }

  function pushFrameToAdapter(frameHourIdx: number, allowShadowUpdate = true) {
    const adapter = adapterRef.current;
    const detailGrid = computedGridRef.current;
    const globalGrid = globalGridRef.current;
    if (!adapter || (!detailGrid && !globalGrid)) return;

    const state = useMapStore.getState();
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
      weather: globalWeather,
      ensemble: null,
      climateDelta: lastClimateDeltaRef.current,
      morphology: null,
      options: {
        uhiEnabled: false,
        exposureMode: state.exposureMode,
        horizon: state.horizon,
        climateScenario: state.climateScenario,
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
    ensemble: EnsembleSpreadGridPayload | null,
    climateDelta: ClimateDeltaGridPayload | null = lastClimateDeltaRef.current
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
      weather,
      ensemble,
      climateDelta,
      morphology,
      options: {
        uhiEnabled: state.uhiEnabled,
        exposureMode: state.exposureMode,
        horizon: state.horizon,
        climateScenario: state.climateScenario,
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
    const family = horizonFamilyOf(targetHorizon);
    if (lastGlobalWeatherRef.current && lastGlobalHorizonFamilyRef.current === family) {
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
      lastGlobalHorizonFamilyRef.current = family;
      dispatchGlobalWorkerCompute(gRes.payload);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err instanceof RateLimitError || !lastGlobalWeatherRef.current) {
        const fb = buildClimatologyFallbackGrid(gSpec, targetHorizon);
        lastGlobalWeatherRef.current = fb;
        lastGlobalHorizonFamilyRef.current = family;
        dispatchGlobalWorkerCompute(fb);
      }
    }
  }

  async function fetchAndComputeForViewport(vp: ViewportBounds, forceHorizon?: ProjectionHorizon) {
    const state = useMapStore.getState();
    const targetHorizon = forceHorizon ?? state.horizon;
    const gridSpec = buildSnappedGrid(vp, targetHorizon);
    const horizonFamilyChanged =
      horizonFamilyOf(lastFetchedHorizonRef.current) !== horizonFamilyOf(targetHorizon);

    // Ensure seamless global backdrop is always loaded/cached for this horizon family
    void ensureGlobalBackdrop(targetHorizon);

    // World-Locked stability fast path: if viewport is comfortably inside the inner core
    // of the current lattice tier AND horizon family is unchanged, do ZERO refetching & ZERO shifts!
    if (
      lastGridSpecRef.current &&
      !horizonFamilyChanged &&
      lastWeatherRef.current &&
      lastGridSpecRef.current.zoomBand === gridSpec.zoomBand &&
      lastGridSpecRef.current.snapStepDeg === gridSpec.snapStepDeg &&
      isViewportInsideGridCore(vp, lastGridSpecRef.current)
    ) {
      // Only re-dispatch worker when horizon button explicitly changed (e.g. 48h -> 2035 -> 2050)
      if (lastFetchedHorizonRef.current !== targetHorizon) {
        lastFetchedHorizonRef.current = targetHorizon;
        dispatchWorkerCompute(lastWeatherRef.current, lastEnsembleRef.current);
        if (targetHorizon === '2035' || targetHorizon === '2050') {
          void maybeFetchCmip6Delta(lastGridSpecRef.current, targetHorizon, lastWeatherRef.current);
        }
      }
      return;
    }

    if (
      lastGridSpecRef.current?.key === gridSpec.key &&
      !horizonFamilyChanged &&
      lastWeatherRef.current
    ) {
      lastFetchedHorizonRef.current = targetHorizon;
      dispatchWorkerCompute(lastWeatherRef.current, lastEnsembleRef.current);
      if (targetHorizon === '2035' || targetHorizon === '2050') {
        void maybeFetchCmip6Delta(gridSpec, targetHorizon, lastWeatherRef.current);
      }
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
      lastEnsembleRef.current = null;
      lastClimateDeltaRef.current = null;

      // Immediately render fast deterministic + skill-decay thermal field
      dispatchWorkerCompute(weatherRes.payload, null, null);
      state.setStatusFlags({ isFetchingWeather: false, isFallbackData: false });

      if (targetHorizon === '2035' || targetHorizon === '2050') {
        void maybeFetchCmip6Delta(gridSpec, targetHorizon, weatherRes.payload, controller.signal);
      } else {
        openMeteoProvider
          .fetchEnsembleSpreadGrid(gridSpec, targetHorizon, controller.signal)
          .then((ensPayload) => {
            if (controller.signal.aborted || !ensPayload) return;
            if (lastWeatherRef.current === weatherRes.payload) {
              lastEnsembleRef.current = ensPayload;
              dispatchWorkerCompute(weatherRes.payload, ensPayload, null);
            }
          })
          .catch(() => undefined);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      state.setStatusFlags({ isFetchingWeather: false });

      if (err instanceof RateLimitError) {
        if (lastWeatherRef.current && !horizonFamilyChanged) {
          state.showToast('warning', 'Open-Meteo busy (429) — showing cached thermal grid');
        } else {
          const fallbackPayload = buildClimatologyFallbackGrid(gridSpec, targetHorizon);
          lastGridSpecRef.current = gridSpec;
          lastFetchedHorizonRef.current = targetHorizon;
          lastWeatherRef.current = fallbackPayload;
          lastEnsembleRef.current = null;
          lastClimateDeltaRef.current = null;
          state.setStatusFlags({ isFallbackData: true });
          dispatchWorkerCompute(fallbackPayload, null, null);
          state.showToast(
            'warning',
            'Open-Meteo IP quota reached (429) — showing modeled climatology fallback'
          );
        }
      } else if (!lastWeatherRef.current) {
        const fallbackPayload = buildClimatologyFallbackGrid(gridSpec, targetHorizon);
        lastGridSpecRef.current = gridSpec;
        lastFetchedHorizonRef.current = targetHorizon;
        lastWeatherRef.current = fallbackPayload;
        lastEnsembleRef.current = null;
        lastClimateDeltaRef.current = null;
        state.setStatusFlags({ isFallbackData: true });
        dispatchWorkerCompute(fallbackPayload, null, null);
        state.showToast(
          'warning',
          'Open-Meteo unavailable — showing modeled climatology fallback'
        );
      } else {
        state.showToast('error', 'Unable to refresh weather grid — showing cached view');
      }
    }
  }

  async function maybeFetchCmip6Delta(
    gridSpec: SnappedGridSpec,
    targetHorizon: '2035' | '2050',
    weatherPayload: RawWeatherGridPayload,
    signal?: AbortSignal
  ) {
    const year: 2035 | 2050 = targetHorizon === '2035' ? 2035 : 2050;
    const delta = await openMeteoProvider
      .fetchClimateDeltaGrid(gridSpec, year, signal)
      .catch(() => null);
    if (signal?.aborted || !delta) return;
    if (lastWeatherRef.current === weatherPayload) {
      lastClimateDeltaRef.current = delta;
      dispatchWorkerCompute(weatherPayload, null, delta);
      if (lastGlobalWeatherRef.current) {
        dispatchGlobalWorkerCompute(lastGlobalWeatherRef.current);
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

    const unsubClick = adapter.onClick((lngLat) => {
      inspectCoordinate(lngLat);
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
    };
  }, [isReady, mountVersion]);

  // 3. Point Inspector builder (instant grid preview + single-point exact Open-Meteo refinement)
  async function inspectCoordinate(lngLat: [number, number], customName?: string) {
    const adapter = adapterRef.current;
    const rawWeather = lastWeatherRef.current;
    const state = useMapStore.getState();

    const morphology = adapter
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
    ): { timeline: HourlyThermalPoint[]; uhiNow: ReturnType<typeof computeUrbanHeatIsland> } => {
      const timeline: HourlyThermalPoint[] = [];
      let uhiNow = computeUrbanHeatIsland({
        morphology: { ...morphology, svf: svfCombined },
        taC: taArr[curHourIdx] ?? NaN,
        v10Ms: v10Arr[curHourIdx] ?? NaN,
        cloudCoverPct: cldArr[curHourIdx] ?? NaN,
        ghiWm2: ghiArr[curHourIdx] ?? 0,
        solarAltitudeDeg: solarNow.altitudeDeg,
        localSolarHour: 12,
      });

      const isClimate = state.horizon === '2035' || state.horizon === '2050';
      const climateYear: 2035 | 2050 = state.horizon === '2035' ? 2035 : 2050;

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
          morphology: { ...morphology, svf: pointSvf },
          taC: taBase,
          v10Ms: v10,
          cloudCoverPct: cld,
          ghiWm2: ghi,
          solarAltitudeDeg: solar.altitudeDeg,
          localSolarHour,
        });
        if (h === curHourIdx) uhiNow = uhi;

        const uhiAir = state.uhiEnabled ? uhi.totalAirDeltaC : 0;
        const taEff = taBase + uhiAir;
        // Hold vapour pressure constant under UHI warming (RH drops as the air warms)
        const rhEff = rhAtConstantVaporPressure(taBase, rh, taEff);
        const svfEff = state.uhiEnabled ? pointSvf : 1.0;
        const albedo = state.uhiEnabled ? uhi.groundAlbedo : 0.2;
        const gHeat = state.uhiEnabled ? uhi.groundHeatingCoeff : 0.015;
        const fSunPref =
          state.exposureMode === 'shade' ? 0 : buildings.length > 0 ? pointRay.fSun : 1.0;

        if (isClimate) {
          const sunProj = projectClimateHorizon({
            taC: taEff,
            rhPct: rhEff,
            v10Ms: v10,
            ghiWm2: ghi,
            dniWm2: dni,
            dhiWm2: dhi,
            cloudCoverPct: cld,
            lat: lngLat[1],
            lng: lngLat[0],
            utcMs,
            uhiAirDeltaC: uhiAir,
            groundAlbedo: albedo,
            groundHeatingCoeff: gHeat,
            fSun: fSunPref,
            svf: svfEff,
            year: climateYear,
            scenario: state.climateScenario,
          });
          const shadeProj = projectClimateHorizon({
            taC: taEff,
            rhPct: rhEff,
            v10Ms: v10,
            ghiWm2: ghi,
            dniWm2: dni,
            dhiWm2: dhi,
            cloudCoverPct: cld,
            lat: lngLat[1],
            lng: lngLat[0],
            utcMs,
            uhiAirDeltaC: uhiAir,
            groundAlbedo: albedo,
            groundHeatingCoeff: gHeat,
            fSun: 0,
            svf: svfEff,
            year: climateYear,
            scenario: state.climateScenario,
          });

          timeline.push({
            utcMs,
            isoUtc: isoList[h] ?? '',
            taC: taBase,
            taUhiC: sunProj.taProjectedC,
            rhPct: sunProj.rhProjectedPct,
            v10Ms: v10,
            ghiWm2: ghi,
            dniWm2: dni,
            dhiWm2: dhi,
            cloudCoverPct: cld,
            tmrtC: sunProj.tmrtProjectedC,
            utciC: sunProj.utciProjectedC,
            utciShadeC: shadeProj.utciProjectedC,
            heatIndexC: sunProj.heatIndexProjectedC,
            apparentTempC: sunProj.apparentTempProjectedC,
            wetBulbC: sunProj.wetBulbProjectedC,
            wbgtC: sunProj.wbgtProjectedC,
            dewPointC: sunProj.dewPointProjectedC,
            uhiDeltaC: uhi.totalAirDeltaC,
            uncertainty: sunProj.uncertainty,
          });
        } else {
          const tmrtSun = computeSolarMRT({
            taC: taEff,
            rhPct: rhEff,
            ghiWm2: ghi,
            dniWm2: dni,
            dhiWm2: dhi,
            cloudCoverPct: cld,
            solarAltitudeDeg: solar.altitudeDeg,
            fSun: fSunPref,
            svf: svfEff,
            groundAlbedo: albedo,
            groundHeatingCoeff: gHeat,
          });
          const tmrtShade = computeSolarMRT({
            taC: taEff,
            rhPct: rhEff,
            ghiWm2: ghi,
            dniWm2: dni,
            dhiWm2: dhi,
            cloudCoverPct: cld,
            solarAltitudeDeg: solar.altitudeDeg,
            fSun: 0,
            svf: svfEff,
            groundAlbedo: albedo,
            groundHeatingCoeff: gHeat,
          });

          const utciSun = computeUTCI(taEff, tmrtSun, v10, rhEff);
          const utciShade = computeUTCI(taEff, tmrtShade, v10, rhEff);
          const aux = computeAuxiliaryIndices(taEff, rhEff, tmrtSun, v10);
          const leadH = Math.max(0, (utcMs - state.referenceNowUtcMs) / 3_600_000);
          const unc = computeForecastUncertainty({
            utciC: utciSun.utciC,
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
            tmrtC: tmrtSun,
            utciC: utciSun.utciC,
            utciShadeC: utciShade.utciC,
            heatIndexC: aux.heatIndexC,
            apparentTempC: aux.apparentTempC,
            wetBulbC: aux.wetBulbC,
            wbgtC: aux.wbgtC,
            dewPointC: aux.dewPointC,
            uhiDeltaC: uhi.totalAirDeltaC,
            uncertainty: unc,
          });
        }
      }
      return { timeline, uhiNow };
    };

    const pinId = `pin-${lngLat[0].toFixed(4)}-${lngLat[1].toFixed(4)}`;
    const displayName =
      customName ?? `${lngLat[1].toFixed(3)}°, ${lngLat[0].toFixed(3)}°`;

    // Instant interpolated preview from regional grid (or global backdrop if clicked outside regional bounds)
    const previewWeather =
      rawWeather &&
      lngLat[0] >= rawWeather.bounds[0] &&
      lngLat[0] <= rawWeather.bounds[2] &&
      lngLat[1] >= rawWeather.bounds[1] &&
      lngLat[1] <= rawWeather.bounds[3]
        ? rawWeather
        : lastGlobalWeatherRef.current ?? rawWeather;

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
            ) ?? slice[0]!;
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

      const { timeline, uhiNow } = buildTimelineFromArrays(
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

      const curP = timeline[curHourIdx] ?? timeline[0];
      const sunShadeDelta = curP ? curP.utciC - curP.utciShadeC : 0;
      const advice = computeGoingOutAdvice(timeline, curHourIdx, lngLat[0], sunShadeDelta);
      const livability = computeLivabilityProfile(timeline, uhiNow, lngLat[1]);

      const preview: InspectedLocationData = {
        id: pinId,
        name: displayName,
        lngLat,
        elevationM: Math.round(elev),
        isRefining: true,
        isExactOpenMeteo: false,
        morphology: { ...morphology, svf: svfCombined },
        uhi: uhiNow,
        microclimate: micro,
        timeline,
        advice,
        livability,
      };
      useMapStore.getState().setInspected(preview);
    }

    // Precision single-point Open-Meteo + Ensemble refinement (skip when IP is already in 429 fallback)
    if (state.isFallbackData) {
      const fb = buildClimatologyFallbackPoint(lngLat[1], lngLat[0], state.horizon);
      const { timeline, uhiNow } = buildTimelineFromArrays(
        fb.timestampsUtcMs,
        fb.hourlyIsoUtc,
        fb.taC,
        fb.rhPct,
        fb.v10Ms,
        fb.ghiWm2,
        fb.dniWm2,
        fb.dhiWm2,
        fb.cloudCoverPct
      );
      const curP = timeline[curHourIdx] ?? timeline[0];
      const sunShadeDelta = curP ? curP.utciC - curP.utciShadeC : 0;
      const advice = computeGoingOutAdvice(timeline, curHourIdx, lngLat[0], sunShadeDelta);
      const livability = computeLivabilityProfile(timeline, uhiNow, lngLat[1]);
      useMapStore.getState().setInspected({
        id: pinId,
        name: displayName,
        lngLat,
        elevationM: Math.round(fb.elevationM),
        isRefining: false,
        isExactOpenMeteo: false,
        morphology: { ...morphology, svf: svfCombined },
        uhi: uhiNow,
        microclimate: micro,
        timeline,
        advice,
        livability,
      });
      return;
    }

    pointAbortRef.current?.abort();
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

      const { timeline, uhiNow } = buildTimelineFromArrays(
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

      const curP = timeline[curHourIdx] ?? timeline[0];
      const sunShadeDelta = curP ? curP.utciC - curP.utciShadeC : 0;
      const advice = computeGoingOutAdvice(timeline, curHourIdx, lngLat[0], sunShadeDelta);
      const livability = computeLivabilityProfile(timeline, uhiNow, lngLat[1]);

      const refined: InspectedLocationData = {
        id: pinId,
        name: displayName,
        lngLat,
        elevationM: Math.round(exact.elevationM),
        isRefining: false,
        isExactOpenMeteo: true,
        morphology: { ...morphology, svf: svfCombined },
        uhi: uhiNow,
        microclimate: micro,
        timeline,
        advice,
        livability,
      };
      useMapStore.getState().setInspected(refined);
    } catch {
      // Keep interpolated preview gracefully if point fetch aborts or fails
      const cur = useMapStore.getState().inspected;
      if (cur && cur.id === pinId) {
        useMapStore.getState().setInspected({ ...cur, isRefining: false });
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
    if (lastPointerInfoRef.current) {
      updateHoverFromPointer(lastPointerInfoRef.current);
    }
  }, [activeMetric, colorMode, colorblindSafe, opacity, showContours, showUncertaintyHatch, hourIndex]);

  // Re-run Web Worker locally when UHI, exposure, or climate scenario changes (no API fetch)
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
  }, [uhiEnabled, exposureMode, climateScenario]);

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
      const sign = meta.isDelta && val > 0 ? '+' : '';
      pins.push({
        id: 'primary-pin',
        lngLat: inspected.lngLat,
        kind: 'primary',
        label: `${meta.shortName} ${sign}${val.toFixed(1)}°C`,
      });
    }
    adapter.setPins(pins);
  }, [inspected, compareLocations, activeMetric, hourIndex, mountVersion]);

  // Keep URL hash cleanly synced
  useEffect(() => {
    const state = useMapStore.getState();
    const params = new URLSearchParams({
      lat: state.viewportCenter[1].toFixed(4),
      lng: state.viewportCenter[0].toFixed(4),
      z: state.viewportZoom.toFixed(1),
      layer: activeMetric,
      h: String(hourIndex),
      horizon,
      '3d': is3D ? '1' : '0',
      uhi: uhiEnabled ? '1' : '0',
      theme,
    });
    window.history.replaceState(null, '', `#${params.toString()}`);
  }, [activeMetric, hourIndex, horizon, is3D, uhiEnabled, theme, inspected?.id]);

  return { inspectCoordinate };
}
