import { getComicTheme } from "@/configs/themes";
import type {
  FumettoDocument,
  FumettoLocale,
  BubbleTail,
  BubbleVariant,
  CharacterSheet,
  ComicBubble,
  ComicPage,
  ComicPanel,
  ComicStyleOptions,
  ComicThemeId,
  FrameLeafNode,
  FrameNode,
  FrameSplitNode,
  PageFormatId,
  PageFormatSpec,
  PanelEffectKind,
  PanelFilterKind,
  PanelToneKind,
  Rect2D,
} from "@/types/comic";
import { getPageFormatSpec, resolveFrameTreeBounds } from "./qa";

export interface FumettoLayoutRecipe {
  id: string;
  name: string;
  description: string;
  panelCount: number;
  recommendedFormats: PageFormatId[];
  tags: string[];
  buildFrameTree: (seedPrefix?: string) => { frameTree: FrameNode; panelIds: string[] };
  defaultMargin: number;
  defaultGutter: number;
}

export type ComicRecipeId =
  | "explainer-4"
  | "story-6"
  | "history-a4-8"
  | "wordless-sequence-4"
  | "coloring-story-4"
  | "worksheet-fill-6";

export interface ComicCompositionRecipe {
  id: ComicRecipeId;
  name: string;
  description: string;
  layoutId: string;
  panelCount: number;
  defaultFormat: PageFormatId;
  recommendedFormats: PageFormatId[];
  defaultThemeId: ComicThemeId;
  styleOverrides: Partial<ComicStyleOptions>;
  defaultPanelFilter?: PanelFilterKind;
  autoBlankBubbles?: boolean;
  tags: string[];
}

export interface ComicRecipeBubbleInput {
  text: string;
  speaker?: string;
  variant?: BubbleVariant;
  position?: "top-left" | "top-right" | "top-center" | "bottom-left" | "bottom-right";
  fontSize?: number;
  fontFamily?: string;
  fill?: string;
  textColor?: string;
}

export interface ComicRecipePanelInput {
  imageUrl?: string;
  imagePrompt?: string;
  placeholderPrompt?: string;
  altText?: string;
  caption?: string;
  captionPosition?: "top" | "bottom";
  characterIds?: string[];
  filter?: PanelFilterKind;
  tone?: PanelToneKind;
  toneOpacity?: number;
  effect?: PanelEffectKind;
  effectOpacity?: number;
  backgroundColor?: string;
  bubbles?: ComicRecipeBubbleInput[];
}

export interface ComicRecipeInput {
  recipeId: ComicRecipeId | string;
  title: string;
  description?: string;
  subject?: string;
  gradeLevel?: string;
  locale?: FumettoLocale;
  format?: PageFormatId;
  themeId?: ComicThemeId;
  layoutId?: string;
  styleOptions?: Partial<ComicStyleOptions>;
  characters?: CharacterSheet[];
  panels?: ComicRecipePanelInput[];
  pageTitle?: string;
  seedPrefix?: string;
}

function makeLeaf(prefix: string, index: number): { node: FrameLeafNode; panelId: string } {
  const panelId = `${prefix}-p${index}`;
  return {
    panelId,
    node: {
      kind: "leaf",
      id: `${prefix}-leaf-${index}`,
      panelId,
    },
  };
}

function makeSplit(
  id: string,
  direction: "horizontal" | "vertical",
  ratio: number,
  first: FrameNode,
  second: FrameNode,
  slant?: number,
  gutter?: number,
): FrameSplitNode {
  const clampedSlant =
    slant !== undefined && Number.isFinite(slant)
      ? Math.max(-0.25, Math.min(0.25, slant))
      : 0;
  return {
    kind: "split",
    id,
    direction,
    ratio,
    ...(clampedSlant !== 0 ? { slant: clampedSlant } : {}),
    ...(gutter !== undefined ? { gutter } : {}),
    first,
    second,
  };
}

function buildRow(prefix: string, startIndex: number, count: number, rowId: string): {
  node: FrameNode;
  panelIds: string[];
} {
  if (count <= 1) {
    const leaf = makeLeaf(prefix, startIndex);
    return { node: leaf.node, panelIds: [leaf.panelId] };
  }
  const leaves = Array.from({ length: count }, (_, idx) => makeLeaf(prefix, startIndex + idx));
  let acc: FrameNode = leaves[leaves.length - 1].node;
  for (let i = leaves.length - 2; i >= 0; i--) {
    const remaining = leaves.length - i;
    const ratio = Number((1 / remaining).toFixed(4));
    acc = makeSplit(`${prefix}-${rowId}-v${i + 1}`, "vertical", ratio, leaves[i].node, acc);
  }
  return {
    node: acc,
    panelIds: leaves.map((l) => l.panelId),
  };
}

function buildGrid(prefix: string, rows: number, cols: number): {
  frameTree: FrameNode;
  panelIds: string[];
} {
  const builtRows: Array<{ node: FrameNode; panelIds: string[] }> = [];
  let cursor = 1;
  for (let r = 0; r < rows; r++) {
    const row = buildRow(prefix, cursor, cols, `r${r + 1}`);
    builtRows.push(row);
    cursor += cols;
  }
  let acc: FrameNode = builtRows[builtRows.length - 1].node;
  for (let r = builtRows.length - 2; r >= 0; r--) {
    const remaining = builtRows.length - r;
    const ratio = Number((1 / remaining).toFixed(4));
    acc = makeSplit(`${prefix}-h${r + 1}`, "horizontal", ratio, builtRows[r].node, acc);
  }
  return {
    frameTree: acc,
    panelIds: builtRows.flatMap((r) => r.panelIds),
  };
}

function buildColumn(prefix: string, startIndex: number, count: number, colId: string): {
  node: FrameNode;
  panelIds: string[];
} {
  if (count <= 1) {
    const leaf = makeLeaf(prefix, startIndex);
    return { node: leaf.node, panelIds: [leaf.panelId] };
  }
  const leaves = Array.from({ length: count }, (_, idx) => makeLeaf(prefix, startIndex + idx));
  let acc: FrameNode = leaves[leaves.length - 1].node;
  for (let i = leaves.length - 2; i >= 0; i--) {
    const remaining = leaves.length - i;
    const ratio = Number((1 / remaining).toFixed(4));
    acc = makeSplit(`${prefix}-${colId}-h${i + 1}`, "horizontal", ratio, leaves[i].node, acc);
  }
  return {
    node: acc,
    panelIds: leaves.map((l) => l.panelId),
  };
}

