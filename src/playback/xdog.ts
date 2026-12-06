/**
 * Pure TypedArray computer-vision primitives for Fumetto's Edge-Tracer and
 * shared Coloring-Page filter. Zero DOM dependencies — safe in Web Workers,
 * Node, rstest, and browser main thread.
 */

export interface XDoGOptions {
  /** Base Gaussian standard deviation in pixels. Default: 0.9. */
  sigma?: number;
  /** Ratio between wider and narrower Gaussian sigmas. Default: 1.6. */
  k?: number;
  /** Difference-of-Gaussians sharpening gain. Default derived from sensitivity (18 at 0.5). */
  p?: number;
  /** Soft ramp threshold in [0..1]. Default derived from sensitivity (0.55 at 0.5). */
  epsilon?: number;
  /** Soft ramp steepness (tanh slope). Default: 10. */
  phi?: number;
  /** User sensitivity knob in [0..1] (default 0.5), mapped monotonically to epsilon & p. */
  sensitivity?: number;
}

export interface XDoGResult {
  width: number;
  height: number;
  /** Float32 luminance in [0..1] after XDoG (0 = black ink, 1 = paper white). */
  response: Float32Array;
  /** Binary ink mask (1 = ink, 0 = paper), length = width * height. */
  inkMask: Uint8Array;
}

const DEFAULT_SIGMA = 0.9;
const DEFAULT_K = 1.6;
const DEFAULT_PHI = 10;
const DEFAULT_SENSITIVITY = 0.5;
const EDT_INF = 1e12;
export const DEFAULT_MAX_TRACE_SIDE = 512;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (x <= edge0) return 0;
  if (x >= edge1) return 1;
  const t = (x - edge0) / (edge1 - edge0);
  return t * t * (3 - 2 * t);
}

/**
 * Downscales an RGBA buffer with fast box-area averaging so its longest side
 * does not exceed `maxSide`. Returns the original buffer view (zero-copy) when
 * dimensions are already within bounds.
 */
export function downscaleRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  maxSide: number = DEFAULT_MAX_TRACE_SIDE,
): { rgba: Uint8Array; width: number; height: number; scaled: boolean } {
  const safeW = Math.max(0, Math.floor(width));
  const safeH = Math.max(0, Math.floor(height));
  const pixelCount = safeW * safeH;
  const asUint8 =
    rgba instanceof Uint8Array && !(rgba instanceof Uint8ClampedArray)
      ? rgba
      : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);

  if (
    pixelCount === 0 ||
    maxSide <= 0 ||
    Math.max(safeW, safeH) <= maxSide ||
    rgba.length < pixelCount * 4
  ) {
    return { rgba: asUint8, width: safeW, height: safeH, scaled: false };
  }

  const scale = maxSide / Math.max(safeW, safeH);
  const dstW = Math.max(1, Math.round(safeW * scale));
  const dstH = Math.max(1, Math.round(safeH * scale));
  const out = new Uint8Array(dstW * dstH * 4);

  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = Math.floor((dy * safeH) / dstH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * safeH) / dstH));
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = Math.floor((dx * safeW) / dstW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * safeW) / dstW));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let n = 0;

      for (let sy = sy0; sy < sy1; sy++) {
        let p = (sy * safeW + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          sumR += rgba[p];
          sumG += rgba[p + 1];
          sumB += rgba[p + 2];
          sumA += rgba[p + 3];
          p += 4;
          n++;
        }
      }

      const inv = n > 0 ? 1 / n : 0;
      const dstP = (dy * dstW + dx) * 4;
      out[dstP] = Math.round(sumR * inv);
      out[dstP + 1] = Math.round(sumG * inv);
      out[dstP + 2] = Math.round(sumB * inv);
      out[dstP + 3] = Math.round(sumA * inv);
    }
  }

  return { rgba: out, width: dstW, height: dstH, scaled: true };
}

/**
 * Converts RGBA pixels to normalized [0..1] BT.601 grayscale luminance,
 * alpha-composited (flattened) over pure white paper (255, 255, 255).
 */
export function rgbaToGrayscale(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): Float32Array {
  const count = Math.max(0, width * height);
  const gray = new Float32Array(count);
  if (count === 0 || rgba.length < count * 4) {
    gray.fill(1);
    return gray;
  }

  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const alpha = rgba[p + 3] / 255;
    if (alpha <= 0) {
      gray[i] = 1;
      continue;
    }
    const r = rgba[p] / 255;
    const g = rgba[p + 1] / 255;
    const b = rgba[p + 2] / 255;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    // Flatten over white paper: out = lum * alpha + 1 * (1 - alpha)
    gray[i] = alpha >= 1 ? lum : lum * alpha + (1 - alpha);
  }

  return gray;
}

function buildGaussianKernel1D(sigma: number): Float32Array {
  const safeSigma = Math.max(0.05, sigma);
  const radius = Math.max(1, Math.ceil(safeSigma * 3));
  const size = radius * 2 + 1;
  const kernel = new Float32Array(size);
  const invTwoSigmaSq = 1 / (2 * safeSigma * safeSigma);
  let sum = 0;

  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-(i * i) * invTwoSigmaSq);
    kernel[i + radius] = w;
    sum += w;
  }

  const invSum = sum > 0 ? 1 / sum : 1;
  for (let i = 0; i < size; i++) {
    kernel[i] *= invSum;
  }

  return kernel;
}

/**
 * Separable 2D Gaussian blur (horizontal pass + vertical pass) with edge-clamped borders.
 */
export function gaussianBlur(
  gray: Float32Array,
  width: number,
  height: number,
  sigma: number,
): Float32Array {
  const count = Math.max(0, width * height);
  const out = new Float32Array(count);
  if (count === 0 || width <= 0 || height <= 0) {
    return out;
  }

  if (sigma <= 0.05) {
    out.set(gray.subarray(0, count));
    return out;
  }

  const kernel = buildGaussianKernel1D(sigma);
  const radius = (kernel.length - 1) >> 1;
  const temp = new Float32Array(count);
  const maxX = width - 1;
  const maxY = height - 1;

  // Horizontal pass: split clamped borders from branch-free interior for speed
  const leftEnd = Math.min(radius, width);
  const rightStart = Math.max(leftEnd, width - radius);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;

    for (let x = 0; x < leftEnd; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = x + k;
        if (sx < 0) sx = 0;
        else if (sx > maxX) sx = maxX;
        acc += gray[rowOffset + sx] * kernel[k + radius];
      }
      temp[rowOffset + x] = acc;
    }

    for (let x = leftEnd; x < rightStart; x++) {
      let acc = 0;
      const base = rowOffset + x - radius;
      for (let ki = 0; ki < kernel.length; ki++) {
        acc += gray[base + ki] * kernel[ki];
      }
      temp[rowOffset + x] = acc;
    }

    for (let x = rightStart; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = x + k;
        if (sx < 0) sx = 0;
        else if (sx > maxX) sx = maxX;
        acc += gray[rowOffset + sx] * kernel[k + radius];
      }
      temp[rowOffset + x] = acc;
    }
  }

  // Vertical pass: accumulate full rows sequentially for CPU cache locality
  for (let y = 0; y < height; y++) {
    const dstRow = y * width;
    for (let k = -radius; k <= radius; k++) {
      let sy = y + k;
      if (sy < 0) sy = 0;
      else if (sy > maxY) sy = maxY;
      const kw = kernel[k + radius];
      const srcRow = sy * width;
      for (let x = 0; x < width; x++) {
        out[dstRow + x] += temp[srcRow + x] * kw;
      }
    }
  }

  return out;
}

