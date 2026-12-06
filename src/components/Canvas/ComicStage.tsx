import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useGesture } from "@use-gesture/react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import { clampSplitRatio, resolveFrameTree } from "@/geometry/frameTree";
import {
  computeRatioFromPointer,
  extractGutterHandles,
  type GutterHandle,
} from "@/geometry/gutters";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { getPageFormat } from "@/model/pageFormats";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type {
  ComicCommandEnvelope,
  ComicCommandType,
} from "@/store/commands";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  useUiStore,
  type UiStore,
} from "@/store/uiStore";
import type {
  FumettoDocument,
  ComicBubble,
  ComicPage,
  ComicSticker,
  EditorTool,
  ImageTransform,
  Point2D,
  ResolvedPanelGeometry,
} from "@/types/comic";
import type { BubbleMutationMeta } from "./BubbleItem";
import { BubbleLayer } from "./BubbleLayer";
import { InkLayer } from "./InkLayer";
import { KnifeOverlay } from "./KnifeOverlay";
import { PanelView } from "./PanelView";
import { StickerLayer, type StickerMutationMeta } from "./StickerLayer";
import styles from "./ComicStage.module.scss";

export interface ComicStageLayerContext {
  document: FumettoDocument;
  page: ComicPage;
  pageWidth: number;
  pageHeight: number;
  panels: readonly ResolvedPanelGeometry[];
  zoom: number;
  activeTool: EditorTool;
  readOnly: boolean;
}

export interface ComicStageProps {
  /** Optional explicit document; defaults to live `document` from `comicStore`. */
  document?: FumettoDocument;
  /** Optional explicit page; defaults to activePageId/activePageIndex from `uiStore`. */
  page?: ComicPage;
  /** Optional isolated comic store instance (defaults to shared `useComicStore`). */
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  /** Optional isolated UI store instance (defaults to shared `useUiStore`). */
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  /** Optional custom command executor (defaults to `comicStore.getState().execute`). */
  onExecuteCommand?: <T extends ComicCommandType>(
    command: ComicCommandEnvelope<T>,
  ) => unknown;
  /** Optional custom undo/redo handlers (default to `comicStore.getState().undo/redo`). */
  onUndo?: () => unknown;
  onRedo?: () => unknown;
  /** Optional ref to the `.comicSheet` DOM element (for screenshot/export). */
  sheetRef?: React.Ref<HTMLDivElement>;
  /** Optional custom handler for image files dropped or uploaded onto a panel. */
  onDropPanelImageFile?: (panelId: string, file: File) => void | Promise<void>;
  /** Active sticker kind when `activeTool === 'sticker'`. */
  activeStickerKind?: string;
  /** Optional ink brush styling overrides when `activeTool === 'ink'`. */
  inkColor?: string;
  inkSize?: number;
  inkOpacity?: number;
  /** Optional toggle for image-pan mode on selected panels. */
  imagePanMode?: boolean;
  /** Optional custom overrides for BubbleLayer / StickerLayer. */
  renderBubbleLayer?: (ctx: ComicStageLayerContext) => React.ReactNode;
  bubbleLayer?: React.ReactNode;
  renderStickerLayer?: (ctx: ComicStageLayerContext) => React.ReactNode;
  stickerLayer?: React.ReactNode;
  /** Enable scoped stage keyboard shortcuts (default: true). */
  enableKeyboardShortcuts?: boolean;
  className?: string;
}

const INTERACTIVE_CONTROL_SELECTOR =
  'button, a[href], summary, [role="button"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="switch"], [role="radio"], [role="option"], [role="link"]';

const MODAL_SELECTOR = 'dialog, [role="dialog"], [aria-modal="true"]';

const EDITABLE_SELECTOR =
  '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"]';

const mountedStages = new Map<string, () => HTMLDivElement | null>();
let activeStageId: string | null = null;
let stageInstanceSeq = 0;

function resolveDeepElement(
  target: Event | EventTarget | null,
): Element | null {
  if (!target) return null;
  let raw: EventTarget | null;
  if (typeof Event !== "undefined" && target instanceof Event) {
    const path =
      typeof target.composedPath === "function" ? target.composedPath() : null;
    raw = (path && path.length > 0 ? path[0] : null) ?? target.target;
  } else {
    raw = target as EventTarget;
  }
  if (!raw) return null;

  let el: Element | null = null;
  if (typeof Element !== "undefined" && raw instanceof Element) {
    el = raw;
  } else if (typeof Node !== "undefined" && raw instanceof Node) {
    el = raw.parentElement;
  }

  // Descend into open shadow roots if the target was retargeted to a shadow host
  while (
    el &&
    "shadowRoot" in el &&
    (el as HTMLElement).shadowRoot?.activeElement
  ) {
    const inner = (el as HTMLElement).shadowRoot!.activeElement;
    if (!inner || inner === el) break;
    el = inner;
  }

  return el;
}

function getDeepActiveElement(): Element | null {
  if (typeof globalThis.document === "undefined") return null;
  return resolveDeepElement(globalThis.document.activeElement);
}

function elementContainsNode(
  container: Element | null,
  node: Element | null,
): boolean {
  if (!container || !node) return false;
  if (container.contains(node)) return true;
  // Walk up across shadow DOM boundaries
  let current: Node | null = node;
  while (current) {
    if (current === container) return true;
    if (current.parentNode) {
      current = current.parentNode;
    } else {
      const root = current.getRootNode?.();
      if (root && "host" in root) {
        current = (root as ShadowRoot).host;
      } else {
        break;
      }
    }
  }
  return false;
}

