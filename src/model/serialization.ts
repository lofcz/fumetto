import { nanoid } from "nanoid";
import { z } from "zod";
import type {
  FumettoDocument,
  FumettoLocale,
  BubbleTail,
  BubbleTailStyle,
  BubbleVariant,
  CharacterSheet,
  ComicBubble,
  ComicPage,
  ComicPanel,
  ComicSticker,
  ComicStyleOptions,
  ComicThemeId,
  FrameLeafNode,
  FrameNode,
  FrameSplitNode,
  ImageTransform,
  InkBrushKind,
  InkStroke,
  PageFormatId,
  PanelBleed,
  PanelBorderStyle,
  PanelEffectKind,
  PanelFilterKind,
  PanelMediaState,
  PanelMediaStatus,
  PanelToneKind,
} from "../types/comic";

const DEFAULT_DIALOGUE_FONT = "Comic Relief";
export const BANNED_FONT_NAMES: ReadonlySet<string> = new Set([
  "comic neue",
  "fredoka",
  "fredoka one",
]);

const BANNED_FONT_MESSAGE =
  "Font drops Czech/Slovak/Polish diacritics and is forbidden";

export function isBannedFontFamily(fontFamily: string): boolean {
  for (const segment of fontFamily.split(",")) {
    const normalized = segment
      .trim()
      .replace(/^['"]+|['"]+$/g, "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
    if (normalized && BANNED_FONT_NAMES.has(normalized)) {
      return true;
    }
  }
  return false;
}

function collectFrameTreeLeafPanelIds(
  node: FrameNode,
  out: string[] = [],
): string[] {
  if (node.kind === "leaf") {
    out.push(node.panelId);
  } else {
    collectFrameTreeLeafPanelIds(node.first, out);
    collectFrameTreeLeafPanelIds(node.second, out);
  }
  return out;
}

export const FumettoLocaleSchema: z.ZodType<FumettoLocale> = z.enum([
  "en",
  "cs",
  "sk",
  "pl",
]);

export const PageFormatIdSchema: z.ZodType<PageFormatId> = z.enum([
  "a4-portrait",
  "a4-landscape",
  "letter-portrait",
  "classroom-16x9",
  "classroom-4x3",
  "square-strip",
]);

export const PanelBorderStyleSchema: z.ZodType<PanelBorderStyle> = z.enum([
  "clean",
  "rough",
  "none",
]);

export const PanelFilterKindSchema: z.ZodType<PanelFilterKind> = z.enum([
  "none",
  "coloring",
  "sepia",
  "grayscale",
]);

export const PanelToneKindSchema: z.ZodType<PanelToneKind> = z.enum([
  "none",
  "dots-light",
  "dots-dense",
  "hatch-diag",
  "hatch-cross",
  "gradient-dots",
]);

export const PanelEffectKindSchema: z.ZodType<PanelEffectKind> = z.enum([
  "none",
  "speed-lines",
  "motion-h",
  "sparkle",
  "vignette",
]);

export const InkBrushKindSchema: z.ZodType<InkBrushKind> = z.enum([
  "g-pen",
  "marker",
  "highlighter",
  "crayon",
]);

export const BubbleVariantSchema: z.ZodType<BubbleVariant> = z.enum([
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

export const BubbleTailStyleSchema: z.ZodType<BubbleTailStyle> = z.enum([
  "curved",
  "straight",
  "thought",
]);

export const BubbleTailSchema: z.ZodType<BubbleTail> = z.object({
  enabled: z.boolean(),
  tipX: z.number().finite(),
  tipY: z.number().finite(),
  bend: z.number().finite(),
  baseWidth: z.number().finite().positive().optional(),
  style: BubbleTailStyleSchema.optional(),
});

export const ComicBubbleSchema: z.ZodType<ComicBubble> = z.object({
  id: z.string().min(1),
  panelId: z.string().min(1).optional(),
  variant: BubbleVariantSchema,
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
  rotation: z.number().finite().optional(),
  text: z.string(),
  speaker: z.string().optional(),
  fontFamily: z
    .string()
    .refine((val) => !isBannedFontFamily(val), {
      message: BANNED_FONT_MESSAGE,
    })
    .optional(),
  fontSize: z.number().finite().positive().optional(),
  fontWeight: z.number().finite().positive().optional(),
  textAlign: z.enum(["left", "center", "right"]).optional(),
  fill: z.string().optional(),
  stroke: z.string().optional(),
  strokeWidth: z.number().finite().nonnegative().optional(),
  textColor: z.string().optional(),
  tail: BubbleTailSchema.optional(),
  rough: z.boolean().optional(),
  seed: z.number().finite().optional(),
  zIndex: z.number().finite(),
  locked: z.boolean().optional(),
});

export const ImageTransformSchema: z.ZodType<ImageTransform> = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  scale: z.number().finite().positive(),
  rotation: z.number().finite(),
});

export const PanelMediaStatusSchema: z.ZodType<PanelMediaStatus> = z.enum([
  "pending",
  "loading",
  "error",
]);

export const PanelMediaStateSchema: z.ZodType<PanelMediaState> = z.object({
  status: PanelMediaStatusSchema,
  label: z.string().optional(),
  hint: z.string().optional(),
});

export const ComicPanelSchema: z.ZodType<ComicPanel> = z.object({
  id: z.string().min(1),
  imageUrl: z.string().optional(),
  imagePrompt: z.string().optional(),
  imageTransform: ImageTransformSchema,
  backgroundColor: z.string().optional(),
  caption: z.string().optional(),
  captionPosition: z.enum(["top", "bottom"]).optional(),
  placeholderPrompt: z.string().optional(),
  characterIds: z.array(z.string()).optional(),
  filter: PanelFilterKindSchema.optional(),
  altText: z.string().optional(),
  tone: PanelToneKindSchema.optional(),
  toneOpacity: z.number().finite().min(0).max(1).optional(),
  effect: PanelEffectKindSchema.optional(),
  effectOpacity: z.number().finite().min(0).max(1).optional(),
  mediaState: PanelMediaStateSchema.optional(),
});

export const PanelBleedSchema: z.ZodType<PanelBleed> = z.object({
  top: z.boolean().optional(),
  right: z.boolean().optional(),
  bottom: z.boolean().optional(),
  left: z.boolean().optional(),
});

export const FrameLeafNodeSchema: z.ZodType<FrameLeafNode> = z.object({
  kind: z.literal("leaf"),
  id: z.string().min(1),
  panelId: z.string().min(1),
  bleed: PanelBleedSchema.optional(),
});

export const FrameNodeSchema: z.ZodType<FrameNode> = z.lazy(() =>
  z.union([FrameLeafNodeSchema, FrameSplitNodeSchema]),
);

export const FrameSplitNodeSchema: z.ZodType<FrameSplitNode> = z.object({
  kind: z.literal("split"),
  id: z.string().min(1),
  direction: z.enum(["horizontal", "vertical"]),
  ratio: z.number().finite().gt(0).lt(1),
  slant: z.number().finite().min(-0.5).max(0.5).optional(),
  gutter: z.number().finite().nonnegative().optional(),
  first: FrameNodeSchema,
  second: FrameNodeSchema,
});

export const ComicStickerSchema: z.ZodType<ComicSticker> = z.object({
  id: z.string().min(1),
  panelId: z.string().min(1).optional(),
  kind: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
  rotation: z.number().finite().optional(),
  color: z.string().optional(),
  label: z.string().optional(),
  zIndex: z.number().finite(),
});

const InkStrokePointSchema: z.ZodType<[number, number, number?]> = z.union([
  z.tuple([z.number().finite(), z.number().finite()]),
  z.tuple([
    z.number().finite(),
    z.number().finite(),
    z.number().finite().optional(),
  ]),
]);

export const InkStrokeSchema: z.ZodType<InkStroke> = z.object({
  id: z.string().min(1),
  panelId: z.string().min(1).optional(),
  points: z.array(InkStrokePointSchema),
  color: z.string().min(1),
  size: z.number().finite().positive(),
  opacity: z.number().finite().min(0).max(1).optional(),
  brush: InkBrushKindSchema.optional(),
});

export const ComicPageSchema: z.ZodType<ComicPage> = z
  .object({
    id: z.string().min(1),
    title: z.string().optional(),
    backgroundColor: z.string(),
    margin: z.number().finite().nonnegative(),
    gutter: z.number().finite().nonnegative(),
    layoutId: z.string().optional(),
    frameTree: FrameNodeSchema,
    panels: z.record(z.string(), ComicPanelSchema),
    bubbles: z.array(ComicBubbleSchema),
    stickers: z.array(ComicStickerSchema),
    inkStrokes: z.array(InkStrokeSchema),
  })
  .superRefine((page, ctx) => {
    const leafPanelIds = collectFrameTreeLeafPanelIds(page.frameTree);
    for (const panelId of leafPanelIds) {
      if (!Object.prototype.hasOwnProperty.call(page.panels, panelId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["panels", panelId],
          message: `Frame leaf references missing panel "${panelId}"`,
        });
      }
    }
  });

export const CharacterSheetSchema: z.ZodType<CharacterSheet> = z.object({
  id: z.string().min(1),
  name: z.string(),
  aliases: z.array(z.string()).optional(),
  description: z.string(),
  referenceImageUrl: z.string().optional(),
  palette: z.array(z.string()).optional(),
  notes: z.string().optional(),
});

export const ComicThemeIdSchema: z.ZodType<ComicThemeId> = z.enum([
  "classroom-clean",
  "franco-belgian",
  "warm-notebook",
  "dyslexia-contrast",
  "coloring-book",
  "chalkboard",
]);

export const ColoringStyleSchema = z.enum(["coloring", "comic-halftone"]);

export const ComicStyleOptionsSchema: z.ZodType<ComicStyleOptions> = z.object({
  coloringMode: z.boolean(),
  coloringStyle: ColoringStyleSchema.optional(),
  wordlessMode: z.boolean(),
  worksheetBlankBubbles: z.boolean(),
  borderStyle: PanelBorderStyleSchema,
  borderWidth: z.number().finite().nonnegative(),
  borderColor: z.string(),
  roughSeed: z.number().finite(),
  defaultFontFamily: z
    .string()
    .min(1)
    .refine((val) => !isBannedFontFamily(val), {
      message: BANNED_FONT_MESSAGE,
    }),
  defaultFontSize: z.number().finite().positive(),
});

export const FumettoDocumentSchema: z.ZodType<FumettoDocument> = z.object({
  version: z.literal(1),
  id: z.string().min(1),
  title: z.string(),
  description: z.string().optional(),
  subject: z.string().optional(),
  gradeLevel: z.string().optional(),
  locale: FumettoLocaleSchema,
  format: PageFormatIdSchema,
  themeId: ComicThemeIdSchema,
  readingDirection: z.literal("ltr"),
  styleOptions: ComicStyleOptionsSchema,
  characters: z.array(CharacterSheetSchema),
  pages: z.array(ComicPageSchema).min(1),
  meta: z.record(z.string(), z.unknown()).optional(),
});

export interface ValidationIssue {
  path: string;
  message: string;
}

export type DeserializeResult =
  | { ok: true; document: FumettoDocument }
  | { ok: false; error: string; issues: ValidationIssue[] };

export function validateDocument(input: unknown): DeserializeResult {
  const parsed = FumettoDocumentSchema.safeParse(input);
  if (parsed.success) {
    return { ok: true, document: parsed.data };
  }

  const issues: ValidationIssue[] = parsed.error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join(".") : "$",
    message: issue.message,
  }));

  const summary = issues
    .slice(0, 5)
    .map((issue) => `${issue.path}: ${issue.message}`)
    .join("; ");

  return {
    ok: false,
    error: summary
      ? `Invalid FumettoDocument: ${summary}`
      : "Invalid FumettoDocument",
    issues,
  };
}

