import {
  Map as MapLibreMap,
  Marker,
  setWorkerUrl,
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
  MapPin,
  MapTheme,
  ThermalGridOverlayInput,
  ViewportBounds,
} from './BasemapAdapter';
import { ScalarFieldLayer } from './scalarFieldLayer';
import {
  isDarkMapTheme,
  OPENFREEMAP_TILEJSON_URL,
  resolveMapStyle,
  TERRARIUM_DEM_TILES,
} from './styles';
import {
  extractNearbyBuildings,
  extractViewportBuildings,
  sampleMorphologyAtLngLat,
  sampleMorphologyGrid,
} from './urbanMorphology';

const CONTOUR_SOURCE_ID = 'tarsier-contours-src';
const CONTOUR_LINE_LAYER_ID = 'tarsier-contours-line';
const CONTOUR_LABEL_LAYER_ID = 'tarsier-contours-label';
const SHADOW_SOURCE_ID = 'tarsier-shadows-src';
const SHADOW_LAYER_ID = 'tarsier-building-shadows';
const BUILDING_3D_LAYER_ID = 'tarsier-3d-buildings';
const EXTRA_OFM_SOURCE_ID = 'hc-openfreemap';
const TERRAIN_SOURCE_ID = 'hc-terrarium-dem';
const HILLSHADE_LAYER_ID = 'hc-hillshade';

export class MapLibreAdapter implements BasemapAdapter {
  readonly providerId = 'maplibre' as const;

  private map: MapLibreMap | null = null;
  private scalarLayer = new ScalarFieldLayer();
  private currentTheme: MapTheme = 'light';
  private is3D = false;
  private terrainEnabled = false;
  private sunAzimuth = 165;
  private sunAltitude = 55;

  private latestOverlay: ThermalGridOverlayInput | null = null;
  private latestContours: ContourCollection | null = null;
  private latestShadows: { type: 'FeatureCollection'; features: unknown[] } | null = null;
  private markers = new Map<string, Marker>();
  private currentPins: MapPin[] = [];

  private settledCbs = new Set<(bounds: ViewportBounds) => void>();
  private styleReadyCbs = new Set<() => void>();
  private moveCbs = new Set<(info: { lngLat: [number, number]; point: [number, number] } | null) => void>();
  private clickCbs = new Set<(lngLat: [number, number]) => void>();

  async mount(
    container: HTMLElement,
    initialCenter: [number, number],
    initialZoom: number,
    initialTheme: MapTheme
  ): Promise<void> {
    this.currentTheme = initialTheme;

    const map = new MapLibreMap({
      container,
      style: resolveMapStyle(initialTheme),
      center: initialCenter,
      zoom: initialZoom,
      pitch: 0,
      bearing: 0,
      attributionControl: false,
      canvasContextAttributes: {
        antialias: true,
        preserveDrawingBuffer: true,
      },
      maxPitch: 68,
    });

    this.map = map;

    await new Promise<void>((resolve) => {
      let resolved = false;
      const done = () => {
        if (!resolved) {
          resolved = true;
          resolve();
        }
      };

      map.on('style.load', () => {
        this.installThermalAnd3DLayers();
        this.syncLight();
        this.syncTerrain();
        this.styleReadyCbs.forEach((cb) => cb());
        done();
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
        this.clickCbs.forEach((cb) => cb([ev.lngLat.lng, ev.lngLat.lat]));
      });

      if (map.isStyleLoaded()) {
        this.installThermalAnd3DLayers();
        done();
      } else {
        map.once('load', done);
      }
    });
  }

  unmount(): void {
    this.markers.forEach((m) => m.remove());
    this.markers.clear();
    this.settledCbs.clear();
    this.styleReadyCbs.clear();
    this.moveCbs.clear();
    this.clickCbs.clear();
    this.map?.remove();
    this.map = null;
  }

  setStyle(theme: MapTheme): void {
    if (!this.map || theme === this.currentTheme) return;
    this.currentTheme = theme;
    this.map.setStyle(resolveMapStyle(theme));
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
  }

  setTerrainEnabled(enabled: boolean): void {
    this.terrainEnabled = enabled;
    this.syncTerrain();
  }

  setSunPosition(azimuthDeg: number, altitudeDeg: number): void {
    this.sunAzimuth = azimuthDeg;
    this.sunAltitude = altitudeDeg;
    this.syncLight();
  }

