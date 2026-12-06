import type {
  PanelPlaybackPlan,
  TraceWorkerRequest,
  TraceWorkerResponse,
} from "@/types/playback";
import {
  createProceduralPainterlyRevealStrokes,
  extractColorWashStrokes,
} from "./colorRegions";
import {
  chainInkStrokesFromEdgeField,
  computeStage1EdgeField,
  DEFAULT_ETF_ANALYSIS_SIDE,
  type Stage1EdgeField,
} from "./skeleton";
import { assemblePanelPlaybackPlan } from "./traceWorker";

export interface TraceClientOptions {
  /** Maximum concurrent Web Workers in pool. Default: min(4, hardwareConcurrency || 2). */
  maxWorkers?: number;
  /** Force in-thread chunked fallback execution (useful in tests or strict CSP). */
  forceInline?: boolean;
  /**
   * Optional explicit URL to a self-contained trace worker script (e.g. served from
   * a host's static asset prefix). When omitted, a zero-network inline Blob Worker
   * is used automatically so embedded & standalone builds never 404.
   */
  workerUrl?: string | URL;
  /** Worker script type when `workerUrl` is provided. Default: "module". */
  workerType?: WorkerType;
  /** Maximum analysis dimension in pixels before ETF/NMS edge tracing. Default: 384. */
  maxAnalysisSide?: number;
}

export interface TraceBatchProgress {
  completed: number;
  total: number;
  panelId: string;
}

type WorkerMode = "explicit" | "blob" | "inline";

interface BlobWorkerRequest {
  requestId: string;
  panelId: string;
  width: number;
  height: number;
  rgba: ArrayBuffer;
  xdogSensitivity?: number;
  maxAnalysisSide: number;
}

interface BlobWorkerResponse {
  requestId: string;
  panelId: string;
  width?: number;
  height?: number;
  rgba?: ArrayBuffer;
  smooth?: ArrayBuffer;
  tx?: ArrayBuffer;
  ty?: ArrayBuffer;
  nx?: ArrayBuffer;
  ny?: ArrayBuffer;
  coherence?: ArrayBuffer;
  gradientMag?: ArrayBuffer;
  edgeStrength?: ArrayBuffer;
  nms?: ArrayBuffer;
  junctionScore?: ArrayBuffer;
  tx2?: ArrayBuffer;
  ty2?: ArrayBuffer;
  nms2?: ArrayBuffer;
  structGate?: ArrayBuffer;
  texDensity?: ArrayBuffer;
  tHigh?: number;
  tLow?: number;
  error?: string;
}

interface PendingJob {
  req: TraceWorkerRequest;
  /** Backup RGBA buffer retained only until the assigned worker proves healthy. */
  fallbackRgba?: ArrayBuffer;
  resolve: (plan: PanelPlaybackPlan) => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  abortListener?: () => void;
  aborted: boolean;
}

interface WorkerSlot {
  worker: Worker;
  mode: "explicit" | "blob";
  busy: boolean;
  verified: boolean;
  activeJob: PendingJob | null;
}

let configuredDefaultWorkerUrl: string | URL | null = null;

/**
 * Optionally configures a global default worker URL (e.g. from host embed setup).
 * Pass `null` to clear and revert to the default zero-network inline Blob Worker.
 */
export function setDefaultTraceWorkerUrl(url: string | URL | null): void {
  configuredDefaultWorkerUrl = url;
}

/**
 * Builds a CORS-tainted fallback playback plan with 12 procedural broad diagonal
 * painterly sweep strokes over `req.bounds` so even CORS-tainted panels reveal
 * smoothly through the feathered gouache brush mask.
 */
export function createCorsFallbackPlaybackPlan(
  req: Pick<
    TraceWorkerRequest,
    "panelId" | "readingOrder" | "bounds" | "polygon" | "bubbleIds"
  >,
): PanelPlaybackPlan {
  const proceduralWashes = createProceduralPainterlyRevealStrokes(
    req.panelId,
    req.bounds,
    12,
  );
  return assemblePanelPlaybackPlan(req, [], proceduralWashes);
}

function resolveConfiguredWorkerUrl(
  explicit?: string | URL,
): string | URL | null {
  if (explicit) return explicit;
  if (configuredDefaultWorkerUrl) return configuredDefaultWorkerUrl;
  const globalCandidate = (
    globalThis as { __FUMETTO_TRACE_WORKER_URL__?: unknown }
  ).__FUMETTO_TRACE_WORKER_URL__;
  if (
    typeof globalCandidate === "string" &&
    globalCandidate.trim().length > 0
  ) {
    return globalCandidate.trim();
  }
  if (typeof URL === "function" && globalCandidate instanceof URL) {
    return globalCandidate;
  }
  return null;
}

function createAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("Trace request aborted", "AbortError");
  }
  const err = new Error("Trace request aborted");
  err.name = "AbortError";
  return err;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setTimeout === "function") {
      setTimeout(resolve, 0);
    } else {
      queueMicrotask(resolve);
    }
  });
}

function defaultMaxWorkers(): number {
  const hc =
    typeof navigator !== "undefined" &&
    typeof navigator.hardwareConcurrency === "number" &&
    navigator.hardwareConcurrency > 0
      ? navigator.hardwareConcurrency
      : 2;
  return Math.max(1, Math.min(4, hc));
}

function canUseWorkers(): boolean {
  return (
    typeof Worker === "function" &&
    typeof window !== "undefined" &&
    typeof URL === "function"
  );
}

function canUseBlobWorkers(): boolean {
  return (
    canUseWorkers() &&
    typeof Blob === "function" &&
    typeof URL.createObjectURL === "function" &&
    typeof URL.revokeObjectURL === "function"
  );
}

/**
 * Self-contained classic Web Worker source executing Stage 1 front-end entirely
 * off-thread (box downscale to 384px -> BT.601 grayscale -> Gaussian smooth/wide ->
 * Structure Tensor ETF sigma=1.5 -> opponent-chroma Scharr + alpha-silhouette DoG ->
 * combined salience ridge map -> Bilinear Normal-NMS -> adaptive p65 hysteresis)
 * with ZERO network requests, ZERO `importScripts`, and ZERO bundler chunk paths.
 */
