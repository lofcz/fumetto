import { getPageFormat, PAGE_FORMATS } from "@/model/pageFormats";
import type {
  FumettoDocument,
  ComicBubble,
  ComicPage,
  ComicStyleOptions,
  FrameNode,
  PageFormatId,
  PageFormatSpec,
  Point2D,
  Rect2D,
  ResolvedPanelGeometry,
} from "@/types/comic";

export type QaIssueCode =
  | "bubbleOverflow"
  | "bubbleOverlap"
  | "tailDisconnected"
  | "textTooSmall"
  | "textDensity"
  | "contrastFail"
  | "emptyBubble"
  | "missingPanelImage"
  | "disallowedFont"
  | "invalidFrameTree"
  | "outOfBounds"
  | "bubbleOvercrowding"
  | "emptyPanel"
  | "diacriticCorruption";

export interface QaIssue {
  code: QaIssueCode;
  severity: "error" | "warn";
  message: string;
  pageId?: string;
  pageIndex?: number;
  panelId?: string;
  bubbleId?: string;
}

export interface QaReport {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  issues: QaIssue[];
}

export type ComicQaIssueCode =
  | "bubble_out_of_bounds"
  | "bubble_too_small_font"
  | "bubble_too_dense"
  | "bubble_overcrowding"
  | "empty_panel"
  | "diacritic_corruption"
  | "tail_disconnected"
  | "bubble_overflow"
  | "bubble_overlap"
  | "contrast_fail"
  | "empty_bubble"
  | "missing_panel_image"
  | "disallowed_font"
  | "invalid_frame_tree";

export interface ComicQaIssue {
  code: ComicQaIssueCode;
  severity: "error" | "warn";
  message: string;
  pageId?: string;
  pageIndex?: number;
  panelId?: string;
  bubbleId?: string;
}

export interface ComicQaReport {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  issues: ComicQaIssue[];
}

const QA_CODE_TO_SNAKE: Record<QaIssueCode, ComicQaIssueCode> = {
  outOfBounds: "bubble_out_of_bounds",
  textTooSmall: "bubble_too_small_font",
  textDensity: "bubble_too_dense",
  bubbleOvercrowding: "bubble_overcrowding",
  emptyPanel: "empty_panel",
  diacriticCorruption: "diacritic_corruption",
  tailDisconnected: "tail_disconnected",
  bubbleOverflow: "bubble_overflow",
  bubbleOverlap: "bubble_overlap",
  contrastFail: "contrast_fail",
  emptyBubble: "empty_bubble",
  missingPanelImage: "missing_panel_image",
  disallowedFont: "disallowed_font",
  invalidFrameTree: "invalid_frame_tree",
};

export { PAGE_FORMATS };

export function getPageFormatSpec(format: PageFormatId | PageFormatSpec): PageFormatSpec {
  if (typeof format === "string") {
    return getPageFormat(format);
  }
  return format;
}

/**
 * Empirically verified OFL fonts supporting full Czech, Slovak, Polish & English diacritics.
 */
export const ALLOWED_COMIC_FONTS: readonly string[] = [
  "Comic Relief",
  "Balsamiq Sans",
  "Shantell Sans",
  "Patrick Hand",
  "Bangers",
  "Nunito",
];

/**
 * Fonts explicitly banned because they drop Central European diacritic glyphs (č, ř, š, ě, ů, ł, ą, ę).
 */
export const BANNED_COMIC_FONTS: readonly string[] = ["Comic Neue", "Fredoka"];

export function isBannedComicFont(fontFamily?: string): boolean {
  if (!fontFamily) return false;
  const normalized = fontFamily.toLowerCase();
  return BANNED_COMIC_FONTS.some((banned) => normalized.includes(banned.toLowerCase()));
}

const MOJIBAKE_PATTERN =
  /(?:\uFFFD|Ã[\u0080-\u00BF]|Å[\u0080-\u00BF]|Ä[\u0080-\u00BF]|â€[™œž¦“”–—]|Ãƒ)/;

