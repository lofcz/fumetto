import type { FrameNode, Point2D, Rect2D } from "../types/comic";
import {
  clipPolygonByLine,
  distancePointToSegment,
  ensureCounterClockwise,
  polygonArea,
  polygonBounds,
  polygonCentroid,
  rectToPolygon,
} from "./polygon";

export interface GutterHandle {
  splitId: string;
  direction: "horizontal" | "vertical";
  ratio: number;
  slant: number;
  gutter: number;
  /** Visible divider centerline endpoints inside parent polygon. */
  start: Point2D;
  end: Point2D;
  midpoint: Point2D;
  /** Parent bounding box used to normalize pointer drag deltas. */
  parentBounds: Rect2D;
}

export interface SplitWithGutterResult {
  first: Point2D[];
  second: Point2D[];
  centerline: {
    start: Point2D;
    end: Point2D;
    midpoint: Point2D;
  };
  parentBounds: Rect2D;
  effectiveRatio: number;
  effectiveSlant: number;
  effectiveGutter: number;
}

const MIN_SPLIT_RATIO = 0.1;
const MAX_SPLIT_RATIO = 0.9;
const MIN_SPLIT_SLANT = -0.25;
const MAX_SPLIT_SLANT = 0.25;
const MIN_CHILD_AREA = 1e-2;
const MIN_FALLBACK_CHILD_AREA = 1e-4;

function clampRatioInternal(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

function clampSlantInternal(slant: number): number {
  if (!Number.isFinite(slant)) return 0;
  return Math.min(MAX_SPLIT_SLANT, Math.max(MIN_SPLIT_SLANT, slant));
}

function cross2D(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function computeRawCenterline(
  bounds: Rect2D,
  direction: "horizontal" | "vertical",
  ratio: number,
  slant: number,
): { a: Point2D; b: Point2D } {
  const halfSlant = slant * 0.5;
  if (direction === "horizontal") {
    return {
      a: {
        x: bounds.x,
        y: bounds.y + (ratio - halfSlant) * bounds.height,
      },
      b: {
        x: bounds.x + bounds.width,
        y: bounds.y + (ratio + halfSlant) * bounds.height,
      },
    };
  }
  return {
    a: {
      x: bounds.x + (ratio - halfSlant) * bounds.width,
      y: bounds.y,
    },
    b: {
      x: bounds.x + (ratio + halfSlant) * bounds.width,
      y: bounds.y + bounds.height,
    },
  };
}

function clipInfiniteLineToPolygon(
  poly: readonly Point2D[],
  a: Point2D,
  b: Point2D,
): { start: Point2D; end: Point2D; midpoint: Point2D } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (poly.length < 3 || lenSq <= 1e-12) {
    return {
      start: { x: a.x, y: a.y },
      end: { x: b.x, y: b.y },
      midpoint: { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 },
    };
  }

  const len = Math.sqrt(lenSq);
  const ts: number[] = [];
  const n = poly.length;

  for (let i = 0; i < n; i++) {
    const v0 = poly[i];
    const v1 = poly[(i + 1) % n];

    // Vertex directly on line
    const distV0 = Math.abs(cross2D(dx, dy, v0.x - a.x, v0.y - a.y)) / len;
    if (distV0 <= 1e-5) {
      ts.push(((v0.x - a.x) * dx + (v0.y - a.y) * dy) / lenSq);
    }

    const ex = v1.x - v0.x;
    const ey = v1.y - v0.y;
    const denom = cross2D(dx, dy, ex, ey);
    if (Math.abs(denom) <= 1e-9) continue;

    const rx = v0.x - a.x;
    const ry = v0.y - a.y;
    const s = cross2D(rx, ry, dx, dy) / denom;
    if (s >= -1e-6 && s <= 1 + 1e-6) {
      const t = cross2D(rx, ry, ex, ey) / denom;
      if (Number.isFinite(t)) {
        ts.push(t);
      }
    }
  }

  if (ts.length < 2) {
    return {
      start: { x: a.x, y: a.y },
      end: { x: b.x, y: b.y },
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
      start: { x: a.x, y: a.y },
      end: { x: b.x, y: b.y },
      midpoint: { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 },
    };
  }

  const start: Point2D = { x: a.x + tMin * dx, y: a.y + tMin * dy };
  const end: Point2D = { x: a.x + tMax * dx, y: a.y + tMax * dy };
  const midpoint: Point2D = {
    x: (start.x + end.x) * 0.5,
    y: (start.y + end.y) * 0.5,
  };
  return { start, end, midpoint };
}

function trySplitWithBand(
  poly: readonly Point2D[],
  direction: "horizontal" | "vertical",
  a: Point2D,
  b: Point2D,
  gutter: number,
): { first: Point2D[]; second: Point2D[] } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-9) {
    return { first: [], second: [] };
  }

  // Unit vector along cut line and perpendicular unit normal (-uy, ux)
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const halfGutter = Math.max(0, gutter) * 0.5;

  if (direction === "horizontal") {
    // Cut runs left -> right; normal points downward (toward `second`).
    // `first` (top) keeps negative cross side shifted upward (-halfGutter * n).
    // `second` (bottom) keeps positive cross side shifted downward (+halfGutter * n).
    const first = clipPolygonByLine(
      poly,
      {
        a: { x: a.x - nx * halfGutter, y: a.y - ny * halfGutter },
        b: { x: b.x - nx * halfGutter, y: b.y - ny * halfGutter },
      },
      "negative",
    );
    const second = clipPolygonByLine(
      poly,
      {
        a: { x: a.x + nx * halfGutter, y: a.y + ny * halfGutter },
        b: { x: b.x + nx * halfGutter, y: b.y + ny * halfGutter },
      },
      "positive",
    );
    return { first, second };
  }

  // Vertical cut runs top -> bottom; normal points leftward (toward `first`).
  // `first` (left) keeps positive cross side shifted leftward (+halfGutter * n).
  // `second` (right) keeps negative cross side shifted rightward (-halfGutter * n).
  const first = clipPolygonByLine(
    poly,
    {
      a: { x: a.x + nx * halfGutter, y: a.y + ny * halfGutter },
      b: { x: b.x + nx * halfGutter, y: b.y + ny * halfGutter },
    },
    "positive",
  );
  const second = clipPolygonByLine(
    poly,
    {
      a: { x: a.x - nx * halfGutter, y: a.y - ny * halfGutter },
      b: { x: b.x - nx * halfGutter, y: b.y - ny * halfGutter },
    },
    "negative",
  );
  return { first, second };
}

