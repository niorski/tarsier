/**
 * Metro Manila neighbourhood calculation: combines regional raw weather (nodes ON the weather
 * bounds, rows uniform in Mercator Y) with the ~100 m land grid (values at cell CENTRES of
 * outer-edge bounds). Same physics as `runThermalGridComputation`: raw weather is interpolated
 * to the cell centre, `computeUrbanHeatIsland` gives that cell's own air-temperature effect,
 * minus the effect of the typical metro land cell (the ~9 km forecast already averages over the
 * city, so land data redistributes the forecast instead of warming all of it); the air is warmed
 * at constant vapour pressure, then the chosen metric is computed with the
 * shared functions. Pure TypeScript: no DOM, React, MapLibre or network.
 *
 * Weather interpolation and missing data (same policy as `interpolateBilinearMercator`):
 *   - a cell centre outside the weather bounds is NaN (never extrapolated);
 *   - a weather node is "valid" when Ta, RH and wind are finite (as in the worker);
 *   - all contributing nodes valid: ordinary bilinear;
 *   - some contributing nodes valid: UNWEIGHTED MEAN of the valid ones (the shared function's
 *     fallback). One deliberate difference: nodes with exactly zero weight are ignored, so a cell
 *     sitting exactly on a valid node next to a missing one keeps that node's value;
 *   - no contributing node valid: NaN.
 *
 * Solar altitude is computed on a coarse 9 x 9 lattice spanning the land grid and interpolated
 * bilinearly (the metro is ~30 km wide, so the error is a few thousandths of a degree; see
 * tests/thermal/fine.test.ts). Local solar hour is exact per column.
 */
import { computeApparentTempC, computeHeatIndexC, computeOutdoorWBGTScreeningC } from './indices';
import { latToMercatorY, mercatorYToLat } from './interpolate';
import { computeSolarMRT } from './mrt';
import { dewPointC, rhAtConstantVaporPressure, wetBulbStullC } from './psychrometrics';
import { getSolarPosition } from './solar';
import type { UrbanMorphologyCell } from './types';
import { computeUrbanHeatIsland, type UHIInputs } from './uhi';
import { computeUTCI, isOutsideUtciDomain } from './utci';
import {
  LAND_FRACTION_SCALE,
  type FineFrame,
  type FineFrameRequest,
  type FineGridSpec,
  type FineLandGrid,
  type FinePointSummary,
  type FineReason,
  type FineReasonCode,
} from './fineTypes';
import type { RawWeatherGridPayload } from './workerTypes';

export interface FineSolver {
  land: FineLandGrid;
  /** One hour, one metric. Same physics as runThermalGridComputation. */
  computeFrame(req: Omit<FineFrameRequest, 'type'>): FineFrame;
}

/** A water-dominated cell (water share at or above this) is left out of the "typical" cell. */
export const WATER_DOMINATED_FRACTION = 0.5;
/** Reasons smaller than this air-temperature effect (°C) are not listed. */
export const MIN_REASON_EFFECT_C = 0.05;

const SOLAR_LATTICE = 9;
/** The reference effect is evaluated once per block of cells: weather barely changes within ~1.6 km */
const REFERENCE_BLOCK_CELLS = 16;

// ---------------------------------------------------------------------------------------------
// Land cells
// ---------------------------------------------------------------------------------------------

function frac(v: number): number {
  return Math.min(1, v / LAND_FRACTION_SCALE);
}

/**
 * Sky view factor from density and height, the same relation as `computeMorphologyFromCounts`
 * in src/map/urbanMorphology.ts (not importable from src/thermal; keep the two in step).
 */
export function fineSvf(buildingDensity: number, meanHeightM: number): number {
  return Math.max(
    0.25,
    Math.min(
      1.0,
      1.0 - buildingDensity * 0.72 - Math.min(0.28, (meanHeightM / 60) * buildingDensity)
    )
  );
}

function cellMorphology(land: FineLandGrid, idx: number): UrbanMorphologyCell {
  const buildingDensity = frac(land.building[idx]!);
  const meanHeightM = land.heightM[idx]!;
  return {
    buildingDensity,
    meanHeightM,
    imperviousFraction: frac(land.impervious[idx]!),
    vegetationFraction: frac(land.vegetation[idx]!),
    waterFraction: frac(land.water[idx]!),
    svf: fineSvf(buildingDensity, meanHeightM),
    hasVectorDetail: true,
  };
}

function checkLand(land: FineLandGrid): void {
  const n = land.width * land.height;
  if (!(land.width >= 1) || !(land.height >= 1) || !Number.isInteger(land.width) || !Number.isInteger(land.height)) {
    throw new Error('Fine land grid has invalid size');
  }
  for (const plane of [land.building, land.impervious, land.vegetation, land.water, land.heightM]) {
    if (plane.length < n) throw new Error('Fine land grid plane is shorter than width x height');
  }
  const [w, s, e, nn] = land.bounds;
  if (!(e > w) || !(nn > s)) throw new Error('Fine land grid has invalid bounds');
}

