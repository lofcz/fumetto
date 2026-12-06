import type { Draft, Patch } from "immer";
import { nanoid } from "nanoid";
import { createBubbleDefaults } from "../geometry/bubbles";
import {
  collectLeafPanelIds,
  findFrameNode,
  findLeafByPanelId,
  removeLeafNode,
  resolveFrameTree,
  splitLeafNode,
  updateLeafBleed,
  updateSplitNode,
} from "../geometry/frameTree";
import { getDefaultTailForBubble } from "../geometry/tails";
import { getPageFormat, PAGE_FORMATS } from "../model/pageFormats";
import {
  buildLayoutTree,
  COMIC_THEMES,
  createBlankPage,
  createBlankPanel,
  DEFAULT_IMAGE_TRANSFORM,
  getComicTheme,
  getLayoutPreset,
  LAYOUT_PRESETS,
  type LayoutPresetId,
} from "../model/presets";
import {
  cloneDocument,
  isBannedFontFamily,
  validateDocument,
} from "../model/serialization";
import type {
  FumettoDocument,
  FumettoLocale,
  BubbleTail,
  BubbleVariant,
  CharacterSheet,
  ComicBubble,
  ComicPage,
  ComicPanel,
  ComicSticker,
  ComicStyleOptions,
  ComicThemeId,
  FrameNode,
  ImageTransform,
  InkBrushKind,
  InkStroke,
  PageFormatId,
  PanelBleed,
  PanelEffectKind,
  PanelFilterKind,
  PanelMediaStatus,
  PanelToneKind,
} from "../types/comic";
import {
  produceWithHistory,
  type HistorySource,
} from "./history";

export const COMIC_COMMAND_TYPES = [
  // comic.*
  "comic.setTitle",
  "comic.setDescription",
  "comic.setFormat",
  "comic.setTheme",
  "comic.setStyleOptions",
  "comic.setDocument",
  "comic.toggleColoringMode",
  "comic.toggleWordlessMode",
  "comic.toggleWorksheetBlankBubbles",
  // pages.*
  "pages.add",
  "pages.delete",
  "pages.duplicate",
  "pages.reorder",
  "pages.update",
  "pages.applyLayout",
  // panels.*
  "panels.split",
  "panels.delete",
  "panels.updateSplit",
  "panels.update",
  "panels.setImage",
  "panels.setImageTransform",
  "panels.setCaption",
  "panels.setFilter",
  "panels.clearImage",
  // bubbles.*
  "bubbles.add",
  "bubbles.update",
  "bubbles.move",
  "bubbles.resize",
  "bubbles.setTail",
  "bubbles.delete",
  "bubbles.bringForward",
  "bubbles.sendBackward",
  "bubbles.duplicate",
  "bubbles.clearAllText",
  // characters.*
  "characters.add",
  "characters.update",
  "characters.delete",
  // stickers.*
  "stickers.add",
  "stickers.update",
  "stickers.delete",
  // ink.*
  "ink.addStroke",
  "ink.deleteStroke",
  "ink.clearPageStrokes",
] as const;

export type ComicCommandType = (typeof COMIC_COMMAND_TYPES)[number];

const COMMAND_TYPE_SET: ReadonlySet<string> = new Set(COMIC_COMMAND_TYPES);

export function isComicCommandType(value: string): value is ComicCommandType {
  return COMMAND_TYPE_SET.has(value);
}

export interface ComicCommandPayloadMap {
  "comic.setTitle": {
    title: string;
  };
  "comic.setDescription": {
    description?: string;
    subject?: string;
    gradeLevel?: string;
    locale?: FumettoLocale;
  };
  "comic.setFormat": {
    format: PageFormatId;
  };
  "comic.setTheme": {
    themeId: ComicThemeId;
    syncStyle?: boolean;
    syncPageBackgrounds?: boolean;
  };
  "comic.setStyleOptions": Partial<ComicStyleOptions>;
  "comic.setDocument": {
    document: FumettoDocument;
  };
  "comic.toggleColoringMode": {
    enabled?: boolean;
  } | undefined;
  "comic.toggleWordlessMode": {
    enabled?: boolean;
  } | undefined;
  "comic.toggleWorksheetBlankBubbles": {
    enabled?: boolean;
  } | undefined;

  "pages.add": {
    id?: string;
    title?: string;
    layoutId?: LayoutPresetId;
    margin?: number;
    gutter?: number;
    backgroundColor?: string;
    insertAt?: number;
    atIndex?: number;
  } | undefined;
  "pages.delete": {
    pageId: string;
  };
  "pages.duplicate": {
    pageId: string;
    insertAt?: number;
  };
  "pages.reorder": {
    pageId?: string;
    fromIndex?: number;
    toIndex: number;
  };
  "pages.update": {
    pageId: string;
    patch?: Partial<
      Pick<ComicPage, "title" | "backgroundColor" | "margin" | "gutter" | "layoutId">
    >;
    title?: string;
    backgroundColor?: string;
    margin?: number;
    gutter?: number;
    layoutId?: string;
  };
  "pages.applyLayout": {
    pageId: string;
    layoutId: LayoutPresetId;
    preservePanels?: boolean;
    updateSpacing?: boolean;
  };

  "panels.split": {
    pageId: string;
    panelId: string;
    direction: "horizontal" | "vertical";
    ratio?: number;
    slant?: number;
    gutter?: number;
    newPanelId?: string;
    newSplitId?: string;
  };
  "panels.delete": {
    pageId: string;
    panelId: string;
    removeAttachedElements?: boolean;
  };
  "panels.updateSplit": {
    pageId: string;
    splitId: string;
    ratio?: number;
    slant?: number;
    gutter?: number;
    direction?: "horizontal" | "vertical";
  };
  "panels.update": {
    pageId: string;
    panelId: string;
    patch: Partial<Omit<ComicPanel, "id">> & { bleed?: PanelBleed };
  };
  "panels.setImage": {
    pageId: string;
    panelId: string;
    imageUrl: string;
    imagePrompt?: string;
    altText?: string;
    filter?: PanelFilterKind;
    imageTransform?: Partial<ImageTransform>;
  };
  "panels.setImageTransform": {
    pageId: string;
    panelId: string;
    transform?: Partial<ImageTransform>;
    x?: number;
    y?: number;
    scale?: number;
    rotation?: number;
  };
  "panels.setCaption": {
    pageId: string;
    panelId: string;
    caption?: string;
    captionPosition?: "top" | "bottom";
  };
  "panels.setFilter": {
    pageId: string;
    panelId: string;
    filter: PanelFilterKind;
  };
  "panels.clearImage": {
    pageId: string;
    panelId: string;
    resetTransform?: boolean;
  };

  "bubbles.add": {
    pageId: string;
    bubble?: Partial<ComicBubble>;
    variant?: BubbleVariant;
    panelId?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    text?: string;
    speaker?: string;
    tail?: BubbleTail;
    zIndex?: number;
  };
  "bubbles.update": {
    pageId: string;
    bubbleId: string;
    patch: Partial<Omit<ComicBubble, "id">>;
  };
  "bubbles.move": {
    pageId: string;
    bubbleId: string;
    x?: number;
    y?: number;
    dx?: number;
    dy?: number;
    moveTail?: boolean;
    panelId?: string | null;
  };
  "bubbles.resize": {
    pageId: string;
    bubbleId: string;
    width: number;
    height: number;
    x?: number;
    y?: number;
  };
  "bubbles.setTail": {
    pageId: string;
    bubbleId: string;
    tail: Partial<BubbleTail> | null;
  };
  "bubbles.delete": {
    pageId: string;
    bubbleId?: string;
    bubbleIds?: string[];
  };
  "bubbles.bringForward": {
    pageId: string;
    bubbleId: string;
    toFront?: boolean;
  };
  "bubbles.sendBackward": {
    pageId: string;
    bubbleId: string;
    toBack?: boolean;
  };
  "bubbles.duplicate": {
    pageId: string;
    bubbleId: string;
    offsetX?: number;
    offsetY?: number;
    newBubbleId?: string;
  };
  "bubbles.clearAllText": {
    pageId?: string;
    panelId?: string;
  } | undefined;

  "characters.add": {
    character?: Omit<CharacterSheet, "id"> & { id?: string };
    id?: string;
    name?: string;
    aliases?: string[];
    description?: string;
    referenceImageUrl?: string;
    palette?: string[];
    notes?: string;
  };
  "characters.update": {
    characterId: string;
    patch: Partial<Omit<CharacterSheet, "id">>;
  };
  "characters.delete": {
    characterId: string;
  };

  "stickers.add": {
    pageId: string;
    sticker: Omit<ComicSticker, "id" | "zIndex"> & {
      id?: string;
      zIndex?: number;
    };
  };
  "stickers.update": {
    pageId: string;
    stickerId: string;
    patch: Partial<Omit<ComicSticker, "id">>;
  };
  "stickers.delete": {
    pageId: string;
    stickerId: string;
  };

  "ink.addStroke": {
    pageId: string;
    stroke: Omit<InkStroke, "id"> & { id?: string };
  };
  "ink.deleteStroke": {
    pageId: string;
    strokeId: string;
  };
  "ink.clearPageStrokes": {
    pageId: string;
    panelId?: string;
  };
}

export interface ComicCommandDataMap {
  "comic.setTitle": { title: string };
  "comic.setDescription": {
    description?: string;
    subject?: string;
    gradeLevel?: string;
    locale: FumettoLocale;
  };
  "comic.setFormat": { format: PageFormatId; width: number; height: number };
  "comic.setTheme": { themeId: ComicThemeId };
  "comic.setStyleOptions": { styleOptions: ComicStyleOptions };
  "comic.setDocument": { id: string; pageCount: number };
  "comic.toggleColoringMode": { coloringMode: boolean };
  "comic.toggleWordlessMode": { wordlessMode: boolean };
  "comic.toggleWorksheetBlankBubbles": { worksheetBlankBubbles: boolean };

  "pages.add": { pageId: string; pageIndex: number; panelIds: string[] };
  "pages.delete": { deletedPageId: string; remainingPages: number };
  "pages.duplicate": {
    pageId: string;
    pageIndex: number;
    sourcePageId: string;
  };
  "pages.reorder": {
    pageIds: string[];
    fromIndex: number;
    toIndex: number;
  };
  "pages.update": { pageId: string };
  "pages.applyLayout": {
    pageId: string;
    layoutId: LayoutPresetId;
    panelIds: string[];
  };

  "panels.split": {
    pageId: string;
    splitId: string;
    panelId: string;
    newPanelId: string;
  };
  "panels.delete": {
    pageId: string;
    deletedPanelId: string;
    remainingPanelIds: string[];
  };
  "panels.updateSplit": {
    pageId: string;
    splitId: string;
    ratio: number;
    slant?: number;
    gutter?: number;
  };
  "panels.update": { pageId: string; panelId: string };
  "panels.setImage": { pageId: string; panelId: string; hasImage: true };
  "panels.setImageTransform": {
    pageId: string;
    panelId: string;
    imageTransform: ImageTransform;
  };
  "panels.setCaption": {
    pageId: string;
    panelId: string;
    caption?: string;
    captionPosition?: "top" | "bottom";
  };
  "panels.setFilter": {
    pageId: string;
    panelId: string;
    filter: PanelFilterKind;
  };
  "panels.clearImage": { pageId: string; panelId: string; hasImage: false };

