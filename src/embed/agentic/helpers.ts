import { getPageFormat } from "@/model/pageFormats";
import type {
  FumettoDocument,
  BubbleTail,
  BubbleVariant,
  ComicBubble,
  ComicPage,
  ComicPanel,
  ComicSticker,
  ComicStyleOptions,
  PageFormatSpec,
  Rect2D,
} from "@/types/comic";
import { validatePage } from "./qa";
import { placePanelBubbles, type ComicRecipeBubbleInput } from "./recipes";
import type {
  FumettoAgentCommand,
  FumettoBubbleAnchor,
  FumettoComicOperation,
  FumettoComicReadOptions,
  FumettoComicSummary,
  FumettoCompactBubble,
  FumettoCompactCharacter,
  FumettoCompactPage,
  FumettoCompactPageHeader,
  FumettoCompactPanel,
  FumettoCompactSticker,
} from "./types";
import { resolvePagePanelsLtr, resolvePageRef, toOneBasedIndex } from "./validators";

const DEFAULT_LIMIT = 40;
const MIN_LIMIT = 1;
const MAX_LIMIT = 100;

const DEFAULT_TEXT_LIMIT = 200;
const MIN_TEXT_LIMIT = 1;
const MAX_TEXT_LIMIT = 500;

const DATA_URI_PATTERN = /^data:/i;

export function clampLimit(limit?: number): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) {
    return DEFAULT_LIMIT;
  }
  return Math.max(MIN_LIMIT, Math.min(MAX_LIMIT, Math.floor(limit)));
}

export function clampTextLimit(textLimit?: number): number {
  if (typeof textLimit !== "number" || !Number.isFinite(textLimit)) {
    return DEFAULT_TEXT_LIMIT;
  }
  return Math.max(MIN_TEXT_LIMIT, Math.min(MAX_TEXT_LIMIT, Math.floor(textLimit)));
}

export function clampOffset(offset?: number): number {
  if (typeof offset !== "number" || !Number.isFinite(offset)) {
    return 0;
  }
  return Math.max(0, Math.floor(offset));
}

export function isDataImageUrl(url?: string): boolean {
  return typeof url === "string" && DATA_URI_PATTERN.test(url.trim());
}

export function truncateText(value: string, textLimit: number): string {
  const safe = DATA_URI_PATTERN.test(value.trim()) ? "[data-image]" : value;
  if (safe.length <= textLimit) return safe;
  if (textLimit <= 1) return safe.slice(0, textLimit);
  return `${safe.slice(0, textLimit - 1)}…`;
}

