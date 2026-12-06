import { snapdom } from "@zumer/snapdom";
import rough from "roughjs";
import { getComicFont, resolveComicFontStack } from "@/configs/fonts";
import { getComicTheme } from "@/configs/themes";
import { buildBubbleSvg, getDefaultBubbleStyle } from "@/geometry/bubbles";
import { resolveFrameTree } from "@/geometry/frameTree";
import { fitTextInBubble } from "@/geometry/textFit";
import { getPageFormat, PAGE_DPI } from "@/model/pageFormats";
import {
  imageUrlToColoringDataUrl,
  renderColoringCanvas,
} from "@/playback/coloringFilter";
import {
  formatBubblePlainFallback,
  rasterizeRichBubbleToImage,
  textContainsMathOrFim,
  textHasPartialFimBlanks,
} from "@/utils/bubbleMathFim";
import {
  DEFAULT_THUMB_MAX_DIM,
  getImageSourceDimensions,
  getOptimizedImageThumb,
} from "@/utils/imageCache";
import {
  buildInkStrokeSvgMarkup,
  drawInkStrokeOnCanvas,
} from "@/utils/inkBrushes";
import {
  buildPanelEffectSvgExport,
  buildPanelToneSvgExport,
  drawPanelEffectOnCanvas,
  drawPanelToneOnCanvas,
} from "@/utils/panelEffects";
import {
  buildExtendedStickerSvgMarkup,
  drawExtendedStickerOnCanvas,
  IMAGE_TEXT_PRESET_MAP,
  IMAGE_TEXT_PRESET_SPECS,
  isImageTextKind,
  MONOSPACE_TYPEWRITER_STACK,
  type ImageTextStickerKind,
} from "@/utils/stickerArtwork";
import type {
  FumettoDocument,
  ComicBubble,
  ComicPage,
  ComicPanel,
  ComicSticker,
  Point2D,
  Rect2D,
  ResolvedPanelGeometry,
} from "@/types/comic";

export interface ExportStyleOverrides {
  /** Force printable B&W XDoG coloring-book line art across all panels and bubbles. */
  coloringMode?: boolean;
  /** Hide dialogue bubbles and captions for silent / storytelling comics. */
  wordlessMode?: boolean;
  /** Empty non-SFX bubbles into ruled write-in boxes for student worksheets. */
  worksheetBlankBubbles?: boolean;
  /** Convenience inverse of `wordlessMode`: `false` hides bubbles/captions. */
  includeBubbles?: boolean;
  /** Include 3 mm print bleed margin + crop marks around the page trim box. */
  includeBleed?: boolean;
  /** Draw subtle LTR panel reading-order badges (#1, #2, ...) on panels. */
  showPanelOrder?: boolean;
  /** Render dashed teacher/student placeholder prompts on panels without images. Default: true. */
  showPlaceholders?: boolean;
  /** XDoG edge sensitivity in [0..1] when coloring mode is active. Default: 0.52. */
  coloringSensitivity?: number;
  /** Optional explicit page background override. */
  backgroundColor?: string;
}

export interface RenderPageToCanvasOptions extends ExportStyleOverrides {
  /** Output resolution multiplier (default 2, clamped 0.5..4, or 0.2..4 in thumbnail mode). Takes precedence over `dpi`. */
  scale?: number;
  /** Target print/screen DPI (e.g. 150 or 300). Converted to `scale = dpi / 96` when `scale` is omitted. */
  dpi?: number;
  /** Optional live DOM stage element for `@zumer/snapdom` capture when no overrides conflict. */
  stageElement?: Element | null;
  /** When true and `stageElement` is provided with no style overrides, prefer `@zumer/snapdom`. */
  preferSnapdom?: boolean;
  /** When true (or when `scale <= 0.45`), load automatically downsampled panel bitmaps via `getOptimizedImageThumb`. */
  preferThumbnails?: boolean;
  /** Optional maximum pixel dimension for automatically downsampled panel thumbnails. */
  thumbnailMaxDim?: number;
}

export interface ExportPagePngOptions extends RenderPageToCanvasOptions {
  /** Output raster MIME type. Default: `"image/png"`. */
  mimeType?: "image/png" | "image/webp" | "image/jpeg";
  /** Encoder quality in [0..1] for JPEG/WebP. Default: 0.92. */
  quality?: number;
}

export interface ExportPagePngResult {
  canvas: HTMLCanvasElement;
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  mimeType: string;
  /** Panel IDs whose external images were skipped because CORS blocked pixel access. */
  skippedImagePanelIds?: string[];
  /** Non-fatal export warnings (e.g. CORS-blocked external panel images). */
  warnings?: string[];
}

export interface ExportPageSvgOptions extends ExportStyleOverrides {
  /** Process panel images (e.g. XDoG coloring filter) into embedded PNG data URLs in browser. Default: true. */
  embedImages?: boolean;
  /** Prepend `<?xml version="1.0" encoding="UTF-8"?>` header. Default: true. */
  includeXmlDeclaration?: boolean;
}

export interface ExportPageSvgResult {
  svg: string;
  blob: Blob | null;
  dataUrl: string;
  width: number;
  height: number;
}

export interface EffectiveExportStyle {
  coloringMode: boolean;
  wordlessMode: boolean;
  worksheetBlankBubbles: boolean;
  includeBleed: boolean;
  bleedPx: number;
  borderStyle: FumettoDocument["styleOptions"]["borderStyle"];
  borderWidth: number;
  borderColor: string;
  roughSeed: number;
  pageBackground: string;
  panelBackground: string;
  captionFill: string;
  captionTextColor: string;
  themeId: FumettoDocument["themeId"];
  defaultFontFamily: string;
  defaultFontSize: number;
  coloringStyle: "coloring" | "comic-halftone";
  coloringSensitivity: number;
  showPanelOrder: boolean;
  showPlaceholders: boolean;
}

const PRINT_BLEED_MM = 3;
const DEFAULT_EXPORT_SCALE = 2;
const MIN_EXPORT_SCALE = 0.5;
const MIN_THUMB_EXPORT_SCALE = 0.2;
const THUMBNAIL_SCALE_THRESHOLD = 0.45;
const MAX_EXPORT_SCALE = 4;

const roughApi =
  (rough as unknown as { default?: typeof rough }).default ?? rough;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function stripIllegalXmlChars(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0xfffe ||
      code === 0xffff
    ) {
      continue;
    }
    out += text[i];
  }
  return out;
}