/**
 * 10 Western/European LTR educational page layout recipes.
 */
export const FUMETTO_LAYOUT_RECIPES: readonly FumettoLayoutRecipe[] = [
  {
    id: "strip-3-horizontal",
    name: "3-Panel Horizontal Strip",
    description: "Classic 3-beat Western comic strip (setup, development, punchline) across one row.",
    panelCount: 3,
    recommendedFormats: ["a4-landscape", "classroom-16x9"],
    tags: ["strip", "short", "3-panel", "dialogue", "warm-up"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "strip3") => {
      const row = buildRow(seedPrefix, 1, 3, "row");
      return { frameTree: row.node, panelIds: row.panelIds };
    },
  },
  {
    id: "grid-2x2",
    name: "4-Panel 2x2 Grid",
    description: "Balanced 4-panel educational explainer grid ideal for cause-and-effect or concept breakdowns.",
    panelCount: 4,
    recommendedFormats: ["a4-portrait", "a4-landscape", "square-strip", "classroom-4x3"],
    tags: ["grid", "4-panel", "explainer", "starter", "coloring"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "grid2x2") => buildGrid(seedPrefix, 2, 2),
  },
  {
    id: "grid-2x3",
    name: "6-Panel 2x3 Page",
    description: "Standard 6-panel A4 portrait classroom story layout (3 rows x 2 columns, LTR).",
    panelCount: 6,
    recommendedFormats: ["a4-portrait", "letter-portrait"],
    tags: ["grid", "6-panel", "story", "a4-default", "worksheet"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "grid2x3") => buildGrid(seedPrefix, 3, 2),
  },
  {
    id: "grid-2x4",
    name: "8-Panel 2x4 Chronicle",
    description: "Dense 8-panel A4 portrait timeline layout for history, biographies, and step-by-step procedures.",
    panelCount: 8,
    recommendedFormats: ["a4-portrait", "letter-portrait"],
    tags: ["grid", "8-panel", "history", "timeline", "a4"],
    defaultMargin: 24,
    defaultGutter: 12,
    buildFrameTree: (seedPrefix = "grid2x4") => buildGrid(seedPrefix, 4, 2),
  },
  {
    id: "splash-top-3-bottom",
    name: "Top Splash + 3 Beats",
    description: "Wide establishing splash panel on top followed by 3 equal reaction or detail panels below.",
    panelCount: 4,
    recommendedFormats: ["a4-landscape", "classroom-16x9", "a4-portrait"],
    tags: ["splash", "4-panel", "establishing", "story"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "splash3") => {
      const top = makeLeaf(seedPrefix, 1);
      const bottom = buildRow(seedPrefix, 2, 3, "bottom");
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.52, top.node, bottom.node),
        panelIds: [top.panelId, ...bottom.panelIds],
      };
    },
  },
  {
    id: "wide-intro-4-beats",
    name: "Wide Intro + 4-Beat Grid",
    description: "Full-width setting banner at the top followed by a 2x2 four-beat narrative grid underneath.",
    panelCount: 5,
    recommendedFormats: ["a4-portrait", "letter-portrait"],
    tags: ["5-panel", "intro", "narrative", "science", "history"],
    defaultMargin: 26,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "intro4") => {
      const intro = makeLeaf(seedPrefix, 1);
      const row1 = buildRow(seedPrefix, 2, 2, "mid");
      const row2 = buildRow(seedPrefix, 4, 2, "bot");
      const grid = makeSplit(`${seedPrefix}-lower`, "horizontal", 0.5, row1.node, row2.node);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.32, intro.node, grid),
        panelIds: [intro.panelId, ...row1.panelIds, ...row2.panelIds],
      };
    },
  },
  {
    id: "feature-left-3-right",
    name: "Tall Feature Left + 3 Right",
    description: "Hero diagram or character panel on the left paired with 3 sequential stacked beats on the right.",
    panelCount: 4,
    recommendedFormats: ["a4-landscape", "classroom-16x9", "classroom-4x3"],
    tags: ["4-panel", "feature", "diagram", "projection"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "feat3") => {
      const left = makeLeaf(seedPrefix, 1);
      const right = buildColumn(seedPrefix, 2, 3, "right");
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "vertical", 0.46, left.node, right.node),
        panelIds: [left.panelId, ...right.panelIds],
      };
    },
  },
  {
    id: "cinematic-16x9-4",
    name: "Classroom 16:9 4-Panel",
    description: "Widescreen 2x2 board projection layout tuned for classroom displays and playback mode.",
    panelCount: 4,
    recommendedFormats: ["classroom-16x9", "a4-landscape"],
    tags: ["4-panel", "widescreen", "projection", "classroom"],
    defaultMargin: 24,
    defaultGutter: 16,
    buildFrameTree: (seedPrefix = "cine4") => buildGrid(seedPrefix, 2, 2),
  },
  {
    id: "worksheet-4-draw",
    name: "Student 4-Box Drawing Worksheet",
    description: "4 spacious drawing and writing frames with extra print margins and gutters for student handwork.",
    panelCount: 4,
    recommendedFormats: ["a4-portrait", "letter-portrait", "a4-landscape"],
    tags: ["4-panel", "worksheet", "drawing", "printable"],
    defaultMargin: 36,
    defaultGutter: 20,
    buildFrameTree: (seedPrefix = "ws4") => buildGrid(seedPrefix, 2, 2),
  },
  {
    id: "two-stack",
    name: "2-Panel Vertical Stack",
    description: "Two spacious full-width panels stacked vertically for before/after comparisons or 2-beat dialogues.",
    panelCount: 2,
    recommendedFormats: ["a4-portrait", "letter-portrait", "square-strip"],
    tags: ["2-panel", "stack", "before-after", "comparison"],
    defaultMargin: 28,
    defaultGutter: 16,
    buildFrameTree: (seedPrefix = "stack2") => {
      const col = buildColumn(seedPrefix, 1, 2, "col");
      return { frameTree: col.node, panelIds: col.panelIds };
    },
  },
  {
    id: "two-side-by-side",
    name: "2-Panel Side by Side",
    description: "Two balanced panels placed side-by-side left to right for comparisons, cause-and-effect, or dialogues.",
    panelCount: 2,
    recommendedFormats: ["a4-landscape", "classroom-16x9", "classroom-4x3", "square-strip"],
    tags: ["2-panel", "side-by-side", "comparison", "dialogue"],
    defaultMargin: 28,
    defaultGutter: 16,
    buildFrameTree: (seedPrefix = "side2") => {
      const row = buildRow(seedPrefix, 1, 2, "row");
      return { frameTree: row.node, panelIds: row.panelIds };
    },
  },
  {
    id: "coloring-single-splash",
    name: "Full-Page Coloring Splash",
    description: "Single large full-page illustration frame for early readers (ages 5-8) and coloring sheets.",
    panelCount: 1,
    recommendedFormats: ["a4-portrait", "a4-landscape", "letter-portrait"],
    tags: ["1-panel", "coloring", "early-readers", "splash"],
    defaultMargin: 32,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "color1") => {
      const leaf = makeLeaf(seedPrefix, 1);
      return { frameTree: leaf.node, panelIds: [leaf.panelId] };
    },
  },
  // 12 Graphic-Novel BSP Layouts (aligned symmetrically with src/model/presets.ts)
  {
    id: "four-hero-top",
    name: "Hero Top + 3 Beats",
    description: "Establishing top hero banner (46%) over three equal vertical reaction beats below.",
    panelCount: 4,
    recommendedFormats: ["a4-portrait", "letter-portrait", "classroom-16x9", "classroom-4x3"],
    tags: ["4-panel", "graphic-novel", "hero", "establishing"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "heroTop4") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const l4 = makeLeaf(seedPrefix, 4);
      const bottomRight = makeSplit(`${seedPrefix}-v2`, "vertical", 0.5, l3.node, l4.node);
      const bottom = makeSplit(`${seedPrefix}-v1`, "vertical", 0.3333, l2.node, bottomRight);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.46, l1.node, bottom),
        panelIds: [l1.panelId, l2.panelId, l3.panelId, l4.panelId],
      };
    },
  },
  {
    id: "four-l-hero",
    name: "Tall L-Hero Left + 3 Stacked",
    description: "Tall left hero showcase (46% width) paired with three stacked beats on the right.",
    panelCount: 4,
    recommendedFormats: ["a4-landscape", "classroom-16x9", "classroom-4x3", "square-strip"],
    tags: ["4-panel", "graphic-novel", "hero", "l-layout"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "lHero4") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const l4 = makeLeaf(seedPrefix, 4);
      const rightLower = makeSplit(`${seedPrefix}-h2`, "horizontal", 0.5, l3.node, l4.node);
      const right = makeSplit(`${seedPrefix}-h1`, "horizontal", 0.3333, l2.node, rightLower);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "vertical", 0.46, l1.node, right),
        panelIds: [l1.panelId, l2.panelId, l3.panelId, l4.panelId],
      };
    },
  },
  {
    id: "four-dynamic-slant",
    name: "Dynamic Slant (4)",
    description: "Action-driven 4-panel graphic-novel page with real slanted diagonal gutters.",
    panelCount: 4,
    recommendedFormats: ["a4-portrait", "a4-landscape", "classroom-16x9", "square-strip"],
    tags: ["4-panel", "graphic-novel", "slant", "action", "dynamic"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "slant4") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const l4 = makeLeaf(seedPrefix, 4);
      const top = makeSplit(`${seedPrefix}-top`, "vertical", 0.56, l1.node, l2.node, -0.09);
      const bottom = makeSplit(`${seedPrefix}-bot`, "vertical", 0.44, l3.node, l4.node, 0.09);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.48, top, bottom, 0.05),
        panelIds: [l1.panelId, l2.panelId, l3.panelId, l4.panelId],
      };
    },
  },
  {
    id: "four-editorial-stagger",
    name: "Editorial Stagger (4)",
    description: "Asymmetric 62/38 and 38/62 staggered 4-panel graphic-novel dialogue rhythm.",
    panelCount: 4,
    recommendedFormats: ["a4-portrait", "a4-landscape", "classroom-16x9", "square-strip"],
    tags: ["4-panel", "graphic-novel", "editorial", "stagger"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "stagger4") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const l4 = makeLeaf(seedPrefix, 4);
      const top = makeSplit(`${seedPrefix}-top`, "vertical", 0.62, l1.node, l2.node);
      const bottom = makeSplit(`${seedPrefix}-bot`, "vertical", 0.38, l3.node, l4.node);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.53, top, bottom),
        panelIds: [l1.panelId, l2.panelId, l3.panelId, l4.panelId],
      };
    },
  },
  {
    id: "four-hero-bottom",
    name: "3 Setup Beats + Hero Bottom",
    description: "Three equal setup panels across the top leading into a wide bottom payoff splash.",
    panelCount: 4,
    recommendedFormats: ["a4-portrait", "letter-portrait", "classroom-16x9", "square-strip"],
    tags: ["4-panel", "graphic-novel", "hero", "payoff"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "heroBot4") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const l4 = makeLeaf(seedPrefix, 4);
      const topRight = makeSplit(`${seedPrefix}-v2`, "vertical", 0.5, l2.node, l3.node);
      const top = makeSplit(`${seedPrefix}-v1`, "vertical", 0.3333, l1.node, topRight);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.42, top, l4.node),
        panelIds: [l1.panelId, l2.panelId, l3.panelId, l4.panelId],
      };
    },
  },
  {
    id: "three-tier-cinematic",
    name: "3-Tier Cinematic Widescreen",
    description: "Three stacked panoramic tiers ideal for dramatic pacing, transitions, and landscapes.",
    panelCount: 3,
    recommendedFormats: ["a4-portrait", "letter-portrait", "square-strip"],
    tags: ["3-panel", "graphic-novel", "cinematic", "tiers"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "tier3") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const lower = makeSplit(`${seedPrefix}-h2`, "horizontal", 0.5, l2.node, l3.node);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.3333, l1.node, lower),
        panelIds: [l1.panelId, l2.panelId, l3.panelId],
      };
    },
  },
  {
    id: "five-intro-beats",
    name: "Wide Intro + 4 Staggered Beats (5)",
    description: "Panoramic opening banner above two alternating asymmetric rows (58/42 and 42/58).",
    panelCount: 5,
    recommendedFormats: ["a4-portrait", "letter-portrait", "square-strip"],
    tags: ["5-panel", "graphic-novel", "intro", "stagger"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "intro5") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const l4 = makeLeaf(seedPrefix, 4);
      const l5 = makeLeaf(seedPrefix, 5);
      const mid = makeSplit(`${seedPrefix}-mid`, "vertical", 0.58, l2.node, l3.node);
      const bot = makeSplit(`${seedPrefix}-bot`, "vertical", 0.42, l4.node, l5.node);
      const lower = makeSplit(`${seedPrefix}-lower`, "horizontal", 0.5, mid, bot);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.33, l1.node, lower),
        panelIds: [l1.panelId, l2.panelId, l3.panelId, l4.panelId, l5.panelId],
      };
    },
  },
  {
    id: "five-stagger-showcase",
    name: "Stagger Showcase (5)",
    description: "Generous asymmetric 2-panel top row (60/40) paired with a 3-panel bottom beat strip.",
    panelCount: 5,
    recommendedFormats: ["a4-portrait", "a4-landscape", "classroom-16x9", "square-strip"],
    tags: ["5-panel", "graphic-novel", "showcase", "stagger"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "show5") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const l4 = makeLeaf(seedPrefix, 4);
      const l5 = makeLeaf(seedPrefix, 5);
      const top = makeSplit(`${seedPrefix}-top`, "vertical", 0.6, l1.node, l2.node);
      const botRight = makeSplit(`${seedPrefix}-bot2`, "vertical", 0.5, l4.node, l5.node);
      const bot = makeSplit(`${seedPrefix}-bot1`, "vertical", 0.3333, l3.node, botRight);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.54, top, bot),
        panelIds: [l1.panelId, l2.panelId, l3.panelId, l4.panelId, l5.panelId],
      };
    },
  },
  {
    id: "five-diagonal-clash",
    name: "Diagonal Clash (5)",
    description: "Establishing top bar, slanted diagonal mid-row showdown, and 38/62 aftermath bottom row.",
    panelCount: 5,
    recommendedFormats: ["a4-portrait", "letter-portrait", "square-strip"],
    tags: ["5-panel", "graphic-novel", "slant", "action", "clash"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "clash5") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const l4 = makeLeaf(seedPrefix, 4);
      const l5 = makeLeaf(seedPrefix, 5);
      const mid = makeSplit(`${seedPrefix}-mid`, "vertical", 0.5, l2.node, l3.node, -0.11);
      const bot = makeSplit(`${seedPrefix}-bot`, "vertical", 0.38, l4.node, l5.node);
      const lower = makeSplit(`${seedPrefix}-lower`, "horizontal", 0.56, mid, bot);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.29, l1.node, lower),
        panelIds: [l1.panelId, l2.panelId, l3.panelId, l4.panelId, l5.panelId],
      };
    },
  },
  {
    id: "five-finale-splash",
    name: "4 Setup Beats + Finale Splash (5)",
    description: "Four staggered buildup panels (56/44 and 44/56) culminating in a dramatic full-width finale.",
    panelCount: 5,
    recommendedFormats: ["a4-portrait", "letter-portrait", "square-strip"],
    tags: ["5-panel", "graphic-novel", "finale", "splash"],
    defaultMargin: 28,
    defaultGutter: 14,
    buildFrameTree: (seedPrefix = "finale5") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const l4 = makeLeaf(seedPrefix, 4);
      const l5 = makeLeaf(seedPrefix, 5);
      const row1 = makeSplit(`${seedPrefix}-r1`, "vertical", 0.56, l1.node, l2.node);
      const row2 = makeSplit(`${seedPrefix}-r2`, "vertical", 0.44, l3.node, l4.node);
      const upper = makeSplit(`${seedPrefix}-upper`, "horizontal", 0.5, row1, row2);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.58, upper, l5.node),
        panelIds: [l1.panelId, l2.panelId, l3.panelId, l4.panelId, l5.panelId],
      };
    },
  },
  {
    id: "six-asymmetric-rhythm",
    name: "Asymmetric Rhythm (6)",
    description: "Three-tier European album rhythm (62/38, 36/64, 50/50) with tight 24/12 spacing.",
    panelCount: 6,
    recommendedFormats: ["a4-portrait", "letter-portrait", "square-strip"],
    tags: ["6-panel", "graphic-novel", "asymmetric", "rhythm"],
    defaultMargin: 24,
    defaultGutter: 12,
    buildFrameTree: (seedPrefix = "rhythm6") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const l4 = makeLeaf(seedPrefix, 4);
      const l5 = makeLeaf(seedPrefix, 5);
      const l6 = makeLeaf(seedPrefix, 6);
      const row1 = makeSplit(`${seedPrefix}-r1`, "vertical", 0.62, l1.node, l2.node);
      const row2 = makeSplit(`${seedPrefix}-r2`, "vertical", 0.36, l3.node, l4.node);
      const row3 = makeSplit(`${seedPrefix}-r3`, "vertical", 0.5, l5.node, l6.node);
      const lower = makeSplit(`${seedPrefix}-lower`, "horizontal", 0.5, row2, row3);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.32, row1, lower),
        panelIds: [l1.panelId, l2.panelId, l3.panelId, l4.panelId, l5.panelId, l6.panelId],
      };
    },
  },
  {
    id: "six-hero-showcase",
    name: "Hero Top + 3 Mid + 2 Bottom (6)",
    description: "Wide opening hero panel, rapid 3-beat middle strip, and 58/42 closing pair.",
    panelCount: 6,
    recommendedFormats: ["a4-portrait", "letter-portrait", "square-strip"],
    tags: ["6-panel", "graphic-novel", "hero", "showcase"],
    defaultMargin: 24,
    defaultGutter: 12,
    buildFrameTree: (seedPrefix = "heroShow6") => {
      const l1 = makeLeaf(seedPrefix, 1);
      const l2 = makeLeaf(seedPrefix, 2);
      const l3 = makeLeaf(seedPrefix, 3);
      const l4 = makeLeaf(seedPrefix, 4);
      const l5 = makeLeaf(seedPrefix, 5);
      const l6 = makeLeaf(seedPrefix, 6);
      const midRight = makeSplit(`${seedPrefix}-m2`, "vertical", 0.5, l3.node, l4.node);
      const mid = makeSplit(`${seedPrefix}-m1`, "vertical", 0.3333, l2.node, midRight);
      const bot = makeSplit(`${seedPrefix}-bot`, "vertical", 0.58, l5.node, l6.node);
      const lower = makeSplit(`${seedPrefix}-lower`, "horizontal", 0.52, mid, bot);
      return {
        frameTree: makeSplit(`${seedPrefix}-root`, "horizontal", 0.35, l1.node, lower),
        panelIds: [l1.panelId, l2.panelId, l3.panelId, l4.panelId, l5.panelId, l6.panelId],
      };
    },
  },
];

