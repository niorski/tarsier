import type { GeoJSONFeature, Map as MapLibreMap } from 'maplibre-gl';
import { latToMercatorY, mercatorYToLat } from '../thermal/interpolate';
import type { BuildingFootprint, UrbanMorphologyCell } from '../thermal/types';
import { RURAL_OPEN_MORPHOLOGY } from '../thermal/uhi';
import type { UrbanMorphologyGridPayload } from '../thermal/workerTypes';

const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 111_320;
const SAMPLE_RADIUS_M = 650;
const INSPECT_RADIUS_M = 260;

// Persistent coordinate-keyed cache so panning/resizing never flips or loses sampled city morphology
const morphologyCoordCache = new Map<string, UrbanMorphologyCell>();
const MAX_MORPH_CACHE = 2000;

function extractPolygonRing(feature: GeoJSONFeature): Array<[number, number]> | null {
  const geom = feature.geometry;
  if (geom.type === 'Polygon') {
    const firstRing = geom.coordinates[0];
    if (!firstRing || firstRing.length < 4) return null;
    return firstRing.map((pt: number[]) => [pt[0]!, pt[1]!]);
  }
  if (geom.type === 'MultiPolygon') {
    const firstPoly = geom.coordinates[0]?.[0];
    if (!firstPoly || firstPoly.length < 4) return null;
    return firstPoly.map((pt: number[]) => [pt[0]!, pt[1]!]);
  }
  return null;
}

function extractBuildingHeightM(feature: GeoJSONFeature): { heightM: number; minHeightM: number } {
  const p = (feature.properties ?? {}) as Record<string, unknown>;
  const renderHeight = typeof p.render_height === 'number' ? p.render_height : null;
  const height = typeof p.height === 'number' ? p.height : null;
  const levels = typeof p.levels === 'number' ? p.levels : null;
  const minH = typeof p.render_min_height === 'number' ? p.render_min_height : 0;

  const h = renderHeight ?? height ?? (levels ? levels * 3.4 : 11);
  return {
    heightM: Math.max(3, Math.min(450, h)),
    minHeightM: Math.max(0, minH),
  };
}

function ringCentroid(ring: Array<[number, number]>): [number, number] {
  let sx = 0;
  let sy = 0;
  const count = Math.max(1, ring.length - 1);
  for (let i = 0; i < count; i++) {
    sx += ring[i]![0];
    sy += ring[i]![1];
  }
  return [sx / count, sy / count];
}

function approxRingAreaM2(ring: Array<[number, number]>): number {
  if (ring.length < 4) return 0;
  const refLat = ring[0]![1];
  const mLng = METERS_PER_DEG_LAT * Math.cos(refLat * DEG_TO_RAD);
  let area = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const x1 = ring[i]![0] * mLng;
    const y1 = ring[i]![1] * METERS_PER_DEG_LAT;
    const x2 = ring[i + 1]![0] * mLng;
    const y2 = ring[i + 1]![1] * METERS_PER_DEG_LAT;
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) * 0.5;
}

function findVectorSource(map: MapLibreMap): { sourceId: string; buildingLayer: string; isProtomaps: boolean } | null {
  const style = map.getStyle();
  if (!style?.sources) return null;
  if ('openmaptiles' in style.sources) {
    return { sourceId: 'openmaptiles', buildingLayer: 'building', isProtomaps: false };
  }
  if ('hc-openfreemap' in style.sources) {
    return { sourceId: 'hc-openfreemap', buildingLayer: 'building', isProtomaps: false };
  }
  if ('protomaps' in style.sources) {
    return { sourceId: 'protomaps', buildingLayer: 'buildings', isProtomaps: true };
  }
  if ('carto' in style.sources) {
    return { sourceId: 'carto', buildingLayer: 'building', isProtomaps: false };
  }
  return null;
}