function escapeXml(text: string): string {
  return stripIllegalXmlChars(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function hashSeed(baseSeed: number, key: string): number {
  let h = (baseSeed ^ 2166136261) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 2147483647) || 1;
}

function polygonToSvgPath(points: readonly Point2D[]): string {
  if (points.length === 0) return "";
  const parts: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    parts.push(`${i === 0 ? "M" : "L"} ${roundCoord(p.x)} ${roundCoord(p.y)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

function tracePolygonOnCanvas(
  ctx: CanvasRenderingContext2D,
  points: readonly Point2D[],
): void {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.closePath();
}

function buildRoughPolygonStrokePaths(
  polygon: readonly Point2D[],
  seed: number,
  strokeColor: string,
  strokeWidth: number,
): string[] {
  if (polygon.length < 3) return [];
  const pathD = polygonToSvgPath(polygon);
  const generator = roughApi.generator();
  const drawable = generator.polygon(
    polygon.map((p) => [p.x, p.y] as [number, number]),
    {
      seed,
      roughness: 1.35,
      bowing: 1.05,
      stroke: strokeColor,
      strokeWidth,
    },
  );
  const infos = generator.toPaths(drawable);
  const paths = infos
    .filter((info) => info.d && info.stroke && info.stroke !== "none")
    .map((info) => info.d);
  return paths.length > 0 ? paths : [pathD];
}

function shouldUseThumbnailImages(opts?: RenderPageToCanvasOptions): boolean {
  if (opts?.preferThumbnails) return true;
  if (typeof opts?.scale === "number" && Number.isFinite(opts.scale)) {
    return opts.scale <= THUMBNAIL_SCALE_THRESHOLD;
  }
  return false;
}

function resolveExportScale(opts?: RenderPageToCanvasOptions): number {
  const minScale = shouldUseThumbnailImages(opts)
    ? MIN_THUMB_EXPORT_SCALE
    : MIN_EXPORT_SCALE;
  if (typeof opts?.scale === "number" && Number.isFinite(opts.scale)) {
    return clamp(opts.scale, minScale, MAX_EXPORT_SCALE);
  }
  if (typeof opts?.dpi === "number" && Number.isFinite(opts.dpi) && opts.dpi > 0) {
    return clamp(opts.dpi / PAGE_DPI, minScale, MAX_EXPORT_SCALE);
  }
  return DEFAULT_EXPORT_SCALE;
}

export function resolveEffectiveExportStyle(
  page: ComicPage,
  doc: FumettoDocument,
  opts?: ExportStyleOverrides,
): EffectiveExportStyle {
  const theme = getComicTheme(doc.themeId);
  const format = getPageFormat(doc.format);
  const coloringMode =
    opts?.coloringMode ??
    (Boolean(doc.styleOptions.coloringMode) || Boolean(theme.forceColoringMode));
  const worksheetBlankBubbles =
    opts?.worksheetBlankBubbles ?? Boolean(doc.styleOptions.worksheetBlankBubbles);
  const wordlessMode =
    opts?.wordlessMode !== undefined
      ? opts.wordlessMode
      : opts?.includeBubbles === false
        ? true
        : opts?.includeBubbles === true
          ? false
          : opts?.worksheetBlankBubbles === true
            ? false
            : Boolean(doc.styleOptions.wordlessMode);
  const includeBleed = Boolean(opts?.includeBleed);
  const bleedPx = includeBleed
    ? roundCoord((PRINT_BLEED_MM / format.printWidthMm) * format.width)
    : 0;

  return {
    coloringMode,
    wordlessMode,
    worksheetBlankBubbles,
    includeBleed,
    bleedPx,
    borderStyle: doc.styleOptions.borderStyle,
    borderWidth: Math.max(0, doc.styleOptions.borderWidth),
    borderColor: coloringMode
      ? "#000000"
      : doc.styleOptions.borderColor || theme.borderColor,
    roughSeed: doc.styleOptions.roughSeed || 1,
    pageBackground: coloringMode
      ? "#ffffff"
      : opts?.backgroundColor ?? (page.backgroundColor || theme.pageBg),
    panelBackground: coloringMode ? "#ffffff" : theme.panelBg,
    captionFill: coloringMode ? "#ffffff" : theme.captionFill,
    captionTextColor: coloringMode ? "#000000" : theme.captionTextColor,
    themeId: coloringMode ? "coloring-book" : doc.themeId,
    defaultFontFamily: doc.styleOptions.defaultFontFamily || theme.defaultFontFamily,
    defaultFontSize: doc.styleOptions.defaultFontSize || theme.defaultFontSize,
    coloringStyle:
      doc.styleOptions.coloringStyle === "comic-halftone"
        ? "comic-halftone"
        : "coloring",
    coloringSensitivity: clamp(opts?.coloringSensitivity ?? 0.52, 0, 1),
    showPanelOrder: Boolean(opts?.showPanelOrder),
    showPlaceholders: opts?.showPlaceholders !== false,
  };
}

function hasLiveStageOverrideMismatch(
  doc: FumettoDocument,
  opts?: RenderPageToCanvasOptions,
): boolean {
  if (!opts) return false;
  if (opts.includeBleed || opts.showPanelOrder) return true;
  const theme = getComicTheme(doc.themeId);
  const docColoring =
    Boolean(doc.styleOptions.coloringMode) || Boolean(theme.forceColoringMode);
  if (opts.coloringMode !== undefined && opts.coloringMode !== docColoring) {
    return true;
  }
  const effectiveWordless =
    opts.wordlessMode !== undefined
      ? opts.wordlessMode
      : opts.includeBubbles !== undefined
        ? !opts.includeBubbles
        : opts.worksheetBlankBubbles === true
          ? false
          : undefined;
  if (
    effectiveWordless !== undefined &&
    effectiveWordless !== Boolean(doc.styleOptions.wordlessMode)
  ) {
    return true;
  }
  if (
    opts.worksheetBlankBubbles !== undefined &&
    opts.worksheetBlankBubbles !== Boolean(doc.styleOptions.worksheetBlankBubbles)
  ) {
    return true;
  }
  return false;
}

const DIACRITICS_FONT_SAMPLE =
  "ABCČDĎEFGHIJKLMNŇOPQRŘSŠTŤUVWXYZŽabcčdďefghijklmnňopqrřsštťuvwxyzžÁÉÍÓÚŮÝáéíóúůýÄÔĹĽŔäôĺľŕĄĆĘŁŃÓŚŹŻąćęłńóśźż0123456789?!";

export interface ComicFontLoadSpec {
  family: string;
  weight?: number;
  text?: string;
}

/**
 * Explicitly triggers loading of `@fontsource` comic faces AND their `latin-ext`
 * subsets (Czech / Slovak / Polish diacritics) before offscreen Canvas or DOM capture.
 */
export async function ensureComicFontsLoaded(
  specs?: readonly ComicFontLoadSpec[],
): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document) || !document.fonts) {
    return;
  }

  const fontSet = document.fonts;
  const loadCalls: Array<Promise<unknown>> = [];

  if (typeof fontSet.load === "function" && specs && specs.length > 0) {
    const grouped = new Map<string, { family: string; weight: number; text: string }>();
    for (const spec of specs) {
      const trimmed = spec.family.trim();
      if (!trimmed) continue;
      const matched = getComicFont(trimmed);
      const primaryFamily = matched?.family ?? trimmed;
      const weight = spec.weight ?? 400;
      const key = `${primaryFamily.toLowerCase()}::${weight}`;
      const existing = grouped.get(key);
      const extraText = spec.text?.trim() ?? "";
      if (existing) {
        if (extraText) {
          existing.text = `${existing.text} ${extraText}`;
        }
      } else {
        grouped.set(key, {
          family: primaryFamily,
          weight,
          text: extraText
            ? `${extraText} ${DIACRITICS_FONT_SAMPLE}`
            : DIACRITICS_FONT_SAMPLE,
        });
      }
    }

    for (const entry of grouped.values()) {
      const stack = resolveComicFontStack(entry.family);
      try {
        loadCalls.push(
          Promise.resolve(fontSet.load(`${entry.weight} 16px ${stack}`, entry.text)).catch(
            () => undefined,
          ),
        );
      } catch {
        // Ignore environments where FontFaceSet.load throws synchronously.
      }
    }
  }

  if (loadCalls.length > 0) {
    await Promise.allSettled(loadCalls);
  }

  try {
    await fontSet.ready;
  } catch {
    // Proceed even if FontFaceSet fails in constrained environments.
  }
}

function resolveBubbleFontFamily(
  bubble: ComicBubble,
  defaults: ReturnType<typeof getDefaultBubbleStyle>,
  style: EffectiveExportStyle,
): string {
  return (
    bubble.fontFamily ||
    (bubble.variant === "sfx" ||
    bubble.variant === "shout" ||
    bubble.variant === "burst"
      ? defaults.fontFamily
      : style.defaultFontFamily || defaults.fontFamily)
  );
}

function resolveBubbleFontSize(
  bubble: ComicBubble,
  defaults: ReturnType<typeof getDefaultBubbleStyle>,
  style: EffectiveExportStyle,
): number {
  return (
    bubble.fontSize ??
    (bubble.variant === "sfx"
      ? defaults.fontSize
      : style.defaultFontSize || defaults.fontSize)
  );
}

function collectPageFontSpecs(
  page: ComicPage,
  style: EffectiveExportStyle,
): ComicFontLoadSpec[] {
  const specs: ComicFontLoadSpec[] = [
    { family: style.defaultFontFamily, weight: 400 },
    { family: style.defaultFontFamily, weight: 700 },
    { family: "Nunito Variable", weight: 500 },
    { family: "Nunito Variable", weight: 700 },
  ];

  for (const panel of Object.values(page.panels)) {
    if (panel.caption?.trim()) {
      specs.push({ family: "Nunito Variable", weight: 700, text: panel.caption });
    }
    if (panel.placeholderPrompt?.trim()) {
      specs.push({ family: "Nunito Variable", weight: 500, text: panel.placeholderPrompt });
    }
  }

  for (const bubble of page.bubbles) {
    const defaults = getDefaultBubbleStyle(bubble.variant, style.themeId);
    specs.push({
      family: resolveBubbleFontFamily(bubble, defaults, style),
      weight: bubble.fontWeight ?? defaults.fontWeight,
      text: bubble.text,
    });
  }

  for (const sticker of page.stickers) {
    const canonical = resolveCanonicalStickerKind(sticker.kind);
    if (isImageTextKind(canonical)) {
      const preset = IMAGE_TEXT_PRESET_MAP[canonical];
      if (preset.fontFamily !== MONOSPACE_TYPEWRITER_STACK) {
        specs.push({
          family: preset.fontFamily,
          weight: preset.fontWeight,
          text: sticker.label || preset.samples.en,
        });
      }
    } else if (sticker.label?.trim()) {
      specs.push({ family: "Nunito Variable", weight: 700, text: sticker.label });
    }
  }

  return specs;
}

function decodeBase64Utf8(base64: string): string {
  const binary = atob(base64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let binary = "";
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
    chunks.push(binary);
  }
  return btoa(chunks.join(""));
}

function normalizeSvgMarkupDimensions(svgText: string, minLongEdge: number): string {
  const svgTagMatch = svgText.match(/<svg\b[^>]*>/i);
  if (!svgTagMatch || svgTagMatch.index === undefined) return svgText;
  const openTag = svgTagMatch[0];

  const viewBoxMatch = openTag.match(
    /\bviewBox\s*=\s*["']\s*([+-]?[\d.]+)[,\s]+([+-]?[\d.]+)[,\s]+([+-]?[\d.]+)[,\s]+([+-]?[\d.]+)\s*["']/i,
  );
  if (!viewBoxMatch) return svgText;

  const vbW = Number.parseFloat(viewBoxMatch[3]);
  const vbH = Number.parseFloat(viewBoxMatch[4]);
  if (!Number.isFinite(vbW) || !Number.isFinite(vbH) || vbW <= 0 || vbH <= 0) {
    return svgText;
  }

  const targetLongEdge = clamp(Math.round(minLongEdge), 300, 2400);
  const scaleFactor = Math.max(1, targetLongEdge / Math.max(vbW, vbH));
  const targetW = Math.max(1, Math.round(vbW * scaleFactor));
  const targetH = Math.max(1, Math.round(vbH * scaleFactor));

  let nextOpenTag = openTag
    .replace(/\s+width\s*=\s*["'][^"']*["']/gi, "")
    .replace(/\s+height\s*=\s*["'][^"']*["']/gi, "");
  nextOpenTag = nextOpenTag.replace(
    /\/?>$/,
    (ending) => ` width="${targetW}" height="${targetH}"${ending}`,
  );

  return (
    svgText.slice(0, svgTagMatch.index) +
    nextOpenTag +
    svgText.slice(svgTagMatch.index + openTag.length)
  );
}

/**
 * Rewrites `data:image/svg+xml` root `width`/`height` attributes (e.g. `100%`) to explicit
 * high-DPI pixel dimensions derived from `viewBox` so offscreen rasterization never clamps
 * SVG artwork to Chromium's 300×150 default replaced-element box.
 */
export function normalizeSvgDataUriForRaster(
  dataUri: string,
  minLongEdge = 1200,
): string {
  if (!dataUri.startsWith("data:image/svg+xml")) {
    return dataUri;
  }
  const commaIdx = dataUri.indexOf(",");
  if (commaIdx < 0) return dataUri;
  const meta = dataUri.slice(0, commaIdx).toLowerCase();
  const payload = dataUri.slice(commaIdx + 1);
  let svgText: string;
  try {
    svgText = meta.includes(";base64")
      ? decodeBase64Utf8(payload)
      : decodeURIComponent(payload);
  } catch {
    return dataUri;
  }

  const updatedSvg = normalizeSvgMarkupDimensions(svgText, minLongEdge);
  if (updatedSvg === svgText) return dataUri;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(updatedSvg)}`;
}

export interface LoadedCorsSafeImage {
  source: HTMLImageElement | HTMLCanvasElement | ImageBitmap | null;
  naturalWidth: number;
  naturalHeight: number;
  corsBlocked: boolean;
  cleanup: () => void;
}

const NOOP_CLEANUP = (): void => {};

function loadImageElement(
  src: string,
  withAnonymousCors: boolean,
): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof Image === "undefined") {
      reject(new Error("Image constructor unavailable"));
      return;
    }
    const img = new Image();
    if (withAnonymousCors && !src.startsWith("data:") && !src.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

/**
 * Loads an image in a guaranteed CORS-clean manner that can NEVER taint an export canvas.
 * - For `data:` / `blob:` URLs: loads directly (normalizing SVG data URIs to high-DPI dimensions).
 * - For external URLs: fetches via `fetch(url, { mode: "cors", cache: "no-store" })` to bypass
 *   cache-poisoned non-CORS responses (e.g. S3/Supabase missing `Vary: Origin`), converts to an
 *   object URL or `ImageBitmap`, and falls back ONLY to strict `crossOrigin = "anonymous"`.
 * - NEVER falls back to non-CORS `<img>` loading; returns `{ source: null, corsBlocked: true }`
 *   so callers can skip or draw a placeholder instead of crashing with `SecurityError`.
 */
export async function loadCorsSafeImage(
  src: string,
  minSvgLongEdge = 1200,
): Promise<LoadedCorsSafeImage> {
  if (!src) {
    return {
      source: null,
      naturalWidth: 0,
      naturalHeight: 0,
      corsBlocked: false,
      cleanup: NOOP_CLEANUP,
    };
  }

  if (src.startsWith("data:") || src.startsWith("blob:")) {
    const effectiveSrc = src.startsWith("data:image/svg+xml")
      ? normalizeSvgDataUriForRaster(src, minSvgLongEdge)
      : src;
    try {
      const img = await loadImageElement(effectiveSrc, false);
      return {
        source: img,
        naturalWidth: img.naturalWidth || img.width,
        naturalHeight: img.naturalHeight || img.height,
        corsBlocked: false,
        cleanup: NOOP_CLEANUP,
      };
    } catch {
      return {
        source: null,
        naturalWidth: 0,
        naturalHeight: 0,
        corsBlocked: false,
        cleanup: NOOP_CLEANUP,
      };
    }
  }

  // Primary external path: cache-busting CORS fetch → object URL / ImageBitmap
  if (typeof fetch === "function") {
    try {
      const response = await fetch(src, {
        mode: "cors",
        cache: "no-store",
      });
      if (response.ok) {
        let blob = await response.blob();
        if (blob && blob.size > 0) {
          if (blob.type.toLowerCase().includes("svg") && typeof blob.text === "function") {
            try {
              const svgText = await blob.text();
              const normalized = normalizeSvgMarkupDimensions(svgText, minSvgLongEdge);
              if (normalized !== svgText) {
                blob = new Blob([normalized], { type: "image/svg+xml;charset=utf-8" });
              }
            } catch {
              // Keep original SVG blob
            }
          }

          if (
            typeof URL !== "undefined" &&
            typeof URL.createObjectURL === "function" &&
            typeof Image !== "undefined"
          ) {
            const objectUrl = URL.createObjectURL(blob);
            try {
              const img = await loadImageElement(objectUrl, false);
              return {
                source: img,
                naturalWidth: img.naturalWidth || img.width,
                naturalHeight: img.naturalHeight || img.height,
                corsBlocked: false,
                cleanup: () => {
                  try {
                    URL.revokeObjectURL(objectUrl);
                  } catch {
                    // Ignore revoke errors
                  }
                },
              };
            } catch {
              try {
                URL.revokeObjectURL(objectUrl);
              } catch {
                // Ignore revoke errors
              }
            }
          }

          if (typeof createImageBitmap === "function") {
            const bitmap = await createImageBitmap(blob);
            return {
              source: bitmap,
              naturalWidth: bitmap.width,
              naturalHeight: bitmap.height,
              corsBlocked: false,
              cleanup: () => {
                if (typeof bitmap.close === "function") {
                  bitmap.close();
                }
              },
            };
          }
        }
      }
    } catch {
      // Fall through to strict anonymous-CORS image attempt below.
    }
  }

  // Secondary fallback: strict anonymous CORS image load (NEVER non-CORS!)
  try {
    const img = await loadImageElement(src, true);
    return {
      source: img,
      naturalWidth: img.naturalWidth || img.width,
      naturalHeight: img.naturalHeight || img.height,
      corsBlocked: false,
      cleanup: NOOP_CLEANUP,
    };
  } catch {
    return {
      source: null,
      naturalWidth: 0,
      naturalHeight: 0,
      corsBlocked: true,
      cleanup: NOOP_CLEANUP,
    };
  }
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  if (typeof FileReader !== "undefined") {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          resolve(reader.result);
        } else {
          reject(new Error("FileReader returned non-string result"));
        }
      };
      reader.onerror = () =>
        reject(reader.error ?? new Error("Failed to read blob as data URL"));
      reader.readAsDataURL(blob);
    });
  }
  const buffer = await blob.arrayBuffer();
  const mime = blob.type || "application/octet-stream";
  return `data:${mime};base64,${uint8ArrayToBase64(new Uint8Array(buffer))}`;
}

async function embedBlobUrlToDataUrl(url: string): Promise<string> {
  if (!url.startsWith("blob:") || typeof fetch !== "function") {
    return url;
  }
  try {
    const response = await fetch(url);
    if (!response.ok) return url;
    const blob = await response.blob();
    if (!blob || blob.size === 0) return url;
    return await blobToDataUrl(blob);
  } catch {
    return url;
  }
}

interface CanvasExportMetadata {
  skippedImagePanelIds: string[];
  warnings: string[];
}

const canvasExportMetaMap = new WeakMap<HTMLCanvasElement, CanvasExportMetadata>();