const LAYOUT_RECIPE_ALIASES: Readonly<Record<string, string>> = {
  "single-splash": "coloring-single-splash",
  "three-strip": "strip-3-horizontal",
  "four-grid": "grid-2x2",
  "six-grid": "grid-2x3",
  "six-classroom-story": "grid-2x3",
  "eight-grid": "grid-2x4",
};

export function getLayoutRecipe(id: string): FumettoLayoutRecipe | undefined {
  const direct = FUMETTO_LAYOUT_RECIPES.find((recipe) => recipe.id === id);
  if (direct) return direct;
  const alias = LAYOUT_RECIPE_ALIASES[id];
  return alias ? FUMETTO_LAYOUT_RECIPES.find((recipe) => recipe.id === alias) : undefined;
}

export function listLayoutRecipes(): Array<Omit<FumettoLayoutRecipe, "buildFrameTree">> {
  return FUMETTO_LAYOUT_RECIPES.map(({ buildFrameTree: _omit, ...meta }) => meta);
}

/**
 * 6 high-level educational comic composition recipes covering all 4 teacher workflows.
 */
export const COMIC_RECIPES: readonly ComicCompositionRecipe[] = [
  {
    id: "explainer-4",
    name: "4-Panel Concept Explainer",
    description:
      "Concise 4-panel illustrated concept explainer with clean borders, captions, and non-overlapping dialogue.",
    layoutId: "grid-2x2",
    panelCount: 4,
    defaultFormat: "a4-portrait",
    recommendedFormats: ["a4-portrait", "classroom-16x9", "a4-landscape"],
    defaultThemeId: "dyslexia-contrast",
    styleOverrides: {
      coloringMode: false,
      wordlessMode: false,
      worksheetBlankBubbles: false,
      borderStyle: "clean",
      defaultFontFamily: "Nunito",
      defaultFontSize: 15,
    },
    tags: ["explainer", "illustrated", "4-panel", "science", "civics"],
  },
  {
    id: "story-6",
    name: "6-Panel Illustrated Story",
    description:
      "Classic Franco-Belgian 6-panel A4 portrait narrative for literature, language classes, and social stories.",
    layoutId: "grid-2x3",
    panelCount: 6,
    defaultFormat: "a4-portrait",
    recommendedFormats: ["a4-portrait", "letter-portrait"],
    defaultThemeId: "dyslexia-contrast",
    styleOverrides: {
      coloringMode: false,
      wordlessMode: false,
      worksheetBlankBubbles: false,
      borderStyle: "clean",
      defaultFontFamily: "Nunito",
      defaultFontSize: 15,
    },
    tags: ["story", "illustrated", "6-panel", "literature", "languages"],
  },
  {
    id: "history-a4-8",
    name: "8-Panel A4 History Chronicle",
    description:
      "Detailed 8-panel A4 portrait timeline comic with top date/event captions and crisp dialogue beats.",
    layoutId: "grid-2x4",
    panelCount: 8,
    defaultFormat: "a4-portrait",
    recommendedFormats: ["a4-portrait", "letter-portrait"],
    defaultThemeId: "dyslexia-contrast",
    styleOverrides: {
      coloringMode: false,
      wordlessMode: false,
      worksheetBlankBubbles: false,
      borderStyle: "clean",
      defaultFontFamily: "Nunito",
      defaultFontSize: 14,
    },
    tags: ["history", "chronicle", "8-panel", "timeline", "a4"],
  },
  {
    id: "wordless-sequence-4",
    name: "4-Panel Wordless Sequence",
    description:
      "Silent 4-panel visual storytelling strip for speaking practice, first-aid steps, and retelling activities.",
    layoutId: "grid-2x2",
    panelCount: 4,
    defaultFormat: "a4-landscape",
    recommendedFormats: ["a4-landscape", "a4-portrait", "classroom-16x9"],
    defaultThemeId: "dyslexia-contrast",
    styleOverrides: {
      coloringMode: false,
      wordlessMode: true,
      worksheetBlankBubbles: false,
      borderStyle: "clean",
      defaultFontFamily: "Nunito",
      defaultFontSize: 15,
    },
    tags: ["wordless", "silent", "4-panel", "speaking", "retelling"],
  },
  {
    id: "coloring-story-4",
    name: "4-Panel Coloring-Page Comic",
    description:
      "Printable black-and-white line-art comic (komiks k vybarvení) for early readers and primary classrooms.",
    layoutId: "grid-2x2",
    panelCount: 4,
    defaultFormat: "a4-portrait",
    recommendedFormats: ["a4-portrait", "letter-portrait"],
    defaultThemeId: "coloring-book",
    styleOverrides: {
      coloringMode: true,
      wordlessMode: false,
      worksheetBlankBubbles: false,
      borderStyle: "clean",
      borderWidth: 2.5,
      borderColor: "#18181b",
      defaultFontFamily: "Comic Relief",
      defaultFontSize: 16,
    },
    defaultPanelFilter: "coloring",
    tags: ["coloring", "printable", "4-panel", "early-readers"],
  },
  {
    id: "worksheet-fill-6",
    name: "6-Panel Fill-in-the-Blanks Worksheet",
    description:
      "Student worksheet with 6 panels and spacious blank speech bubbles ready for handwritten dialogue.",
    layoutId: "grid-2x3",
    panelCount: 6,
    defaultFormat: "a4-portrait",
    recommendedFormats: ["a4-portrait", "letter-portrait"],
    defaultThemeId: "dyslexia-contrast",
    styleOverrides: {
      coloringMode: false,
      wordlessMode: false,
      worksheetBlankBubbles: true,
      borderStyle: "clean",
      defaultFontFamily: "Nunito",
      defaultFontSize: 15,
    },
    autoBlankBubbles: true,
    tags: ["worksheet", "blank-fill", "6-panel", "printable", "languages"],
  },
];

