import { resolveComicFontStack } from "@/configs/fonts";
import { resolveFrameTree } from "@/geometry/frameTree";
import { fitTextInBubble } from "@/geometry/textFit";
import { getPageFormat } from "@/model/pageFormats";
import type {
  ComicPage,
  PageFormatId,
  PageFormatSpec,
  Point2D,
  Rect2D,
} from "@/types/comic";
import { type ComicFontLoadSpec, ensureComicFontsLoaded } from "./exportImage";

export interface ExportWireframeOptions {
  /** Pixel scale multiplier (default: 1 — exact page pixel dimensions for AI layout guides). */
  scale?: number;
  /** Panel border thickness in page pixels (default: 4 — crisp high-contrast lines). */
  strokeWidth?: number;
  /** Page & gutter background fill (default: `"#ffffff"`). */
  backgroundColor?: string;
  /** Interior fill for blank panel boxes (default: `"#ffffff"`). */
  panelFill?: string;
  /** Panel border color (default: `"#000000"`). */
  strokeColor?: string;
  /**
   * Draw LTR reading-order numbers inside panels (default: `false`).
   * Keep `false` when feeding the wireframe to AI image generators so models
   * do not hallucinate numbers into generated illustrations.
   */
  showReadingOrder?: boolean;
  /**
   * Draw panel `imagePrompt` / `placeholderPrompt` text inside panels (default: `false`).
   * Keep `false` for pure zero-text AI layout conditioning; enable for human storyboard review.
   */
  showPrompts?: boolean;
  /** Draw dashed page margin and 3 mm print bleed guides (default: `false`). */
  showBleedGuides?: boolean;
}

export interface ExportWireframeResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
}

