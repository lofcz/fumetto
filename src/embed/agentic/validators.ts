import { z } from "zod";
import { resolveFrameTree } from "@/geometry/frameTree";
import {
  BubbleTailSchema,
  BubbleVariantSchema,
  FumettoDocumentSchema,
  FumettoLocaleSchema,
  CharacterSheetSchema,
  ComicThemeIdSchema,
  PageFormatIdSchema,
  PanelBleedSchema,
  PanelBorderStyleSchema,
  PanelEffectKindSchema,
  PanelFilterKindSchema,
  PanelToneKindSchema,
} from "@/model/serialization";
import type {
  FumettoDocument,
  FumettoLocale,
  ComicPage,
  ComicPanel,
  EditorTool,
  PageFormatId,
  PageFormatSpec,
  ResolvedPanelGeometry,
} from "@/types/comic";
import type {
  FumettoBubbleAnchor,
  FumettoCommandErrorCode,
  FumettoCommandIssue,
  FumettoKnownCommandType,
  FumettoPageRef,
  FumettoPanelRef,
} from "./types";

export const EDITOR_TOOLS: readonly EditorTool[] = [
  "select",
  "pan",
  "bubble",
  "thought",
  "shout",
  "caption",
  "sfx",
  "blank-fill",
  "knife",
  "ink",
  "sticker",
];

export const BUBBLE_ANCHORS: readonly FumettoBubbleAnchor[] = [
  "top-left",
  "top-center",
  "top-right",
  "center",
  "bottom-left",
  "bottom-center",
  "bottom-right",
];

export function createIssue(
  code: FumettoCommandErrorCode,
  message: string,
  path?: string,
  recoverable = true,
): FumettoCommandIssue {
  return {
    code,
    message,
    ...(path ? { path } : {}),
    recoverable,
  };
}

export class AgenticCommandError extends Error {
  readonly issues: FumettoCommandIssue[];

