import { resolveComicFontStack } from "@/configs/fonts";
import type { ComicSticker } from "@/types/comic";

export type GeometricShapeStickerKind =
  | "shape-rect"
  | "shape-circle"
  | "shape-arrow"
  | "shape-curved-arrow"
  | "shape-highlight"
  | "shape-ring"
  | "shape-line";

export type ImageTextStickerKind =
  | "image-text-impact"
  | "image-text-hand"
  | "image-text-stamp";

export const GEOMETRIC_SHAPE_KINDS: readonly GeometricShapeStickerKind[] = [
  "shape-rect",
  "shape-circle",
  "shape-arrow",
  "shape-curved-arrow",
  "shape-highlight",
  "shape-ring",
  "shape-line",
] as const;

export const IMAGE_TEXT_KINDS: readonly ImageTextStickerKind[] = [
  "image-text-impact",
  "image-text-hand",
  "image-text-stamp",
] as const;

const IMAGE_TEXT_SET: ReadonlySet<string> = new Set(IMAGE_TEXT_KINDS);
const BOUNDS_SHAPE_SET: ReadonlySet<string> = new Set([
  "shape-rect",
  "shape-circle",
  "shape-highlight",
  "shape-ring",
  "shape-line",
]);

export function isImageTextStickerKind(
  kind: string,
): kind is ImageTextStickerKind {
  return IMAGE_TEXT_SET.has(kind);
}

export function isBoundsAwareShapeKind(
  kind: string,
): kind is Exclude<
  GeometricShapeStickerKind,
  "shape-arrow" | "shape-curved-arrow"
> {
  return BOUNDS_SHAPE_SET.has(kind);
}

export function getDefaultImageTextLabel(kind: ImageTextStickerKind): string {
  switch (kind) {
    case "image-text-impact":
      return "BOOM!";
    case "image-text-hand":
      return "Meanwhile...";
    case "image-text-stamp":
      return "TOP SECRET";
  }
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface ImageTextLayoutSpec {
  kind: ImageTextStickerKind;
  lines: string[];
  fontFamily: string;
  fontStack: string;
  fontSize: number;
  lineHeight: number;
  fontWeight: number;
  letterSpacing: number;
  tiltDeg: number;
  fillColor: string;
  outerHaloColor?: string;
  outerHaloWidth: number;
  innerStrokeColor?: string;
  innerStrokeWidth: number;
  stampFrame?: {
    x: number;
    y: number;
    width: number;
    height: number;
    rx: number;
    borderColor: string;
    bgFill: string;
    outerStrokeWidth: number;
    innerInset: number;
    innerStrokeWidth: number;
  };
}

/**
 * Computes crisp deterministic comic image-text lettering layout shared 1:1
 * across `StickerLayer` (SVG), Canvas2D export, and standalone SVG export.
 */
export function computeImageTextLayout(
  kind: ImageTextStickerKind,
  width: number,
  height: number,
  color?: string,
  rawLabel?: string,
  coloringMode = false,
): ImageTextLayoutSpec {
  const safeW = Math.max(36, width);
  const safeH = Math.max(24, height);
  const baseText =
    rawLabel && rawLabel.trim().length > 0
      ? rawLabel.trim()
      : getDefaultImageTextLabel(kind);

  const formattedText =
    kind === "image-text-impact" || kind === "image-text-stamp"
      ? baseText.toUpperCase()
      : baseText;

  const lines = formattedText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    lines.push(getDefaultImageTextLabel(kind));
  }

  const longestLineChars = Math.max(...lines.map((l) => l.length), 1);

  if (kind === "image-text-impact") {
    const fontFamily = "Bangers";
    const fontStack = resolveComicFontStack(fontFamily);
    const maxByHeight = (safeH * 0.78) / Math.max(1, lines.length * 1.06);
    const maxByWidth = (safeW * 0.88) / Math.max(2.5, longestLineChars * 0.56);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 14, 96));
    const fillColor = coloringMode ? "#ffffff" : color || "#ef4444";

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.08),
      fontWeight: 400,
      letterSpacing: round2(fontSize * 0.045),
      tiltDeg: -3,
      fillColor,
      outerHaloColor: "#ffffff",
      outerHaloWidth: round2(clamp(fontSize * 0.24, 5, 16)),
      innerStrokeColor: "#18181b",
      innerStrokeWidth: round2(clamp(fontSize * 0.11, 2.2, 7.5)),
    };
  }

  if (kind === "image-text-hand") {
    const fontFamily = "Shantell Sans Variable";
    const fontStack = resolveComicFontStack(fontFamily);
    const maxByHeight = (safeH * 0.72) / Math.max(1, lines.length * 1.24);
    const maxByWidth = (safeW * 0.9) / Math.max(3, longestLineChars * 0.58);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 12, 56));
    const fillColor = coloringMode ? "#000000" : color || "#18181b";

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.24),
      fontWeight: 700,
      letterSpacing: 0,
      tiltDeg: 0,
      fillColor,
      outerHaloColor: "#ffffff",
      outerHaloWidth: round2(clamp(fontSize * 0.26, 4.5, 12)),
      innerStrokeWidth: 0,
    };
  }

  // image-text-stamp
  const fontFamily = "Nunito Variable";
  const fontStack = resolveComicFontStack(fontFamily);
  const padX = Math.max(10, safeW * 0.1);
  const padY = Math.max(8, safeH * 0.18);
  const innerW = Math.max(24, safeW - padX * 2);
  const innerH = Math.max(16, safeH - padY * 2);
  const maxByHeight = innerH / Math.max(1, lines.length * 1.18);
  const maxByWidth = innerW / Math.max(3, longestLineChars * 0.68);
  const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 11, 48));
  const stampColor = coloringMode ? "#000000" : color || "#dc2626";
  const frameInset = 3;

  return {
    kind,
    lines,
    fontFamily,
    fontStack,
    fontSize,
    lineHeight: round2(fontSize * 1.16),
    fontWeight: 800,
    letterSpacing: round2(fontSize * 0.08),
    tiltDeg: -4,
    fillColor: stampColor,
    outerHaloWidth: 0,
    innerStrokeWidth: 0,
    stampFrame: {
      x: frameInset,
      y: frameInset,
      width: Math.max(12, safeW - frameInset * 2),
      height: Math.max(12, safeH - frameInset * 2),
      rx: Math.min(8, safeH * 0.18),
      borderColor: stampColor,
      bgFill: coloringMode ? "#ffffff" : "rgba(255, 255, 255, 0.84)",
      outerStrokeWidth: 3,
      innerInset: 4.5,
      innerStrokeWidth: 1.25,
    },
  };
}

