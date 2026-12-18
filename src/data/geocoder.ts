export interface GeocodeMatch {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lng: number;
  elevationM?: number;
  zoomHint: number;
  source: 'coordinates' | 'open-meteo' | 'nominatim' | 'preset';
}

export const FEATURED_CITIES: readonly GeocodeMatch[] = [
  {
    id: 'preset-manila',
    name: 'Manila',
    subtitle: 'Tropical Coastal Megacity • Philippines',
    lat: 14.5995,
    lng: 120.9842,
    elevationM: 12,
    zoomHint: 11,
    source: 'preset',
  },
  {
    id: 'preset-tokyo',
    name: 'Tokyo',
    subtitle: 'High-Density Urban Canyon • Japan',
    lat: 35.6812,
    lng: 139.7671,
    elevationM: 36,
    zoomHint: 12,
    source: 'preset',
  },
  {
    id: 'preset-phoenix',
    name: 'Phoenix',
    subtitle: 'Arid Desert Heat Basin • USA',
    lat: 33.4484,
    lng: -112.074,
    elevationM: 331,
    zoomHint: 11,
    source: 'preset',
  },
  {
    id: 'preset-singapore',
    name: 'Singapore',
    subtitle: 'Equatorial Biophilic Metro • Singapore',
    lat: 1.3521,
    lng: 103.8198,
    elevationM: 15,
    zoomHint: 12,
    source: 'preset',
  },
  {
    id: 'preset-paris',
    name: 'Paris',
    subtitle: 'Temperate European UHI Core • France',
    lat: 48.8566,
    lng: 2.3522,
    elevationM: 35,
    zoomHint: 12,
    source: 'preset',
  },
  {
    id: 'preset-reykjavik',
    name: 'Reykjavik',
    subtitle: 'Subpolar Coastal Wind • Iceland',
    lat: 64.1466,
    lng: -21.9426,
    elevationM: 14,
    zoomHint: 11,
    source: 'preset',
  },
];

function parseCoordinateQuery(query: string): GeocodeMatch | null {
  const match = query
    .trim()
    .match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -85 ||
    lat > 85 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return {
    id: `coord-${lat.toFixed(4)}-${lng.toFixed(4)}`,
    name: `${lat.toFixed(4)}°, ${lng.toFixed(4)}°`,
    subtitle: 'Direct Geographic Coordinates',
    lat,
    lng,
    zoomHint: 13,
    source: 'coordinates',
  };
}

interface OpenMeteoGeoResult {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  elevation?: number;
  country?: string;
  admin1?: string;
  feature_code?: string;
}

interface NominatimResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
  type?: string;
}

/**
 * Queries Open-Meteo Geocoding first (fast, includes elevation) and falls back
 * to OpenStreetMap Nominatim for finer neighborhood/street-level lookups.
 */
export async function searchLocations(
  query: string,
  signal?: AbortSignal
): Promise<GeocodeMatch[]> {
  const trimmed = query.trim();
  if (!trimmed) return [...FEATURED_CITIES];

  const coordMatch = parseCoordinateQuery(trimmed);
  if (coordMatch) return [coordMatch];

  const results: GeocodeMatch[] = [];

  try {
    const omUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      trimmed
    )}&count=6&language=en&format=json`;
    const res = await fetch(omUrl, { signal });
    if (res.ok) {
      const json = (await res.json()) as { results?: OpenMeteoGeoResult[] };
      for (const r of json.results ?? []) {
        const parts = [r.admin1, r.country].filter(Boolean);
        results.push({
          id: `om-${r.id}`,
          name: r.name,
          subtitle: parts.join(' • ') || 'Global Location',
          lat: r.latitude,
          lng: r.longitude,
          elevationM: r.elevation,
          zoomHint: r.feature_code?.startsWith('PPL') ? 12 : 10,
          source: 'open-meteo',
        });
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
  }

  if (results.length < 2) {
    try {
      const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
        trimmed
      )}&format=json&limit=4`;
      const res = await fetch(nomUrl, {
        signal,
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const items = (await res.json()) as NominatimResult[];
        for (const item of items) {
          const lat = Number(item.lat);
          const lng = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          const segments = item.display_name.split(',').map((s) => s.trim());
          results.push({
            id: `nom-${item.place_id}`,
            name: segments[0] ?? item.display_name,
            subtitle: segments.slice(1, 4).join(', '),
            lat,
            lng,
            zoomHint: 13,
            source: 'nominatim',
          });
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }
  }

  return results.slice(0, 7);
}
