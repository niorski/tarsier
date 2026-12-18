import type { StyleSpecification } from 'maplibre-gl';
import type { MapTheme } from './BasemapAdapter';

export const OPENFREEMAP_TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
export const TERRARIUM_DEM_TILES = [
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
];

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