const INLINE_PREPROCESS_WORKER_SOURCE = `"use strict";
const DEFAULT_SENSITIVITY = 0.5;
const JUNCTION_THRESHOLD = 0.22;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-8) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / denom, 0, 1);
  return t * t * (3 - 2 * t);
}

function boxBlur1Pass(src, dst, tmp, w, h, radius, cols) {
  const r = Math.max(1, Math.floor(radius));
  const win = 2 * r + 1;
  const invWin = 1 / win;
  const maxX = w - 1;
  const maxY = h - 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = src[row] * (r + 1);
    for (let k = 1; k <= r; k++) sum += src[row + (k < maxX ? k : maxX)];
    tmp[row] = sum * invWin;
    for (let x = 1; x < w; x++) {
      const addX = x + r <= maxX ? x + r : maxX;
      const remX = x - r - 1 >= 0 ? x - r - 1 : 0;
      sum += src[row + addX] - src[row + remX];
      tmp[row + x] = sum * invWin;
    }
  }
  for (let x = 0; x < w; x++) cols[x] = tmp[x] * (r + 1);
  for (let k = 1; k <= r; k++) {
    const rowOff = (k < maxY ? k : maxY) * w;
    for (let x = 0; x < w; x++) cols[x] += tmp[rowOff + x];
  }
  for (let x = 0; x < w; x++) dst[x] = cols[x] * invWin;
  for (let y = 1; y < h; y++) {
    const addOff = (y + r <= maxY ? y + r : maxY) * w;
    const remOff = (y - r - 1 >= 0 ? y - r - 1 : 0) * w;
    const dstOff = y * w;
    for (let x = 0; x < w; x++) {
      const v = cols[x] + tmp[addOff + x] - tmp[remOff + x];
      cols[x] = v;
      dst[dstOff + x] = v * invWin;
    }
  }
}

function boxBlur2PassReusable(src, dst, pass1, tmp, w, h, r1, r2) {
  const cols = new Float32Array(w);
  boxBlur1Pass(src, pass1, tmp, w, h, r1, cols);
  boxBlur1Pass(pass1, dst, tmp, w, h, r2 == null ? r1 : r2, cols);
}

function sampleBilinear(data, width, height, x, y) {
  const cx = clamp(x, 0, width - 1);
  const cy = clamp(y, 0, height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = x0 + 1 < width ? x0 + 1 : x0;
  const y1 = y0 + 1 < height ? y0 + 1 : y0;
  const fx = cx - x0;
  const fy = cy - y0;
  const row0 = y0 * width;
  const row1 = y1 * width;
  const v00 = data[row0 + x0];
  const v10 = data[row0 + x1];
  const v01 = data[row1 + x0];
  const v11 = data[row1 + x1];
  const top = v00 + (v10 - v00) * fx;
  const bot = v01 + (v11 - v01) * fx;
  return top + (bot - top) * fy;
}

function downscaleRgba(rgba, width, height, maxSide) {
  const safeW = Math.max(0, Math.floor(width));
  const safeH = Math.max(0, Math.floor(height));
  const count = safeW * safeH;
  if (count === 0 || maxSide <= 0 || Math.max(safeW, safeH) <= maxSide || rgba.length < count * 4) {
    return { rgba, width: safeW, height: safeH };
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
      let sr = 0, sg = 0, sb = 0, sa = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        let p = (sy * safeW + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          sr += rgba[p]; sg += rgba[p + 1]; sb += rgba[p + 2]; sa += rgba[p + 3];
          p += 4;
          n++;
        }
      }
      const inv = n > 0 ? 1 / n : 0;
      const dp = (dy * dstW + dx) * 4;
      out[dp] = Math.round(sr * inv);
      out[dp + 1] = Math.round(sg * inv);
      out[dp + 2] = Math.round(sb * inv);
      out[dp + 3] = Math.round(sa * inv);
    }
  }
  return { rgba: out, width: dstW, height: dstH };
}

function rgbaToGrayscale(rgba, width, height) {
  const count = Math.max(0, width * height);
  const gray = new Float32Array(count);
  if (count === 0 || rgba.length < count * 4) {
    gray.fill(1);
    return gray;
  }
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const alpha = rgba[p + 3] / 255;
    if (alpha <= 0) { gray[i] = 1; continue; }
    const lum = (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) / 255;
    gray[i] = alpha >= 1 ? lum : lum * alpha + (1 - alpha);
  }
  return gray;
}

function buildGaussianKernel1D(sigma) {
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
  for (let i = 0; i < size; i++) kernel[i] *= invSum;
  return kernel;
}

function gaussianBlur(gray, width, height, sigma) {
  const count = Math.max(0, width * height);
  const out = new Float32Array(count);
  if (count === 0 || width <= 0 || height <= 0) return out;
  if (sigma <= 0.05) { out.set(gray.subarray(0, count)); return out; }
  const kernel = buildGaussianKernel1D(sigma);
  const radius = (kernel.length - 1) >> 1;
  const temp = new Float32Array(count);
  const maxX = width - 1;
  const maxY = height - 1;
  const leftEnd = Math.min(radius, width);
  const rightStart = Math.max(leftEnd, width - radius);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < leftEnd; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = x + k;
        if (sx < 0) sx = 0; else if (sx > maxX) sx = maxX;
        acc += gray[rowOffset + sx] * kernel[k + radius];
      }
      temp[rowOffset + x] = acc;
    }
    for (let x = leftEnd; x < rightStart; x++) {
      let acc = 0;
      const base = rowOffset + x - radius;
      for (let ki = 0; ki < kernel.length; ki++) acc += gray[base + ki] * kernel[ki];
      temp[rowOffset + x] = acc;
    }
    for (let x = rightStart; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = x + k;
        if (sx < 0) sx = 0; else if (sx > maxX) sx = maxX;
        acc += gray[rowOffset + sx] * kernel[k + radius];
      }
      temp[rowOffset + x] = acc;
    }
  }
  for (let y = 0; y < height; y++) {
    const dstRow = y * width;
    for (let k = -radius; k <= radius; k++) {
      let sy = y + k;
      if (sy < 0) sy = 0; else if (sy > maxY) sy = maxY;
      const kw = kernel[k + radius];
      const srcRow = sy * width;
      for (let x = 0; x < width; x++) out[dstRow + x] += temp[srcRow + x] * kw;
    }
  }
  return out;
}

function gaussianBlur3(a, b, c, width, height, sigma) {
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
      let aa = 0, ab = 0, ac = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = x + k;
        if (sx < 0) sx = 0; else if (sx > maxX) sx = maxX;
        const kw = kernel[k + radius];
        const idx = row + sx;
        aa += a[idx] * kw; ab += b[idx] * kw; ac += c[idx] * kw;
      }
      tmpA[row + x] = aa; tmpB[row + x] = ab; tmpC[row + x] = ac;
    }
    for (let x = leftEnd; x < rightStart; x++) {
      let aa = 0, ab = 0, ac = 0;
      const base = row + x - radius;
      for (let ki = 0; ki < kLen; ki++) {
        const kw = kernel[ki];
        const idx = base + ki;
        aa += a[idx] * kw; ab += b[idx] * kw; ac += c[idx] * kw;
      }
      tmpA[row + x] = aa; tmpB[row + x] = ab; tmpC[row + x] = ac;
    }
    for (let x = rightStart; x < width; x++) {
      let aa = 0, ab = 0, ac = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = x + k;
        if (sx < 0) sx = 0; else if (sx > maxX) sx = maxX;
        const kw = kernel[k + radius];
        const idx = row + sx;
        aa += a[idx] * kw; ab += b[idx] * kw; ac += c[idx] * kw;
      }
      tmpA[row + x] = aa; tmpB[row + x] = ab; tmpC[row + x] = ac;
    }
  }
  for (let y = 0; y < height; y++) {
    const dstRow = y * width;
    for (let k = -radius; k <= radius; k++) {
      let sy = y + k;
      if (sy < 0) sy = 0; else if (sy > maxY) sy = maxY;
      const kw = kernel[k + radius];
      const srcRow = sy * width;
      for (let x = 0; x < width; x++) {
        const sIdx = srcRow + x;
        const dIdx = dstRow + x;
        outA[dIdx] += tmpA[sIdx] * kw;
        outB[dIdx] += tmpB[sIdx] * kw;
        outC[dIdx] += tmpC[sIdx] * kw;
      }
    }
  }
  return [outA, outB, outC];
}

function computeStructureTensor(gray, width, height, sigma) {
  const count = width * height;
  const tx = new Float32Array(count);
  const ty = new Float32Array(count);
  const nx = new Float32Array(count);
  const ny = new Float32Array(count);
  const coherence = new Float32Array(count);
  const gradientMag = new Float32Array(count);
  if (width < 2 || height < 2) {
    tx.fill(1); ny.fill(1);
    return { tx, ty, nx, ny, coherence, gradientMag };
  }
  const rawE = new Float32Array(count);
  const rawF = new Float32Array(count);
  const rawG = new Float32Array(count);
  const maxX = width - 1;
  const maxY = height - 1;
  const inv16 = 1 / 16;
  for (let y = 1; y < maxY; y++) {
    const r0 = y * width, rM = r0 - width, rP = r0 + width;
    for (let x = 1; x < maxX; x++) {
      const tl = gray[rM + x - 1], tc = gray[rM + x], tr = gray[rM + x + 1];
      const ml = gray[r0 + x - 1], mr = gray[r0 + x + 1];
      const bl = gray[rP + x - 1], bc = gray[rP + x], br = gray[rP + x + 1];
      const gx = (3 * (tr - tl + br - bl) + 10 * (mr - ml)) * inv16;
      const gy = (3 * (bl - tl + br - tr) + 10 * (bc - tc)) * inv16;
      const idx = r0 + x;
      const e = gx * gx, g = gy * gy;
      rawE[idx] = e; rawF[idx] = gx * gy; rawG[idx] = g;
      gradientMag[idx] = Math.sqrt(e + g);
    }
  }
  const setBorder = (x, y) => {
    const xm = x > 0 ? x - 1 : 0, xp = x < maxX ? x + 1 : maxX;
    const ym = (y > 0 ? y - 1 : 0) * width, y0 = y * width, yp = (y < maxY ? y + 1 : maxY) * width;
    const tl = gray[ym + xm], tc = gray[ym + x], tr = gray[ym + xp];
    const ml = gray[y0 + xm], mr = gray[y0 + xp];
    const bl = gray[yp + xm], bc = gray[yp + x], br = gray[yp + xp];
    const gx = (3 * (tr - tl + br - bl) + 10 * (mr - ml)) * inv16;
    const gy = (3 * (bl - tl + br - tr) + 10 * (bc - tc)) * inv16;
    const idx = y0 + x;
    const e = gx * gx, g = gy * gy;
    rawE[idx] = e; rawF[idx] = gx * gy; rawG[idx] = g;
    gradientMag[idx] = Math.sqrt(e + g);
  };
  for (let x = 0; x < width; x++) { setBorder(x, 0); setBorder(x, maxY); }
  for (let y = 1; y < maxY; y++) { setBorder(0, y); setBorder(maxX, y); }
  const blurred = gaussianBlur3(rawE, rawF, rawG, width, height, Math.max(0.2, sigma));
  const sE = blurred[0], sF = blurred[1], sG = blurred[2];
  for (let i = 0; i < count; i++) {
    const e = sE[i], f = sF[i], g = sG[i];
    const trace = e + g;
    const diff = e - g;
    const disc = Math.sqrt(diff * diff + 4 * f * f);
    if (disc < 1e-10) {
      nx[i] = 0; ny[i] = 1; tx[i] = 1; ty[i] = 0; coherence[i] = 0;
      continue;
    }
    coherence[i] = trace > 1e-8 ? clamp(disc / trace, 0, 1) : 0;
    let vx, vy;
    if (e >= g) { vx = diff + disc; vy = 2 * f; }
    else { vx = 2 * f; vy = -diff + disc; }
    const len = Math.sqrt(vx * vx + vy * vy);
    if (len > 1e-10) {
      const invLen = 1 / len;
      const unx = vx * invLen, uny = vy * invLen;
      nx[i] = unx; ny[i] = uny; tx[i] = -uny; ty[i] = unx;
    } else {
      nx[i] = 0; ny[i] = 1; tx[i] = 1; ty[i] = 0;
    }
  }
  return { tx, ty, nx, ny, coherence, gradientMag };
}

function computeOpponentChromaScharr(rgba, width, height, tx, ty, nx, ny, coherence, gradientMag) {
  const count = width * height;
  const chromaGrad = new Float32Array(count);
  if (width < 2 || height < 2 || rgba.length < count * 4) return chromaGrad;
  const rg = new Float32Array(count);
  const by = new Float32Array(count);
  const inv255 = 1 / 255;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const a = rgba[p + 3] * inv255;
    if (a <= 0) continue;
    const invA = 1 - a;
    const r = rgba[p] * inv255 * a + invA;
    const g = rgba[p + 1] * inv255 * a + invA;
    const b = rgba[p + 2] * inv255 * a + invA;
    rg[i] = 0.5 * (r - g);
    by[i] = 0.5 * (0.5 * (r + g) - b);
  }
  const maxX = width - 1, maxY = height - 1, inv16 = 1 / 16;
  for (let y = 1; y < maxY; y++) {
    const r0 = y * width, rM = r0 - width, rP = r0 + width;
    for (let x = 1; x < maxX; x++) {
      const rgGx = (3 * (rg[rM + x + 1] - rg[rM + x - 1] + rg[rP + x + 1] - rg[rP + x - 1]) + 10 * (rg[r0 + x + 1] - rg[r0 + x - 1])) * inv16;
      const rgGy = (3 * (rg[rP + x - 1] - rg[rM + x - 1] + rg[rP + x + 1] - rg[rM + x + 1]) + 10 * (rg[rP + x] - rg[rM + x])) * inv16;
      const byGx = (3 * (by[rM + x + 1] - by[rM + x - 1] + by[rP + x + 1] - by[rP + x - 1]) + 10 * (by[r0 + x + 1] - by[r0 + x - 1])) * inv16;
      const byGy = (3 * (by[rP + x - 1] - by[rM + x - 1] + by[rP + x + 1] - by[rM + x + 1]) + 10 * (by[rP + x] - by[rM + x])) * inv16;
      const ec = rgGx * rgGx + byGx * byGx;
      const gc = rgGy * rgGy + byGy * byGy;
      const mag = Math.sqrt(ec + gc);
      const idx = r0 + x;
      chromaGrad[idx] = mag;
      if (mag * 0.65 > gradientMag[idx] && mag > 0.05) {
        const fc = rgGx * rgGy + byGx * byGy;
        const diff = ec - gc;
        const disc = Math.sqrt(diff * diff + 4 * fc * fc);
        const vx = ec >= gc ? diff + disc : 2 * fc;
        const vy = ec >= gc ? 2 * fc : -diff + disc;
        const vLen = Math.hypot(vx, vy);
        if (vLen > 1e-8) {
          const unx = vx / vLen, uny = vy / vLen;
          nx[idx] = unx; ny[idx] = uny; tx[idx] = -uny; ty[idx] = unx;
          const trace = ec + gc;
          const cCoh = trace > 1e-8 ? clamp(disc / trace, 0, 1) : 0;
          if (cCoh > coherence[idx]) coherence[idx] = cCoh;
        }
      }
    }
  }
  return chromaGrad;
}

function computeHalfResStructureGate(smooth, rawEdge, chromaGrad, gradientMag, coherence, alphaRidgeArr, w, h) {
  const count = w * h;
  const structGate = new Float32Array(count);
  const texDensity = new Float32Array(count);
  if (w < 8 || h < 8) {
    structGate.fill(1);
    return { structGate, texDensity };
  }
  const hw = Math.max(4, w >> 1);
  const hh = Math.max(4, h >> 1);
  const hCount = hw * hh;
  const grayHalf = new Float32Array(hCount);
  const edgeHalf = new Float32Array(hCount);
  for (let hy = 0; hy < hh; hy++) {
    const sy0 = Math.floor((hy * h) / hh);
    const sy1 = Math.max(sy0 + 1, Math.floor(((hy + 1) * h) / hh));
    const hRow = hy * hw;
    for (let hx = 0; hx < hw; hx++) {
      const sx0 = Math.floor((hx * w) / hw);
      const sx1 = Math.max(sx0 + 1, Math.floor(((hx + 1) * w) / hw));
      let sg = 0, se = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const sRow = sy * w;
        for (let sx = sx0; sx < sx1; sx++) {
          const idx = sRow + sx;
          sg += smooth[idx]; se += rawEdge[idx]; n++;
        }
      }
      const inv = n > 0 ? 1 / n : 0;
      grayHalf[hRow + hx] = sg * inv;
      edgeHalf[hRow + hx] = se * inv;
    }
  }
  const gxH = new Float32Array(hCount), gyH = new Float32Array(hCount), gMagH = new Float32Array(hCount);
  const eH = new Float32Array(hCount), fH = new Float32Array(hCount), gH = new Float32Array(hCount);
  const inv16 = 1 / 16;
  for (let y = 1; y < hh - 1; y++) {
    const r0 = y * hw, rM = r0 - hw, rP = r0 + hw;
    for (let x = 1; x < hw - 1; x++) {
      const tl = grayHalf[rM + x - 1], tc = grayHalf[rM + x], tr = grayHalf[rM + x + 1];
      const ml = grayHalf[r0 + x - 1], mr = grayHalf[r0 + x + 1];
      const bl = grayHalf[rP + x - 1], bc = grayHalf[rP + x], br = grayHalf[rP + x + 1];
      const gx = (3 * (tr - tl + br - bl) + 10 * (mr - ml)) * inv16;
      const gy = (3 * (bl - tl + br - tr) + 10 * (bc - tc)) * inv16;
      const idx = r0 + x;
      gxH[idx] = gx; gyH[idx] = gy;
      const e = gx * gx, g = gy * gy;
      eH[idx] = e; fH[idx] = gx * gy; gH[idx] = g;
      gMagH[idx] = Math.sqrt(e + g);
    }
  }
  const hPass1 = new Float32Array(hCount), hTmp = new Float32Array(hCount);
  const blurGx = new Float32Array(hCount), blurGy = new Float32Array(hCount), blurGMag = new Float32Array(hCount);
  const blurE = new Float32Array(hCount), blurF = new Float32Array(hCount), blurG = new Float32Array(hCount);
  const rhoTexHalf = new Float32Array(hCount);
  boxBlur2PassReusable(gxH, blurGx, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(gyH, blurGy, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(gMagH, blurGMag, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(eH, blurE, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(fH, blurF, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(gH, blurG, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(edgeHalf, rhoTexHalf, hPass1, hTmp, hw, hh, 2, 3);
  const sStepHalf = new Float32Array(hCount);
  const cMacroHalf = new Float32Array(hCount);
  for (let i = 0; i < hCount; i++) {
    const L = Math.hypot(blurGx[i], blurGy[i]);
    sStepHalf[i] = clamp(L / (blurGMag[i] + 0.015), 0, 1);
    const e = blurE[i], f = blurF[i], g = blurG[i];
    const trace = e + g;
    if (trace > 1e-7) {
      const diff = e - g;
      cMacroHalf[i] = clamp(Math.sqrt(diff * diff + 4 * f * f) / trace, 0, 1);
    }
  }
  const scaleX = hw / w, scaleY = hh / h;
  for (let y = 0; y < h; y++) {
    const hy = clamp((y + 0.5) * scaleY - 0.5, 0, hh - 1);
    const y0 = Math.floor(hy), y1 = y0 + 1 < hh ? y0 + 1 : y0, fy = hy - y0;
    const hRow0 = y0 * hw, hRow1 = y1 * hw, dstRow = y * w;
    for (let x = 0; x < w; x++) {
      const hx = clamp((x + 0.5) * scaleX - 0.5, 0, hw - 1);
      const x0 = Math.floor(hx), x1 = x0 + 1 < hw ? x0 + 1 : x0, fx = hx - x0;
      const i00 = hRow0 + x0, i10 = hRow0 + x1, i01 = hRow1 + x0, i11 = hRow1 + x1;
      const sStep = (sStepHalf[i00] + (sStepHalf[i10] - sStepHalf[i00]) * fx) * (1 - fy) + (sStepHalf[i01] + (sStepHalf[i11] - sStepHalf[i01]) * fx) * fy;
      const cMacro = (cMacroHalf[i00] + (cMacroHalf[i10] - cMacroHalf[i00]) * fx) * (1 - fy) + (cMacroHalf[i01] + (cMacroHalf[i11] - cMacroHalf[i01]) * fx) * fy;
      const rhoTex = (rhoTexHalf[i00] + (rhoTexHalf[i10] - rhoTexHalf[i00]) * fx) * (1 - fy) + (rhoTexHalf[i01] + (rhoTexHalf[i11] - rhoTexHalf[i01]) * fx) * fy;
      const idx = dstRow + x;
      texDensity[idx] = rhoTex;
      const dInk = smoothstep(0.52, 0.24, smooth[idx]);
      const inkSupport = dInk * (0.45 + 0.55 * cMacro);
      const stepCoh = 0.42 * sStep + 0.58 * cMacro;
      let structCore = sStep > stepCoh ? sStep : stepCoh;
      if (inkSupport > structCore) structCore = inkSupport;
      const chroma = chromaGrad[idx] * 0.65;
      if (chroma > gradientMag[idx] * (0.4 + 0.6 * coherence[idx]) && chroma > 0.05) {
        if (coherence[idx] > structCore) structCore = coherence[idx];
      }
      if (alphaRidgeArr && alphaRidgeArr[idx] > 0.06) structCore = 1.0;
      const clutterMask = smoothstep(0.12, 0.3, rhoTex);
      const clutterGate = 1 - 0.82 * clutterMask * (1 - 0.55 * dInk * cMacro);
      structGate[idx] = clamp(0.16 + 0.84 * structCore * clutterGate, 0.16, 1.0);
    }
  }
  return { structGate, texDensity };
}

function computePolyVectorFrameField(tx, ty, nx, ny, coherence, edgeStrength, w, h) {
  const count = w * h;
  const junctionScore = new Float32Array(count);
  const tx2 = new Float32Array(count);
  const ty2 = new Float32Array(count);
  if (w < 4 || h < 4) return { junctionScore, tx2, ty2 };
  const wc2 = new Float32Array(count), ws2 = new Float32Array(count);
  const wc4 = new Float32Array(count), ws4 = new Float32Array(count), wt = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const e = edgeStrength[i];
    if (e <= 0.045) continue;
    const coh = coherence[i];
    if (coh <= 0.15) continue;
    const wgt = e * e * coh;
    const txi = tx[i], tyi = ty[i];
    const c2 = txi * txi - tyi * tyi, s2 = 2 * txi * tyi;
    const c4 = c2 * c2 - s2 * s2, s4 = 2 * c2 * s2;
    wc2[i] = wgt * c2; ws2[i] = wgt * s2;
    wc4[i] = wgt * c4; ws4[i] = wgt * s4; wt[i] = wgt;
  }
  const pPass1 = new Float32Array(count), pTmp = new Float32Array(count);
  const sc2 = new Float32Array(count), ss2 = new Float32Array(count);
  const sc4 = new Float32Array(count), ss4 = new Float32Array(count), sw = new Float32Array(count);
  boxBlur2PassReusable(wc2, sc2, pPass1, pTmp, w, h, 2, 1);
  boxBlur2PassReusable(ws2, ss2, pPass1, pTmp, w, h, 2, 1);
  boxBlur2PassReusable(wc4, sc4, pPass1, pTmp, w, h, 2, 1);
  boxBlur2PassReusable(ws4, ss4, pPass1, pTmp, w, h, 2, 1);
  boxBlur2PassReusable(wt, sw, pPass1, pTmp, w, h, 2, 1);
  for (let i = 0; i < count; i++) {
    if (edgeStrength[i] <= 0.045) continue;
    const wSum = sw[i];
    if (wSum <= 1e-4) continue;
    const invW = 1 / wSum;
    const m2x = sc2[i] * invW, m2y = ss2[i] * invW;
    const m4x = sc4[i] * invW, m4y = ss4[i] * invW;
    const dx = m4x - (m2x * m2x - m2y * m2y);
    const dy = m4y - 2 * m2x * m2y;
    const diffMag = Math.hypot(dx, dy);
    const J = clamp(Math.sqrt(diffMag), 0, 1);
    junctionScore[i] = J;
    if (J > JUNCTION_THRESHOLD && diffMag > 1e-6) {
      const halfPhi = 0.5 * Math.atan2(dy, dx);
      const dirX = Math.cos(halfPhi), dirY = Math.sin(halfPhi);
      const m2Sq = m2x * m2x + m2y * m2y;
      const bProj = m2x * dirX + m2y * dirY;
      const cVal = m2Sq < 1 ? m2Sq - 1 : 0;
      const disc = Math.sqrt(Math.max(0, bProj * bProj - cVal));
      const sPlus = -bProj + disc, sMinus = -bProj - disc;
      const u2x = m2x + sPlus * dirX, u2y = m2y + sPlus * dirY;
      const v2x = m2x + sMinus * dirX, v2y = m2y + sMinus * dirY;
      const angU = 0.5 * Math.atan2(u2y, u2x), angV = 0.5 * Math.atan2(v2y, v2x);
      const ux = Math.cos(angU), uy = Math.sin(angU);
      const vx = Math.cos(angV), vy = Math.sin(angV);
      if (Math.abs(ux * vx + uy * vy) > 0.85) {
        junctionScore[i] = 0;
        continue;
      }
      const dotU = Math.abs(ux * tx[i] + uy * ty[i]);
      const dotV = Math.abs(vx * tx[i] + vy * ty[i]);
      if (dotU >= dotV) {
        tx[i] = ux; ty[i] = uy; nx[i] = -uy; ny[i] = ux;
        tx2[i] = vx; ty2[i] = vy;
      } else {
        tx[i] = vx; ty[i] = vy; nx[i] = -vy; ny[i] = vx;
        tx2[i] = ux; ty2[i] = uy;
      }
    }
  }
  return { junctionScore, tx2, ty2 };
}

self.onmessage = function (event) {
  const req = event.data;
  if (!req || typeof req.requestId !== "string") return;
  try {
    const raw = new Uint8Array(req.rgba);
    const scaled = downscaleRgba(raw, req.width, req.height, req.maxAnalysisSide || 384);
    const w = scaled.width, h = scaled.height, count = w * h;
    const sensitivity = clamp(req.xdogSensitivity == null ? DEFAULT_SENSITIVITY : req.xdogSensitivity, 0, 1);
    const gray = rgbaToGrayscale(scaled.rgba, w, h);
    const smooth = gaussianBlur(gray, w, h, 0.85);
    const gWide = gaussianBlur(gray, w, h, 1.6);
    const st = computeStructureTensor(smooth, w, h, 1.5);
    const tx = st.tx, ty = st.ty, nx = st.nx, ny = st.ny, coherence = st.coherence, gradientMag = st.gradientMag;
    let hasT = false, hasO = false;
    for (let i = 0; i < count; i++) {
      const a = scaled.rgba[i * 4 + 3];
      if (a < 245) hasT = true;
      if (a >= 32) hasO = true;
      if (hasT && hasO) break;
    }
    let aSmooth = null, aWide = null, alphaRidgeArr = null;
    if (hasT && hasO) {
      const alphaF = new Float32Array(count);
      for (let i = 0; i < count; i++) alphaF[i] = scaled.rgba[i * 4 + 3] / 255;
      aSmooth = gaussianBlur(alphaF, w, h, 0.85);
      aWide = gaussianBlur(alphaF, w, h, 1.6);
      const alphaSt = computeStructureTensor(aSmooth, w, h, 1.5);
      alphaRidgeArr = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        if (alphaSt.gradientMag[i] > gradientMag[i]) {
          tx[i] = alphaSt.tx[i]; ty[i] = alphaSt.ty[i];
          nx[i] = alphaSt.nx[i]; ny[i] = alphaSt.ny[i];
          coherence[i] = alphaSt.coherence[i]; gradientMag[i] = alphaSt.gradientMag[i];
        }
        if (scaled.rgba[i * 4 + 3] >= 32) {
          alphaRidgeArr[i] = Math.max(0, aSmooth[i] - aWide[i]) * 2.2;
        }
      }
    }
    const chromaGrad = computeOpponentChromaScharr(scaled.rgba, w, h, tx, ty, nx, ny, coherence, gradientMag);
    const rawEdge = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const darkRidge = Math.max(0, gWide[i] - smooth[i]) * 2.2;
      const grad = gradientMag[i] * (0.4 + 0.6 * coherence[i]);
      const chroma = chromaGrad[i] * 0.65;
      const alphaRidge = alphaRidgeArr ? alphaRidgeArr[i] : 0;
      let s = darkRidge > grad ? darkRidge : grad;
      if (chroma > s) s = chroma;
      if (alphaRidge > s) s = alphaRidge;
      rawEdge[i] = s;
    }
    const gateRes = computeHalfResStructureGate(smooth, rawEdge, chromaGrad, gradientMag, coherence, alphaRidgeArr, w, h);
    const structGate = gateRes.structGate, texDensity = gateRes.texDensity;
    const edgeStrength = new Float32Array(count);
    for (let i = 0; i < count; i++) edgeStrength[i] = rawEdge[i] * structGate[i];
    const polyRes = computePolyVectorFrameField(tx, ty, nx, ny, coherence, edgeStrength, w, h);
    const junctionScore = polyRes.junctionScore, tx2 = polyRes.tx2, ty2 = polyRes.ty2;
    const nms = new Float32Array(count);
    const nms2 = new Float32Array(count);
    const hist = new Int32Array(256);
    let nonZeroCount = 0;
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        const s = edgeStrength[idx];
        if (s <= 1e-4) continue;
        const isJunc = junctionScore[idx] > JUNCTION_THRESHOLD && (tx2[idx] !== 0 || ty2[idx] !== 0);
        if (isJunc) {
          const n1x = -ty[idx], n1y = tx[idx], n2x = -ty2[idx], n2y = tx2[idx];
          const s1Plus = sampleBilinear(edgeStrength, w, h, x + n1x, y + n1y);
          const s1Minus = sampleBilinear(edgeStrength, w, h, x - n1x, y - n1y);
          const max1 = s >= s1Plus * 0.96 && s > s1Minus * 0.96;
          const s2Plus = sampleBilinear(edgeStrength, w, h, x + n2x, y + n2y);
          const s2Minus = sampleBilinear(edgeStrength, w, h, x - n2x, y - n2y);
          const max2 = s >= s2Plus * 0.96 && s > s2Minus * 0.96;
          if (max1 && max2) { nms[idx] = s; nms2[idx] = s; }
          else if (max1) { nms[idx] = s; }
          else if (max2) {
            const ox = tx[idx], oy = ty[idx];
            tx[idx] = tx2[idx]; ty[idx] = ty2[idx];
            nx[idx] = -ty[idx]; ny[idx] = tx[idx];
            tx2[idx] = ox; ty2[idx] = oy;
            nms[idx] = s; nms2[idx] = s;
          }
          if (nms[idx] > 0.01) {
            hist[Math.min(255, Math.floor(clamp(nms[idx], 0, 1) * 255))]++;
            nonZeroCount++;
          }
        } else {
          const sPlus = sampleBilinear(edgeStrength, w, h, x + nx[idx], y + ny[idx]);
          const sMinus = sampleBilinear(edgeStrength, w, h, x - nx[idx], y - ny[idx]);
          if (s >= sPlus && s > sMinus) {
            nms[idx] = s;
            if (s > 0.01) {
              hist[Math.min(255, Math.floor(clamp(s, 0, 1) * 255))]++;
              nonZeroCount++;
            }
          }
        }
      }
    }
    let p65 = 0.22;
    if (nonZeroCount > 0) {
      const targetRank = Math.ceil(nonZeroCount * 0.65);
      let acc = 0;
      for (let b = 0; b < 256; b++) {
        acc += hist[b];
        if (acc >= targetRank) { p65 = (b + 0.5) / 256; break; }
      }
    }
    const tHigh = clamp(p65, 0.14, 0.32) * (1.35 - 0.7 * sensitivity);
    const tLow = tHigh * 0.42;
    const rgbaCopy = scaled.rgba.byteOffset === 0 && scaled.rgba.byteLength === scaled.rgba.buffer.byteLength
      ? scaled.rgba.buffer
      : scaled.rgba.slice().buffer;
    self.postMessage(
      {
        requestId: req.requestId,
        panelId: req.panelId,
        width: w,
        height: h,
        rgba: rgbaCopy,
        smooth: smooth.buffer,
        tx: tx.buffer,
        ty: ty.buffer,
        nx: nx.buffer,
        ny: ny.buffer,
        coherence: coherence.buffer,
        gradientMag: gradientMag.buffer,
        edgeStrength: edgeStrength.buffer,
        nms: nms.buffer,
        junctionScore: junctionScore.buffer,
        tx2: tx2.buffer,
        ty2: ty2.buffer,
        nms2: nms2.buffer,
        structGate: structGate.buffer,
        texDensity: texDensity.buffer,
        tHigh,
        tLow,
      },
      [
        rgbaCopy,
        smooth.buffer,
        tx.buffer,
        ty.buffer,
        nx.buffer,
        ny.buffer,
        coherence.buffer,
        gradientMag.buffer,
        edgeStrength.buffer,
        nms.buffer,
        junctionScore.buffer,
        tx2.buffer,
        ty2.buffer,
        nms2.buffer,
        structGate.buffer,
        texDensity.buffer,
      ]
    );
  } catch (err) {
    self.postMessage({
      requestId: req.requestId,
      panelId: req.panelId,
      error: err && err.message ? String(err.message) : String(err),
    });
  }
};
`;