/** Cell column and row containing a point, or null outside the outer-edge bounds. */
function cellAt(spec: FineGridSpec, lng: number, lat: number): { x: number; y: number } | null {
  const [west, south, east, north] = spec.bounds;
  if (!(lng >= west && lng <= east && lat >= south && lat <= north)) return null;
  const u = (lng - west) / (east - west);
  const mySouth = latToMercatorY(south);
  const v = (latToMercatorY(lat) - mySouth) / (latToMercatorY(north) - mySouth);
  return {
    x: Math.max(0, Math.min(spec.width - 1, Math.floor(u * spec.width))),
    y: Math.max(0, Math.min(spec.height - 1, Math.floor(v * spec.height))),
  };
}

/** The cells whose centres surround a point, with their share in it, as sampleFine blends them. */
function cellsAround(spec: FineGridSpec, lng: number, lat: number): Array<{ x: number; y: number; w: number }> | null {
  if (!cellAt(spec, lng, lat)) return null;
  const { width, height } = spec;
  const [west, south, east, north] = spec.bounds;
  const mySouth = latToMercatorY(south);
  const u = (lng - west) / (east - west);
  const v = (latToMercatorY(lat) - mySouth) / (latToMercatorY(north) - mySouth);
  const gx = Math.max(0, Math.min(width - 1, u * width - 0.5));
  const gy = Math.max(0, Math.min(height - 1, v * height - 0.5));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = gx - x0;
  const ty = gy - y0;
  return [
    { x: x0, y: y0, w: (1 - tx) * (1 - ty) },
    { x: x1, y: y0, w: tx * (1 - ty) },
    { x: x0, y: y1, w: (1 - tx) * ty },
    { x: x1, y: y1, w: tx * ty },
  ].filter((c) => c.w > 0);
}

/** Land cell at a point as an UrbanMorphologyCell; null outside bounds */
export function fineMorphologyAt(
  land: FineLandGrid,
  lng: number,
  lat: number
): UrbanMorphologyCell | null {
  const c = cellAt(land, lng, lat);
  return c ? cellMorphology(land, c.y * land.width + c.x) : null;
}

/**
 * Land at a point blended from the surrounding cell centres, the way the map blends colours. Use it
 * for a tapped point so its number matches the colour drawn there. Null outside bounds.
 */