  constructor(issues: FumettoCommandIssue | FumettoCommandIssue[]) {
    const list = Array.isArray(issues) ? issues : [issues];
    super(list[0]?.message ?? "Agentic command failed");
    this.name = "AgenticCommandError";
    this.issues = list;
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Convert a 1-based user/agent index (`1..max`) to a 0-based array index (`0..max-1`).
 * Rejects `0`, negative numbers, non-integers, and values `> max` with `OUT_OF_RANGE`.
 */
export function toZeroBasedIndex(
  oneBased: number,
  max: number,
  label = "index",
  path = label,
): number {
  if (!Number.isInteger(oneBased)) {
    throw new AgenticCommandError(
      createIssue(
        "INVALID_PAYLOAD",
        `${label} must be an integer (got ${String(oneBased)}).`,
        path,
      ),
    );
  }
  if (max <= 0 || oneBased < 1 || oneBased > max) {
    throw new AgenticCommandError(
      createIssue(
        "OUT_OF_RANGE",
        `${label} ${oneBased} is out of range (expected 1..${max}; indices are 1-based).`,
        path,
      ),
    );
  }
  return oneBased - 1;
}

/**
 * Convert a 0-based array index to a 1-based bridge index.
 */
export function toOneBasedIndex(zeroBased: number): number {
  return Math.max(0, Math.floor(zeroBased)) + 1;
}

/**
 * Resolve a 1-based insertion index (`1..length + 1`) to a 0-based splice index (`0..length`).
 */
export function resolveInsertIndex1(
  insertAt: number | undefined,
  length: number,
  path = "insertAt",
): number {
  if (insertAt === undefined) {
    return length;
  }
  if (!Number.isInteger(insertAt)) {
    throw new AgenticCommandError(
      createIssue(
        "INVALID_PAYLOAD",
        `insertAt must be an integer (got ${String(insertAt)}).`,
        path,
      ),
    );
  }
  if (insertAt < 1 || insertAt > length + 1) {
    throw new AgenticCommandError(
      createIssue(
        "OUT_OF_RANGE",
        `insertAt ${insertAt} is out of range (expected 1..${length + 1}; indices are 1-based).`,
        path,
      ),
    );
  }
  return insertAt - 1;
}

/**
 * Resolve a 1-based pageRef (`1..pages.length` or page ID string) to its page & 0/1-based indices.
 */
export function resolvePageRef(
  doc: FumettoDocument,
  pageRef: FumettoPageRef | undefined,
  activePageIndex0: number,
): { page: ComicPage; index0: number; index1: number } {
  const count = doc.pages.length;
  if (count === 0) {
    throw new AgenticCommandError(
      createIssue("NOT_FOUND", "Document contains no pages.", "pageRef", false),
    );
  }

  if (pageRef === undefined) {
    const safeIdx = Math.max(0, Math.min(count - 1, Math.floor(activePageIndex0)));
    return {
      page: doc.pages[safeIdx],
      index0: safeIdx,
      index1: safeIdx + 1,
    };
  }

  if (typeof pageRef === "number") {
    const idx0 = toZeroBasedIndex(pageRef, count, "pageRef", "pageRef");
    return {
      page: doc.pages[idx0],
      index0: idx0,
      index1: idx0 + 1,
    };
  }

  if (typeof pageRef === "string") {
    const trimmed = pageRef.trim();
    if (!trimmed) {
      throw new AgenticCommandError(
        createIssue("INVALID_PAYLOAD", "pageRef must not be an empty string.", "pageRef"),
      );
    }
    const byId = doc.pages.findIndex((p) => p.id === trimmed);
    if (byId >= 0) {
      return {
        page: doc.pages[byId],
        index0: byId,
        index1: byId + 1,
      };
    }
    if (/^-?\d+$/.test(trimmed)) {
      const numeric = Number(trimmed);
      const idx0 = toZeroBasedIndex(numeric, count, "pageRef", "pageRef");
      return {
        page: doc.pages[idx0],
        index0: idx0,
        index1: idx0 + 1,
      };
    }
    throw new AgenticCommandError(
      createIssue("NOT_FOUND", `Page "${trimmed}" was not found.`, "pageRef"),
    );
  }

  throw new AgenticCommandError(
    createIssue("INVALID_PAYLOAD", "pageRef must be a 1-based page number or page ID.", "pageRef"),
  );
}

/**
 * Resolve all panels on a page in strictly Western/European LTR reading order.
 */
export function resolvePagePanelsLtr(
  page: ComicPage,
  format: PageFormatSpec,
): ResolvedPanelGeometry[] {
  return resolveFrameTree(page.frameTree, {
    pageRect: { x: 0, y: 0, width: format.width, height: format.height },
    margin: page.margin,
    gutter: page.gutter,
    sortReadingOrder: true,
  });
}

/**
 * Resolve a 1-based panelRef (`1..panels.length` in LTR reading order or panel ID string).
 */
export function resolvePanelRef(
  page: ComicPage,
  format: PageFormatSpec,
  panelRef: FumettoPanelRef,
): {
  panel: ComicPanel;
  geometry: ResolvedPanelGeometry;
  index0: number;
  index1: number;
} {
  const geometries = resolvePagePanelsLtr(page, format);
  const count = geometries.length;
  if (count === 0) {
    throw new AgenticCommandError(
      createIssue("NOT_FOUND", `Page "${page.id}" contains no panels.`, "panelRef"),
    );
  }

  const pickAt = (idx0: number) => {
    const geometry = geometries[idx0];
    const panel = page.panels[geometry.panelId];
    if (!panel) {
      throw new AgenticCommandError(
        createIssue(
          "NOT_FOUND",
          `Panel "${geometry.panelId}" referenced by frameTree was not found on page "${page.id}".`,
          "panelRef",
        ),
      );
    }
    return { panel, geometry, index0: idx0, index1: idx0 + 1 };
  };

  if (typeof panelRef === "number") {
    const idx0 = toZeroBasedIndex(panelRef, count, "panelRef", "panelRef");
    return pickAt(idx0);
  }

  if (typeof panelRef === "string") {
    const trimmed = panelRef.trim();
    if (!trimmed) {
      throw new AgenticCommandError(
        createIssue("INVALID_PAYLOAD", "panelRef must not be an empty string.", "panelRef"),
      );
    }
    const byPanelId = geometries.findIndex((g) => g.panelId === trimmed);
    if (byPanelId >= 0) {
      return pickAt(byPanelId);
    }
    const byLeafId = geometries.findIndex((g) => g.leafId === trimmed);
    if (byLeafId >= 0) {
      return pickAt(byLeafId);
    }
    if (/^-?\d+$/.test(trimmed)) {
      const idx0 = toZeroBasedIndex(Number(trimmed), count, "panelRef", "panelRef");
      return pickAt(idx0);
    }
    throw new AgenticCommandError(
      createIssue("NOT_FOUND", `Panel "${trimmed}" was not found on page "${page.id}".`, "panelRef"),
    );
  }

  throw new AgenticCommandError(
    createIssue(
      "INVALID_PAYLOAD",
      "panelRef must be a 1-based LTR panel number or panel ID.",
      "panelRef",
    ),
  );
}

/**
 * Recursively normalizes a value into a JSON-safe plain clone (drops functions, symbols,
 * undefined object properties, and replaces non-finite numbers with `null`).
 */
export function toJsonSafe<T>(value: T): T {
  const seen = new WeakSet<object>();

  const normalize = (input: unknown): unknown => {
    if (input === null || input === undefined) return input;
    const kind = typeof input;
    if (kind === "string" || kind === "boolean") return input;
    if (kind === "number") return Number.isFinite(input) ? input : null;
    if (kind === "bigint") return Number(input);
    if (kind === "function" || kind === "symbol") return undefined;

    if (input instanceof Date) {
      return input.toISOString();
    }

    if (Array.isArray(input)) {
      if (seen.has(input)) return [];
      seen.add(input);
      const out = input.map((item) => {
        const next = normalize(item);
        return next === undefined ? null : next;
      });
      seen.delete(input);
      return out;
    }

    if (kind === "object") {
      const obj = input as Record<string, unknown>;
      if (seen.has(obj)) return {};
      seen.add(obj);
      const out: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(obj)) {
        const next = normalize(entry);
        if (next !== undefined) {
          out[key] = next;
        }
      }
      seen.delete(obj);
      return out;
    }

    return undefined;
  };

  return normalize(value) as T;
}

const PageRefSchema = z.union([z.string().min(1), z.number().finite()]);
const PanelRefSchema = z.union([z.string().min(1), z.number().finite()]);
const BubbleAnchorSchema = z.enum([
  "top-left",
  "top-center",
  "top-right",
  "center",
  "bottom-left",
  "bottom-center",
  "bottom-right",
]);
const EditorToolSchema = z.enum([
  "select",
  "pan",
  "bubble",
  "thought",
  "shout",
  "caption",
  "sfx",
  "blank-fill",
  "knife",
  "ink",
  "sticker",
]);

const ImageTransformPatchSchema = z
  .object({
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    scale: z.number().finite().positive().optional(),
    rotation: z.number().finite().optional(),
  })
  .strict();

const StyleOptionsPatchSchema = z.object({
  coloringMode: z.boolean().optional(),
  wordlessMode: z.boolean().optional(),
  worksheetBlankBubbles: z.boolean().optional(),
  borderStyle: PanelBorderStyleSchema.optional(),
  borderWidth: z.number().finite().nonnegative().optional(),
  borderColor: z.string().min(1).optional(),
  roughSeed: z.number().finite().optional(),
  defaultFontFamily: z.string().min(1).optional(),
  defaultFontSize: z.number().finite().positive().optional(),
});

const BubbleTailPatchSchema = z.object({
  enabled: z.boolean().optional(),
  tipX: z.number().finite().optional(),
  tipY: z.number().finite().optional(),
  bend: z.number().finite().optional(),
  baseWidth: z.number().finite().positive().optional(),
  style: z.enum(["curved", "straight", "thought"]).optional(),
});

const BubbleStylePatchSchema = z.object({
  fontFamily: z.string().min(1).optional(),
  fontSize: z.number().finite().positive().optional(),
  fontWeight: z.number().finite().positive().optional(),
  textAlign: z.enum(["left", "center", "right"]).optional(),
  fill: z.string().optional(),
  stroke: z.string().optional(),
  strokeWidth: z.number().finite().nonnegative().optional(),
  textColor: z.string().optional(),
  rough: z.boolean().optional(),
});

const PanelPatchSchema = z.object({
  imageUrl: z.string().optional(),
  imagePrompt: z.string().optional(),
  imageTransform: ImageTransformPatchSchema.optional(),
  backgroundColor: z.string().optional(),
  caption: z.string().optional(),
  captionPosition: z.enum(["top", "bottom"]).optional(),
  placeholderPrompt: z.string().optional(),
  characterIds: z.array(z.string()).optional(),
  filter: PanelFilterKindSchema.optional(),
  tone: PanelToneKindSchema.optional(),
  toneOpacity: z.number().finite().min(0.05).max(0.8).optional(),
  effect: PanelEffectKindSchema.optional(),
  effectOpacity: z.number().finite().min(0.1).max(0.9).optional(),
  altText: z.string().optional(),
});

const BubblePatchSchema = z.object({
  panelId: z.string().min(1).optional(),
  variant: BubbleVariantSchema.optional(),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  width: z.number().finite().positive().optional(),
  height: z.number().finite().positive().optional(),
  rotation: z.number().finite().optional(),
  text: z.string().optional(),
  speaker: z.string().optional(),
  fontFamily: z.string().min(1).optional(),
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
  zIndex: z.number().finite().optional(),
  locked: z.boolean().optional(),
});

const StickerPatchSchema = z.object({
  panelId: z.string().min(1).optional(),
  kind: z.string().min(1).optional(),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  width: z.number().finite().positive().optional(),
  height: z.number().finite().positive().optional(),
  rotation: z.number().finite().optional(),
  color: z.string().optional(),
  label: z.string().optional(),
  zIndex: z.number().finite().optional(),
});

const ComicOperationSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("meta"),
    title: z.string().optional(),
    description: z.string().optional(),
    subject: z.string().optional(),
    gradeLevel: z.string().optional(),
    locale: FumettoLocaleSchema.optional(),
    format: PageFormatIdSchema.optional(),
    themeId: ComicThemeIdSchema.optional(),
  }),
  z.object({
    op: z.literal("style"),
    patch: StyleOptionsPatchSchema,
  }),
  z.object({
    op: z.literal("character"),
    id: z.string().min(1).optional(),
    name: z.string().min(1),
    aliases: z.array(z.string()).optional(),
    description: z.string(),
    referenceImageUrl: z.string().optional(),
    palette: z.array(z.string()).optional(),
    notes: z.string().optional(),
  }),
  z.object({
    op: z.literal("page"),
    id: z.string().min(1).optional(),
    title: z.string().optional(),
    recipeId: z.string().min(1).optional(),
    backgroundColor: z.string().optional(),
    margin: z.number().finite().nonnegative().optional(),
    gutter: z.number().finite().nonnegative().optional(),
    insertAt: z.number().finite().optional(),
  }),
  z.object({
    op: z.literal("layout"),
    pageRef: PageRefSchema.optional(),
    recipeId: z.string().min(1),
    preservePanels: z.boolean().optional(),
  }),
  z.object({
    op: z.literal("panelImage"),
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema,
    imageUrl: z.string().min(1),
    imagePrompt: z.string().optional(),
    altText: z.string().optional(),
    filter: PanelFilterKindSchema.optional(),
    imageTransform: ImageTransformPatchSchema.optional(),
  }),
  z.object({
    op: z.literal("panelPatch"),
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema,
    patch: PanelPatchSchema,
  }),
  z.object({
    op: z.literal("bubble"),
    id: z.string().min(1).optional(),
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema.optional(),
    variant: BubbleVariantSchema.optional(),
    text: z.string(),
    speaker: z.string().optional(),
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    width: z.number().finite().positive().optional(),
    height: z.number().finite().positive().optional(),
    anchor: BubbleAnchorSchema.optional(),
    tail: BubbleTailPatchSchema.optional(),
    style: BubbleStylePatchSchema.optional(),
  }),
  z.object({
    op: z.literal("bubblePatch"),
    pageRef: PageRefSchema.optional(),
    bubbleId: z.string().min(1),
    patch: BubblePatchSchema,
  }),
  z.object({
    op: z.literal("bubbleDelete"),
    pageRef: PageRefSchema.optional(),
    bubbleId: z.string().min(1),
  }),
  z.object({
    op: z.literal("sticker"),
    id: z.string().min(1).optional(),
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema.optional(),
    kind: z.string().min(1),
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    width: z.number().finite().positive().optional(),
    height: z.number().finite().positive().optional(),
    color: z.string().optional(),
    label: z.string().optional(),
  }),
  z.object({
    op: z.literal("clearPage"),
    pageRef: PageRefSchema.optional(),
    keepImages: z.boolean().optional(),
  }),
]);

