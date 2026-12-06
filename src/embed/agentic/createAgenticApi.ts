import { applyPatches, enablePatches, produceWithPatches, type Patch } from "immer";
import { nanoid } from "nanoid";
import type { StoreApi } from "zustand";
import { subscribeFumettoAiPageInsertEvents } from "@/configs/aiPageInsert";
import { COMIC_THEME_LIST, getComicTheme } from "@/configs/themes";
import {
  findFrameNode,
  findLeafByPanelId,
  splitLeafNode,
  updateLeafBleed,
  updateSplitNode,
} from "@/geometry/frameTree";
import { getPageFormat, PAGE_FORMAT_IDS, PAGE_FORMATS } from "@/model/pageFormats";
import { cloneDocument, serializeDocument } from "@/model/serialization";
import type { ComicStore, ComicStoreFullSnapshot } from "@/store/comicStore";
import { createUiStore, type UiStore } from "@/store/uiStore";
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
  FrameNode,
  FrameSplitNode,
} from "@/types/comic";
import type { PlaybackOptions } from "@/types/playback";
import {
  autoPlaceBubblesOnPage,
  buildCompactBubbleSummary,
  buildCompactComicSummary,
  buildCompactPageHeader,
  buildCompactPageSummary,
  buildCompactPanelSummary,
  buildExportFilename,
  buildInwardBubbleTail,
  computeAnchoredBubblePlacement,
  estimateBubbleDimensions,
  expandComicApplyOperations,
  renderPageToSvgMarkup,
} from "./helpers";
import {
  AGENTIC_DOCS,
  describeAgenticCommand,
  getAgenticGuide,
  listAgenticDomains,
} from "./manifestDocs";
import { validateDocument as runDocumentQa, validatePage as runPageQa, type QaIssue, type QaReport } from "./qa";
import {
  buildComicFromRecipe,
  buildPageFromRecipe,
  getComicRecipe,
  getLayoutRecipe,
  listComicRecipes,
  listLayoutRecipes,
} from "./recipes";
import type {
  FumettoAgentApi,
  FumettoAgentCommand,
  FumettoAiPageInsertCancelledEvent,
  FumettoAiPageInsertRequestedEvent,
  FumettoBatchOptions,
  FumettoBridgeEvent,
  FumettoBridgeEventType,
  FumettoBridgeListener,
  FumettoBridgeState,
  FumettoBubbleAutoPlacePayload,
  FumettoBubbleCreatePayload,
  FumettoBubbleListPayload,
  FumettoBubbleRefPayload,
  FumettoBubbleReorderPayload,
  FumettoBubbleSelectPayload,
  FumettoBubbleSetTailPayload,
  FumettoBubbleSetTextPayload,
  FumettoBubbleUpdatePayload,
  FumettoCharacterDeletePayload,
  FumettoCharacterUpsertPayload,
  FumettoComicApplyPayload,
  FumettoComicComposePayload,
  FumettoComicOperation,
  FumettoComicReadOptions,
  FumettoComicSetDocumentPayload,
  FumettoComicSetFormatPayload,
  FumettoComicSetMetaPayload,
  FumettoComicSetStylePayload,
  FumettoComicSetThemePayload,
  FumettoComicValidatePayload,
  FumettoCommandIssue,
  FumettoCommandMeta,
  FumettoCommandPayloadMap,
  FumettoCommandResult,
  FumettoCommandResultDataMap,
  FumettoCommandSource,
  FumettoCommandType,
  FumettoExportJsonPayload,
  FumettoExportPdfPayload,
  FumettoExportPngPayload,
  FumettoExportSvgPayload,
  FumettoHistoryCommitPayload,
  FumettoHistoryStepsPayload,
  FumettoKnownCommandType,
  FumettoOptionalPageRefPayload,
  FumettoPageApplyRecipePayload,
  FumettoPageCreatePayload,
  FumettoPageDuplicatePayload,
  FumettoPageRefPayload,
  FumettoPageReorderPayload,
  FumettoPageUpdatePayload,
  FumettoPanelRefPayload,
  FumettoPanelSelectPayload,
  FumettoPanelSetBleedPayload,
  FumettoPanelSetFilterPayload,
  FumettoPanelSetImagePayload,
  FumettoPanelSetSplitRatioPayload,
  FumettoPanelSplitPayload,
  FumettoPanelUpdatePayload,
  FumettoPlaybackSeekPayload,
  FumettoPlaybackSetOptionsPayload,
  FumettoPlaybackStatusResult,
  FumettoScreenshotResult,
  FumettoStickerCreatePayload,
  FumettoStickerDeletePayload,
  FumettoStickerUpdatePayload,
  FumettoThemeSummary,
  FumettoUnsubscribe,
  FumettoViewScreenshotPayload,
  FumettoViewSetLocalePayload,
  FumettoViewSetReadOnlyPayload,
  FumettoViewSetToolPayload,
  FumettoViewSetZoomPayload,
} from "./types";
import {
  AgenticCommandError,
  createIssue,
  resolveInsertIndex1,
  resolvePagePanelsLtr,
  resolvePageRef,
  resolvePanelRef,
  toJsonSafe,
  toOneBasedIndex,
  toZeroBasedIndex,
  validateCommandPayload,
} from "./validators";

enablePatches();

const FALLBACK_PNG_1X1_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6i8AAAAASUVORK5CYII=";

const FALLBACK_PDF_DATA_URL =
  "data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iaiA8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmogPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFtdIC9Db3VudCAwID4+CmVuZG9iagp0cmFpbGVyIDw8IC9Sb290IDEgMCBSID4+CiUlRU9GCg==";

const ACTIONABLE_QA_CODES = new Set<QaIssue["code"]>([
  "disallowedFont",
  "diacriticCorruption",
  "bubbleOverlap",
  "bubbleOverflow",
  "contrastFail",
  "outOfBounds",
  "textTooSmall",
  "tailDisconnected",
  "invalidFrameTree",
]);

interface HistoryEntry {
  patches: Patch[];
  inversePatches: Patch[];
  label?: string;
  timestamp: number;
  source: FumettoCommandSource;
  coalesceKey?: string;
}

interface InternalSnapshot {
  document: FumettoDocument;
  comicStoreSnapshot?: ComicStoreFullSnapshot;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  pendingPatches: Patch[];
  pendingInversePatches: Patch[];
  documentVersion: number;
  activePageIndex0: number;
  activePageId: string | null;
  selectedPanelId: string | null;
  selectedBubbleIds: string[];
  selectedStickerId: string | null;
}

export interface FumettoPlaybackAdapter {
  open?: (pageId: string) => void | Promise<void>;
  close?: () => void | Promise<void>;
  play?: () => void | Promise<void>;
  pause?: () => void | Promise<void>;
  seek?: (target: { timeMs?: number; panelId?: string; beatIndex?: number }) =>
    | { currentMs: number; totalDurationMs: number }
    | Promise<{ currentMs: number; totalDurationMs: number }>;
  setOptions?: (options: Partial<PlaybackOptions>) => PlaybackOptions | Promise<PlaybackOptions>;
  getStatus?: () => FumettoPlaybackStatusResult;
}

export interface FumettoExportAdapter {
  screenshot?: (
    page: ComicPage,
    options: { mimeType: "image/png" | "image/webp"; scale: number },
  ) => Promise<FumettoScreenshotResult>;
  svg?: (
    page: ComicPage,
    options: { includeBubbles: boolean; coloringMode: boolean },
  ) => Promise<{ content: string; width: number; height: number }>;
  png?: (
    page: ComicPage,
    options: { scale: number; includeBubbles: boolean; coloringMode: boolean },
  ) => Promise<{ dataUrl: string; width: number; height: number }>;
  pdf?: (
    doc: FumettoDocument,
    options: { coloringMode: boolean; includeBubbles: boolean },
  ) => Promise<{ dataUrl: string; pageCount: number; filename: string }>;
}

export interface CreateAgenticApiOptions {
  initialDocument?: FumettoDocument;
  /** Optional single-source-of-truth ComicStore sharing document state and infinite undo/redo history. */
  comicStore?: StoreApi<ComicStore>;
  /** Optional hook wrapping writes to `comicStore` (e.g. for host onChange echo suppression). */
  wrapStoreWrite?: <T>(fn: () => T) => T;
  getDocument?: () => FumettoDocument;
  setDocument?: (
    doc: FumettoDocument,
    meta?: { source?: FumettoCommandSource; label?: string; commit?: boolean },
  ) => void;
  uiStore?: StoreApi<UiStore>;
  initialLocale?: FumettoLocale;
  initialReadOnly?: boolean;
  onLocaleChange?: (locale: FumettoLocale) => void | Promise<void>;
  playbackAdapter?: FumettoPlaybackAdapter;
  exportAdapter?: FumettoExportAdapter;
  onDocumentChange?: (doc: FumettoDocument, changedPageIds: string[]) => void;
}

interface CommandContext {
  meta: FumettoCommandMeta;
  source: FumettoCommandSource;
  markChangedPages: (pageIds: string[]) => void;
  mutateDocument: (recipe: (draft: FumettoDocument) => void, label?: string) => boolean;
  setWholeDocument: (nextDoc: FumettoDocument, label?: string) => void;
  markSelectionChanged: () => void;
  markPlaybackChanged: () => void;
  addWarnings: (issues: FumettoCommandIssue[]) => void;
}

interface RegisteredCommand {
  mutates: boolean;
  handler: (payload: unknown, ctx: CommandContext) => unknown | Promise<unknown>;
}

function createDefaultDocument(locale: FumettoLocale = "en"): FumettoDocument {
  return buildComicFromRecipe({
    recipeId: "explainer-4",
    title: "Untitled Comic",
    locale,
    seedPrefix: `comic-${nanoid(6)}`,
  });
}

function cloneHistoryEntry(entry: HistoryEntry): HistoryEntry {
  return {
    patches: entry.patches.map((p) => ({ ...p, path: [...p.path] })),
    inversePatches: entry.inversePatches.map((p) => ({ ...p, path: [...p.path] })),
    ...(entry.label !== undefined ? { label: entry.label } : {}),
    timestamp: entry.timestamp,
    source: entry.source,
    ...(entry.coalesceKey !== undefined ? { coalesceKey: entry.coalesceKey } : {}),
  };
}

function qaIssuesToCommandWarnings(issues: readonly QaIssue[]): FumettoCommandIssue[] {
  return issues
    .filter((issue) => ACTIONABLE_QA_CODES.has(issue.code))
    .map((issue) =>
      createIssue(
        issue.severity === "error" ? "QA_ERROR" : "QA_WARNING",
        `[${issue.code}] ${issue.message}`,
        issue.bubbleId ?? issue.panelId ?? issue.pageId,
        true,
      ),
    );
}

function findParentSplitOfLeaf(
  root: FrameNode,
  panelId: string,
): { parent: FrameSplitNode; side: "first" | "second" } | null {
  if (root.kind === "leaf") return null;
  if (root.first.kind === "leaf" && root.first.panelId === panelId) {
    return { parent: root, side: "first" };
  }
  if (root.second.kind === "leaf" && root.second.panelId === panelId) {
    return { parent: root, side: "second" };
  }
  return (
    findParentSplitOfLeaf(root.first, panelId) ?? findParentSplitOfLeaf(root.second, panelId)
  );
}

function replaceSplitNode(
  root: FrameNode,
  splitId: string,
  replacement: FrameNode,
): FrameNode {
  if (root.kind === "leaf") return root;
  if (root.id === splitId) return replacement;
  const nextFirst = replaceSplitNode(root.first, splitId, replacement);
  const nextSecond = replaceSplitNode(root.second, splitId, replacement);
  if (nextFirst === root.first && nextSecond === root.second) return root;
  return {
    ...root,
    first: nextFirst,
    second: nextSecond,
  };
}

function remapPageForDuplicate(source: ComicPage): ComicPage {
  const newPageId = `page-${nanoid(8)}`;
  const panelIdMap = new Map<string, string>();
  const nextPanels: Record<string, ComicPanel> = {};

  for (const [oldId, panel] of Object.entries(source.panels)) {
    const nextId = `panel-${nanoid(8)}`;
    panelIdMap.set(oldId, nextId);
    nextPanels[nextId] = {
      ...panel,
      id: nextId,
      imageTransform: { ...panel.imageTransform },
      ...(panel.characterIds ? { characterIds: [...panel.characterIds] } : {}),
    };
  }

  const cloneTree = (node: FrameNode): FrameNode => {
    if (node.kind === "leaf") {
      return {
        kind: "leaf",
        id: `leaf-${nanoid(8)}`,
        panelId: panelIdMap.get(node.panelId) ?? node.panelId,
        ...(node.bleed ? { bleed: { ...node.bleed } } : {}),
      };
    }
    return {
      kind: "split",
      id: `split-${nanoid(8)}`,
      direction: node.direction,
      ratio: node.ratio,
      ...(node.slant !== undefined ? { slant: node.slant } : {}),
      ...(node.gutter !== undefined ? { gutter: node.gutter } : {}),
      first: cloneTree(node.first),
      second: cloneTree(node.second),
    };
  };

  return {
    id: newPageId,
    ...(source.title ? { title: source.title } : {}),
    backgroundColor: source.backgroundColor,
    margin: source.margin,
    gutter: source.gutter,
    ...(source.layoutId ? { layoutId: source.layoutId } : {}),
    frameTree: cloneTree(source.frameTree),
    panels: nextPanels,
    bubbles: source.bubbles.map((b) => ({
      ...b,
      id: `bubble-${nanoid(8)}`,
      ...(b.panelId ? { panelId: panelIdMap.get(b.panelId) ?? b.panelId } : {}),
      ...(b.tail ? { tail: { ...b.tail } } : {}),
    })),
    stickers: source.stickers.map((s) => ({
      ...s,
      id: `sticker-${nanoid(8)}`,
      ...(s.panelId ? { panelId: panelIdMap.get(s.panelId) ?? s.panelId } : {}),
    })),
    inkStrokes: source.inkStrokes.map((st) => ({
      ...st,
      id: `ink-${nanoid(8)}`,
      ...(st.panelId ? { panelId: panelIdMap.get(st.panelId) ?? st.panelId } : {}),
      points: st.points.map((pt) => [...pt] as [number, number, number?]),
    })),
  };
}

