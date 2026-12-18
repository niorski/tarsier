import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  CustomTerrainRenderInput,
  Map as MapLibreMap,
} from 'maplibre-gl';
import { buildColormapLUT } from '../thermal/colormaps';
import { METRIC_METADATA } from '../thermal/constants';
import { latToMercatorY } from '../thermal/interpolate';
import type { ThermalGridOverlayInput } from './BasemapAdapter';

const VERTEX_SHADER_FLAT = `#version 300 es
precision highp float;
in vec2 a_uv;
uniform mat4 u_matrix;
uniform vec4 u_merc_bounds; // [mercWest, mercSouth, mercEast, mercNorth]
out vec2 v_uv;

void main() {
  float mx = mix(u_merc_bounds.x, u_merc_bounds.z, a_uv.x);
  float my = mix(u_merc_bounds.y, u_merc_bounds.w, a_uv.y);
  v_uv = a_uv;
  gl_Position = u_matrix * vec4(mx, my, 0.0, 1.0);
}
`;

const VERTEX_SHADER_TERRAIN = `#version 300 es
precision highp float;
in vec2 a_uv;
uniform vec4 u_tile_merc;   // [tileWest, tileSouth, tileEast, tileNorth]
uniform vec4 u_merc_bounds; // [mercWest, mercSouth, mercEast, mercNorth]
out vec2 v_uv;

void main() {
  vec2 clipPos = a_uv * 2.0 - 1.0;
  float mx = mix(u_tile_merc.x, u_tile_merc.z, a_uv.x);
  float my = mix(u_tile_merc.y, u_tile_merc.w, a_uv.y);
  float gridU = (mx - u_merc_bounds.x) / max(1e-7, u_merc_bounds.z - u_merc_bounds.x);
  float gridV = (u_merc_bounds.y - my) / max(1e-7, u_merc_bounds.y - u_merc_bounds.w);
  v_uv = vec2(gridU, gridV);
  gl_Position = vec4(clipPos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_uv;

uniform sampler2D u_data_tex;
uniform sampler2D u_lut_tex;
uniform vec2 u_grid_size;
uniform float u_opacity;
uniform float u_show_hatch;
uniform float u_is_categorical;

out vec4 fragColor;

float catmullRom(float p0, float p1, float p2, float p3, float t) {
  float t2 = t * t;
  float t3 = t2 * t;
  return 0.5 * (
    (2.0 * p1) +
    (-p0 + p2) * t +
    (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 +
    (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
  );
}

// Decodes 16-bit normalized scalar value packed into R (high byte) & G (low byte)
// B = valid flag (>0.5 valid), A = miss probability [0..1]
vec3 sampleTexel(vec2 ij) {
  vec2 clamped = clamp(ij, vec2(0.0), u_grid_size - 1.0);
  vec2 uv = (clamped + 0.5) / u_grid_size;
  vec4 raw = texture(u_data_tex, uv);
  float val = (raw.r * 65280.0 + raw.g * 255.0) / 65535.0;
  return vec3(val, raw.b, raw.a);
}

void main() {
  if (v_uv.x < 0.0 || v_uv.x > 1.0 || v_uv.y < 0.0 || v_uv.y > 1.0) {
    discard;
  }

  vec2 coord = v_uv * (u_grid_size - 1.0);
  vec2 iBase = floor(coord);
  vec2 f = coord - iBase;

  // Center 2x2 bilinear taps for validity check & fallback
  vec3 c00 = sampleTexel(iBase);
  vec3 c10 = sampleTexel(iBase + vec2(1.0, 0.0));
  vec3 c01 = sampleTexel(iBase + vec2(0.0, 1.0));
  vec3 c11 = sampleTexel(iBase + vec2(1.0, 1.0));

  float validMin = min(min(c00.y, c10.y), min(c01.y, c11.y));
  if (validMin < 0.5) {
    discard;
  }

  float normVal = 0.0;
  float bilinearVal = mix(mix(c00.x, c10.x, f.x), mix(c01.x, c11.x, f.x), f.y);

  // Explicit 4-row Catmull-Rom bicubic sampling (no dynamic array indexing for strict ANGLE/Metal GPUs)
  vec3 s00 = sampleTexel(iBase + vec2(-1.0, -1.0));
  vec3 s10 = sampleTexel(iBase + vec2( 0.0, -1.0));
  vec3 s20 = sampleTexel(iBase + vec2( 1.0, -1.0));
  vec3 s30 = sampleTexel(iBase + vec2( 2.0, -1.0));

  vec3 s01 = sampleTexel(iBase + vec2(-1.0,  0.0));
  vec3 s31 = sampleTexel(iBase + vec2( 2.0,  0.0));

  vec3 s02 = sampleTexel(iBase + vec2(-1.0,  1.0));
  vec3 s32 = sampleTexel(iBase + vec2( 2.0,  1.0));

  vec3 s03 = sampleTexel(iBase + vec2(-1.0,  2.0));
  vec3 s13 = sampleTexel(iBase + vec2( 0.0,  2.0));
  vec3 s23 = sampleTexel(iBase + vec2( 1.0,  2.0));
  vec3 s33 = sampleTexel(iBase + vec2( 2.0,  2.0));

  float outerValid = min(
    min(min(s00.y, s10.y), min(s20.y, s30.y)),
    min(
      min(min(s01.y, s31.y), min(s02.y, s32.y)),
      min(min(s03.y, s13.y), min(s23.y, s33.y))
    )
  );

  if (outerValid >= 0.5) {
    float r0 = catmullRom(s00.x, s10.x, s20.x, s30.x, f.x);
    float r1 = catmullRom(s01.x, c00.x, c10.x, s31.x, f.x);
    float r2 = catmullRom(s02.x, c01.x, c11.x, s32.x, f.x);
    float r3 = catmullRom(s03.x, s13.x, s23.x, s33.x, f.x);
    normVal = clamp(catmullRom(r0, r1, r2, r3, f.y), 0.0, 1.0);
  } else {
    normVal = clamp(bilinearVal, 0.0, 1.0);
  }

  // LUT lookup (nearest bin for categorical mode prevents band-edge muddiness)
  float lutCoord = normVal;
  if (u_is_categorical > 0.5) {
    lutCoord = (floor(normVal * 255.0) + 0.5) / 256.0;
  }
  vec4 color = texture(u_lut_tex, vec2(lutCoord, 0.5));

  float missProb = mix(mix(c00.z, c10.z, f.x), mix(c01.z, c11.z, f.x), f.y);
  vec3 finalRgb = color.rgb;

  // Cartographic uncertainty hatch when forecast miss probability exceeds 22%
  if (u_show_hatch > 0.5 && missProb > 0.22) {
    float strength = clamp((missProb - 0.22) / 0.55, 0.0, 1.0);
    float diag = fract((gl_FragCoord.x + gl_FragCoord.y) / 11.0);
    float lineMask = 1.0 - smoothstep(0.0, 0.22, abs(diag - 0.5));
    // Subtle dark/light alternating stripe so hatch reads clearly on any thermal hue
    finalRgb = mix(finalRgb, vec3(0.98, 0.99, 1.0), lineMask * strength * 0.32);
  }

  // Edge feathering across outer 2% to blend seamlessly with surrounding geography
  float edgeFade =
    smoothstep(0.0, 0.025, v_uv.x) *
    smoothstep(1.0, 0.975, v_uv.x) *
    smoothstep(0.0, 0.025, v_uv.y) *
    smoothstep(1.0, 0.975, v_uv.y);

  float alpha = clamp(color.a * u_opacity * edgeFade, 0.0, 1.0);
  // Premultiplied alpha for MapLibre default blendFunc(ONE, ONE_MINUS_SRC_ALPHA)
  fragColor = vec4(finalRgb * alpha, alpha);
}
`;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Unable to create WebGL shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Unable to create WebGL program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) || 'Unknown program link error';
    gl.deleteProgram(prog);
    throw new Error(info);
  }
  return prog;
}

