import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StoreApi, UseBoundStore } from "zustand";
import {
  clampSplitRatio,
  clampSplitSlant,
  hitTestPanel,
} from "@/geometry/frameTree";
import { splitPolygonWithGutter } from "@/geometry/gutters";
import { polygonArea, polygonToPointsAttr } from "@/geometry/polygon";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type { ComicCommandEnvelope } from "@/store/commands";
import type { Point2D, ResolvedPanelGeometry } from "@/types/comic";
import { isFumettoOwnedEvent } from "@/utils/portal";
import styles from "./ComicStage.module.scss";

export type PanelsSplitCommandEnvelope = ComicCommandEnvelope<"panels.split">;

export interface KnifeCutPreview {
  panelId: string;
  polygon: Point2D[];
  direction: "horizontal" | "vertical";
  ratio: number;
  slant: number;
  start: Point2D;
  end: Point2D;
  midpoint: Point2D;
}

function clipLineToPolygon(
  poly: readonly Point2D[],
  a: Point2D,
  b: Point2D,
): { start: Point2D; end: Point2D; midpoint: Point2D } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (poly.length < 3 || lenSq <= 1e-12) {
    return {
      start: a,
      end: b,
      midpoint: { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 },
    };
  }
  const len = Math.sqrt(lenSq);
  const ts: number[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const v0 = poly[i];
    const v1 = poly[(i + 1) % n];
    const distV0 = Math.abs(dx * (v0.y - a.y) - dy * (v0.x - a.x)) / len;
    if (distV0 <= 1e-5) {
      ts.push(((v0.x - a.x) * dx + (v0.y - a.y) * dy) / lenSq);
    }
    const ex = v1.x - v0.x;
    const ey = v1.y - v0.y;
    const denom = dx * ey - dy * ex;
    if (Math.abs(denom) <= 1e-9) continue;
    const rx = v0.x - a.x;
    const ry = v0.y - a.y;
    const s = (rx * dy - ry * dx) / denom;
    if (s >= -1e-6 && s <= 1 + 1e-6) {
      const t = (rx * ey - ry * ex) / denom;
      if (Number.isFinite(t)) ts.push(t);
    }
  }
  if (ts.length < 2) {
    return {
      start: a,
      end: b,
      midpoint: { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 },
    };
  }
  let tMin = Infinity;
  let tMax = -Infinity;
  for (let i = 0; i < ts.length; i++) {
    if (ts[i] < tMin) tMin = ts[i];
    if (ts[i] > tMax) tMax = ts[i];
  }
  if (tMax - tMin <= 1e-6) {
    return {
      start: a,
      end: b,
      midpoint: { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 },
    };
  }
  const start = { x: a.x + tMin * dx, y: a.y + tMin * dy };
  const end = { x: a.x + tMax * dx, y: a.y + tMax * dy };
  return {
    start,
    end,
    midpoint: { x: (start.x + end.x) * 0.5, y: (start.y + end.y) * 0.5 },
  };
}