/**
 * Extended Difference of Gaussians (XDoG) ridge/ink detector.
 *
 * Uses zero-mean high-pass DoG contrast `T = 1 + p * (G_sigma - G_{k*sigma})`
 * followed by a smooth hyperbolic-tangent ramp below `epsilon`. Because flat
 * regions of ANY luminance (white paper, saturated red/blue fills, dark coats,
 * night skies) yield `G_sigma - G_{k*sigma} = 0`, flat dark fills stay out of
 * the ink mask while crisp dark ink ridges are isolated cleanly.
 *
 * Accepts either an RGBA buffer (`Uint8ClampedArray | Uint8Array`) or a
 * precomputed normalized `[0..1]` grayscale `Float32Array`.
 */
export function computeXDoG(
  input: Uint8ClampedArray | Uint8Array | Float32Array,
  width: number,
  height: number,
  opts?: XDoGOptions,
): XDoGResult {
  const count = Math.max(0, width * height);
  const response = new Float32Array(count);
  const inkMask = new Uint8Array(count);

  if (count === 0 || width <= 0 || height <= 0) {
    return { width: Math.max(0, width), height: Math.max(0, height), response, inkMask };
  }

  const isRgbaInput = !(input instanceof Float32Array);
  const gray = isRgbaInput
    ? rgbaToGrayscale(input, width, height)
    : input;

  const sensitivity = clamp(opts?.sensitivity ?? DEFAULT_SENSITIVITY, 0, 1);
  const sigma = Math.max(0.2, opts?.sigma ?? DEFAULT_SIGMA);
  const k = Math.max(1.05, opts?.k ?? DEFAULT_K);
  // At sensitivity = 0.5 -> p = 18, epsilon = 0.55.
  // Monotonically increases sensitivity from 0 -> 1.
  const p = opts?.p ?? 10 + sensitivity * 16;
  const epsilon = clamp(opts?.epsilon ?? 0.25 + sensitivity * 0.6, 0.02, 0.98);
  const phi = Math.max(0.5, opts?.phi ?? DEFAULT_PHI);

  const g1 = gaussianBlur(gray, width, height, sigma);
  const g2 = gaussianBlur(gray, width, height, sigma * k);

  // When RGBA input contains transparency (e.g. a white shape on transparent PNG),
  // compute silhouette DoG on inverted alpha so opaque white edges still outline crisply.
  let alphaG1: Float32Array | null = null;
  let alphaG2: Float32Array | null = null;
  if (isRgbaInput && input.length >= count * 4) {
    let hasTransparent = false;
    let hasOpaque = false;
    for (let i = 0; i < count; i++) {
      const a = input[i * 4 + 3];
      if (a < 245) hasTransparent = true;
      if (a >= 32) hasOpaque = true;
      if (hasTransparent && hasOpaque) break;
    }
    if (hasTransparent && hasOpaque) {
      const invAlpha = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        invAlpha[i] = 1 - input[i * 4 + 3] / 255;
      }
      alphaG1 = gaussianBlur(invAlpha, width, height, sigma);
      alphaG2 = gaussianBlur(invAlpha, width, height, sigma * k);
    }
  }

  for (let i = 0; i < count; i++) {
    let diff = g1[i] - g2[i];
    if (alphaG1 && alphaG2 && input[i * 4 + 3] >= 32) {
      const alphaDiff = alphaG1[i] - alphaG2[i];
      if (alphaDiff < diff) {
        diff = alphaDiff;
      }
    }
    const sharpened = 1 + p * diff;

    if (sharpened >= epsilon) {
      response[i] = 1;
      inkMask[i] = 0;
    } else {
      const r = clamp(1 + Math.tanh(phi * (sharpened - epsilon)), 0, 1);
      response[i] = r;
      inkMask[i] = r < 0.5 ? 1 : 0;
    }
  }

  return { width, height, response, inkMask };
}

/**
 * 1D squared Euclidean Distance Transform (Felzenszwalb & Huttenlocher, 2012).
 * Computes D_f(q) = min_p ((q - p)^2 + f[p]) in O(n) time.
 * Skips infinite sites so INF - INF never produces NaN.
 */
function edt1D(
  f: Float32Array,
  n: number,
  out: Float32Array,
  v: Int32Array,
  z: Float64Array,
): void {
  let k = -1;

  for (let q = 0; q < n; q++) {
    const fq = f[q];
    if (fq >= EDT_INF) {
      continue;
    }

    if (k < 0) {
      k = 0;
      v[0] = q;
      z[0] = -Infinity;
      z[1] = Infinity;
      continue;
    }

    let s = 0;
    while (k >= 0) {
      const vk = v[k];
      s = (fq + q * q - (f[vk] + vk * vk)) / (2 * (q - vk));
      if (s <= z[k]) {
        k--;
      } else {
        break;
      }
    }

    k++;
    v[k] = q;
    z[k] = k === 0 ? -Infinity : s;
    z[k + 1] = Infinity;
  }

  if (k < 0) {
    for (let q = 0; q < n; q++) {
      out[q] = EDT_INF;
    }
    return;
  }

  let idx = 0;
  for (let q = 0; q < n; q++) {
    while (z[idx + 1] < q) {
      idx++;
    }
    const d = q - v[idx];
    out[q] = d * d + f[v[idx]];
  }
}

/**
 * Exact 2D Felzenszwalb-Huttenlocher squared-EDT on a binary inkMask (`1 = ink, 0 = paper`).
 * Returns Euclidean distance in pixels from each ink pixel to its nearest paper pixel
 * (the local half-width stroke radius `r(x, y)`), and `0` for paper pixels.
 */
export function computeInkWidthMap(
  inkMask: Uint8Array,
  width: number,
  height: number,
): Float32Array {
  const count = Math.max(0, width * height);
  const radiusMap = new Float32Array(count);
  if (count === 0 || width <= 0 || height <= 0 || inkMask.length < count) {
    return radiusMap;
  }

  const maxDim = Math.max(width, height);
  const fBuf = new Float32Array(maxDim);
  const dBuf = new Float32Array(maxDim);
  const vBuf = new Int32Array(maxDim);
  const zBuf = new Float64Array(maxDim + 1);

  const verticalSq = new Float32Array(count);

  // Pass 1: transform along columns
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      fBuf[y] = inkMask[y * width + x] !== 0 ? EDT_INF : 0;
    }
    edt1D(fBuf, height, dBuf, vBuf, zBuf);
    for (let y = 0; y < height; y++) {
      verticalSq[y * width + x] = dBuf[y];
    }
  }

  // Pass 2: transform along rows
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      fBuf[x] = verticalSq[rowOffset + x];
    }
    edt1D(fBuf, width, dBuf, vBuf, zBuf);
    for (let x = 0; x < width; x++) {
      const idx = rowOffset + x;
      if (inkMask[idx] === 0) {
        radiusMap[idx] = 0;
      } else {
        const sq = dBuf[x];
        if (sq >= EDT_INF * 0.5) {
          // Degenerate all-ink mask fallback: distance to nearest image edge
          radiusMap[idx] = Math.min(x + 1, width - x, y + 1, height - y);
        } else {
          radiusMap[idx] = Math.sqrt(sq);
        }
      }
    }
  }

  return radiusMap;
}

