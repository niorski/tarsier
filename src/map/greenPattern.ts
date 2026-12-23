import type { Map as MapLibreMap } from 'maplibre-gl';

export const GREEN_PATTERN_ID = 'tarsier-green-trees';
export const GREEN_LINE_COLOR = '#0B4F2A';
export const GREEN_CASING_COLOR = 'rgba(255, 255, 255, 0.85)';

const SIZE = 30;
const RATIO = 2;

function drawTree(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const shape = () => {
    ctx.beginPath();
    ctx.arc(x, y - 2.2, 3.1, 0, Math.PI * 2);
    ctx.rect(x - 0.65, y + 0.6, 1.3, 3.4);
  };
  // White halo first, so the mark reads on every heat colour from pale yellow to dark purple
  shape();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = GREEN_CASING_COLOR;
  ctx.stroke();
  shape();
  ctx.fillStyle = GREEN_LINE_COLOR;
  ctx.fill();
}

/**
 * Small trees on a transparent ground. Green spaces are marked by shape, never by a colour fill:
 * colour on this map always means heat, and green already means "Comfortable".
 */
export function ensureGreenPattern(map: MapLibreMap): void {
  if (map.hasImage(GREEN_PATTERN_ID)) return;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE * RATIO;
  canvas.height = SIZE * RATIO;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(RATIO, RATIO);
  drawTree(ctx, SIZE * 0.25, SIZE * 0.27);
  drawTree(ctx, SIZE * 0.75, SIZE * 0.77);
  map.addImage(GREEN_PATTERN_ID, ctx.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: RATIO });
}