export function getComicRecipe(id: string): ComicCompositionRecipe | undefined {
  return COMIC_RECIPES.find((recipe) => recipe.id === id);
}

export function listComicRecipes(): readonly ComicCompositionRecipe[] {
  return COMIC_RECIPES;
}

function defaultStyleOptions(
  themeId: ComicThemeId,
  overrides?: Partial<ComicStyleOptions>,
): ComicStyleOptions {
  const theme = getComicTheme(themeId);
  return {
    coloringMode: Boolean(theme.forceColoringMode),
    wordlessMode: false,
    worksheetBlankBubbles: false,
    borderStyle: theme.borderStyle,
    borderWidth: theme.borderWidth,
    borderColor: theme.borderColor,
    roughSeed: 42,
    defaultFontFamily: theme.defaultFontFamily,
    defaultFontSize: theme.defaultFontSize,
    ...overrides,
  };
}

function estimateBubbleBox(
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
      width: Math.min(safeMaxW, Math.max(128, Math.round(safeMaxW * 0.85))),
      height: Math.min(safeMaxH, 68),
    };
  }

  const trimmed = text.trim();
  const avgCharW = fontSize * 0.56;
  const lineH = fontSize * 1.28;
  const padX = 24;
  const padY = 20;

  // Target 1-3 balanced lines within safeMaxW
  const singleLineWidth = trimmed.length * avgCharW + padX;
  const targetWidth = Math.min(safeMaxW, Math.max(Math.min(116, safeMaxW), Math.ceil(singleLineWidth)));
  const innerW = Math.max(40, targetWidth - padX);
  const charsPerLine = Math.max(6, Math.floor(innerW / avgCharW));

  const words = trimmed.split(/\s+/);
  let lines = 1;
  let lineLen = 0;
  for (const w of words) {
    if (lineLen === 0) {
      lineLen = w.length;
    } else if (lineLen + 1 + w.length <= charsPerLine) {
      lineLen += 1 + w.length;
    } else {
      lines++;
      lineLen = w.length;
    }
  }

  const desiredHeight = Math.ceil(lines * lineH + padY);
  return {
    width: Math.round(targetWidth),
    height: Math.round(Math.max(44, Math.min(safeMaxH, desiredHeight))),
  };
}

