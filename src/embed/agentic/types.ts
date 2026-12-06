import type {
  FumettoDocument,
  FumettoLocale,
  BubbleTail,
  BubbleVariant,
  CharacterSheet,
  ComicBubble,
  ComicPanel,
  ComicSticker,
  ComicStyleOptions,
  ComicThemeId,
  EditorTool,
  ImageTransform,
  PageFormatId,
  PageFormatSpec,
  PanelBleed,
  PanelBorderStyle,
  PanelEffectKind,
  PanelFilterKind,
  PanelToneKind,
  Rect2D,
} from "@/types/comic";
import type {
  FumettoAiPageInsertAnchor,
  FumettoAiPageInsertCancelDetail,
} from "@/configs/aiPageInsert";
import type { PlaybackOptions } from "@/types/playback";
import type {
  FumettoAgenticDocs,
  FumettoCommandDescription,
  FumettoDesignGuide,
  FumettoDomainSummary,
} from "./manifestDocs";
import type { QaIssue, QaReport } from "./qa";
import type {
  FumettoLayoutRecipe,
  ComicCompositionRecipe,
  ComicRecipeId,
  ComicRecipePanelInput,
} from "./recipes";

/**
 * 1-based page reference (`1..pages.length`; `0` is invalid) or page ID string.
 */
export type FumettoPageRef = string | number;

/**
 * 1-based panel reference (`1..panels.length` in strictly LTR reading order; `0` is invalid)
 * or panel ID string.
 */
export type FumettoPanelRef = string | number;

export type FumettoBubbleAnchor =
  | "top-left"
  | "top-center"
  | "top-right"
  | "center"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export type FumettoCommandSource = "agent" | "host" | "ui";

export type FumettoCommandErrorCode =
  | "INVALID_PAYLOAD"
  | "NOT_FOUND"
  | "OUT_OF_RANGE"
  | "READ_ONLY"
  | "UNKNOWN_COMMAND"
  | "QA_ERROR"
  | "DESTROYED"
  | "BATCH_ROLLED_BACK"
  | "BATCH_SKIPPED"
  | "INTERNAL_ERROR"
  | (string & {});

export interface FumettoCommandMeta {
  commit?: boolean;
  dryRun?: boolean;
  source?: FumettoCommandSource;
  label?: string;
  coalesceKey?: string;
}

export interface FumettoCommandIssue {
  code: FumettoCommandErrorCode;
  message: string;
  path?: string;
  recoverable?: boolean;
}

export interface FumettoBatchOptions {
  atomic?: boolean;
  commit?: boolean;
  dryRun?: boolean;
  source?: FumettoCommandSource;
  label?: string;
}

export type FumettoBridgeEventType =
  | "documentChanged"
  | "selectionChanged"
  | "commandApplied"
  | "commandFailed"
  | "playbackChanged"
  | "aiPageInsertRequested"
  | "aiPageInsertCancelled"
  | "destroyed";

export interface FumettoBridgeState {
  title: string;
  format: PageFormatId;
  themeId: ComicThemeId;
  locale: FumettoLocale;
  /** 1-based active page index (`1..pageCount`). */
  pageIndex: number;
  pageCount: number;
  currentPageId?: string;
  selectedPanelId?: string;
  selectedBubbleIds: string[];
  selectedStickerIds: string[];
  activeTool: EditorTool;
  zoom: number;
  readOnly: boolean;
  styleOptions: ComicStyleOptions;
  canUndo: boolean;
  canRedo: boolean;
  documentVersion: number;
}

export interface FumettoComicReadOptions {
  pageRef?: FumettoPageRef;
  includeAllPages?: boolean;
  offset?: number;
  limit?: number;
  textLimit?: number;
}

export interface FumettoCompactCharacter {
  id: string;
  name: string;
  aliases?: string[];
  description: string;
  hasReferenceImage: boolean;
  palette?: string[];
}

export interface FumettoCompactPageHeader {
  /** 1-based page index (`1..pageCount`). */
  index: number;
  id: string;
  title?: string;
  layoutId?: string;
  panelCount: number;
  bubbleCount: number;
  stickerCount: number;
}

export interface FumettoCompactPanel {
  /** 1-based panel index in strictly LTR reading order. */
  index: number;
  id: string;
  bounds: Rect2D;
  hasImage: boolean;
  imageKind?: "url" | "data";
  imageUrl?: string;
  caption?: string;
  captionPosition?: "top" | "bottom";
  placeholderPrompt?: string;
  characterIds?: string[];
  filter?: PanelFilterKind;
  tone?: PanelToneKind;
  toneOpacity?: number;
  effect?: PanelEffectKind;
  effectOpacity?: number;
  altText?: string;
}