export function computeKnifeCutPreview(
  point: Point2D,
  panels: readonly ResolvedPanelGeometry[],
  gutter: number,
  modifiers: { shift: boolean; alt: boolean },
  unbledPanels?: readonly ResolvedPanelGeometry[],
): KnifeCutPreview | null {
  const hovered = hitTestPanel(point, panels);
  if (!hovered) return null;

  // Resolve split coordinates in the un-bled leaf polygon space when available so
  // the preview line matches the exact cut position resolveFrameTree produces.
  const splitTarget =
    unbledPanels?.find((p) => p.panelId === hovered.panelId) ?? hovered;

  const { bounds, polygon } = splitTarget;
  const { panelId } = hovered;
  if (bounds.width < 12 || bounds.height < 12 || polygonArea(polygon) < 1) {
    return null;
  }

  // Natural cut splits along the longer axis (vertical on wide panels,
  // horizontal on tall panels); Shift always toggles horizontal <-> vertical.
  const naturalDirection: "horizontal" | "vertical" =
    bounds.width >= bounds.height ? "vertical" : "horizontal";
  const direction: "horizontal" | "vertical" = modifiers.shift
    ? naturalDirection === "vertical"
      ? "horizontal"
      : "vertical"
    : naturalDirection;

  const rawRatio =
    direction === "horizontal"
      ? (point.y - bounds.y) / bounds.height
      : (point.x - bounds.x) / bounds.width;
  const ratio = Math.round(clampSplitRatio(rawRatio) * 1000) / 1000;

  let slant = 0;
  if (modifiers.alt) {
    const orthogonalOffset =
      direction === "horizontal"
        ? (point.x - (bounds.x + bounds.width * 0.5)) / (bounds.width * 0.5)
        : (point.y - (bounds.y + bounds.height * 0.5)) / (bounds.height * 0.5);
    const rawSlant =
      Math.abs(orthogonalOffset) < 0.12
        ? orthogonalOffset >= 0
          ? 0.14
          : -0.14
        : orthogonalOffset * 0.25;
    slant = Math.round(clampSplitSlant(rawSlant) * 1000) / 1000;
  }

  const split = splitPolygonWithGutter(polygon, direction, ratio, slant, gutter);
  if (
    split.first.length < 3 ||
    split.second.length < 3 ||
    polygonArea(split.first) < 1e-2 ||
    polygonArea(split.second) < 1e-2
  ) {
    return null;
  }

  const visualLine =
    splitTarget === hovered
      ? split.centerline
      : clipLineToPolygon(
          hovered.polygon,
          split.centerline.start,
          split.centerline.end,
        );

  return {
    panelId,
    polygon: hovered.polygon,
    direction,
    ratio: split.effectiveRatio,
    slant: split.effectiveSlant,
    start: visualLine.start,
    end: visualLine.end,
    midpoint: visualLine.midpoint,
  };
}

export interface KnifeOverlayProps {
  active: boolean;
  pageId: string;
  pageWidth: number;
  pageHeight: number;
  gutter: number;
  panels: readonly ResolvedPanelGeometry[];
  /** Optional un-bled leaf geometries matching resolveFrameTree's pre-bleed split space. */
  unbledPanels?: readonly ResolvedPanelGeometry[];
  zoom?: number;
  readOnly?: boolean;
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  onExecuteCommand?: (command: PanelsSplitCommandEnvelope) => unknown;
  onSplitPanel?: (params: {
    pageId: string;
    panelId: string;
    direction: "horizontal" | "vertical";
    ratio: number;
    slant?: number;
  }) => void;
}

