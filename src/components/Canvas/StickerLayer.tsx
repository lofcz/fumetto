import { nanoid } from "nanoid";
import type React from "react";
import { useCallback, useMemo, useRef } from "react";
import { computeResizedBoxRect } from "@/geometry/bubbles";
import { pointInPolygon } from "@/geometry/polygon";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { useUiStore } from "@/store/uiStore";
import type {
  ComicPage,
  ComicSticker,
  EditorTool,
  Point2D,
  ResolvedPanelGeometry,
} from "@/types/comic";
import type { ResizeCorner } from "./BubbleItem";
import styles from "./BubbleLayer.module.scss";

export type EducationalStickerKind =
  | "arrow-right"
  | "arrow-left"
  | "arrow-up"
  | "arrow-down"
  | "arrow-curved"
  | "lightbulb"
  | "checkmark"
  | "question"
  | "star"
  | "exclamation"
  | "microscope"
  | "burst";

export interface StickerCatalogItem {
  kind: EducationalStickerKind;
  aliases: readonly string[];
  defaultColor: string;
  defaultWidth: number;
  defaultHeight: number;
  category: "direction" | "feedback" | "science" | "callout";
}

export const EDUCATIONAL_STICKERS: readonly StickerCatalogItem[] = [
  {
    kind: "arrow-right",
    aliases: ["arrow", "arrow-east"],
    defaultColor: "#2563eb",
    defaultWidth: 72,
    defaultHeight: 56,
    category: "direction",
  },
  {
    kind: "arrow-left",
    aliases: ["arrow-west"],
    defaultColor: "#2563eb",
    defaultWidth: 72,
    defaultHeight: 56,
    category: "direction",
  },
  {
    kind: "arrow-up",
    aliases: ["arrow-north"],
    defaultColor: "#2563eb",
    defaultWidth: 56,
    defaultHeight: 72,
    category: "direction",
  },
  {
    kind: "arrow-down",
    aliases: ["arrow-south"],
    defaultColor: "#2563eb",
    defaultWidth: 56,
    defaultHeight: 72,
    category: "direction",
  },
  {
    kind: "arrow-curved",
    aliases: ["curved-arrow", "turn-arrow"],
    defaultColor: "#0284c7",
    defaultWidth: 72,
    defaultHeight: 72,
    category: "direction",
  },
  {
    kind: "lightbulb",
    aliases: ["bulb", "idea"],
    defaultColor: "#facc15",
    defaultWidth: 68,
    defaultHeight: 76,
    category: "callout",
  },
  {
    kind: "checkmark",
    aliases: ["check", "correct", "ok"],
    defaultColor: "#16a34a",
    defaultWidth: 64,
    defaultHeight: 64,
    category: "feedback",
  },
  {
    kind: "question",
    aliases: ["question-mark", "why"],
    defaultColor: "#7c3aed",
    defaultWidth: 62,
    defaultHeight: 72,
    category: "feedback",
  },
  {
    kind: "star",
    aliases: ["reward", "spark"],
    defaultColor: "#f59e0b",
    defaultWidth: 68,
    defaultHeight: 68,
    category: "feedback",
  },
  {
    kind: "exclamation",
    aliases: ["bang", "alert", "warning"],
    defaultColor: "#dc2626",
    defaultWidth: 56,
    defaultHeight: 72,
    category: "callout",
  },
  {
    kind: "microscope",
    aliases: ["science", "lab"],
    defaultColor: "#0d9488",
    defaultWidth: 72,
    defaultHeight: 76,
    category: "science",
  },
  {
    kind: "burst",
    aliases: ["action-burst", "speech-burst", "badge"],
    defaultColor: "#ef4444",
    defaultWidth: 92,
    defaultHeight: 76,
    category: "callout",
  },
] as const;

export function normalizeStickerKind(kind: string): EducationalStickerKind {
  const normalized = kind.trim().toLowerCase();
  const direct = EDUCATIONAL_STICKERS.find(
    (item) =>
      item.kind === normalized || item.aliases.includes(normalized),
  );
  return direct?.kind ?? "star";
}

export function getStickerSpec(kind: string): StickerCatalogItem {
  const resolved = normalizeStickerKind(kind);
  return (
    EDUCATIONAL_STICKERS.find((item) => item.kind === resolved) ??
    EDUCATIONAL_STICKERS[0]
  );
}