export interface FumettoCompactBubble {
  id: string;
  panelId?: string;
  /** 1-based panel index in LTR reading order when anchored to a panel. */
  panelIndex?: number;
  variant: BubbleVariant;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  speaker?: string;
  tailEnabled: boolean;
  zIndex: number;
}

export interface FumettoCompactSticker {
  id: string;
  panelId?: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
}

export interface FumettoCompactPage {
  /** 1-based page index (`1..pageCount`). */
  index: number;
  id: string;
  title?: string;
  layoutId?: string;
  backgroundColor: string;
  margin: number;
  gutter: number;
  panels: FumettoCompactPanel[];
  bubbles: FumettoCompactBubble[];
  stickers: FumettoCompactSticker[];
  qaIssues?: QaIssue[];
}

export interface FumettoComicSummary {
  id: string;
  title: string;
  locale: FumettoLocale;
  format: PageFormatId;
  width: number;
  height: number;
  themeId: ComicThemeId;
  styleOptions: ComicStyleOptions;
  documentVersion: number;
  pageCount: number;
  /** 1-based active page index (`1..pageCount`). */
  activePageIndex: number;
  activePageId?: string;
  characters: FumettoCompactCharacter[];
  pages: FumettoCompactPageHeader[];
  activePage?: FumettoCompactPage;
  allPages?: FumettoCompactPage[];
}

export type FumettoBubbleStylePatch = Partial<
  Pick<
    ComicBubble,
    | "fontFamily"
    | "fontSize"
    | "fontWeight"
    | "textAlign"
    | "fill"
    | "stroke"
    | "strokeWidth"
    | "textColor"
    | "rough"
  >
>;

export type FumettoComicOperation =
  | {
      op: "meta";
      title?: string;
      description?: string;
      subject?: string;
      gradeLevel?: string;
      locale?: FumettoLocale;
      format?: PageFormatId;
      themeId?: ComicThemeId;
    }
  | { op: "style"; patch: Partial<ComicStyleOptions> }
  | {
      op: "character";
      id?: string;
      name: string;
      aliases?: string[];
      description: string;
      referenceImageUrl?: string;
      palette?: string[];
      notes?: string;
    }
  | {
      op: "page";
      id?: string;
      title?: string;
      recipeId?: string;
      backgroundColor?: string;
      margin?: number;
      gutter?: number;
      insertAt?: number;
    }
  | { op: "layout"; pageRef?: FumettoPageRef; recipeId: string; preservePanels?: boolean }
  | {
      op: "panelImage";
      pageRef?: FumettoPageRef;
      panelRef: FumettoPanelRef;
      imageUrl: string;
      imagePrompt?: string;
      altText?: string;
      filter?: PanelFilterKind;
      imageTransform?: Partial<ImageTransform>;
    }
  | {
      op: "panelPatch";
      pageRef?: FumettoPageRef;
      panelRef: FumettoPanelRef;
      patch: Partial<Omit<ComicPanel, "id">>;
    }
  | {
      op: "bubble";
      id?: string;
      pageRef?: FumettoPageRef;
      panelRef?: FumettoPanelRef;
      variant?: BubbleVariant;
      text: string;
      speaker?: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      anchor?: FumettoBubbleAnchor;
      tail?: Partial<BubbleTail>;
      style?: FumettoBubbleStylePatch;
    }
  | {
      op: "bubblePatch";
      pageRef?: FumettoPageRef;
      bubbleId: string;
      patch: Partial<Omit<ComicBubble, "id">>;
    }
  | { op: "bubbleDelete"; pageRef?: FumettoPageRef; bubbleId: string }
  | {
      op: "sticker";
      id?: string;
      pageRef?: FumettoPageRef;
      panelRef?: FumettoPanelRef;
      kind: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      color?: string;
      label?: string;
    }
  | { op: "clearPage"; pageRef?: FumettoPageRef; keepImages?: boolean };

export type FumettoCanvasOperation = FumettoComicOperation;

export interface FumettoComicApplyPayload {
  operations: FumettoComicOperation[];
  runQa?: boolean;
}

export interface FumettoComicApplyResult {
  applied: number;
  changedPageIds: string[];
  createdIds: Record<string, string>;
  qa?: QaReport;
}

export interface FumettoComicSetDocumentPayload {
  document: FumettoDocument;
}

export interface FumettoComicSetMetaPayload {
  title?: string;
  description?: string;
  subject?: string;
  gradeLevel?: string;
  locale?: FumettoLocale;
}

export interface FumettoComicSetStylePayload {
  patch: Partial<ComicStyleOptions>;
}

export interface FumettoComicSetThemePayload {
  themeId: ComicThemeId;
}

export interface FumettoComicSetFormatPayload {
  format: PageFormatId;
}

export interface FumettoComicComposePayload {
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
  runQa?: boolean;
}

