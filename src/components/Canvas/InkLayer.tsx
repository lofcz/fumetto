import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";
import { getStroke, type StrokeOptions } from "perfect-freehand";
import type { StoreApi, UseBoundStore } from "zustand";
import { hitTestPanel } from "@/geometry/frameTree";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type { ComicCommandEnvelope } from "@/store/commands";
import type {
  InkStroke,
  Point2D,
  ResolvedPanelGeometry,
} from "@/types/comic";
import styles from "./ComicStage.module.scss";

export type InkAddStrokeCommandEnvelope = ComicCommandEnvelope<"ink.addStroke">;

const DEFAULT_INK_COLOR = "#18181b";
const DEFAULT_INK_SIZE = 5;
const DEFAULT_INK_OPACITY = 1;
const MIN_POINT_DISTANCE = 1.25;

/**
 * Converts a `perfect-freehand` outline polygon into a smooth closed quadratic SVG path.
 */
export function getSvgPathFromStroke(stroke: number[][]): string {
  const valid = stroke.filter(
    (pt) =>
      Array.isArray(pt) &&
      pt.length >= 2 &&
      Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1]),
  );
  if (valid.length === 0) return "";
  if (valid.length === 1) {
    const [x, y] = valid[0];
    return `M ${x.toFixed(2)} ${y.toFixed(2)} Z`;
  }

  const parts: string[] = [];
  const [firstX, firstY] = valid[0];
  const [secondX, secondY] = valid[1];
  parts.push(
    `M ${firstX.toFixed(2)} ${firstY.toFixed(2)}`,
    `Q ${firstX.toFixed(2)} ${firstY.toFixed(2)} ${((firstX + secondX) / 2).toFixed(2)} ${((firstY + secondY) / 2).toFixed(2)}`,
  );

  for (let i = 1; i < valid.length; i++) {
    const [x0, y0] = valid[i];
    const [x1, y1] = valid[(i + 1) % valid.length];
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    parts.push(`Q ${x0.toFixed(2)} ${y0.toFixed(2)} ${mx.toFixed(2)} ${my.toFixed(2)}`);
  }

  parts.push("Z");
  return parts.join(" ");
}

/**
 * Builds a variable-width organic ink polygon SVG path for an `InkStroke`.
 */
