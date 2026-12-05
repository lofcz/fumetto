import type {
  BublaDocument,
  BublaLocale,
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
  PanelFilterKind,
  Rect2D,
} from "@/types/comic";
import type { PlaybackOptions } from "@/types/playback";
import type {
  BublaAgenticDocs,
  BublaCommandDescription,
  BublaDesignGuide,
  BublaDomainSummary,
} from "./manifestDocs";
import type { QaIssue, QaReport } from "./qa";
import type {
  BublaLayoutRecipe,
  ComicCompositionRecipe,
  ComicRecipeId,
  ComicRecipePanelInput,
} from "./recipes";

/**
 * 1-based page reference (`1..pages.length`; `0` is invalid) or page ID string.
 */
export type BublaPageRef = string | number;

/**
 * 1-based panel reference (`1..panels.length` in strictly LTR reading order; `0` is invalid)
 * or panel ID string.
 */
export type BublaPanelRef = string | number;

export type BublaBubbleAnchor =
  | "top-left"
  | "top-center"
  | "top-right"
  | "center"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export type BublaCommandSource = "agent" | "host" | "ui";

export type BublaCommandErrorCode =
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

export interface BublaCommandMeta {
  commit?: boolean;
  dryRun?: boolean;
  source?: BublaCommandSource;
  label?: string;
  coalesceKey?: string;
}

export interface BublaCommandIssue {
  code: BublaCommandErrorCode;
  message: string;
  path?: string;
  recoverable?: boolean;
}

export interface BublaBatchOptions {
  atomic?: boolean;
  commit?: boolean;
  dryRun?: boolean;
  source?: BublaCommandSource;
  label?: string;
}

export type BublaBridgeEventType =
  | "documentChanged"
  | "selectionChanged"
  | "commandApplied"
  | "commandFailed"
  | "playbackChanged"
  | "destroyed";