export function serializeDocument(
  doc: FumettoDocument,
  options?: { pretty?: boolean },
): string {
  return JSON.stringify(doc, null, options?.pretty ? 2 : undefined);
}

export function serializeFumettoDocument(
  doc: FumettoDocument,
  options?: { pretty?: boolean },
): string {
  return serializeDocument(doc, options);
}

export function deserializeDocument(raw: string | unknown): DeserializeResult {
  let candidate: unknown = raw;
  if (typeof raw === "string") {
    try {
      candidate = JSON.parse(raw);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to parse JSON";
      return {
        ok: false,
        error: `Invalid JSON: ${message}`,
        issues: [{ path: "$", message }],
      };
    }
  }
  return validateDocument(candidate);
}

export function parseFumettoDocument(raw: string | unknown): FumettoDocument {
  const result = deserializeDocument(raw);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.document;
}

function deepCloneValue<T>(
  value: T,
  ancestors: WeakSet<object> = new WeakSet(),
): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (ancestors.has(value as object)) {
    return undefined as unknown as T;
  }
  ancestors.add(value as object);
  try {
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      for (const item of value) {
        if (item !== null && typeof item === "object" && ancestors.has(item)) {
          out.push(null);
        } else {
          out.push(deepCloneValue(item, ancestors));
        }
      }
      return out as unknown as T;
    }
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === undefined) continue;
      if (entry !== null && typeof entry === "object" && ancestors.has(entry)) {
        continue;
      }
      const clonedEntry = deepCloneValue(entry, ancestors);
      if (clonedEntry !== undefined) {
        copy[key] = clonedEntry;
      }
    }
    return copy as T;
  } finally {
    ancestors.delete(value as object);
  }
}

