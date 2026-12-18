import type { GeoJSONFeature, Map as MapLibreMap } from 'maplibre-gl';
import { latToMercatorY, mercatorYToLat } from '../thermal/interpolate';
import type { BuildingFootprint, UrbanMorphologyCell } from '../thermal/types';
import { RURAL_OPEN_MORPHOLOGY } from '../thermal/uhi';
import type { UrbanMorphologyGridPayload } from '../thermal/workerTypes';

const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 111_320;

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

function findVectorSource(map: MapLibreMap): { sourceId: string; buildingLayer: string } | null {
  const style = map.getStyle();
  if (!style?.sources) return null;
  if ('openmaptiles' in style.sources) return { sourceId: 'openmaptiles', buildingLayer: 'building' };
  if ('hc-openfreemap' in style.sources) return { sourceId: 'hc-openfreemap', buildingLayer: 'building' };
  if ('protomaps' in style.sources) return { sourceId: 'protomaps', buildingLayer: 'buildings' };
  if ('carto' in style.sources) return { sourceId: 'carto', buildingLayer: 'building' };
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
    cls.includes('golf')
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

/**
 * Queries real loaded vector tile features (buildings, landuse, landcover, park, water)
 * to populate UrbanMorphologyCell descriptors for UHI & SVF physics without extra HTTP calls.
 */
export function sampleMorphologyAtLngLat(
  map: MapLibreMap,
  lngLat: [number, number]
): UrbanMorphologyCell {
  const zoom = map.getZoom();
  if (zoom < 8) {
    return { ...RURAL_OPEN_MORPHOLOGY, hasVectorDetail: false };
  }

  const pt = map.project(lngLat);
  const boxPx = zoom >= 13 ? 42 : zoom >= 11 ? 32 : 24;
  const bbox: [[number, number], [number, number]] = [
    [pt.x - boxPx, pt.y - boxPx],
    [pt.x + boxPx, pt.y + boxPx],
  ];

  // Query rendered features across style layers when visible, plus source features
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
      const cls = String((f.properties as Record<string, unknown> | undefined)?.class ?? '');
      const kind = String((f.properties as Record<string, unknown> | undefined)?.kind ?? '');
      const landCls = cls || kind;
      if (sl === 'building' || sl === 'buildings' || f.layer?.id.includes('building')) {
        hasVectorDetail = true;
        buildingCount++;
        const { heightM } = extractBuildingHeightM(f);
        heightSum += heightM;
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

  // Also query vector source directly when zoom >= 12 in case building layer is subtle
  if (vecSource && zoom >= 12 && buildingCount === 0) {
    try {
      const bFeatures = map.querySourceFeatures(vecSource.sourceId, {
        sourceLayer: vecSource.buildingLayer,
      });
      const radiusDeg = 0.0028;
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

  // Convert pixel box to physical ground area for density estimation
  const metersPerPx =
    (156543.03392 * Math.cos(lngLat[1] * DEG_TO_RAD)) / Math.pow(2, zoom);
  const sampleAreaM2 = Math.max(4000, Math.pow(boxPx * 2 * metersPerPx, 2));

  let buildingDensity = 0;
  if (buildingAreaSum > 0) {
    buildingDensity = Math.max(0, Math.min(0.68, buildingAreaSum / sampleAreaM2));
  } else if (buildingCount > 0) {
    buildingDensity = Math.min(0.55, (buildingCount * 380) / sampleAreaM2);
  } else if (hasUrbanLanduse) {
    buildingDensity = 0.16;
  }

  const meanHeightM = buildingCount > 0 ? heightSum / buildingCount : hasUrbanLanduse ? 8.5 : 0;
  const vegetationFraction = hasPark ? 0.65 : buildingDensity < 0.08 && !hasUrbanLanduse ? 0.48 : 0.12;
  const waterFraction = hasWater ? 0.45 : 0;
  const imperviousFraction = Math.max(
    0.05,
    Math.min(
      0.88,
      buildingDensity * 1.15 + (hasUrbanLanduse ? 0.38 : 0.08) - vegetationFraction * 0.4 - waterFraction * 0.5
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
    hasVectorDetail,
  };
}

/**
 * Samples a WxH grid of UrbanMorphologyCells aligned to the uniform Mercator Y weather grid.
 */
export function sampleMorphologyGrid(
  map: MapLibreMap,
  bounds: [number, number, number, number],
  width: number,
  height: number
): UrbanMorphologyGridPayload {
  const [west, south, east, north] = bounds;
  const mySouth = latToMercatorY(south);
  const myNorth = latToMercatorY(north);

  const cells: UrbanMorphologyCell[] = new Array(width * height);
  for (let y = 0; y < height; y++) {
    const ty = height > 1 ? y / (height - 1) : 0.5;
    const lat = mercatorYToLat(mySouth + ty * (myNorth - mySouth));
    for (let x = 0; x < width; x++) {
      const tx = width > 1 ? x / (width - 1) : 0.5;
      const lng = west + tx * (east - west);
      cells[y * width + x] = sampleMorphologyAtLngLat(map, [lng, lat]);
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
  limit = 220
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
      out.push({
        id: String(f.id ?? key),
        ring,
        heightM,
        minHeightM,
      });
      if (out.length >= limit) break;
    }
  } catch {
    return [];
  }
  return out;
}
