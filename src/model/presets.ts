import { nanoid } from "nanoid";
import type {
  FumettoDocument,
  FumettoLocale,
  ComicPage,
  ComicPanel,
  ComicStyleOptions,
  ComicThemeId,
  FrameLeafNode,
  FrameNode,
  FrameSplitNode,
  ImageTransform,
  PageFormatId,
} from "../types/comic";

export type LayoutPresetId =
  | "single-splash"
  | "two-stack"
  | "two-side-by-side"
  | "three-strip"
  | "three-tier-cinematic"
  | "four-grid"
  | "four-hero-top"
  | "four-l-hero"
  | "four-dynamic-slant"
  | "four-editorial-stagger"
  | "four-hero-bottom"
  | "five-intro-beats"
  | "five-stagger-showcase"
  | "five-diagonal-clash"
  | "five-finale-splash"
  | "six-grid"
  | "six-classroom-story"
  | "six-asymmetric-rhythm"
  | "six-hero-showcase"
  | "eight-grid";

export interface LayoutPreset {
  id: LayoutPresetId;
  panelCount: number;
  recommendedFormats: readonly PageFormatId[];
  defaultGutter: number;
  defaultMargin: number;
  build: () => { frameTree: FrameNode; panels: Record<string, ComicPanel> };
}

export interface ComicFontSpec {
  id: string;
  family: string;
  cssFamily: string;
  role: "dialogue" | "expressive" | "sfx" | "caption";
  supportsDiacritics: readonly FumettoLocale[];
}

export interface ComicThemePreset {
  id: ComicThemeId;
  pageBackground: string;
  panelBackground: string;
  borderColor: string;
  borderWidth: number;
  borderStyle: ComicStyleOptions["borderStyle"];
  bubbleFill: string;
  bubbleStroke: string;
  bubbleStrokeWidth: number;
  bubbleTextColor: string;
  captionFill: string;
  captionTextColor: string;
  sfxFill: string;
  sfxStroke: string;
  defaultFontFamily: string;
  defaultFontSize: number;
  accentColor: string;
}

const ALL_LOCALES: readonly FumettoLocale[] = Object.freeze(["en", "cs", "sk", "pl"]);

/**
 * Empirically CS/SK/PL diacritic-verified OFL fonts only.
 * Never add Comic Neue or Fredoka (they drop Czech/Slovak/Polish glyphs).
 */
export const COMIC_FONTS: readonly ComicFontSpec[] = Object.freeze([
  Object.freeze({
    id: "comic-relief",
    family: "Comic Relief",
    cssFamily: '"Comic Relief", sans-serif',
    role: "dialogue",
    supportsDiacritics: ALL_LOCALES,
  }),
  Object.freeze({
    id: "balsamiq-sans",
    family: "Balsamiq Sans",
    cssFamily: '"Balsamiq Sans", sans-serif',
    role: "dialogue",
    supportsDiacritics: ALL_LOCALES,
  }),
  Object.freeze({
    id: "shantell-sans",
    family: "Shantell Sans",
    cssFamily: '"Shantell Sans", cursive, sans-serif',
    role: "expressive",
    supportsDiacritics: ALL_LOCALES,
  }),
  Object.freeze({
    id: "patrick-hand",
    family: "Patrick Hand",
    cssFamily: '"Patrick Hand", cursive, sans-serif',
    role: "expressive",
    supportsDiacritics: ALL_LOCALES,
  }),
  Object.freeze({
    id: "bangers",
    family: "Bangers",
    cssFamily: '"Bangers", sans-serif',
    role: "sfx",
    supportsDiacritics: ALL_LOCALES,
  }),
  Object.freeze({
    id: "nunito",
    family: "Nunito",
    cssFamily: '"Nunito", sans-serif',
    role: "caption",
    supportsDiacritics: ALL_LOCALES,
  }),
]);

