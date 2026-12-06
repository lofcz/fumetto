import { computeFlowXDoG } from "./xdog";

export type ColoringFilterStyle = "coloring" | "comic-halftone";

export interface ColoringFilterOptions {
  /**
   * Visual rendering style:
   * - `"coloring"`: ultra-clean Franco-Belgian anti-aliased coloring book line art
   *   with crisp outlines and pure white fillable regions (default).
   * - `"comic-halftone"`: crisp anti-aliased comic ink plus a subtle classic 45°
   *   angled Ben-Day halftone dot screen in mid-dark shadow tones.
   */
  style?: ColoringFilterStyle;
  /** Edge extraction sensitivity in [0..1]. Default: 0.52. */
  sensitivity?: number;
  /** RGB ink color tuple. Default: [24, 24, 27] (#18181b Ink). */
  lineColor?: [number, number, number];
  /** RGB paper color tuple. Default: [255, 255, 255]. */
  paperColor?: [number, number, number];
  /** Use smooth 256-level anti-aliased Hermite ramp instead of hard 1-bit threshold. Default: true. */
  softAntialias?: boolean;
  /** Maximum canvas side in pixels for print-crisp output. Default: 1600. */
  maxDimension?: number;
}

const DEFAULT_STYLE: ColoringFilterStyle = "coloring";
const DEFAULT_SENSITIVITY = 0.52;
const DEFAULT_LINE_COLOR: [number, number, number] = [24, 24, 27];
const DEFAULT_PAPER_COLOR: [number, number, number] = [255, 255, 255];
const DEFAULT_MAX_DIMENSION = 1600;
const DEFAULT_CACHE_CAPACITY = 32;
const HALFTONE_CELL_SIZE = 5.5;
const COS45 = Math.SQRT1_2;

class LruCache<K, V> {
  private readonly maxEntries: number;
  private readonly store = new Map<K, V>();

  constructor(maxEntries: number) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(key: K): V | undefined {
    const hit = this.store.get(key);
    if (hit === undefined) {
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, hit);
    return hit;
  }

  set(key: K, value: V): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, value);
  }

  clear(): void {
    this.store.clear();
  }
}

const canvasLruCache = new LruCache<string, HTMLCanvasElement>(DEFAULT_CACHE_CAPACITY);
const dataUrlLruCache = new LruCache<string, string>(DEFAULT_CACHE_CAPACITY);
const inflightDataUrls = new Map<string, Promise<string>>();

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (x <= edge0) return 0;
  if (x >= edge1) return 1;
  const t = (x - edge0) / (edge1 - edge0);
  return t * t * (3 - 2 * t);
}

function serializeFilterKey(
  baseKey: string,
  opts: ColoringFilterOptions | undefined,
  maxDimension: number,
): string {
  const style = opts?.style ?? DEFAULT_STYLE;
  const sens = (opts?.sensitivity ?? DEFAULT_SENSITIVITY).toFixed(3);
  const lc = opts?.lineColor ?? DEFAULT_LINE_COLOR;
  const pc = opts?.paperColor ?? DEFAULT_PAPER_COLOR;
  const soft = opts?.softAntialias ?? true ? "1" : "0";
  return `${baseKey}|st:${style}|s:${sens}|lc:${lc[0]},${lc[1]},${lc[2]}|pc:${pc[0]},${pc[1]},${pc[2]}|aa:${soft}|m:${maxDimension}`;
}

/**
 * Subtle morphological cleanup for printable coloring-book line art:
 * - Strips completely isolated 1px noise speckles (0 ink neighbors).
 * - Fills isolated 1px pinholes completely surrounded by ink (>=7 of 8 neighbors).
 * Preserves all real 1px lines and fine details.
 */
function cleanupInkMask(inkMask: Uint8Array, width: number, height: number): Uint8Array {
  const cleaned = new Uint8Array(inkMask);
  if (width < 3 || height < 3) {
    return cleaned;
  }

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    const prevRow = row - width;
    const nextRow = row + width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const neighbors =
        (inkMask[prevRow + x - 1] !== 0 ? 1 : 0) +
        (inkMask[prevRow + x] !== 0 ? 1 : 0) +
        (inkMask[prevRow + x + 1] !== 0 ? 1 : 0) +
        (inkMask[row + x - 1] !== 0 ? 1 : 0) +
        (inkMask[row + x + 1] !== 0 ? 1 : 0) +
        (inkMask[nextRow + x - 1] !== 0 ? 1 : 0) +
        (inkMask[nextRow + x] !== 0 ? 1 : 0) +
        (inkMask[nextRow + x + 1] !== 0 ? 1 : 0);

      if (inkMask[idx] !== 0) {
        if (neighbors === 0) {
          cleaned[idx] = 0;
        }
      } else if (neighbors >= 7) {
        cleaned[idx] = 1;
      }
    }
  }

  return cleaned;
}

