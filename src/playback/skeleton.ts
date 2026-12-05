import fitCurve from "fit-curve";
import simplify from "simplify-js";
import TraceSkeleton from "skeleton-tracing-js";
import type { Point2D, Rect2D } from "@/types/comic";
import type { CubicBezierSegment, TracedStroke } from "@/types/playback";
import {
  computeInkWidthMap,
  computeXDoG,
  DEFAULT_MAX_TRACE_SIDE,
  downscaleRgba,
  sampleInkColor,
  type XDoGOptions,
} from "./xdog";

export interface ArcLengthLUT {
  /** Cumulative arc lengths at uniform parameter samples (length = samples + 1). */
  table: Float32Array;
  totalLength: number;
}

export interface TraceSkeletonOptions {
  panelId: string;
  /** Page-space destination rect for normalized image coordinates. */
  bounds: Rect2D;
  /** Ramer-Douglas-Peucker tolerance in source image pixels. Default: 1.4. */
  simplifyTolerance?: number;
  /** Cubic Bézier fitting max squared-error tolerance in source image pixels. Default: 2.0. */
  fitMaxError?: number;
  /** Minimum polyline length in source image pixels (spurs shorter than this are dropped). Default: 6. */
  minStrokeLength?: number;
  /** Salience-ranked cap on emitted strokes per panel. Default: 220. */
  maxStrokes?: number;
  /** Optional override ink color (hex/CSS). Defaults to sampled ink or "#18181b". */
  inkColor?: string;
}

const DEFAULT_SIMPLIFY_TOLERANCE = 1.4;
const DEFAULT_FIT_MAX_ERROR = 2.0;
const DEFAULT_MIN_STROKE_LENGTH = 6;
const DEFAULT_MAX_STROKES = 220;
const DEFAULT_INK_COLOR = "#18181b";
const DEFAULT_LUT_SAMPLES = 32;
// Split polyline chains at sharp corners (> ~55 degrees, cos(55deg) ~= 0.573)
const CORNER_COS_THRESHOLD = 0.57;

type SkeletonApi = typeof TraceSkeleton;
type SimplifyFn = typeof simplify;
type FitCurveFn = typeof fitCurve;

function resolveDefaultExport<T>(mod: T): T {
  const maybeWrapped = mod as unknown as { default?: T };
  return maybeWrapped && maybeWrapped.default !== undefined
    ? maybeWrapped.default
    : mod;
}

const skeletonTracer: SkeletonApi = resolveDefaultExport(TraceSkeleton);
const simplifyPolyline: SimplifyFn = resolveDefaultExport(simplify);
const fitCubicCurves: FitCurveFn = resolveDefaultExport(fitCurve);

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function evalCubicPoint(seg: CubicBezierSegment, t: number): Point2D {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const a = mt2 * mt;
  const b = 3 * mt2 * t;
  const c = 3 * mt * t2;
  const d = t2 * t;

  return {
    x: a * seg.p0.x + b * seg.c1.x + c * seg.c2.x + d * seg.p3.x,
    y: a * seg.p0.y + b * seg.c1.y + c * seg.c2.y + d * seg.p3.y,
  };
}

function evalCubicUnitTangent(seg: CubicBezierSegment, t: number): Point2D {
  const mt = 1 - t;
  const a = 3 * mt * mt;
  const b = 6 * mt * t;
  const c = 3 * t * t;

  let dx =
    a * (seg.c1.x - seg.p0.x) +
    b * (seg.c2.x - seg.c1.x) +
    c * (seg.p3.x - seg.c2.x);
  let dy =
    a * (seg.c1.y - seg.p0.y) +
    b * (seg.c2.y - seg.c1.y) +
    c * (seg.p3.y - seg.c2.y);

  let mag = Math.hypot(dx, dy);
  if (mag < 1e-6) {
    // Fallback to chord direction when derivative vanishes at an endpoint
    dx = seg.p3.x - seg.p0.x;
    dy = seg.p3.y - seg.p0.y;
    mag = Math.hypot(dx, dy);
  }
  if (mag < 1e-6) {
    dx = seg.c2.x - seg.p0.x;
    dy = seg.c2.y - seg.p0.y;
    mag = Math.hypot(dx, dy);
  }
  if (mag < 1e-6) {
    return { x: 1, y: 0 };
  }

  return { x: dx / mag, y: dy / mag };
}

/**
 * Builds a uniform-parameter cumulative arc-length lookup table for a cubic Bézier segment.
 */