export function cloneDocument(doc: FumettoDocument): FumettoDocument {
  return deepCloneValue(doc);
}

const DATA_IMAGE_REGEX = /^data:image\/[^;,]+(?:;[^,]+)*,/i;

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex === -1) {
    return dataUrl.length;
  }
  const header = dataUrl.slice(0, commaIndex);
  const payload = dataUrl.slice(commaIndex + 1);
  if (/;base64$/i.test(header)) {
    const cleaned = payload.replace(/\s+/g, "");
    if (cleaned.length === 0) {
      return 0;
    }
    const padding = cleaned.endsWith("==") ? 2 : cleaned.endsWith("=") ? 1 : 0;
    return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
  }
  return payload.length;
}

function redactDataImageString(value: string): string {
  if (!DATA_IMAGE_REGEX.test(value)) {
    return value;
  }
  return `[base64-omitted:${estimateDataUrlBytes(value)}]`;
}

function stripBase64InUnknown(
  value: unknown,
  ancestors: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === "string") {
    return redactDataImageString(value);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (ancestors.has(value)) {
    return undefined;
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) =>
        item !== null && typeof item === "object" && ancestors.has(item)
          ? null
          : stripBase64InUnknown(item, ancestors),
      );
    }
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry !== null && typeof entry === "object" && ancestors.has(entry)) {
        continue;
      }
      out[key] = stripBase64InUnknown(entry, ancestors);
    }
    return out;
  } finally {
    ancestors.delete(value);
  }
}