export function getCanvasExportMetadata(
  canvas: HTMLCanvasElement,
): CanvasExportMetadata | undefined {
  return canvasExportMetaMap.get(canvas);
}

function computeCoverImageRect(
  bounds: Rect2D,
  naturalWidth: number,
  naturalHeight: number,
): { drawW: number; drawH: number } {
  const safeNatW = Math.max(1, naturalWidth);
  const safeNatH = Math.max(1, naturalHeight);
  const coverScale = Math.max(bounds.width / safeNatW, bounds.height / safeNatH);
  return {
    drawW: safeNatW * coverScale,
    drawH: safeNatH * coverScale,
  };
}

function parseDashArray(dasharray?: string): number[] {
  if (!dasharray) return [];
  return dasharray
    .split(/[\s,]+/)
    .map((part) => Number.parseFloat(part))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function computeCaptionRect(bounds: Rect2D, position: "top" | "bottom"): Rect2D {
  const inset = Math.min(8, bounds.width * 0.05);
  const width = Math.max(40, bounds.width - inset * 2);
  const height = clamp(Math.round(bounds.height * 0.16), 28, 48);
  const x = bounds.x + inset;
  const y =
    position === "bottom"
      ? bounds.y + bounds.height - height - inset
      : bounds.y + inset;
  return { x, y, width, height };
}

function drawCaptionOnCanvas(
  ctx: CanvasRenderingContext2D,
  panel: ComicPanel,
  bounds: Rect2D,
  style: EffectiveExportStyle,
): void {
  const text = panel.caption?.trim();
  if (!text) return;

  const pos = panel.captionPosition ?? "top";
  const rect = computeCaptionRect(bounds, pos);
  const fontFamily = "Nunito Variable";
  const fitted = fitTextInBubble(text, rect, {
    fontFamily,
    fontWeight: 700,
    preferredFontSize: 13,
    minFontSize: 9,
    maxFontSize: 14,
    paddingX: 8,
    paddingY: 4,
  });

  ctx.save();
  ctx.fillStyle = style.captionFill;
  ctx.strokeStyle = style.borderColor;
  ctx.lineWidth = Math.max(1.5, Math.min(2.2, style.borderWidth || 2));
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.fill();
  ctx.stroke();

  const stack = resolveComicFontStack(fontFamily);
  ctx.font = `700 ${fitted.fontSize}px ${stack}`;
  ctx.fillStyle = style.captionTextColor;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";

  const totalH = fitted.lines.length * fitted.lineHeight;
  const startY = rect.y + (rect.height - totalH) / 2 + fitted.lineHeight / 2;
  for (let i = 0; i < fitted.lines.length; i++) {
    ctx.fillText(fitted.lines[i], rect.x + 8, startY + i * fitted.lineHeight);
  }
  ctx.restore();
}

function drawPanelMediaSkeletonOnCanvas(
  ctx: CanvasRenderingContext2D,
  panel: ComicPanel,
  bounds: Rect2D,
): void {
  const status = panel.mediaState?.status;
  if (!status) return;
  const isError = status === "error";

  ctx.save();
  ctx.fillStyle = isError
    ? "rgba(225, 29, 72, 0.08)"
    : "rgba(30, 41, 59, 0.09)";
  ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);

  if (isError) {
    ctx.strokeStyle = "rgba(225, 29, 72, 0.24)";
    ctx.lineWidth = 1;
    ctx.strokeRect(
      bounds.x + 0.5,
      bounds.y + 0.5,
      Math.max(0, bounds.width - 1),
      Math.max(0, bounds.height - 1),
    );
  }
  ctx.restore();
}

function drawPlaceholderOnCanvas(
  ctx: CanvasRenderingContext2D,
  panel: ComicPanel,
  bounds: Rect2D,
  style: EffectiveExportStyle,
): void {
  const prompt = panel.placeholderPrompt?.trim();
  if (!prompt) return;

  const pad = Math.min(18, bounds.width * 0.08, bounds.height * 0.08);
  const inner: Rect2D = {
    x: bounds.x + pad,
    y: bounds.y + pad,
    width: Math.max(24, bounds.width - pad * 2),
    height: Math.max(24, bounds.height - pad * 2),
  };

  ctx.save();
  ctx.strokeStyle = style.coloringMode ? "#52525b" : "#a1a1aa";
  ctx.lineWidth = 1.25;
  ctx.setLineDash([6, 5]);
  ctx.strokeRect(inner.x, inner.y, inner.width, inner.height);
  ctx.setLineDash([]);

  const fitted = fitTextInBubble(prompt, inner, {
    fontFamily: "Nunito Variable",
    fontWeight: 500,
    preferredFontSize: 13,
    minFontSize: 9,
    maxFontSize: 14,
    paddingX: 10,
    paddingY: 10,
  });

  ctx.font = `500 ${fitted.fontSize}px ${resolveComicFontStack("Nunito Variable")}`;
  ctx.fillStyle = style.coloringMode ? "#3f3f46" : "#71717a";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const totalH = fitted.lines.length * fitted.lineHeight;
  const startY = inner.y + (inner.height - totalH) / 2 + fitted.lineHeight / 2;
  const cx = inner.x + inner.width / 2;
  for (let i = 0; i < fitted.lines.length; i++) {
    ctx.fillText(fitted.lines[i], cx, startY + i * fitted.lineHeight);
  }
  ctx.restore();
}

