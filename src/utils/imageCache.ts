/**
 * Automatic Optimized Image Thumbnail Pyramid & Decode Cache.
 *
 * - Deduplicates concurrent image decodes (`loadDecodedImage`) via `img.decode()`
 *   so panels paint smoothly without main-thread decode jank.
 * - Provides synchronous LRU lookups (`getCachedDecodedImage`,
 *   `getCachedOptimizedImageThumb`) so already-warm images render with zero
 *   skeleton flash.
 * - Automatically generates and LRU-caches downsampled GPU-friendly thumbnails
 *   (`getOptimizedImageThumb`) using `createImageBitmap(..., { resizeWidth,
 *   resizeHeight, resizeQuality: "high" })` with a high-quality offscreen
 *   canvas fallback, releasing evicted `ImageBitmap`s via `.close()`.
 * - Fully SSR-safe: Node / Rstest environments never throw on missing DOM APIs.
 */

export type DecodedImageSource = HTMLImageElement | ImageBitmap;
export type OptimizedThumbSource =
  | ImageBitmap
  | HTMLCanvasElement
  | HTMLImageElement;

export interface ThumbnailDimensions {
  width: number;
  height: number;
}

export interface ImageCacheStats {
  decodedEntries: number;
  decodedCapacity: number;
  thumbEntries: number;
  thumbCapacity: number;
  inflightDecoded: number;
  inflightThumbs: number;
}

export const DECODED_IMAGE_CACHE_MAX_ENTRIES = 48;
export const OPTIMIZED_THUMB_CACHE_MAX_ENTRIES = 96;
export const DEFAULT_THUMB_MAX_DIM = 320;

const PRELOAD_CONCURRENCY = 4;

/**
 * Pure aspect-ratio-preserving thumbnail dimension calculator.
 * Never upscales images whose longest edge is already `<= maxDim`.
 */
export function computeThumbnailDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxDim = DEFAULT_THUMB_MAX_DIM,
): ThumbnailDimensions {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return { width: 0, height: 0 };
  }

  const safeMaxDim = Math.max(
    1,
    Math.round(Number.isFinite(maxDim) && maxDim > 0 ? maxDim : DEFAULT_THUMB_MAX_DIM),
  );
  const longest = Math.max(naturalWidth, naturalHeight);

  if (longest <= safeMaxDim) {
    return {
      width: Math.max(1, Math.round(naturalWidth)),
      height: Math.max(1, Math.round(naturalHeight)),
    };
  }

  const scale = safeMaxDim / longest;
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

/**
 * Releases GPU / backing-store memory for an evicted `ImageBitmap` or
 * offscreen `HTMLCanvasElement`. Leaves `HTMLImageElement` untouched.
 */
export function releaseImageSurface(surface: unknown): void {
  if (!surface || typeof surface !== "object") {
    return;
  }

  const candidate = surface as {
    close?: unknown;
    tagName?: unknown;
    width?: unknown;
    height?: unknown;
  };

  // ImageBitmap (real or duck-typed in tests): call `.close()` cleanly.
  if (
    (typeof ImageBitmap !== "undefined" && surface instanceof ImageBitmap) ||
    (typeof candidate.close === "function" && candidate.tagName === undefined)
  ) {
    try {
      (candidate.close as () => void)();
    } catch {
      // Ignore already-closed or detached bitmap errors.
    }
    return;
  }

  // Offscreen HTMLCanvasElement: zero backing store so GC reclaims immediately.
  if (
    typeof HTMLCanvasElement !== "undefined" &&
    surface instanceof HTMLCanvasElement
  ) {
    surface.width = 0;
    surface.height = 0;
  }
}

/**
 * Generic bounded LRU cache backed by `Map` insertion order with deterministic
 * eviction cleanup hooks (e.g. closing evicted `ImageBitmap`s).
 */
export class BoundedLruCache<K, V> {
  private readonly maxEntries: number;
  private readonly store = new Map<K, V>();
  private readonly onEvict?: (value: V, key: K) => void;

