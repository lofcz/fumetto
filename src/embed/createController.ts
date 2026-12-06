import type { StoreApi } from "zustand";
import {
  setFumettoAiPageInsert,
  type FumettoAiPageInsertConfig,
} from "@/configs/aiPageInsert";
import { exportPagePng, exportPageSvg } from "@/export/exportImage";
import {
  exportComicPdf,
  type ExportPdfOptions,
  type ExportPdfResult,
} from "@/export/exportPdf";
import {
  exportWireframeBlob,
  type ExportWireframeOptions,
  type ExportWireframeResult,
} from "@/export/exportWireframe";
import { getPageFormat } from "@/model/pageFormats";
import { createBlankDocument } from "@/model/presets";
import { cloneDocument } from "@/model/serialization";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { FumettoDocument, FumettoLocale, ComicPage } from "@/types/comic";
import {
  createAgenticApi,
  type FumettoExportAdapter,
  type FumettoPlaybackAdapter,
} from "./agentic/createAgenticApi";
import type { FumettoPageRef } from "./agentic/types";
import { resolvePageRef } from "./agentic/validators";
import { applyEmbedLocale, normalizeEmbedLocale } from "./localeBridge";
import type {
  FumettoController,
  FumettoPageImageResult,
  FumettoRenderPageImageOptions,
} from "./types";

export const DEFAULT_ON_CHANGE_DEBOUNCE_MS = 400;

const HEADLESS_PNG_1X1_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6i8AAAAASUVORK5CYII=";

export interface CreateFumettoControllerOptions {
  /** Initial canonical Western/European LTR comic document. */
  initialDocument?: FumettoDocument;
  /** Initial editor UI locale (`en`, `cs`, `sk`, `pl`). */
  initialLocale?: FumettoLocale;
  /** Initial read-only flag for direct teacher UI editing. */
  initialReadOnly?: boolean;
  /** Optional initial AI page insertion config for page rail gap triggers. */
  initialAiPageInsert?: FumettoAiPageInsertConfig | null;
  /** Comic Zustand store (defaults to shared `useComicStore`). */
  comicStore?: StoreApi<ComicStore>;
  /** UI Zustand store (defaults to shared `useUiStore`). */
  uiStore?: StoreApi<UiStore>;
  /** Debounced document change callback (suppressed for host `setDocument`). */
  onChange?: (document: FumettoDocument) => void;
  /** Debounce interval in milliseconds (default: 400ms). */
  onChangeDebounceMs?: number;
  /** Optional accessor for the live comic sheet DOM element (for SnapDOM capture). */
  getStageElement?: () => Element | null;
  /** Optional custom playback adapter for agentic `playback.*` commands. */
  playbackAdapter?: FumettoPlaybackAdapter;
  /** Optional teardown hook invoked when `controller.destroy()` runs. */
  onDestroy?: () => void;
}

function normalizeHostDocument(doc: FumettoDocument): FumettoDocument {
  const cloned = cloneDocument(doc);
  return {
    ...cloned,
    readingDirection: "ltr",
  };
}

function isBrowserDomAvailable(): boolean {
  return (
    typeof document !== "undefined" &&
    typeof document.createElement === "function"
  );
}

/**
 * Composes the typed 73-command Agentic Bridge (`createAgenticApi`) with imperative
 * `FumettoController` host methods, live Zustand store bindings, and a debounced
 * `onChange` watcher (400ms default) with deterministic echo suppression on host
 * `setDocument(...)`.
 */