export function buildCubicArcLengthLUT(
  seg: CubicBezierSegment,
  samples = DEFAULT_LUT_SAMPLES,
): ArcLengthLUT {
  const n = Math.max(2, Math.floor(samples));
  const table = new Float32Array(n + 1);
  table[0] = 0;

  let prevX = seg.p0.x;
  let prevY = seg.p0.y;
  let acc = 0;

  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const pt = evalCubicPoint(seg, t);
    acc += Math.hypot(pt.x - prevX, pt.y - prevY);
    table[i] = acc;
    prevX = pt.x;
    prevY = pt.y;
  }

  return { table, totalLength: acc };
}

/**
 * Samples a cubic Bézier segment at an exact arc-length distance `dist` from `p0`,
 * returning the interpolated point, guaranteed unit-length tangent, and curve parameter `t`.
 */
export function sampleCubicAtLength(
  seg: CubicBezierSegment,
  dist: number,
  lut?: ArcLengthLUT,
): { point: Point2D; tangent: Point2D; t: number } {
  const activeLut = lut ?? buildCubicArcLengthLUT(seg);
  const { table, totalLength } = activeLut;
  const n = table.length - 1;

  if (totalLength <= 1e-6 || n <= 0) {
    return {
      point: { x: seg.p0.x, y: seg.p0.y },
      tangent: evalCubicUnitTangent(seg, 0),
      t: 0,
    };
  }

  const target = clamp(dist, 0, totalLength);
  if (target <= 0) {
    return {
      point: { x: seg.p0.x, y: seg.p0.y },
      tangent: evalCubicUnitTangent(seg, 0),
      t: 0,
    };
  }
  if (target >= totalLength) {
    return {
      point: { x: seg.p3.x, y: seg.p3.y },
      tangent: evalCubicUnitTangent(seg, 1),
      t: 1,
    };
  }

  // Binary search for interval table[lo] <= target <= table[lo + 1]
  let lo = 0;
  let hi = n;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (table[mid] <= target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const segStart = table[lo];
  const segSpan = table[lo + 1] - segStart;
  const frac = segSpan > 1e-9 ? (target - segStart) / segSpan : 0;
  const t = clamp((lo + frac) / n, 0, 1);

  return {
    point: evalCubicPoint(seg, t),
    tangent: evalCubicUnitTangent(seg, t),
    t,
  };
}

function dedupePolyline(raw: Array<[number, number]>): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i < raw.length; i++) {
    const x = raw[i][0];
    const y = raw[i][1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (pts.length > 0) {
      const prev = pts[pts.length - 1];
      if (Math.hypot(x - prev.x, y - prev.y) < 1e-3) continue;
    }
    pts.push({ x, y });
  }
  return pts;
}

function computePolylineLength(pts: Point2D[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

/**
 * Splits a simplified polyline into smooth sub-chains at sharp corners so
 * rectangles, boxes, and crisp comic edges stay sharp during cubic fitting.
 */
function splitAtSharpCorners(pts: Point2D[]): Point2D[][] {
  if (pts.length <= 2) {
    return [pts];
  }

  const chains: Point2D[][] = [];
  let current: Point2D[] = [pts[0]];

  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;

    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);

    current.push(curr);

    if (l1 > 1e-4 && l2 > 1e-4) {
      const cosAngle = (v1x * v2x + v1y * v2y) / (l1 * l2);
      if (cosAngle < CORNER_COS_THRESHOLD) {
        chains.push(current);
        current = [curr];
      }
    }
  }

  current.push(pts[pts.length - 1]);
  if (current.length >= 2) {
    chains.push(current);
  }

  return chains;
}

interface RawPixelCubic {
  p0: Point2D;
  c1: Point2D;
  c2: Point2D;
  p3: Point2D;
}

/**
 * Centripetal Catmull-Rom spline converted to cubic Bézier segments (alpha = 0.5).
 * Guaranteed cusp-free fallback whenever `fit-curve` cannot fit a chain cleanly.
 */
