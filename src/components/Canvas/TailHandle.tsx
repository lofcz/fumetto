import type React from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  clampTailTipPoint,
  computeBubbleRimAnchor,
  computeTailGeometry,
  resolveBentTailStyle,
} from "@/geometry/tails";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import type { BubbleTail, ComicBubble, Point2D } from "@/types/comic";
import styles from "./BubbleLayer.module.scss";

export interface TailMutationMeta {
  coalesceKey?: string;
  label?: string;
}

export interface TailHandleProps {
  bubble: ComicBubble;
  pageWidth: number;
  pageHeight: number;
  zoom?: number;
  readOnly?: boolean;
  snapToGuides?: boolean;
  onUpdateTail: (
    bubbleId: string,
    tail: BubbleTail,
    meta?: TailMutationMeta,
  ) => void;
  onCommitTail?: (
    bubbleId: string,
    tail: BubbleTail,
    meta?: TailMutationMeta,
  ) => void;
}

const MIN_BEND = -120;
const MAX_BEND = 120;
const BEND_HANDLE_FACTOR = 0.48;
const BEND_ZERO_SNAP = 4;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function clientToLocalSvgPoint(
  el: SVGGElement | null,
  clientX: number,
  clientY: number,
  fallbackOrigin: { clientX: number; clientY: number; svgX: number; svgY: number },
  zoom: number,
): Point2D {
  if (el) {
    const ctm = el.getScreenCTM();
    if (ctm) {
      try {
        const inv = ctm.inverse();
        return {
          x: clientX * inv.a + clientY * inv.c + inv.e,
          y: clientX * inv.b + clientY * inv.d + inv.f,
        };
      } catch {
        // Non-invertible CTM; fall through to zoom-delta fallback.
      }
    }
  }
  const safeZoom = Math.max(0.1, zoom);
  return {
    x: fallbackOrigin.svgX + (clientX - fallbackOrigin.clientX) / safeZoom,
    y: fallbackOrigin.svgY + (clientY - fallbackOrigin.clientY) / safeZoom,
  };
}

interface TipDragState {
  kind: "tip";
  pointerId: number;
  coalesceKey: string;
  startClientX: number;
  startClientY: number;
  startTipX: number;
  startTipY: number;
  hasMoved: boolean;
  latestTail: BubbleTail;
}

interface BendDragState {
  kind: "bend";
  pointerId: number;
  coalesceKey: string;
  startClientX: number;
  startClientY: number;
  startHandleX: number;
  startHandleY: number;
  mid: Point2D;
  perpX: number;
  perpY: number;
  baseTail: BubbleTail;
  hasMoved: boolean;
  latestTail: BubbleTail;
}

type ActiveDragState = TipDragState | BendDragState;