export function hasDiacriticCorruption(text: string): boolean {
  if (!text) return false;
  return MOJIBAKE_PATTERN.test(text);
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED_COLORS: Readonly<Record<string, RgbColor>> = {
  white: { r: 255, g: 255, b: 255, a: 1 },
  black: { r: 0, g: 0, b: 0, a: 1 },
  transparent: { r: 0, g: 0, b: 0, a: 0 },
  none: { r: 0, g: 0, b: 0, a: 0 },
  yellow: { r: 255, g: 255, b: 0, a: 1 },
  ivory: { r: 255, g: 255, b: 240, a: 1 },
  beige: { r: 245, g: 245, b: 220, a: 1 },
  gray: { r: 128, g: 128, b: 128, a: 1 },
  grey: { r: 128, g: 128, b: 128, a: 1 },
  red: { r: 255, g: 0, b: 0, a: 1 },
  green: { r: 0, g: 128, b: 0, a: 1 },
  blue: { r: 0, g: 0, b: 255, a: 1 },
};

function parseCssColor(input: string): RgbColor | null {
  const value = input.trim().toLowerCase();
  if (!value) return null;
  if (NAMED_COLORS[value]) {
    return NAMED_COLORS[value];
  }

  if (value.startsWith("#")) {
    const hex = value.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
      return { r, g, b, a };
    }
    return null;
  }

  const rgbMatch = value.match(
    /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/,
  );
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith("%") ? Number(rgbMatch[4].slice(0, -1)) / 100 : Number(rgbMatch[4]);
    }
    if ([r, g, b, a].some((n) => !Number.isFinite(n))) return null;
    return {
      r: Math.max(0, Math.min(255, r)),
      g: Math.max(0, Math.min(255, g)),
      b: Math.max(0, Math.min(255, b)),
      a: Math.max(0, Math.min(1, a)),
    };
  }

  return null;
}

function relativeLuminance(color: RgbColor): number {
  const toLinear = (channel: number): number => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(color.r) + 0.7152 * toLinear(color.g) + 0.0722 * toLinear(color.b);
}

function compositeOver(fg: RgbColor, bg: RgbColor): RgbColor {
  const alpha = fg.a + bg.a * (1 - fg.a);
  if (alpha <= 0) return { r: 255, g: 255, b: 255, a: 1 };
  return {
    r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / alpha,
    g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / alpha,
    b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / alpha,
    a: alpha,
  };
}

/**
 * Computes WCAG 2.1 contrast ratio between two CSS colors (returns 1..21, or null if unparseable).
 */