export interface FumettoComicComposeResult {
  pageId: string;
  panelIds: string[];
  bubbleIds: string[];
  qa: QaReport;
}

export interface FumettoComicValidatePayload {
  pageRef?: FumettoPageRef;
}

export interface FumettoPageRefPayload {
  pageRef: FumettoPageRef;
}

export interface FumettoOptionalPageRefPayload {
  pageRef?: FumettoPageRef;
}

export interface FumettoPageCreatePayload {
  id?: string;
  title?: string;
  recipeId?: string;
  backgroundColor?: string;
  margin?: number;
  gutter?: number;
  insertAt?: number;
}

export interface FumettoPageUpdatePayload {
  pageRef?: FumettoPageRef;
  title?: string;
  backgroundColor?: string;
  margin?: number;
  gutter?: number;
}

export interface FumettoPageDuplicatePayload {
  pageRef?: FumettoPageRef;
  insertAt?: number;
}

export interface FumettoPageReorderPayload {
  pageRef: FumettoPageRef;
  toIndex: number;
}

export interface FumettoPageApplyRecipePayload {
  pageRef?: FumettoPageRef;
  recipeId: string;
  preservePanels?: boolean;
}

export interface FumettoPanelRefPayload {
  pageRef?: FumettoPageRef;
  panelRef: FumettoPanelRef;
}

export interface FumettoPanelUpdatePayload {
  pageRef?: FumettoPageRef;
  panelRef: FumettoPanelRef;
  patch: Partial<Omit<ComicPanel, "id">>;
}

export interface FumettoPanelSetImagePayload {
  pageRef?: FumettoPageRef;
  panelRef: FumettoPanelRef;
  imageUrl: string;
  imagePrompt?: string;
  altText?: string;
  filter?: PanelFilterKind;
  imageTransform?: Partial<ImageTransform>;
}

export interface FumettoPanelSetFilterPayload {
  pageRef?: FumettoPageRef;
  panelRef: FumettoPanelRef;
  filter: PanelFilterKind;
}

export interface FumettoPanelSplitPayload {
  pageRef?: FumettoPageRef;
  panelRef: FumettoPanelRef;
  direction: "horizontal" | "vertical";
  ratio?: number;
  slant?: number;
}

export interface FumettoPanelSetSplitRatioPayload {
  pageRef?: FumettoPageRef;
  splitId: string;
  ratio: number;
  slant?: number;
  gutter?: number;
}

export interface FumettoPanelSetBleedPayload {
  pageRef?: FumettoPageRef;
  panelRef: FumettoPanelRef;
  bleed: PanelBleed;
}

export interface FumettoPanelSelectPayload {
  pageRef?: FumettoPageRef;
  panelRef?: FumettoPanelRef;
}

export interface FumettoBubbleListPayload {
  pageRef?: FumettoPageRef;
  panelRef?: FumettoPanelRef;
}

export interface FumettoBubbleRefPayload {
  pageRef?: FumettoPageRef;
  bubbleId: string;
}

export interface FumettoBubbleCreatePayload {
  id?: string;
  pageRef?: FumettoPageRef;
  panelRef?: FumettoPanelRef;
  variant?: BubbleVariant;
  text: string;
  speaker?: string;
  anchor?: FumettoBubbleAnchor;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  tail?: Partial<BubbleTail>;
  style?: FumettoBubbleStylePatch;
}

export interface FumettoBubbleUpdatePayload {
  pageRef?: FumettoPageRef;
  bubbleId: string;
  patch: Partial<Omit<ComicBubble, "id">>;
}

export interface FumettoBubbleSetTextPayload {
  pageRef?: FumettoPageRef;
  bubbleId: string;
  text: string;
  speaker?: string;
}

export interface FumettoBubbleSetTailPayload {
  pageRef?: FumettoPageRef;
  bubbleId: string;
  tail: Partial<BubbleTail>;
}

export type FumettoBubbleReorderAction = "front" | "back" | "forward" | "backward" | number;

export interface FumettoBubbleReorderPayload {
  pageRef?: FumettoPageRef;
  bubbleId: string;
  action: FumettoBubbleReorderAction;
}

export interface FumettoBubbleAutoPlacePayload {
  pageRef?: FumettoPageRef;
  panelRef?: FumettoPanelRef;
}

export interface FumettoBubbleSelectPayload {
  bubbleIds: string[];
}

export interface FumettoCharacterUpsertPayload {
  id?: string;
  name: string;
  aliases?: string[];
  description: string;
  referenceImageUrl?: string;
  palette?: string[];
  notes?: string;
}

export interface FumettoCharacterDeletePayload {
  characterId: string;
}

export interface FumettoStickerCreatePayload {
  id?: string;
  pageRef?: FumettoPageRef;
  panelRef?: FumettoPanelRef;
  kind: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  color?: string;
  label?: string;
}

