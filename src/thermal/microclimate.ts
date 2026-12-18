import type { BuildingFootprint, MicroclimateRayResult, SolarPosition } from './types';

const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 111_320;

function metersPerDegLng(latDeg: number): number {
  return Math.max(1e-5, METERS_PER_DEG_LAT * Math.cos(latDeg * DEG_TO_RAD));
}

/**
 * Converts delta [lng, lat] relative to origin into local East/North meters.
 */
function toLocalMeters(
  lng: number,
  lat: number,
  originLng: number,
  originLat: number,
  mPerDegLng: number
): [number, number] {
  return [(lng - originLng) * mPerDegLng, (lat - originLat) * METERS_PER_DEG_LAT];
}

/**
 * Returns ray distance t >= 0 from origin (0,0) in direction (dx, dy) to segment AB, or null.
 */
function raySegmentIntersect(
  dx: number,
  dy: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number | null {
  const sx = bx - ax;
  const sy = by - ay;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-9) return null;
  const t = (ax * sy - ay * sx) / denom;
  const u = (ax * dy - ay * dx) / denom;
  if (t >= 0.05 && u >= 0 && u <= 1) {
    return t;
  }
  return null;
}

function pointInRing(px: number, py: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0];
    const yi = ring[i]![1];
    const xj = ring[j]![0];
    const yj = ring[j]![1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Pure 2.5D/3D urban geometry raycaster around a target coordinate.
 * Evaluates:
 * 1) Direct solar occlusion f_sun (0 if a building casts shadow onto target, else 1)
 * 2) Hemispherical Sky View Factor (svf) via 16-azimuth horizon elevation sweep
 */
export function computeBuildingShadowAndSVF(
  targetLng: number,
  targetLat: number,
  buildings: readonly BuildingFootprint[],
  solarPos: SolarPosition,
  pedestrianHeightM = 1.1
): MicroclimateRayResult {
  if (buildings.length === 0) {
    return {
      fSun: solarPos.isDaylight ? 1 : 0,
      svf: 1.0,
      inBuildingShadow: false,
      castingBuildingHeightM: null,
    };
  }

  const mLng = metersPerDegLng(targetLat);
  const localBuildings = buildings.map((b) => ({
    heightM: b.heightM,
    ringMeters: b.ring.map(([lng, lat]) => toLocalMeters(lng, lat, targetLng, targetLat, mLng)),
  }));

  // If point falls directly inside a rooftop footprint, treat roof as open sky (svf high)
  const insideAnyBuilding = localBuildings.some((b) => pointInRing(0, 0, b.ringMeters));

  // 16-azimuth horizon sweep for Sky View Factor (Steyn / Johnson & Watson canyon SVF)
  const numAzimuths = 16;
  let sinSqSum = 0;
  for (let a = 0; a < numAzimuths; a++) {
    const angleRad = (a / numAzimuths) * 2 * Math.PI;
    const dx = Math.sin(angleRad);
    const dy = Math.cos(angleRad);
    let maxHorizonRad = 0;

    for (const b of localBuildings) {
      if (b.heightM <= pedestrianHeightM) continue;
      for (let i = 0; i < b.ringMeters.length - 1; i++) {
        const p1 = b.ringMeters[i]!;
        const p2 = b.ringMeters[i + 1]!;
        const dist = raySegmentIntersect(dx, dy, p1[0], p1[1], p2[0], p2[1]);
        if (dist !== null && dist < 180) {
          const elevAngle = Math.atan2(b.heightM - pedestrianHeightM, Math.max(1.5, dist));
          if (elevAngle > maxHorizonRad) {
            maxHorizonRad = elevAngle;
          }
        }
      }
    }
    const s = Math.sin(maxHorizonRad);
    sinSqSum += s * s;
  }

  const svfRaw = 1 - sinSqSum / numAzimuths;
  const svf = insideAnyBuilding ? Math.max(0.82, svfRaw) : Math.max(0.15, Math.min(1.0, svfRaw));

  // Direct solar beam raycast toward sun azimuth
  if (!solarPos.isDaylight || solarPos.altitudeDeg <= 0.5) {
    return {
      fSun: 0,
      svf,
      inBuildingShadow: false,
      castingBuildingHeightM: null,
    };
  }

  const sunAzRad = solarPos.azimuthDeg * DEG_TO_RAD;
  const sunDx = Math.sin(sunAzRad);
  const sunDy = Math.cos(sunAzRad);
  const tanAlt = Math.tan(Math.max(1, solarPos.altitudeDeg) * DEG_TO_RAD);

  let inBuildingShadow = false;
  let castingHeight: number | null = null;

  if (!insideAnyBuilding) {
    for (const b of localBuildings) {
      if (b.heightM <= pedestrianHeightM) continue;
      const effectiveShadowLen = (b.heightM - pedestrianHeightM) / tanAlt;
      if (effectiveShadowLen < 0.5) continue;

      for (let i = 0; i < b.ringMeters.length - 1; i++) {
        const p1 = b.ringMeters[i]!;
        const p2 = b.ringMeters[i + 1]!;
        const dist = raySegmentIntersect(sunDx, sunDy, p1[0], p1[1], p2[0], p2[1]);
        if (dist !== null && dist <= effectiveShadowLen) {
          inBuildingShadow = true;
          if (castingHeight === null || b.heightM > castingHeight) {
            castingHeight = b.heightM;
          }
        }
      }
    }
  }

  return {
    fSun: inBuildingShadow ? 0 : 1,
    svf,
    inBuildingShadow,
    castingBuildingHeightM: castingHeight,
  };
}