/** Returns a copy with `data:image/...` URLs replaced by `[base64-omitted:<bytes>]` for compact agentic reads. */
export function stripBase64Images(doc: FumettoDocument): FumettoDocument {
  const cloned = cloneDocument(doc);

  for (const page of cloned.pages) {
    for (const panel of Object.values(page.panels)) {
      if (typeof panel.imageUrl === "string") {
        panel.imageUrl = redactDataImageString(panel.imageUrl);
      }
    }
  }

  for (const character of cloned.characters) {
    if (typeof character.referenceImageUrl === "string") {
      character.referenceImageUrl = redactDataImageString(
        character.referenceImageUrl,
      );
    }
  }

  if (cloned.meta) {
    cloned.meta = stripBase64InUnknown(cloned.meta) as Record<string, unknown>;
  }

  return cloned;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function sanitizeFontFamily(value: unknown, fallback = DEFAULT_DIALOGUE_FONT): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return fallback;
  }
  const normalized = value.trim();
  if (isBannedFontFamily(normalized)) {
    return DEFAULT_DIALOGUE_FONT;
  }
  return normalized;
}

function buildFallbackFrameTree(panelIds: string[]): FrameNode {
  if (panelIds.length === 0) {
    const id = `panel-${nanoid(8)}`;
    return {
      kind: "leaf",
      id: `leaf-${nanoid(8)}`,
      panelId: id,
    };
  }
  if (panelIds.length === 1) {
    return {
      kind: "leaf",
      id: `leaf-${nanoid(8)}`,
      panelId: panelIds[0],
    };
  }
  const mid = Math.ceil(panelIds.length / 2);
  const firstIds = panelIds.slice(0, mid);
  const secondIds = panelIds.slice(mid);
  return {
    kind: "split",
    id: `split-${nanoid(8)}`,
    direction: panelIds.length > 2 ? "vertical" : "horizontal",
    ratio: 0.5,
    first: buildFallbackFrameTree(firstIds),
    second: buildFallbackFrameTree(secondIds),
  };
}