export interface FumettoStickerUpdatePayload {
  pageRef?: FumettoPageRef;
  stickerId: string;
  patch: Partial<Omit<ComicSticker, "id">>;
}

export interface FumettoStickerDeletePayload {
  pageRef?: FumettoPageRef;
  stickerId: string;
}

export interface FumettoThemeSummary {
  id: ComicThemeId;
  pageBg: string;
  panelBg: string;
  borderColor: string;
  borderWidth: number;
  borderStyle: PanelBorderStyle;
  bubbleFill: string;
  bubbleStroke: string;
  bubbleTextColor: string;
  captionFill: string;
  captionTextColor: string;
  sfxColor: string;
  defaultFontFamily: string;
  defaultFontSize: number;
  gutter: number;
  margin: number;
  forceColoringMode?: boolean;
}

export interface FumettoHistoryStepsPayload {
  steps?: number;
}

export interface FumettoHistoryCommitPayload {
  label?: string;
}

export interface FumettoHistoryStatusResult {
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  documentVersion: number;
}

export interface FumettoViewSetLocalePayload {
  locale: FumettoLocale;
}

export interface FumettoViewSetZoomPayload {
  scale: number;
}

export interface FumettoViewSetToolPayload {
  tool: EditorTool;
}

export interface FumettoViewSetReadOnlyPayload {
  readOnly: boolean;
}

export interface FumettoViewScreenshotPayload {
  pageRef?: FumettoPageRef;
  mimeType?: "image/png" | "image/webp";
  scale?: number;
}

export interface FumettoScreenshotResult {
  mimeType: "image/png" | "image/webp";
  dataUrl: string;
  width: number;
  height: number;
  pageId: string;
}

export interface FumettoPlaybackSeekPayload {
  timeMs?: number;
  panelRef?: FumettoPanelRef;
  beatIndex?: number;
}

export interface FumettoPlaybackSetOptionsPayload {
  options: Partial<PlaybackOptions>;
}

export interface FumettoPlaybackStatusResult {
  active: boolean;
  playing: boolean;
  currentMs: number;
  totalDurationMs: number;
  pageId?: string;
  options: PlaybackOptions;
}

export interface FumettoExportJsonPayload {
  pretty?: boolean;
}

export interface FumettoExportSvgPayload {
  pageRef?: FumettoPageRef;
  includeBubbles?: boolean;
  coloringMode?: boolean;
}

export interface FumettoExportPngPayload {
  pageRef?: FumettoPageRef;
  scale?: number;
  includeBubbles?: boolean;
  coloringMode?: boolean;
}

export interface FumettoExportPdfPayload {
  coloringMode?: boolean;
  includeBubbles?: boolean;
}