function traceRoundedRect(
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

/**
 * Draws a bounds-aware geometric shape (`shape-rect`, `shape-circle`, `shape-highlight`,
 * `shape-ring`, `shape-line`) or `image-text-*` sticker onto Canvas2D.
 * Returns `true` if handled, `false` if caller should use the standard 64x64 stamp path.
 */
export function drawExtendedStickerOnCanvas(
  ctx: CanvasRenderingContext2D,
  sticker: ComicSticker,
  normalizedKind: string,
  fill: string,
  ink: string,
  coloringMode: boolean,
): boolean {
  const cx = sticker.x + sticker.width / 2;
  const cy = sticker.y + sticker.height / 2;

  if (isImageTextStickerKind(normalizedKind)) {
    const layout = computeImageTextLayout(
      normalizedKind,
      sticker.width,
      sticker.height,
      sticker.color,
      sticker.label,
      coloringMode,
    );

    ctx.save();
    const totalRot = (sticker.rotation ?? 0) + layout.tiltDeg;
    if (Math.abs(totalRot) > 1e-3) {
      ctx.translate(cx, cy);
      ctx.rotate((totalRot * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }

    if (layout.stampFrame) {
      const f = layout.stampFrame;
      traceRoundedRect(
        ctx,
        sticker.x + f.x,
        sticker.y + f.y,
        f.width,
        f.height,
        f.rx,
      );
      ctx.fillStyle = f.bgFill;
      ctx.fill();
      ctx.strokeStyle = f.borderColor;
      ctx.lineWidth = f.outerStrokeWidth;
      ctx.stroke();

      traceRoundedRect(
        ctx,
        sticker.x + f.x + f.innerInset,
        sticker.y + f.y + f.innerInset,
        Math.max(4, f.width - f.innerInset * 2),
        Math.max(4, f.height - f.innerInset * 2),
        Math.max(2, f.rx - 2.5),
      );
      ctx.save();
      ctx.globalAlpha = 0.78;
      ctx.strokeStyle = f.borderColor;
      ctx.lineWidth = f.innerStrokeWidth;
      ctx.setLineDash([4, 2.5]);
      ctx.stroke();
      ctx.restore();
    }

    ctx.font = `${layout.fontWeight} ${layout.fontSize}px ${layout.fontStack}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const totalH = layout.lines.length * layout.lineHeight;
    const startY =
      sticker.y + (sticker.height - totalH) / 2 + layout.lineHeight / 2;

    for (let i = 0; i < layout.lines.length; i++) {
      const line = layout.lines[i];
      const ly = startY + i * layout.lineHeight;

      if (layout.outerHaloColor && layout.outerHaloWidth > 0) {
        ctx.strokeStyle = layout.outerHaloColor;
        ctx.lineWidth = layout.outerHaloWidth;
        ctx.strokeText(line, cx, ly);
      }
      if (layout.innerStrokeColor && layout.innerStrokeWidth > 0) {
        ctx.strokeStyle = layout.innerStrokeColor;
        ctx.lineWidth = layout.innerStrokeWidth;
        ctx.strokeText(line, cx, ly);
      }
      ctx.fillStyle = layout.fillColor;
      ctx.fillText(line, cx, ly);
    }

    ctx.restore();
    return true;
  }

  if (!isBoundsAwareShapeKind(normalizedKind)) {
    return false;
  }

  ctx.save();
  if (sticker.rotation) {
    ctx.translate(cx, cy);
    ctx.rotate((sticker.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  const w = Math.max(4, sticker.width);
  const h = Math.max(4, sticker.height);
  const pad = 2.5;

  if (normalizedKind === "shape-rect") {
    const rx = Math.min(10, Math.min(w, h) * 0.16);
    traceRoundedRect(
      ctx,
      sticker.x + pad,
      sticker.y + pad,
      Math.max(4, w - pad * 2),
      Math.max(4, h - pad * 2),
      rx,
    );
    ctx.save();
    ctx.globalAlpha = coloringMode ? 1 : 0.22;
    ctx.fillStyle = coloringMode ? "#ffffff" : fill;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = coloringMode ? ink : fill;
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.stroke();
  } else if (normalizedKind === "shape-circle") {
    const rx = Math.max(2, w / 2 - pad);
    const ry = Math.max(2, h / 2 - pad);
    ctx.beginPath();
    if (typeof ctx.ellipse === "function") {
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(cx, cy, Math.min(rx, ry), 0, Math.PI * 2);
    }
    ctx.save();
    ctx.globalAlpha = coloringMode ? 1 : 0.22;
    ctx.fillStyle = coloringMode ? "#ffffff" : fill;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = coloringMode ? ink : fill;
    ctx.lineWidth = 3;
    ctx.stroke();
  } else if (normalizedKind === "shape-highlight") {
    const rx = Math.min(12, h * 0.36);
    traceRoundedRect(ctx, sticker.x + 1, sticker.y + 1, w - 2, h - 2, rx);
    if (!coloringMode) {
      ctx.globalCompositeOperation = "multiply";
      ctx.globalAlpha = 0.44;
      ctx.fillStyle = fill;
      ctx.fill();
    } else {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  } else if (normalizedKind === "shape-ring") {
    const ringStroke = clamp(Math.min(w, h) * 0.1, 4, 10);
    const rx = Math.max(2, w / 2 - ringStroke / 2 - 2);
    const ry = Math.max(2, h / 2 - ringStroke / 2 - 2);
    ctx.beginPath();
    if (typeof ctx.ellipse === "function") {
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(cx, cy, Math.min(rx, ry), 0, Math.PI * 2);
    }
    // Crisp white halo underneath so ring pops on dark panels
    if (!coloringMode) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.82)";
      ctx.lineWidth = ringStroke + 3;
      ctx.stroke();
    }
    ctx.strokeStyle = coloringMode ? ink : fill;
    ctx.lineWidth = ringStroke;
    ctx.stroke();
  } else if (normalizedKind === "shape-line") {
    const strokeW = clamp(Math.min(w, h) * 0.18, 3, 7);
    const inset = Math.min(8, w * 0.08);
    ctx.beginPath();
    ctx.moveTo(sticker.x + inset, cy);
    ctx.lineTo(sticker.x + w - inset, cy);
    ctx.lineCap = "round";
    if (!coloringMode) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
      ctx.lineWidth = strokeW + 2.5;
      ctx.stroke();
    }
    ctx.strokeStyle = coloringMode ? ink : fill;
    ctx.lineWidth = strokeW;
    ctx.stroke();
  }

  const label = sticker.label?.trim();
  if (label) {
    const fontSize = clamp(Math.round(Math.min(w, h) * 0.22), 11, 18);
    ctx.font = `700 ${fontSize}px ${resolveComicFontStack("Nunito Variable")}`;
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, cx, sticker.y + h + 10, Math.max(w * 1.4, 80));
  }

  ctx.restore();
  return true;
}

/**
 * Builds standalone SVG markup for bounds-aware geometric shapes & `image-text-*` stickers.
 * Returns `null` if caller should use the standard 64x64 stamp markup.
 */
export function buildExtendedStickerSvgMarkup(
  sticker: ComicSticker,
  normalizedKind: string,
  fill: string,
  ink: string,
  coloringMode: boolean,
): string | null {
  const cx = round2(sticker.x + sticker.width / 2);
  const cy = round2(sticker.y + sticker.height / 2);

  if (isImageTextStickerKind(normalizedKind)) {
    const layout = computeImageTextLayout(
      normalizedKind,
      sticker.width,
      sticker.height,
      sticker.color,
      sticker.label,
      coloringMode,
    );
    const totalRot = round2((sticker.rotation ?? 0) + layout.tiltDeg);
    const transformAttr =
      Math.abs(totalRot) > 1e-3
        ? ` transform="rotate(${totalRot} ${cx} ${cy})"`
        : "";

    const parts: string[] = [];
    if (layout.stampFrame) {
      const f = layout.stampFrame;
      parts.push(
        `<rect x="${round2(sticker.x + f.x)}" y="${round2(sticker.y + f.y)}" width="${round2(f.width)}" height="${round2(f.height)}" rx="${round2(f.rx)}" fill="${escapeXml(f.bgFill)}" stroke="${escapeXml(f.borderColor)}" stroke-width="${f.outerStrokeWidth}" />`,
        `<rect x="${round2(sticker.x + f.x + f.innerInset)}" y="${round2(sticker.y + f.y + f.innerInset)}" width="${round2(Math.max(4, f.width - f.innerInset * 2))}" height="${round2(Math.max(4, f.height - f.innerInset * 2))}" rx="${round2(Math.max(2, f.rx - 2.5))}" fill="none" stroke="${escapeXml(f.borderColor)}" stroke-width="${f.innerStrokeWidth}" stroke-opacity="0.78" stroke-dasharray="4 2.5" />`,
      );
    }

    const totalH = layout.lines.length * layout.lineHeight;
    const startY =
      sticker.y + (sticker.height - totalH) / 2 + layout.lineHeight / 2;
    const letterSpacingAttr =
      layout.letterSpacing > 0
        ? ` letter-spacing="${layout.letterSpacing}"`
        : "";
    const baseTextAttrs = `font-family="${escapeXml(layout.fontStack)}" font-size="${layout.fontSize}" font-weight="${layout.fontWeight}" text-anchor="middle" dominant-baseline="central"${letterSpacingAttr}`;

    const tspans = layout.lines
      .map(
        (line, idx) =>
          `<tspan x="${cx}" y="${round2(startY + idx * layout.lineHeight)}">${escapeXml(line)}</tspan>`,
      )
      .join("");

    // Render outer halo pass when both outer halo and inner dark stroke are present (image-text-impact)
    if (
      layout.outerHaloColor &&
      layout.outerHaloWidth > 0 &&
      layout.innerStrokeColor &&
      layout.innerStrokeWidth > 0
    ) {
      parts.push(
        `<text ${baseTextAttrs} fill="none" stroke="${escapeXml(layout.outerHaloColor)}" stroke-width="${layout.outerHaloWidth}" stroke-linejoin="round" stroke-linecap="round">${tspans}</text>`,
        `<text ${baseTextAttrs} fill="${escapeXml(layout.fillColor)}" stroke="${escapeXml(layout.innerStrokeColor)}" stroke-width="${layout.innerStrokeWidth}" paint-order="stroke fill" stroke-linejoin="round" stroke-linecap="round">${tspans}</text>`,
      );
    } else if (layout.outerHaloColor && layout.outerHaloWidth > 0) {
      parts.push(
        `<text ${baseTextAttrs} fill="${escapeXml(layout.fillColor)}" stroke="${escapeXml(layout.outerHaloColor)}" stroke-width="${layout.outerHaloWidth}" paint-order="stroke fill" stroke-linejoin="round" stroke-linecap="round">${tspans}</text>`,
      );
    } else {
      parts.push(
        `<text ${baseTextAttrs} fill="${escapeXml(layout.fillColor)}">${tspans}</text>`,
      );
    }

    return `<g data-sticker-id="${escapeXml(sticker.id)}" data-sticker-kind="${escapeXml(normalizedKind)}"${transformAttr}>${parts.join("")}</g>`;
  }

  if (!isBoundsAwareShapeKind(normalizedKind)) {
    return null;
  }

  const transformAttr = sticker.rotation
    ? ` transform="rotate(${round2(sticker.rotation)} ${cx} ${cy})"`
    : "";
  const w = Math.max(4, sticker.width);
  const h = Math.max(4, sticker.height);
  const pad = 2.5;
  const shapeParts: string[] = [];

  if (normalizedKind === "shape-rect") {
    const rx = round2(Math.min(10, Math.min(w, h) * 0.16));
    shapeParts.push(
      `<rect x="${round2(sticker.x + pad)}" y="${round2(sticker.y + pad)}" width="${round2(Math.max(4, w - pad * 2))}" height="${round2(Math.max(4, h - pad * 2))}" rx="${rx}" fill="${escapeXml(coloringMode ? "#ffffff" : fill)}" fill-opacity="${coloringMode ? 1 : 0.22}" stroke="${escapeXml(coloringMode ? ink : fill)}" stroke-width="3" stroke-linejoin="round" />`,
    );
  } else if (normalizedKind === "shape-circle") {
    const rx = round2(Math.max(2, w / 2 - pad));
    const ry = round2(Math.max(2, h / 2 - pad));
    shapeParts.push(
      `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${escapeXml(coloringMode ? "#ffffff" : fill)}" fill-opacity="${coloringMode ? 1 : 0.22}" stroke="${escapeXml(coloringMode ? ink : fill)}" stroke-width="3" />`,
    );
  } else if (normalizedKind === "shape-highlight") {
    const rx = round2(Math.min(12, h * 0.36));
    if (coloringMode) {
      shapeParts.push(
        `<rect x="${round2(sticker.x + 1)}" y="${round2(sticker.y + 1)}" width="${round2(w - 2)}" height="${round2(h - 2)}" rx="${rx}" fill="none" stroke="${escapeXml(ink)}" stroke-width="1.5" stroke-dasharray="5 3" />`,
      );
    } else {
      shapeParts.push(
        `<rect x="${round2(sticker.x + 1)}" y="${round2(sticker.y + 1)}" width="${round2(w - 2)}" height="${round2(h - 2)}" rx="${rx}" fill="${escapeXml(fill)}" fill-opacity="0.44" style="mix-blend-mode:multiply" />`,
      );
    }
  } else if (normalizedKind === "shape-ring") {
    const ringStroke = round2(clamp(Math.min(w, h) * 0.1, 4, 10));
    const rx = round2(Math.max(2, w / 2 - ringStroke / 2 - 2));
    const ry = round2(Math.max(2, h / 2 - ringStroke / 2 - 2));
    if (!coloringMode) {
      shapeParts.push(
        `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="#ffffff" stroke-opacity="0.82" stroke-width="${round2(ringStroke + 3)}" />`,
      );
    }
    shapeParts.push(
      `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${escapeXml(coloringMode ? ink : fill)}" stroke-width="${ringStroke}" />`,
    );
  } else if (normalizedKind === "shape-line") {
    const strokeW = round2(clamp(Math.min(w, h) * 0.18, 3, 7));
    const inset = Math.min(8, w * 0.08);
    const x1 = round2(sticker.x + inset);
    const x2 = round2(sticker.x + w - inset);
    if (!coloringMode) {
      shapeParts.push(
        `<line x1="${x1}" y1="${cy}" x2="${x2}" y2="${cy}" stroke="#ffffff" stroke-opacity="0.78" stroke-width="${round2(strokeW + 2.5)}" stroke-linecap="round" />`,
      );
    }
    shapeParts.push(
      `<line x1="${x1}" y1="${cy}" x2="${x2}" y2="${cy}" stroke="${escapeXml(coloringMode ? ink : fill)}" stroke-width="${strokeW}" stroke-linecap="round" />`,
    );
  }

  const label = sticker.label?.trim();
  const labelSvg = label
    ? `<text x="${cx}" y="${round2(sticker.y + h + 10)}" font-family="${escapeXml(resolveComicFontStack("Nunito Variable"))}" font-size="${clamp(Math.round(Math.min(w, h) * 0.22), 11, 18)}" font-weight="700" fill="${escapeXml(ink)}" dominant-baseline="central" text-anchor="middle">${escapeXml(label)}</text>`
    : "";

  return `<g data-sticker-id="${escapeXml(sticker.id)}" data-sticker-kind="${escapeXml(normalizedKind)}"${transformAttr}>${shapeParts.join("")}${labelSvg}</g>`;
}