  constructor(maxEntries: number, onEvict?: (value: V, key: K) => void) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
    this.onEvict = onEvict;
  }

  get size(): number {
    return this.store.size;
  }

  get capacity(): number {
    return this.maxEntries;
  }

  has(key: K): boolean {
    return this.store.has(key);
  }

  peek(key: K): V | undefined {
    return this.store.get(key);
  }

  get(key: K): V | undefined {
    const value = this.store.get(key);
    if (value === undefined) {
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    const existing = this.store.get(key);
    if (existing !== undefined) {
      this.store.delete(key);
      if (existing !== value) {
        this.onEvict?.(existing, key);
      }
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        const oldestValue = this.store.get(oldestKey);
        this.store.delete(oldestKey);
        if (oldestValue !== undefined) {
          this.onEvict?.(oldestValue, oldestKey);
        }
      }
    }
    this.store.set(key, value);
  }

  delete(key: K): boolean {
    const existing = this.store.get(key);
    if (existing === undefined) {
      return false;
    }
    this.store.delete(key);
    this.onEvict?.(existing, key);
    return true;
  }

  clear(): void {
    if (this.onEvict) {
      for (const [key, value] of this.store.entries()) {
        this.onEvict(value, key);
      }
    }
    this.store.clear();
  }
}

/**
 * Returns `true` when running in a browser-like environment capable of decoding
 * `HTMLImageElement`s. Always safe to call in SSR / Node.
 */
export function isBrowserImageEnvironment(): boolean {
  return typeof Image !== "undefined";
}

/**
 * Reads natural pixel dimensions of a decoded image, canvas, or `ImageBitmap`.
 */
export function getImageSourceDimensions(
  source: OptimizedThumbSource,
): ThumbnailDimensions {
  if (
    typeof HTMLImageElement !== "undefined" &&
    source instanceof HTMLImageElement
  ) {
    return {
      width: source.naturalWidth || source.width || 0,
      height: source.naturalHeight || source.height || 0,
    };
  }
  const maybeImg = source as {
    naturalWidth?: number;
    naturalHeight?: number;
    width?: number;
    height?: number;
  };
  return {
    width: maybeImg.naturalWidth || maybeImg.width || 0,
    height: maybeImg.naturalHeight || maybeImg.height || 0,
  };
}

function isCrossOriginUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("blob:")) {
    return false;
  }
  if (typeof window === "undefined" || !window.location?.href) {
    return false;
  }
  try {
    const resolved = new URL(trimmed, window.location.href);
    return resolved.origin !== window.location.origin;
  } catch {
    return false;
  }
}

function normalizeThumbMaxDim(maxDim?: number): number {
  if (typeof maxDim !== "number" || !Number.isFinite(maxDim) || maxDim <= 0) {
    return DEFAULT_THUMB_MAX_DIM;
  }
  return Math.max(1, Math.round(maxDim));
}

function makeThumbCacheKey(url: string, maxDim: number): string {
  return `${url}\0${maxDim}`;
}

const decodedImageCache = new BoundedLruCache<string, DecodedImageSource>(
  DECODED_IMAGE_CACHE_MAX_ENTRIES,
  (evicted) => releaseImageSurface(evicted),
);

const optimizedThumbCache = new BoundedLruCache<string, OptimizedThumbSource>(
  OPTIMIZED_THUMB_CACHE_MAX_ENTRIES,
  (evicted) => releaseImageSurface(evicted),
);

const inflightDecoded = new Map<string, Promise<DecodedImageSource>>();
const inflightThumbs = new Map<string, Promise<OptimizedThumbSource>>();
let cacheEpoch = 0;

function loadHtmlImageElement(
  url: string,
  withAnonymousCors: boolean,
): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    if (typeof Image === "undefined") {
      reject(new Error("Image constructor is unavailable in this environment"));
      return;
    }

    const img = new Image();
    if (withAnonymousCors) {
      img.crossOrigin = "anonymous";
    }
    img.decoding = "async";

    let settled = false;
    const settleResolve = () => {
      if (settled) return;
      settled = true;
      resolve(img);
    };
    const settleReject = () => {
      if (settled) return;
      settled = true;
      reject(new Error(`Failed to load image: ${url}`));
    };

    const decodeThenResolve = () => {
      if (typeof img.decode === "function") {
        img.decode().then(settleResolve, () => {
          // Some browsers reject `decode()` on valid SVG images after `onload`.
          if (img.naturalWidth > 0 || img.width > 0) {
            settleResolve();
          } else {
            settleReject();
          }
        });
      } else {
        settleResolve();
      }
    };

    img.onload = decodeThenResolve;
    img.onerror = settleReject;
    img.src = url;

    if (img.complete && (img.naturalWidth > 0 || img.width > 0)) {
      decodeThenResolve();
    }
  });
}