export const KnifeOverlay: React.FC<KnifeOverlayProps> = ({
  active,
  pageId,
  pageWidth,
  pageHeight,
  gutter,
  panels,
  unbledPanels,
  zoom = 1,
  readOnly = false,
  comicStore = useComicStore,
  onExecuteCommand,
  onSplitPanel,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [pointerPage, setPointerPage] = useState<Point2D | null>(null);
  const [shiftHeld, setShiftHeld] = useState(false);
  const [altHeld, setAltHeld] = useState(false);

  const isEnabled = active && !readOnly;

  // Sync Shift / Alt modifiers live so pressing them immediately rotates/slants the preview line
  useEffect(() => {
    if (!isEnabled) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isFumettoOwnedEvent(e, svgRef.current)) return;
      if (e.key === "Shift") setShiftHeld(true);
      if (e.key === "Alt") setAltHeld(true);
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(false);
      if (e.key === "Alt") setAltHeld(false);
    };
    const handleBlur = () => {
      setShiftHeld(false);
      setAltHeld(false);
      setPointerPage(null);
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
      setShiftHeld(false);
      setAltHeld(false);
      setPointerPage(null);
    };
  }, [isEnabled]);

  const clientToPage = useCallback(
    (clientX: number, clientY: number): Point2D | null => {
      const svg = svgRef.current;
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

  const preview = useMemo(() => {
    if (!isEnabled || !pointerPage) return null;
    return computeKnifeCutPreview(
      pointerPage,
      panels,
      gutter,
      {
        shift: shiftHeld,
        alt: altHeld,
      },
      unbledPanels,
    );
  }, [isEnabled, pointerPage, panels, unbledPanels, gutter, shiftHeld, altHeld]);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!isEnabled) return;
      setShiftHeld(e.shiftKey);
      setAltHeld(e.altKey);
      const pt = clientToPage(e.clientX, e.clientY);
      setPointerPage(pt);
    },
    [isEnabled, clientToPage],
  );

  const handlePointerLeave = useCallback(() => {
    setPointerPage(null);
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!isEnabled || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();

      const pt = clientToPage(e.clientX, e.clientY);
      if (!pt) return;

      const cut = computeKnifeCutPreview(
        pt,
        panels,
        gutter,
        {
          shift: e.shiftKey,
          alt: e.altKey,
        },
        unbledPanels,
      );
      if (!cut) return;

      const payload = {
        pageId,
        panelId: cut.panelId,
        direction: cut.direction,
        ratio: cut.ratio,
        ...(Math.abs(cut.slant) > 1e-4 ? { slant: cut.slant } : {}),
      };

      const command: PanelsSplitCommandEnvelope = {
        type: "panels.split",
        payload,
        meta: {
          source: "ui",
          label: "Split panel",
          commit: true,
        },
      };

      if (onExecuteCommand) {
        onExecuteCommand(command);
      } else if (onSplitPanel) {
        onSplitPanel(payload);
      } else {
        comicStore.getState().execute(command);
      }
    },
    [
      isEnabled,
      clientToPage,
      panels,
      unbledPanels,
      gutter,
      pageId,
      onExecuteCommand,
      onSplitPanel,
      comicStore,
    ],
  );

  if (!isEnabled) {
    return null;
  }

  const ratioPercent = preview ? `${Math.round(preview.ratio * 100)}%` : "";
  const invZoom = 1 / Math.max(0.1, Number.isFinite(zoom) ? zoom : 1);

  return (
    <svg
      ref={svgRef}
      className={styles.knifeOverlay}
      viewBox={`0 0 ${pageWidth} ${pageHeight}`}
      width={pageWidth}
      height={pageHeight}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onPointerDown={handlePointerDown}
      data-fumetto-overlay="knife"
      data-fumetto-ui-chrome="true"
      aria-label="Panel knife tool"
    >
      {/* Transparent hit-capture rect over entire comic sheet */}
      <rect
        x={0}
        y={0}
        width={pageWidth}
        height={pageHeight}
        fill="transparent"
      />

      {preview ? (
        <g>
          <polygon
            points={polygonToPointsAttr(preview.polygon)}
            className={styles.knifePanelTint}
          />
          <line
            x1={preview.start.x}
            y1={preview.start.y}
            x2={preview.end.x}
            y2={preview.end.y}
            className={styles.knifePreviewUnderlay}
          />
          <line
            x1={preview.start.x}
            y1={preview.start.y}
            x2={preview.end.x}
            y2={preview.end.y}
            className={styles.knifePreviewLine}
          />
          <circle
            cx={preview.start.x}
            cy={preview.start.y}
            r={4.5 * invZoom}
            className={styles.knifeEndpoint}
          />
          <circle
            cx={preview.end.x}
            cy={preview.end.y}
            r={4.5 * invZoom}
            className={styles.knifeEndpoint}
          />
          <g
            transform={`translate(${preview.midpoint.x} ${preview.midpoint.y}) scale(${invZoom})`}
          >
            <rect
              x={-22}
              y={-11}
              width={44}
              height={22}
              rx={11}
              className={styles.knifeCutBadge}
            />
            <text x={0} y={0} className={styles.knifeCutBadgeText}>
              {ratioPercent}
            </text>
          </g>
        </g>
      ) : null}
    </svg>
  );
};
