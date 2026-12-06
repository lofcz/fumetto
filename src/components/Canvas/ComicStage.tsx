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
  ComicBubble,
  ComicPage,
  ComicSticker,
  EditorTool,
  FumettoDocument,
  FumettoLocale,
  ImageTransform,
  Point2D,
  ResolvedPanelGeometry,
} from "@/types/comic";
import { sameSnapGuides, type AlignmentGuide } from "@/utils/fikaSnap";
import { isFumettoOwnedEvent } from "@/utils/portal";
import { AlignmentLine } from "./AlignmentLine";
import type { BubbleMutationMeta } from "./BubbleItem";
import { BubbleLayer, isBubblePlacementTool } from "./BubbleLayer";
import { CanvasScrollbars } from "./CanvasScrollbars";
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
  inkBrush?: import("@/types/comic").InkBrushMode;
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

const SMART_PAN_EXCLUDED_SELECTOR =
  '[data-bubble-id], [data-sticker-id], [data-fumetto-layer="bubbles"], [data-fumetto-layer="stickers"], [data-fumetto-inline-editor], [data-resize-handle], [data-fumetto-gutter-handle], [data-fumetto-ui-chrome="true"], [data-image-pan-ready="true"]';

export const MIN_VISIBLE_SHEET_PX = 120;

const BACKDROP_PAN_THRESHOLD_PX = 3;
const PANEL_PAN_THRESHOLD_PX = 5;

const PLACEMENT_HUD_COPY: Readonly<
  Record<FumettoLocale, { hint: string; cancel: string }>
> = {
  en: { hint: "Click on the page to place", cancel: "to cancel" },
  cs: { hint: "Kliknutím na stránku vložíte", cancel: "zrušit" },
  sk: { hint: "Kliknutím na stranu vložíte", cancel: "zrušiť" },
  pl: { hint: "Kliknij na stronę, aby wstawić", cancel: "anuluj" },
};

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

/**
 * Clamps canvas pan offsets so the user can smoothly pan all the way to every
 * corner when zoomed in while keeping at least `MIN_VISIBLE_SHEET_PX` of the
 * comic sheet reachable inside the viewport, and smoothly bounding/centering
 * the sheet at low zoom.
 */