function roundRect(rect: Rect2D): Rect2D {
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

export function buildCompactPanelSummary(
  panel: ComicPanel,
  bounds: Rect2D,
  index1: number,
  textLimit: number,
): FumettoCompactPanel {
  const rawUrl = panel.imageUrl?.trim();
  const hasImage = Boolean(rawUrl && rawUrl.length > 0);
  const imageKind: "url" | "data" | undefined = hasImage
    ? isDataImageUrl(rawUrl)
      ? "data"
      : "url"
    : undefined;

  return {
    index: index1,
    id: panel.id,
    bounds: roundRect(bounds),
    hasImage,
    ...(imageKind ? { imageKind } : {}),
    // Hard rule: NEVER return data:/base64 payloads in comic.get / compact reads
    ...(imageKind === "url" && rawUrl ? { imageUrl: truncateText(rawUrl, Math.max(textLimit, 300)) } : {}),
    ...(panel.caption !== undefined ? { caption: truncateText(panel.caption, textLimit) } : {}),
    ...(panel.captionPosition ? { captionPosition: panel.captionPosition } : {}),
    ...(panel.placeholderPrompt !== undefined
      ? { placeholderPrompt: truncateText(panel.placeholderPrompt, textLimit) }
      : {}),
    ...(panel.characterIds && panel.characterIds.length > 0
      ? { characterIds: [...panel.characterIds] }
      : {}),
    ...(panel.filter ? { filter: panel.filter } : {}),
    ...(panel.tone ? { tone: panel.tone } : {}),
    ...(panel.toneOpacity !== undefined ? { toneOpacity: panel.toneOpacity } : {}),
    ...(panel.effect ? { effect: panel.effect } : {}),
    ...(panel.effectOpacity !== undefined ? { effectOpacity: panel.effectOpacity } : {}),
    ...(panel.altText !== undefined ? { altText: truncateText(panel.altText, textLimit) } : {}),
  };
}

export function buildCompactBubbleSummary(
  bubble: ComicBubble,
  panelIndexById: ReadonlyMap<string, number>,
  textLimit: number,
): FumettoCompactBubble {
  const panelIndex = bubble.panelId ? panelIndexById.get(bubble.panelId) : undefined;
  return {
    id: bubble.id,
    ...(bubble.panelId ? { panelId: bubble.panelId } : {}),
    ...(panelIndex !== undefined ? { panelIndex } : {}),
    variant: bubble.variant,
    x: Math.round(bubble.x),
    y: Math.round(bubble.y),
    width: Math.round(bubble.width),
    height: Math.round(bubble.height),
    text: truncateText(bubble.text, textLimit),
    ...(bubble.speaker !== undefined ? { speaker: truncateText(bubble.speaker, textLimit) } : {}),
    tailEnabled: Boolean(bubble.tail?.enabled),
    zIndex: bubble.zIndex,
  };
}

export function buildCompactStickerSummary(
  sticker: ComicSticker,
  textLimit: number,
): FumettoCompactSticker {
  return {
    id: sticker.id,
    ...(sticker.panelId ? { panelId: sticker.panelId } : {}),
    kind: sticker.kind,
    x: Math.round(sticker.x),
    y: Math.round(sticker.y),
    width: Math.round(sticker.width),
    height: Math.round(sticker.height),
    ...(sticker.label !== undefined ? { label: truncateText(sticker.label, textLimit) } : {}),
  };
}

export function buildCompactPageHeader(
  page: ComicPage,
  index1: number,
  textLimit: number,
): FumettoCompactPageHeader {
  return {
    index: index1,
    id: page.id,
    ...(page.title !== undefined ? { title: truncateText(page.title, textLimit) } : {}),
    ...(page.layoutId ? { layoutId: page.layoutId } : {}),
    panelCount: Object.keys(page.panels).length,
    bubbleCount: page.bubbles.length,
    stickerCount: page.stickers.length,
  };
}

export function buildCompactPageSummary(
  page: ComicPage,
  format: PageFormatSpec,
  styleOptions: ComicStyleOptions,
  index1: number,
  options?: { offset?: number; limit?: number; textLimit?: number; includeQa?: boolean },
): FumettoCompactPage {
  const offset = clampOffset(options?.offset);
  const limit = clampLimit(options?.limit);
  const textLimit = clampTextLimit(options?.textLimit);

  const geometries = resolvePagePanelsLtr(page, format);
  const panelIndexById = new Map<string, number>();
  const allPanels: FumettoCompactPanel[] = [];

  for (let i = 0; i < geometries.length; i++) {
    const geo = geometries[i];
    const panelIndex1 = i + 1;
    panelIndexById.set(geo.panelId, panelIndex1);
    const panel = page.panels[geo.panelId];
    if (panel) {
      allPanels.push(buildCompactPanelSummary(panel, geo.bounds, panelIndex1, textLimit));
    }
  }

  const panels = allPanels.slice(offset, offset + limit);
  const bubbles = page.bubbles
    .slice(offset, offset + limit)
    .map((b) => buildCompactBubbleSummary(b, panelIndexById, textLimit));
  const stickers = page.stickers
    .slice(offset, offset + limit)
    .map((s) => buildCompactStickerSummary(s, textLimit));

  const qaIssues =
    options?.includeQa !== false
      ? validatePage(page, format, styleOptions, index1).slice(0, limit)
      : undefined;

  return {
    index: index1,
    id: page.id,
    ...(page.title !== undefined ? { title: truncateText(page.title, textLimit) } : {}),
    ...(page.layoutId ? { layoutId: page.layoutId } : {}),
    backgroundColor: page.backgroundColor,
    margin: page.margin,
    gutter: page.gutter,
    panels,
    bubbles,
    stickers,
    ...(qaIssues ? { qaIssues } : {}),
  };
}

export function buildCompactComicSummary(
  doc: FumettoDocument,
  options?: FumettoComicReadOptions & { activePageIndex0?: number; documentVersion?: number },
): FumettoComicSummary {
  const format = getPageFormat(doc.format);
  const offset = clampOffset(options?.offset);
  const limit = clampLimit(options?.limit);
  const textLimit = clampTextLimit(options?.textLimit);

  const activeIdx0 = Math.max(
    0,
    Math.min(Math.max(0, doc.pages.length - 1), options?.activePageIndex0 ?? 0),
  );

  const resolvedActive =
    doc.pages.length > 0 ? resolvePageRef(doc, options?.pageRef, activeIdx0) : null;

  const characters: FumettoCompactCharacter[] = doc.characters
    .slice(offset, offset + limit)
    .map((c) => ({
      id: c.id,
      name: truncateText(c.name, textLimit),
      ...(c.aliases && c.aliases.length > 0
        ? { aliases: c.aliases.slice(0, 8).map((a) => truncateText(a, textLimit)) }
        : {}),
      description: truncateText(c.description, textLimit),
      hasReferenceImage: Boolean(c.referenceImageUrl && c.referenceImageUrl.trim().length > 0),
      ...(c.palette && c.palette.length > 0 ? { palette: c.palette.slice(0, 12) } : {}),
    }));

  const pages = doc.pages
    .slice(offset, offset + limit)
    .map((page, i) => buildCompactPageHeader(page, offset + i + 1, textLimit));

  const activePage = resolvedActive
    ? buildCompactPageSummary(
        resolvedActive.page,
        format,
        doc.styleOptions,
        resolvedActive.index1,
        { offset, limit, textLimit, includeQa: true },
      )
    : undefined;

  const allPages = options?.includeAllPages
    ? doc.pages
        .slice(offset, offset + limit)
        .map((page, i) =>
          buildCompactPageSummary(page, format, doc.styleOptions, offset + i + 1, {
            offset: 0,
            limit,
            textLimit,
            includeQa: true,
          }),
        )
    : undefined;

  return {
    id: doc.id,
    title: truncateText(doc.title, textLimit),
    locale: doc.locale,
    format: doc.format,
    width: format.width,
    height: format.height,
    themeId: doc.themeId,
    styleOptions: { ...doc.styleOptions },
    documentVersion: options?.documentVersion ?? 0,
    pageCount: doc.pages.length,
    activePageIndex: resolvedActive ? resolvedActive.index1 : toOneBasedIndex(activeIdx0),
    ...(resolvedActive ? { activePageId: resolvedActive.page.id } : {}),
    characters,
    pages,
    ...(activePage ? { activePage } : {}),
    ...(allPages ? { allPages } : {}),
  };
}

/**
 * Single canonical switch mapping a declarative `FumettoComicOperation` to its primary
 * `FumettoAgentCommand`. Used for 3-way manifest parity with `FumettoComicOperation`.
 */
export function comicOperationCommand(op: FumettoComicOperation): FumettoAgentCommand {
  switch (op.op) {
    case "meta":
      return {
        type: "comic.setMeta",
        payload: {
          ...(op.title !== undefined ? { title: op.title } : {}),
          ...(op.description !== undefined ? { description: op.description } : {}),
          ...(op.subject !== undefined ? { subject: op.subject } : {}),
          ...(op.gradeLevel !== undefined ? { gradeLevel: op.gradeLevel } : {}),
          ...(op.locale !== undefined ? { locale: op.locale } : {}),
        },
      };
    case "style":
      return {
        type: "comic.setStyle",
        payload: { patch: op.patch },
      };
    case "character":
      return {
        type: "characters.upsert",
        payload: {
          ...(op.id !== undefined ? { id: op.id } : {}),
          name: op.name,
          ...(op.aliases !== undefined ? { aliases: op.aliases } : {}),
          description: op.description,
          ...(op.referenceImageUrl !== undefined
            ? { referenceImageUrl: op.referenceImageUrl }
            : {}),
          ...(op.palette !== undefined ? { palette: op.palette } : {}),
          ...(op.notes !== undefined ? { notes: op.notes } : {}),
        },
      };
    case "page":
      return {
        type: "pages.create",
        payload: {
          ...(op.id !== undefined ? { id: op.id } : {}),
          ...(op.title !== undefined ? { title: op.title } : {}),
          ...(op.recipeId !== undefined ? { recipeId: op.recipeId } : {}),
          ...(op.backgroundColor !== undefined ? { backgroundColor: op.backgroundColor } : {}),
          ...(op.margin !== undefined ? { margin: op.margin } : {}),
          ...(op.gutter !== undefined ? { gutter: op.gutter } : {}),
          ...(op.insertAt !== undefined ? { insertAt: op.insertAt } : {}),
        },
      };
    case "layout":
      return {
        type: "pages.applyRecipe",
        payload: {
          ...(op.pageRef !== undefined ? { pageRef: op.pageRef } : {}),
          recipeId: op.recipeId,
          ...(op.preservePanels !== undefined ? { preservePanels: op.preservePanels } : {}),
        },
      };
    case "panelImage":
      return {
        type: "panels.setImage",
        payload: {
          ...(op.pageRef !== undefined ? { pageRef: op.pageRef } : {}),
          panelRef: op.panelRef,
          imageUrl: op.imageUrl,
          ...(op.imagePrompt !== undefined ? { imagePrompt: op.imagePrompt } : {}),
          ...(op.altText !== undefined ? { altText: op.altText } : {}),
          ...(op.filter !== undefined ? { filter: op.filter } : {}),
          ...(op.imageTransform !== undefined ? { imageTransform: op.imageTransform } : {}),
        },
      };
    case "panelPatch":
      return {
        type: "panels.update",
        payload: {
          ...(op.pageRef !== undefined ? { pageRef: op.pageRef } : {}),
          panelRef: op.panelRef,
          patch: op.patch,
        },
      };
    case "bubble":
      return {
        type: "bubbles.create",
        payload: {
          ...(op.id !== undefined ? { id: op.id } : {}),
          ...(op.pageRef !== undefined ? { pageRef: op.pageRef } : {}),
          ...(op.panelRef !== undefined ? { panelRef: op.panelRef } : {}),
          ...(op.variant !== undefined ? { variant: op.variant } : {}),
          text: op.text,
          ...(op.speaker !== undefined ? { speaker: op.speaker } : {}),
          ...(op.x !== undefined ? { x: op.x } : {}),
          ...(op.y !== undefined ? { y: op.y } : {}),
          ...(op.width !== undefined ? { width: op.width } : {}),
          ...(op.height !== undefined ? { height: op.height } : {}),
          ...(op.anchor !== undefined ? { anchor: op.anchor } : {}),
          ...(op.tail !== undefined ? { tail: op.tail } : {}),
          ...(op.style !== undefined ? { style: op.style } : {}),
        },
      };
    case "bubblePatch":
      return {
        type: "bubbles.update",
        payload: {
          ...(op.pageRef !== undefined ? { pageRef: op.pageRef } : {}),
          bubbleId: op.bubbleId,
          patch: op.patch,
        },
      };
    case "bubbleDelete":
      return {
        type: "bubbles.delete",
        payload: {
          ...(op.pageRef !== undefined ? { pageRef: op.pageRef } : {}),
          bubbleId: op.bubbleId,
        },
      };
    case "sticker":
      return {
        type: "stickers.create",
        payload: {
          ...(op.id !== undefined ? { id: op.id } : {}),
          ...(op.pageRef !== undefined ? { pageRef: op.pageRef } : {}),
          ...(op.panelRef !== undefined ? { panelRef: op.panelRef } : {}),
          kind: op.kind,
          ...(op.x !== undefined ? { x: op.x } : {}),
          ...(op.y !== undefined ? { y: op.y } : {}),
          ...(op.width !== undefined ? { width: op.width } : {}),
          ...(op.height !== undefined ? { height: op.height } : {}),
          ...(op.color !== undefined ? { color: op.color } : {}),
          ...(op.label !== undefined ? { label: op.label } : {}),
        },
      };
    case "clearPage":
      return {
        type: "comic.apply",
        payload: {
          operations: [op],
        },
      };
  }
}

/**
 * Expands a list of `FumettoComicOperation` items into ordered `FumettoAgentCommand` envelopes,
 * splitting multi-field `meta` ops (e.g. `title` + `format` + `themeId`) cleanly.
 */
export function expandComicApplyOperations(
  operations: readonly FumettoComicOperation[],
): FumettoAgentCommand[] {
  const expanded: FumettoAgentCommand[] = [];
  for (const op of operations) {
    if (op.op === "meta") {
      const hasMetaFields =
        op.title !== undefined ||
        op.description !== undefined ||
        op.subject !== undefined ||
        op.gradeLevel !== undefined ||
        op.locale !== undefined;
      if (hasMetaFields || (op.format === undefined && op.themeId === undefined)) {
        expanded.push(comicOperationCommand(op));
      }
      if (op.format !== undefined) {
        expanded.push({ type: "comic.setFormat", payload: { format: op.format } });
      }
      if (op.themeId !== undefined) {
        expanded.push({ type: "comic.setTheme", payload: { themeId: op.themeId } });
      }
      continue;
    }
    expanded.push(comicOperationCommand(op));
  }
  return expanded;
}

export function bubbleVariantSupportsTail(variant: BubbleVariant): boolean {
  return (
    variant === "speech" ||
    variant === "thought" ||
    variant === "shout" ||
    variant === "whisper" ||
    variant === "blank-fill" ||
    variant === "round-rect" ||
    variant === "radio" ||
    variant === "wavy" ||
    variant === "burst" ||
    variant === "double-border"
  );
}

export function estimateBubbleDimensions(
  text: string,
  variant: BubbleVariant,
  fontSize: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const safeMaxW = Math.max(96, Math.floor(maxWidth));
  const safeMaxH = Math.max(48, Math.floor(maxHeight));

  if (variant === "blank-fill" || text.trim().length === 0) {
    return {
      width: Math.min(safeMaxW, Math.max(132, Math.round(safeMaxW * 0.65))),
      height: Math.min(safeMaxH, 68),
    };
  }

  const trimmed = text.trim();
  const avgCharW = fontSize * 0.56;
  const lineH = fontSize * 1.28;
  const padX = 28;
  const padY = 22;

  const singleLineW = trimmed.length * avgCharW + padX;
  const targetWidth = Math.min(safeMaxW, Math.max(Math.min(124, safeMaxW), Math.ceil(singleLineW)));
  const innerW = Math.max(44, targetWidth - padX);
  const charsPerLine = Math.max(6, Math.floor(innerW / avgCharW));

  const words = trimmed.split(/\s+/);
  let lines = 1;
  let lineLen = 0;
  for (const word of words) {
    if (lineLen === 0) {
      lineLen = word.length;
      if (word.length > charsPerLine) {
        lines += Math.ceil(word.length / charsPerLine) - 1;
        lineLen = word.length % charsPerLine || charsPerLine;
      }
    } else if (lineLen + 1 + word.length <= charsPerLine) {
      lineLen += 1 + word.length;
    } else {
      lines++;
      lineLen = word.length;
    }
  }

  const desiredHeight = Math.ceil(lines * lineH + padY);
  return {
    width: Math.round(targetWidth),
    height: Math.round(Math.max(48, Math.min(safeMaxH, desiredHeight))),
  };
}

export function computeAnchoredBubblePlacement(
  containerBounds: Rect2D,
  width: number,
  height: number,
  anchor: FumettoBubbleAnchor | undefined,
  existingBubbles: readonly ComicBubble[],
  captionPosition?: "top" | "bottom",
): { x: number; y: number } {
  const padX = Math.max(8, Math.round(containerBounds.width * 0.032));
  const padY = Math.max(8, Math.round(containerBounds.height * 0.032));
  const topReserve = captionPosition === "top" ? 32 : 0;
  const bottomReserve = captionPosition === "bottom" ? 32 : 0;

  const safeX = containerBounds.x + padX;
  const safeY = containerBounds.y + padY + topReserve;
  const safeW = Math.max(width, containerBounds.width - padX * 2);
  const safeH = Math.max(height, containerBounds.height - padY * 2 - topReserve - bottomReserve);

  const defaultOrder: FumettoBubbleAnchor[] = [
    "top-left",
    "top-right",
    "bottom-left",
    "bottom-right",
    "top-center",
    "bottom-center",
    "center",
  ];
  const resolvedAnchor = anchor ?? defaultOrder[existingBubbles.length % defaultOrder.length];

  let x = safeX;
  let y = safeY;

  switch (resolvedAnchor) {
    case "top-left":
      x = safeX;
      y = safeY;
      break;
    case "top-center":
      x = safeX + Math.round((safeW - width) / 2);
      y = safeY;
      break;
    case "top-right":
      x = safeX + safeW - width;
      y = safeY;
      break;
    case "center":
      x = safeX + Math.round((safeW - width) / 2);
      y = safeY + Math.round((safeH - height) / 2);
      break;
    case "bottom-left":
      x = safeX;
      y = safeY + safeH - height;
      break;
    case "bottom-center":
      x = safeX + Math.round((safeW - width) / 2);
      y = safeY + safeH - height;
      break;
    case "bottom-right":
      x = safeX + safeW - width;
      y = safeY + safeH - height;
      break;
  }

  x = Math.round(Math.max(safeX, Math.min(safeX + safeW - width, x)));
  y = Math.round(Math.max(safeY, Math.min(safeY + safeH - height, y)));

  // Nudge vertically if colliding with an existing bubble in the same container
  for (const prev of existingBubbles) {
    const overlapsX = x < prev.x + prev.width + 4 && x + width + 4 > prev.x;
    const overlapsY = y < prev.y + prev.height + 4 && y + height + 4 > prev.y;
    if (overlapsX && overlapsY) {
      const below = prev.y + prev.height + 8;
      if (below + height <= safeY + safeH) {
        y = Math.round(below);
      } else {
        const above = prev.y - height - 8;
        if (above >= safeY) {
          y = Math.round(above);
        }
      }
    }
  }

  return { x, y };
}

export function buildInwardBubbleTail(
  variant: BubbleVariant,
  bubbleRect: Rect2D,
  containerBounds: Rect2D,
  override?: Partial<BubbleTail>,
): BubbleTail | undefined {
  if (override?.enabled === false) {
    return {
      enabled: false,
      tipX: override.tipX ?? Math.round(bubbleRect.x + bubbleRect.width * 0.5),
      tipY: override.tipY ?? Math.round(bubbleRect.y + bubbleRect.height + 28),
      bend: override.bend ?? 0,
      ...(override.baseWidth !== undefined ? { baseWidth: override.baseWidth } : {}),
      ...(override.style !== undefined ? { style: override.style } : {}),
    };
  }

  if (!bubbleVariantSupportsTail(variant) && !override?.enabled) {
    return undefined;
  }

  const bubbleCenterX = bubbleRect.x + bubbleRect.width / 2;
  const bubbleCenterY = bubbleRect.y + bubbleRect.height / 2;
  const containerCenterX = containerBounds.x + containerBounds.width / 2;
  const containerCenterY = containerBounds.y + containerBounds.height / 2;

  const isTopHalf = bubbleCenterY <= containerCenterY;
  const isLeftHalf = bubbleCenterX <= containerCenterX;
  const tailDrop = Math.min(42, Math.max(22, containerBounds.height * 0.16));

  const clampX = (v: number): number =>
    Math.round(
      Math.max(containerBounds.x + 12, Math.min(containerBounds.x + containerBounds.width - 12, v)),
    );
  const clampY = (v: number): number =>
    Math.round(
      Math.max(
        containerBounds.y + 12,
        Math.min(containerBounds.y + containerBounds.height - 12, v),
      ),
    );

  const defaultTipX = clampX(
    isLeftHalf
      ? Math.max(bubbleRect.x + bubbleRect.width * 0.55, containerBounds.x + containerBounds.width * 0.36)
      : Math.min(bubbleRect.x + bubbleRect.width * 0.45, containerBounds.x + containerBounds.width * 0.64),
  );
  const defaultTipY = clampY(
    isTopHalf ? bubbleRect.y + bubbleRect.height + tailDrop : bubbleRect.y - tailDrop,
  );
  const defaultBend = isLeftHalf ? (isTopHalf ? 12 : -12) : isTopHalf ? -12 : 12;

  return {
    enabled: override?.enabled ?? true,
    tipX: override?.tipX ?? defaultTipX,
    tipY: override?.tipY ?? defaultTipY,
    bend: override?.bend ?? defaultBend,
    baseWidth: override?.baseWidth ?? 18,
    style: override?.style ?? (variant === "thought" ? "thought" : "curved"),
  };
}

/**
 * Auto-places unlocked bubbles inside one panel (or all panels on the page) into
 * non-overlapping LTR safe zones with inward tails. Mutates `page.bubbles` in place
 * (intended for use inside an Immer draft).
 */
export function autoPlaceBubblesOnPage(
  page: ComicPage,
  format: PageFormatSpec,
  styleOptions: ComicStyleOptions,
  targetPanelId?: string,
): string[] {
  const geometries = resolvePagePanelsLtr(page, format);
  const updatedIds: string[] = [];

  for (const geo of geometries) {
    if (targetPanelId && geo.panelId !== targetPanelId) continue;
    const panel = page.panels[geo.panelId];
    const panelBubbles = page.bubbles.filter((b) => {
      if (b.locked) return false;
      if (b.panelId === geo.panelId) return true;
      if (b.panelId) return false;
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      return (
        cx >= geo.bounds.x &&
        cx <= geo.bounds.x + geo.bounds.width &&
        cy >= geo.bounds.y &&
        cy <= geo.bounds.y + geo.bounds.height
      );
    });
    if (panelBubbles.length === 0) continue;

    const inputs: ComicRecipeBubbleInput[] = panelBubbles.map((b) => ({
      text: b.text,
      speaker: b.speaker,
      variant: b.variant,
      fontSize: b.fontSize,
      fontFamily: b.fontFamily,
      fill: b.fill,
      textColor: b.textColor,
    }));

    const placed = placePanelBubbles(
      geo.panelId,
      geo.bounds,
      inputs,
      styleOptions,
      panel?.captionPosition,
      "auto",
      1,
    );

    for (let i = 0; i < panelBubbles.length; i++) {
      const target = panelBubbles[i];
      const next = placed[i];
      if (!next) continue;
      target.panelId = geo.panelId;
      target.x = next.x;
      target.y = next.y;
      target.width = next.width;
      target.height = next.height;
      if (next.tail && target.tail?.enabled !== false) {
        target.tail = next.tail;
      }
      updatedIds.push(target.id);
    }
  }

  return updatedIds;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Pure, DOM-free SVG exporter for a single ComicPage (used by `export.svg` and headless fallback).
 */
export function renderPageToSvgMarkup(
  doc: FumettoDocument,
  page: ComicPage,
  options?: { includeBubbles?: boolean; coloringMode?: boolean },
): { content: string; width: number; height: number } {
  const format = getPageFormat(doc.format);
  const includeBubbles = options?.includeBubbles !== false && !doc.styleOptions.wordlessMode;
  const coloringMode = options?.coloringMode ?? doc.styleOptions.coloringMode;
  const geometries = resolvePagePanelsLtr(page, format);

  const bg = coloringMode ? "#ffffff" : page.backgroundColor || "#ffffff";
  const borderColor = coloringMode ? "#18181b" : doc.styleOptions.borderColor || "#18181b";
  const borderWidth = doc.styleOptions.borderStyle === "none" ? 0 : doc.styleOptions.borderWidth;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${format.width}" height="${format.height}" viewBox="0 0 ${format.width} ${format.height}">`,
    `  <rect x="0" y="0" width="${format.width}" height="${format.height}" fill="${escapeXml(bg)}" />`,
  ];

  for (const geo of geometries) {
    const panel = page.panels[geo.panelId];
    const points = geo.polygon.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const clipId = `clip-${escapeXml(geo.panelId)}`;
    const panelFill = coloringMode ? "#ffffff" : panel?.backgroundColor || "#fafafa";

    parts.push(`  <defs><clipPath id="${clipId}"><polygon points="${points}" /></clipPath></defs>`);
    parts.push(`  <g data-panel-id="${escapeXml(geo.panelId)}">`);
    parts.push(`    <polygon points="${points}" fill="${escapeXml(panelFill)}" />`);

    if (panel?.imageUrl) {
      const filterAttr =
        coloringMode || panel.filter === "coloring" || panel.filter === "grayscale"
          ? ' filter="grayscale(1)"'
          : "";
      parts.push(
        `    <image href="${escapeXml(panel.imageUrl)}" x="${geo.bounds.x.toFixed(1)}" y="${geo.bounds.y.toFixed(1)}" width="${geo.bounds.width.toFixed(1)}" height="${geo.bounds.height.toFixed(1)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"${filterAttr} />`,
      );
    }

    if (borderWidth > 0) {
      parts.push(
        `    <polygon points="${points}" fill="none" stroke="${escapeXml(borderColor)}" stroke-width="${borderWidth}" />`,
      );
    }

    if (panel?.caption && includeBubbles) {
      const capH = 26;
      const capY =
        panel.captionPosition === "bottom"
          ? geo.bounds.y + geo.bounds.height - capH
          : geo.bounds.y;
      const capFill = coloringMode ? "#ffffff" : "#fef9c3";
      parts.push(
        `    <rect x="${geo.bounds.x.toFixed(1)}" y="${capY.toFixed(1)}" width="${geo.bounds.width.toFixed(1)}" height="${capH}" fill="${capFill}" stroke="${escapeXml(borderColor)}" stroke-width="1.5" />`,
      );
      parts.push(
        `    <text x="${(geo.bounds.x + 8).toFixed(1)}" y="${(capY + 17).toFixed(1)}" font-family="${escapeXml(doc.styleOptions.defaultFontFamily)}" font-size="13" fill="#18181b">${escapeXml(panel.caption)}</text>`,
      );
    }

    parts.push("  </g>");
  }

  if (includeBubbles) {
    const sortedBubbles = [...page.bubbles].sort((a, b) => a.zIndex - b.zIndex);
    for (const bubble of sortedBubbles) {
      const fill = coloringMode
        ? "#ffffff"
        : bubble.fill || (bubble.variant === "caption" || bubble.variant === "narration" ? "#fef9c3" : "#ffffff");
      const stroke = coloringMode ? "#18181b" : bubble.stroke || "#18181b";
      const strokeWidth = bubble.strokeWidth ?? 2;
      const textColor = coloringMode ? "#18181b" : bubble.textColor || "#18181b";
      const fontSize = bubble.fontSize ?? doc.styleOptions.defaultFontSize ?? 15;
      const fontFamily = bubble.fontFamily ?? doc.styleOptions.defaultFontFamily;
      const isBox =
        bubble.variant === "caption" ||
        bubble.variant === "narration" ||
        bubble.variant === "blank-fill";
      const rx = isBox ? 8 : Math.min(24, bubble.height / 2);

      parts.push(`  <g data-bubble-id="${escapeXml(bubble.id)}">`);
      if (bubble.tail?.enabled) {
        const cx = bubble.x + bubble.width / 2;
        const cy = bubble.y + bubble.height / 2;
        const bw = (bubble.tail.baseWidth ?? 16) / 2;
        parts.push(
          `    <polygon points="${(cx - bw).toFixed(1)},${cy.toFixed(1)} ${(cx + bw).toFixed(1)},${cy.toFixed(1)} ${bubble.tail.tipX.toFixed(1)},${bubble.tail.tipY.toFixed(1)}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}" />`,
        );
      }
      parts.push(
        `    <rect x="${bubble.x.toFixed(1)}" y="${bubble.y.toFixed(1)}" width="${bubble.width.toFixed(1)}" height="${bubble.height.toFixed(1)}" rx="${rx.toFixed(1)}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}" />`,
      );
      const displayText =
        doc.styleOptions.worksheetBlankBubbles || bubble.variant === "blank-fill" ? "" : bubble.text;
      if (displayText.trim().length > 0) {
        parts.push(
          `    <text x="${(bubble.x + bubble.width / 2).toFixed(1)}" y="${(bubble.y + bubble.height / 2 + fontSize * 0.35).toFixed(1)}" text-anchor="middle" font-family="${escapeXml(fontFamily)}" font-size="${fontSize}" fill="${escapeXml(textColor)}">${escapeXml(displayText)}</text>`,
        );
      }
      parts.push("  </g>");
    }
  }

  parts.push("</svg>");
  return {
    content: parts.join("\n"),
    width: format.width,
    height: format.height,
  };
}

export function buildExportFilename(title: string, ext: string): string {
  const normalized = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = normalized || "fumetto-comic";
  const cleanExt = ext.replace(/^\./, "");
  return `${base}.${cleanExt}`;
}
