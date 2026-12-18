import type { StyleSpecification } from 'maplibre-gl';
import type { MapTheme } from './BasemapAdapter';

export const OPENFREEMAP_TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
export const TERRARIUM_DEM_TILES = [
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
];

export const RASTER_LABELS_LAYER_ID = 'tarsier-raster-labels';

export const MAP_THEME_OPTIONS: ReadonlyArray<{
  id: MapTheme;
  label: string;
  description: string;
  isDark: boolean;
}> = [
  { id: 'light', label: 'Light', description: 'Clean editorial alabaster map', isDark: false },
  { id: 'detailed', label: 'Detailed', description: 'Full OpenFreeMap streets & parks', isDark: false },
  { id: 'dark', label: 'Dark', description: 'Obsidian thermal radar slate', isDark: true },
  { id: 'satellite', label: 'Satellite', description: 'World imagery + crisp labels', isDark: true },
];

export function isDarkMapTheme(theme: MapTheme): boolean {
  return theme === 'dark' || theme === 'satellite';
}

const SATELLITE_HYBRID_STYLE: StyleSpecification = {
  version: 8,
  name: 'Tarsier Satellite Hybrid',
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    'esri-satellite': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 18,
      attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    },
    openmaptiles: {
      type: 'vector',
      url: OPENFREEMAP_TILEJSON_URL,
    },
  },
  layers: [
    {
      id: 'satellite-imagery-base',
      type: 'raster',
      source: 'esri-satellite',
      paint: {
        'raster-brightness-max': 0.92,
        'raster-contrast': 0.08,
        'raster-saturation': -0.05,
      },
    },
    {
      id: 'sat-roads-subtle',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 10,
      paint: {
        'line-color': 'rgba(255, 255, 255, 0.25)',
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 16, 2.2],
      },
    },
    {
      id: 'sat-water-label',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'water_name',
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']],
        'text-font': ['Noto Sans Italic'],
        'text-size': 12,
      },
      paint: {
        'text-color': '#BAE6FD',
        'text-halo-color': 'rgba(2, 6, 23, 0.85)',
        'text-halo-width': 1.5,
      },
    },
    {
      id: 'sat-road-label',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 13,
      layout: {
        'symbol-placement': 'line',
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': 11,
      },
      paint: {
        'text-color': '#F8FAFC',
        'text-halo-color': 'rgba(2, 6, 23, 0.88)',
        'text-halo-width': 1.6,
      },
    },
    {
      id: 'sat-place-label',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']],
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 3, 11, 10, 14, 14, 16],
        'text-max-width': 8,
      },
      paint: {
        'text-color': '#FFFFFF',
        'text-halo-color': 'rgba(2, 6, 23, 0.9)',
        'text-halo-width': 2.0,
      },
    },
  ],
};

/**
 * Primary basemap style (OpenFreeMap vector + CARTO Dark + Esri Satellite Hybrid).
 */
export function resolveMapStyle(theme: MapTheme): string | StyleSpecification {
  switch (theme) {
    case 'light':
      return 'https://tiles.openfreemap.org/styles/positron';
    case 'detailed':
      return 'https://tiles.openfreemap.org/styles/liberty';
    case 'dark':
      return 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
    case 'satellite':
      return SATELLITE_HYBRID_STYLE;
  }
}

/**
 * Tier-2 Vector Failover Style (CARTO Global Fastly CDN) if OpenFreeMap is blocked or slow.
 */
export function resolveFallbackVectorStyle(theme: MapTheme): string | StyleSpecification {
  switch (theme) {
    case 'light':
      return 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
    case 'detailed':
      return 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json';
    case 'dark':
      return 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
    case 'satellite':
      return resolveInlineRasterStyle('satellite');
  }
}

/**
 * Tier-3 Inline Split Raster Style (Esri ArcGIS keyless base + transparent reference label overlay).
 * Requires ZERO external style JSON fetches and ZERO API keys, while interleaving
 * the thermal heatmap strictly below crisp city/road labels.
 */
export function resolveInlineRasterStyle(theme: MapTheme): StyleSpecification {
  const dark = isDarkMapTheme(theme);
  const baseTiles =
    theme === 'satellite'
      ? [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ]
      : theme === 'detailed'
      ? [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        ]
      : dark
      ? [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        ]
      : [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        ];

  const labelTiles =
    theme === 'satellite'
      ? [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        ]
      : dark
      ? [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        ]
      : [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        ];

  const baseMaxZoom = theme === 'satellite' || theme === 'detailed' ? 18 : 16;

  return {
    version: 8,
    name: `Tarsier Raster Fallback (${theme})`,
    sources: {
      'tarsier-raster-base-src': {
        type: 'raster',
        tiles: baseTiles,
        tileSize: 256,
        maxzoom: baseMaxZoom,
      },
      'tarsier-raster-labels-src': {
        type: 'raster',
        tiles: labelTiles,
        tileSize: 256,
        maxzoom: 16,
      },
    },
    layers: [
      {
        id: 'tarsier-raster-bg',
        type: 'background',
        paint: {
          'background-color': dark ? '#0F172A' : '#E8ECEF',
        },
      },
      {
        id: 'tarsier-raster-base',
        type: 'raster',
        source: 'tarsier-raster-base-src',
      },
      {
        id: RASTER_LABELS_LAYER_ID,
        type: 'raster',
        source: 'tarsier-raster-labels-src',
      },
    ],
  };
}