/**
 * Pure RGBA -> SOTA publication-grade comic inker RGBA buffer (DOM-free, unit-testable).
 * Uses `computeFlowXDoG` (Bilateral Pre-Filter -> Structure Tensor ETF -> 1D Normal DoG
 * -> Tangent LIC -> Multi-Scale Scharr Reinforcement -> Continuous Hermite AA) so
 * full-color comic illustrations become silky 256-level anti-aliased line art (`"coloring"`)
 * or classic comic ink with 45° angled Ben-Day shadow halftones (`"comic-halftone"`).
 */
export function applyColoringFilterToRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  opts?: ColoringFilterOptions,
): Uint8ClampedArray {
  const pixelCount = Math.max(0, width * height);
  const out = new Uint8ClampedArray(pixelCount * 4);
  if (pixelCount === 0 || rgba.length < pixelCount * 4) {
    return out;
  }

  const style = opts?.style ?? DEFAULT_STYLE;
  const sensitivity = clamp(opts?.sensitivity ?? DEFAULT_SENSITIVITY, 0, 1);
  const lineColor = opts?.lineColor ?? DEFAULT_LINE_COLOR;
  const paperColor = opts?.paperColor ?? DEFAULT_PAPER_COLOR;
  const softAntialias = opts?.softAntialias ?? true;
  const useHalftone = style === "comic-halftone";

  const { response, inkMask, filteredGray } = computeFlowXDoG(rgba, width, height, {
    sensitivity,
  });
  const cleanedInk = softAntialias ? null : cleanupInkMask(inkMask, width, height);

  const lr = lineColor[0];
  const lg = lineColor[1];
  const lb = lineColor[2];
  const dr = paperColor[0] - lr;
  const dg = paperColor[1] - lg;
  const db = paperColor[2] - lb;

  const invCell = COS45 / HALFTONE_CELL_SIZE;
  const aaHalfWidth = 0.85 / HALFTONE_CELL_SIZE;

  if (!useHalftone) {
    for (let i = 0; i < pixelCount; i++) {
      const p = i * 4;
      const alpha = rgba[p + 3];
      if (alpha < 8) {
        out[p] = paperColor[0];
        out[p + 1] = paperColor[1];
        out[p + 2] = paperColor[2];
        out[p + 3] = alpha;
        continue;
      }

      const paperFactor = softAntialias
        ? clamp(response[i], 0, 1)
        : cleanedInk![i] !== 0
          ? 0
          : 1;

      out[p] = clamp(Math.round(lr + dr * paperFactor), 0, 255);
      out[p + 1] = clamp(Math.round(lg + dg * paperFactor), 0, 255);
      out[p + 2] = clamp(Math.round(lb + db * paperFactor), 0, 255);
      out[p + 3] = alpha;
    }

    return out;
  }

  // "comic-halftone": crisp AA comic ink + subtle classic 45° Ben-Day dot screen in mid-dark shadows
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const p = i * 4;
      const alpha = rgba[p + 3];
      if (alpha < 8) {
        out[p] = paperColor[0];
        out[p + 1] = paperColor[1];
        out[p + 2] = paperColor[2];
        out[p + 3] = alpha;
        continue;
      }

      const lineInk = softAntialias
        ? 1 - clamp(response[i], 0, 1)
        : cleanedInk![i] !== 0
          ? 1
          : 0;

      let dotInk = 0;
      const lum = filteredGray[i];
      if (lum < 0.62) {
        // Subtle 45° Ben-Day halftone screen in mid-dark shadow tones only
        const shadowTone = 1 - smoothstep(0.08, 0.62, lum);
        const dotRadius = Math.sqrt(shadowTone) * 0.36;
        if (dotRadius > 0.01) {
          const u = (x + y) * invCell;
          const v = (y - x) * invCell;
          const fu = u - Math.floor(u) - 0.5;
          const fv = v - Math.floor(v) - 0.5;
          const dist = Math.sqrt(fu * fu + fv * fv);
          if (softAntialias) {
            const dotMask = 1 - smoothstep(dotRadius - aaHalfWidth, dotRadius + aaHalfWidth, dist);
            dotInk = dotMask * 0.72;
          } else {
            dotInk = dist <= dotRadius ? 1 : 0;
          }
        }
      }

      const finalInk = lineInk >= dotInk ? lineInk : dotInk;
      const paperFactor = 1 - finalInk;

      out[p] = clamp(Math.round(lr + dr * paperFactor), 0, 255);
      out[p + 1] = clamp(Math.round(lg + dg * paperFactor), 0, 255);
      out[p + 2] = clamp(Math.round(lb + db * paperFactor), 0, 255);
      out[p + 3] = alpha;
    }
  }

  return out;
}