export function contrastRatio(foreground: string, background: string): number | null {
  const fg = parseCssColor(foreground);
  const bg = parseCssColor(background);
  if (!fg || !bg) return null;
  const opaqueBg = bg.a < 1 ? compositeOver(bg, NAMED_COLORS.white) : bg;
  const opaqueFg = fg.a < 1 ? compositeOver(fg, opaqueBg) : fg;
  const l1 = relativeLuminance(opaqueFg);
  const l2 = relativeLuminance(opaqueBg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function rectToPolygon(rect: Rect2D): Point2D[] {
  return [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ];
}

function rectIntersection(a: Rect2D, b: Rect2D): Rect2D | null {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

function unionRectArea(rects: Rect2D[]): number {
  if (rects.length === 0) return 0;
  const xs = Array.from(
    new Set(rects.flatMap((r) => [r.x, r.x + r.width])),
  ).sort((a, b) => a - b);
  let total = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const x0 = xs[i];
    const x1 = xs[i + 1];
    const dx = x1 - x0;
    if (dx <= 0) continue;
    const intervals: Array<[number, number]> = [];
    for (const r of rects) {
      if (r.x <= x0 && r.x + r.width >= x1 && r.height > 0) {
        intervals.push([r.y, r.y + r.height]);
      }
    }
    if (intervals.length === 0) continue;
    intervals.sort((a, b) => a[0] - b[0]);
    let curStart = intervals[0][0];
    let curEnd = intervals[0][1];
    for (let j = 1; j < intervals.length; j++) {
      const [s, e] = intervals[j];
      if (s <= curEnd) {
        if (e > curEnd) curEnd = e;
      } else {
        total += dx * (curEnd - curStart);
        curStart = s;
        curEnd = e;
      }
    }
    total += dx * (curEnd - curStart);
  }
  return total;
}

/**
 * Pure deterministic BSP FrameNode resolver producing LTR-ordered panel bounds.
 * `direction: "horizontal"` creates a horizontal cut (top `first` / bottom `second`).
 * `direction: "vertical"` creates a vertical cut (left `first` / right `second`).
 */
export function resolveFrameTreeBounds(
  frameTree: FrameNode,
  format: PageFormatSpec,
  margin: number,
  gutter: number,
): ResolvedPanelGeometry[] {
  const safeMargin = Number.isFinite(margin) ? Math.max(0, margin) : 24;
  const safeGutter = Number.isFinite(gutter) ? Math.max(0, gutter) : 12;
  const rootRect: Rect2D = {
    x: safeMargin,
    y: safeMargin,
    width: Math.max(0, format.width - safeMargin * 2),
    height: Math.max(0, format.height - safeMargin * 2),
  };

  const leaves: Array<{
    panelId: string;
    leafId: string;
    bounds: Rect2D;
    polygon: Point2D[];
  }> = [];

  const walk = (node: FrameNode, rect: Rect2D): void => {
    if (node.kind === "leaf") {
      const bounds: Rect2D = {
        x: node.bleed?.left ? 0 : rect.x,
        y: node.bleed?.top ? 0 : rect.y,
        width:
          rect.width +
          (node.bleed?.left ? rect.x : 0) +
          (node.bleed?.right ? Math.max(0, format.width - (rect.x + rect.width)) : 0),
        height:
          rect.height +
          (node.bleed?.top ? rect.y : 0) +
          (node.bleed?.bottom ? Math.max(0, format.height - (rect.y + rect.height)) : 0),
      };
      leaves.push({
        panelId: node.panelId,
        leafId: node.id,
        bounds,
        polygon: rectToPolygon(bounds),
      });
      return;
    }

    const ratio = Number.isFinite(node.ratio) ? Math.max(0.05, Math.min(0.95, node.ratio)) : 0.5;
    const splitGutter =
      node.gutter !== undefined && Number.isFinite(node.gutter)
        ? Math.max(0, node.gutter)
        : safeGutter;

    if (node.direction === "horizontal") {
      const avail = Math.max(0, rect.height - splitGutter);
      const firstH = avail * ratio;
      const secondH = avail - firstH;
      walk(node.first, { x: rect.x, y: rect.y, width: rect.width, height: firstH });
      walk(node.second, {
        x: rect.x,
        y: rect.y + firstH + splitGutter,
        width: rect.width,
        height: secondH,
      });
    } else {
      const avail = Math.max(0, rect.width - splitGutter);
      const firstW = avail * ratio;
      const secondW = avail - firstW;
      walk(node.first, { x: rect.x, y: rect.y, width: firstW, height: rect.height });
      walk(node.second, {
        x: rect.x + firstW + splitGutter,
        y: rect.y,
        width: secondW,
        height: rect.height,
      });
    }
  };

  walk(frameTree, rootRect);

  // Strictly LTR Western/European reading order: top-to-bottom bands, then left-to-right.
  const minHeight = leaves.reduce(
    (acc, leaf) => Math.min(acc, leaf.bounds.height || acc),
    format.height,
  );
  const rowTolerance = Math.max(12, minHeight * 0.35);

  leaves.sort((a, b) => {
    if (Math.abs(a.bounds.y - b.bounds.y) <= rowTolerance) {
      return a.bounds.x - b.bounds.x;
    }
    return a.bounds.y - b.bounds.y;
  });

  return leaves.map((leaf, index) => ({
    panelId: leaf.panelId,
    leafId: leaf.leafId,
    polygon: leaf.polygon,
    bounds: leaf.bounds,
    readingOrder: index,
  }));
}

function validateFrameTreeStructure(
  page: ComicPage,
  format: PageFormatSpec,
  pageIndex: number | undefined,
  issues: QaIssue[],
): { leafPanelIds: Set<string>; bleedByPanelId: Map<string, { top?: boolean; right?: boolean; bottom?: boolean; left?: boolean }> } {
  const leafPanelIds = new Set<string>();
  const bleedByPanelId = new Map<
    string,
    { top?: boolean; right?: boolean; bottom?: boolean; left?: boolean }
  >();

  if (!page.frameTree || typeof page.frameTree !== "object") {
    issues.push({
      code: "invalidFrameTree",
      severity: "error",
      message: "Page is missing a valid frameTree root node.",
      pageId: page.id,
      pageIndex,
    });
    return { leafPanelIds, bleedByPanelId };
  }

  const seenNodeIds = new Set<string>();

  const visit = (node: FrameNode | undefined): void => {
    if (!node || typeof node !== "object") {
      issues.push({
        code: "invalidFrameTree",
        severity: "error",
        message: "Encountered null or invalid FrameNode in frameTree.",
        pageId: page.id,
        pageIndex,
      });
      return;
    }
    if (!node.id || typeof node.id !== "string") {
      issues.push({
        code: "invalidFrameTree",
        severity: "error",
        message: "FrameNode is missing a valid string id.",
        pageId: page.id,
        pageIndex,
      });
    } else if (seenNodeIds.has(node.id)) {
      issues.push({
        code: "invalidFrameTree",
        severity: "error",
        message: `Duplicate FrameNode id "${node.id}" in frameTree.`,
        pageId: page.id,
        pageIndex,
      });
    } else {
      seenNodeIds.add(node.id);
    }

    if (node.kind === "leaf") {
      if (!node.panelId || typeof node.panelId !== "string") {
        issues.push({
          code: "invalidFrameTree",
          severity: "error",
          message: `Frame leaf "${node.id}" is missing a panelId.`,
          pageId: page.id,
          pageIndex,
        });
        return;
      }
      if (leafPanelIds.has(node.panelId)) {
        issues.push({
          code: "invalidFrameTree",
          severity: "error",
          message: `Panel "${node.panelId}" is referenced by multiple frameTree leaves.`,
          pageId: page.id,
          pageIndex,
          panelId: node.panelId,
        });
      }
      leafPanelIds.add(node.panelId);
      if (node.bleed) {
        bleedByPanelId.set(node.panelId, node.bleed);
      }
      if (!page.panels[node.panelId]) {
        issues.push({
          code: "invalidFrameTree",
          severity: "error",
          message: `Frame leaf "${node.id}" references missing panel "${node.panelId}".`,
          pageId: page.id,
          pageIndex,
          panelId: node.panelId,
        });
      }
      return;
    }

    if (node.kind === "split") {
      if (node.direction !== "horizontal" && node.direction !== "vertical") {
        issues.push({
          code: "invalidFrameTree",
          severity: "error",
          message: `Split node "${node.id}" has invalid direction "${String(node.direction)}".`,
          pageId: page.id,
          pageIndex,
        });
      }
      if (!Number.isFinite(node.ratio) || node.ratio < 0.05 || node.ratio > 0.95) {
        issues.push({
          code: "invalidFrameTree",
          severity: "error",
          message: `Split node "${node.id}" ratio ${String(node.ratio)} is outside (0.05..0.95).`,
          pageId: page.id,
          pageIndex,
        });
      }
      if (node.slant !== undefined && (!Number.isFinite(node.slant) || Math.abs(node.slant) > 0.35)) {
        issues.push({
          code: "invalidFrameTree",
          severity: "error",
          message: `Split node "${node.id}" slant ${String(node.slant)} exceeds safe range (-0.35..0.35).`,
          pageId: page.id,
          pageIndex,
        });
      }
      visit(node.first);
      visit(node.second);
      return;
    }

    issues.push({
      code: "invalidFrameTree",
      severity: "error",
      message: "FrameNode has unrecognized kind.",
      pageId: page.id,
      pageIndex,
    });
  };

  visit(page.frameTree);

  if (leafPanelIds.size > 0) {
    const geometries = resolveFrameTreeBounds(page.frameTree, format, page.margin, page.gutter);
    for (const geo of geometries) {
      if (geo.bounds.width < 20 || geo.bounds.height < 20) {
        issues.push({
          code: "invalidFrameTree",
          severity: "error",
          message: `Panel "${geo.panelId}" resolved to degenerate bounds (${Math.round(geo.bounds.width)}x${Math.round(geo.bounds.height)}px).`,
          pageId: page.id,
          pageIndex,
          panelId: geo.panelId,
        });
      }
    }
  }

  return { leafPanelIds, bleedByPanelId };
}

function estimateWrappedLines(text: string, innerWidth: number, fontSize: number): {
  lines: number;
  longestWordOverflows: boolean;
} {
  const avgCharWidth = Math.max(4, fontSize * 0.54);
  const charsPerLine = Math.max(4, Math.floor(innerWidth / avgCharWidth));
  const paragraphs = text.split(/\r?\n/);
  let totalLines = 0;
  let longestWordOverflows = false;

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      totalLines += 1;
      continue;
    }
    const words = trimmed.split(/\s+/);
    let lineLen = 0;
    let paraLines = 1;
    for (const word of words) {
      if (word.length > charsPerLine + 2) {
        longestWordOverflows = true;
      }
      if (lineLen === 0) {
        lineLen = word.length;
        if (word.length > charsPerLine) {
          paraLines += Math.ceil(word.length / charsPerLine) - 1;
          lineLen = word.length % charsPerLine || charsPerLine;
        }
      } else if (lineLen + 1 + word.length <= charsPerLine) {
        lineLen += 1 + word.length;
      } else {
        paraLines += 1;
        lineLen = word.length;
        if (word.length > charsPerLine) {
          paraLines += Math.ceil(word.length / charsPerLine) - 1;
          lineLen = word.length % charsPerLine || charsPerLine;
        }
      }
    }
    totalLines += paraLines;
  }

  return { lines: Math.max(1, totalLines), longestWordOverflows };
}

