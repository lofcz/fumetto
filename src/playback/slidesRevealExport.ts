import {
  LineCapStyle,
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
} from "@cantoo/pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import rough from "roughjs";
import { resolveComicFontStack } from "@/configs/fonts";
import { getComicTheme, type ComicThemeSpec } from "@/configs/themes";
import { buildBubbleSvg, getDefaultBubbleStyle } from "@/geometry/bubbles";
import { hitTestPanel, resolveFrameTree } from "@/geometry/frameTree";
import { fitTextInBubble } from "@/geometry/textFit";
import { getPageFormat, getPageRect } from "@/model/pageFormats";
import {
  isCrossOriginUrl,
  renderColoringCanvas,
} from "@/playback/coloringFilter";
import type {
  FumettoDocument,
  ComicBubble,
  ComicPage,
  ComicPanel,
  ComicSticker,
  InkStroke,
  Point2D,
  Rect2D,
  ResolvedPanelGeometry,
} from "@/types/comic";

const MM_TO_PT = 72 / 25.4;
const CLASSROOM_16X9_WIDTH_PT = 960;
const CLASSROOM_16X9_HEIGHT_PT = 540;
const DEFAULT_CANVAS_SCALE = 2;
const DEFAULT_JPEG_QUALITY = 0.92;

const roughApi =
  (rough as unknown as { default?: typeof rough }).default ?? rough;

export type RevealStepKind = "panel_art" | "panel_dialogue" | "full_page";

export type UnrevealedPanelStyle = "outline" | "numbered" | "hidden";

export type SlideAspectMode = "page" | "classroom-16x9";

export interface RevealSlideStep {
  /** 0-based slide index in the generated deck. */
  slideIndex: number;
  /** Semantic stage of this classroom reveal step. */
  kind: RevealStepKind;
  /** 0-based index of the active panel being revealed (in LTR reading order). */
  activePanelIndex: number;
  /** ID of the panel being revealed on this step, if any. */
  activePanelId?: string;
  /** Panel IDs whose artwork is revealed on this slide. */
  visiblePanelIds: string[];
  /** Bubble IDs revealed on this slide. */
  visibleBubbleIds: string[];
  /** Panel IDs whose top/bottom caption strips are revealed on this slide. */
  visibleCaptionPanelIds: string[];
  /** Sticker IDs revealed on this slide. */
  visibleStickerIds: string[];
  /** Ink stroke IDs revealed on this slide. */
  visibleInkStrokeIds: string[];
  /** True when this slide displays the entire completed page. */
  isFullPage: boolean;
}

export interface SlidesRevealExportOptions {
  /** Output PDF slide sizing: match comic page physical format or fit 16:9 classroom slides. Default: "page". */
  slideAspect?: SlideAspectMode;
  /** How upcoming unrevealed panels appear on each slide. Default: "outline". */
  unrevealedPanelStyle?: UnrevealedPanelStyle;
  /** Render a subtle slide step progress indicator in the bottom margin. Default: true. */
  showStepIndicator?: boolean;
  /** Browser canvas rasterization multiplier (default: 2). */
  scale?: number;
  /** Image encoding used when rasterizing slides in browser Canvas mode. Default: "png". */
  imageFormat?: "png" | "jpeg";
  /** JPEG quality in (0..1] when imageFormat === "jpeg". Default: 0.92. */
  jpegQuality?: number;
  /** Override coloring-page line-art mode (defaults to doc.styleOptions.coloringMode or theme.forceColoringMode). */
  coloringMode?: boolean;
  /** Override wordless mode (defaults to doc.styleOptions.wordlessMode). */
  wordlessMode?: boolean;
  /** Override worksheet blank-bubbles mode (defaults to doc.styleOptions.worksheetBlankBubbles). */
  worksheetBlankBubbles?: boolean;
  /** Highlight the newly revealed panel with a subtle ink focus ring. Default: false. */
  highlightActivePanel?: boolean;
  /** Optional custom TTF/OTF font bytes for headless vector PDF fallback (enables full CS/SK/PL diacritics without DOM). */
  fontBytes?: Uint8Array;
  /** Force canvas or vector rendering mode ("auto" picks canvas in browser, vector in headless Node/tests). Default: "auto". */
  renderMode?: "auto" | "canvas" | "vector";
  /** Progress callback receiving a value in [0, 1]. */
  onProgress?: (progress: number) => void;
  /** Optional callback invoked when a panel image cannot be exported (e.g. blocked by cross-origin CORS). */
  onImageWarning?: (warning: {
    panelId: string;
    url: string;
    reason: "cors_or_load_failed";
  }) => void;
  /** Optional AbortSignal to cancel PDF generation cleanly. */
  signal?: AbortSignal;
}

interface ParsedColor {
  r: number;
  g: number;
  b: number;
  a: number;
  isNone: boolean;
}

interface SlideLayoutMetrics {
  pdfWidthPt: number;
  pdfHeightPt: number;
  contentXPt: number;
  contentYPt: number;
  contentWidthPt: number;
  contentHeightPt: number;
  pageWidthPx: number;
  pageHeightPx: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function createAbortError(message = "Classroom reveal PDF export aborted"): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException(message, "AbortError");
  }
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function hasBrowserCanvas2d(): boolean {
  if (
    typeof document === "undefined" ||
    typeof document.createElement !== "function"
  ) {
    return false;
  }
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      canvas &&
        typeof canvas.getContext === "function" &&
        canvas.getContext("2d") &&
        typeof Path2D !== "undefined",
    );
  } catch {
    return false;
  }
}

function parseCssColor(input: string | undefined, fallback = "#18181b"): ParsedColor {
  const raw = (input ?? fallback).trim().toLowerCase();
  if (!raw || raw === "none" || raw === "transparent") {
    return { r: 0, g: 0, b: 0, a: 0, isNone: true };
  }

  if (raw.startsWith("#")) {
    const hex = raw.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return { r: r / 255, g: g / 255, b: b / 255, a: clamp(a, 0, 1), isNone: a <= 0 };
      }
    } else if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return { r: r / 255, g: g / 255, b: b / 255, a: clamp(a, 0, 1), isNone: a <= 0 };
      }
    }
  }

  const rgbMatch = raw.match(
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/,
  );
  if (rgbMatch) {
    const r = clamp(Number(rgbMatch[1]) / 255, 0, 1);
    const g = clamp(Number(rgbMatch[2]) / 255, 0, 1);
    const b = clamp(Number(rgbMatch[3]) / 255, 0, 1);
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith("%")
        ? clamp(parseFloat(rgbMatch[4]) / 100, 0, 1)
        : clamp(parseFloat(rgbMatch[4]), 0, 1);
    }
    return { r, g, b, a, isNone: a <= 0 };
  }

  if (fallback !== "#18181b") {
    return parseCssColor(fallback, "#18181b");
  }
  return { r: 24 / 255, g: 24 / 255, b: 27 / 255, a: 1, isNone: false };
}

function toPdfRgb(color: ParsedColor): RGB {
  return rgb(clamp(color.r, 0, 1), clamp(color.g, 0, 1), clamp(color.b, 0, 1));
}

function isDarkColor(color: ParsedColor): boolean {
  const lum = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
  return lum < 0.4;
}

function rectIntersectionArea(a: Rect2D, b: Rect2D): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 <= x0 || y1 <= y0) return 0;
  return (x1 - x0) * (y1 - y0);
}

function resolveItemPanelId(
  explicitPanelId: string | undefined,
  itemRect: Rect2D,
  panels: readonly ResolvedPanelGeometry[],
  validPanelIds: ReadonlySet<string>,
): string | null {
  if (explicitPanelId && validPanelIds.has(explicitPanelId)) {
    return explicitPanelId;
  }

  const center: Point2D = {
    x: itemRect.x + itemRect.width / 2,
    y: itemRect.y + itemRect.height / 2,
  };
  const hit = hitTestPanel(center, panels);
  if (hit) {
    return hit.panelId;
  }

  let bestPanelId: string | null = null;
  let bestOverlap = 0;
  for (const panel of panels) {
    const overlap = rectIntersectionArea(itemRect, panel.bounds);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestPanelId = panel.panelId;
    }
  }
  return bestOverlap > 0 ? bestPanelId : null;
}