export const COMIC_THEMES: Readonly<Record<ComicThemeId, ComicThemePreset>> = Object.freeze({
  "classroom-clean": Object.freeze({
    id: "classroom-clean",
    pageBackground: "#ffffff",
    panelBackground: "#f8fafc",
    borderColor: "#18181b",
    borderWidth: 2.5,
    borderStyle: "clean",
    bubbleFill: "#ffffff",
    bubbleStroke: "#18181b",
    bubbleStrokeWidth: 2,
    bubbleTextColor: "#18181b",
    captionFill: "#fef3c7",
    captionTextColor: "#18181b",
    sfxFill: "#ef4444",
    sfxStroke: "#18181b",
    defaultFontFamily: "Comic Relief",
    defaultFontSize: 16,
    accentColor: "#2563eb",
  }),
  "franco-belgian": Object.freeze({
    id: "franco-belgian",
    pageBackground: "#faf6ee",
    panelBackground: "#fffdf8",
    borderColor: "#1e1b18",
    borderWidth: 2.25,
    borderStyle: "clean",
    bubbleFill: "#fffef9",
    bubbleStroke: "#1e1b18",
    bubbleStrokeWidth: 2,
    bubbleTextColor: "#1e1b18",
    captionFill: "#fde68a",
    captionTextColor: "#1e1b18",
    sfxFill: "#dc2626",
    sfxStroke: "#1e1b18",
    defaultFontFamily: "Balsamiq Sans",
    defaultFontSize: 16,
    accentColor: "#b45309",
  }),
  "warm-notebook": Object.freeze({
    id: "warm-notebook",
    pageBackground: "#fdfbf5",
    panelBackground: "#ffffff",
    borderColor: "#292524",
    borderWidth: 2.25,
    borderStyle: "rough",
    bubbleFill: "#ffffff",
    bubbleStroke: "#292524",
    bubbleStrokeWidth: 2,
    bubbleTextColor: "#1c1917",
    captionFill: "#fed7aa",
    captionTextColor: "#292524",
    sfxFill: "#ea580c",
    sfxStroke: "#292524",
    defaultFontFamily: "Shantell Sans",
    defaultFontSize: 16,
    accentColor: "#0d9488",
  }),
  "dyslexia-contrast": Object.freeze({
    id: "dyslexia-contrast",
    pageBackground: "#fcf8e8",
    panelBackground: "#fffdf4",
    borderColor: "#111827",
    borderWidth: 3,
    borderStyle: "clean",
    bubbleFill: "#fffef7",
    bubbleStroke: "#111827",
    bubbleStrokeWidth: 2.5,
    bubbleTextColor: "#0f172a",
    captionFill: "#dbeafe",
    captionTextColor: "#0f172a",
    sfxFill: "#1d4ed8",
    sfxStroke: "#0f172a",
    defaultFontFamily: "Nunito",
    defaultFontSize: 18,
    accentColor: "#1d4ed8",
  }),
  "coloring-book": Object.freeze({
    id: "coloring-book",
    pageBackground: "#ffffff",
    panelBackground: "#ffffff",
    borderColor: "#000000",
    borderWidth: 3,
    borderStyle: "clean",
    bubbleFill: "#ffffff",
    bubbleStroke: "#000000",
    bubbleStrokeWidth: 2.5,
    bubbleTextColor: "#000000",
    captionFill: "#ffffff",
    captionTextColor: "#000000",
    sfxFill: "#ffffff",
    sfxStroke: "#000000",
    defaultFontFamily: "Comic Relief",
    defaultFontSize: 16,
    accentColor: "#18181b",
  }),
  chalkboard: Object.freeze({
    id: "chalkboard",
    pageBackground: "#1e293b",
    panelBackground: "#0f172a",
    borderColor: "#f8fafc",
    borderWidth: 2.5,
    borderStyle: "rough",
    bubbleFill: "#1e293b",
    bubbleStroke: "#f8fafc",
    bubbleStrokeWidth: 2,
    bubbleTextColor: "#f8fafc",
    captionFill: "#334155",
    captionTextColor: "#fef08a",
    sfxFill: "#facc15",
    sfxStroke: "#0f172a",
    defaultFontFamily: "Patrick Hand",
    defaultFontSize: 17,
    accentColor: "#38bdf8",
  }),
});

export const DEFAULT_IMAGE_TRANSFORM: Readonly<ImageTransform> = Object.freeze({
  x: 0,
  y: 0,
  scale: 1,
  rotation: 0,
});