export interface BublaBridgeState {
  title: string;
  format: PageFormatId;
  themeId: ComicThemeId;
  locale: BublaLocale;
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

export interface BublaComicReadOptions {
  pageRef?: BublaPageRef;
  includeAllPages?: boolean;
  offset?: number;
  limit?: number;
  textLimit?: number;
}

export interface BublaCompactCharacter {
  id: string;
  name: string;
  aliases?: string[];
  description: string;
  hasReferenceImage: boolean;
  palette?: string[];
}

export interface BublaCompactPageHeader {
  /** 1-based page index (`1..pageCount`). */
  index: number;
  id: string;
  title?: string;
  layoutId?: string;
  panelCount: number;
  bubbleCount: number;
  stickerCount: number;
}

export interface BublaCompactPanel {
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
  altText?: string;
}

export interface BublaCompactBubble {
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

export interface BublaCompactSticker {
  id: string;
  panelId?: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
}

export interface BublaCompactPage {
  /** 1-based page index (`1..pageCount`). */
  index: number;
  id: string;
  title?: string;
  layoutId?: string;
  backgroundColor: string;
  margin: number;
  gutter: number;
  panels: BublaCompactPanel[];
  bubbles: BublaCompactBubble[];
  stickers: BublaCompactSticker[];
  qaIssues?: QaIssue[];
}

export interface BublaComicSummary {
  id: string;
  title: string;
  locale: BublaLocale;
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
  characters: BublaCompactCharacter[];
  pages: BublaCompactPageHeader[];
  activePage?: BublaCompactPage;
  allPages?: BublaCompactPage[];
}

export type BublaBubbleStylePatch = Partial<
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

export type BublaComicOperation =
  | {
      op: "meta";
      title?: string;
      description?: string;
      subject?: string;
      gradeLevel?: string;
      locale?: BublaLocale;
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
  | { op: "layout"; pageRef?: BublaPageRef; recipeId: string; preservePanels?: boolean }
  | {
      op: "panelImage";
      pageRef?: BublaPageRef;
      panelRef: BublaPanelRef;
      imageUrl: string;
      imagePrompt?: string;
      altText?: string;
      filter?: PanelFilterKind;
      imageTransform?: Partial<ImageTransform>;
    }
  | {
      op: "panelPatch";
      pageRef?: BublaPageRef;
      panelRef: BublaPanelRef;
      patch: Partial<Omit<ComicPanel, "id">>;
    }
  | {
      op: "bubble";
      id?: string;
      pageRef?: BublaPageRef;
      panelRef?: BublaPanelRef;
      variant?: BubbleVariant;
      text: string;
      speaker?: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      anchor?: BublaBubbleAnchor;
      tail?: Partial<BubbleTail>;
      style?: BublaBubbleStylePatch;
    }
  | {
      op: "bubblePatch";
      pageRef?: BublaPageRef;
      bubbleId: string;
      patch: Partial<Omit<ComicBubble, "id">>;
    }
  | { op: "bubbleDelete"; pageRef?: BublaPageRef; bubbleId: string }
  | {
      op: "sticker";
      id?: string;
      pageRef?: BublaPageRef;
      panelRef?: BublaPanelRef;
      kind: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      color?: string;
      label?: string;
    }
  | { op: "clearPage"; pageRef?: BublaPageRef; keepImages?: boolean };

export type BublaCanvasOperation = BublaComicOperation;

export interface BublaComicApplyPayload {
  operations: BublaComicOperation[];
  runQa?: boolean;
}

export interface BublaComicApplyResult {
  applied: number;
  changedPageIds: string[];
  createdIds: Record<string, string>;
  qa?: QaReport;
}

export interface BublaComicSetDocumentPayload {
  document: BublaDocument;
}

export interface BublaComicSetMetaPayload {
  title?: string;
  description?: string;
  subject?: string;
  gradeLevel?: string;
  locale?: BublaLocale;
}

export interface BublaComicSetStylePayload {
  patch: Partial<ComicStyleOptions>;
}

export interface BublaComicSetThemePayload {
  themeId: ComicThemeId;
}

export interface BublaComicSetFormatPayload {
  format: PageFormatId;
}

export interface BublaComicComposePayload {
  recipeId: ComicRecipeId | string;
  title: string;
  description?: string;
  subject?: string;
  gradeLevel?: string;
  locale?: BublaLocale;
  format?: PageFormatId;
  themeId?: ComicThemeId;
  layoutId?: string;
  styleOptions?: Partial<ComicStyleOptions>;
  characters?: CharacterSheet[];
  panels?: ComicRecipePanelInput[];
  pageTitle?: string;
  runQa?: boolean;
}

export interface BublaComicComposeResult {
  pageId: string;
  panelIds: string[];
  bubbleIds: string[];
  qa: QaReport;
}

export interface BublaComicValidatePayload {
  pageRef?: BublaPageRef;
}

export interface BublaPageRefPayload {
  pageRef: BublaPageRef;
}

export interface BublaOptionalPageRefPayload {
  pageRef?: BublaPageRef;
}

export interface BublaPageCreatePayload {
  id?: string;
  title?: string;
  recipeId?: string;
  backgroundColor?: string;
  margin?: number;
  gutter?: number;
  insertAt?: number;
}

export interface BublaPageUpdatePayload {
  pageRef?: BublaPageRef;
  title?: string;
  backgroundColor?: string;
  margin?: number;
  gutter?: number;
}

export interface BublaPageDuplicatePayload {
  pageRef?: BublaPageRef;
  insertAt?: number;
}

export interface BublaPageReorderPayload {
  pageRef: BublaPageRef;
  toIndex: number;
}

export interface BublaPageApplyRecipePayload {
  pageRef?: BublaPageRef;
  recipeId: string;
  preservePanels?: boolean;
}

export interface BublaPanelRefPayload {
  pageRef?: BublaPageRef;
  panelRef: BublaPanelRef;
}

export interface BublaPanelUpdatePayload {
  pageRef?: BublaPageRef;
  panelRef: BublaPanelRef;
  patch: Partial<Omit<ComicPanel, "id">>;
}

export interface BublaPanelSetImagePayload {
  pageRef?: BublaPageRef;
  panelRef: BublaPanelRef;
  imageUrl: string;
  imagePrompt?: string;
  altText?: string;
  filter?: PanelFilterKind;
  imageTransform?: Partial<ImageTransform>;
}

export interface BublaPanelSetFilterPayload {
  pageRef?: BublaPageRef;
  panelRef: BublaPanelRef;
  filter: PanelFilterKind;
}

export interface BublaPanelSplitPayload {
  pageRef?: BublaPageRef;
  panelRef: BublaPanelRef;
  direction: "horizontal" | "vertical";
  ratio?: number;
  slant?: number;
}

export interface BublaPanelSetSplitRatioPayload {
  pageRef?: BublaPageRef;
  splitId: string;
  ratio: number;
  slant?: number;
  gutter?: number;
}

export interface BublaPanelSetBleedPayload {
  pageRef?: BublaPageRef;
  panelRef: BublaPanelRef;
  bleed: PanelBleed;
}

export interface BublaPanelSelectPayload {
  pageRef?: BublaPageRef;
  panelRef?: BublaPanelRef;
}

export interface BublaBubbleListPayload {
  pageRef?: BublaPageRef;
  panelRef?: BublaPanelRef;
}

export interface BublaBubbleRefPayload {
  pageRef?: BublaPageRef;
  bubbleId: string;
}

export interface BublaBubbleCreatePayload {
  id?: string;
  pageRef?: BublaPageRef;
  panelRef?: BublaPanelRef;
  variant?: BubbleVariant;
  text: string;
  speaker?: string;
  anchor?: BublaBubbleAnchor;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  tail?: Partial<BubbleTail>;
  style?: BublaBubbleStylePatch;
}

export interface BublaBubbleUpdatePayload {
  pageRef?: BublaPageRef;
  bubbleId: string;
  patch: Partial<Omit<ComicBubble, "id">>;
}

export interface BublaBubbleSetTextPayload {
  pageRef?: BublaPageRef;
  bubbleId: string;
  text: string;
  speaker?: string;
}

export interface BublaBubbleSetTailPayload {
  pageRef?: BublaPageRef;
  bubbleId: string;
  tail: Partial<BubbleTail>;
}

export type BublaBubbleReorderAction = "front" | "back" | "forward" | "backward" | number;

export interface BublaBubbleReorderPayload {
  pageRef?: BublaPageRef;
  bubbleId: string;
  action: BublaBubbleReorderAction;
}

export interface BublaBubbleAutoPlacePayload {
  pageRef?: BublaPageRef;
  panelRef?: BublaPanelRef;
}

export interface BublaBubbleSelectPayload {
  bubbleIds: string[];
}

export interface BublaCharacterUpsertPayload {
  id?: string;
  name: string;
  aliases?: string[];
  description: string;
  referenceImageUrl?: string;
  palette?: string[];
  notes?: string;
}

export interface BublaCharacterDeletePayload {
  characterId: string;
}

export interface BublaStickerCreatePayload {
  id?: string;
  pageRef?: BublaPageRef;
  panelRef?: BublaPanelRef;
  kind: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  color?: string;
  label?: string;
}

export interface BublaStickerUpdatePayload {
  pageRef?: BublaPageRef;
  stickerId: string;
  patch: Partial<Omit<ComicSticker, "id">>;
}

export interface BublaStickerDeletePayload {
  pageRef?: BublaPageRef;
  stickerId: string;
}

export interface BublaThemeSummary {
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

export interface BublaHistoryStepsPayload {
  steps?: number;
}

export interface BublaHistoryCommitPayload {
  label?: string;
}

export interface BublaHistoryStatusResult {
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  documentVersion: number;
}

export interface BublaViewSetLocalePayload {
  locale: BublaLocale;
}

export interface BublaViewSetZoomPayload {
  scale: number;
}

export interface BublaViewSetToolPayload {
  tool: EditorTool;
}

export interface BublaViewSetReadOnlyPayload {
  readOnly: boolean;
}

export interface BublaViewScreenshotPayload {
  pageRef?: BublaPageRef;
  mimeType?: "image/png" | "image/webp";
  scale?: number;
}

export interface BublaScreenshotResult {
  mimeType: "image/png" | "image/webp";
  dataUrl: string;
  width: number;
  height: number;
  pageId: string;
}

export interface BublaPlaybackSeekPayload {
  timeMs?: number;
  panelRef?: BublaPanelRef;
  beatIndex?: number;
}

export interface BublaPlaybackSetOptionsPayload {
  options: Partial<PlaybackOptions>;
}

export interface BublaPlaybackStatusResult {
  active: boolean;
  playing: boolean;
  currentMs: number;
  totalDurationMs: number;
  pageId?: string;
  options: PlaybackOptions;
}

export interface BublaExportJsonPayload {
  pretty?: boolean;
}

export interface BublaExportSvgPayload {
  pageRef?: BublaPageRef;
  includeBubbles?: boolean;
  coloringMode?: boolean;
}

export interface BublaExportPngPayload {
  pageRef?: BublaPageRef;
  scale?: number;
  includeBubbles?: boolean;
  coloringMode?: boolean;
}

export interface BublaExportPdfPayload {
  coloringMode?: boolean;
  includeBubbles?: boolean;
}

export interface BublaCommandPayloadMap {
  "comic.get": BublaComicReadOptions | undefined;
  "comic.apply": BublaComicApplyPayload;
  "comic.getDocument": undefined;
  "comic.setDocument": BublaComicSetDocumentPayload;
  "comic.setMeta": BublaComicSetMetaPayload;
  "comic.setStyle": BublaComicSetStylePayload;
  "comic.setTheme": BublaComicSetThemePayload;
  "comic.setFormat": BublaComicSetFormatPayload;
  "comic.compose": BublaComicComposePayload;
  "comic.validate": BublaComicValidatePayload | undefined;
  "pages.list": undefined;
  "pages.get": BublaPageRefPayload;
  "pages.create": BublaPageCreatePayload | undefined;
  "pages.update": BublaPageUpdatePayload;
  "pages.delete": BublaPageRefPayload;
  "pages.duplicate": BublaPageDuplicatePayload | undefined;
  "pages.reorder": BublaPageReorderPayload;
  "pages.applyRecipe": BublaPageApplyRecipePayload;
  "pages.select": BublaPageRefPayload;
  "panels.list": BublaOptionalPageRefPayload | undefined;
  "panels.get": BublaPanelRefPayload;
  "panels.update": BublaPanelUpdatePayload;
  "panels.setImage": BublaPanelSetImagePayload;
  "panels.clearImage": BublaPanelRefPayload;
  "panels.setFilter": BublaPanelSetFilterPayload;
  "panels.split": BublaPanelSplitPayload;
  "panels.merge": BublaPanelRefPayload;
  "panels.setSplitRatio": BublaPanelSetSplitRatioPayload;
  "panels.setBleed": BublaPanelSetBleedPayload;
  "panels.select": BublaPanelSelectPayload | undefined;
  "bubbles.list": BublaBubbleListPayload | undefined;
  "bubbles.get": BublaBubbleRefPayload;
  "bubbles.create": BublaBubbleCreatePayload;
  "bubbles.update": BublaBubbleUpdatePayload;
  "bubbles.delete": BublaBubbleRefPayload;
  "bubbles.setText": BublaBubbleSetTextPayload;
  "bubbles.setTail": BublaBubbleSetTailPayload;
  "bubbles.reorder": BublaBubbleReorderPayload;
  "bubbles.autoPlace": BublaBubbleAutoPlacePayload | undefined;
  "bubbles.select": BublaBubbleSelectPayload;
  "characters.list": undefined;
  "characters.upsert": BublaCharacterUpsertPayload;
  "characters.delete": BublaCharacterDeletePayload;
  "stickers.list": BublaOptionalPageRefPayload | undefined;
  "stickers.create": BublaStickerCreatePayload;
  "stickers.update": BublaStickerUpdatePayload;
  "stickers.delete": BublaStickerDeletePayload;
  "recipes.catalog": undefined;
  "recipes.themes": undefined;
  "recipes.formats": undefined;
  "history.undo": BublaHistoryStepsPayload | undefined;
  "history.redo": BublaHistoryStepsPayload | undefined;
  "history.commit": BublaHistoryCommitPayload | undefined;
  "history.status": undefined;
  "view.setLocale": BublaViewSetLocalePayload;
  "view.goToPage": BublaPageRefPayload;
  "view.nextPage": undefined;
  "view.previousPage": undefined;
  "view.setZoom": BublaViewSetZoomPayload;
  "view.setTool": BublaViewSetToolPayload;
  "view.setReadOnly": BublaViewSetReadOnlyPayload;
  "view.screenshot": BublaViewScreenshotPayload | undefined;
  "playback.open": BublaOptionalPageRefPayload | undefined;
  "playback.close": undefined;
  "playback.play": undefined;
  "playback.pause": undefined;
  "playback.seek": BublaPlaybackSeekPayload;
  "playback.setOptions": BublaPlaybackSetOptionsPayload;
  "playback.status": undefined;
  "export.json": BublaExportJsonPayload | undefined;
  "export.svg": BublaExportSvgPayload | undefined;
  "export.png": BublaExportPngPayload | undefined;
  "export.pdf": BublaExportPdfPayload | undefined;
}

export interface BublaCommandResultDataMap {
  "comic.get": BublaComicSummary;
  "comic.apply": BublaComicApplyResult;
  "comic.getDocument": BublaDocument;
  "comic.setDocument": { id: string; pageCount: number };
  "comic.setMeta": { title: string; locale: BublaLocale; subject?: string; gradeLevel?: string };
  "comic.setStyle": { styleOptions: ComicStyleOptions };
  "comic.setTheme": { themeId: ComicThemeId };
  "comic.setFormat": { format: PageFormatId; width: number; height: number };
  "comic.compose": BublaComicComposeResult;
  "comic.validate": QaReport;
  "pages.list": { pages: BublaCompactPageHeader[] };
  "pages.get": BublaCompactPage;
  "pages.create": { pageId: string; pageIndex: number; panelIds: string[] };
  "pages.update": { pageId: string };
  "pages.delete": { deletedPageId: string; remainingPages: number };
  "pages.duplicate": { pageId: string; pageIndex: number };
  "pages.reorder": { pageIds: string[] };
  "pages.applyRecipe": { pageId: string; recipeId: string; panelIds: string[] };
  "pages.select": { pageId: string; pageIndex: number };
  "panels.list": { pageId: string; panels: BublaCompactPanel[] };
  "panels.get": BublaCompactPanel;
  "panels.update": { pageId: string; panelId: string };
  "panels.setImage": { pageId: string; panelId: string; hasImage: true };
  "panels.clearImage": { pageId: string; panelId: string; hasImage: false };
  "panels.setFilter": { pageId: string; panelId: string; filter: PanelFilterKind };
  "panels.split": { pageId: string; splitNodeId: string; panelIds: [string, string] };
  "panels.merge": { pageId: string; keptPanelId: string; removedPanelId: string };
  "panels.setSplitRatio": { pageId: string; splitId: string; ratio: number };
  "panels.setBleed": { pageId: string; panelId: string; bleed: PanelBleed };
  "panels.select": { selectedPanelId?: string };
  "bubbles.list": { pageId: string; bubbles: BublaCompactBubble[] };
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
    layouts: Array<Omit<BublaLayoutRecipe, "buildFrameTree">>;
    comicRecipes: readonly ComicCompositionRecipe[];
  };
  "recipes.themes": { themes: BublaThemeSummary[] };
  "recipes.formats": { formats: PageFormatSpec[] };
  "history.undo": { undone: number; canUndo: boolean; canRedo: boolean };
  "history.redo": { redone: number; canUndo: boolean; canRedo: boolean };
  "history.commit": { committed: boolean; historyLength: number };
  "history.status": BublaHistoryStatusResult;
  "view.setLocale": { locale: BublaLocale };
  "view.goToPage": { pageId: string; pageIndex: number };
  "view.nextPage": { pageId: string; pageIndex: number; moved: boolean };
  "view.previousPage": { pageId: string; pageIndex: number; moved: boolean };
  "view.setZoom": { zoom: number };
  "view.setTool": { activeTool: EditorTool };
  "view.setReadOnly": { readOnly: boolean };
  "view.screenshot": BublaScreenshotResult;
  "playback.open": { active: true; pageId: string };
  "playback.close": { active: false };
  "playback.play": { playing: true; currentMs: number };
  "playback.pause": { playing: false; currentMs: number };
  "playback.seek": { currentMs: number; totalDurationMs: number };
  "playback.setOptions": { options: PlaybackOptions };
  "playback.status": BublaPlaybackStatusResult;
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

export type BublaKnownCommandType = keyof BublaCommandPayloadMap;
export type BublaCommandType = BublaKnownCommandType | (string & {});

export interface BublaAgentCommand<
  TPayload = unknown,
  TType extends BublaCommandType = BublaCommandType,
> {
  id?: string;
  type: TType;
  payload?: TPayload;
  meta?: BublaCommandMeta;
}

export interface BublaCommandResult<TData = unknown> {
  ok: boolean;
  commandId?: string;
  type: BublaCommandType;
  changed: boolean;
  changedPageIds?: string[];
  documentVersion: number;
  snapshotId?: number;
  data?: TData;
  errors?: BublaCommandIssue[];
  warnings?: BublaCommandIssue[];
}

export interface BublaBridgeEvent<TData = unknown> {
  type: BublaBridgeEventType;
  documentVersion: number;
  command?: BublaAgentCommand;
  result?: BublaCommandResult;
  data?: TData;
}

export type BublaBridgeListener = (event: BublaBridgeEvent) => void;
export type BublaUnsubscribe = () => void;

export interface BublaAgentComicApi {
  get(
    payload?: BublaCommandPayloadMap["comic.get"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["comic.get"]>>;
  apply(
    payload: BublaCommandPayloadMap["comic.apply"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["comic.apply"]>>;
  getDocument(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["comic.getDocument"]>>;
  setDocument(
    payload: BublaCommandPayloadMap["comic.setDocument"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["comic.setDocument"]>>;
  setMeta(
    payload: BublaCommandPayloadMap["comic.setMeta"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["comic.setMeta"]>>;
  setStyle(
    payload: BublaCommandPayloadMap["comic.setStyle"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["comic.setStyle"]>>;
  setTheme(
    payload: BublaCommandPayloadMap["comic.setTheme"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["comic.setTheme"]>>;
  setFormat(
    payload: BublaCommandPayloadMap["comic.setFormat"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["comic.setFormat"]>>;
  compose(
    payload: BublaCommandPayloadMap["comic.compose"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["comic.compose"]>>;
  validate(
    payload?: BublaCommandPayloadMap["comic.validate"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["comic.validate"]>>;
}

export interface BublaAgentPagesApi {
  list(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["pages.list"]>>;
  get(
    payload: BublaCommandPayloadMap["pages.get"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["pages.get"]>>;
  create(
    payload?: BublaCommandPayloadMap["pages.create"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["pages.create"]>>;
  update(
    payload: BublaCommandPayloadMap["pages.update"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["pages.update"]>>;
  delete(
    payload: BublaCommandPayloadMap["pages.delete"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["pages.delete"]>>;
  duplicate(
    payload?: BublaCommandPayloadMap["pages.duplicate"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["pages.duplicate"]>>;
  reorder(
    payload: BublaCommandPayloadMap["pages.reorder"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["pages.reorder"]>>;
  applyRecipe(
    payload: BublaCommandPayloadMap["pages.applyRecipe"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["pages.applyRecipe"]>>;
  select(
    payload: BublaCommandPayloadMap["pages.select"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["pages.select"]>>;
}

export interface BublaAgentPanelsApi {
  list(
    payload?: BublaCommandPayloadMap["panels.list"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["panels.list"]>>;
  get(
    payload: BublaCommandPayloadMap["panels.get"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["panels.get"]>>;
  update(
    payload: BublaCommandPayloadMap["panels.update"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["panels.update"]>>;
  setImage(
    payload: BublaCommandPayloadMap["panels.setImage"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["panels.setImage"]>>;
  clearImage(
    payload: BublaCommandPayloadMap["panels.clearImage"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["panels.clearImage"]>>;
  setFilter(
    payload: BublaCommandPayloadMap["panels.setFilter"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["panels.setFilter"]>>;
  split(
    payload: BublaCommandPayloadMap["panels.split"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["panels.split"]>>;
  merge(
    payload: BublaCommandPayloadMap["panels.merge"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["panels.merge"]>>;
  setSplitRatio(
    payload: BublaCommandPayloadMap["panels.setSplitRatio"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["panels.setSplitRatio"]>>;
  setBleed(
    payload: BublaCommandPayloadMap["panels.setBleed"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["panels.setBleed"]>>;
  select(
    payload?: BublaCommandPayloadMap["panels.select"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["panels.select"]>>;
}

export interface BublaAgentBubblesApi {
  list(
    payload?: BublaCommandPayloadMap["bubbles.list"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["bubbles.list"]>>;
  get(
    payload: BublaCommandPayloadMap["bubbles.get"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["bubbles.get"]>>;
  create(
    payload: BublaCommandPayloadMap["bubbles.create"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["bubbles.create"]>>;
  update(
    payload: BublaCommandPayloadMap["bubbles.update"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["bubbles.update"]>>;
  delete(
    payload: BublaCommandPayloadMap["bubbles.delete"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["bubbles.delete"]>>;
  setText(
    payload: BublaCommandPayloadMap["bubbles.setText"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["bubbles.setText"]>>;
  setTail(
    payload: BublaCommandPayloadMap["bubbles.setTail"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["bubbles.setTail"]>>;
  reorder(
    payload: BublaCommandPayloadMap["bubbles.reorder"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["bubbles.reorder"]>>;
  autoPlace(
    payload?: BublaCommandPayloadMap["bubbles.autoPlace"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["bubbles.autoPlace"]>>;
  select(
    payload: BublaCommandPayloadMap["bubbles.select"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["bubbles.select"]>>;
}

export interface BublaAgentCharactersApi {
  list(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["characters.list"]>>;
  upsert(
    payload: BublaCommandPayloadMap["characters.upsert"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["characters.upsert"]>>;
  delete(
    payload: BublaCommandPayloadMap["characters.delete"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["characters.delete"]>>;
}

export interface BublaAgentStickersApi {
  list(
    payload?: BublaCommandPayloadMap["stickers.list"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["stickers.list"]>>;
  create(
    payload: BublaCommandPayloadMap["stickers.create"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["stickers.create"]>>;
  update(
    payload: BublaCommandPayloadMap["stickers.update"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["stickers.update"]>>;
  delete(
    payload: BublaCommandPayloadMap["stickers.delete"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["stickers.delete"]>>;
}

export interface BublaAgentRecipesApi {
  catalog(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["recipes.catalog"]>>;
  themes(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["recipes.themes"]>>;
  formats(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["recipes.formats"]>>;
}

export interface BublaAgentHistoryApi {
  undo(
    payload?: BublaCommandPayloadMap["history.undo"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["history.undo"]>>;
  redo(
    payload?: BublaCommandPayloadMap["history.redo"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["history.redo"]>>;
  commit(
    payload?: BublaCommandPayloadMap["history.commit"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["history.commit"]>>;
  status(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["history.status"]>>;
}

export interface BublaAgentViewApi {
  setLocale(
    payload: BublaCommandPayloadMap["view.setLocale"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["view.setLocale"]>>;
  goToPage(
    payload: BublaCommandPayloadMap["view.goToPage"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["view.goToPage"]>>;
  nextPage(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["view.nextPage"]>>;
  previousPage(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["view.previousPage"]>>;
  setZoom(
    payload: BublaCommandPayloadMap["view.setZoom"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["view.setZoom"]>>;
  setTool(
    payload: BublaCommandPayloadMap["view.setTool"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["view.setTool"]>>;
  setReadOnly(
    payload: BublaCommandPayloadMap["view.setReadOnly"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["view.setReadOnly"]>>;
  screenshot(
    payload?: BublaCommandPayloadMap["view.screenshot"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["view.screenshot"]>>;
}

export interface BublaAgentPlaybackApi {
  open(
    payload?: BublaCommandPayloadMap["playback.open"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["playback.open"]>>;
  close(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["playback.close"]>>;
  play(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["playback.play"]>>;
  pause(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["playback.pause"]>>;
  seek(
    payload: BublaCommandPayloadMap["playback.seek"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["playback.seek"]>>;
  setOptions(
    payload: BublaCommandPayloadMap["playback.setOptions"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["playback.setOptions"]>>;
  status(
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["playback.status"]>>;
}

export interface BublaAgentExportApi {
  json(
    payload?: BublaCommandPayloadMap["export.json"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["export.json"]>>;
  svg(
    payload?: BublaCommandPayloadMap["export.svg"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["export.svg"]>>;
  png(
    payload?: BublaCommandPayloadMap["export.png"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["export.png"]>>;
  pdf(
    payload?: BublaCommandPayloadMap["export.pdf"],
    meta?: BublaCommandMeta,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap["export.pdf"]>>;
}

export interface BublaAgentApi {
  readonly bridgeVersion: 1;
  execute<TType extends BublaKnownCommandType>(
    command: BublaAgentCommand<BublaCommandPayloadMap[TType], TType>,
  ): Promise<BublaCommandResult<BublaCommandResultDataMap[TType]>>;
  execute<TData = unknown>(command: BublaAgentCommand): Promise<BublaCommandResult<TData>>;
  executeBatch(
    commands: BublaAgentCommand[],
    options?: BublaBatchOptions,
  ): Promise<BublaCommandResult[]>;
  canExecute(commandType: BublaCommandType, meta?: BublaCommandMeta): boolean;
  getState(): BublaBridgeState;
  listCommands(): BublaKnownCommandType[];
  docs(): BublaAgenticDocs;
  domains(): BublaDomainSummary[];
  describe(commandType?: string): BublaCommandDescription | BublaDomainSummary[] | null;
  guides(id?: string): BublaDesignGuide | BublaDesignGuide[] | null;
  subscribe(listener: BublaBridgeListener): BublaUnsubscribe;
  destroy(): void;
  comic: BublaAgentComicApi;
  pages: BublaAgentPagesApi;
  panels: BublaAgentPanelsApi;
  bubbles: BublaAgentBubblesApi;
  characters: BublaAgentCharactersApi;
  stickers: BublaAgentStickersApi;
  recipes: BublaAgentRecipesApi;
  history: BublaAgentHistoryApi;
  view: BublaAgentViewApi;
  playback: BublaAgentPlaybackApi;
  export: BublaAgentExportApi;
}

export type {
  BublaAgenticDocs,
  BublaCommandDescription,
  BublaDesignGuide,
  BublaDomainSummary,
  BublaLayoutRecipe,
  ComicCompositionRecipe,
  ComicRecipeId,
  ComicRecipePanelInput,
  QaIssue,
  QaReport,
};