function migratePanel(id: string, rawPanel: unknown): ComicPanel {
  const src = isRecord(rawPanel) ? rawPanel : {};
  const rawTransform = isRecord(src.imageTransform) ? src.imageTransform : {};
  const scale = finiteNumber(rawTransform.scale, 1);

  const panel: ComicPanel = {
    id: typeof src.id === "string" && src.id.length > 0 ? src.id : id,
    imageTransform: {
      x: finiteNumber(rawTransform.x, 0),
      y: finiteNumber(rawTransform.y, 0),
      scale: scale > 0 ? scale : 1,
      rotation: finiteNumber(rawTransform.rotation, 0),
    },
  };

  if (typeof src.imageUrl === "string") panel.imageUrl = src.imageUrl;
  if (typeof src.imagePrompt === "string") panel.imagePrompt = src.imagePrompt;
  if (typeof src.backgroundColor === "string") {
    panel.backgroundColor = src.backgroundColor;
  }
  if (typeof src.caption === "string") panel.caption = src.caption;
  if (src.captionPosition === "top" || src.captionPosition === "bottom") {
    panel.captionPosition = src.captionPosition;
  }
  if (typeof src.placeholderPrompt === "string") {
    panel.placeholderPrompt = src.placeholderPrompt;
  }
  if (Array.isArray(src.characterIds)) {
    panel.characterIds = src.characterIds.filter(
      (entry): entry is string => typeof entry === "string",
    );
  }
  const filterResult = PanelFilterKindSchema.safeParse(src.filter);
  if (filterResult.success) {
    panel.filter = filterResult.data;
  }
  if (typeof src.altText === "string") panel.altText = src.altText;
  const toneResult = PanelToneKindSchema.safeParse(src.tone);
  if (toneResult.success) {
    panel.tone = toneResult.data;
  }
  if (typeof src.toneOpacity === "number" && Number.isFinite(src.toneOpacity)) {
    panel.toneOpacity = Math.min(0.8, Math.max(0.05, src.toneOpacity));
  }
  const effectResult = PanelEffectKindSchema.safeParse(src.effect);
  if (effectResult.success) {
    panel.effect = effectResult.data;
  }
  if (
    typeof src.effectOpacity === "number" &&
    Number.isFinite(src.effectOpacity)
  ) {
    panel.effectOpacity = Math.min(0.9, Math.max(0.1, src.effectOpacity));
  }
  if (isRecord(src.mediaState)) {
    const statusResult = PanelMediaStatusSchema.safeParse(src.mediaState.status);
    if (statusResult.success) {
      const mediaState: PanelMediaState = { status: statusResult.data };
      if (typeof src.mediaState.label === "string") {
        mediaState.label = src.mediaState.label;
      }
      if (typeof src.mediaState.hint === "string") {
        mediaState.hint = src.mediaState.hint;
      }
      panel.mediaState = mediaState;
    }
  }

  return panel;
}

