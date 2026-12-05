import { Maximize2, Minus, Plus } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import { ComicStage } from "@/components/Canvas/ComicStage";
import { PlaybackModal } from "@/components/Playback/PlaybackModal";
import { ExportModal, type ExportCompletedEvent } from "@/export/ExportModal";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { getPageFormat } from "@/model/pageFormats";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type {
  ComicBatchOptions,
  ComicCommandEnvelope,
  ComicCommandType,
} from "@/store/commands";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { BublaLocale, ComicPage } from "@/types/comic";
import { CharacterBibleModal } from "./CharacterBibleModal";
import {
  computeFitZoom,
  getResponsiveSidebarDefaults,
  LEFT_OVERLAY_BREAKPOINT_PX,
  RIGHT_OVERLAY_BREAKPOINT_PX,
  STAGE_FIT_PADDING_PX,
} from "./editorHelpers";
import { InspectorPanel } from "./InspectorPanel";
import { PageSidebar } from "./PageSidebar";
import { TopBar } from "./TopBar";
import styles from "./EditorShell.module.scss";

export {
  computeFitZoom,
  getResponsiveSidebarDefaults,
  LEFT_OVERLAY_BREAKPOINT_PX,
  RIGHT_OVERLAY_BREAKPOINT_PX,
  STAGE_FIT_PADDING_PX,
};

export interface EditorShellProps {
  /** Optional isolated comic store instance (defaults to shared `useComicStore`). */
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  /** Optional isolated UI store instance (defaults to shared `useUiStore`). */
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  /** Optional custom command executor (e.g. agentic bridge FIFO queue). */
  onExecuteCommand?: <T extends ComicCommandType>(
    command: ComicCommandEnvelope<T>,
  ) => unknown;
  /** Optional custom batch command executor. */
  onExecuteBatch?: (
    commands: readonly ComicCommandEnvelope[],
    options?: ComicBatchOptions,
  ) => unknown;
  /** Optional custom undo/redo handlers. */
  onUndo?: () => unknown;
  onRedo?: () => unknown;
  /** Optional custom handler for image files dropped or uploaded onto a panel. */
  onDropPanelImageFile?: (panelId: string, file: File) => void | Promise<void>;
  /** Optional custom handler for uploading a character reference image. */
  onUploadCharacterImage?: (file: File) => Promise<string>;
  /** Optional ref forwarded to the active ComicStage `.comicSheet` DOM element. */
  stageSheetRef?: React.Ref<HTMLDivElement>;
  /** Optional callback fired when locale changes from TopBar. */
  onLocaleChange?: (locale: BublaLocale) => void;
  /** Optional callback fired after ExportModal triggers a download. */
  onExportComplete?: (event: ExportCompletedEvent) => void;
  /** Hide specific chrome surfaces when running in compact embed modes. */
  hideTopBar?: boolean;
  hidePageSidebar?: boolean;
  hideInspector?: boolean;
  /** Additional CSS class applied alongside `.bubla-root`. */
  className?: string;
}

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null): void {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as React.MutableRefObject<T | null>).current = value;
  }
}