/** Alias for `computeInkWidthMap` (exact O(N) 2D Euclidean Distance Transform). */
export const computeDistanceTransform = computeInkWidthMap;

/**
 * Samples the ink RGB color at `(x, y)` (searching a 3x3 neighborhood for the
 * darkest opaque pixel so minor skeleton offsets still pick up the true ink color).
 * Returns a `#rrggbb` hex string, falling back to `#18181b` (Ink) if transparent or near-white.
 */
export function sampleInkColor(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
): string {
  const defaultInk = "#18181b";
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return defaultInk;
  }

  const cx = clamp(Math.round(x), 0, width - 1);
  const cy = clamp(Math.round(y), 0, height - 1);

  let bestLum = Infinity;
  let bestR = 24;
  let bestG = 24;
  let bestB = 27;
  let found = false;

  for (let dy = -1; dy <= 1; dy++) {
    const ny = cy + dy;
    if (ny < 0 || ny >= height) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx;
      if (nx < 0 || nx >= width) continue;
      const p = (ny * width + nx) * 4;
      const a = rgba[p + 3];
      if (a < 64) continue;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < bestLum) {
        bestLum = lum;
        bestR = r;
        bestG = g;
        bestB = b;
        found = true;
      }
    }
  }

  if (!found || bestLum > 210) {
    return defaultInk;
  }

  // Clamp very near-black to crisp Ink (#18181b) for cohesive line rendering,
  // while preserving colored ink (sepia, navy, crimson outlines).
  if (bestR <= 36 && bestG <= 36 && bestB <= 40) {
    return defaultInk;
  }

  const hr = bestR.toString(16).padStart(2, "0");
  const hg = bestG.toString(16).padStart(2, "0");
  const hb = bestB.toString(16).padStart(2, "0");
  return `#${hr}${hg}${hb}`;
}

// ============================================================================
// SOTA Artistic Line-Art Pipeline (Bilateral + Structure Tensor + FDoG + LIC)
// ============================================================================

export interface StructureTensorField {
  width: number;
  height: number;
  /** Unit tangent x-component per pixel (parallel to local edge contour). */
  tx: Float32Array;
  /** Unit tangent y-component per pixel (parallel to local edge contour). */
  ty: Float32Array;
  /** Unit normal x-component per pixel (perpendicular to local edge contour). */
  nx: Float32Array;
  /** Unit normal y-component per pixel (perpendicular to local edge contour). */
  ny: Float32Array;
  /** Local anisotropy / directional coherence in [0..1]. */
  coherence: Float32Array;
  /** Fine-scale 3x3 Scharr gradient magnitude (normalized ~[0..1]). */
  gradientMag: Float32Array;
  /** Smoothed structure tensor trace (E + G), measuring local edge energy. */
  energy: Float32Array;
}

export interface FlowXDoGOptions {
  /** Edge extraction sensitivity in [0..1]. Default: 0.52. */
  sensitivity?: number;
  /** Narrow 1D normal DoG sigma in pixels. Default: 0.9. */
  sigmaE?: number;
  /** Wide-to-narrow sigma ratio for 1D normal DoG. Default: 1.7. */
  k?: number;
  /** Structure tensor Gaussian smoothing sigma. Default: 1.6. */
  sigmaTensor?: number;
  /** Tangent Line Integral Convolution (LIC) Gaussian sigma. Default: 1.8. */
  sigmaM?: number;
  /** Bilateral pre-filter spatial radius in pixels. Default: 2. */
  bilateralRadius?: number;
  /** Bilateral pre-filter spatial sigma in pixels. Default: 1.6. */
  bilateralSigmaSpatial?: number;
  /** Bilateral pre-filter luminance range sigma in [0..1]. Default: 0.08. */
  bilateralSigmaRange?: number;
}

export interface FlowXDoGResult {
  width: number;
  height: number;
  /** Smooth 256-level anti-aliased paper factor in [0..1] (0 = ink core, 1 = pure white). */
  response: Float32Array;
  /** Binary ink mask (1 = ink, 0 = paper), derived from response < 0.5. */
  inkMask: Uint8Array;
  /** Edge-preserving bilateral-filtered luminance in [0..1]. */
  filteredGray: Float32Array;
}

/**
 * Edge-preserving separable bilateral filter (Pham & van Vliet horizontal + vertical
 * 1D passes) with precomputed spatial weights and a symmetric range Gaussian LUT
 * (zero `Math.exp` calls inside pixel loops). Flattens flat-color noise and JPEG
 * compression artifacts while keeping character silhouettes, eyes, clothing folds,
 * and architectural contours razor sharp.
 */