function migrateBubble(rawBubble: unknown, index: number): ComicBubble {
  const src = isRecord(rawBubble) ? rawBubble : {};
  const variantParsed = BubbleVariantSchema.safeParse(src.variant);
  const bubble: ComicBubble = {
    id:
      typeof src.id === "string" && src.id.length > 0
        ? src.id
        : `bubble-${nanoid(8)}`,
    variant: variantParsed.success ? variantParsed.data : "speech",
    x: finiteNumber(src.x, 40),
    y: finiteNumber(src.y, 40),
    width: Math.max(0, finiteNumber(src.width, 180)),
    height: Math.max(0, finiteNumber(src.height, 90)),
    text: typeof src.text === "string" ? src.text : "",
    zIndex: finiteNumber(src.zIndex, index + 1),
  };

  if (typeof src.panelId === "string" && src.panelId.length > 0) {
    bubble.panelId = src.panelId;
  }
  if (typeof src.rotation === "number" && Number.isFinite(src.rotation)) {
    bubble.rotation = src.rotation;
  }
  if (typeof src.speaker === "string") bubble.speaker = src.speaker;
  if (typeof src.fontFamily === "string") {
    bubble.fontFamily = sanitizeFontFamily(src.fontFamily);
  }
  if (typeof src.fontSize === "number" && Number.isFinite(src.fontSize) && src.fontSize > 0) {
    bubble.fontSize = src.fontSize;
  }
  if (
    typeof src.fontWeight === "number" &&
    Number.isFinite(src.fontWeight) &&
    src.fontWeight > 0
  ) {
    bubble.fontWeight = src.fontWeight;
  }
  if (
    src.textAlign === "left" ||
    src.textAlign === "center" ||
    src.textAlign === "right"
  ) {
    bubble.textAlign = src.textAlign;
  }
  if (typeof src.fill === "string") bubble.fill = src.fill;
  if (typeof src.stroke === "string") bubble.stroke = src.stroke;
  if (
    typeof src.strokeWidth === "number" &&
    Number.isFinite(src.strokeWidth) &&
    src.strokeWidth >= 0
  ) {
    bubble.strokeWidth = src.strokeWidth;
  }
  if (typeof src.textColor === "string") bubble.textColor = src.textColor;
  if (isRecord(src.tail)) {
    const parsedTail = BubbleTailSchema.safeParse({
      enabled: Boolean(src.tail.enabled),
      tipX: finiteNumber(src.tail.tipX, bubble.x + bubble.width * 0.5),
      tipY: finiteNumber(src.tail.tipY, bubble.y + bubble.height + 36),
      bend: finiteNumber(src.tail.bend, 0),
      baseWidth:
        typeof src.tail.baseWidth === "number" && src.tail.baseWidth > 0
          ? src.tail.baseWidth
          : undefined,
      style: BubbleTailStyleSchema.safeParse(src.tail.style).success
        ? src.tail.style
        : undefined,
    });
    if (parsedTail.success) {
      bubble.tail = parsedTail.data;
    }
  }
  if (typeof src.rough === "boolean") bubble.rough = src.rough;
  if (typeof src.seed === "number" && Number.isFinite(src.seed)) {
    bubble.seed = src.seed;
  }
  if (typeof src.locked === "boolean") bubble.locked = src.locked;

  return bubble;
}

