import type { MapTheme } from './BasemapAdapter';

/**
 * The painted trees: where each drawing sits on its sheet, how it is loaded, and how its line and
 * pigment become colour. Painted by scripts/trees/paint.py, whose layout and angles must match.
 * On both sheets red is pen line, green is pigment and blue is how much paint covers the ground.
 */

/** Half the width of a drawing, in crown radii */
export const REACH = 1.25;
export const FLAT_SHEET = { file: 'flat.webp', columns: 5, rows: 3 } as const;
export const STANDING_SHEET = { file: 'standing.webp', columns: 16, rows: 10, directions: 8 } as const;
/** How far above the horizon the eye is in each standing drawing, in degrees */
export const TILTS = [12, 34, 56, 80] as const;
/** Height of each painted model in crown radii, by crown shape */
export const MODEL_HEIGHT = [2.2, 1.5, 3.4, 1.2, 3.4] as const;

/** Column and row of a standing drawing */
export function standingCell(shape: number, tilt: number, direction: number): [column: number, row: number] {
  const n = STANDING_SHEET.directions;
  const line = shape * TILTS.length + tilt;
  return [(((direction % n) + n) % n) + n * (line % 2), Math.floor(line / 2)];
}

type Rgb = readonly [number, number, number];
export interface TreePaint {
  ink: Rgb;
  inkStrength: number;
  pale: Rgb;
  middle: Rgb;
  deep: Rgb;
  shadow: number;
}

/** Muted sap and olive greens, warmer than the blue-green that means comfortable on the heat scale. */
export function treePaint(theme: MapTheme): TreePaint {
  if (theme === 'dark') {
    return { ink: [0.8, 0.8, 0.7], inkStrength: 0.45, pale: [0.6, 0.71, 0.43], middle: [0.34, 0.5, 0.26], deep: [0.13, 0.28, 0.16], shadow: 0.3 };
  }
  if (theme === 'satellite') {
    return { ink: [0.1, 0.09, 0.07], inkStrength: 0.75, pale: [0.76, 0.85, 0.52], middle: [0.46, 0.62, 0.3], deep: [0.17, 0.34, 0.18], shadow: 0.26 };
  }
  return { ink: [0.2, 0.17, 0.14], inkStrength: 0.85, pale: [0.72, 0.83, 0.5], middle: [0.4, 0.58, 0.28], deep: [0.13, 0.31, 0.17], shadow: 0.17 };
}

export interface Sun {
  /** Unit vector towards the sun: east, south, up */
  x: number;
  y: number;
  z: number;
  /** 1 in daylight, 0 at night, easing around sunrise and sunset */
  day: number;
  /** Length of a shadow for each metre of height, kept short enough to stay with its tree */
  reach: number;
}

const LONGEST_SHADOW = 1.8;

export function sunFrom(azimuthDeg: number, altitudeDeg: number): Sun {
  const az = (azimuthDeg * Math.PI) / 180;
  const alt = (Math.max(0, altitudeDeg) * Math.PI) / 180;
  const day = Math.max(0, Math.min(1, altitudeDeg / 8));
  return {
    x: Math.sin(az) * Math.cos(alt),
    y: -Math.cos(az) * Math.cos(alt),
    z: Math.sin(alt),
    day: day * day * (3 - 2 * day),
    reach: Math.min(LONGEST_SHADOW, 1 / Math.tan(Math.max(alt, 0.05))),
  };
}

/** The drawings are round, so eight corners waste less than four. In half widths of a drawing, as a strip. */
export const OCTAGON = (() => {
  const inside = 1.2 / REACH;
  const corner = (k: number) => {
    const a = ((k + 0.5) * Math.PI) / 4;
    const r = inside / Math.cos(Math.PI / 8);
    return [r * Math.cos(a), r * Math.sin(a)];
  };
  return new Float32Array([0, 1, 7, 2, 6, 3, 5, 4].flatMap(corner));
})();