/**
 * Synchronous LRU cache lookup for an already-decoded image source.
 * Returns `undefined` on cache miss or in SSR environments.
 */
export function getCachedDecodedImage(
  url: string | null | undefined,
): DecodedImageSource | undefined {
  if (!url) {
    return undefined;
  }
  return decodedImageCache.get(url);
}

/**
 * Synchronous LRU cache lookup for an already-generated downsampled thumbnail.
 * Returns `undefined` on cache miss or in SSR environments.
 */
export function getCachedOptimizedImageThumb(
  url: string | null | undefined,
  maxDim = DEFAULT_THUMB_MAX_DIM,
): OptimizedThumbSource | undefined {
  if (!url) {
    return undefined;
  }
  return optimizedThumbCache.get(
    makeThumbCacheKey(url, normalizeThumbMaxDim(maxDim)),
  );
}

/**
 * Deduplicated, LRU-cached image loader using `img.decode()` for jank-free
 * painting. Uses a same-origin fast path and attempts CORS-clean anonymous
 * loading for cross-origin URLs with a safe non-CORS fallback so images
 * always display cleanly.
 */
export function loadDecodedImage(url: string): Promise<DecodedImageSource> {
  if (!url || !url.trim()) {
    return Promise.reject(new Error("Cannot load image from an empty URL"));
  }

  const cached = decodedImageCache.get(url);
  if (cached) {
    return Promise.resolve(cached);
  }

  if (!isBrowserImageEnvironment()) {
    return Promise.reject(
      new Error("Image decoding requires a browser DOM environment"),
    );
  }

  const existing = inflightDecoded.get(url);
  if (existing) {
    return existing;
  }

  const epochAtStart = cacheEpoch;
  const crossOrigin = isCrossOriginUrl(url);

  const task = (async (): Promise<DecodedImageSource> => {
    let loaded: HTMLImageElement;
    if (crossOrigin) {
      try {
        loaded = await loadHtmlImageElement(url, true);
      } catch {
        // Safe fallback when a third-party host omits CORS headers.
        loaded = await loadHtmlImageElement(url, false);
      }
    } else {
      loaded = await loadHtmlImageElement(url, false);
    }

    if (epochAtStart === cacheEpoch) {
      decodedImageCache.set(url, loaded);
    }
    return loaded;
  })().finally(() => {
    if (inflightDecoded.get(url) === task) {
      inflightDecoded.delete(url);
    }
  });

  inflightDecoded.set(url, task);
  return task;
}

async function downsampleImageSource(
  source: DecodedImageSource,
  targetWidth: number,
  targetHeight: number,
): Promise<OptimizedThumbSource> {
  // Primary path: hardware-accelerated `createImageBitmap` high-quality resize.
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(source, {
        resizeWidth: targetWidth,
        resizeHeight: targetHeight,
        resizeQuality: "high",
      });
      if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
        const expectedMax = Math.max(targetWidth, targetHeight);
        const actualMax = Math.max(bitmap.width, bitmap.height);
        // Guard against older engines that ignore resize options and return full size.
        if (actualMax <= expectedMax + 2) {
          return bitmap;
        }
        releaseImageSurface(bitmap);
      } else {
        releaseImageSurface(bitmap);
      }
    } catch {
      // Fall through to offscreen canvas downsampler (e.g. Safari/SVG/options unsupported).
    }
  }

  // Fallback path: offscreen 2D canvas with high-quality smoothing.
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
        return canvas;
      }
    } catch {
      // Fall through to original decoded source.
    }
  }

  return source;
}

/**
 * Automatically generates and LRU-caches a crisp downsampled thumbnail
 * (`ImageBitmap` or offscreen `HTMLCanvasElement`) for `url`, never upscaling
 * smaller images and cleanly releasing evicted `ImageBitmap`s.
 */