function buildInwardTail(
  variant: BubbleVariant,
  position: "top-left" | "top-right" | "top-center" | "bottom-left" | "bottom-right",
  bubbleRect: Rect2D,
  panelBounds: Rect2D,
): BubbleTail | undefined {
  if (
    variant === "caption" ||
    variant === "narration" ||
    variant === "sfx" ||
    variant === "ribbon" ||
    variant === "sticky-note" ||
    variant === "focus-lines"
  ) {
    return undefined;
  }

  const clampX = (v: number): number =>
    Math.round(Math.max(panelBounds.x + 12, Math.min(panelBounds.x + panelBounds.width - 12, v)));
  const clampY = (v: number): number =>
    Math.round(Math.max(panelBounds.y + 12, Math.min(panelBounds.y + panelBounds.height - 12, v)));

  const tailDrop = Math.min(42, Math.max(22, panelBounds.height * 0.16));
  let tipX: number;
  let tipY: number;
  let bend: number;

  switch (position) {
    case "top-left":
      tipX = clampX(Math.max(bubbleRect.x + bubbleRect.width * 0.55, panelBounds.x + panelBounds.width * 0.34));
      tipY = clampY(Math.min(panelBounds.y + panelBounds.height * 0.68, bubbleRect.y + bubbleRect.height + tailDrop));
      bend = 14;
      break;
    case "top-right":
      tipX = clampX(Math.min(bubbleRect.x + bubbleRect.width * 0.45, panelBounds.x + panelBounds.width * 0.66));
      tipY = clampY(Math.min(panelBounds.y + panelBounds.height * 0.68, bubbleRect.y + bubbleRect.height + tailDrop));
      bend = -14;
      break;
    case "top-center":
      tipX = clampX(panelBounds.x + panelBounds.width * 0.5);
      tipY = clampY(Math.min(panelBounds.y + panelBounds.height * 0.66, bubbleRect.y + bubbleRect.height + tailDrop));
      bend = 0;
      break;
    case "bottom-left":
      tipX = clampX(Math.max(bubbleRect.x + bubbleRect.width * 0.55, panelBounds.x + panelBounds.width * 0.34));
      tipY = clampY(Math.max(panelBounds.y + panelBounds.height * 0.34, bubbleRect.y - tailDrop));
      bend = -12;
      break;
    case "bottom-right":
      tipX = clampX(Math.min(bubbleRect.x + bubbleRect.width * 0.45, panelBounds.x + panelBounds.width * 0.66));
      tipY = clampY(Math.max(panelBounds.y + panelBounds.height * 0.34, bubbleRect.y - tailDrop));
      bend = 12;
      break;
  }

  return {
    enabled: true,
    tipX,
    tipY,
    bend,
    baseWidth: 18,
    style: variant === "thought" ? "thought" : "curved",
  };
}