/** Returns the self-contained inline Blob Worker source (zero network / chunk deps). */
export function buildInlineTraceWorkerSource(): string {
  return INLINE_PREPROCESS_WORKER_SOURCE;
}

export class TraceWorkerClient {
  private readonly maxWorkers: number;
  private readonly maxAnalysisSide: number;
  private readonly explicitWorkerUrl: string | URL | null;
  private readonly explicitWorkerType: WorkerType;
  private mode: WorkerMode;
  private blobUrl: string | null = null;
  private disposed = false;
  private slots: WorkerSlot[] = [];
  private queue: PendingJob[] = [];

  constructor(opts?: TraceClientOptions) {
    this.maxWorkers = Math.max(1, opts?.maxWorkers ?? defaultMaxWorkers());
    this.maxAnalysisSide = Math.max(
      32,
      Math.round(opts?.maxAnalysisSide ?? DEFAULT_ETF_ANALYSIS_SIDE),
    );
    this.explicitWorkerUrl = resolveConfiguredWorkerUrl(opts?.workerUrl);
    this.explicitWorkerType = opts?.workerType ?? "module";

    if (opts?.forceInline || !canUseWorkers()) {
      this.mode = "inline";
    } else if (this.explicitWorkerUrl) {
      this.mode = "explicit";
    } else if (canUseBlobWorkers()) {
      this.mode = "blob";
    } else {
      this.mode = "inline";
    }
  }

