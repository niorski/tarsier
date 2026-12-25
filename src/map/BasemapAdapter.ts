import type { ContourCollection } from '../thermal/interpolate';
import type { BuildingFootprint, ColorRenderMode, ScalarId, UrbanMorphologyCell } from '../thermal/types';
import type { UrbanMorphologyGridPayload } from '../thermal/workerTypes';

export type MapTheme = 'light' | 'detailed' | 'dark' | 'satellite';

export interface ViewportBounds {
  west: number;
  south: number;
  east: number;
  north: number;
  zoom: number;
  center: [number, number]; // [lng, lat]
  pitch: number;
  bearing: number;
}

export interface ThermalGridOverlayInput {
  bounds: [number, number, number, number]; // [west, south, east, north]
  width: number;
  height: number;
  values: Float32Array; // Row-major canonical scalar values (row 0 = south, row H-1 = north)
  missProbabilityPct: Float32Array | null;
  /**
   * Per-cell 1/0 mask of values computed outside the formula's valid domain (UTCI only).
   * Renderers hatch these cells; cells next to missing data are hatched as well.
   */
  flagged: Uint8Array | null;
  metricId: ScalarId;
  colorMode: ColorRenderMode;
  colorblindSafe: boolean;
  opacity: number;
  showUncertaintyHatch: boolean;
}

export type GreenSpaceKind =
  | 'park'
  | 'garden'
  | 'woodland'
  | 'golf_course'
  | 'memorial_park'
  | 'campus';

/** One named green space. Every feature has a real name; unnamed places are left out of the data. */
export interface GreenSpaceFeature {
  type: 'Feature';
  properties: {
    id: string;
    name: string;
    kind: GreenSpaceKind;
    areaHa: number;
    /** A point inside the shape, for its name */
    labelPoint: [number, number];
    /** Set only where another place has the same name */
    city?: string;
  };
  geometry:
    | { type: 'Polygon'; coordinates: number[][][] }
    | { type: 'MultiPolygon'; coordinates: number[][][][] };
}

/** Sorted by area, largest first. */
export interface GreenSpaceCollection {
  type: 'FeatureCollection';
  features: GreenSpaceFeature[];
}

/**
 * Trees of the green spaces as seen from above, most important (largest) first.
 * All arrays have `count` entries.
 */
export interface TreeCanopies {
  count: number;
  lng: Float64Array;
  lat: Float64Array;
  crownRadiusM: Float32Array;
  heightM: Float32Array;
}

export interface CityBoundaryCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: { name: string; psgc: string };
    geometry:
      | { type: 'Polygon'; coordinates: number[][][] }
      | { type: 'MultiPolygon'; coordinates: number[][][][] };
  }>;
}

export interface MapPin {
  id: string;
  lngLat: [number, number];
  kind: 'primary' | 'compare';
  label: string;
  colorHex?: string;
}

export interface BasemapAdapter {
  readonly providerId: 'maplibre' | 'canvas2d' | 'google' | 'apple';
  mount(
    container: HTMLElement,
    initialCenter: [number, number],
    initialZoom: number,
    initialTheme: MapTheme
  ): Promise<void>;
  unmount(): void;
  setStyle(theme: MapTheme): void;
  flyTo(lngLat: [number, number], zoom?: number): void;
  /** Pans just enough that a point sits between `top` and `bottom` (fractions of the map height). */
  keepVisible(lngLat: [number, number], band: { top: number; bottom: number }): void;
  set3DMode(enabled: boolean): void;
  /** 0 = solid 3D buildings that hide what stands behind them; 1 = invisible. */
  setBuildingTransparency(transparency: number): void;
  setTerrainEnabled(enabled: boolean): void;
  setSunPosition(azimuthDeg: number, altitudeDeg: number): void;
  setThermalOverlay(
    input: ThermalGridOverlayInput | null,
    globalBackdrop?: ThermalGridOverlayInput | null
  ): void;
  /**
   * High-resolution field (Metro Manila) drawn over the regional overlay and under labels.
   * `bounds` are outer cell edges and values sit at cell centres. NaN cells are transparent,
   * and the outer edge fades out so there is no visible box.
   */
  setFineOverlay(input: ThermalGridOverlayInput | null): void;
  /** City (LGU) outlines, drawn over the heat field and under labels. */
  setCityBoundaries(geojson: CityBoundaryCollection | null, theme: MapTheme): void;
  /** Named green spaces of Metro Manila: outline and name only, never a fill. */
  setGreenSpaces(collection: GreenSpaceCollection | null): void;
  /** Trees inside the green spaces, drawn at their real place and size once zoomed in. */
  setTreeCanopies(trees: TreeCanopies | null): void;
  setNaturalFeaturesVisible(visible: boolean): void;
  setContours(geojson: ContourCollection | null, theme: MapTheme): void;
  setBuildingShadows(geojson: { type: 'FeatureCollection'; features: unknown[] } | null): void;
  setPins(pins: MapPin[]): void;
  getViewportBounds(): ViewportBounds | null;
  sampleUrbanMorphologyGrid(
    bounds: [number, number, number, number],
    width: number,
    height: number
  ): UrbanMorphologyGridPayload | null;
  sampleUrbanMorphologyAt(lngLat: [number, number]): UrbanMorphologyCell;
  getNearbyBuildings(lngLat: [number, number], radiusM?: number): BuildingFootprint[];
  getViewportBuildings(limit?: number): BuildingFootprint[];
  captureCanvasDataUrl(): Promise<string | null>;
  onViewportSettled(cb: (bounds: ViewportBounds) => void): () => void;
  onStyleReady(cb: () => void): () => void;
  onPointerMove(cb: (info: { lngLat: [number, number]; point: [number, number] } | null) => void): () => void;
  onClick(cb: (lngLat: [number, number], point: [number, number]) => void): () => void;
  /** The view panned, zoomed, tilted or resized, so anything placed at a screen position is out of date. */
  onViewChange(cb: () => void): () => void;
}
