const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MAX_MERCATOR_LAT = 85.05112878;

/**
 * Monotonic South-to-North Web Mercator Y coordinate (radians).
 * Row 0 = South (mySouth), Row H-1 = North (myNorth).
 */
export function latToMercatorY(latDeg: number): number {
  const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, latDeg));
  const latRad = clamped * DEG_TO_RAD;
  return Math.log(Math.tan(Math.PI / 4 + latRad / 2));
}

export function mercatorYToLat(my: number): number {
  const latRad = 2 * Math.atan(Math.exp(my)) - Math.PI / 2;
  return latRad * RAD_TO_DEG;
}

/**
 * Bilinear interpolation on a row-major Float32Array scalar grid whose rows
 * are uniformly spaced in Web Mercator Y from south (row 0) to north (row height-1).
 */
export function interpolateBilinearMercator(
  grid: Float32Array,
  width: number,
  height: number,
  bounds: readonly [number, number, number, number], // [west, south, east, north]
  lng: number,
  lat: number
): number | null {
  if (width < 2 || height < 2 || grid.length < width * height) return null;
  const [west, south, east, north] = bounds;
  if (lng < west || lng > east || lat < south || lat > north) return null;

  const u = (lng - west) / Math.max(1e-9, east - west);
  const mySouth = latToMercatorY(south);
  const myNorth = latToMercatorY(north);
  const myTarget = latToMercatorY(lat);
  const v = (myTarget - mySouth) / Math.max(1e-9, myNorth - mySouth);

  const gx = Math.max(0, Math.min(width - 1, u * (width - 1)));
  const gy = Math.max(0, Math.min(height - 1, v * (height - 1)));

  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);

  const tx = gx - x0;
  const ty = gy - y0;

  const v00 = grid[y0 * width + x0]!;
  const v10 = grid[y0 * width + x1]!;
  const v01 = grid[y1 * width + x0]!;
  const v11 = grid[y1 * width + x1]!;

  if (
    !Number.isFinite(v00) ||
    !Number.isFinite(v10) ||
    !Number.isFinite(v01) ||
    !Number.isFinite(v11)
  ) {
    // Nearest valid corner fallback near NaN coastal/missing boundary
    const candidates = [v00, v10, v01, v11].filter((val) => Number.isFinite(val));
    if (candidates.length === 0) return null;
    return candidates.reduce((acc, c) => acc + c, 0) / candidates.length;
  }

  const top = v00 * (1 - tx) + v10 * tx;
  const bottom = v01 * (1 - tx) + v11 * tx;
  return top * (1 - ty) + bottom * ty;
}

export interface ContourFeature {
  type: 'Feature';
  properties: {
    value: number;
    label: string;
  };
  geometry: {
    type: 'LineString';
    coordinates: Array<[number, number]>;
  };
}

export interface ContourCollection {
  type: 'FeatureCollection';
  features: ContourFeature[];
}

function interpEdge(
  xA: number,
  yA: number,
  valA: number,
  xB: number,
  yB: number,
  valB: number,
  level: number
): [number, number] {
  const denom = valB - valA;
  const t = Math.abs(denom) < 1e-6 ? 0.5 : Math.max(0, Math.min(1, (level - valA) / denom));
  return [xA + (xB - xA) * t, yA + (yB - yA) * t];
}

/**
 * Marching Squares contour extractor emitting GeoJSON LineString segments
 * aligned to the uniform Mercator Y weather grid.
 */
export function generateIsolineContours(
  grid: Float32Array,
  width: number,
  height: number,
  bounds: readonly [number, number, number, number],
  levels: readonly number[]
): ContourCollection {
  const features: ContourFeature[] = [];
  if (width < 2 || height < 2 || grid.length < width * height) {
    return { type: 'FeatureCollection', features };
  }

  const [west, south, east, north] = bounds;
  const mySouth = latToMercatorY(south);
  const myNorth = latToMercatorY(north);

  const lons = new Float64Array(width);
  const lats = new Float64Array(height);
  for (let x = 0; x < width; x++) {
    lons[x] = west + (x / (width - 1)) * (east - west);
  }
  for (let y = 0; y < height; y++) {
    const my = mySouth + (y / (height - 1)) * (myNorth - mySouth);
    lats[y] = mercatorYToLat(my);
  }

  for (const level of levels) {
    for (let y = 0; y < height - 1; y++) {
      const lat0 = lats[y]!;
      const lat1 = lats[y + 1]!;
      for (let x = 0; x < width - 1; x++) {
        const lon0 = lons[x]!;
        const lon1 = lons[x + 1]!;

        // Cell corners: bl(0,0), br(1,0), tr(1,1), tl(0,1)
        const bl = grid[y * width + x]!;
        const br = grid[y * width + x + 1]!;
        const tr = grid[(y + 1) * width + x + 1]!;
        const tl = grid[(y + 1) * width + x]!;

        if (
          !Number.isFinite(bl) ||
          !Number.isFinite(br) ||
          !Number.isFinite(tr) ||
          !Number.isFinite(tl)
        ) {
          continue;
        }

        const mask =
          (bl >= level ? 1 : 0) |
          (br >= level ? 2 : 0) |
          (tr >= level ? 4 : 0) |
          (tl >= level ? 8 : 0);

        if (mask === 0 || mask === 15) continue;

        const bottom = (): [number, number] => interpEdge(lon0, lat0, bl, lon1, lat0, br, level);
        const right = (): [number, number] => interpEdge(lon1, lat0, br, lon1, lat1, tr, level);
        const top = (): [number, number] => interpEdge(lon0, lat1, tl, lon1, lat1, tr, level);
        const left = (): [number, number] => interpEdge(lon0, lat0, bl, lon0, lat1, tl, level);

        const pushSeg = (p1: [number, number], p2: [number, number]) => {
          features.push({
            type: 'Feature',
            properties: { value: level, label: `${level}°` },
            geometry: { type: 'LineString', coordinates: [p1, p2] },
          });
        };

        switch (mask) {
          case 1:
          case 14:
            pushSeg(left(), bottom());
            break;
          case 2:
          case 13:
            pushSeg(bottom(), right());
            break;
          case 3:
          case 12:
            pushSeg(left(), right());
            break;
          case 4:
          case 11:
            pushSeg(right(), top());
            break;
          case 5: {
            const center = 0.25 * (bl + br + tr + tl);
            if (center >= level) {
              pushSeg(left(), top());
              pushSeg(bottom(), right());
            } else {
              pushSeg(left(), bottom());
              pushSeg(top(), right());
            }
            break;
          }
          case 6:
          case 9:
            pushSeg(bottom(), top());
            break;
          case 7:
          case 8:
            pushSeg(left(), top());
            break;
          case 10: {
            const center = 0.25 * (bl + br + tr + tl);
            if (center >= level) {
              pushSeg(left(), bottom());
              pushSeg(top(), right());
            } else {
              pushSeg(left(), top());
              pushSeg(bottom(), right());
            }
            break;
          }
        }
      }
    }
  }

  return { type: 'FeatureCollection', features };
}