function centripetalCatmullRomToCubics(pts: Point2D[]): RawPixelCubic[] {
  const n = pts.length;
  if (n < 2) return [];

  if (n === 2) {
    const a = pts[0];
    const b = pts[1];
    return [
      {
        p0: { x: a.x, y: a.y },
        c1: { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 },
        c2: { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y + ((b.y - a.y) * 2) / 3 },
        p3: { x: b.x, y: b.y },
      },
    ];
  }

  const cubics: RawPixelCubic[] = [];

  for (let i = 0; i < n - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p0 =
      i > 0
        ? pts[i - 1]
        : { x: p1.x + (p1.x - p2.x), y: p1.y + (p1.y - p2.y) };
    const p3 =
      i + 2 < n
        ? pts[i + 2]
        : { x: p2.x + (p2.x - p1.x), y: p2.y + (p2.y - p1.y) };

    const d01 = Math.max(1e-4, Math.sqrt(Math.hypot(p1.x - p0.x, p1.y - p0.y)));
    const d12 = Math.max(1e-4, Math.sqrt(Math.hypot(p2.x - p1.x, p2.y - p1.y)));
    const d23 = Math.max(1e-4, Math.sqrt(Math.hypot(p3.x - p2.x, p3.y - p2.y)));

    const t01 = d01;
    const t12 = d12;
    const t23 = d23;
    const t02 = t01 + t12;
    const t13 = t12 + t23;

    const m1x =
      t12 *
      ((p1.x - p0.x) / t01 - (p2.x - p0.x) / t02 + (p2.x - p1.x) / t12);
    const m1y =
      t12 *
      ((p1.y - p0.y) / t01 - (p2.y - p0.y) / t02 + (p2.y - p1.y) / t12);

    const m2x =
      t12 *
      ((p2.x - p1.x) / t12 - (p3.x - p1.x) / t13 + (p3.x - p2.x) / t23);
    const m2y =
      t12 *
      ((p2.y - p1.y) / t12 - (p3.y - p1.y) / t13 + (p3.y - p2.y) / t23);

    cubics.push({
      p0: { x: p1.x, y: p1.y },
      c1: { x: p1.x + m1x / 3, y: p1.y + m1y / 3 },
      c2: { x: p2.x - m2x / 3, y: p2.y - m2y / 3 },
      p3: { x: p2.x, y: p2.y },
    });
  }

  return cubics;
}

function fitChainToPixelCubics(
  chain: Point2D[],
  maxError: number,
): RawPixelCubic[] {
  if (chain.length < 2) return [];
  if (chain.length === 2) {
    return centripetalCatmullRomToCubics(chain);
  }

  try {
    const vecs: Array<[number, number]> = chain.map((p) => [p.x, p.y]);
    const fitted = fitCubicCurves(vecs, maxError);
    if (Array.isArray(fitted) && fitted.length > 0) {
      const parsed: RawPixelCubic[] = [];
      let allFinite = true;
      for (let i = 0; i < fitted.length; i++) {
        const [a, b, c, d] = fitted[i];
        if (
          !Number.isFinite(a[0]) ||
          !Number.isFinite(a[1]) ||
          !Number.isFinite(b[0]) ||
          !Number.isFinite(b[1]) ||
          !Number.isFinite(c[0]) ||
          !Number.isFinite(c[1]) ||
          !Number.isFinite(d[0]) ||
          !Number.isFinite(d[1])
        ) {
          allFinite = false;
          break;
        }
        parsed.push({
          p0: { x: a[0], y: a[1] },
          c1: { x: b[0], y: b[1] },
          c2: { x: c[0], y: c[1] },
          p3: { x: d[0], y: d[1] },
        });
      }
      if (allFinite && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Fall through to centripetal Catmull-Rom fallback
  }

  return centripetalCatmullRomToCubics(chain);
}

/**
 * Samples local stroke radius from the EDT width map in a 3x3 window around `(px, py)`
 * to compensate for sub-pixel skeletonization shifts off the exact medial ridge.
 */
function sampleLocalRadius(
  widthMap: Float32Array,
  width: number,
  height: number,
  px: number,
  py: number,
): number {
  const cx = clamp(Math.round(px), 0, width - 1);
  const cy = clamp(Math.round(py), 0, height - 1);
  let maxRadius = widthMap[cy * width + cx] || 0;

  for (let dy = -1; dy <= 1; dy++) {
    const ny = cy + dy;
    if (ny < 0 || ny >= height) continue;
    const row = ny * width;
    for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx;
      if (nx < 0 || nx >= width) continue;
      const r = widthMap[row + nx];
      if (r > maxRadius) {
        maxRadius = r;
      }
    }
  }

  return Math.max(0.75, maxRadius);
}

function sampleStrokeInkColor(
  rgba: Uint8ClampedArray | Uint8Array | undefined,
  width: number,
  height: number,
  pts: Point2D[],
  overrideColor?: string,
): string {
  if (overrideColor) return overrideColor;
  if (!rgba || rgba.length < width * height * 4 || pts.length === 0) {
    return DEFAULT_INK_COLOR;
  }

  const sampleIndices =
    pts.length <= 3
      ? pts.map((_, i) => i)
      : [
          Math.floor(pts.length * 0.2),
          Math.floor(pts.length * 0.5),
          Math.floor(pts.length * 0.8),
        ];

  let bestColor = DEFAULT_INK_COLOR;
  let bestLum = Infinity;

  for (let i = 0; i < sampleIndices.length; i++) {
    const pt = pts[sampleIndices[i]];
    const hex = sampleInkColor(rgba, width, height, pt.x, pt.y);
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum < bestLum) {
      bestLum = lum;
      bestColor = hex;
    }
  }

  return bestColor;
}

