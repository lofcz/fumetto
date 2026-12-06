import type {
  ComicPage,
  ComicStyleOptions,
  ComicThemeId,
  PageFormatId,
} from "@/types/comic";

export type ThumbSurface = ImageBitmap | HTMLCanvasElement;

interface CacheEntry {
  key: string;
  surface: ThumbSurface;
  bytes: number;
  /** True when the rendered frame is complete (not a short-TTL provisional frame). */
  complete: boolean;
  /** Optional expiry timestamp in ms (`performance.now()`); 0 means never expires. */
  expiresAt: number;
  /** Page ID associated with this entry for targeted eviction. */
  pageId?: string;
  /** `(pageId, pixelSize)` slot key so edited pages evict superseded bitmaps immediately. */
  pageSizeKey?: string;
}

/** 32 MB byte budget for cached thumbnail bitmaps (~80–180 retina comic page thumbs). */
export const THUMB_BITMAP_CACHE_MAX_BYTES = 32 * 1024 * 1024;

const cache = new Map<string, CacheEntry>();
const lastKeyByPageAndSize = new Map<string, string>();
const evictionListeners = new Set<(key: string) => void>();
let totalBytes = 0;
let cacheHits = 0;
let cacheMisses = 0;

export function subscribeThumbCacheEviction(
  listener: (key: string) => void,
): () => void {
  evictionListeners.add(listener);
  return () => {
    evictionListeners.delete(listener);
  };
}

// ---------------------------------------------------------------------------
// Weak object-identity signatures (O(1) per render, zero deep JSON hashing)
// ---------------------------------------------------------------------------

const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;

function idOf(value: object | null | undefined): number {
  if (!value || typeof value !== "object") return 0;
  let id = objectIds.get(value);
  if (!id) {
    id = nextObjectId++;
    objectIds.set(value, id);
  }
  return id;
}

export interface PageThumbPaintKeyInput {
  page: ComicPage;
  docFormat: PageFormatId;
  themeId: ComicThemeId;
  styleOptions: ComicStyleOptions;
  pixelWidth: number;
  pixelHeight: number;
  fontRevision?: number;
  showPlaceholders?: boolean;
}

/**
 * Builds a compact deterministic cache key using WeakMap object identities for
 * immutable page sub-trees plus explicit document/style/dimension scalars.
 */
export function buildPageThumbPaintKey(input: PageThumbPaintKeyInput): string {
  const {
    page,
    docFormat,
    themeId,
    styleOptions,
    pixelWidth,
    pixelHeight,
    fontRevision = 0,
    showPlaceholders = true,
  } = input;

  return [
    page.id,
    idOf(page),
    idOf(page.frameTree),
    idOf(page.panels),
    idOf(page.bubbles),
    idOf(page.stickers),
    idOf(page.inkStrokes),
    page.backgroundColor || "",
    page.margin,
    page.gutter,
    docFormat,
    themeId,
    styleOptions.coloringMode ? 1 : 0,
    styleOptions.coloringStyle ?? "coloring",
    styleOptions.wordlessMode ? 1 : 0,
    styleOptions.worksheetBlankBubbles ? 1 : 0,
    styleOptions.borderStyle,
    styleOptions.borderWidth,
    styleOptions.borderColor,
    styleOptions.roughSeed,
    styleOptions.defaultFontFamily,
    styleOptions.defaultFontSize,
    pixelWidth,
    pixelHeight,
    fontRevision,
    showPlaceholders ? 1 : 0,
  ].join("\0");
}

// ---------------------------------------------------------------------------
// Pooled offscreen <canvas> surfaces (reused across sizes to cut GC churn)
// ---------------------------------------------------------------------------

const CANVAS_POOL_MAX_PER_SIZE = 6;
const CANVAS_POOL_MAX_SIZES = 4;
const canvasPool = new Map<string, HTMLCanvasElement[]>();

function acquirePooledCanvas(width: number, height: number): HTMLCanvasElement {
  const sizeKey = `${width}x${height}`;
  const bucket = canvasPool.get(sizeKey);
  const reused = bucket?.pop();
  if (reused) {
    if (reused.width !== width) reused.width = width;
    if (reused.height !== height) reused.height = height;
    return reused;
  }
  const node = document.createElement("canvas");
  node.width = width;
  node.height = height;
  return node;
}