export function createStickerDefaults(
  kind: string,
  overrides?: Partial<ComicSticker>,
): ComicSticker {
  const spec = getStickerSpec(kind);
  return {
    id: overrides?.id ?? nanoid(),
    panelId: overrides?.panelId,
    kind: spec.kind,
    x: overrides?.x ?? 48,
    y: overrides?.y ?? 48,
    width: overrides?.width ?? spec.defaultWidth,
    height: overrides?.height ?? spec.defaultHeight,
    rotation: overrides?.rotation ?? 0,
    color: overrides?.color ?? spec.defaultColor,
    label: overrides?.label,
    zIndex: overrides?.zIndex ?? 1,
  };
}

/**
 * Renders crisp Franco-Belgian / clean educational inline SVG artwork in a 0..64 viewBox.
 */
export function renderStickerGraphic(
  kind: string,
  color?: string,
  label?: string,
): React.JSX.Element {
  const spec = getStickerSpec(kind);
  const fill = color || spec.defaultColor;
  const ink = "#18181b";

  switch (spec.kind) {
    case "arrow-right":
      return (
        <g>
          <path
            d="M8 22 H34 V12 L56 32 L34 52 V42 H8 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      );
    case "arrow-left":
      return (
        <g>
          <path
            d="M56 22 H30 V12 L8 32 L30 52 V42 H56 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      );
    case "arrow-up":
      return (
        <g>
          <path
            d="M22 56 V30 H12 L32 8 L52 30 H42 V56 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      );
    case "arrow-down":
      return (
        <g>
          <path
            d="M22 8 V34 H12 L32 56 L52 34 H42 V8 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      );
    case "arrow-curved":
      return (
        <g>
          <path
            d="M12 48 C12 24, 24 16, 40 16 V8 L56 22 L40 36 V28 C29 28, 24 33, 24 48 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      );
    case "lightbulb":
      return (
        <g>
          {/* Radiant educational rays */}
          <g stroke={ink} strokeWidth={2.5} strokeLinecap="round">
            <line x1="32" y1="4" x2="32" y2="9" />
            <line x1="12" y1="12" x2="16" y2="16" />
            <line x1="52" y1="12" x2="48" y2="16" />
            <line x1="7" y1="28" x2="12" y2="28" />
            <line x1="57" y1="28" x2="52" y2="28" />
          </g>
          {/* Bulb glass */}
          <path
            d="M32 13 C22 13, 16 20, 16 29 C16 35, 20 39, 23 43 L24 47 H40 L41 43 C44 39, 48 35, 48 29 C48 20, 42 13, 32 13 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
          />
          {/* Filament highlight */}
          <path
            d="M27 32 Q32 25 37 32 M32 32 V43"
            fill="none"
            stroke={ink}
            strokeWidth={2.2}
            strokeLinecap="round"
          />
          {/* Screw base */}
          <rect
            x="24"
            y="47"
            width="16"
            height="6"
            rx="2"
            fill="#e4e4e7"
            stroke={ink}
            strokeWidth={2.6}
          />
          <path
            d="M26 53 H38 L36 58 H28 Z"
            fill="#a1a1aa"
            stroke={ink}
            strokeWidth={2.4}
            strokeLinejoin="round"
          />
        </g>
      );
    case "checkmark":
      return (
        <g>
          <circle
            cx="32"
            cy="32"
            r="25"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
          />
          <path
            d="M20 33 L28 41 L45 23"
            fill="none"
            stroke="#ffffff"
            strokeWidth={5.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    case "question":
      return (
        <g>
          <path
            d="M20 22 C20 13, 26 9, 33 9 C41 9, 46 14, 46 21 C46 28, 39 30, 36 34 C34.5 36, 34 38, 34 41 H27 C27 35, 29 31, 33 28 C36 26, 38 24, 38 21 C38 17.5, 35.5 16, 32.5 16 C29 16, 27 18.5, 27 22 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
          />
          <circle
            cx="30.5"
            cy="52"
            r="4.5"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
          />
        </g>
      );
    case "star":
      return (
        <g>
          <polygon
            points="32,6 39.6,21.8 57,24.2 44.3,36.2 47.4,53.5 32,45.2 16.6,53.5 19.7,36.2 7,24.2 24.4,21.8"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
          />
          <circle cx="27" cy="24" r="3" fill="#ffffff" opacity="0.55" />
        </g>
      );
    case "exclamation":
      return (
        <g>
          <path
            d="M25 10 H39 L36 39 H28 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
          />
          <circle
            cx="32"
            cy="51"
            r="5.2"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
          />
        </g>
      );
    case "microscope":
      return (
        <g>
          {/* Base plate */}
          <path
            d="M14 54 H50 C52 54 53 56 51 58 H13 C11 56 12 54 14 54 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={2.8}
            strokeLinejoin="round"
          />
          {/* Curved C-arm */}
          <path
            d="M36 24 C47 26, 48 45, 34 54 H42 C53 45, 52 21, 36 18 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={2.8}
            strokeLinejoin="round"
          />
          {/* Specimen stage */}
          <rect
            x="16"
            y="40"
            width="22"
            height="4.5"
            rx="2"
            fill="#e4e4e7"
            stroke={ink}
            strokeWidth={2.5}
          />
          {/* Optical tube */}
          <path
            d="M29 10 L37 13 L31 33 L23 30 Z"
            fill="#ffffff"
            stroke={ink}
            strokeWidth={2.8}
            strokeLinejoin="round"
          />
          {/* Eyepiece */}
          <path
            d="M29 6 L39 9.5 L37.5 14 L27.5 10.5 Z"
            fill={fill}
            stroke={ink}
            strokeWidth={2.6}
            strokeLinejoin="round"
          />
          {/* Objective nose */}
          <rect
            x="23"
            y="31"
            width="7"
            height="5"
            rx="1.5"
            fill="#a1a1aa"
            stroke={ink}
            strokeWidth={2.4}
          />
          {/* Focus knob */}
          <circle
            cx="44"
            cy="33"
            r="3.8"
            fill="#fef08a"
            stroke={ink}
            strokeWidth={2.4}
          />
        </g>
      );
    case "burst":
      return (
        <g>
          <polygon
            points="32,4 39,17 54,10 49,25 61,32 49,39 54,54 39,47 32,60 25,47 10,54 15,39 3,32 15,25 10,10 25,17"
            fill={fill}
            stroke={ink}
            strokeWidth={3}
            strokeLinejoin="round"
          />
          <polygon
            points="32,14 36.5,23 46,19 42.5,28.5 51,32 42.5,35.5 46,45 36.5,41 32,50 27.5,41 18,45 21.5,35.5 13,32 21.5,28.5 18,19 27.5,23"
            fill="#fef08a"
            stroke="none"
            opacity="0.88"
          />
          {!label && (
            <text
              x="32"
              y="37"
              textAnchor="middle"
              fill={ink}
              fontSize="16"
              fontWeight="800"
            >
              !
            </text>
          )}
        </g>
      );
  }
}

export interface StickerMutationMeta {
  coalesceKey?: string;
  label?: string;
}

export interface StickerLayerProps {
  page: ComicPage;
  pageWidth: number;
  pageHeight: number;
  panels?: readonly ResolvedPanelGeometry[];
  activeTool?: EditorTool;
  activeStickerKind?: string;
  selectedStickerId?: string | null;
  zoom?: number;
  readOnly?: boolean;
  asSvgGroup?: boolean;
  className?: string;
  onSelectSticker?: (stickerId: string | null) => void;
  onSetActiveTool?: (tool: EditorTool) => void;
  onCreateSticker?: (sticker: ComicSticker, meta?: StickerMutationMeta) => void;
  onUpdateSticker?: (
    stickerId: string,
    patch: Partial<Omit<ComicSticker, "id">>,
    meta?: StickerMutationMeta,
  ) => void;
  onCommitSticker?: (
    stickerId: string,
    patch: Partial<Omit<ComicSticker, "id">>,
    meta?: StickerMutationMeta,
  ) => void;
  onDeleteSticker?: (stickerId: string) => void;
}

const MIN_STICKER_SIZE = 28;
const DRAG_THRESHOLD_PX = 2;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function clientToPagePoint(
  el: SVGGraphicsElement | null,
  clientX: number,
  clientY: number,
  fallbackOrigin: { clientX: number; clientY: number; pageX: number; pageY: number },
  zoom: number,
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
        // Fall through to zoom-delta fallback.
      }
    }
  }
  const safeZoom = Math.max(0.1, zoom);
  return {
    x: fallbackOrigin.pageX + (clientX - fallbackOrigin.clientX) / safeZoom,
    y: fallbackOrigin.pageY + (clientY - fallbackOrigin.clientY) / safeZoom,
  };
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

interface StickerMoveDrag {
  stickerId: string;
  pointerId: number;
  coalesceKey: string;
  startClientX: number;
  startClientY: number;
  startPagePoint: Point2D;
  startX: number;
  startY: number;
  width: number;
  height: number;
  hasMoved: boolean;
  latestPatch: Partial<Omit<ComicSticker, "id">> | null;
}

interface StickerResizeDrag {
  stickerId: string;
  corner: ResizeCorner;
  pointerId: number;
  coalesceKey: string;
  startClientX: number;
  startClientY: number;
  startPagePoint: Point2D;
  startX: number;
  startY: number;
  startWidth: number;
  startHeight: number;
  startRotation: number;
  latestPatch: Partial<Omit<ComicSticker, "id">> | null;
}

interface StickerItemProps {
  sticker: ComicSticker;
  pageWidth: number;
  pageHeight: number;
  zoom: number;
  isSelected: boolean;
  readOnly: boolean;
  onSelect: (stickerId: string) => void;
  onUpdate?: (
    stickerId: string,
    patch: Partial<Omit<ComicSticker, "id">>,
    meta?: StickerMutationMeta,
  ) => void;
  onCommit?: (
    stickerId: string,
    patch: Partial<Omit<ComicSticker, "id">>,
    meta?: StickerMutationMeta,
  ) => void;
  onDelete?: (stickerId: string) => void;
}

function StickerItem({
  sticker,
  pageWidth,
  pageHeight,
  zoom,
  isSelected,
  readOnly,
  onSelect,
  onUpdate,
  onCommit,
  onDelete,
}: StickerItemProps): React.JSX.Element {
  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.a11y ? i18nCtx.LL : getLL();

  const groupRef = useRef<SVGGElement | null>(null);
  const moveDragRef = useRef<StickerMoveDrag | null>(null);
  const resizeDragRef = useRef<StickerResizeDrag | null>(null);
  const dragSeqRef = useRef(0);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      if (readOnly || e.button !== 0) return;
      e.stopPropagation();

      onSelect(sticker.id);
      groupRef.current?.focus({ preventScroll: true });
      e.currentTarget.setPointerCapture(e.pointerId);

      dragSeqRef.current += 1;
      const startPagePoint = clientToPagePoint(
        groupRef.current,
        e.clientX,
        e.clientY,
        {
          clientX: e.clientX,
          clientY: e.clientY,
          pageX: sticker.x,
          pageY: sticker.y,
        },
        zoom,
      );

      moveDragRef.current = {
        stickerId: sticker.id,
        pointerId: e.pointerId,
        coalesceKey: `sticker-move:${sticker.id}:${dragSeqRef.current}`,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPagePoint,
        startX: sticker.x,
        startY: sticker.y,
        width: sticker.width,
        height: sticker.height,
        hasMoved: false,
        latestPatch: null,
      };
    },
    [onSelect, readOnly, sticker.height, sticker.id, sticker.width, sticker.x, sticker.y, zoom],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      const drag = moveDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();

      if (!drag.hasMoved) {
        const screenDist = Math.hypot(
          e.clientX - drag.startClientX,
          e.clientY - drag.startClientY,
        );
        if (screenDist < DRAG_THRESHOLD_PX) return;
        drag.hasMoved = true;
      }

      const curPoint = clientToPagePoint(
        groupRef.current,
        e.clientX,
        e.clientY,
        {
          clientX: drag.startClientX,
          clientY: drag.startClientY,
          pageX: drag.startPagePoint.x,
          pageY: drag.startPagePoint.y,
        },
        zoom,
      );

      const maxX = Math.max(0, pageWidth - drag.width);
      const maxY = Math.max(0, pageHeight - drag.height);
      const nextX = roundCoord(
        clamp(drag.startX + (curPoint.x - drag.startPagePoint.x), 0, maxX),
      );
      const nextY = roundCoord(
        clamp(drag.startY + (curPoint.y - drag.startPagePoint.y), 0, maxY),
      );

      const patch: Partial<Omit<ComicSticker, "id">> = { x: nextX, y: nextY };
      drag.latestPatch = patch;
      onUpdate?.(drag.stickerId, patch, {
        coalesceKey: drag.coalesceKey,
        label: "Move sticker",
      });
    },
    [onUpdate, pageHeight, pageWidth, zoom],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      const drag = moveDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore if capture was already released.
      }

      moveDragRef.current = null;
      if (drag.hasMoved && drag.latestPatch) {
        onCommit?.(drag.stickerId, drag.latestPatch, {
          coalesceKey: drag.coalesceKey,
          label: "Move sticker",
        });
      }
    },
    [onCommit],
  );

  const handleResizePointerDown = useCallback(
    (corner: ResizeCorner) => (e: React.PointerEvent<SVGRectElement>) => {
      if (readOnly || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);

      dragSeqRef.current += 1;
      const startPagePoint = clientToPagePoint(
        groupRef.current,
        e.clientX,
        e.clientY,
        {
          clientX: e.clientX,
          clientY: e.clientY,
          pageX: sticker.x,
          pageY: sticker.y,
        },
        zoom,
      );

      resizeDragRef.current = {
        stickerId: sticker.id,
        corner,
        pointerId: e.pointerId,
        coalesceKey: `sticker-resize:${sticker.id}:${dragSeqRef.current}`,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPagePoint,
        startX: sticker.x,
        startY: sticker.y,
        startWidth: sticker.width,
        startHeight: sticker.height,
        startRotation: sticker.rotation ?? 0,
        latestPatch: null,
      };
    },
    [
      readOnly,
      sticker.height,
      sticker.id,
      sticker.rotation,
      sticker.width,
      sticker.x,
      sticker.y,
      zoom,
    ],
  );

  const handleResizePointerMove = useCallback(
    (e: React.PointerEvent<SVGRectElement>) => {
      const drag = resizeDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();

      const curPoint = clientToPagePoint(
        groupRef.current,
        e.clientX,
        e.clientY,
        {
          clientX: drag.startClientX,
          clientY: drag.startClientY,
          pageX: drag.startPagePoint.x,
          pageY: drag.startPagePoint.y,
        },
        zoom,
      );

      const rawDx = curPoint.x - drag.startPagePoint.x;
      const rawDy = curPoint.y - drag.startPagePoint.y;

      const patch: Partial<Omit<ComicSticker, "id">> = computeResizedBoxRect({
        corner: drag.corner,
        startX: drag.startX,
        startY: drag.startY,
        startWidth: drag.startWidth,
        startHeight: drag.startHeight,
        minWidth: MIN_STICKER_SIZE,
        minHeight: MIN_STICKER_SIZE,
        rotationDeg: drag.startRotation,
        rawDx,
        rawDy,
        pageWidth,
        pageHeight,
        preserveAspect: e.shiftKey,
      });
      drag.latestPatch = patch;
      onUpdate?.(drag.stickerId, patch, {
        coalesceKey: drag.coalesceKey,
        label: "Resize sticker",
      });
    },
    [onUpdate, pageHeight, pageWidth, zoom],
  );

  const handleResizePointerUp = useCallback(
    (e: React.PointerEvent<SVGRectElement>) => {
      const drag = resizeDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore if capture was already released.
      }

      resizeDragRef.current = null;
      if (drag.latestPatch) {
        onCommit?.(drag.stickerId, drag.latestPatch, {
          coalesceKey: drag.coalesceKey,
          label: "Resize sticker",
        });
      }
    },
    [onCommit],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<SVGGElement>) => {
      if (readOnly || !isSelected) return;

      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        e.stopPropagation();
        onDelete?.(sticker.id);
        return;
      }

      const step = e.shiftKey ? 10 : 2;
      let dx = 0;
      let dy = 0;
      if (e.key === "ArrowLeft") dx = -step;
      else if (e.key === "ArrowRight") dx = step;
      else if (e.key === "ArrowUp") dy = -step;
      else if (e.key === "ArrowDown") dy = step;
      else return;

      e.preventDefault();
      e.stopPropagation();
      const maxX = Math.max(0, pageWidth - sticker.width);
      const maxY = Math.max(0, pageHeight - sticker.height);
      onUpdate?.(
        sticker.id,
        {
          x: roundCoord(clamp(sticker.x + dx, 0, maxX)),
          y: roundCoord(clamp(sticker.y + dy, 0, maxY)),
        },
        {
          coalesceKey: `sticker-nudge:${sticker.id}`,
          label: "Move sticker",
        },
      );
    },
    [
      isSelected,
      onDelete,
      onUpdate,
      pageHeight,
      pageWidth,
      readOnly,
      sticker.height,
      sticker.id,
      sticker.width,
      sticker.x,
      sticker.y,
    ],
  );

  const cx = sticker.x + sticker.width / 2;
  const cy = sticker.y + sticker.height / 2;
  const rotation = sticker.rotation ?? 0;
  const rotationTransform =
    Math.abs(rotation) > 1e-3 ? `rotate(${rotation} ${cx} ${cy})` : undefined;

  const invScale = 1 / Math.max(0.25, zoom);
  const handleSize = 8 * invScale;
  const halfHandle = handleSize / 2;
  const framePad = 3 * invScale;

  const cornerHandles: Array<{
    corner: ResizeCorner;
    x: number;
    y: number;
    cursorClass: string;
  }> = [
    {
      corner: "nw",
      x: sticker.x - framePad,
      y: sticker.y - framePad,
      cursorClass: styles.cursorNwse,
    },
    {
      corner: "ne",
      x: sticker.x + sticker.width + framePad,
      y: sticker.y - framePad,
      cursorClass: styles.cursorNesw,
    },
    {
      corner: "sw",
      x: sticker.x - framePad,
      y: sticker.y + sticker.height + framePad,
      cursorClass: styles.cursorNesw,
    },
    {
      corner: "se",
      x: sticker.x + sticker.width + framePad,
      y: sticker.y + sticker.height + framePad,
      cursorClass: styles.cursorNwse,
    },
  ];

  const normalizedKind = normalizeStickerKind(sticker.kind);

  return (
    <g
      ref={groupRef}
      className={`${styles.stickerGroup} ${
        readOnly ? styles.stickerGroupReadOnly : ""
      }`}
      transform={rotationTransform}
      tabIndex={readOnly ? undefined : 0}
      role="group"
      aria-label={sticker.label || normalizedKind}
      data-sticker-id={sticker.id}
      data-sticker-kind={normalizedKind}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
    >
      {/* Crisp nested SVG scales the 64x64 educational stamp cleanly to any width/height */}
      <svg
        className={styles.stickerGraphic}
        x={sticker.x}
        y={sticker.y}
        width={sticker.width}
        height={sticker.height}
        viewBox="0 0 64 64"
        preserveAspectRatio="xMidYMid meet"
      >
        {renderStickerGraphic(sticker.kind, sticker.color, sticker.label)}
      </svg>

      {/* Optional sticker text label */}
      {sticker.label && sticker.label.trim().length > 0 && (
        <text
          className={styles.stickerLabel}
          x={cx}
          y={
            normalizedKind === "burst"
              ? cy + Math.min(sticker.width, sticker.height) * 0.08
              : sticker.y + sticker.height + 14
          }
          textAnchor="middle"
          fill="#18181b"
          fontSize={clamp(Math.min(sticker.width, sticker.height) * 0.22, 11, 18)}
        >
          {sticker.label}
        </text>
      )}

      {/* Selection frame & 4 corner resize handles */}
      {isSelected && !readOnly && (
        <g className={styles.selectionChrome} data-fumetto-ui-chrome="true">
          <rect
            className={styles.selectionFrame}
            x={sticker.x - framePad}
            y={sticker.y - framePad}
            width={sticker.width + framePad * 2}
            height={sticker.height + framePad * 2}
            rx={4 * invScale}
            strokeWidth={1.25}
          />
          {cornerHandles.map(({ corner, x, y, cursorClass }) => (
            <rect
              key={corner}
              role="presentation"
              aria-label={LL.a11y.resizeHandle()}
              className={`${styles.resizeHandle} ${cursorClass}`}
              data-resize-handle={corner}
              x={x - halfHandle}
              y={y - halfHandle}
              width={handleSize}
              height={handleSize}
              rx={1.5 * invScale}
              strokeWidth={1.5}
              onPointerDown={handleResizePointerDown(corner)}
              onPointerMove={handleResizePointerMove}
              onPointerUp={handleResizePointerUp}
              onPointerCancel={handleResizePointerUp}
            />
          ))}
        </g>
      )}
    </g>
  );
}