function isParkOrGreenClass(cls: string): boolean {
  return (
    cls.includes('park') ||
    cls.includes('grass') ||
    cls.includes('wood') ||
    cls.includes('forest') ||
    cls.includes('garden') ||
    cls.includes('meadow') ||
    cls.includes('farmland') ||
    cls.includes('cemetery') ||
    cls.includes('pitch') ||
    cls.includes('golf') ||
    cls.includes('wetland') ||
    cls.includes('nature_reserve') ||
    cls.includes('recreation_ground')
  );
}

function isImperviousClass(cls: string): boolean {
  return (
    cls.includes('commercial') ||
    cls.includes('industrial') ||
    cls.includes('residential') ||
    cls.includes('retail') ||
    cls.includes('railway') ||
    cls.includes('suburb') ||
    cls.includes('city') ||
    cls.includes('aerodrome') ||
    cls.includes('parking')
  );
}

function computeMorphologyFromCounts(
  buildingCount: number,
  buildingAreaSum: number,
  heightSum: number,
  hasPark: boolean,
  hasWater: boolean,
  hasUrbanLanduse: boolean,
  hasVectorDetail: boolean,
  sampleAreaM2: number
): UrbanMorphologyCell {
  if (!hasVectorDetail) {
    return { ...RURAL_OPEN_MORPHOLOGY, hasVectorDetail: false };
  }

  let buildingDensity = 0;
  if (buildingAreaSum > 0) {
    buildingDensity = Math.max(0, Math.min(0.68, buildingAreaSum / sampleAreaM2));
  } else if (buildingCount > 0) {
    buildingDensity = Math.min(0.55, (buildingCount * 380) / sampleAreaM2);
  } else if (hasUrbanLanduse) {
    buildingDensity = 0.16;
  }

  const meanHeightM = buildingCount > 0 ? heightSum / buildingCount : hasUrbanLanduse ? 8.5 : 0;
  const vegetationFraction = hasPark
    ? 0.72
    : buildingDensity < 0.08 && !hasUrbanLanduse && !hasWater
    ? 0.45
    : 0.1;
  const waterFraction = hasWater ? 0.48 : 0;
  const imperviousFraction = Math.max(
    0.05,
    Math.min(
      0.88,
      buildingDensity * 1.15 +
        (hasUrbanLanduse ? 0.38 : 0.06) -
        vegetationFraction * 0.38 -
        waterFraction * 0.5
    )
  );
  const svf = Math.max(
    0.25,
    Math.min(1.0, 1.0 - buildingDensity * 0.72 - Math.min(0.28, (meanHeightM / 60) * buildingDensity))
  );

  return {
    buildingDensity,
    meanHeightM,
    imperviousFraction,
    vegetationFraction,
    waterFraction,
    svf,
    hasVectorDetail: true,
  };
}

/**
 * Samples vector tile features at a fixed physical radius (260 m) around targetLngLat
 * for point inspection so clicking the same block at zoom 12 vs 16 measures the same area.
 */