function pointToRectDistance(px: number, py: number, rect: Rect2D): number {
  const dx = Math.max(rect.x - px, 0, px - (rect.x + rect.width));
  const dy = Math.max(rect.y - py, 0, py - (rect.y + rect.height));
  return Math.hypot(dx, dy);
}

function defaultBubbleFill(bubble: ComicBubble, pageBackground: string): string {
  if (bubble.fill) return bubble.fill;
  if (bubble.variant === "caption" || bubble.variant === "narration") return "#fef9c3";
  if (bubble.variant === "sfx") return pageBackground || "#ffffff";
  return "#ffffff";
}

function defaultBubbleTextColor(bubble: ComicBubble): string {
  return bubble.textColor || "#18181b";
}

/**
 * Deterministic, DOM-free QA validator for a single comic page.
 */
export function validatePage(
  page: ComicPage,
  format: PageFormatSpec | PageFormatId,
  styleOptions: ComicStyleOptions,
  pageIndex?: number,
): QaIssue[] {
  const spec = getPageFormatSpec(format);
  const issues: QaIssue[] = [];

  if (page.title && hasDiacriticCorruption(page.title)) {
    issues.push({
      code: "diacriticCorruption",
      severity: "error",
      message: `Page title contains corrupted diacritics or replacement characters: "${page.title.slice(0, 40)}".`,
      pageId: page.id,
      pageIndex,
    });
  }

  const { bleedByPanelId } = validateFrameTreeStructure(page, spec, pageIndex, issues);
  const geometries =
    page.frameTree && typeof page.frameTree === "object"
      ? resolveFrameTreeBounds(page.frameTree, spec, page.margin, page.gutter)
      : [];
  const geoByPanelId = new Map<string, ResolvedPanelGeometry>(
    geometries.map((g) => [g.panelId, g]),
  );

  // Check bubbles individually
  const bubbles = page.bubbles ?? [];
  for (const bubble of bubbles) {
    const effectiveFont = bubble.fontFamily ?? styleOptions.defaultFontFamily;
    const effectiveFontSize = bubble.fontSize ?? styleOptions.defaultFontSize ?? 15;
    const bubbleRect: Rect2D = {
      x: bubble.x,
      y: bubble.y,
      width: bubble.width,
      height: bubble.height,
    };

    // 1. Disallowed fonts (Comic Neue, Fredoka drop CS/SK/PL glyphs)
    if (isBannedComicFont(effectiveFont)) {
      issues.push({
        code: "disallowedFont",
        severity: "error",
        message: `Bubble "${bubble.id}" uses banned font "${effectiveFont}" which drops Czech/Slovak/Polish diacritics.`,
        pageId: page.id,
        pageIndex,
        panelId: bubble.panelId,
        bubbleId: bubble.id,
      });
    }

    // 2. Diacritic corruption
    if (hasDiacriticCorruption(bubble.text) || (bubble.speaker && hasDiacriticCorruption(bubble.speaker))) {
      issues.push({
        code: "diacriticCorruption",
        severity: "error",
        message: `Bubble "${bubble.id}" contains corrupted diacritics or replacement characters (U+FFFD / mojibake).`,
        pageId: page.id,
        pageIndex,
        panelId: bubble.panelId,
        bubbleId: bubble.id,
      });
    }

    // 3. Out of bounds (page edges = error; outside page margin without bleed = warn)
    const outsidePage =
      bubble.x < 0 ||
      bubble.y < 0 ||
      bubble.x + bubble.width > spec.width ||
      bubble.y + bubble.height > spec.height;
    if (outsidePage) {
      issues.push({
        code: "outOfBounds",
        severity: "error",
        message: `Bubble "${bubble.id}" extends outside page bounds (${spec.width}x${spec.height}px).`,
        pageId: page.id,
        pageIndex,
        panelId: bubble.panelId,
        bubbleId: bubble.id,
      });
    } else if (page.margin > 0) {
      const bleed = bubble.panelId ? bleedByPanelId.get(bubble.panelId) : undefined;
      const minX = bleed?.left ? 0 : page.margin - 2;
      const minY = bleed?.top ? 0 : page.margin - 2;
      const maxX = bleed?.right ? spec.width : spec.width - page.margin + 2;
      const maxY = bleed?.bottom ? spec.height : spec.height - page.margin + 2;
      if (
        bubble.x < minX ||
        bubble.y < minY ||
        bubble.x + bubble.width > maxX ||
        bubble.y + bubble.height > maxY
      ) {
        issues.push({
          code: "outOfBounds",
          severity: "warn",
          message: `Bubble "${bubble.id}" clips outside the page safe print margin (${page.margin}px).`,
          pageId: page.id,
          pageIndex,
          panelId: bubble.panelId,
          bubbleId: bubble.id,
        });
      }
    }

    // 4. Legibility floor (fontSize < 12 error; 12..12.99 warn for 13px floor)
    if (effectiveFontSize < 12) {
      issues.push({
        code: "textTooSmall",
        severity: "error",
        message: `Bubble "${bubble.id}" font size (${effectiveFontSize}px) is below the minimum 12px readability floor.`,
        pageId: page.id,
        pageIndex,
        panelId: bubble.panelId,
        bubbleId: bubble.id,
      });
    } else if (effectiveFontSize < 13) {
      issues.push({
        code: "textTooSmall",
        severity: "warn",
        message: `Bubble "${bubble.id}" font size (${effectiveFontSize}px) is below the recommended 13px classroom floor.`,
        pageId: page.id,
        pageIndex,
        panelId: bubble.panelId,
        bubbleId: bubble.id,
      });
    }

    // 5. Empty bubble check (skipped in wordlessMode / worksheetBlankBubbles or blank-fill variant)
    const trimmedText = bubble.text.trim();
    if (
      !styleOptions.wordlessMode &&
      !styleOptions.worksheetBlankBubbles &&
      bubble.variant !== "blank-fill" &&
      trimmedText.length === 0
    ) {
      issues.push({
        code: "emptyBubble",
        severity: "warn",
        message: `Bubble "${bubble.id}" (${bubble.variant}) has no text.`,
        pageId: page.id,
        pageIndex,
        panelId: bubble.panelId,
        bubbleId: bubble.id,
      });
    }

    // 6. Text density & overflow checks
    if (trimmedText.length > 0 && bubble.variant !== "blank-fill") {
      const words = trimmedText.split(/\s+/).filter(Boolean);
      const isCaption = bubble.variant === "caption" || bubble.variant === "narration";
      const warnLimit = isCaption ? 28 : 24;
      const errLimit = isCaption ? 42 : 36;
      if (words.length > errLimit) {
        issues.push({
          code: "textDensity",
          severity: "error",
          message: `Bubble "${bubble.id}" has ${words.length} words (exceeds hard limit of ${errLimit} words per bubble).`,
          pageId: page.id,
          pageIndex,
          panelId: bubble.panelId,
          bubbleId: bubble.id,
        });
      } else if (words.length > warnLimit) {
        issues.push({
          code: "textDensity",
          severity: "warn",
          message: `Bubble "${bubble.id}" has ${words.length} words (recommended max ${warnLimit} words for classroom readability).`,
          pageId: page.id,
          pageIndex,
          panelId: bubble.panelId,
          bubbleId: bubble.id,
        });
      }

      const padX = Math.min(14, bubble.width * 0.12);
      const padY = Math.min(10, bubble.height * 0.14);
      const innerW = Math.max(16, bubble.width - padX * 2);
      const innerH = Math.max(16, bubble.height - padY * 2);
      const { lines, longestWordOverflows } = estimateWrappedLines(
        trimmedText,
        innerW,
        effectiveFontSize,
      );
      const neededHeight = lines * effectiveFontSize * 1.24;
      if (neededHeight > innerH * 1.65) {
        issues.push({
          code: "bubbleOverflow",
          severity: "error",
          message: `Bubble "${bubble.id}" text severely overflows its bounding box (${Math.round(neededHeight)}px needed vs ${Math.round(innerH)}px available).`,
          pageId: page.id,
          pageIndex,
          panelId: bubble.panelId,
          bubbleId: bubble.id,
        });
      } else if (neededHeight > innerH * 1.18 || longestWordOverflows) {
        issues.push({
          code: "bubbleOverflow",
          severity: "warn",
          message: `Bubble "${bubble.id}" text may overflow its bounding box; widen or shorten the text.`,
          pageId: page.id,
          pageIndex,
          panelId: bubble.panelId,
          bubbleId: bubble.id,
        });
      }
    }

    // 7. WCAG AA contrast check
    if (bubble.variant !== "sfx" || (bubble.fill && bubble.fill !== "transparent" && bubble.fill !== "none")) {
      const fill = defaultBubbleFill(bubble, page.backgroundColor);
      const textColor = defaultBubbleTextColor(bubble);
      const ratio = contrastRatio(textColor, fill);
      const isLargeText =
        effectiveFontSize >= 18 || (effectiveFontSize >= 14 && (bubble.fontWeight ?? 400) >= 700);
      const threshold = isLargeText ? 3.0 : 4.5;
      if (ratio !== null && ratio < threshold) {
        issues.push({
          code: "contrastFail",
          severity: "error",
          message: `Bubble "${bubble.id}" fails WCAG AA contrast (${ratio.toFixed(2)}:1 < ${threshold.toFixed(1)}:1 for ${textColor} on ${fill}).`,
          pageId: page.id,
          pageIndex,
          panelId: bubble.panelId,
          bubbleId: bubble.id,
        });
      }
    }

    // 8. Tail disconnected check
    if (bubble.tail?.enabled) {
      const { tipX, tipY } = bubble.tail;
      if (
        !Number.isFinite(tipX) ||
        !Number.isFinite(tipY) ||
        tipX < 0 ||
        tipX > spec.width ||
        tipY < 0 ||
        tipY > spec.height
      ) {
        issues.push({
          code: "tailDisconnected",
          severity: "error",
          message: `Bubble "${bubble.id}" tail tip (${Math.round(tipX)}, ${Math.round(tipY)}) lies outside page bounds.`,
          pageId: page.id,
          pageIndex,
          panelId: bubble.panelId,
          bubbleId: bubble.id,
        });
      } else {
        const panelGeo = bubble.panelId ? geoByPanelId.get(bubble.panelId) : undefined;
        if (panelGeo) {
          const marginAllowance = Math.max(
            40,
            Math.min(panelGeo.bounds.width, panelGeo.bounds.height) * 0.25,
          );
          const distToPanel = pointToRectDistance(tipX, tipY, panelGeo.bounds);
          if (distToPanel > marginAllowance) {
            issues.push({
              code: "tailDisconnected",
              severity: "warn",
              message: `Bubble "${bubble.id}" tail tip extends ${Math.round(distToPanel)}px outside its parent panel.`,
              pageId: page.id,
              pageIndex,
              panelId: bubble.panelId,
              bubbleId: bubble.id,
            });
          }
        } else {
          const distToBubble = pointToRectDistance(tipX, tipY, bubbleRect);
          const maxTailReach = Math.max(260, Math.max(spec.width, spec.height) * 0.45);
          if (distToBubble > maxTailReach) {
            issues.push({
              code: "tailDisconnected",
              severity: "warn",
              message: `Bubble "${bubble.id}" tail tip is unusually far (${Math.round(distToBubble)}px) from the bubble.`,
              pageId: page.id,
              pageIndex,
              panelId: bubble.panelId,
              bubbleId: bubble.id,
            });
          }
        }
      }
    }
  }

  // 9. Pairwise bubble-to-bubble overlap (> 15% of smaller bubble area)
  for (let i = 0; i < bubbles.length; i++) {
    const a = bubbles[i];
    const rectA: Rect2D = { x: a.x, y: a.y, width: a.width, height: a.height };
    const areaA = a.width * a.height;
    for (let j = i + 1; j < bubbles.length; j++) {
      const b = bubbles[j];
      const rectB: Rect2D = { x: b.x, y: b.y, width: b.width, height: b.height };
      const inter = rectIntersection(rectA, rectB);
      if (!inter) continue;
      const minArea = Math.min(areaA, b.width * b.height);
      if (minArea <= 0) continue;
      const overlapRatio = (inter.width * inter.height) / minArea;
      if (overlapRatio > 0.15) {
        issues.push({
          code: "bubbleOverlap",
          severity: overlapRatio > 0.45 ? "error" : "warn",
          message: `Bubbles "${a.id}" and "${b.id}" overlap by ${Math.round(overlapRatio * 100)}%.`,
          pageId: page.id,
          pageIndex,
          panelId: a.panelId ?? b.panelId,
          bubbleId: b.id,
        });
      }
    }
  }

  // 10. Per-panel checks: overcrowding (> 48% area), missing image, empty panel, caption diacritics
  for (const geo of geometries) {
    const panel = page.panels[geo.panelId];
    if (!panel) continue;

    if (
      (panel.caption && hasDiacriticCorruption(panel.caption)) ||
      (panel.altText && hasDiacriticCorruption(panel.altText))
    ) {
      issues.push({
        code: "diacriticCorruption",
        severity: "error",
        message: `Panel "${geo.panelId}" caption or altText contains corrupted diacritics.`,
        pageId: page.id,
        pageIndex,
        panelId: geo.panelId,
      });
    }

    const panelArea = geo.bounds.width * geo.bounds.height;
    const panelBubbles = bubbles.filter((b) => {
      if (b.panelId === geo.panelId) return true;
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      return (
        cx >= geo.bounds.x &&
        cx <= geo.bounds.x + geo.bounds.width &&
        cy >= geo.bounds.y &&
        cy <= geo.bounds.y + geo.bounds.height
      );
    });

    if (panelArea > 0 && panelBubbles.length > 0 && !styleOptions.wordlessMode) {
      const clippedRects: Rect2D[] = [];
      for (const b of panelBubbles) {
        const inter = rectIntersection(
          { x: b.x, y: b.y, width: b.width, height: b.height },
          geo.bounds,
        );
        if (inter) clippedRects.push(inter);
      }
      const covered = unionRectArea(clippedRects);
      const coverageRatio = covered / panelArea;
      if (coverageRatio > 0.48) {
        issues.push({
          code: "bubbleOvercrowding",
          severity: "warn",
          message: `Bubbles cover ${Math.round(coverageRatio * 100)}% of panel "${geo.panelId}" (recommended max 48%).`,
          pageId: page.id,
          pageIndex,
          panelId: geo.panelId,
        });
      }
    }

    const hasImage = Boolean(panel.imageUrl && panel.imageUrl.trim().length > 0);
    const hasPlaceholder = Boolean(
      panel.placeholderPrompt && panel.placeholderPrompt.trim().length > 0,
    );
    if (!hasImage) {
      issues.push({
        code: "missingPanelImage",
        severity: "warn",
        message: `Panel "${geo.panelId}" does not have an illustration imageUrl yet.`,
        pageId: page.id,
        pageIndex,
        panelId: geo.panelId,
      });
    }
    if (!hasImage && !hasPlaceholder && panelBubbles.length === 0) {
      issues.push({
        code: "emptyPanel",
        severity: "warn",
        message: `Panel "${geo.panelId}" is empty (no imageUrl, placeholderPrompt, or bubbles).`,
        pageId: page.id,
        pageIndex,
        panelId: geo.panelId,
      });
    }
  }

  // 11. Sticker label diacritics
  for (const sticker of page.stickers ?? []) {
    if (sticker.label && hasDiacriticCorruption(sticker.label)) {
      issues.push({
        code: "diacriticCorruption",
        severity: "error",
        message: `Sticker "${sticker.id}" label contains corrupted diacritics.`,
        pageId: page.id,
        pageIndex,
        panelId: sticker.panelId,
      });
    }
  }

  return issues;
}