export function getComicTheme(id: ComicThemeId): ComicThemePreset {
  return COMIC_THEMES[id] ?? COMIC_THEMES["dyslexia-contrast"];
}

export function createDefaultStyleOptions(
  themeId: ComicThemeId = "dyslexia-contrast",
): ComicStyleOptions {
  const theme = getComicTheme(themeId);
  return {
    coloringMode: themeId === "coloring-book",
    wordlessMode: false,
    worksheetBlankBubbles: false,
    borderStyle: theme.borderStyle,
    borderWidth: theme.borderWidth,
    borderColor: theme.borderColor,
    roughSeed: 42,
    defaultFontFamily: theme.defaultFontFamily,
    defaultFontSize: theme.defaultFontSize,
  };
}

export function createBlankPanel(
  id?: string,
  overrides?: Partial<ComicPanel>,
): ComicPanel {
  const panelId = id ?? `panel_${nanoid(8)}`;
  return {
    id: panelId,
    imageTransform: { ...DEFAULT_IMAGE_TRANSFORM },
    ...overrides,
    ...(overrides?.imageTransform
      ? { imageTransform: { ...DEFAULT_IMAGE_TRANSFORM, ...overrides.imageTransform } }
      : {}),
  };
}

interface BuildContext {
  panels: Record<string, ComicPanel>;
  panelCount: number;
  panelIdFactory?: (index: number) => string;
}

function makeLeaf(ctx: BuildContext): FrameLeafNode {
  const index = ctx.panelCount;
  ctx.panelCount += 1;
  const panelId = ctx.panelIdFactory ? ctx.panelIdFactory(index) : `panel_${nanoid(8)}`;
  ctx.panels[panelId] = createBlankPanel(panelId);
  return {
    kind: "leaf",
    id: `leaf_${nanoid(8)}`,
    panelId,
  };
}

function makeSplit(
  direction: "horizontal" | "vertical",
  ratio: number,
  first: FrameNode,
  second: FrameNode,
  options?: { slant?: number; gutter?: number },
): FrameSplitNode {
  return {
    kind: "split",
    id: `split_${nanoid(8)}`,
    direction,
    ratio,
    ...(options?.slant !== undefined ? { slant: options.slant } : {}),
    ...(options?.gutter !== undefined ? { gutter: options.gutter } : {}),
    first,
    second,
  };
}

function makeRowColumns(ctx: BuildContext, columns: number): FrameNode {
  if (columns <= 1) return makeLeaf(ctx);
  if (columns === 2) {
    return makeSplit("vertical", 0.5, makeLeaf(ctx), makeLeaf(ctx));
  }
  const first = makeLeaf(ctx);
  const rest = makeRowColumns(ctx, columns - 1);
  return makeSplit("vertical", 1 / columns, first, rest);
}

function makeGrid(ctx: BuildContext, rows: number, columns: number): FrameNode {
  if (rows <= 1) return makeRowColumns(ctx, columns);
  if (rows === 2) {
    return makeSplit(
      "horizontal",
      0.5,
      makeRowColumns(ctx, columns),
      makeRowColumns(ctx, columns),
    );
  }
  const firstRow = makeRowColumns(ctx, columns);
  const restRows = makeGrid(ctx, rows - 1, columns);
  return makeSplit("horizontal", 1 / rows, firstRow, restRows);
}

type TreeBuilder = (ctx: BuildContext) => FrameNode;

