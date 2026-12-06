export type FumettoLocale = "en" | "cs" | "sk" | "pl";

export type PageFormatId =
  | "a4-portrait"
  | "a4-landscape"
  | "letter-portrait"
  | "classroom-16x9"
  | "classroom-4x3"
  | "square-strip";

export interface PageFormatSpec {
  id: PageFormatId;
  width: number;
  height: number;
  printWidthMm: number;
  printHeightMm: number;
  aspectRatio: number;
}

export type PanelBorderStyle = "clean" | "rough" | "none";

export type PanelFilterKind = "none" | "coloring" | "sepia" | "grayscale";

export type PanelToneKind =
  | "none"
  | "dots-light"
  | "dots-dense"
  | "hatch-diag"
  | "hatch-cross"
  | "gradient-dots";

export type PanelEffectKind =
  | "none"
  | "speed-lines"
  | "motion-h"
  | "sparkle"
  | "vignette";

export type InkBrushKind = "g-pen" | "marker" | "highlighter" | "crayon";

export type InkBrushMode = InkBrushKind | "eraser";

export type BubbleVariant =
  | "speech"
  | "thought"
  | "shout"
  | "whisper"
  | "caption"
  | "narration"
  | "sfx"
  | "blank-fill"
  | "round-rect"
  | "radio"
  | "wavy"
  | "burst"
  | "double-border"
  | "ribbon"
  | "sticky-note"
  | "focus-lines";

export type BubbleTailStyle = "curved" | "straight" | "thought";

export interface BubbleTail {
  enabled: boolean;
  /** Tip X in page coordinates */
  tipX: number;
  /** Tip Y in page coordinates */
  tipY: number;
  /** Curvature offset in pixels (-120..120) */
  bend: number;
  /** Base width at bubble rim in pixels */
  baseWidth?: number;
  style?: BubbleTailStyle;
}

export interface ComicBubble {
  id: string;
  panelId?: string;
  variant: BubbleVariant;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  text: string;
  speaker?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  textAlign?: "left" | "center" | "right";
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  textColor?: string;
  tail?: BubbleTail;
  rough?: boolean;
  seed?: number;
  zIndex: number;
  locked?: boolean;
}

export interface ImageTransform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

export type PanelMediaStatus = "pending" | "loading" | "error";

export interface PanelMediaState {
  status: PanelMediaStatus;
  label?: string;
  hint?: string;
}

export interface ComicPanel {
  id: string;
  imageUrl?: string;
  imagePrompt?: string;
  imageTransform: ImageTransform;
  backgroundColor?: string;
  caption?: string;
  captionPosition?: "top" | "bottom";
  placeholderPrompt?: string;
  characterIds?: string[];
  filter?: PanelFilterKind;
  altText?: string;
  tone?: PanelToneKind;
  toneOpacity?: number;
  effect?: PanelEffectKind;
  effectOpacity?: number;
  mediaState?: PanelMediaState;
}

export interface PanelBleed {
  top?: boolean;
  right?: boolean;
  bottom?: boolean;
  left?: boolean;
}

export interface FrameLeafNode {
  kind: "leaf";
  id: string;
  panelId: string;
  bleed?: PanelBleed;
}

export interface FrameSplitNode {
  kind: "split";
  id: string;
  direction: "horizontal" | "vertical";
  /** Split position in (0.1..0.9) */
  ratio: number;
  /** Optional slant delta in (-0.25..0.25) across orthogonal axis */
  slant?: number;
  /** Optional per-split gutter override in page pixels */
  gutter?: number;
  first: FrameNode;
  second: FrameNode;
}

export type FrameNode = FrameLeafNode | FrameSplitNode;

export interface Point2D {
  x: number;
  y: number;
}

export interface Rect2D {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ResolvedPanelGeometry {
  panelId: string;
  leafId: string;
  polygon: Point2D[];
  bounds: Rect2D;
  readingOrder: number;
}

export interface ComicSticker {
  id: string;
  panelId?: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  color?: string;
  label?: string;
  zIndex: number;
}

export interface InkStroke {
  id: string;
  panelId?: string;
  points: Array<[number, number, number?]>;
  color: string;
  size: number;
  opacity?: number;
  brush?: InkBrushKind;
}

export interface ComicPage {
  id: string;
  title?: string;
  backgroundColor: string;
  margin: number;
  gutter: number;
  layoutId?: string;
  frameTree: FrameNode;
  panels: Record<string, ComicPanel>;
  bubbles: ComicBubble[];
  stickers: ComicSticker[];
  inkStrokes: InkStroke[];
}

export interface CharacterSheet {
  id: string;
  name: string;
  aliases?: string[];
  description: string;
  referenceImageUrl?: string;
  palette?: string[];
  notes?: string;
}

export type ComicThemeId =
  | "classroom-clean"
  | "franco-belgian"
  | "warm-notebook"
  | "dyslexia-contrast"
  | "coloring-book"
  | "chalkboard";

export type ColoringStyle = "coloring" | "comic-halftone";

export interface ComicStyleOptions {
  coloringMode: boolean;
  coloringStyle?: ColoringStyle;
  wordlessMode: boolean;
  worksheetBlankBubbles: boolean;
  borderStyle: PanelBorderStyle;
  borderWidth: number;
  borderColor: string;
  roughSeed: number;
  defaultFontFamily: string;
  defaultFontSize: number;
}

export interface FumettoDocument {
  version: 1;
  id: string;
  title: string;
  description?: string;
  subject?: string;
  gradeLevel?: string;
  locale: FumettoLocale;
  format: PageFormatId;
  themeId: ComicThemeId;
  readingDirection: "ltr";
  styleOptions: ComicStyleOptions;
  characters: CharacterSheet[];
  pages: ComicPage[];
  meta?: Record<string, unknown>;
}

export type EditorTool =
  | "select"
  | "pan"
  | "bubble"
  | "thought"
  | "shout"
  | "caption"
  | "sfx"
  | "blank-fill"
  | "knife"
  | "ink"
  | "sticker";