  "bubbles.add": { pageId: string; bubbleId: string; bubble: ComicBubble };
  "bubbles.update": { pageId: string; bubbleId: string };
  "bubbles.move": { pageId: string; bubbleId: string; x: number; y: number };
  "bubbles.resize": {
    pageId: string;
    bubbleId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  };
  "bubbles.setTail": {
    pageId: string;
    bubbleId: string;
    tail?: BubbleTail;
  };
  "bubbles.delete": { pageId: string; deletedBubbleIds: string[] };
  "bubbles.bringForward": {
    pageId: string;
    bubbleId: string;
    zIndex: number;
  };
  "bubbles.sendBackward": {
    pageId: string;
    bubbleId: string;
    zIndex: number;
  };
  "bubbles.duplicate": {
    pageId: string;
    sourceBubbleId: string;
    bubbleId: string;
    bubble: ComicBubble;
  };
  "bubbles.clearAllText": { clearedCount: number; bubbleIds: string[] };

  "characters.add": { characterId: string; character: CharacterSheet };
  "characters.update": { characterId: string };
  "characters.delete": { deletedCharacterId: string };

  "stickers.add": {
    pageId: string;
    stickerId: string;
    sticker: ComicSticker;
  };
  "stickers.update": { pageId: string; stickerId: string };
  "stickers.delete": { pageId: string; deletedStickerId: string };

  "ink.addStroke": { pageId: string; strokeId: string; stroke: InkStroke };
  "ink.deleteStroke": { pageId: string; deletedStrokeId: string };
  "ink.clearPageStrokes": { pageId: string; clearedCount: number };
}

export interface ComicCommandMeta {
  /** Whether to record this mutation in undo/redo history (default: true). */
  commit?: boolean;
  /** Validate and compute patches without applying to live document (default: false). */
  dryRun?: boolean;
  /** Origin of the command for history & telemetry. */
  source?: HistorySource;
  /** Human-readable label for the undo history entry. */
  label?: string;
  /** Coalesce sequential edits with the same key within coalesceWindowMs. */
  coalesceKey?: string;
  /** Override the default 400ms coalescing window. */
  coalesceWindowMs?: number;
}

export interface ComicCommandEnvelope<
  T extends ComicCommandType = ComicCommandType,
> {
  id?: string;
  type: T;
  payload?: ComicCommandPayloadMap[T];
  meta?: ComicCommandMeta;
}

export interface ComicCommandResult<TData = unknown> {
  ok: boolean;
  commandId: string;
  type: ComicCommandType;
  data?: TData;
  error?: string;
  document: FumettoDocument;
  /** Set when `dryRun: true` so callers can inspect or QA-check the projected document. */
  previewDocument?: FumettoDocument;
  patches: Patch[];
  inversePatches: Patch[];
  dryRun: boolean;
  committed: boolean;
}

export interface ComicBatchOptions {
  /** Roll back all commands if any command fails (default: true). */
  atomic?: boolean;
  /** Record combined batch patches as one undo entry (default: true). */
  commit?: boolean;
  /** Validate all commands without committing to the live document (default: false). */
  dryRun?: boolean;
  source?: HistorySource;
  label?: string;
  coalesceKey?: string;
  coalesceWindowMs?: number;
}

export interface ComicBatchResult {
  ok: boolean;
  results: ComicCommandResult[];
  failedIndex?: number;
  error?: string;
  document: FumettoDocument;
  previewDocument?: FumettoDocument;
  patches: Patch[];
  inversePatches: Patch[];
  dryRun: boolean;
  committed: boolean;
  rolledBack: boolean;
}

class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommandError";
  }
}

const VALID_LOCALES: ReadonlySet<FumettoLocale> = new Set([
  "en",
  "cs",
  "sk",
  "pl",
]);

const VALID_FILTERS: ReadonlySet<PanelFilterKind> = new Set([
  "none",
  "coloring",
  "sepia",
  "grayscale",
]);

const VALID_PANEL_TONES: ReadonlySet<PanelToneKind> = new Set([
  "none",
  "dots-light",
  "dots-dense",
  "hatch-diag",
  "hatch-cross",
  "gradient-dots",
]);

const VALID_PANEL_EFFECTS: ReadonlySet<PanelEffectKind> = new Set([
  "none",
  "speed-lines",
  "motion-h",
  "sparkle",
  "vignette",
]);

const VALID_PANEL_MEDIA_STATUSES: ReadonlySet<PanelMediaStatus> = new Set([
  "pending",
  "loading",
  "error",
]);

const VALID_INK_BRUSHES: ReadonlySet<InkBrushKind> = new Set([
  "g-pen",
  "marker",
  "highlighter",
  "crayon",
]);

const VALID_BUBBLE_VARIANTS: ReadonlySet<BubbleVariant> = new Set([
  "speech",
  "thought",
  "shout",
  "whisper",
  "caption",
  "narration",
  "sfx",
  "blank-fill",
  "round-rect",
  "radio",
  "wavy",
  "burst",
  "double-border",
  "ribbon",
  "sticky-note",
  "focus-lines",
]);

const VALID_TAIL_STYLES: ReadonlySet<string> = new Set([
  "curved",
  "straight",
  "thought",
]);

function assertAllowedFontFamily(fontFamily: string): void {
  if (isBannedFontFamily(fontFamily)) {
    throw new CommandError(
      `Font "${fontFamily}" drops Czech/Slovak/Polish diacritics and is forbidden. Use Comic Relief, Balsamiq Sans, Shantell Sans, Patrick Hand, Bangers, or Nunito.`,
    );
  }
}

function assertFiniteNumber(value: unknown, fieldName: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new CommandError(`${fieldName} must be a finite number`);
  }
  return value;
}

function assertPositiveFiniteNumber(value: unknown, fieldName: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new CommandError(`${fieldName} must be a finite number > 0`);
  }
  return value;
}

function assertNonNegativeFiniteNumber(
  value: unknown,
  fieldName: string,
): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new CommandError(`${fieldName} must be a finite number >= 0`);
  }
  return value;
}

function validateImageTransformPatch(transform: Partial<ImageTransform>): void {
  if (transform.x !== undefined) {
    assertFiniteNumber(transform.x, "imageTransform.x");
  }
  if (transform.y !== undefined) {
    assertFiniteNumber(transform.y, "imageTransform.y");
  }
  if (transform.scale !== undefined) {
    assertPositiveFiniteNumber(transform.scale, "imageTransform.scale");
  }
  if (transform.rotation !== undefined) {
    assertFiniteNumber(transform.rotation, "imageTransform.rotation");
  }
}

function validateTailPatch(tail: Partial<BubbleTail>): void {
  if (tail.tipX !== undefined) {
    assertFiniteNumber(tail.tipX, "tail.tipX");
  }
  if (tail.tipY !== undefined) {
    assertFiniteNumber(tail.tipY, "tail.tipY");
  }
  if (tail.bend !== undefined) {
    assertFiniteNumber(tail.bend, "tail.bend");
  }
  if (tail.baseWidth !== undefined) {
    assertPositiveFiniteNumber(tail.baseWidth, "tail.baseWidth");
  }
  if (tail.style !== undefined && !VALID_TAIL_STYLES.has(tail.style)) {
    throw new CommandError(`Invalid tail style "${String(tail.style)}"`);
  }
}