export function sampleMorphologyAtLngLat(
  map: MapLibreMap,
  lngLat: [number, number]
): UrbanMorphologyCell {
  const zoom = map.getZoom();
  if (zoom < 10) {
    return { ...RURAL_OPEN_MORPHOLOGY, hasVectorDetail: false };
  }

  const metersPerPx =
    (156543.03392 * Math.cos(lngLat[1] * DEG_TO_RAD)) / Math.pow(2, zoom);
  // Fixed physical radius (260 m) clamped to [14, 56] px for viewport-zoom consistency
  const boxPx = Math.max(14, Math.min(56, Math.round(INSPECT_RADIUS_M / Math.max(0.2, metersPerPx))));

  const pt = map.project(lngLat);
  const bbox: [[number, number], [number, number]] = [
    [pt.x - boxPx, pt.y - boxPx],
    [pt.x + boxPx, pt.y + boxPx],
  ];

  const vecSource = findVectorSource(map);
  let buildingCount = 0;
  let heightSum = 0;
  let buildingAreaSum = 0;
  let hasPark = false;
  let hasWater = false;
  let hasUrbanLanduse = false;
  let hasVectorDetail = false;

  try {
    const rendered = map.queryRenderedFeatures(bbox);
    for (const f of rendered) {
      const sl = (f as unknown as { sourceLayer?: string }).sourceLayer ?? '';
      const props = f.properties as Record<string, unknown> | undefined;
      const landCls = String(props?.class ?? props?.kind ?? '');
      if (sl === 'building' || sl === 'buildings' || f.layer?.id.includes('building')) {
        hasVectorDetail = true;
        buildingCount++;
        heightSum += extractBuildingHeightM(f).heightM;
        const ring = extractPolygonRing(f);
        if (ring) buildingAreaSum += Math.min(8000, approxRingAreaM2(ring));
      } else if (sl === 'water' || sl === 'waterway' || f.layer?.id.includes('water')) {
        hasVectorDetail = true;
        hasWater = true;
      } else if (sl === 'park' || sl === 'landcover' || sl === 'landuse') {
        hasVectorDetail = true;
        if (sl === 'park' || isParkOrGreenClass(landCls)) {
          hasPark = true;
        } else if (isImperviousClass(landCls)) {
          hasUrbanLanduse = true;
        }
      }
    }
  } catch {
    // Fallback below if style is still loading
  }

  if (vecSource && zoom >= 12 && buildingCount === 0) {
    try {
      const bFeatures = map.querySourceFeatures(vecSource.sourceId, {
        sourceLayer: vecSource.buildingLayer,
      });
      const radiusDeg = INSPECT_RADIUS_M / METERS_PER_DEG_LAT;
      for (const f of bFeatures) {
        const ring = extractPolygonRing(f);
        if (!ring) continue;
        const [cx, cy] = ringCentroid(ring);
        if (Math.abs(cx - lngLat[0]) < radiusDeg && Math.abs(cy - lngLat[1]) < radiusDeg) {
          hasVectorDetail = true;
          buildingCount++;
          heightSum += extractBuildingHeightM(f).heightM;
          buildingAreaSum += Math.min(6000, approxRingAreaM2(ring));
          if (buildingCount >= 45) break;
        }
      }
    } catch {
      // Ignore source query error during style transitions
    }
  }

  const sampleAreaM2 = Math.max(4000, Math.pow(boxPx * 2 * metersPerPx, 2));
  return computeMorphologyFromCounts(
    buildingCount,
    buildingAreaSum,
    heightSum,
    hasPark,
    hasWater,
    hasUrbanLanduse,
    hasVectorDetail,
    sampleAreaM2
  );
}

interface IndexedFeaturePoint {
  lng: number;
  lat: number;
  kind: 'building' | 'park' | 'water' | 'urban';
  heightM: number;
  areaM2: number;
}

/**
 * Geographic-only, viewport-invariant UrbanMorphologyGrid sampler:
 * - Returns null below zoom 11.5 so regional/global thermal fields stay pure NWP physics.
 * - Queries each loaded vector source layer ONCE (zero 64× queryRenderedFeatures jank!).
 * - Aggregates inside a fixed 650 m physical radius around each World-Locked lattice node.
 * - Caches detailed nodes by geographic lat/lng so panning never wipes or shifts them.
 */