function getInkStrokeBounds(stroke: InkStroke): Rect2D {
  if (stroke.points.length === 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of stroke.points) {
    if (pt[0] < minX) minX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] > maxY) maxY = pt[1];
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Computes the deterministic Classroom Reveal progression for a comic page in strict
 * Western/European LTR reading order:
 * Panel 1 art only -> Panel 1 + dialogue -> Panel 1-2 art only -> Panel 1-2 + dialogue -> ... -> Full Page.
 */
export function buildRevealSteps(
  page: ComicPage,
  doc: FumettoDocument,
  opts?: Pick<SlidesRevealExportOptions, "wordlessMode">,
): RevealSlideStep[] {
  const pageRect = getPageRect(doc.format);
  const resolvedPanels = resolveFrameTree(page.frameTree, {
    pageRect,
    margin: page.margin,
    gutter: page.gutter,
    sortReadingOrder: true,
  });

  const wordlessMode = opts?.wordlessMode ?? doc.styleOptions.wordlessMode;
  const validPanelIds = new Set(resolvedPanels.map((p) => p.panelId));

  const bubblesByPanel = new Map<string, string[]>();
  const unattachedBubbleIds: string[] = [];

  for (const panel of resolvedPanels) {
    bubblesByPanel.set(panel.panelId, []);
  }

  for (const bubble of page.bubbles) {
    const owner = resolveItemPanelId(
      bubble.panelId,
      { x: bubble.x, y: bubble.y, width: bubble.width, height: bubble.height },
      resolvedPanels,
      validPanelIds,
    );
    if (owner) {
      bubblesByPanel.get(owner)!.push(bubble.id);
    } else {
      unattachedBubbleIds.push(bubble.id);
    }
  }

  const stickersByPanel = new Map<string, string[]>();
  const unattachedStickerIds: string[] = [];
  for (const panel of resolvedPanels) {
    stickersByPanel.set(panel.panelId, []);
  }
  for (const sticker of page.stickers) {
    const owner = resolveItemPanelId(
      sticker.panelId,
      { x: sticker.x, y: sticker.y, width: sticker.width, height: sticker.height },
      resolvedPanels,
      validPanelIds,
    );
    if (owner) {
      stickersByPanel.get(owner)!.push(sticker.id);
    } else {
      unattachedStickerIds.push(sticker.id);
    }
  }

  const strokesByPanel = new Map<string, string[]>();
  const unattachedStrokeIds: string[] = [];
  for (const panel of resolvedPanels) {
    strokesByPanel.set(panel.panelId, []);
  }
  for (const stroke of page.inkStrokes) {
    const owner = resolveItemPanelId(
      stroke.panelId,
      getInkStrokeBounds(stroke),
      resolvedPanels,
      validPanelIds,
    );
    if (owner) {
      strokesByPanel.get(owner)!.push(stroke.id);
    } else {
      unattachedStrokeIds.push(stroke.id);
    }
  }

  const allPanelIds = resolvedPanels.map((p) => p.panelId);
  const allVisibleBubbleIds = wordlessMode ? [] : page.bubbles.map((b) => b.id);
  const allCaptionPanelIds = wordlessMode
    ? []
    : resolvedPanels
        .filter((p) => Boolean(page.panels[p.panelId]?.caption?.trim()))
        .map((p) => p.panelId);
  const allStickerIds = page.stickers.map((s) => s.id);
  const allStrokeIds = page.inkStrokes.map((s) => s.id);

  if (resolvedPanels.length === 0) {
    return [
      {
        slideIndex: 0,
        kind: "full_page",
        activePanelIndex: 0,
        visiblePanelIds: [],
        visibleBubbleIds: allVisibleBubbleIds,
        visibleCaptionPanelIds: [],
        visibleStickerIds: allStickerIds,
        visibleInkStrokeIds: allStrokeIds,
        isFullPage: true,
      },
    ];
  }

  const steps: RevealSlideStep[] = [];
  const revealedPanelIds: string[] = [];
  const revealedBubbleIds: string[] = [];
  const revealedCaptionPanelIds: string[] = [];
  const revealedStickerIds: string[] = [];
  const revealedStrokeIds: string[] = [];

  for (let i = 0; i < resolvedPanels.length; i++) {
    const panelGeom = resolvedPanels[i];
    const panelId = panelGeom.panelId;
    const panelData = page.panels[panelId];

    revealedPanelIds.push(panelId);
    revealedStickerIds.push(...(stickersByPanel.get(panelId) ?? []));
    revealedStrokeIds.push(...(strokesByPanel.get(panelId) ?? []));

    // Step A: Reveal panel artwork (previous panels keep their dialogue; active panel dialogue stays hidden).
    steps.push({
      slideIndex: steps.length,
      kind: "panel_art",
      activePanelIndex: i,
      activePanelId: panelId,
      visiblePanelIds: [...revealedPanelIds],
      visibleBubbleIds: [...revealedBubbleIds],
      visibleCaptionPanelIds: [...revealedCaptionPanelIds],
      visibleStickerIds: [...revealedStickerIds],
      visibleInkStrokeIds: [...revealedStrokeIds],
      isFullPage: false,
    });

    // Step B: Reveal active panel's dialogue bubbles and/or panel caption strip.
    const panelBubbles = wordlessMode ? [] : (bubblesByPanel.get(panelId) ?? []);
    const hasCaption = !wordlessMode && Boolean(panelData?.caption?.trim());

    if (panelBubbles.length > 0 || hasCaption) {
      revealedBubbleIds.push(...panelBubbles);
      if (hasCaption) {
        revealedCaptionPanelIds.push(panelId);
      }
      steps.push({
        slideIndex: steps.length,
        kind: "panel_dialogue",
        activePanelIndex: i,
        activePanelId: panelId,
        visiblePanelIds: [...revealedPanelIds],
        visibleBubbleIds: [...revealedBubbleIds],
        visibleCaptionPanelIds: [...revealedCaptionPanelIds],
        visibleStickerIds: [...revealedStickerIds],
        visibleInkStrokeIds: [...revealedStrokeIds],
        isFullPage: false,
      });
    }
  }

  const hasUnattachedItems =
    (!wordlessMode && unattachedBubbleIds.length > 0) ||
    unattachedStickerIds.length > 0 ||
    unattachedStrokeIds.length > 0;

  const lastStep = steps[steps.length - 1];
  const lastStepIsAlreadyComplete =
    Boolean(lastStep) &&
    !hasUnattachedItems &&
    lastStep.visiblePanelIds.length === allPanelIds.length &&
    lastStep.visibleBubbleIds.length === allVisibleBubbleIds.length &&
    lastStep.visibleCaptionPanelIds.length === allCaptionPanelIds.length &&
    lastStep.visibleStickerIds.length === allStickerIds.length &&
    lastStep.visibleInkStrokeIds.length === allStrokeIds.length;

  if (lastStepIsAlreadyComplete && lastStep) {
    lastStep.isFullPage = true;
  } else {
    steps.push({
      slideIndex: steps.length,
      kind: "full_page",
      activePanelIndex: Math.max(0, resolvedPanels.length - 1),
      activePanelId: resolvedPanels[resolvedPanels.length - 1]?.panelId,
      visiblePanelIds: allPanelIds,
      visibleBubbleIds: allVisibleBubbleIds,
      visibleCaptionPanelIds: allCaptionPanelIds,
      visibleStickerIds: allStickerIds,
      visibleInkStrokeIds: allStrokeIds,
      isFullPage: true,
    });
  }

  return steps;
}

function computeSlideLayoutMetrics(
  doc: FumettoDocument,
  slideAspect: SlideAspectMode,
): SlideLayoutMetrics {
  const format = getPageFormat(doc.format);
  const pageWidthPx = format.width;
  const pageHeightPx = format.height;

  if (slideAspect === "classroom-16x9") {
    const pdfWidthPt = CLASSROOM_16X9_WIDTH_PT;
    const pdfHeightPt = CLASSROOM_16X9_HEIGHT_PT;
    const padPt = 18;
    const maxW = pdfWidthPt - padPt * 2;
    const maxH = pdfHeightPt - padPt * 2;
    const scale = Math.min(maxW / pageWidthPx, maxH / pageHeightPx);
    const contentWidthPt = pageWidthPx * scale;
    const contentHeightPt = pageHeightPx * scale;
    return {
      pdfWidthPt,
      pdfHeightPt,
      contentXPt: (pdfWidthPt - contentWidthPt) / 2,
      contentYPt: (pdfHeightPt - contentHeightPt) / 2,
      contentWidthPt,
      contentHeightPt,
      pageWidthPx,
      pageHeightPx,
    };
  }

  const pdfWidthPt = format.printWidthMm * MM_TO_PT;
  const pdfHeightPt = format.printHeightMm * MM_TO_PT;
  return {
    pdfWidthPt,
    pdfHeightPt,
    contentXPt: 0,
    contentYPt: 0,
    contentWidthPt: pdfWidthPt,
    contentHeightPt: pdfHeightPt,
    pageWidthPx,
    pageHeightPx,
  };
}