const LAYOUT_BUILDERS: Readonly<Record<LayoutPresetId, TreeBuilder>> = {
  "single-splash": (ctx) => makeLeaf(ctx),
  "two-stack": (ctx) => makeSplit("horizontal", 0.5, makeLeaf(ctx), makeLeaf(ctx)),
  "two-side-by-side": (ctx) => makeSplit("vertical", 0.5, makeLeaf(ctx), makeLeaf(ctx)),
  "three-strip": (ctx) => makeRowColumns(ctx, 3),
  "three-tier-cinematic": (ctx) =>
    makeSplit(
      "horizontal",
      0.3333,
      makeLeaf(ctx),
      makeSplit("horizontal", 0.5, makeLeaf(ctx), makeLeaf(ctx)),
    ),
  "four-grid": (ctx) => makeGrid(ctx, 2, 2),
  "four-hero-top": (ctx) =>
    makeSplit(
      "horizontal",
      0.46,
      makeLeaf(ctx),
      makeSplit(
        "vertical",
        0.3333,
        makeLeaf(ctx),
        makeSplit("vertical", 0.5, makeLeaf(ctx), makeLeaf(ctx)),
      ),
    ),
  "four-l-hero": (ctx) =>
    makeSplit(
      "vertical",
      0.46,
      makeLeaf(ctx),
      makeSplit(
        "horizontal",
        0.3333,
        makeLeaf(ctx),
        makeSplit("horizontal", 0.5, makeLeaf(ctx), makeLeaf(ctx)),
      ),
    ),
  "four-dynamic-slant": (ctx) =>
    makeSplit(
      "horizontal",
      0.48,
      makeSplit("vertical", 0.56, makeLeaf(ctx), makeLeaf(ctx), { slant: -0.09 }),
      makeSplit("vertical", 0.44, makeLeaf(ctx), makeLeaf(ctx), { slant: 0.09 }),
      { slant: 0.05 },
    ),
  "four-editorial-stagger": (ctx) =>
    makeSplit(
      "horizontal",
      0.53,
      makeSplit("vertical", 0.62, makeLeaf(ctx), makeLeaf(ctx)),
      makeSplit("vertical", 0.38, makeLeaf(ctx), makeLeaf(ctx)),
    ),
  "four-hero-bottom": (ctx) =>
    makeSplit(
      "horizontal",
      0.42,
      makeSplit(
        "vertical",
        0.3333,
        makeLeaf(ctx),
        makeSplit("vertical", 0.5, makeLeaf(ctx), makeLeaf(ctx)),
      ),
      makeLeaf(ctx),
    ),
  "five-intro-beats": (ctx) =>
    makeSplit(
      "horizontal",
      0.33,
      makeLeaf(ctx),
      makeSplit(
        "horizontal",
        0.5,
        makeSplit("vertical", 0.58, makeLeaf(ctx), makeLeaf(ctx)),
        makeSplit("vertical", 0.42, makeLeaf(ctx), makeLeaf(ctx)),
      ),
    ),
  "five-stagger-showcase": (ctx) =>
    makeSplit(
      "horizontal",
      0.54,
      makeSplit("vertical", 0.6, makeLeaf(ctx), makeLeaf(ctx)),
      makeSplit(
        "vertical",
        0.3333,
        makeLeaf(ctx),
        makeSplit("vertical", 0.5, makeLeaf(ctx), makeLeaf(ctx)),
      ),
    ),
  "five-diagonal-clash": (ctx) =>
    makeSplit(
      "horizontal",
      0.29,
      makeLeaf(ctx),
      makeSplit(
        "horizontal",
        0.56,
        makeSplit("vertical", 0.5, makeLeaf(ctx), makeLeaf(ctx), { slant: -0.11 }),
        makeSplit("vertical", 0.38, makeLeaf(ctx), makeLeaf(ctx)),
      ),
    ),
  "five-finale-splash": (ctx) =>
    makeSplit(
      "horizontal",
      0.58,
      makeSplit(
        "horizontal",
        0.5,
        makeSplit("vertical", 0.56, makeLeaf(ctx), makeLeaf(ctx)),
        makeSplit("vertical", 0.44, makeLeaf(ctx), makeLeaf(ctx)),
      ),
      makeLeaf(ctx),
    ),
  "six-grid": (ctx) => makeGrid(ctx, 3, 2),
  "six-classroom-story": (ctx) =>
    makeSplit(
      "horizontal",
      0.52,
      makeSplit("vertical", 0.44, makeLeaf(ctx), makeRowColumns(ctx, 2)),
      makeRowColumns(ctx, 3),
    ),
  "six-asymmetric-rhythm": (ctx) =>
    makeSplit(
      "horizontal",
      0.32,
      makeSplit("vertical", 0.62, makeLeaf(ctx), makeLeaf(ctx)),
      makeSplit(
        "horizontal",
        0.5,
        makeSplit("vertical", 0.36, makeLeaf(ctx), makeLeaf(ctx)),
        makeSplit("vertical", 0.5, makeLeaf(ctx), makeLeaf(ctx)),
      ),
    ),
  "six-hero-showcase": (ctx) =>
    makeSplit(
      "horizontal",
      0.35,
      makeLeaf(ctx),
      makeSplit(
        "horizontal",
        0.52,
        makeSplit(
          "vertical",
          0.3333,
          makeLeaf(ctx),
          makeSplit("vertical", 0.5, makeLeaf(ctx), makeLeaf(ctx)),
        ),
        makeSplit("vertical", 0.58, makeLeaf(ctx), makeLeaf(ctx)),
      ),
    ),
  "eight-grid": (ctx) =>
    makeSplit("horizontal", 0.5, makeGrid(ctx, 2, 2), makeGrid(ctx, 2, 2)),
};

