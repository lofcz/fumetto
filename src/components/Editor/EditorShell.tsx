import { ChevronLeft, ChevronRight, Maximize2, Minus, Plus } from "lucide-react";
import type React from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import { ComicStage } from "@/components/Canvas/ComicStage";
import { PlaybackModal } from "@/components/Playback/PlaybackModal";
import {
  createDemoStarterDocument,
  type DemoStarterId,
} from "@/demo/DemoGallery";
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
import type { FumettoDocument, FumettoLocale, ComicPage } from "@/types/comic";
import { CharacterBibleModal } from "./CharacterBibleModal";
import {
  computeFitZoom,
  getResponsiveSidebarDefaults,
  LEFT_OVERLAY_BREAKPOINT_PX,
  RIGHT_OVERLAY_BREAKPOINT_PX,
  STAGE_FIT_PADDING_PX,
} from "./editorHelpers";
import { ImportDialog } from "./ImportDialog";
import { InspectorPanel } from "./InspectorPanel";
import { PageSidebar } from "./PageSidebar";
import {
  clampLeftPaneWidth,
  clampRightPaneWidth,
  LEFT_PANE_MAX,
  LEFT_PANE_MIN,
  readLeftPanePreference,
  readLeftPaneWidth,
  readRightPanePreference,
  readRightPaneWidth,
  RIGHT_PANE_MAX,
  RIGHT_PANE_MIN,
  scaleLeftPaneWidth,
  scaleRightPaneWidth,
  writeLeftPaneWidth,
  writeRightPaneWidth,
  type PaneSizePreference,
} from "./paneSize";
import { TopBar } from "./TopBar";
import styles from "./EditorShell.module.scss";

export {
  computeFitZoom,
  getResponsiveSidebarDefaults,
  LEFT_OVERLAY_BREAKPOINT_PX,
  RIGHT_OVERLAY_BREAKPOINT_PX,
  STAGE_FIT_PADDING_PX,
};

const NARROW_RIGHT_PANEL_PX = 1100;
const NARROW_LEFT_PANEL_PX = 840;

const PANEL_TOGGLE_COPY: Readonly<
  Record<
    FumettoLocale,
    {
      collapseLeft: string;
      expandLeft: string;
      collapseRight: string;
      expandRight: string;
    }
  >
> = {
  en: {
    collapseLeft: "Hide pages panel",
    expandLeft: "Show pages panel",
    collapseRight: "Hide inspector panel",
    expandRight: "Show inspector panel",
  },
  cs: {
    collapseLeft: "Skrýt panel stránek",
    expandLeft: "Zobrazit panel stránek",
    collapseRight: "Skrýt panel vlastností",
    expandRight: "Zobrazit panel vlastností",
  },
  sk: {
    collapseLeft: "Skryť panel strán",
    expandLeft: "Zobraziť panel strán",
    collapseRight: "Skryť panel vlastností",
    expandRight: "Zobraziť panel vlastností",
  },
  pl: {
    collapseLeft: "Ukryj panel stron",
    expandLeft: "Pokaż panel stron",
    collapseRight: "Ukryj panel właściwości",
    expandRight: "Pokaż panel właściwości",
  },
};

const measureHostWidth = (editorRoot?: HTMLElement | null): number => {
  const embed = editorRoot?.closest(
    ".fumetto-embed-root",
  ) as HTMLElement | null;
  return (
    embed?.clientWidth ||
    editorRoot?.clientWidth ||
    (typeof document !== "undefined"
      ? document.querySelector(".fumetto-embed-root")?.clientWidth
      : 0) ||
    (typeof window !== "undefined" ? window.innerWidth : 1440)
  );
};