export function bilateralFilter(
  gray: Float32Array,
  width: number,
  height: number,
  spatialRadius = 2,
  sigmaSpatial = 1.6,
  sigmaRange = 0.08,
): Float32Array {
  const count = Math.max(0, width * height);
  const out = new Float32Array(count);
  if (count === 0 || width <= 0 || height <= 0) {
    return out;
  }

  const r = Math.max(0, Math.min(6, Math.round(spatialRadius)));
  if (r === 0 || sigmaSpatial <= 0.05 || sigmaRange <= 1e-4) {
    out.set(gray.subarray(0, count));
    return out;
  }

  const sw = new Float32Array(r + 1);
  const invTwoSigmaS2 = 1 / (2 * sigmaSpatial * sigmaSpatial);
  for (let d = 0; d <= r; d++) {
    sw[d] = Math.exp(-(d * d) * invTwoSigmaS2);
  }

  // Symmetric LUT over (v - c) in [-1..1] -> index [0..1024]
  const LUT_HALF = 512;
  const LUT_LEN = LUT_HALF * 2 + 1;
  const rangeLut = new Float32Array(LUT_LEN);
  const invTwoSigmaR2 = 1 / (2 * sigmaRange * sigmaRange);
  for (let i = 0; i < LUT_LEN; i++) {
    const d = (i - LUT_HALF) / LUT_HALF;
    rangeLut[i] = Math.exp(-(d * d) * invTwoSigmaR2);
  }

  const temp = new Float32Array(count);
  const maxX = width - 1;
  const maxY = height - 1;
  const leftEnd = Math.min(r, width);
  const rightStart = Math.max(leftEnd, width - r);

  const rangeWeightSafe = (v: number, c: number): number => {
    const idx = ((v - c) * LUT_HALF + LUT_HALF + 0.5) | 0;
    return rangeLut[idx < 0 ? 0 : idx >= LUT_LEN ? LUT_LEN - 1 : idx];
  };

  // Horizontal pass (clamped borders + branch-free unrolled interior for r === 2)
  if (r === 2) {
    const sw0 = sw[0];
    const sw1 = sw[1];
    const sw2 = sw[2];
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < leftEnd; x++) {
        const c = gray[row + x];
        let sum = c * sw0;
        let wSum = sw0;
        for (let k = -2; k <= 2; k++) {
          if (k === 0) continue;
          let sx = x + k;
          if (sx < 0) sx = 0;
          else if (sx > maxX) sx = maxX;
          const v = gray[row + sx];
          const w = (k === -1 || k === 1 ? sw1 : sw2) * rangeWeightSafe(v, c);
          sum += v * w;
          wSum += w;
        }
        temp[row + x] = clamp(sum / wSum, 0, 1);
      }

      for (let x = leftEnd; x < rightStart; x++) {
        const idx = row + x;
        const c = gray[idx];
        let sum = c * sw0;
        let wSum = sw0;
        let v: number;
        let w: number;
        let li: number;

        v = gray[idx - 2]; li = ((v - c) * LUT_HALF + LUT_HALF) | 0; w = sw2 * rangeLut[li < 0 ? 0 : li >= LUT_LEN ? LUT_LEN - 1 : li]; sum += v * w; wSum += w;
        v = gray[idx - 1]; li = ((v - c) * LUT_HALF + LUT_HALF) | 0; w = sw1 * rangeLut[li < 0 ? 0 : li >= LUT_LEN ? LUT_LEN - 1 : li]; sum += v * w; wSum += w;
        v = gray[idx + 1]; li = ((v - c) * LUT_HALF + LUT_HALF) | 0; w = sw1 * rangeLut[li < 0 ? 0 : li >= LUT_LEN ? LUT_LEN - 1 : li]; sum += v * w; wSum += w;
        v = gray[idx + 2]; li = ((v - c) * LUT_HALF + LUT_HALF) | 0; w = sw2 * rangeLut[li < 0 ? 0 : li >= LUT_LEN ? LUT_LEN - 1 : li]; sum += v * w; wSum += w;

        const res = sum / wSum;
        temp[idx] = res < 0 ? 0 : res > 1 ? 1 : res;
      }

      for (let x = rightStart; x < width; x++) {
        const c = gray[row + x];
        let sum = c * sw0;
        let wSum = sw0;
        for (let k = -2; k <= 2; k++) {
          if (k === 0) continue;
          let sx = x + k;
          if (sx < 0) sx = 0;
          else if (sx > maxX) sx = maxX;
          const v = gray[row + sx];
          const w = (k === -1 || k === 1 ? sw1 : sw2) * rangeWeightSafe(v, c);
          sum += v * w;
          wSum += w;
        }
        temp[row + x] = clamp(sum / wSum, 0, 1);
      }
    }

    // Vertical pass (temp is guaranteed in [0..1] -> branchless LUT lookup in interior!)
    const topEnd = Math.min(2, height);
    const botStart = Math.max(topEnd, height - 2);
    const w2 = width * 2;

    for (let y = 0; y < topEnd; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const c = temp[row + x];
        let sum = c * sw0;
        let wSum = sw0;
        for (let k = -2; k <= 2; k++) {
          if (k === 0) continue;
          let sy = y + k;
          if (sy < 0) sy = 0;
          else if (sy > maxY) sy = maxY;
          const v = temp[sy * width + x];
          const w = (k === -1 || k === 1 ? sw1 : sw2) * rangeLut[((v - c) * LUT_HALF + LUT_HALF) | 0];
          sum += v * w;
          wSum += w;
        }
        out[row + x] = sum / wSum;
      }
    }

    for (let y = topEnd; y < botStart; y++) {
      const r0 = y * width;
      const rM2 = r0 - w2;
      const rM1 = r0 - width;
      const rP1 = r0 + width;
      const rP2 = r0 + w2;
      for (let x = 0; x < width; x++) {
        const c = temp[r0 + x];
        let sum = c * sw0;
        let wSum = sw0;
        let v: number;
        let w: number;

        v = temp[rM2 + x]; w = sw2 * rangeLut[((v - c) * LUT_HALF + LUT_HALF) | 0]; sum += v * w; wSum += w;
        v = temp[rM1 + x]; w = sw1 * rangeLut[((v - c) * LUT_HALF + LUT_HALF) | 0]; sum += v * w; wSum += w;
        v = temp[rP1 + x]; w = sw1 * rangeLut[((v - c) * LUT_HALF + LUT_HALF) | 0]; sum += v * w; wSum += w;
        v = temp[rP2 + x]; w = sw2 * rangeLut[((v - c) * LUT_HALF + LUT_HALF) | 0]; sum += v * w; wSum += w;

        out[r0 + x] = sum / wSum;
      }
    }

    for (let y = botStart; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const c = temp[row + x];
        let sum = c * sw0;
        let wSum = sw0;
        for (let k = -2; k <= 2; k++) {
          if (k === 0) continue;
          let sy = y + k;
          if (sy < 0) sy = 0;
          else if (sy > maxY) sy = maxY;
          const v = temp[sy * width + x];
          const w = (k === -1 || k === 1 ? sw1 : sw2) * rangeLut[((v - c) * LUT_HALF + LUT_HALF) | 0];
          sum += v * w;
          wSum += w;
        }
        out[row + x] = sum / wSum;
      }
    }

    return out;
  }

  // Generic radius separable bilateral pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const c = gray[row + x];
      let sum = c * sw[0];
      let wSum = sw[0];
      for (let k = -r; k <= r; k++) {
        if (k === 0) continue;
        let sx = x + k;
        if (sx < 0) sx = 0;
        else if (sx > maxX) sx = maxX;
        const v = gray[row + sx];
        const w = sw[k < 0 ? -k : k] * rangeWeightSafe(v, c);
        sum += v * w;
        wSum += w;
      }
      temp[row + x] = clamp(sum / wSum, 0, 1);
    }
  }

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const c = temp[row + x];
      let sum = c * sw[0];
      let wSum = sw[0];
      for (let k = -r; k <= r; k++) {
        if (k === 0) continue;
        let sy = y + k;
        if (sy < 0) sy = 0;
        else if (sy > maxY) sy = maxY;
        const v = temp[sy * width + x];
        const w = sw[k < 0 ? -k : k] * rangeLut[((v - c) * LUT_HALF + LUT_HALF) | 0];
        sum += v * w;
        wSum += w;
      }
      out[row + x] = sum / wSum;
    }
  }

  return out;
}

/**
 * Separable 2D Gaussian blur for 3 co-located Float32Array planes simultaneously
 * (used to smooth Structure Tensor components E, F, G with minimal loop overhead).
 */