function toMapLibreMercatorY(latDeg: number): number {
  return 0.5 - latToMercatorY(latDeg) / (2 * Math.PI);
}

function toMapLibreMercatorX(lngDeg: number): number {
  return (lngDeg + 180) / 360;
}

export class ScalarFieldLayer implements CustomLayerInterface {
  readonly id = 'tarsier-scalar-field';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;
  terrainTileRevision = 1;

  private map: MapLibreMap | null = null;
  private gl: WebGL2RenderingContext | null = null;

  private flatProgram: WebGLProgram | null = null;
  private terrainProgram: WebGLProgram | null = null;
  private flatVao: WebGLVertexArrayObject | null = null;
  private terrainVao: WebGLVertexArrayObject | null = null;
  private flatIndexCount = 0;
  private buffersToDelete: WebGLBuffer[] = [];

  private dataTexture: WebGLTexture | null = null;
  private lutTexture: WebGLTexture | null = null;

  private pendingOverlay: ThermalGridOverlayInput | null = null;
  private dataDirty = false;
  private lutDirty = false;
  private lastLutKey = '';
  private mercBounds: [number, number, number, number] = [0, 1, 1, 0];

  setOverlay(input: ThermalGridOverlayInput | null): void {
    this.pendingOverlay = input;
    this.dataDirty = true;
    const lutKey = input
      ? `${input.metricId}:${input.colorMode}:${input.colorblindSafe ? 'cb' : 'std'}`
      : '';
    if (lutKey !== this.lastLutKey) {
      this.lutDirty = true;
      this.lastLutKey = lutKey;
    }
    if (input) {
      const [west, south, east, north] = input.bounds;
      this.mercBounds = [
        toMapLibreMercatorX(west),
        toMapLibreMercatorY(south),
        toMapLibreMercatorX(east),
        toMapLibreMercatorY(north),
      ];
    }
    this.terrainTileRevision++;
    this.map?.triggerRepaint();
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    this.gl = gl;

    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
    const prevBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null;

    try {
      this.flatProgram = linkProgram(gl, VERTEX_SHADER_FLAT, FRAGMENT_SHADER);
      this.terrainProgram = linkProgram(gl, VERTEX_SHADER_TERRAIN, FRAGMENT_SHADER);
    } catch (err) {
      console.error('[Tarsier] ScalarFieldLayer shader init failed:', err);
      this.flatProgram = null;
      this.terrainProgram = null;
      return;
    }

    // Build 48x48 subdivided UV grid for distortion-free flat & wide-zoom rendering
    const segs = 48;
    const verts = new Float32Array((segs + 1) * (segs + 1) * 2);
    let vp = 0;
    for (let y = 0; y <= segs; y++) {
      const v = y / segs;
      for (let x = 0; x <= segs; x++) {
        verts[vp++] = x / segs;
        verts[vp++] = v;
      }
    }
    const indices = new Uint16Array(segs * segs * 6);
    let ip = 0;
    const stride = segs + 1;
    for (let y = 0; y < segs; y++) {
      for (let x = 0; x < segs; x++) {
        const i00 = y * stride + x;
        const i10 = i00 + 1;
        const i01 = i00 + stride;
        const i11 = i01 + 1;
        indices[ip++] = i00;
        indices[ip++] = i10;
        indices[ip++] = i11;
        indices[ip++] = i00;
        indices[ip++] = i11;
        indices[ip++] = i01;
      }
    }
    this.flatIndexCount = indices.length;

    const uvBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

    const idxBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

    this.flatVao = gl.createVertexArray();
    gl.bindVertexArray(this.flatVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    const flatAttrLoc = gl.getAttribLocation(this.flatProgram, 'a_uv');
    gl.enableVertexAttribArray(flatAttrLoc);
    gl.vertexAttribPointer(flatAttrLoc, 2, gl.FLOAT, false, 0, 0);

    // Simple quad for terrain tile pass
    const quadVerts = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
    const quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);

    this.terrainVao = gl.createVertexArray();
    gl.bindVertexArray(this.terrainVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    const terrainAttrLoc = gl.getAttribLocation(this.terrainProgram, 'a_uv');
    gl.enableVertexAttribArray(terrainAttrLoc);
    gl.vertexAttribPointer(terrainAttrLoc, 2, gl.FLOAT, false, 0, 0);

    this.buffersToDelete = [uvBuf, idxBuf, quadBuf];

    // Textures
    this.dataTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.dataTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    this.lutTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.lutTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    gl.bindVertexArray(prevVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, prevBuf);
    this.dataDirty = Boolean(this.pendingOverlay);
    this.lutDirty = Boolean(this.pendingOverlay);
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    if (this.flatProgram) gl.deleteProgram(this.flatProgram);
    if (this.terrainProgram) gl.deleteProgram(this.terrainProgram);
    if (this.flatVao) gl.deleteVertexArray(this.flatVao);
    if (this.terrainVao) gl.deleteVertexArray(this.terrainVao);
    if (this.dataTexture) gl.deleteTexture(this.dataTexture);
    if (this.lutTexture) gl.deleteTexture(this.lutTexture);
    for (const buf of this.buffersToDelete) gl.deleteBuffer(buf);

    this.flatProgram = null;
    this.terrainProgram = null;
    this.flatVao = null;
    this.terrainVao = null;
    this.dataTexture = null;
    this.lutTexture = null;
    this.buffersToDelete = [];
    this.gl = null;
    this.map = null;
  }

  private syncTextures(gl: WebGL2RenderingContext): void {
    const input = this.pendingOverlay;
    if (!input || !this.dataTexture || !this.lutTexture) return;

    if (this.dataDirty) {
      const { width, height, values, missProbabilityPct, metricId } = input;
      const [minVal, maxVal] = METRIC_METADATA[metricId].domain;
      const span = Math.max(1e-6, maxVal - minVal);
      const rgba = new Uint8Array(width * height * 4);

      for (let i = 0; i < width * height; i++) {
        const val = values[i]!;
        const o = i * 4;
        if (!Number.isFinite(val)) {
          rgba[o] = 0;
          rgba[o + 1] = 0;
          rgba[o + 2] = 0;
          rgba[o + 3] = 0;
          continue;
        }
        const norm = Math.max(0, Math.min(1, (val - minVal) / span));
        const q16 = Math.round(norm * 65535);
        rgba[o] = (q16 >> 8) & 0xff;
        rgba[o + 1] = q16 & 0xff;
        rgba[o + 2] = 255; // valid mask
        const miss = missProbabilityPct ? missProbabilityPct[i] ?? 0 : 0;
        rgba[o + 3] = Math.max(0, Math.min(255, Math.round((miss / 100) * 255)));
      }

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.dataTexture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      this.dataDirty = false;
    }

    if (this.lutDirty) {
      const lut = buildColormapLUT(input.metricId, input.colorMode, input.colorblindSafe);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.lutTexture);
      const filter = input.colorMode === 'categorical' ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
      this.lutDirty = false;
    }
  }