export function getOptimizedImageThumb(
  url: string,
  maxDim = DEFAULT_THUMB_MAX_DIM,
): Promise<OptimizedThumbSource> {
  if (!url || !url.trim()) {
    return Promise.reject(
      new Error("Cannot generate thumbnail from an empty URL"),
    );
  }

  const safeMaxDim = normalizeThumbMaxDim(maxDim);
  const thumbKey = makeThumbCacheKey(url, safeMaxDim);

  const cached = optimizedThumbCache.get(thumbKey);
  if (cached) {
    return Promise.resolve(cached);
  }

  if (!isBrowserImageEnvironment()) {
    return Promise.reject(
      new Error("Thumbnail generation requires a browser DOM environment"),
    );
  }

  const existing = inflightThumbs.get(thumbKey);
  if (existing) {
    return existing;
  }

  const epochAtStart = cacheEpoch;

  const task = (async (): Promise<OptimizedThumbSource> => {
    const source = await loadDecodedImage(url);
    const { width: naturalWidth, height: naturalHeight } =
      getImageSourceDimensions(source);

    if (naturalWidth <= 0 || naturalHeight <= 0) {
      return source;
    }

    const target = computeThumbnailDimensions(
      naturalWidth,
      naturalHeight,
      safeMaxDim,
    );

    let thumb: OptimizedThumbSource;
    if (target.width >= naturalWidth && target.height >= naturalHeight) {
      // Source is already at or below target resolution — reuse without upscaling.
      thumb = source;
    } else {
      thumb = await downsampleImageSource(source, target.width, target.height);
    }

    if (epochAtStart === cacheEpoch) {
      optimizedThumbCache.set(thumbKey, thumb);
    } else if (thumb !== source) {
      releaseImageSurface(thumb);
    }

    return thumb;
  })().finally(() => {
    if (inflightThumbs.get(thumbKey) === task) {
      inflightThumbs.delete(thumbKey);
    }
  });

  inflightThumbs.set(thumbKey, task);
  return task;
}

/**
 * Warms both the decoded image cache and downsampled thumbnail pyramid in the
 * background for active and adjacent pages. Safe no-op in SSR environments and
 * never rejects on individual broken URLs.
 */
export async function preloadPageImages(
  urls: readonly string[],
  maxDim = DEFAULT_THUMB_MAX_DIM,
): Promise<void> {
  if (!isBrowserImageEnvironment() || !urls || urls.length === 0) {
    return;
  }

  const uniqueUrls: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    uniqueUrls.push(trimmed);
  }

  if (uniqueUrls.length === 0) {
    return;
  }

  const safeMaxDim = normalizeThumbMaxDim(maxDim);
  let cursor = 0;

  const runWorker = async (): Promise<void> => {
    while (cursor < uniqueUrls.length) {
      const idx = cursor++;
      const url = uniqueUrls[idx];
      try {
        await loadDecodedImage(url);
        await getOptimizedImageThumb(url, safeMaxDim);
      } catch {
        // Background warm-up never fails the batch on individual image errors.
      }
    }
  };

  const workerCount = Math.min(PRELOAD_CONCURRENCY, uniqueUrls.length);
  await Promise.allSettled(Array.from({ length: workerCount }, () => runWorker()));
}

/**
 * Clears decoded image and thumbnail caches, releasing all cached `ImageBitmap`s
 * and offscreen canvases cleanly.
 */
export function clearImageCache(): void {
  cacheEpoch += 1;
  decodedImageCache.clear();
  optimizedThumbCache.clear();
  inflightDecoded.clear();
  inflightThumbs.clear();
}

/**
 * Returns live occupancy statistics for both caches (primarily for diagnostics/tests).
 */
export function readImageCacheStats(): ImageCacheStats {
  return {
    decodedEntries: decodedImageCache.size,
    decodedCapacity: decodedImageCache.capacity,
    thumbEntries: optimizedThumbCache.size,
    thumbCapacity: optimizedThumbCache.capacity,
    inflightDecoded: inflightDecoded.size,
    inflightThumbs: inflightThumbs.size,
  };
}