  /** Current active execution strategy (`"explicit"` | `"blob"` | `"inline"`). */
  get activeMode(): WorkerMode {
    return this.mode;
  }

  tracePanel(
    req: TraceWorkerRequest,
    signal?: AbortSignal,
  ): Promise<PanelPlaybackPlan> {
    if (this.disposed) {
      return Promise.reject(new Error("TraceWorkerClient has been disposed"));
    }
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    // CORS-tainted / unreadable RGBA fallback: emit 12 procedural painterly reveal sweeps
    if (
      req.width <= 0 ||
      req.height <= 0 ||
      req.rgba.byteLength < req.width * req.height * 4
    ) {
      return Promise.resolve(createCorsFallbackPlaybackPlan(req));
    }

    if (this.mode === "inline") {
      return this.runInlineChunked(req, signal);
    }

    return new Promise<PanelPlaybackPlan>((resolve, reject) => {
      const job: PendingJob = {
        req,
        resolve,
        reject,
        signal,
        aborted: false,
      };

      if (signal) {
        const onAbort = () => {
          job.aborted = true;
          const idx = this.queue.indexOf(job);
          if (idx >= 0) {
            this.queue.splice(idx, 1);
          }
          reject(createAbortError());
        };
        job.abortListener = onAbort;
        signal.addEventListener("abort", onAbort, { once: true });
      }

      this.queue.push(job);
      this.pumpQueue();
    });
  }