const DEFAULT_STROKE_WIDTH = 4;
const PRINT_BLEED_MM = 3;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function resolveFormatSpec(format: PageFormatId | PageFormatSpec): PageFormatSpec {
  return typeof format === "string" ? getPageFormat(format) : format;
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

function collectWireframeFontSpecs(
  page: ComicPage,
  opts?: ExportWireframeOptions,
): ComicFontLoadSpec[] {
  const specs: ComicFontLoadSpec[] = [];
  if (opts?.showReadingOrder) {
    specs.push({ family: "Nunito Variable", weight: 700, text: "0123456789" });
  }
  if (opts?.showPrompts) {
    const promptTexts: string[] = [];
    for (const panel of Object.values(page.panels)) {
      const promptText =
        panel?.imagePrompt?.trim() || panel?.placeholderPrompt?.trim() || "";
      if (promptText) {
        promptTexts.push(promptText);
      }
    }
    specs.push({
      family: "Nunito Variable",
      weight: 500,
      text: promptTexts.join(" "),
    });
  }
  return specs;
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

function tracePolygon(ctx: CanvasRenderingContext2D, points: readonly Point2D[]): void {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.closePath();
}

/**
 * Renders a high-contrast blank black-and-white panel wireframe onto an offscreen canvas.
 * Preserves exact BSP polygons, slanted cuts, gutters, and margins with zero text by default.
 */
export function renderWireframeCanvas(
  page: ComicPage,
  format: PageFormatId | PageFormatSpec,
  opts?: ExportWireframeOptions,
): HTMLCanvasElement {
  if (typeof document === "undefined") {
    throw new Error("renderWireframeCanvas requires a browser DOM environment");
  }

  const spec = resolveFormatSpec(format);
  const scale = clamp(opts?.scale ?? 1, 0.5, 4);
  const strokeWidth = Math.max(1, opts?.strokeWidth ?? DEFAULT_STROKE_WIDTH);
  const backgroundColor = opts?.backgroundColor ?? "#ffffff";
  const panelFill = opts?.panelFill ?? "#ffffff";
  const strokeColor = opts?.strokeColor ?? "#000000";
  const showReadingOrder = Boolean(opts?.showReadingOrder);
  const showPrompts = Boolean(opts?.showPrompts);
  const showBleedGuides = Boolean(opts?.showBleedGuides);

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(spec.width * scale));
  canvas.height = Math.max(1, Math.round(spec.height * scale));

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Failed to acquire 2D canvas context for wireframe export");
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.scale(scale, scale);

  // Pure high-contrast page & gutter background
  ctx.fillStyle = backgroundColor;
  ctx.fillRect(0, 0, spec.width, spec.height);

  // Optional bleed & margin guides
  if (showBleedGuides) {
    const bleedInset = roundCoord((PRINT_BLEED_MM / spec.printWidthMm) * spec.width);
    ctx.save();
    ctx.strokeStyle = "#a1a1aa";
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(
      bleedInset,
      bleedInset,
      Math.max(1, spec.width - bleedInset * 2),
      Math.max(1, spec.height - bleedInset * 2),
    );
    if (page.margin > 0) {
      ctx.strokeStyle = "#71717a";
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(
        page.margin,
        page.margin,
        Math.max(1, spec.width - page.margin * 2),
        Math.max(1, spec.height - page.margin * 2),
      );
    }
    ctx.restore();
  }

  const pageRect: Rect2D = { x: 0, y: 0, width: spec.width, height: spec.height };
  const resolvedPanels = resolveFrameTree(page.frameTree, {
    pageRect,
    margin: page.margin,
    gutter: page.gutter,
    sortReadingOrder: true,
  });

  // Draw exact panel polygons with high-contrast ink strokes
  for (const geom of resolvedPanels) {
    ctx.save();
    tracePolygon(ctx, geom.polygon);
    ctx.fillStyle = panelFill;
    ctx.fill();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = strokeWidth;
    ctx.lineJoin = "miter";
    ctx.stroke();

    if (showReadingOrder || showPrompts) {
      ctx.clip();
      const fontStack = resolveComicFontStack("Nunito Variable");

      if (showReadingOrder) {
        const badgeR = 13;
        const bx = geom.bounds.x + 10 + badgeR;
        const by = geom.bounds.y + 10 + badgeR;
        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        ctx.arc(bx, by, badgeR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = backgroundColor;
        ctx.font = `700 12px ${fontStack}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(geom.readingOrder + 1), bx, by + 0.5);
      }

      if (showPrompts) {
        const panel = page.panels[geom.panelId];
        const promptText =
          panel?.imagePrompt?.trim() || panel?.placeholderPrompt?.trim() || "";
        if (promptText) {
          const pad = 16;
          const topOffset = showReadingOrder ? 40 : pad;
          const box: Rect2D = {
            x: geom.bounds.x + pad,
            y: geom.bounds.y + topOffset,
            width: Math.max(24, geom.bounds.width - pad * 2),
            height: Math.max(24, geom.bounds.height - topOffset - pad),
          };
          const fitted = fitTextInBubble(promptText, box, {
            fontFamily: fontStack,
            fontWeight: 500,
            preferredFontSize: 12,
            minFontSize: 9,
            maxFontSize: 13,
          });
          ctx.fillStyle = "#3f3f46";
          ctx.font = `500 ${fitted.fontSize}px ${fontStack}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          const totalH = fitted.lines.length * fitted.lineHeight;
          const startY = box.y + (box.height - totalH) / 2 + fitted.lineHeight / 2;
          const cx = box.x + box.width / 2;
          for (let i = 0; i < fitted.lines.length; i++) {
            ctx.fillText(fitted.lines[i], cx, startY + i * fitted.lineHeight);
          }
        }
      }
    }

    ctx.restore();
  }

  return canvas;
}

/**
 * Exports a clean, high-contrast black-and-white panel-box layout diagram as a PNG data URL
 * (`"data:image/png;base64,..."`) with exact BSP polygons, gutters, margins, and zero text by default.
 * Designed as a binding layout reference for AI image generation models.
 */
export async function exportWireframePng(
  page: ComicPage,
  format: PageFormatId | PageFormatSpec,
  opts?: ExportWireframeOptions,
): Promise<string> {
  if (opts?.showReadingOrder || opts?.showPrompts) {
    await ensureComicFontsLoaded(collectWireframeFontSpecs(page, opts));
  }
  const canvas = renderWireframeCanvas(page, format, opts);
  return canvas.toDataURL("image/png");
}

/**
 * Exports the wireframe blueprint as both a PNG `Blob` and data URL for file downloads.
 */
export async function exportWireframeBlob(
  page: ComicPage,
  format: PageFormatId | PageFormatSpec,
  opts?: ExportWireframeOptions,
): Promise<ExportWireframeResult> {
  if (opts?.showReadingOrder || opts?.showPrompts) {
    await ensureComicFontsLoaded(collectWireframeFontSpecs(page, opts));
  }
  const canvas = renderWireframeCanvas(page, format, opts);
  const dataUrl = canvas.toDataURL("image/png");
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) {
        resolve(result);
      } else {
        reject(new Error("Failed to encode wireframe PNG blob"));
      }
    }, "image/png");
  });

  return {
    blob,
    dataUrl,
    width: canvas.width,
    height: canvas.height,
  };
}

/**
 * Pure DOM-free SVG wireframe generator (exact BSP polygons, gutters, margins, zero text by default).
 */