export interface EditorShellProps {
  /** Optional isolated comic store instance (defaults to shared `useComicStore`). */
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  /** Optional isolated UI store instance (defaults to shared `useUiStore`). */
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  /** Active starter ID highlighted in the File / Examples menu. */
  activeStarterId?: DemoStarterId | null;
  /** Optional handler invoked when the user chooses an example or New blank comic. */
  onSelectStarter?: (id: DemoStarterId) => void;
  /** Optional callback fired after ImportDialog imports a valid comic document. */
  onImportDocument?: (doc: FumettoDocument) => void;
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
  onLocaleChange?: (locale: FumettoLocale) => void;
  /** Optional callback fired after ExportModal triggers a download. */
  onExportComplete?: (event: ExportCompletedEvent) => void;
  /** Hide specific chrome surfaces when running in compact embed modes. */
  hideTopBar?: boolean;
  hidePageSidebar?: boolean;
  hideInspector?: boolean;
  /** Additional CSS class applied alongside `.fumetto-root`. */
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
  activeStarterId = null,
  onSelectStarter,
  onImportDocument,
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
  const effectiveLocale: FumettoLocale = locale ?? doc.locale ?? "en";
  const LL = i18nCtx?.LL?.topBar ? i18nCtx.LL : getLL(effectiveLocale);
  const toggleCopy = PANEL_TOGGLE_COPY[effectiveLocale] ?? PANEL_TOGGLE_COPY.en;

  const [activeStickerKind, setActiveStickerKind] = useState<string>("star");
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [sheetElement, setSheetElement] = useState<HTMLDivElement | null>(null);
  const editorRootRef = useRef<HTMLDivElement | null>(null);
  const stageColumnRef = useRef<HTMLElement | null>(null);
  const autoFittedKeyRef = useRef<string | null>(null);

  // 1:1 Fika smooth-morph collapsible + drag-resizable left & right panels
  const leftPanelPinnedRef = useRef<"open" | "closed" | null>(null);
  const rightPanelPinnedRef = useRef<"open" | "closed" | null>(null);

  const applyLeftPanelAuto = useCallback(
    (width: number) => {
      const pinned = leftPanelPinnedRef.current;
      const nextOpen = pinned ? pinned === "open" : width > NARROW_LEFT_PANEL_PX;
      if (uiStore.getState().leftSidebarOpen !== nextOpen) {
        uiStore.getState().setPreference("leftSidebarOpen", nextOpen);
      }
    },
    [uiStore],
  );

  const applyRightPanelAuto = useCallback(
    (width: number) => {
      const pinned = rightPanelPinnedRef.current;
      const nextOpen = pinned ? pinned === "open" : width > NARROW_RIGHT_PANEL_PX;
      if (uiStore.getState().rightSidebarOpen !== nextOpen) {
        uiStore.getState().setPreference("rightSidebarOpen", nextOpen);
      }
    },
    [uiStore],
  );

  const toggleLeftPanel = useCallback(() => {
    const nextOpen = !uiStore.getState().leftSidebarOpen;
    leftPanelPinnedRef.current = nextOpen ? "open" : "closed";
    setPreference("leftSidebarOpen", nextOpen);
  }, [uiStore, setPreference]);

  const toggleRightPanel = useCallback(() => {
    const nextOpen = !uiStore.getState().rightSidebarOpen;
    rightPanelPinnedRef.current = nextOpen ? "open" : "closed";
    setPreference("rightSidebarOpen", nextOpen);
  }, [uiStore, setPreference]);

  const [panelMotionReady, setPanelMotionReady] = useState(false);
  const panelMotionReadyRef = useRef(false);

  const leftDockOpen = leftSidebarOpen;
  const rightDockOpen = rightSidebarOpen;

  const [leftPaneWidth, setLeftPaneWidth] = useState(() =>
    readLeftPaneWidth(measureHostWidth()),
  );
  const [rightPaneWidth, setRightPaneWidth] = useState(() =>
    readRightPaneWidth(measureHostWidth()),
  );
  const [leftPaneDragging, setLeftPaneDragging] = useState(false);
  const [rightPaneDragging, setRightPaneDragging] = useState(false);
  const [hostResizing, setHostResizing] = useState(false);

  const leftPaneWidthRef = useRef(leftPaneWidth);
  const leftPanePrefRef = useRef<PaneSizePreference | null>(null);
  const leftPaneDraggingRef = useRef(false);