export interface FumettoCommandPayloadMap {
  "comic.get": FumettoComicReadOptions | undefined;
  "comic.apply": FumettoComicApplyPayload;
  "comic.getDocument": undefined;
  "comic.setDocument": FumettoComicSetDocumentPayload;
  "comic.setMeta": FumettoComicSetMetaPayload;
  "comic.setStyle": FumettoComicSetStylePayload;
  "comic.setTheme": FumettoComicSetThemePayload;
  "comic.setFormat": FumettoComicSetFormatPayload;
  "comic.compose": FumettoComicComposePayload;
  "comic.validate": FumettoComicValidatePayload | undefined;
  "pages.list": undefined;
  "pages.get": FumettoPageRefPayload;
  "pages.create": FumettoPageCreatePayload | undefined;
  "pages.update": FumettoPageUpdatePayload;
  "pages.delete": FumettoPageRefPayload;
  "pages.duplicate": FumettoPageDuplicatePayload | undefined;
  "pages.reorder": FumettoPageReorderPayload;
  "pages.applyRecipe": FumettoPageApplyRecipePayload;
  "pages.select": FumettoPageRefPayload;
  "panels.list": FumettoOptionalPageRefPayload | undefined;
  "panels.get": FumettoPanelRefPayload;
  "panels.update": FumettoPanelUpdatePayload;
  "panels.setImage": FumettoPanelSetImagePayload;
  "panels.clearImage": FumettoPanelRefPayload;
  "panels.setFilter": FumettoPanelSetFilterPayload;
  "panels.split": FumettoPanelSplitPayload;
  "panels.merge": FumettoPanelRefPayload;
  "panels.setSplitRatio": FumettoPanelSetSplitRatioPayload;
  "panels.setBleed": FumettoPanelSetBleedPayload;
  "panels.select": FumettoPanelSelectPayload | undefined;
  "bubbles.list": FumettoBubbleListPayload | undefined;
  "bubbles.get": FumettoBubbleRefPayload;
  "bubbles.create": FumettoBubbleCreatePayload;
  "bubbles.update": FumettoBubbleUpdatePayload;
  "bubbles.delete": FumettoBubbleRefPayload;
  "bubbles.setText": FumettoBubbleSetTextPayload;
  "bubbles.setTail": FumettoBubbleSetTailPayload;
  "bubbles.reorder": FumettoBubbleReorderPayload;
  "bubbles.autoPlace": FumettoBubbleAutoPlacePayload | undefined;
  "bubbles.select": FumettoBubbleSelectPayload;
  "characters.list": undefined;
  "characters.upsert": FumettoCharacterUpsertPayload;
  "characters.delete": FumettoCharacterDeletePayload;
  "stickers.list": FumettoOptionalPageRefPayload | undefined;
  "stickers.create": FumettoStickerCreatePayload;
  "stickers.update": FumettoStickerUpdatePayload;
  "stickers.delete": FumettoStickerDeletePayload;
  "recipes.catalog": undefined;
  "recipes.themes": undefined;
  "recipes.formats": undefined;
  "history.undo": FumettoHistoryStepsPayload | undefined;
  "history.redo": FumettoHistoryStepsPayload | undefined;
  "history.commit": FumettoHistoryCommitPayload | undefined;
  "history.status": undefined;
  "view.setLocale": FumettoViewSetLocalePayload;
  "view.goToPage": FumettoPageRefPayload;
  "view.nextPage": undefined;
  "view.previousPage": undefined;
  "view.setZoom": FumettoViewSetZoomPayload;
  "view.setTool": FumettoViewSetToolPayload;
  "view.setReadOnly": FumettoViewSetReadOnlyPayload;
  "view.screenshot": FumettoViewScreenshotPayload | undefined;
  "playback.open": FumettoOptionalPageRefPayload | undefined;
  "playback.close": undefined;
  "playback.play": undefined;
  "playback.pause": undefined;
  "playback.seek": FumettoPlaybackSeekPayload;
  "playback.setOptions": FumettoPlaybackSetOptionsPayload;
  "playback.status": undefined;
  "export.json": FumettoExportJsonPayload | undefined;
  "export.svg": FumettoExportSvgPayload | undefined;
  "export.png": FumettoExportPngPayload | undefined;
  "export.pdf": FumettoExportPdfPayload | undefined;
}