function reverseStroke(stroke: TracedStroke): TracedStroke {
  const revSegments: CubicBezierSegment[] = new Array(stroke.segments.length);
  for (let i = 0; i < stroke.segments.length; i++) {
    const seg = stroke.segments[stroke.segments.length - 1 - i];
    revSegments[i] = {
      p0: { x: seg.p3.x, y: seg.p3.y },
      c1: { x: seg.c2.x, y: seg.c2.y },
      c2: { x: seg.c1.x, y: seg.c1.y },
      p3: { x: seg.p0.x, y: seg.p0.y },
      length: seg.length,
    };
  }
  const revWidths = stroke.widths.slice().reverse();
  return {
    ...stroke,
    segments: revSegments,
    widths: revWidths,
  };
}

function strokeStartPoint(stroke: TracedStroke): Point2D {
  return stroke.segments[0].p0;
}

function strokeEndPoint(stroke: TracedStroke): Point2D {
  return stroke.segments[stroke.segments.length - 1].p3;
}

/**
 * Orders a tier of strokes starting from top-to-bottom LTR / highest salience,
 * then walks via greedy spatial nearest-neighbor, reversing a candidate stroke
 * when its end point is closer to the current pen position than its start point.
 */
function orderTierNearestNeighbor(
  tier: TracedStroke[],
  startAnchor: Point2D,
): { ordered: TracedStroke[]; endAnchor: Point2D } {
  if (tier.length <= 1) {
    if (tier.length === 0) {
      return { ordered: [], endAnchor: startAnchor };
    }
    const only = tier[0];
    const s = strokeStartPoint(only);
    const e = strokeEndPoint(only);
    const ds = Math.hypot(s.x - startAnchor.x, s.y - startAnchor.y);
    const de = Math.hypot(e.x - startAnchor.x, e.y - startAnchor.y);
    const chosen = de < ds ? reverseStroke(only) : only;
    return { ordered: [chosen], endAnchor: strokeEndPoint(chosen) };
  }

  const remaining = tier.slice();
  const ordered: TracedStroke[] = [];
  let cursor = startAnchor;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestScore = Infinity;
    let bestReverse = false;

    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];
      const sp = strokeStartPoint(candidate);
      const ep = strokeEndPoint(candidate);

      const dStart = Math.hypot(sp.x - cursor.x, sp.y - cursor.y);
      const dEnd = Math.hypot(ep.x - cursor.x, ep.y - cursor.y);

      const useRev = dEnd < dStart;
      const dist = useRev ? dEnd : dStart;
      // Gentle salience bonus keeps major structural strokes ahead of tiny nearby ticks
      const score = dist - Math.min(candidate.salience * 0.04, 24);

      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
        bestReverse = useRev;
      }
    }

    const picked = remaining.splice(bestIdx, 1)[0];
    const oriented = bestReverse ? reverseStroke(picked) : picked;
    ordered.push(oriented);
    cursor = strokeEndPoint(oriented);
  }

  return { ordered, endAnchor: cursor };
}

/**
 * Pipeline:
 * `TraceSkeleton.fromBoolArray(inkMask)` -> spur filter -> `simplify-js` ->
 * corner split + `fit-curve` (centripetal Catmull-Rom fallback) ->
 * `CubicBezierSegment[]` with exact arc lengths + per-vertex EDT widths ->
 * mapped into page-space `bounds` -> salience-capped & ordered (panel border /
 * long structural contours first, then top-to-bottom LTR + greedy nearest-neighbor
 * with stroke reversal).
 */