function polygonToSvgPath(polygon: readonly Point2D[]): string {
  if (polygon.length === 0) return "";
  const parts: string[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i];
    const cmd = i === 0 ? "M" : "L";
    parts.push(`${cmd} ${Math.round(p.x * 100) / 100} ${Math.round(p.y * 100) / 100}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

function parseDashArray(dasharray?: string): number[] {
  if (!dasharray) return [];
  return dasharray
    .split(/[\s,]+/)
    .map((part) => Number(part))
    .filter((n) => Number.isFinite(n) && n > 0);
}

// ---------------------------------------------------------------------------
// Browser Canvas 2D High-DPI Slide Renderer
// ---------------------------------------------------------------------------

interface LoadedPanelAsset {
  source: HTMLImageElement | HTMLCanvasElement;
  width: number;
  height: number;
  needsCssColoringFallback?: boolean;
}

function loadHtmlImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (isCrossOriginUrl(url)) {
      img.crossOrigin = "anonymous";
    }
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function preloadBrowserPanelAssets(
  page: ComicPage,
  globalColoringMode: boolean,
  coloringStyle: "coloring" | "comic-halftone",
  signal?: AbortSignal,
  onImageWarning?: SlidesRevealExportOptions["onImageWarning"],
): Promise<Map<string, LoadedPanelAsset>> {
  const assets = new Map<string, LoadedPanelAsset>();
  const panels = Object.values(page.panels);

  // Deduplicate image URL loads while preserving per-panel coloring filter variants.
  const rawImageCache = new Map<string, HTMLImageElement | null>();

  for (const panel of panels) {
    assertNotAborted(signal);
    const url = panel.imageUrl?.trim();
    if (!url) continue;

    let img = rawImageCache.get(url);
    if (img === undefined) {
      img = await loadHtmlImage(url);
      rawImageCache.set(url, img);
    }
    if (!img) {
      console.warn(
        `[Fumetto] Slides PDF export skipped image for panel "${panel.id}" because it could not be loaded with CORS: ${url}`,
      );
      onImageWarning?.({
        panelId: panel.id,
        url,
        reason: "cors_or_load_failed",
      });
      continue;
    }

    const useColoring = globalColoringMode || panel.filter === "coloring";
    if (useColoring) {
      try {
        const colored = renderColoringCanvas(img, {
          style: coloringStyle,
          cacheKey: url,
          sourceUrl: url,
          maxDimension: 1600,
        });
        assets.set(panel.id, {
          source: colored,
          width: colored.width,
          height: colored.height,
        });
        continue;
      } catch {
        // Fall through to CSS coloring filter fallback if pixel read is blocked.
        assets.set(panel.id, {
          source: img,
          width: img.naturalWidth || img.width || 1,
          height: img.naturalHeight || img.height || 1,
          needsCssColoringFallback: true,
        });
        continue;
      }
    }

    assets.set(panel.id, {
      source: img,
      width: img.naturalWidth || img.width || 1,
      height: img.naturalHeight || img.height || 1,
    });
  }

  return assets;
}

function tracePolygonPath2d(ctx: CanvasRenderingContext2D, polygon: readonly Point2D[]): void {
  if (polygon.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(polygon[0].x, polygon[0].y);
  for (let i = 1; i < polygon.length; i++) {
    ctx.lineTo(polygon[i].x, polygon[i].y);
  }
  ctx.closePath();
}

function drawRoughPolygonStroke(
  ctx: CanvasRenderingContext2D,
  polygon: readonly Point2D[],
  strokeColor: string,
  strokeWidth: number,
  seed: number,
): void {
  const svgPath = polygonToSvgPath(polygon);
  if (!svgPath) return;
  const generator = roughApi.generator();
  const drawable = generator.path(svgPath, {
    seed,
    roughness: 1.25,
    bowing: 1.05,
    stroke: strokeColor,
    strokeWidth,
    fill: undefined,
  });
  const infos = generator.toPaths(drawable);
  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const info of infos) {
    if (!info.d) continue;
    ctx.stroke(new Path2D(info.d));
  }
  ctx.restore();
}

function drawPanelImageCover(
  ctx: CanvasRenderingContext2D,
  asset: LoadedPanelAsset,
  panel: ComicPanel,
  bounds: Rect2D,
  globalColoringMode: boolean,
): void {
  const { width: imgW, height: imgH, source } = asset;
  if (imgW <= 0 || imgH <= 0 || bounds.width <= 0 || bounds.height <= 0) {
    return;
  }

  const coverScale = Math.max(bounds.width / imgW, bounds.height / imgH);
  const drawW = imgW * coverScale;
  const drawH = imgH * coverScale;
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const tf = panel.imageTransform ?? { x: 0, y: 0, scale: 1, rotation: 0 };
  const userScale = Number.isFinite(tf.scale) && tf.scale > 0 ? tf.scale : 1;
  const userX = Number.isFinite(tf.x) ? tf.x : 0;
  const userY = Number.isFinite(tf.y) ? tf.y : 0;
  const userRot = Number.isFinite(tf.rotation) ? tf.rotation : 0;

  ctx.save();
  if (asset.needsCssColoringFallback) {
    ctx.filter = "grayscale(1) contrast(2.3) brightness(1.08)";
  } else if (!globalColoringMode) {
    if (panel.filter === "sepia") {
      ctx.filter = "sepia(0.85)";
    } else if (panel.filter === "grayscale") {
      ctx.filter = "grayscale(1)";
    }
  }
  ctx.translate(cx + userX, cy + userY);
  if (Math.abs(userRot) > 1e-4) {
    ctx.rotate((userRot * Math.PI) / 180);
  }
  ctx.scale(userScale, userScale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

function drawPanelCaptionCanvas(
  ctx: CanvasRenderingContext2D,
  caption: string,
  position: "top" | "bottom",
  bounds: Rect2D,
  theme: ComicThemeSpec,
): void {
  const trimmed = caption.trim();
  if (!trimmed) return;

  const fontSize = Math.max(11, Math.min(14, theme.defaultFontSize - 2));
  const padX = 10;
  const padY = 6;
  const maxWidth = Math.max(24, bounds.width - padX * 2);
  const fit = fitTextInBubble(trimmed, { x: 0, y: 0, width: maxWidth, height: Math.max(28, bounds.height * 0.34) }, {
    fontFamily: "Nunito",
    fontWeight: 600,
    preferredFontSize: fontSize,
    minFontSize: 9,
    maxFontSize: fontSize,
    lineHeightRatio: 1.22,
  });

  const stripHeight = Math.min(
    bounds.height * 0.4,
    Math.max(24, fit.measuredHeight + padY * 2),
  );
  const stripY = position === "top" ? bounds.y : bounds.y + bounds.height - stripHeight;

  ctx.save();
  ctx.fillStyle = theme.captionFill;
  ctx.fillRect(bounds.x, stripY, bounds.width, stripHeight);

  ctx.strokeStyle = theme.borderColor;
  ctx.lineWidth = Math.max(1, theme.borderWidth * 0.75);
  ctx.beginPath();
  const dividerY = position === "top" ? stripY + stripHeight : stripY;
  ctx.moveTo(bounds.x, dividerY);
  ctx.lineTo(bounds.x + bounds.width, dividerY);
  ctx.stroke();

  ctx.fillStyle = theme.captionTextColor;
  ctx.font = `600 ${fit.fontSize}px ${resolveComicFontStack("Nunito")}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";

  const totalTextHeight = fit.lines.length * fit.lineHeight;
  const startY = stripY + (stripHeight - totalTextHeight) / 2 + fit.lineHeight / 2;
  for (let i = 0; i < fit.lines.length; i++) {
    ctx.fillText(fit.lines[i], bounds.x + padX, startY + i * fit.lineHeight);
  }
  ctx.restore();
}

function drawBubbleCanvas(
  ctx: CanvasRenderingContext2D,
  bubble: ComicBubble,
  doc: FumettoDocument,
  worksheetBlankBubbles: boolean,
): void {
  const defaults = getDefaultBubbleStyle(bubble.variant, doc.themeId);
  const svg = buildBubbleSvg(bubble, {
    themeId: doc.themeId,
    worksheetBlankBubbles,
    roughOverride: bubble.rough,
  });

  const cx = bubble.x + bubble.width / 2;
  const cy = bubble.y + bubble.height / 2;
  const rotation = Number.isFinite(bubble.rotation) ? bubble.rotation ?? 0 : 0;

  ctx.save();
  if (Math.abs(rotation) > 1e-4) {
    ctx.translate(cx, cy);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  const hasFill = svg.fill !== "none" && svg.fill !== "transparent";
  const hasStroke =
    svg.stroke !== "none" && svg.stroke !== "transparent" && svg.strokeWidth > 0;
  const dash = parseDashArray(svg.strokeDasharray);

  if (svg.roughPaths) {
    if (hasFill) {
      ctx.fillStyle = svg.fill;
      ctx.fill(new Path2D(svg.roughPaths.fillPath ?? svg.combinedPath));
    }
    if (hasStroke) {
      ctx.strokeStyle = svg.stroke;
      ctx.lineWidth = svg.strokeWidth;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (dash.length > 0) ctx.setLineDash(dash);
      ctx.stroke(new Path2D(svg.roughPaths.strokePath));
      ctx.setLineDash([]);
    }
  } else if (svg.combinedPath) {
    const path = new Path2D(svg.combinedPath);
    if (hasFill) {
      ctx.fillStyle = svg.fill;
      ctx.fill(path);
    }
    if (hasStroke) {
      ctx.strokeStyle = svg.stroke;
      ctx.lineWidth = svg.strokeWidth;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      if (dash.length > 0) ctx.setLineDash(dash);
      ctx.stroke(path);
      ctx.setLineDash([]);
    }
  }

  // Secondary accent paths (double-border inset, sticky-note fold, ribbon ticks, focus rays)
  if (svg.accentPaths && svg.accentPaths.length > 0 && hasStroke) {
    ctx.save();
    ctx.strokeStyle = svg.stroke;
    ctx.lineWidth = Math.max(1, svg.strokeWidth * 0.78);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (dash.length > 0) ctx.setLineDash(dash);
    for (const accentD of svg.accentPaths) {
      ctx.stroke(new Path2D(accentD));
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Thought tail dots
  if (svg.thoughtDots.length > 0) {
    for (const dot of svg.thoughtDots) {
      ctx.beginPath();
      ctx.ellipse(dot.cx, dot.cy, dot.rx ?? dot.r, dot.ry ?? dot.r, 0, 0, Math.PI * 2);
      if (hasFill) {
        ctx.fillStyle = svg.fill;
        ctx.fill();
      }
      if (hasStroke) {
        ctx.strokeStyle = svg.stroke;
        ctx.lineWidth = Math.max(1.2, svg.strokeWidth * 0.9);
        ctx.stroke();
      }
    }
  }

  // Worksheet blank-fill guide lines
  if (svg.guideLinesY && svg.guideLinesY.length > 0) {
    ctx.save();
    ctx.strokeStyle = svg.stroke === "none" ? "#71717a" : svg.stroke;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    const leftX = svg.textBox.x + 4;
    const rightX = svg.textBox.x + svg.textBox.width - 4;
    for (const gy of svg.guideLinesY) {
      ctx.beginPath();
      ctx.moveTo(leftX, gy);
      ctx.lineTo(rightX, gy);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Bubble text (hidden in worksheet blank-bubble mode for non-SFX bubbles)
  const hideText =
    (worksheetBlankBubbles && bubble.variant !== "sfx") ||
    bubble.variant === "blank-fill";
  const text = hideText ? "" : bubble.text.trim();

  if (text.length > 0) {
    const fontFamily = bubble.fontFamily ?? doc.styleOptions.defaultFontFamily ?? defaults.fontFamily;
    const fontWeight = bubble.fontWeight ?? defaults.fontWeight;
    const preferredFontSize = bubble.fontSize ?? defaults.fontSize;
    const textAlign = bubble.textAlign ?? defaults.textAlign;

    const fit = fitTextInBubble(text, svg.textBox, {
      fontFamily,
      fontWeight,
      preferredFontSize,
      maxFontSize: Math.max(preferredFontSize, 24),
      minFontSize: 9,
      lineHeightRatio: 1.24,
    });

    ctx.font = `${fontWeight} ${fit.fontSize}px ${resolveComicFontStack(fontFamily)}`;
    ctx.textAlign = textAlign;
    ctx.textBaseline = "middle";

    const anchorX =
      textAlign === "left"
        ? svg.textBox.x
        : textAlign === "right"
          ? svg.textBox.x + svg.textBox.width
          : svg.textBox.x + svg.textBox.width / 2;

    const totalTextH = fit.lines.length * fit.lineHeight;
    const firstLineY =
      svg.textBox.y + (svg.textBox.height - totalTextH) / 2 + fit.lineHeight / 2;

    for (let i = 0; i < fit.lines.length; i++) {
      const lineY = firstLineY + i * fit.lineHeight;
      if (bubble.variant === "sfx") {
        ctx.save();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = Math.max(3, fit.fontSize * 0.16);
        ctx.lineJoin = "round";
        ctx.strokeText(fit.lines[i], anchorX, lineY);
        ctx.restore();
      }
      ctx.fillStyle = svg.textColor;
      ctx.fillText(fit.lines[i], anchorX, lineY);
    }
  }

  ctx.restore();
}

function drawInkStrokeCanvas(ctx: CanvasRenderingContext2D, stroke: InkStroke): void {
  if (stroke.points.length === 0) return;
  ctx.save();
  ctx.strokeStyle = stroke.color || "#18181b";
  ctx.fillStyle = stroke.color || "#18181b";
  ctx.globalAlpha = clamp(stroke.opacity ?? 1, 0, 1);
  ctx.lineWidth = Math.max(1, stroke.size || 2);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (stroke.points.length === 1) {
    const [px, py] = stroke.points[0];
    ctx.beginPath();
    ctx.arc(px, py, Math.max(0.5, (stroke.size || 2) / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(stroke.points[0][0], stroke.points[0][1]);
  for (let i = 1; i < stroke.points.length - 1; i++) {
    const [x0, y0] = stroke.points[i];
    const [x1, y1] = stroke.points[i + 1];
    ctx.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  const last = stroke.points[stroke.points.length - 1];
  ctx.lineTo(last[0], last[1]);
  ctx.stroke();
  ctx.restore();
}

function drawStickerCanvas(
  ctx: CanvasRenderingContext2D,
  sticker: ComicSticker,
  theme: ComicThemeSpec,
): void {
  const cx = sticker.x + sticker.width / 2;
  const cy = sticker.y + sticker.height / 2;
  const rx = Math.max(4, sticker.width / 2);
  const ry = Math.max(4, sticker.height / 2);
  const rotation = Number.isFinite(sticker.rotation) ? sticker.rotation ?? 0 : 0;
  const fillColor = sticker.color || theme.captionFill;

  ctx.save();
  if (Math.abs(rotation) > 1e-4) {
    ctx.translate(cx, cy);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  ctx.fillStyle = fillColor;
  ctx.strokeStyle = theme.borderColor;
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";

  const kind = sticker.kind.toLowerCase();
  if (kind.includes("star") || kind.includes("burst")) {
    const spikes = kind.includes("burst") ? 10 : 5;
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const rScale = i % 2 === 0 ? 1 : 0.48;
      const angle = (i * Math.PI) / spikes - Math.PI / 2;
      const px = cx + Math.cos(angle) * rx * rScale;
      const py = cy + Math.sin(angle) * ry * rScale;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    const radius = Math.min(rx, ry, 10);
    ctx.beginPath();
    ctx.roundRect(sticker.x, sticker.y, sticker.width, sticker.height, radius);
    ctx.fill();
    ctx.stroke();
  }

  if (sticker.label?.trim()) {
    const fontSize = clamp(Math.min(sticker.height * 0.42, 16), 9, 18);
    ctx.fillStyle = theme.bubbleTextColor;
    ctx.font = `700 ${fontSize}px ${resolveComicFontStack(theme.defaultFontFamily)}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(sticker.label.trim(), cx, cy, Math.max(12, sticker.width - 8));
  }

  ctx.restore();
}

function drawStepIndicatorCanvas(
  ctx: CanvasRenderingContext2D,
  stepIndex: number,
  totalSteps: number,
  pageWidth: number,
  pageHeight: number,
  pageBg: string,
): void {
  if (totalSteps <= 1) return;
  const dark = isDarkColor(parseCssColor(pageBg, "#ffffff"));
  const activeColor = dark ? "rgba(248, 250, 252, 0.78)" : "rgba(24, 24, 27, 0.65)";
  const inactiveColor = dark ? "rgba(248, 250, 252, 0.24)" : "rgba(24, 24, 27, 0.18)";

  const y = pageHeight - 10;
  const maxDots = Math.min(totalSteps, 18);

  ctx.save();
  if (totalSteps <= maxDots) {
    const dotRadius = 2.6;
    const spacing = 10;
    const totalW = (totalSteps - 1) * spacing;
    const startX = (pageWidth - totalW) / 2;
    for (let i = 0; i < totalSteps; i++) {
      ctx.beginPath();
      ctx.arc(startX + i * spacing, y, i === stepIndex ? dotRadius * 1.25 : dotRadius, 0, Math.PI * 2);
      ctx.fillStyle = i <= stepIndex ? activeColor : inactiveColor;
      ctx.fill();
    }
  } else {
    const barW = Math.min(220, pageWidth * 0.35);
    const barH = 4;
    const barX = (pageWidth - barW) / 2;
    ctx.fillStyle = inactiveColor;
    ctx.beginPath();
    ctx.roundRect(barX, y - barH / 2, barW, barH, 2);
    ctx.fill();
    ctx.fillStyle = activeColor;
    ctx.beginPath();
    ctx.roundRect(barX, y - barH / 2, barW * ((stepIndex + 1) / totalSteps), barH, 2);
    ctx.fill();
  }
  ctx.restore();
}

function renderRevealSlideToCanvas(
  ctx: CanvasRenderingContext2D,
  page: ComicPage,
  doc: FumettoDocument,
  theme: ComicThemeSpec,
  resolvedPanels: readonly ResolvedPanelGeometry[],
  step: RevealSlideStep,
  totalSteps: number,
  assets: ReadonlyMap<string, LoadedPanelAsset>,
  opts: {
    pageWidth: number;
    pageHeight: number;
    scale: number;
    coloringMode: boolean;
    worksheetBlankBubbles: boolean;
    unrevealedPanelStyle: UnrevealedPanelStyle;
    showStepIndicator: boolean;
    highlightActivePanel: boolean;
  },
): void {
  const { pageWidth, pageHeight, scale } = opts;
  const pageBg = page.backgroundColor || theme.pageBg || "#ffffff";
  const darkPage = isDarkColor(parseCssColor(pageBg, "#ffffff"));

  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, pageWidth, pageHeight);

  // 1. Page background
  ctx.fillStyle = pageBg;
  ctx.fillRect(0, 0, pageWidth, pageHeight);

  const visiblePanels = new Set(step.visiblePanelIds);
  const visibleBubbles = new Set(step.visibleBubbleIds);
  const visibleCaptions = new Set(step.visibleCaptionPanelIds);
  const visibleStickers = new Set(step.visibleStickerIds);
  const visibleStrokes = new Set(step.visibleInkStrokeIds);

  const borderStyle = doc.styleOptions.borderStyle ?? theme.borderStyle;
  const borderWidth = doc.styleOptions.borderWidth ?? theme.borderWidth;
  const borderColor = doc.styleOptions.borderColor || theme.borderColor;
  const roughSeed = doc.styleOptions.roughSeed ?? 1;

  // 2. Panels (in LTR reading order)
  for (let i = 0; i < resolvedPanels.length; i++) {
    const geom = resolvedPanels[i];
    const panel = page.panels[geom.panelId];
    const isRevealed = visiblePanels.has(geom.panelId);

    if (!isRevealed) {
      if (opts.unrevealedPanelStyle === "hidden") continue;

      ctx.save();
      tracePolygonPath2d(ctx, geom.polygon);
      ctx.fillStyle = darkPage
        ? "rgba(248, 250, 252, 0.04)"
        : "rgba(24, 24, 27, 0.025)";
      ctx.fill();
      ctx.strokeStyle = darkPage
        ? "rgba(248, 250, 252, 0.22)"
        : "rgba(24, 24, 27, 0.16)";
      ctx.lineWidth = Math.max(1.2, borderWidth * 0.65);
      ctx.setLineDash([7, 6]);
      ctx.stroke();
      ctx.setLineDash([]);

      if (opts.unrevealedPanelStyle === "numbered") {
        const cx = geom.bounds.x + geom.bounds.width / 2;
        const cy = geom.bounds.y + geom.bounds.height / 2;
        ctx.fillStyle = darkPage
          ? "rgba(248, 250, 252, 0.28)"
          : "rgba(24, 24, 27, 0.24)";
        ctx.font = `700 28px ${resolveComicFontStack("Nunito")}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(i + 1), cx, cy);
      }
      ctx.restore();
      continue;
    }

    // Revealed panel fill + clipped artwork + caption strip
    ctx.save();
    tracePolygonPath2d(ctx, geom.polygon);
    ctx.fillStyle = panel?.backgroundColor || theme.panelBg || "#ffffff";
    ctx.fill();
    ctx.clip();

    const asset = assets.get(geom.panelId);
    if (asset && panel) {
      drawPanelImageCover(ctx, asset, panel, geom.bounds, opts.coloringMode);
    }

    if (panel?.caption?.trim() && visibleCaptions.has(geom.panelId)) {
      drawPanelCaptionCanvas(
        ctx,
        panel.caption,
        panel.captionPosition ?? "bottom",
        geom.bounds,
        theme,
      );
    }
    ctx.restore();

    // Panel border
    if (borderStyle !== "none" && borderWidth > 0) {
      if (borderStyle === "rough") {
        drawRoughPolygonStroke(ctx, geom.polygon, borderColor, borderWidth, roughSeed + i * 17);
      } else {
        ctx.save();
        tracePolygonPath2d(ctx, geom.polygon);
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = borderWidth;
        ctx.lineJoin = "miter";
        ctx.stroke();
        ctx.restore();
      }
    }

    // Optional active panel focus ring
    if (
      opts.highlightActivePanel &&
      !step.isFullPage &&
      step.activePanelId === geom.panelId
    ) {
      ctx.save();
      tracePolygonPath2d(ctx, geom.polygon);
      ctx.strokeStyle = darkPage ? "rgba(250, 204, 21, 0.75)" : "rgba(24, 24, 27, 0.28)";
      ctx.lineWidth = Math.max(4, borderWidth * 2.2);
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3. Revealed freehand ink strokes
  for (const stroke of page.inkStrokes) {
    if (visibleStrokes.has(stroke.id)) {
      drawInkStrokeCanvas(ctx, stroke);
    }
  }

  // 4. Revealed stickers (sorted by zIndex)
  const orderedStickers = page.stickers
    .filter((s) => visibleStickers.has(s.id))
    .sort((a, b) => a.zIndex - b.zIndex);
  for (const sticker of orderedStickers) {
    drawStickerCanvas(ctx, sticker, theme);
  }

  // 5. Revealed bubbles (sorted by zIndex)
  const orderedBubbles = page.bubbles
    .filter((b) => visibleBubbles.has(b.id))
    .sort((a, b) => a.zIndex - b.zIndex);
  for (const bubble of orderedBubbles) {
    drawBubbleCanvas(ctx, bubble, doc, opts.worksheetBlankBubbles);
  }

  // 6. Optional classroom step indicator
  if (opts.showStepIndicator) {
    drawStepIndicatorCanvas(ctx, step.slideIndex, totalSteps, pageWidth, pageHeight, pageBg);
  }

  ctx.restore();
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(",");
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function canvasToEncodedBytes(
  canvas: HTMLCanvasElement,
  format: "png" | "jpeg",
  jpegQuality: number,
): Promise<Uint8Array> {
  const mime = format === "jpeg" ? "image/jpeg" : "image/png";
  if (typeof canvas.toBlob === "function") {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, mime, format === "jpeg" ? jpegQuality : undefined),
    );
    if (blob) {
      return new Uint8Array(await blob.arrayBuffer());
    }
  }
  const dataUrl = canvas.toDataURL(mime, format === "jpeg" ? jpegQuality : undefined);
  return dataUrlToUint8Array(dataUrl);
}

// ---------------------------------------------------------------------------
// Headless Vector @cantoo/pdf-lib Fallback Renderer (Node/Bun/Worker safe)
// ---------------------------------------------------------------------------

/**
 * Normalizes text to WinAnsi-safe characters when no custom TrueType font is embedded
 * in headless Node/test environments, preventing pdf-lib StandardFont encoding errors.
 */
function sanitizeWinAnsiText(text: string): string {
  const specialMap: Record<string, string> = {
    ł: "l",
    Ł: "L",
    đ: "d",
    Đ: "D",
    ø: "o",
    Ø: "O",
    œ: "oe",
    Œ: "OE",
    "–": "-",
    "—": "-",
    "„": '"',
    "“": '"',
    "”": '"',
    "‘": "'",
    "’": "'",
    "…": "...",
  };

  let out = "";
  for (const ch of text) {
    if (specialMap[ch] !== undefined) {
      out += specialMap[ch];
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0xff && (code < 0x7f || code >= 0xa0)) {
      out += ch;
      continue;
    }
    // Strip combining marks from NFD decomposition (e.g. č -> c, ř -> r, ů -> u, ę -> e).
    const decomposed = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    for (const d of decomposed) {
      const dc = d.charCodeAt(0);
      if (dc >= 0x20 && dc <= 0x7e) {
        out += d;
      }
    }
  }
  return out;
}

function decodeRasterDataUrl(
  url: string | undefined,
): { kind: "png" | "jpg"; bytes: Uint8Array } | null {
  if (!url || !url.startsWith("data:image/")) return null;
  const match = url.match(/^data:image\/(png|jpe?g);base64,(.+)$/i);
  if (!match) return null;
  const kind = match[1].toLowerCase() === "png" ? "png" : "jpg";
  try {
    return { kind, bytes: dataUrlToUint8Array(match[2]) };
  } catch {
    return null;
  }
}

async function embedVectorPanelImages(
  pdfDoc: PDFDocument,
  page: ComicPage,
): Promise<Map<string, PDFImage>> {
  const embedded = new Map<string, PDFImage>();
  for (const panel of Object.values(page.panels)) {
    const decoded = decodeRasterDataUrl(panel.imageUrl);
    if (!decoded) continue;
    try {
      const img =
        decoded.kind === "png"
          ? await pdfDoc.embedPng(decoded.bytes)
          : await pdfDoc.embedJpg(decoded.bytes);
      embedded.set(panel.id, img);
    } catch {
      // Ignore malformed image data in fallback mode.
    }
  }
  return embedded;
}

function renderRevealSlideToPdfVector(
  pdfPage: PDFPage,
  page: ComicPage,
  doc: FumettoDocument,
  theme: ComicThemeSpec,
  resolvedPanels: readonly ResolvedPanelGeometry[],
  step: RevealSlideStep,
  totalSteps: number,
  metrics: SlideLayoutMetrics,
  fonts: { regular: PDFFont; bold: PDFFont; unicodeReady: boolean },
  panelImages: ReadonlyMap<string, PDFImage>,
  opts: {
    worksheetBlankBubbles: boolean;
    unrevealedPanelStyle: UnrevealedPanelStyle;
    showStepIndicator: boolean;
    highlightActivePanel: boolean;
  },
): void {
  const pageBgColor = parseCssColor(page.backgroundColor || theme.pageBg, "#ffffff");
  const darkPage = isDarkColor(pageBgColor);

  // Full slide background
  pdfPage.drawRectangle({
    x: 0,
    y: 0,
    width: metrics.pdfWidthPt,
    height: metrics.pdfHeightPt,
    color: toPdfRgb(pageBgColor),
  });

  const scale = metrics.contentWidthPt / metrics.pageWidthPx;
  const originX = metrics.contentXPt;
  const originTopY = metrics.pdfHeightPt - metrics.contentYPt;

  const toPdfX = (px: number): number => originX + px * scale;
  const toPdfY = (py: number): number => originTopY - py * scale;

  const visiblePanels = new Set(step.visiblePanelIds);
  const visibleBubbles = new Set(step.visibleBubbleIds);
  const visibleCaptions = new Set(step.visibleCaptionPanelIds);
  const visibleStickers = new Set(step.visibleStickerIds);
  const visibleStrokes = new Set(step.visibleInkStrokeIds);

  const borderStyle = doc.styleOptions.borderStyle ?? theme.borderStyle;
  const borderWidth = (doc.styleOptions.borderWidth ?? theme.borderWidth) * scale;
  const borderColor = parseCssColor(doc.styleOptions.borderColor || theme.borderColor, "#18181b");

  // 1. Panels
  for (let i = 0; i < resolvedPanels.length; i++) {
    const geom = resolvedPanels[i];
    const panel = page.panels[geom.panelId];
    const svgPath = polygonToSvgPath(geom.polygon);
    if (!svgPath) continue;

    if (!visiblePanels.has(geom.panelId)) {
      if (opts.unrevealedPanelStyle === "hidden") continue;
      pdfPage.drawSvgPath(svgPath, {
        x: originX,
        y: originTopY,
        scale,
        color: darkPage ? rgb(1, 1, 1) : rgb(0.09, 0.09, 0.11),
        opacity: darkPage ? 0.05 : 0.03,
        borderColor: darkPage ? rgb(0.95, 0.96, 0.98) : rgb(0.09, 0.09, 0.11),
        borderOpacity: 0.2,
        borderWidth: Math.max(0.8, borderWidth * 0.65),
        borderDashArray: [5, 4],
      });

      if (opts.unrevealedPanelStyle === "numbered") {
        const label = String(i + 1);
        const fontSize = Math.max(10, 22 * scale);
        const textWidth = fonts.bold.widthOfTextAtSize(label, fontSize);
        const cx = toPdfX(geom.bounds.x + geom.bounds.width / 2);
        const cy = toPdfY(geom.bounds.y + geom.bounds.height / 2);
        pdfPage.drawText(label, {
          x: cx - textWidth / 2,
          y: cy - fontSize * 0.35,
          size: fontSize,
          font: fonts.bold,
          color: darkPage ? rgb(0.85, 0.87, 0.92) : rgb(0.45, 0.45, 0.5),
          opacity: 0.35,
        });
      }
      continue;
    }

    const panelFill = parseCssColor(panel?.backgroundColor || theme.panelBg, "#ffffff");
    pdfPage.drawSvgPath(svgPath, {
      x: originX,
      y: originTopY,
      scale,
      color: toPdfRgb(panelFill),
      opacity: panelFill.isNone ? 0 : panelFill.a,
    });

    const embeddedImg = panelImages.get(geom.panelId);
    if (embeddedImg) {
      const boxW = geom.bounds.width * scale;
      const boxH = geom.bounds.height * scale;
      const imgAspect = embeddedImg.width / Math.max(1, embeddedImg.height);
      const boxAspect = boxW / Math.max(1, boxH);
      let drawW = boxW;
      let drawH = boxH;
      if (imgAspect > boxAspect) {
        drawH = boxW / imgAspect;
      } else {
        drawW = boxH * imgAspect;
      }
      const drawX = toPdfX(geom.bounds.x) + (boxW - drawW) / 2;
      const drawY = toPdfY(geom.bounds.y + geom.bounds.height) + (boxH - drawH) / 2;
      pdfPage.drawImage(embeddedImg, {
        x: drawX,
        y: drawY,
        width: drawW,
        height: drawH,
      });
    }

    if (panel?.caption?.trim() && visibleCaptions.has(geom.panelId)) {
      const capFill = parseCssColor(theme.captionFill, "#fef9c3");
      const capTextCol = parseCssColor(theme.captionTextColor, "#18181b");
      const stripH = Math.min(geom.bounds.height * 0.32, 28) * scale;
      const stripY =
        (panel.captionPosition ?? "bottom") === "top"
          ? toPdfY(geom.bounds.y) - stripH
          : toPdfY(geom.bounds.y + geom.bounds.height);
      pdfPage.drawRectangle({
        x: toPdfX(geom.bounds.x),
        y: stripY,
        width: geom.bounds.width * scale,
        height: stripH,
        color: toPdfRgb(capFill),
        borderColor: toPdfRgb(borderColor),
        borderWidth: Math.max(0.6, borderWidth * 0.7),
      });
      const captionText = fonts.unicodeReady
        ? panel.caption.trim()
        : sanitizeWinAnsiText(panel.caption.trim());
      const capFontSize = Math.max(7, 11 * scale);
      pdfPage.drawText(captionText, {
        x: toPdfX(geom.bounds.x + 8),
        y: stripY + (stripH - capFontSize) / 2 + capFontSize * 0.15,
        size: capFontSize,
        font: fonts.bold,
        color: toPdfRgb(capTextCol),
      });
    }

    if (borderStyle !== "none" && borderWidth > 0) {
      pdfPage.drawSvgPath(svgPath, {
        x: originX,
        y: originTopY,
        scale,
        borderColor: toPdfRgb(borderColor),
        borderWidth,
      });
    }

    if (
      opts.highlightActivePanel &&
      !step.isFullPage &&
      step.activePanelId === geom.panelId
    ) {
      pdfPage.drawSvgPath(svgPath, {
        x: originX,
        y: originTopY,
        scale,
        borderColor: darkPage ? rgb(0.98, 0.8, 0.08) : rgb(0.09, 0.09, 0.11),
        borderOpacity: 0.3,
        borderWidth: Math.max(2.5, borderWidth * 2),
      });
    }
  }

  // 2. Revealed ink strokes
  for (const stroke of page.inkStrokes) {
    if (!visibleStrokes.has(stroke.id) || stroke.points.length < 2) continue;
    const col = parseCssColor(stroke.color, "#18181b");
    const thickness = Math.max(0.5, (stroke.size || 2) * scale);
    const opacity = clamp(stroke.opacity ?? 1, 0, 1);
    for (let i = 1; i < stroke.points.length; i++) {
      const prev = stroke.points[i - 1];
      const curr = stroke.points[i];
      pdfPage.drawLine({
        start: { x: toPdfX(prev[0]), y: toPdfY(prev[1]) },
        end: { x: toPdfX(curr[0]), y: toPdfY(curr[1]) },
        thickness,
        color: toPdfRgb(col),
        opacity,
        lineCap: LineCapStyle.Round,
      });
    }
  }

  // 3. Revealed stickers
  const orderedStickers = page.stickers
    .filter((s) => visibleStickers.has(s.id))
    .sort((a, b) => a.zIndex - b.zIndex);
  for (const sticker of orderedStickers) {
    const fillCol = parseCssColor(sticker.color || theme.captionFill, "#fef9c3");
    pdfPage.drawRectangle({
      x: toPdfX(sticker.x),
      y: toPdfY(sticker.y + sticker.height),
      width: sticker.width * scale,
      height: sticker.height * scale,
      color: toPdfRgb(fillCol),
      borderColor: toPdfRgb(borderColor),
      borderWidth: Math.max(0.8, 1.5 * scale),
    });
    if (sticker.label?.trim()) {
      const label = fonts.unicodeReady
        ? sticker.label.trim()
        : sanitizeWinAnsiText(sticker.label.trim());
      const fSize = Math.max(7, Math.min(sticker.height * 0.4, 14) * scale);
      const textW = fonts.bold.widthOfTextAtSize(label, fSize);
      pdfPage.drawText(label, {
        x: toPdfX(sticker.x + sticker.width / 2) - textW / 2,
        y: toPdfY(sticker.y + sticker.height / 2) - fSize * 0.35,
        size: fSize,
        font: fonts.bold,
        color: toPdfRgb(parseCssColor(theme.bubbleTextColor, "#18181b")),
      });
    }
  }

  // 4. Revealed bubbles
  const orderedBubbles = page.bubbles
    .filter((b) => visibleBubbles.has(b.id))
    .sort((a, b) => a.zIndex - b.zIndex);
  for (const bubble of orderedBubbles) {
    const defaults = getDefaultBubbleStyle(bubble.variant, doc.themeId);
    const svg = buildBubbleSvg(bubble, {
      themeId: doc.themeId,
      worksheetBlankBubbles: opts.worksheetBlankBubbles,
      roughOverride: false,
    });
    const fillCol = parseCssColor(svg.fill, "none");
    const strokeCol = parseCssColor(svg.stroke, "none");
    const dash = parseDashArray(svg.strokeDasharray).map((n) => Math.max(1, n * scale));

    if (svg.combinedPath) {
      pdfPage.drawSvgPath(svg.combinedPath, {
        x: originX,
        y: originTopY,
        scale,
        ...(fillCol.isNone ? {} : { color: toPdfRgb(fillCol), opacity: fillCol.a }),
        ...(strokeCol.isNone || svg.strokeWidth <= 0
          ? {}
          : {
              borderColor: toPdfRgb(strokeCol),
              borderOpacity: strokeCol.a,
              borderWidth: Math.max(0.6, svg.strokeWidth * scale),
              ...(dash.length > 0 ? { borderDashArray: dash } : {}),
            }),
      });
    }

    for (const dot of svg.thoughtDots) {
      pdfPage.drawEllipse({
        x: toPdfX(dot.cx),
        y: toPdfY(dot.cy),
        xScale: (dot.rx ?? dot.r) * scale,
        yScale: (dot.ry ?? dot.r) * scale,
        ...(fillCol.isNone ? {} : { color: toPdfRgb(fillCol), opacity: fillCol.a }),
        ...(strokeCol.isNone || svg.strokeWidth <= 0
          ? {}
          : {
              borderColor: toPdfRgb(strokeCol),
              borderWidth: Math.max(0.6, svg.strokeWidth * scale * 0.85),
            }),
      });
    }

    if (svg.guideLinesY && svg.guideLinesY.length > 0) {
      const guideCol = strokeCol.isNone ? rgb(0.45, 0.45, 0.5) : toPdfRgb(strokeCol);
      for (const gy of svg.guideLinesY) {
        pdfPage.drawLine({
          start: { x: toPdfX(svg.textBox.x + 4), y: toPdfY(gy) },
          end: { x: toPdfX(svg.textBox.x + svg.textBox.width - 4), y: toPdfY(gy) },
          thickness: Math.max(0.5, 0.8 * scale),
          color: guideCol,
          opacity: 0.35,
          dashArray: [3, 3],
        });
      }
    }

    const hideText =
      (opts.worksheetBlankBubbles && bubble.variant !== "sfx") ||
      bubble.variant === "blank-fill";
    const rawText = hideText ? "" : bubble.text.trim();
    if (rawText.length > 0) {
      const fontFamily = bubble.fontFamily ?? doc.styleOptions.defaultFontFamily ?? defaults.fontFamily;
      const fontWeight = bubble.fontWeight ?? defaults.fontWeight;
      const preferredFontSize = bubble.fontSize ?? defaults.fontSize;
      const textAlign = bubble.textAlign ?? defaults.textAlign;
      const fit = fitTextInBubble(rawText, svg.textBox, {
        fontFamily,
        fontWeight,
        preferredFontSize,
        maxFontSize: Math.max(preferredFontSize, 24),
        minFontSize: 9,
        lineHeightRatio: 1.24,
      });

      const activeFont = fontWeight >= 600 ? fonts.bold : fonts.regular;
      const pdfFontSize = Math.max(6, fit.fontSize * scale);
      const pdfLineHeight = fit.lineHeight * scale;
      const textCol = parseCssColor(svg.textColor, "#18181b");
      const totalH = fit.lines.length * pdfLineHeight;
      const boxCenterY = toPdfY(svg.textBox.y + svg.textBox.height / 2);
      const topBaselineY = boxCenterY + totalH / 2 - pdfLineHeight * 0.72;

      for (let lineIdx = 0; lineIdx < fit.lines.length; lineIdx++) {
        const safeLine = fonts.unicodeReady
          ? fit.lines[lineIdx]
          : sanitizeWinAnsiText(fit.lines[lineIdx]);
        if (!safeLine) continue;
        const lineW = activeFont.widthOfTextAtSize(safeLine, pdfFontSize);
        let drawX = toPdfX(svg.textBox.x);
        if (textAlign === "center") {
          drawX = toPdfX(svg.textBox.x + svg.textBox.width / 2) - lineW / 2;
        } else if (textAlign === "right") {
          drawX = toPdfX(svg.textBox.x + svg.textBox.width) - lineW;
        }
        pdfPage.drawText(safeLine, {
          x: drawX,
          y: topBaselineY - lineIdx * pdfLineHeight,
          size: pdfFontSize,
          font: activeFont,
          color: toPdfRgb(textCol),
          ...(Math.abs(bubble.rotation ?? 0) > 1e-4
            ? { rotate: degrees(-(bubble.rotation ?? 0)) }
            : {}),
        });
      }
    }
  }

  // 5. Optional subtle step indicator
  if (opts.showStepIndicator && totalSteps > 1) {
    const activeCol = darkPage ? rgb(0.95, 0.96, 0.98) : rgb(0.09, 0.09, 0.11);
    const inactiveCol = darkPage ? rgb(0.95, 0.96, 0.98) : rgb(0.09, 0.09, 0.11);
    const yPt = 8;
    const spacing = 8;
    const count = Math.min(totalSteps, 18);
    if (totalSteps <= count) {
      const startX = (metrics.pdfWidthPt - (totalSteps - 1) * spacing) / 2;
      for (let i = 0; i < totalSteps; i++) {
        pdfPage.drawCircle({
          x: startX + i * spacing,
          y: yPt,
          size: i === step.slideIndex ? 2.5 : 2,
          color: i <= step.slideIndex ? activeCol : inactiveCol,
          opacity: i <= step.slideIndex ? 0.65 : 0.18,
        });
      }
    } else {
      const barW = Math.min(180, metrics.pdfWidthPt * 0.35);
      const barX = (metrics.pdfWidthPt - barW) / 2;
      pdfPage.drawLine({
        start: { x: barX, y: yPt },
        end: { x: barX + barW, y: yPt },
        thickness: 2.5,
        color: inactiveCol,
        opacity: 0.18,
        lineCap: LineCapStyle.Round,
      });
      pdfPage.drawLine({
        start: { x: barX, y: yPt },
        end: { x: barX + barW * ((step.slideIndex + 1) / totalSteps), y: yPt },
        thickness: 2.5,
        color: activeCol,
        opacity: 0.65,
        lineCap: LineCapStyle.Round,
      });
    }
  }
}

/**
 * Generates a client-side Classroom Reveal Deck PDF (`Uint8Array`) using `@cantoo/pdf-lib`
 * where each PDF page progressively reveals the comic in LTR reading order:
 * Panel 1 art only -> Panel 1 + dialogue -> Panel 1-2 art only -> Panel 1-2 + dialogue -> ... -> Full Page.
 * Zero server calls; ready to project directly in class or upload to any LMS.
 */
export async function exportProgressiveRevealPdf(
  page: ComicPage,
  doc: FumettoDocument,
  opts?: SlidesRevealExportOptions,
): Promise<Uint8Array> {
  const signal = opts?.signal;
  assertNotAborted(signal);

  const slideAspect: SlideAspectMode = opts?.slideAspect ?? "page";
  const unrevealedPanelStyle: UnrevealedPanelStyle =
    opts?.unrevealedPanelStyle ?? "outline";
  const showStepIndicator = opts?.showStepIndicator ?? true;
  const highlightActivePanel = opts?.highlightActivePanel ?? false;
  const theme = getComicTheme(doc.themeId);
  const coloringMode =
    opts?.coloringMode ?? (doc.styleOptions.coloringMode || Boolean(theme.forceColoringMode));
  const wordlessMode = opts?.wordlessMode ?? doc.styleOptions.wordlessMode;
  const worksheetBlankBubbles =
    opts?.worksheetBlankBubbles ?? doc.styleOptions.worksheetBlankBubbles;

  const pageRect = getPageRect(doc.format);
  const resolvedPanels = resolveFrameTree(page.frameTree, {
    pageRect,
    margin: page.margin,
    gutter: page.gutter,
    sortReadingOrder: true,
  });

  const steps = buildRevealSteps(page, doc, { wordlessMode });
  const metrics = computeSlideLayoutMetrics(doc, slideAspect);

  const requestedMode = opts?.renderMode ?? "auto";
  const useCanvasMode =
    requestedMode === "canvas"
      ? true
      : requestedMode === "vector"
        ? false
        : hasBrowserCanvas2d();

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`${doc.title || "Fumetto Comic"} — Classroom Reveal Deck`);
  pdfDoc.setCreator("Fumetto");
  pdfDoc.setProducer("Fumetto Classroom Reveal Deck");
  if (doc.subject) {
    pdfDoc.setSubject(doc.subject);
  }
  pdfDoc.setCreationDate(new Date());

  opts?.onProgress?.(0);

  if (useCanvasMode) {
    if (typeof document === "undefined" || typeof document.createElement !== "function") {
      throw new Error("Canvas renderMode requires a browser DOM environment");
    }

    // Wait for @fontsource CS/SK/PL comic webfonts before rasterizing slide text.
    if (typeof document.fonts?.ready !== "undefined") {
      try {
        await document.fonts.ready;
      } catch {
        // Proceed even if a non-critical font failed to load.
      }
    }

    assertNotAborted(signal);
    const scale = clamp(opts?.scale ?? DEFAULT_CANVAS_SCALE, 1, 4);
    const imageFormat = opts?.imageFormat ?? "png";
    const jpegQuality = clamp(opts?.jpegQuality ?? DEFAULT_JPEG_QUALITY, 0.4, 1);

    const coloringStyle =
      doc.styleOptions.coloringStyle === "comic-halftone"
        ? "comic-halftone"
        : "coloring";
    const assets = await preloadBrowserPanelAssets(
      page,
      coloringMode,
      coloringStyle,
      signal,
      opts?.onImageWarning,
    );
    assertNotAborted(signal);

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(metrics.pageWidthPx * scale));
    canvas.height = Math.max(1, Math.round(metrics.pageHeightPx * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to acquire 2D canvas context for reveal deck PDF export");
    }

    const slideBg = parseCssColor(page.backgroundColor || theme.pageBg, "#ffffff");

    for (let i = 0; i < steps.length; i++) {
      assertNotAborted(signal);
      const step = steps[i];

      renderRevealSlideToCanvas(
        ctx,
        page,
        doc,
        theme,
        resolvedPanels,
        step,
        steps.length,
        assets,
        {
          pageWidth: metrics.pageWidthPx,
          pageHeight: metrics.pageHeightPx,
          scale,
          coloringMode,
          worksheetBlankBubbles,
          unrevealedPanelStyle,
          showStepIndicator,
          highlightActivePanel,
        },
      );

      const imageBytes = await canvasToEncodedBytes(canvas, imageFormat, jpegQuality);
      assertNotAborted(signal);

      const embedded =
        imageFormat === "jpeg"
          ? await pdfDoc.embedJpg(imageBytes)
          : await pdfDoc.embedPng(imageBytes);

      const pdfPage = pdfDoc.addPage([metrics.pdfWidthPt, metrics.pdfHeightPt]);
      if (slideAspect === "classroom-16x9") {
        pdfPage.drawRectangle({
          x: 0,
          y: 0,
          width: metrics.pdfWidthPt,
          height: metrics.pdfHeightPt,
          color: toPdfRgb(slideBg),
        });
      }

      pdfPage.drawImage(embedded, {
        x: metrics.contentXPt,
        y: metrics.contentYPt,
        width: metrics.contentWidthPt,
        height: metrics.contentHeightPt,
      });

      opts?.onProgress?.(Math.min(0.95, (i + 1) / steps.length));
    }
  } else {
    let regularFont: PDFFont;
    let boldFont: PDFFont;
    let unicodeReady = false;

    if (opts?.fontBytes && opts.fontBytes.byteLength > 0) {
      pdfDoc.registerFontkit(fontkit);
      regularFont = await pdfDoc.embedFont(opts.fontBytes, { subset: true });
      boldFont = regularFont;
      unicodeReady = true;
    } else {
      regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
      boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    }

    const panelImages = await embedVectorPanelImages(pdfDoc, page);

    for (let i = 0; i < steps.length; i++) {
      assertNotAborted(signal);
      const step = steps[i];
      const pdfPage = pdfDoc.addPage([metrics.pdfWidthPt, metrics.pdfHeightPt]);

      renderRevealSlideToPdfVector(
        pdfPage,
        page,
        doc,
        theme,
        resolvedPanels,
        step,
        steps.length,
        metrics,
        { regular: regularFont, bold: boldFont, unicodeReady },
        panelImages,
        {
          worksheetBlankBubbles,
          unrevealedPanelStyle,
          showStepIndicator,
          highlightActivePanel,
        },
      );

      opts?.onProgress?.(Math.min(0.95, (i + 1) / steps.length));
    }
  }

  assertNotAborted(signal);
  const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
  opts?.onProgress?.(1);
  return pdfBytes;
}