  private bindSharedUniforms(gl: WebGL2RenderingContext, program: WebGLProgram): void {
    const input = this.pendingOverlay!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.dataTexture);
    gl.uniform1i(gl.getUniformLocation(program, 'u_data_tex'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTexture);
    gl.uniform1i(gl.getUniformLocation(program, 'u_lut_tex'), 1);

    gl.uniform4fv(gl.getUniformLocation(program, 'u_merc_bounds'), this.mercBounds);
    gl.uniform2f(gl.getUniformLocation(program, 'u_grid_size'), input.width, input.height);
    gl.uniform1f(gl.getUniformLocation(program, 'u_opacity'), input.opacity);
    gl.uniform1f(gl.getUniformLocation(program, 'u_show_hatch'), input.showUncertaintyHatch ? 1 : 0);
    gl.uniform1f(
      gl.getUniformLocation(program, 'u_is_categorical'),
      input.colorMode === 'categorical' ? 1 : 0
    );
  }

  render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    if (!this.pendingOverlay || !this.flatProgram || !this.flatVao) return;
    if (gl.isContextLost()) return;
    try {
      this.syncTextures(gl);

      const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
      const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
      const prevCull = gl.isEnabled(gl.CULL_FACE);
      const prevDepth = gl.isEnabled(gl.DEPTH_TEST);

      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DEPTH_TEST);

