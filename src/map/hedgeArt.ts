import type { Map as MapLibreMap } from 'maplibre-gl';

/**
 * The leafy hedge that marks a green space, drawn in code (no image downloads).
 *
 * A hedge is many overlapping leaf clumps placed along the boundary. Each clump is a few domes of
 * foliage covered in leaves, lit from the upper left: deep forest green underneath, fresh leaf green
 * on top. Clumps come in several silhouettes, each in three tones, so the hedge can drift from dark
 * to fresh green on its way round. A pale copy of the silhouette sits under all clumps, which gives
 * the finished hedge one thin light edge on any heat colour.
 */
export const HEDGE_SHAPES = 6;
export const HEDGE_TONES = 3;
export const HEDGE_VARIANTS = HEDGE_SHAPES * HEDGE_TONES;

/** Size of a clump's image at icon-size 1, in CSS pixels. The foliage itself is about 10 px across. */
export const CLUMP_BOX_PX = 16;
export const CLUMP_BODY_PX = 10;

/** `s` is the simplified drawing for small sizes, `l` the full one. */
export type HedgeDetail = 's' | 'l';

export function clumpImageId(variant: number | string, detail: HedgeDetail): string {
  return `tarsier-hedge-${detail}-${variant}`;
}
export function clumpEdgeImageId(shape: number | string, detail: HedgeDetail): string {
  return `tarsier-hedge-edge-${detail}-${shape}`;
}

/** The plain line used where leaves would be too small to see, and as the core of the hedge */
export const HEDGE_LINE = '#14613A';
export const HEDGE_EDGE = '#F1F9DC';

type Rgb = readonly [number, number, number];

/** Shade to light, one ramp per tone: shaded, middle and fresh foliage. */
const RAMPS: ReadonlyArray<readonly Rgb[]> = [
  [[6, 44, 27], [9, 66, 38], [19, 92, 48], [44, 122, 58], [96, 164, 72]],
  [[7, 53, 30], [16, 84, 43], [38, 117, 52], [79, 152, 60], [142, 194, 82]],
  [[10, 66, 34], [31, 104, 46], [68, 142, 54], [118, 180, 66], [184, 218, 100]],
];

function ramp(tone: number, t: number): string {
  const stops = RAMPS[tone]!;
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const mix = (k: 0 | 1 | 2) => Math.round(stops[i]![k] * (1 - f) + stops[i + 1]![k] * f);
  return `rgb(${mix(0)}, ${mix(1)}, ${mix(2)})`;
}

/** Small seeded generator: the same clump comes out the same on every load and style switch. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Leaf {
  x: number;
  y: number;
  angle: number;
  length: number;
  width: number;
  /** 0 = lowest leaf, 1 = top of the dome */
  height: number;
  /** 0 = in shade, 1 = facing the light */
  light: number;
}

/** Domes of each silhouette as [x, y, radius], in units where the clump is about 1 across. */
const DOMES: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
  // Broad round crown with a shoulder to the right
  [[-0.05, -0.02, 0.41], [0.31, 0.16, 0.27], [-0.2, 0.31, 0.2]],
  // Wide, sitting high
  [[-0.27, -0.1, 0.29], [0.08, -0.17, 0.33], [0.37, -0.02, 0.24], [0.02, 0.14, 0.2]],
  // Leaning to one side
  [[-0.22, 0.17, 0.3], [-0.1, -0.2, 0.3], [0.17, 0.12, 0.24]],
  // Three lobes, sitting low
  [[-0.2, 0.0, 0.29], [0.26, -0.03, 0.29], [0.04, 0.3, 0.27]],
  // Small tuft, off to the right
  [[-0.02, 0.0, 0.28], [0.26, -0.12, 0.25], [0.17, 0.17, 0.21]],
  // Small tuft, off to the left
  [[-0.17, -0.14, 0.27], [-0.27, 0.13, 0.24], [0.05, 0.08, 0.24]],
];

function clumpLeaves(shape: number, detail: HedgeDetail): Leaf[] {
  const rnd = seededRandom(7919 * (shape + 1));
  const leaves: Leaf[] = [];
  const perDome = detail === 'l' ? 14 : 7;
  const scale = detail === 'l' ? 1 : 1.45;
  DOMES[shape]!.forEach(([cx, cy, r], d) => {
    const count = Math.max(4, Math.round(perDome * (r / 0.27)));
    for (let i = 0; i < count; i++) {
      // Golden-angle spiral from rim to crown: even cover, no visible rows
      const f = (i + 0.35) / count;
      const dist = Math.sqrt(1 - f) * (0.93 + 0.16 * rnd());
      const a = i * 2.39996 + d * 1.7 + rnd() * 0.5;
      const nx = Math.cos(a) * dist;
      const ny = Math.sin(a) * dist;
      const nz = Math.sqrt(Math.max(0, 1 - dist * dist));
      leaves.push({
        x: cx + nx * r * 0.86,
        y: cy + ny * r * 0.86,
        angle: a + (rnd() - 0.5) * 1.3,
        length: (0.19 + 0.08 * rnd()) * scale,
        width: (0.115 + 0.04 * rnd()) * scale,
        height: nz * r,
        // Mostly lit from straight above: bright crowns, dark rims, a little more light at the upper left
        light: 0.1 + 0.66 * nz - 0.22 * nx - 0.3 * ny + (rnd() - 0.5) * 0.26,
      });
    }
  });
  return leaves.sort((p, q) => p.height - q.height);
}

