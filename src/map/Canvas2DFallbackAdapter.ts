import { buildColormapLUT, LUT_SIZE } from '../thermal/colormaps';
import { scalarMetadata } from '../thermal/constants';
import {
  latToMercatorY,
  mercatorYToLat,
  type ContourCollection,
} from '../thermal/interpolate';
import type { BuildingFootprint, UrbanMorphologyCell } from '../thermal/types';
import { RURAL_OPEN_MORPHOLOGY } from '../thermal/uhi';
import type { UrbanMorphologyGridPayload } from '../thermal/workerTypes';
import type {
  BasemapAdapter,
  CityBoundaryCollection,
  GreenSpaceCollection,
  MapPin,
  MapTheme,
  ThermalGridOverlayInput,
  ViewportBounds,
} from './BasemapAdapter';
import { CITY_CASING_EXTRA_PX, cityLineWidth, cityOutlineStyle, cityRings } from './cityOutline';
import { greenSpaceRings, OUTLINE_DEEP, OUTLINE_EDGE, OUTLINE_MID } from './greenSpaceLayers';
import { fineFieldToRGBA, isValidFineField, samePackedInput } from './fineField';
import { isDarkMapTheme } from './styles';

const MAX_MERCATOR_LAT = 85.051129;
const MIN_ZOOM = 1.5;
const MAX_ZOOM = 17.5;
const TILE_CACHE_LIMIT = 240;

interface CachedTile {
  img: HTMLImageElement;
  loaded: boolean;
  failed: boolean;
  lastUsed: number;
}