  const rightPaneWidthRef = useRef(rightPaneWidth);
  const rightPanePrefRef = useRef<PaneSizePreference | null>(null);
  const rightPaneDraggingRef = useRef(false);

  const hostResizeIdleRef = useRef(0);
  const lastHostWidthRef = useRef(0);
  const applyHostLayoutRef = useRef<(width: number) => void>(() => {});

  useEffect(() => {
    leftPaneWidthRef.current = leftPaneWidth;
  }, [leftPaneWidth]);

  useEffect(() => {
    rightPaneWidthRef.current = rightPaneWidth;
  }, [rightPaneWidth]);

  const measureEditorWidth = useCallback(
    () =>
      editorRootRef.current?.clientWidth ||
      measureHostWidth(editorRootRef.current),
    [],
  );

  const applyHostLayout = useCallback(
    (width: number) => {
      applyLeftPanelAuto(width);
      applyRightPanelAuto(width);

      if (!leftPanePrefRef.current) {
        leftPanePrefRef.current = readLeftPanePreference(width);
      }
      if (!leftPaneDraggingRef.current) {
        const nextLeft = scaleLeftPaneWidth(leftPanePrefRef.current, width);
        if (nextLeft !== leftPaneWidthRef.current) {
          leftPaneWidthRef.current = nextLeft;
          setLeftPaneWidth(nextLeft);
        }
      }

      if (!rightPanePrefRef.current) {
        rightPanePrefRef.current = readRightPanePreference(width);
      }
      if (!rightPaneDraggingRef.current) {
        const nextRight = scaleRightPaneWidth(rightPanePrefRef.current, width);
        if (nextRight !== rightPaneWidthRef.current) {
          rightPaneWidthRef.current = nextRight;
          setRightPaneWidth(nextRight);
        }
      }
    },
    [applyLeftPanelAuto, applyRightPanelAuto],
  );

  useLayoutEffect(() => {
    applyHostLayoutRef.current = applyHostLayout;
  }, [applyHostLayout]);