export function sampleMorphologyGrid(
  map: MapLibreMap,
  bounds: [number, number, number, number],
  width: number,
  height: number
): UrbanMorphologyGridPayload | null {
  if (map.getZoom() < 11.5) return null;

  const vecSource = findVectorSource(map);
  if (!vecSource) return null;

  const [west, south, east, north] = bounds;
  const mySouth = latToMercatorY(south);
  const myNorth = latToMercatorY(north);

  // Build spatial bucket index (0.01° ~ 1.1 km) from loaded source features once
  const BUCKET_DEG = 0.01;
  const buckets = new Map<string, IndexedFeaturePoint[]>();
  const pushBucket = (item: IndexedFeaturePoint) => {
    const bx = Math.floor(item.lng / BUCKET_DEG);
    const by = Math.floor(item.lat / BUCKET_DEG);
    const key = `${bx},${by}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(item);
  };

  const ingestLayer = (sourceLayer: string, defaultKind?: 'building' | 'park' | 'water') => {
    try {
      const features = map.querySourceFeatures(vecSource.sourceId, { sourceLayer });
      const limit = Math.min(features.length, 3200);
      for (let i = 0; i < limit; i++) {
        const f = features[i]!;
        const ring = extractPolygonRing(f);
        if (!ring) continue;
        const [cx, cy] = ringCentroid(ring);
        if (cx < west - 0.02 || cx > east + 0.02 || cy < south - 0.02 || cy > north + 0.02) {
          continue;
        }
        if (defaultKind === 'building') {
          pushBucket({
            lng: cx,
            lat: cy,
            kind: 'building',
            heightM: extractBuildingHeightM(f).heightM,
            areaM2: Math.min(8000, approxRingAreaM2(ring)),
          });
        } else if (defaultKind === 'park' || defaultKind === 'water') {
          pushBucket({ lng: cx, lat: cy, kind: defaultKind, heightM: 0, areaM2: 0 });
        } else {
          const props = f.properties as Record<string, unknown> | undefined;
          const cls = String(props?.class ?? props?.kind ?? '');
          if (isParkOrGreenClass(cls)) {
            pushBucket({ lng: cx, lat: cy, kind: 'park', heightM: 0, areaM2: 0 });
          } else if (isImperviousClass(cls)) {
            pushBucket({ lng: cx, lat: cy, kind: 'urban', heightM: 0, areaM2: 0 });
          }
        }
      }
    } catch {
      // Ignore optional missing layers during style transitions
    }
  };

  ingestLayer(vecSource.buildingLayer, 'building');
  ingestLayer('water', 'water');
  ingestLayer('landuse');
  if (!vecSource.isProtomaps) {
    ingestLayer('park', 'park');
    ingestLayer('landcover');
  }

  const cells: UrbanMorphologyCell[] = new Array(width * height);
  const sampleAreaM2 = Math.PI * SAMPLE_RADIUS_M * SAMPLE_RADIUS_M;
  const dLat = SAMPLE_RADIUS_M / METERS_PER_DEG_LAT;

  for (let y = 0; y < height; y++) {
    const ty = height > 1 ? y / (height - 1) : 0.5;
    const lat = mercatorYToLat(mySouth + ty * (myNorth - mySouth));
    const dLng = SAMPLE_RADIUS_M / Math.max(10, METERS_PER_DEG_LAT * Math.cos(lat * DEG_TO_RAD));

    for (let x = 0; x < width; x++) {
      const tx = width > 1 ? x / (width - 1) : 0.5;
      const lng = west + tx * (east - west);
      const cacheKey = `${lat.toFixed(3)},${lng.toFixed(3)}`;

      const bx0 = Math.floor((lng - dLng) / BUCKET_DEG);
      const bx1 = Math.floor((lng + dLng) / BUCKET_DEG);
      const by0 = Math.floor((lat - dLat) / BUCKET_DEG);
      const by1 = Math.floor((lat + dLat) / BUCKET_DEG);

      let buildingCount = 0;
      let heightSum = 0;
      let buildingAreaSum = 0;
      let hasPark = false;
      let hasWater = false;
      let hasUrbanLanduse = false;
      let hasVectorDetail = false;

      for (let by = by0; by <= by1; by++) {
        for (let bx = bx0; bx <= bx1; bx++) {
          const items = buckets.get(`${bx},${by}`);
          if (!items) continue;
          for (const it of items) {
            if (Math.abs(it.lng - lng) > dLng || Math.abs(it.lat - lat) > dLat) continue;
            hasVectorDetail = true;
            if (it.kind === 'building') {
              buildingCount++;
              heightSum += it.heightM;
              buildingAreaSum += it.areaM2;
            } else if (it.kind === 'park') {
              hasPark = true;
            } else if (it.kind === 'water') {
              hasWater = true;
            } else if (it.kind === 'urban') {
              hasUrbanLanduse = true;
            }
          }
        }
      }

      if (hasVectorDetail) {
        const cell = computeMorphologyFromCounts(
          buildingCount,
          buildingAreaSum,
          heightSum,
          hasPark,
          hasWater,
          hasUrbanLanduse,
          true,
          sampleAreaM2
        );
        if (morphologyCoordCache.size >= MAX_MORPH_CACHE) {
          const firstKey = morphologyCoordCache.keys().next().value;
          if (firstKey) morphologyCoordCache.delete(firstKey);
        }
        morphologyCoordCache.set(cacheKey, cell);
        cells[y * width + x] = cell;
      } else {
        const cached = morphologyCoordCache.get(cacheKey);
        cells[y * width + x] = cached ?? { ...RURAL_OPEN_MORPHOLOGY, hasVectorDetail: false };
      }
    }
  }

  return { width, height, cells };
}

/**
 * Extracts nearby 3D building footprints from loaded vector tiles around targetLngLat
 * for exact solar shadow & 16-azimuth SVF raycasting.
 */
export function extractNearbyBuildings(
  map: MapLibreMap,
  lngLat: [number, number],
  radiusM = 160
): BuildingFootprint[] {
  if (map.getZoom() < 13.5) return [];

  const vecSource = findVectorSource(map);
  if (!vecSource) return [];

  const dLat = radiusM / METERS_PER_DEG_LAT;
  const dLng = radiusM / Math.max(10, METERS_PER_DEG_LAT * Math.cos(lngLat[1] * DEG_TO_RAD));

  const seen = new Set<string>();
  const out: BuildingFootprint[] = [];

  try {
    const raw = map.querySourceFeatures(vecSource.sourceId, {
      sourceLayer: vecSource.buildingLayer,
    });
    for (let idx = 0; idx < raw.length; idx++) {
      const f = raw[idx]!;
      const ring = extractPolygonRing(f);
      if (!ring) continue;
      const [cx, cy] = ringCentroid(ring);
      if (Math.abs(cx - lngLat[0]) > dLng || Math.abs(cy - lngLat[1]) > dLat) continue;

      const key = `${cx.toFixed(6)},${cy.toFixed(6)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const { heightM, minHeightM } = extractBuildingHeightM(f);
      out.push({
        id: String(f.id ?? key),
        ring,
        heightM,
        minHeightM,
      });
      if (out.length >= 160) break;
    }
  } catch {
    return [];
  }

  return out;
}