function leafPath(ctx: CanvasRenderingContext2D, leaf: Leaf, grow = 0): void {
  const l = leaf.length / 2 + grow;
  const w = leaf.width / 2 + grow;
  const c = Math.cos(leaf.angle);
  const s = Math.sin(leaf.angle);
  const pt = (u: number, v: number): [number, number] => [leaf.x + u * c - v * s, leaf.y + u * s + v * c];
  ctx.beginPath();
  ctx.moveTo(...pt(-l, 0));
  ctx.bezierCurveTo(...pt(-l * 0.7, -w * 1.25), ...pt(l * 0.35, -w * 1.35), ...pt(l * 1.08, 0));
  ctx.bezierCurveTo(...pt(l * 0.35, w * 1.35), ...pt(-l * 0.7, w * 1.25), ...pt(-l, 0));
  ctx.closePath();
}

function domesPath(ctx: CanvasRenderingContext2D, shape: number, grow: number): void {
  ctx.beginPath();
  for (const [x, y, r] of DOMES[shape]!) {
    ctx.moveTo(x + r * 0.86 + grow, y);
    ctx.arc(x, y, r * 0.86 + grow, 0, Math.PI * 2);
  }
}

/** Draws one clump centred on 0,0 where 1 unit is the width of the foliage. */
export function drawClump(ctx: CanvasRenderingContext2D, variant: number, detail: HedgeDetail): void {
  const shape = Math.floor(variant / HEDGE_TONES);
  const tone = variant % HEDGE_TONES;
  domesPath(ctx, shape, 0);
  ctx.fillStyle = ramp(tone, 0.08);
  ctx.fill();
  for (const leaf of clumpLeaves(shape, detail)) {
    // A thin darker rim keeps neighbouring leaves apart
    leafPath(ctx, leaf, 0.014);
    ctx.fillStyle = ramp(tone, leaf.light - 0.3);
    ctx.fill();
    leafPath(ctx, leaf, -0.008);
    ctx.fillStyle = ramp(tone, leaf.light);
    ctx.fill();
  }
}

/** The pale silhouette that peeks out from under a clump. `edge` is in clump units. */
export function drawClumpEdge(
  ctx: CanvasRenderingContext2D,
  shape: number,
  detail: HedgeDetail,
  edge: number
): void {
  ctx.fillStyle = HEDGE_EDGE;
  domesPath(ctx, shape, edge);
  ctx.fill();
  for (const leaf of clumpLeaves(shape, detail)) {
    leafPath(ctx, leaf, edge + 0.014);
    ctx.fill();
  }
}

const SUPERSAMPLE = 4;

/** Renders large, then shrinks, so fine leaves stay smooth at small sizes. */
function renderSprite(px: number, draw: (ctx: CanvasRenderingContext2D) => void): ImageData | null {
  const big = document.createElement('canvas');
  big.width = big.height = px * SUPERSAMPLE;
  const bctx = big.getContext('2d');
  const out = document.createElement('canvas');
  out.width = out.height = px;
  const octx = out.getContext('2d', { willReadFrequently: true });
  if (!bctx || !octx) return null;
  bctx.translate(big.width / 2, big.height / 2);
  const unit = (big.width * CLUMP_BODY_PX) / CLUMP_BOX_PX;
  bctx.scale(unit, unit);
  draw(bctx);
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(big, 0, 0, px, px);
  return octx.getImageData(0, 0, px, px);
}

/**
 * Registers the clump images on the current style (they are lost on every style switch).
 * MapLibre shrinks images without smoothing, so each detail level is drawn close to the pixel
 * density it is shown at.
 */
export function ensureHedgeImages(map: MapLibreMap): void {
  const density = Math.max(1, Math.min(3, map.getPixelRatio()));
  for (const detail of ['s', 'l'] as const) {
    const ratio = detail === 'l' ? density * 1.9 : density * 1.1;
    const px = Math.round(CLUMP_BOX_PX * ratio);
    const options = { pixelRatio: px / CLUMP_BOX_PX };
    for (let v = 0; v < HEDGE_VARIANTS; v++) {
      const id = clumpImageId(v, detail);
      if (map.hasImage(id)) continue;
      const image = renderSprite(px, (ctx) => drawClump(ctx, v, detail));
      if (image) map.addImage(id, image, options);
    }
    for (let shape = 0; shape < HEDGE_SHAPES; shape++) {
      const id = clumpEdgeImageId(shape, detail);
      if (map.hasImage(id)) continue;
      const image = renderSprite(px, (ctx) => drawClumpEdge(ctx, shape, detail, detail === 'l' ? 0.075 : 0.12));
      if (image) map.addImage(id, image, options);
    }
  }
}