function isInteractiveControlTarget(
  target: Event | EventTarget | null,
): boolean {
  const el = resolveDeepElement(target);
  if (!el) return false;
  return Boolean(el.closest(INTERACTIVE_CONTROL_SELECTOR));
}

function isModalTarget(target: Event | EventTarget | null): boolean {
  const el = resolveDeepElement(target);
  if (!el) return false;
  return Boolean(el.closest(MODAL_SELECTOR));
}

function computeUnclampedSlantedRatio(
  handle: GutterHandle,
  pointer: Point2D,
): number {
  const slant = Number.isFinite(handle.slant) ? handle.slant : 0;
  if (handle.direction === "horizontal") {
    const h = handle.parentBounds.height;
    const w = handle.parentBounds.width;
    if (!Number.isFinite(h) || h <= 1e-6) return handle.ratio;
    const u =
      Number.isFinite(w) && w > 1e-6
        ? Math.min(1, Math.max(0, (pointer.x - handle.parentBounds.x) / w))
        : 0.5;
    return (pointer.y - handle.parentBounds.y) / h - (u - 0.5) * slant;
  }
  const w = handle.parentBounds.width;
  const h = handle.parentBounds.height;
  if (!Number.isFinite(w) || w <= 1e-6) return handle.ratio;
  const v =
    Number.isFinite(h) && h > 1e-6
      ? Math.min(1, Math.max(0, (pointer.y - handle.parentBounds.y) / h))
      : 0.5;
  return (pointer.x - handle.parentBounds.x) / w - (v - 0.5) * slant;
}

/**
 * Returns true if the event/target is an editable text input/textarea/contentEditable
 * element (including inside Shadow DOM or Text nodes) or if a bubble is currently open
 * for inline text editing.
 */
export function isEditableEventTarget(
  target: Event | EventTarget | null,
  editingBubbleId: string | null = null,
): boolean {
  if (editingBubbleId !== null) {
    return true;
  }
  const el = resolveDeepElement(target);
  if (!el) {
    return false;
  }
  const tag = el.tagName.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if ((el as HTMLElement).isContentEditable) {
    return true;
  }
  if (el.getAttribute("role") === "textbox") {
    return true;
  }
  return Boolean(el.closest(EDITABLE_SELECTOR));
}

function clampZoomValue(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null): void {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as React.MutableRefObject<T | null>).current = value;
  }
}