function drawPanelOrderBadgeOnCanvas(
  ctx: CanvasRenderingContext2D,
  geom: ResolvedPanelGeometry,
): void {
  const x = geom.bounds.x + 8;
  const y = geom.bounds.y + 8;
  const size = 24;

  ctx.save();
  ctx.fillStyle = "#18181b";
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#ffffff";
  ctx.font = `700 12px ${resolveComicFontStack("Nunito Variable")}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(geom.readingOrder + 1), x + size / 2, y + size / 2 + 0.5);
  ctx.restore();
}

type StickerPrimitive =
  | {
      type: "path";
      d: string;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      lineCap?: CanvasLineCap;
      lineJoin?: CanvasLineJoin;
      opacity?: number;
    }
  | {
      type: "circle";
      cx: number;
      cy: number;
      r: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      opacity?: number;
    }
  | {
      type: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      rx?: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      opacity?: number;
    }
  | {
      type: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      stroke: string;
      strokeWidth: number;
      lineCap?: CanvasLineCap;
    };

type CanonicalStickerKind =
  | "arrow-right"
  | "arrow-left"
  | "arrow-up"
  | "arrow-down"
  | "arrow-curved"
  | "lightbulb"
  | "checkmark"
  | "question"
  | "star"
  | "exclamation"
  | "microscope"
  | "burst"
  | "heart"
  | "shape-rect"
  | "shape-circle"
  | "shape-arrow"
  | "shape-curved-arrow"
  | "shape-highlight"
  | "shape-ring"
  | "shape-line"
  | ImageTextStickerKind
  | "custom";

const STICKER_ALIAS_MAP: Readonly<Record<string, CanonicalStickerKind>> = {
  "arrow-right": "arrow-right",
  arrow: "arrow-right",
  "arrow-east": "arrow-right",
  "arrow-left": "arrow-left",
  "arrow-west": "arrow-left",
  "arrow-up": "arrow-up",
  "arrow-north": "arrow-up",
  "arrow-down": "arrow-down",
  "arrow-south": "arrow-down",
  "arrow-curved": "arrow-curved",
  "curved-arrow": "arrow-curved",
  "turn-arrow": "arrow-curved",
  lightbulb: "lightbulb",
  bulb: "lightbulb",
  idea: "lightbulb",
  checkmark: "checkmark",
  check: "checkmark",
  correct: "checkmark",
  ok: "checkmark",
  question: "question",
  "question-mark": "question",
  why: "question",
  star: "star",
  reward: "star",
  spark: "star",
  exclamation: "exclamation",
  bang: "exclamation",
  alert: "exclamation",
  warning: "exclamation",
  microscope: "microscope",
  science: "microscope",
  lab: "microscope",
  burst: "burst",
  "action-burst": "burst",
  "speech-burst": "burst",
  badge: "burst",
  heart: "heart",
  "shape-rect": "shape-rect",
  rect: "shape-rect",
  rectangle: "shape-rect",
  box: "shape-rect",
  frame: "shape-rect",
  "shape-circle": "shape-circle",
  circle: "shape-circle",
  oval: "shape-circle",
  ellipse: "shape-circle",
  "shape-arrow": "shape-arrow",
  "pointer-arrow": "shape-arrow",
  "vector-arrow": "shape-arrow",
  "shape-curved-arrow": "shape-curved-arrow",
  "curved-pointer": "shape-curved-arrow",
  "sweep-arrow": "shape-curved-arrow",
  "shape-highlight": "shape-highlight",
  highlight: "shape-highlight",
  "highlighter-band": "shape-highlight",
  "marker-band": "shape-highlight",
  "shape-ring": "shape-ring",
  ring: "shape-ring",
  spotlight: "shape-ring",
  "focus-ring": "shape-ring",
  "circle-outline": "shape-ring",
  "shape-line": "shape-line",
  line: "shape-line",
  divider: "shape-line",
  rule: "shape-line",
  ...(Object.fromEntries(
    IMAGE_TEXT_PRESET_SPECS.flatMap((spec) => [
      [spec.kind, spec.kind] as const,
      ...spec.aliases.map((alias) => [alias, spec.kind] as const),
    ]),
  ) as Record<string, CanonicalStickerKind>),
};

const STICKER_DEFAULT_COLORS: Readonly<Record<CanonicalStickerKind, string>> = {
  "arrow-right": "#2563eb",
  "arrow-left": "#2563eb",
  "arrow-up": "#2563eb",
  "arrow-down": "#2563eb",
  "arrow-curved": "#0284c7",
  lightbulb: "#facc15",
  checkmark: "#16a34a",
  question: "#7c3aed",
  star: "#f59e0b",
  exclamation: "#dc2626",
  microscope: "#0d9488",
  burst: "#ef4444",
  heart: "#ef4444",
  "shape-rect": "#2563eb",
  "shape-circle": "#0284c7",
  "shape-arrow": "#dc2626",
  "shape-curved-arrow": "#7c3aed",
  "shape-highlight": "#fde047",
  "shape-ring": "#dc2626",
  "shape-line": "#18181b",
  ...(Object.fromEntries(
    IMAGE_TEXT_PRESET_SPECS.map((spec) => [spec.kind, spec.defaultColor]),
  ) as Record<ImageTextStickerKind, string>),
  custom: "#facc15",
};

function resolveCanonicalStickerKind(kind: string): CanonicalStickerKind {
  return STICKER_ALIAS_MAP[kind.trim().toLowerCase()] ?? "custom";
}

function buildStickerPrimitives(
  kind: CanonicalStickerKind,
  fill: string,
  ink: string,
  coloringMode: boolean,
): StickerPrimitive[] {
  const lightMetal = coloringMode ? "#ffffff" : "#e4e4e7";
  const darkMetal = coloringMode ? "#ffffff" : "#a1a1aa";
  const accentYellow = coloringMode ? "#ffffff" : "#fef08a";

  switch (kind) {
    case "arrow-right":
      return [
        {
          type: "path",
          d: "M8 22 H34 V12 L56 32 L34 52 V42 H8 Z",
          fill,
          stroke: ink,
          strokeWidth: 3,
          lineJoin: "round",
          lineCap: "round",
        },
      ];
    case "arrow-left":
      return [
        {
          type: "path",
          d: "M56 22 H30 V12 L8 32 L30 52 V42 H56 Z",
          fill,
          stroke: ink,
          strokeWidth: 3,
          lineJoin: "round",
          lineCap: "round",
        },
      ];
    case "arrow-up":
      return [
        {
          type: "path",
          d: "M22 56 V30 H12 L32 8 L52 30 H42 V56 Z",
          fill,
          stroke: ink,
          strokeWidth: 3,
          lineJoin: "round",
          lineCap: "round",
        },
      ];
    case "arrow-down":
      return [
        {
          type: "path",
          d: "M22 8 V34 H12 L32 56 L52 34 H42 V8 Z",
          fill,
          stroke: ink,
          strokeWidth: 3,
          lineJoin: "round",
          lineCap: "round",
        },
      ];
    case "arrow-curved":
      return [
        {
          type: "path",
          d: "M12 48 C12 24, 24 16, 40 16 V8 L56 22 L40 36 V28 C29 28, 24 33, 24 48 Z",
          fill,
          stroke: ink,
          strokeWidth: 3,
          lineJoin: "round",
          lineCap: "round",
        },
      ];
    case "lightbulb":
      return [
        { type: "line", x1: 32, y1: 4, x2: 32, y2: 9, stroke: ink, strokeWidth: 2.5, lineCap: "round" },
        { type: "line", x1: 12, y1: 12, x2: 16, y2: 16, stroke: ink, strokeWidth: 2.5, lineCap: "round" },
        { type: "line", x1: 52, y1: 12, x2: 48, y2: 16, stroke: ink, strokeWidth: 2.5, lineCap: "round" },
        { type: "line", x1: 7, y1: 28, x2: 12, y2: 28, stroke: ink, strokeWidth: 2.5, lineCap: "round" },
        { type: "line", x1: 57, y1: 28, x2: 52, y2: 28, stroke: ink, strokeWidth: 2.5, lineCap: "round" },
        {
          type: "path",
          d: "M32 13 C22 13, 16 20, 16 29 C16 35, 20 39, 23 43 L24 47 H40 L41 43 C44 39, 48 35, 48 29 C48 20, 42 13, 32 13 Z",
          fill,
          stroke: ink,
          strokeWidth: 3,
          lineJoin: "round",
        },
        {
          type: "path",
          d: "M27 32 Q32 25 37 32 M32 32 V43",
          fill: "none",
          stroke: ink,
          strokeWidth: 2.2,
          lineCap: "round",
        },
        {
          type: "rect",
          x: 24,
          y: 47,
          width: 16,
          height: 6,
          rx: 2,
          fill: lightMetal,
          stroke: ink,
          strokeWidth: 2.6,
        },
        {
          type: "path",
          d: "M26 53 H38 L36 58 H28 Z",
          fill: darkMetal,
          stroke: ink,
          strokeWidth: 2.4,
          lineJoin: "round",
        },
      ];
    case "checkmark":
      return [
        {
          type: "circle",
          cx: 32,
          cy: 32,
          r: 25,
          fill,
          stroke: ink,
          strokeWidth: 3,
        },
        {
          type: "path",
          d: "M20 33 L28 41 L45 23",
          fill: "none",
          stroke: coloringMode ? ink : "#ffffff",
          strokeWidth: 5.5,
          lineCap: "round",
          lineJoin: "round",
        },
      ];
    case "question":
      return [
        {
          type: "path",
          d: "M20 22 C20 13, 26 9, 33 9 C41 9, 46 14, 46 21 C46 28, 39 30, 36 34 C34.5 36, 34 38, 34 41 H27 C27 35, 29 31, 33 28 C36 26, 38 24, 38 21 C38 17.5, 35.5 16, 32.5 16 C29 16, 27 18.5, 27 22 Z",
          fill,
          stroke: ink,
          strokeWidth: 3,
          lineJoin: "round",
        },
        {
          type: "circle",
          cx: 30.5,
          cy: 52,
          r: 4.5,
          fill,
          stroke: ink,
          strokeWidth: 3,
        },
      ];
    case "star":
      return [
        {
          type: "path",
          d: "M32 6 L39.6 21.8 L57 24.2 L44.3 36.2 L47.4 53.5 L32 45.2 L16.6 53.5 L19.7 36.2 L7 24.2 L24.4 21.8 Z",
          fill,
          stroke: ink,
          strokeWidth: 3,
          lineJoin: "round",
        },
        ...(coloringMode
          ? []
          : [
              {
                type: "circle" as const,
                cx: 27,
                cy: 24,
                r: 3,
                fill: "#ffffff",
                opacity: 0.55,
              },
            ]),
      ];
    case "exclamation":
      return [
        {
          type: "path",
          d: "M25 10 H39 L36 39 H28 Z",
          fill,
          stroke: ink,
          strokeWidth: 3,
          lineJoin: "round",
        },
        {
          type: "circle",
          cx: 32,
          cy: 51,
          r: 5.2,
          fill,
          stroke: ink,
          strokeWidth: 3,
        },
      ];
    case "microscope":
      return [
        {
          type: "path",
          d: "M14 54 H50 C52 54 53 56 51 58 H13 C11 56 12 54 14 54 Z",
          fill,
          stroke: ink,
          strokeWidth: 2.8,
          lineJoin: "round",
        },
        {
          type: "path",
          d: "M36 24 C47 26, 48 45, 34 54 H42 C53 45, 52 21, 36 18 Z",
          fill,
          stroke: ink,
          strokeWidth: 2.8,
          lineJoin: "round",
        },
        {
          type: "rect",
          x: 16,
          y: 40,
          width: 22,
          height: 4.5,
          rx: 2,
          fill: lightMetal,
          stroke: ink,
          strokeWidth: 2.5,
        },
        {
          type: "path",
          d: "M29 10 L37 13 L31 33 L23 30 Z",
          fill: "#ffffff",
          stroke: ink,
          strokeWidth: 2.8,
          lineJoin: "round",
        },
        {
          type: "path",
          d: "M29 6 L39 9.5 L37.5 14 L27.5 10.5 Z",
          fill,
          stroke: ink,
          strokeWidth: 2.6,
          lineJoin: "round",
        },
        {
          type: "rect",
          x: 23,
          y: 31,
          width: 7,
          height: 5,
          rx: 1.5,
          fill: darkMetal,
          stroke: ink,
          strokeWidth: 2.4,
        },
        {
          type: "circle",
          cx: 44,
          cy: 33,
          r: 3.8,
          fill: accentYellow,
          stroke: ink,
          strokeWidth: 2.4,
        },
      ];
    case "burst":
      return [
        {
          type: "path",
          d: "M32 4 L39 17 L54 10 L49 25 L61 32 L49 39 L54 54 L39 47 L32 60 L25 47 L10 54 L15 39 L3 32 L15 25 L10 10 L25 17 Z",
          fill,
          stroke: ink,
          strokeWidth: 3,
          lineJoin: "round",
        },
        ...(coloringMode
          ? []
          : [
              {
                type: "path" as const,
                d: "M32 14 L36.5 23 L46 19 L42.5 28.5 L51 32 L42.5 35.5 L46 45 L36.5 41 L32 50 L27.5 41 L18 45 L21.5 35.5 L13 32 L21.5 28.5 L18 19 L27.5 23 Z",
                fill: accentYellow,
                opacity: 0.88,
              },
            ]),
      ];
    case "heart":
      return [
        {
          type: "path",
          d: "M32 55 C8 37 4 14 19 10 C27 8 32 18 32 22 C32 18 37 8 45 10 C60 14 56 37 32 55 Z",
          fill,
          stroke: ink,
          strokeWidth: 3,
          lineJoin: "round",
        },
      ];
    case "shape-arrow":
      return [
        {
          type: "path",
          d: "M7 29.5 H42 V19 L57 32 L42 45 V34.5 H7 C5.2 34.5 5.2 29.5 7 29.5 Z",
          fill,
          stroke: ink,
          strokeWidth: 2.2,
          lineJoin: "round",
          lineCap: "round",
        },
      ];
    case "shape-curved-arrow":
      return [
        ...(coloringMode
          ? []
          : [
              {
                type: "path" as const,
                d: "M11 49 C12 24, 26 16, 48 21",
                fill: "none",
                stroke: "#ffffff",
                strokeWidth: 8.5,
                lineCap: "round" as const,
                opacity: 0.78,
              },
              {
                type: "path" as const,
                d: "M39 11 L53 22 L38 30",
                fill: "none",
                stroke: "#ffffff",
                strokeWidth: 8.5,
                lineCap: "round" as const,
                lineJoin: "round" as const,
                opacity: 0.78,
              },
            ]),
        {
          type: "path",
          d: "M11 49 C12 24, 26 16, 48 21",
          fill: "none",
          stroke: coloringMode ? ink : fill,
          strokeWidth: 5.2,
          lineCap: "round",
        },
        {
          type: "path",
          d: "M39 11 L53 22 L38 30",
          fill: "none",
          stroke: coloringMode ? ink : fill,
          strokeWidth: 5.2,
          lineCap: "round",
          lineJoin: "round",
        },
      ];
    default:
      return [
        {
          type: "circle",
          cx: 32,
          cy: 32,
          r: 26,
          fill,
          stroke: ink,
          strokeWidth: 3,
        },
      ];
  }
}

function traceRoundedRectOnCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  rx: number,
): void {
  const r = Math.min(rx, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawStickerOnCanvas(
  ctx: CanvasRenderingContext2D,
  sticker: ComicSticker,
  style: EffectiveExportStyle,
): void {
  const cx = sticker.x + sticker.width / 2;
  const cy = sticker.y + sticker.height / 2;
  const canonicalKind = resolveCanonicalStickerKind(sticker.kind);
  const fill = style.coloringMode
    ? "#ffffff"
    : sticker.color || STICKER_DEFAULT_COLORS[canonicalKind];
  const ink = style.coloringMode ? "#000000" : "#18181b";

  if (
    drawExtendedStickerOnCanvas(
      ctx,
      sticker,
      canonicalKind,
      fill,
      ink,
      style.coloringMode,
    )
  ) {
    return;
  }

  const primitives = buildStickerPrimitives(
    canonicalKind,
    fill,
    ink,
    style.coloringMode,
  );
  const uniformScale = Math.min(sticker.width / 64, sticker.height / 64);
  const offsetX = sticker.x + (sticker.width - 64 * uniformScale) / 2;
  const offsetY = sticker.y + (sticker.height - 64 * uniformScale) / 2;

  ctx.save();
  if (sticker.rotation) {
    ctx.translate(cx, cy);
    ctx.rotate((sticker.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(uniformScale, uniformScale);

  for (const prim of primitives) {
    ctx.save();
    if ("opacity" in prim && prim.opacity !== undefined) {
      ctx.globalAlpha = prim.opacity;
    }

    if (prim.type === "path") {
      const p2d = new Path2D(prim.d);
      if (prim.fill && prim.fill !== "none") {
        ctx.fillStyle = prim.fill;
        ctx.fill(p2d);
      }
      if (prim.stroke && prim.stroke !== "none" && prim.strokeWidth) {
        ctx.strokeStyle = prim.stroke;
        ctx.lineWidth = prim.strokeWidth;
        if (prim.lineCap) ctx.lineCap = prim.lineCap;
        if (prim.lineJoin) ctx.lineJoin = prim.lineJoin;
        ctx.stroke(p2d);
      }
    } else if (prim.type === "circle") {
      ctx.beginPath();
      ctx.arc(prim.cx, prim.cy, prim.r, 0, Math.PI * 2);
      if (prim.fill && prim.fill !== "none") {
        ctx.fillStyle = prim.fill;
        ctx.fill();
      }
      if (prim.stroke && prim.stroke !== "none" && prim.strokeWidth) {
        ctx.strokeStyle = prim.stroke;
        ctx.lineWidth = prim.strokeWidth;
        ctx.stroke();
      }
    } else if (prim.type === "rect") {
      traceRoundedRectOnCanvas(
        ctx,
        prim.x,
        prim.y,
        prim.width,
        prim.height,
        prim.rx ?? 0,
      );
      if (prim.fill && prim.fill !== "none") {
        ctx.fillStyle = prim.fill;
        ctx.fill();
      }
      if (prim.stroke && prim.stroke !== "none" && prim.strokeWidth) {
        ctx.strokeStyle = prim.stroke;
        ctx.lineWidth = prim.strokeWidth;
        ctx.stroke();
      }
    } else if (prim.type === "line") {
      ctx.beginPath();
      ctx.moveTo(prim.x1, prim.y1);
      ctx.lineTo(prim.x2, prim.y2);
      ctx.strokeStyle = prim.stroke;
      ctx.lineWidth = prim.strokeWidth;
      if (prim.lineCap) ctx.lineCap = prim.lineCap;
      ctx.stroke();
    }

    ctx.restore();
  }

  const label = sticker.label?.trim();
  if (canonicalKind === "burst" && !label) {
    ctx.font = `800 16px ${resolveComicFontStack("Nunito Variable")}`;
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("!", 32, 33);
  }

  ctx.restore();

  if (label) {
    const fontSize = clamp(
      Math.round(Math.min(sticker.width, sticker.height) * 0.22),
      11,
      18,
    );
    ctx.font = `700 ${fontSize}px ${resolveComicFontStack("Nunito Variable")}`;
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const labelY =
      canonicalKind === "burst"
        ? cy + Math.min(sticker.width, sticker.height) * 0.04
        : sticker.y + sticker.height + 10;
    ctx.fillText(label, cx, labelY, Math.max(sticker.width * 1.4, 80));
  }

  ctx.restore();
}

function drawBubbleOnCanvas(
  ctx: CanvasRenderingContext2D,
  bubble: ComicBubble,
  style: EffectiveExportStyle,
  richBubbleImage?: HTMLImageElement | null,
): void {
  const geo = buildBubbleSvg(bubble, {
    themeId: style.themeId,
    worksheetBlankBubbles: style.worksheetBlankBubbles,
    roughOverride: Boolean(bubble.rough) || style.borderStyle === "rough",
  });
  const defaults = getDefaultBubbleStyle(bubble.variant, style.themeId);
  const fill = style.coloringMode
    ? bubble.variant === "sfx"
      ? "none"
      : "#ffffff"
    : geo.fill;
  const stroke = style.coloringMode
    ? bubble.variant === "sfx"
      ? "none"
      : "#000000"
    : geo.stroke;
  const textColor = style.coloringMode ? "#000000" : geo.textColor;

  const cx = bubble.x + bubble.width / 2;
  const cy = bubble.y + bubble.height / 2;

  ctx.save();
  if (bubble.rotation) {
    ctx.translate(cx, cy);
    ctx.rotate((bubble.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  // Thought tail dots (ellipses matching BubbleItem.tsx)
  if (geo.thoughtDots.length > 0) {
    const dash = parseDashArray(geo.strokeDasharray);
    for (const dot of geo.thoughtDots) {
      const rx = dot.rx ?? dot.r;
      const ry = dot.ry ?? dot.r;
      ctx.beginPath();
      if (typeof ctx.ellipse === "function") {
        ctx.ellipse(dot.cx, dot.cy, rx, ry, 0, 0, Math.PI * 2);
      } else {
        ctx.arc(dot.cx, dot.cy, dot.r, 0, Math.PI * 2);
      }
      if (fill !== "none" && fill !== "transparent") {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke !== "none" && geo.strokeWidth > 0) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = geo.strokeWidth;
        if (dash.length > 0) ctx.setLineDash(dash);
        ctx.stroke();
        if (dash.length > 0) ctx.setLineDash([]);
      }
    }
  }

  // Bubble body + tail
  if (geo.roughPaths) {
    if (geo.roughPaths.fillPath && fill !== "none" && fill !== "transparent") {
      ctx.fillStyle = fill;
      ctx.fill(new Path2D(geo.roughPaths.fillPath));
    } else if (fill !== "none" && fill !== "transparent") {
      ctx.fillStyle = fill;
      ctx.fill(new Path2D(geo.combinedPath));
    }
    if (stroke !== "none" && geo.strokeWidth > 0) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = geo.strokeWidth;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      const dash = parseDashArray(geo.strokeDasharray);
      if (dash.length > 0) ctx.setLineDash(dash);
      ctx.stroke(new Path2D(geo.roughPaths.strokePath));
      ctx.setLineDash([]);
    }
  } else {
    const bodyP2d = new Path2D(geo.combinedPath);
    if (fill !== "none" && fill !== "transparent") {
      ctx.fillStyle = fill;
      ctx.fill(bodyP2d);
    }
    if (stroke !== "none" && geo.strokeWidth > 0) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = geo.strokeWidth;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      const dash = parseDashArray(geo.strokeDasharray);
      if (dash.length > 0) ctx.setLineDash(dash);
      ctx.stroke(bodyP2d);
      ctx.setLineDash([]);
    }
  }

  // Secondary accent paths (double-border inset, sticky-note fold, ribbon ticks, focus rays)
  if (
    geo.accentPaths &&
    geo.accentPaths.length > 0 &&
    stroke !== "none" &&
    geo.strokeWidth > 0
  ) {
    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(1, geo.strokeWidth * 0.78);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const dash = parseDashArray(geo.strokeDasharray);
    if (dash.length > 0) ctx.setLineDash(dash);
    for (const accentD of geo.accentPaths) {
      ctx.stroke(new Path2D(accentD));
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  const isPartialFim =
    style.worksheetBlankBubbles && textHasPartialFimBlanks(bubble.text);
  const showGuideLines =
    !isPartialFim &&
    (bubble.variant === "blank-fill" ||
      (style.worksheetBlankBubbles && bubble.variant !== "sfx"));
  const shouldHideText =
    (style.worksheetBlankBubbles &&
      bubble.variant !== "sfx" &&
      !isPartialFim) ||
    (bubble.variant === "blank-fill" && bubble.text.trim().length === 0);

  if (showGuideLines && geo.guideLinesY && geo.guideLinesY.length > 0) {
    ctx.save();
    ctx.strokeStyle = style.coloringMode ? "#52525b" : "#a1a1aa";
    ctx.lineWidth = 1;
    ctx.setLineDash(bubble.variant === "blank-fill" ? [4, 3] : [4, 4]);
    const leftX = geo.textBox.x + 4;
    const rightX = geo.textBox.x + geo.textBox.width - 4;
    for (const y of geo.guideLinesY) {
      ctx.beginPath();
      ctx.moveTo(leftX, y);
      ctx.lineTo(rightX, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (!shouldHideText && bubble.text.trim().length > 0) {
    if (richBubbleImage) {
      ctx.drawImage(
        richBubbleImage,
        geo.textBox.x,
        geo.textBox.y,
        geo.textBox.width,
        geo.textBox.height,
      );
    } else {
      const fontFamily = resolveBubbleFontFamily(bubble, defaults, style);
      const fontWeight = bubble.fontWeight ?? defaults.fontWeight;
      const preferredFontSize = resolveBubbleFontSize(bubble, defaults, style);
      const textAlign = bubble.textAlign ?? defaults.textAlign;
      const cssStack = resolveComicFontStack(fontFamily);
      const displayText = textContainsMathOrFim(bubble.text)
        ? formatBubblePlainFallback(bubble.text, style.worksheetBlankBubbles)
        : bubble.text;

      const fitted = fitTextInBubble(displayText, geo.textBox, {
        fontFamily: cssStack,
        fontWeight,
        preferredFontSize,
        minFontSize: 9,
        maxFontSize: Math.max(24, preferredFontSize),
      });

      ctx.font = `${fontWeight} ${fitted.fontSize}px ${cssStack}`;
      ctx.textAlign = textAlign;
      ctx.textBaseline = "middle";

      const anchorX =
        textAlign === "left"
          ? geo.textBox.x
          : textAlign === "right"
            ? geo.textBox.x + geo.textBox.width
            : geo.textBox.x + geo.textBox.width / 2;
      const totalH = fitted.lines.length * fitted.lineHeight;
      const startY =
        geo.textBox.y + (geo.textBox.height - totalH) / 2 + fitted.lineHeight / 2;

      for (let i = 0; i < fitted.lines.length; i++) {
        const lineY = startY + i * fitted.lineHeight;
        if (bubble.variant === "sfx") {
          ctx.save();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = Math.max(3, fitted.fontSize * 0.16);
          ctx.lineJoin = "round";
          ctx.strokeText(fitted.lines[i], anchorX, lineY);
          ctx.restore();
        }
        ctx.fillStyle = textColor;
        ctx.fillText(fitted.lines[i], anchorX, lineY);
      }
    }
  }

  ctx.restore();
}

function drawCropMarksOnCanvas(
  ctx: CanvasRenderingContext2D,
  pageW: number,
  pageH: number,
  bleedPx: number,
): void {
  if (bleedPx <= 0) return;
  const markLen = Math.min(bleedPx * 0.72, 10);
  const gap = Math.max(2, bleedPx - markLen);

  ctx.save();
  ctx.strokeStyle = "#52525b";
  ctx.lineWidth = 0.75;

  const corners: Array<[number, number, number, number]> = [
    [0, 0, -1, -1],
    [pageW, 0, 1, -1],
    [0, pageH, -1, 1],
    [pageW, pageH, 1, 1],
  ];

  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * gap, cy);
    ctx.lineTo(cx + dx * (gap + markLen), cy);
    ctx.moveTo(cx, cy + dy * gap);
    ctx.lineTo(cx, cy + dy * (gap + markLen));
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Captures a live DOM stage element via `@zumer/snapdom` into an `HTMLCanvasElement`.
 */
export async function captureStageElement(
  element: Element,
  opts?: { scale?: number; backgroundColor?: string | null },
): Promise<HTMLCanvasElement> {
  const scale = clamp(opts?.scale ?? DEFAULT_EXPORT_SCALE, MIN_EXPORT_SCALE, MAX_EXPORT_SCALE);
  return snapdom.toCanvas(element, {
    scale,
    dpr: 1,
    backgroundColor: opts?.backgroundColor ?? "#ffffff",
  });
}

/**
 * Deterministic high-DPI offscreen renderer producing an `HTMLCanvasElement` for a comic page.
 * Supports `@zumer/snapdom` fast-path on a live stage element when `preferSnapdom` is set and
 * no export-time style overrides (`coloringMode`, `wordlessMode`, `worksheetBlankBubbles`, `includeBleed`)
 * diverge from the live document.
 */
export async function renderPageToCanvas(
  page: ComicPage,
  doc: FumettoDocument,
  opts?: RenderPageToCanvasOptions,
): Promise<HTMLCanvasElement> {
  if (typeof document === "undefined") {
    throw new Error("renderPageToCanvas requires a browser DOM environment");
  }

  const scale = resolveExportScale(opts);
  const style = resolveEffectiveExportStyle(page, doc, opts);

  await ensureComicFontsLoaded(collectPageFontSpecs(page, style));

  if (
    opts?.stageElement &&
    opts?.preferSnapdom &&
    !hasLiveStageOverrideMismatch(doc, opts)
  ) {
    try {
      return await captureStageElement(opts.stageElement, {
        scale,
        backgroundColor: style.pageBackground,
      });
    } catch {
      // Fall back to deterministic offscreen canvas renderer below.
    }
  }

  const format = getPageFormat(doc.format);
  const totalWidth = format.width + style.bleedPx * 2;
  const totalHeight = format.height + style.bleedPx * 2;

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(totalWidth * scale));
  canvas.height = Math.max(1, Math.round(totalHeight * scale));

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Failed to acquire 2D canvas context for comic export");
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.scale(scale, scale);

  // Full page background (including bleed zone)
  ctx.fillStyle = style.pageBackground;
  ctx.fillRect(0, 0, totalWidth, totalHeight);

  ctx.save();
  if (style.bleedPx > 0) {
    ctx.translate(style.bleedPx, style.bleedPx);
  }

  const pageRect: Rect2D = { x: 0, y: 0, width: format.width, height: format.height };
  const resolvedPanels = resolveFrameTree(page.frameTree, {
    pageRect,
    margin: page.margin,
    gutter: page.gutter,
    sortReadingOrder: true,
  });

  // Preload panel images in parallel: use automatically downsampled thumbnails at thumbnail scale,
  // or guaranteed CORS-clean full-resolution loading for exports.
  const useThumbnails = shouldUseThumbnailImages(opts);
  const loadedImages = new Map<string, LoadedCorsSafeImage>();
  await Promise.all(
    resolvedPanels.map(async (geom) => {
      const panel = page.panels[geom.panelId];
      if (!panel?.imageUrl) return;

      if (useThumbnails) {
        const panelPixelEdge =
          Math.max(geom.bounds.width, geom.bounds.height) * scale;
        const thumbMaxDim =
          typeof opts?.thumbnailMaxDim === "number" &&
          Number.isFinite(opts.thumbnailMaxDim) &&
          opts.thumbnailMaxDim > 0
            ? Math.round(opts.thumbnailMaxDim)
            : panelPixelEdge <= DEFAULT_THUMB_MAX_DIM
              ? DEFAULT_THUMB_MAX_DIM
              : clamp(
                  Math.ceil(panelPixelEdge / 128) * 128,
                  DEFAULT_THUMB_MAX_DIM,
                  640,
                );
        try {
          const thumb = await getOptimizedImageThumb(panel.imageUrl, thumbMaxDim);
          const { width: natW, height: natH } = getImageSourceDimensions(thumb);
          if (natW > 0 && natH > 0) {
            loadedImages.set(geom.panelId, {
              source: thumb,
              naturalWidth: natW,
              naturalHeight: natH,
              corsBlocked: false,
              cleanup: NOOP_CLEANUP,
            });
            return;
          }
        } catch {
          // Fall through to full CORS-safe loader below.
        }
      }

      const targetLongEdge = clamp(
        Math.round(Math.max(geom.bounds.width, geom.bounds.height) * scale),
        640,
        2400,
      );
      const loaded = await loadCorsSafeImage(panel.imageUrl, targetLongEdge);
      loadedImages.set(geom.panelId, loaded);
    }),
  );

  const skippedImagePanelIds: string[] = [];
  const warnings: string[] = [];

  try {
    // 1. Render panels (clipped fill + artwork + filter + caption + border)
    for (const geom of resolvedPanels) {
      const panel = page.panels[geom.panelId];

      ctx.save();
      tracePolygonOnCanvas(ctx, geom.polygon);
      ctx.clip();

      // Panel background
      ctx.fillStyle = style.coloringMode
        ? "#ffffff"
        : panel?.backgroundColor || style.panelBackground;
      ctx.fillRect(geom.bounds.x, geom.bounds.y, geom.bounds.width, geom.bounds.height);

      // Panel artwork
      const loaded = loadedImages.get(geom.panelId);
      const imgSource = loaded?.source ?? null;
      if (panel && imgSource && loaded) {
        const natW = loaded.naturalWidth;
        const natH = loaded.naturalHeight;
        const useColoring = style.coloringMode || panel.filter === "coloring";

        let drawableSource: HTMLImageElement | HTMLCanvasElement | ImageBitmap = imgSource;
        if (useColoring) {
          try {
            const maxDim = useThumbnails
              ? clamp(
                  Math.round(Math.max(geom.bounds.width, geom.bounds.height) * scale),
                  256,
                  640,
                )
              : clamp(
                  Math.round(Math.max(geom.bounds.width, geom.bounds.height) * scale),
                  640,
                  2400,
                );
            drawableSource = renderColoringCanvas(imgSource, {
              style: style.coloringStyle,
              sensitivity: style.coloringSensitivity,
              maxDimension: maxDim,
              cacheKey: panel.imageUrl,
            });
          } catch {
            // Fallback grayscale + high-contrast CSS filter if XDoG canvas fails
            drawableSource = imgSource;
          }
        }

        const { drawW, drawH } = computeCoverImageRect(geom.bounds, natW, natH);
        const tf = panel.imageTransform ?? { x: 0, y: 0, scale: 1, rotation: 0 };
        const centerX = geom.bounds.x + geom.bounds.width / 2 + (tf.x || 0);
        const centerY = geom.bounds.y + geom.bounds.height / 2 + (tf.y || 0);
        const imgScale = tf.scale > 0 ? tf.scale : 1;

        ctx.save();
        if (!useColoring) {
          if (panel.filter === "sepia") {
            ctx.filter = "sepia(0.85)";
          } else if (panel.filter === "grayscale") {
            ctx.filter = "grayscale(1)";
          }
        } else if (drawableSource === imgSource) {
          ctx.filter = "grayscale(1) contrast(2.2) brightness(1.15)";
        }

        ctx.translate(centerX, centerY);
        if (tf.rotation) {
          ctx.rotate((tf.rotation * Math.PI) / 180);
        }
        ctx.scale(imgScale, imgScale);
        ctx.drawImage(drawableSource, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      } else if (panel) {
        if (loaded?.corsBlocked) {
          skippedImagePanelIds.push(geom.panelId);
          warnings.push(
            `Skipped external image on panel "${geom.panelId}" because CORS headers blocked canvas export.`,
          );
        }
        if (!panel.imageUrl && panel.mediaState) {
          if (style.showPlaceholders) {
            drawPanelMediaSkeletonOnCanvas(ctx, panel, geom.bounds);
          }
        } else if (style.showPlaceholders) {
          drawPlaceholderOnCanvas(ctx, panel, geom.bounds, style);
        }
      }

      // Comic screentone & action effect overlays inside clipped panel
      if (panel) {
        drawPanelToneOnCanvas(ctx, panel, geom.bounds, style.coloringMode);
        drawPanelEffectOnCanvas(ctx, panel, geom.bounds, style.coloringMode);
      }

      // Panel caption (hidden in wordless mode)
      if (panel?.caption && !style.wordlessMode) {
        drawCaptionOnCanvas(ctx, panel, geom.bounds, style);
      }

      if (style.showPanelOrder) {
        drawPanelOrderBadgeOnCanvas(ctx, geom);
      }

      ctx.restore();

      // Panel border
      if (style.borderStyle !== "none" && style.borderWidth > 0) {
        ctx.save();
        ctx.strokeStyle = style.borderColor;
        ctx.lineWidth = style.borderWidth;
        ctx.lineJoin = style.borderStyle === "rough" ? "round" : "miter";
        ctx.lineCap = style.borderStyle === "rough" ? "round" : "square";

        if (style.borderStyle === "rough") {
          const roughPaths = buildRoughPolygonStrokePaths(
            geom.polygon,
            hashSeed(style.roughSeed, geom.panelId),
            style.borderColor,
            style.borderWidth,
          );
          for (const d of roughPaths) {
            ctx.stroke(new Path2D(d));
          }
        } else {
          tracePolygonOnCanvas(ctx, geom.polygon);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 2. Render freehand ink strokes (all 4 brush profiles)
    for (const stroke of page.inkStrokes) {
      drawInkStrokeOnCanvas(ctx, stroke, style.coloringMode);
    }

    // 3. Render stickers sorted by zIndex
    const sortedStickers = [...page.stickers].sort((a, b) => a.zIndex - b.zIndex);
    for (const sticker of sortedStickers) {
      drawStickerOnCanvas(ctx, sticker, style);
    }

    // 4. Render bubbles (in wordless mode preserve explicit blank-fill boxes, matching BubbleItem.tsx)
    const visibleBubbles = [...page.bubbles]
      .filter((bubble) => !style.wordlessMode || bubble.variant === "blank-fill")
      .sort((a, b) => a.zIndex - b.zIndex);

    // Pre-rasterize rich LaTeX math / FIM bubbles via SVG foreignObject when DOM is available
    const richBubbleImages = new Map<string, HTMLImageElement>();
    await Promise.all(
      visibleBubbles.map(async (bubble) => {
        if (!bubble.text.trim()) return;
        if (!textContainsMathOrFim(bubble.text)) return;
        const isPartialFim =
          style.worksheetBlankBubbles && textHasPartialFimBlanks(bubble.text);
        if (style.worksheetBlankBubbles && bubble.variant !== "sfx" && !isPartialFim) {
          return;
        }
        const geo = buildBubbleSvg(bubble, {
          themeId: style.themeId,
          worksheetBlankBubbles: style.worksheetBlankBubbles,
          roughOverride: Boolean(bubble.rough) || style.borderStyle === "rough",
        });
        const defaults = getDefaultBubbleStyle(bubble.variant, style.themeId);
        const fontFamily = resolveBubbleFontFamily(bubble, defaults, style);
        const fontWeight = bubble.fontWeight ?? defaults.fontWeight;
        const preferredFontSize = resolveBubbleFontSize(bubble, defaults, style);
        const textAlign = bubble.textAlign ?? defaults.textAlign;
        const cssStack = resolveComicFontStack(fontFamily);
        const textColor = style.coloringMode ? "#000000" : geo.textColor;
        const plainForFit = formatBubblePlainFallback(
          bubble.text,
          style.worksheetBlankBubbles,
        );
        const fitted = fitTextInBubble(plainForFit, geo.textBox, {
          fontFamily: cssStack,
          fontWeight,
          preferredFontSize,
          minFontSize: 9,
          maxFontSize: Math.max(24, preferredFontSize),
        });
        try {
          const img = await rasterizeRichBubbleToImage({
            text: bubble.text,
            width: geo.textBox.width,
            height: geo.textBox.height,
            fontSize: fitted.fontSize,
            fontFamily: cssStack,
            fontWeight,
            textAlign,
            color: textColor,
            lineHeight: 1.32,
            worksheetMode: style.worksheetBlankBubbles,
            coloringMode: style.coloringMode,
            dpr: Math.max(2, Math.ceil(scale)),
          });
          if (img) {
            richBubbleImages.set(bubble.id, img);
          }
        } catch {
          // Cleanly fall back to plain Canvas2D text in headless/restricted runtimes.
        }
      }),
    );

    for (const bubble of visibleBubbles) {
      drawBubbleOnCanvas(
        ctx,
        bubble,
        style,
        richBubbleImages.get(bubble.id) ?? null,
      );
    }

    // 5. Optional print crop marks
    if (style.includeBleed) {
      drawCropMarksOnCanvas(ctx, format.width, format.height, style.bleedPx);
    }
  } finally {
    for (const loaded of loadedImages.values()) {
      loaded.cleanup();
    }
  }

  ctx.restore();
  if (skippedImagePanelIds.length > 0 || warnings.length > 0) {
    canvasExportMetaMap.set(canvas, { skippedImagePanelIds, warnings });
  }
  return canvas;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error(`Failed to encode canvas as ${mimeType}`));
        }
      },
      mimeType,
      quality,
    );
  });
}

/**
 * Exports a single comic page to a high-DPI PNG (or WebP/JPEG) `Blob`, data URL, and `HTMLCanvasElement`.
 */
export async function exportPagePng(
  page: ComicPage,
  doc: FumettoDocument,
  opts?: ExportPagePngOptions,
): Promise<ExportPagePngResult> {
  const mimeType = opts?.mimeType ?? "image/png";
  const quality = opts?.quality ?? 0.92;
  let canvas = await renderPageToCanvas(page, doc, opts);
  let blob: Blob;
  let dataUrl: string;

  try {
    blob = await canvasToBlob(canvas, mimeType, quality);
    dataUrl = canvas.toDataURL(mimeType, quality);
  } catch (err) {
    // If a live DOM SnapDOM capture produced a tainted canvas, cleanly retry with
    // the deterministic CORS-safe offscreen renderer instead of throwing SecurityError.
    if (opts?.preferSnapdom && opts?.stageElement) {
      canvas = await renderPageToCanvas(page, doc, {
        ...opts,
        preferSnapdom: false,
        stageElement: null,
      });
      blob = await canvasToBlob(canvas, mimeType, quality);
      dataUrl = canvas.toDataURL(mimeType, quality);
    } else {
      throw err;
    }
  }

  const meta = canvasExportMetaMap.get(canvas);
  return {
    canvas,
    blob,
    dataUrl,
    width: canvas.width,
    height: canvas.height,
    mimeType,
    ...(meta && meta.skippedImagePanelIds.length > 0
      ? { skippedImagePanelIds: meta.skippedImagePanelIds }
      : {}),
    ...(meta && meta.warnings.length > 0 ? { warnings: meta.warnings } : {}),
  };
}

function buildSvgCaptionMarkup(
  panel: ComicPanel,
  bounds: Rect2D,
  style: EffectiveExportStyle,
): string {
  const text = panel.caption?.trim();
  if (!text) return "";

  const pos = panel.captionPosition ?? "top";
  const rect = computeCaptionRect(bounds, pos);
  const fontFamily = "Nunito Variable";
  const fitted = fitTextInBubble(text, rect, {
    fontFamily,
    fontWeight: 700,
    preferredFontSize: 13,
    minFontSize: 9,
    maxFontSize: 14,
    paddingX: 8,
    paddingY: 4,
  });

  const stack = resolveComicFontStack(fontFamily);
  const totalH = fitted.lines.length * fitted.lineHeight;
  const startY = rect.y + (rect.height - totalH) / 2 + fitted.lineHeight / 2;
  const strokeW = Math.max(1.5, Math.min(2.2, style.borderWidth || 2));

  const tspans = fitted.lines
    .map(
      (line, idx) =>
        `<tspan x="${roundCoord(rect.x + 8)}" y="${roundCoord(startY + idx * fitted.lineHeight)}">${escapeXml(line)}</tspan>`,
    )
    .join("");

  return [
    `<g data-panel-caption="${escapeXml(panel.id)}">`,
    `<rect x="${roundCoord(rect.x)}" y="${roundCoord(rect.y)}" width="${roundCoord(rect.width)}" height="${roundCoord(rect.height)}" fill="${escapeXml(style.captionFill)}" stroke="${escapeXml(style.borderColor)}" stroke-width="${roundCoord(strokeW)}" />`,
    `<text font-family="${escapeXml(stack)}" font-size="${fitted.fontSize}" font-weight="700" fill="${escapeXml(style.captionTextColor)}" dominant-baseline="central" text-anchor="start">${tspans}</text>`,
    `</g>`,
  ].join("");
}

function buildSvgPanelMediaSkeletonMarkup(
  panel: ComicPanel,
  bounds: Rect2D,
): string {
  const status = panel.mediaState?.status;
  if (!status) return "";
  const isError = status === "error";
  const fill = isError ? "rgba(225, 29, 72, 0.08)" : "rgba(30, 41, 59, 0.09)";
  const strokeAttrs = isError
    ? ` stroke="rgba(225, 29, 72, 0.24)" stroke-width="1"`
    : "";

  return `<rect data-panel-media-skeleton="${escapeXml(panel.id)}" data-media-status="${escapeXml(status)}" x="${roundCoord(bounds.x)}" y="${roundCoord(bounds.y)}" width="${roundCoord(bounds.width)}" height="${roundCoord(bounds.height)}" fill="${fill}"${strokeAttrs} />`;
}

function buildSvgPlaceholderMarkup(
  panel: ComicPanel,
  bounds: Rect2D,
  style: EffectiveExportStyle,
): string {
  const prompt = panel.placeholderPrompt?.trim();
  if (!prompt) return "";

  const pad = Math.min(18, bounds.width * 0.08, bounds.height * 0.08);
  const inner: Rect2D = {
    x: bounds.x + pad,
    y: bounds.y + pad,
    width: Math.max(24, bounds.width - pad * 2),
    height: Math.max(24, bounds.height - pad * 2),
  };

  const fitted = fitTextInBubble(prompt, inner, {
    fontFamily: "Nunito Variable",
    fontWeight: 500,
    preferredFontSize: 13,
    minFontSize: 9,
    maxFontSize: 14,
    paddingX: 10,
    paddingY: 10,
  });
  const totalH = fitted.lines.length * fitted.lineHeight;
  const startY = inner.y + (inner.height - totalH) / 2 + fitted.lineHeight / 2;
  const cx = roundCoord(inner.x + inner.width / 2);
  const strokeColor = style.coloringMode ? "#52525b" : "#a1a1aa";
  const textColor = style.coloringMode ? "#3f3f46" : "#71717a";

  const tspans = fitted.lines
    .map(
      (line, idx) =>
        `<tspan x="${cx}" y="${roundCoord(startY + idx * fitted.lineHeight)}">${escapeXml(line)}</tspan>`,
    )
    .join("");

  return [
    `<g data-panel-placeholder="${escapeXml(panel.id)}">`,
    `<rect x="${roundCoord(inner.x)}" y="${roundCoord(inner.y)}" width="${roundCoord(inner.width)}" height="${roundCoord(inner.height)}" fill="none" stroke="${strokeColor}" stroke-width="1.25" stroke-dasharray="6 5" />`,
    `<text font-family="${escapeXml(resolveComicFontStack("Nunito Variable"))}" font-size="${fitted.fontSize}" font-weight="500" fill="${textColor}" dominant-baseline="central" text-anchor="middle">${tspans}</text>`,
    `</g>`,
  ].join("");
}

function buildSvgStickerMarkup(
  sticker: ComicSticker,
  style: EffectiveExportStyle,
): string {
  const cx = roundCoord(sticker.x + sticker.width / 2);
  const cy = roundCoord(sticker.y + sticker.height / 2);
  const canonicalKind = resolveCanonicalStickerKind(sticker.kind);
  const fill = style.coloringMode
    ? "#ffffff"
    : sticker.color || STICKER_DEFAULT_COLORS[canonicalKind];
  const ink = style.coloringMode ? "#000000" : "#18181b";

  const extendedMarkup = buildExtendedStickerSvgMarkup(
    sticker,
    canonicalKind,
    fill,
    ink,
    style.coloringMode,
  );
  if (extendedMarkup !== null) {
    return extendedMarkup;
  }

  const primitives = buildStickerPrimitives(
    canonicalKind,
    fill,
    ink,
    style.coloringMode,
  );
  const uniformScale = Math.min(sticker.width / 64, sticker.height / 64);
  const offsetX = roundCoord(sticker.x + (sticker.width - 64 * uniformScale) / 2);
  const offsetY = roundCoord(sticker.y + (sticker.height - 64 * uniformScale) / 2);
  const transformAttr = sticker.rotation
    ? ` transform="rotate(${roundCoord(sticker.rotation)} ${cx} ${cy})"`
    : "";

  const primSvg = primitives
    .map((prim) => {
      const opacityAttr =
        "opacity" in prim && prim.opacity !== undefined
          ? ` opacity="${roundCoord(prim.opacity)}"`
          : "";
      if (prim.type === "path") {
        const fillAttr = ` fill="${escapeXml(prim.fill ?? "none")}"`;
        const strokeAttr =
          prim.stroke && prim.stroke !== "none"
            ? ` stroke="${escapeXml(prim.stroke)}" stroke-width="${roundCoord(prim.strokeWidth ?? 2)}"`
            : ` stroke="none"`;
        const capAttr = prim.lineCap ? ` stroke-linecap="${prim.lineCap}"` : "";
        const joinAttr = prim.lineJoin ? ` stroke-linejoin="${prim.lineJoin}"` : "";
        return `<path d="${prim.d}"${fillAttr}${strokeAttr}${capAttr}${joinAttr}${opacityAttr} />`;
      }
      if (prim.type === "circle") {
        const fillAttr = ` fill="${escapeXml(prim.fill ?? "none")}"`;
        const strokeAttr =
          prim.stroke && prim.stroke !== "none"
            ? ` stroke="${escapeXml(prim.stroke)}" stroke-width="${roundCoord(prim.strokeWidth ?? 2)}"`
            : ` stroke="none"`;
        return `<circle cx="${roundCoord(prim.cx)}" cy="${roundCoord(prim.cy)}" r="${roundCoord(prim.r)}"${fillAttr}${strokeAttr}${opacityAttr} />`;
      }
      if (prim.type === "rect") {
        const fillAttr = ` fill="${escapeXml(prim.fill ?? "none")}"`;
        const strokeAttr =
          prim.stroke && prim.stroke !== "none"
            ? ` stroke="${escapeXml(prim.stroke)}" stroke-width="${roundCoord(prim.strokeWidth ?? 2)}"`
            : ` stroke="none"`;
        const rxAttr = prim.rx ? ` rx="${roundCoord(prim.rx)}"` : "";
        return `<rect x="${roundCoord(prim.x)}" y="${roundCoord(prim.y)}" width="${roundCoord(prim.width)}" height="${roundCoord(prim.height)}"${rxAttr}${fillAttr}${strokeAttr}${opacityAttr} />`;
      }
      const capAttr = prim.lineCap ? ` stroke-linecap="${prim.lineCap}"` : "";
      return `<line x1="${roundCoord(prim.x1)}" y1="${roundCoord(prim.y1)}" x2="${roundCoord(prim.x2)}" y2="${roundCoord(prim.y2)}" stroke="${escapeXml(prim.stroke)}" stroke-width="${roundCoord(prim.strokeWidth)}"${capAttr} />`;
    })
    .join("");

  const label = sticker.label?.trim();
  const burstDefaultBang =
    canonicalKind === "burst" && !label
      ? `<text x="32" y="33" font-family="${escapeXml(resolveComicFontStack("Nunito Variable"))}" font-size="16" font-weight="800" fill="${escapeXml(ink)}" dominant-baseline="central" text-anchor="middle">!</text>`
      : "";

  const graphicGroup = `<g transform="translate(${offsetX} ${offsetY}) scale(${roundCoord(uniformScale)})">${primSvg}${burstDefaultBang}</g>`;

  const fontSize = clamp(
    Math.round(Math.min(sticker.width, sticker.height) * 0.22),
    11,
    18,
  );
  const labelY = roundCoord(
    canonicalKind === "burst"
      ? sticker.y + sticker.height / 2 + Math.min(sticker.width, sticker.height) * 0.04
      : sticker.y + sticker.height + 10,
  );
  const labelSvg = label
    ? `<text x="${cx}" y="${labelY}" font-family="${escapeXml(resolveComicFontStack("Nunito Variable"))}" font-size="${fontSize}" font-weight="700" fill="${escapeXml(ink)}" dominant-baseline="central" text-anchor="middle">${escapeXml(label)}</text>`
    : "";

  return `<g data-sticker-id="${escapeXml(sticker.id)}" data-sticker-kind="${escapeXml(canonicalKind)}"${transformAttr}>${graphicGroup}${labelSvg}</g>`;
}

function buildSvgBubbleMarkup(
  bubble: ComicBubble,
  style: EffectiveExportStyle,
): string {
  const geo = buildBubbleSvg(bubble, {
    themeId: style.themeId,
    worksheetBlankBubbles: style.worksheetBlankBubbles,
    roughOverride: Boolean(bubble.rough) || style.borderStyle === "rough",
  });
  const defaults = getDefaultBubbleStyle(bubble.variant, style.themeId);
  const fill = style.coloringMode
    ? bubble.variant === "sfx"
      ? "none"
      : "#ffffff"
    : geo.fill;
  const stroke = style.coloringMode
    ? bubble.variant === "sfx"
      ? "none"
      : "#000000"
    : geo.stroke;
  const textColor = style.coloringMode ? "#000000" : geo.textColor;

  const cx = roundCoord(bubble.x + bubble.width / 2);
  const cy = roundCoord(bubble.y + bubble.height / 2);
  const transformAttr = bubble.rotation
    ? ` transform="rotate(${roundCoord(bubble.rotation)} ${cx} ${cy})"`
    : "";
  const dashAttr = geo.strokeDasharray
    ? ` stroke-dasharray="${escapeXml(geo.strokeDasharray)}"`
    : "";

  const parts: string[] = [
    `<g data-bubble-id="${escapeXml(bubble.id)}" data-variant="${escapeXml(bubble.variant)}"${transformAttr}>`,
  ];

  // Thought tail dots (ellipses with dasharray matching BubbleItem.tsx)
  for (const dot of geo.thoughtDots) {
    parts.push(
      `<ellipse cx="${roundCoord(dot.cx)}" cy="${roundCoord(dot.cy)}" rx="${roundCoord(dot.rx ?? dot.r)}" ry="${roundCoord(dot.ry ?? dot.r)}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="${roundCoord(geo.strokeWidth)}"${dashAttr} />`,
    );
  }

  // Body + tail
  if (geo.roughPaths) {
    const fillD = geo.roughPaths.fillPath ?? geo.combinedPath;
    if (fill !== "none" && fill !== "transparent") {
      parts.push(`<path d="${fillD}" fill="${escapeXml(fill)}" stroke="none" />`);
    }
    if (stroke !== "none" && geo.strokeWidth > 0) {
      parts.push(
        `<path d="${geo.roughPaths.strokePath}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="${roundCoord(geo.strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"${dashAttr} />`,
      );
    }
  } else {
    parts.push(
      `<path d="${geo.combinedPath}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="${roundCoord(geo.strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"${dashAttr} />`,
    );
  }

  // Secondary accent paths (double-border inset, sticky-note fold, ribbon ticks, focus rays)
  if (
    geo.accentPaths &&
    geo.accentPaths.length > 0 &&
    stroke !== "none" &&
    geo.strokeWidth > 0
  ) {
    const accentStrokeWidth = roundCoord(Math.max(1, geo.strokeWidth * 0.78));
    for (const accentD of geo.accentPaths) {
      parts.push(
        `<path d="${accentD}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="${accentStrokeWidth}" stroke-linecap="round" stroke-linejoin="round"${dashAttr} />`,
      );
    }
  }

  const isPartialFim =
    style.worksheetBlankBubbles && textHasPartialFimBlanks(bubble.text);
  const showGuideLines =
    !isPartialFim &&
    (bubble.variant === "blank-fill" ||
      (style.worksheetBlankBubbles && bubble.variant !== "sfx"));
  const shouldHideText =
    (style.worksheetBlankBubbles &&
      bubble.variant !== "sfx" &&
      !isPartialFim) ||
    (bubble.variant === "blank-fill" && bubble.text.trim().length === 0);

  if (showGuideLines && geo.guideLinesY && geo.guideLinesY.length > 0) {
    const leftX = roundCoord(geo.textBox.x + 4);
    const rightX = roundCoord(geo.textBox.x + geo.textBox.width - 4);
    const lineStroke = style.coloringMode ? "#52525b" : "#a1a1aa";
    const guideDash = bubble.variant === "blank-fill" ? "4 3" : "4 4";
    for (const y of geo.guideLinesY) {
      parts.push(
        `<line x1="${leftX}" y1="${roundCoord(y)}" x2="${rightX}" y2="${roundCoord(y)}" stroke="${lineStroke}" stroke-width="1" stroke-dasharray="${guideDash}" />`,
      );
    }
  }

  if (!shouldHideText && bubble.text.trim().length > 0) {
    const fontFamily = resolveBubbleFontFamily(bubble, defaults, style);
    const fontWeight = bubble.fontWeight ?? defaults.fontWeight;
    const preferredFontSize = resolveBubbleFontSize(bubble, defaults, style);
    const textAlign = bubble.textAlign ?? defaults.textAlign;
    const cssStack = resolveComicFontStack(fontFamily);
    const displayText = textContainsMathOrFim(bubble.text)
      ? formatBubblePlainFallback(bubble.text, style.worksheetBlankBubbles)
      : bubble.text;

    const fitted = fitTextInBubble(displayText, geo.textBox, {
      fontFamily: cssStack,
      fontWeight,
      preferredFontSize,
      minFontSize: 9,
      maxFontSize: Math.max(24, preferredFontSize),
    });

    const textAnchor =
      textAlign === "left" ? "start" : textAlign === "right" ? "end" : "middle";
    const anchorX = roundCoord(
      textAlign === "left"
        ? geo.textBox.x
        : textAlign === "right"
          ? geo.textBox.x + geo.textBox.width
          : geo.textBox.x + geo.textBox.width / 2,
    );
    const totalH = fitted.lines.length * fitted.lineHeight;
    const startY =
      geo.textBox.y + (geo.textBox.height - totalH) / 2 + fitted.lineHeight / 2;

    const tspans = fitted.lines
      .map(
        (line, idx) =>
          `<tspan x="${anchorX}" y="${roundCoord(startY + idx * fitted.lineHeight)}">${escapeXml(line)}</tspan>`,
      )
      .join("");

    const sfxStrokeAttr =
      bubble.variant === "sfx"
        ? ` stroke="#ffffff" stroke-width="${roundCoord(Math.max(3, fitted.fontSize * 0.16))}" paint-order="stroke fill" stroke-linejoin="round"`
        : "";

    parts.push(
      `<text font-family="${escapeXml(cssStack)}" font-size="${fitted.fontSize}" font-weight="${fontWeight}" fill="${escapeXml(textColor)}" text-anchor="${textAnchor}" dominant-baseline="central"${sfxStrokeAttr}>${tspans}</text>`,
    );
  }

  parts.push("</g>");
  return parts.join("");
}