function gaussianBlur3(
  a: Float32Array,
  b: Float32Array,
  c: Float32Array,
  width: number,
  height: number,
  sigma: number,
): [Float32Array, Float32Array, Float32Array] {
  const count = width * height;
  const outA = new Float32Array(count);
  const outB = new Float32Array(count);
  const outC = new Float32Array(count);
  if (count === 0 || sigma <= 0.05) {
    outA.set(a.subarray(0, count));
    outB.set(b.subarray(0, count));
    outC.set(c.subarray(0, count));
    return [outA, outB, outC];
  }

  const kernel = buildGaussianKernel1D(sigma);
  const radius = (kernel.length - 1) >> 1;
  const kLen = kernel.length;
  const tmpA = new Float32Array(count);
  const tmpB = new Float32Array(count);
  const tmpC = new Float32Array(count);
  const maxX = width - 1;
  const maxY = height - 1;
  const leftEnd = Math.min(radius, width);
  const rightStart = Math.max(leftEnd, width - radius);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < leftEnd; x++) {
      let accA = 0;
      let accB = 0;
      let accC = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = x + k;
        if (sx < 0) sx = 0;
        else if (sx > maxX) sx = maxX;
        const kw = kernel[k + radius];
        const idx = row + sx;
        accA += a[idx] * kw;
        accB += b[idx] * kw;
        accC += c[idx] * kw;
      }
      tmpA[row + x] = accA;
      tmpB[row + x] = accB;
      tmpC[row + x] = accC;
    }

    for (let x = leftEnd; x < rightStart; x++) {
      let accA = 0;
      let accB = 0;
      let accC = 0;
      const base = row + x - radius;
      for (let ki = 0; ki < kLen; ki++) {
        const kw = kernel[ki];
        const idx = base + ki;
        accA += a[idx] * kw;
        accB += b[idx] * kw;
        accC += c[idx] * kw;
      }
      tmpA[row + x] = accA;
      tmpB[row + x] = accB;
      tmpC[row + x] = accC;
    }

    for (let x = rightStart; x < width; x++) {
      let accA = 0;
      let accB = 0;
      let accC = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = x + k;
        if (sx < 0) sx = 0;
        else if (sx > maxX) sx = maxX;
        const kw = kernel[k + radius];
        const idx = row + sx;
        accA += a[idx] * kw;
        accB += b[idx] * kw;
        accC += c[idx] * kw;
      }
      tmpA[row + x] = accA;
      tmpB[row + x] = accB;
      tmpC[row + x] = accC;
    }
  }

  for (let y = 0; y < height; y++) {
    const dstRow = y * width;
    for (let k = -radius; k <= radius; k++) {
      let sy = y + k;
      if (sy < 0) sy = 0;
      else if (sy > maxY) sy = maxY;
      const kw = kernel[k + radius];
      const srcRow = sy * width;
      for (let x = 0; x < width; x++) {
        const srcIdx = srcRow + x;
        const dstIdx = dstRow + x;
        outA[dstIdx] += tmpA[srcIdx] * kw;
        outB[dstIdx] += tmpB[srcIdx] * kw;
        outC[dstIdx] += tmpC[srcIdx] * kw;
      }
    }
  }

  return [outA, outB, outC];
}

/**
 * Computes rotationally accurate 3x3 Scharr gradient magnitude (normalized by 1/16
 * so a crisp 0->1 step edge yields magnitude ~1.0).
 */
function computeScharrGradientMag(
  gray: Float32Array,
  width: number,
  height: number,
): Float32Array {
  const count = width * height;
  const mag = new Float32Array(count);
  if (width < 2 || height < 2) {
    return mag;
  }

  const maxX = width - 1;
  const maxY = height - 1;
  const inv16 = 1 / 16;

  // Interior pixels (branch-free)
  for (let y = 1; y < maxY; y++) {
    const r0 = y * width;
    const rM = r0 - width;
    const rP = r0 + width;
    for (let x = 1; x < maxX; x++) {
      const tl = gray[rM + x - 1];
      const tc = gray[rM + x];
      const tr = gray[rM + x + 1];
      const ml = gray[r0 + x - 1];
      const mr = gray[r0 + x + 1];
      const bl = gray[rP + x - 1];
      const bc = gray[rP + x];
      const br = gray[rP + x + 1];

      const gx = (3 * (tr - tl + br - bl) + 10 * (mr - ml)) * inv16;
      const gy = (3 * (bl - tl + br - tr) + 10 * (bc - tc)) * inv16;
      mag[r0 + x] = Math.sqrt(gx * gx + gy * gy);
    }
  }

  // 1px border (clamped)
  const evalBorder = (x: number, y: number): number => {
    const xm = x > 0 ? x - 1 : 0;
    const xp = x < maxX ? x + 1 : maxX;
    const ym = (y > 0 ? y - 1 : 0) * width;
    const y0 = y * width;
    const yp = (y < maxY ? y + 1 : maxY) * width;

    const tl = gray[ym + xm];
    const tc = gray[ym + x];
    const tr = gray[ym + xp];
    const ml = gray[y0 + xm];
    const mr = gray[y0 + xp];
    const bl = gray[yp + xm];
    const bc = gray[yp + x];
    const br = gray[yp + xp];

    const gx = (3 * (tr - tl + br - bl) + 10 * (mr - ml)) * inv16;
    const gy = (3 * (bl - tl + br - tr) + 10 * (bc - tc)) * inv16;
    return Math.sqrt(gx * gx + gy * gy);
  };

  for (let x = 0; x < width; x++) {
    mag[x] = evalBorder(x, 0);
    mag[maxY * width + x] = evalBorder(x, maxY);
  }
  for (let y = 1; y < maxY; y++) {
    mag[y * width] = evalBorder(0, y);
    mag[y * width + maxX] = evalBorder(maxX, y);
  }

  return mag;
}

/**
 * Computes the Gaussian-smoothed 2x2 Structure Tensor & Edge Tangent Flow (ETF) field.
 * Uses rotationally-isotropic 3x3 Scharr derivatives, smooths the outer-product tensor
 * `[[E, F], [F, G]]` with Gaussian `sigma` (default `1.6`), and analytically extracts
 * the unit tangent `(tx, ty)` along contours and unit normal `(nx, ny)` across edges.
 */