function clampLat(lat: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

function wrapLng(lng: number): number {
  let out = lng;
  while (out < -180) out += 360;
  while (out > 180) out -= 360;
  return out;
}

function lngToWorldX(lng: number, worldSize: number): number {
  return ((lng + 180) / 360) * worldSize;
}

function latToWorldY(lat: number, worldSize: number): number {
  const mercY = 0.5 - latToMercatorY(clampLat(lat)) / (2 * Math.PI);
  return mercY * worldSize;
}

function worldXToLng(wx: number, worldSize: number): number {
  return (wx / worldSize) * 360 - 180;
}

function worldYToLat(wy: number, worldSize: number): number {
  const norm = Math.max(0, Math.min(1, wy / worldSize));
  return mercatorYToLat((0.5 - norm) * 2 * Math.PI);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function sampleCatmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function baseTileUrl(theme: MapTheme, z: number, x: number, y: number): string {
  if (theme === 'satellite') {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
  }
  if (theme === 'detailed') {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`;
  }
  if (isDarkMapTheme(theme)) {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`;
  }
  return `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/${z}/${y}/${x}`;
}

function labelTileUrl(theme: MapTheme, z: number, x: number, y: number): string {
  if (theme === 'satellite') {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`;
  }
  if (isDarkMapTheme(theme)) {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/${z}/${y}/${x}`;
  }
  return `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/${z}/${y}/${x}`;
}

function baseLayerMaxZoom(theme: MapTheme): number {
  return theme === 'satellite' || theme === 'detailed' ? 18 : 16;
}

/**
 * Pure HTML5 2D Canvas BasemapAdapter fallback for browsers where WebGL2 or
 * Hardware Acceleration is unavailable. Renders split CARTO/Esri raster tiles,
 * uniform-Mercator interpolated scalar thermal fields, isoline contours,
 * label-only tiles strictly ABOVE the heatmap, and interactive pins.
 */
interface BoxedRing {
  pts: number[][];
  bbox: [number, number, number, number];
}

function boxedRing(pts: number[][]): BoxedRing {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [lng, lat] of pts) {
    if (lng! < w) w = lng!;
    if (lng! > e) e = lng!;
    if (lat! < s) s = lat!;
    if (lat! > n) n = lat!;
  }
  return { pts, bbox: [w, s, e, n] };
}

export class Canvas2DFallbackAdapter implements BasemapAdapter {
  readonly providerId = 'canvas2d' as const;

  private container: HTMLElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private cssWidth = 1024;
  private cssHeight = 768;
  private dpr = 1;

  private center: [number, number] = [120.9842, 14.5995];
  private zoom = 11;
  private currentTheme: MapTheme = 'light';

  private latestOverlay: ThermalGridOverlayInput | null = null;
  private latestGlobalOverlay: ThermalGridOverlayInput | null = null;
  private thermalCanvas: HTMLCanvasElement | null = null;
  private globalThermalCanvas: HTMLCanvasElement | null = null;
  private latestFine: ThermalGridOverlayInput | null = null;
  private fineCanvas: HTMLCanvasElement | null = null;
  private fineImage: ImageData | null = null;
  /** Viewport-sized scratch canvas, only allocated when regional and fine fields overlap */
  private blendCanvas: HTMLCanvasElement | null = null;
  private cityRingList: BoxedRing[] = [];
  private latestContours: ContourCollection | null = null;
  private currentPins: MapPin[] = [];

  private tileCache = new Map<string, CachedTile>();
  private cacheTick = 0;

  private rafId: number | null = null;
  private animRafId: number | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;

  private isDragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragLastX = 0;
  private dragLastY = 0;
  private activePointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist = 0;
  private pinchStartZoom = 11;

  private settledCbs = new Set<(bounds: ViewportBounds) => void>();
  private styleReadyCbs = new Set<() => void>();
  private moveCbs = new Set<(info: { lngLat: [number, number]; point: [number, number] } | null) => void>();
  private latestGreenSpaces: GreenSpaceCollection | null = null;
  private greenRingList: Array<BoxedRing & { from: number }> = [];
  private naturalFeaturesVisible = true;
  private clickCbs = new Set<(lngLat: [number, number], point: [number, number]) => void>();
  private viewChangeCbs = new Set<() => void>();

  private boundListeners: Array<() => void> = [];

  async mount(
    container: HTMLElement,
    initialCenter: [number, number],
    initialZoom: number,
    initialTheme: MapTheme
  ): Promise<void> {
    this.container = container;
    this.center = [wrapLng(initialCenter[0]), clampLat(initialCenter[1])];
    this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, initialZoom));
    this.currentTheme = initialTheme;

    container.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.className = 'tarsier-canvas2d-fallback';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    container.appendChild(canvas);

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to acquire 2D canvas rendering context');
    }

    this.canvas = canvas;
    this.ctx = ctx;

    this.syncCanvasSize();
    this.attachInteractionListeners(canvas);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.syncCanvasSize();
        this.scheduleRender();
      });
      this.resizeObserver.observe(container);
    }

    this.scheduleRender();
    this.styleReadyCbs.forEach((cb) => cb());
  }

  unmount(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.animRafId !== null) cancelAnimationFrame(this.animRafId);
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.rafId = null;
    this.animRafId = null;
    this.settleTimer = null;

    this.boundListeners.forEach((off) => off());
    this.boundListeners = [];
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.settledCbs.clear();
    this.styleReadyCbs.clear();
    this.moveCbs.clear();
    this.clickCbs.clear();
    this.viewChangeCbs.clear();
    this.tileCache.clear();
    this.activePointers.clear();

    if (this.canvas && this.canvas.parentElement) {
      this.canvas.parentElement.removeChild(this.canvas);
    }
    this.canvas = null;
    this.ctx = null;
    this.container = null;
    this.thermalCanvas = null;
    this.globalThermalCanvas = null;
    this.latestGlobalOverlay = null;
    this.fineCanvas = null;
    this.fineImage = null;
    this.blendCanvas = null;
  }

  setStyle(theme: MapTheme): void {
    if (theme === this.currentTheme) return;
    this.currentTheme = theme;
    this.scheduleRender();
    this.styleReadyCbs.forEach((cb) => cb());
  }

  flyTo(lngLat: [number, number], zoom?: number): void {
    if (this.animRafId !== null) {
      cancelAnimationFrame(this.animRafId);
      this.animRafId = null;
    }

    const startLng = this.center[0];
    const startLat = this.center[1];
    const startZoom = this.zoom;
    const targetLng = wrapLng(lngLat[0]);
    const targetLat = clampLat(lngLat[1]);
    const targetZoom = Math.max(
      MIN_ZOOM,
      Math.min(MAX_ZOOM, zoom ?? Math.max(this.zoom, 11.5))
    );

    // Shortest longitudinal delta across antimeridian
    let dLng = targetLng - startLng;
    if (dLng > 180) dLng -= 360;
    if (dLng < -180) dLng += 360;

    const startTime = performance.now();
    const duration = 650;

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      this.center = [wrapLng(startLng + dLng * ease), clampLat(startLat + (targetLat - startLat) * ease)];
      this.zoom = startZoom + (targetZoom - startZoom) * ease;
      this.scheduleRender();

      if (t < 1) {
        this.animRafId = requestAnimationFrame(step);
      } else {
        this.animRafId = null;
        this.emitViewportSettledSoon(50);
      }
    };

    this.animRafId = requestAnimationFrame(step);
  }

  keepVisible(lngLat: [number, number], band: { top: number; bottom: number }): void {
    const h = this.canvas?.clientHeight ?? 0;
    if (!h) return;
    const size = this.getWorldSize();
    const centreY = latToWorldY(this.center[1], size);
    const y = latToWorldY(lngLat[1], size) - centreY + h / 2;
    const dy = y > h * band.bottom ? y - h * band.bottom : y < h * band.top ? y - h * band.top : 0;
    if (Math.abs(dy) <= 1) return;
    this.center = [this.center[0], clampLat(worldYToLat(centreY + dy, size))];
    this.scheduleRender();
    this.emitViewportSettledSoon(50);
  }

  set3DMode(_enabled: boolean): void {
    // 2D Canvas compatibility mode does not support tilted WebGL extrusions
  }

  setBuildingTransparency(_transparency: number): void {
    // No 3D buildings in 2D Canvas compatibility mode
  }

  setTerrainEnabled(_enabled: boolean): void {
    // 2D Canvas compatibility mode does not support 3D DEM terrain mesh
  }

  setSunPosition(_azimuthDeg: number, _altitudeDeg: number): void {
    // Sun lighting applies to 3D WebGL layers
  }

  setThermalOverlay(
    input: ThermalGridOverlayInput | null,
    globalBackdrop?: ThermalGridOverlayInput | null
  ): void {
    this.latestOverlay = input;
    this.thermalCanvas = this.buildThermalCanvas(input, this.thermalCanvas, 0.14);
    if (globalBackdrop !== undefined) {
      this.latestGlobalOverlay = globalBackdrop;
      this.globalThermalCanvas = this.buildThermalCanvas(
        globalBackdrop,
        this.globalThermalCanvas,
        0
      );
    }
    this.scheduleRender();
  }

  /**
   * The fine field is painted once at its own resolution (one canvas pixel per cell, premultiplied
   * on draw so NaN cells cannot bleed colour) and scaled with the browser's bilinear filter.
   */
  setFineOverlay(input: ThermalGridOverlayInput | null): void {
    if (!isValidFineField(input)) {
      this.latestFine = null;
      this.fineCanvas = null;
      this.fineImage = null;
      this.blendCanvas = null;
      this.scheduleRender();
      return;
    }
    const sameCells = samePackedInput(this.latestFine, input) && this.fineCanvas !== null;
    const sameLook =
      this.latestFine !== null &&
      this.latestFine.colorMode === input.colorMode &&
      this.latestFine.colorblindSafe === input.colorblindSafe;
    this.latestFine = input;
    if (!(sameCells && sameLook)) this.paintFineCanvas(input);
    this.scheduleRender();
  }

  private paintFineCanvas(input: ThermalGridOverlayInput): void {
    const canvas = this.fineCanvas ?? document.createElement('canvas');
    if (canvas.width !== input.width || canvas.height !== input.height) {
      canvas.width = input.width;
      canvas.height = input.height;
      this.fineImage = null;
    }
    const octx = canvas.getContext('2d');
    if (!octx) {
      this.fineCanvas = null;
      return;
    }
    const image = this.fineImage ?? octx.createImageData(input.width, input.height);
    const lut = buildColormapLUT(input.metricId, input.colorMode, input.colorblindSafe);
    fineFieldToRGBA(input, lut, image.data);
    octx.putImageData(image, 0, 0);
    this.fineImage = image;
    this.fineCanvas = canvas;
  }

  setCityBoundaries(geojson: CityBoundaryCollection | null, _theme: MapTheme): void {
    this.cityRingList = cityRings(geojson).map(boxedRing);
    this.scheduleRender();
  }

  setGreenSpaces(collection: GreenSpaceCollection | null): void {
    if (collection === this.latestGreenSpaces) return;
    this.latestGreenSpaces = collection;
    this.greenRingList = greenSpaceRings(collection).map((r) => ({ ...boxedRing(r.pts), from: r.from }));
    this.scheduleRender();
  }

  setTreeCanopies(): void {
    // Trees need the WebGL renderer; here the outline alone marks a green space
  }

  setNaturalFeaturesVisible(visible: boolean): void {
    // Water is baked into the keyless Esri raster tiles; only the green outlines can be switched
    if (visible === this.naturalFeaturesVisible) return;
    this.naturalFeaturesVisible = visible;
    this.scheduleRender();
  }

  setContours(geojson: ContourCollection | null, theme: MapTheme): void {
    this.latestContours = geojson;
    this.currentTheme = theme;
    this.scheduleRender();
  }

  setBuildingShadows(_geojson: { type: 'FeatureCollection'; features: unknown[] } | null): void {
    // Building shadows apply to WebGL 3D mode
  }

  setPins(pins: MapPin[]): void {
    this.currentPins = pins;
    this.scheduleRender();
  }

  getViewportBounds(): ViewportBounds | null {
    if (!this.canvas) return null;
    const worldSize = this.getWorldSize();
    const cx = lngToWorldX(this.center[0], worldSize);
    const cy = latToWorldY(this.center[1], worldSize);
    const halfW = this.cssWidth / 2;
    const halfH = this.cssHeight / 2;

    const west = worldXToLng(cx - halfW, worldSize);
    const east = worldXToLng(cx + halfW, worldSize);
    const north = worldYToLat(cy - halfH, worldSize);
    const south = worldYToLat(cy + halfH, worldSize);

    return {
      west,
      south,
      east,
      north,
      zoom: this.zoom,
      center: [this.center[0], this.center[1]],
      pitch: 0,
      bearing: 0,
    };
  }

  sampleUrbanMorphologyGrid(
    _bounds: [number, number, number, number],
    _width: number,
    _height: number
  ): UrbanMorphologyGridPayload | null {
    return null;
  }

  sampleUrbanMorphologyAt(_lngLat: [number, number]): UrbanMorphologyCell {
    return { ...RURAL_OPEN_MORPHOLOGY, hasVectorDetail: false };
  }

  getNearbyBuildings(_lngLat: [number, number], _radiusM?: number): BuildingFootprint[] {
    return [];
  }

  getViewportBuildings(_limit?: number): BuildingFootprint[] {
    return [];
  }

  async captureCanvasDataUrl(): Promise<string | null> {
    if (!this.canvas) return null;
    try {
      this.renderNow();
      return this.canvas.toDataURL('image/png');
    } catch {
      return null;
    }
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

  private getWorldSize(): number {
    return 512 * Math.pow(2, this.zoom);
  }

  private syncCanvasSize(): void {
    if (!this.container || !this.canvas) return;
    const rect = this.container.getBoundingClientRect();
    this.cssWidth = Math.max(1, Math.round(rect.width || window.innerWidth));
    this.cssHeight = Math.max(1, Math.round(rect.height || window.innerHeight));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.cssWidth * this.dpr);
    this.canvas.height = Math.round(this.cssHeight * this.dpr);
  }

  private screenToLngLat(sx: number, sy: number): [number, number] {
    const worldSize = this.getWorldSize();
    const cx = lngToWorldX(this.center[0], worldSize);
    const cy = latToWorldY(this.center[1], worldSize);
    const wx = sx - this.cssWidth / 2 + cx;
    const wy = sy - this.cssHeight / 2 + cy;
    return [wrapLng(worldXToLng(wx, worldSize)), clampLat(worldYToLat(wy, worldSize))];
  }

  private lngLatToScreen(lng: number, lat: number): [number, number] {
    const worldSize = this.getWorldSize();
    const cx = lngToWorldX(this.center[0], worldSize);
    const cy = latToWorldY(this.center[1], worldSize);
    let dx = lngToWorldX(lng, worldSize) - cx;
    if (dx > worldSize / 2) dx -= worldSize;
    if (dx < -worldSize / 2) dx += worldSize;
    const dy = latToWorldY(lat, worldSize) - cy;
    return [this.cssWidth / 2 + dx, this.cssHeight / 2 + dy];
  }

  private emitViewportSettledSoon(delayMs = 140): void {
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => {
      const b = this.getViewportBounds();
      if (b) {
        this.settledCbs.forEach((cb) => cb(b));
      }
    }, delayMs);
  }

  private attachInteractionListeners(canvas: HTMLCanvasElement): void {
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (ev: HTMLElementEventMap[K]) => void,
      options?: AddEventListenerOptions
    ) => {
      canvas.addEventListener(type, handler, options);
      this.boundListeners.push(() => canvas.removeEventListener(type, handler, options));
    };

    on('pointerdown', (ev: PointerEvent) => {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      canvas.setPointerCapture(ev.pointerId);
      const rect = canvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      this.activePointers.set(ev.pointerId, { x, y });

      if (this.activePointers.size === 1) {
        this.isDragging = true;
        this.dragMoved = false;
        this.dragStartX = x;
        this.dragStartY = y;
        this.dragLastX = x;
        this.dragLastY = y;
        canvas.style.cursor = 'grabbing';
      } else if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        this.pinchStartDist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
        this.pinchStartZoom = this.zoom;
        this.dragMoved = true;
        this.viewChangeCbs.forEach((cb) => cb());
      }
    });

    on('pointermove', (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;

      if (this.activePointers.has(ev.pointerId)) {
        this.activePointers.set(ev.pointerId, { x, y });
      }

      if (this.activePointers.size === 2 && this.pinchStartDist > 10) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
        const nextZoom = Math.max(
          MIN_ZOOM,
          Math.min(MAX_ZOOM, this.pinchStartZoom + Math.log2(dist / this.pinchStartDist))
        );
        this.zoom = nextZoom;
        this.scheduleRender();
        return;
      }

      if (this.isDragging) {
        const dx = x - this.dragLastX;
        const dy = y - this.dragLastY;
        this.dragLastX = x;
        this.dragLastY = y;
        if (Math.hypot(x - this.dragStartX, y - this.dragStartY) > 5) {
          if (!this.dragMoved) this.viewChangeCbs.forEach((cb) => cb());
          this.dragMoved = true;
        }
        const worldSize = this.getWorldSize();
        const cx = lngToWorldX(this.center[0], worldSize) - dx;
        const cy = Math.max(0, Math.min(worldSize, latToWorldY(this.center[1], worldSize) - dy));
        this.center = [wrapLng(worldXToLng(cx, worldSize)), clampLat(worldYToLat(cy, worldSize))];
        this.scheduleRender();
      } else {
        const lngLat = this.screenToLngLat(x, y);
        this.moveCbs.forEach((cb) => cb({ lngLat, point: [x, y] }));
      }
    });

    const endPointer = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      this.activePointers.delete(ev.pointerId);

      if (this.isDragging && this.activePointers.size === 0) {
        this.isDragging = false;
        canvas.style.cursor = 'grab';
        if (!this.dragMoved) {
          const lngLat = this.screenToLngLat(x, y);
          this.clickCbs.forEach((cb) => cb(lngLat, [x, y]));
        } else {
          this.emitViewportSettledSoon(120);
        }
      }
    };

    on('pointerup', endPointer);
    on('pointercancel', endPointer);

    on('pointerleave', () => {
      if (!this.isDragging) {
        this.moveCbs.forEach((cb) => cb(null));
      }
    });

    on(
      'wheel',
      (ev: WheelEvent) => {
        ev.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const sx = ev.clientX - rect.left;
        const sy = ev.clientY - rect.top;

        const before = this.screenToLngLat(sx, sy);
        const zoomDelta = -ev.deltaY * 0.0022;
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom + zoomDelta));
        if (Math.abs(nextZoom - this.zoom) < 1e-4) return;
        this.zoom = nextZoom;
        this.viewChangeCbs.forEach((cb) => cb());

        // Keep cursor coordinate anchored under the pointer
        const worldSize = this.getWorldSize();
        const targetWX = lngToWorldX(before[0], worldSize);
        const targetWY = latToWorldY(before[1], worldSize);
        const newCenterWX = targetWX - (sx - this.cssWidth / 2);
        const newCenterWY = Math.max(0, Math.min(worldSize, targetWY - (sy - this.cssHeight / 2)));
        this.center = [
          wrapLng(worldXToLng(newCenterWX, worldSize)),
          clampLat(worldYToLat(newCenterWY, worldSize)),
        ];

        this.scheduleRender();
        this.emitViewportSettledSoon(180);
      },
      { passive: false }
    );
  }

  private getTile(url: string): CachedTile {
    const existing = this.tileCache.get(url);
    if (existing) {
      existing.lastUsed = ++this.cacheTick;
      return existing;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    const entry: CachedTile = {
      img,
      loaded: false,
      failed: false,
      lastUsed: ++this.cacheTick,
    };

    img.onload = () => {
      entry.loaded = true;
      this.scheduleRender();
    };
    img.onerror = () => {
      entry.failed = true;
    };
    img.src = url;

    this.tileCache.set(url, entry);

    if (this.tileCache.size > TILE_CACHE_LIMIT) {
      let oldestKey: string | null = null;
      let oldestTick = Infinity;
      for (const [k, v] of this.tileCache.entries()) {
        if (v.lastUsed < oldestTick) {
          oldestTick = v.lastUsed;
          oldestKey = k;
        }
      }
      if (oldestKey) this.tileCache.delete(oldestKey);
    }

    return entry;
  }

  /**
   * Renders the Mercator-uniform scalar thermal field into a reusable offscreen
   * canvas using Catmull-Rom bicubic interpolation + colormap LUT +
   * diagonal uncertainty hatching (identical scientific pipeline to WebGL layer).
   */
  private buildThermalCanvas(
    input: ThermalGridOverlayInput | null,
    existing: HTMLCanvasElement | null,
    featherEdge: number
  ): HTMLCanvasElement | null {
    if (!input) return null;

    const rw = 160;
    const rh = 160;
    const offscreen = existing ?? document.createElement('canvas');
    offscreen.width = rw;
    offscreen.height = rh;
    const octx = offscreen.getContext('2d');
    if (!octx) return null;

    const {
      width,
      height,
      values,
      missProbabilityPct,
      flagged,
      metricId,
      colorMode,
      colorblindSafe,
      showUncertaintyHatch,
    } = input;
    const [minVal, maxVal] = scalarMetadata(metricId).domain;
    const span = Math.max(1e-6, maxVal - minVal);
    const lut = buildColormapLUT(metricId, colorMode, colorblindSafe);
    const imgData = octx.createImageData(rw, rh);
    const out = imgData.data;

    const sampleClamped = (ix: number, iy: number): number => {
      const cx = Math.max(0, Math.min(width - 1, ix));
      const cy = Math.max(0, Math.min(height - 1, iy));
      return values[cy * width + cx]!;
    };

    const sampleFlagClamped = (ix: number, iy: number): number => {
      if (!flagged) return 0;
      const cx = Math.max(0, Math.min(width - 1, ix));
      const cy = Math.max(0, Math.min(height - 1, iy));
      return flagged[cy * width + cx] ? 1 : 0;
    };

    const sampleMissClamped = (ix: number, iy: number): number => {
      if (!missProbabilityPct) return 0;
      const cx = Math.max(0, Math.min(width - 1, ix));
      const cy = Math.max(0, Math.min(height - 1, iy));
      return missProbabilityPct[cy * width + cx] ?? 0;
    };

    for (let py = 0; py < rh; py++) {
      const v = 1 - (py + 0.5) / rh;
      const gy = v * (height - 1);
      const y0 = Math.floor(gy);
      const fy = gy - y0;
      const edgeY =
        featherEdge > 0 ? smoothstep(0, featherEdge, v) * smoothstep(1, 1 - featherEdge, v) : 1;

      for (let px = 0; px < rw; px++) {
        const u = (px + 0.5) / rw;
        const gx = u * (width - 1);
        const x0 = Math.floor(gx);
        const fx = gx - x0;

        const c00 = sampleClamped(x0, y0);
        const c10 = sampleClamped(x0 + 1, y0);
        const c01 = sampleClamped(x0, y0 + 1);
        const c11 = sampleClamped(x0 + 1, y0 + 1);
        const idx = (py * rw + px) * 4;

        if (!Number.isFinite(c00) || !Number.isFinite(c10) || !Number.isFinite(c01) || !Number.isFinite(c11)) {
          out[idx + 3] = 0;
          continue;
        }

        // Monotone-clamped Catmull-Rom bicubic (zero ringing overshoot)
        let val: number;
        const s00 = sampleClamped(x0 - 1, y0 - 1);
        const s10 = sampleClamped(x0, y0 - 1);
        const s20 = sampleClamped(x0 + 1, y0 - 1);
        const s30 = sampleClamped(x0 + 2, y0 - 1);
        const s01 = sampleClamped(x0 - 1, y0);
        const s31 = sampleClamped(x0 + 2, y0);
        const s02 = sampleClamped(x0 - 1, y0 + 1);
        const s32 = sampleClamped(x0 + 2, y0 + 1);
        const s03 = sampleClamped(x0 - 1, y0 + 2);
        const s13 = sampleClamped(x0, y0 + 2);
        const s23 = sampleClamped(x0 + 1, y0 + 2);
        const s33 = sampleClamped(x0 + 2, y0 + 2);

        if (
          Number.isFinite(s00) &&
          Number.isFinite(s30) &&
          Number.isFinite(s03) &&
          Number.isFinite(s33)
        ) {
          const clampPair = (a: number, b: number, vRaw: number) =>
            Math.max(Math.min(a, b), Math.min(Math.max(a, b), vRaw));
          const r0 = clampPair(s10, s20, sampleCatmullRom(s00, s10, s20, s30, fx));
          const r1 = clampPair(c00, c10, sampleCatmullRom(s01, c00, c10, s31, fx));
          const r2 = clampPair(c01, c11, sampleCatmullRom(s02, c01, c11, s32, fx));
          const r3 = clampPair(s13, s23, sampleCatmullRom(s03, s13, s23, s33, fx));
          val = clampPair(r1, r2, sampleCatmullRom(r0, r1, r2, r3, fy));
        } else {
          val =
            (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy;
        }

        const norm = Math.max(0, Math.min(1, (val - minVal) / span));
        const lutIdx = Math.round(norm * (LUT_SIZE - 1)) * 4;
        let r = lut[lutIdx]!;
        let g = lut[lutIdx + 1]!;
        let b = lut[lutIdx + 2]!;
        const aBase = lut[lutIdx + 3]!;

        if (showUncertaintyHatch && missProbabilityPct) {
          const m00 = sampleMissClamped(x0, y0);
          const m10 = sampleMissClamped(x0 + 1, y0);
          const m01 = sampleMissClamped(x0, y0 + 1);
          const m11 = sampleMissClamped(x0 + 1, y0 + 1);
          const miss =
            ((m00 * (1 - fx) + m10 * fx) * (1 - fy) + (m01 * (1 - fx) + m11 * fx) * fy) / 100;
          if (miss > 0.22) {
            const strength = Math.min(1, (miss - 0.22) / 0.55);
            const diag = ((px + py) % 9) / 9;
            if (Math.abs(diag - 0.5) < 0.14) {
              const blend = strength * 0.3;
              r = Math.round(r * (1 - blend) + 250 * blend);
              g = Math.round(g * (1 - blend) + 252 * blend);
              b = Math.round(b * (1 - blend) + 255 * blend);
            }
          }
        }

        // Validity hatch (always on): grey cross-hatch where UTCI inputs left the valid domain
        if (flagged) {
          const flagFrac =
            (sampleFlagClamped(x0, y0) * (1 - fx) + sampleFlagClamped(x0 + 1, y0) * fx) * (1 - fy) +
            (sampleFlagClamped(x0, y0 + 1) * (1 - fx) + sampleFlagClamped(x0 + 1, y0 + 1) * fx) * fy;
          if (flagFrac >= 0.5 && ((px + py) % 7 === 0 || (px - py + 7 * rw) % 7 === 0)) {
            r = Math.round(r * 0.4 + 107 * 0.6);
            g = Math.round(g * 0.4 + 115 * 0.6);
            b = Math.round(b * 0.4 + 128 * 0.6);
          }
        }

        const edgeFade =
          featherEdge > 0
            ? smoothstep(0, featherEdge, u) * smoothstep(1, 1 - featherEdge, u) * edgeY
            : 1;
        out[idx] = r;
        out[idx + 1] = g;
        out[idx + 2] = b;
        out[idx + 3] = Math.round(aBase * edgeFade);
      }
    }

    octx.putImageData(imgData, 0, 0);
    return offscreen;
  }

  private scheduleRender(): void {
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.renderNow();
    });
  }

  private drawTileLayer(
    ctx: CanvasRenderingContext2D,
    urlBuilder: (theme: MapTheme, z: number, x: number, y: number) => string,
    maxTileZ: number
  ): void {
    const worldSize = this.getWorldSize();
    const tileZ = Math.max(0, Math.min(maxTileZ, Math.round(this.zoom + 1)));
    const tileCount = Math.pow(2, tileZ);
    const tileDrawSize = worldSize / tileCount;

    const cx = lngToWorldX(this.center[0], worldSize);
    const cy = latToWorldY(this.center[1], worldSize);
    const minWX = cx - this.cssWidth / 2;
    const maxWX = cx + this.cssWidth / 2;
    const minWY = cy - this.cssHeight / 2;
    const maxWY = cy + this.cssHeight / 2;

    const xStart = Math.floor(minWX / tileDrawSize);
    const xEnd = Math.floor(maxWX / tileDrawSize);
    const yStart = Math.max(0, Math.floor(minWY / tileDrawSize));
    const yEnd = Math.min(tileCount - 1, Math.floor(maxWY / tileDrawSize));

    for (let ty = yStart; ty <= yEnd; ty++) {
      for (let tx = xStart; tx <= xEnd; tx++) {
        const wrappedX = ((tx % tileCount) + tileCount) % tileCount;
        const url = urlBuilder(this.currentTheme, tileZ, wrappedX, ty);
        const tile = this.getTile(url);

        const drawX = tx * tileDrawSize - minWX;
        const drawY = ty * tileDrawSize - minWY;

        if (tile.loaded && tile.img.complete && tile.img.naturalWidth > 0) {
          ctx.drawImage(tile.img, drawX, drawY, tileDrawSize + 0.5, tileDrawSize + 0.5);
        } else if (tileZ > 0) {
          // Try parent tile one level up so zooming never flashes blank
          const pZ = tileZ - 1;
          const pX = Math.floor(wrappedX / 2);
          const pY = Math.floor(ty / 2);
          const pEntry = this.tileCache.get(urlBuilder(this.currentTheme, pZ, pX, pY));
          if (pEntry?.loaded && pEntry.img.complete && pEntry.img.naturalWidth > 0) {
            const subW = pEntry.img.naturalWidth / 2;
            const subH = pEntry.img.naturalHeight / 2;
            const srcX = (wrappedX % 2) * subW;
            const srcY = (ty % 2) * subH;
            ctx.drawImage(
              pEntry.img,
              srcX,
              srcY,
              subW,
              subH,
              drawX,
              drawY,
              tileDrawSize + 0.5,
              tileDrawSize + 0.5
            );
          }
        }
      }
    }
  }

  private drawContours(ctx: CanvasRenderingContext2D): void {
    const fc = this.latestContours;
    if (!fc || fc.features.length === 0) return;

    const dark = isDarkMapTheme(this.currentTheme);
    ctx.save();
    ctx.strokeStyle = dark ? 'rgba(248, 250, 252, 0.44)' : 'rgba(15, 23, 42, 0.34)';
    ctx.lineWidth = 1.15;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    for (const feat of fc.features) {
      if (feat.geometry.type !== 'LineString') continue;
      const coords = feat.geometry.coordinates;
      if (coords.length < 2) continue;

      ctx.beginPath();
      for (let i = 0; i < coords.length; i++) {
        const [lng, lat] = coords[i]!;
        const [sx, sy] = this.lngLatToScreen(lng, lat);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawPins(ctx: CanvasRenderingContext2D): void {
    if (this.currentPins.length === 0) return;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const pin of this.currentPins) {
      const [sx, sy] = this.lngLatToScreen(pin.lngLat[0], pin.lngLat[1]);
      const bg = pin.colorHex ?? (pin.kind === 'primary' ? '#EA580C' : '#0284C7');

      if (pin.kind === 'primary') {
        // Dot anchor
        ctx.beginPath();
        ctx.arc(sx, sy - 8, 8, 0, Math.PI * 2);
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();

        // Pill label above dot
        ctx.font = '600 10px Inter, system-ui, sans-serif';
        const textW = ctx.measureText(pin.label).width;
        const pillW = textW + 14;
        const pillH = 20;
        const pillX = sx - pillW / 2;
        const pillY = sy - 38;

        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(pillX, pillY, pillW, pillH, 10);
        } else {
          ctx.rect(pillX, pillY, pillW, pillH);
        }
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255,255,255,0.3)';
        ctx.stroke();

        ctx.fillStyle = '#F8FAFC';
        ctx.fillText(pin.label, sx, pillY + pillH / 2 + 0.5);
      } else {
        ctx.beginPath();
        ctx.arc(sx, sy - 11, 11, 0, Math.PI * 2);
        ctx.fillStyle = '#0F172A';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();

        ctx.font = '700 11px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(pin.label, sx, sy - 10.5);
      }
    }
    ctx.restore();
  }

  private drawRegional(ctx: CanvasRenderingContext2D, worldSize: number, cx: number, cy: number): void {
    const activeOpacity = Math.max(
      0,
      Math.min(1, this.latestOverlay?.opacity ?? this.latestGlobalOverlay?.opacity ?? 0.68)
    );
    if (this.latestGlobalOverlay && this.globalThermalCanvas) {
      const [gW, gS, gE, gN] = this.latestGlobalOverlay.bounds;
      const gx0 = lngToWorldX(gW, worldSize) - cx + this.cssWidth / 2;
      const gx1 = lngToWorldX(gE, worldSize) - cx + this.cssWidth / 2;
      const gy0 = latToWorldY(gN, worldSize) - cy + this.cssHeight / 2;
      const gy1 = latToWorldY(gS, worldSize) - cy + this.cssHeight / 2;
      if (gx1 > gx0 && gy1 > gy0) {
        ctx.save();
        ctx.globalAlpha = activeOpacity;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        for (const shift of [-worldSize, 0, worldSize]) {
          ctx.drawImage(this.globalThermalCanvas, gx0 + shift, gy0, gx1 - gx0, gy1 - gy0);
        }
        ctx.restore();
      }
    }

    if (this.latestOverlay && this.thermalCanvas) {
      const [west, south, east, north] = this.latestOverlay.bounds;
      const x0 = lngToWorldX(west, worldSize) - cx + this.cssWidth / 2;
      const x1 = lngToWorldX(east, worldSize) - cx + this.cssWidth / 2;
      const y0 = latToWorldY(north, worldSize) - cy + this.cssHeight / 2;
      const y1 = latToWorldY(south, worldSize) - cy + this.cssHeight / 2;

      if (x1 > x0 && y1 > y0) {
        ctx.save();
        ctx.globalAlpha = activeOpacity;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(this.thermalCanvas, x0, y0, x1 - x0, y1 - y0);
        ctx.restore();
      }
    }
  }

  /**
   * Regional field plus fine field. Where both exist the regional field is drawn into a scratch layer,
   * the fine field's alpha is cut out of it (destination-out) and the fine colours are added back
   * ('lighter', premultiplied). The result equals mix(regional, fine, fineAlpha): inside the fine
   * field only the fine field shows at its own opacity, and it blends to regional across the edge fade.
   */
  private drawHeat(ctx: CanvasRenderingContext2D, worldSize: number, cx: number, cy: number): void {
    const fine = this.latestFine;
    const fineCanvas = this.fineCanvas;
    let rect: [number, number, number, number] | null = null;
    if (fine && fineCanvas) {
      const [west, south, east, north] = fine.bounds;
      const x0 = lngToWorldX(west, worldSize) - cx + this.cssWidth / 2;
      const x1 = lngToWorldX(east, worldSize) - cx + this.cssWidth / 2;
      const y0 = latToWorldY(north, worldSize) - cy + this.cssHeight / 2;
      const y1 = latToWorldY(south, worldSize) - cy + this.cssHeight / 2;
      const onScreen = x1 > 0 && x0 < this.cssWidth && y1 > 0 && y0 < this.cssHeight;
      if (x1 > x0 && y1 > y0 && onScreen) rect = [x0, y0, x1 - x0, y1 - y0];
    }

    const hasRegional = Boolean(
      (this.latestOverlay && this.thermalCanvas) ||
        (this.latestGlobalOverlay && this.globalThermalCanvas)
    );

    if (!rect || !fine || !fineCanvas) {
      if (hasRegional) this.drawRegional(ctx, worldSize, cx, cy);
      return;
    }

    const fineOpacity = Math.max(0, Math.min(1, fine.opacity));
    const draw = (target: CanvasRenderingContext2D) => {
      target.imageSmoothingEnabled = true;
      target.imageSmoothingQuality = 'high';
      target.drawImage(fineCanvas, rect[0], rect[1], rect[2], rect[3]);
    };

    if (!hasRegional) {
      ctx.save();
      ctx.globalAlpha = fineOpacity;
      draw(ctx);
      ctx.restore();
      return;
    }

    const layer = this.blendCanvas ?? document.createElement('canvas');
    const pw = Math.max(1, Math.round(this.cssWidth * this.dpr));
    const ph = Math.max(1, Math.round(this.cssHeight * this.dpr));
    if (layer.width !== pw || layer.height !== ph) {
      layer.width = pw;
      layer.height = ph;
    }
    this.blendCanvas = layer;
    const lctx = layer.getContext('2d');
    if (!lctx) {
      this.drawRegional(ctx, worldSize, cx, cy);
      return;
    }
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, pw, ph);
    lctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawRegional(lctx, worldSize, cx, cy);

    lctx.save();
    lctx.globalCompositeOperation = 'destination-out';
    lctx.globalAlpha = 1;
    draw(lctx);
    lctx.globalCompositeOperation = 'lighter';
    lctx.globalAlpha = fineOpacity;
    draw(lctx);
    lctx.restore();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
  }

  /** One path through every ring on screen, or null when there is none. */
  private ringPath(rings: BoxedRing[]): Path2D | null {
    const worldSize = this.getWorldSize();
    const cx = lngToWorldX(this.center[0], worldSize);
    const cy = latToWorldY(this.center[1], worldSize);
    const halfW = this.cssWidth / 2;
    const halfH = this.cssHeight / 2;

    const visible = rings.filter((r) => {
      const x0 = lngToWorldX(r.bbox[0], worldSize) - cx + halfW;
      const x1 = lngToWorldX(r.bbox[2], worldSize) - cx + halfW;
      const y0 = latToWorldY(r.bbox[3], worldSize) - cy + halfH;
      const y1 = latToWorldY(r.bbox[1], worldSize) - cy + halfH;
      return x1 > -8 && x0 < this.cssWidth + 8 && y1 > -8 && y0 < this.cssHeight + 8;
    });
    if (visible.length === 0) return null;

    const path = new Path2D();
    for (const ring of visible) {
      ring.pts.forEach(([lng, lat], i) => {
        const x = lngToWorldX(lng!, worldSize) - cx + halfW;
        const y = latToWorldY(lat!, worldSize) - cy + halfH;
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      });
      path.closePath();
    }
    return path;
  }

  /** Strokes one path several times, widest first. */
  private strokeLayers(
    ctx: CanvasRenderingContext2D,
    path: Path2D,
    strokes: Array<[color: string, width: number]>
  ): void {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const [color, width] of strokes) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke(path);
    }
    ctx.restore();
  }

  private drawCityOutlines(ctx: CanvasRenderingContext2D): void {
    const path = this.ringPath(this.cityRingList);
    if (!path) return;
    const style = cityOutlineStyle(this.currentTheme);
    const width = cityLineWidth(this.zoom);
    this.strokeLayers(ctx, path, [
      [style.casing, width + CITY_CASING_EXTRA_PX],
      [style.line, width],
    ]);
  }

  /** Green spaces: a two-tone green outline with a pale edge, never a fill. */
  private drawGreenOutlines(ctx: CanvasRenderingContext2D): void {
    if (!this.naturalFeaturesVisible) return;
    const path = this.ringPath(this.greenRingList.filter((r) => r.from <= this.zoom));
    if (!path) return;
    const width = Math.max(1.6, Math.min(4.5, 1.6 + (this.zoom - 11) * 0.45));
    this.strokeLayers(ctx, path, [
      [OUTLINE_EDGE, width + 1.8],
      [OUTLINE_DEEP, width],
      [OUTLINE_MID, width * 0.4],
    ]);
  }

  private renderNow(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const dark = isDarkMapTheme(this.currentTheme);
    ctx.fillStyle = dark ? '#0F172A' : '#E8ECEF';
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    // 1. Base map tiles (no labels)
    this.drawTileLayer(ctx, baseTileUrl, baseLayerMaxZoom(this.currentTheme));

    // 2. Regional overlay, then the fine field over it, both strictly BELOW labels
    const worldSize = this.getWorldSize();
    const cx = lngToWorldX(this.center[0], worldSize);
    const cy = latToWorldY(this.center[1], worldSize);
    this.drawHeat(ctx, worldSize, cx, cy);

    // 3. Isoline contours (above heatmap, below labels)
    this.drawContours(ctx);

    // 3b. City outlines (above the heat field and contours, below labels)
    this.drawCityOutlines(ctx);

    // 3c. Green space outlines (above the heat field, below labels)
    this.drawGreenOutlines(ctx);

    // 4. Label-only map tiles strictly ON TOP of thermal overlay
    this.drawTileLayer(ctx, labelTileUrl, 16);

    // 5. Location pins
    this.drawPins(ctx);

    ctx.restore();
  }
}