/**
 * Places non-overlapping speech bubbles inside a panel's top-left/top-right (and bottom) safe zones
 * with speaker tails pointing inward toward the panel interior.
 */
export function placePanelBubbles(
  panelId: string,
  panelBounds: Rect2D,
  bubbleInputs: readonly ComicRecipeBubbleInput[],
  styleOptions: ComicStyleOptions,
  captionPosition?: "top" | "bottom",
  idPrefix = "b",
  zIndexStart = 1,
): ComicBubble[] {
  if (bubbleInputs.length === 0) return [];

  const padX = Math.max(8, Math.round(panelBounds.width * 0.032));
  const padY = Math.max(8, Math.round(panelBounds.height * 0.032));
  const topReserve = captionPosition === "top" ? 32 : 0;
  const bottomReserve = captionPosition === "bottom" ? 32 : 0;

  const safeX = panelBounds.x + padX;
  const safeY = panelBounds.y + padY + topReserve;
  const safeW = Math.max(96, panelBounds.width - padX * 2);
  const safeH = Math.max(64, panelBounds.height - padY * 2 - topReserve - bottomReserve);

  const defaultOrder: Array<
    "top-left" | "top-right" | "bottom-left" | "bottom-right" | "top-center"
  > = ["top-left", "top-right", "bottom-left", "bottom-right"];

  const multiTop = bubbleInputs.length >= 2;
  const columnGap = 10;
  const maxBubbleW = multiTop
    ? Math.max(96, Math.floor((safeW - columnGap) / 2))
    : Math.max(110, Math.floor(safeW * 0.72));
  // Keep total bubble area well below 48% overcrowding ceiling
  const maxBubbleH = Math.max(
    46,
    Math.min(Math.floor(safeH * (bubbleInputs.length <= 2 ? 0.4 : 0.34)), 126),
  );

  const placed: ComicBubble[] = [];

  for (let i = 0; i < bubbleInputs.length; i++) {
    const input = bubbleInputs[i];
    const variant: BubbleVariant =
      input.variant ?? (styleOptions.worksheetBlankBubbles ? "blank-fill" : "speech");
    const fontSize = Math.max(13, input.fontSize ?? styleOptions.defaultFontSize ?? 15);
    const fontFamily = input.fontFamily ?? styleOptions.defaultFontFamily ?? "Comic Relief";
    const position = input.position ?? defaultOrder[i % defaultOrder.length];

    const { width, height } = estimateBubbleBox(
      input.text,
      variant,
      fontSize,
      maxBubbleW,
      maxBubbleH,
    );

    let x = safeX;
    let y = safeY;
    const rightStagger = Math.min(10, Math.max(0, safeH - height - 12));

    switch (position) {
      case "top-left":
        x = safeX;
        y = safeY;
        break;
      case "top-right":
        x = safeX + safeW - width;
        y = safeY + (multiTop ? rightStagger : 0);
        break;
      case "top-center":
        x = safeX + Math.round((safeW - width) / 2);
        y = safeY;
        break;
      case "bottom-left":
        x = safeX;
        y = safeY + Math.max(0, safeH - height);
        break;
      case "bottom-right":
        x = safeX + safeW - width;
        y = safeY + Math.max(0, safeH - height);
        break;
    }

    // Clamp strictly inside panel safe rect
    x = Math.round(Math.max(safeX, Math.min(safeX + safeW - width, x)));
    y = Math.round(Math.max(safeY, Math.min(safeY + safeH - height, y)));

    // Nudge vertically if overlapping an already-placed bubble in the same panel
    for (const prev of placed) {
      const overlapsX = x < prev.x + prev.width + 4 && x + width + 4 > prev.x;
      const overlapsY = y < prev.y + prev.height + 4 && y + height + 4 > prev.y;
      if (overlapsX && overlapsY) {
        const below = prev.y + prev.height + 6;
        if (below + height <= safeY + safeH) {
          y = Math.round(below);
        } else {
          const above = prev.y - height - 6;
          if (above >= safeY) {
            y = Math.round(above);
          }
        }
      }
    }

    const tail = buildInwardTail(
      variant,
      position,
      { x, y, width, height },
      panelBounds,
    );

    placed.push({
      id: `${idPrefix}-${panelId}-b${i + 1}`,
      panelId,
      variant,
      x,
      y,
      width,
      height,
      text: variant === "blank-fill" && styleOptions.worksheetBlankBubbles ? "" : input.text,
      ...(input.speaker ? { speaker: input.speaker } : {}),
      fontFamily,
      fontSize,
      textAlign: "center",
      fill:
        input.fill ??
        (variant === "caption" || variant === "narration" ? "#fef9c3" : "#ffffff"),
      stroke: "#18181b",
      strokeWidth: 2,
      textColor: input.textColor ?? "#18181b",
      ...(tail ? { tail } : {}),
      rough: styleOptions.borderStyle === "rough",
      seed: styleOptions.roughSeed + i * 7,
      zIndex: zIndexStart + i,
    });
  }

  return placed;
}