export function clampPan(
  panX: number,
  panY: number,
  zoom: number,
  viewportRect: { width: number; height: number },
  pageWidth: number,
  pageHeight: number,
): { panX: number; panY: number } {
  const safePanX = Number.isFinite(panX) ? panX : 0;
  const safePanY = Number.isFinite(panY) ? panY : 0;
  if (
    !Number.isFinite(zoom) ||
    zoom <= 0 ||
    !Number.isFinite(viewportRect.width) ||
    !Number.isFinite(viewportRect.height) ||
    viewportRect.width <= 0 ||
    viewportRect.height <= 0 ||
    !Number.isFinite(pageWidth) ||
    !Number.isFinite(pageHeight) ||
    pageWidth <= 0 ||
    pageHeight <= 0
  ) {
    return {
      panX: Math.round(safePanX * 10) / 10,
      panY: Math.round(safePanY * 10) / 10,
    };
  }

  const scaledWidth = pageWidth * zoom;
  const scaledHeight = pageHeight * zoom;

  const computeAxisMaxPan = (vpSize: number, scaledSize: number): number => {
    const minVisible = Math.min(MIN_VISIBLE_SHEET_PX, scaledSize, vpSize);
    const keepReachableMax = Math.max(0, (vpSize + scaledSize) / 2 - minVisible);
    const desiredMax = Math.max(
      0,
      (scaledSize - vpSize) / 2 + MIN_VISIBLE_SHEET_PX,
    );
    return Math.min(desiredMax, keepReachableMax);
  };

  const maxPanX =
    Math.floor(computeAxisMaxPan(viewportRect.width, scaledWidth) * 10) / 10;
  const maxPanY =
    Math.floor(computeAxisMaxPan(viewportRect.height, scaledHeight) * 10) / 10;

  const clampedX = Math.min(maxPanX, Math.max(-maxPanX, safePanX));
  const clampedY = Math.min(maxPanY, Math.max(-maxPanY, safePanY));

  const roundTenth = (v: number): number => {
    const rounded = Math.round(v * 10) / 10;
    return rounded === 0 ? 0 : rounded;
  };

  return {
    panX: roundTenth(clampedX),
    panY: roundTenth(clampedY),
  };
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
  inkBrush = "g-pen",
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
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([]);
  const [viewportSize, setViewportSize] = useState<{
    width: number;
    height: number;
  }>({ width: 0, height: 0 });
  const [activeGutterId, setActiveGutterId] = useState<string | null>(null);
  const [draggingGutter, setDraggingGutter] = useState<{
    pointerId: number;
    pageId: string;
    handle: GutterHandle;
    startRatio: number;
    ratio: number;
    ratioOffset: number;
  } | null>(null);
  const draggingGutterRef = useRef<{
    pointerId: number;
    pageId: string;
    handle: GutterHandle;
    startRatio: number;
    ratio: number;
    ratioOffset: number;
  } | null>(null);

  const panDragRef = useRef<{
    mode: "pending" | "active";
    kind: "forced" | "backdrop" | "panel";
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    threshold: number;
  } | null>(null);

  const storeDocument = useStore(comicStore, (s) => s.document);
  const document = explicitDocument ?? storeDocument;

  const activePageId = useStore(uiStore, (s) => s.activePageId);
  const activePageIndex = useStore(uiStore, (s) => s.activePageIndex);
  const activeTool = useStore(uiStore, (s) => s.activeTool);
  const pendingBubbleVariant = useStore(uiStore, (s) => s.pendingBubbleVariant);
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
  const effectiveLocale: FumettoLocale = locale ?? document.locale ?? "en";
  const LL = i18nCtx?.LL?.stage ? i18nCtx.LL : getLL(effectiveLocale);
  const placementHudCopy =
    PLACEMENT_HUD_COPY[effectiveLocale] ?? PLACEMENT_HUD_COPY.en;

  const handleAlignmentGuidesChange = useCallback(
    (nextGuides: AlignmentGuide[]) => {
      setAlignmentGuides((prev) =>
        sameSnapGuides(prev, nextGuides) ? prev : nextGuides,
      );
    },
    [],
  );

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

  const activePageRef = useRef<ComicPage | undefined>(activePage);
  const dispatchCommandRef = useRef(dispatchCommand);
  useEffect(() => {
    activePageRef.current = activePage;
    dispatchCommandRef.current = dispatchCommand;
  }, [activePage, dispatchCommand]);

  const [hoveredUploadPanelId, setHoveredUploadPanelId] = useState<
    string | null
  >(null);
  const pendingUploadTriggerRef = useRef<{
    button: HTMLButtonElement;
    startClientX: number;
    startClientY: number;
  } | null>(null);

  // Clear any active snap guides and upload hover when page or tool changes
  useEffect(() => {
    setAlignmentGuides((prev) => (prev.length === 0 ? prev : []));
    setHoveredUploadPanelId(null);
    pendingUploadTriggerRef.current = null;
  }, [activePage?.id, activeTool]);

  const findPanelUploadButtonAtPoint = useCallback(
    (clientX: number, clientY: number): HTMLButtonElement | null => {
      const viewport = viewportRef.current;
      if (!viewport || typeof globalThis.document?.elementsFromPoint !== "function") {
        return null;
      }
      const stack = globalThis.document.elementsFromPoint(clientX, clientY);
      for (let i = 0; i < stack.length; i++) {
        const el = stack[i];
        if (!viewport.contains(el)) continue;
        // If an existing bubble or sticker visually covers the upload button, do not pierce through it.
        if (
          el.closest?.("[data-bubble-id], [data-sticker-id]") &&
          !el.closest?.("[data-fumetto-panel-upload]")
        ) {
          return null;
        }
        const btn = el.closest?.("button[data-fumetto-panel-upload]");
        if (btn instanceof HTMLButtonElement && !btn.disabled) {
          return btn;
        }
      }
      return null;
    },
    [],
  );

  const formatSpec = useMemo(
    () => getPageFormat(document.format),
    [document.format],
  );
  const pageWidth = formatSpec.width;
  const pageHeight = formatSpec.height;

  const isSheetOverflowing =
    viewportSize.width > 0 &&
    viewportSize.height > 0 &&
    (pageWidth * zoom > viewportSize.width + 1 ||
      pageHeight * zoom > viewportSize.height + 1);

  // Track viewport size for smart pan bounds clamping and backdrop grab affordance
  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    const updateSize = () => {
      const rect = node.getBoundingClientRect();
      setViewportSize((prev) =>
        Math.abs(prev.width - rect.width) < 0.5 &&
        Math.abs(prev.height - rect.height) < 0.5
          ? prev
          : { width: rect.width, height: rect.height },
      );
    };
    updateSize();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateSize);
      return () => window.removeEventListener("resize", updateSize);
    }
    const observer = new ResizeObserver(updateSize);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Keep pan smoothly bounded when zoom, viewport size, or page dimensions change
  useEffect(() => {
    if (viewportSize.width <= 0 || viewportSize.height <= 0) return;
    const clamped = clampPan(
      panX,
      panY,
      zoom,
      viewportSize,
      pageWidth,
      pageHeight,
    );
    if (
      Math.abs(clamped.panX - panX) > 0.05 ||
      Math.abs(clamped.panY - panY) > 0.05
    ) {
      setViewport(clamped);
    }
  }, [panX, panY, zoom, viewportSize, pageWidth, pageHeight, setViewport]);

  const resolvedPanels = useMemo(() => {
    if (!activePage) return [];
    return resolveFrameTree(activePage.frameTree, {
      pageRect: { x: 0, y: 0, width: pageWidth, height: pageHeight },
      margin: activePage.margin,
      gutter: activePage.gutter,
      sortReadingOrder: true,
    });
  }, [activePage, pageWidth, pageHeight]);

  const hasEmptyPanel = useMemo(() => {
    if (!activePage) return false;
    return resolvedPanels.some(
      (geometry) => !activePage.panels[geometry.panelId]?.imageUrl,
    );
  }, [activePage, resolvedPanels]);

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

  const handleScrollbarPan = useCallback(
    (dx: number, dy: number) => {
      const current = uiStore.getState();
      const rect = viewportRef.current?.getBoundingClientRect() ?? viewportSize;
      const clamped = clampPan(
        current.panX + dx,
        current.panY + dy,
        current.zoom,
        rect,
        pageWidth,
        pageHeight,
      );
      setViewport(clamped);
    },
    [uiStore, viewportSize, pageWidth, pageHeight, setViewport],
  );

  // Wheel zoom (Ctrl/Meta + wheel), wheel pan (incl. Shift+wheel horizontal), and pinch zoom via @use-gesture/react
  useGesture(
    {
      onWheel: ({ event, delta: [rawDx, rawDy], ctrlKey, metaKey }) => {
        if (!viewportRef.current) return;

        const current = uiStore.getState();
        const rect = viewportRef.current.getBoundingClientRect();
        if (ctrlKey || metaKey) {
          event.preventDefault();
          const cursorOffsetX = event.clientX - (rect.left + rect.width / 2);
          const cursorOffsetY = event.clientY - (rect.top + rect.height / 2);

          const factor = Math.exp(-rawDy * 0.004);
          const nextZoom = clampZoomValue(current.zoom * factor);
          if (Math.abs(nextZoom - current.zoom) < 1e-4) return;

          const scaleRatio = nextZoom / current.zoom;
          const nextPanX =
            cursorOffsetX - (cursorOffsetX - current.panX) * scaleRatio;
          const nextPanY =
            cursorOffsetY - (cursorOffsetY - current.panY) * scaleRatio;
          const clamped = clampPan(
            nextPanX,
            nextPanY,
            nextZoom,
            rect,
            pageWidth,
            pageHeight,
          );

          setViewport({
            zoom: nextZoom,
            panX: clamped.panX,
            panY: clamped.panY,
          });
        } else {
          let dx = rawDx;
          let dy = rawDy;
          if (event.shiftKey && dx === 0 && dy !== 0) {
            dx = dy;
            dy = 0;
          }
          const isPlainVerticalWheel =
            !event.shiftKey && Math.abs(dx) <= 0.5 && Math.abs(dy) > 0;
          if (current.readOnly && isPlainVerticalWheel) {
            return;
          }
          const clamped = clampPan(
            current.panX - dx,
            current.panY - dy,
            current.zoom,
            rect,
            pageWidth,
            pageHeight,
          );
          const panChanged =
            Math.abs(clamped.panX - current.panX) > 0.05 ||
            Math.abs(clamped.panY - current.panY) > 0.05;
          if (!panChanged) {
            return;
          }
          event.preventDefault();
          setViewport({
            panX: clamped.panX,
            panY: clamped.panY,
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
        const clamped = clampPan(
          nextPanX,
          nextPanY,
          nextZoom,
          rect,
          pageWidth,
          pageHeight,
        );

        setViewport({
          zoom: nextZoom,
          panX: clamped.panX,
          panY: clamped.panY,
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
    if (drag.ratio !== drag.startRatio) {
      dispatchCommandRef.current({
        type: "panels.updateSplit",
        payload: {
          pageId: drag.pageId,
          splitId: drag.handle.splitId,
          ratio: drag.startRatio,
        },
        meta: {
          source: "ui",
          label: "Resize panel gutter",
          commit: true,
          coalesceKey: `gutter-drag:${drag.pageId}:${drag.handle.splitId}`,
        },
      });
    }
  }, []);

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
      const myViewport = viewportRef.current;
      if (!myViewport || !isFumettoOwnedEvent(e, myViewport)) {
        return false;
      }
      if (mountedStages.size <= 1) return true;
      const targetEl = resolveDeepElement(e);
      const activeEl = getDeepActiveElement();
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

  // Capture-phase pan interception:
  // 1) Space-pan, programmatic Pan-tool, and middle-mouse drag pan immediately from anywhere.
  // 2) In default "select" mode, dragging the stage backdrop (>=3px) pans, while a click (<3px) clears selection.
  // 3) In default "select" mode when zoomed in, dragging a non-draggable panel surface (>=5px) pans seamlessly.
  const handleViewportPointerDownCapture = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      activeStageId = stageId;
      if (
        viewportRef.current &&
        !isEditableEventTarget(e.nativeEvent, null) &&
        !isInteractiveControlTarget(e.nativeEvent)
      ) {
        viewportRef.current.focus({ preventScroll: true });
      }
      const shouldForcePan =
        e.button === 1 ||
        (e.button === 0 && (spacePanActive || activeTool === "pan"));

      if (shouldForcePan) {
        e.preventDefault();
        e.stopPropagation();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic/detached pointer capture errors
        }
        const current = uiStore.getState();
        panDragRef.current = {
          mode: "active",
          kind: "forced",
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: current.panX,
          startPanY: current.panY,
          threshold: 0,
        };
        setIsPanning(true);
        return;
      }

      if (e.button !== 0) {
        return;
      }

      // Allow empty-panel Upload buttons to work reliably even when a placement/draw/knife overlay is active.
      if (!readOnly && activeTool !== "select" && activeTool !== "pan" && hasEmptyPanel) {
        const uploadBtn = findPanelUploadButtonAtPoint(e.clientX, e.clientY);
        if (uploadBtn) {
          pendingUploadTriggerRef.current = {
            button: uploadBtn,
            startClientX: e.clientX,
            startClientY: e.clientY,
          };
          e.stopPropagation();
          return;
        }
      }

      if (activeTool !== "select") {
        return;
      }

      const current = uiStore.getState();
      const isBackdropTarget =
        e.target === viewportRef.current || e.target === internalSheetRef.current;

      if (isBackdropTarget) {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic/detached pointer capture errors
        }
        panDragRef.current = {
          mode: "pending",
          kind: "backdrop",
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: current.panX,
          startPanY: current.panY,
          threshold: BACKDROP_PAN_THRESHOLD_PX,
        };
        return;
      }

      // Smart panel-surface drag-to-pan when the sheet overflows the viewport
      if (imagePanMode || !isSheetOverflowing) {
        return;
      }
      const nativeEvent = e.nativeEvent;
      if (
        isEditableEventTarget(nativeEvent, current.editingBubbleId) ||
        isInteractiveControlTarget(nativeEvent)
      ) {
        return;
      }
      const targetEl = resolveDeepElement(nativeEvent);
      if (!targetEl || targetEl.closest(SMART_PAN_EXCLUDED_SELECTOR)) {
        return;
      }
      const panelFrameEl = targetEl.closest("[data-panel-id]");
      if (!panelFrameEl) {
        return;
      }
      const panelId = panelFrameEl.getAttribute("data-panel-id");
      const panel = panelId ? activePageRef.current?.panels[panelId] : undefined;
      if (
        e.shiftKey &&
        !readOnly &&
        panelId !== null &&
        current.selectedPanelId === panelId &&
        Boolean(panel?.imageUrl)
      ) {
        // Yield to PanelView's Shift+drag image panning
        return;
      }

      panDragRef.current = {
        mode: "pending",
        kind: "panel",
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: current.panX,
        startPanY: current.panY,
        threshold: PANEL_PAN_THRESHOLD_PX,
      };
    },
    [
      stageId,
      spacePanActive,
      activeTool,
      uiStore,
      imagePanMode,
      isSheetOverflowing,
      readOnly,
      hasEmptyPanel,
      findPanelUploadButtonAtPoint,
    ],
  );

  const handleViewportClickCapture = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const pending = pendingUploadTriggerRef.current;
      if (!pending) return;
      pendingUploadTriggerRef.current = null;
      e.stopPropagation();
      const moved = Math.hypot(
        e.clientX - pending.startClientX,
        e.clientY - pending.startClientY,
      );
      if (moved <= 10 && pending.button.isConnected && !pending.button.disabled) {
        pending.button.click();
      }
    },
    [],
  );

  const handleViewportPointerLeave = useCallback(() => {
    setHoveredUploadPanelId(null);
  }, []);

  // Bubble-phase backdrop click clears selection in non-select tools (select mode clears on <3px pointerup)
  const handleViewportPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (
        activeTool !== "select" &&
        e.button === 0 &&
        (e.target === viewportRef.current ||
          e.target === internalSheetRef.current)
      ) {
        clearSelection();
      }
    },
    [activeTool, clearSelection],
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
      if (!drag || drag.pointerId !== e.pointerId) {
        // Mirror hover state onto empty-panel Upload buttons underneath full-canvas tool overlays
        if (
          !readOnly &&
          !spacePanActive &&
          !isPanning &&
          activeTool !== "select" &&
          activeTool !== "pan" &&
          hasEmptyPanel &&
          e.buttons === 0
        ) {
          const uploadBtn = findPanelUploadButtonAtPoint(e.clientX, e.clientY);
          const nextId = uploadBtn?.getAttribute("data-fumetto-panel-upload") ?? null;
          setHoveredUploadPanelId((prev) => (prev === nextId ? prev : nextId));
        } else if (hoveredUploadPanelId !== null) {
          setHoveredUploadPanelId(null);
        }
        return;
      }

      // Clean up orphaned non-captured pending drags if mouse button was released outside viewport
      if (drag.mode === "pending" && e.buttons === 0) {
        panDragRef.current = null;
        return;
      }

      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;

      if (drag.mode === "pending") {
        if (Math.hypot(dx, dy) < drag.threshold) {
          return;
        }
        drag.mode = "active";
        try {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        } catch {
          // Ignore synthetic/detached pointer capture errors
        }
        setIsPanning(true);
      }

      e.preventDefault();
      const current = uiStore.getState();
      const rect = viewportRef.current?.getBoundingClientRect() ?? {
        width: 0,
        height: 0,
      };
      const clamped = clampPan(
        drag.startPanX + dx,
        drag.startPanY + dy,
        current.zoom,
        rect,
        pageWidth,
        pageHeight,
      );
      setViewport(clamped);
    },
    [
      uiStore,
      pageWidth,
      pageHeight,
      setViewport,
      readOnly,
      spacePanActive,
      isPanning,
      activeTool,
      hasEmptyPanel,
      findPanelUploadButtonAtPoint,
      hoveredUploadPanelId,
    ],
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
      if (drag.mode === "active") {
        setIsPanning(false);
      } else if (drag.kind === "backdrop") {
        clearSelection();
      }
    },
    [clearSelection],
  );

  const cancelViewportPan = useCallback(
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
      if (drag.mode === "active") {
        setIsPanning(false);
      }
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
      const page = activePageRef.current;
      if (readOnly || activeTool !== "select" || e.button !== 0 || !page) return;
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
        pageId: page.id,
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
      const page = activePageRef.current;
      if (
        !drag ||
        drag.pointerId !== e.pointerId ||
        !page ||
        page.id !== drag.pageId
      ) {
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
      dispatchCommandRef.current({
        type: "panels.updateSplit",
        payload: {
          pageId: drag.pageId,
          splitId: drag.handle.splitId,
          ratio: nextRatio,
        },
        meta: {
          source: "ui",
          label: "Resize panel gutter",
          commit: true,
          coalesceKey: `gutter-drag:${drag.pageId}:${drag.handle.splitId}`,
        },
      });
    },
    [clientToSheetPoint],
  );

  const finishGutterDrag = useCallback(
    (e: React.PointerEvent<SVGLineElement>) => {
      const drag = draggingGutterRef.current;
      const page = activePageRef.current;
      if (
        !drag ||
        drag.pointerId !== e.pointerId ||
        !page ||
        page.id !== drag.pageId
      ) {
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
      const { handle, ratio, startRatio, pageId } = drag;
      setDraggingGutter(null);
      setActiveGutterId(null);
      if (ratio !== startRatio) {
        dispatchCommandRef.current({
          type: "panels.updateSplit",
          payload: {
            pageId,
            splitId: handle.splitId,
            ratio,
          },
          meta: {
            source: "ui",
            label: "Resize panel gutter",
            commit: true,
            coalesceKey: `gutter-drag:${pageId}:${handle.splitId}`,
          },
        });
      }
    },
    [],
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
      pendingBubbleVariant={pendingBubbleVariant}
      selectedBubbleIds={selectedBubbleIds}
      editingBubbleId={editingBubbleId}
      zoom={zoom}
      readOnly={readOnly}
      enableKeyboardShortcuts={enableKeyboardShortcuts}
      snapToGuides={snapToGuides}
      onAlignmentGuidesChange={handleAlignmentGuidesChange}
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
      snapToGuides={snapToGuides}
      onAlignmentGuidesChange={handleAlignmentGuidesChange}
      onSelectSticker={selectSticker}
      onSetActiveTool={setActiveTool}
      onCreateSticker={handleCreateSticker}
      onUpdateSticker={handleUpdateSticker}
      onCommitSticker={handleCommitSticker}
      onDeleteSticker={handleDeleteSticker}
    />
  );

  const sheetLeft = (viewportSize.width - pageWidth * zoom) / 2 + panX;
  const sheetTop = (viewportSize.height - pageHeight * zoom) / 2 + panY;
  const isPlacementToolActive =
    !readOnly &&
    (isBubblePlacementTool(activeTool) || activeTool === "sticker");

  return (
    <div
      ref={viewportRef}
      tabIndex={-1}
      className={
        className ? `${styles.stageViewport} ${className}` : styles.stageViewport
      }
      role="region"
      aria-label={LL.a11y.canvasRegion()}
      data-fumetto-stage="true"
      data-tool={activeTool}
      data-show-grid={showGrid ? "true" : undefined}
      data-space-pan={spacePanActive ? "true" : undefined}
      data-can-pan={
        activeTool === "select" && isSheetOverflowing ? "true" : undefined
      }
      data-panning={isPanning ? "true" : undefined}
      data-hovering-upload={hoveredUploadPanelId ? "true" : undefined}
      onPointerDownCapture={handleViewportPointerDownCapture}
      onClickCapture={handleViewportClickCapture}
      onPointerDown={handleViewportPointerDown}
      onPointerMove={handleViewportPointerMove}
      onPointerLeave={handleViewportPointerLeave}
      onPointerUp={finishViewportPan}
      onPointerCancel={cancelViewportPan}
      onLostPointerCapture={cancelViewportPan}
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
                  isUploadHovered={hoveredUploadPanelId === geometry.panelId}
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
                const isDraggingThis =
                  draggingGutter?.handle.splitId === handle.splitId;
                const isActive =
                  activeGutterId === handle.splitId || isDraggingThis;
                const dx = handle.end.x - handle.start.x;
                const dy = handle.end.y - handle.start.y;
                const length = Math.hypot(dx, dy);
                const angleDeg =
                  length > 1e-6
                    ? (Math.atan2(dy, dx) * 180) / Math.PI
                    : handle.direction === "horizontal"
                      ? 0
                      : 90;
                const safeZoom = Math.max(
                  0.35,
                  Number.isFinite(zoom) ? zoom : 1,
                );
                const pillLength = Math.min(
                  34 / safeZoom,
                  Math.max(10 / safeZoom, length * 0.28),
                );
                const pillThickness = 7 / safeZoom;
                return (
                  <g key={handle.splitId}>
                    <line
                      x1={handle.start.x}
                      y1={handle.start.y}
                      x2={handle.end.x}
                      y2={handle.end.y}
                      className={styles.gutterVisualLine}
                      data-active={isActive ? "true" : undefined}
                      data-dragging={isDraggingThis ? "true" : undefined}
                    />
                    <rect
                      x={-pillLength / 2}
                      y={-pillThickness / 2}
                      width={pillLength}
                      height={pillThickness}
                      rx={pillThickness / 2}
                      ry={pillThickness / 2}
                      transform={`translate(${handle.midpoint.x} ${handle.midpoint.y}) rotate(${angleDeg})`}
                      className={styles.gutterGripPill}
                      data-active={isActive ? "true" : undefined}
                      data-dragging={isDraggingThis ? "true" : undefined}
                    />
                    <line
                      x1={handle.start.x}
                      y1={handle.start.y}
                      x2={handle.end.x}
                      y2={handle.end.y}
                      className={styles.gutterHitLine}
                      data-fumetto-gutter-handle={handle.splitId}
                      data-direction={handle.direction}
                      onPointerEnter={() => setActiveGutterId(handle.splitId)}
                      onPointerLeave={() => {
                        if (!draggingGutterRef.current) setActiveGutterId(null);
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
            brushMode={inkBrush}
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

      {/* Unscaled screen-space Fika AlignmentLine snap guides aligned to the comic sheet */}
      {alignmentGuides.length > 0 ? (
        <div
          className={styles.alignmentGuidesOverlay}
          data-fumetto-ui-chrome="true"
          style={{
            left: `${sheetLeft}px`,
            top: `${sheetTop}px`,
            width: `${pageWidth * zoom}px`,
            height: `${pageHeight * zoom}px`,
          }}
        >
          {alignmentGuides.map((guide, index) => (
            <AlignmentLine
              key={`${guide.type}-${guide.kind}-${index}`}
              type={guide.type}
              axis={guide.axis}
              length={guide.length}
              canvasScale={zoom}
              kind={guide.kind}
              marks={guide.marks}
              label={guide.label}
            />
          ))}
        </div>
      ) : null}

      {/* Minimal Fika CanvasScrollbars when zoomed sheet overflows viewport */}
      <CanvasScrollbars
        canvasRef={viewportRef}
        viewportStyles={{
          left: sheetLeft,
          top: sheetTop,
          width: pageWidth,
          height: pageHeight,
        }}
        canvasScale={zoom}
        pan={handleScrollbarPan}
      />

      {/* Contextual Ink HUD hint bar for placement, Knife, and Ink tools */}
      {isPlacementToolActive ? (
        <div className={styles.stageHudPill} data-fumetto-ui-chrome="true">
          <span>{placementHudCopy.hint}</span>
          <span className={styles.stageHudDivider} aria-hidden="true" />
          <kbd className={styles.stageHudKbd}>Esc</kbd>
          <span>{placementHudCopy.cancel}</span>
        </div>
      ) : null}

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