function migratePage(rawPage: unknown): ComicPage {
  const src = isRecord(rawPage) ? rawPage : {};
  const panels: Record<string, ComicPanel> = {};

  if (isRecord(src.panels)) {
    for (const [panelKey, rawPanel] of Object.entries(src.panels)) {
      const migrated = migratePanel(panelKey, rawPanel);
      panels[migrated.id] = migrated;
    }
  }

  let frameTree: FrameNode;
  const parsedTree = FrameNodeSchema.safeParse(src.frameTree);
  if (parsedTree.success) {
    frameTree = parsedTree.data;
    for (const panelId of collectFrameTreeLeafPanelIds(frameTree)) {
      if (!Object.prototype.hasOwnProperty.call(panels, panelId)) {
        panels[panelId] = migratePanel(panelId, {});
      }
    }
  } else {
    const panelIds = Object.keys(panels);
    if (panelIds.length === 0) {
      const defaultPanelId = `panel-${nanoid(8)}`;
      panels[defaultPanelId] = migratePanel(defaultPanelId, {});
      frameTree = buildFallbackFrameTree([defaultPanelId]);
    } else {
      frameTree = buildFallbackFrameTree(panelIds);
    }
  }

  const bubbles: ComicBubble[] = Array.isArray(src.bubbles)
    ? src.bubbles.map((entry, idx) => migrateBubble(entry, idx))
    : [];

  const stickers: ComicSticker[] = Array.isArray(src.stickers)
    ? src.stickers
        .map((entry, idx) => {
          if (!isRecord(entry) || typeof entry.kind !== "string" || !entry.kind) {
            return null;
          }
          const sticker: ComicSticker = {
            id:
              typeof entry.id === "string" && entry.id.length > 0
                ? entry.id
                : `sticker-${nanoid(8)}`,
            kind: entry.kind,
            x: finiteNumber(entry.x, 40),
            y: finiteNumber(entry.y, 40),
            width: Math.max(0, finiteNumber(entry.width, 64)),
            height: Math.max(0, finiteNumber(entry.height, 64)),
            zIndex: finiteNumber(entry.zIndex, idx + 1),
          };
          if (typeof entry.panelId === "string" && entry.panelId.length > 0) {
            sticker.panelId = entry.panelId;
          }
          if (typeof entry.rotation === "number" && Number.isFinite(entry.rotation)) {
            sticker.rotation = entry.rotation;
          }
          if (typeof entry.color === "string") sticker.color = entry.color;
          if (typeof entry.label === "string") sticker.label = entry.label;
          return sticker;
        })
        .filter((entry): entry is ComicSticker => entry !== null)
    : [];

  const inkStrokes: InkStroke[] = Array.isArray(src.inkStrokes)
    ? src.inkStrokes
        .map((entry) => {
          const parsed = InkStrokeSchema.safeParse(entry);
          return parsed.success ? parsed.data : null;
        })
        .filter((entry): entry is InkStroke => entry !== null)
    : [];

  const page: ComicPage = {
    id:
      typeof src.id === "string" && src.id.length > 0
        ? src.id
        : `page-${nanoid(8)}`,
    backgroundColor:
      typeof src.backgroundColor === "string" ? src.backgroundColor : "#ffffff",
    margin: Math.max(0, finiteNumber(src.margin, 32)),
    gutter: Math.max(0, finiteNumber(src.gutter, 16)),
    frameTree,
    panels,
    bubbles,
    stickers,
    inkStrokes,
  };

  if (typeof src.title === "string") page.title = src.title;
  if (typeof src.layoutId === "string") page.layoutId = src.layoutId;

  return page;
}

const RECOGNIZABLE_PAGE_KEYS = [
  "frameTree",
  "panels",
  "bubbles",
  "stickers",
  "inkStrokes",
  "layoutId",
  "backgroundColor",
  "margin",
  "gutter",
] as const;

function hasRecognizablePageStructure(page: unknown): boolean {
  if (!isRecord(page)) return false;
  return RECOGNIZABLE_PAGE_KEYS.some((key) => key in page);
}

function hasRecognizableComicStructure(
  input: Record<string, unknown>,
): boolean {
  const hasRootDomainKey =
    isRecord(input.styleOptions) ||
    (typeof input.themeId === "string" &&
      ComicThemeIdSchema.safeParse(input.themeId).success) ||
    (typeof input.format === "string" &&
      PageFormatIdSchema.safeParse(input.format).success) ||
    input.readingDirection === "ltr" ||
    input.readingDirection === "rtl" ||
    (Array.isArray(input.characters) &&
      input.characters.length > 0 &&
      input.characters.every(
        (entry) => isRecord(entry) && typeof entry.name === "string",
      ));

  if (Array.isArray(input.pages)) {
    if (input.pages.length === 0) {
      return hasRootDomainKey || input.version === 1;
    }
    if (!input.pages.every((page) => isRecord(page))) {
      return false;
    }
    return (
      hasRootDomainKey ||
      input.version === 1 ||
      input.pages.some((page) => hasRecognizablePageStructure(page))
    );
  }

  return hasRootDomainKey;
}

/**
 * Gracefully normalizes partial or legacy document payloads into a validated v1 FumettoDocument.
 * Always enforces educational LTR reading order and CS/SK/PL-safe comic typography.
 */