export function buildInkStrokeSvgPath(
  points: ReadonlyArray<[number, number, number?]>,
  size: number,
  options?: Partial<StrokeOptions>,
): string {
  if (points.length === 0) return "";

  const safeSize =
    Number.isFinite(size) && size > 0 ? size : DEFAULT_INK_SIZE;

  const normalizedPoints: Array<[number, number, number]> = [];
  for (let i = 0; i < points.length; i++) {
    const [x, y, pressure] = points[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const safePressure =
      typeof pressure === "number" && Number.isFinite(pressure) && pressure > 0
        ? pressure
        : 0.5;
    normalizedPoints.push([x, y, safePressure]);
  }
  if (normalizedPoints.length === 0) return "";

  const hasVaryingPressure = normalizedPoints.some(
    (p) => Math.abs(p[2] - 0.5) > 0.02,
  );

  const outline = getStroke(normalizedPoints, {
    size: Math.max(1, safeSize),
    thinning: 0.58,
    smoothing: 0.52,
    streamline: 0.46,
    easing: (t) => t,
    start: { taper: Math.min(safeSize * 1.4, 14), cap: true },
    end: { taper: Math.min(safeSize * 1.6, 16), cap: true },
    simulatePressure: !hasVaryingPressure,
    last: true,
    ...options,
  });

  return getSvgPathFromStroke(outline);
}

export interface InkLayerProps {
  active: boolean;
  pageId: string;
  pageWidth: number;
  pageHeight: number;
  strokes: readonly InkStroke[];
  panels: readonly ResolvedPanelGeometry[];
  strokeColor?: string;
  strokeSize?: number;
  strokeOpacity?: number;
  readOnly?: boolean;
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  onExecuteCommand?: (command: InkAddStrokeCommandEnvelope) => unknown;
  onAddStroke?: (stroke: InkStroke) => void;
}

interface DraftStrokeState {
  pointerId: number;
  panelId?: string;
  points: Array<[number, number, number?]>;
}

export const InkLayer: React.FC<InkLayerProps> = ({
  active,
  pageId,
  pageWidth,
  pageHeight,
  strokes,
  panels,
  strokeColor = DEFAULT_INK_COLOR,
  strokeSize = DEFAULT_INK_SIZE,
  strokeOpacity = DEFAULT_INK_OPACITY,
  readOnly = false,
  comicStore = useComicStore,
  onExecuteCommand,
  onAddStroke,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draftRef = useRef<DraftStrokeState | null>(null);
  const [draftPoints, setDraftPoints] = useState<
    Array<[number, number, number?]> | null
  >(null);

  const isDrawingEnabled = active && !readOnly;
  const safeStrokeSize =
    Number.isFinite(strokeSize) && strokeSize > 0
      ? strokeSize
      : DEFAULT_INK_SIZE;
  const safeStrokeOpacity = Number.isFinite(strokeOpacity)
    ? Math.max(0, Math.min(1, strokeOpacity))
    : DEFAULT_INK_OPACITY;

  // Release capture and discard in-progress draft stroke if tool deactivates or switches to readOnly mid-stroke
  useEffect(() => {
    if (!isDrawingEnabled) return;
    const svg = svgRef.current;
    return () => {
      const draft = draftRef.current;
      if (draft) {
        if (svg) {
          try {
            if (svg.hasPointerCapture(draft.pointerId)) {
              svg.releasePointerCapture(draft.pointerId);
            }
          } catch {
            // Ignore detached / synthetic pointer release errors
          }
        }
        draftRef.current = null;
      }
      setDraftPoints(null);
    };
  }, [isDrawingEnabled]);

  const renderedStrokes = useMemo(
    () =>
      strokes.map((stroke) => ({
        id: stroke.id,
        color: stroke.color || DEFAULT_INK_COLOR,
        opacity: stroke.opacity ?? DEFAULT_INK_OPACITY,
        d: buildInkStrokeSvgPath(stroke.points, stroke.size || DEFAULT_INK_SIZE),
      })),
    [strokes],
  );

  const draftPath = useMemo(() => {
    if (!isDrawingEnabled || !draftPoints || draftPoints.length === 0) return "";
    return buildInkStrokeSvgPath(draftPoints, safeStrokeSize, { last: false });
  }, [isDrawingEnabled, draftPoints, safeStrokeSize]);

  const clientToPage = useCallback(
    (clientX: number, clientY: number): Point2D | null => {
      const svg = svgRef.current;
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return {
        x: Math.round(((clientX - rect.left) / rect.width) * pageWidth * 100) / 100,
        y: Math.round(((clientY - rect.top) / rect.height) * pageHeight * 100) / 100,
      };
    },
    [pageWidth, pageHeight],
  );

  const appendPointerSamples = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const draft = draftRef.current;
      if (!draft || draft.pointerId !== e.pointerId) return;

      const nativeEvent = e.nativeEvent as PointerEvent & {
        getCoalescedEvents?: () => PointerEvent[];
      };
      const samples =
        typeof nativeEvent.getCoalescedEvents === "function"
          ? nativeEvent.getCoalescedEvents()
          : [nativeEvent];
      const eventList = samples.length > 0 ? samples : [nativeEvent];

      let appended = false;
      for (const sample of eventList) {
        const pt = clientToPage(sample.clientX, sample.clientY);
        if (!pt) continue;
        const last = draft.points[draft.points.length - 1];
        if (
          last &&
          Math.hypot(pt.x - last[0], pt.y - last[1]) < MIN_POINT_DISTANCE
        ) {
          continue;
        }
        const pressure =
          sample.pointerType === "pen" && sample.pressure > 0
            ? Math.round(sample.pressure * 1000) / 1000
            : 0.5;
        draft.points.push([pt.x, pt.y, pressure]);
        appended = true;
      }

      if (appended) {
        setDraftPoints([...draft.points]);
      }
    },
    [clientToPage],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!isDrawingEnabled || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();

      const pt = clientToPage(e.clientX, e.clientY);
      if (!pt) return;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic/detached pointer capture errors
      }
      const panel = hitTestPanel(pt, panels);
      const pressure =
        e.pointerType === "pen" && e.pressure > 0
          ? Math.round(e.pressure * 1000) / 1000
          : 0.5;

      const initialPoints: Array<[number, number, number?]> = [
        [pt.x, pt.y, pressure],
      ];
      draftRef.current = {
        pointerId: e.pointerId,
        panelId: panel?.panelId,
        points: initialPoints,
      };
      setDraftPoints([...initialPoints]);
    },
    [isDrawingEnabled, clientToPage, panels],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!draftRef.current || draftRef.current.pointerId !== e.pointerId) {
        return;
      }
      e.stopPropagation();
      appendPointerSamples(e);
    },
    [appendPointerSamples],
  );

  const commitDraftStroke = useCallback(
    (e: React.PointerEvent<SVGSVGElement>, cancelled: boolean) => {
      const draft = draftRef.current;
      if (!draft || draft.pointerId !== e.pointerId) return;

      e.stopPropagation();
      if (!cancelled) {
        appendPointerSamples(e);
      }

      const finalPoints = draft.points.slice();
      const panelId = draft.panelId;
      draftRef.current = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore detached / synthetic pointer release errors
      }
      setDraftPoints(null);

      if (cancelled || finalPoints.length === 0) {
        return;
      }

      const stroke: InkStroke = {
        id: `ink-${nanoid(8)}`,
        ...(panelId ? { panelId } : {}),
        points: finalPoints,
        color: strokeColor,
        size: safeStrokeSize,
        opacity: safeStrokeOpacity,
      };

      const command: InkAddStrokeCommandEnvelope = {
        type: "ink.addStroke",
        payload: {
          pageId,
          stroke,
        },
        meta: {
          source: "ui",
          label: "Draw ink stroke",
          commit: true,
        },
      };

      if (onExecuteCommand) {
        onExecuteCommand(command);
      } else if (onAddStroke) {
        onAddStroke(stroke);
      } else {
        comicStore.getState().execute(command);
      }
    },
    [
      appendPointerSamples,
      strokeColor,
      safeStrokeSize,
      safeStrokeOpacity,
      onExecuteCommand,
      onAddStroke,
      comicStore,
      pageId,
    ],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      commitDraftStroke(e, false);
    },
    [commitDraftStroke],
  );

  const handlePointerCancel = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      commitDraftStroke(e, true);
    },
    [commitDraftStroke],
  );

  return (
    <svg
      ref={svgRef}
      className={styles.inkLayer}
      data-active={isDrawingEnabled ? "true" : undefined}
      data-fumetto-overlay="ink"
      viewBox={`0 0 ${pageWidth} ${pageHeight}`}
      width={pageWidth}
      height={pageHeight}
      onPointerDown={isDrawingEnabled ? handlePointerDown : undefined}
      onPointerMove={isDrawingEnabled ? handlePointerMove : undefined}
      onPointerUp={isDrawingEnabled ? handlePointerUp : undefined}
      onPointerCancel={isDrawingEnabled ? handlePointerCancel : undefined}
      onLostPointerCapture={isDrawingEnabled ? handlePointerCancel : undefined}
      aria-label="Ink drawing layer"
    >
      {isDrawingEnabled ? (
        <rect
          x={0}
          y={0}
          width={pageWidth}
          height={pageHeight}
          fill="transparent"
        />
      ) : null}

      {renderedStrokes.map((stroke) =>
        stroke.d ? (
          <path
            key={stroke.id}
            d={stroke.d}
            fill={stroke.color}
            fillOpacity={stroke.opacity}
            className={styles.inkStrokePath}
          />
        ) : null,
      )}

      {isDrawingEnabled && draftPath ? (
        <path
          d={draftPath}
          fill={strokeColor}
          fillOpacity={safeStrokeOpacity}
          className={styles.inkStrokePath}
        />
      ) : null}
    </svg>
  );
};