export interface FumettoCommandResultDataMap {
  "comic.get": FumettoComicSummary;
  "comic.apply": FumettoComicApplyResult;
  "comic.getDocument": FumettoDocument;
  "comic.setDocument": { id: string; pageCount: number };
  "comic.setMeta": { title: string; locale: FumettoLocale; subject?: string; gradeLevel?: string };
  "comic.setStyle": { styleOptions: ComicStyleOptions };
  "comic.setTheme": { themeId: ComicThemeId };
  "comic.setFormat": { format: PageFormatId; width: number; height: number };
  "comic.compose": FumettoComicComposeResult;
  "comic.validate": QaReport;
  "pages.list": { pages: FumettoCompactPageHeader[] };
  "pages.get": FumettoCompactPage;
  "pages.create": { pageId: string; pageIndex: number; panelIds: string[] };
  "pages.update": { pageId: string };
  "pages.delete": { deletedPageId: string; remainingPages: number };
  "pages.duplicate": { pageId: string; pageIndex: number };
  "pages.reorder": { pageIds: string[] };
  "pages.applyRecipe": { pageId: string; recipeId: string; panelIds: string[] };
  "pages.select": { pageId: string; pageIndex: number };
  "panels.list": { pageId: string; panels: FumettoCompactPanel[] };
  "panels.get": FumettoCompactPanel;
  "panels.update": { pageId: string; panelId: string };
  "panels.setImage": { pageId: string; panelId: string; hasImage: true };
  "panels.clearImage": { pageId: string; panelId: string; hasImage: false };
  "panels.setFilter": { pageId: string; panelId: string; filter: PanelFilterKind };
  "panels.split": { pageId: string; splitNodeId: string; panelIds: [string, string] };
  "panels.merge": { pageId: string; keptPanelId: string; removedPanelId: string };
  "panels.setSplitRatio": { pageId: string; splitId: string; ratio: number };
  "panels.setBleed": { pageId: string; panelId: string; bleed: PanelBleed };
  "panels.select": { selectedPanelId?: string };
  "bubbles.list": { pageId: string; bubbles: FumettoCompactBubble[] };
  "bubbles.get": ComicBubble;
  "bubbles.create": { pageId: string; bubbleId: string; bubble: ComicBubble };
  "bubbles.update": { pageId: string; bubbleId: string };
  "bubbles.delete": { pageId: string; deletedBubbleId: string };
  "bubbles.setText": { pageId: string; bubbleId: string; text: string };
  "bubbles.setTail": { pageId: string; bubbleId: string; tail: BubbleTail };
  "bubbles.reorder": { pageId: string; bubbleId: string; zIndex: number };
  "bubbles.autoPlace": { pageId: string; updatedBubbleIds: string[] };
  "bubbles.select": { selectedBubbleIds: string[] };
  "characters.list": { characters: CharacterSheet[] };
  "characters.upsert": { character: CharacterSheet };
  "characters.delete": { deletedCharacterId: string };
  "stickers.list": { pageId: string; stickers: ComicSticker[] };
  "stickers.create": { pageId: string; stickerId: string; sticker: ComicSticker };
  "stickers.update": { pageId: string; stickerId: string };
  "stickers.delete": { pageId: string; deletedStickerId: string };
  "recipes.catalog": {
    layouts: Array<Omit<FumettoLayoutRecipe, "buildFrameTree">>;
    comicRecipes: readonly ComicCompositionRecipe[];
  };
  "recipes.themes": { themes: FumettoThemeSummary[] };
  "recipes.formats": { formats: PageFormatSpec[] };
  "history.undo": { undone: number; canUndo: boolean; canRedo: boolean };
  "history.redo": { redone: number; canUndo: boolean; canRedo: boolean };
  "history.commit": { committed: boolean; historyLength: number };
  "history.status": FumettoHistoryStatusResult;
  "view.setLocale": { locale: FumettoLocale };
  "view.goToPage": { pageId: string; pageIndex: number };
  "view.nextPage": { pageId: string; pageIndex: number; moved: boolean };
  "view.previousPage": { pageId: string; pageIndex: number; moved: boolean };
  "view.setZoom": { zoom: number };
  "view.setTool": { activeTool: EditorTool };
  "view.setReadOnly": { readOnly: boolean };
  "view.screenshot": FumettoScreenshotResult;
  "playback.open": { active: true; pageId: string };
  "playback.close": { active: false };
  "playback.play": { playing: true; currentMs: number };
  "playback.pause": { playing: false; currentMs: number };
  "playback.seek": { currentMs: number; totalDurationMs: number };
  "playback.setOptions": { options: PlaybackOptions };
  "playback.status": FumettoPlaybackStatusResult;
  "export.json": { mimeType: "application/json"; content: string; filename: string };
  "export.svg": {
    mimeType: "image/svg+xml";
    content: string;
    width: number;
    height: number;
    pageId: string;
  };
  "export.png": {
    mimeType: "image/png";
    dataUrl: string;
    width: number;
    height: number;
    pageId: string;
  };
  "export.pdf": {
    mimeType: "application/pdf";
    dataUrl: string;
    pageCount: number;
    filename: string;
  };
}

export type FumettoKnownCommandType = keyof FumettoCommandPayloadMap;
export type FumettoCommandType = FumettoKnownCommandType | (string & {});

export interface FumettoAgentCommand<
  TPayload = unknown,
  TType extends FumettoCommandType = FumettoCommandType,
> {
  id?: string;
  type: TType;
  payload?: TPayload;
  meta?: FumettoCommandMeta;
}

export interface FumettoCommandResult<TData = unknown> {
  ok: boolean;
  commandId?: string;
  type: FumettoCommandType;
  changed: boolean;
  changedPageIds?: string[];
  documentVersion: number;
  snapshotId?: number;
  data?: TData;
  errors?: FumettoCommandIssue[];
  warnings?: FumettoCommandIssue[];
}

export interface FumettoBridgeEvent<TData = unknown> {
  type: FumettoBridgeEventType;
  documentVersion: number;
  command?: FumettoAgentCommand;
  result?: FumettoCommandResult;
  data?: TData;
}

export interface FumettoAiPageInsertRequestedEvent
  extends FumettoBridgeEvent<FumettoAiPageInsertAnchor> {
  type: "aiPageInsertRequested";
  data: FumettoAiPageInsertAnchor;
}

export interface FumettoAiPageInsertCancelledEvent
  extends FumettoBridgeEvent<FumettoAiPageInsertCancelDetail> {
  type: "aiPageInsertCancelled";
  data: FumettoAiPageInsertCancelDetail;
}

export type FumettoBridgeListener = (event: FumettoBridgeEvent) => void;
export type FumettoUnsubscribe = () => void;