export function traceInkStrokes(
  inkMask: Uint8Array,
  widthMap: Float32Array,
  width: number,
  height: number,
  opts: TraceSkeletonOptions,
  rgba?: Uint8ClampedArray | Uint8Array,
): TracedStroke[] {
  const {
    panelId,
    bounds,
    simplifyTolerance = DEFAULT_SIMPLIFY_TOLERANCE,
    fitMaxError = DEFAULT_FIT_MAX_ERROR,
    minStrokeLength = DEFAULT_MIN_STROKE_LENGTH,
    maxStrokes = DEFAULT_MAX_STROKES,
    inkColor,
  } = opts;

  const pixelCount = width * height;
  if (
    width < 3 ||
    height < 3 ||
    inkMask.length < pixelCount ||
    bounds.width <= 0 ||
    bounds.height <= 0 ||
    maxStrokes <= 0
  ) {
    return [];
  }

  // Fast exit when mask contains no ink pixels
  let hasInk = false;
  for (let i = 0; i < pixelCount; i++) {
    if (inkMask[i] !== 0) {
      hasInk = true;
      break;
    }
  }
  if (!hasInk) {
    return [];
  }

  const traced = skeletonTracer.fromBoolArray(inkMask, width, height);
  const rawPolylines = traced?.polylines ?? [];
  if (rawPolylines.length === 0) {
    return [];
  }

  const scaleX = bounds.width / width;
  const scaleY = bounds.height / height;
  const avgPixelScale = 0.5 * (scaleX + scaleY);
  const maxX = bounds.x + bounds.width;
  const maxY = bounds.y + bounds.height;

  const mapPointToBounds = (pt: Point2D): Point2D => ({
    x: clamp(bounds.x + ((pt.x + 0.5) / width) * bounds.width, bounds.x, maxX),
    y: clamp(
      bounds.y + ((pt.y + 0.5) / height) * bounds.height,
      bounds.y,
      maxY,
    ),
  });

  const borderMarginPx = Math.max(4, Math.min(width, height) * 0.045);
  const minBorderSpanPx = Math.min(width, height) * 0.25;

  const candidates: TracedStroke[] = [];

  for (let pIdx = 0; pIdx < rawPolylines.length; pIdx++) {
    const deduped = dedupePolyline(rawPolylines[pIdx]);
    if (deduped.length < 2) continue;

    const rawLengthPx = computePolylineLength(deduped);
    if (rawLengthPx < minStrokeLength) continue;

    const simplified = simplifyPolyline(deduped, simplifyTolerance, true);
    if (simplified.length < 2) continue;

    const chains = splitAtSharpCorners(simplified);
    const pixelCubics: RawPixelCubic[] = [];
    for (let cIdx = 0; cIdx < chains.length; cIdx++) {
      const fitted = fitChainToPixelCubics(chains[cIdx], fitMaxError);
      for (let fIdx = 0; fIdx < fitted.length; fIdx++) {
        pixelCubics.push(fitted[fIdx]);
      }
    }
    if (pixelCubics.length === 0) continue;

    const segments: CubicBezierSegment[] = [];
    const widths: number[] = [];
    let totalLength = 0;
    let borderVertices = 0;
    let totalVertices = 0;

    for (let sIdx = 0; sIdx < pixelCubics.length; sIdx++) {
      const raw = pixelCubics[sIdx];
      const seg: CubicBezierSegment = {
        p0: mapPointToBounds(raw.p0),
        c1: mapPointToBounds(raw.c1),
        c2: mapPointToBounds(raw.c2),
        p3: mapPointToBounds(raw.p3),
        length: 0,
      };
      const segLen = buildCubicArcLengthLUT(seg, 16).totalLength;
      if (segLen <= 1e-4) continue;
      seg.length = segLen;

      if (segments.length === 0) {
        const r0 = sampleLocalRadius(widthMap, width, height, raw.p0.x, raw.p0.y);
        widths.push(clamp((r0 * 2 - 0.5) * avgPixelScale, 0.75, 18));
        totalVertices++;
        if (
          raw.p0.x <= borderMarginPx ||
          raw.p0.x >= width - 1 - borderMarginPx ||
          raw.p0.y <= borderMarginPx ||
          raw.p0.y >= height - 1 - borderMarginPx
        ) {
          borderVertices++;
        }
      }

      segments.push(seg);
      totalLength += segLen;

      const r3 = sampleLocalRadius(widthMap, width, height, raw.p3.x, raw.p3.y);
      widths.push(clamp((r3 * 2 - 0.5) * avgPixelScale, 0.75, 18));
      totalVertices++;
      if (
        raw.p3.x <= borderMarginPx ||
        raw.p3.x >= width - 1 - borderMarginPx ||
        raw.p3.y <= borderMarginPx ||
        raw.p3.y >= height - 1 - borderMarginPx
      ) {
        borderVertices++;
      }
    }

    if (segments.length === 0 || totalLength <= 1e-3) continue;

    let widthSum = 0;
    for (let i = 0; i < widths.length; i++) {
      widthSum += widths[i];
    }
    const avgWidth = widthSum / widths.length;

    const isBorder =
      rawLengthPx >= minBorderSpanPx &&
      totalVertices > 0 &&
      borderVertices / totalVertices >= 0.7;

    const salience =
      (isBorder ? 10_000 : 0) +
      totalLength * (1 + Math.min(avgWidth, 8) * 0.15);

    const color = sampleStrokeInkColor(
      rgba,
      width,
      height,
      simplified,
      inkColor,
    );

    candidates.push({
      id: `${panelId}:ink:tmp:${pIdx}`,
      panelId,
      segments,
      widths,
      totalLength,
      color,
      salience,
      ...(isBorder ? { isBorder: true } : {}),
    });
  }

  if (candidates.length === 0) {
    return [];
  }

  // Salience-ranked cap
  candidates.sort((a, b) => b.salience - a.salience);
  const kept =
    candidates.length > maxStrokes
      ? candidates.slice(0, maxStrokes)
      : candidates;

  // Partition into border -> primary structural contours -> fine details
  const borders: TracedStroke[] = [];
  const interior: TracedStroke[] = [];
  for (let i = 0; i < kept.length; i++) {
    if (kept[i].isBorder) {
      borders.push(kept[i]);
    } else {
      interior.push(kept[i]);
    }
  }

  // Split interior into top 35% structural strokes and remaining detail strokes
  const structuralCount =
    interior.length > 4 ? Math.max(1, Math.ceil(interior.length * 0.35)) : interior.length;
  const structural = interior.slice(0, structuralCount);
  const details = interior.slice(structuralCount);

  // Start pen near top-left of panel (Western/European LTR reading bias)
  let anchor: Point2D = { x: bounds.x, y: bounds.y };

  // Borders ordered top-to-bottom LTR via nearest-neighbor from top-left
  const borderWalk = orderTierNearestNeighbor(borders, anchor);
  anchor = borderWalk.endAnchor;

  const structuralWalk = orderTierNearestNeighbor(structural, anchor);
  anchor = structuralWalk.endAnchor;

  const detailWalk = orderTierNearestNeighbor(details, anchor);

  const ordered = [
    ...borderWalk.ordered,
    ...structuralWalk.ordered,
    ...detailWalk.ordered,
  ];

  // Assign deterministic sequential IDs
  return ordered.map((stroke, idx) => ({
    ...stroke,
    id: `${panelId}:ink:${idx}`,
  }));
}