/**
 * Alias for `applyColoringFilterToRgba`: transforms a full-color RGBA panel buffer
 * into crisp, high-contrast black-on-white printable coloring-book line art.
 */
export function renderColoringLineArt(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  opts?: ColoringFilterOptions,
): Uint8ClampedArray {
  return applyColoringFilterToRgba(rgba, width, height, opts);
}

function getSourceDimensions(
  source: HTMLImageElement | HTMLCanvasElement | ImageBitmap,
): { width: number; height: number } {
  if (typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement) {
    return {
      width: source.naturalWidth || source.width,
      height: source.naturalHeight || source.height,
    };
  }
  return {
    width: source.width,
    height: source.height,
  };
}

/**
 * Returns true only when `url` resolves to a different origin than `window.location.origin`.
 * Returns false for `data:`, `blob:`, relative, and same-origin URLs so same-origin
 * authenticated requests keep credentials/cookies and avoid unnecessary CORS failures.
 */
export function isCrossOriginUrl(url: string): boolean {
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

function isSvgSourceUrl(url: string | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim().toLowerCase();
  if (trimmed.startsWith("data:image/svg+xml")) {
    return true;
  }
  const withoutHash = trimmed.split("#")[0];
  const withoutQuery = withoutHash.split("?")[0];
  return withoutQuery.endsWith(".svg");
}

function decodeBase64Utf8(b64: string): string | null {
  try {
    if (typeof atob === "function") {
      return atob(b64);
    }
    const bufCtor = (globalThis as { Buffer?: { from(s: string, enc: string): { toString(enc: string): string } } }).Buffer;
    if (bufCtor) {
      return bufCtor.from(b64, "base64").toString("utf8");
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extracts explicit `<svg viewBox="minX minY width height">` dimensions from a
 * `data:image/svg+xml` URL so viewBox-only or `%`-sized SVGs rasterize crisply
 * instead of falling back to Chromium's 200x150 (or Firefox's 0x0) default size.
 */
export function extractSvgViewBoxSize(
  imageUrl: string | undefined,
): { width: number; height: number } | null {
  if (!imageUrl) return null;
  const trimmed = imageUrl.trim();
  if (!/^data:image\/svg\+xml/i.test(trimmed)) {
    return null;
  }
  const commaIdx = trimmed.indexOf(",");
  if (commaIdx < 0) return null;

  const header = trimmed.slice(0, commaIdx).toLowerCase();
  const payload = trimmed.slice(commaIdx + 1);
  let svgText: string | null = null;

  if (header.includes(";base64")) {
    svgText = decodeBase64Utf8(payload.replace(/\s+/g, ""));
  } else {
    try {
      svgText = decodeURIComponent(payload);
    } catch {
      svgText = payload;
    }
  }
  if (!svgText) return null;

  const svgTagMatch = svgText.match(/<svg\b[^>]*>/i);
  if (!svgTagMatch) return null;
  const tag = svgTagMatch[0];

  const vbMatch = tag.match(/\bviewBox\s*=\s*["']([^"']+)["']/i);
  if (!vbMatch) return null;

  const nums = vbMatch[1]
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (nums.length !== 4) return null;
  const vbW = nums[2];
  const vbH = nums[3];
  if (!Number.isFinite(vbW) || !Number.isFinite(vbH) || vbW <= 0 || vbH <= 0) {
    return null;
  }

  return { width: vbW, height: vbH };
}

/**
 * Renders a source image/canvas/bitmap into a B&W coloring-page `HTMLCanvasElement`,
 * with an in-memory LRU cache (32 entries) for instant 1-click Coloring Mode toggles
 * and print/PDF export.
 */
export function renderColoringCanvas(
  source: HTMLImageElement | HTMLCanvasElement | ImageBitmap,
  opts?: ColoringFilterOptions & { cacheKey?: string; sourceUrl?: string },
): HTMLCanvasElement {
  if (typeof document === "undefined") {
    throw new Error("renderColoringCanvas requires a DOM environment with document.createElement");
  }

  const maxDimension = Math.max(16, Math.round(opts?.maxDimension ?? DEFAULT_MAX_DIMENSION));
  const fullCacheKey = opts?.cacheKey
    ? serializeFilterKey(opts.cacheKey, opts, maxDimension)
    : undefined;

  const { width: rawSrcW, height: rawSrcH } = getSourceDimensions(source);
  const imgUrl =
    opts?.sourceUrl ??
    (typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement
      ? source.currentSrc || source.src
      : undefined);

  const svgViewBox = extractSvgViewBoxSize(imgUrl);
  const isSvg = Boolean(svgViewBox) || isSvgSourceUrl(imgUrl);

  // Guard against unloaded/broken images (0x0) BEFORE checking/writing cache so
  // canvasLruCache is never poisoned with a 1x1 blank canvas.
  if (
    typeof HTMLImageElement !== "undefined" &&
    source instanceof HTMLImageElement &&
    !source.complete &&
    rawSrcW <= 0 &&
    rawSrcH <= 0
  ) {
    throw new Error("renderColoringCanvas received an unloaded HTMLImageElement");
  }

  let effectiveW = rawSrcW;
  let effectiveH = rawSrcH;

  if (svgViewBox) {
    effectiveW = svgViewBox.width;
    effectiveH = svgViewBox.height;
  } else if (
    isSvg &&
    rawSrcW > 0 &&
    rawSrcH > 0 &&
    Math.max(rawSrcW, rawSrcH) <= 300
  ) {
    const upscaleTarget = Math.min(maxDimension, 1024);
    const upScale = upscaleTarget / Math.max(rawSrcW, rawSrcH);
    effectiveW = Math.round(rawSrcW * upScale);
    effectiveH = Math.round(rawSrcH * upScale);
  }

  if (
    !Number.isFinite(effectiveW) ||
    !Number.isFinite(effectiveH) ||
    effectiveW <= 0 ||
    effectiveH <= 0
  ) {
    throw new Error("renderColoringCanvas received a zero-sized image source");
  }

  if (fullCacheKey) {
    const cached = canvasLruCache.get(fullCacheKey);
    if (cached && cached.width > 0 && cached.height > 0) {
      return cached;
    }
  }

  const maxSide = Math.max(effectiveW, effectiveH);
  const scale = maxSide > maxDimension ? maxDimension / maxSide : 1;
  const targetW = Math.max(1, Math.round(effectiveW * scale));
  const targetH = Math.max(1, Math.round(effectiveH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Failed to acquire 2D canvas context for coloring filter");
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, targetW, targetH);

  const imageData = ctx.getImageData(0, 0, targetW, targetH);
  const filtered = applyColoringFilterToRgba(imageData.data, targetW, targetH, opts);
  imageData.data.set(filtered);
  ctx.putImageData(imageData, 0, 0);

  if (fullCacheKey) {
    canvasLruCache.set(fullCacheKey, canvas);
  }

  return canvas;
}

function loadImageForColoring(imageUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (isCrossOriginUrl(imageUrl)) {
      img.crossOrigin = "anonymous";
    }
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image for coloring filter: ${imageUrl}`));
    img.src = imageUrl;
  });
}

/**
 * Synchronous LRU lookup for an already-computed coloring-page data URL so UI
 * surfaces can render cached line art immediately with zero skeleton flash.
 */
export function getCachedColoringDataUrl(
  imageUrl: string | null | undefined,
  maxSide = DEFAULT_MAX_DIMENSION,
  opts?: ColoringFilterOptions,
): string | undefined {
  if (!imageUrl) return undefined;
  const resolvedMaxSide = Math.max(16, Math.round(opts?.maxDimension ?? maxSide));
  const cacheKey = serializeFilterKey(imageUrl, opts, resolvedMaxSide);
  return dataUrlLruCache.get(cacheKey);
}

/**
 * Loads an image URL and returns a PNG data URL of its B&W coloring-page line art,
 * backed by an in-memory LRU cache keyed by `imageUrl` so toggling Coloring Mode is instant.
 */
export function imageUrlToColoringDataUrl(
  imageUrl: string,
  maxSide = DEFAULT_MAX_DIMENSION,
  opts?: ColoringFilterOptions,
): Promise<string> {
  const resolvedMaxSide = Math.max(16, Math.round(opts?.maxDimension ?? maxSide));
  const cacheKey = serializeFilterKey(imageUrl, opts, resolvedMaxSide);

  const cached = dataUrlLruCache.get(cacheKey);
  if (cached !== undefined) {
    return Promise.resolve(cached);
  }

  const inflight = inflightDataUrls.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const task = loadImageForColoring(imageUrl)
    .then((img) => {
      const canvas = renderColoringCanvas(img, {
        ...opts,
        maxDimension: resolvedMaxSide,
        cacheKey: imageUrl,
        sourceUrl: imageUrl,
      });
      const dataUrl = canvas.toDataURL("image/png");
      dataUrlLruCache.set(cacheKey, dataUrl);
      return dataUrl;
    })
    .finally(() => {
      inflightDataUrls.delete(cacheKey);
    });

  inflightDataUrls.set(cacheKey, task);
  return task;
}

/**
 * Clears both the rendered coloring canvas and data URL LRU caches.
 */
export function clearColoringFilterCache(): void {
  canvasLruCache.clear();
  dataUrlLruCache.clear();
  inflightDataUrls.clear();
}