export const EditorShell: React.FC<EditorShellProps> = ({
  comicStore = useComicStore,
  uiStore = useUiStore,
  onExecuteCommand,
  onExecuteBatch,
  onUndo,
  onRedo,
  onDropPanelImageFile,
  onUploadCharacterImage,
  stageSheetRef,
  onLocaleChange,
  onExportComplete,
  hideTopBar = false,
  hidePageSidebar = false,
  hideInspector = false,
  className,
}) => {
  const doc = useStore(comicStore, (s) => s.document);

  const activePageId = useStore(uiStore, (s) => s.activePageId);
  const activePageIndex = useStore(uiStore, (s) => s.activePageIndex);
  const locale = useStore(uiStore, (s) => s.locale);
  const zoom = useStore(uiStore, (s) => s.zoom);
  const leftSidebarOpen = useStore(uiStore, (s) => s.leftSidebarOpen);
  const rightSidebarOpen = useStore(uiStore, (s) => s.rightSidebarOpen);
  const playbackOpen = useStore(uiStore, (s) => s.playbackOpen);
  const exportModalOpen = useStore(uiStore, (s) => s.exportModalOpen);
  const characterBibleOpen = useStore(uiStore, (s) => s.characterBibleOpen);

  const setActivePageId = useStore(uiStore, (s) => s.setActivePageId);
  const setActivePageIndex = useStore(uiStore, (s) => s.setActivePageIndex);
  const setViewport = useStore(uiStore, (s) => s.setViewport);
  const setPreference = useStore(uiStore, (s) => s.setPreference);
  const zoomIn = useStore(uiStore, (s) => s.zoomIn);
  const zoomOut = useStore(uiStore, (s) => s.zoomOut);
  const resetViewport = useStore(uiStore, (s) => s.resetViewport);
  const setPlaybackOpen = useStore(uiStore, (s) => s.setPlaybackOpen);
  const setExportModalOpen = useStore(uiStore, (s) => s.setExportModalOpen);
  const setCharacterBibleOpen = useStore(uiStore, (s) => s.setCharacterBibleOpen);

  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.topBar ? i18nCtx.LL : getLL(locale ?? doc.locale);

  const [activeStickerKind, setActiveStickerKind] = useState<string>("star");
  const [sheetElement, setSheetElement] = useState<HTMLDivElement | null>(null);
  const stageColumnRef = useRef<HTMLElement | null>(null);
  const autoFittedKeyRef = useRef<string | null>(null);

  const handleSheetRef = useCallback(
    (node: HTMLDivElement | null) => {
      setSheetElement(node);
      assignRef(stageSheetRef, node);
    },
    [stageSheetRef],
  );

  // Collapse floating overlay sidebars automatically on narrow viewports so they
  // never block the canvas, bubbles, or zoom controls on boot or down-resize.
  useLayoutEffect(() => {
    if (typeof window === "undefined") return;

    const applyNarrowDefaults = (width: number, previousWidth?: number) => {
      const defaults = getResponsiveSidebarDefaults(width);
      const state = uiStore.getState();
      const crossedRightDown =
        previousWidth === undefined || previousWidth > RIGHT_OVERLAY_BREAKPOINT_PX;
      const crossedLeftDown =
        previousWidth === undefined || previousWidth > LEFT_OVERLAY_BREAKPOINT_PX;

      if (!defaults.rightSidebarOpen && crossedRightDown && state.rightSidebarOpen) {
        setPreference("rightSidebarOpen", false);
      }
      if (!defaults.leftSidebarOpen && crossedLeftDown && state.leftSidebarOpen) {
        setPreference("leftSidebarOpen", false);
      }
    };

    let prevWidth = window.innerWidth;
    applyNarrowDefaults(prevWidth);

    const handleResize = () => {
      const nextWidth = window.innerWidth;
      applyNarrowDefaults(nextWidth, prevWidth);
      prevWidth = nextWidth;
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [uiStore, setPreference]);

  const fitToView = useCallback((): boolean => {
    const stageEl = stageColumnRef.current;
    if (!stageEl) {
      resetViewport();
      return false;
    }
    const rect = stageEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    const spec = getPageFormat(doc.format);
    const nextZoom = computeFitZoom(
      rect.width,
      rect.height,
      spec.width,
      spec.height,
    );
    setViewport({ zoom: nextZoom, panX: 0, panY: 0 });
    return true;
  }, [doc.format, resetViewport, setViewport]);

  // Fit the comic sheet into the stage on initial mount, starter switch, or page format change.
  useLayoutEffect(() => {
    const fitKey = `${doc.id}:${doc.format}`;
    if (autoFittedKeyRef.current !== fitKey && fitToView()) {
      autoFittedKeyRef.current = fitKey;
    }

    const stageEl = stageColumnRef.current;
    if (!stageEl || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (autoFittedKeyRef.current !== fitKey && fitToView()) {
        autoFittedKeyRef.current = fitKey;
      }
    });
    observer.observe(stageEl);
    return () => observer.disconnect();
  }, [doc.id, doc.format, fitToView]);

  // Dismiss floating overlay drawers when interacting with the canvas stage on narrow screens.
  const handleStagePointerDownCapture = useCallback(() => {
    if (typeof window === "undefined") return;
    const vw = window.innerWidth;
    const state = uiStore.getState();
    if (vw <= RIGHT_OVERLAY_BREAKPOINT_PX && state.rightSidebarOpen) {
      setPreference("rightSidebarOpen", false);
    }
    if (vw <= LEFT_OVERLAY_BREAKPOINT_PX && state.leftSidebarOpen) {
      setPreference("leftSidebarOpen", false);
    }
  }, [uiStore, setPreference]);

  // Resolve active page + index cleanly even after page delete/reorder/reset
  const { activePage, resolvedPageIndex } = useMemo((): {
    activePage: ComicPage | undefined;
    resolvedPageIndex: number;
  } => {
    if (doc.pages.length === 0) {
      return { activePage: undefined, resolvedPageIndex: 0 };
    }
    if (activePageId) {
      const idx = doc.pages.findIndex((p) => p.id === activePageId);
      if (idx !== -1) {
        return { activePage: doc.pages[idx], resolvedPageIndex: idx };
      }
    }
    const clampedIdx = Math.max(0, Math.min(activePageIndex, doc.pages.length - 1));
    return { activePage: doc.pages[clampedIdx], resolvedPageIndex: clampedIdx };
  }, [doc.pages, activePageId, activePageIndex]);

  // Keep uiStore's activePageId aligned when document changes or resets
  useEffect(() => {
    if (activePage && activePage.id !== activePageId) {
      setActivePageIndex(resolvedPageIndex);
      setActivePageId(activePage.id);
    }
  }, [activePage, activePageId, resolvedPageIndex, setActivePageId, setActivePageIndex]);

  const showLeftRail = !hidePageSidebar && leftSidebarOpen;
  const showRightDrawer = !hideInspector && rightSidebarOpen;

  const rootClassName = ["bubla-root", styles.editorRoot, className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={rootClassName}>
      {!hideTopBar && (
        <TopBar
          comicStore={comicStore}
          uiStore={uiStore}
          activePage={activePage}
          activeStickerKind={activeStickerKind}
          onSelectStickerKind={setActiveStickerKind}
          onExecuteCommand={onExecuteCommand}
          onExecuteBatch={onExecuteBatch}
          onUndo={onUndo}
          onRedo={onRedo}
          onLocaleChange={onLocaleChange}
          hideSidebarToggles={hidePageSidebar && hideInspector}
        />
      )}

      <div className={styles.workspace}>
        {showLeftRail && (
          <PageSidebar
            comicStore={comicStore}
            uiStore={uiStore}
            onExecuteCommand={onExecuteCommand}
          />
        )}

        <main
          ref={stageColumnRef}
          className={styles.stageColumn}
          onPointerDownCapture={handleStagePointerDownCapture}
        >
          <ComicStage
            comicStore={comicStore}
            uiStore={uiStore}
            page={activePage}
            onExecuteCommand={onExecuteCommand}
            onUndo={onUndo}
            onRedo={onRedo}
            sheetRef={handleSheetRef}
            onDropPanelImageFile={onDropPanelImageFile}
            activeStickerKind={activeStickerKind}
          />

          {/* Subtle Ink floating zoom controls */}
          <div
            className={styles.zoomHud}
            role="group"
            aria-label={LL.topBar.zoomFit()}
          >
            <button
              type="button"
              className={styles.zoomBtn}
              title={LL.topBar.zoomOut()}
              aria-label={LL.topBar.zoomOut()}
              onClick={zoomOut}
            >
              <Minus size={14} strokeWidth={2} />
            </button>
            <button
              type="button"
              className={styles.zoomPercentBtn}
              title={LL.topBar.zoomFit()}
              onClick={fitToView}
            >
              {LL.topBar.zoomPercent({ value: Math.round(zoom * 100) })}
            </button>
            <button
              type="button"
              className={styles.zoomBtn}
              title={LL.topBar.zoomIn()}
              aria-label={LL.topBar.zoomIn()}
              onClick={zoomIn}
            >
              <Plus size={14} strokeWidth={2} />
            </button>
            <button
              type="button"
              className={styles.zoomBtn}
              title={LL.topBar.zoomFit()}
              aria-label={LL.topBar.zoomFit()}
              onClick={fitToView}
            >
              <Maximize2 size={13} strokeWidth={2} />
            </button>
          </div>
        </main>

        {showRightDrawer && (
          <InspectorPanel
            comicStore={comicStore}
            uiStore={uiStore}
            activePage={activePage}
            onExecuteCommand={onExecuteCommand}
            onDropPanelImageFile={onDropPanelImageFile}
          />
        )}
      </div>

      {/* Modals */}
      <CharacterBibleModal
        open={characterBibleOpen}
        onClose={() => setCharacterBibleOpen(false)}
        comicStore={comicStore}
        uiStore={uiStore}
        onExecuteCommand={onExecuteCommand}
        onUploadCharacterImage={onUploadCharacterImage}
      />

      <ExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        document={doc}
        activePageIndex={resolvedPageIndex}
        stageElement={sheetElement}
        onExportComplete={onExportComplete}
      />

      <PlaybackModal
        open={playbackOpen}
        onClose={() => setPlaybackOpen(false)}
        document={doc}
        page={activePage}
        comicStore={comicStore}
        uiStore={uiStore}
      />
    </div>
  );
};
