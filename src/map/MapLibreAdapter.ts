import {
  Map as MapLibreMap,
  Marker,
  setWorkerUrl,
  type FilterSpecification,
  type GeoJSONSource,
  type MapMouseEvent,
} from 'maplibre-gl';

const workerHref =
  typeof window !== 'undefined'
    ? new URL(`${import.meta.env.BASE_URL}maplibre-gl-worker.mjs`, window.location.origin).href
    : '/maplibre-gl-worker.mjs';
setWorkerUrl(workerHref);
import type { ContourCollection } from '../thermal/interpolate';
import type { BuildingFootprint, UrbanMorphologyCell } from '../thermal/types';
import type { UrbanMorphologyGridPayload } from '../thermal/workerTypes';
import type {
  BasemapAdapter,
  CityBoundaryCollection,
  GreenSpaceCollection,
  MapPin,
  MapTheme,
  ThermalGridOverlayInput,
  TreeCanopies,
  ViewportBounds,
} from './BasemapAdapter';
import {
  CITY_CASING_EXTRA_PX,
  CITY_LINE_WIDTH_STOPS,
  cityOutlineStyle,
} from './cityOutline';
import {
  buildGreenSpaceLayers,
  buildGreenSpaceMapData,
  GREEN_NAME_LAYER_ID,
  GREEN_NAME_SOURCE_ID,
  GREEN_OUTLINE_LAYER_IDS,
  GREEN_OUTLINE_SOURCE_ID,
  pickLabelFont,
  withoutNames,
  type GreenSpaceMapData,
} from './greenSpaceLayers';
import { ScalarFieldLayer } from './scalarFieldLayer';
import {
  isDarkMapTheme,
  OPENFREEMAP_TILEJSON_URL,
  RASTER_LABELS_LAYER_ID,
  resolveFallbackVectorStyle,
  resolveInlineRasterStyle,
  resolveMapStyle,
  TERRARIUM_DEM_TILES,
} from './styles';
import { TreeCanopyLayer } from './treeCanopyLayer';
import { TreeSolidLayer } from './treeSolidLayer';
import { sunFrom } from './treeSheets';
import {
  extractNearbyBuildings,
  extractViewportBuildings,
  sampleMorphologyAtLngLat,
  sampleMorphologyGrid,
} from './urbanMorphology';

const CONTOUR_SOURCE_ID = 'tarsier-contours-src';
const CONTOUR_LINE_LAYER_ID = 'tarsier-contours-line';
const CONTOUR_LABEL_LAYER_ID = 'tarsier-contours-label';
const NAT_WATER_FILL_ID = 'tarsier-nat-water-fill';
const NAT_WATER_LINE_ID = 'tarsier-nat-water-outline';
const NAT_WATERWAY_LINE_ID = 'tarsier-nat-waterway';
const NAT_LAYER_IDS = [
  NAT_WATER_FILL_ID,
  NAT_WATER_LINE_ID,
  NAT_WATERWAY_LINE_ID,
];
/** Our own symbol layers, which are not basemap labels */
const OWN_SYMBOL_LAYER_IDS = new Set<string>([
  CONTOUR_LABEL_LAYER_ID,
  GREEN_NAME_LAYER_ID,
]);
const SHADOW_SOURCE_ID = 'tarsier-shadows-src';
const SHADOW_LAYER_ID = 'tarsier-building-shadows';
const BUILDING_3D_LAYER_ID = 'tarsier-3d-buildings';
const EXTRA_OFM_SOURCE_ID = 'hc-openfreemap';
const TERRAIN_SOURCE_ID = 'hc-terrarium-dem';
const HILLSHADE_LAYER_ID = 'hc-hillshade';
const CITY_SOURCE_ID = 'tarsier-cities-src';
const CITY_CASING_LAYER_ID = 'tarsier-cities-casing';
const CITY_LINE_LAYER_ID = 'tarsier-cities-line';

function cityWidthExpression(extra: number): unknown {
  const stops: unknown[] = [];
  for (const [z, w] of CITY_LINE_WIDTH_STOPS) stops.push(z, w + extra);
  return ['interpolate', ['linear'], ['zoom'], ...stops];
}

type StyleTier = 'primary' | 'carto-vector' | 'inline-raster';

const STYLE_LOAD_TIMEOUT_MS = 3500;

export interface MapLibreAdapterOptions {
  onFatalFallback?: (reason: string) => void;
}

function viewKey(map: MapLibreMap): string {
  const c = map.getCenter();
  const { clientWidth, clientHeight } = map.getContainer();
  return [
    c.lng.toFixed(6),
    c.lat.toFixed(6),
    map.getZoom().toFixed(3),
    map.getPitch().toFixed(1),
    map.getBearing().toFixed(1),
    clientWidth,
    clientHeight,
  ].join();
}

export class MapLibreAdapter implements BasemapAdapter {
  readonly providerId = 'maplibre' as const;

  private map: MapLibreMap | null = null;
  private scalarLayer = new ScalarFieldLayer();
  private treeLayer = new TreeCanopyLayer();
  /** The same trees standing up, shown with the 3D buildings */
  private solidTreeLayer = new TreeSolidLayer(() => this.syncSolidTrees());
  private currentTheme: MapTheme = 'light';
  private styleTier: StyleTier = 'primary';
  private styleLoadedForCurrentTier = false;
  private styleWatchdog: ReturnType<typeof setTimeout> | null = null;
  private contextLostTimer: ReturnType<typeof setTimeout> | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private pendingMountResolve: (() => void) | null = null;
  private pendingMountReject: ((err: Error) => void) | null = null;
  private onFatalFallbackCb: ((reason: string) => void) | null = null;
  private fatalTriggered = false;
  private unmounted = false;

  private is3D = false;
  private buildingTransparency = 0;
  private terrainEnabled = false;
  private naturalFeaturesVisible = true;
  private sunAzimuth = 165;
  private sunAltitude = 55;