export interface BuildPageFromRecipeOptions {
  pageId?: string;
  pageTitle?: string;
  layoutId: string;
  format: PageFormatId | PageFormatSpec;
  themeId: ComicThemeId;
  styleOptions: ComicStyleOptions;
  panels?: ComicRecipePanelInput[];
  defaultPanelFilter?: PanelFilterKind;
  autoBlankBubbles?: boolean;
  seedPrefix?: string;
}

/**
 * Builds a single ComicPage from a layout recipe and optional per-panel content.
 */
export function buildPageFromRecipe(options: BuildPageFromRecipeOptions): ComicPage {
  const layout = getLayoutRecipe(options.layoutId) ?? FUMETTO_LAYOUT_RECIPES[1];
  const prefix = options.seedPrefix ?? options.pageId ?? "page1";
  const { frameTree, panelIds } = layout.buildFrameTree(prefix);
  const formatSpec = getPageFormatSpec(options.format);
  const geometries = resolveFrameTreeBounds(
    frameTree,
    formatSpec,
    layout.defaultMargin,
    layout.defaultGutter,
  );

  const panels: Record<string, ComicPanel> = {};
  const bubbles: ComicBubble[] = [];
  let zCursor = 1;

  for (let i = 0; i < geometries.length; i++) {
    const geo = geometries[i];
    const panelId = geo.panelId;
    const panelInput = options.panels?.[i];
    const captionPosition = panelInput?.caption
      ? panelInput.captionPosition ?? "top"
      : undefined;

    const filter: PanelFilterKind =
      panelInput?.filter ??
      options.defaultPanelFilter ??
      (options.styleOptions.coloringMode ? "coloring" : "none");

    panels[panelId] = {
      id: panelId,
      ...(panelInput?.imageUrl ? { imageUrl: panelInput.imageUrl } : {}),
      ...(panelInput?.imagePrompt ? { imagePrompt: panelInput.imagePrompt } : {}),
      imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
      ...(panelInput?.backgroundColor ? { backgroundColor: panelInput.backgroundColor } : {}),
      ...(panelInput?.caption ? { caption: panelInput.caption, captionPosition } : {}),
      placeholderPrompt:
        panelInput?.placeholderPrompt ??
        panelInput?.imagePrompt ??
        `Panel ${i + 1} illustration`,
      ...(panelInput?.characterIds ? { characterIds: [...panelInput.characterIds] } : {}),
      filter,
      ...(panelInput?.tone ? { tone: panelInput.tone } : {}),
      ...(panelInput?.toneOpacity !== undefined
        ? { toneOpacity: Math.min(0.8, Math.max(0.05, panelInput.toneOpacity)) }
        : {}),
      ...(panelInput?.effect ? { effect: panelInput.effect } : {}),
      ...(panelInput?.effectOpacity !== undefined
        ? { effectOpacity: Math.min(0.9, Math.max(0.1, panelInput.effectOpacity)) }
        : {}),
      ...(panelInput?.altText ? { altText: panelInput.altText } : {}),
    };

    const rawBubbles: ComicRecipeBubbleInput[] =
      panelInput?.bubbles && panelInput.bubbles.length > 0
        ? panelInput.bubbles
        : options.autoBlankBubbles && !options.styleOptions.wordlessMode
          ? [{ text: "", variant: "blank-fill", position: "top-left" }]
          : [];

    if (rawBubbles.length > 0) {
      const placed = placePanelBubbles(
        panelId,
        geo.bounds,
        rawBubbles,
        options.styleOptions,
        captionPosition,
        prefix,
        zCursor,
      );
      bubbles.push(...placed);
      zCursor += placed.length;
    }
  }

  // Ensure any panelId from frameTree exists in panels map even if empty
  for (const panelId of panelIds) {
    if (!panels[panelId]) {
      panels[panelId] = {
        id: panelId,
        imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
        filter: options.styleOptions.coloringMode ? "coloring" : "none",
      };
    }
  }

  return {
    id: options.pageId ?? `${prefix}`,
    ...(options.pageTitle ? { title: options.pageTitle } : {}),
    backgroundColor: getComicTheme(options.themeId).pageBg,
    margin: layout.defaultMargin,
    gutter: layout.defaultGutter,
    layoutId: layout.id,
    frameTree,
    panels,
    bubbles,
    stickers: [],
    inkStrokes: [],
  };
}