/**
 * Extracts visible viewport buildings for dynamic 3D ground shadow projection at high zoom.
 */
export function extractViewportBuildings(
  map: MapLibreMap,
  limit = 90
): BuildingFootprint[] {
  if (map.getZoom() < 14.5) return [];
  const vecSource = findVectorSource(map);
  if (!vecSource) return [];

  const b = map.getBounds();
  const west = b.getWest();
  const east = b.getEast();
  const south = b.getSouth();
  const north = b.getNorth();

  const seen = new Set<string>();
  const out: BuildingFootprint[] = [];
  try {
    const raw = map.querySourceFeatures(vecSource.sourceId, {
      sourceLayer: vecSource.buildingLayer,
    });
    for (const f of raw) {
      const ring = extractPolygonRing(f);
      if (!ring) continue;
      const [cx, cy] = ringCentroid(ring);
      if (cx < west || cx > east || cy < south || cy > north) continue;

      const key = `${cx.toFixed(6)},${cy.toFixed(6)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const { heightM, minHeightM } = extractBuildingHeightM(f);
      if (heightM < 8) continue;
      out.push({
        id: String(f.id ?? key),
        ring,
        heightM,
        minHeightM,
      });
      if (out.length >= limit * 2) break;
    }
  } catch {
    return [];
  }
  out.sort((a, b2) => b2.heightM - a.heightM);
  return out.slice(0, limit);
}