function spliceWhere<T>(items: T[], predicate: (item: T) => boolean): T[] {
  const removed: T[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    if (predicate(items[i])) {
      removed.push(items[i]);
      items.splice(i, 1);
    }
  }
  removed.reverse();
  return removed;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function requirePage(draft: Draft<FumettoDocument>, pageId: string): Draft<ComicPage> {
  const page = draft.pages.find((p) => p.id === pageId);
  if (!page) {
    throw new CommandError(`Page "${pageId}" not found`);
  }
  return page;
}

function requirePanel(
  page: Draft<ComicPage>,
  panelId: string,
): Draft<ComicPanel> {
  const panel = page.panels[panelId];
  if (!panel) {
    throw new CommandError(`Panel "${panelId}" not found on page "${page.id}"`);
  }
  return panel;
}

function requireBubble(
  page: Draft<ComicPage>,
  bubbleId: string,
): Draft<ComicBubble> {
  const bubble = page.bubbles.find((b) => b.id === bubbleId);
  if (!bubble) {
    throw new CommandError(`Bubble "${bubbleId}" not found on page "${page.id}"`);
  }
  return bubble;
}

function nextMaxZIndex(items: readonly { zIndex: number }[]): number {
  let max = 0;
  for (const item of items) {
    if (Number.isFinite(item.zIndex) && item.zIndex > max) {
      max = item.zIndex;
    }
  }
  return max + 1;
}

function cloneFrameTreeWithRemappedPanels(
  node: FrameNode,
  panelIdMap: Map<string, string>,
): FrameNode {
  if (node.kind === "leaf") {
    const newPanelId = `panel_${nanoid(8)}`;
    panelIdMap.set(node.panelId, newPanelId);
    return {
      kind: "leaf",
      id: `leaf_${nanoid(8)}`,
      panelId: newPanelId,
      ...(node.bleed ? { bleed: { ...node.bleed } } : {}),
    };
  }
  return {
    kind: "split",
    id: `split_${nanoid(8)}`,
    direction: node.direction,
    ratio: node.ratio,
    ...(node.slant !== undefined ? { slant: node.slant } : {}),
    ...(node.gutter !== undefined ? { gutter: node.gutter } : {}),
    first: cloneFrameTreeWithRemappedPanels(node.first, panelIdMap),
    second: cloneFrameTreeWithRemappedPanels(node.second, panelIdMap),
  };
}

function normalizeBubbleZOrder(
  bubbles: Draft<ComicBubble>[],
): Draft<ComicBubble>[] {
  const ordered = bubbles
    .map((bubble, idx) => ({ bubble, idx }))
    .sort((a, b) => {
      const dz = a.bubble.zIndex - b.bubble.zIndex;
      return dz !== 0 ? dz : a.idx - b.idx;
    })
    .map((entry) => entry.bubble);

  for (let i = 0; i < ordered.length; i++) {
    ordered[i].zIndex = i + 1;
  }
  return ordered;
}

/**
 * Human-readable default label for any command type (used in undo/redo history).
 */
export function getDefaultCommandLabel(type: ComicCommandType): string {
  return type;
}

function applyCommandToDraft(
  draft: Draft<FumettoDocument>,
  envelope: ComicCommandEnvelope,
): { replacement?: FumettoDocument; data: unknown } {
  const { type } = envelope;

  switch (type) {
    // -----------------------------------------------------------------------
    // comic.*
    // -----------------------------------------------------------------------
    case "comic.setTitle": {
      const payload = envelope.payload as ComicCommandPayloadMap["comic.setTitle"];
      if (!payload || typeof payload.title !== "string") {
        throw new CommandError("comic.setTitle requires a string title");
      }
      draft.title = payload.title;
      return { data: { title: draft.title } };
    }

    case "comic.setDescription": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["comic.setDescription"];
      if (!payload || typeof payload !== "object") {
        throw new CommandError("comic.setDescription requires a payload object");
      }
      if ("description" in payload) {
        if (payload.description === undefined) {
          delete draft.description;
        } else if (typeof payload.description === "string") {
          draft.description = payload.description;
        } else {
          throw new CommandError("description must be a string or undefined");
        }
      }
      if ("subject" in payload) {
        if (payload.subject === undefined) {
          delete draft.subject;
        } else if (typeof payload.subject === "string") {
          draft.subject = payload.subject;
        } else {
          throw new CommandError("subject must be a string or undefined");
        }
      }
      if ("gradeLevel" in payload) {
        if (payload.gradeLevel === undefined) {
          delete draft.gradeLevel;
        } else if (typeof payload.gradeLevel === "string") {
          draft.gradeLevel = payload.gradeLevel;
        } else {
          throw new CommandError("gradeLevel must be a string or undefined");
        }
      }
      if (payload.locale !== undefined) {
        if (!VALID_LOCALES.has(payload.locale)) {
          throw new CommandError(`Invalid locale "${String(payload.locale)}"`);
        }
        draft.locale = payload.locale;
      }
      return {
        data: {
          description: draft.description,
          subject: draft.subject,
          gradeLevel: draft.gradeLevel,
          locale: draft.locale,
        },
      };
    }

    case "comic.setFormat": {
      const payload = envelope.payload as ComicCommandPayloadMap["comic.setFormat"];
      if (!payload || !(payload.format in PAGE_FORMATS)) {
        throw new CommandError(
          `Invalid page format "${String(payload?.format)}"`,
        );
      }
      draft.format = payload.format;
      const spec = getPageFormat(payload.format);
      return {
        data: {
          format: spec.id,
          width: spec.width,
          height: spec.height,
        },
      };
    }

    case "comic.setTheme": {
      const payload = envelope.payload as ComicCommandPayloadMap["comic.setTheme"];
      if (!payload || !(payload.themeId in COMIC_THEMES)) {
        throw new CommandError(`Invalid themeId "${String(payload?.themeId)}"`);
      }
      const prevTheme = getComicTheme(draft.themeId);
      const nextTheme = getComicTheme(payload.themeId);
      draft.themeId = payload.themeId;

      if (payload.syncStyle !== false) {
        draft.styleOptions.borderStyle = nextTheme.borderStyle;
        draft.styleOptions.borderWidth = nextTheme.borderWidth;
        draft.styleOptions.borderColor = nextTheme.borderColor;
        draft.styleOptions.defaultFontFamily = nextTheme.defaultFontFamily;
        draft.styleOptions.defaultFontSize = nextTheme.defaultFontSize;
        if (payload.themeId === "coloring-book") {
          draft.styleOptions.coloringMode = true;
        }
      }

      if (payload.syncPageBackgrounds !== false) {
        for (const page of draft.pages) {
          if (
            payload.syncPageBackgrounds === true ||
            page.backgroundColor.toLowerCase() ===
              prevTheme.pageBackground.toLowerCase()
          ) {
            page.backgroundColor = nextTheme.pageBackground;
          }
        }
      }

      return { data: { themeId: draft.themeId } };
    }

    case "comic.setStyleOptions": {
      const raw = envelope.payload as
        | ComicCommandPayloadMap["comic.setStyleOptions"]
        | { patch?: Partial<ComicStyleOptions> };
      if (!raw || typeof raw !== "object") {
        throw new CommandError("comic.setStyleOptions requires a patch object");
      }
      const patch: Partial<ComicStyleOptions> =
        "patch" in raw && raw.patch && typeof raw.patch === "object"
          ? raw.patch
          : (raw as Partial<ComicStyleOptions>);

      if (patch.defaultFontFamily !== undefined) {
        assertAllowedFontFamily(patch.defaultFontFamily);
        draft.styleOptions.defaultFontFamily = patch.defaultFontFamily;
      }
      if (patch.defaultFontSize !== undefined) {
        if (!Number.isFinite(patch.defaultFontSize) || patch.defaultFontSize < 8) {
          throw new CommandError("defaultFontSize must be >= 8");
        }
        draft.styleOptions.defaultFontSize = patch.defaultFontSize;
      }
      if (patch.coloringMode !== undefined) {
        draft.styleOptions.coloringMode = Boolean(patch.coloringMode);
      }
      if (patch.coloringStyle !== undefined) {
        if (
          patch.coloringStyle !== "coloring" &&
          patch.coloringStyle !== "comic-halftone"
        ) {
          throw new CommandError(
            `Invalid coloringStyle "${String(patch.coloringStyle)}"`,
          );
        }
        draft.styleOptions.coloringStyle = patch.coloringStyle;
      }
      if (patch.wordlessMode !== undefined) {
        draft.styleOptions.wordlessMode = Boolean(patch.wordlessMode);
      }
      if (patch.worksheetBlankBubbles !== undefined) {
        draft.styleOptions.worksheetBlankBubbles = Boolean(
          patch.worksheetBlankBubbles,
        );
      }
      if (patch.borderStyle !== undefined) {
        if (
          patch.borderStyle !== "clean" &&
          patch.borderStyle !== "rough" &&
          patch.borderStyle !== "none"
        ) {
          throw new CommandError(
            `Invalid borderStyle "${String(patch.borderStyle)}"`,
          );
        }
        draft.styleOptions.borderStyle = patch.borderStyle;
      }
      if (patch.borderWidth !== undefined) {
        if (!Number.isFinite(patch.borderWidth) || patch.borderWidth < 0) {
          throw new CommandError("borderWidth must be >= 0");
        }
        draft.styleOptions.borderWidth = patch.borderWidth;
      }
      if (patch.borderColor !== undefined) {
        draft.styleOptions.borderColor = patch.borderColor;
      }
      if (patch.roughSeed !== undefined) {
        if (!Number.isFinite(patch.roughSeed)) {
          throw new CommandError("roughSeed must be a finite number");
        }
        draft.styleOptions.roughSeed = patch.roughSeed;
      }

      return { data: { styleOptions: { ...draft.styleOptions } } };
    }

    case "comic.setDocument": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["comic.setDocument"];
      if (!payload || !payload.document) {
        throw new CommandError("comic.setDocument requires a document");
      }
      const validated = validateDocument(payload.document);
      if (!validated.ok) {
        throw new CommandError(`Invalid FumettoDocument: ${validated.error}`);
      }
      const cloned = cloneDocument(validated.document);
      cloned.readingDirection = "ltr";
      return {
        replacement: cloned,
        data: { id: cloned.id, pageCount: cloned.pages.length },
      };
    }

    case "comic.toggleColoringMode": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["comic.toggleColoringMode"];
      draft.styleOptions.coloringMode =
        payload?.enabled !== undefined
          ? Boolean(payload.enabled)
          : !draft.styleOptions.coloringMode;
      return { data: { coloringMode: draft.styleOptions.coloringMode } };
    }

    case "comic.toggleWordlessMode": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["comic.toggleWordlessMode"];
      draft.styleOptions.wordlessMode =
        payload?.enabled !== undefined
          ? Boolean(payload.enabled)
          : !draft.styleOptions.wordlessMode;
      return { data: { wordlessMode: draft.styleOptions.wordlessMode } };
    }

    case "comic.toggleWorksheetBlankBubbles": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["comic.toggleWorksheetBlankBubbles"];
      draft.styleOptions.worksheetBlankBubbles =
        payload?.enabled !== undefined
          ? Boolean(payload.enabled)
          : !draft.styleOptions.worksheetBlankBubbles;
      return {
        data: {
          worksheetBlankBubbles: draft.styleOptions.worksheetBlankBubbles,
        },
      };
    }

    // -----------------------------------------------------------------------
    // pages.*
    // -----------------------------------------------------------------------
    case "pages.add": {
      const payload =
        (envelope.payload as ComicCommandPayloadMap["pages.add"]) ?? {};
      if (payload.layoutId !== undefined && !(payload.layoutId in LAYOUT_PRESETS)) {
        throw new CommandError(
          `Unknown layout preset "${String(payload.layoutId)}"`,
        );
      }
      if (payload.margin !== undefined) {
        assertNonNegativeFiniteNumber(payload.margin, "margin");
      }
      if (payload.gutter !== undefined) {
        assertNonNegativeFiniteNumber(payload.gutter, "gutter");
      }
      if (payload.insertAt !== undefined) {
        assertFiniteNumber(payload.insertAt, "insertAt");
      }
      if (payload.atIndex !== undefined) {
        assertFiniteNumber(payload.atIndex, "atIndex");
      }
      const page = createBlankPage({
        id: payload.id,
        title: payload.title,
        layoutId: payload.layoutId,
        themeId: draft.themeId,
        margin: payload.margin,
        gutter: payload.gutter,
      });
      if (payload.backgroundColor !== undefined) {
        page.backgroundColor = payload.backgroundColor;
      }
      const requestedIndex = payload.atIndex ?? payload.insertAt;
      const insertAt =
        requestedIndex !== undefined && Number.isFinite(requestedIndex)
          ? clamp(Math.floor(requestedIndex), 0, draft.pages.length)
          : draft.pages.length;

      draft.pages.splice(insertAt, 0, page);
      return {
        data: {
          pageId: page.id,
          pageIndex: insertAt,
          panelIds: collectLeafPanelIds(page.frameTree),
        },
      };
    }

    case "pages.delete": {
      const payload = envelope.payload as ComicCommandPayloadMap["pages.delete"];
      if (!payload || !payload.pageId) {
        throw new CommandError("pages.delete requires pageId");
      }
      if (draft.pages.length <= 1) {
        throw new CommandError("Cannot delete the last remaining page");
      }
      const index = draft.pages.findIndex((p) => p.id === payload.pageId);
      if (index === -1) {
        throw new CommandError(`Page "${payload.pageId}" not found`);
      }
      draft.pages.splice(index, 1);
      return {
        data: {
          deletedPageId: payload.pageId,
          remainingPages: draft.pages.length,
        },
      };
    }

    case "pages.duplicate": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["pages.duplicate"];
      if (!payload || !payload.pageId) {
        throw new CommandError("pages.duplicate requires pageId");
      }
      const sourceIndex = draft.pages.findIndex((p) => p.id === payload.pageId);
      if (sourceIndex === -1) {
        throw new CommandError(`Page "${payload.pageId}" not found`);
      }
      const source = draft.pages[sourceIndex];
      const panelIdMap = new Map<string, string>();
      const clonedTree = cloneFrameTreeWithRemappedPanels(
        source.frameTree as FrameNode,
        panelIdMap,
      );

      const clonedPanels: Record<string, ComicPanel> = {};
      for (const [oldPanelId, newPanelId] of panelIdMap.entries()) {
        const orig = source.panels[oldPanelId];
        clonedPanels[newPanelId] = orig
          ? {
              ...orig,
              id: newPanelId,
              imageTransform: {
                ...DEFAULT_IMAGE_TRANSFORM,
                ...orig.imageTransform,
              },
              ...(orig.characterIds
                ? { characterIds: [...orig.characterIds] }
                : {}),
            }
          : createBlankPanel(newPanelId);
      }

      const clonedBubbles: ComicBubble[] = source.bubbles.map((b) => ({
        ...b,
        id: `bubble_${nanoid(8)}`,
        ...(b.panelId
          ? { panelId: panelIdMap.get(b.panelId) ?? b.panelId }
          : {}),
        ...(b.tail ? { tail: { ...b.tail } } : {}),
      }));

      const clonedStickers: ComicSticker[] = source.stickers.map((s) => ({
        ...s,
        id: `sticker_${nanoid(8)}`,
        ...(s.panelId
          ? { panelId: panelIdMap.get(s.panelId) ?? s.panelId }
          : {}),
      }));

      const clonedStrokes: InkStroke[] = source.inkStrokes.map((st) => ({
        ...st,
        id: `ink_${nanoid(8)}`,
        ...(st.panelId
          ? { panelId: panelIdMap.get(st.panelId) ?? st.panelId }
          : {}),
        points: st.points.map((pt) => [...pt] as [number, number, number?]),
      }));

      const duplicated: ComicPage = {
        id: `page_${nanoid(8)}`,
        ...(source.title !== undefined ? { title: source.title } : {}),
        backgroundColor: source.backgroundColor,
        margin: source.margin,
        gutter: source.gutter,
        ...(source.layoutId !== undefined ? { layoutId: source.layoutId } : {}),
        frameTree: clonedTree,
        panels: clonedPanels,
        bubbles: clonedBubbles,
        stickers: clonedStickers,
        inkStrokes: clonedStrokes,
      };

      const insertAt =
        payload.insertAt !== undefined && Number.isFinite(payload.insertAt)
          ? clamp(Math.floor(payload.insertAt), 0, draft.pages.length)
          : sourceIndex + 1;

      draft.pages.splice(insertAt, 0, duplicated);
      return {
        data: {
          pageId: duplicated.id,
          pageIndex: insertAt,
          sourcePageId: source.id,
        },
      };
    }

    case "pages.reorder": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["pages.reorder"];
      if (!payload || typeof payload.toIndex !== "number" || !Number.isFinite(payload.toIndex)) {
        throw new CommandError("pages.reorder requires finite toIndex");
      }
      let fromIndex = payload.fromIndex;
      if (payload.pageId !== undefined) {
        fromIndex = draft.pages.findIndex((p) => p.id === payload.pageId);
      }
      if (
        fromIndex === undefined ||
        !Number.isInteger(fromIndex) ||
        fromIndex < 0 ||
        fromIndex >= draft.pages.length
      ) {
        throw new CommandError("pages.reorder: invalid source page or fromIndex");
      }
      const toIndex = clamp(
        Math.floor(payload.toIndex),
        0,
        draft.pages.length - 1,
      );
      if (fromIndex !== toIndex) {
        const [moved] = draft.pages.splice(fromIndex, 1);
        draft.pages.splice(toIndex, 0, moved);
      }
      return {
        data: {
          pageIds: draft.pages.map((p) => p.id),
          fromIndex,
          toIndex,
        },
      };
    }

    case "pages.update": {
      const payload = envelope.payload as ComicCommandPayloadMap["pages.update"];
      if (!payload || !payload.pageId) {
        throw new CommandError("pages.update requires pageId");
      }
      const page = requirePage(draft, payload.pageId);
      const patch = {
        ...(payload.patch ?? {}),
        ...("title" in payload ? { title: payload.title } : {}),
        ...("backgroundColor" in payload
          ? { backgroundColor: payload.backgroundColor }
          : {}),
        ...("margin" in payload ? { margin: payload.margin } : {}),
        ...("gutter" in payload ? { gutter: payload.gutter } : {}),
        ...("layoutId" in payload ? { layoutId: payload.layoutId } : {}),
      };

      if ("title" in patch) {
        if (patch.title === undefined) {
          delete page.title;
        } else {
          page.title = patch.title;
        }
      }
      if (patch.backgroundColor !== undefined) {
        page.backgroundColor = patch.backgroundColor;
      }
      if (patch.margin !== undefined) {
        if (!Number.isFinite(patch.margin) || patch.margin < 0) {
          throw new CommandError("Page margin must be >= 0");
        }
        page.margin = patch.margin;
      }
      if (patch.gutter !== undefined) {
        if (!Number.isFinite(patch.gutter) || patch.gutter < 0) {
          throw new CommandError("Page gutter must be >= 0");
        }
        page.gutter = patch.gutter;
      }
      if ("layoutId" in patch) {
        if (patch.layoutId === undefined) {
          delete page.layoutId;
        } else {
          page.layoutId = patch.layoutId;
        }
      }
      return { data: { pageId: page.id } };
    }

    case "pages.applyLayout": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["pages.applyLayout"];
      if (!payload || !payload.pageId || !payload.layoutId) {
        throw new CommandError("pages.applyLayout requires pageId and layoutId");
      }
      if (!(payload.layoutId in LAYOUT_PRESETS)) {
        throw new CommandError(
          `Unknown layout preset "${String(payload.layoutId)}"`,
        );
      }
      const page = requirePage(draft, payload.pageId);
      const preset = getLayoutPreset(payload.layoutId);
      const preservePanels = payload.preservePanels !== false;

      let existingPanels: ComicPanel[] | undefined;
      if (preservePanels) {
        const format = getPageFormat(draft.format);
        const resolved = resolveFrameTree(
          page.frameTree as FrameNode,
          format.width,
          format.height,
          page.margin,
          page.gutter,
        );
        existingPanels = resolved
          .map((g) => page.panels[g.panelId])
          .filter((p): p is Draft<ComicPanel> => Boolean(p))
          .map((p) => ({
            ...p,
            imageTransform: { ...DEFAULT_IMAGE_TRANSFORM, ...p.imageTransform },
            ...(p.characterIds ? { characterIds: [...p.characterIds] } : {}),
          }));
      }

      const built = buildLayoutTree(preset.id, existingPanels);
      page.frameTree = built.frameTree;
      page.panels = built.panels;
      page.layoutId = preset.id;

      if (payload.updateSpacing) {
        page.margin = preset.defaultMargin;
        page.gutter = preset.defaultGutter;
      }

      // Detach orphaned panelId references without losing teacher dialogue or annotations.
      const validPanelIds = new Set(Object.keys(built.panels));
      for (const bubble of page.bubbles) {
        if (bubble.panelId && !validPanelIds.has(bubble.panelId)) {
          delete bubble.panelId;
        }
      }
      for (const sticker of page.stickers) {
        if (sticker.panelId && !validPanelIds.has(sticker.panelId)) {
          delete sticker.panelId;
        }
      }
      for (const stroke of page.inkStrokes) {
        if (stroke.panelId && !validPanelIds.has(stroke.panelId)) {
          delete stroke.panelId;
        }
      }

      return {
        data: {
          pageId: page.id,
          layoutId: preset.id,
          panelIds: collectLeafPanelIds(built.frameTree),
        },
      };
    }

    // -----------------------------------------------------------------------
    // panels.*
    // -----------------------------------------------------------------------
    case "panels.split": {
      const payload = envelope.payload as ComicCommandPayloadMap["panels.split"];
      if (!payload || !payload.pageId || !payload.panelId) {
        throw new CommandError("panels.split requires pageId and panelId");
      }
      if (
        payload.direction !== "horizontal" &&
        payload.direction !== "vertical"
      ) {
        throw new CommandError(
          'panels.split direction must be "horizontal" or "vertical"',
        );
      }
      const page = requirePage(draft, payload.pageId);
      requirePanel(page, payload.panelId);
      const leaf = findLeafByPanelId(
        page.frameTree as FrameNode,
        payload.panelId,
      );
      if (!leaf) {
        throw new CommandError(
          `Panel leaf "${payload.panelId}" not found in frameTree`,
        );
      }

      if (payload.ratio !== undefined) {
        const ratio = assertFiniteNumber(payload.ratio, "ratio");
        if (ratio <= 0 || ratio >= 1) {
          throw new CommandError("panels.split ratio must be between 0 and 1");
        }
      }
      if (payload.slant !== undefined) {
        assertFiniteNumber(payload.slant, "slant");
      }
      if (payload.gutter !== undefined) {
        assertNonNegativeFiniteNumber(payload.gutter, "gutter");
      }

      const newPanelId = payload.newPanelId ?? `panel_${nanoid(8)}`;
      if (page.panels[newPanelId]) {
        throw new CommandError(`Panel "${newPanelId}" already exists`);
      }
      const newSplitId = payload.newSplitId ?? `split_${nanoid(8)}`;

      page.frameTree = splitLeafNode(page.frameTree as FrameNode, payload.panelId, {
        direction: payload.direction,
        ratio: payload.ratio,
        slant: payload.slant,
        gutter: payload.gutter,
        newPanelId,
        newSplitId,
      });
      page.panels[newPanelId] = createBlankPanel(newPanelId);
      delete page.layoutId;

      return {
        data: {
          pageId: page.id,
          splitId: newSplitId,
          panelId: payload.panelId,
          newPanelId,
        },
      };
    }

    case "panels.delete": {
      const payload = envelope.payload as ComicCommandPayloadMap["panels.delete"];
      if (!payload || !payload.pageId || !payload.panelId) {
        throw new CommandError("panels.delete requires pageId and panelId");
      }
      const page = requirePage(draft, payload.pageId);
      requirePanel(page, payload.panelId);
      const nextTree = removeLeafNode(
        page.frameTree as FrameNode,
        payload.panelId,
      );
      if (!nextTree) {
        throw new CommandError("Cannot delete the last remaining panel on a page");
      }

      page.frameTree = nextTree;
      delete page.panels[payload.panelId];
      delete page.layoutId;

      if (payload.removeAttachedElements) {
        spliceWhere(page.bubbles, (b) => b.panelId === payload.panelId);
        spliceWhere(page.stickers, (s) => s.panelId === payload.panelId);
        spliceWhere(page.inkStrokes, (st) => st.panelId === payload.panelId);
      } else {
        for (const b of page.bubbles) {
          if (b.panelId === payload.panelId) delete b.panelId;
        }
        for (const s of page.stickers) {
          if (s.panelId === payload.panelId) delete s.panelId;
        }
        for (const st of page.inkStrokes) {
          if (st.panelId === payload.panelId) delete st.panelId;
        }
      }

      return {
        data: {
          pageId: page.id,
          deletedPanelId: payload.panelId,
          remainingPanelIds: collectLeafPanelIds(nextTree),
        },
      };
    }

    case "panels.updateSplit": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["panels.updateSplit"];
      if (!payload || !payload.pageId || !payload.splitId) {
        throw new CommandError("panels.updateSplit requires pageId and splitId");
      }
      const page = requirePage(draft, payload.pageId);
      const existing = findFrameNode(
        page.frameTree as FrameNode,
        payload.splitId,
      );
      if (!existing || existing.kind !== "split") {
        throw new CommandError(
          `Split node "${payload.splitId}" not found on page "${page.id}"`,
        );
      }

      const patch: Partial<{
        ratio: number;
        slant: number | undefined;
        gutter: number | undefined;
        direction: "horizontal" | "vertical";
      }> = {};
      if (payload.ratio !== undefined) {
        const ratio = assertFiniteNumber(payload.ratio, "ratio");
        if (ratio <= 0 || ratio >= 1) {
          throw new CommandError("panels.updateSplit ratio must be between 0 and 1");
        }
        patch.ratio = ratio;
      }
      if ("slant" in payload) {
        if (payload.slant !== undefined) {
          assertFiniteNumber(payload.slant, "slant");
        }
        patch.slant = payload.slant;
      }
      if ("gutter" in payload) {
        if (payload.gutter !== undefined) {
          assertNonNegativeFiniteNumber(payload.gutter, "gutter");
        }
        patch.gutter = payload.gutter;
      }
      if (payload.direction !== undefined) patch.direction = payload.direction;

      const nextTree = updateSplitNode(
        page.frameTree as FrameNode,
        payload.splitId,
        patch,
      );
      page.frameTree = nextTree;
      const updated = findFrameNode(nextTree, payload.splitId);
      const splitNode = updated && updated.kind === "split" ? updated : existing;

      return {
        data: {
          pageId: page.id,
          splitId: payload.splitId,
          ratio: splitNode.ratio,
          ...(splitNode.slant !== undefined ? { slant: splitNode.slant } : {}),
          ...(splitNode.gutter !== undefined ? { gutter: splitNode.gutter } : {}),
        },
      };
    }

    case "panels.update": {
      const payload = envelope.payload as ComicCommandPayloadMap["panels.update"];
      if (!payload || !payload.pageId || !payload.panelId || !payload.patch) {
        throw new CommandError(
          "panels.update requires pageId, panelId, and patch",
        );
      }
      const page = requirePage(draft, payload.pageId);
      const panel = requirePanel(page, payload.panelId);
      const { patch } = payload;

      if ("imageUrl" in patch) {
        if (patch.imageUrl === undefined) delete panel.imageUrl;
        else panel.imageUrl = patch.imageUrl;
      }
      if ("imagePrompt" in patch) {
        if (patch.imagePrompt === undefined) delete panel.imagePrompt;
        else panel.imagePrompt = patch.imagePrompt;
      }
      if (patch.imageTransform !== undefined) {
        validateImageTransformPatch(patch.imageTransform);
        panel.imageTransform = {
          ...panel.imageTransform,
          ...patch.imageTransform,
          scale: Math.max(
            0.05,
            patch.imageTransform.scale ?? panel.imageTransform.scale,
          ),
        };
      }
      if ("backgroundColor" in patch) {
        if (patch.backgroundColor === undefined) delete panel.backgroundColor;
        else panel.backgroundColor = patch.backgroundColor;
      }
      if ("caption" in patch) {
        if (patch.caption === undefined || patch.caption === "") {
          delete panel.caption;
        } else {
          panel.caption = patch.caption;
        }
      }
      if ("captionPosition" in patch) {
        if (patch.captionPosition === undefined) delete panel.captionPosition;
        else panel.captionPosition = patch.captionPosition;
      }
      if ("placeholderPrompt" in patch) {
        if (patch.placeholderPrompt === undefined) delete panel.placeholderPrompt;
        else panel.placeholderPrompt = patch.placeholderPrompt;
      }
      if ("characterIds" in patch) {
        if (patch.characterIds === undefined) delete panel.characterIds;
        else panel.characterIds = [...patch.characterIds];
      }
      if ("filter" in patch) {
        if (patch.filter === undefined) {
          delete panel.filter;
        } else {
          if (!VALID_FILTERS.has(patch.filter)) {
            throw new CommandError(`Invalid panel filter "${String(patch.filter)}"`);
          }
          panel.filter = patch.filter;
        }
      }
      if ("altText" in patch) {
        if (patch.altText === undefined) delete panel.altText;
        else panel.altText = patch.altText;
      }
      if ("tone" in patch) {
        if (patch.tone === undefined) {
          delete panel.tone;
        } else {
          if (!VALID_PANEL_TONES.has(patch.tone)) {
            throw new CommandError(`Invalid panel tone "${String(patch.tone)}"`);
          }
          panel.tone = patch.tone;
        }
      }
      if ("toneOpacity" in patch) {
        if (patch.toneOpacity === undefined) {
          delete panel.toneOpacity;
        } else {
          panel.toneOpacity = clamp(
            assertFiniteNumber(patch.toneOpacity, "patch.toneOpacity"),
            0.05,
            0.8,
          );
        }
      }
      if ("effect" in patch) {
        if (patch.effect === undefined) {
          delete panel.effect;
        } else {
          if (!VALID_PANEL_EFFECTS.has(patch.effect)) {
            throw new CommandError(
              `Invalid panel effect "${String(patch.effect)}"`,
            );
          }
          panel.effect = patch.effect;
        }
      }
      if ("effectOpacity" in patch) {
        if (patch.effectOpacity === undefined) {
          delete panel.effectOpacity;
        } else {
          panel.effectOpacity = clamp(
            assertFiniteNumber(patch.effectOpacity, "patch.effectOpacity"),
            0.1,
            0.9,
          );
        }
      }
      if ("mediaState" in patch) {
        if (patch.mediaState === undefined) {
          delete panel.mediaState;
        } else {
          if (
            !patch.mediaState ||
            typeof patch.mediaState !== "object" ||
            !VALID_PANEL_MEDIA_STATUSES.has(patch.mediaState.status)
          ) {
            throw new CommandError(
              `Invalid panel mediaState status "${String(patch.mediaState?.status)}"`,
            );
          }
          panel.mediaState = {
            status: patch.mediaState.status,
            ...(typeof patch.mediaState.label === "string"
              ? { label: patch.mediaState.label }
              : {}),
            ...(typeof patch.mediaState.hint === "string"
              ? { hint: patch.mediaState.hint }
              : {}),
          };
        }
      }
      if ("bleed" in patch) {
        page.frameTree = updateLeafBleed(
          page.frameTree as FrameNode,
          payload.panelId,
          patch.bleed,
        );
      }

      return { data: { pageId: page.id, panelId: panel.id } };
    }

    case "panels.setImage": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["panels.setImage"];
      if (
        !payload ||
        !payload.pageId ||
        !payload.panelId ||
        typeof payload.imageUrl !== "string" ||
        payload.imageUrl.length === 0
      ) {
        throw new CommandError(
          "panels.setImage requires pageId, panelId, and non-empty imageUrl",
        );
      }
      const page = requirePage(draft, payload.pageId);
      const panel = requirePanel(page, payload.panelId);
      panel.imageUrl = payload.imageUrl;
      delete panel.mediaState;
      if (payload.imagePrompt !== undefined) {
        panel.imagePrompt = payload.imagePrompt;
      }
      if (payload.altText !== undefined) {
        panel.altText = payload.altText;
      }
      if (payload.filter !== undefined) {
        if (!VALID_FILTERS.has(payload.filter)) {
          throw new CommandError(
            `Invalid panel filter "${String(payload.filter)}"`,
          );
        }
        panel.filter = payload.filter;
      }
      if (payload.imageTransform !== undefined) {
        validateImageTransformPatch(payload.imageTransform);
        panel.imageTransform = {
          ...DEFAULT_IMAGE_TRANSFORM,
          ...panel.imageTransform,
          ...payload.imageTransform,
          scale: Math.max(
            0.05,
            payload.imageTransform.scale ?? panel.imageTransform.scale ?? 1,
          ),
        };
      }

      return { data: { pageId: page.id, panelId: panel.id, hasImage: true } };
    }

    case "panels.setImageTransform": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["panels.setImageTransform"];
      if (!payload || !payload.pageId || !payload.panelId) {
        throw new CommandError(
          "panels.setImageTransform requires pageId and panelId",
        );
      }
      const page = requirePage(draft, payload.pageId);
      const panel = requirePanel(page, payload.panelId);
      const patch: Partial<ImageTransform> = {
        ...(payload.transform ?? {}),
        ...(payload.x !== undefined ? { x: payload.x } : {}),
        ...(payload.y !== undefined ? { y: payload.y } : {}),
        ...(payload.scale !== undefined ? { scale: payload.scale } : {}),
        ...(payload.rotation !== undefined
          ? { rotation: payload.rotation }
          : {}),
      };
      validateImageTransformPatch(patch);
      if (patch.x !== undefined) {
        panel.imageTransform.x = patch.x;
      }
      if (patch.y !== undefined) {
        panel.imageTransform.y = patch.y;
      }
      if (patch.scale !== undefined) {
        panel.imageTransform.scale = Math.max(0.05, patch.scale);
      }
      if (patch.rotation !== undefined) {
        panel.imageTransform.rotation = patch.rotation;
      }

      return {
        data: {
          pageId: page.id,
          panelId: panel.id,
          imageTransform: { ...panel.imageTransform },
        },
      };
    }

    case "panels.setCaption": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["panels.setCaption"];
      if (!payload || !payload.pageId || !payload.panelId) {
        throw new CommandError("panels.setCaption requires pageId and panelId");
      }
      const page = requirePage(draft, payload.pageId);
      const panel = requirePanel(page, payload.panelId);
      if (payload.caption === undefined || payload.caption === "") {
        delete panel.caption;
      } else {
        panel.caption = payload.caption;
      }
      if (payload.captionPosition !== undefined) {
        panel.captionPosition = payload.captionPosition;
      }
      return {
        data: {
          pageId: page.id,
          panelId: panel.id,
          caption: panel.caption,
          captionPosition: panel.captionPosition,
        },
      };
    }

    case "panels.setFilter": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["panels.setFilter"];
      if (!payload || !payload.pageId || !payload.panelId) {
        throw new CommandError("panels.setFilter requires pageId and panelId");
      }
      if (!VALID_FILTERS.has(payload.filter)) {
        throw new CommandError(`Invalid panel filter "${String(payload.filter)}"`);
      }
      const page = requirePage(draft, payload.pageId);
      const panel = requirePanel(page, payload.panelId);
      panel.filter = payload.filter;
      return {
        data: {
          pageId: page.id,
          panelId: panel.id,
          filter: panel.filter,
        },
      };
    }

    case "panels.clearImage": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["panels.clearImage"];
      if (!payload || !payload.pageId || !payload.panelId) {
        throw new CommandError("panels.clearImage requires pageId and panelId");
      }
      const page = requirePage(draft, payload.pageId);
      const panel = requirePanel(page, payload.panelId);
      delete panel.imageUrl;
      if (payload.resetTransform !== false) {
        panel.imageTransform = { ...DEFAULT_IMAGE_TRANSFORM };
      }
      return { data: { pageId: page.id, panelId: panel.id, hasImage: false } };
    }

    // -----------------------------------------------------------------------
    // bubbles.*
    // -----------------------------------------------------------------------
    case "bubbles.add": {
      const payload = envelope.payload as ComicCommandPayloadMap["bubbles.add"];
      if (!payload || !payload.pageId) {
        throw new CommandError("bubbles.add requires pageId");
      }
      const page = requirePage(draft, payload.pageId);
      const mergedInput: Partial<ComicBubble> = {
        ...(payload.bubble ?? {}),
        ...(payload.variant !== undefined ? { variant: payload.variant } : {}),
        ...(payload.panelId !== undefined ? { panelId: payload.panelId } : {}),
        ...(payload.x !== undefined ? { x: payload.x } : {}),
        ...(payload.y !== undefined ? { y: payload.y } : {}),
        ...(payload.width !== undefined ? { width: payload.width } : {}),
        ...(payload.height !== undefined ? { height: payload.height } : {}),
        ...(payload.text !== undefined ? { text: payload.text } : {}),
        ...(payload.speaker !== undefined ? { speaker: payload.speaker } : {}),
        ...(payload.tail !== undefined ? { tail: payload.tail } : {}),
        ...(payload.zIndex !== undefined ? { zIndex: payload.zIndex } : {}),
      };

      const variant: BubbleVariant = mergedInput.variant ?? "speech";
      if (!VALID_BUBBLE_VARIANTS.has(variant)) {
        throw new CommandError(`Invalid bubble variant "${String(variant)}"`);
      }
      if (mergedInput.fontFamily !== undefined) {
        assertAllowedFontFamily(mergedInput.fontFamily);
      }
      if (mergedInput.x !== undefined) assertFiniteNumber(mergedInput.x, "x");
      if (mergedInput.y !== undefined) assertFiniteNumber(mergedInput.y, "y");
      if (mergedInput.width !== undefined) {
        assertNonNegativeFiniteNumber(mergedInput.width, "width");
      }
      if (mergedInput.height !== undefined) {
        assertNonNegativeFiniteNumber(mergedInput.height, "height");
      }
      if (mergedInput.rotation !== undefined) {
        assertFiniteNumber(mergedInput.rotation, "rotation");
      }
      if (mergedInput.fontSize !== undefined) {
        assertPositiveFiniteNumber(mergedInput.fontSize, "fontSize");
      }
      if (mergedInput.fontWeight !== undefined) {
        assertPositiveFiniteNumber(mergedInput.fontWeight, "fontWeight");
      }
      if (mergedInput.strokeWidth !== undefined) {
        assertNonNegativeFiniteNumber(mergedInput.strokeWidth, "strokeWidth");
      }
      if (mergedInput.seed !== undefined) {
        assertFiniteNumber(mergedInput.seed, "seed");
      }
      if (mergedInput.zIndex !== undefined) {
        assertFiniteNumber(mergedInput.zIndex, "zIndex");
      }
      if (mergedInput.tail !== undefined) {
        validateTailPatch(mergedInput.tail);
      }

      const bubble = createBubbleDefaults(variant, {
        ...mergedInput,
        id: mergedInput.id ?? `bubble_${nanoid(8)}`,
        fontFamily:
          mergedInput.fontFamily ??
          (variant === "sfx"
            ? undefined
            : draft.styleOptions.defaultFontFamily),
        zIndex: mergedInput.zIndex ?? nextMaxZIndex(page.bubbles),
        themeId: draft.themeId,
      });

      if (page.bubbles.some((b) => b.id === bubble.id)) {
        throw new CommandError(
          `Bubble "${bubble.id}" already exists on page "${page.id}"`,
        );
      }

      page.bubbles.push(bubble);
      return {
        data: {
          pageId: page.id,
          bubbleId: bubble.id,
          bubble: {
            ...bubble,
            ...(bubble.tail ? { tail: { ...bubble.tail } } : {}),
          },
        },
      };
    }

    case "bubbles.update": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["bubbles.update"];
      if (!payload || !payload.pageId || !payload.bubbleId || !payload.patch) {
        throw new CommandError(
          "bubbles.update requires pageId, bubbleId, and patch",
        );
      }
      const page = requirePage(draft, payload.pageId);
      const bubble = requireBubble(page, payload.bubbleId);
      const { patch } = payload;

      if (patch.variant !== undefined) {
        if (!VALID_BUBBLE_VARIANTS.has(patch.variant)) {
          throw new CommandError(
            `Invalid bubble variant "${String(patch.variant)}"`,
          );
        }
        bubble.variant = patch.variant;
      }
      if (patch.fontFamily !== undefined) {
        assertAllowedFontFamily(patch.fontFamily);
        bubble.fontFamily = patch.fontFamily;
      }
      if (patch.fontSize !== undefined) {
        if (!Number.isFinite(patch.fontSize) || patch.fontSize < 8) {
          throw new CommandError("Bubble fontSize must be >= 8");
        }
        bubble.fontSize = patch.fontSize;
      }
      if (patch.fontWeight !== undefined) {
        bubble.fontWeight = assertPositiveFiniteNumber(
          patch.fontWeight,
          "fontWeight",
        );
      }
      if (patch.textAlign !== undefined) bubble.textAlign = patch.textAlign;
      if (patch.text !== undefined) bubble.text = patch.text;
      if ("speaker" in patch) {
        if (patch.speaker === undefined) delete bubble.speaker;
        else bubble.speaker = patch.speaker;
      }
      if ("panelId" in patch) {
        if (patch.panelId === undefined) delete bubble.panelId;
        else bubble.panelId = patch.panelId;
      }
      if (patch.x !== undefined) bubble.x = assertFiniteNumber(patch.x, "x");
      if (patch.y !== undefined) bubble.y = assertFiniteNumber(patch.y, "y");
      if (patch.width !== undefined) {
        bubble.width = Math.max(24, assertNonNegativeFiniteNumber(patch.width, "width"));
      }
      if (patch.height !== undefined) {
        bubble.height = Math.max(20, assertNonNegativeFiniteNumber(patch.height, "height"));
      }
      if (patch.rotation !== undefined) {
        bubble.rotation = assertFiniteNumber(patch.rotation, "rotation");
      }
      if ("fill" in patch) {
        if (patch.fill === undefined) delete bubble.fill;
        else bubble.fill = patch.fill;
      }
      if ("stroke" in patch) {
        if (patch.stroke === undefined) delete bubble.stroke;
        else bubble.stroke = patch.stroke;
      }
      if (patch.strokeWidth !== undefined) {
        bubble.strokeWidth = assertNonNegativeFiniteNumber(
          patch.strokeWidth,
          "strokeWidth",
        );
      }
      if ("textColor" in patch) {
        if (patch.textColor === undefined) delete bubble.textColor;
        else bubble.textColor = patch.textColor;
      }
      if ("tail" in patch) {
        if (patch.tail === undefined) {
          delete bubble.tail;
        } else {
          validateTailPatch(patch.tail);
          bubble.tail = {
            ...patch.tail,
            bend: clamp(patch.tail.bend, -120, 120),
          };
        }
      }
      if (patch.rough !== undefined) bubble.rough = patch.rough;
      if (patch.seed !== undefined) {
        bubble.seed = assertFiniteNumber(patch.seed, "seed");
      }
      if (patch.zIndex !== undefined) {
        bubble.zIndex = assertFiniteNumber(patch.zIndex, "zIndex");
      }
      if (patch.locked !== undefined) bubble.locked = patch.locked;

      return { data: { pageId: page.id, bubbleId: bubble.id } };
    }

    case "bubbles.move": {
      const payload = envelope.payload as ComicCommandPayloadMap["bubbles.move"];
      if (!payload || !payload.pageId || !payload.bubbleId) {
        throw new CommandError("bubbles.move requires pageId and bubbleId");
      }
      const page = requirePage(draft, payload.pageId);
      const bubble = requireBubble(page, payload.bubbleId);

      if (payload.x !== undefined) assertFiniteNumber(payload.x, "x");
      if (payload.y !== undefined) assertFiniteNumber(payload.y, "y");
      if (payload.dx !== undefined) assertFiniteNumber(payload.dx, "dx");
      if (payload.dy !== undefined) assertFiniteNumber(payload.dy, "dy");

      const nextX =
        payload.x !== undefined ? payload.x : bubble.x + (payload.dx ?? 0);
      const nextY =
        payload.y !== undefined ? payload.y : bubble.y + (payload.dy ?? 0);

      const actualDx = nextX - bubble.x;
      const actualDy = nextY - bubble.y;

      bubble.x = nextX;
      bubble.y = nextY;

      if (payload.moveTail !== false && bubble.tail) {
        bubble.tail.tipX += actualDx;
        bubble.tail.tipY += actualDy;
      }

      if (payload.panelId === null) {
        delete bubble.panelId;
      } else if (typeof payload.panelId === "string") {
        bubble.panelId = payload.panelId;
      }

      return {
        data: {
          pageId: page.id,
          bubbleId: bubble.id,
          x: bubble.x,
          y: bubble.y,
        },
      };
    }

    case "bubbles.resize": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["bubbles.resize"];
      if (
        !payload ||
        !payload.pageId ||
        !payload.bubbleId ||
        !Number.isFinite(payload.width) ||
        !Number.isFinite(payload.height)
      ) {
        throw new CommandError(
          "bubbles.resize requires pageId, bubbleId, width, and height",
        );
      }
      const page = requirePage(draft, payload.pageId);
      const bubble = requireBubble(page, payload.bubbleId);
      bubble.width = Math.max(24, payload.width);
      bubble.height = Math.max(20, payload.height);
      if (payload.x !== undefined) {
        bubble.x = assertFiniteNumber(payload.x, "x");
      }
      if (payload.y !== undefined) {
        bubble.y = assertFiniteNumber(payload.y, "y");
      }
      return {
        data: {
          pageId: page.id,
          bubbleId: bubble.id,
          x: bubble.x,
          y: bubble.y,
          width: bubble.width,
          height: bubble.height,
        },
      };
    }

    case "bubbles.setTail": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["bubbles.setTail"];
      if (!payload || !payload.pageId || !payload.bubbleId) {
        throw new CommandError("bubbles.setTail requires pageId and bubbleId");
      }
      const page = requirePage(draft, payload.pageId);
      const bubble = requireBubble(page, payload.bubbleId);

      if (payload.tail === null) {
        delete bubble.tail;
        return { data: { pageId: page.id, bubbleId: bubble.id } };
      }
      if (!payload.tail || typeof payload.tail !== "object") {
        throw new CommandError("bubbles.setTail requires tail object or null");
      }
      validateTailPatch(payload.tail);

      const baseTail: BubbleTail =
        bubble.tail !== undefined
          ? { ...bubble.tail }
          : getDefaultTailForBubble({
              x: bubble.x,
              y: bubble.y,
              width: bubble.width,
              height: bubble.height,
              variant: bubble.variant,
            });

      const nextTail: BubbleTail = {
        ...baseTail,
        ...payload.tail,
        bend: clamp(
          payload.tail.bend !== undefined ? payload.tail.bend : baseTail.bend,
          -120,
          120,
        ),
      };

      bubble.tail = nextTail;
      return {
        data: {
          pageId: page.id,
          bubbleId: bubble.id,
          tail: { ...nextTail },
        },
      };
    }

    case "bubbles.delete": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["bubbles.delete"];
      if (!payload || !payload.pageId) {
        throw new CommandError("bubbles.delete requires pageId");
      }
      const idsToDelete = new Set<string>();
      if (payload.bubbleId) idsToDelete.add(payload.bubbleId);
      if (payload.bubbleIds) {
        for (const id of payload.bubbleIds) idsToDelete.add(id);
      }
      if (idsToDelete.size === 0) {
        throw new CommandError("bubbles.delete requires bubbleId or bubbleIds");
      }

      const page = requirePage(draft, payload.pageId);
      const removedBubbles = spliceWhere(page.bubbles, (b) =>
        idsToDelete.has(b.id),
      );
      const deletedBubbleIds = removedBubbles.map((b) => b.id);

      if (deletedBubbleIds.length === 0) {
        throw new CommandError(
          `No matching bubble found on page "${page.id}"`,
        );
      }
      return { data: { pageId: page.id, deletedBubbleIds } };
    }

    case "bubbles.bringForward": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["bubbles.bringForward"];
      if (!payload || !payload.pageId || !payload.bubbleId) {
        throw new CommandError(
          "bubbles.bringForward requires pageId and bubbleId",
        );
      }
      const page = requirePage(draft, payload.pageId);
      requireBubble(page, payload.bubbleId);
      const ordered = normalizeBubbleZOrder(page.bubbles);
      const idx = ordered.findIndex((b) => b.id === payload.bubbleId);

      if (idx !== -1 && idx < ordered.length - 1) {
        if (payload.toFront) {
          const [target] = ordered.splice(idx, 1);
          ordered.push(target);
        } else {
          const tmp = ordered[idx];
          ordered[idx] = ordered[idx + 1];
          ordered[idx + 1] = tmp;
        }
        for (let i = 0; i < ordered.length; i++) {
          ordered[i].zIndex = i + 1;
        }
      }

      const updated = requireBubble(page, payload.bubbleId);
      return {
        data: {
          pageId: page.id,
          bubbleId: updated.id,
          zIndex: updated.zIndex,
        },
      };
    }

    case "bubbles.sendBackward": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["bubbles.sendBackward"];
      if (!payload || !payload.pageId || !payload.bubbleId) {
        throw new CommandError(
          "bubbles.sendBackward requires pageId and bubbleId",
        );
      }
      const page = requirePage(draft, payload.pageId);
      requireBubble(page, payload.bubbleId);
      const ordered = normalizeBubbleZOrder(page.bubbles);
      const idx = ordered.findIndex((b) => b.id === payload.bubbleId);

      if (idx > 0) {
        if (payload.toBack) {
          const [target] = ordered.splice(idx, 1);
          ordered.unshift(target);
        } else {
          const tmp = ordered[idx];
          ordered[idx] = ordered[idx - 1];
          ordered[idx - 1] = tmp;
        }
        for (let i = 0; i < ordered.length; i++) {
          ordered[i].zIndex = i + 1;
        }
      }

      const updated = requireBubble(page, payload.bubbleId);
      return {
        data: {
          pageId: page.id,
          bubbleId: updated.id,
          zIndex: updated.zIndex,
        },
      };
    }

    case "bubbles.duplicate": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["bubbles.duplicate"];
      if (!payload || !payload.pageId || !payload.bubbleId) {
        throw new CommandError(
          "bubbles.duplicate requires pageId and bubbleId",
        );
      }
      const page = requirePage(draft, payload.pageId);
      const source = requireBubble(page, payload.bubbleId);
      const offsetX =
        payload.offsetX !== undefined
          ? assertFiniteNumber(payload.offsetX, "offsetX")
          : 24;
      const offsetY =
        payload.offsetY !== undefined
          ? assertFiniteNumber(payload.offsetY, "offsetY")
          : 24;
      const newBubbleId = payload.newBubbleId ?? `bubble_${nanoid(8)}`;

      if (page.bubbles.some((b) => b.id === newBubbleId)) {
        throw new CommandError(`Bubble "${newBubbleId}" already exists`);
      }

      const copy: ComicBubble = {
        ...source,
        id: newBubbleId,
        x: source.x + offsetX,
        y: source.y + offsetY,
        zIndex: nextMaxZIndex(page.bubbles),
        ...(source.tail
          ? {
              tail: {
                ...source.tail,
                tipX: source.tail.tipX + offsetX,
                tipY: source.tail.tipY + offsetY,
              },
            }
          : {}),
      };

      page.bubbles.push(copy);
      return {
        data: {
          pageId: page.id,
          sourceBubbleId: source.id,
          bubbleId: copy.id,
          bubble: {
            ...copy,
            ...(copy.tail ? { tail: { ...copy.tail } } : {}),
          },
        },
      };
    }

    case "bubbles.clearAllText": {
      const payload =
        (envelope.payload as ComicCommandPayloadMap["bubbles.clearAllText"]) ??
        {};
      const targetPages = payload.pageId
        ? [requirePage(draft, payload.pageId)]
        : draft.pages;
      const bubbleIds: string[] = [];

      for (const page of targetPages) {
        for (const bubble of page.bubbles) {
          if (payload.panelId && bubble.panelId !== payload.panelId) {
            continue;
          }
          if (bubble.text !== "") {
            bubble.text = "";
            bubbleIds.push(bubble.id);
          }
        }
      }

      return {
        data: {
          clearedCount: bubbleIds.length,
          bubbleIds,
        },
      };
    }

    // -----------------------------------------------------------------------
    // characters.*
    // -----------------------------------------------------------------------
    case "characters.add": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["characters.add"];
      if (!payload || typeof payload !== "object") {
        throw new CommandError("characters.add requires character details");
      }
      const input = payload.character ?? payload;
      if (typeof input.name !== "string" || input.name.trim().length === 0) {
        throw new CommandError("characters.add requires a non-empty name");
      }
      const id = input.id ?? `char_${nanoid(8)}`;
      if (draft.characters.some((c) => c.id === id)) {
        throw new CommandError(`Character "${id}" already exists`);
      }

      const character: CharacterSheet = {
        id,
        name: input.name,
        description: input.description ?? "",
        ...(input.aliases ? { aliases: [...input.aliases] } : {}),
        ...(input.referenceImageUrl !== undefined
          ? { referenceImageUrl: input.referenceImageUrl }
          : {}),
        ...(input.palette ? { palette: [...input.palette] } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      };

      draft.characters.push(character);
      return {
        data: {
          characterId: character.id,
          character: {
            ...character,
            ...(character.aliases ? { aliases: [...character.aliases] } : {}),
            ...(character.palette ? { palette: [...character.palette] } : {}),
          },
        },
      };
    }

    case "characters.update": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["characters.update"];
      if (!payload || !payload.characterId || !payload.patch) {
        throw new CommandError(
          "characters.update requires characterId and patch",
        );
      }
      const character = draft.characters.find(
        (c) => c.id === payload.characterId,
      );
      if (!character) {
        throw new CommandError(`Character "${payload.characterId}" not found`);
      }
      const { patch } = payload;
      if (patch.name !== undefined) character.name = patch.name;
      if (patch.description !== undefined) {
        character.description = patch.description;
      }
      if ("aliases" in patch) {
        if (patch.aliases === undefined) delete character.aliases;
        else character.aliases = [...patch.aliases];
      }
      if ("referenceImageUrl" in patch) {
        if (patch.referenceImageUrl === undefined) {
          delete character.referenceImageUrl;
        } else {
          character.referenceImageUrl = patch.referenceImageUrl;
        }
      }
      if ("palette" in patch) {
        if (patch.palette === undefined) delete character.palette;
        else character.palette = [...patch.palette];
      }
      if ("notes" in patch) {
        if (patch.notes === undefined) delete character.notes;
        else character.notes = patch.notes;
      }

      return { data: { characterId: character.id } };
    }

    case "characters.delete": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["characters.delete"];
      if (!payload || !payload.characterId) {
        throw new CommandError("characters.delete requires characterId");
      }
      const index = draft.characters.findIndex(
        (c) => c.id === payload.characterId,
      );
      if (index === -1) {
        throw new CommandError(`Character "${payload.characterId}" not found`);
      }
      draft.characters.splice(index, 1);

      // Remove stale characterIds references from all panels.
      for (const page of draft.pages) {
        for (const panel of Object.values(page.panels)) {
          if (panel.characterIds?.includes(payload.characterId)) {
            spliceWhere(panel.characterIds, (id) => id === payload.characterId);
          }
        }
      }

      return { data: { deletedCharacterId: payload.characterId } };
    }

    // -----------------------------------------------------------------------
    // stickers.*
    // -----------------------------------------------------------------------
    case "stickers.add": {
      const payload = envelope.payload as ComicCommandPayloadMap["stickers.add"];
      if (!payload || !payload.pageId || !payload.sticker) {
        throw new CommandError("stickers.add requires pageId and sticker");
      }
      const page = requirePage(draft, payload.pageId);
      const input = payload.sticker;
      if (typeof input.kind !== "string" || input.kind.length === 0) {
        throw new CommandError("stickers.add requires a non-empty sticker kind");
      }
      const id = input.id ?? `sticker_${nanoid(8)}`;
      if (page.stickers.some((s) => s.id === id)) {
        throw new CommandError(
          `Sticker "${id}" already exists on page "${page.id}"`,
        );
      }
      const x =
        input.x !== undefined ? assertFiniteNumber(input.x, "sticker.x") : 40;
      const y =
        input.y !== undefined ? assertFiniteNumber(input.y, "sticker.y") : 40;
      const width =
        input.width !== undefined
          ? Math.max(8, assertNonNegativeFiniteNumber(input.width, "sticker.width"))
          : 64;
      const height =
        input.height !== undefined
          ? Math.max(
              8,
              assertNonNegativeFiniteNumber(input.height, "sticker.height"),
            )
          : 64;
      const zIndex =
        input.zIndex !== undefined
          ? assertFiniteNumber(input.zIndex, "sticker.zIndex")
          : nextMaxZIndex(page.stickers);
      const rotation =
        input.rotation !== undefined
          ? assertFiniteNumber(input.rotation, "sticker.rotation")
          : undefined;

      const sticker: ComicSticker = {
        id,
        kind: input.kind,
        x,
        y,
        width,
        height,
        zIndex,
        ...(input.panelId !== undefined ? { panelId: input.panelId } : {}),
        ...(rotation !== undefined ? { rotation } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
        ...(input.label !== undefined ? { label: input.label } : {}),
      };

      page.stickers.push(sticker);
      return {
        data: {
          pageId: page.id,
          stickerId: sticker.id,
          sticker: { ...sticker },
        },
      };
    }

    case "stickers.update": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["stickers.update"];
      if (!payload || !payload.pageId || !payload.stickerId || !payload.patch) {
        throw new CommandError(
          "stickers.update requires pageId, stickerId, and patch",
        );
      }
      const page = requirePage(draft, payload.pageId);
      const sticker = page.stickers.find((s) => s.id === payload.stickerId);
      if (!sticker) {
        throw new CommandError(
          `Sticker "${payload.stickerId}" not found on page "${page.id}"`,
        );
      }
      const { patch } = payload;
      if (patch.kind !== undefined) sticker.kind = patch.kind;
      if ("panelId" in patch) {
        if (patch.panelId === undefined) delete sticker.panelId;
        else sticker.panelId = patch.panelId;
      }
      if (patch.x !== undefined) sticker.x = assertFiniteNumber(patch.x, "x");
      if (patch.y !== undefined) sticker.y = assertFiniteNumber(patch.y, "y");
      if (patch.width !== undefined) {
        sticker.width = Math.max(
          8,
          assertNonNegativeFiniteNumber(patch.width, "width"),
        );
      }
      if (patch.height !== undefined) {
        sticker.height = Math.max(
          8,
          assertNonNegativeFiniteNumber(patch.height, "height"),
        );
      }
      if ("rotation" in patch) {
        if (patch.rotation === undefined) delete sticker.rotation;
        else sticker.rotation = assertFiniteNumber(patch.rotation, "rotation");
      }
      if ("color" in patch) {
        if (patch.color === undefined) delete sticker.color;
        else sticker.color = patch.color;
      }
      if ("label" in patch) {
        if (patch.label === undefined) delete sticker.label;
        else sticker.label = patch.label;
      }
      if (patch.zIndex !== undefined) {
        sticker.zIndex = assertFiniteNumber(patch.zIndex, "zIndex");
      }

      return { data: { pageId: page.id, stickerId: sticker.id } };
    }

    case "stickers.delete": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["stickers.delete"];
      if (!payload || !payload.pageId || !payload.stickerId) {
        throw new CommandError("stickers.delete requires pageId and stickerId");
      }
      const page = requirePage(draft, payload.pageId);
      const index = page.stickers.findIndex((s) => s.id === payload.stickerId);
      if (index === -1) {
        throw new CommandError(
          `Sticker "${payload.stickerId}" not found on page "${page.id}"`,
        );
      }
      page.stickers.splice(index, 1);
      return {
        data: { pageId: page.id, deletedStickerId: payload.stickerId },
      };
    }

    // -----------------------------------------------------------------------
    // ink.*
    // -----------------------------------------------------------------------
    case "ink.addStroke": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["ink.addStroke"];
      if (!payload || !payload.pageId || !payload.stroke) {
        throw new CommandError("ink.addStroke requires pageId and stroke");
      }
      if (
        !Array.isArray(payload.stroke.points) ||
        payload.stroke.points.length === 0
      ) {
        throw new CommandError(
          "ink.addStroke requires stroke.points with at least one point",
        );
      }
      const page = requirePage(draft, payload.pageId);
      const id = payload.stroke.id ?? `ink_${nanoid(8)}`;
      if (page.inkStrokes.some((st) => st.id === id)) {
        throw new CommandError(
          `InkStroke "${id}" already exists on page "${page.id}"`,
        );
      }
      const validatedPoints: Array<[number, number, number?]> =
        payload.stroke.points.map((pt, idx) => {
          if (!Array.isArray(pt) || pt.length < 2) {
            throw new CommandError(`stroke.points[${idx}] must be [x, y, pressure?]`);
          }
          const px = assertFiniteNumber(pt[0], `stroke.points[${idx}][0]`);
          const py = assertFiniteNumber(pt[1], `stroke.points[${idx}][1]`);
          if (pt.length >= 3 && pt[2] !== undefined) {
            const pressure = assertFiniteNumber(
              pt[2],
              `stroke.points[${idx}][2]`,
            );
            return [px, py, pressure];
          }
          return [px, py];
        });
      const size =
        payload.stroke.size !== undefined
          ? Math.max(0.5, assertPositiveFiniteNumber(payload.stroke.size, "stroke.size"))
          : 4;
      const opacity =
        payload.stroke.opacity !== undefined
          ? clamp(
              assertFiniteNumber(payload.stroke.opacity, "stroke.opacity"),
              0,
              1,
            )
          : undefined;
      let brush: InkBrushKind | undefined;
      if (payload.stroke.brush !== undefined) {
        if (!VALID_INK_BRUSHES.has(payload.stroke.brush)) {
          throw new CommandError(
            `Invalid ink brush "${String(payload.stroke.brush)}"`,
          );
        }
        brush = payload.stroke.brush;
      }
      const stroke: InkStroke = {
        id,
        points: validatedPoints,
        color: payload.stroke.color || "#18181b",
        size,
        ...(payload.stroke.panelId !== undefined
          ? { panelId: payload.stroke.panelId }
          : {}),
        ...(opacity !== undefined ? { opacity } : {}),
        ...(brush !== undefined ? { brush } : {}),
      };
      page.inkStrokes.push(stroke);
      return {
        data: {
          pageId: page.id,
          strokeId: stroke.id,
          stroke: {
            ...stroke,
            points: stroke.points.map(
              (pt) => [...pt] as [number, number, number?],
            ),
          },
        },
      };
    }

    case "ink.deleteStroke": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["ink.deleteStroke"];
      if (!payload || !payload.pageId || !payload.strokeId) {
        throw new CommandError("ink.deleteStroke requires pageId and strokeId");
      }
      const page = requirePage(draft, payload.pageId);
      const index = page.inkStrokes.findIndex((st) => st.id === payload.strokeId);
      if (index === -1) {
        throw new CommandError(
          `InkStroke "${payload.strokeId}" not found on page "${page.id}"`,
        );
      }
      page.inkStrokes.splice(index, 1);
      return {
        data: { pageId: page.id, deletedStrokeId: payload.strokeId },
      };
    }

    case "ink.clearPageStrokes": {
      const payload =
        envelope.payload as ComicCommandPayloadMap["ink.clearPageStrokes"];
      if (!payload || !payload.pageId) {
        throw new CommandError("ink.clearPageStrokes requires pageId");
      }
      const page = requirePage(draft, payload.pageId);
      const before = page.inkStrokes.length;
      if (payload.panelId !== undefined) {
        spliceWhere(page.inkStrokes, (st) => st.panelId === payload.panelId);
      } else {
        page.inkStrokes = [];
      }
      const clearedCount = before - page.inkStrokes.length;
      return { data: { pageId: page.id, clearedCount } };
    }

    default: {
      throw new CommandError(`Unknown comic command "${String(type)}"`);
    }
  }
}

