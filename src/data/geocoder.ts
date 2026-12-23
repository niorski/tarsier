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

/** Shown before anything is typed. */
export const FEATURED_CITIES: readonly GeocodeMatch[] = (
  [
    ['Manila', 14.5995, 120.9842],
    ['Quezon City', 14.6507, 121.0494],
    ['Caloocan', 14.6566, 120.984],
    ['Makati', 14.5547, 121.0244],
    ['Pasig', 14.5764, 121.0851],
    ['Taguig', 14.5176, 121.0509],
  ] as const
).map(([name, lat, lng]) => ({
  id: `preset-${name.toLowerCase().replace(' ', '-')}`,
  name,
  subtitle: 'Metro Manila',
  lat,
  lng,
  zoomHint: 13,
  source: 'preset' as const,
}));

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