/**
 * Convenience end-to-end centerline extractor directly from RGBA pixels:
 * runs `computeXDoG` -> `computeInkWidthMap` -> `traceInkStrokes`.
 */
export function extractCenterlineStrokes(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  panelId: string,
  bounds: Rect2D,
  opts?: Omit<TraceSkeletonOptions, "panelId" | "bounds"> & {
    xdog?: XDoGOptions;
    /** Maximum analysis side in pixels before XDoG/EDT/skeletonization. Default: 512. */
    maxAnalysisSide?: number;
  },
): TracedStroke[] {
  const maxSide = opts?.maxAnalysisSide ?? DEFAULT_MAX_TRACE_SIDE;
  const scaled = downscaleRgba(rgba, width, height, maxSide);
  const { inkMask } = computeXDoG(
    scaled.rgba,
    scaled.width,
    scaled.height,
    opts?.xdog,
  );
  const widthMap = computeInkWidthMap(inkMask, scaled.width, scaled.height);
  return traceInkStrokes(
    inkMask,
    widthMap,
    scaled.width,
    scaled.height,
    {
      panelId,
      bounds,
      simplifyTolerance: opts?.simplifyTolerance,
      fitMaxError: opts?.fitMaxError,
      minStrokeLength: opts?.minStrokeLength,
      maxStrokes: opts?.maxStrokes,
      inkColor: opts?.inkColor,
    },
    scaled.rgba,
  );
}
