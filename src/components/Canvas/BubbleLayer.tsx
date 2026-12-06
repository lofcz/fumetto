import type React from "react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  createBubbleDefaults,
  getDefaultBubbleStyle,
  isBubbleHiddenByWordlessMode,
} from "@/geometry/bubbles";
import { pointInPolygon } from "@/geometry/polygon";
import { getDefaultTailForBubble } from "@/geometry/tails";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { useUiStore } from "@/store/uiStore";
import type {
  BubbleVariant,
  ComicBubble,
  ComicPage,
  ComicStyleOptions,
  ComicThemeId,
  EditorTool,
  Point2D,
  ResolvedPanelGeometry,
} from "@/types/comic";
import {
  rectToSnapBox,
  type AlignmentGuide,
  type SnapBox,
} from "@/utils/fikaSnap";
import { isFumettoOwnedEvent } from "@/utils/portal";
import { BubbleItem, type BubbleMutationMeta } from "./BubbleItem";
import styles from "./BubbleLayer.module.scss";

export type BubblePlacementTool =
  | "bubble"
  | "thought"
  | "shout"
  | "caption"
  | "sfx"
  | "blank-fill";

const BUBBLE_PLACEMENT_TOOL_TO_VARIANT: Readonly<
  Record<BubblePlacementTool, BubbleVariant>
> = {
  bubble: "speech",
  thought: "thought",
  shout: "shout",
  caption: "caption",
  sfx: "sfx",
  "blank-fill": "blank-fill",
};

export function isBubblePlacementTool(
  tool: EditorTool,
): tool is BubblePlacementTool {
  return Object.prototype.hasOwnProperty.call(
    BUBBLE_PLACEMENT_TOOL_TO_VARIANT,
    tool,
  );
}

export function toolToBubbleVariant(
  tool: BubblePlacementTool,
  pendingBubbleVariant: BubbleVariant = "speech",
): BubbleVariant {
  if (tool === "bubble") {
    return pendingBubbleVariant || "speech";
  }
  return BUBBLE_PLACEMENT_TOOL_TO_VARIANT[tool];
}

export interface BubbleLayerProps {
  page: ComicPage;
  pageWidth: number;
  pageHeight: number;
  styleOptions: ComicStyleOptions;
  themeId?: ComicThemeId;
  panels?: readonly ResolvedPanelGeometry[];
  activeTool?: EditorTool;
  pendingBubbleVariant?: BubbleVariant;
  selectedBubbleIds?: readonly string[];
  editingBubbleId?: string | null;
  zoom?: number;
  readOnly?: boolean;
  enableKeyboardShortcuts?: boolean;
  snapToGuides?: boolean;
  onAlignmentGuidesChange?: (guides: AlignmentGuide[]) => void;
  asSvgGroup?: boolean;
  className?: string;
  onSelectBubble?: (bubbleId: string | null, additive?: boolean) => void;
  onSetEditingBubbleId?: (bubbleId: string | null) => void;
  onSetActiveTool?: (tool: EditorTool) => void;
  onCreateBubble?: (bubble: ComicBubble, meta?: BubbleMutationMeta) => void;
  onUpdateBubble?: (
    bubbleId: string,
    patch: Partial<Omit<ComicBubble, "id">>,
    meta?: BubbleMutationMeta,
  ) => void;
  onCommitBubble?: (
    bubbleId: string,
    patch: Partial<Omit<ComicBubble, "id">>,
    meta?: BubbleMutationMeta,
  ) => void;
  onDeleteBubble?: (bubbleId: string) => void;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function findPanelAtPoint(
  point: Point2D,
  panels?: readonly ResolvedPanelGeometry[],
): ResolvedPanelGeometry | undefined {
  if (!panels || panels.length === 0) return undefined;
  for (const panel of panels) {
    if (panel.polygon.length >= 3 && pointInPolygon(point, panel.polygon)) {
      return panel;
    }
  }
  return panels.find(
    (panel) =>
      point.x >= panel.bounds.x &&
      point.x <= panel.bounds.x + panel.bounds.width &&
      point.y >= panel.bounds.y &&
      point.y <= panel.bounds.y + panel.bounds.height,
  );
}

function resolveClickToPagePoint(
  el: SVGGraphicsElement | null,
  clientX: number,
  clientY: number,
  pageWidth: number,
  pageHeight: number,
): Point2D {
  const target = el?.ownerSVGElement ?? el;
  if (target) {
    const ctm = target.getScreenCTM();
    if (ctm) {
      try {
        const inv = ctm.inverse();
        return {
          x: clientX * inv.a + clientY * inv.c + inv.e,
          y: clientX * inv.b + clientY * inv.d + inv.f,
        };
      } catch {
        // Fall through to bounding rect ratio.
      }
    }
    const rect = target.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return {
        x: ((clientX - rect.left) / rect.width) * pageWidth,
        y: ((clientY - rect.top) / rect.height) * pageHeight,
      };
    }
  }
  return { x: pageWidth / 2, y: pageHeight / 2 };
}