  async tracePanels(
    requests: TraceWorkerRequest[],
    opts?: {
      signal?: AbortSignal;
      onProgress?: (progress: TraceBatchProgress) => void;
    },
  ): Promise<PanelPlaybackPlan[]> {
    if (this.disposed) {
      throw new Error("TraceWorkerClient has been disposed");
    }
    if (opts?.signal?.aborted) {
      throw createAbortError();
    }
    const total = requests.length;
    if (total === 0) {
      return [];
    }

    const results = new Array<PanelPlaybackPlan>(total);
    let completed = 0;

    if (this.mode === "inline") {
      for (let i = 0; i < total; i++) {
        if (opts?.signal?.aborted) {
          throw createAbortError();
        }
        const plan = await this.tracePanel(requests[i], opts?.signal);
        results[i] = plan;
        completed++;
        opts?.onProgress?.({
          completed,
          total,
          panelId: requests[i].panelId,
        });
      }
      return results;
    }

    await Promise.all(
      requests.map((req, index) =>
        this.tracePanel(req, opts?.signal).then((plan) => {
          results[index] = plan;
          completed++;
          opts?.onProgress?.({
            completed,
            total,
            panelId: req.panelId,
          });
        }),
      ),
    );

    return results;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const disposedError = new Error("TraceWorkerClient disposed");

    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot.activeJob) {
        this.cleanupAbort(slot.activeJob);
        if (!slot.activeJob.aborted) {
          slot.activeJob.reject(disposedError);
        }
        slot.activeJob = null;
      }
      try {
        slot.worker.terminate();
      } catch {
        // Ignore termination errors
      }
    }
    this.slots = [];
    this.revokeBlobUrl();

    while (this.queue.length > 0) {
      const job = this.queue.shift()!;
      this.cleanupAbort(job);
      if (!job.aborted) {
        job.reject(disposedError);
      }
    }
  }

  private revokeBlobUrl(): void {
    if (
      this.blobUrl &&
      typeof URL !== "undefined" &&
      typeof URL.revokeObjectURL === "function"
    ) {
      try {
        URL.revokeObjectURL(this.blobUrl);
      } catch {
        // Ignore revoke errors
      }
    }
    this.blobUrl = null;
  }

  private getOrCreateBlobUrl(): string | null {
    if (this.blobUrl) return this.blobUrl;
    if (!canUseBlobWorkers()) return null;
    try {
      const blob = new Blob([INLINE_PREPROCESS_WORKER_SOURCE], {
        type: "text/javascript",
      });
      this.blobUrl = URL.createObjectURL(blob);
      return this.blobUrl;
    } catch {
      return null;
    }
  }

  private cleanupAbort(job: PendingJob): void {
    if (job.signal && job.abortListener) {
      job.signal.removeEventListener("abort", job.abortListener);
      job.abortListener = undefined;
    }
  }

  private assertActive(signal?: AbortSignal): void {
    if (this.disposed) {
      throw new Error("TraceWorkerClient has been disposed");
    }
    if (signal?.aborted) {
      throw createAbortError();
    }
  }

  /**
   * Main-thread chunked fallback: yields between Stage 1 front-end ETF/NMS,
   * Stage 1 bidirectional chaining, and Stage 2 3-pass painterly reveal.
   */
  private async runInlineChunked(
    req: TraceWorkerRequest,
    signal?: AbortSignal,
  ): Promise<PanelPlaybackPlan> {
    await yieldToEventLoop();
    this.assertActive(signal);

    const rawRgba = new Uint8Array(req.rgba);
    if (
      req.width <= 0 ||
      req.height <= 0 ||
      rawRgba.byteLength < req.width * req.height * 4
    ) {
      return createCorsFallbackPlaybackPlan(req);
    }

    const field = computeStage1EdgeField(rawRgba, req.width, req.height, {
      maxAnalysisSide: this.maxAnalysisSide,
      sensitivity: req.xdogSensitivity,
    });

    await yieldToEventLoop();
    this.assertActive(signal);

    return this.finishPlanFromEdgeField(req, field, signal);
  }

  private async finishPlanFromEdgeField(
    req: TraceWorkerRequest,
    field: Stage1EdgeField,
    signal?: AbortSignal,
  ): Promise<PanelPlaybackPlan> {
    this.assertActive(signal);

    const inkStrokes = chainInkStrokesFromEdgeField(field, {
      panelId: req.panelId,
      bounds: req.bounds,
    });

    await yieldToEventLoop();
    this.assertActive(signal);

    const colorStrokes = extractColorWashStrokes(
      field.rgba,
      new Uint8Array(0),
      field.width,
      field.height,
      {
        panelId: req.panelId,
        bounds: req.bounds,
        stage1Field: {
          width: field.width,
          height: field.height,
          tx: field.tx,
          ty: field.ty,
          coherence: field.coherence,
          gradientMag: field.gradientMag,
          edgeStrength: field.edgeStrength,
        },
      },
    );

    return assemblePanelPlaybackPlan(req, inkStrokes, colorStrokes);
  }

  private spawnSlot(): WorkerSlot | null {
    if (this.mode === "inline" || this.disposed) return null;

    const currentMode: "explicit" | "blob" = this.mode;
    try {
      let worker: Worker;
      if (currentMode === "explicit" && this.explicitWorkerUrl) {
        worker = new Worker(this.explicitWorkerUrl, {
          type: this.explicitWorkerType,
        });
      } else {
        const blobUrl = this.getOrCreateBlobUrl();
        if (!blobUrl) {
          this.downgradeMode(null);
          return null;
        }
        worker = new Worker(blobUrl);
      }

      const slot: WorkerSlot = {
        worker,
        mode: currentMode,
        busy: false,
        verified: false,
        activeJob: null,
      };

      worker.onmessage = (
        event: MessageEvent<TraceWorkerResponse | BlobWorkerResponse>,
      ) => {
        const job = slot.activeJob;
        slot.activeJob = null;
        slot.busy = false;
        slot.verified = true;

        if (job) {
          job.fallbackRgba = undefined;
          this.cleanupAbort(job);
          if (!job.aborted && !this.disposed) {
            if (slot.mode === "explicit") {
              const res = event.data as TraceWorkerResponse;
              if (res && res.plan) {
                job.resolve(res.plan);
              } else {
                job.reject(
                  new Error(
                    res?.error ||
                      `Worker failed to trace panel ${job.req.panelId}`,
                  ),
                );
              }
            } else {
              const res = event.data as BlobWorkerResponse;
              if (
                res &&
                !res.error &&
                res.rgba &&
                res.smooth &&
                res.tx &&
                res.ty &&
                res.nx &&
                res.ny &&
                res.coherence &&
                res.gradientMag &&
                res.edgeStrength &&
                res.nms &&
                typeof res.width === "number" &&
                typeof res.height === "number" &&
                typeof res.tHigh === "number" &&
                typeof res.tLow === "number"
              ) {
                const field: Stage1EdgeField = {
                  width: res.width,
                  height: res.height,
                  rgba: new Uint8Array(res.rgba),
                  smooth: new Float32Array(res.smooth),
                  tx: new Float32Array(res.tx),
                  ty: new Float32Array(res.ty),
                  nx: new Float32Array(res.nx),
                  ny: new Float32Array(res.ny),
                  coherence: new Float32Array(res.coherence),
                  gradientMag: new Float32Array(res.gradientMag),
                  edgeStrength: new Float32Array(res.edgeStrength),
                  nms: new Float32Array(res.nms),
                  ...(res.junctionScore
                    ? { junctionScore: new Float32Array(res.junctionScore) }
                    : {}),
                  ...(res.tx2 ? { tx2: new Float32Array(res.tx2) } : {}),
                  ...(res.ty2 ? { ty2: new Float32Array(res.ty2) } : {}),
                  ...(res.nms2 ? { nms2: new Float32Array(res.nms2) } : {}),
                  ...(res.structGate
                    ? { structGate: new Float32Array(res.structGate) }
                    : {}),
                  ...(res.texDensity
                    ? { texDensity: new Float32Array(res.texDensity) }
                    : {}),
                  tHigh: res.tHigh,
                  tLow: res.tLow,
                };
                void this.finishPlanFromEdgeField(
                  job.req,
                  field,
                  job.signal,
                ).then(job.resolve, job.reject);
              } else {
                job.reject(
                  new Error(
                    res?.error ||
                      `Blob worker failed to trace panel ${job.req.panelId}`,
                  ),
                );
              }
            }
          }
        }

        this.pumpQueue();
      };

      worker.onerror = () => {
        const failedJob = slot.activeJob;
        slot.activeJob = null;
        slot.busy = false;

        if (!slot.verified) {
          this.downgradeMode(failedJob);
          return;
        }

        const idx = this.slots.indexOf(slot);
        if (idx >= 0) {
          this.slots.splice(idx, 1);
        }
        try {
          worker.terminate();
        } catch {
          // Ignore
        }

        if (failedJob) {
          this.cleanupAbort(failedJob);
          if (!failedJob.aborted && !this.disposed) {
            const rgba =
              failedJob.req.rgba.byteLength > 0
                ? failedJob.req.rgba
                : failedJob.fallbackRgba ?? failedJob.req.rgba;
            if (rgba.byteLength > 0) {
              const recoveredReq =
                rgba === failedJob.req.rgba
                  ? failedJob.req
                  : { ...failedJob.req, rgba };
              void this.runInlineChunked(recoveredReq, failedJob.signal).then(
                failedJob.resolve,
                failedJob.reject,
              );
            } else {
              failedJob.resolve(createCorsFallbackPlaybackPlan(failedJob.req));
            }
          }
        }

        this.pumpQueue();
      };

      this.slots.push(slot);
      return slot;
    } catch {
      this.downgradeMode(null);
      return null;
    }
  }

  private downgradeMode(failedJob: PendingJob | null): void {
    const prevMode = this.mode;
    const nextMode: WorkerMode =
      prevMode === "explicit" && canUseBlobWorkers() ? "blob" : "inline";
    this.mode = nextMode;

    const orphanedJobs: PendingJob[] = [];
    if (failedJob) {
      orphanedJobs.push(failedJob);
    }

    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot.activeJob && slot.activeJob !== failedJob) {
        orphanedJobs.push(slot.activeJob);
      }
      slot.activeJob = null;
      try {
        slot.worker.terminate();
      } catch {
        // Ignore
      }
    }
    this.slots = [];

    if (nextMode === "inline") {
      this.revokeBlobUrl();
    }

    while (this.queue.length > 0) {
      orphanedJobs.push(this.queue.shift()!);
    }

    for (let i = 0; i < orphanedJobs.length; i++) {
      const job = orphanedJobs[i];
      if (job.aborted || this.disposed) {
        this.cleanupAbort(job);
        continue;
      }
      const rgba =
        job.req.rgba.byteLength > 0
          ? job.req.rgba
          : job.fallbackRgba ?? job.req.rgba;
      const recoveredReq: TraceWorkerRequest =
        rgba === job.req.rgba ? job.req : { ...job.req, rgba };
      job.req = recoveredReq;
      job.fallbackRgba = undefined;

      if (nextMode === "blob") {
        this.queue.push(job);
      } else {
        this.cleanupAbort(job);
        void this.runInlineChunked(recoveredReq, job.signal).then(
          job.resolve,
          job.reject,
        );
      }
    }

    if (nextMode === "blob" && this.queue.length > 0) {
      this.pumpQueue();
    }
  }

  private pumpQueue(): void {
    if (this.disposed || this.queue.length === 0) {
      return;
    }

    if (this.mode === "inline") {
      const pending = this.queue.splice(0, this.queue.length);
      for (let i = 0; i < pending.length; i++) {
        const job = pending[i];
        this.cleanupAbort(job);
        if (job.aborted) continue;
        void this.runInlineChunked(job.req, job.signal).then(
          job.resolve,
          job.reject,
        );
      }
      return;
    }

    while (this.queue.length > 0) {
      let freeSlot = this.slots.find((s) => !s.busy);
      if (!freeSlot && this.slots.length < this.maxWorkers) {
        freeSlot = this.spawnSlot() ?? undefined;
      }
      if (!freeSlot) {
        return;
      }

      const job = this.queue.shift()!;
      if (job.aborted) {
        this.cleanupAbort(job);
        continue;
      }

      freeSlot.busy = true;
      freeSlot.activeJob = job;

      try {
        if (!freeSlot.verified && job.req.rgba.byteLength > 0) {
          job.fallbackRgba = job.req.rgba.slice(0);
        }
        const transferables: Transferable[] =
          job.req.rgba.byteLength > 0 ? [job.req.rgba] : [];

        if (freeSlot.mode === "explicit") {
          freeSlot.worker.postMessage(job.req, transferables);
        } else {
          const blobReq: BlobWorkerRequest = {
            requestId: job.req.requestId,
            panelId: job.req.panelId,
            width: job.req.width,
            height: job.req.height,
            rgba: job.req.rgba,
            xdogSensitivity: job.req.xdogSensitivity,
            maxAnalysisSide: this.maxAnalysisSide,
          };
          freeSlot.worker.postMessage(blobReq, transferables);
        }
      } catch {
        freeSlot.busy = false;
        freeSlot.activeJob = null;
        this.downgradeMode(job);
        return;
      }
    }
  }
}

let sharedClient: TraceWorkerClient | null = null;

/**
 * Convenience single-panel async helper backed by a lazily initialized
 * `TraceWorkerClient` with automatic zero-network Blob Worker / chunked fallback.
 */
export function tracePanelInWorker(
  req: TraceWorkerRequest,
  signal?: AbortSignal,
): Promise<PanelPlaybackPlan> {
  if (!sharedClient) {
    sharedClient = new TraceWorkerClient();
  }
  return sharedClient.tracePanel(req, signal);
}

/**
 * Disposes the lazily-created module-level `TraceWorkerClient` used by
 * `tracePanelInWorker`, terminating all pooled Workers and revoking Blob URLs.
 */
export function disposeSharedTraceWorkerClient(): void {
  if (sharedClient) {
    sharedClient.dispose();
    sharedClient = null;
  }
}