function recyclePooledCanvas(node: HTMLCanvasElement): void {
  const width = node.width;
  const height = node.height;
  if (!(width > 0) || !(height > 0)) return;
  const sizeKey = `${width}x${height}`;
  let bucket = canvasPool.get(sizeKey);
  if (!bucket) {
    if (canvasPool.size >= CANVAS_POOL_MAX_SIZES) {
      const oldestKey = canvasPool.keys().next().value;
      if (oldestKey !== undefined) {
        for (const stale of canvasPool.get(oldestKey) ?? []) {
          stale.width = 0;
          stale.height = 0;
        }
        canvasPool.delete(oldestKey);
      }
    }
    bucket = [];
    canvasPool.set(sizeKey, bucket);
  }
  if (bucket.length < CANVAS_POOL_MAX_PER_SIZE) {
    bucket.push(node);
  } else {
    node.width = 0;
    node.height = 0;
  }
}

function releaseSurface(surface: ThumbSurface): void {
  if (typeof ImageBitmap !== "undefined" && surface instanceof ImageBitmap) {
    surface.close();
  } else if (
    typeof HTMLCanvasElement !== "undefined" &&
    surface instanceof HTMLCanvasElement
  ) {
    recyclePooledCanvas(surface);
  } else if (
    surface &&
    typeof surface === "object" &&
    "width" in surface &&
    "height" in surface
  ) {
    try {
      (surface as { width: number; height: number }).width = 0;
      (surface as { width: number; height: number }).height = 0;
    } catch {
      // Ignore readonly dimensions on mock surfaces in tests.
    }
  }
}

function deleteEntryQuietly(key: string): boolean {
  const existing = cache.get(key);
  if (!existing) return false;
  cache.delete(key);
  if (
    existing.pageSizeKey &&
    lastKeyByPageAndSize.get(existing.pageSizeKey) === key
  ) {
    lastKeyByPageAndSize.delete(existing.pageSizeKey);
  }
  totalBytes = Math.max(0, totalBytes - existing.bytes);
  releaseSurface(existing.surface);
  return true;
}

function evictOldestUntilFit(incomingBytes: number, maxBytes: number): void {
  while (cache.size > 0 && totalBytes + incomingBytes > maxBytes) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    deleteEntryQuietly(oldestKey);
  }
}

// ---------------------------------------------------------------------------
// Byte-bounded LRU cache operations
// ---------------------------------------------------------------------------

export function getCachedThumbEntry(
  key: string,
): { surface: ThumbSurface; complete: boolean } | undefined {
  const entry = cache.get(key);
  if (!entry) {
    cacheMisses++;
    return undefined;
  }
  if (entry.expiresAt > 0 && performance.now() >= entry.expiresAt) {
    deleteEntryQuietly(key);
    cacheMisses++;
    return undefined;
  }
  cacheHits++;
  // Promote to MRU tail
  cache.delete(key);
  cache.set(key, entry);
  return { surface: entry.surface, complete: entry.complete };
}

export function getCachedThumbSurface(key: string): ThumbSurface | undefined {
  return getCachedThumbEntry(key)?.surface;
}

export function putCachedThumbSurface(
  key: string,
  surface: ThumbSurface,
  maxBytes = THUMB_BITMAP_CACHE_MAX_BYTES,
  ttlMs = 0,
  pageId?: string,
): boolean {
  const width = surface.width;
  const height = surface.height;
  if (!(width > 0) || !(height > 0)) return false;
  const bytes = width * height * 4;
  if (bytes > maxBytes) {
    releaseSurface(surface);
    return false;
  }

  const pageSizeKey = pageId ? `${pageId}\0${width}x${height}` : undefined;
  if (pageSizeKey) {
    const supersededKey = lastKeyByPageAndSize.get(pageSizeKey);
    if (supersededKey && supersededKey !== key) {
      deleteEntryQuietly(supersededKey);
    }
  }

  const existing = cache.get(key);
  if (existing) {
    cache.delete(key);
    totalBytes = Math.max(0, totalBytes - existing.bytes);
    if (existing.surface !== surface) {
      releaseSurface(existing.surface);
    }
  }

  evictOldestUntilFit(bytes, maxBytes);
  const expiresAt = ttlMs > 0 ? performance.now() + ttlMs : 0;
  cache.set(key, {
    key,
    surface,
    bytes,
    complete: ttlMs === 0,
    expiresAt,
    pageId,
    pageSizeKey,
  });
  if (pageSizeKey) {
    lastKeyByPageAndSize.set(pageSizeKey, key);
  }
  totalBytes += bytes;
  return true;
}