  const onLeftPaneResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !leftSidebarOpen) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = leftPaneWidthRef.current;
    leftPaneDraggingRef.current = true;
    setLeftPaneDragging(true);

    const onMove = (moveEvent: PointerEvent) => {
      const hostWidth = editorRootRef.current?.clientWidth;
      const next = clampLeftPaneWidth(
        startWidth + (moveEvent.clientX - startX),
        hostWidth,
      );
      leftPaneWidthRef.current = next;
      setLeftPaneWidth(next);
    };
    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      const hostWidth = editorRootRef.current?.clientWidth;
      leftPanePrefRef.current = writeLeftPaneWidth(
        leftPaneWidthRef.current,
        hostWidth,
      );
      leftPaneDraggingRef.current = false;
      setLeftPaneDragging(false);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  const onRightPaneResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !rightSidebarOpen) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = rightPaneWidthRef.current;
    rightPaneDraggingRef.current = true;
    setRightPaneDragging(true);

    const onMove = (moveEvent: PointerEvent) => {
      const hostWidth = editorRootRef.current?.clientWidth;
      const next = clampRightPaneWidth(
        startWidth + (startX - moveEvent.clientX),
        hostWidth,
      );
      rightPaneWidthRef.current = next;
      setRightPaneWidth(next);
    };
    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      const hostWidth = editorRootRef.current?.clientWidth;
      rightPanePrefRef.current = writeRightPaneWidth(
        rightPaneWidthRef.current,
        hostWidth,
      );
      rightPaneDraggingRef.current = false;
      setRightPaneDragging(false);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  // Observe editor root & window resize with Fika's double-rAF motion readiness gate
  useEffect(() => {
    if (typeof window === "undefined") return;

    const onHostResize = () => {
      if (!panelMotionReadyRef.current) return;
      const width = measureEditorWidth();
      if (width === lastHostWidthRef.current) return;
      lastHostWidthRef.current = width;
      setHostResizing(true);
      window.clearTimeout(hostResizeIdleRef.current);
      hostResizeIdleRef.current = window.setTimeout(
        () => setHostResizing(false),
        120,
      );
      applyHostLayoutRef.current(width);
    };

    window.addEventListener("resize", onHostResize);
    window.visualViewport?.addEventListener("resize", onHostResize);

    lastHostWidthRef.current = measureEditorWidth();
    applyHostLayoutRef.current(lastHostWidthRef.current);

    let cancelled = false;
    const enableMotion = () => {
      if (cancelled) return;
      panelMotionReadyRef.current = true;
      setPanelMotionReady(true);
    };
    requestAnimationFrame(() => requestAnimationFrame(enableMotion));

    const root = editorRootRef.current;
    let editorResizeObserver: ResizeObserver | null = null;
    if (root && typeof ResizeObserver !== "undefined") {
      editorResizeObserver = new ResizeObserver(() => {
        if (!panelMotionReadyRef.current) return;
        onHostResize();
      });
      editorResizeObserver.observe(root);
    }

    return () => {
      cancelled = true;
      editorResizeObserver?.disconnect();
      editorResizeObserver = null;
      window.clearTimeout(hostResizeIdleRef.current);
      window.removeEventListener("resize", onHostResize);
      window.visualViewport?.removeEventListener("resize", onHostResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bind delegated Fika tooltips automatically when mounted standalone/embedded outside #fumetto-shell
  useEffect(() => {
    const root = editorRootRef.current;
    if (!root || root.closest("#fumetto-shell")) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    void import("@/utils/tooltipBindCore").then(({ bindTooltips }) => {
      if (cancelled) return;
      dispose = bindTooltips(root);
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);

  const handleSheetRef = useCallback(
    (node: HTMLDivElement | null) => {
      setSheetElement(node);
      assignRef(stageSheetRef, node);
    },
    [stageSheetRef],
  );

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

  const handleSelectStarter = useCallback(
    (id: DemoStarterId) => {
      if (onSelectStarter) {
        onSelectStarter(id);
        return;
      }
      const nextDoc = createDemoStarterDocument(id, effectiveLocale);
      comicStore.getState().resetDocument(nextDoc);
      const ui = uiStore.getState();
      ui.setActivePageId(nextDoc.pages[0]?.id ?? null);
      ui.setActivePageIndex(0);
      ui.clearSelection();
      ui.resetViewport();
    },
    [onSelectStarter, effectiveLocale, comicStore, uiStore],
  );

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

  const leftToggleLabel = leftDockOpen
    ? toggleCopy.collapseLeft
    : toggleCopy.expandLeft;
  const rightToggleLabel = rightDockOpen
    ? toggleCopy.collapseRight
    : toggleCopy.expandRight;

  const rootClassName = ["fumetto-root", styles.editorRoot, className]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={editorRootRef}
      className={rootClassName}
      style={
        {
          "--left-pane-width": `${leftPaneWidth}px`,
          "--right-pane-width": `${rightPaneWidth}px`,
        } as CSSProperties
      }
    >
      {!hideTopBar && (
        <TopBar
          comicStore={comicStore}
          uiStore={uiStore}
          activePage={activePage}
          activeStarterId={activeStarterId}
          activeStickerKind={activeStickerKind}
          onSelectStickerKind={setActiveStickerKind}
          onSelectStarter={handleSelectStarter}
          onOpenImport={() => setImportModalOpen(true)}
          onExecuteCommand={onExecuteCommand}
          onExecuteBatch={onExecuteBatch}
          onUndo={onUndo}
          onRedo={onRedo}
          onLocaleChange={onLocaleChange}
        />
      )}

      <div className={styles.workspace}>
        {/* Left Pages Panel — 1:1 Fika collapsible + drag-resizable slot */}
        {!hidePageSidebar && (
          <div
            className={[
              styles.leftPanelSlot,
              leftDockOpen ? styles.docked : "",
              !panelMotionReady || leftPaneDragging || hostResizing
                ? styles.instant
                : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <div className={styles.leftPanelClip}>
              <PageSidebar
                comicStore={comicStore}
                uiStore={uiStore}
                onExecuteCommand={onExecuteCommand}
              />
            </div>
            <div
              className={[
                styles.layoutSeparator,
                styles.leftPanelResizer,
                leftPaneDragging ? styles.resizerActive : "",
              ]
                .filter(Boolean)
                .join(" ")}
              role="separator"
              aria-orientation="vertical"
              aria-hidden={!leftDockOpen}
              aria-valuemin={LEFT_PANE_MIN}
              aria-valuemax={LEFT_PANE_MAX}
              aria-valuenow={leftPaneWidth}
              onPointerDown={onLeftPaneResizePointerDown}
            />
            <button
              type="button"
              className={[
                styles.leftPanelToggle,
                !leftDockOpen ? styles.collapsed : "",
              ]
                .filter(Boolean)
                .join(" ")}
              data-tooltip={leftToggleLabel}
              data-tooltip-placement="right"
              aria-label={leftToggleLabel}
              aria-expanded={leftDockOpen}
              onClick={toggleLeftPanel}
            >
              <ChevronLeft
                size={14}
                strokeWidth={2}
                className={styles.toggleChevron}
              />
            </button>
          </div>
        )}

        <main ref={stageColumnRef} className={styles.stageColumn}>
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
              data-tooltip={LL.topBar.zoomOut()}
              data-tooltip-placement="top"
              aria-label={LL.topBar.zoomOut()}
              onClick={zoomOut}
            >
              <Minus size={14} strokeWidth={2} />
            </button>
            <button
              type="button"
              className={styles.zoomPercentBtn}
              data-tooltip={LL.topBar.zoomFit()}
              data-tooltip-placement="top"
              onClick={fitToView}
            >
              {LL.topBar.zoomPercent({ value: Math.round(zoom * 100) })}
            </button>
            <button
              type="button"
              className={styles.zoomBtn}
              data-tooltip={LL.topBar.zoomIn()}
              data-tooltip-placement="top"
              aria-label={LL.topBar.zoomIn()}
              onClick={zoomIn}
            >
              <Plus size={14} strokeWidth={2} />
            </button>
            <button
              type="button"
              className={styles.zoomBtn}
              data-tooltip={LL.topBar.zoomFit()}
              data-tooltip-placement="top"
              aria-label={LL.topBar.zoomFit()}
              onClick={fitToView}
            >
              <Maximize2 size={13} strokeWidth={2} />
            </button>
          </div>
        </main>

        {/* Right Inspector Panel — 1:1 Fika collapsible + drag-resizable slot */}
        {!hideInspector && (
          <div
            className={[
              styles.rightPanelSlot,
              rightDockOpen ? styles.docked : "",
              !panelMotionReady || rightPaneDragging || hostResizing
                ? styles.instant
                : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <div
              className={[
                styles.layoutSeparator,
                styles.rightPanelResizer,
                rightPaneDragging ? styles.resizerActive : "",
              ]
                .filter(Boolean)
                .join(" ")}
              role="separator"
              aria-orientation="vertical"
              aria-hidden={!rightDockOpen}
              aria-valuemin={RIGHT_PANE_MIN}
              aria-valuemax={RIGHT_PANE_MAX}
              aria-valuenow={rightPaneWidth}
              onPointerDown={onRightPaneResizePointerDown}
            />
            <button
              type="button"
              className={[
                styles.rightPanelToggle,
                !rightDockOpen ? styles.collapsed : "",
              ]
                .filter(Boolean)
                .join(" ")}
              data-tooltip={rightToggleLabel}
              data-tooltip-placement="left"
              aria-label={rightToggleLabel}
              aria-expanded={rightDockOpen}
              onClick={toggleRightPanel}
            >
              <ChevronRight
                size={14}
                strokeWidth={2}
                className={styles.toggleChevron}
              />
            </button>
            <div className={styles.rightPanelClip}>
              <InspectorPanel
                comicStore={comicStore}
                uiStore={uiStore}
                activePage={activePage}
                onExecuteCommand={onExecuteCommand}
                onDropPanelImageFile={onDropPanelImageFile}
              />
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      <ImportDialog
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        comicStore={comicStore}
        uiStore={uiStore}
        onImported={onImportDocument}
      />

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