export function createAgenticApi(options: CreateAgenticApiOptions = {}): FumettoAgentApi {
  const comicStore = options.comicStore;
  let internalDoc: FumettoDocument = options.initialDocument
    ? cloneDocument(options.initialDocument)
    : comicStore
      ? cloneDocument(comicStore.getState().document)
      : options.getDocument
        ? cloneDocument(options.getDocument())
        : createDefaultDocument(options.initialLocale ?? "en");

  const uiStore: StoreApi<UiStore> =
    options.uiStore ??
    createUiStore({
      locale: options.initialLocale ?? internalDoc.locale,
      readOnly: options.initialReadOnly ?? false,
      activePageIndex: 0,
      activePageId: internalDoc.pages[0]?.id ?? null,
    });

  // Sync initial activePageId if missing
  if (!uiStore.getState().activePageId && internalDoc.pages[0]) {
    uiStore.getState().setActivePageId(internalDoc.pages[0].id);
  }

  let documentVersion = 0;
  let snapshotCounter = 0;
  let destroyed = false;
  let undoStack: HistoryEntry[] = [];
  let redoStack: HistoryEntry[] = [];
  let pendingPatches: Patch[] = [];
  let pendingInversePatches: Patch[] = [];

  // Default headless playback state (overridden when playbackAdapter is supplied)
  const playbackState: FumettoPlaybackStatusResult = {
    active: false,
    playing: false,
    currentMs: 0,
    totalDurationMs: 6000,
    pageId: internalDoc.pages[0]?.id,
    options: {
      teacherDiscussionMode: true,
      spotlightZoom: true,
      speed: 1,
      reducedMotion: false,
      showPenCursor: true,
    },
  };

  const listeners = new Set<FumettoBridgeListener>();
  const registry = new Map<FumettoKnownCommandType, RegisteredCommand>();
  let executionQueue: Promise<unknown> = Promise.resolve();

  const unsubscribeAiPageInsertEvents = subscribeFumettoAiPageInsertEvents((event) => {
    if (destroyed || listeners.size === 0) return;
    emit({
      type: event.type,
      documentVersion: getDocumentVersion(),
      data: event.data,
    });
  });

  function runStoreWrite<T>(fn: () => T): T {
    return options.wrapStoreWrite ? options.wrapStoreWrite(fn) : fn();
  }

  function getDoc(): FumettoDocument {
    if (comicStore) {
      internalDoc = comicStore.getState().document;
      return internalDoc;
    }
    if (options.getDocument) {
      internalDoc = options.getDocument();
    }
    return internalDoc;
  }

  function getDocumentVersion(): number {
    return comicStore ? comicStore.getState().documentVersion : documentVersion;
  }

  function getHistoryStatus(): {
    canUndo: boolean;
    canRedo: boolean;
    undoCount: number;
    redoCount: number;
    documentVersion: number;
  } {
    if (comicStore) {
      const state = comicStore.getState();
      return {
        canUndo: state.canUndo,
        canRedo: state.canRedo,
        undoCount: state.undoCount,
        redoCount: state.redoCount,
        documentVersion: state.documentVersion,
      };
    }
    return {
      canUndo: undoStack.length > 0 || pendingPatches.length > 0,
      canRedo: redoStack.length > 0,
      undoCount: undoStack.length,
      redoCount: redoStack.length,
      documentVersion,
    };
  }

  function writeDoc(nextDoc: FumettoDocument, meta?: { source?: FumettoCommandSource; label?: string; commit?: boolean }): void {
    internalDoc = nextDoc;
    if (options.setDocument) {
      options.setDocument(nextDoc, meta);
    }
  }

  function getActivePageIndex0(): number {
    const doc = getDoc();
    const ui = uiStore.getState();
    if (ui.activePageId) {
      const idx = doc.pages.findIndex((p) => p.id === ui.activePageId);
      if (idx >= 0) return idx;
    }
    return Math.max(0, Math.min(Math.max(0, doc.pages.length - 1), ui.activePageIndex));
  }

  function syncActivePage(index0: number): void {
    const doc = getDoc();
    const clamped = Math.max(0, Math.min(Math.max(0, doc.pages.length - 1), index0));
    const pageId = doc.pages[clamped]?.id ?? null;
    uiStore.setState({
      activePageIndex: clamped,
      activePageId: pageId,
    });
  }

  function emit(event: FumettoBridgeEvent): void {
    for (const listener of Array.from(listeners)) {
      try {
        listener(event);
      } catch {
        // Isolate host listener exceptions from bridge execution
      }
    }
  }

  function takeSnapshot(): InternalSnapshot {
    const ui = uiStore.getState();
    return {
      document: cloneDocument(getDoc()),
      ...(comicStore ? { comicStoreSnapshot: comicStore.getState().takeFullSnapshot() } : {}),
      undoStack: comicStore ? [] : undoStack.map(cloneHistoryEntry),
      redoStack: comicStore ? [] : redoStack.map(cloneHistoryEntry),
      pendingPatches: comicStore ? [] : pendingPatches.map((p) => ({ ...p, path: [...p.path] })),
      pendingInversePatches: comicStore
        ? []
        : pendingInversePatches.map((p) => ({ ...p, path: [...p.path] })),
      documentVersion: getDocumentVersion(),
      activePageIndex0: getActivePageIndex0(),
      activePageId: ui.activePageId,
      selectedPanelId: ui.selectedPanelId,
      selectedBubbleIds: [...ui.selectedBubbleIds],
      selectedStickerId: ui.selectedStickerId,
    };
  }

  function restoreSnapshot(snap: InternalSnapshot): void {
    if (comicStore && snap.comicStoreSnapshot) {
      runStoreWrite(() => {
        comicStore.getState().restoreFullSnapshot(snap.comicStoreSnapshot!);
      });
      internalDoc = comicStore.getState().document;
    } else {
      writeDoc(cloneDocument(snap.document), { commit: false });
      undoStack = snap.undoStack.map(cloneHistoryEntry);
      redoStack = snap.redoStack.map(cloneHistoryEntry);
      pendingPatches = snap.pendingPatches.map((p) => ({ ...p, path: [...p.path] }));
      pendingInversePatches = snap.pendingInversePatches.map((p) => ({ ...p, path: [...p.path] }));
      documentVersion = snap.documentVersion;
    }
    uiStore.setState({
      activePageIndex: snap.activePageIndex0,
      activePageId: snap.activePageId,
      selectedPanelId: snap.selectedPanelId,
      selectedBubbleIds: [...snap.selectedBubbleIds],
      selectedStickerId: snap.selectedStickerId,
    });
  }

  function recordPatches(
    patches: Patch[],
    inversePatches: Patch[],
    meta: FumettoCommandMeta,
    fallbackLabel?: string,
  ): void {
    if (patches.length === 0 && inversePatches.length === 0) return;

    const source: FumettoCommandSource = meta.source ?? "agent";
    const label = meta.label ?? fallbackLabel;

    if (meta.commit === false) {
      pendingPatches.push(...patches);
      pendingInversePatches = [...inversePatches, ...pendingInversePatches];
      return;
    }

    const combinedPatches = [...pendingPatches, ...patches];
    const combinedInverse = [...inversePatches, ...pendingInversePatches];
    pendingPatches = [];
    pendingInversePatches = [];

    const top = undoStack[undoStack.length - 1];
    if (meta.coalesceKey && top && top.coalesceKey === meta.coalesceKey) {
      top.patches.push(...combinedPatches);
      top.inversePatches = [...combinedInverse, ...top.inversePatches];
      top.timestamp = Date.now();
      if (label) top.label = label;
    } else {
      undoStack.push({
        patches: combinedPatches,
        inversePatches: combinedInverse,
        ...(label ? { label } : {}),
        timestamp: Date.now(),
        source,
        ...(meta.coalesceKey ? { coalesceKey: meta.coalesceKey } : {}),
      });
    }
    redoStack = [];
  }

  function register<TType extends FumettoKnownCommandType>(
    type: TType,
    handler: (
      payload: FumettoCommandPayloadMap[TType],
      ctx: CommandContext,
    ) => FumettoCommandResultDataMap[TType] | Promise<FumettoCommandResultDataMap[TType]>,
    config: { mutates: boolean },
  ): void {
    registry.set(type, {
      mutates: config.mutates,
      handler: handler as RegisteredCommand["handler"],
    });
  }

  function applyClearPageOp(
    op: Extract<FumettoComicOperation, { op: "clearPage" }>,
    ctx: CommandContext,
  ): string {
    const doc = getDoc();
    const resolved = resolvePageRef(doc, op.pageRef, getActivePageIndex0());
    ctx.mutateDocument((draft) => {
      const page = draft.pages[resolved.index0];
      page.bubbles = [];
      page.stickers = [];
      page.inkStrokes = [];
      for (const panel of Object.values(page.panels)) {
        delete panel.caption;
        delete panel.captionPosition;
        delete panel.placeholderPrompt;
        if (!op.keepImages) {
          delete panel.imageUrl;
          delete panel.imagePrompt;
          delete panel.altText;
          panel.imageTransform = { x: 0, y: 0, scale: 1, rotation: 0 };
        }
      }
    }, "clearPage");
    ctx.markChangedPages([resolved.page.id]);
    return resolved.page.id;
  }

  // =========================================================================
  // 1. comic.* commands
  // =========================================================================

  register(
    "comic.get",
    (payload?: FumettoComicReadOptions) => {
      return buildCompactComicSummary(getDoc(), {
        ...payload,
        activePageIndex0: getActivePageIndex0(),
        documentVersion: getDocumentVersion(),
      });
    },
    { mutates: false },
  );

  register(
    "comic.apply",
    async (payload: FumettoComicApplyPayload, ctx) => {
      const changedPageIds = new Set<string>();
      const createdIds: Record<string, string> = {};
      let applied = 0;

      const subCtx: CommandContext = {
        ...ctx,
        meta: { ...ctx.meta, commit: false },
        markChangedPages: (ids) => {
          for (const id of ids) changedPageIds.add(id);
          ctx.markChangedPages(ids);
        },
      };

      for (let i = 0; i < payload.operations.length; i++) {
        const op = payload.operations[i];
        if (op.op === "clearPage") {
          const pageId = applyClearPageOp(op, subCtx);
          changedPageIds.add(pageId);
          applied++;
          continue;
        }

        const subCommands = expandComicApplyOperations([op]);
        for (const subCmd of subCommands) {
          const knownType = subCmd.type as FumettoKnownCommandType;
          const entry = registry.get(knownType);
          if (!entry) {
            throw new AgenticCommandError(
              createIssue("UNKNOWN_COMMAND", `Unknown operation command "${subCmd.type}".`),
            );
          }
          const validated = validateCommandPayload(knownType, subCmd.payload);
          if (!validated.ok) {
            throw new AgenticCommandError(
              validated.issues.map((issue) => ({
                ...issue,
                path: issue.path ? `operations[${i}].${issue.path}` : `operations[${i}]`,
              })),
            );
          }
          const data = (await entry.handler(validated.value, subCtx)) as Record<string, unknown>;
          if (op.op === "page" && typeof data?.pageId === "string") {
            createdIds[op.id ?? `page_${i}`] = data.pageId;
          } else if (op.op === "character" && data?.character && typeof (data.character as CharacterSheet).id === "string") {
            createdIds[op.id ?? `character_${i}`] = (data.character as CharacterSheet).id;
          } else if (op.op === "bubble" && typeof data?.bubbleId === "string") {
            createdIds[op.id ?? `bubble_${i}`] = data.bubbleId;
          } else if (op.op === "sticker" && typeof data?.stickerId === "string") {
            createdIds[op.id ?? `sticker_${i}`] = data.stickerId;
          }
        }
        applied++;
      }

      // Commit the accumulated operations as one undo entry if caller wants commit
      if (ctx.meta.commit !== false) {
        if (comicStore) {
          if (comicStore.getState().hasPendingHistory) {
            runStoreWrite(() => {
              comicStore.getState().commitPendingHistory({
                label: ctx.meta.label ?? "comic.apply",
                source: ctx.source,
                coalesceKey: ctx.meta.coalesceKey,
                coalesceWindowMs: ctx.meta.coalesceKey ? Number.MAX_SAFE_INTEGER : undefined,
              });
            });
          }
        } else if (pendingPatches.length > 0 || pendingInversePatches.length > 0) {
          const batchPatches = pendingPatches;
          const batchInverse = pendingInversePatches;
          pendingPatches = [];
          pendingInversePatches = [];
          recordPatches(batchPatches, batchInverse, ctx.meta, "comic.apply");
        }
      }

      const qa = payload.runQa ? runDocumentQa(getDoc()) : undefined;
      if (qa && qa.issues.length > 0) {
        ctx.addWarnings(qaIssuesToCommandWarnings(qa.issues));
      }

      return {
        applied,
        changedPageIds: Array.from(changedPageIds),
        createdIds,
        ...(qa ? { qa } : {}),
      };
    },
    { mutates: true },
  );

  register(
    "comic.getDocument",
    () => {
      return cloneDocument(getDoc());
    },
    { mutates: false },
  );

  register(
    "comic.setDocument",
    (payload: FumettoComicSetDocumentPayload, ctx) => {
      const next = cloneDocument(payload.document);
      ctx.setWholeDocument(next, "comic.setDocument");
      syncActivePage(0);
      uiStore.getState().clearSelection();
      ctx.markSelectionChanged();
      ctx.markChangedPages(next.pages.map((p) => p.id));
      return {
        id: next.id,
        pageCount: next.pages.length,
      };
    },
    { mutates: true },
  );

  register(
    "comic.setMeta",
    async (payload: FumettoComicSetMetaPayload, ctx) => {
      ctx.mutateDocument((draft) => {
        if (payload.title !== undefined) draft.title = payload.title;
        if (payload.description !== undefined) draft.description = payload.description;
        if (payload.subject !== undefined) draft.subject = payload.subject;
        if (payload.gradeLevel !== undefined) draft.gradeLevel = payload.gradeLevel;
        if (payload.locale !== undefined) draft.locale = payload.locale;
      }, "comic.setMeta");

      if (payload.locale !== undefined) {
        uiStore.getState().setLocale(payload.locale);
        if (options.onLocaleChange) {
          await options.onLocaleChange(payload.locale);
        }
      }

      const doc = getDoc();
      return {
        title: doc.title,
        locale: doc.locale,
        ...(doc.subject !== undefined ? { subject: doc.subject } : {}),
        ...(doc.gradeLevel !== undefined ? { gradeLevel: doc.gradeLevel } : {}),
      };
    },
    { mutates: true },
  );

  register(
    "comic.setStyle",
    (payload: FumettoComicSetStylePayload, ctx) => {
      ctx.mutateDocument((draft) => {
        Object.assign(draft.styleOptions, payload.patch);
      }, "comic.setStyle");
      const doc = getDoc();
      ctx.markChangedPages(doc.pages.map((p) => p.id));
      return { styleOptions: { ...doc.styleOptions } };
    },
    { mutates: true },
  );

  register(
    "comic.setTheme",
    (payload: FumettoComicSetThemePayload, ctx) => {
      const theme = getComicTheme(payload.themeId);
      ctx.mutateDocument((draft) => {
        draft.themeId = theme.id;
        draft.styleOptions.borderStyle = theme.borderStyle;
        draft.styleOptions.borderWidth = theme.borderWidth;
        draft.styleOptions.borderColor = theme.borderColor;
        draft.styleOptions.defaultFontFamily = theme.defaultFontFamily;
        draft.styleOptions.defaultFontSize = theme.defaultFontSize;
        if (theme.forceColoringMode) {
          draft.styleOptions.coloringMode = true;
        }
        for (const page of draft.pages) {
          page.backgroundColor = theme.pageBg;
        }
      }, "comic.setTheme");
      const doc = getDoc();
      ctx.markChangedPages(doc.pages.map((p) => p.id));
      return { themeId: doc.themeId };
    },
    { mutates: true },
  );

  register(
    "comic.setFormat",
    (payload: FumettoComicSetFormatPayload, ctx) => {
      const spec = getPageFormat(payload.format);
      ctx.mutateDocument((draft) => {
        draft.format = spec.id;
      }, "comic.setFormat");
      const doc = getDoc();
      ctx.markChangedPages(doc.pages.map((p) => p.id));
      return { format: spec.id, width: spec.width, height: spec.height };
    },
    { mutates: true },
  );

  register(
    "comic.compose",
    (payload: FumettoComicComposePayload, ctx) => {
      const hasComicRecipe = Boolean(getComicRecipe(payload.recipeId));
      const hasLayoutRecipe = Boolean(getLayoutRecipe(payload.recipeId));
      if (!hasComicRecipe && !hasLayoutRecipe) {
        throw new AgenticCommandError(
          createIssue(
            "NOT_FOUND",
            `Unknown recipeId "${payload.recipeId}". Call recipes.catalog to inspect valid recipe IDs.`,
            "recipeId",
          ),
        );
      }

      const currentDoc = getDoc();
      const composed = buildComicFromRecipe({
        recipeId: payload.recipeId,
        title: payload.title,
        description: payload.description,
        subject: payload.subject,
        gradeLevel: payload.gradeLevel,
        locale: payload.locale ?? currentDoc.locale,
        format: payload.format,
        themeId: payload.themeId,
        layoutId: payload.layoutId,
        styleOptions: payload.styleOptions,
        characters: payload.characters,
        panels: payload.panels,
        pageTitle: payload.pageTitle,
        seedPrefix: `comic-${nanoid(6)}`,
      });
      composed.id = currentDoc.id;

      ctx.setWholeDocument(composed, "comic.compose");
      syncActivePage(0);
      uiStore.getState().clearSelection();
      ctx.markSelectionChanged();

      const page = composed.pages[0];
      ctx.markChangedPages([page.id]);

      const format = getPageFormat(composed.format);
      const panelIds = resolvePagePanelsLtr(page, format).map((g) => g.panelId);
      const bubbleIds = page.bubbles.map((b) => b.id);
      if (Array.isArray(payload.panels) && payload.panels.length > panelIds.length) {
        const droppedCount = payload.panels.length - panelIds.length;
        ctx.addWarnings([
          createIssue(
            "QA_WARNING",
            `Layout "${page.layoutId ?? payload.layoutId ?? payload.recipeId}" has ${panelIds.length} panel(s), so ${droppedCount} extra panel(s) from panels[] were omitted.`,
            "panels",
            true,
          ),
        ]);
      }
      const qa: QaReport =
        payload.runQa === false
          ? { ok: true, errorCount: 0, warningCount: 0, issues: [] }
          : runDocumentQa(composed);

      if (qa.issues.length > 0) {
        ctx.addWarnings(qaIssuesToCommandWarnings(qa.issues));
      }

      return {
        pageId: page.id,
        panelIds,
        bubbleIds,
        qa,
      };
    },
    { mutates: true },
  );

  register(
    "comic.validate",
    (payload?: FumettoComicValidatePayload) => {
      const doc = getDoc();
      if (payload?.pageRef !== undefined) {
        const resolved = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
        const issues = runPageQa(
          resolved.page,
          getPageFormat(doc.format),
          doc.styleOptions,
          resolved.index1,
        );
        const errorCount = issues.filter((i) => i.severity === "error").length;
        const warningCount = issues.length - errorCount;
        return {
          ok: errorCount === 0,
          errorCount,
          warningCount,
          issues,
        };
      }
      return runDocumentQa(doc);
    },
    { mutates: false },
  );

  // =========================================================================
  // 2. pages.* commands
  // =========================================================================

  register(
    "pages.list",
    () => {
      const doc = getDoc();
      return {
        pages: doc.pages.map((page, idx) => buildCompactPageHeader(page, idx + 1, 200)),
      };
    },
    { mutates: false },
  );

  register(
    "pages.get",
    (payload: FumettoPageRefPayload) => {
      const doc = getDoc();
      const resolved = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      return buildCompactPageSummary(
        resolved.page,
        getPageFormat(doc.format),
        doc.styleOptions,
        resolved.index1,
      );
    },
    { mutates: false },
  );

  register(
    "pages.create",
    (payload?: FumettoPageCreatePayload, ctx?: CommandContext) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const defaultRecipeId = format.width > format.height ? "grid-2x2" : "grid-2x3";
      const rawRecipeId = payload?.recipeId ?? defaultRecipeId;
      const resolvedLayout =
        getLayoutRecipe(rawRecipeId) ??
        (() => {
          const comicRecipe = getComicRecipe(rawRecipeId);
          return comicRecipe ? getLayoutRecipe(comicRecipe.layoutId) : undefined;
        })();
      if (!resolvedLayout) {
        throw new AgenticCommandError(
          createIssue("NOT_FOUND", `Unknown layout recipeId "${rawRecipeId}".`, "recipeId"),
        );
      }
      const recipeId = resolvedLayout.id;

      const insertIdx0 = resolveInsertIndex1(payload?.insertAt, doc.pages.length, "insertAt");
      const pageId = payload?.id ?? `page-${nanoid(8)}`;
      const page = buildPageFromRecipe({
        pageId,
        pageTitle: payload?.title,
        layoutId: recipeId,
        format,
        themeId: doc.themeId,
        styleOptions: doc.styleOptions,
        seedPrefix: pageId,
      });
      if (payload?.backgroundColor !== undefined) page.backgroundColor = payload.backgroundColor;
      if (payload?.margin !== undefined) page.margin = payload.margin;
      if (payload?.gutter !== undefined) page.gutter = payload.gutter;

      ctx!.mutateDocument((draft) => {
        draft.pages.splice(insertIdx0, 0, page);
      }, "pages.create");

      ctx!.markChangedPages([page.id]);
      const panelIds = resolvePagePanelsLtr(page, format).map((g) => g.panelId);
      return {
        pageId: page.id,
        pageIndex: toOneBasedIndex(insertIdx0),
        panelIds,
      };
    },
    { mutates: true },
  );

  register(
    "pages.update",
    (payload: FumettoPageUpdatePayload, ctx) => {
      const doc = getDoc();
      const resolved = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      ctx.mutateDocument((draft) => {
        const page = draft.pages[resolved.index0];
        if (payload.title !== undefined) page.title = payload.title;
        if (payload.backgroundColor !== undefined) page.backgroundColor = payload.backgroundColor;
        if (payload.margin !== undefined) page.margin = payload.margin;
        if (payload.gutter !== undefined) page.gutter = payload.gutter;
      }, "pages.update");
      ctx.markChangedPages([resolved.page.id]);
      return { pageId: resolved.page.id };
    },
    { mutates: true },
  );

  register(
    "pages.delete",
    (payload: FumettoPageRefPayload, ctx) => {
      const doc = getDoc();
      if (doc.pages.length <= 1) {
        throw new AgenticCommandError(
          createIssue("INVALID_PAYLOAD", "Cannot delete the last remaining page in a comic.", "pageRef"),
        );
      }
      const resolved = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      ctx.mutateDocument((draft) => {
        draft.pages.splice(resolved.index0, 1);
      }, "pages.delete");

      const nextDoc = getDoc();
      const currentIdx = getActivePageIndex0();
      if (currentIdx >= nextDoc.pages.length || uiStore.getState().activePageId === resolved.page.id) {
        syncActivePage(Math.min(resolved.index0, nextDoc.pages.length - 1));
        ctx.markSelectionChanged();
      }
      ctx.markChangedPages([resolved.page.id]);
      return {
        deletedPageId: resolved.page.id,
        remainingPages: nextDoc.pages.length,
      };
    },
    { mutates: true },
  );

  register(
    "pages.duplicate",
    (payload?: FumettoPageDuplicatePayload, ctx?: CommandContext) => {
      const doc = getDoc();
      const resolved = resolvePageRef(doc, payload?.pageRef, getActivePageIndex0());
      const insertIdx0 =
        payload?.insertAt !== undefined
          ? resolveInsertIndex1(payload.insertAt, doc.pages.length, "insertAt")
          : resolved.index0 + 1;
      const duplicated = remapPageForDuplicate(resolved.page);

      ctx!.mutateDocument((draft) => {
        draft.pages.splice(insertIdx0, 0, duplicated);
      }, "pages.duplicate");

      ctx!.markChangedPages([duplicated.id]);
      return {
        pageId: duplicated.id,
        pageIndex: toOneBasedIndex(insertIdx0),
      };
    },
    { mutates: true },
  );

  register(
    "pages.reorder",
    (payload: FumettoPageReorderPayload, ctx) => {
      const doc = getDoc();
      const resolved = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const targetIdx0 = toZeroBasedIndex(payload.toIndex, doc.pages.length, "toIndex", "toIndex");
      ctx.mutateDocument((draft) => {
        const [moved] = draft.pages.splice(resolved.index0, 1);
        draft.pages.splice(targetIdx0, 0, moved);
      }, "pages.reorder");

      const nextDoc = getDoc();
      const activeId = uiStore.getState().activePageId;
      if (activeId) {
        const newActiveIdx = nextDoc.pages.findIndex((p) => p.id === activeId);
        if (newActiveIdx >= 0) syncActivePage(newActiveIdx);
      }
      ctx.markChangedPages(nextDoc.pages.map((p) => p.id));
      return { pageIds: nextDoc.pages.map((p) => p.id) };
    },
    { mutates: true },
  );

  register(
    "pages.applyRecipe",
    (payload: FumettoPageApplyRecipePayload, ctx) => {
      const recipe =
        getLayoutRecipe(payload.recipeId) ??
        (() => {
          const comicRecipe = getComicRecipe(payload.recipeId);
          return comicRecipe ? getLayoutRecipe(comicRecipe.layoutId) : undefined;
        })();
      if (!recipe) {
        throw new AgenticCommandError(
          createIssue("NOT_FOUND", `Unknown layout recipeId "${payload.recipeId}".`, "recipeId"),
        );
      }

      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const resolved = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const preservePanels = payload.preservePanels !== false;

      const oldGeos = resolvePagePanelsLtr(resolved.page, format);
      const oldPanelsOrdered = oldGeos
        .map((g) => resolved.page.panels[g.panelId])
        .filter((p): p is ComicPanel => Boolean(p));

      const seed = `${resolved.page.id}-${nanoid(4)}`;
      const { frameTree, panelIds } = recipe.buildFrameTree(seed);

      const nextPanels: Record<string, ComicPanel> = {};
      const oldToNewPanelId = new Map<string, string>();

      for (let i = 0; i < panelIds.length; i++) {
        const nextId = panelIds[i];
        const prev = preservePanels ? oldPanelsOrdered[i] : undefined;
        if (prev) {
          oldToNewPanelId.set(prev.id, nextId);
          nextPanels[nextId] = {
            ...prev,
            id: nextId,
            imageTransform: { ...prev.imageTransform },
            ...(prev.characterIds ? { characterIds: [...prev.characterIds] } : {}),
          };
        } else {
          nextPanels[nextId] = {
            id: nextId,
            imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
            filter: doc.styleOptions.coloringMode ? "coloring" : "none",
          };
        }
      }

      ctx.mutateDocument((draft) => {
        const page = draft.pages[resolved.index0];
        page.frameTree = frameTree;
        page.panels = nextPanels;
        page.layoutId = recipe.id;
        page.margin = recipe.defaultMargin;
        page.gutter = recipe.defaultGutter;
        if (preservePanels) {
          const fallbackPanelId = panelIds[panelIds.length - 1];
          for (const bubble of page.bubbles) {
            if (bubble.panelId) {
              bubble.panelId = oldToNewPanelId.get(bubble.panelId) ?? fallbackPanelId;
            }
          }
          for (const sticker of page.stickers) {
            if (sticker.panelId) {
              sticker.panelId = oldToNewPanelId.get(sticker.panelId) ?? fallbackPanelId;
            }
          }
        } else {
          page.bubbles = [];
          page.stickers = [];
          page.inkStrokes = [];
        }
      }, "pages.applyRecipe");

      ctx.markChangedPages([resolved.page.id]);
      const updatedPage = getDoc().pages[resolved.index0];
      const orderedPanelIds = resolvePagePanelsLtr(updatedPage, format).map((g) => g.panelId);
      return {
        pageId: resolved.page.id,
        recipeId: recipe.id,
        panelIds: orderedPanelIds,
      };
    },
    { mutates: true },
  );

  register(
    "pages.select",
    (payload: FumettoPageRefPayload, ctx) => {
      const doc = getDoc();
      const resolved = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      syncActivePage(resolved.index0);
      uiStore.getState().clearSelection();
      ctx.markSelectionChanged();
      return {
        pageId: resolved.page.id,
        pageIndex: resolved.index1,
      };
    },
    { mutates: false },
  );

  // =========================================================================
  // 3. panels.* commands
  // =========================================================================

  register(
    "panels.list",
    (payload?: FumettoOptionalPageRefPayload) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const resolved = resolvePageRef(doc, payload?.pageRef, getActivePageIndex0());
      const geometries = resolvePagePanelsLtr(resolved.page, format);
      const panels = geometries
        .map((geo, idx) => {
          const panel = resolved.page.panels[geo.panelId];
          return panel ? buildCompactPanelSummary(panel, geo.bounds, idx + 1, 200) : null;
        })
        .filter((p): p is NonNullable<typeof p> => p !== null);

      return {
        pageId: resolved.page.id,
        panels,
      };
    },
    { mutates: false },
  );

  register(
    "panels.get",
    (payload: FumettoPanelRefPayload) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const panelRes = resolvePanelRef(pageRes.page, format, payload.panelRef);
      return buildCompactPanelSummary(panelRes.panel, panelRes.geometry.bounds, panelRes.index1, 200);
    },
    { mutates: false },
  );

  register(
    "panels.update",
    (payload: FumettoPanelUpdatePayload, ctx) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const panelRes = resolvePanelRef(pageRes.page, format, payload.panelRef);

      ctx.mutateDocument((draft) => {
        const target = draft.pages[pageRes.index0].panels[panelRes.panel.id];
        const { imageTransform, ...rest } = payload.patch;
        Object.assign(target, rest);
        if (imageTransform) {
          target.imageTransform = {
            ...target.imageTransform,
            ...imageTransform,
          };
        }
      }, "panels.update");

      ctx.markChangedPages([pageRes.page.id]);
      return { pageId: pageRes.page.id, panelId: panelRes.panel.id };
    },
    { mutates: true },
  );

  register(
    "panels.setImage",
    (payload: FumettoPanelSetImagePayload, ctx) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const panelRes = resolvePanelRef(pageRes.page, format, payload.panelRef);

      ctx.mutateDocument((draft) => {
        const target = draft.pages[pageRes.index0].panels[panelRes.panel.id];
        target.imageUrl = payload.imageUrl;
        if (payload.imagePrompt !== undefined) target.imagePrompt = payload.imagePrompt;
        if (payload.altText !== undefined) target.altText = payload.altText;
        if (payload.filter !== undefined) target.filter = payload.filter;
        if (payload.imageTransform) {
          target.imageTransform = {
            ...target.imageTransform,
            ...payload.imageTransform,
          };
        }
      }, "panels.setImage");

      ctx.markChangedPages([pageRes.page.id]);
      return { pageId: pageRes.page.id, panelId: panelRes.panel.id, hasImage: true as const };
    },
    { mutates: true },
  );

  register(
    "panels.clearImage",
    (payload: FumettoPanelRefPayload, ctx) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const panelRes = resolvePanelRef(pageRes.page, format, payload.panelRef);

      ctx.mutateDocument((draft) => {
        const target = draft.pages[pageRes.index0].panels[panelRes.panel.id];
        delete target.imageUrl;
        delete target.imagePrompt;
        target.imageTransform = { x: 0, y: 0, scale: 1, rotation: 0 };
      }, "panels.clearImage");

      ctx.markChangedPages([pageRes.page.id]);
      return { pageId: pageRes.page.id, panelId: panelRes.panel.id, hasImage: false as const };
    },
    { mutates: true },
  );

  register(
    "panels.setFilter",
    (payload: FumettoPanelSetFilterPayload, ctx) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const panelRes = resolvePanelRef(pageRes.page, format, payload.panelRef);

      ctx.mutateDocument((draft) => {
        draft.pages[pageRes.index0].panels[panelRes.panel.id].filter = payload.filter;
      }, "panels.setFilter");

      ctx.markChangedPages([pageRes.page.id]);
      return { pageId: pageRes.page.id, panelId: panelRes.panel.id, filter: payload.filter };
    },
    { mutates: true },
  );

  register(
    "panels.split",
    (payload: FumettoPanelSplitPayload, ctx) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const panelRes = resolvePanelRef(pageRes.page, format, payload.panelRef);

      const newPanelId = `panel-${nanoid(8)}`;
      const newSplitId = `split-${nanoid(8)}`;
      const newLeafId = `leaf-${nanoid(8)}`;

      ctx.mutateDocument((draft) => {
        const page = draft.pages[pageRes.index0];
        page.frameTree = splitLeafNode(page.frameTree, panelRes.panel.id, {
          direction: payload.direction,
          ratio: payload.ratio ?? 0.5,
          slant: payload.slant,
          newPanelId,
          newSplitId,
          newLeafId,
        });
        page.panels[newPanelId] = {
          id: newPanelId,
          imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
          ...(panelRes.panel.backgroundColor
            ? { backgroundColor: panelRes.panel.backgroundColor }
            : {}),
          filter: panelRes.panel.filter ?? (draft.styleOptions.coloringMode ? "coloring" : "none"),
        };
      }, "panels.split");

      ctx.markChangedPages([pageRes.page.id]);
      return {
        pageId: pageRes.page.id,
        splitNodeId: newSplitId,
        panelIds: [panelRes.panel.id, newPanelId] as [string, string],
      };
    },
    { mutates: true },
  );

  register(
    "panels.merge",
    (payload: FumettoPanelRefPayload, ctx) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const panelRes = resolvePanelRef(pageRes.page, format, payload.panelRef);

      const parentInfo = findParentSplitOfLeaf(pageRes.page.frameTree, panelRes.panel.id);
      if (!parentInfo) {
        throw new AgenticCommandError(
          createIssue("INVALID_PAYLOAD", "Cannot merge the sole panel on a page.", "panelRef"),
        );
      }

      const sibling = parentInfo.side === "first" ? parentInfo.parent.second : parentInfo.parent.first;
      const keptLeaf = parentInfo.side === "first" ? parentInfo.parent.first : parentInfo.parent.second;

      if (sibling.kind !== "leaf" || keptLeaf.kind !== "leaf") {
        throw new AgenticCommandError(
          createIssue(
            "INVALID_PAYLOAD",
            `Panel "${panelRes.panel.id}" does not have a direct sibling leaf panel to merge with.`,
            "panelRef",
          ),
        );
      }

      const keptPanelId = keptLeaf.panelId;
      const removedPanelId = sibling.panelId;
      const mergedBleed =
        keptLeaf.bleed || sibling.bleed
          ? {
              ...(keptLeaf.bleed?.top || sibling.bleed?.top ? { top: true } : {}),
              ...(keptLeaf.bleed?.right || sibling.bleed?.right ? { right: true } : {}),
              ...(keptLeaf.bleed?.bottom || sibling.bleed?.bottom ? { bottom: true } : {}),
              ...(keptLeaf.bleed?.left || sibling.bleed?.left ? { left: true } : {}),
            }
          : undefined;

      ctx.mutateDocument((draft) => {
        const page = draft.pages[pageRes.index0];
        page.frameTree = replaceSplitNode(page.frameTree, parentInfo.parent.id, {
          kind: "leaf",
          id: keptLeaf.id,
          panelId: keptPanelId,
          ...(mergedBleed && Object.keys(mergedBleed).length > 0 ? { bleed: mergedBleed } : {}),
        });
        delete page.panels[removedPanelId];
        for (const bubble of page.bubbles) {
          if (bubble.panelId === removedPanelId) {
            bubble.panelId = keptPanelId;
          }
        }
        for (const sticker of page.stickers) {
          if (sticker.panelId === removedPanelId) {
            sticker.panelId = keptPanelId;
          }
        }
      }, "panels.merge");

      ctx.markChangedPages([pageRes.page.id]);
      return {
        pageId: pageRes.page.id,
        keptPanelId,
        removedPanelId,
      };
    },
    { mutates: true },
  );

  register(
    "panels.setSplitRatio",
    (payload: FumettoPanelSetSplitRatioPayload, ctx) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const node = findFrameNode(pageRes.page.frameTree, payload.splitId);
      if (!node || node.kind !== "split") {
        throw new AgenticCommandError(
          createIssue(
            "NOT_FOUND",
            `Split node "${payload.splitId}" was not found on page "${pageRes.page.id}".`,
            "splitId",
          ),
        );
      }

      ctx.mutateDocument((draft) => {
        const page = draft.pages[pageRes.index0];
        page.frameTree = updateSplitNode(page.frameTree, payload.splitId, {
          ratio: payload.ratio,
          ...(payload.slant !== undefined ? { slant: payload.slant } : {}),
          ...(payload.gutter !== undefined ? { gutter: payload.gutter } : {}),
        });
      }, "panels.setSplitRatio");

      const updatedNode = findFrameNode(getDoc().pages[pageRes.index0].frameTree, payload.splitId);
      const finalRatio = updatedNode && updatedNode.kind === "split" ? updatedNode.ratio : payload.ratio;
      ctx.markChangedPages([pageRes.page.id]);
      return {
        pageId: pageRes.page.id,
        splitId: payload.splitId,
        ratio: finalRatio,
      };
    },
    { mutates: true },
  );

  register(
    "panels.setBleed",
    (payload: FumettoPanelSetBleedPayload, ctx) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const panelRes = resolvePanelRef(pageRes.page, format, payload.panelRef);

      ctx.mutateDocument((draft) => {
        const page = draft.pages[pageRes.index0];
        page.frameTree = updateLeafBleed(page.frameTree, panelRes.panel.id, payload.bleed);
      }, "panels.setBleed");

      const updatedLeaf = findLeafByPanelId(getDoc().pages[pageRes.index0].frameTree, panelRes.panel.id);
      ctx.markChangedPages([pageRes.page.id]);
      return {
        pageId: pageRes.page.id,
        panelId: panelRes.panel.id,
        bleed: updatedLeaf?.bleed ?? {},
      };
    },
    { mutates: true },
  );

  register(
    "panels.select",
    (payload?: FumettoPanelSelectPayload, ctx?: CommandContext) => {
      const doc = getDoc();
      if (!payload || payload.panelRef === undefined) {
        uiStore.getState().selectPanel(null);
        ctx!.markSelectionChanged();
        return {};
      }
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const panelRes = resolvePanelRef(pageRes.page, format, payload.panelRef);
      syncActivePage(pageRes.index0);
      uiStore.getState().selectPanel(panelRes.panel.id);
      ctx!.markSelectionChanged();
      return { selectedPanelId: panelRes.panel.id };
    },
    { mutates: false },
  );

  // =========================================================================
  // 4. bubbles.* commands
  // =========================================================================

  register(
    "bubbles.list",
    (payload?: FumettoBubbleListPayload) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload?.pageRef, getActivePageIndex0());
      const geometries = resolvePagePanelsLtr(pageRes.page, format);
      const panelIndexById = new Map<string, number>();
      geometries.forEach((g, idx) => panelIndexById.set(g.panelId, idx + 1));

      let filterPanelId: string | undefined;
      if (payload?.panelRef !== undefined) {
        filterPanelId = resolvePanelRef(pageRes.page, format, payload.panelRef).panel.id;
      }

      const bubbles = pageRes.page.bubbles
        .filter((b) => !filterPanelId || b.panelId === filterPanelId)
        .map((b) => buildCompactBubbleSummary(b, panelIndexById, 200));

      return {
        pageId: pageRes.page.id,
        bubbles,
      };
    },
    { mutates: false },
  );

  register(
    "bubbles.get",
    (payload: FumettoBubbleRefPayload) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const bubble = pageRes.page.bubbles.find((b) => b.id === payload.bubbleId);
      if (!bubble) {
        throw new AgenticCommandError(
          createIssue(
            "NOT_FOUND",
            `Bubble "${payload.bubbleId}" was not found on page "${pageRes.page.id}".`,
            "bubbleId",
          ),
        );
      }
      return toJsonSafe(bubble);
    },
    { mutates: false },
  );

  register(
    "bubbles.create",
    (payload: FumettoBubbleCreatePayload, ctx) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const panelRes =
        payload.panelRef !== undefined
          ? resolvePanelRef(pageRes.page, format, payload.panelRef)
          : undefined;

      const variant: BubbleVariant =
        payload.variant ?? (doc.styleOptions.worksheetBlankBubbles ? "blank-fill" : "speech");
      const fontSize = payload.style?.fontSize ?? doc.styleOptions.defaultFontSize ?? 15;
      const fontFamily = payload.style?.fontFamily ?? doc.styleOptions.defaultFontFamily;
      const containerBounds = panelRes
        ? panelRes.geometry.bounds
        : {
            x: pageRes.page.margin,
            y: pageRes.page.margin,
            width: Math.max(120, format.width - pageRes.page.margin * 2),
            height: Math.max(80, format.height - pageRes.page.margin * 2),
          };

      const existingInContainer = panelRes
        ? pageRes.page.bubbles.filter((b) => b.panelId === panelRes.panel.id)
        : pageRes.page.bubbles;

      const estimated = estimateBubbleDimensions(
        payload.text,
        variant,
        fontSize,
        Math.max(110, containerBounds.width * 0.72),
        Math.max(56, containerBounds.height * 0.44),
      );
      const width = payload.width ?? estimated.width;
      const height = payload.height ?? estimated.height;

      const placedPos =
        payload.x !== undefined && payload.y !== undefined
          ? { x: payload.x, y: payload.y }
          : computeAnchoredBubblePlacement(
              containerBounds,
              width,
              height,
              payload.anchor,
              existingInContainer,
              panelRes?.panel.captionPosition,
            );
      const x = payload.x ?? placedPos.x;
      const y = payload.y ?? placedPos.y;

      const tail = buildInwardBubbleTail(
        variant,
        { x, y, width, height },
        containerBounds,
        payload.tail,
      );

      const maxZ = pageRes.page.bubbles.reduce((acc, b) => Math.max(acc, b.zIndex), 0);
      const theme = getComicTheme(doc.themeId);
      const isCaption = variant === "caption" || variant === "narration";
      const bubbleId = payload.id ?? `bubble-${nanoid(8)}`;

      const bubble: ComicBubble = {
        id: bubbleId,
        ...(panelRes ? { panelId: panelRes.panel.id } : {}),
        variant,
        x,
        y,
        width,
        height,
        ...(payload.rotation !== undefined ? { rotation: payload.rotation } : {}),
        text: payload.text,
        ...(payload.speaker !== undefined ? { speaker: payload.speaker } : {}),
        fontFamily,
        fontSize,
        ...(payload.style?.fontWeight !== undefined ? { fontWeight: payload.style.fontWeight } : {}),
        textAlign: payload.style?.textAlign ?? "center",
        fill: payload.style?.fill ?? (isCaption ? theme.captionFill : theme.bubbleFill),
        stroke: payload.style?.stroke ?? theme.bubbleStroke,
        strokeWidth: payload.style?.strokeWidth ?? 2,
        textColor:
          payload.style?.textColor ?? (isCaption ? theme.captionTextColor : theme.bubbleTextColor),
        ...(tail ? { tail } : {}),
        rough: payload.style?.rough ?? doc.styleOptions.borderStyle === "rough",
        seed: doc.styleOptions.roughSeed + maxZ * 7,
        zIndex: maxZ + 1,
      };

      ctx.mutateDocument((draft) => {
        draft.pages[pageRes.index0].bubbles.push(bubble);
      }, "bubbles.create");

      ctx.markChangedPages([pageRes.page.id]);
      return {
        pageId: pageRes.page.id,
        bubbleId: bubble.id,
        bubble: toJsonSafe(bubble),
      };
    },
    { mutates: true },
  );

  register(
    "bubbles.update",
    (payload: FumettoBubbleUpdatePayload, ctx) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const bubbleIdx = pageRes.page.bubbles.findIndex((b) => b.id === payload.bubbleId);
      if (bubbleIdx < 0) {
        throw new AgenticCommandError(
          createIssue(
            "NOT_FOUND",
            `Bubble "${payload.bubbleId}" was not found on page "${pageRes.page.id}".`,
            "bubbleId",
          ),
        );
      }

      ctx.mutateDocument((draft) => {
        const target = draft.pages[pageRes.index0].bubbles[bubbleIdx];
        const { tail, ...rest } = payload.patch;
        Object.assign(target, rest);
        if (tail !== undefined) {
          target.tail = { ...tail };
        }
      }, "bubbles.update");

      ctx.markChangedPages([pageRes.page.id]);
      return { pageId: pageRes.page.id, bubbleId: payload.bubbleId };
    },
    { mutates: true },
  );

  register(
    "bubbles.delete",
    (payload: FumettoBubbleRefPayload, ctx) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const bubbleIdx = pageRes.page.bubbles.findIndex((b) => b.id === payload.bubbleId);
      if (bubbleIdx < 0) {
        throw new AgenticCommandError(
          createIssue(
            "NOT_FOUND",
            `Bubble "${payload.bubbleId}" was not found on page "${pageRes.page.id}".`,
            "bubbleId",
          ),
        );
      }

      ctx.mutateDocument((draft) => {
        draft.pages[pageRes.index0].bubbles.splice(bubbleIdx, 1);
      }, "bubbles.delete");

      const selected = uiStore.getState().selectedBubbleIds;
      if (selected.includes(payload.bubbleId)) {
        const remaining = selected.filter((id) => id !== payload.bubbleId);
        uiStore.getState().setSelection(
          remaining.length > 0 ? { kind: "bubble", ids: remaining } : { kind: "none", ids: [] },
        );
        ctx.markSelectionChanged();
      }

      ctx.markChangedPages([pageRes.page.id]);
      return { pageId: pageRes.page.id, deletedBubbleId: payload.bubbleId };
    },
    { mutates: true },
  );

  register(
    "bubbles.setText",
    (payload: FumettoBubbleSetTextPayload, ctx) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const bubbleIdx = pageRes.page.bubbles.findIndex((b) => b.id === payload.bubbleId);
      if (bubbleIdx < 0) {
        throw new AgenticCommandError(
          createIssue(
            "NOT_FOUND",
            `Bubble "${payload.bubbleId}" was not found on page "${pageRes.page.id}".`,
            "bubbleId",
          ),
        );
      }

      ctx.mutateDocument((draft) => {
        const target = draft.pages[pageRes.index0].bubbles[bubbleIdx];
        target.text = payload.text;
        if (payload.speaker !== undefined) {
          target.speaker = payload.speaker;
        }
      }, "bubbles.setText");

      ctx.markChangedPages([pageRes.page.id]);
      return { pageId: pageRes.page.id, bubbleId: payload.bubbleId, text: payload.text };
    },
    { mutates: true },
  );

  register(
    "bubbles.setTail",
    (payload: FumettoBubbleSetTailPayload, ctx) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const bubbleIdx = pageRes.page.bubbles.findIndex((b) => b.id === payload.bubbleId);
      if (bubbleIdx < 0) {
        throw new AgenticCommandError(
          createIssue(
            "NOT_FOUND",
            `Bubble "${payload.bubbleId}" was not found on page "${pageRes.page.id}".`,
            "bubbleId",
          ),
        );
      }

      const existing = pageRes.page.bubbles[bubbleIdx];
      const nextTail: BubbleTail = {
        enabled: payload.tail.enabled ?? existing.tail?.enabled ?? true,
        tipX: payload.tail.tipX ?? existing.tail?.tipX ?? Math.round(existing.x + existing.width * 0.5),
        tipY:
          payload.tail.tipY ??
          existing.tail?.tipY ??
          Math.round(existing.y + existing.height + 32),
        bend: payload.tail.bend ?? existing.tail?.bend ?? 0,
        ...(payload.tail.baseWidth !== undefined
          ? { baseWidth: payload.tail.baseWidth }
          : existing.tail?.baseWidth !== undefined
            ? { baseWidth: existing.tail.baseWidth }
            : {}),
        ...(payload.tail.style !== undefined
          ? { style: payload.tail.style }
          : existing.tail?.style !== undefined
            ? { style: existing.tail.style }
            : {}),
      };

      ctx.mutateDocument((draft) => {
        draft.pages[pageRes.index0].bubbles[bubbleIdx].tail = nextTail;
      }, "bubbles.setTail");

      ctx.markChangedPages([pageRes.page.id]);
      return { pageId: pageRes.page.id, bubbleId: payload.bubbleId, tail: nextTail };
    },
    { mutates: true },
  );

  register(
    "bubbles.reorder",
    (payload: FumettoBubbleReorderPayload, ctx) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const bubbleIdx = pageRes.page.bubbles.findIndex((b) => b.id === payload.bubbleId);
      if (bubbleIdx < 0) {
        throw new AgenticCommandError(
          createIssue(
            "NOT_FOUND",
            `Bubble "${payload.bubbleId}" was not found on page "${pageRes.page.id}".`,
            "bubbleId",
          ),
        );
      }

      let nextZIndex = pageRes.page.bubbles[bubbleIdx].zIndex;
      const zValues = pageRes.page.bubbles.map((b) => b.zIndex);
      const maxZ = zValues.length > 0 ? Math.max(...zValues) : 0;
      const minZ = zValues.length > 0 ? Math.min(...zValues) : 0;

      if (typeof payload.action === "number") {
        nextZIndex = payload.action;
      } else if (payload.action === "front") {
        nextZIndex = maxZ + 1;
      } else if (payload.action === "back") {
        nextZIndex = Math.max(0, minZ - 1);
      } else if (payload.action === "forward") {
        nextZIndex += 1;
      } else if (payload.action === "backward") {
        nextZIndex = Math.max(0, nextZIndex - 1);
      }

      ctx.mutateDocument((draft) => {
        draft.pages[pageRes.index0].bubbles[bubbleIdx].zIndex = nextZIndex;
      }, "bubbles.reorder");

      ctx.markChangedPages([pageRes.page.id]);
      return { pageId: pageRes.page.id, bubbleId: payload.bubbleId, zIndex: nextZIndex };
    },
    { mutates: true },
  );

  register(
    "bubbles.autoPlace",
    (payload?: FumettoBubbleAutoPlacePayload, ctx?: CommandContext) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload?.pageRef, getActivePageIndex0());
      const targetPanelId =
        payload?.panelRef !== undefined
          ? resolvePanelRef(pageRes.page, format, payload.panelRef).panel.id
          : undefined;

      let updatedBubbleIds: string[] = [];
      ctx!.mutateDocument((draft) => {
        const page = draft.pages[pageRes.index0];
        updatedBubbleIds = autoPlaceBubblesOnPage(page, format, draft.styleOptions, targetPanelId);
      }, "bubbles.autoPlace");

      ctx!.markChangedPages([pageRes.page.id]);
      return {
        pageId: pageRes.page.id,
        updatedBubbleIds,
      };
    },
    { mutates: true },
  );

  register(
    "bubbles.select",
    (payload: FumettoBubbleSelectPayload, ctx) => {
      const unique = Array.from(new Set(payload.bubbleIds));
      uiStore.getState().setSelection(
        unique.length > 0 ? { kind: "bubble", ids: unique } : { kind: "none", ids: [] },
      );
      ctx.markSelectionChanged();
      return { selectedBubbleIds: [...uiStore.getState().selectedBubbleIds] };
    },
    { mutates: false },
  );

  // =========================================================================
  // 5. characters.* commands
  // =========================================================================

  register(
    "characters.list",
    () => {
      return {
        characters: getDoc().characters.map((c) => toJsonSafe(c)),
      };
    },
    { mutates: false },
  );

  register(
    "characters.upsert",
    (payload: FumettoCharacterUpsertPayload, ctx) => {
      const doc = getDoc();
      const existingIdx = payload.id
        ? doc.characters.findIndex((c) => c.id === payload.id)
        : doc.characters.findIndex((c) => c.name.toLowerCase() === payload.name.toLowerCase());

      const id =
        payload.id ?? (existingIdx >= 0 ? doc.characters[existingIdx].id : `char-${nanoid(8)}`);
      const character: CharacterSheet = {
        id,
        name: payload.name,
        ...(payload.aliases !== undefined ? { aliases: [...payload.aliases] } : {}),
        description: payload.description,
        ...(payload.referenceImageUrl !== undefined
          ? { referenceImageUrl: payload.referenceImageUrl }
          : {}),
        ...(payload.palette !== undefined ? { palette: [...payload.palette] } : {}),
        ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
      };

      ctx.mutateDocument((draft) => {
        if (existingIdx >= 0) {
          draft.characters[existingIdx] = character;
        } else {
          draft.characters.push(character);
        }
      }, "characters.upsert");

      return { character: toJsonSafe(character) };
    },
    { mutates: true },
  );

  register(
    "characters.delete",
    (payload: FumettoCharacterDeletePayload, ctx) => {
      const doc = getDoc();
      const idx = doc.characters.findIndex((c) => c.id === payload.characterId);
      if (idx < 0) {
        throw new AgenticCommandError(
          createIssue("NOT_FOUND", `Character "${payload.characterId}" was not found.`, "characterId"),
        );
      }

      const affectedPages: string[] = [];
      ctx.mutateDocument((draft) => {
        draft.characters.splice(idx, 1);
        for (const page of draft.pages) {
          let touched = false;
          for (const panel of Object.values(page.panels)) {
            if (panel.characterIds?.includes(payload.characterId)) {
              panel.characterIds = panel.characterIds.filter((id) => id !== payload.characterId);
              touched = true;
            }
          }
          if (touched) affectedPages.push(page.id);
        }
      }, "characters.delete");

      if (affectedPages.length > 0) ctx.markChangedPages(affectedPages);
      return { deletedCharacterId: payload.characterId };
    },
    { mutates: true },
  );

  // =========================================================================
  // 6. stickers.* commands
  // =========================================================================

  register(
    "stickers.list",
    (payload?: FumettoOptionalPageRefPayload) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload?.pageRef, getActivePageIndex0());
      return {
        pageId: pageRes.page.id,
        stickers: pageRes.page.stickers.map((s) => toJsonSafe(s)),
      };
    },
    { mutates: false },
  );

  register(
    "stickers.create",
    (payload: FumettoStickerCreatePayload, ctx) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const panelRes =
        payload.panelRef !== undefined
          ? resolvePanelRef(pageRes.page, format, payload.panelRef)
          : undefined;

      const width = payload.width ?? 64;
      const height = payload.height ?? 64;
      const defaultX = panelRes
        ? Math.round(panelRes.geometry.bounds.x + panelRes.geometry.bounds.width - width - 12)
        : Math.round(pageRes.page.margin + 16);
      const defaultY = panelRes
        ? Math.round(panelRes.geometry.bounds.y + 12)
        : Math.round(pageRes.page.margin + 16);

      const maxZ = pageRes.page.stickers.reduce((acc, s) => Math.max(acc, s.zIndex), 0);
      const sticker: ComicSticker = {
        id: payload.id ?? `sticker-${nanoid(8)}`,
        ...(panelRes ? { panelId: panelRes.panel.id } : {}),
        kind: payload.kind,
        x: payload.x ?? defaultX,
        y: payload.y ?? defaultY,
        width,
        height,
        ...(payload.rotation !== undefined ? { rotation: payload.rotation } : {}),
        ...(payload.color !== undefined ? { color: payload.color } : {}),
        ...(payload.label !== undefined ? { label: payload.label } : {}),
        zIndex: maxZ + 1,
      };

      ctx.mutateDocument((draft) => {
        draft.pages[pageRes.index0].stickers.push(sticker);
      }, "stickers.create");

      ctx.markChangedPages([pageRes.page.id]);
      return {
        pageId: pageRes.page.id,
        stickerId: sticker.id,
        sticker: toJsonSafe(sticker),
      };
    },
    { mutates: true },
  );

  register(
    "stickers.update",
    (payload: FumettoStickerUpdatePayload, ctx) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const idx = pageRes.page.stickers.findIndex((s) => s.id === payload.stickerId);
      if (idx < 0) {
        throw new AgenticCommandError(
          createIssue(
            "NOT_FOUND",
            `Sticker "${payload.stickerId}" was not found on page "${pageRes.page.id}".`,
            "stickerId",
          ),
        );
      }

      ctx.mutateDocument((draft) => {
        Object.assign(draft.pages[pageRes.index0].stickers[idx], payload.patch);
      }, "stickers.update");

      ctx.markChangedPages([pageRes.page.id]);
      return { pageId: pageRes.page.id, stickerId: payload.stickerId };
    },
    { mutates: true },
  );

  register(
    "stickers.delete",
    (payload: FumettoStickerDeletePayload, ctx) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      const idx = pageRes.page.stickers.findIndex((s) => s.id === payload.stickerId);
      if (idx < 0) {
        throw new AgenticCommandError(
          createIssue(
            "NOT_FOUND",
            `Sticker "${payload.stickerId}" was not found on page "${pageRes.page.id}".`,
            "stickerId",
          ),
        );
      }

      ctx.mutateDocument((draft) => {
        draft.pages[pageRes.index0].stickers.splice(idx, 1);
      }, "stickers.delete");

      if (uiStore.getState().selectedStickerId === payload.stickerId) {
        uiStore.getState().selectSticker(null);
        ctx.markSelectionChanged();
      }
      ctx.markChangedPages([pageRes.page.id]);
      return { pageId: pageRes.page.id, deletedStickerId: payload.stickerId };
    },
    { mutates: true },
  );

  // =========================================================================
  // 7. recipes.* commands
  // =========================================================================

  register(
    "recipes.catalog",
    () => ({
      layouts: listLayoutRecipes(),
      comicRecipes: listComicRecipes(),
    }),
    { mutates: false },
  );

  register(
    "recipes.themes",
    () => {
      const themes: FumettoThemeSummary[] = COMIC_THEME_LIST.map(({ labelKey: _label, ...spec }) => ({
        ...spec,
      }));
      return { themes };
    },
    { mutates: false },
  );

  register(
    "recipes.formats",
    () => ({
      formats: PAGE_FORMAT_IDS.map((id) => ({ ...PAGE_FORMATS[id] })),
    }),
    { mutates: false },
  );

  // =========================================================================
  // 8. history.* commands
  // =========================================================================

  register(
    "history.undo",
    (payload?: FumettoHistoryStepsPayload, ctx?: CommandContext) => {
      const steps = payload?.steps ?? 1;

      if (comicStore) {
        let undone = 0;
        runStoreWrite(() => {
          for (let i = 0; i < steps; i++) {
            const entry = comicStore.getState().undo();
            if (!entry) break;
            undone++;
          }
        });
        const state = comicStore.getState();
        internalDoc = state.document;
        if (undone > 0) {
          syncActivePage(Math.min(getActivePageIndex0(), state.document.pages.length - 1));
          ctx?.markChangedPages(state.document.pages.map((p) => p.id));
        }
        return {
          undone,
          canUndo: state.canUndo,
          canRedo: state.canRedo,
        };
      }

      let undone = 0;

      // Flush any uncommitted pending patches first so undo is consistent
      if (pendingPatches.length > 0 || pendingInversePatches.length > 0) {
        undoStack.push({
          patches: pendingPatches,
          inversePatches: pendingInversePatches,
          label: "uncommitted",
          timestamp: Date.now(),
          source: ctx?.source ?? "agent",
        });
        pendingPatches = [];
        pendingInversePatches = [];
      }

      let current = getDoc();
      for (let i = 0; i < steps && undoStack.length > 0; i++) {
        const entry = undoStack.pop()!;
        current = applyPatches(current, entry.inversePatches);
        redoStack.push(entry);
        undone++;
      }

      if (undone > 0) {
        writeDoc(current, { source: ctx?.source, label: "history.undo", commit: false });
        documentVersion++;
        syncActivePage(Math.min(getActivePageIndex0(), current.pages.length - 1));
        ctx?.markChangedPages(current.pages.map((p) => p.id));
      }

      return {
        undone,
        canUndo: undoStack.length > 0,
        canRedo: redoStack.length > 0,
      };
    },
    { mutates: true },
  );

  register(
    "history.redo",
    (payload?: FumettoHistoryStepsPayload, ctx?: CommandContext) => {
      const steps = payload?.steps ?? 1;

      if (comicStore) {
        let redone = 0;
        runStoreWrite(() => {
          for (let i = 0; i < steps; i++) {
            const entry = comicStore.getState().redo();
            if (!entry) break;
            redone++;
          }
        });
        const state = comicStore.getState();
        internalDoc = state.document;
        if (redone > 0) {
          syncActivePage(Math.min(getActivePageIndex0(), state.document.pages.length - 1));
          ctx?.markChangedPages(state.document.pages.map((p) => p.id));
        }
        return {
          redone,
          canUndo: state.canUndo,
          canRedo: state.canRedo,
        };
      }

      let redone = 0;
      let current = getDoc();

      for (let i = 0; i < steps && redoStack.length > 0; i++) {
        const entry = redoStack.pop()!;
        current = applyPatches(current, entry.patches);
        undoStack.push(entry);
        redone++;
      }

      if (redone > 0) {
        writeDoc(current, { source: ctx?.source, label: "history.redo", commit: false });
        documentVersion++;
        syncActivePage(Math.min(getActivePageIndex0(), current.pages.length - 1));
        ctx?.markChangedPages(current.pages.map((p) => p.id));
      }

      return {
        redone,
        canUndo: undoStack.length > 0,
        canRedo: redoStack.length > 0,
      };
    },
    { mutates: true },
  );

  register(
    "history.commit",
    (payload?: FumettoHistoryCommitPayload, ctx?: CommandContext) => {
      if (comicStore) {
        const entry = runStoreWrite(() =>
          comicStore.getState().commitPendingHistory({
            ...(payload?.label ? { label: payload.label } : {}),
            source: ctx?.source ?? "agent",
          }),
        );
        return {
          committed: Boolean(entry),
          historyLength: comicStore.getState().undoCount,
        };
      }

      if (pendingPatches.length === 0 && pendingInversePatches.length === 0) {
        return {
          committed: false,
          historyLength: undoStack.length,
        };
      }
      undoStack.push({
        patches: pendingPatches,
        inversePatches: pendingInversePatches,
        ...(payload?.label ? { label: payload.label } : {}),
        timestamp: Date.now(),
        source: ctx?.source ?? "agent",
      });
      pendingPatches = [];
      pendingInversePatches = [];
      redoStack = [];
      return {
        committed: true,
        historyLength: undoStack.length,
      };
    },
    { mutates: true },
  );

  register(
    "history.status",
    () => getHistoryStatus(),
    { mutates: false },
  );

  // =========================================================================
  // 9. view.* commands
  // =========================================================================

  register(
    "view.setLocale",
    async (payload: FumettoViewSetLocalePayload) => {
      uiStore.getState().setLocale(payload.locale);
      if (options.onLocaleChange) {
        await options.onLocaleChange(payload.locale);
      }
      return { locale: uiStore.getState().locale };
    },
    { mutates: false },
  );

  register(
    "view.goToPage",
    (payload: FumettoPageRefPayload, ctx) => {
      const doc = getDoc();
      const resolved = resolvePageRef(doc, payload.pageRef, getActivePageIndex0());
      syncActivePage(resolved.index0);
      uiStore.getState().clearSelection();
      ctx.markSelectionChanged();
      return { pageId: resolved.page.id, pageIndex: resolved.index1 };
    },
    { mutates: false },
  );

  register(
    "view.nextPage",
    (_payload, ctx) => {
      const doc = getDoc();
      const current0 = getActivePageIndex0();
      const next0 = Math.min(doc.pages.length - 1, current0 + 1);
      const moved = next0 !== current0;
      if (moved) {
        syncActivePage(next0);
        uiStore.getState().clearSelection();
        ctx.markSelectionChanged();
      }
      return {
        pageId: doc.pages[next0].id,
        pageIndex: toOneBasedIndex(next0),
        moved,
      };
    },
    { mutates: false },
  );

  register(
    "view.previousPage",
    (_payload, ctx) => {
      const doc = getDoc();
      const current0 = getActivePageIndex0();
      const prev0 = Math.max(0, current0 - 1);
      const moved = prev0 !== current0;
      if (moved) {
        syncActivePage(prev0);
        uiStore.getState().clearSelection();
        ctx.markSelectionChanged();
      }
      return {
        pageId: doc.pages[prev0].id,
        pageIndex: toOneBasedIndex(prev0),
        moved,
      };
    },
    { mutates: false },
  );

  register(
    "view.setZoom",
    (payload: FumettoViewSetZoomPayload) => {
      uiStore.getState().setZoom(payload.scale);
      return { zoom: uiStore.getState().zoom };
    },
    { mutates: false },
  );

  register(
    "view.setTool",
    (payload: FumettoViewSetToolPayload) => {
      uiStore.getState().setActiveTool(payload.tool);
      return { activeTool: uiStore.getState().activeTool };
    },
    { mutates: false },
  );

  register(
    "view.setReadOnly",
    (payload: FumettoViewSetReadOnlyPayload) => {
      uiStore.getState().setReadOnly(payload.readOnly);
      return { readOnly: uiStore.getState().readOnly };
    },
    { mutates: false },
  );

  register(
    "view.screenshot",
    async (payload?: FumettoViewScreenshotPayload) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload?.pageRef, getActivePageIndex0());
      const mimeType = payload?.mimeType ?? "image/png";
      const scale = payload?.scale ?? 1;

      if (options.exportAdapter?.screenshot) {
        return options.exportAdapter.screenshot(pageRes.page, { mimeType, scale });
      }

      const format = getPageFormat(doc.format);
      return {
        mimeType,
        dataUrl: FALLBACK_PNG_1X1_DATA_URL,
        width: Math.round(format.width * scale),
        height: Math.round(format.height * scale),
        pageId: pageRes.page.id,
      };
    },
    { mutates: false },
  );

  // =========================================================================
  // 10. playback.* commands
  // =========================================================================

  register(
    "playback.open",
    async (payload?: FumettoOptionalPageRefPayload, ctx?: CommandContext) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload?.pageRef, getActivePageIndex0());
      syncActivePage(pageRes.index0);
      uiStore.getState().setPlaybackOpen(true);
      playbackState.active = true;
      playbackState.playing = false;
      playbackState.currentMs = 0;
      playbackState.pageId = pageRes.page.id;
      const panelCount = Math.max(1, Object.keys(pageRes.page.panels).length);
      playbackState.totalDurationMs = panelCount * 2000;

      if (options.playbackAdapter?.open) {
        await options.playbackAdapter.open(pageRes.page.id);
      }
      ctx?.markPlaybackChanged();
      return { active: true as const, pageId: pageRes.page.id };
    },
    { mutates: false },
  );

  register(
    "playback.close",
    async (_payload, ctx) => {
      uiStore.getState().setPlaybackOpen(false);
      playbackState.active = false;
      playbackState.playing = false;
      if (options.playbackAdapter?.close) {
        await options.playbackAdapter.close();
      }
      ctx.markPlaybackChanged();
      return { active: false as const };
    },
    { mutates: false },
  );

  register(
    "playback.play",
    async (_payload, ctx) => {
      playbackState.active = true;
      playbackState.playing = true;
      uiStore.getState().setPlaybackOpen(true);
      if (options.playbackAdapter?.play) {
        await options.playbackAdapter.play();
      }
      const status = options.playbackAdapter?.getStatus?.() ?? playbackState;
      ctx.markPlaybackChanged();
      return { playing: true as const, currentMs: status.currentMs };
    },
    { mutates: false },
  );

  register(
    "playback.pause",
    async (_payload, ctx) => {
      playbackState.playing = false;
      if (options.playbackAdapter?.pause) {
        await options.playbackAdapter.pause();
      }
      const status = options.playbackAdapter?.getStatus?.() ?? playbackState;
      ctx.markPlaybackChanged();
      return { playing: false as const, currentMs: status.currentMs };
    },
    { mutates: false },
  );

  register(
    "playback.seek",
    async (payload: FumettoPlaybackSeekPayload, ctx) => {
      const doc = getDoc();
      const format = getPageFormat(doc.format);
      const pageRes = resolvePageRef(doc, playbackState.pageId, getActivePageIndex0());
      let panelId: string | undefined;
      let panelIdx0: number | undefined;

      if (payload.panelRef !== undefined) {
        const panelRes = resolvePanelRef(pageRes.page, format, payload.panelRef);
        panelId = panelRes.panel.id;
        panelIdx0 = panelRes.index0;
      }

      if (options.playbackAdapter?.seek) {
        const res = await options.playbackAdapter.seek({
          timeMs: payload.timeMs,
          panelId,
          beatIndex: payload.beatIndex,
        });
        playbackState.currentMs = res.currentMs;
        playbackState.totalDurationMs = res.totalDurationMs;
        ctx.markPlaybackChanged();
        return res;
      }

      const panelCount = Math.max(1, resolvePagePanelsLtr(pageRes.page, format).length);
      playbackState.totalDurationMs = panelCount * 2000;
      if (payload.timeMs !== undefined) {
        playbackState.currentMs = Math.max(0, Math.min(playbackState.totalDurationMs, payload.timeMs));
      } else if (panelIdx0 !== undefined) {
        playbackState.currentMs = Math.min(playbackState.totalDurationMs, panelIdx0 * 2000);
      } else if (payload.beatIndex !== undefined) {
        playbackState.currentMs = Math.min(playbackState.totalDurationMs, payload.beatIndex * 500);
      }
      ctx.markPlaybackChanged();
      return {
        currentMs: playbackState.currentMs,
        totalDurationMs: playbackState.totalDurationMs,
      };
    },
    { mutates: false },
  );

  register(
    "playback.setOptions",
    async (payload: FumettoPlaybackSetOptionsPayload, ctx) => {
      playbackState.options = {
        ...playbackState.options,
        ...payload.options,
      };
      if (options.playbackAdapter?.setOptions) {
        playbackState.options = await options.playbackAdapter.setOptions(payload.options);
      }
      ctx.markPlaybackChanged();
      return { options: { ...playbackState.options } };
    },
    { mutates: false },
  );

  register(
    "playback.status",
    () => {
      if (options.playbackAdapter?.getStatus) {
        return options.playbackAdapter.getStatus();
      }
      const isOpen = uiStore.getState().playbackOpen;
      playbackState.active = isOpen;
      if (!isOpen) {
        playbackState.playing = false;
      }
      return {
        ...playbackState,
        active: isOpen,
        playing: isOpen ? playbackState.playing : false,
        options: { ...playbackState.options },
      };
    },
    { mutates: false },
  );

  // =========================================================================
  // 11. export.* commands
  // =========================================================================

  register(
    "export.json",
    (payload?: FumettoExportJsonPayload) => {
      const doc = getDoc();
      return {
        mimeType: "application/json" as const,
        content: serializeDocument(doc, { pretty: payload?.pretty }),
        filename: buildExportFilename(doc.title, "fumetto.json"),
      };
    },
    { mutates: false },
  );

  register(
    "export.svg",
    async (payload?: FumettoExportSvgPayload) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload?.pageRef, getActivePageIndex0());
      const includeBubbles = payload?.includeBubbles ?? true;
      const coloringMode = payload?.coloringMode ?? doc.styleOptions.coloringMode;

      if (options.exportAdapter?.svg) {
        const rendered = await options.exportAdapter.svg(pageRes.page, {
          includeBubbles,
          coloringMode,
        });
        return {
          mimeType: "image/svg+xml" as const,
          ...rendered,
          pageId: pageRes.page.id,
        };
      }

      const rendered = renderPageToSvgMarkup(doc, pageRes.page, {
        includeBubbles,
        coloringMode,
      });
      return {
        mimeType: "image/svg+xml" as const,
        content: rendered.content,
        width: rendered.width,
        height: rendered.height,
        pageId: pageRes.page.id,
      };
    },
    { mutates: false },
  );

  register(
    "export.png",
    async (payload?: FumettoExportPngPayload) => {
      const doc = getDoc();
      const pageRes = resolvePageRef(doc, payload?.pageRef, getActivePageIndex0());
      const scale = payload?.scale ?? 2;
      const includeBubbles = payload?.includeBubbles ?? true;
      const coloringMode = payload?.coloringMode ?? doc.styleOptions.coloringMode;

      if (options.exportAdapter?.png) {
        const rendered = await options.exportAdapter.png(pageRes.page, {
          scale,
          includeBubbles,
          coloringMode,
        });
        return {
          mimeType: "image/png" as const,
          ...rendered,
          pageId: pageRes.page.id,
        };
      }

      const format = getPageFormat(doc.format);
      return {
        mimeType: "image/png" as const,
        dataUrl: FALLBACK_PNG_1X1_DATA_URL,
        width: Math.round(format.width * scale),
        height: Math.round(format.height * scale),
        pageId: pageRes.page.id,
      };
    },
    { mutates: false },
  );

  register(
    "export.pdf",
    async (payload?: FumettoExportPdfPayload) => {
      const doc = getDoc();
      const coloringMode = payload?.coloringMode ?? doc.styleOptions.coloringMode;
      const includeBubbles = payload?.includeBubbles ?? true;

      if (options.exportAdapter?.pdf) {
        const rendered = await options.exportAdapter.pdf(doc, {
          coloringMode,
          includeBubbles,
        });
        return {
          mimeType: "application/pdf" as const,
          ...rendered,
        };
      }

      return {
        mimeType: "application/pdf" as const,
        dataUrl: FALLBACK_PDF_DATA_URL,
        pageCount: doc.pages.length,
        filename: buildExportFilename(doc.title, "pdf"),
      };
    },
    { mutates: false },
  );

  // =========================================================================
  // Core execution engine (FIFO queue, atomic rollback, dryRun, events)
  // =========================================================================

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = executionQueue.then(task, task);
    executionQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function canExecute(commandType: FumettoCommandType, meta?: FumettoCommandMeta): boolean {
    const entry = registry.get(commandType as FumettoKnownCommandType);
    if (!entry) return false;
    if (destroyed) {
      return !entry.mutates && commandType.split(".")[0] !== "view" && commandType.split(".")[0] !== "playback";
    }
    if (entry.mutates && uiStore.getState().readOnly && meta?.source === "ui") {
      return false;
    }
    return true;
  }

  async function runSingleCommandInternal<TData = unknown>(
    command: FumettoAgentCommand,
    opts?: {
      suppressEvents?: boolean;
      overrideMeta?: Partial<FumettoCommandMeta>;
      collectBatchPageIds?: Set<string>;
      collectBatchSelection?: { changed: boolean };
      collectBatchPlayback?: { changed: boolean };
    },
  ): Promise<FumettoCommandResult<TData>> {
    const meta: FumettoCommandMeta = {
      ...command.meta,
      ...opts?.overrideMeta,
    };
    const source: FumettoCommandSource = meta.source ?? "agent";
    const dryRun = Boolean(meta.dryRun);
    const knownType = command.type as FumettoKnownCommandType;
    const entry = registry.get(knownType);

    const fail = (issues: FumettoCommandIssue[]): FumettoCommandResult<TData> => {
      const currentVersion = getDocumentVersion();
      const result: FumettoCommandResult<TData> = {
        ok: false,
        ...(command.id !== undefined ? { commandId: command.id } : {}),
        type: command.type,
        changed: false,
        documentVersion: currentVersion,
        errors: issues,
      };
      if (!opts?.suppressEvents) {
        emit({
          type: "commandFailed",
          documentVersion: currentVersion,
          command,
          result,
        });
      }
      return result;
    };

    if (!entry) {
      return fail([createIssue("UNKNOWN_COMMAND", `Unknown command "${command.type}".`)]);
    }

    const domain = command.type.split(".")[0];
    if (destroyed && (entry.mutates || domain === "view" || domain === "playback")) {
      return fail([
        createIssue("DESTROYED", "Fumetto controller has been destroyed.", undefined, false),
      ]);
    }

    if (entry.mutates && uiStore.getState().readOnly && source === "ui") {
      return fail([
        createIssue(
          "READ_ONLY",
          `Command "${command.type}" is blocked because the editor is in read-only mode.`,
          undefined,
          true,
        ),
      ]);
    }

    const validated = validateCommandPayload(knownType, command.payload);
    if (!validated.ok) {
      return fail(validated.issues);
    }

    const preSnapshot = entry.mutates || dryRun ? takeSnapshot() : null;
    const preVersion = getDocumentVersion();
    const changedPageIds = new Set<string>();
    const warnings: FumettoCommandIssue[] = [];
    let didMutateDoc = false;
    let didChangeSelection = false;
    let didChangePlayback = false;

    const ctx: CommandContext = {
      meta,
      source,
      markChangedPages: (ids) => {
        for (const id of ids) changedPageIds.add(id);
      },
      mutateDocument(recipe, label) {
        const effectiveMeta = this.meta;
        const current = getDoc();
        const [nextDoc, patches, inversePatches] = produceWithPatches(current, recipe);
        if (patches.length === 0) return false;
        if (comicStore) {
          runStoreWrite(() => {
            comicStore.getState().applyExternalPatches(nextDoc, patches, inversePatches, {
              label: effectiveMeta.label ?? label ?? command.type,
              source,
              commit: effectiveMeta.commit,
              coalesceKey: effectiveMeta.coalesceKey,
              coalesceWindowMs: effectiveMeta.coalesceKey ? Number.MAX_SAFE_INTEGER : undefined,
            });
          });
          internalDoc = comicStore.getState().document;
        } else {
          writeDoc(nextDoc, { source, label: effectiveMeta.label ?? label, commit: effectiveMeta.commit });
          recordPatches(patches, inversePatches, effectiveMeta, label ?? command.type);
          documentVersion++;
        }
        didMutateDoc = true;
        return true;
      },
      setWholeDocument(nextDoc, label) {
        const effectiveMeta = this.meta;
        const current = getDoc();
        const [produced, patches, inversePatches] = produceWithPatches(current, () => nextDoc);
        if (comicStore) {
          runStoreWrite(() => {
            comicStore.getState().applyExternalPatches(produced, patches, inversePatches, {
              label: effectiveMeta.label ?? label ?? command.type,
              source,
              commit: effectiveMeta.commit,
              coalesceKey: effectiveMeta.coalesceKey,
              coalesceWindowMs: effectiveMeta.coalesceKey ? Number.MAX_SAFE_INTEGER : undefined,
            });
          });
          internalDoc = comicStore.getState().document;
        } else {
          writeDoc(produced, { source, label: effectiveMeta.label ?? label, commit: effectiveMeta.commit });
          recordPatches(patches, inversePatches, effectiveMeta, label ?? command.type);
          documentVersion++;
        }
        didMutateDoc = true;
      },
      markSelectionChanged: () => {
        didChangeSelection = true;
      },
      markPlaybackChanged: () => {
        didChangePlayback = true;
      },
      addWarnings: (issues) => {
        warnings.push(...issues);
      },
    };

    try {
      const data = (await entry.handler(validated.value, ctx)) as TData;
      const currentVersion = getDocumentVersion();
      const docChanged = didMutateDoc || currentVersion !== preVersion;

      // Attach actionable QA warnings for page-level mutations (if not already populated)
      if (docChanged && changedPageIds.size > 0 && warnings.length === 0) {
        const currentDoc = getDoc();
        const format = getPageFormat(currentDoc.format);
        for (const pageId of changedPageIds) {
          const idx = currentDoc.pages.findIndex((p) => p.id === pageId);
          if (idx >= 0) {
            const pageIssues = runPageQa(currentDoc.pages[idx], format, currentDoc.styleOptions, idx + 1);
            warnings.push(...qaIssuesToCommandWarnings(pageIssues));
          }
        }
      }

      if (dryRun && preSnapshot) {
        restoreSnapshot(preSnapshot);
        return {
          ok: true,
          ...(command.id !== undefined ? { commandId: command.id } : {}),
          type: command.type,
          changed: docChanged,
          ...(changedPageIds.size > 0 ? { changedPageIds: Array.from(changedPageIds) } : {}),
          documentVersion: preVersion,
          data,
          ...(warnings.length > 0 ? { warnings } : {}),
        };
      }

      const snapshotId = docChanged ? ++snapshotCounter : undefined;
      const result: FumettoCommandResult<TData> = {
        ok: true,
        ...(command.id !== undefined ? { commandId: command.id } : {}),
        type: command.type,
        changed: docChanged,
        ...(changedPageIds.size > 0 ? { changedPageIds: Array.from(changedPageIds) } : {}),
        documentVersion: currentVersion,
        ...(snapshotId !== undefined ? { snapshotId } : {}),
        data,
        ...(warnings.length > 0 ? { warnings } : {}),
      };

      if (opts?.collectBatchPageIds) {
        for (const id of changedPageIds) opts.collectBatchPageIds.add(id);
      }
      if (opts?.collectBatchSelection && didChangeSelection) {
        opts.collectBatchSelection.changed = true;
      }
      if (opts?.collectBatchPlayback && didChangePlayback) {
        opts.collectBatchPlayback.changed = true;
      }

      if (!opts?.suppressEvents) {
        if (docChanged) {
          const changedIds = Array.from(changedPageIds);
          options.onDocumentChange?.(getDoc(), changedIds);
          emit({
            type: "documentChanged",
            documentVersion: currentVersion,
            command,
            result,
            data: { changedPageIds: changedIds, document: getDoc() },
          });
        }
        if (didChangeSelection) {
          emit({
            type: "selectionChanged",
            documentVersion: currentVersion,
            command,
            result,
            data: getState(),
          });
        }
        if (didChangePlayback) {
          emit({
            type: "playbackChanged",
            documentVersion: currentVersion,
            command,
            result,
            data: options.playbackAdapter?.getStatus?.() ?? { ...playbackState },
          });
        }
        emit({
          type: "commandApplied",
          documentVersion: currentVersion,
          command,
          result,
        });
      }

      return result;
    } catch (error) {
      if (preSnapshot) {
        restoreSnapshot(preSnapshot);
      }
      const issues: FumettoCommandIssue[] =
        error instanceof AgenticCommandError
          ? error.issues
          : [
              createIssue(
                "INTERNAL_ERROR",
                error instanceof Error ? error.message : String(error),
                undefined,
                false,
              ),
            ];
      return fail(issues);
    }
  }

  function execute<TType extends FumettoKnownCommandType>(
    command: FumettoAgentCommand<FumettoCommandPayloadMap[TType], TType>,
  ): Promise<FumettoCommandResult<FumettoCommandResultDataMap[TType]>>;
  function execute<TData = unknown>(
    command: FumettoAgentCommand,
  ): Promise<FumettoCommandResult<TData>>;
  function execute<TData = unknown>(
    command: FumettoAgentCommand,
  ): Promise<FumettoCommandResult<TData>> {
    return enqueue(() => runSingleCommandInternal<TData>(command));
  }

  function executeBatch(
    commands: FumettoAgentCommand[],
    batchOptions: FumettoBatchOptions = {},
  ): Promise<FumettoCommandResult[]> {
    return enqueue(async () => {
      const atomic = batchOptions.atomic !== false;
      const dryRun = Boolean(batchOptions.dryRun);
      const commit = batchOptions.commit !== false;

      if (!Array.isArray(commands) || commands.length === 0) {
        return [];
      }

      if (!atomic) {
        const results: FumettoCommandResult[] = [];
        for (const cmd of commands) {
          const res = await runSingleCommandInternal(cmd, {
            overrideMeta: {
              ...(dryRun ? { dryRun: true } : {}),
              ...(batchOptions.source ? { source: batchOptions.source } : {}),
              ...(batchOptions.commit !== undefined ? { commit: batchOptions.commit } : {}),
            },
          });
          results.push(res);
        }
        return results;
      }

      const preSnapshot = takeSnapshot();
      const preVersion = getDocumentVersion();
      const batchPageIds = new Set<string>();
      const batchSelection = { changed: false };
      const batchPlayback = { changed: false };
      const results: FumettoCommandResult[] = [];
      let failedIndex = -1;

      for (let i = 0; i < commands.length; i++) {
        const cmd = commands[i];
        const res = await runSingleCommandInternal(cmd, {
          suppressEvents: true,
          overrideMeta: {
            commit: false,
            dryRun: false,
            ...(batchOptions.source ? { source: batchOptions.source } : {}),
          },
          collectBatchPageIds: batchPageIds,
          collectBatchSelection: batchSelection,
          collectBatchPlayback: batchPlayback,
        });
        results.push(res);
        if (!res.ok) {
          failedIndex = i;
          break;
        }
      }

      if (failedIndex >= 0) {
        restoreSnapshot(preSnapshot);
        const failedCmd = commands[failedIndex];
        const failedRes = results[failedIndex];
        const finalResults: FumettoCommandResult[] = [];

        for (let i = 0; i < commands.length; i++) {
          const cmd = commands[i];
          if (i < failedIndex) {
            finalResults.push({
              ok: false,
              ...(cmd.id !== undefined ? { commandId: cmd.id } : {}),
              type: cmd.type,
              changed: false,
              documentVersion: preVersion,
              errors: [
                createIssue(
                  "BATCH_ROLLED_BACK",
                  `Rolled back because batch command #${failedIndex + 1} ("${failedCmd.type}") failed.`,
                  undefined,
                  true,
                ),
              ],
            });
          } else if (i === failedIndex) {
            finalResults.push({
              ...failedRes,
              documentVersion: preVersion,
            });
          } else {
            finalResults.push({
              ok: false,
              ...(cmd.id !== undefined ? { commandId: cmd.id } : {}),
              type: cmd.type,
              changed: false,
              documentVersion: preVersion,
              errors: [
                createIssue(
                  "BATCH_SKIPPED",
                  `Skipped because batch command #${failedIndex + 1} ("${failedCmd.type}") failed.`,
                  undefined,
                  true,
                ),
              ],
            });
          }
        }

        emit({
          type: "commandFailed",
          documentVersion: preVersion,
          command: failedCmd,
          result: failedRes,
        });
        return finalResults;
      }

      if (dryRun) {
        restoreSnapshot(preSnapshot);
        return results.map((res) => ({
          ...res,
          documentVersion: preVersion,
        }));
      }

      // Collapse accumulated batch patches into a single atomic undo entry
      if (commit) {
        if (comicStore) {
          if (comicStore.getState().hasPendingHistory) {
            runStoreWrite(() => {
              comicStore.getState().commitPendingHistory({
                source: batchOptions.source ?? "agent",
                label: batchOptions.label ?? `batch(${commands.length})`,
              });
            });
          }
        } else if (pendingPatches.length > 0 || pendingInversePatches.length > 0) {
          const batchPatches = pendingPatches;
          const batchInverse = pendingInversePatches;
          pendingPatches = [];
          pendingInversePatches = [];
          recordPatches(
            batchPatches,
            batchInverse,
            {
              commit: true,
              source: batchOptions.source ?? "agent",
              label: batchOptions.label ?? `batch(${commands.length})`,
            },
            `batch(${commands.length})`,
          );
        }
      }

      const finalVersion = getDocumentVersion();
      const anyDocChanged = finalVersion !== preVersion;
      if (anyDocChanged) {
        const changedIds = Array.from(batchPageIds);
        options.onDocumentChange?.(getDoc(), changedIds);
        emit({
          type: "documentChanged",
          documentVersion: finalVersion,
          data: { changedPageIds: changedIds, document: getDoc() },
        });
      }
      if (batchSelection.changed) {
        emit({
          type: "selectionChanged",
          documentVersion: finalVersion,
          data: getState(),
        });
      }
      if (batchPlayback.changed) {
        emit({
          type: "playbackChanged",
          documentVersion: finalVersion,
          data: options.playbackAdapter?.getStatus?.() ?? { ...playbackState },
        });
      }
      for (let i = 0; i < results.length; i++) {
        emit({
          type: "commandApplied",
          documentVersion: finalVersion,
          command: commands[i],
          result: results[i],
        });
      }

      return results;
    });
  }

  function getState(): FumettoBridgeState {
    const doc = getDoc();
    const ui = uiStore.getState();
    const history = getHistoryStatus();
    const activeIdx0 = getActivePageIndex0();
    const currentPage = doc.pages[activeIdx0];

    return {
      title: doc.title,
      format: doc.format,
      themeId: doc.themeId,
      locale: ui.locale,
      pageIndex: toOneBasedIndex(activeIdx0),
      pageCount: doc.pages.length,
      ...(currentPage ? { currentPageId: currentPage.id } : {}),
      ...(ui.selectedPanelId ? { selectedPanelId: ui.selectedPanelId } : {}),
      selectedBubbleIds: [...ui.selectedBubbleIds],
      selectedStickerIds: ui.selectedStickerId ? [ui.selectedStickerId] : [],
      activeTool: ui.activeTool,
      zoom: ui.zoom,
      readOnly: ui.readOnly,
      styleOptions: { ...doc.styleOptions },
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      documentVersion: history.documentVersion,
    };
  }

  function listCommands(): FumettoKnownCommandType[] {
    return Array.from(registry.keys());
  }

  function subscribe(listener: FumettoBridgeListener): FumettoUnsubscribe {
    if (destroyed) {
      return () => undefined;
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function on(
    type: "aiPageInsertRequested",
    listener: (event: FumettoAiPageInsertRequestedEvent) => void,
  ): FumettoUnsubscribe;
  function on(
    type: "aiPageInsertCancelled",
    listener: (event: FumettoAiPageInsertCancelledEvent) => void,
  ): FumettoUnsubscribe;
  function on(
    type: FumettoBridgeEventType,
    listener: FumettoBridgeListener,
  ): FumettoUnsubscribe;
  function on(
    type: FumettoBridgeEventType,
    listener: (event: never) => void,
  ): FumettoUnsubscribe {
    return subscribe((event) => {
      if (event.type === type) {
        (listener as FumettoBridgeListener)(event);
      }
    });
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    unsubscribeAiPageInsertEvents();
    emit({
      type: "destroyed",
      documentVersion: getDocumentVersion(),
    });
    listeners.clear();
  }

  // =========================================================================
  // Typed fluent domain namespaces
  // =========================================================================

  const api: FumettoAgentApi = {
    bridgeVersion: 1,
    execute,
    executeBatch,
    canExecute,
    getState,
    listCommands,
    docs: () => AGENTIC_DOCS,
    domains: () => listAgenticDomains(registry),
    describe: (commandType?: string) => describeAgenticCommand(registry, commandType),
    guides: (id?: string) => getAgenticGuide(id),
    subscribe,
    on,
    destroy,

    comic: {
      get: (payload, meta) => execute({ type: "comic.get", payload, meta }),
      apply: (payload, meta) => execute({ type: "comic.apply", payload, meta }),
      getDocument: (meta) => execute({ type: "comic.getDocument", meta }),
      setDocument: (payload, meta) => execute({ type: "comic.setDocument", payload, meta }),
      setMeta: (payload, meta) => execute({ type: "comic.setMeta", payload, meta }),
      setStyle: (payload, meta) => execute({ type: "comic.setStyle", payload, meta }),
      setTheme: (payload, meta) => execute({ type: "comic.setTheme", payload, meta }),
      setFormat: (payload, meta) => execute({ type: "comic.setFormat", payload, meta }),
      compose: (payload, meta) => execute({ type: "comic.compose", payload, meta }),
      validate: (payload, meta) => execute({ type: "comic.validate", payload, meta }),
    },

    pages: {
      list: (meta) => execute({ type: "pages.list", meta }),
      get: (payload, meta) => execute({ type: "pages.get", payload, meta }),
      create: (payload, meta) => execute({ type: "pages.create", payload, meta }),
      update: (payload, meta) => execute({ type: "pages.update", payload, meta }),
      delete: (payload, meta) => execute({ type: "pages.delete", payload, meta }),
      duplicate: (payload, meta) => execute({ type: "pages.duplicate", payload, meta }),
      reorder: (payload, meta) => execute({ type: "pages.reorder", payload, meta }),
      applyRecipe: (payload, meta) => execute({ type: "pages.applyRecipe", payload, meta }),
      select: (payload, meta) => execute({ type: "pages.select", payload, meta }),
    },

    panels: {
      list: (payload, meta) => execute({ type: "panels.list", payload, meta }),
      get: (payload, meta) => execute({ type: "panels.get", payload, meta }),
      update: (payload, meta) => execute({ type: "panels.update", payload, meta }),
      setImage: (payload, meta) => execute({ type: "panels.setImage", payload, meta }),
      clearImage: (payload, meta) => execute({ type: "panels.clearImage", payload, meta }),
      setFilter: (payload, meta) => execute({ type: "panels.setFilter", payload, meta }),
      split: (payload, meta) => execute({ type: "panels.split", payload, meta }),
      merge: (payload, meta) => execute({ type: "panels.merge", payload, meta }),
      setSplitRatio: (payload, meta) => execute({ type: "panels.setSplitRatio", payload, meta }),
      setBleed: (payload, meta) => execute({ type: "panels.setBleed", payload, meta }),
      select: (payload, meta) => execute({ type: "panels.select", payload, meta }),
    },

    bubbles: {
      list: (payload, meta) => execute({ type: "bubbles.list", payload, meta }),
      get: (payload, meta) => execute({ type: "bubbles.get", payload, meta }),
      create: (payload, meta) => execute({ type: "bubbles.create", payload, meta }),
      update: (payload, meta) => execute({ type: "bubbles.update", payload, meta }),
      delete: (payload, meta) => execute({ type: "bubbles.delete", payload, meta }),
      setText: (payload, meta) => execute({ type: "bubbles.setText", payload, meta }),
      setTail: (payload, meta) => execute({ type: "bubbles.setTail", payload, meta }),
      reorder: (payload, meta) => execute({ type: "bubbles.reorder", payload, meta }),
      autoPlace: (payload, meta) => execute({ type: "bubbles.autoPlace", payload, meta }),
      select: (payload, meta) => execute({ type: "bubbles.select", payload, meta }),
    },

    characters: {
      list: (meta) => execute({ type: "characters.list", meta }),
      upsert: (payload, meta) => execute({ type: "characters.upsert", payload, meta }),
      delete: (payload, meta) => execute({ type: "characters.delete", payload, meta }),
    },

    stickers: {
      list: (payload, meta) => execute({ type: "stickers.list", payload, meta }),
      create: (payload, meta) => execute({ type: "stickers.create", payload, meta }),
      update: (payload, meta) => execute({ type: "stickers.update", payload, meta }),
      delete: (payload, meta) => execute({ type: "stickers.delete", payload, meta }),
    },

    recipes: {
      catalog: (meta) => execute({ type: "recipes.catalog", meta }),
      themes: (meta) => execute({ type: "recipes.themes", meta }),
      formats: (meta) => execute({ type: "recipes.formats", meta }),
    },

    history: {
      undo: (payload, meta) => execute({ type: "history.undo", payload, meta }),
      redo: (payload, meta) => execute({ type: "history.redo", payload, meta }),
      commit: (payload, meta) => execute({ type: "history.commit", payload, meta }),
      status: (meta) => execute({ type: "history.status", meta }),
    },

    view: {
      setLocale: (payload, meta) => execute({ type: "view.setLocale", payload, meta }),
      goToPage: (payload, meta) => execute({ type: "view.goToPage", payload, meta }),
      nextPage: (meta) => execute({ type: "view.nextPage", meta }),
      previousPage: (meta) => execute({ type: "view.previousPage", meta }),
      setZoom: (payload, meta) => execute({ type: "view.setZoom", payload, meta }),
      setTool: (payload, meta) => execute({ type: "view.setTool", payload, meta }),
      setReadOnly: (payload, meta) => execute({ type: "view.setReadOnly", payload, meta }),
      screenshot: (payload, meta) => execute({ type: "view.screenshot", payload, meta }),
    },

    playback: {
      open: (payload, meta) => execute({ type: "playback.open", payload, meta }),
      close: (meta) => execute({ type: "playback.close", meta }),
      play: (meta) => execute({ type: "playback.play", meta }),
      pause: (meta) => execute({ type: "playback.pause", meta }),
      seek: (payload, meta) => execute({ type: "playback.seek", payload, meta }),
      setOptions: (payload, meta) => execute({ type: "playback.setOptions", payload, meta }),
      status: (meta) => execute({ type: "playback.status", meta }),
    },

    export: {
      json: (payload, meta) => execute({ type: "export.json", payload, meta }),
      svg: (payload, meta) => execute({ type: "export.svg", payload, meta }),
      png: (payload, meta) => execute({ type: "export.png", payload, meta }),
      pdf: (payload, meta) => execute({ type: "export.pdf", payload, meta }),
    },
  };

  return api;
}