export function blendedMorphologyAt(
  land: FineLandGrid,
  lng: number,
  lat: number
): UrbanMorphologyCell | null {
  const around = cellsAround(land, lng, lat);
  if (!around) return null;
  const out: UrbanMorphologyCell = {
    buildingDensity: 0,
    meanHeightM: 0,
    imperviousFraction: 0,
    vegetationFraction: 0,
    waterFraction: 0,
    svf: 0,
    hasVectorDetail: true,
  };
  for (const { x, y, w } of around) {
    const c = cellMorphology(land, y * land.width + x);
    out.buildingDensity += w * c.buildingDensity;
    out.meanHeightM += w * c.meanHeightM;
    out.imperviousFraction += w * c.imperviousFraction;
    out.vegetationFraction += w * c.vegetationFraction;
    out.waterFraction += w * c.waterFraction;
    out.svf += w * c.svf;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// sampleFine
// ---------------------------------------------------------------------------------------------

/**
 * NaN-aware bilinear sample at cell centres; null outside bounds or where there is no data.
 * Inside the outer half cell the edge cell value is used. If any cell with a non-zero weight is
 * NaN the answer is the value of the nearest cell, or null when that one has no data (values are
 * never smeared across a gap).
 */
export function sampleFine(
  spec: FineGridSpec,
  values: Float32Array,
  lng: number,
  lat: number
): number | null {
  const { width, height } = spec;
  if (values.length < width * height) return null;
  const [west, south, east, north] = spec.bounds;
  if (!(lng >= west && lng <= east && lat >= south && lat <= north)) return null;
  const u = (lng - west) / (east - west);
  const mySouth = latToMercatorY(south);
  const v = (latToMercatorY(lat) - mySouth) / (latToMercatorY(north) - mySouth);
  const gx = Math.max(0, Math.min(width - 1, u * width - 0.5));
  const gy = Math.max(0, Math.min(height - 1, v * height - 0.5));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = gx - x0;
  const ty = gy - y0;
  const v00 = values[y0 * width + x0]!;
  const v10 = values[y0 * width + x1]!;
  const v01 = values[y1 * width + x0]!;
  const v11 = values[y1 * width + x1]!;
  const need00 = (1 - tx) * (1 - ty) > 0;
  const need10 = tx * (1 - ty) > 0;
  const need01 = (1 - tx) * ty > 0;
  const need11 = tx * ty > 0;
  if (
    (!need00 || Number.isFinite(v00)) &&
    (!need10 || Number.isFinite(v10)) &&
    (!need01 || Number.isFinite(v01)) &&
    (!need11 || Number.isFinite(v11))
  ) {
    const a = need00 ? v00 : 0;
    const b = need10 ? v10 : 0;
    const c = need01 ? v01 : 0;
    const d = need11 ? v11 : 0;
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }
  const nearest = values[(ty < 0.5 ? y0 : y1) * width + (tx < 0.5 ? x0 : x1)]!;
  return Number.isFinite(nearest) ? nearest : null;
}

// ---------------------------------------------------------------------------------------------
// Weather geometry (weather nodes on the bounds, rows uniform in Mercator Y)
// ---------------------------------------------------------------------------------------------

interface AxisWeights {
  i0: Int32Array;
  i1: Int32Array;
  t: Float64Array;
  ok: Uint8Array;
}

function axisWeights(nodes: number, positions: Float64Array): AxisWeights {
  const n = positions.length;
  const i0 = new Int32Array(n);
  const i1 = new Int32Array(n);
  const t = new Float64Array(n);
  const ok = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const p = positions[k]!;
    // 1e-9 of the span (well under a millimetre) absorbs rounding for centres that sit on a bound
    if (!(p >= -1e-9 && p <= 1 + 1e-9)) continue;
    let g = Math.max(0, Math.min(nodes - 1, p * (nodes - 1)));
    const r = Math.round(g);
    if (Math.abs(g - r) < 1e-9) g = r;
    const a = Math.floor(g);
    i0[k] = a;
    i1[k] = Math.min(nodes - 1, a + 1);
    t[k] = g - a;
    ok[k] = 1;
  }
  return { i0, i1, t, ok };
}

interface WeatherGeometry {
  key: string;
  cols: AxisWeights;
  rows: AxisWeights;
}

/** Fractions (0..1) across the weather bounds of each land cell centre, west->east and south->north. */
function weatherGeometry(land: FineLandGrid, centres: Centres, weather: RawWeatherGridPayload): WeatherGeometry {
  const [ww, ws, we, wn] = weather.bounds;
  const uPos = new Float64Array(land.width);
  for (let i = 0; i < land.width; i++) {
    uPos[i] = (centres.lng[i]! - ww) / Math.max(1e-9, we - ww);
  }
  const myS = latToMercatorY(ws);
  const myN = latToMercatorY(wn);
  const vPos = new Float64Array(land.height);
  for (let j = 0; j < land.height; j++) {
    vPos[j] = (centres.my[j]! - myS) / Math.max(1e-9, myN - myS);
  }
  return {
    key: weather.bounds.join(',') + '|' + weather.width + 'x' + weather.height,
    cols: axisWeights(weather.width, uPos),
    rows: axisWeights(weather.height, vPos),
  };
}

interface Centres {
  lng: Float64Array;
  lat: Float64Array;
  my: Float64Array;
}

function landCentres(land: FineGridSpec): Centres {
  const [west, south, east, north] = land.bounds;
  const lng = new Float64Array(land.width);
  const lat = new Float64Array(land.height);
  const my = new Float64Array(land.height);
  for (let i = 0; i < land.width; i++) lng[i] = west + ((i + 0.5) / land.width) * (east - west);
  const mS = latToMercatorY(south);
  const mN = latToMercatorY(north);
  for (let j = 0; j < land.height; j++) {
    my[j] = mS + ((j + 0.5) / land.height) * (mN - mS);
    lat[j] = mercatorYToLat(my[j]!);
  }
  return { lng, lat, my };
}

function checkWeather(weather: RawWeatherGridPayload, hourIndex: number): void {
  const hours = weather.timestampsUtcMs.length;
  if (!Number.isInteger(hourIndex) || hourIndex < 0 || hourIndex >= hours) {
    throw new Error('Fine frame hour index is outside the weather forecast');
  }
  const need = hours * weather.width * weather.height;
  for (const a of [
    weather.taC,
    weather.rhPct,
    weather.v10Ms,
    weather.ghiWm2,
    weather.dniWm2,
    weather.dhiWm2,
    weather.cloudCoverPct,
  ]) {
    if (a.length < need) throw new Error('Fine frame weather arrays are shorter than hours x width x height');
  }
}

// ---------------------------------------------------------------------------------------------
// Frame solver
// ---------------------------------------------------------------------------------------------

/**
 * @param reference land cell whose urban effect counts as already included in the forecast.
 *   Defaults to the typical metro land cell; null adds each cell's full effect.
 */
export function createFineSolver(
  land: FineLandGrid,
  reference: UrbanMorphologyCell | null = typicalLandCell(land)
): FineSolver {
  checkLand(land);
  const { width: W, height: H } = land;
  const cellTotal = W * H;
  const centres = landCentres(land);
  const morphs: UrbanMorphologyCell[] = new Array(cellTotal);
  for (let k = 0; k < cellTotal; k++) morphs[k] = cellMorphology(land, k);

  // Solar altitude lattice positions: lattice spans the first to last cell centre.
  const nL = SOLAR_LATTICE;
  const lngLat = new Float64Array(nL);
  const latLat = new Float64Array(nL);
  for (let a = 0; a < nL; a++) {
    const f = a / (nL - 1);
    lngLat[a] = centres.lng[0]! + f * (centres.lng[W - 1]! - centres.lng[0]!);
    latLat[a] = mercatorYToLat(centres.my[0]! + f * (centres.my[H - 1]! - centres.my[0]!));
  }
  const solarCol = latticeAxis(W, nL);
  const solarRow = latticeAxis(H, nL);

  let geometry: WeatherGeometry | null = null;

  function computeFrame(req: Omit<FineFrameRequest, 'type'>): FineFrame {
    const { weather, hourIndex, metric, uhiEnabled, exposureMode } = req;
    checkWeather(weather, hourIndex);
    const out = new Float32Array(cellTotal);
    out.fill(NaN);
    const flagged = metric === 'utci' ? new Uint8Array(cellTotal) : null;
    const frame: FineFrame = {
      bounds: land.bounds,
      width: W,
      height: H,
      jobId: req.jobId,
      hourIndex,
      metric,
      values: out,
      flagged,
    };
    const ww = weather.width;
    const wh = weather.height;
    if (ww < 2 || wh < 2) return frame; // same as interpolateBilinearMercator: no data

    const key = weather.bounds.join(',') + '|' + ww + 'x' + wh;
    if (!geometry || geometry.key !== key) geometry = weatherGeometry(land, centres, weather);
    const { cols, rows } = geometry;

    const nodeCount = ww * wh;
    const base = hourIndex * nodeCount;
    const taA = weather.taC;
    const rhA = weather.rhPct;
    const vA = weather.v10Ms;
    const ghiA = weather.ghiWm2;
    const dniA = weather.dniWm2;
    const dhiA = weather.dhiWm2;
    const clA = weather.cloudCoverPct;
    const valid = new Uint8Array(nodeCount);
    for (let n = 0; n < nodeCount; n++) {
      valid[n] =
        Number.isFinite(taA[base + n]!) && Number.isFinite(rhA[base + n]!) && Number.isFinite(vA[base + n]!)
          ? 1
          : 0;
    }

    const utcMs = weather.timestampsUtcMs[hourIndex]!;
    const d = new Date(utcMs);
    const utcHour = d.getUTCHours() + d.getUTCMinutes() / 60;
    const alt = new Float64Array(nL * nL);
    for (let b = 0; b < nL; b++) {
      for (let a = 0; a < nL; a++) {
        alt[b * nL + a] = getSolarPosition(latLat[b]!, lngLat[a]!, utcMs).altitudeDeg;
      }
    }

    const fSun = exposureMode === 'sun' ? 1.0 : 0.0;
    const needUhi = uhiEnabled || metric === 'uhi_delta';
    const needMrt =
      metric === 'mrt' || metric === 'utci' || metric === 'wbgt';
    // One reusable input object for computeUrbanHeatIsland (it only reads it)
    const uhiIn: UHIInputs = {
      morphology: morphs[0]!, taC: 0, v10Ms: 0, cloudCoverPct: 0, ghiWm2: 0, solarAltitudeDeg: 0, localSolarHour: 0,
    };
    const cw = new Float64Array(4);
    const ci = new Int32Array(4);
    const blocksX = Math.ceil(W / REFERENCE_BLOCK_CELLS);
    const referenceDelta = new Float64Array(blocksX * Math.ceil(H / REFERENCE_BLOCK_CELLS)).fill(NaN);

    for (let j = 0; j < H; j++) {
      if (!rows.ok[j]) continue;
      const y0 = rows.i0[j]!;
      const y1 = rows.i1[j]!;
      const ty = rows.t[j]!;
      const sj = solarRow.i0[j]! * nL;
      const sj1 = solarRow.i1[j]! * nL;
      const sty = solarRow.t[j]!;
      for (let i = 0; i < W; i++) {
        if (!cols.ok[i]) continue;
        const x0 = cols.i0[i]!;
        const x1 = cols.i1[i]!;
        const tx = cols.t[i]!;
        cw[0] = (1 - tx) * (1 - ty);
        cw[1] = tx * (1 - ty);
        cw[2] = (1 - tx) * ty;
        cw[3] = tx * ty;
        ci[0] = y0 * ww + x0;
        ci[1] = y0 * ww + x1;
        ci[2] = y1 * ww + x0;
        ci[3] = y1 * ww + x1;
        let nPos = 0;
        let nOk = 0;
        for (let k = 0; k < 4; k++) {
          if (cw[k]! > 0) {
            nPos++;
            if (valid[ci[k]!]) nOk++;
          }
        }
        if (nOk === 0) continue;
        if (nOk < nPos) {
          for (let k = 0; k < 4; k++) cw[k] = cw[k]! > 0 && valid[ci[k]!] ? 1 / nOk : 0;
        }
        let ta = 0;
        let rh = 0;
        let v10 = 0;
        let ghi = 0;
        let dni = 0;
        let dhi = 0;
        let cloud = 0;
        for (let k = 0; k < 4; k++) {
          const w = cw[k]!;
          if (w <= 0) continue;
          const p = base + ci[k]!;
          ta += w * taA[p]!;
          rh += w * rhA[p]!;
          v10 += w * vA[p]!;
          ghi += w * ghiA[p]!;
          if (needMrt) {
            dni += w * dniA[p]!;
            dhi += w * dhiA[p]!;
          }
          cloud += w * clA[p]!;
        }

        const cell = j * W + i;
        let uhiDelta = 0;
        let groundAlbedo = 0.2;
        let groundHeatingCoeff = 0.015;
        let svf = 1.0;
        let solarAlt = 0;
        {
          const sx = solarCol.i0[i]!;
          const sx1 = solarCol.i1[i]!;
          const stx = solarCol.t[i]!;
          const top = alt[sj + sx]! * (1 - stx) + alt[sj + sx1]! * stx;
          const bot = alt[sj1 + sx]! * (1 - stx) + alt[sj1 + sx1]! * stx;
          solarAlt = top * (1 - sty) + bot * sty;
        }
        if (needUhi) {
          const localSolarHour = (((utcHour + centres.lng[i]! / 15) % 24) + 24) % 24;
          uhiIn.morphology = morphs[cell]!;
          uhiIn.taC = ta;
          uhiIn.v10Ms = v10;
          uhiIn.cloudCoverPct = cloud;
          uhiIn.ghiWm2 = ghi;
          uhiIn.solarAltitudeDeg = solarAlt;
          uhiIn.localSolarHour = localSolarHour;
          const uhi = computeUrbanHeatIsland(uhiIn);
          if (metric === 'uhi_delta') {
            out[cell] = uhi.totalAirDeltaC;
            continue;
          }
          if (uhiEnabled) {
            uhiDelta = uhi.totalAirDeltaC;
            if (reference) {
              const block =
                Math.floor(j / REFERENCE_BLOCK_CELLS) * blocksX + Math.floor(i / REFERENCE_BLOCK_CELLS);
              if (Number.isNaN(referenceDelta[block]!)) {
                uhiIn.morphology = reference;
                referenceDelta[block] = computeUrbanHeatIsland(uhiIn).totalAirDeltaC;
              }
              uhiDelta -= referenceDelta[block]!;
            }
            groundAlbedo = uhi.groundAlbedo;
            groundHeatingCoeff = uhi.groundHeatingCoeff;
            svf = uhi.svfEffective;
          }
        }

        const taEff = ta + uhiDelta;
        const rhEff = rhAtConstantVaporPressure(ta, rh, taEff);
        switch (metric) {
          case 'air_temp':
            out[cell] = taEff;
            continue;
          case 'heat_index':
            out[cell] = computeHeatIndexC(taEff, rhEff);
            continue;
          case 'apparent_temp':
            out[cell] = computeApparentTempC(taEff, rhEff, v10);
            continue;
          case 'wet_bulb':
            out[cell] = wetBulbStullC(taEff, rhEff);
            continue;
          case 'dew_point':
            out[cell] = dewPointC(taEff, rhEff);
            continue;
          default:
            break;
        }
        if (!needMrt) continue;
        const tmrt = computeSolarMRT({
          taC: taEff,
          rhPct: rhEff,
          ghiWm2: ghi,
          dniWm2: dni,
          dhiWm2: dhi,
          cloudCoverPct: cloud,
          solarAltitudeDeg: solarAlt,
          fSun,
          svf,
          groundAlbedo,
          groundHeatingCoeff,
        });
        if (metric === 'mrt') {
          out[cell] = tmrt;
        } else if (metric === 'utci') {
          const res = computeUTCI(taEff, tmrt, v10, rhEff);
          out[cell] = res.utciC;
          flagged![cell] = isOutsideUtciDomain(res.flags) ? 1 : 0;
        } else {
          out[cell] = computeOutdoorWBGTScreeningC(taEff, rhEff, tmrt, v10);
        }
      }
    }
    return frame;
  }

  return { land, computeFrame };
}

/** For each land cell index along an axis, the two lattice indices and fraction between them. */
function latticeAxis(cells: number, lattice: number): AxisWeights {
  const i0 = new Int32Array(cells);
  const i1 = new Int32Array(cells);
  const t = new Float64Array(cells);
  const ok = new Uint8Array(cells).fill(1);
  for (let k = 0; k < cells; k++) {
    const g = cells > 1 ? (k / (cells - 1)) * (lattice - 1) : 0;
    const a = Math.min(lattice - 2, Math.floor(g));
    i0[k] = a;
    i1[k] = a + 1;
    t[k] = g - a;
  }
  return { i0, i1, t, ok };
}

// ---------------------------------------------------------------------------------------------
// Explanation
// ---------------------------------------------------------------------------------------------

interface TypicalCell {
  morphology: UrbanMorphologyCell;
  cells: number;
}

const typicalCache = new WeakMap<FineLandGrid, TypicalCell>();

/** Mean land cell: every field averaged over cells whose water share is below 50 %. */
export function typicalLandCell(land: FineLandGrid): UrbanMorphologyCell {
  const hit = typicalCache.get(land);
  if (hit) return hit.morphology;
  const n = land.width * land.height;
  const waterLimit = WATER_DOMINATED_FRACTION * LAND_FRACTION_SCALE;
  let count = 0;
  let b = 0;
  let im = 0;
  let ve = 0;
  let wa = 0;
  let h = 0;
  let svf = 0;
  for (let k = 0; k < n; k++) {
    if (land.water[k]! >= waterLimit) continue;
    count++;
    const bd = frac(land.building[k]!);
    b += bd;
    im += frac(land.impervious[k]!);
    ve += frac(land.vegetation[k]!);
    wa += frac(land.water[k]!);
    h += land.heightM[k]!;
    svf += fineSvf(bd, land.heightM[k]!);
  }
  const c = Math.max(1, count);
  const morphology: UrbanMorphologyCell = {
    buildingDensity: b / c,
    meanHeightM: h / c,
    imperviousFraction: im / c,
    vegetationFraction: ve / c,
    waterFraction: wa / c,
    svf: count > 0 ? svf / c : 1,
    hasVectorDetail: true,
  };
  typicalCache.set(land, { morphology, cells: count });
  return morphology;
}

export interface FinePointDetail extends FinePointSummary {
  /** Shapley effect of each group of inputs, °C (+ = hotter than the typical cell). Sums to differenceC. */
  effects: { buildings: number; pavement: number; vegetation: number; water: number };
  /** differenceC minus the listed reasons: effects that have no honest label or are under 0.05 °C */
  remainderC: number;
  /** Air temperature added by the land at the typical cell, same weather, °C */
  typicalDeltaC: number;
  /** Air temperature added by the land at this point, °C */
  pointDeltaC: number;
}

/** Raw weather interpolated to a point, with the same missing-data policy as the frame solver. */
export function weatherAtPoint(
  weather: RawWeatherGridPayload,
  hourIndex: number,
  lng: number,
  lat: number
): { ta: number; rh: number; v10: number; cloud: number; ghi: number; dni: number; dhi: number } | null {
  const { width, height } = weather;
  if (width < 2 || height < 2) return null;
  const hours = weather.timestampsUtcMs.length;
  if (!Number.isInteger(hourIndex) || hourIndex < 0 || hourIndex >= hours) return null;
  const [west, south, east, north] = weather.bounds;
  if (!(lng >= west && lng <= east && lat >= south && lat <= north)) return null;
  const mS = latToMercatorY(south);
  const uPos = new Float64Array([(lng - west) / Math.max(1e-9, east - west)]);
  const vPos = new Float64Array([
    (latToMercatorY(lat) - mS) / Math.max(1e-9, latToMercatorY(north) - mS),
  ]);
  const cx = axisWeights(width, uPos);
  const cy = axisWeights(height, vPos);
  const base = hourIndex * width * height;
  const idx = [
    cy.i0[0]! * width + cx.i0[0]!,
    cy.i0[0]! * width + cx.i1[0]!,
    cy.i1[0]! * width + cx.i0[0]!,
    cy.i1[0]! * width + cx.i1[0]!,
  ];
  const tx = cx.t[0]!;
  const ty = cy.t[0]!;
  const w = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
  const ok = idx.map(
    (n) =>
      Number.isFinite(weather.taC[base + n]!) &&
      Number.isFinite(weather.rhPct[base + n]!) &&
      Number.isFinite(weather.v10Ms[base + n]!)
  );
  let nPos = 0;
  let nOk = 0;
  for (let k = 0; k < 4; k++) {
    if (w[k]! > 0) {
      nPos++;
      if (ok[k]) nOk++;
    }
  }
  if (nOk === 0) return null;
  if (nOk < nPos) for (let k = 0; k < 4; k++) w[k] = w[k]! > 0 && ok[k] ? 1 / nOk : 0;
  const r = { ta: 0, rh: 0, v10: 0, cloud: 0, ghi: 0, dni: 0, dhi: 0 };
  for (let k = 0; k < 4; k++) {
    if (w[k]! <= 0) continue;
    const p = base + idx[k]!;
    r.ta += w[k]! * weather.taC[p]!;
    r.rh += w[k]! * weather.rhPct[p]!;
    r.v10 += w[k]! * weather.v10Ms[p]!;
    r.cloud += w[k]! * weather.cloudCoverPct[p]!;
    r.ghi += w[k]! * weather.ghiWm2[p]!;
    r.dni += w[k]! * weather.dniWm2[p]!;
    r.dhi += w[k]! * weather.dhiWm2[p]!;
  }
  return r;
}

export interface SunShade {
  shadeC: number;
  sunC: number;
}

/**
 * UTCI at one point for every forecast hour, in the shade and in direct sun, worked out as the frame
 * solver colours it. NaN where the weather is missing; null outside the land grid.
 */
export function utciByHour(
  land: FineLandGrid,
  weather: RawWeatherGridPayload,
  lng: number,
  lat: number,
  uhiEnabled: boolean,
  /** Only this hour; every hour when left out */
  onlyHour?: number
): SunShade[] | null {
  const around = cellsAround(land, lng, lat);
  if (!around) return null;
  const typical = typicalLandCell(land);
  const [west, south, east, north] = land.bounds;
  const mySouth = latToMercatorY(south);
  const cells = around.map(({ x, y, w }) => ({
    w,
    morphology: cellMorphology(land, y * land.width + x),
    lng: west + ((x + 0.5) / land.width) * (east - west),
    lat: mercatorYToLat(mySouth + ((y + 0.5) / land.height) * (latToMercatorY(north) - mySouth)),
  }));
  const nearest = cells.reduce((best, c) => (c.w > best.w ? c : best));
  const hours = onlyHour === undefined ? Array.from(weather.timestampsUtcMs, (_, h) => h) : [onlyHour];

  const cellAtHour = (cell: (typeof cells)[number], h: number): SunShade => {
    const w = weatherAtPoint(weather, h, cell.lng, cell.lat);
    if (!w) return { shadeC: NaN, sunC: NaN };
    const utcMs = weather.timestampsUtcMs[h]!;
    const dt = new Date(utcMs);
    const inputs = {
      taC: w.ta,
      v10Ms: w.v10,
      cloudCoverPct: w.cloud,
      ghiWm2: w.ghi,
      solarAltitudeDeg: getSolarPosition(cell.lat, cell.lng, utcMs).altitudeDeg,
      localSolarHour: (((dt.getUTCHours() + dt.getUTCMinutes() / 60 + cell.lng / 15) % 24) + 24) % 24,
    };
    const uhi = uhiEnabled ? computeUrbanHeatIsland({ morphology: cell.morphology, ...inputs }) : null;
    // The forecast already includes the typical cell's warmth, so only the difference is added
    const taC = uhi
      ? w.ta + uhi.totalAirDeltaC - computeUrbanHeatIsland({ morphology: typical, ...inputs }).totalAirDeltaC
      : w.ta;
    const rhPct = rhAtConstantVaporPressure(w.ta, w.rh, taC);
    const at = (fSun: number) =>
      computeUTCI(
        taC,
        computeSolarMRT({
          taC,
          rhPct,
          ghiWm2: w.ghi,
          dniWm2: w.dni,
          dhiWm2: w.dhi,
          cloudCoverPct: w.cloud,
          solarAltitudeDeg: inputs.solarAltitudeDeg,
          fSun,
          ...(uhi && { svf: uhi.svfEffective, groundAlbedo: uhi.groundAlbedo, groundHeatingCoeff: uhi.groundHeatingCoeff }),
        }),
        w.v10,
        rhPct
      ).utciC;
    return { shadeC: at(0), sunC: at(1) };
  };

  return hours.map((h) => {
    const mix = { shadeC: 0, sunC: 0 };
    for (const cell of cells) {
      const c = cellAtHour(cell, h);
      mix.shadeC += cell.w * c.shadeC;
      mix.sunC += cell.w * c.sunC;
    }
    // Next to a gap the map takes the nearest cell alone
    return Number.isFinite(mix.shadeC) ? mix : cellAtHour(nearest, h);
  });
}

const FACTORIAL = [1, 1, 2, 6, 24];

/**
 * Like explainFinePoint but also returns the four underlying effects and the remainder.
 *
 * Method: the model is `computeUrbanHeatIsland(...).totalAirDeltaC` with this point's weather and
 * solar position. Inputs are grouped into four players: buildings (density, height and the sky
 * view factor derived from them), pavement (impervious share), vegetation and water. Starting
 * from the mean land cell, each group is switched to this point's value; the effect of a group
 * is its average marginal contribution over all orderings (Shapley value), so the four effects
 * add up to differenceC exactly and do not depend on order. differenceC compares with the mean
 * cell under the SAME weather, so regional weather gradients are not counted as land effects.
 *
 * Labels: only effects with an honest code are listed, each with the sign that code claims.
 *   buildings > 0 -> dense_buildings; buildings < 0 -> fewer_buildings (only if there are fewer);
 *   pavement > 0 -> pavement; pavement < 0 -> less_pavement; vegetation > 0 -> little_greenery;
 *   vegetation < 0 -> green_space; water < 0 -> near_water.
 * Less water than typical has no code, and so stays in `remainderC` rather than being mislabelled. Water-dominated points
 * (water share >= 50 %) list only near_water.
 */
export function explainFinePointDetailed(
  land: FineLandGrid,
  weather: RawWeatherGridPayload,
  hourIndex: number,
  lng: number,
  lat: number
): FinePointDetail | null {
  const point = blendedMorphologyAt(land, lng, lat);
  if (!point) return null;
  const w = weatherAtPoint(weather, hourIndex, lng, lat);
  if (!w || !Number.isFinite(w.ta) || !Number.isFinite(w.v10)) return null;
  const typical = typicalLandCell(land);
  const utcMs = weather.timestampsUtcMs[hourIndex]!;
  const solarAltitudeDeg = getSolarPosition(lat, lng, utcMs).altitudeDeg;
  const dt = new Date(utcMs);
  const localSolarHour = (((dt.getUTCHours() + dt.getUTCMinutes() / 60 + lng / 15) % 24) + 24) % 24;

  const evaluate = (mask: number): number => {
    const m: UrbanMorphologyCell = { ...typical };
    if (mask & 1) {
      m.buildingDensity = point.buildingDensity;
      m.meanHeightM = point.meanHeightM;
      m.svf = point.svf;
    }
    if (mask & 2) m.imperviousFraction = point.imperviousFraction;
    if (mask & 4) m.vegetationFraction = point.vegetationFraction;
    if (mask & 8) m.waterFraction = point.waterFraction;
    return computeUrbanHeatIsland({
      morphology: m,
      taC: w.ta,
      v10Ms: w.v10,
      cloudCoverPct: w.cloud,
      ghiWm2: w.ghi,
      solarAltitudeDeg,
      localSolarHour,
    }).totalAirDeltaC;
  };
  const values = new Array<number>(16);
  for (let mask = 0; mask < 16; mask++) values[mask] = evaluate(mask);

  const shapley = (player: number): number => {
    let sum = 0;
    for (let mask = 0; mask < 16; mask++) {
      if (mask & (1 << player)) continue;
      let size = 0;
      for (let b = 0; b < 4; b++) if (mask & (1 << b)) size++;
      const weight = (FACTORIAL[size]! * FACTORIAL[3 - size]!) / FACTORIAL[4]!;
      sum += weight * (values[mask | (1 << player)]! - values[mask]!);
    }
    return sum;
  };
  const effects = {
    buildings: shapley(0),
    pavement: shapley(1),
    vegetation: shapley(2),
    water: shapley(3),
  };
  const differenceC = values[15]! - values[0]!;

  const waterDominated = point.waterFraction >= WATER_DOMINATED_FRACTION;
  const reasons: FineReason[] = [];
  const add = (code: FineReasonCode, effectC: number) => {
    if (Math.abs(effectC) >= MIN_REASON_EFFECT_C) reasons.push({ code, effectC });
  };
  if (effects.water < 0) add('near_water', effects.water);
  if (!waterDominated) {
    if (effects.buildings > 0) add('dense_buildings', effects.buildings);
    else if (point.buildingDensity < typical.buildingDensity) add('fewer_buildings', effects.buildings);
    if (effects.pavement > 0) add('pavement', effects.pavement);
    else add('less_pavement', effects.pavement);
    if (effects.vegetation > 0) add('little_greenery', effects.vegetation);
    if (effects.vegetation < 0) add('green_space', effects.vegetation);
  }
  reasons.sort((a, b) => Math.abs(b.effectC) - Math.abs(a.effectC));
  const listed = reasons.reduce((acc, r) => acc + r.effectC, 0);
  return {
    differenceC,
    reasons,
    effects,
    remainderC: differenceC - listed,
    typicalDeltaC: values[0]!,
    pointDeltaC: values[15]!,
  };
}

/** Why a point is hotter or cooler; null outside bounds or with missing weather */
export function explainFinePoint(
  land: FineLandGrid,
  weather: RawWeatherGridPayload,
  hourIndex: number,
  lng: number,
  lat: number
): FinePointSummary | null {
  const d = explainFinePointDetailed(land, weather, hourIndex, lng, lat);
  return d ? { differenceC: d.differenceC, reasons: d.reasons } : null;
}