export function migrateFumettoDocument(raw: unknown): DeserializeResult {
  let input: unknown = raw;
  if (typeof raw === "string") {
    try {
      input = JSON.parse(raw);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to parse JSON";
      return {
        ok: false,
        error: `Invalid JSON: ${message}`,
        issues: [{ path: "$", message }],
      };
    }
  }

  if (!isRecord(input)) {
    return {
      ok: false,
      error: "Invalid FumettoDocument: root payload must be an object",
      issues: [{ path: "$", message: "Expected an object" }],
    };
  }

  if (!hasRecognizableComicStructure(input)) {
    return {
      ok: false,
      error: "Invalid FumettoDocument: payload is not a valid Fumetto comic document",
      issues: [
        {
          path: "$",
          message:
            "Missing recognizable Fumetto comic fields (pages, styleOptions, themeId, format, readingDirection, or characters)",
        },
      ],
    };
  }

  const localeParsed = FumettoLocaleSchema.safeParse(input.locale);
  const formatParsed = PageFormatIdSchema.safeParse(input.format);
  const themeParsed = ComicThemeIdSchema.safeParse(input.themeId);
  const rawStyle = isRecord(input.styleOptions) ? input.styleOptions : {};
  const borderStyleParsed = PanelBorderStyleSchema.safeParse(rawStyle.borderStyle);

  const coloringStyleParsed = ColoringStyleSchema.safeParse(rawStyle.coloringStyle);

  const styleOptions: ComicStyleOptions = {
    coloringMode: Boolean(rawStyle.coloringMode),
    ...(coloringStyleParsed.success ? { coloringStyle: coloringStyleParsed.data } : {}),
    wordlessMode: Boolean(rawStyle.wordlessMode),
    worksheetBlankBubbles: Boolean(rawStyle.worksheetBlankBubbles),
    borderStyle: borderStyleParsed.success ? borderStyleParsed.data : "clean",
    borderWidth: Math.max(0, finiteNumber(rawStyle.borderWidth, 2.5)),
    borderColor:
      typeof rawStyle.borderColor === "string" ? rawStyle.borderColor : "#18181b",
    roughSeed: finiteNumber(rawStyle.roughSeed, 1),
    defaultFontFamily: sanitizeFontFamily(rawStyle.defaultFontFamily),
    defaultFontSize: Math.max(8, finiteNumber(rawStyle.defaultFontSize, 16)),
  };

  const characters: CharacterSheet[] = Array.isArray(input.characters)
    ? input.characters
        .filter((entry): entry is Record<string, unknown> => isRecord(entry))
        .map((entry) => {
          const character: CharacterSheet = {
            id:
              typeof entry.id === "string" && entry.id.length > 0
                ? entry.id
                : `char-${nanoid(8)}`,
            name: typeof entry.name === "string" ? entry.name : "",
            description:
              typeof entry.description === "string" ? entry.description : "",
          };
          if (Array.isArray(entry.aliases)) {
            character.aliases = entry.aliases.filter(
              (alias): alias is string => typeof alias === "string",
            );
          }
          if (typeof entry.referenceImageUrl === "string") {
            character.referenceImageUrl = entry.referenceImageUrl;
          }
          if (Array.isArray(entry.palette)) {
            character.palette = entry.palette.filter(
              (swatch): swatch is string => typeof swatch === "string",
            );
          }
          if (typeof entry.notes === "string") {
            character.notes = entry.notes;
          }
          return character;
        })
    : [];

  const rawPages = Array.isArray(input.pages) && input.pages.length > 0
    ? input.pages
    : [{}];
  const pages = rawPages.map((page) => migratePage(page));

  const migrated: FumettoDocument = {
    version: 1,
    id:
      typeof input.id === "string" && input.id.length > 0
        ? input.id
        : `doc-${nanoid(10)}`,
    title: typeof input.title === "string" ? input.title : "Untitled Comic",
    locale: localeParsed.success ? localeParsed.data : "en",
    format: formatParsed.success ? formatParsed.data : "a4-portrait",
    themeId: themeParsed.success ? themeParsed.data : "dyslexia-contrast",
    readingDirection: "ltr",
    styleOptions,
    characters,
    pages,
  };

  if (typeof input.description === "string") {
    migrated.description = input.description;
  }
  if (typeof input.subject === "string") {
    migrated.subject = input.subject;
  }
  if (typeof input.gradeLevel === "string") {
    migrated.gradeLevel = input.gradeLevel;
  }
  if (isRecord(input.meta)) {
    migrated.meta = input.meta;
  }

  return validateDocument(migrated);
}