/**
 * Exports a crisp standalone SVG document containing panel polygon clip paths,
 * transformed artwork (with optional XDoG coloring line art), freehand ink strokes,
 * stickers, and vector speech/thought/shout/caption/worksheet bubbles.
 */
export async function exportPageSvg(
  page: ComicPage,
  doc: FumettoDocument,
  opts?: ExportPageSvgOptions,
): Promise<ExportPageSvgResult> {
  const format = getPageFormat(doc.format);
  const style = resolveEffectiveExportStyle(page, doc, opts);
  const totalWidth = roundCoord(format.width + style.bleedPx * 2);
  const totalHeight = roundCoord(format.height + style.bleedPx * 2);

  const pageRect: Rect2D = { x: 0, y: 0, width: format.width, height: format.height };
  const resolvedPanels = resolveFrameTree(page.frameTree, {
    pageRect,
    margin: page.margin,
    gutter: page.gutter,
    sortReadingOrder: true,
  });

  // Resolve coloring-mode panel images & ephemeral blob: URLs into standalone data URLs
  const panelImageHrefMap = new Map<string, string>();
  const shouldEmbedImages = opts?.embedImages !== false;
  const shouldEmbedColoring = shouldEmbedImages && typeof document !== "undefined";

  await Promise.all(
    resolvedPanels.map(async (geom) => {
      const panel = page.panels[geom.panelId];
      if (!panel?.imageUrl) return;
      const needsColoring = style.coloringMode || panel.filter === "coloring";
      if (needsColoring && shouldEmbedColoring) {
        const loaded = await loadCorsSafeImage(panel.imageUrl, 1600);
        try {
          if (loaded.source) {
            const coloringCanvas = renderColoringCanvas(loaded.source, {
              style: style.coloringStyle,
              sensitivity: style.coloringSensitivity,
              maxDimension: 1600,
              cacheKey: panel.imageUrl,
            });
            panelImageHrefMap.set(geom.panelId, coloringCanvas.toDataURL("image/png"));
            return;
          }
        } catch {
          // Fall through to imageUrlToColoringDataUrl / original href fallback
        } finally {
          loaded.cleanup();
        }
        try {
          const coloringUrl = await imageUrlToColoringDataUrl(panel.imageUrl, 1600, {
            style: style.coloringStyle,
            sensitivity: style.coloringSensitivity,
          });
          panelImageHrefMap.set(geom.panelId, coloringUrl);
          return;
        } catch {
          // Fall back to embedded blob or original href with SVG grayscale contrast filter
        }
      }
      if (shouldEmbedImages && panel.imageUrl.startsWith("blob:")) {
        const embedded = await embedBlobUrlToDataUrl(panel.imageUrl);
        panelImageHrefMap.set(geom.panelId, embedded);
        return;
      }
      panelImageHrefMap.set(geom.panelId, panel.imageUrl);
    }),
  );

  const defs: string[] = [
    `<filter id="fumetto-sepia"><feColorMatrix type="matrix" values="0.393 0.769 0.189 0 0 0.349 0.686 0.168 0 0 0.272 0.534 0.131 0 0 0 0 0 1 0" /></filter>`,
    `<filter id="fumetto-grayscale"><feColorMatrix type="saturate" values="0" /></filter>`,
    `<filter id="fumetto-coloring-fallback"><feColorMatrix type="saturate" values="0" /><feComponentTransfer><feFuncR type="linear" slope="2.2" intercept="-0.5" /><feFuncG type="linear" slope="2.2" intercept="-0.5" /><feFuncB type="linear" slope="2.2" intercept="-0.5" /></feComponentTransfer></filter>`,
  ];

  const panelElements: string[] = [];

  for (const geom of resolvedPanels) {
    const panel = page.panels[geom.panelId];
    const clipId = `fumetto-panel-clip-${geom.readingOrder}-${escapeXml(geom.panelId.replace(/[^a-zA-Z0-9_-]/g, "_"))}`;
    const polyPath = polygonToSvgPath(geom.polygon);
    defs.push(`<clipPath id="${clipId}"><path d="${polyPath}" /></clipPath>`);

    const panelBg = style.coloringMode
      ? "#ffffff"
      : panel?.backgroundColor || style.panelBackground;
    const innerParts: string[] = [
      `<rect x="${roundCoord(geom.bounds.x)}" y="${roundCoord(geom.bounds.y)}" width="${roundCoord(geom.bounds.width)}" height="${roundCoord(geom.bounds.height)}" fill="${escapeXml(panelBg)}" />`,
    ];

    const href = panelImageHrefMap.get(geom.panelId);
    if (panel && href) {
      const tf = panel.imageTransform ?? { x: 0, y: 0, scale: 1, rotation: 0 };
      const cx = roundCoord(geom.bounds.x + geom.bounds.width / 2);
      const cy = roundCoord(geom.bounds.y + geom.bounds.height / 2);
      const transforms: string[] = [];
      if (tf.x || tf.y) {
        transforms.push(`translate(${roundCoord(tf.x || 0)} ${roundCoord(tf.y || 0)})`);
      }
      if (tf.rotation) {
        transforms.push(`rotate(${roundCoord(tf.rotation)} ${cx} ${cy})`);
      }
      if (tf.scale && tf.scale !== 1) {
        transforms.push(
          `translate(${cx} ${cy}) scale(${roundCoord(tf.scale)}) translate(${roundCoord(-cx)} ${roundCoord(-cy)})`,
        );
      }
      const tfAttr =
        transforms.length > 0 ? ` transform="${transforms.join(" ")}"` : "";

      const needsColoring = style.coloringMode || panel.filter === "coloring";
      let filterAttr = "";
      if (needsColoring && href === panel.imageUrl) {
        filterAttr = ` filter="url(#fumetto-coloring-fallback)"`;
      } else if (!needsColoring && panel.filter === "sepia") {
        filterAttr = ` filter="url(#fumetto-sepia)"`;
      } else if (!needsColoring && panel.filter === "grayscale") {
        filterAttr = ` filter="url(#fumetto-grayscale)"`;
      }

      innerParts.push(
        `<image href="${escapeXml(href)}" x="${roundCoord(geom.bounds.x)}" y="${roundCoord(geom.bounds.y)}" width="${roundCoord(geom.bounds.width)}" height="${roundCoord(geom.bounds.height)}" preserveAspectRatio="xMidYMid slice"${tfAttr}${filterAttr} />`,
      );
    } else if (panel && !panel.imageUrl && panel.mediaState) {
      if (style.showPlaceholders) {
        innerParts.push(buildSvgPanelMediaSkeletonMarkup(panel, geom.bounds));
      }
    } else if (panel && style.showPlaceholders) {
      innerParts.push(buildSvgPlaceholderMarkup(panel, geom.bounds, style));
    }

    if (panel) {
      const toneExport = buildPanelToneSvgExport(
        panel,
        geom.bounds,
        clipId,
        style.coloringMode,
      );
      if (toneExport) {
        defs.push(...toneExport.defs);
        innerParts.push(toneExport.markup);
      }
      const effectExport = buildPanelEffectSvgExport(
        panel,
        geom.bounds,
        clipId,
        style.coloringMode,
      );
      if (effectExport) {
        defs.push(...effectExport.defs);
        innerParts.push(effectExport.markup);
      }
    }

    if (panel?.caption && !style.wordlessMode) {
      innerParts.push(buildSvgCaptionMarkup(panel, geom.bounds, style));
    }

    if (style.showPanelOrder) {
      const bx = roundCoord(geom.bounds.x + 20);
      const by = roundCoord(geom.bounds.y + 20);
      innerParts.push(
        `<g data-panel-order="${geom.readingOrder + 1}"><circle cx="${bx}" cy="${by}" r="12" fill="#18181b" /><text x="${bx}" y="${by}" font-family="${escapeXml(resolveComicFontStack("Nunito Variable"))}" font-size="12" font-weight="700" fill="#ffffff" text-anchor="middle" dominant-baseline="central">${geom.readingOrder + 1}</text></g>`,
      );
    }

    let borderSvg = "";
    if (style.borderStyle !== "none" && style.borderWidth > 0) {
      if (style.borderStyle === "rough") {
        const roughPaths = buildRoughPolygonStrokePaths(
          geom.polygon,
          hashSeed(style.roughSeed, geom.panelId),
          style.borderColor,
          style.borderWidth,
        );
        borderSvg = roughPaths
          .map(
            (d) =>
              `<path d="${d}" fill="none" stroke="${escapeXml(style.borderColor)}" stroke-width="${roundCoord(style.borderWidth)}" stroke-linecap="round" stroke-linejoin="round" />`,
          )
          .join("");
      } else {
        borderSvg = `<path d="${polyPath}" fill="none" stroke="${escapeXml(style.borderColor)}" stroke-width="${roundCoord(style.borderWidth)}" stroke-linejoin="miter" />`;
      }
    }

    panelElements.push(
      `<g data-panel-id="${escapeXml(geom.panelId)}" data-reading-order="${geom.readingOrder + 1}"><g clip-path="url(#${clipId})">${innerParts.join("")}</g>${borderSvg}</g>`,
    );
  }

  // Ink strokes (all 4 brush profiles)
  const inkElements = page.inkStrokes
    .map((stroke) => buildInkStrokeSvgMarkup(stroke, style.coloringMode))
    .filter(Boolean);

  // Stickers
  const stickerElements = [...page.stickers]
    .sort((a, b) => a.zIndex - b.zIndex)
    .map((sticker) => buildSvgStickerMarkup(sticker, style));

  // Bubbles (in wordless mode preserve explicit blank-fill boxes, matching BubbleItem.tsx)
  const bubbleElements = [...page.bubbles]
    .filter((bubble) => !style.wordlessMode || bubble.variant === "blank-fill")
    .sort((a, b) => a.zIndex - b.zIndex)
    .map((bubble) => buildSvgBubbleMarkup(bubble, style));

  // Optional crop marks
  const cropMarks: string[] = [];
  if (style.includeBleed && style.bleedPx > 0) {
    const markLen = Math.min(style.bleedPx * 0.72, 10);
    const gap = Math.max(2, style.bleedPx - markLen);
    const corners: Array<[number, number, number, number]> = [
      [0, 0, -1, -1],
      [format.width, 0, 1, -1],
      [0, format.height, -1, 1],
      [format.width, format.height, 1, 1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      cropMarks.push(
        `<line x1="${roundCoord(cx + dx * gap)}" y1="${roundCoord(cy)}" x2="${roundCoord(cx + dx * (gap + markLen))}" y2="${roundCoord(cy)}" stroke="#52525b" stroke-width="0.75" />`,
        `<line x1="${roundCoord(cx)}" y1="${roundCoord(cy + dy * gap)}" x2="${roundCoord(cx)}" y2="${roundCoord(cy + dy * (gap + markLen))}" stroke="#52525b" stroke-width="0.75" />`,
      );
    }
  }

  const pageGroupOpen =
    style.bleedPx > 0
      ? `<g transform="translate(${style.bleedPx} ${style.bleedPx})">`
      : "<g>";

  const header =
    opts?.includeXmlDeclaration !== false
      ? `<?xml version="1.0" encoding="UTF-8"?>\n`
      : "";

  const svg = [
    header,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${totalHeight}" width="${totalWidth}" height="${totalHeight}" role="img" aria-label="${escapeXml(doc.title || "Comic page")}">`,
    `<defs>${defs.join("")}</defs>`,
    `<rect x="0" y="0" width="${totalWidth}" height="${totalHeight}" fill="${escapeXml(style.pageBackground)}" />`,
    pageGroupOpen,
    `<g data-layer="panels">${panelElements.join("")}</g>`,
    inkElements.length > 0 ? `<g data-layer="ink">${inkElements.join("")}</g>` : "",
    stickerElements.length > 0
      ? `<g data-layer="stickers">${stickerElements.join("")}</g>`
      : "",
    bubbleElements.length > 0
      ? `<g data-layer="bubbles">${bubbleElements.join("")}</g>`
      : "",
    cropMarks.length > 0
      ? `<g data-layer="crop-marks">${cropMarks.join("")}</g>`
      : "",
    `</g>`,
    `</svg>`,
  ].join("");

  const blob =
    typeof Blob !== "undefined"
      ? new Blob([svg], { type: "image/svg+xml;charset=utf-8" })
      : null;
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

  return {
    svg,
    blob,
    dataUrl,
    width: totalWidth,
    height: totalHeight,
  };
}

const FILENAME_CHAR_MAP: Readonly<Record<string, string>> = {
  ł: "l",
  Ł: "L",
  đ: "d",
  Đ: "D",
  ø: "o",
  Ø: "O",
  ß: "ss",
  æ: "ae",
  Æ: "AE",
  œ: "oe",
  Œ: "OE",
};

/**
 * Builds a clean, filesystem-safe export filename with the requested extension.
 */
export function buildExportFilename(
  title: string | undefined,
  extension: string,
  suffix?: string,
): string {
  const raw = (title || "fumetto-comic").trim();
  const mapped = raw.replace(/[łŁđĐøØßæÆœŒ]/g, (ch) => FILENAME_CHAR_MAP[ch] ?? ch);
  const normalized = mapped
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = normalized.length > 0 ? normalized.slice(0, 64) : "fumetto-comic";
  const cleanExt = extension.replace(/^\./, "");
  return suffix ? `${base}-${suffix}.${cleanExt}` : `${base}.${cleanExt}`;
}

/**
 * Triggers a browser file download for a `Blob` or data URL.
 */
export function triggerBrowserDownload(
  source: Blob | string,
  filename: string,
): void {
  if (typeof document === "undefined") {
    throw new Error("triggerBrowserDownload requires a browser DOM environment");
  }
  const link = document.createElement("a");
  let objectUrl: string | null = null;
  if (typeof source === "string") {
    link.href = source;
  } else {
    objectUrl = URL.createObjectURL(source);
    link.href = objectUrl;
  }
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (objectUrl) {
    setTimeout(() => URL.revokeObjectURL(objectUrl!), 1500);
  }
}