function isValidSplit(
  first: readonly Point2D[],
  second: readonly Point2D[],
  minArea = MIN_CHILD_AREA,
): boolean {
  return (
    first.length >= 3 &&
    second.length >= 3 &&
    polygonArea(first) >= minArea &&
    polygonArea(second) >= minArea
  );
}

/**
 * Splits a convex (or simple) polygon with an exact perpendicular gutter band,
 * supporting slanted cuts (`slant` in `[-0.25, 0.25]`) while guaranteeing
 * positive-area children even on extreme ratios or small polygons.
 */
export function splitPolygonWithGutter(
  poly: readonly Point2D[],
  direction: "horizontal" | "vertical",
  ratio: number,
  slant = 0,
  gutter = 0,
): SplitWithGutterResult {
  const normalizedPoly = ensureCounterClockwise(poly);
  const parentBounds = polygonBounds(normalizedPoly);
  const parentArea = polygonArea(normalizedPoly);
  let effectiveRatio = clampRatioInternal(ratio);
  let effectiveSlant = clampSlantInternal(slant);
  let effectiveGutter = Math.max(0, Number.isFinite(gutter) ? gutter : 0);

  // Require children to keep a small area share when applying a positive gutter so
  // gutter shrinkage never pinches a child into a sub-pixel sliver while leaving wide gutter.
  const minGutterChildArea = Math.max(MIN_CHILD_AREA, parentArea * 0.01);
  const minSplitArea = Math.max(
    MIN_FALLBACK_CHILD_AREA,
    Math.min(MIN_CHILD_AREA, parentArea * 0.05),
  );

  let line = computeRawCenterline(parentBounds, direction, effectiveRatio, effectiveSlant);
  let { first, second } = trySplitWithBand(
    normalizedPoly,
    direction,
    line.a,
    line.b,
    effectiveGutter,
  );

  // If the requested gutter swallows or pinches a child polygon, smoothly shrink gutter via binary search.
  if (
    effectiveGutter > 0 &&
    !isValidSplit(first, second, minGutterChildArea)
  ) {
    const zeroGutterSplit = trySplitWithBand(normalizedPoly, direction, line.a, line.b, 0);
    if (isValidSplit(zeroGutterSplit.first, zeroGutterSplit.second, minSplitArea)) {
      const zeroMinChildArea = Math.min(
        polygonArea(zeroGutterSplit.first),
        polygonArea(zeroGutterSplit.second),
      );
      if (zeroMinChildArea >= minGutterChildArea) {
        let lo = 0;
        let hi = effectiveGutter;
        let bestGutter = 0;
        let bestSplit = zeroGutterSplit;

        for (let i = 0; i < 12; i++) {
          const mid = (lo + hi) * 0.5;
          const candidate = trySplitWithBand(
            normalizedPoly,
            direction,
            line.a,
            line.b,
            mid,
          );
          if (isValidSplit(candidate.first, candidate.second, minGutterChildArea)) {
            bestGutter = mid;
            bestSplit = candidate;
            lo = mid;
          } else {
            hi = mid;
          }
        }

        effectiveGutter = bestGutter;
        first = bestSplit.first;
        second = bestSplit.second;
      } else {
        // Even at gutter=0 a child is already below 1% parent area; keep gutter=0 instead of pinching it further.
        effectiveGutter = 0;
        first = zeroGutterSplit.first;
        second = zeroGutterSplit.second;
      }
    } else {
      effectiveGutter = 0;
      first = zeroGutterSplit.first;
      second = zeroGutterSplit.second;
    }
  }

  // If even zero-gutter slanted cut degenerated a child on an already-slanted parent,
  // relax slant toward 0 so both children remain positive-area polygons.
  if (!isValidSplit(first, second, minSplitArea) && Math.abs(effectiveSlant) > 1e-6) {
    for (const scale of [0.5, 0.25, 0]) {
      const candidateSlant = effectiveSlant * scale;
      const candidateLine = computeRawCenterline(
        parentBounds,
        direction,
        effectiveRatio,
        candidateSlant,
      );
      const candidate = trySplitWithBand(
        normalizedPoly,
        direction,
        candidateLine.a,
        candidateLine.b,
        effectiveGutter,
      );
      if (isValidSplit(candidate.first, candidate.second, minSplitArea)) {
        effectiveSlant = candidateSlant;
        line = candidateLine;
        first = candidate.first;
        second = candidate.second;
        break;
      }
    }
  }

  // Safety net 1: split at AABB midpoint (ratio=0.5, slant=0, gutter=0).
  if (!isValidSplit(first, second, minSplitArea)) {
    const fallbackLine = computeRawCenterline(parentBounds, direction, 0.5, 0);
    const fallback = trySplitWithBand(
      normalizedPoly,
      direction,
      fallbackLine.a,
      fallbackLine.b,
      0,
    );
    if (isValidSplit(fallback.first, fallback.second, MIN_FALLBACK_CHILD_AREA)) {
      effectiveRatio = 0.5;
      effectiveSlant = 0;
      effectiveGutter = 0;
      line = fallbackLine;
      first = fallback.first;
      second = fallback.second;
    }
  }

  // Safety net 2 (Grünbaum's theorem): split directly through polygon centroid along the
  // requested axis so any convex polygon leaves >= 4/9 of area on each side.
  if (!isValidSplit(first, second, MIN_FALLBACK_CHILD_AREA) && normalizedPoly.length >= 3) {
    const c = polygonCentroid(normalizedPoly);
    const spanW = Math.max(1, parentBounds.width);
    const spanH = Math.max(1, parentBounds.height);
    const centroidLine =
      direction === "horizontal"
        ? {
            a: { x: parentBounds.x - spanW, y: c.y },
            b: { x: parentBounds.x + spanW * 2, y: c.y },
          }
        : {
            a: { x: c.x, y: parentBounds.y - spanH },
            b: { x: c.x, y: parentBounds.y + spanH * 2 },
          };
    const centroidSplit = trySplitWithBand(
      normalizedPoly,
      direction,
      centroidLine.a,
      centroidLine.b,
      0,
    );
    if (
      isValidSplit(
        centroidSplit.first,
        centroidSplit.second,
        MIN_FALLBACK_CHILD_AREA,
      )
    ) {
      effectiveRatio =
        direction === "horizontal"
          ? parentBounds.height > 1e-6
            ? clampRatioInternal((c.y - parentBounds.y) / parentBounds.height)
            : 0.5
          : parentBounds.width > 1e-6
            ? clampRatioInternal((c.x - parentBounds.x) / parentBounds.width)
            : 0.5;
      effectiveSlant = 0;
      effectiveGutter = 0;
      line = centroidLine;
      first = centroidSplit.first;
      second = centroidSplit.second;
    }
  }

  const centerline = clipInfiniteLineToPolygon(normalizedPoly, line.a, line.b);

  return {
    first,
    second,
    centerline,
    parentBounds,
    effectiveRatio,
    effectiveSlant,
    effectiveGutter,
  };
}