export function createFumettoController(
  options: CreateFumettoControllerOptions = {},
): FumettoController {
  const comicStore: StoreApi<ComicStore> = options.comicStore ?? useComicStore;
  const uiStore: StoreApi<UiStore> = options.uiStore ?? useUiStore;
  const debounceMs =
    typeof options.onChangeDebounceMs === "number" &&
    Number.isFinite(options.onChangeDebounceMs) &&
    options.onChangeDebounceMs >= 0
      ? options.onChangeDebounceMs
      : DEFAULT_ON_CHANGE_DEBOUNCE_MS;

  const initialLocale = normalizeEmbedLocale(
    options.initialLocale ?? options.initialDocument?.locale ?? uiStore.getState().locale,
  );
  const initialReadOnly = Boolean(options.initialReadOnly);

  let destroyed = false;
  let suppressEchoDepth = 0;
  let pendingChangeTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingChangeDoc: FumettoDocument | null = null;

  function clearPendingOnChange(): void {
    if (pendingChangeTimer !== null) {
      clearTimeout(pendingChangeTimer);
      pendingChangeTimer = null;
    }
    pendingChangeDoc = null;
  }

  function flushOnChange(doc: FumettoDocument): void {
    if (destroyed || !options.onChange) return;
    try {
      options.onChange(cloneDocument(doc));
    } catch {
      // Isolate host onChange errors from editor state transitions
    }
  }

  function scheduleOnChange(doc: FumettoDocument): void {
    if (destroyed || !options.onChange) return;
    if (debounceMs === 0) {
      clearPendingOnChange();
      flushOnChange(doc);
      return;
    }
    pendingChangeDoc = doc;
    if (pendingChangeTimer !== null) {
      clearTimeout(pendingChangeTimer);
    }
    pendingChangeTimer = setTimeout(() => {
      const nextDoc = pendingChangeDoc;
      pendingChangeTimer = null;
      pendingChangeDoc = null;
      if (!destroyed && nextDoc) {
        flushOnChange(nextDoc);
      }
    }, debounceMs);
  }

  function syncUiActivePageForDoc(doc: FumettoDocument): void {
    const ui = uiStore.getState();
    const currentId = ui.activePageId;
    if (currentId) {
      const idx = doc.pages.findIndex((p) => p.id === currentId);
      if (idx >= 0) {
        if (ui.activePageIndex !== idx) {
          uiStore.setState({ activePageIndex: idx });
        }
        return;
      }
    }
    const firstPage = doc.pages[0] ?? null;
    uiStore.setState({
      activePageIndex: 0,
      activePageId: firstPage?.id ?? null,
    });
    uiStore.getState().clearSelection();
  }

  // Hydrate initial document & UI state without triggering onChange echo
  suppressEchoDepth += 1;
  try {
    const initialDoc = options.initialDocument
      ? normalizeHostDocument(options.initialDocument)
      : comicStore.getState().document.pages.length > 0
        ? normalizeHostDocument(comicStore.getState().document)
        : createBlankDocument({ locale: initialLocale });

    comicStore.getState().resetDocument(initialDoc, { preserveHistory: false });
    syncUiActivePageForDoc(initialDoc);
    uiStore.getState().setReadOnly(initialReadOnly);
    applyEmbedLocale(initialLocale, { uiStore });
    if (options.initialAiPageInsert !== undefined) {
      setFumettoAiPageInsert(options.initialAiPageInsert);
    }
  } finally {
    suppressEchoDepth -= 1;
  }

  let lastObservedDoc: FumettoDocument = comicStore.getState().document;

  function getActivePageIndex0(): number {
    const doc = comicStore.getState().document;
    const ui = uiStore.getState();
    if (ui.activePageId) {
      const idx = doc.pages.findIndex((p) => p.id === ui.activePageId);
      if (idx >= 0) return idx;
    }
    return Math.max(
      0,
      Math.min(Math.max(0, doc.pages.length - 1), ui.activePageIndex),
    );
  }

  function resolveTargetPage(pageRef?: FumettoPageRef): {
    doc: FumettoDocument;
    page: ComicPage;
  } {
    const doc = comicStore.getState().document;
    const resolved = resolvePageRef(doc, pageRef, getActivePageIndex0());
    return { doc, page: resolved.page };
  }

  const exportAdapter: FumettoExportAdapter = {
    screenshot: async (page, opts) => {
      const doc = comicStore.getState().document;
      if (!isBrowserDomAvailable()) {
        const format = getPageFormat(doc.format);
        return {
          mimeType: opts.mimeType,
          dataUrl: HEADLESS_PNG_1X1_DATA_URL,
          width: Math.round(format.width * opts.scale),
          height: Math.round(format.height * opts.scale),
          pageId: page.id,
        };
      }
      const rendered = await exportPagePng(page, doc, {
        mimeType: opts.mimeType,
        scale: opts.scale,
        stageElement: options.getStageElement?.() ?? null,
      });
      return {
        mimeType: opts.mimeType,
        dataUrl: rendered.dataUrl,
        width: rendered.width,
        height: rendered.height,
        pageId: page.id,
      };
    },
    svg: async (page, opts) => {
      const doc = comicStore.getState().document;
      const rendered = await exportPageSvg(page, doc, {
        includeBubbles: opts.includeBubbles,
        coloringMode: opts.coloringMode,
        embedImages: isBrowserDomAvailable(),
      });
      return {
        content: rendered.svg,
        width: rendered.width,
        height: rendered.height,
      };
    },
    png: async (page, opts) => {
      const doc = comicStore.getState().document;
      if (!isBrowserDomAvailable()) {
        const format = getPageFormat(doc.format);
        return {
          dataUrl: HEADLESS_PNG_1X1_DATA_URL,
          width: Math.round(format.width * opts.scale),
          height: Math.round(format.height * opts.scale),
        };
      }
      const rendered = await exportPagePng(page, doc, {
        scale: opts.scale,
        includeBubbles: opts.includeBubbles,
        coloringMode: opts.coloringMode,
        mimeType: "image/png",
        stageElement: options.getStageElement?.() ?? null,
      });
      return {
        dataUrl: rendered.dataUrl,
        width: rendered.width,
        height: rendered.height,
      };
    },
    pdf: async (doc, opts) => {
      const rendered = await exportComicPdf(doc, {
        coloringMode: opts.coloringMode,
        includeBubbles: opts.includeBubbles,
        mode: opts.coloringMode ? "coloring" : "standard",
      });
      return {
        dataUrl: rendered.dataUrl,
        pageCount: rendered.pageCount,
        filename: rendered.filename,
      };
    },
  };

  const agentApi = createAgenticApi({
    comicStore,
    wrapStoreWrite: (fn) => {
      suppressEchoDepth += 1;
      try {
        const result = fn();
        lastObservedDoc = comicStore.getState().document;
        return result;
      } finally {
        suppressEchoDepth -= 1;
      }
    },
    uiStore,
    initialLocale,
    initialReadOnly,
    onLocaleChange: (nextLocale) => {
      applyEmbedLocale(nextLocale, { uiStore });
    },
    playbackAdapter: options.playbackAdapter,
    exportAdapter,
    onDocumentChange: (doc) => {
      if (destroyed || suppressEchoDepth > 0) return;
      lastObservedDoc = comicStore.getState().document;
      scheduleOnChange(doc);
    },
  });

  // Watch live UI mutations on comicStore (suppressed during host setDocument & agentic internal writes)
  const unsubscribeComicStore = comicStore.subscribe((state) => {
    if (destroyed) return;
    if (state.document === lastObservedDoc) return;
    lastObservedDoc = state.document;
    if (suppressEchoDepth > 0) return;
    scheduleOnChange(state.document);
  });

  function getDocument(): FumettoDocument {
    return cloneDocument(comicStore.getState().document);
  }

  function setDocument(nextDoc: FumettoDocument): void {
    if (destroyed) return;
    clearPendingOnChange();
    suppressEchoDepth += 1;
    try {
      const normalized = normalizeHostDocument(nextDoc);
      comicStore.getState().resetDocument(normalized, { preserveHistory: false });
      lastObservedDoc = comicStore.getState().document;
      syncUiActivePageForDoc(normalized);
    } finally {
      suppressEchoDepth -= 1;
    }
  }

  function setLocale(locale: FumettoLocale): void {
    if (destroyed) return;
    applyEmbedLocale(locale, { uiStore });
  }

  function setReadOnly(readOnly: boolean): void {
    if (destroyed) return;
    uiStore.getState().setReadOnly(Boolean(readOnly));
  }

  function isReadOnly(): boolean {
    return uiStore.getState().readOnly;
  }

  function setAiPageInsert(config?: FumettoAiPageInsertConfig | null): void {
    if (destroyed) return;
    setFumettoAiPageInsert(config);
  }

  async function renderPageImage(
    pageRef?: FumettoPageRef,
    renderOptions?: FumettoRenderPageImageOptions,
  ): Promise<FumettoPageImageResult> {
    const { doc, page } = resolveTargetPage(pageRef);
    const rendered = await exportPagePng(page, doc, {
      ...renderOptions,
      stageElement: options.getStageElement?.() ?? null,
    });
    return {
      blob: rendered.blob,
      dataUrl: rendered.dataUrl,
      width: rendered.width,
      height: rendered.height,
      mimeType: rendered.mimeType,
      pageId: page.id,
    };
  }

  async function exportPdf(
    pdfOptions?: ExportPdfOptions,
  ): Promise<ExportPdfResult> {
    return exportComicPdf(comicStore.getState().document, pdfOptions);
  }

  async function exportWireframe(
    pageRef?: FumettoPageRef,
    wireframeOptions?: ExportWireframeOptions,
  ): Promise<ExportWireframeResult> {
    const { doc, page } = resolveTargetPage(pageRef);
    return exportWireframeBlob(page, doc.format, wireframeOptions);
  }

  async function openPlayback(pageRef?: FumettoPageRef): Promise<void> {
    if (destroyed) return;
    const res = await agentApi.playback.open(
      pageRef !== undefined ? { pageRef } : undefined,
      { source: "host" },
    );
    if (!res.ok) {
      const msg = res.errors?.[0]?.message ?? "Failed to open playback";
      throw new Error(msg);
    }
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    clearPendingOnChange();
    unsubscribeComicStore();
    setFumettoAiPageInsert(null);
    agentApi.destroy();
    try {
      options.onDestroy?.();
    } catch {
      // Ensure destroy remains safe and idempotent even if host cleanup throws
    }
  }

  return {
    ...agentApi,
    getDocument,
    setDocument,
    setLocale,
    setReadOnly,
    isReadOnly,
    setAiPageInsert,
    renderPageImage,
    renderPagePng: renderPageImage,
    exportPdf,
    exportWireframe,
    openPlayback,
    destroy,
  };
}