export function computeStructureTensor(
  gray: Float32Array,
  width: number,
  height: number,
  sigma = 1.6,
): StructureTensorField {
  const count = Math.max(0, width * height);
  const tx = new Float32Array(count);
  const ty = new Float32Array(count);
  const nx = new Float32Array(count);
  const ny = new Float32Array(count);
  const coherence = new Float32Array(count);
  const gradientMag = new Float32Array(count);
  const energy = new Float32Array(count);

  if (count === 0 || width <= 0 || height <= 0) {
    return { width: Math.max(0, width), height: Math.max(0, height), tx, ty, nx, ny, coherence, gradientMag, energy };
  }

  if (width < 2 || height < 2) {
    tx.fill(1);
    ny.fill(1);
    return { width, height, tx, ty, nx, ny, coherence, gradientMag, energy };
  }

  const rawE = new Float32Array(count);
  const rawF = new Float32Array(count);
  const rawG = new Float32Array(count);
  const maxX = width - 1;
  const maxY = height - 1;
  const inv16 = 1 / 16;

  // Interior 3x3 Scharr derivatives
  for (let y = 1; y < maxY; y++) {
    const r0 = y * width;
    const rM = r0 - width;
    const rP = r0 + width;
    for (let x = 1; x < maxX; x++) {
      const tl = gray[rM + x - 1];
      const tc = gray[rM + x];
      const tr = gray[rM + x + 1];
      const ml = gray[r0 + x - 1];
      const mr = gray[r0 + x + 1];
      const bl = gray[rP + x - 1];
      const bc = gray[rP + x];
      const br = gray[rP + x + 1];

      const gx = (3 * (tr - tl + br - bl) + 10 * (mr - ml)) * inv16;
      const gy = (3 * (bl - tl + br - tr) + 10 * (bc - tc)) * inv16;
      const idx = r0 + x;
      const e = gx * gx;
      const g = gy * gy;
      rawE[idx] = e;
      rawF[idx] = gx * gy;
      rawG[idx] = g;
      gradientMag[idx] = Math.sqrt(e + g);
    }
  }

  // Border 3x3 Scharr derivatives
  const setBorder = (x: number, y: number): void => {
    const xm = x > 0 ? x - 1 : 0;
    const xp = x < maxX ? x + 1 : maxX;
    const ym = (y > 0 ? y - 1 : 0) * width;
    const y0 = y * width;
    const yp = (y < maxY ? y + 1 : maxY) * width;

    const tl = gray[ym + xm];
    const tc = gray[ym + x];
    const tr = gray[ym + xp];
    const ml = gray[y0 + xm];
    const mr = gray[y0 + xp];
    const bl = gray[yp + xm];
    const bc = gray[yp + x];
    const br = gray[yp + xp];

    const gx = (3 * (tr - tl + br - bl) + 10 * (mr - ml)) * inv16;
    const gy = (3 * (bl - tl + br - tr) + 10 * (bc - tc)) * inv16;
    const idx = y0 + x;
    const e = gx * gx;
    const g = gy * gy;
    rawE[idx] = e;
    rawF[idx] = gx * gy;
    rawG[idx] = g;
    gradientMag[idx] = Math.sqrt(e + g);
  };

  for (let x = 0; x < width; x++) {
    setBorder(x, 0);
    setBorder(x, maxY);
  }
  for (let y = 1; y < maxY; y++) {
    setBorder(0, y);
    setBorder(maxX, y);
  }

  const [sE, sF, sG] = gaussianBlur3(rawE, rawF, rawG, width, height, Math.max(0.2, sigma));

  for (let i = 0; i < count; i++) {
    const e = sE[i];
    const f = sF[i];
    const g = sG[i];
    const trace = e + g;
    energy[i] = trace;

    const diff = e - g;
    const disc = Math.sqrt(diff * diff + 4 * f * f);

    if (disc < 1e-10) {
      nx[i] = 0;
      ny[i] = 1;
      tx[i] = 1;
      ty[i] = 0;
      coherence[i] = 0;
      continue;
    }

    coherence[i] = trace > 1e-8 ? clamp(disc / trace, 0, 1) : 0;

    let vx: number;
    let vy: number;
    if (e >= g) {
      vx = diff + disc;
      vy = 2 * f;
    } else {
      vx = 2 * f;
      vy = -diff + disc;
    }

    const len = Math.sqrt(vx * vx + vy * vy);
    if (len > 1e-10) {
      const invLen = 1 / len;
      const unx = vx * invLen;
      const uny = vy * invLen;
      nx[i] = unx;
      ny[i] = uny;
      tx[i] = -uny;
      ty[i] = unx;
    } else {
      nx[i] = 0;
      ny[i] = 1;
      tx[i] = 1;
      ty[i] = 0;
    }
  }

  return { width, height, tx, ty, nx, ny, coherence, gradientMag, energy };
}

/**
 * SOTA Artistic Flow-Based XDoG (FDoG) line-art extractor:
 * 1. Edge-preserving bilateral pre-filter (flattens flat-color noise/JPEG artifacts).
 * 2. 2x2 Structure Tensor & Tangent Flow Field (ETF) smoothed with Gaussian sigma=1.6.
 * 3. 1D Difference-of-Gaussians along local edge normal `(nx, ny)` followed by
 *    corner-preserving 1D Line Integral Convolution (LIC) along tangent `(tx, ty)`.
 * 4. Multi-scale Scharr gradient reinforcement (fine + coarse + opponent chroma)
 *    and continuous Hermite smoothstep 256-level anti-aliased ink transfer.
 */
