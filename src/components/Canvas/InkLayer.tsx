import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";
import type { StoreApi, UseBoundStore } from "zustand";
import { hitTestPanel } from "@/geometry/frameTree";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type { ComicCommandEnvelope } from "@/store/commands";
import type {
  InkBrushMode,
  InkStroke,
  Point2D,
  ResolvedPanelGeometry,
} from "@/types/comic";
import {
  buildInkStrokeRenderSpec,
  buildInkStrokeSvgPath,
  DEFAULT_INK_BRUSH,
  DEFAULT_INK_COLOR,
  DEFAULT_INK_OPACITY,
  DEFAULT_INK_SIZE,
  getSvgPathFromStroke,
  hitTestInkStroke,
  normalizeInkBrush,
} from "@/utils/inkBrushes";
import styles from "./ComicStage.module.scss";

export { buildInkStrokeSvgPath, getSvgPathFromStroke };

export type InkAddStrokeCommandEnvelope = ComicCommandEnvelope<"ink.addStroke">;
export type InkDeleteStrokeCommandEnvelope =
  ComicCommandEnvelope<"ink.deleteStroke">;
export type InkLayerCommandEnvelope =
  | InkAddStrokeCommandEnvelope
  | InkDeleteStrokeCommandEnvelope;

const MIN_POINT_DISTANCE = 1.25;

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
  brushMode?: InkBrushMode;
  readOnly?: boolean;
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  onExecuteCommand?: (command: InkLayerCommandEnvelope) => unknown;
  onAddStroke?: (stroke: InkStroke) => void;
  onDeleteStroke?: (strokeId: string) => void;
}

interface DraftStrokeState {
  pointerId: number;
  panelId?: string;
  points: Array<[number, number, number?]>;
}

interface EraserDragState {
  pointerId: number;
  deletedIds: Set<string>;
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
  brushMode = DEFAULT_INK_BRUSH,
  readOnly = false,
  comicStore = useComicStore,
  onExecuteCommand,
  onAddStroke,
  onDeleteStroke,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draftRef = useRef<DraftStrokeState | null>(null);
  const eraserDragRef = useRef<EraserDragState | null>(null);
  const [draftPoints, setDraftPoints] = useState<
    Array<[number, number, number?]> | null
  >(null);
  const [eraserCursor, setEraserCursor] = useState<Point2D | null>(null);
  const [hoveredEraseStrokeId, setHoveredEraseStrokeId] = useState<
    string | null
  >(null);

  const isDrawingEnabled = active && !readOnly;
  const isEraserMode = brushMode === "eraser";
  const activeBrush = isEraserMode
    ? DEFAULT_INK_BRUSH
    : normalizeInkBrush(brushMode);
  const safeStrokeSize =
    Number.isFinite(strokeSize) && strokeSize > 0
      ? strokeSize
      : DEFAULT_INK_SIZE;
  const safeStrokeOpacity = Number.isFinite(strokeOpacity)
    ? Math.max(0, Math.min(1, strokeOpacity))
    : DEFAULT_INK_OPACITY;
  const eraserRadius = Math.max(10, Math.min(28, safeStrokeSize * 1.1 + 6));