const EmptyPayloadSchema = z.union([z.undefined(), z.object({}).passthrough()]);

const COMMAND_PAYLOAD_SCHEMAS: Record<FumettoKnownCommandType, z.ZodTypeAny> = {
  "comic.get": z
    .object({
      pageRef: PageRefSchema.optional(),
      includeAllPages: z.boolean().optional(),
      offset: z.number().finite().int().nonnegative().optional(),
      limit: z.number().finite().int().positive().optional(),
      textLimit: z.number().finite().int().positive().optional(),
    })
    .optional(),
  "comic.apply": z.object({
    operations: z.array(ComicOperationSchema),
    runQa: z.boolean().optional(),
  }),
  "comic.getDocument": EmptyPayloadSchema,
  "comic.setDocument": z.object({
    document: FumettoDocumentSchema,
  }),
  "comic.setMeta": z.object({
    title: z.string().optional(),
    description: z.string().optional(),
    subject: z.string().optional(),
    gradeLevel: z.string().optional(),
    locale: FumettoLocaleSchema.optional(),
  }),
  "comic.setStyle": z.object({
    patch: StyleOptionsPatchSchema,
  }),
  "comic.setTheme": z.object({
    themeId: ComicThemeIdSchema,
  }),
  "comic.setFormat": z.object({
    format: PageFormatIdSchema,
  }),
  "comic.compose": z.object({
    recipeId: z.string().min(1),
    title: z.string().min(1),
    description: z.string().optional(),
    subject: z.string().optional(),
    gradeLevel: z.string().optional(),
    locale: FumettoLocaleSchema.optional(),
    format: PageFormatIdSchema.optional(),
    themeId: ComicThemeIdSchema.optional(),
    layoutId: z.string().min(1).optional(),
    styleOptions: StyleOptionsPatchSchema.optional(),
    characters: z.array(CharacterSheetSchema).optional(),
    panels: z
      .array(
        z.object({
          imageUrl: z.string().optional(),
          imagePrompt: z.string().optional(),
          placeholderPrompt: z.string().optional(),
          altText: z.string().optional(),
          caption: z.string().optional(),
          captionPosition: z.enum(["top", "bottom"]).optional(),
          characterIds: z.array(z.string()).optional(),
          filter: PanelFilterKindSchema.optional(),
          tone: PanelToneKindSchema.optional(),
          toneOpacity: z.number().finite().min(0.05).max(0.8).optional(),
          effect: PanelEffectKindSchema.optional(),
          effectOpacity: z.number().finite().min(0.1).max(0.9).optional(),
          backgroundColor: z.string().optional(),
          bubbles: z
            .array(
              z.object({
                text: z.string(),
                speaker: z.string().optional(),
                variant: BubbleVariantSchema.optional(),
                position: z
                  .enum(["top-left", "top-right", "top-center", "bottom-left", "bottom-right"])
                  .optional(),
                fontSize: z.number().finite().positive().optional(),
                fontFamily: z.string().min(1).optional(),
                fill: z.string().optional(),
                textColor: z.string().optional(),
              }),
            )
            .optional(),
        }),
      )
      .optional(),
    pageTitle: z.string().optional(),
    runQa: z.boolean().optional(),
  }),
  "comic.validate": z
    .object({
      pageRef: PageRefSchema.optional(),
    })
    .optional(),
  "pages.list": EmptyPayloadSchema,
  "pages.get": z.object({
    pageRef: PageRefSchema,
  }),
  "pages.create": z
    .object({
      id: z.string().min(1).optional(),
      title: z.string().optional(),
      recipeId: z.string().min(1).optional(),
      backgroundColor: z.string().optional(),
      margin: z.number().finite().nonnegative().optional(),
      gutter: z.number().finite().nonnegative().optional(),
      insertAt: z.number().finite().optional(),
    })
    .optional(),
  "pages.update": z.object({
    pageRef: PageRefSchema.optional(),
    title: z.string().optional(),
    backgroundColor: z.string().optional(),
    margin: z.number().finite().nonnegative().optional(),
    gutter: z.number().finite().nonnegative().optional(),
  }),
  "pages.delete": z.object({
    pageRef: PageRefSchema,
  }),
  "pages.duplicate": z
    .object({
      pageRef: PageRefSchema.optional(),
      insertAt: z.number().finite().optional(),
    })
    .optional(),
  "pages.reorder": z.object({
    pageRef: PageRefSchema,
    toIndex: z.number().finite(),
  }),
  "pages.applyRecipe": z.object({
    pageRef: PageRefSchema.optional(),
    recipeId: z.string().min(1),
    preservePanels: z.boolean().optional(),
  }),
  "pages.select": z.object({
    pageRef: PageRefSchema,
  }),
  "panels.list": z
    .object({
      pageRef: PageRefSchema.optional(),
    })
    .optional(),
  "panels.get": z.object({
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema,
  }),
  "panels.update": z.object({
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema,
    patch: PanelPatchSchema,
  }),
  "panels.setImage": z.object({
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema,
    imageUrl: z.string().min(1),
    imagePrompt: z.string().optional(),
    altText: z.string().optional(),
    filter: PanelFilterKindSchema.optional(),
    imageTransform: ImageTransformPatchSchema.optional(),
  }),
  "panels.clearImage": z.object({
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema,
  }),
  "panels.setFilter": z.object({
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema,
    filter: PanelFilterKindSchema,
  }),
  "panels.split": z.object({
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema,
    direction: z.enum(["horizontal", "vertical"]),
    ratio: z.number().finite().min(0.1).max(0.9).optional(),
    slant: z.number().finite().min(-0.25).max(0.25).optional(),
  }),
  "panels.merge": z.object({
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema,
  }),
  "panels.setSplitRatio": z.object({
    pageRef: PageRefSchema.optional(),
    splitId: z.string().min(1),
    ratio: z.number().finite().min(0.1).max(0.9),
    slant: z.number().finite().min(-0.25).max(0.25).optional(),
    gutter: z.number().finite().nonnegative().optional(),
  }),
  "panels.setBleed": z.object({
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema,
    bleed: PanelBleedSchema,
  }),
  "panels.select": z
    .object({
      pageRef: PageRefSchema.optional(),
      panelRef: PanelRefSchema.optional(),
    })
    .optional(),
  "bubbles.list": z
    .object({
      pageRef: PageRefSchema.optional(),
      panelRef: PanelRefSchema.optional(),
    })
    .optional(),
  "bubbles.get": z.object({
    pageRef: PageRefSchema.optional(),
    bubbleId: z.string().min(1),
  }),
  "bubbles.create": z.object({
    id: z.string().min(1).optional(),
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema.optional(),
    variant: BubbleVariantSchema.optional(),
    text: z.string(),
    speaker: z.string().optional(),
    anchor: BubbleAnchorSchema.optional(),
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    width: z.number().finite().positive().optional(),
    height: z.number().finite().positive().optional(),
    rotation: z.number().finite().optional(),
    tail: BubbleTailPatchSchema.optional(),
    style: BubbleStylePatchSchema.optional(),
  }),
  "bubbles.update": z.object({
    pageRef: PageRefSchema.optional(),
    bubbleId: z.string().min(1),
    patch: BubblePatchSchema,
  }),
  "bubbles.delete": z.object({
    pageRef: PageRefSchema.optional(),
    bubbleId: z.string().min(1),
  }),
  "bubbles.setText": z.object({
    pageRef: PageRefSchema.optional(),
    bubbleId: z.string().min(1),
    text: z.string(),
    speaker: z.string().optional(),
  }),
  "bubbles.setTail": z.object({
    pageRef: PageRefSchema.optional(),
    bubbleId: z.string().min(1),
    tail: BubbleTailPatchSchema,
  }),
  "bubbles.reorder": z.object({
    pageRef: PageRefSchema.optional(),
    bubbleId: z.string().min(1),
    action: z.union([
      z.enum(["front", "back", "forward", "backward"]),
      z.number().finite(),
    ]),
  }),
  "bubbles.autoPlace": z
    .object({
      pageRef: PageRefSchema.optional(),
      panelRef: PanelRefSchema.optional(),
    })
    .optional(),
  "bubbles.select": z.object({
    bubbleIds: z.array(z.string().min(1)),
  }),
  "characters.list": EmptyPayloadSchema,
  "characters.upsert": z.object({
    id: z.string().min(1).optional(),
    name: z.string().min(1),
    aliases: z.array(z.string()).optional(),
    description: z.string(),
    referenceImageUrl: z.string().optional(),
    palette: z.array(z.string()).optional(),
    notes: z.string().optional(),
  }),
  "characters.delete": z.object({
    characterId: z.string().min(1),
  }),
  "stickers.list": z
    .object({
      pageRef: PageRefSchema.optional(),
    })
    .optional(),
  "stickers.create": z.object({
    id: z.string().min(1).optional(),
    pageRef: PageRefSchema.optional(),
    panelRef: PanelRefSchema.optional(),
    kind: z.string().min(1),
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    width: z.number().finite().positive().optional(),
    height: z.number().finite().positive().optional(),
    rotation: z.number().finite().optional(),
    color: z.string().optional(),
    label: z.string().optional(),
  }),
  "stickers.update": z.object({
    pageRef: PageRefSchema.optional(),
    stickerId: z.string().min(1),
    patch: StickerPatchSchema,
  }),
  "stickers.delete": z.object({
    pageRef: PageRefSchema.optional(),
    stickerId: z.string().min(1),
  }),
  "recipes.catalog": EmptyPayloadSchema,
  "recipes.themes": EmptyPayloadSchema,
  "recipes.formats": EmptyPayloadSchema,
  "history.undo": z
    .object({
      steps: z.number().finite().int().positive().optional(),
    })
    .optional(),
  "history.redo": z
    .object({
      steps: z.number().finite().int().positive().optional(),
    })
    .optional(),
  "history.commit": z
    .object({
      label: z.string().optional(),
    })
    .optional(),
  "history.status": EmptyPayloadSchema,
  "view.setLocale": z.object({
    locale: FumettoLocaleSchema,
  }),
  "view.goToPage": z.object({
    pageRef: PageRefSchema,
  }),
  "view.nextPage": EmptyPayloadSchema,
  "view.previousPage": EmptyPayloadSchema,
  "view.setZoom": z.object({
    scale: z.number().finite().positive(),
  }),
  "view.setTool": z.object({
    tool: EditorToolSchema,
  }),
  "view.setReadOnly": z.object({
    readOnly: z.boolean(),
  }),
  "view.screenshot": z
    .object({
      pageRef: PageRefSchema.optional(),
      mimeType: z.enum(["image/png", "image/webp"]).optional(),
      scale: z.number().finite().positive().max(4).optional(),
    })
    .optional(),
  "playback.open": z
    .object({
      pageRef: PageRefSchema.optional(),
    })
    .optional(),
  "playback.close": EmptyPayloadSchema,
  "playback.play": EmptyPayloadSchema,
  "playback.pause": EmptyPayloadSchema,
  "playback.seek": z
    .object({
      timeMs: z.number().finite().nonnegative().optional(),
      panelRef: PanelRefSchema.optional(),
      beatIndex: z.number().finite().int().nonnegative().optional(),
    })
    .refine(
      (val) =>
        val.timeMs !== undefined ||
        val.panelRef !== undefined ||
        val.beatIndex !== undefined,
      {
        message: "Provide at least one of timeMs, panelRef, or beatIndex.",
      },
    ),
  "playback.setOptions": z.object({
    options: z.object({
      teacherDiscussionMode: z.boolean().optional(),
      spotlightZoom: z.boolean().optional(),
      speed: z.number().finite().positive().max(4).optional(),
      reducedMotion: z.boolean().optional(),
      showPenCursor: z.boolean().optional(),
    }),
  }),
  "playback.status": EmptyPayloadSchema,
  "export.json": z
    .object({
      pretty: z.boolean().optional(),
    })
    .optional(),
  "export.svg": z
    .object({
      pageRef: PageRefSchema.optional(),
      includeBubbles: z.boolean().optional(),
      coloringMode: z.boolean().optional(),
    })
    .optional(),
  "export.png": z
    .object({
      pageRef: PageRefSchema.optional(),
      scale: z.number().finite().positive().max(4).optional(),
      includeBubbles: z.boolean().optional(),
      coloringMode: z.boolean().optional(),
    })
    .optional(),
  "export.pdf": z
    .object({
      coloringMode: z.boolean().optional(),
      includeBubbles: z.boolean().optional(),
    })
    .optional(),
};

export function validateCommandPayload<TType extends FumettoKnownCommandType>(
  type: TType,
  payload: unknown,
): { ok: true; value: unknown } | { ok: false; issues: FumettoCommandIssue[] } {
  const schema = COMMAND_PAYLOAD_SCHEMAS[type];
  if (!schema) {
    return {
      ok: false,
      issues: [createIssue("UNKNOWN_COMMAND", `Unknown command "${String(type)}".`)],
    };
  }

  const parsed = schema.safeParse(payload);
  if (parsed.success) {
    return { ok: true, value: parsed.data };
  }

  const issues: FumettoCommandIssue[] = parsed.error.issues.map((issue) =>
    createIssue(
      "INVALID_PAYLOAD",
      issue.message,
      issue.path.length > 0 ? issue.path.join(".") : undefined,
      true,
    ),
  );
  return { ok: false, issues };
}

export function isValidLocale(value: unknown): value is FumettoLocale {
  return FumettoLocaleSchema.safeParse(value).success;
}

export function isValidPageFormat(value: unknown): value is PageFormatId {
  return PageFormatIdSchema.safeParse(value).success;
}