function getSafeContentRect(pageRect: Rect2D, margin: number): Rect2D {
  const rx = Number.isFinite(pageRect.x) ? pageRect.x : 0;
  const ry = Number.isFinite(pageRect.y) ? pageRect.y : 0;
  const rw = Number.isFinite(pageRect.width) ? Math.max(1, pageRect.width) : 1;
  const rh = Number.isFinite(pageRect.height) ? Math.max(1, pageRect.height) : 1;
  const maxMargin = Math.max(0, Math.min(rw, rh) * 0.5 - 1);
  const safeMargin = Math.max(0, Math.min(Number.isFinite(margin) ? margin : 0, maxMargin));
  return {
    x: rx + safeMargin,
    y: ry + safeMargin,
    width: Math.max(1, rw - safeMargin * 2),
    height: Math.max(1, rh - safeMargin * 2),
  };
}

export function extractGutterHandles(
  root: FrameNode,
  options: { pageRect: Rect2D; margin: number; gutter: number },
): GutterHandle[] {
  const handles: GutterHandle[] = [];
  const contentRect = getSafeContentRect(options.pageRect, options.margin);
  const rootPoly = rectToPolygon(contentRect);

  const walk = (node: FrameNode, poly: Point2D[]): void => {
    if (node.kind === "leaf") return;

    const splitGutter = node.gutter ?? options.gutter;
    const result = splitPolygonWithGutter(
      poly,
      node.direction,
      node.ratio,
      node.slant ?? 0,
      splitGutter,
    );

    handles.push({
      splitId: node.id,
      direction: node.direction,
      ratio: result.effectiveRatio,
      slant: result.effectiveSlant,
      gutter: result.effectiveGutter,
      start: result.centerline.start,
      end: result.centerline.end,
      midpoint: result.centerline.midpoint,
      parentBounds: result.parentBounds,
    });

    walk(node.first, result.first);
    walk(node.second, result.second);
  };

  walk(root, rootPoly);
  return handles;
}