export function TailHandle({
  bubble,
  pageWidth,
  pageHeight,
  zoom = 1,
  readOnly = false,
  snapToGuides = true,
  onUpdateTail,
  onCommitTail,
}: TailHandleProps): React.JSX.Element | null {
  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.a11y ? i18nCtx.LL : getLL();

  const groupRef = useRef<SVGGElement | null>(null);
  const dragRef = useRef<ActiveDragState | null>(null);
  const dragSeqRef = useRef(0);
  const [draggingKind, setDraggingKind] = useState<"tip" | "bend" | null>(null);

  const tail = bubble.tail;
  const isVisible = Boolean(!readOnly && !bubble.locked && tail && tail.enabled);

  const metrics = useMemo(() => {
    if (!tail || !tail.enabled) return null;
    const geo = computeTailGeometry(bubble, tail);
    if (!geo) return null;

    const anchor = computeBubbleRimAnchor(
      bubble,
      tail.tipX,
      tail.tipY,
      tail.baseWidth,
    );
    const tip = geo.tip;
    const mid: Point2D = {
      x: (anchor.baseCenter.x + tip.x) / 2,
      y: (anchor.baseCenter.y + tip.y) / 2,
    };
    const dx = tip.x - anchor.baseCenter.x;
    const dy = tip.y - anchor.baseCenter.y;
    const len = Math.hypot(dx, dy);
    const dirX = len > 1e-3 ? dx / len : Math.cos(anchor.angleRad);
    const dirY = len > 1e-3 ? dy / len : Math.sin(anchor.angleRad);
    const perpX = -dirY;
    const perpY = dirX;

    const effectiveBend =
      geo.style === "straight" ? 0 : clamp(tail.bend ?? 0, MIN_BEND, MAX_BEND);
    const bendHandle: Point2D = {
      x: roundCoord(mid.x + perpX * effectiveBend * BEND_HANDLE_FACTOR),
      y: roundCoord(mid.y + perpY * effectiveBend * BEND_HANDLE_FACTOR),
    };

    return {
      anchor,
      geo,
      tip,
      mid,
      perpX,
      perpY,
      bendHandle,
    };
  }, [bubble, tail]);

  const computeClampedTip = useCallback(
    (rawX: number, rawY: number, shiftKey: boolean): Point2D =>
      clampTailTipPoint({
        bubble,
        rawX,
        rawY,
        pageWidth,
        pageHeight,
        shiftKey,
        snapToGuides,
        zoom,
      }),
    [bubble, pageHeight, pageWidth, snapToGuides, zoom],
  );

  const handleTipPointerDown = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      if (!tail || !metrics || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);

      dragSeqRef.current += 1;
      const coalesceKey = `bubble-tail-tip:${bubble.id}:${dragSeqRef.current}`;
      dragRef.current = {
        kind: "tip",
        pointerId: e.pointerId,
        coalesceKey,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startTipX: metrics.tip.x,
        startTipY: metrics.tip.y,
        hasMoved: false,
        latestTail: tail,
      };
      setDraggingKind("tip");
    },
    [bubble.id, metrics, tail],
  );

  const handleBendPointerDown = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      if (!tail || !metrics || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);

      dragSeqRef.current += 1;
      const coalesceKey = `bubble-tail-bend:${bubble.id}:${dragSeqRef.current}`;
      dragRef.current = {
        kind: "bend",
        pointerId: e.pointerId,
        coalesceKey,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startHandleX: metrics.bendHandle.x,
        startHandleY: metrics.bendHandle.y,
        mid: metrics.mid,
        perpX: metrics.perpX,
        perpY: metrics.perpY,
        baseTail: tail,
        hasMoved: false,
        latestTail: tail,
      };
      setDraggingKind("bend");
    },
    [bubble.id, metrics, tail],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();

      if (drag.kind === "tip") {
        const pt = clientToLocalSvgPoint(
          groupRef.current,
          e.clientX,
          e.clientY,
          {
            clientX: drag.startClientX,
            clientY: drag.startClientY,
            svgX: drag.startTipX,
            svgY: drag.startTipY,
          },
          zoom,
        );
        const clamped = computeClampedTip(pt.x, pt.y, e.shiftKey);
        if (
          !drag.hasMoved &&
          clamped.x === drag.latestTail.tipX &&
          clamped.y === drag.latestTail.tipY
        ) {
          return;
        }
        drag.hasMoved = true;
        const nextTail: BubbleTail = {
          ...drag.latestTail,
          enabled: true,
          tipX: clamped.x,
          tipY: clamped.y,
        };
        drag.latestTail = nextTail;
        onUpdateTail(bubble.id, nextTail, {
          coalesceKey: drag.coalesceKey,
          label: "Move bubble tail",
        });
        return;
      }

      const pt = clientToLocalSvgPoint(
        groupRef.current,
        e.clientX,
        e.clientY,
        {
          clientX: drag.startClientX,
          clientY: drag.startClientY,
          svgX: drag.startHandleX,
          svgY: drag.startHandleY,
        },
        zoom,
      );
      const projected =
        (pt.x - drag.mid.x) * drag.perpX + (pt.y - drag.mid.y) * drag.perpY;
      let nextBend = clamp(projected / BEND_HANDLE_FACTOR, MIN_BEND, MAX_BEND);

      if (e.shiftKey || (snapToGuides && Math.abs(nextBend) < BEND_ZERO_SNAP)) {
        nextBend = 0;
      } else {
        nextBend = roundCoord(nextBend);
      }

      const nextStyle = resolveBentTailStyle(
        bubble.variant,
        drag.baseTail.style,
        nextBend,
      );

      if (
        !drag.hasMoved &&
        nextBend === (drag.latestTail.bend ?? 0) &&
        nextStyle === drag.latestTail.style
      ) {
        return;
      }
      drag.hasMoved = true;

      const nextTail: BubbleTail = {
        ...drag.baseTail,
        enabled: true,
        bend: nextBend,
        style: nextStyle,
      };
      drag.latestTail = nextTail;
      onUpdateTail(bubble.id, nextTail, {
        coalesceKey: drag.coalesceKey,
        label: "Curve bubble tail",
      });
    },
    [bubble.id, bubble.variant, computeClampedTip, onUpdateTail, snapToGuides, zoom],
  );

  const finishDrag = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore if capture was already released.
      }

      dragRef.current = null;
      setDraggingKind(null);
      if (drag.hasMoved) {
        onCommitTail?.(bubble.id, drag.latestTail, {
          coalesceKey: drag.coalesceKey,
          label: drag.kind === "tip" ? "Move bubble tail" : "Curve bubble tail",
        });
      }
    },
    [bubble.id, onCommitTail],
  );

  const handleBendDoubleClick = useCallback(
    (e: React.MouseEvent<SVGGElement>) => {
      if (!tail) return;
      e.stopPropagation();
      e.preventDefault();
      const nextTail: BubbleTail = {
        ...tail,
        enabled: true,
        bend: 0,
      };
      onUpdateTail(bubble.id, nextTail, { label: "Straighten bubble tail" });
      onCommitTail?.(bubble.id, nextTail, { label: "Straighten bubble tail" });
    },
    [bubble.id, onCommitTail, onUpdateTail, tail],
  );

  const handleTipKeyDown = useCallback(
    (e: React.KeyboardEvent<SVGGElement>) => {
      if (!tail) return;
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
      const clamped = computeClampedTip(tail.tipX + dx, tail.tipY + dy, false);
      const nextTail: BubbleTail = {
        ...tail,
        enabled: true,
        tipX: clamped.x,
        tipY: clamped.y,
      };
      onUpdateTail(bubble.id, nextTail, {
        coalesceKey: `bubble-tail-tip-kbd:${bubble.id}`,
        label: "Move bubble tail",
      });
    },
    [bubble.id, computeClampedTip, onUpdateTail, tail],
  );

  const handleBendKeyDown = useCallback(
    (e: React.KeyboardEvent<SVGGElement>) => {
      if (!tail) return;
      const step = e.shiftKey ? 12 : 4;
      let delta = 0;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") delta = -step;
      else if (e.key === "ArrowRight" || e.key === "ArrowUp") delta = step;
      else if (e.key === "0") {
        e.preventDefault();
        e.stopPropagation();
        const resetTail: BubbleTail = { ...tail, bend: 0 };
        onUpdateTail(bubble.id, resetTail, {
          coalesceKey: `bubble-tail-bend-kbd:${bubble.id}`,
          label: "Straighten bubble tail",
        });
        return;
      } else {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      const nextBend = clamp((tail.bend ?? 0) + delta, MIN_BEND, MAX_BEND);
      const nextStyle = resolveBentTailStyle(
        bubble.variant,
        tail.style,
        nextBend,
      );
      const nextTail: BubbleTail = {
        ...tail,
        enabled: true,
        bend: roundCoord(nextBend),
        style: nextStyle,
      };
      onUpdateTail(bubble.id, nextTail, {
        coalesceKey: `bubble-tail-bend-kbd:${bubble.id}`,
        label: "Curve bubble tail",
      });
    },
    [bubble.id, bubble.variant, onUpdateTail, tail],
  );

  if (!isVisible || !metrics || !tail) {
    return null;
  }

  const invScale = 1 / Math.max(0.25, zoom);
  const tipRadius = 6 * invScale;
  const bendHalfSize = 4.75 * invScale;
  const hitRadius = 13 * invScale;
  const guideStrokeWidth = 1.25;

  return (
    <g
      ref={groupRef}
      className={styles.tailHandleGroup}
      data-fumetto-ui-chrome="true"
      data-bubble-tail-handles={bubble.id}
    >
      {/* Dashed amber guide connecting bubble rim -> bend control -> tip */}
      <polyline
        className={styles.tailGuideLine}
        points={`${metrics.anchor.baseCenter.x},${metrics.anchor.baseCenter.y} ${metrics.bendHandle.x},${metrics.bendHandle.y} ${metrics.tip.x},${metrics.tip.y}`}
        strokeWidth={guideStrokeWidth}
      />

      {/* Curve bend midpoint diamond handle (ink + amber) */}
      <g
        role="slider"
        tabIndex={0}
        aria-label={LL.a11y.tailBendHandle()}
        aria-valuemin={MIN_BEND}
        aria-valuemax={MAX_BEND}
        aria-valuenow={Math.round(tail.bend ?? 0)}
        className={`${styles.tailHandleInteractive} ${
          draggingKind === "bend" ? styles.tailHandleDragging : ""
        }`}
        data-tail-handle="bend"
        onPointerDown={handleBendPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onDoubleClick={handleBendDoubleClick}
        onKeyDown={handleBendKeyDown}
      >
        <circle
          className={styles.tailHitTarget}
          cx={metrics.bendHandle.x}
          cy={metrics.bendHandle.y}
          r={hitRadius}
        />
        <rect
          className={styles.tailBendVisual}
          x={metrics.bendHandle.x - bendHalfSize}
          y={metrics.bendHandle.y - bendHalfSize}
          width={bendHalfSize * 2}
          height={bendHalfSize * 2}
          rx={1.5 * invScale}
          strokeWidth={1.75}
          transform={`rotate(45 ${metrics.bendHandle.x} ${metrics.bendHandle.y})`}
        />
      </g>

      {/* Tail tip circular handle (amber accent) */}
      <g
        role="slider"
        tabIndex={0}
        aria-label={LL.a11y.tailTipHandle()}
        aria-valuetext={`${Math.round(metrics.tip.x)}, ${Math.round(metrics.tip.y)}`}
        className={`${styles.tailHandleInteractive} ${
          draggingKind === "tip" ? styles.tailHandleDragging : ""
        }`}
        data-tail-handle="tip"
        onPointerDown={handleTipPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={handleTipKeyDown}
      >
        <circle
          className={styles.tailHitTarget}
          cx={metrics.tip.x}
          cy={metrics.tip.y}
          r={hitRadius}
        />
        <circle
          className={styles.tailTipVisual}
          cx={metrics.tip.x}
          cy={metrics.tip.y}
          r={tipRadius}
          strokeWidth={2}
        />
      </g>
    </g>
  );
}
