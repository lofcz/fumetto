import type {
  PanelPlaybackPlan,
  TraceWorkerRequest,
  TraceWorkerResponse,
} from "@/types/playback";
import { extractColorWashStrokes } from "./colorRegions";
import { traceInkStrokes } from "./skeleton";
import { assemblePanelPlaybackPlan } from "./traceWorker";
import {
  computeInkWidthMap,
  computeXDoG,
  DEFAULT_MAX_TRACE_SIDE,
  downscaleRgba,
} from "./xdog";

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
  /** Maximum analysis dimension in pixels before XDoG/EDT/skeletonization. Default: 512. */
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
  inkMask?: ArrayBuffer;
  widthMap?: ArrayBuffer;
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
 * Self-contained classic Web Worker source executing downscale + XDoG (including
 * alpha silhouette edges) + 2D Felzenszwalb-Huttenlocher EDT entirely off-thread
 * with ZERO network requests, ZERO `importScripts`, and ZERO bundler chunk paths.
 */
const INLINE_PREPROCESS_WORKER_SOURCE = `"use strict";
const DEFAULT_SIGMA = 0.9;
const DEFAULT_K = 1.6;
const DEFAULT_PHI = 10;
const DEFAULT_SENSITIVITY = 0.5;
const EDT_INF = 1e12;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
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

function computeXDoGMask(rgba, width, height, sensitivityOpt) {
  const count = Math.max(0, width * height);
  const inkMask = new Uint8Array(count);
  if (count === 0 || width <= 0 || height <= 0) return inkMask;
  const gray = rgbaToGrayscale(rgba, width, height);
  const sensitivity = clamp(sensitivityOpt == null ? DEFAULT_SENSITIVITY : sensitivityOpt, 0, 1);
  const sigma = DEFAULT_SIGMA;
  const p = 10 + sensitivity * 16;
  const epsilon = clamp(0.25 + sensitivity * 0.6, 0.02, 0.98);
  const phi = DEFAULT_PHI;
  const g1 = gaussianBlur(gray, width, height, sigma);
  const g2 = gaussianBlur(gray, width, height, sigma * DEFAULT_K);
  let alphaG1 = null, alphaG2 = null;
  if (rgba.length >= count * 4) {
    let hasT = false, hasO = false;
    for (let i = 0; i < count; i++) {
      const a = rgba[i * 4 + 3];
      if (a < 245) hasT = true;
      if (a >= 32) hasO = true;
      if (hasT && hasO) break;
    }
    if (hasT && hasO) {
      const invA = new Float32Array(count);
      for (let i = 0; i < count; i++) invA[i] = 1 - rgba[i * 4 + 3] / 255;
      alphaG1 = gaussianBlur(invA, width, height, sigma);
      alphaG2 = gaussianBlur(invA, width, height, sigma * DEFAULT_K);
    }
  }
  for (let i = 0; i < count; i++) {
    let diff = g1[i] - g2[i];
    if (alphaG1 && alphaG2 && rgba[i * 4 + 3] >= 32) {
      const ad = alphaG1[i] - alphaG2[i];
      if (ad < diff) diff = ad;
    }
    const sharpened = 1 + p * diff;
    if (sharpened < epsilon) {
      const r = clamp(1 + Math.tanh(phi * (sharpened - epsilon)), 0, 1);
      inkMask[i] = r < 0.5 ? 1 : 0;
    }
  }
  return inkMask;
}

function edt1D(f, n, out, v, z) {
  let k = -1;
  for (let q = 0; q < n; q++) {
    const fq = f[q];
    if (fq >= EDT_INF) continue;
    if (k < 0) { k = 0; v[0] = q; z[0] = -Infinity; z[1] = Infinity; continue; }
    let s = 0;
    while (k >= 0) {
      const vk = v[k];
      s = (fq + q * q - (f[vk] + vk * vk)) / (2 * (q - vk));
      if (s <= z[k]) k--; else break;
    }
    k++;
    v[k] = q;
    z[k] = k === 0 ? -Infinity : s;
    z[k + 1] = Infinity;
  }
  if (k < 0) {
    for (let q = 0; q < n; q++) out[q] = EDT_INF;
    return;
  }
  let idx = 0;
  for (let q = 0; q < n; q++) {
    while (z[idx + 1] < q) idx++;
    const d = q - v[idx];
    out[q] = d * d + f[v[idx]];
  }
}

function computeInkWidthMap(inkMask, width, height) {
  const count = Math.max(0, width * height);
  const radiusMap = new Float32Array(count);
  if (count === 0 || width <= 0 || height <= 0 || inkMask.length < count) return radiusMap;
  const maxDim = Math.max(width, height);
  const fBuf = new Float32Array(maxDim);
  const dBuf = new Float32Array(maxDim);
  const vBuf = new Int32Array(maxDim);
  const zBuf = new Float64Array(maxDim + 1);
  const verticalSq = new Float32Array(count);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) fBuf[y] = inkMask[y * width + x] !== 0 ? EDT_INF : 0;
    edt1D(fBuf, height, dBuf, vBuf, zBuf);
    for (let y = 0; y < height; y++) verticalSq[y * width + x] = dBuf[y];
  }
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) fBuf[x] = verticalSq[rowOffset + x];
    edt1D(fBuf, width, dBuf, vBuf, zBuf);
    for (let x = 0; x < width; x++) {
      const idx = rowOffset + x;
      if (inkMask[idx] === 0) {
        radiusMap[idx] = 0;
      } else {
        const sq = dBuf[x];
        radiusMap[idx] = sq >= EDT_INF * 0.5
          ? Math.min(x + 1, width - x, y + 1, height - y)
          : Math.sqrt(sq);
      }
    }
  }
  return radiusMap;
}

self.onmessage = function (event) {
  const req = event.data;
  if (!req || typeof req.requestId !== "string") return;
  try {
    const raw = new Uint8Array(req.rgba);
    const scaled = downscaleRgba(raw, req.width, req.height, req.maxAnalysisSide || 512);
    const inkMask = computeXDoGMask(scaled.rgba, scaled.width, scaled.height, req.xdogSensitivity);
    const widthMap = computeInkWidthMap(inkMask, scaled.width, scaled.height);
    const rgbaCopy = scaled.rgba.byteOffset === 0 && scaled.rgba.byteLength === scaled.rgba.buffer.byteLength
      ? scaled.rgba.buffer
      : scaled.rgba.slice().buffer;
    self.postMessage(
      {
        requestId: req.requestId,
        panelId: req.panelId,
        width: scaled.width,
        height: scaled.height,
        rgba: rgbaCopy,
        inkMask: inkMask.buffer,
        widthMap: widthMap.buffer,
      },
      [rgbaCopy, inkMask.buffer, widthMap.buffer]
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
      Math.round(opts?.maxAnalysisSide ?? DEFAULT_MAX_TRACE_SIDE),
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
        const plan = await this.runInlineChunked(requests[i], opts?.signal);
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
    if (this.blobUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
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
   * Main-thread chunked fallback: yields between downscale+XDoG, EDT,
   * skeleton tracing, and color wash extraction so playback remains responsive.
   */
  private async runInlineChunked(
    req: TraceWorkerRequest,
    signal?: AbortSignal,
  ): Promise<PanelPlaybackPlan> {
    await yieldToEventLoop();
    this.assertActive(signal);

    const rawRgba = new Uint8Array(req.rgba);
    const scaled = downscaleRgba(
      rawRgba,
      req.width,
      req.height,
      this.maxAnalysisSide,
    );
    const { inkMask } = computeXDoG(scaled.rgba, scaled.width, scaled.height, {
      sensitivity: req.xdogSensitivity,
    });

    await yieldToEventLoop();
    this.assertActive(signal);

    const widthMap = computeInkWidthMap(inkMask, scaled.width, scaled.height);

    await yieldToEventLoop();
    this.assertActive(signal);

    return this.finishPlanFromPreprocessed(
      req,
      scaled.rgba,
      inkMask,
      widthMap,
      scaled.width,
      scaled.height,
      signal,
    );
  }

  private async finishPlanFromPreprocessed(
    req: TraceWorkerRequest,
    rgba: Uint8Array,
    inkMask: Uint8Array,
    widthMap: Float32Array,
    width: number,
    height: number,
    signal?: AbortSignal,
  ): Promise<PanelPlaybackPlan> {
    this.assertActive(signal);

    const inkStrokes = traceInkStrokes(
      inkMask,
      widthMap,
      width,
      height,
      {
        panelId: req.panelId,
        bounds: req.bounds,
      },
      rgba,
    );

    await yieldToEventLoop();
    this.assertActive(signal);

    const colorStrokes = extractColorWashStrokes(rgba, inkMask, width, height, {
      panelId: req.panelId,
      bounds: req.bounds,
    });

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
                res.inkMask &&
                res.widthMap &&
                typeof res.width === "number" &&
                typeof res.height === "number"
              ) {
                void this.finishPlanFromPreprocessed(
                  job.req,
                  new Uint8Array(res.rgba),
                  new Uint8Array(res.inkMask),
                  new Float32Array(res.widthMap),
                  res.width,
                  res.height,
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

        // If worker failed before proving healthy (e.g. strict CSP or invalid URL),
        // cleanly downgrade to the next safer execution tier and recover in-flight jobs.
        if (!slot.verified) {
          this.downgradeMode(failedJob);
          return;
        }

        // Remove crashed worker slot; remaining queue continues on healthy workers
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
              failedJob.reject(
                new Error(
                  `Trace worker crashed on panel ${failedJob.req.panelId}`,
                ),
              );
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
        // Either all worker slots are busy or we just downgraded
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
        // Keep a fallback buffer only until this worker proves healthy & CSP-compatible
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