/**
 * Composes a complete, QA-clean educational FumettoDocument from a high-level teacher recipe.
 * Accepts either a ComicRecipeId (`explainer-4`, `story-6`, `history-a4-8`, `wordless-sequence-4`,
 * `coloring-story-4`, `worksheet-fill-6`) or a FumettoLayoutRecipe id (`grid-2x3`, etc.).
 */
export function buildComicFromRecipe(input: ComicRecipeInput): FumettoDocument {
  const comicRecipe = getComicRecipe(input.recipeId);
  const directLayout = !comicRecipe ? getLayoutRecipe(input.recipeId) : undefined;

  const layoutId =
    input.layoutId ?? comicRecipe?.layoutId ?? directLayout?.id ?? "grid-2x2";
  const format: PageFormatId =
    input.format ??
    comicRecipe?.defaultFormat ??
    directLayout?.recommendedFormats[0] ??
    "a4-portrait";
  const themeId: ComicThemeId =
    input.themeId ?? comicRecipe?.defaultThemeId ?? "dyslexia-contrast";
  const theme = getComicTheme(themeId);
  const hasExplicitDifferentTheme = Boolean(
    input.themeId && comicRecipe && input.themeId !== comicRecipe.defaultThemeId,
  );
  const recipeStyleOverrides: Partial<ComicStyleOptions> | undefined = comicRecipe
    ? hasExplicitDifferentTheme
      ? {
          ...(comicRecipe.styleOverrides.coloringMode !== undefined
            ? { coloringMode: comicRecipe.styleOverrides.coloringMode }
            : {}),
          ...(comicRecipe.styleOverrides.wordlessMode !== undefined
            ? { wordlessMode: comicRecipe.styleOverrides.wordlessMode }
            : {}),
          ...(comicRecipe.styleOverrides.worksheetBlankBubbles !== undefined
            ? { worksheetBlankBubbles: comicRecipe.styleOverrides.worksheetBlankBubbles }
            : {}),
        }
      : comicRecipe.styleOverrides
    : undefined;
  const styleOptions = defaultStyleOptions(themeId, {
    ...recipeStyleOverrides,
    ...(theme.forceColoringMode && input.styleOptions?.coloringMode === undefined
      ? { coloringMode: true }
      : {}),
    ...input.styleOptions,
  });

  const seed = input.seedPrefix ?? "comic";
  const page = buildPageFromRecipe({
    pageId: `${seed}-page-1`,
    pageTitle: input.pageTitle,
    layoutId,
    format,
    themeId,
    styleOptions,
    panels: input.panels,
    defaultPanelFilter: comicRecipe?.defaultPanelFilter,
    autoBlankBubbles: comicRecipe?.autoBlankBubbles ?? styleOptions.worksheetBlankBubbles,
    seedPrefix: `${seed}-p1`,
  });

  return {
    version: 1,
    id: `${seed}-doc`,
    title: input.title,
    ...(input.description ? { description: input.description } : {}),
    ...(input.subject ? { subject: input.subject } : {}),
    ...(input.gradeLevel ? { gradeLevel: input.gradeLevel } : {}),
    locale: input.locale ?? "cs",
    format,
    themeId,
    readingDirection: "ltr",
    styleOptions,
    characters: input.characters ? [...input.characters] : [],
    pages: [page],
    meta: {
      recipeId: comicRecipe?.id ?? layoutId,
    },
  };
}