  setThermalOverlay(input: ThermalGridOverlayInput | null): void {
    this.latestOverlay = input;
    this.scalarLayer.setOverlay(input);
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
        vegetationFraction: 0.5,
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

  getViewportBuildings(limit = 220): BuildingFootprint[] {
    if (!this.map) return [];
    return extractViewportBuildings(this.map, limit);
  }

  captureCanvasDataUrl(): string | null {
    if (!this.map) return null;
    try {
      this.map.triggerRepaint();
      return this.map.getCanvas().toDataURL('image/png');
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

  onClick(cb: (lngLat: [number, number]) => void): () => void {
    this.clickCbs.add(cb);
    return () => this.clickCbs.delete(cb);
  }

  private getFirstLabelLayerId(map: MapLibreMap): string | undefined {
    const layers = map.getStyle()?.layers ?? [];
    const symbolLayer = layers.find((l) => l.type === 'symbol');
    return symbolLayer?.id;
  }

  private installThermalAnd3DLayers(): void {
    const map = this.map;
    if (!map) return;

    const firstLabelLayerId = this.getFirstLabelLayerId(map);
    const dark = isDarkMapTheme(this.currentTheme);

    // 1. Terrarium DEM source & subtle hillshade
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
      map.addLayer(
        {
          id: HILLSHADE_LAYER_ID,
          type: 'hillshade',
          source: TERRAIN_SOURCE_ID,
          layout: {
            visibility: this.terrainEnabled ? 'visible' : 'none',
          },
          paint: {
            'hillshade-exaggeration': 0.35,
            'hillshade-shadow-color': dark ? '#020617' : '#334155',
            'hillshade-highlight-color': dark ? '#475569' : '#FFFFFF',
          },
        },
        firstLabelLayerId
      );
    }

    // 2. Scalar thermal field WebGL2 layer interleaved strictly BEFORE firstLabelLayerId
    if (!map.getLayer(this.scalarLayer.id)) {
      map.addLayer(this.scalarLayer, firstLabelLayerId);
    }
    if (this.latestOverlay) {
      this.scalarLayer.setOverlay(this.latestOverlay);
    }

    // 3. Isoline contour source & layers (above thermal field, below map labels)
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
    if (!map.getLayer(CONTOUR_LABEL_LAYER_ID)) {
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

    // 4. Projected 3D Building Solar Shadows (high zoom)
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
            'fill-color': dark ? 'rgba(2, 6, 23, 0.55)' : 'rgba(15, 23, 42, 0.28)',
            'fill-antialias': true,
          },
        },
        firstLabelLayerId
      );
    }

    // 5. 3D Extruded Buildings across ALL map styles
    const style = map.getStyle();
    let buildingSourceId: string | null = null;
    if (style?.sources && 'openmaptiles' in style.sources) {
      buildingSourceId = 'openmaptiles';
    } else {
      if (!map.getSource(EXTRA_OFM_SOURCE_ID)) {
        map.addSource(EXTRA_OFM_SOURCE_ID, {
          type: 'vector',
          url: OPENFREEMAP_TILEJSON_URL,
        });
      }
      buildingSourceId = EXTRA_OFM_SOURCE_ID;
    }

    // Hide OpenFreeMap liberty's default building-3d if present so our unified solar-lit layer wins cleanly
    if (map.getLayer('building-3d')) {
      map.setLayoutProperty('building-3d', 'visibility', 'none');
    }

    if (!map.getLayer(BUILDING_3D_LAYER_ID)) {
      map.addLayer(
        {
          id: BUILDING_3D_LAYER_ID,
          type: 'fill-extrusion',
          source: buildingSourceId,
          'source-layer': 'building',
          minzoom: 13,
          layout: {
            visibility: this.is3D ? 'visible' : 'none',
          },
          paint: {
            'fill-extrusion-color': dark
              ? [
                  'interpolate',
                  ['linear'],
                  ['coalesce', ['get', 'render_height'], 10],
                  0,
                  '#1E293B',
                  60,
                  '#334155',
                  180,
                  '#475569',
                ]
              : [
                  'interpolate',
                  ['linear'],
                  ['coalesce', ['get', 'render_height'], 10],
                  0,
                  '#E2E8F0',
                  60,
                  '#CBD5E1',
                  180,
                  '#94A3B8',
                ],
            'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 10],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
            'fill-extrusion-opacity': 0.86,
          },
        },
        firstLabelLayerId
      );
    }

    // Re-attach markers cleanly
    if (this.currentPins.length > 0) {
      this.setPins(this.currentPins);
    }
  }

  private syncTerrain(): void {
    const map = this.map;
    if (!map || !map.isStyleLoaded()) return;
    if (this.terrainEnabled && map.getSource(TERRAIN_SOURCE_ID)) {
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: 1.45 });
    } else {
      map.setTerrain(null);
    }
    if (map.getLayer(HILLSHADE_LAYER_ID)) {
      map.setLayoutProperty(
        HILLSHADE_LAYER_ID,
        'visibility',
        this.terrainEnabled ? 'visible' : 'none'
      );
    }
  }

  private syncLight(): void {
    const map = this.map;
    if (!map || !map.isStyleLoaded()) return;
    const polar = Math.max(10, Math.min(88, 90 - Math.max(0, this.sunAltitude)));
    map.setLight({
      anchor: 'map',
      color: this.sunAltitude > 6 ? '#FFFBEB' : '#94A3B8',
      intensity: this.sunAltitude > 6 ? 0.55 : 0.25,
      position: [1.5, this.sunAzimuth, polar],
    });
  }
}