function summarizeReport<TIssue extends { severity: "error" | "warn" }>(
  issues: TIssue[],
): { ok: boolean; errorCount: number; warningCount: number; issues: TIssue[] } {
  let errorCount = 0;
  let warningCount = 0;
  for (const issue of issues) {
    if (issue.severity === "error") errorCount++;
    else warningCount++;
  }
  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    issues,
  };
}

/**
 * Deterministic, DOM-free QA validator for a complete FumettoDocument.
 */
export function validateDocument(doc: FumettoDocument): QaReport {
  const issues: QaIssue[] = [];
  const format = getPageFormatSpec(doc.format);

  if (isBannedComicFont(doc.styleOptions.defaultFontFamily)) {
    issues.push({
      code: "disallowedFont",
      severity: "error",
      message: `Document defaultFontFamily "${doc.styleOptions.defaultFontFamily}" is banned because it drops Czech/Slovak/Polish diacritics.`,
    });
  }

  if (hasDiacriticCorruption(doc.title) || (doc.description && hasDiacriticCorruption(doc.description))) {
    issues.push({
      code: "diacriticCorruption",
      severity: "error",
      message: "Document title or description contains corrupted diacritics or replacement characters.",
    });
  }

  for (let i = 0; i < doc.pages.length; i++) {
    const pageIssues = validatePage(doc.pages[i], format, doc.styleOptions, i + 1);
    issues.push(...pageIssues);
  }

  return summarizeReport(issues);
}

function toComicQaIssue(issue: QaIssue): ComicQaIssue {
  return {
    ...issue,
    code: QA_CODE_TO_SNAKE[issue.code],
  };
}

/**
 * Snake-case QA report wrapper for single-page validation.
 */
export function validateComicPage(
  page: ComicPage,
  format: PageFormatSpec | PageFormatId,
  styleOptions: ComicStyleOptions,
  pageIndex?: number,
): ComicQaReport {
  const issues = validatePage(page, format, styleOptions, pageIndex).map(toComicQaIssue);
  return summarizeReport(issues);
}

/**
 * Snake-case QA report wrapper for full-document validation.
 */
export function validateComicDocument(doc: FumettoDocument): ComicQaReport {
  const report = validateDocument(doc);
  return summarizeReport(report.issues.map(toComicQaIssue));
}