export function BubbleLayer({
  page,
  pageWidth,
  pageHeight,
  styleOptions,
  themeId = "dyslexia-contrast",
  panels,
  activeTool: activeToolProp,
  pendingBubbleVariant: pendingBubbleVariantProp,
  selectedBubbleIds: selectedBubbleIdsProp,
  editingBubbleId: editingBubbleIdProp,
  zoom: zoomProp,
  readOnly: readOnlyProp,
  enableKeyboardShortcuts = true,
  snapToGuides: snapToGuidesProp,
  onAlignmentGuidesChange,
  asSvgGroup = false,
  className,
  onSelectBubble,
  onSetEditingBubbleId,
  onSetActiveTool,
  onCreateBubble,
  onUpdateBubble,
  onCommitBubble,
  onDeleteBubble,
}: BubbleLayerProps): React.JSX.Element {
  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.bubbles ? i18nCtx.LL : getLL();

  const storeActiveTool = useUiStore((s) => s.activeTool);
  const storePendingBubbleVariant = useUiStore((s) => s.pendingBubbleVariant);
  const storeSelectedBubbleIds = useUiStore((s) => s.selectedBubbleIds);
  const storeEditingBubbleId = useUiStore((s) => s.editingBubbleId);
  const storeZoom = useUiStore((s) => s.zoom);
  const storeReadOnly = useUiStore((s) => s.readOnly);
  const storeSnapToGuides = useUiStore((s) => s.snapToGuides);

  const activeTool = activeToolProp ?? storeActiveTool;
  const pendingBubbleVariant =
    pendingBubbleVariantProp ?? storePendingBubbleVariant ?? "speech";
  const selectedBubbleIds = selectedBubbleIdsProp ?? storeSelectedBubbleIds;
  const editingBubbleId =
    editingBubbleIdProp !== undefined ? editingBubbleIdProp : storeEditingBubbleId;
  const zoom = zoomProp ?? storeZoom;
  const readOnly = readOnlyProp ?? storeReadOnly;
  const snapToGuides = snapToGuidesProp ?? storeSnapToGuides;

  const layerRef = useRef<SVGGElement | null>(null);
  const placementRectRef = useRef<SVGRectElement | null>(null);

  const selectBubble = useCallback(
    (bubbleId: string | null, additive = false) => {
      if (onSelectBubble) {
        onSelectBubble(bubbleId, additive);
      } else {
        useUiStore.getState().selectBubble(bubbleId, additive);
      }
    },
    [onSelectBubble],
  );

  const setEditingBubbleId = useCallback(
    (bubbleId: string | null) => {
      if (onSetEditingBubbleId) {
        onSetEditingBubbleId(bubbleId);
      } else {
        useUiStore.getState().setEditingBubbleId(bubbleId);
      }
    },
    [onSetEditingBubbleId],
  );

  const setActiveTool = useCallback(
    (tool: EditorTool) => {
      if (onSetActiveTool) {
        onSetActiveTool(tool);
      } else {
        useUiStore.getState().setActiveTool(tool);
      }
    },
    [onSetActiveTool],
  );

  // Sort bubbles stably by zIndex ascending so higher zIndex renders on top.
  const sortedBubbles = useMemo(() => {
    return page.bubbles
      .map((bubble, index) => ({ bubble, index }))
      .sort((a, b) => a.bubble.zIndex - b.bubble.zIndex || a.index - b.index)
      .map((entry) => entry.bubble);
  }, [page.bubbles]);

  const selectedSet = useMemo(
    () => new Set(selectedBubbleIds),
    [selectedBubbleIds],
  );

  // Precompute static SnapBoxes for panels + stickers once per page change
  const sharedSnapBoxes = useMemo<SnapBox[]>(() => {
    const boxes: SnapBox[] = [];
    if (panels) {
      for (const panel of panels) {
        boxes.push(rectToSnapBox(panel.bounds));
      }
    }
    for (const sticker of page.stickers) {
      boxes.push(rectToSnapBox(sticker));
    }
    return boxes;
  }, [panels, page.stickers]);

  const visibleBubbleBoxes = useMemo(
    () =>
      sortedBubbles
        .filter(
          (b) => !isBubbleHiddenByWordlessMode(b.variant, styleOptions.wordlessMode),
        )
        .map((b) => ({ id: b.id, box: rectToSnapBox(b) })),
    [sortedBubbles, styleOptions.wordlessMode],
  );

  // Allow pressing Enter while a single bubble is selected to start inline editing
  // even when DOM focus is elsewhere on the canvas (outside form inputs).
  useEffect(() => {
    if (
      !enableKeyboardShortcuts ||
      readOnly ||
      editingBubbleId ||
      selectedBubbleIds.length !== 1
    ) {
      return;
    }

    const targetBubbleId = selectedBubbleIds[0];
    const targetBubble = page.bubbles.find((b) => b.id === targetBubbleId);
    if (
      !targetBubble ||
      targetBubble.locked ||
      (styleOptions.wordlessMode && targetBubble.variant !== "blank-fill")
    ) {
      return;
    }

    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!isFumettoOwnedEvent(e, layerRef.current)) return;
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        activeEl instanceof HTMLSelectElement ||
        activeEl instanceof HTMLButtonElement ||
        (activeEl instanceof HTMLElement && activeEl.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      setEditingBubbleId(targetBubbleId);
    };

    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, [
    editingBubbleId,
    enableKeyboardShortcuts,
    page.bubbles,
    readOnly,
    selectedBubbleIds,
    setEditingBubbleId,
    styleOptions.wordlessMode,
  ]);

  const isPlacing = !readOnly && isBubblePlacementTool(activeTool);

  const handlePlacementPointerDown = useCallback(
    (e: React.PointerEvent<SVGRectElement>) => {
      if (readOnly || !isBubblePlacementTool(activeTool) || e.button !== 0) {
        return;
      }
      e.stopPropagation();
      e.preventDefault();

      const clickPt = resolveClickToPagePoint(
        placementRectRef.current,
        e.clientX,
        e.clientY,
        pageWidth,
        pageHeight,
      );

      const variant = toolToBubbleVariant(activeTool, pendingBubbleVariant);
      const defaults = getDefaultBubbleStyle(variant, themeId);
      const width = Math.min(defaults.defaultWidth, Math.max(80, pageWidth - 16));
      const height = Math.min(defaults.defaultHeight, Math.max(48, pageHeight - 16));

      const x = roundCoord(
        clamp(clickPt.x - width / 2, 0, Math.max(0, pageWidth - width)),
      );
      const y = roundCoord(
        clamp(clickPt.y - height / 2, 0, Math.max(0, pageHeight - height)),
      );

      const panel = findPanelAtPoint(clickPt, panels);
      const maxZIndex = page.bubbles.reduce(
        (acc, b) => Math.max(acc, b.zIndex),
        0,
      );

      let tail = defaults.hasTailByDefault
        ? getDefaultTailForBubble({ x, y, width, height, variant })
        : undefined;

      if (tail && tail.enabled) {
        let tipX = tail.tipX;
        let tipY = tail.tipY;
        if (panel) {
          // Point inward toward panel center when placed near panel edges.
          const panelCx = panel.bounds.x + panel.bounds.width / 2;
          const panelCy = panel.bounds.y + panel.bounds.height * 0.62;
          const bubbleCx = x + width / 2;
          const bubbleCy = y + height / 2;
          const towardX = panelCx - bubbleCx;
          const towardY = panelCy - bubbleCy;
          const dist = Math.hypot(towardX, towardY);
          if (dist > 24) {
            const reach = clamp(dist * 0.55, 28, 72);
            tipX = bubbleCx + (towardX / dist) * (width * 0.35 + reach * 0.45);
            tipY = bubbleCy + (towardY / dist) * (height * 0.45 + reach * 0.55);
          }
        }
        tail = {
          ...tail,
          tipX: roundCoord(clamp(tipX, 0, pageWidth)),
          tipY: roundCoord(clamp(tipY, 0, pageHeight)),
        };
      }

      const useDocFont =
        variant !== "sfx" && variant !== "shout" && variant !== "burst";
      const newBubble = createBubbleDefaults(variant, {
        themeId,
        panelId: panel?.panelId,
        x,
        y,
        width,
        height,
        text: variant === "blank-fill" ? "" : LL.bubbles.defaultText(),
        fontFamily: useDocFont
          ? styleOptions.defaultFontFamily || defaults.fontFamily
          : defaults.fontFamily,
        fontSize:
          variant === "sfx"
            ? defaults.fontSize
            : styleOptions.defaultFontSize || defaults.fontSize,
        tail,
        rough: styleOptions.borderStyle === "rough",
        zIndex: maxZIndex + 1,
      });

      onCreateBubble?.(newBubble, { label: "Add bubble" });
      selectBubble(newBubble.id, false);
      setActiveTool("select");

      if (variant !== "blank-fill") {
        setEditingBubbleId(newBubble.id);
      }
    },
    [
      LL,
      activeTool,
      onCreateBubble,
      page.bubbles,
      pageHeight,
      pageWidth,
      panels,
      pendingBubbleVariant,
      readOnly,
      selectBubble,
      setActiveTool,
      setEditingBubbleId,
      styleOptions.borderStyle,
      styleOptions.defaultFontFamily,
      styleOptions.defaultFontSize,
      themeId,
    ],
  );

  const handleStopEditing = useCallback(() => {
    setEditingBubbleId(null);
  }, [setEditingBubbleId]);

  const content = (
    <g ref={layerRef} data-fumetto-layer="bubbles">
      {sortedBubbles.map((bubble) => {
        const snapBoxes: SnapBox[] = [
          ...sharedSnapBoxes,
          ...visibleBubbleBoxes
            .filter((entry) => entry.id !== bubble.id)
            .map((entry) => entry.box),
        ];
        return (
          <BubbleItem
            key={bubble.id}
            bubble={bubble}
            pageWidth={pageWidth}
            pageHeight={pageHeight}
            styleOptions={styleOptions}
            themeId={themeId}
            zoom={zoom}
            isSelected={selectedSet.has(bubble.id)}
            isEditing={editingBubbleId === bubble.id}
            readOnly={readOnly}
            snapToGuides={snapToGuides}
            snapBoxes={snapBoxes}
            onAlignmentGuidesChange={onAlignmentGuidesChange}
            onSelect={selectBubble}
            onStartEditing={setEditingBubbleId}
            onStopEditing={handleStopEditing}
            onUpdateBubble={onUpdateBubble}
            onCommitBubble={onCommitBubble}
            onDeleteBubble={onDeleteBubble}
          />
        );
      })}

      {isPlacing && (
        <rect
          ref={placementRectRef}
          className={styles.placementSurface}
          x={0}
          y={0}
          width={pageWidth}
          height={pageHeight}
          data-fumetto-ui-chrome="true"
          data-bubble-placement-tool={activeTool}
          onPointerDown={handlePlacementPointerDown}
        />
      )}
    </g>
  );

  if (asSvgGroup) {
    return content;
  }

  return (
    <svg
      className={
        className
          ? `${styles.bubbleLayerSvg} ${className}`
          : styles.bubbleLayerSvg
      }
      viewBox={`0 0 ${pageWidth} ${pageHeight}`}
      width={pageWidth}
      height={pageHeight}
      aria-label={LL.inspector.bubbleTab()}
    >
      {content}
    </svg>
  );
}