  private latestOverlay: ThermalGridOverlayInput | null = null;
  private latestGlobalOverlay: ThermalGridOverlayInput | null = null;
  private latestFine: ThermalGridOverlayInput | null = null;
  private latestCities: CityBoundaryCollection | null = null;
  private latestContours: ContourCollection | null = null;
  private latestGreenSpaces: GreenSpaceCollection | null = null;
  /** Outlines and names worked out from latestGreenSpaces, kept for style switches */
  private greenData: GreenSpaceMapData | null = null;
  /** The basemap's own filters on place names, by layer id, for the current style */
  private poiFilters = new Map<string, FilterSpecification | undefined>();
  private latestShadows: { type: 'FeatureCollection'; features: unknown[] } | null = null;
  private markers = new Map<string, Marker>();
  private currentPins: MapPin[] = [];

  private settledCbs = new Set<(bounds: ViewportBounds) => void>();
  private styleReadyCbs = new Set<() => void>();
  private moveCbs = new Set<(info: { lngLat: [number, number]; point: [number, number] } | null) => void>();
  private clickCbs = new Set<(lngLat: [number, number], point: [number, number]) => void>();
  private viewChangeCbs = new Set<() => void>();

  constructor(options?: MapLibreAdapterOptions) {
    this.onFatalFallbackCb = options?.onFatalFallback ?? null;
  }

  private resolveStyleForTier(theme: MapTheme, tier: StyleTier) {
    if (tier === 'inline-raster') return resolveInlineRasterStyle(theme);
    if (tier === 'carto-vector') return resolveFallbackVectorStyle(theme);
    return resolveMapStyle(theme);
  }

  private clearStyleWatchdog(): void {
    if (this.styleWatchdog) {
      clearTimeout(this.styleWatchdog);
      this.styleWatchdog = null;
    }
  }

  private clearContextLostTimer(): void {
    if (this.contextLostTimer) {
      clearTimeout(this.contextLostTimer);
      this.contextLostTimer = null;
    }
  }

  private nextFallbackTier(current: StyleTier, theme: MapTheme): StyleTier | null {
    if (current === 'primary') {
      // Dark primary already uses CARTO dark-matter, and satellite fallback is inline raster
      if (theme === 'dark' || theme === 'satellite') {
        return 'inline-raster';
      }
      return 'carto-vector';
    }
    if (current === 'carto-vector') {
      return 'inline-raster';
    }
    return null;
  }

  private armStyleWatchdog(): void {
    this.clearStyleWatchdog();
    this.styleLoadedForCurrentTier = false;

    const timeoutMs = this.styleTier === 'inline-raster' ? 2500 : STYLE_LOAD_TIMEOUT_MS;
    this.styleWatchdog = setTimeout(() => {
      if (this.unmounted || this.styleLoadedForCurrentTier || !this.map) return;
      const next = this.nextFallbackTier(this.styleTier, this.currentTheme);
      if (next) {
        console.warn(
          `[Tarsier] Basemap tier "${this.styleTier}" timed out after ${timeoutMs}ms — failing over to "${next}"`
        );
        this.escalateStyleTier(next);
      } else {
        // Inline raster timed out — still resolve mount so thermal heatmap & UI stay usable
        this.finishMount();
      }
    }, timeoutMs);
  }

  private escalateStyleTier(targetTier: StyleTier): void {
    if (this.unmounted || !this.map || this.styleTier === targetTier) return;
    this.styleTier = targetTier;
    this.armStyleWatchdog();
    try {
      this.map.setStyle(this.resolveStyleForTier(this.currentTheme, targetTier));
    } catch (err) {
      console.warn('[Tarsier] Failed to switch fallback style:', err);
      this.finishMount();
    }
  }

  private finishMount(): void {
    this.clearStyleWatchdog();
    this.pendingMountReject = null;
    if (this.pendingMountResolve) {
      const resolve = this.pendingMountResolve;
      this.pendingMountResolve = null;
      resolve();
    }
  }

  private triggerFatalFallback(reason: string): void {
    if (this.unmounted || this.fatalTriggered) return;
    this.fatalTriggered = true;
    this.clearStyleWatchdog();
    this.clearContextLostTimer();

    if (this.pendingMountReject) {
      const reject = this.pendingMountReject;
      this.pendingMountReject = null;
      this.pendingMountResolve = null;
      reject(new Error(reason));
      return;
    }

    this.onFatalFallbackCb?.(reason);
  }

  private createMapInstance(
    container: HTMLElement,
    initialCenter: [number, number],
    initialZoom: number,
    initialTheme: MapTheme
  ): MapLibreMap {
    const cappedRatio =
      typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.75) : 1;

    const baseOptions = {
      container,
      style: this.resolveStyleForTier(initialTheme, this.styleTier),
      center: initialCenter,
      zoom: initialZoom,
      pitch: 0,
      bearing: 0,
      attributionControl: false as const,
      maxPitch: 68,
      pixelRatio: cappedRatio,
      maxTileCacheSize: 96,
      refreshExpiredTiles: false,
      fadeDuration: 120,
    };