export const ComicStage: React.FC<ComicStageProps> = ({
  document: explicitDocument,
  page: explicitPage,
  comicStore = useComicStore,
  uiStore = useUiStore,
  onExecuteCommand,
  onUndo,
  onRedo,
  sheetRef,
  onDropPanelImageFile,
  activeStickerKind = "star",
  inkColor = "#18181b",
  inkSize = 5,
  inkOpacity = 1,
  imagePanMode = false,
  renderBubbleLayer,
  bubbleLayer,
  renderStickerLayer,
  stickerLayer,
  enableKeyboardShortcuts = true,
  className,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const internalSheetRef = useRef<HTMLDivElement | null>(null);
  const gutterSvgRef = useRef<SVGSVGElement | null>(null);
  const [stageId] = useState(() => `fumetto-stage-${++stageInstanceSeq}`);

  const [spacePanActive, setSpacePanActive] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [activeGutterId, setActiveGutterId] = useState<string | null>(null);
  const [draggingGutter, setDraggingGutter] = useState<{
    pointerId: number;
    handle: GutterHandle;
    startRatio: number;
    ratio: number;
    ratioOffset: number;
  } | null>(null);
  const draggingGutterRef = useRef<{
    pointerId: number;
    handle: GutterHandle;
    startRatio: number;
    ratio: number;
    ratioOffset: number;
  } | null>(null);

  const panDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);

  const storeDocument = useStore(comicStore, (s) => s.document);
  const document = explicitDocument ?? storeDocument;

  const activePageId = useStore(uiStore, (s) => s.activePageId);
  const activePageIndex = useStore(uiStore, (s) => s.activePageIndex);
  const activeTool = useStore(uiStore, (s) => s.activeTool);
  const selectedPanelId = useStore(uiStore, (s) => s.selectedPanelId);
  const selectedBubbleIds = useStore(uiStore, (s) => s.selectedBubbleIds);
  const selectedStickerId = useStore(uiStore, (s) => s.selectedStickerId);
  const editingBubbleId = useStore(uiStore, (s) => s.editingBubbleId);
  const hoveredPanelId = useStore(uiStore, (s) => s.hoveredPanelId);
  const zoom = useStore(uiStore, (s) => s.zoom);
  const panX = useStore(uiStore, (s) => s.panX);
  const panY = useStore(uiStore, (s) => s.panY);
  const readOnly = useStore(uiStore, (s) => s.readOnly);
  const showGrid = useStore(uiStore, (s) => s.showGrid);
  const showReadingOrderBadges = useStore(
    uiStore,
    (s) => s.showReadingOrderBadges,
  );
  const snapToGuides = useStore(uiStore, (s) => s.snapToGuides);
  const locale = useStore(uiStore, (s) => s.locale);

  const selectPanel = useStore(uiStore, (s) => s.selectPanel);
  const selectBubble = useStore(uiStore, (s) => s.selectBubble);
  const selectSticker = useStore(uiStore, (s) => s.selectSticker);
  const clearSelection = useStore(uiStore, (s) => s.clearSelection);
  const setEditingBubbleId = useStore(uiStore, (s) => s.setEditingBubbleId);
  const setHoveredPanelId = useStore(uiStore, (s) => s.setHoveredPanelId);
  const setActiveTool = useStore(uiStore, (s) => s.setActiveTool);
  const setViewport = useStore(uiStore, (s) => s.setViewport);
  const zoomIn = useStore(uiStore, (s) => s.zoomIn);
  const zoomOut = useStore(uiStore, (s) => s.zoomOut);
  const resetViewport = useStore(uiStore, (s) => s.resetViewport);

  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.stage ? i18nCtx.LL : getLL(locale ?? document.locale);

  const dispatchCommand = useCallback(
    <T extends ComicCommandType>(command: ComicCommandEnvelope<T>) => {
      if (onExecuteCommand) {
        return onExecuteCommand(command);
      }
      return comicStore.getState().execute(command);
    },
    [onExecuteCommand, comicStore],
  );

  const activePage: ComicPage | undefined = useMemo(() => {
    if (explicitPage) return explicitPage;
    if (activePageId) {
      const byId = document.pages.find((p) => p.id === activePageId);
      if (byId) return byId;
    }
    return document.pages[activePageIndex] ?? document.pages[0];
  }, [explicitPage, activePageId, activePageIndex, document.pages]);

  const formatSpec = useMemo(
    () => getPageFormat(document.format),
    [document.format],
  );
  const pageWidth = formatSpec.width;
  const pageHeight = formatSpec.height;

  const resolvedPanels = useMemo(() => {
    if (!activePage) return [];
    return resolveFrameTree(activePage.frameTree, {
      pageRect: { x: 0, y: 0, width: pageWidth, height: pageHeight },
      margin: activePage.margin,
      gutter: activePage.gutter,
      sortReadingOrder: true,
    });
  }, [activePage, pageWidth, pageHeight]);

  const unbledPanels = useMemo(() => {
    if (!activePage || activeTool !== "knife") return undefined;
    return resolveFrameTree(activePage.frameTree, {
      pageRect: { x: 0, y: 0, width: pageWidth, height: pageHeight },
      margin: activePage.margin,
      gutter: activePage.gutter,
      sortReadingOrder: false,
      applyBleed: false,
    });
  }, [activePage, activeTool, pageWidth, pageHeight]);

  const gutterHandles = useMemo(() => {
    if (!activePage || readOnly || activeTool !== "select") return [];
    return extractGutterHandles(activePage.frameTree, {
      pageRect: { x: 0, y: 0, width: pageWidth, height: pageHeight },
      margin: activePage.margin,
      gutter: activePage.gutter,
    });
  }, [activePage, readOnly, activeTool, pageWidth, pageHeight]);

  const handleSheetRef = useCallback(
    (node: HTMLDivElement | null) => {
      internalSheetRef.current = node;
      assignRef(sheetRef, node);
    },
    [sheetRef],
  );

  // Wheel zoom (Ctrl/Meta + wheel), wheel pan, and pinch zoom via @use-gesture/react
  useGesture(
    {
      onWheel: ({ event, delta: [dx, dy], ctrlKey, metaKey }) => {
        if (!viewportRef.current) return;
        event.preventDefault();

        const current = uiStore.getState();
        if (ctrlKey || metaKey) {
          const rect = viewportRef.current.getBoundingClientRect();
          const cursorOffsetX = event.clientX - (rect.left + rect.width / 2);
          const cursorOffsetY = event.clientY - (rect.top + rect.height / 2);

          const factor = Math.exp(-dy * 0.004);
          const nextZoom = clampZoomValue(current.zoom * factor);
          if (Math.abs(nextZoom - current.zoom) < 1e-4) return;

          const scaleRatio = nextZoom / current.zoom;
          const nextPanX =
            cursorOffsetX - (cursorOffsetX - current.panX) * scaleRatio;
          const nextPanY =
            cursorOffsetY - (cursorOffsetY - current.panY) * scaleRatio;

          setViewport({
            zoom: nextZoom,
            panX: Math.round(nextPanX * 10) / 10,
            panY: Math.round(nextPanY * 10) / 10,
          });
        } else {
          setViewport({
            panX: Math.round((current.panX - dx) * 10) / 10,
            panY: Math.round((current.panY - dy) * 10) / 10,
          });
        }
      },
      onPinch: ({ event, offset: [scale], origin: [ox, oy] }) => {
        event.preventDefault();
        if (!viewportRef.current) return;
        const current = uiStore.getState();
        const nextZoom = clampZoomValue(scale);
        if (Math.abs(nextZoom - current.zoom) < 1e-4) return;

        const rect = viewportRef.current.getBoundingClientRect();
        const originX = Number.isFinite(ox) ? ox : rect.left + rect.width / 2;
        const originY = Number.isFinite(oy) ? oy : rect.top + rect.height / 2;
        const cursorOffsetX = originX - (rect.left + rect.width / 2);
        const cursorOffsetY = originY - (rect.top + rect.height / 2);

        const scaleRatio = nextZoom / current.zoom;
        const nextPanX =
          cursorOffsetX - (cursorOffsetX - current.panX) * scaleRatio;
        const nextPanY =
          cursorOffsetY - (cursorOffsetY - current.panY) * scaleRatio;

        setViewport({
          zoom: nextZoom,
          panX: Math.round(nextPanX * 10) / 10,
          panY: Math.round(nextPanY * 10) / 10,
        });
      },
    },
    {
      target: viewportRef,
      eventOptions: { passive: false },
      pinch: {
        scaleBounds: { min: MIN_ZOOM, max: MAX_ZOOM },
        from: () => [uiStore.getState().zoom, 0],
      },
    },
  );

  // Register stage instance for multi-stage keyboard shortcut isolation
  useEffect(() => {
    if (!enableKeyboardShortcuts) return;
    mountedStages.set(stageId, () => viewportRef.current);
    if (activeStageId === null) {
      activeStageId = stageId;
    }
    return () => {
      mountedStages.delete(stageId);
      if (activeStageId === stageId) {
        activeStageId =
          mountedStages.size === 1
            ? (mountedStages.keys().next().value ?? null)
            : null;
      }
    };
  }, [enableKeyboardShortcuts, stageId]);

  const rollbackActiveGutterDrag = useCallback(() => {
    const drag = draggingGutterRef.current;
    if (!drag) return;
    draggingGutterRef.current = null;
    setDraggingGutter(null);
    setActiveGutterId(null);
    if (activePage && drag.ratio !== drag.startRatio) {
      dispatchCommand({
        type: "panels.updateSplit",
        payload: {
          pageId: activePage.id,
          splitId: drag.handle.splitId,
          ratio: drag.startRatio,
        },
        meta: {
          source: "ui",
          label: "Resize panel gutter",
          commit: true,
          coalesceKey: `gutter-drag:${activePage.id}:${drag.handle.splitId}`,
        },
      });
    }
  }, [activePage, dispatchCommand]);

  // Clear stuck gutter drag if readOnly toggles, tool switches, or active page changes mid-drag
  const canDragGutters = !readOnly && activeTool === "select";
  useEffect(() => {
    if (!canDragGutters) return;
    return () => {
      rollbackActiveGutterDrag();
      setActiveGutterId(null);
    };
  }, [canDragGutters, activePage?.id, rollbackActiveGutterDrag]);

  // Safely scoped keyboard shortcuts (Undo/Redo, Delete bubble/sticker, Escape, Space-pan)
  useEffect(() => {
    if (!enableKeyboardShortcuts) return;

    const isShortcutOwner = (e: KeyboardEvent): boolean => {
      if (mountedStages.size <= 1) return true;
      const targetEl = resolveDeepElement(e);
      const activeEl = getDeepActiveElement();
      const myViewport = viewportRef.current;
      if (
        elementContainsNode(myViewport, targetEl) ||
        elementContainsNode(myViewport, activeEl)
      ) {
        activeStageId = stageId;
        return true;
      }
      for (const [otherId, getEl] of mountedStages) {
        if (otherId === stageId) continue;
        const otherViewport = getEl();
        if (
          elementContainsNode(otherViewport, targetEl) ||
          elementContainsNode(otherViewport, activeEl)
        ) {
          return false;
        }
      }
      return activeStageId === stageId;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) {
        return;
      }
      if (!isShortcutOwner(e)) {
        return;
      }

      const state = uiStore.getState();

      // Escape exits inline bubble editing, active tool, or selection cleanly —
      // without hijacking unrelated modals or inspector/form inputs.
      if (e.key === "Escape") {
        if (isModalTarget(e)) {
          return;
        }
        const targetEl = resolveDeepElement(e);
        const insideInlineBubbleEditor = Boolean(
          targetEl?.closest("[data-fumetto-inline-editor]"),
        );
        if (isEditableEventTarget(e, null) && !insideInlineBubbleEditor) {
          return;
        }
        if (state.editingBubbleId !== null) {
          e.preventDefault();
          setEditingBubbleId(null);
          return;
        }
        if (state.activeTool !== "select") {
          e.preventDefault();
          setActiveTool("select");
          return;
        }
        if (state.selection.kind !== "none") {
          e.preventDefault();
          clearSelection();
        }
        return;
      }

      // NEVER intercept typing shortcuts while editing text in a bubble or any form input
      if (isEditableEventTarget(e, state.editingBubbleId)) {
        return;
      }

      // Space-hold temporary pan mode (never hijack focused buttons, links, checkboxes, tabs, etc.)
      if (e.code === "Space" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (isInteractiveControlTarget(e)) {
          return;
        }
        e.preventDefault();
        if (!e.repeat) {
          setSpacePanActive(true);
        }
        return;
      }

      const mod = e.metaKey || e.ctrlKey;

      // Undo / Redo (Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Ctrl+Y)
      if (mod && !e.altKey) {
        const keyLower = e.key.toLowerCase();
        if (keyLower === "z") {
          if (state.readOnly) return;
          e.preventDefault();
          if (e.shiftKey) {
            if (onRedo) {
              onRedo();
            } else {
              comicStore.getState().redo();
            }
          } else if (onUndo) {
            onUndo();
          } else {
            comicStore.getState().undo();
          }
          return;
        }
        if (keyLower === "y" && e.ctrlKey && !e.metaKey) {
          if (state.readOnly) return;
          e.preventDefault();
          if (onRedo) {
            onRedo();
          } else {
            comicStore.getState().redo();
          }
          return;
        }
        if (e.key === "0") {
          e.preventDefault();
          resetViewport();
          return;
        }
        if (e.key === "=" || e.key === "+") {
          e.preventDefault();
          zoomIn();
          return;
        }
        if (e.key === "-") {
          e.preventDefault();
          zoomOut();
          return;
        }
      }

      // Delete selected bubble(s) or sticker
      if (
        (e.key === "Delete" || e.key === "Backspace") &&
        !mod &&
        !e.altKey &&
        !state.readOnly &&
        activePage
      ) {
        if (state.selectedBubbleIds.length > 0) {
          e.preventDefault();
          dispatchCommand({
            type: "bubbles.delete",
            payload: {
              pageId: activePage.id,
              bubbleIds: state.selectedBubbleIds,
            },
            meta: { source: "ui", label: "Delete bubble", commit: true },
          });
          clearSelection();
          return;
        }
        if (state.selectedStickerId) {
          e.preventDefault();
          dispatchCommand({
            type: "stickers.delete",
            payload: {
              pageId: activePage.id,
              stickerId: state.selectedStickerId,
            },
            meta: { source: "ui", label: "Delete sticker", commit: true },
          });
          clearSelection();
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePanActive(false);
      }
    };

    const handleBlur = () => {
      setSpacePanActive(false);
      setIsPanning(false);
      panDragRef.current = null;
      rollbackActiveGutterDrag();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [
    enableKeyboardShortcuts,
    stageId,
    uiStore,
    comicStore,
    activePage,
    dispatchCommand,
    onUndo,
    onRedo,
    clearSelection,
    setActiveTool,
    setEditingBubbleId,
    resetViewport,
    zoomIn,
    zoomOut,
    rollbackActiveGutterDrag,
  ]);

  // Capture-phase pan interception so Space-pan, Pan-tool, and middle-mouse drag work over all children
  const handleViewportPointerDownCapture = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      activeStageId = stageId;
      const shouldPan =
        e.button === 1 ||
        (e.button === 0 && (spacePanActive || activeTool === "pan"));

      if (!shouldPan) return;

      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic/detached pointer capture errors
      }
      const current = uiStore.getState();
      panDragRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: current.panX,
        startPanY: current.panY,
      };
      setIsPanning(true);
    },
    [stageId, spacePanActive, activeTool, uiStore],
  );

  // Bubble-phase backdrop click clears selection when not handled by child elements
  const handleViewportPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (
        e.button === 0 &&
        (e.target === viewportRef.current ||
          e.target === internalSheetRef.current)
      ) {
        clearSelection();
      }
    },
    [clearSelection],
  );

  const handleViewportFocusCapture = useCallback(() => {
    activeStageId = stageId;
  }, [stageId]);

  // Stage-level drag/drop guard prevents accidental file misses from navigating the tab away
  const handleViewportDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    },
    [],
  );

  const handleViewportDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
    },
    [],
  );

  const handleViewportPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = panDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.preventDefault();
      const nextPanX = drag.startPanX + (e.clientX - drag.startClientX);
      const nextPanY = drag.startPanY + (e.clientY - drag.startClientY);
      setViewport({
        panX: Math.round(nextPanX * 10) / 10,
        panY: Math.round(nextPanY * 10) / 10,
      });
    },
    [setViewport],
  );

  const finishViewportPan = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = panDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      panDragRef.current = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors on detached pointers
      }
      setIsPanning(false);
    },
    [],
  );

  // Panel callbacks routed through the unified command bus
  const handleSelectPanel = useCallback(
    (panelId: string) => {
      selectPanel(panelId);
    },
    [selectPanel],
  );

  const handleSetPanelImage = useCallback(
    (panelId: string, imageUrl: string) => {
      if (!activePage || readOnly) return;
      dispatchCommand({
        type: "panels.setImage",
        payload: {
          pageId: activePage.id,
          panelId,
          imageUrl,
        },
        meta: { source: "ui", label: "Set panel image", commit: true },
      });
    },
    [activePage, readOnly, dispatchCommand],
  );

  const handleUpdatePanelTransform = useCallback(
    (panelId: string, imageTransform: ImageTransform, commit: boolean) => {
      if (!activePage || readOnly) return;
      dispatchCommand({
        type: "panels.setImageTransform",
        payload: {
          pageId: activePage.id,
          panelId,
          transform: imageTransform,
        },
        meta: {
          source: "ui",
          label: "Pan panel image",
          commit: true,
          ...(commit
            ? {}
            : { coalesceKey: `panel-pan:${activePage.id}:${panelId}` }),
        },
      });
    },
    [activePage, readOnly, dispatchCommand],
  );

  // BubbleLayer command bus bindings
  const handleCreateBubble = useCallback(
    (bubble: ComicBubble, meta?: BubbleMutationMeta) => {
      if (!activePage || readOnly) return;
      dispatchCommand({
        type: "bubbles.add",
        payload: {
          pageId: activePage.id,
          bubble,
        },
        meta: {
          source: "ui",
          label: meta?.label ?? "Add bubble",
          commit: true,
        },
      });
    },
    [activePage, readOnly, dispatchCommand],
  );

  const handleUpdateBubble = useCallback(
    (
      bubbleId: string,
      patch: Partial<Omit<ComicBubble, "id">>,
      meta?: BubbleMutationMeta,
    ) => {
      if (!activePage || readOnly) return;
      dispatchCommand({
        type: "bubbles.update",
        payload: {
          pageId: activePage.id,
          bubbleId,
          patch,
        },
        meta: {
          source: "ui",
          label: meta?.label ?? "Update bubble",
          commit: true,
          coalesceKey: meta?.coalesceKey,
        },
      });
    },
    [activePage, readOnly, dispatchCommand],
  );

  const handleCommitBubble = useCallback(
    (
      bubbleId: string,
      patch: Partial<Omit<ComicBubble, "id">>,
      meta?: BubbleMutationMeta,
    ) => {
      if (!activePage || readOnly) return;
      dispatchCommand({
        type: "bubbles.update",
        payload: {
          pageId: activePage.id,
          bubbleId,
          patch,
        },
        meta: {
          source: "ui",
          label: meta?.label ?? "Update bubble",
          commit: true,
          coalesceKey: meta?.coalesceKey,
        },
      });
    },
    [activePage, readOnly, dispatchCommand],
  );

  const handleDeleteBubble = useCallback(
    (bubbleId: string) => {
      if (!activePage || readOnly) return;
      dispatchCommand({
        type: "bubbles.delete",
        payload: {
          pageId: activePage.id,
          bubbleId,
        },
        meta: { source: "ui", label: "Delete bubble", commit: true },
      });
    },
    [activePage, readOnly, dispatchCommand],
  );

  // StickerLayer command bus bindings
  const handleCreateSticker = useCallback(
    (sticker: ComicSticker, meta?: StickerMutationMeta) => {
      if (!activePage || readOnly) return;
      dispatchCommand({
        type: "stickers.add",
        payload: {
          pageId: activePage.id,
          sticker,
        },
        meta: {
          source: "ui",
          label: meta?.label ?? "Add sticker",
          commit: true,
        },
      });
    },
    [activePage, readOnly, dispatchCommand],
  );

  const handleUpdateSticker = useCallback(
    (
      stickerId: string,
      patch: Partial<Omit<ComicSticker, "id">>,
      meta?: StickerMutationMeta,
    ) => {
      if (!activePage || readOnly) return;
      dispatchCommand({
        type: "stickers.update",
        payload: {
          pageId: activePage.id,
          stickerId,
          patch,
        },
        meta: {
          source: "ui",
          label: meta?.label ?? "Update sticker",
          commit: true,
          coalesceKey: meta?.coalesceKey,
        },
      });
    },
    [activePage, readOnly, dispatchCommand],
  );

  const handleCommitSticker = useCallback(
    (
      stickerId: string,
      patch: Partial<Omit<ComicSticker, "id">>,
      meta?: StickerMutationMeta,
    ) => {
      if (!activePage || readOnly) return;
      dispatchCommand({
        type: "stickers.update",
        payload: {
          pageId: activePage.id,
          stickerId,
          patch,
        },
        meta: {
          source: "ui",
          label: meta?.label ?? "Update sticker",
          commit: true,
          coalesceKey: meta?.coalesceKey,
        },
      });
    },
    [activePage, readOnly, dispatchCommand],
  );

  const handleDeleteSticker = useCallback(
    (stickerId: string) => {
      if (!activePage || readOnly) return;
      dispatchCommand({
        type: "stickers.delete",
        payload: {
          pageId: activePage.id,
          stickerId,
        },
        meta: { source: "ui", label: "Delete sticker", commit: true },
      });
    },
    [activePage, readOnly, dispatchCommand],
  );

  // Interactive BSP gutter resize handles
  const clientToSheetPoint = useCallback(
    (clientX: number, clientY: number): Point2D | null => {
      const svg = gutterSvgRef.current;
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return {
        x: ((clientX - rect.left) / rect.width) * pageWidth,
        y: ((clientY - rect.top) / rect.height) * pageHeight,
      };
    },
    [pageWidth, pageHeight],
  );

  const handleGutterPointerDown = useCallback(
    (handle: GutterHandle, e: React.PointerEvent<SVGLineElement>) => {
      if (readOnly || activeTool !== "select" || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic/detached pointer capture errors
      }
      const startPt = clientToSheetPoint(e.clientX, e.clientY);
      const ratioOffset = startPt
        ? handle.ratio - computeUnclampedSlantedRatio(handle, startPt)
        : 0;
      const nextDrag = {
        pointerId: e.pointerId,
        handle,
        startRatio: handle.ratio,
        ratio: handle.ratio,
        ratioOffset,
      };
      draggingGutterRef.current = nextDrag;
      setActiveGutterId(handle.splitId);
      setDraggingGutter(nextDrag);
    },
    [readOnly, activeTool, clientToSheetPoint],
  );

  const handleGutterPointerMove = useCallback(
    (e: React.PointerEvent<SVGLineElement>) => {
      const drag = draggingGutterRef.current;
      if (!drag || drag.pointerId !== e.pointerId || !activePage) {
        return;
      }
      e.stopPropagation();
      const pt = clientToSheetPoint(e.clientX, e.clientY);
      if (!pt) return;
      const rawRatio =
        computeUnclampedSlantedRatio(drag.handle, pt) + drag.ratioOffset;
      const nextRatio =
        Math.round(
          (Number.isFinite(rawRatio)
            ? clampSplitRatio(rawRatio)
            : computeRatioFromPointer(drag.handle, pt)) * 1000,
        ) / 1000;
      const updated = { ...drag, ratio: nextRatio };
      draggingGutterRef.current = updated;
      setDraggingGutter(updated);
      dispatchCommand({
        type: "panels.updateSplit",
        payload: {
          pageId: activePage.id,
          splitId: drag.handle.splitId,
          ratio: nextRatio,
        },
        meta: {
          source: "ui",
          label: "Resize panel gutter",
          commit: true,
          coalesceKey: `gutter-drag:${activePage.id}:${drag.handle.splitId}`,
        },
      });
    },
    [activePage, clientToSheetPoint, dispatchCommand],
  );

  const finishGutterDrag = useCallback(
    (e: React.PointerEvent<SVGLineElement>) => {
      const drag = draggingGutterRef.current;
      if (!drag || drag.pointerId !== e.pointerId || !activePage) {
        return;
      }
      e.stopPropagation();
      draggingGutterRef.current = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors on detached pointers
      }
      const { handle, ratio, startRatio } = drag;
      setDraggingGutter(null);
      setActiveGutterId(null);
      if (ratio !== startRatio) {
        dispatchCommand({
          type: "panels.updateSplit",
          payload: {
            pageId: activePage.id,
            splitId: handle.splitId,
            ratio,
          },
          meta: {
            source: "ui",
            label: "Resize panel gutter",
            commit: true,
            coalesceKey: `gutter-drag:${activePage.id}:${handle.splitId}`,
          },
        });
      }
    },
    [activePage, dispatchCommand],
  );

  const cancelGutterDrag = useCallback(
    (e: React.PointerEvent<SVGLineElement>) => {
      const drag = draggingGutterRef.current;
      if (!drag || drag.pointerId !== e.pointerId) {
        return;
      }
      e.stopPropagation();
      const pointerId = e.pointerId;
      const target = e.currentTarget;
      rollbackActiveGutterDrag();
      try {
        if (target.hasPointerCapture(pointerId)) {
          target.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore release errors on detached pointers
      }
    },
    [rollbackActiveGutterDrag],
  );

  const layerContext: ComicStageLayerContext | null = useMemo(() => {
    if (!activePage) return null;
    return {
      document,
      page: activePage,
      pageWidth,
      pageHeight,
      panels: resolvedPanels,
      zoom,
      activeTool,
      readOnly,
    };
  }, [
    document,
    activePage,
    pageWidth,
    pageHeight,
    resolvedPanels,
    zoom,
    activeTool,
    readOnly,
  ]);

  if (!activePage || !layerContext) {
    return null;
  }

  const sheetBg = document.styleOptions.coloringMode
    ? "#ffffff"
    : activePage.backgroundColor;

  const renderedBubbles = renderBubbleLayer ? (
    renderBubbleLayer(layerContext)
  ) : bubbleLayer !== undefined ? (
    bubbleLayer
  ) : (
    <BubbleLayer
      page={activePage}
      pageWidth={pageWidth}
      pageHeight={pageHeight}
      styleOptions={document.styleOptions}
      themeId={document.themeId}
      panels={resolvedPanels}
      activeTool={activeTool}
      selectedBubbleIds={selectedBubbleIds}
      editingBubbleId={editingBubbleId}
      zoom={zoom}
      readOnly={readOnly}
      snapToGuides={snapToGuides}
      onSelectBubble={selectBubble}
      onSetEditingBubbleId={setEditingBubbleId}
      onSetActiveTool={setActiveTool}
      onCreateBubble={handleCreateBubble}
      onUpdateBubble={handleUpdateBubble}
      onCommitBubble={handleCommitBubble}
      onDeleteBubble={handleDeleteBubble}
    />
  );

  const renderedStickers = renderStickerLayer ? (
    renderStickerLayer(layerContext)
  ) : stickerLayer !== undefined ? (
    stickerLayer
  ) : (
    <StickerLayer
      page={activePage}
      pageWidth={pageWidth}
      pageHeight={pageHeight}
      panels={resolvedPanels}
      activeTool={activeTool}
      activeStickerKind={activeStickerKind}
      selectedStickerId={selectedStickerId}
      zoom={zoom}
      readOnly={readOnly}
      onSelectSticker={selectSticker}
      onSetActiveTool={setActiveTool}
      onCreateSticker={handleCreateSticker}
      onUpdateSticker={handleUpdateSticker}
      onCommitSticker={handleCommitSticker}
      onDeleteSticker={handleDeleteSticker}
    />
  );

  return (
    <div
      ref={viewportRef}
      className={
        className ? `${styles.stageViewport} ${className}` : styles.stageViewport
      }
      role="region"
      aria-label={LL.a11y.canvasRegion()}
      data-fumetto-stage="true"
      data-tool={activeTool}
      data-show-grid={showGrid ? "true" : undefined}
      data-space-pan={spacePanActive ? "true" : undefined}
      data-panning={isPanning ? "true" : undefined}
      onPointerDownCapture={handleViewportPointerDownCapture}
      onPointerDown={handleViewportPointerDown}
      onPointerMove={handleViewportPointerMove}
      onPointerUp={finishViewportPan}
      onPointerCancel={finishViewportPan}
      onLostPointerCapture={finishViewportPan}
      onFocusCapture={handleViewportFocusCapture}
      onDragOver={handleViewportDragOver}
      onDrop={handleViewportDrop}
    >
      <div
        className={styles.transformContainer}
        style={{
          transform: `translate3d(${panX}px, ${panY}px, 0) scale(${zoom})`,
        }}
      >
        <div
          ref={handleSheetRef}
          className={styles.comicSheet}
          data-fumetto-sheet="true"
          data-page-id={activePage.id}
          style={{
            width: pageWidth,
            height: pageHeight,
            backgroundColor: sheetBg,
          }}
        >
          {/* Layer 1: Panels in strictly LTR reading order */}
          <div className={styles.panelsLayer}>
            {resolvedPanels.map((geometry) => {
              const panel = activePage.panels[geometry.panelId] ?? {
                id: geometry.panelId,
                imageTransform: { x: 0, y: 0, scale: 1, rotation: 0 },
              };
              return (
                <PanelView
                  key={geometry.panelId}
                  geometry={geometry}
                  panel={panel}
                  styleOptions={document.styleOptions}
                  themeId={document.themeId}
                  locale={locale ?? document.locale}
                  zoom={zoom}
                  activeTool={activeTool}
                  isSelected={selectedPanelId === geometry.panelId}
                  isHovered={hoveredPanelId === geometry.panelId}
                  readOnly={readOnly}
                  imagePanMode={imagePanMode}
                  showReadingOrderBadge={showReadingOrderBadges}
                  onSelectPanel={handleSelectPanel}
                  onHoverPanel={setHoveredPanelId}
                  onSetImage={handleSetPanelImage}
                  onDropImageFile={onDropPanelImageFile}
                  onUpdateImageTransform={handleUpdatePanelTransform}
                />
              );
            })}
          </div>

          {/* Layer 1.5: Interactive BSP Gutter Resize Handles */}
          {gutterHandles.length > 0 ? (
            <svg
              ref={gutterSvgRef}
              className={styles.gutterLayer}
              viewBox={`0 0 ${pageWidth} ${pageHeight}`}
              width={pageWidth}
              height={pageHeight}
              data-fumetto-ui-chrome="true"
              aria-hidden="true"
            >
              {gutterHandles.map((handle) => {
                const isActive =
                  activeGutterId === handle.splitId ||
                  draggingGutter?.handle.splitId === handle.splitId;
                return (
                  <g key={handle.splitId}>
                    <line
                      x1={handle.start.x}
                      y1={handle.start.y}
                      x2={handle.end.x}
                      y2={handle.end.y}
                      className={styles.gutterVisualLine}
                      data-active={isActive ? "true" : undefined}
                    />
                    <line
                      x1={handle.start.x}
                      y1={handle.start.y}
                      x2={handle.end.x}
                      y2={handle.end.y}
                      className={styles.gutterHitLine}
                      data-direction={handle.direction}
                      onPointerEnter={() => setActiveGutterId(handle.splitId)}
                      onPointerLeave={() => {
                        if (!draggingGutter) setActiveGutterId(null);
                      }}
                      onPointerDown={(e) => handleGutterPointerDown(handle, e)}
                      onPointerMove={handleGutterPointerMove}
                      onPointerUp={finishGutterDrag}
                      onPointerCancel={cancelGutterDrag}
                      onLostPointerCapture={cancelGutterDrag}
                    />
                  </g>
                );
              })}
            </svg>
          ) : null}

          {/* Layer 2: Speech/Thought/Shout/Caption/SFX Bubbles (hidden in wordless mode) */}
          {!document.styleOptions.wordlessMode && renderedBubbles ? (
            <div className={`${styles.overlayStack} ${styles.bubblesLayerHost}`}>
              {renderedBubbles}
            </div>
          ) : null}

          {/* Layer 3: Educational Stickers & Callouts */}
          {renderedStickers ? (
            <div
              className={`${styles.overlayStack} ${styles.stickersLayerHost}`}
            >
              {renderedStickers}
            </div>
          ) : null}

          {/* Layer 4: Organic Freehand Ink Strokes (perfect-freehand) */}
          <InkLayer
            active={activeTool === "ink"}
            pageId={activePage.id}
            pageWidth={pageWidth}
            pageHeight={pageHeight}
            strokes={activePage.inkStrokes}
            panels={resolvedPanels}
            strokeColor={inkColor}
            strokeSize={inkSize}
            strokeOpacity={inkOpacity}
            readOnly={readOnly}
            comicStore={comicStore}
            onExecuteCommand={dispatchCommand}
          />

          {/* Layer 5: Knife Panel Split Overlay */}
          <KnifeOverlay
            active={activeTool === "knife"}
            pageId={activePage.id}
            pageWidth={pageWidth}
            pageHeight={pageHeight}
            gutter={activePage.gutter}
            panels={resolvedPanels}
            unbledPanels={unbledPanels}
            zoom={zoom}
            readOnly={readOnly}
            comicStore={comicStore}
            onExecuteCommand={dispatchCommand}
          />
        </div>
      </div>

      {/* Contextual Ink HUD hint bar for Knife and Ink tools */}
      {!readOnly && activeTool === "knife" ? (
        <div className={styles.stageHudPill} data-fumetto-ui-chrome="true">
          <span>{LL.stage.knifeHint()}</span>
          <span className={styles.stageHudDivider} aria-hidden="true" />
          <kbd className={styles.stageHudKbd}>Shift</kbd>
          <kbd className={styles.stageHudKbd}>Alt</kbd>
          <span>{LL.stage.knifeShiftHint()}</span>
        </div>
      ) : null}

      {!readOnly && activeTool === "ink" ? (
        <div className={styles.stageHudPill} data-fumetto-ui-chrome="true">
          <span>{LL.stage.inkHint()}</span>
        </div>
      ) : null}
    </div>
  );
};