export function hitTestGutterHandle(
  point: Point2D,
  handles: readonly GutterHandle[],
  tolerancePx?: number,
): GutterHandle | null {
  let closest: GutterHandle | null = null;
  let closestDist = Infinity;

  for (let i = 0; i < handles.length; i++) {
    const handle = handles[i];
    const tol =
      tolerancePx !== undefined ? Math.max(0, tolerancePx) : Math.max(8, handle.gutter * 0.5 + 4);
    const dist = distancePointToSegment(point, handle.start, handle.end);
    if (dist <= tol && dist < closestDist) {
      closestDist = dist;
      closest = handle;
    }
  }

  return closest;
}

export function computeRatioFromPointer(handle: GutterHandle, pointer: Point2D): number {
  const fallbackRatio = clampRatioInternal(handle.ratio);
  if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) {
    return fallbackRatio;
  }
  const slant = clampSlantInternal(handle.slant);
  if (handle.direction === "horizontal") {
    const h = handle.parentBounds.height;
    const w = handle.parentBounds.width;
    if (!Number.isFinite(h) || h <= 1e-6 || !Number.isFinite(handle.parentBounds.y)) {
      return fallbackRatio;
    }
    const u =
      Number.isFinite(w) && w > 1e-6 && Number.isFinite(handle.parentBounds.x)
        ? Math.min(1, Math.max(0, (pointer.x - handle.parentBounds.x) / w))
        : 0.5;
    return clampRatioInternal(
      (pointer.y - handle.parentBounds.y) / h - (u - 0.5) * slant,
    );
  }
  const w = handle.parentBounds.width;
  const h = handle.parentBounds.height;
  if (!Number.isFinite(w) || w <= 1e-6 || !Number.isFinite(handle.parentBounds.x)) {
    return fallbackRatio;
  }
  const v =
    Number.isFinite(h) && h > 1e-6 && Number.isFinite(handle.parentBounds.y)
      ? Math.min(1, Math.max(0, (pointer.y - handle.parentBounds.y) / h))
      : 0.5;
  return clampRatioInternal(
    (pointer.x - handle.parentBounds.x) / w - (v - 0.5) * slant,
  );
}

export function computeSlantFromPointer(
  handle: GutterHandle,
  endpoint: "start" | "end",
  pointer: Point2D,
): number {
  const fallbackSlant = clampSlantInternal(handle.slant);
  if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) {
    return fallbackSlant;
  }
  const ratio = clampRatioInternal(handle.ratio);
  if (handle.direction === "horizontal") {
    const h = handle.parentBounds.height;
    if (!Number.isFinite(h) || h <= 1e-6 || !Number.isFinite(handle.parentBounds.y)) {
      return fallbackSlant;
    }
    const normalized = (pointer.y - handle.parentBounds.y) / h;
    const rawSlant =
      endpoint === "end"
        ? 2 * (normalized - ratio)
        : 2 * (ratio - normalized);
    return clampSlantInternal(rawSlant);
  }

  const w = handle.parentBounds.width;
  if (!Number.isFinite(w) || w <= 1e-6 || !Number.isFinite(handle.parentBounds.x)) {
    return fallbackSlant;
  }
  const normalized = (pointer.x - handle.parentBounds.x) / w;
  const rawSlant =
    endpoint === "end"
      ? 2 * (normalized - ratio)
      : 2 * (ratio - normalized);
  return clampSlantInternal(rawSlant);
}