    try {
      return new MapLibreMap({
        ...baseOptions,
        canvasContextAttributes: {
          antialias: true,
          preserveDrawingBuffer: false,
          failIfMajorPerformanceCaveat: false,
        },
      });
    } catch (firstErr) {
      console.warn(
        '[Tarsier] Primary WebGL2 context options failed, retrying with conservative context attributes:',
        firstErr
      );
      container.innerHTML = '';
      try {
        return new MapLibreMap({
          ...baseOptions,
          canvasContextAttributes: {
            antialias: false,
            preserveDrawingBuffer: false,
            failIfMajorPerformanceCaveat: false,
          },
        });
      } catch (secondErr) {
        container.innerHTML = '';
        throw secondErr;
      }
    }
  }

  async mount(
    container: HTMLElement,
    initialCenter: [number, number],
    initialZoom: number,
    initialTheme: MapTheme
  ): Promise<void> {
    this.unmounted = false;
    this.fatalTriggered = false;
    this.currentTheme = initialTheme;
    this.styleTier = 'primary';

    const map = this.createMapInstance(container, initialCenter, initialZoom, initialTheme);
    this.map = map;

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver?.disconnect();
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.unmounted) {
          this.map?.resize();
        }
      });
      this.resizeObserver.observe(container);
    }

    const canvas = map.getCanvas();
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      console.warn('[Tarsier] WebGL context lost — arming 2D Canvas recovery timer');
      this.clearContextLostTimer();
      this.contextLostTimer = setTimeout(() => {
        this.triggerFatalFallback('WebGL2 context was lost and could not be restored');
      }, 2000);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.clearContextLostTimer();
      map.triggerRepaint();
    });

    await new Promise<void>((resolve, reject) => {
      this.pendingMountResolve = resolve;
      this.pendingMountReject = reject;
      this.armStyleWatchdog();

      map.on('style.load', () => {
        if (this.unmounted || this.fatalTriggered) return;
        this.styleLoadedForCurrentTier = true;
        this.clearStyleWatchdog();
        this.poiFilters.clear();
        try {
          this.installThermalAnd3DLayers();
          this.syncLight();
          this.syncTerrain();
          this.styleReadyCbs.forEach((cb) => cb());
        } catch (err) {
          console.warn('[Tarsier] Non-fatal error during style.load setup:', err);
        } finally {
          this.finishMount();
        }
      });

      map.on('error', (ev) => {
        if (this.unmounted || this.fatalTriggered) return;
        const raw = ev as unknown as {
          error?: { message?: string; status?: number; name?: string };
          sourceId?: string;
        };
        const sourceId = raw?.sourceId;
        const errName = String(raw?.error?.name ?? '').toLowerCase();
        const msg = String(raw?.error?.message ?? '').toLowerCase();

        // Ignore normal request cancellations (e.g. during style switches or fast panning)
        if (errName === 'aborterror' || msg.includes('abort')) {
          return;
        }

        // Ignore non-critical optional auxiliary sources
        if (sourceId === TERRAIN_SOURCE_ID || sourceId === EXTRA_OFM_SOURCE_ID) {
          return;
        }

        // Ignore stale OpenFreeMap errors once we have already switched off primary tier
        if (this.styleTier !== 'primary' && (sourceId === 'openmaptiles' || msg.includes('openfreemap'))) {
          return;
        }

        // MapLibre v6 requires its WorkerPool for all tile loading; if workers fail to load,
        // immediately hand off to zero-worker Canvas2DFallbackAdapter so the map still renders.
        if (msg.includes('worker')) {
          console.warn(
            '[Tarsier] MapLibre worker failed to load — switching to 2D Canvas compatibility renderer'
          );
          this.triggerFatalFallback('MapLibre worker unavailable');
          return;
        }

        const isCoreStyleOrSourceError =
          !this.styleLoadedForCurrentTier ||
          sourceId === 'openmaptiles' ||
          sourceId === 'protomaps' ||
          msg.includes('openfreemap') ||
          msg.includes('failed to fetch') ||
          msg.includes('networkerror') ||
          msg.includes('ajaxerror');

        if (isCoreStyleOrSourceError) {
          const next = this.nextFallbackTier(this.styleTier, this.currentTheme);
          if (next) {
            console.warn(
              `[Tarsier] Basemap source/style error in "${this.styleTier}" (${msg || sourceId || 'unknown'}) — failing over to "${next}"`
            );
            this.escalateStyleTier(next);
          }
        }
      });

      map.on('moveend', () => {
        const b = this.getViewportBounds();
        if (b) {
          this.settledCbs.forEach((cb) => cb(b));
        }
      });

      map.on('mousemove', (ev: MapMouseEvent) => {
        this.moveCbs.forEach((cb) =>
          cb({
            lngLat: [ev.lngLat.lng, ev.lngLat.lat],
            point: [ev.point.x, ev.point.y],
          })
        );
      });

      map.on('mouseout', () => {
        this.moveCbs.forEach((cb) => cb(null));
      });

      map.on('click', (ev: MapMouseEvent) => {
        this.clickCbs.forEach((cb) => cb([ev.lngLat.lng, ev.lngLat.lat], [ev.point.x, ev.point.y]));
      });

      // MapLibre also announces moves that change nothing (a no-op ease or resize): skip those
      let lastView = viewKey(map);
      map.on('move', () => {
        const view = viewKey(map);
        if (view === lastView) return;
        lastView = view;
        this.viewChangeCbs.forEach((cb) => cb());
      });

      if (map.isStyleLoaded()) {
        this.styleLoadedForCurrentTier = true;
        try {
          this.installThermalAnd3DLayers();
        } catch (err) {
          console.warn('[Tarsier] Initial layer install error:', err);
        }
        this.finishMount();
      } else {
        map.once('load', () => this.finishMount());
      }
    });
  }

  unmount(): void {
    this.unmounted = true;
    this.clearStyleWatchdog();
    this.clearContextLostTimer();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.pendingMountResolve = null;
    this.pendingMountReject = null;
    this.markers.forEach((m) => m.remove());
    this.markers.clear();
    this.settledCbs.clear();
    this.styleReadyCbs.clear();
    this.moveCbs.clear();
    this.clickCbs.clear();
    this.viewChangeCbs.clear();
    try {
      this.map?.remove();
    } catch {
      // Ignore cleanup errors if WebGL context already disappeared
    }
    this.map = null;
  }

  setStyle(theme: MapTheme): void {
    if (!this.map || theme === this.currentTheme) return;
    this.currentTheme = theme;
    this.armStyleWatchdog();
    this.map.setStyle(this.resolveStyleForTier(theme, this.styleTier));
  }

  flyTo(lngLat: [number, number], zoom?: number): void {
    if (!this.map) return;
    this.map.flyTo({
      center: lngLat,
      zoom: zoom ?? Math.max(this.map.getZoom(), 11.5),
      pitch: this.is3D ? 52 : 0,
      duration: 950,
      essential: true,
    });
  }

  keepVisible(lngLat: [number, number], band: { top: number; bottom: number }): void {
    if (!this.map) return;
    const h = this.map.getContainer().clientHeight;
    const y = this.map.project(lngLat).y;
    const dy = y > h * band.bottom ? y - h * band.bottom : y < h * band.top ? y - h * band.top : 0;
    if (Math.abs(dy) > 1) this.map.panBy([0, dy], { duration: 300 });
  }

  set3DMode(enabled: boolean): void {
    this.is3D = enabled;
    if (!this.map) return;
    this.map.easeTo({
      pitch: enabled ? 52 : 0,
      bearing: enabled ? -14 : 0,
      duration: 650,
    });
    if (this.map.getLayer(BUILDING_3D_LAYER_ID)) {
      this.map.setLayoutProperty(
        BUILDING_3D_LAYER_ID,
        'visibility',
        enabled ? 'visible' : 'none'
      );
    }
    if (this.map.getLayer(SHADOW_LAYER_ID)) {
      this.map.setLayoutProperty(SHADOW_LAYER_ID, 'visibility', enabled ? 'visible' : 'none');
    }
    this.syncSolidTrees();
  }

  setBuildingTransparency(transparency: number): void {
    const restack = transparency > 0 !== this.buildingTransparency > 0;
    this.buildingTransparency = transparency;
    if (!this.map?.getLayer(BUILDING_3D_LAYER_ID)) return;
    this.map.setPaintProperty(BUILDING_3D_LAYER_ID, 'fill-extrusion-opacity', 1 - transparency);
    if (restack) this.enforceLayerOrder(this.map);
  }

  setTerrainEnabled(enabled: boolean): void {
    this.terrainEnabled = enabled;
    this.syncTerrain();
  }

  setSunPosition(azimuthDeg: number, altitudeDeg: number): void {
    this.sunAzimuth = azimuthDeg;
    this.sunAltitude = altitudeDeg;
    const sun = sunFrom(azimuthDeg, altitudeDeg);
    this.treeLayer.setSun(sun);
    this.solidTreeLayer.setSun(sun);
    this.syncLight();
  }

  setThermalOverlay(
    input: ThermalGridOverlayInput | null,
    globalBackdrop?: ThermalGridOverlayInput | null
  ): void {
    this.latestOverlay = input;
    if (globalBackdrop !== undefined) {
      this.latestGlobalOverlay = globalBackdrop;
    }
    this.scalarLayer.setOverlay(input, globalBackdrop);
  }

  setFineOverlay(input: ThermalGridOverlayInput | null): void {
    // Kept so style switches and context restores can re-apply it (see installThermalAnd3DLayers)
    this.latestFine = input;
    this.scalarLayer.setFineOverlay(input);
  }

  /** Texture counters of the fine field, for tests and the perf harness. */
  getFineStats() {
    return this.scalarLayer.getFineStats();
  }

  setCityBoundaries(geojson: CityBoundaryCollection | null, theme: MapTheme): void {
    this.latestCities = geojson;
    const map = this.map;
    if (!map) return;
    try {
      const src = map.getSource(CITY_SOURCE_ID) as GeoJSONSource | undefined;
      if (src) {
        src.setData((geojson ?? { type: 'FeatureCollection', features: [] }) as GeoJSON.FeatureCollection);
      }
      this.paintCityLayers(theme);
    } catch (err) {
      console.warn('[Tarsier] City outline update skipped:', err);
    }
  }

  private paintCityLayers(theme: MapTheme): void {
    const map = this.map;
    if (!map) return;
    const style = cityOutlineStyle(theme);
    if (map.getLayer(CITY_CASING_LAYER_ID)) {
      map.setPaintProperty(CITY_CASING_LAYER_ID, 'line-color', style.casing);
    }
    if (map.getLayer(CITY_LINE_LAYER_ID)) {
      map.setPaintProperty(CITY_LINE_LAYER_ID, 'line-color', style.line);
    }
  }

  setGreenSpaces(collection: GreenSpaceCollection | null): void {
    if (collection === this.latestGreenSpaces) return;
    this.latestGreenSpaces = collection;
    this.greenData = null;
    // Before the style is up there is nothing to update: installThermalAnd3DLayers picks it up then
    if (this.map && this.styleLoadedForCurrentTier) this.syncGreenSpaces();
  }

  setTreeCanopies(trees: TreeCanopies | null): void {
    // The layer keeps the trees itself, across style switches too
    this.treeLayer.setTrees(trees);
    this.solidTreeLayer.setTrees(trees);
  }

  /** Adds or refreshes the outlines, trees and names of green spaces on the current style. */
  private syncGreenSpaces(): void {
    const map = this.map;
    if (!map) return;
    try {
      this.treeLayer.setTheme(this.currentTheme);
      this.solidTreeLayer.setTheme(this.currentTheme);
      this.greenData ??= buildGreenSpaceMapData(this.latestGreenSpaces);
      const sources: Array<[string, GeoJSON.FeatureCollection]> = [
        [GREEN_OUTLINE_SOURCE_ID, this.greenData.outlines],
        [GREEN_NAME_SOURCE_ID, this.greenData.names],
      ];
      for (const [id, data] of sources) {
        const src = map.getSource(id) as GeoJSONSource | undefined;
        if (src) src.setData(data);
        else map.addSource(id, { type: 'geojson', data, lineMetrics: id === GREEN_OUTLINE_SOURCE_ID });
      }
      const layers = map.getStyle()?.layers ?? [];
      const specs = buildGreenSpaceLayers({
        theme: this.currentTheme,
        visible: this.naturalFeaturesVisible,
        font: pickLabelFont(layers),
      });
      // Under the 3D buildings, which hide what stands behind them
      const aboveGreen = map.getLayer(BUILDING_3D_LAYER_ID)
        ? BUILDING_3D_LAYER_ID
        : this.getFirstLabelLayerId(map);
      if (!map.getLayer(this.treeLayer.id)) {
        map.addLayer(this.treeLayer, aboveGreen);
        map.setLayoutProperty(this.treeLayer.id, 'visibility', this.naturalFeaturesVisible ? 'visible' : 'none');
      }
      if (!map.getLayer(this.solidTreeLayer.id)) {
        // Above the buildings in the stack; which one is in front is settled by depth
        map.addLayer(this.solidTreeLayer, this.getFirstLabelLayerId(map));
      }
      this.syncSolidTrees();
      const firstPlaceLayerId = this.getFirstPlaceLabelLayerId(map);
      for (const spec of specs) {
        if (map.getLayer(spec.id)) continue;
        map.addLayer(spec, spec.id === GREEN_NAME_LAYER_ID ? firstPlaceLayerId : aboveGreen);
      }
      if (this.buildingTransparency > 0) this.enforceLayerOrder(map);
      this.syncBasemapParkNames();
    } catch (err) {
      console.warn('[Tarsier] Optional green space layers skipped:', err);
    }
  }

  /** Takes our green spaces out of the basemap's own place names while ours are showing. */
  private syncBasemapParkNames(): void {
    const map = this.map;
    if (!map) return;
    const names = this.naturalFeaturesVisible
      ? (this.latestGreenSpaces?.features ?? []).map((f) => f.properties.name)
      : [];
    for (const layer of map.getStyle()?.layers ?? []) {
      if (layer.type !== 'symbol' || !/^pois?$/.test(layer['source-layer'] ?? '')) continue;
      if (!this.poiFilters.has(layer.id)) this.poiFilters.set(layer.id, layer.filter);
      const original = this.poiFilters.get(layer.id);
      map.setFilter(layer.id, names.length > 0 ? withoutNames(original, names) : (original ?? null));
    }
  }

  setNaturalFeaturesVisible(visible: boolean): void {
    this.naturalFeaturesVisible = visible;
    if (!this.map) return;
    const vis = visible ? 'visible' : 'none';
    for (const id of [...NAT_LAYER_IDS, this.treeLayer.id, ...GREEN_OUTLINE_LAYER_IDS, GREEN_NAME_LAYER_ID]) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, 'visibility', vis);
      }
    }
    this.syncSolidTrees();
    if (this.styleLoadedForCurrentTier) this.syncBasemapParkNames();
  }

  /** Trees stand up only together with the 3D buildings. */
  private syncSolidTrees(): void {
    const on = this.is3D && this.naturalFeaturesVisible;
    // The flat drawings stay until the standing ones have loaded
    this.treeLayer.setUnderSolid(on && this.solidTreeLayer.ready);
    if (this.map?.getLayer(this.solidTreeLayer.id)) {
      this.map.setLayoutProperty(this.solidTreeLayer.id, 'visibility', on ? 'visible' : 'none');
    }
  }

  setContours(geojson: ContourCollection | null, theme: MapTheme): void {
    this.latestContours = geojson;
    this.currentTheme = theme;
    if (!this.map) return;
    const src = this.map.getSource(CONTOUR_SOURCE_ID) as GeoJSONSource | undefined;
    if (src) {
      src.setData((geojson ?? { type: 'FeatureCollection', features: [] }) as GeoJSON.FeatureCollection);
    }
    if (this.map.getLayer(CONTOUR_LINE_LAYER_ID)) {
      const dark = isDarkMapTheme(theme);
      this.map.setPaintProperty(
        CONTOUR_LINE_LAYER_ID,
        'line-color',
        dark ? 'rgba(248, 250, 252, 0.42)' : 'rgba(15, 23, 42, 0.34)'
      );
    }
    if (this.map.getLayer(CONTOUR_LABEL_LAYER_ID)) {
      const dark = isDarkMapTheme(theme);
      this.map.setPaintProperty(CONTOUR_LABEL_LAYER_ID, 'text-color', dark ? '#F8FAFC' : '#0F172A');
      this.map.setPaintProperty(
        CONTOUR_LABEL_LAYER_ID,
        'text-halo-color',
        dark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.85)'
      );
    }
  }

  setBuildingShadows(geojson: { type: 'FeatureCollection'; features: unknown[] } | null): void {
    this.latestShadows = geojson;
    if (!this.map) return;
    const src = this.map.getSource(SHADOW_SOURCE_ID) as GeoJSONSource | undefined;
    if (src) {
      src.setData(
        (geojson ?? { type: 'FeatureCollection', features: [] }) as GeoJSON.FeatureCollection
      );
    }
  }

  setPins(pins: MapPin[]): void {
    this.currentPins = pins;
    if (!this.map) return;

    const activeIds = new Set(pins.map((p) => p.id));
    for (const [id, marker] of this.markers.entries()) {
      if (!activeIds.has(id)) {
        marker.remove();
        this.markers.delete(id);
      }
    }

    for (const pin of pins) {
      const existing = this.markers.get(pin.id);
      if (existing) {
        existing.setLngLat(pin.lngLat);
        const el = existing.getElement();
        this.updatePinElement(el, pin);
      } else {
        const el = document.createElement('div');
        el.className = 'hc-pin-marker';
        this.updatePinElement(el, pin);
        const marker = new Marker({ element: el, anchor: 'bottom' })
          .setLngLat(pin.lngLat)
          .addTo(this.map);
        this.markers.set(pin.id, marker);
      }
    }
  }

  private updatePinElement(el: HTMLElement, pin: MapPin): void {
    const bg = pin.colorHex ?? (pin.kind === 'primary' ? '#EA580C' : '#0284C7');
    if (pin.kind === 'primary') {
      el.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;transform:translateY(2px);">
          <div style="padding:2px 7px;border-radius:999px;background:#0F172A;color:#F8FAFC;font-size:10px;font-weight:600;letter-spacing:0.02em;border:1px solid rgba(255,255,255,0.28);box-shadow:0 3px 10px rgba(0,0,0,0.35);white-space:nowrap;margin-bottom:3px;">
            ${pin.label}
          </div>
          <div style="width:16px;height:16px;border-radius:999px;background:${bg};border:2.5px solid #FFFFFF;box-shadow:0 2px 8px rgba(0,0,0,0.45);"></div>
        </div>
      `;
    } else {
      el.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;">
          <div style="width:22px;height:22px;border-radius:999px;background:#0F172A;color:#FFFFFF;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;border:2px solid #FFFFFF;box-shadow:0 2px 8px rgba(0,0,0,0.45);">
            ${pin.label}
          </div>
        </div>
      `;
    }
  }

  getViewportBounds(): ViewportBounds | null {
    if (!this.map) return null;
    const b = this.map.getBounds();
    const c = this.map.getCenter();
    return {
      west: b.getWest(),
      south: b.getSouth(),
      east: b.getEast(),
      north: b.getNorth(),
      zoom: this.map.getZoom(),
      center: [c.lng, c.lat],
      pitch: this.map.getPitch(),
      bearing: this.map.getBearing(),
    };
  }

  sampleUrbanMorphologyGrid(
    bounds: [number, number, number, number],
    width: number,
    height: number
  ): UrbanMorphologyGridPayload | null {
    if (!this.map) return null;
    return sampleMorphologyGrid(this.map, bounds, width, height);
  }

  sampleUrbanMorphologyAt(lngLat: [number, number]): UrbanMorphologyCell {
    if (!this.map) {
      return {
        buildingDensity: 0,
        meanHeightM: 0,
        imperviousFraction: 0.05,
        vegetationFraction: 0.45,
        waterFraction: 0,
        svf: 1,
        hasVectorDetail: false,
      };
    }
    return sampleMorphologyAtLngLat(this.map, lngLat);
  }

  getNearbyBuildings(lngLat: [number, number], radiusM = 160): BuildingFootprint[] {
    if (!this.map) return [];
    return extractNearbyBuildings(this.map, lngLat, radiusM);
  }

  getViewportBuildings(limit = 90): BuildingFootprint[] {
    if (!this.map) return [];
    return extractViewportBuildings(this.map, limit);
  }

  async captureCanvasDataUrl(): Promise<string | null> {
    const map = this.map;
    if (!map) return null;
    return new Promise<string | null>((resolve) => {
      let settled = false;
      const done = (val: string | null) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      const timer = setTimeout(() => {
        try {
          done(map.getCanvas().toDataURL('image/png'));
        } catch {
          done(null);
        }
      }, 500);
      map.once('render', () => {
        clearTimeout(timer);
        try {
          done(map.getCanvas().toDataURL('image/png'));
        } catch {
          done(null);
        }
      });
      map.triggerRepaint();
    });
  }

  onViewportSettled(cb: (bounds: ViewportBounds) => void): () => void {
    this.settledCbs.add(cb);
    return () => this.settledCbs.delete(cb);
  }

  onStyleReady(cb: () => void): () => void {
    this.styleReadyCbs.add(cb);
    return () => this.styleReadyCbs.delete(cb);
  }

  onPointerMove(
    cb: (info: { lngLat: [number, number]; point: [number, number] } | null) => void
  ): () => void {
    this.moveCbs.add(cb);
    return () => this.moveCbs.delete(cb);
  }

  onViewChange(cb: () => void): () => void {
    this.viewChangeCbs.add(cb);
    return () => this.viewChangeCbs.delete(cb);
  }

  onClick(cb: (lngLat: [number, number], point: [number, number]) => void): () => void {
    this.clickCbs.add(cb);
    return () => this.clickCbs.delete(cb);
  }

  private getFirstLabelLayerId(map: MapLibreMap): string | undefined {
    const layers = map.getStyle()?.layers ?? [];
    const labelLayer = layers.find(
      (l) => !OWN_SYMBOL_LAYER_IDS.has(l.id) && (l.type === 'symbol' || l.id === RASTER_LABELS_LAYER_ID)
    );
    return labelLayer?.id;
  }

  /**
   * Where park names go: over street names, under city names. MapLibre lets the higher layer keep
   * its place when two names collide, so cities win over parks and parks win over streets.
   */
  private getFirstPlaceLabelLayerId(map: MapLibreMap): string | undefined {
    const layers = map.getStyle()?.layers ?? [];
    return layers.find((l) => l.type === 'symbol' && /^places?$/.test(l['source-layer'] ?? ''))?.id;
  }

  private hideRoadNumberShields(map: MapLibreMap): void {
    const layers = map.getStyle()?.layers ?? [];
    for (const layer of layers) {
      if (layer.type !== 'symbol') continue;
      const sourceLayer =
        (layer as unknown as { 'source-layer'?: string })['source-layer'] ?? '';
      const layout =
        (layer as unknown as { layout?: Record<string, unknown> }).layout;
      const textField = JSON.stringify(layout?.['text-field'] ?? '');
      const iconImage = JSON.stringify(layout?.['icon-image'] ?? '');
      const isIdMatch = /shield|road[-_]?ref|highway[-_]?ref|route[-_]?num/i.test(layer.id);
      const isRoadRefLayer =
        (sourceLayer === 'transportation_name' || sourceLayer === 'roads') &&
        (textField.includes('"ref"') || /road_|shield|highway/i.test(iconImage));

      if (isIdMatch || isRoadRefLayer) {
        try {
          map.setLayoutProperty(layer.id, 'visibility', 'none');
        } catch {
          // Ignore if layer was removed during style transition
        }
      }
    }
  }

  private installThermalAnd3DLayers(): void {
    const map = this.map;
    if (!map) return;

    this.hideRoadNumberShields(map);

    const firstLabelLayerId = this.getFirstLabelLayerId(map);
    const dark = isDarkMapTheme(this.currentTheme);
    const style = map.getStyle();

    // 1. Scalar thermal field WebGL2 layer interleaved strictly BEFORE firstLabelLayerId
    try {
      if (!map.getLayer(this.scalarLayer.id)) {
        map.addLayer(this.scalarLayer, firstLabelLayerId);
      }
      if (this.latestOverlay || this.latestGlobalOverlay) {
        this.scalarLayer.setOverlay(this.latestOverlay, this.latestGlobalOverlay);
      }
      if (this.latestFine) {
        this.scalarLayer.setFineOverlay(this.latestFine);
      }
    } catch (err) {
      console.warn('[Tarsier] Scalar thermal layer setup failed:', err);
    }

    // 2. Lightweight water bodies & rivers overlay above heatmap
    try {
      const natVis = this.naturalFeaturesVisible ? 'visible' : 'none';
      const hasProtomaps = Boolean(style?.sources && 'protomaps' in style.sources);
      const hasOpenMapTiles = !hasProtomaps;
      let natSourceId = hasProtomaps ? 'protomaps' : 'openmaptiles';
      if (!style?.sources || !(natSourceId in style.sources)) {
        // The dark (CARTO) and plain raster basemaps have no such source: bring our own.
        // It is optional; its errors never change the basemap.
        natSourceId = EXTRA_OFM_SOURCE_ID;
        if (!map.getSource(EXTRA_OFM_SOURCE_ID)) {
          map.addSource(EXTRA_OFM_SOURCE_ID, { type: 'vector', url: OPENFREEMAP_TILEJSON_URL });
        }
      }

      {
        // Water bodies are drawn nearly solid: heat over open sea helps nobody, and a clear coastline
        // makes the map readable. It also hides the edge of the neighbourhood grid over the bay.
        if (!map.getLayer(NAT_WATER_FILL_ID)) {
          map.addLayer(
            {
              id: NAT_WATER_FILL_ID,
              type: 'fill',
              source: natSourceId,
              'source-layer': 'water',
              layout: { visibility: natVis },
              paint: {
                'fill-color': dark ? 'rgba(15, 40, 64, 0.94)' : 'rgba(176, 208, 226, 0.94)',
              },
            },
            firstLabelLayerId
          );
        }
        if (!map.getLayer(NAT_WATER_LINE_ID)) {
          map.addLayer(
            {
              id: NAT_WATER_LINE_ID,
              type: 'line',
              source: natSourceId,
              'source-layer': 'water',
              layout: { visibility: natVis },
              paint: {
                'line-color': dark ? 'rgba(125, 211, 252, 0.52)' : 'rgba(2, 132, 199, 0.55)',
                'line-width': 1.05,
              },
            },
            firstLabelLayerId
          );
        }
        if (hasOpenMapTiles && !map.getLayer(NAT_WATERWAY_LINE_ID)) {
          map.addLayer(
            {
              id: NAT_WATERWAY_LINE_ID,
              type: 'line',
              source: natSourceId,
              'source-layer': 'waterway',
              minzoom: 8,
              layout: { visibility: natVis },
              paint: {
                'line-color': dark ? 'rgba(56, 189, 248, 0.52)' : 'rgba(2, 132, 199, 0.52)',
                'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.8, 14, 2.0],
              },
            },
            firstLabelLayerId
          );
        }
      }
    } catch (err) {
      console.warn('[Tarsier] Optional natural feature overlay skipped:', err);
    }

    // 3. Isoline contour source & layers (above thermal field & water tint, below map labels)
    try {
      if (!map.getSource(CONTOUR_SOURCE_ID)) {
        map.addSource(CONTOUR_SOURCE_ID, {
          type: 'geojson',
          data: (this.latestContours ?? {
            type: 'FeatureCollection',
            features: [],
          }) as GeoJSON.FeatureCollection,
        });
      }
      if (!map.getLayer(CONTOUR_LINE_LAYER_ID)) {
        map.addLayer(
          {
            id: CONTOUR_LINE_LAYER_ID,
            type: 'line',
            source: CONTOUR_SOURCE_ID,
            paint: {
              'line-color': dark ? 'rgba(248, 250, 252, 0.42)' : 'rgba(15, 23, 42, 0.34)',
              'line-width': 1.15,
            },
          },
          firstLabelLayerId
        );
      }
      if (style?.glyphs && !map.getLayer(CONTOUR_LABEL_LAYER_ID)) {
        map.addLayer(
          {
            id: CONTOUR_LABEL_LAYER_ID,
            type: 'symbol',
            source: CONTOUR_SOURCE_ID,
            layout: {
              'symbol-placement': 'line',
              'symbol-spacing': 260,
              'text-field': ['get', 'label'],
              'text-font': ['Noto Sans Regular'],
              'text-size': 10,
            },
            paint: {
              'text-color': dark ? '#F8FAFC' : '#0F172A',
              'text-halo-color': dark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.85)',
              'text-halo-width': 1.25,
            },
          },
          firstLabelLayerId
        );
      }
    } catch (err) {
      console.warn('[Tarsier] Optional contour layer skipped:', err);
    }

    // 4. Projected 3D Building Solar Shadows (high zoom, lightweight shifted polygons)
    try {
      if (!map.getSource(SHADOW_SOURCE_ID)) {
        map.addSource(SHADOW_SOURCE_ID, {
          type: 'geojson',
          data: (this.latestShadows ?? {
            type: 'FeatureCollection',
            features: [],
          }) as GeoJSON.FeatureCollection,
        });
      }
      if (!map.getLayer(SHADOW_LAYER_ID)) {
        map.addLayer(
          {
            id: SHADOW_LAYER_ID,
            type: 'fill',
            source: SHADOW_SOURCE_ID,
            minzoom: 14.5,
            layout: {
              visibility: this.is3D ? 'visible' : 'none',
            },
            paint: {
              'fill-color': dark ? 'rgba(2, 6, 23, 0.5)' : 'rgba(15, 23, 42, 0.24)',
              'fill-antialias': false,
            },
          },
          firstLabelLayerId
        );
      }
    } catch (err) {
      console.warn('[Tarsier] Optional shadow layer skipped:', err);
    }

    // 5. 3D buildings, solid unless the user asks to see through them (opacity 1 is drawn in one pass, not two)
    try {
      let buildingSourceId: string | null = null;
      let buildingSourceLayer = 'building';

      if (style?.sources && 'openmaptiles' in style.sources) {
        buildingSourceId = 'openmaptiles';
        buildingSourceLayer = 'building';
      } else if (style?.sources && 'protomaps' in style.sources) {
        buildingSourceId = 'protomaps';
        buildingSourceLayer = 'buildings';
      } else if (this.styleTier === 'primary') {
        if (!map.getSource(EXTRA_OFM_SOURCE_ID)) {
          map.addSource(EXTRA_OFM_SOURCE_ID, {
            type: 'vector',
            url: OPENFREEMAP_TILEJSON_URL,
          });
        }
        buildingSourceId = EXTRA_OFM_SOURCE_ID;
        buildingSourceLayer = 'building';
      }

      if (map.getLayer('building-3d')) {
        map.setLayoutProperty('building-3d', 'visibility', 'none');
      }

      if (buildingSourceId && !map.getLayer(BUILDING_3D_LAYER_ID)) {
        const heightExpr = ['coalesce', ['get', 'render_height'], ['get', 'height'], 10] as const;
        const baseExpr = ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0] as const;
        map.addLayer(
          {
            id: BUILDING_3D_LAYER_ID,
            type: 'fill-extrusion',
            source: buildingSourceId,
            'source-layer': buildingSourceLayer,
            minzoom: 14,
            filter: ['>=', heightExpr as unknown as number, 6],
            layout: {
              visibility: this.is3D ? 'visible' : 'none',
            },
            paint: {
              'fill-extrusion-color': dark
                ? [
                    'interpolate',
                    ['linear'],
                    heightExpr as unknown as number,
                    6,
                    '#1E293B',
                    60,
                    '#334155',
                    180,
                    '#475569',
                  ]
                : [
                    'interpolate',
                    ['linear'],
                    heightExpr as unknown as number,
                    6,
                    '#E2E8F0',
                    60,
                    '#CBD5E1',
                    180,
                    '#94A3B8',
                  ],
              'fill-extrusion-height': heightExpr as unknown as number,
              'fill-extrusion-base': baseExpr as unknown as number,
              'fill-extrusion-opacity': 1 - this.buildingTransparency,
            },
          },
          firstLabelLayerId
        );
      }
    } catch (err) {
      console.warn('[Tarsier] Optional 3D building extrusion layer skipped:', err);
    }

    // 6. City (LGU) outlines: above the heat field and natural features, below 3D buildings and text labels
    try {
      if (!map.getSource(CITY_SOURCE_ID)) {
        map.addSource(CITY_SOURCE_ID, {
          type: 'geojson',
          data: (this.latestCities ?? {
            type: 'FeatureCollection',
            features: [],
          }) as GeoJSON.FeatureCollection,
        });
      }
      const cityStyle = cityOutlineStyle(this.currentTheme);
      if (!map.getLayer(CITY_CASING_LAYER_ID)) {
        map.addLayer(
          {
            id: CITY_CASING_LAYER_ID,
            type: 'line',
            source: CITY_SOURCE_ID,
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
              'line-color': cityStyle.casing,
              'line-width': cityWidthExpression(CITY_CASING_EXTRA_PX) as never,
              'line-blur': 0.6,
            },
          },
          firstLabelLayerId
        );
      }
      if (!map.getLayer(CITY_LINE_LAYER_ID)) {
        map.addLayer(
          {
            id: CITY_LINE_LAYER_ID,
            type: 'line',
            source: CITY_SOURCE_ID,
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
              'line-color': cityStyle.line,
              'line-width': cityWidthExpression(0) as never,
            },
          },
          firstLabelLayerId
        );
      }
    } catch (err) {
      console.warn('[Tarsier] Optional city outline layer skipped:', err);
    }

    // 7. Green spaces: a clean outline, the trees that stand there and the name, never a fill
    this.syncGreenSpaces();

    this.enforceLayerOrder(map);

    // Re-attach markers cleanly
    if (this.currentPins.length > 0) {
      this.setPins(this.currentPins);
    }
  }

  /**
   * Bottom to top: basemap, hillshade, heat field (regional + fine), natural features, contours,
   * shadows, city outlines, trees and outlines of green spaces, 3D buildings (so they hide what stands
   * behind them), 3D trees, then the basemap's own text labels. A style switch can leave our layers underneath
   * the new basemap (e.g. satellite imagery), so re-stack them every time.
   *
   * Even a see-through building blocks 3D trees drawn after it, so those then go first.
   */
  private enforceLayerOrder(map: MapLibreMap): void {
    try {
      const firstLabelLayerId = this.getFirstLabelLayerId(map);
      const stack = [
        HILLSHADE_LAYER_ID,
        this.scalarLayer.id,
        ...NAT_LAYER_IDS,
        CONTOUR_LINE_LAYER_ID,
        SHADOW_LAYER_ID,
        CITY_CASING_LAYER_ID,
        CITY_LINE_LAYER_ID,
        this.treeLayer.id,
        ...GREEN_OUTLINE_LAYER_IDS,
        ...(this.buildingTransparency > 0
          ? [this.solidTreeLayer.id, BUILDING_3D_LAYER_ID]
          : [BUILDING_3D_LAYER_ID, this.solidTreeLayer.id]),
        CONTOUR_LABEL_LAYER_ID,
      ];
      for (const id of stack) {
        if (map.getLayer(id)) map.moveLayer(id, firstLabelLayerId);
      }
      if (map.getLayer(GREEN_NAME_LAYER_ID)) {
        map.moveLayer(GREEN_NAME_LAYER_ID, this.getFirstPlaceLabelLayerId(map));
      }
    } catch (err) {
      console.warn('[Tarsier] Layer re-stacking skipped:', err);
    }
  }

  private syncTerrain(): void {
    const map = this.map;
    if (!map) return;
    if (!map.isStyleLoaded()) {
      // Also the case while tiles load: try again once the map has settled
      if (this.terrainEnabled !== Boolean(map.getTerrain())) map.once('idle', () => this.syncTerrain());
      return;
    }
    try {
      if (this.terrainEnabled) {
        // Lazy-load AWS Terrarium DEM tiles ONLY when the user turns on 3D Terrain
        if (!map.getSource(TERRAIN_SOURCE_ID)) {
          map.addSource(TERRAIN_SOURCE_ID, {
            type: 'raster-dem',
            tiles: TERRARIUM_DEM_TILES,
            tileSize: 256,
            maxzoom: 14,
            encoding: 'terrarium',
          });
        }
        if (!map.getLayer(HILLSHADE_LAYER_ID)) {
          const dark = isDarkMapTheme(this.currentTheme);
          map.addLayer(
            {
              id: HILLSHADE_LAYER_ID,
              type: 'hillshade',
              source: TERRAIN_SOURCE_ID,
              layout: { visibility: 'visible' },
              paint: {
                'hillshade-exaggeration': 0.35,
                'hillshade-shadow-color': dark ? '#020617' : '#334155',
                'hillshade-highlight-color': dark ? '#475569' : '#FFFFFF',
              },
            },
            this.scalarLayer.id
          );
        }
        map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: 1.45 });
        if (map.getLayer(HILLSHADE_LAYER_ID)) {
          map.setLayoutProperty(HILLSHADE_LAYER_ID, 'visibility', 'visible');
        }
      } else {
        map.setTerrain(null);
        if (map.getLayer(HILLSHADE_LAYER_ID)) {
          map.setLayoutProperty(HILLSHADE_LAYER_ID, 'visibility', 'none');
        }
      }
    } catch (err) {
      console.warn('[Tarsier] Terrain sync skipped:', err);
    }
  }

  private syncLight(): void {
    const map = this.map;
    if (!map || !map.isStyleLoaded()) return;
    try {
      const polar = Math.max(10, Math.min(88, 90 - Math.max(0, this.sunAltitude)));
      map.setLight({
        anchor: 'map',
        color: this.sunAltitude > 6 ? '#FFFBEB' : '#94A3B8',
        intensity: this.sunAltitude > 6 ? 0.55 : 0.25,
        position: [1.5, this.sunAzimuth, polar],
      });
    } catch (err) {
      console.warn('[Tarsier] Light sync skipped:', err);
    }
  }
}