function runBuilder(
  id: LayoutPresetId,
  panelIdFactory?: (index: number) => string,
): { frameTree: FrameNode; panels: Record<string, ComicPanel> } {
  const ctx: BuildContext = {
    panels: {},
    panelCount: 0,
    panelIdFactory,
  };
  const frameTree = LAYOUT_BUILDERS[id](ctx);
  return { frameTree, panels: ctx.panels };
}

function freezeFormats(formats: readonly PageFormatId[]): readonly PageFormatId[] {
  return Object.freeze([...formats]);
}

export const LAYOUT_PRESETS: Readonly<Record<LayoutPresetId, LayoutPreset>> = Object.freeze({
  "single-splash": Object.freeze({
    id: "single-splash",
    panelCount: 1,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "a4-landscape",
      "classroom-16x9",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("single-splash"),
  }),
  "two-stack": Object.freeze({
    id: "two-stack",
    panelCount: 2,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "letter-portrait",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("two-stack"),
  }),
  "two-side-by-side": Object.freeze({
    id: "two-side-by-side",
    panelCount: 2,
    recommendedFormats: freezeFormats([
      "a4-landscape",
      "classroom-16x9",
      "classroom-4x3",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("two-side-by-side"),
  }),
  "three-strip": Object.freeze({
    id: "three-strip",
    panelCount: 3,
    recommendedFormats: freezeFormats([
      "a4-landscape",
      "classroom-16x9",
      "classroom-4x3",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("three-strip"),
  }),
  "three-tier-cinematic": Object.freeze({
    id: "three-tier-cinematic",
    panelCount: 3,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "letter-portrait",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("three-tier-cinematic"),
  }),
  "four-grid": Object.freeze({
    id: "four-grid",
    panelCount: 4,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "a4-landscape",
      "letter-portrait",
      "classroom-16x9",
      "classroom-4x3",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("four-grid"),
  }),
  "four-hero-top": Object.freeze({
    id: "four-hero-top",
    panelCount: 4,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "letter-portrait",
      "classroom-16x9",
      "classroom-4x3",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("four-hero-top"),
  }),
  "four-l-hero": Object.freeze({
    id: "four-l-hero",
    panelCount: 4,
    recommendedFormats: freezeFormats([
      "a4-landscape",
      "classroom-16x9",
      "classroom-4x3",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("four-l-hero"),
  }),
  "four-dynamic-slant": Object.freeze({
    id: "four-dynamic-slant",
    panelCount: 4,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "a4-landscape",
      "classroom-16x9",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("four-dynamic-slant"),
  }),
  "four-editorial-stagger": Object.freeze({
    id: "four-editorial-stagger",
    panelCount: 4,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "a4-landscape",
      "classroom-16x9",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("four-editorial-stagger"),
  }),
  "four-hero-bottom": Object.freeze({
    id: "four-hero-bottom",
    panelCount: 4,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "letter-portrait",
      "classroom-16x9",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("four-hero-bottom"),
  }),
  "five-intro-beats": Object.freeze({
    id: "five-intro-beats",
    panelCount: 5,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "letter-portrait",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("five-intro-beats"),
  }),
  "five-stagger-showcase": Object.freeze({
    id: "five-stagger-showcase",
    panelCount: 5,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "a4-landscape",
      "classroom-16x9",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("five-stagger-showcase"),
  }),
  "five-diagonal-clash": Object.freeze({
    id: "five-diagonal-clash",
    panelCount: 5,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "letter-portrait",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("five-diagonal-clash"),
  }),
  "five-finale-splash": Object.freeze({
    id: "five-finale-splash",
    panelCount: 5,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "letter-portrait",
      "square-strip",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("five-finale-splash"),
  }),
  "six-grid": Object.freeze({
    id: "six-grid",
    panelCount: 6,
    recommendedFormats: freezeFormats(["a4-portrait", "letter-portrait"]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("six-grid"),
  }),
  "six-classroom-story": Object.freeze({
    id: "six-classroom-story",
    panelCount: 6,
    recommendedFormats: freezeFormats([
      "classroom-16x9",
      "a4-landscape",
      "a4-portrait",
      "classroom-4x3",
    ]),
    defaultGutter: 14,
    defaultMargin: 28,
    build: () => runBuilder("six-classroom-story"),
  }),
  "six-asymmetric-rhythm": Object.freeze({
    id: "six-asymmetric-rhythm",
    panelCount: 6,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "letter-portrait",
      "square-strip",
    ]),
    defaultGutter: 12,
    defaultMargin: 24,
    build: () => runBuilder("six-asymmetric-rhythm"),
  }),
  "six-hero-showcase": Object.freeze({
    id: "six-hero-showcase",
    panelCount: 6,
    recommendedFormats: freezeFormats([
      "a4-portrait",
      "letter-portrait",
      "square-strip",
    ]),
    defaultGutter: 12,
    defaultMargin: 24,
    build: () => runBuilder("six-hero-showcase"),
  }),
  "eight-grid": Object.freeze({
    id: "eight-grid",
    panelCount: 8,
    recommendedFormats: freezeFormats(["a4-portrait", "letter-portrait"]),
    defaultGutter: 12,
    defaultMargin: 26,
    build: () => runBuilder("eight-grid"),
  }),
});

export const LAYOUT_PRESET_IDS: readonly LayoutPresetId[] = Object.freeze([
  "single-splash",
  "two-stack",
  "two-side-by-side",
  "three-strip",
  "three-tier-cinematic",
  "four-grid",
  "four-hero-top",
  "four-l-hero",
  "four-dynamic-slant",
  "four-editorial-stagger",
  "four-hero-bottom",
  "five-intro-beats",
  "five-stagger-showcase",
  "five-diagonal-clash",
  "five-finale-splash",
  "six-grid",
  "six-classroom-story",
  "six-asymmetric-rhythm",
  "six-hero-showcase",
  "eight-grid",
]);

const LAYOUT_PRESET_ALIASES: Readonly<Record<string, LayoutPresetId>> = {
  "splash-1": "single-splash",
  "compare-2": "two-side-by-side",
  "strip-3": "three-strip",
  "three-stack": "three-tier-cinematic",
  "grid-4": "four-grid",
  "classic-4-hero": "four-hero-top",
  "feature-left-3-right": "four-l-hero",
  "four-feature-left": "four-l-hero",
  "explainer-step-4": "four-grid",
  "six-panel-2x3": "six-grid",
  "six-panel-3x2": "six-classroom-story",
  "six-panel-hero-mid": "six-classroom-story",
  "worksheet-6-fill": "six-grid",
  "eight-panel-2x4": "eight-grid",
  "eight-panel-4x2": "eight-grid",
  "dynamic-slanted-5": "four-dynamic-slant",
  "story-5-classic": "six-classroom-story",
};

function resolveLayoutPresetId(id: string): LayoutPresetId {
  if (id in LAYOUT_PRESETS) {
    return id as LayoutPresetId;
  }
  return LAYOUT_PRESET_ALIASES[id] ?? "four-grid";
}

export function getLayoutPreset(id: LayoutPresetId): LayoutPreset {
  return LAYOUT_PRESETS[resolveLayoutPresetId(id)];
}

export function buildLayoutFrameTree(
  presetId: LayoutPresetId,
  panelIdFactory?: (index: number) => string,
): { frameTree: FrameNode; panels: Record<string, ComicPanel> } {
  const canonicalId = resolveLayoutPresetId(presetId);
  return runBuilder(canonicalId, panelIdFactory);
}

function remapLeavesWithExistingPanels(
  node: FrameNode,
  existingPanels: readonly ComicPanel[],
  cursor: { index: number },
  panels: Record<string, ComicPanel>,
): FrameNode {
  if (node.kind === "leaf") {
    const existing = existingPanels[cursor.index];
    cursor.index += 1;
    if (existing) {
      panels[existing.id] = {
        ...existing,
        imageTransform: { ...DEFAULT_IMAGE_TRANSFORM, ...existing.imageTransform },
        ...(existing.characterIds ? { characterIds: [...existing.characterIds] } : {}),
      };
      return {
        ...node,
        panelId: existing.id,
      };
    }
    const fresh = createBlankPanel(node.panelId);
    panels[fresh.id] = fresh;
    return node;
  }
  return {
    ...node,
    first: remapLeavesWithExistingPanels(node.first, existingPanels, cursor, panels),
    second: remapLeavesWithExistingPanels(node.second, existingPanels, cursor, panels),
  };
}

export function buildLayoutTree(
  layoutId: LayoutPresetId,
  existingPanels?: ComicPanel[],
): { frameTree: FrameNode; panels: Record<string, ComicPanel> } {
  const preset = getLayoutPreset(layoutId);
  const built = preset.build();
  if (!existingPanels || existingPanels.length === 0) {
    return built;
  }
  const panels: Record<string, ComicPanel> = {};
  const frameTree = remapLeavesWithExistingPanels(
    built.frameTree,
    existingPanels,
    { index: 0 },
    panels,
  );
  return { frameTree, panels };
}

export function createBlankPage(options?: {
  id?: string;
  title?: string;
  layoutId?: LayoutPresetId;
  themeId?: ComicThemeId;
  margin?: number;
  gutter?: number;
}): ComicPage {
  const layoutId = resolveLayoutPresetId(options?.layoutId ?? "four-grid");
  const preset = getLayoutPreset(layoutId);
  const theme = getComicTheme(options?.themeId ?? "dyslexia-contrast");
  const { frameTree, panels } = preset.build();

  return {
    id: options?.id ?? `page_${nanoid(8)}`,
    ...(options?.title !== undefined ? { title: options.title } : {}),
    backgroundColor: theme.pageBackground,
    margin: options?.margin ?? preset.defaultMargin,
    gutter: options?.gutter ?? preset.defaultGutter,
    layoutId: preset.id,
    frameTree,
    panels,
    bubbles: [],
    stickers: [],
    inkStrokes: [],
  };
}

export const createEmptyPage = createBlankPage;

const DEFAULT_UNTITLED_TITLES: Readonly<Record<FumettoLocale, string>> = {
  en: "Untitled Comic",
  cs: "Nový komiks",
  sk: "Nový komiks",
  pl: "Nowy komiks",
};

export function createBlankDocument(options?: {
  id?: string;
  title?: string;
  locale?: FumettoLocale;
  format?: PageFormatId;
  themeId?: ComicThemeId;
  layoutId?: LayoutPresetId;
}): FumettoDocument {
  const locale: FumettoLocale = options?.locale ?? "en";
  const format: PageFormatId = options?.format ?? "a4-portrait";
  const themeId: ComicThemeId = options?.themeId ?? "dyslexia-contrast";
  const layoutId: LayoutPresetId = resolveLayoutPresetId(options?.layoutId ?? "four-grid");

  return {
    version: 1,
    id: options?.id ?? `doc_${nanoid(10)}`,
    title: options?.title ?? DEFAULT_UNTITLED_TITLES[locale],
    locale,
    format,
    themeId,
    readingDirection: "ltr",
    styleOptions: createDefaultStyleOptions(themeId),
    characters: [],
    pages: [
      createBlankPage({
        layoutId,
        themeId,
      }),
    ],
  };
}