/**
 * Snapshots a painted canvas into the byte-bounded LRU cache. Stores a pooled
 * synchronous canvas copy immediately (so same-frame remounts/scrolls hit with
 * zero blank frames) and upgrades to an off-thread `ImageBitmap` when available.
 */
export function putCachedThumbFromCanvas(
  key: string,
  source: HTMLCanvasElement,
  ttlMs = 0,
  pageId?: string,
  maxBytes = THUMB_BITMAP_CACHE_MAX_BYTES,
): void {
  const width = source.width;
  const height = source.height;
  if (!(width > 0) || !(height > 0)) return;
  const bytes = width * height * 4;
  if (bytes > maxBytes) return;

  const bitmapPromise =
    ttlMs === 0 && typeof createImageBitmap === "function"
      ? createImageBitmap(source).catch(() => null)
      : null;

  const copy = acquirePooledCanvas(width, height);
  const ctx = copy.getContext("2d", { alpha: false }) ?? copy.getContext("2d");
  if (!ctx) {
    recyclePooledCanvas(copy);
    void bitmapPromise?.then((bmp) => bmp?.close());
    return;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(source, 0, 0);

  if (!putCachedThumbSurface(key, copy, maxBytes, ttlMs, pageId)) {
    void bitmapPromise?.then((bmp) => bmp?.close());
    return;
  }

  if (bitmapPromise) {
    void bitmapPromise.then((bitmap) => {
      if (!bitmap) return;
      const latest = cache.get(key);
      if (!latest || latest.surface !== copy) {
        bitmap.close();
        return;
      }
      latest.surface = bitmap;
      recyclePooledCanvas(copy);
    });
  }
}

/**
 * Synchronously blits a cached thumbnail bitmap onto `destCanvas` (<0.2 ms)
 * so virtualizer remounts and warm scrolls never flash blank frames.
 */
export function blitCachedThumb(
  destCanvas: HTMLCanvasElement,
  surface: ThumbSurface,
  pixelWidth: number,
  pixelHeight: number,
): boolean {
  if (!(pixelWidth > 0) || !(pixelHeight > 0)) return false;
  if (destCanvas.width !== pixelWidth) destCanvas.width = pixelWidth;
  if (destCanvas.height !== pixelHeight) destCanvas.height = pixelHeight;
  const ctx =
    destCanvas.getContext("2d", { alpha: false }) ?? destCanvas.getContext("2d");
  if (!ctx) return false;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(surface, 0, 0, pixelWidth, pixelHeight);
  return true;
}

export function evictCachedThumb(key: string): void {
  if (deleteEntryQuietly(key)) {
    for (const listener of evictionListeners) listener(key);
  }
}

/**
 * Evicts every cached thumbnail bitmap belonging to `pageId` across all sizes.
 */
export function evictCachedThumbsForPage(pageId: string): number {
  if (!pageId) return 0;
  const prefix = `${pageId}\0`;
  const matchingKeys: string[] = [];
  for (const [key, entry] of cache.entries()) {
    if (entry.pageId === pageId || key.startsWith(prefix)) {
      matchingKeys.push(key);
    }
  }
  for (const key of matchingKeys) {
    deleteEntryQuietly(key);
    for (const listener of evictionListeners) listener(key);
  }
  return matchingKeys.length;
}

export function clearThumbBitmapCache(): void {
  for (const entry of cache.values()) {
    releaseSurface(entry.surface);
  }
  cache.clear();
  lastKeyByPageAndSize.clear();
  for (const bucket of canvasPool.values()) {
    for (const canvas of bucket) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
  canvasPool.clear();
  totalBytes = 0;
  cacheHits = 0;
  cacheMisses = 0;
}

export function readThumbBitmapCacheStats(): {
  entries: number;
  bytes: number;
  maxBytes: number;
  hits: number;
  misses: number;
} {
  return {
    entries: cache.size,
    bytes: totalBytes,
    maxBytes: THUMB_BITMAP_CACHE_MAX_BYTES,
    hits: cacheHits,
    misses: cacheMisses,
  };
}