/**
 * Pure, immutable execution of a single typed comic command via Immer patches.
 * Respects `meta.dryRun` (never mutates or commits) and returns forward + inverse patches.
 */
export function executeComicCommand<T extends ComicCommandType>(
  document: FumettoDocument,
  envelope: ComicCommandEnvelope<T>,
): ComicCommandResult<ComicCommandDataMap[T]> {
  if (!envelope || typeof envelope !== "object") {
    return {
      ok: false,
      commandId: `cmd_${nanoid(10)}`,
      type: "unknown" as ComicCommandType,
      error: "Command envelope must be an object",
      document,
      patches: [],
      inversePatches: [],
      dryRun: false,
      committed: false,
    };
  }

  const commandId = envelope.id ?? `cmd_${nanoid(10)}`;
  const dryRun = Boolean(envelope.meta?.dryRun);
  const commit = !dryRun && envelope.meta?.commit !== false;

  if (!isComicCommandType(envelope.type)) {
    return {
      ok: false,
      commandId,
      type: envelope.type,
      error: `Unknown comic command "${String(envelope.type)}"`,
      document,
      patches: [],
      inversePatches: [],
      dryRun,
      committed: false,
    };
  }

  let resultData: unknown;

  try {
    const produced = produceWithHistory(document, (draft) => {
      const outcome = applyCommandToDraft(draft, envelope);
      resultData = outcome.data;
      if (outcome.replacement) {
        return outcome.replacement;
      }
      return undefined;
    });

    const hasPatches =
      produced.patches.length > 0 || produced.inversePatches.length > 0;

    return {
      ok: true,
      commandId,
      type: envelope.type,
      data: resultData as ComicCommandDataMap[T],
      document: dryRun ? document : produced.nextState,
      ...(dryRun ? { previewDocument: produced.nextState } : {}),
      patches: produced.patches,
      inversePatches: produced.inversePatches,
      dryRun,
      committed: commit && hasPatches,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Command execution failed";
    return {
      ok: false,
      commandId,
      type: envelope.type,
      error: message,
      document,
      patches: [],
      inversePatches: [],
      dryRun,
      committed: false,
    };
  }
}

/**
 * Pure execution of a sequence of comic commands with atomic rollback, dry-run projection,
 * and combined forward/inverse Immer patches suitable for a single undoable history entry.
 */
export function executeComicBatch(
  document: FumettoDocument,
  commands: readonly ComicCommandEnvelope[],
  options?: ComicBatchOptions,
): ComicBatchResult {
  const atomic = options?.atomic !== false;
  const dryRun = Boolean(options?.dryRun);
  const commit = !dryRun && options?.commit !== false;

  let workingDoc = document;
  const results: ComicCommandResult[] = [];
  const forwardPatches: Patch[] = [];
  const inverseChunks: Patch[][] = [];
  let firstFailedIndex: number | undefined;
  let firstError: string | undefined;

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i];
    if (!cmd || typeof cmd !== "object") {
      const errorMessage = `Invalid command at index ${i}: expected a command object`;
      results.push({
        ok: false,
        commandId: `cmd_${nanoid(10)}`,
        type: "unknown" as ComicCommandType,
        error: errorMessage,
        document: workingDoc,
        patches: [],
        inversePatches: [],
        dryRun,
        committed: false,
      });

      if (firstFailedIndex === undefined) {
        firstFailedIndex = i;
        firstError = errorMessage;
      }

      if (atomic) {
        return {
          ok: false,
          results,
          failedIndex: i,
          error: firstError,
          document,
          patches: [],
          inversePatches: [],
          dryRun,
          committed: false,
          rolledBack: true,
        };
      }
      continue;
    }

    const stepEnvelope: ComicCommandEnvelope = {
      ...cmd,
      meta: {
        ...cmd.meta,
        dryRun: false,
        commit: false,
      },
    };
    const res = executeComicCommand(workingDoc, stepEnvelope);

    if (!res.ok) {
      results.push({
        ...res,
        dryRun,
        committed: false,
      });

      if (firstFailedIndex === undefined) {
        firstFailedIndex = i;
        firstError = res.error ?? `Command at index ${i} failed`;
      }

      if (atomic) {
        return {
          ok: false,
          results,
          failedIndex: i,
          error: firstError,
          document,
          patches: [],
          inversePatches: [],
          dryRun,
          committed: false,
          rolledBack: true,
        };
      }
      continue;
    }

    workingDoc = res.document;
    forwardPatches.push(...res.patches);
    if (res.inversePatches.length > 0) {
      inverseChunks.push(res.inversePatches);
    }

    const stepHasPatches =
      res.patches.length > 0 || res.inversePatches.length > 0;

    results.push({
      ...res,
      document: dryRun ? document : workingDoc,
      ...(dryRun ? { previewDocument: workingDoc } : {}),
      dryRun,
      committed: commit && stepHasPatches,
    });
  }

  // Combine inverse patches in reverse step order so applying them restores `document` exactly.
  const combinedInversePatches: Patch[] = [];
  for (let i = inverseChunks.length - 1; i >= 0; i--) {
    combinedInversePatches.push(...inverseChunks[i]);
  }

  const ok = firstFailedIndex === undefined;
  const hasBatchPatches =
    forwardPatches.length > 0 || combinedInversePatches.length > 0;

  return {
    ok,
    results,
    ...(firstFailedIndex !== undefined ? { failedIndex: firstFailedIndex } : {}),
    ...(firstError !== undefined ? { error: firstError } : {}),
    document: dryRun ? document : workingDoc,
    ...(dryRun ? { previewDocument: workingDoc } : {}),
    patches: forwardPatches,
    inversePatches: combinedInversePatches,
    dryRun,
    committed: commit && hasBatchPatches,
    rolledBack: false,
  };
}