  // Release capture and discard in-progress draft / eraser state if tool or mode changes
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
      const eraserDrag = eraserDragRef.current;
      if (eraserDrag) {
        if (svg) {
          try {
            if (svg.hasPointerCapture(eraserDrag.pointerId)) {
              svg.releasePointerCapture(eraserDrag.pointerId);
            }
          } catch {
            // Ignore detached / synthetic pointer release errors
          }
        }
        eraserDragRef.current = null;
      }
      setDraftPoints(null);
      setEraserCursor(null);
      setHoveredEraseStrokeId(null);
    };
  }, [isDrawingEnabled, isEraserMode]);

  const renderedStrokes = useMemo(
    () =>
      strokes
        .map((stroke) => {
          const spec = buildInkStrokeRenderSpec(stroke);
          if (!spec) return null;
          return {
            id: stroke.id,
            spec,
          };
        })
        .filter(
          (
            entry,
          ): entry is {
            id: string;
            spec: NonNullable<ReturnType<typeof buildInkStrokeRenderSpec>>;
          } => entry !== null,
        ),
    [strokes],
  );

  const draftSpec = useMemo(() => {
    if (
      !isDrawingEnabled ||
      isEraserMode ||
      !draftPoints ||
      draftPoints.length === 0
    ) {
      return null;
    }
    return buildInkStrokeRenderSpec(
      {
        id: "draft",
        points: draftPoints,
        color: strokeColor,
        size: safeStrokeSize,
        opacity: safeStrokeOpacity,
        brush: activeBrush,
      },
      { last: false },
    );
  }, [
    isDrawingEnabled,
    isEraserMode,
    draftPoints,
    strokeColor,
    safeStrokeSize,
    safeStrokeOpacity,
    activeBrush,
  ]);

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

  const findTopStrokeAtPoint = useCallback(
    (pt: Point2D, skipIds?: ReadonlySet<string>): InkStroke | null => {
      for (let i = strokes.length - 1; i >= 0; i--) {
        const stroke = strokes[i];
        if (skipIds?.has(stroke.id)) continue;
        if (hitTestInkStroke(pt, stroke, eraserRadius)) {
          return stroke;
        }
      }
      return null;
    },
    [strokes, eraserRadius],
  );

  const dispatchDeleteStroke = useCallback(
    (strokeId: string) => {
      const command: InkDeleteStrokeCommandEnvelope = {
        type: "ink.deleteStroke",
        payload: {
          pageId,
          strokeId,
        },
        meta: {
          source: "ui",
          label: "Erase ink stroke",
          commit: true,
        },
      };

      if (onExecuteCommand) {
        onExecuteCommand(command);
      } else if (onDeleteStroke) {
        onDeleteStroke(strokeId);
      } else {
        comicStore.getState().execute(command);
      }
    },
    [pageId, onExecuteCommand, onDeleteStroke, comicStore],
  );

  const eraseStrokesAtPoint = useCallback(
    (pt: Point2D, drag: EraserDragState) => {
      for (let i = strokes.length - 1; i >= 0; i--) {
        const stroke = strokes[i];
        if (drag.deletedIds.has(stroke.id)) continue;
        if (hitTestInkStroke(pt, stroke, eraserRadius)) {
          drag.deletedIds.add(stroke.id);
          dispatchDeleteStroke(stroke.id);
        }
      }
    },
    [strokes, eraserRadius, dispatchDeleteStroke],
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

      if (isEraserMode) {
        const drag: EraserDragState = {
          pointerId: e.pointerId,
          deletedIds: new Set<string>(),
        };
        eraserDragRef.current = drag;
        setEraserCursor(pt);
        eraseStrokesAtPoint(pt, drag);
        setHoveredEraseStrokeId(null);
        return;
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
    [
      isDrawingEnabled,
      isEraserMode,
      clientToPage,
      panels,
      eraseStrokesAtPoint,
    ],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (isEraserMode) {
        const pt = clientToPage(e.clientX, e.clientY);
        setEraserCursor(pt);
        if (!pt) {
          setHoveredEraseStrokeId(null);
          return;
        }
        const drag = eraserDragRef.current;
        if (drag && drag.pointerId === e.pointerId) {
          e.stopPropagation();
          eraseStrokesAtPoint(pt, drag);
          setHoveredEraseStrokeId(null);
        } else {
          const hit = findTopStrokeAtPoint(pt);
          setHoveredEraseStrokeId(hit?.id ?? null);
        }
        return;
      }

      if (!draftRef.current || draftRef.current.pointerId !== e.pointerId) {
        return;
      }
      e.stopPropagation();
      appendPointerSamples(e);
    },
    [
      isEraserMode,
      clientToPage,
      eraseStrokesAtPoint,
      findTopStrokeAtPoint,
      appendPointerSamples,
    ],
  );

  const handlePointerLeave = useCallback(() => {
    if (isEraserMode && !eraserDragRef.current) {
      setEraserCursor(null);
      setHoveredEraseStrokeId(null);
    }
  }, [isEraserMode]);

  const commitDraftStroke = useCallback(
    (e: React.PointerEvent<SVGSVGElement>, cancelled: boolean) => {
      if (eraserDragRef.current && eraserDragRef.current.pointerId === e.pointerId) {
        e.stopPropagation();
        eraserDragRef.current = null;
        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore detached / synthetic pointer release errors
        }
        return;
      }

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
        brush: activeBrush,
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
      activeBrush,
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
      data-eraser={isDrawingEnabled && isEraserMode ? "true" : undefined}
      data-brush-mode={brushMode}
      data-fumetto-overlay="ink"
      viewBox={`0 0 ${pageWidth} ${pageHeight}`}
      width={pageWidth}
      height={pageHeight}
      onPointerDown={isDrawingEnabled ? handlePointerDown : undefined}
      onPointerMove={isDrawingEnabled ? handlePointerMove : undefined}
      onPointerLeave={isDrawingEnabled ? handlePointerLeave : undefined}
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

      {renderedStrokes.map(({ id, spec }) => {
        const isEraseHover = isEraserMode && hoveredEraseStrokeId === id;
        return (
          <path
            key={id}
            d={spec.d}
            data-ink-id={id}
            data-ink-brush={spec.brush}
            fill={isEraseHover ? "#dc2626" : spec.fill}
            fillOpacity={isEraseHover ? Math.min(0.55, spec.fillOpacity) : spec.fillOpacity}
            stroke={
              isEraseHover
                ? "#dc2626"
                : spec.crayonEdge?.stroke
            }
            strokeWidth={
              isEraseHover
                ? 2.2
                : spec.crayonEdge?.strokeWidth
            }
            strokeOpacity={
              isEraseHover
                ? 0.9
                : spec.crayonEdge?.strokeOpacity
            }
            strokeDasharray={
              isEraseHover
                ? "4 3"
                : spec.crayonEdge
                  ? `${spec.crayonEdge.dashArray[0]} ${spec.crayonEdge.dashArray[1]}`
                  : undefined
            }
            strokeLinecap={spec.crayonEdge || isEraseHover ? "round" : undefined}
            strokeLinejoin={spec.crayonEdge || isEraseHover ? "round" : undefined}
            style={
              spec.mixBlendMode === "multiply" && !isEraseHover
                ? { mixBlendMode: "multiply" }
                : undefined
            }
            className={
              isEraseHover
                ? `${styles.inkStrokePath} ${styles.inkStrokeEraseHover}`
                : styles.inkStrokePath
            }
          />
        );
      })}

      {isDrawingEnabled && draftSpec ? (
        <path
          d={draftSpec.d}
          data-ink-brush={draftSpec.brush}
          fill={draftSpec.fill}
          fillOpacity={draftSpec.fillOpacity}
          stroke={draftSpec.crayonEdge?.stroke}
          strokeWidth={draftSpec.crayonEdge?.strokeWidth}
          strokeOpacity={draftSpec.crayonEdge?.strokeOpacity}
          strokeDasharray={
            draftSpec.crayonEdge
              ? `${draftSpec.crayonEdge.dashArray[0]} ${draftSpec.crayonEdge.dashArray[1]}`
              : undefined
          }
          strokeLinecap={draftSpec.crayonEdge ? "round" : undefined}
          strokeLinejoin={draftSpec.crayonEdge ? "round" : undefined}
          style={
            draftSpec.mixBlendMode === "multiply"
              ? { mixBlendMode: "multiply" }
              : undefined
          }
          className={styles.inkStrokePath}
        />
      ) : null}

      {isDrawingEnabled && isEraserMode && eraserCursor ? (
        <g className={styles.inkEraserCursor} data-fumetto-ui-chrome="true">
          <circle
            cx={eraserCursor.x}
            cy={eraserCursor.y}
            r={eraserRadius}
            fill="rgba(220, 38, 38, 0.08)"
            stroke="#dc2626"
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />
        </g>
      ) : null}
    </svg>
  );
};