/** Shared by both layers: turns a sample of a sheet into colour, premultiplied. */
export const PAINT_GLSL = `
uniform vec3 u_ink;
uniform vec3 u_pale;
uniform vec3 u_middle;
uniform vec3 u_deep;
uniform float u_ink_strength;

// fine: 0 when the tree is a few pixels wide and lines would only be dirt, 1 when they can be read
vec4 paint(vec3 s, float tone, float light, float fine) {
  float cover = s.b * ${0.92};
  float pigment = s.g / max(s.b, 0.05);
  // Far away the marks run together into one soft dab
  pigment = mix(0.42, pigment, mix(0.45, 1.0, fine));
  float t = clamp(pigment * 1.08 - 0.05 + (0.5 - tone) * 0.34 - light * 0.22, 0.0, 1.0);
  vec3 green = t < 0.5 ? mix(u_pale, u_middle, t * 2.0) : mix(u_middle, u_deep, t * 2.0 - 1.0);
  float ink = s.r * u_ink_strength * mix(0.35, 1.0, fine);
  return vec4(mix(green * cover, u_ink, ink), cover + ink - cover * ink);
}
`;
export const PAINT_UNIFORMS = ['u_ink', 'u_pale', 'u_middle', 'u_deep', 'u_ink_strength'] as const;

export function setPaint(
  gl: WebGL2RenderingContext,
  at: Record<(typeof PAINT_UNIFORMS)[number], WebGLUniformLocation | null>,
  paint: TreePaint
): void {
  gl.uniform3fv(at.u_ink, paint.ink);
  gl.uniform3fv(at.u_pale, paint.pale);
  gl.uniform3fv(at.u_middle, paint.middle);
  gl.uniform3fv(at.u_deep, paint.deep);
  gl.uniform1f(at.u_ink_strength, paint.inkStrength);
}

const RETRY_MS = 30_000;

/** One sheet: fetched the first time it is wanted, and put on the GPU again for a new context. */
export class TreeSheet {
  private image: ImageBitmap | null = null;
  private loading = false;
  private failedAt = -Infinity;
  private texture: WebGLTexture | null = null;

  constructor(
    private readonly file: string,
    private readonly onReady: () => void,
    private readonly baseUrl = `${import.meta.env.BASE_URL}data/trees/`
  ) {}

  get ready(): boolean {
    return this.image !== null;
  }

  /** Starts loading if needed. After a failure it waits a while before asking again. */
  want(now = performance.now()): void {
    if (this.image || this.loading || now - this.failedAt < RETRY_MS) return;
    this.loading = true;
    void this.load()
      .then((image) => {
        this.image = image;
        this.onReady();
      })
      .catch((err) => {
        this.failedAt = performance.now();
        console.warn('[Tarsier] Tree drawings could not load, showing outlines only:', err);
      })
      .finally(() => {
        this.loading = false;
      });
  }

  private async load(): Promise<ImageBitmap> {
    const res = await fetch(this.baseUrl + this.file);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    // The channels are numbers, not colours: nothing may be converted on the way
    const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const memoryGb = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
    if (memoryGb > 3) return image;
    return createImageBitmap(image, { resizeWidth: image.width / 2, resizeHeight: image.height / 2, resizeQuality: 'high' });
  }

  /** Pixels of one drawing on the sheet as loaded, for `columns` drawings side by side */
  cellPx(columns: number): number {
    return (this.image?.width ?? 0) / columns;
  }

  /** Binds the sheet to texture unit 0; false while there is nothing to show yet. */
  bind(gl: WebGL2RenderingContext): boolean {
    if (!this.image) return false;
    gl.activeTexture(gl.TEXTURE0);
    if (this.texture) {
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      return true;
    }
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, this.image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 5);
    return true;
  }

  /** The context is gone or new: the texture has to be made again. */
  forget(gl?: WebGL2RenderingContext): void {
    if (gl) gl.deleteTexture(this.texture);
    this.texture = null;
  }
}
