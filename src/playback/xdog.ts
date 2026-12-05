/**
 * Pure TypedArray computer-vision primitives for Bubla's Edge-Tracer and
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