export function computeFlowXDoG(
  input: Uint8ClampedArray | Uint8Array | Float32Array,
  width: number,
  height: number,
  opts?: FlowXDoGOptions,
): FlowXDoGResult {
  const count = Math.max(0, width * height);
  const response = new Float32Array(count);
  const inkMask = new Uint8Array(count);
  const emptyGray = new Float32Array(count);

  if (count === 0 || width <= 0 || height <= 0) {
    return {
      width: Math.max(0, width),
      height: Math.max(0, height),
      response,
      inkMask,
      filteredGray: emptyGray,
    };
  }

  const isRgbaInput = !(input instanceof Float32Array);
  const gray = isRgbaInput ? rgbaToGrayscale(input, width, height) : input;

  const sensitivity = clamp(opts?.sensitivity ?? 0.52, 0, 1);
  const sigmaE = Math.max(0.35, opts?.sigmaE ?? 0.9);
  const kRatio = Math.max(1.15, opts?.k ?? 1.7);
  const sigmaTensor = Math.max(0.4, opts?.sigmaTensor ?? 1.6);
  const sigmaM = Math.max(0.5, opts?.sigmaM ?? 1.8);
  const bilateralRadius = opts?.bilateralRadius ?? 2;
  const bilateralSigmaSpatial = opts?.bilateralSigmaSpatial ?? 1.6;
  const bilateralSigmaRange = opts?.bilateralSigmaRange ?? 0.08;

  // Stage 1: Edge-Preserving Bilateral Pre-Filter
  const filteredGray = bilateralFilter(
    gray,
    width,
    height,
    bilateralRadius,
    bilateralSigmaSpatial,
    bilateralSigmaRange,
  );

  // Stage 2: 2x2 Structure Tensor & Tangent Flow Field (ETF)
  const tensor = computeStructureTensor(filteredGray, width, height, sigmaTensor);
  const { tx, ty, nx, ny, coherence, gradientMag: gradFine, energy } = tensor;

  // Stage 3a: 1D Difference-of-Gaussians along local normal (nx, ny)
  const sigmaWide = sigmaE * kRatio;
  const normRadius = Math.max(2, Math.min(7, Math.ceil(sigmaWide * 2.8)));
  const w1 = new Float32Array(normRadius + 1);
  const w2 = new Float32Array(normRadius + 1);
  const inv2S1 = 1 / (2 * sigmaE * sigmaE);
  const inv2S2 = 1 / (2 * sigmaWide * sigmaWide);
  let sum1 = 1;
  let sum2 = 1;
  w1[0] = 1;
  w2[0] = 1;
  for (let t = 1; t <= normRadius; t++) {
    const t2 = t * t;
    const g1 = Math.exp(-t2 * inv2S1);
    const g2 = Math.exp(-t2 * inv2S2);
    w1[t] = g1;
    w2[t] = g2;
    sum1 += 2 * g1;
    sum2 += 2 * g2;
  }
  const dW = new Float32Array(normRadius + 1);
  const invSum1 = 1 / sum1;
  const invSum2 = 1 / sum2;
  for (let t = 0; t <= normRadius; t++) {
    dW[t] = w1[t] * invSum1 - w2[t] * invSum2;
  }

  const dog = new Float32Array(count);
  const maxX = width - 1;
  const maxY = height - 1;
  const maxSampleX = Math.max(0, width - 1.0001);
  const maxSampleY = Math.max(0, height - 1.0001);
  const margin = normRadius + 1;
  const dW0 = dW[0];

  const sampleBilinearClamped = (
    buf: Float32Array,
    sx: number,
    sy: number,
  ): number => {
    const cx = sx <= 0 ? 0 : sx >= maxSampleX ? maxSampleX : sx;
    const cy = sy <= 0 ? 0 : sy >= maxSampleY ? maxSampleY : sy;
    const x0 = cx | 0;
    const y0 = cy | 0;
    const x1 = x0 < maxX ? x0 + 1 : maxX;
    const y1 = y0 < maxY ? y0 + 1 : maxY;
    const fx = cx - x0;
    const fy = cy - y0;
    const r0 = y0 * width;
    const r1 = y1 * width;
    const top = buf[r0 + x0] + (buf[r0 + x1] - buf[r0 + x0]) * fx;
    const bot = buf[r1 + x0] + (buf[r1 + x1] - buf[r1 + x0]) * fx;
    return top + (bot - top) * fy;
  };

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const yInterior = y >= margin && y < height - margin;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      if (energy[idx] < 1e-7) {
        continue;
      }

      const ux = nx[idx];
      const uy = ny[idx];
      let acc = dW0 * filteredGray[idx];

      if (yInterior && x >= margin && x < width - margin) {
        // Branch-free interior bilinear sampling along ±t * (nx, ny)
        for (let t = 1; t <= normRadius; t++) {
          const dx = t * ux;
          const dy = t * uy;

          const px = x + dx;
          const py = y + dy;
          const px0 = px | 0;
          const py0 = py | 0;
          const pfx = px - px0;
          const pfy = py - py0;
          const pr0 = py0 * width + px0;
          const pr1 = pr0 + width;
          const pTop = filteredGray[pr0] + (filteredGray[pr0 + 1] - filteredGray[pr0]) * pfx;
          const pBot = filteredGray[pr1] + (filteredGray[pr1 + 1] - filteredGray[pr1]) * pfx;
          const pVal = pTop + (pBot - pTop) * pfy;

          const mx = x - dx;
          const my = y - dy;
          const mx0 = mx | 0;
          const my0 = my | 0;
          const mfx = mx - mx0;
          const mfy = my - my0;
          const mr0 = my0 * width + mx0;
          const mr1 = mr0 + width;
          const mTop = filteredGray[mr0] + (filteredGray[mr0 + 1] - filteredGray[mr0]) * mfx;
          const mBot = filteredGray[mr1] + (filteredGray[mr1 + 1] - filteredGray[mr1]) * mfx;
          const mVal = mTop + (mBot - mTop) * mfy;

          acc += dW[t] * (pVal + mVal);
        }
      } else {
        for (let t = 1; t <= normRadius; t++) {
          const dx = t * ux;
          const dy = t * uy;
          const pVal = sampleBilinearClamped(filteredGray, x + dx, y + dy);
          const mVal = sampleBilinearClamped(filteredGray, x - dx, y - dy);
          acc += dW[t] * (pVal + mVal);
        }
      }

      dog[idx] = acc;
    }
  }

  // Stage 3b: Corner-Preserving 1D Line Integral Convolution (LIC) along tangent (tx, ty)
  const licSteps = Math.max(2, Math.min(6, Math.ceil(sigmaM * 2.2)));
  const licWeights = new Float32Array(licSteps + 1);
  const inv2SM = 1 / (2 * sigmaM * sigmaM);
  for (let s = 0; s <= licSteps; s++) {
    licWeights[s] = Math.exp(-(s * s) * inv2SM);
  }
  const licW0 = licWeights[0];

  const fdog = new Float32Array(count);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      const centerDog = dog[idx];
      if (energy[idx] < 1e-7 && centerDog > -1e-4 && centerDog < 1e-4) {
        continue;
      }

      let acc = licW0 * centerDog;
      let wSum = licW0;
      const t0x = tx[idx];
      const t0y = ty[idx];

      // Forward streamline (+tangent)
      let px = x;
      let py = y;
      let vx = t0x;
      let vy = t0y;
      for (let s = 1; s <= licSteps; s++) {
        px += vx;
        py += vy;
        if (px < 0 || px > maxSampleX || py < 0 || py > maxSampleY) {
          break;
        }
        const x0 = px | 0;
        const y0 = py | 0;
        const fx = px - x0;
        const fy = py - y0;
        const r0 = y0 * width + x0;
        const x1Off = x0 < maxX ? 1 : 0;
        const r1 = y0 < maxY ? r0 + width : r0;
        const top = dog[r0] + (dog[r0 + x1Off] - dog[r0]) * fx;
        const bot = dog[r1] + (dog[r1 + x1Off] - dog[r1]) * fx;
        const sample = top + (bot - top) * fy;

        const w = licWeights[s];
        acc += w * sample;
        wSum += w;

        const nIdx = Math.round(py) * width + Math.round(px);
        let ntx = tx[nIdx];
        let nty = ty[nIdx];
        let dot = ntx * vx + nty * vy;
        if (dot < 0) {
          dot = -dot;
          ntx = -ntx;
          nty = -nty;
        }
        if (dot < 0.5) {
          break; // Preserve crisp corners
        }
        vx = ntx;
        vy = nty;
      }

      // Backward streamline (-tangent)
      px = x;
      py = y;
      vx = -t0x;
      vy = -t0y;
      for (let s = 1; s <= licSteps; s++) {
        px += vx;
        py += vy;
        if (px < 0 || px > maxSampleX || py < 0 || py > maxSampleY) {
          break;
        }
        const x0 = px | 0;
        const y0 = py | 0;
        const fx = px - x0;
        const fy = py - y0;
        const r0 = y0 * width + x0;
        const x1Off = x0 < maxX ? 1 : 0;
        const r1 = y0 < maxY ? r0 + width : r0;
        const top = dog[r0] + (dog[r0 + x1Off] - dog[r0]) * fx;
        const bot = dog[r1] + (dog[r1 + x1Off] - dog[r1]) * fx;
        const sample = top + (bot - top) * fy;

        const w = licWeights[s];
        acc += w * sample;
        wSum += w;

        const nIdx = Math.round(py) * width + Math.round(px);
        let ntx = tx[nIdx];
        let nty = ty[nIdx];
        let dot = ntx * vx + nty * vy;
        if (dot < 0) {
          dot = -dot;
          ntx = -ntx;
          nty = -nty;
        }
        if (dot < 0.5) {
          break; // Preserve crisp corners
        }
        vx = ntx;
        vy = nty;
      }

      fdog[idx] = acc / wSum;
    }
  }

  // Stage 4: Multi-Scale Scharr Gradient Reinforcement + Alpha Silhouette + Hermite Smoothstep AA
  // Fuse coarse luminance & opponent chroma Gaussian blur + Scharr pass to minimize allocations
  let hasColor = false;
  let hasTransparent = false;
  let hasOpaque = false;
  let alphaG1: Float32Array | null = null;
  let alphaG2: Float32Array | null = null;

  if (isRgbaInput && input.length >= count * 4) {
    for (let i = 0; i < count; i++) {
      const p = i * 4;
      const a = input[p + 3];
      if (a < 245) hasTransparent = true;
      if (a >= 32) {
        hasOpaque = true;
        if (!hasColor) {
          const r = input[p];
          const g = input[p + 1];
          const b = input[p + 2];
          if (Math.abs(r - g) > 6 || Math.abs(g - b) > 6) {
            hasColor = true;
          }
        }
      }
      if (hasColor && hasTransparent && hasOpaque) break;
    }

    if (hasTransparent && hasOpaque) {
      const invAlpha = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        invAlpha[i] = 1 - input[i * 4 + 3] / 255;
      }
      alphaG1 = gaussianBlur(invAlpha, width, height, sigmaE);
      alphaG2 = gaussianBlur(invAlpha, width, height, sigmaWide);
    }
  }

  let gradCoarse: Float32Array;
  let gradChroma: Float32Array | null = null;

  if (hasColor && isRgbaInput) {
    const rg = new Float32Array(count);
    const by = new Float32Array(count);
    const inv255 = 1 / 255;
    for (let i = 0; i < count; i++) {
      const p = i * 4;
      const a = input[p + 3] * inv255;
      if (a <= 0) continue;
      const r = input[p] * inv255;
      const g = input[p + 1] * inv255;
      const b = input[p + 2] * inv255;
      rg[i] = (r - g) * 0.5 * a;
      by[i] = (b - 0.5 * (r + g)) * 0.5 * a;
    }
    const [coarseGray, sRg, sBy] = gaussianBlur3(filteredGray, rg, by, width, height, 1.05);
    gradCoarse = new Float32Array(count);
    gradChroma = new Float32Array(count);

    // Fused interior 3x3 Scharr magnitude for coarse luminance + opponent chroma
    if (width >= 2 && height >= 2) {
      const inv16 = 1 / 16;
      for (let y = 1; y < maxY; y++) {
        const r0 = y * width;
        const rM = r0 - width;
        const rP = r0 + width;
        for (let x = 1; x < maxX; x++) {
          const idx = r0 + x;
          const xm = x - 1;
          const xp = x + 1;

          const lGx =
            (3 * (coarseGray[rM + xp] - coarseGray[rM + xm] + coarseGray[rP + xp] - coarseGray[rP + xm]) +
              10 * (coarseGray[r0 + xp] - coarseGray[r0 + xm])) *
            inv16;
          const lGy =
            (3 * (coarseGray[rP + xm] - coarseGray[rM + xm] + coarseGray[rP + xp] - coarseGray[rM + xp]) +
              10 * (coarseGray[rP + x] - coarseGray[rM + x])) *
            inv16;
          gradCoarse[idx] = Math.sqrt(lGx * lGx + lGy * lGy);

          const rgGx =
            (3 * (sRg[rM + xp] - sRg[rM + xm] + sRg[rP + xp] - sRg[rP + xm]) +
              10 * (sRg[r0 + xp] - sRg[r0 + xm])) *
            inv16;
          const rgGy =
            (3 * (sRg[rP + xm] - sRg[rM + xm] + sRg[rP + xp] - sRg[rM + xp]) +
              10 * (sRg[rP + x] - sRg[rM + x])) *
            inv16;

          const byGx =
            (3 * (sBy[rM + xp] - sBy[rM + xm] + sBy[rP + xp] - sBy[rP + xm]) +
              10 * (sBy[r0 + xp] - sBy[r0 + xm])) *
            inv16;
          const byGy =
            (3 * (sBy[rP + xm] - sBy[rM + xm] + sBy[rP + xp] - sBy[rM + xp]) +
              10 * (sBy[rP + x] - sBy[rM + x])) *
            inv16;

          gradChroma[idx] = Math.sqrt(rgGx * rgGx + rgGy * rgGy + byGx * byGx + byGy * byGy);
        }
      }
    }
  } else {
    const coarseGray = gaussianBlur(filteredGray, width, height, 1.05);
    gradCoarse = computeScharrGradientMag(coarseGray, width, height);
  }

  // Continuous Hermite Smoothstep AA thresholds tuned to sensitivity [0..1]
  // Wide [tLow..tHigh] ramp produces silky 256-level AA transitions along diagonal curves
  // while delivering crisp Franco-Belgian #18181b India-ink cores on pure #ffffff interiors.
  const tLow = 0.030 - sensitivity * 0.024;   // ~0.0175 at sensitivity=0.52
  const tHigh = 0.162 - sensitivity * 0.085;  // ~0.1178 at sensitivity=0.52
  const gradFloor = 0.085 - sensitivity * 0.032;
  const gradCeil = 0.39 - sensitivity * 0.13;

  for (let i = 0; i < count; i++) {
    const d = fdog[i];
    let inkEnergy = d < 0 ? -d : 0;

    // Multi-scale Scharr reinforcement complements FDoG on delicate & color-step boundaries
    // without fattening or clipping the anti-aliased shoulders of strong FDoG+LIC strokes.
    const gradMulti = 0.65 * gradFine[i] + 0.35 * gradCoarse[i];
    const gradEdge = gradChroma !== null
      ? (gradChroma[i] * 0.72 > gradMulti ? gradChroma[i] * 0.72 : gradMulti)
      : gradMulti;

    if (gradEdge > gradFloor && d < 0.022) {
      const brightGate = 1 - smoothstep(-0.004, 0.022, d);
      const cohWeight = 0.35 + 0.65 * coherence[i];
      const gradTarget =
        smoothstep(gradFloor, gradCeil, gradEdge) * cohWeight * brightGate * 0.092;
      if (gradTarget > inkEnergy) {
        inkEnergy += (gradTarget - inkEnergy) * 0.85;
      }
    }

    // Alpha silhouette reinforcement for white/light shapes on transparent PNGs
    if (alphaG1 && alphaG2 && input[i * 4 + 3] >= 32) {
      const alphaRidge = -(alphaG1[i] - alphaG2[i]);
      if (alphaRidge > inkEnergy) {
        inkEnergy = alphaRidge;
      }
    }

    const rawInk = smoothstep(tLow, tHigh, inkEnergy);
    const inkAlpha = rawInk > 0 ? Math.pow(rawInk, 0.86) : 0;
    const paperFactor = 1 - inkAlpha;
    response[i] = paperFactor;
    inkMask[i] = paperFactor < 0.5 ? 1 : 0;
  }

  return { width, height, response, inkMask, filteredGray };
}