/**
 * Projects 3D building footprints into ground shadow GeoJSON polygons
 * opposite the current solar azimuth for real-time 3D shadow rendering.
 */
export function projectBuildingShadowsGeoJSON(
  buildings: readonly BuildingFootprint[],
  solarPos: SolarPosition
): {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: { heightM: number };
    geometry: { type: 'Polygon'; coordinates: Array<Array<[number, number]>> };
  }>;
} {
  if (!solarPos.isDaylight || solarPos.altitudeDeg < 4 || buildings.length === 0) {
    return { type: 'FeatureCollection', features: [] };
  }

  const shadowAzRad = ((solarPos.azimuthDeg + 180) % 360) * DEG_TO_RAD;
  const dirEast = Math.sin(shadowAzRad);
  const dirNorth = Math.cos(shadowAzRad);
  const tanAlt = Math.tan(Math.max(4, solarPos.altitudeDeg) * DEG_TO_RAD);

  const features: Array<{
    type: 'Feature';
    properties: { heightM: number };
    geometry: { type: 'Polygon'; coordinates: Array<Array<[number, number]>> };
  }> = [];

  for (const b of buildings) {
    if (b.heightM < 3 || b.ring.length < 4) continue;
    const refPoint = b.ring[0]!;
    const mLng = metersPerDegLng(refPoint[1]);
    const shadowLengthM = Math.min(130, (b.heightM - b.minHeightM) / tanAlt);
    if (shadowLengthM < 1.2) continue;

    const dLng = (dirEast * shadowLengthM) / mLng;
    const dLat = (dirNorth * shadowLengthM) / METERS_PER_DEG_LAT;

    // Build shadow footprint strips for each edge of the building extruded along shadow vector
    for (let i = 0; i < b.ring.length - 1; i++) {
      const a = b.ring[i]!;
      const c = b.ring[i + 1]!;
      const poly: Array<[number, number]> = [
        [a[0], a[1]],
        [c[0], c[1]],
        [c[0] + dLng, c[1] + dLat],
        [a[0] + dLng, a[1] + dLat],
        [a[0], a[1]],
      ];
      features.push({
        type: 'Feature',
        properties: { heightM: b.heightM },
        geometry: { type: 'Polygon', coordinates: [poly] },
      });
    }
  }

  return { type: 'FeatureCollection', features };
}