      gl.useProgram(this.flatProgram);
      const rawMatrix = options.defaultProjectionData?.mainMatrix ?? options.modelViewProjectionMatrix;
      const matrix = rawMatrix instanceof Float32Array ? rawMatrix : new Float32Array(rawMatrix);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.flatProgram, 'u_matrix'), false, matrix);
      this.bindSharedUniforms(gl, this.flatProgram);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(this.flatVao);
      gl.drawElements(gl.TRIANGLES, this.flatIndexCount, gl.UNSIGNED_SHORT, 0);

      gl.bindVertexArray(prevVao);
      gl.useProgram(prevProgram);
      gl.activeTexture(gl.TEXTURE0);
      if (prevCull) gl.enable(gl.CULL_FACE);
      if (prevDepth) gl.enable(gl.DEPTH_TEST);
    } catch (err) {
      console.warn('[Tarsier] ScalarFieldLayer render skipped:', err);
    }
  }

  renderToTerrainTile(gl: WebGL2RenderingContext, options: CustomTerrainRenderInput): void {
    if (!this.pendingOverlay || !this.terrainProgram || !this.terrainVao) return;
    if (gl.isContextLost()) return;
    try {
      this.syncTextures(gl);

      const { x, y, z } = options.tileID.canonical;
      const n = Math.pow(2, z);
      const tileWest = x / n;
      const tileEast = (x + 1) / n;
      const tileNorth = y / n;
      const tileSouth = (y + 1) / n;

      // Quick AABB overlap check in Mercator space
      const [mW, mS, mE, mN] = this.mercBounds;
      if (tileEast < mW || tileWest > mE || tileSouth < mN || tileNorth > mS) {
        return;
      }

      const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
      const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
      const prevCull = gl.isEnabled(gl.CULL_FACE);
      const prevDepth = gl.isEnabled(gl.DEPTH_TEST);

      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DEPTH_TEST);

      gl.useProgram(this.terrainProgram);
      gl.uniform4f(
        gl.getUniformLocation(this.terrainProgram, 'u_tile_merc'),
        tileWest,
        tileSouth,
        tileEast,
        tileNorth
      );
      this.bindSharedUniforms(gl, this.terrainProgram);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(this.terrainVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindVertexArray(prevVao);
      gl.useProgram(prevProgram);
      gl.activeTexture(gl.TEXTURE0);
      if (prevCull) gl.enable(gl.CULL_FACE);
      if (prevDepth) gl.enable(gl.DEPTH_TEST);
    } catch (err) {
      console.warn('[Tarsier] ScalarFieldLayer terrain render skipped:', err);
    }
  }

  getGLContext(): WebGL2RenderingContext | null {
    return this.gl;
  }
}