export interface FumettoAgentComicApi {
  get(
    payload?: FumettoCommandPayloadMap["comic.get"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["comic.get"]>>;
  apply(
    payload: FumettoCommandPayloadMap["comic.apply"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["comic.apply"]>>;
  getDocument(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["comic.getDocument"]>>;
  setDocument(
    payload: FumettoCommandPayloadMap["comic.setDocument"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["comic.setDocument"]>>;
  setMeta(
    payload: FumettoCommandPayloadMap["comic.setMeta"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["comic.setMeta"]>>;
  setStyle(
    payload: FumettoCommandPayloadMap["comic.setStyle"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["comic.setStyle"]>>;
  setTheme(
    payload: FumettoCommandPayloadMap["comic.setTheme"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["comic.setTheme"]>>;
  setFormat(
    payload: FumettoCommandPayloadMap["comic.setFormat"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["comic.setFormat"]>>;
  compose(
    payload: FumettoCommandPayloadMap["comic.compose"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["comic.compose"]>>;
  validate(
    payload?: FumettoCommandPayloadMap["comic.validate"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["comic.validate"]>>;
}

export interface FumettoAgentPagesApi {
  list(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["pages.list"]>>;
  get(
    payload: FumettoCommandPayloadMap["pages.get"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["pages.get"]>>;
  create(
    payload?: FumettoCommandPayloadMap["pages.create"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["pages.create"]>>;
  update(
    payload: FumettoCommandPayloadMap["pages.update"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["pages.update"]>>;
  delete(
    payload: FumettoCommandPayloadMap["pages.delete"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["pages.delete"]>>;
  duplicate(
    payload?: FumettoCommandPayloadMap["pages.duplicate"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["pages.duplicate"]>>;
  reorder(
    payload: FumettoCommandPayloadMap["pages.reorder"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["pages.reorder"]>>;
  applyRecipe(
    payload: FumettoCommandPayloadMap["pages.applyRecipe"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["pages.applyRecipe"]>>;
  select(
    payload: FumettoCommandPayloadMap["pages.select"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["pages.select"]>>;
}

export interface FumettoAgentPanelsApi {
  list(
    payload?: FumettoCommandPayloadMap["panels.list"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["panels.list"]>>;
  get(
    payload: FumettoCommandPayloadMap["panels.get"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["panels.get"]>>;
  update(
    payload: FumettoCommandPayloadMap["panels.update"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["panels.update"]>>;
  setImage(
    payload: FumettoCommandPayloadMap["panels.setImage"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["panels.setImage"]>>;
  clearImage(
    payload: FumettoCommandPayloadMap["panels.clearImage"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["panels.clearImage"]>>;
  setFilter(
    payload: FumettoCommandPayloadMap["panels.setFilter"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["panels.setFilter"]>>;
  split(
    payload: FumettoCommandPayloadMap["panels.split"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["panels.split"]>>;
  merge(
    payload: FumettoCommandPayloadMap["panels.merge"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["panels.merge"]>>;
  setSplitRatio(
    payload: FumettoCommandPayloadMap["panels.setSplitRatio"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["panels.setSplitRatio"]>>;
  setBleed(
    payload: FumettoCommandPayloadMap["panels.setBleed"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["panels.setBleed"]>>;
  select(
    payload?: FumettoCommandPayloadMap["panels.select"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["panels.select"]>>;
}

export interface FumettoAgentBubblesApi {
  list(
    payload?: FumettoCommandPayloadMap["bubbles.list"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["bubbles.list"]>>;
  get(
    payload: FumettoCommandPayloadMap["bubbles.get"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["bubbles.get"]>>;
  create(
    payload: FumettoCommandPayloadMap["bubbles.create"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["bubbles.create"]>>;
  update(
    payload: FumettoCommandPayloadMap["bubbles.update"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["bubbles.update"]>>;
  delete(
    payload: FumettoCommandPayloadMap["bubbles.delete"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["bubbles.delete"]>>;
  setText(
    payload: FumettoCommandPayloadMap["bubbles.setText"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["bubbles.setText"]>>;
  setTail(
    payload: FumettoCommandPayloadMap["bubbles.setTail"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["bubbles.setTail"]>>;
  reorder(
    payload: FumettoCommandPayloadMap["bubbles.reorder"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["bubbles.reorder"]>>;
  autoPlace(
    payload?: FumettoCommandPayloadMap["bubbles.autoPlace"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["bubbles.autoPlace"]>>;
  select(
    payload: FumettoCommandPayloadMap["bubbles.select"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["bubbles.select"]>>;
}

export interface FumettoAgentCharactersApi {
  list(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["characters.list"]>>;
  upsert(
    payload: FumettoCommandPayloadMap["characters.upsert"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["characters.upsert"]>>;
  delete(
    payload: FumettoCommandPayloadMap["characters.delete"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["characters.delete"]>>;
}

export interface FumettoAgentStickersApi {
  list(
    payload?: FumettoCommandPayloadMap["stickers.list"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["stickers.list"]>>;
  create(
    payload: FumettoCommandPayloadMap["stickers.create"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["stickers.create"]>>;
  update(
    payload: FumettoCommandPayloadMap["stickers.update"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["stickers.update"]>>;
  delete(
    payload: FumettoCommandPayloadMap["stickers.delete"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["stickers.delete"]>>;
}

export interface FumettoAgentRecipesApi {
  catalog(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["recipes.catalog"]>>;
  themes(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["recipes.themes"]>>;
  formats(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["recipes.formats"]>>;
}

export interface FumettoAgentHistoryApi {
  undo(
    payload?: FumettoCommandPayloadMap["history.undo"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["history.undo"]>>;
  redo(
    payload?: FumettoCommandPayloadMap["history.redo"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["history.redo"]>>;
  commit(
    payload?: FumettoCommandPayloadMap["history.commit"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["history.commit"]>>;
  status(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["history.status"]>>;
}

export interface FumettoAgentViewApi {
  setLocale(
    payload: FumettoCommandPayloadMap["view.setLocale"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["view.setLocale"]>>;
  goToPage(
    payload: FumettoCommandPayloadMap["view.goToPage"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["view.goToPage"]>>;
  nextPage(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["view.nextPage"]>>;
  previousPage(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["view.previousPage"]>>;
  setZoom(
    payload: FumettoCommandPayloadMap["view.setZoom"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["view.setZoom"]>>;
  setTool(
    payload: FumettoCommandPayloadMap["view.setTool"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["view.setTool"]>>;
  setReadOnly(
    payload: FumettoCommandPayloadMap["view.setReadOnly"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["view.setReadOnly"]>>;
  screenshot(
    payload?: FumettoCommandPayloadMap["view.screenshot"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["view.screenshot"]>>;
}

export interface FumettoAgentPlaybackApi {
  open(
    payload?: FumettoCommandPayloadMap["playback.open"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["playback.open"]>>;
  close(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["playback.close"]>>;
  play(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["playback.play"]>>;
  pause(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["playback.pause"]>>;
  seek(
    payload: FumettoCommandPayloadMap["playback.seek"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["playback.seek"]>>;
  setOptions(
    payload: FumettoCommandPayloadMap["playback.setOptions"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["playback.setOptions"]>>;
  status(
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["playback.status"]>>;
}

export interface FumettoAgentExportApi {
  json(
    payload?: FumettoCommandPayloadMap["export.json"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["export.json"]>>;
  svg(
    payload?: FumettoCommandPayloadMap["export.svg"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["export.svg"]>>;
  png(
    payload?: FumettoCommandPayloadMap["export.png"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["export.png"]>>;
  pdf(
    payload?: FumettoCommandPayloadMap["export.pdf"],
    meta?: FumettoCommandMeta,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap["export.pdf"]>>;
}

export interface FumettoAgentApi {
  readonly bridgeVersion: 1;
  execute<TType extends FumettoKnownCommandType>(
    command: FumettoAgentCommand<FumettoCommandPayloadMap[TType], TType>,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap[TType]>>;
  execute<TData = unknown>(command: FumettoAgentCommand): Promise<FumettoCommandResult<TData>>;
  executeBatch(
    commands: FumettoAgentCommand[],
    options?: FumettoBatchOptions,
  ): Promise<FumettoCommandResult[]>;
  canExecute(commandType: FumettoCommandType, meta?: FumettoCommandMeta): boolean;
  getState(): FumettoBridgeState;
  listCommands(): FumettoKnownCommandType[];
  docs(): FumettoAgenticDocs;
  domains(): FumettoDomainSummary[];
  describe(commandType?: string): FumettoCommandDescription | FumettoDomainSummary[] | null;
  guides(id?: string): FumettoDesignGuide | FumettoDesignGuide[] | null;
  subscribe(listener: FumettoBridgeListener): FumettoUnsubscribe;
  on(
    type: "aiPageInsertRequested",
    listener: (event: FumettoAiPageInsertRequestedEvent) => void,
  ): FumettoUnsubscribe;
  on(
    type: "aiPageInsertCancelled",
    listener: (event: FumettoAiPageInsertCancelledEvent) => void,
  ): FumettoUnsubscribe;
  on(type: FumettoBridgeEventType, listener: FumettoBridgeListener): FumettoUnsubscribe;
  destroy(): void;
  comic: FumettoAgentComicApi;
  pages: FumettoAgentPagesApi;
  panels: FumettoAgentPanelsApi;
  bubbles: FumettoAgentBubblesApi;
  characters: FumettoAgentCharactersApi;
  stickers: FumettoAgentStickersApi;
  recipes: FumettoAgentRecipesApi;
  history: FumettoAgentHistoryApi;
  view: FumettoAgentViewApi;
  playback: FumettoAgentPlaybackApi;
  export: FumettoAgentExportApi;
}

export type {
  FumettoAgenticDocs,
  FumettoCommandDescription,
  FumettoDesignGuide,
  FumettoDomainSummary,
  FumettoLayoutRecipe,
  ComicCompositionRecipe,
  ComicRecipeId,
  ComicRecipePanelInput,
  QaIssue,
  QaReport,
};