export function StickerLayer({
  page,
  pageWidth,
  pageHeight,
  panels,
  activeTool: activeToolProp,
  activeStickerKind = "star",
  selectedStickerId: selectedStickerIdProp,
  zoom: zoomProp,
  readOnly: readOnlyProp,
  asSvgGroup = false,
  className,
  onSelectSticker,
  onSetActiveTool,
  onCreateSticker,
  onUpdateSticker,
  onCommitSticker,
  onDeleteSticker,
}: StickerLayerProps): React.JSX.Element {
  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.inspector ? i18nCtx.LL : getLL();

  const storeActiveTool = useUiStore((s) => s.activeTool);
  const storeSelectedStickerId = useUiStore((s) => s.selectedStickerId);
  const storeZoom = useUiStore((s) => s.zoom);
  const storeReadOnly = useUiStore((s) => s.readOnly);

  const activeTool = activeToolProp ?? storeActiveTool;
  const selectedStickerId =
    selectedStickerIdProp !== undefined
      ? selectedStickerIdProp
      : storeSelectedStickerId;
  const zoom = zoomProp ?? storeZoom;
  const readOnly = readOnlyProp ?? storeReadOnly;

  const placementRectRef = useRef<SVGRectElement | null>(null);

  const selectSticker = useCallback(
    (stickerId: string | null) => {
      if (onSelectSticker) {
        onSelectSticker(stickerId);
      } else {
        useUiStore.getState().selectSticker(stickerId);
      }
    },
    [onSelectSticker],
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

  const sortedStickers = useMemo(() => {
    return page.stickers
      .map((sticker, index) => ({ sticker, index }))
      .sort((a, b) => a.sticker.zIndex - b.sticker.zIndex || a.index - b.index)
      .map((entry) => entry.sticker);
  }, [page.stickers]);

  const isPlacing = !readOnly && activeTool === "sticker";

  const handlePlacementPointerDown = useCallback(
    (e: React.PointerEvent<SVGRectElement>) => {
      if (readOnly || activeTool !== "sticker" || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();

      const clickPt = clientToPagePoint(
        placementRectRef.current,
        e.clientX,
        e.clientY,
        {
          clientX: e.clientX,
          clientY: e.clientY,
          pageX: pageWidth / 2,
          pageY: pageHeight / 2,
        },
        zoom,
      );

      const spec = getStickerSpec(activeStickerKind);
      const width = Math.min(spec.defaultWidth, Math.max(MIN_STICKER_SIZE, pageWidth));
      const height = Math.min(
        spec.defaultHeight,
        Math.max(MIN_STICKER_SIZE, pageHeight),
      );
      const x = roundCoord(
        clamp(clickPt.x - width / 2, 0, Math.max(0, pageWidth - width)),
      );
      const y = roundCoord(
        clamp(clickPt.y - height / 2, 0, Math.max(0, pageHeight - height)),
      );
      const panel = findPanelAtPoint(clickPt, panels);
      const maxZIndex = page.stickers.reduce(
        (acc, s) => Math.max(acc, s.zIndex),
        0,
      );

      const sticker = createStickerDefaults(spec.kind, {
        panelId: panel?.panelId,
        x,
        y,
        width,
        height,
        zIndex: maxZIndex + 1,
      });

      onCreateSticker?.(sticker, { label: "Add sticker" });
      selectSticker(sticker.id);
      setActiveTool("select");
    },
    [
      activeStickerKind,
      activeTool,
      onCreateSticker,
      page.stickers,
      pageHeight,
      pageWidth,
      panels,
      readOnly,
      selectSticker,
      setActiveTool,
      zoom,
    ],
  );

  const content = (
    <g data-fumetto-layer="stickers">
      {sortedStickers.map((sticker) => (
        <StickerItem
          key={sticker.id}
          sticker={sticker}
          pageWidth={pageWidth}
          pageHeight={pageHeight}
          zoom={zoom}
          isSelected={selectedStickerId === sticker.id}
          readOnly={readOnly}
          onSelect={selectSticker}
          onUpdate={onUpdateSticker}
          onCommit={onCommitSticker}
          onDelete={onDeleteSticker}
        />
      ))}

      {isPlacing && (
        <rect
          ref={placementRectRef}
          className={styles.placementSurface}
          x={0}
          y={0}
          width={pageWidth}
          height={pageHeight}
          data-fumetto-ui-chrome="true"
          data-sticker-placement-kind={normalizeStickerKind(activeStickerKind)}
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
          ? `${styles.stickerLayerSvg} ${className}`
          : styles.stickerLayerSvg
      }
      viewBox={`0 0 ${pageWidth} ${pageHeight}`}
      width={pageWidth}
      height={pageHeight}
      aria-label={LL.inspector.stickerTab()}
    >
      {content}
    </svg>
  );
}