export function exportWireframeSvg(
  page: ComicPage,
  format: PageFormatId | PageFormatSpec,
  opts?: ExportWireframeOptions,
): string {
  const spec = resolveFormatSpec(format);
  const strokeWidth = Math.max(1, opts?.strokeWidth ?? DEFAULT_STROKE_WIDTH);
  const backgroundColor = opts?.backgroundColor ?? "#ffffff";
  const panelFill = opts?.panelFill ?? "#ffffff";
  const strokeColor = opts?.strokeColor ?? "#000000";
  const showReadingOrder = Boolean(opts?.showReadingOrder);
  const showPrompts = Boolean(opts?.showPrompts);
  const showBleedGuides = Boolean(opts?.showBleedGuides);

  const pageRect: Rect2D = { x: 0, y: 0, width: spec.width, height: spec.height };
  const resolvedPanels = resolveFrameTree(page.frameTree, {
    pageRect,
    margin: page.margin,
    gutter: page.gutter,
    sortReadingOrder: true,
  });

  const parts: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>\n`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${spec.width} ${spec.height}" width="${spec.width}" height="${spec.height}">`,
    `<rect x="0" y="0" width="${spec.width}" height="${spec.height}" fill="${escapeXml(backgroundColor)}" />`,
  ];

  if (showBleedGuides) {
    const bleedInset = roundCoord((PRINT_BLEED_MM / spec.printWidthMm) * spec.width);
    parts.push(
      `<rect x="${bleedInset}" y="${bleedInset}" width="${roundCoord(Math.max(1, spec.width - bleedInset * 2))}" height="${roundCoord(Math.max(1, spec.height - bleedInset * 2))}" fill="none" stroke="#a1a1aa" stroke-width="1" stroke-dasharray="6 4" />`,
    );
    if (page.margin > 0) {
      parts.push(
        `<rect x="${roundCoord(page.margin)}" y="${roundCoord(page.margin)}" width="${roundCoord(Math.max(1, spec.width - page.margin * 2))}" height="${roundCoord(Math.max(1, spec.height - page.margin * 2))}" fill="none" stroke="#71717a" stroke-width="1" stroke-dasharray="3 3" />`,
      );
    }
  }

  const fontStack = resolveComicFontStack("Nunito Variable");

  for (const geom of resolvedPanels) {
    const pathD = polygonToSvgPath(geom.polygon);
    parts.push(
      `<path data-panel-id="${escapeXml(geom.panelId)}" data-reading-order="${geom.readingOrder + 1}" d="${pathD}" fill="${escapeXml(panelFill)}" stroke="${escapeXml(strokeColor)}" stroke-width="${roundCoord(strokeWidth)}" stroke-linejoin="miter" />`,
    );

    if (showReadingOrder) {
      const bx = roundCoord(geom.bounds.x + 23);
      const by = roundCoord(geom.bounds.y + 23);
      parts.push(
        `<circle cx="${bx}" cy="${by}" r="13" fill="${escapeXml(strokeColor)}" />`,
        `<text x="${bx}" y="${by}" font-family="${escapeXml(fontStack)}" font-size="12" font-weight="700" fill="${escapeXml(backgroundColor)}" text-anchor="middle" dominant-baseline="central">${geom.readingOrder + 1}</text>`,
      );
    }

    if (showPrompts) {
      const panel = page.panels[geom.panelId];
      const promptText =
        panel?.imagePrompt?.trim() || panel?.placeholderPrompt?.trim() || "";
      if (promptText) {
        const pad = 16;
        const topOffset = showReadingOrder ? 40 : pad;
        const box: Rect2D = {
          x: geom.bounds.x + pad,
          y: geom.bounds.y + topOffset,
          width: Math.max(24, geom.bounds.width - pad * 2),
          height: Math.max(24, geom.bounds.height - topOffset - pad),
        };
        const fitted = fitTextInBubble(promptText, box, {
          fontFamily: fontStack,
          fontWeight: 500,
          preferredFontSize: 12,
          minFontSize: 9,
          maxFontSize: 13,
        });
        const totalH = fitted.lines.length * fitted.lineHeight;
        const startY = box.y + (box.height - totalH) / 2 + fitted.lineHeight / 2;
        const cx = roundCoord(box.x + box.width / 2);
        const tspans = fitted.lines
          .map(
            (line, idx) =>
              `<tspan x="${cx}" y="${roundCoord(startY + idx * fitted.lineHeight)}">${escapeXml(line)}</tspan>`,
          )
          .join("");
        parts.push(
          `<text font-family="${escapeXml(fontStack)}" font-size="${fitted.fontSize}" font-weight="500" fill="#3f3f46" text-anchor="middle" dominant-baseline="central">${tspans}</text>`,
        );
      }
    }
  }

  parts.push("</svg>");
  return parts.join("");
}
