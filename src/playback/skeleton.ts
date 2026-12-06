import fitCurve from "fit-curve";
import simplify from "simplify-js";
import TraceSkeleton from "skeleton-tracing-js";
import type { Point2D, Rect2D } from "@/types/comic";
import type { CubicBezierSegment, TracedStroke } from "@/types/playback";
import {
  computeStructureTensor,
  downscaleRgba,
  gaussianBlur,
  rgbaToGrayscale,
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
  /** Ramer-Douglas-Peucker tolerance in source image pixels. Default: 1.25. */
  simplifyTolerance?: number;
  /** Cubic Bézier fitting max squared-error tolerance in source image pixels. Default: 2.2. */
  fitMaxError?: number;
  /** Minimum polyline length in analysis pixels (scaled to 384px space). Default: 14. */
  minStrokeLength?: number;
  /** Salience-ranked cap on emitted strokes per panel (40..180). Default: 140. */
  maxStrokes?: number;
  /** Optional override ink color (hex/CSS). Defaults to sampled ink or "#18181b". */
  inkColor?: string;
}

export interface Stage1EdgeField {
  width: number;
  height: number;
  rgba: Uint8Array;
  smooth: Float32Array;
  tx: Float32Array;
  ty: Float32Array;
  nx: Float32Array;
  ny: Float32Array;
  coherence: Float32Array;
  gradientMag: Float32Array;
  edgeStrength: Float32Array;
  nms: Float32Array;
  tHigh: number;
  tLow: number;
}

export const DEFAULT_ETF_ANALYSIS_SIDE = 384;

const DEFAULT_SIMPLIFY_TOLERANCE = 1.25;
const DEFAULT_FIT_MAX_ERROR = 2.2;
const DEFAULT_MIN_STROKE_LENGTH_AT_384 = 14;
const DEFAULT_LEGACY_MIN_STROKE_LENGTH = 6;
const DEFAULT_MAX_STROKES = 140;
const DEFAULT_INK_COLOR = "#18181b";
const DEFAULT_LUT_SAMPLES = 32;
// Split polyline chains at sharp corners (> 60 degrees, cos(60deg) = 0.5)
const CORNER_COS_THRESHOLD = 0.5;
const TWO_OPT_WINDOW = 12;
const TWO_OPT_PASSES = 2;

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

function sampleBilinear(
  data: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
): number {
  const cx = clamp(x, 0, width - 1);
  const cy = clamp(y, 0, height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = x0 + 1 < width ? x0 + 1 : x0;
  const y1 = y0 + 1 < height ? y0 + 1 : y0;
  const fx = cx - x0;
  const fy = cy - y0;
  const row0 = y0 * width;
  const row1 = y1 * width;
  const v00 = data[row0 + x0];
  const v10 = data[row0 + x1];
  const v01 = data[row1 + x0];
  const v11 = data[row1 + x1];
  const top = v00 + (v10 - v00) * fx;
  const bot = v01 + (v11 - v01) * fx;
  return top + (bot - top) * fy;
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
 * Splits a simplified polyline into smooth sub-chains at sharp corners (> 60 deg) so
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
 * Optimizes stroke traversal order within a single tier:
 * 1. Greedy nearest-neighbor with mild top-down LTR bias & optimal initial orientation
 * 2. Windowed 2-opt (window = 12, 2 passes) reversing sub-chains + their internal orientations
 * 3. Exact O(N) 2-state Viterbi DP selecting the globally minimum-jump orientation per stroke
 */
function orderTierOptimized(
  tier: TracedStroke[],
  startAnchor: Point2D,
  bounds: Rect2D,
): { ordered: TracedStroke[]; endAnchor: Point2D } {
  const n = tier.length;
  if (n === 0) {
    return { ordered: [], endAnchor: startAnchor };
  }
  if (n === 1) {
    const only = tier[0];
    const s = strokeStartPoint(only);
    const e = strokeEndPoint(only);
    const ds = Math.hypot(s.x - startAnchor.x, s.y - startAnchor.y);
    const de = Math.hypot(e.x - startAnchor.x, e.y - startAnchor.y);
    const chosen = de < ds ? reverseStroke(only) : only;
    return { ordered: [chosen], endAnchor: strokeEndPoint(chosen) };
  }

  // 1. Greedy nearest-neighbor with mild top-down LTR bias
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
      const entryPt = useRev ? ep : sp;
      const ltrBias =
        (entryPt.y - bounds.y) * 0.08 + (entryPt.x - bounds.x) * 0.025;
      const score = dist + ltrBias;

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

  // 2. Windowed 2-opt (window = 12, 2 passes)
  // Reversing slice [i..j] AND reversing every stroke inside [i..j] preserves all internal jump lengths
  // so only the two boundary jumps change (O(1) evaluation!).
  for (let pass = 0; pass < TWO_OPT_PASSES; pass++) {
    let improved = false;
    for (let i = 0; i < n - 1; i++) {
      const prevPt = i === 0 ? startAnchor : strokeEndPoint(ordered[i - 1]);
      const maxJ = Math.min(n - 1, i + TWO_OPT_WINDOW);
      for (let j = i + 1; j <= maxJ; j++) {
        const sI = strokeStartPoint(ordered[i]);
        const eJ = strokeEndPoint(ordered[j]);
        const hasNext = j + 1 < n;
        const nextPt = hasNext ? strokeStartPoint(ordered[j + 1]) : null;

        const oldCost =
          Math.hypot(sI.x - prevPt.x, sI.y - prevPt.y) +
          (nextPt ? Math.hypot(nextPt.x - eJ.x, nextPt.y - eJ.y) : 0);
        const newCost =
          Math.hypot(eJ.x - prevPt.x, eJ.y - prevPt.y) +
          (nextPt ? Math.hypot(nextPt.x - sI.x, nextPt.y - sI.y) : 0);

        if (newCost + 1e-3 < oldCost) {
          let lo = i;
          let hi = j;
          while (lo < hi) {
            const tmp = ordered[lo];
            ordered[lo] = reverseStroke(ordered[hi]);
            ordered[hi] = reverseStroke(tmp);
            lo++;
            hi--;
          }
          if (lo === hi) {
            ordered[lo] = reverseStroke(ordered[lo]);
          }
          improved = true;
        }
      }
    }
    if (!improved) break;
  }

  // 3. Exact O(N) 2-state Viterbi DP for globally optimal stroke orientations
  const dp0 = new Float64Array(n); // min jump cost ending at stroke k in forward orientation (0)
  const dp1 = new Float64Array(n); // min jump cost ending at stroke k in reversed orientation (1)
  const back0 = new Uint8Array(n);
  const back1 = new Uint8Array(n);

  const s0 = strokeStartPoint(ordered[0]);
  const e0 = strokeEndPoint(ordered[0]);
  dp0[0] = Math.hypot(s0.x - startAnchor.x, s0.y - startAnchor.y);
  dp1[0] = Math.hypot(e0.x - startAnchor.x, e0.y - startAnchor.y);

  for (let k = 1; k < n; k++) {
    const prevS = strokeStartPoint(ordered[k - 1]);
    const prevE = strokeEndPoint(ordered[k - 1]);
    const currS = strokeStartPoint(ordered[k]);
    const currE = strokeEndPoint(ordered[k]);

    // End of (k-1) if fwd is prevE; if rev is prevS
    // Start of k if fwd is currS; if rev is currE
    const c00 = dp0[k - 1] + Math.hypot(currS.x - prevE.x, currS.y - prevE.y);
    const c10 = dp1[k - 1] + Math.hypot(currS.x - prevS.x, currS.y - prevS.y);
    if (c00 <= c10) {
      dp0[k] = c00;
      back0[k] = 0;
    } else {
      dp0[k] = c10;
      back0[k] = 1;
    }

    const c01 = dp0[k - 1] + Math.hypot(currE.x - prevE.x, currE.y - prevE.y);
    const c11 = dp1[k - 1] + Math.hypot(currE.x - prevS.x, currE.y - prevS.y);
    if (c01 <= c11) {
      dp1[k] = c01;
      back1[k] = 0;
    } else {
      dp1[k] = c11;
      back1[k] = 1;
    }
  }

  let state = dp1[n - 1] < dp0[n - 1] ? 1 : 0;
  for (let k = n - 1; k >= 0; k--) {
    if (state === 1) {
      ordered[k] = reverseStroke(ordered[k]);
    }
    state = state === 0 ? back0[k] : back1[k];
  }

  return { ordered, endAnchor: strokeEndPoint(ordered[n - 1]) };
}

function computeOpponentChromaScharr(
  rgba: Uint8Array,
  width: number,
  height: number,
  tx: Float32Array,
  ty: Float32Array,
  nx: Float32Array,
  ny: Float32Array,
  coherence: Float32Array,
  gradientMag: Float32Array,
): Float32Array {
  const count = width * height;
  const chromaGrad = new Float32Array(count);
  if (width < 2 || height < 2 || rgba.length < count * 4) {
    return chromaGrad;
  }

  const rg = new Float32Array(count);
  const by = new Float32Array(count);
  const inv255 = 1 / 255;

  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const a = rgba[p + 3] * inv255;
    if (a <= 0) {
      rg[i] = 0;
      by[i] = 0;
      continue;
    }
    const invA = 1 - a;
    const r = rgba[p] * inv255 * a + invA;
    const g = rgba[p + 1] * inv255 * a + invA;
    const b = rgba[p + 2] * inv255 * a + invA;
    rg[i] = 0.5 * (r - g);
    by[i] = 0.5 * (0.5 * (r + g) - b);
  }

  const maxX = width - 1;
  const maxY = height - 1;
  const inv16 = 1 / 16;

  for (let y = 1; y < maxY; y++) {
    const r0 = y * width;
    const rM = r0 - width;
    const rP = r0 + width;
    for (let x = 1; x < maxX; x++) {
      const rgGx =
        (3 * (rg[rM + x + 1] - rg[rM + x - 1] + rg[rP + x + 1] - rg[rP + x - 1]) +
          10 * (rg[r0 + x + 1] - rg[r0 + x - 1])) *
        inv16;
      const rgGy =
        (3 * (rg[rP + x - 1] - rg[rM + x - 1] + rg[rP + x + 1] - rg[rM + x + 1]) +
          10 * (rg[rP + x] - rg[rM + x])) *
        inv16;

      const byGx =
        (3 * (by[rM + x + 1] - by[rM + x - 1] + by[rP + x + 1] - by[rP + x - 1]) +
          10 * (by[r0 + x + 1] - by[r0 + x - 1])) *
        inv16;
      const byGy =
        (3 * (by[rP + x - 1] - by[rM + x - 1] + by[rP + x + 1] - by[rM + x + 1]) +
          10 * (by[rP + x] - by[rM + x])) *
        inv16;

      const ec = rgGx * rgGx + byGx * byGx;
      const gc = rgGy * rgGy + byGy * byGy;
      const mag = Math.sqrt(ec + gc);
      const idx = r0 + x;
      chromaGrad[idx] = mag;

      // On isoluminant color boundaries where chroma dominates luminance gradient,
      // orient local normal/tangent along the opponent-chroma structure tensor eigenvector
      if (mag * 0.65 > gradientMag[idx] && mag > 0.05) {
        const fc = rgGx * rgGy + byGx * byGy;
        const diff = ec - gc;
        const disc = Math.sqrt(diff * diff + 4 * fc * fc);
        const vx = ec >= gc ? diff + disc : 2 * fc;
        const vy = ec >= gc ? 2 * fc : -diff + disc;
        const vLen = Math.hypot(vx, vy);
        if (vLen > 1e-8) {
          const unx = vx / vLen;
          const uny = vy / vLen;
          nx[idx] = unx;
          ny[idx] = uny;
          tx[idx] = -uny;
          ty[idx] = unx;
          const trace = ec + gc;
          const cCoh = trace > 1e-8 ? clamp(disc / trace, 0, 1) : 0;
          if (cCoh > coherence[idx]) coherence[idx] = cCoh;
        }
      }
    }
  }

  return chromaGrad;
}

/**
 * Stage 1 Front-End:
 * Downscale to `maxAnalysisSide` (default 384px) -> BT.601 grayscale -> Gaussian blur (0.85)
 * -> Structure Tensor ETF (sigma = 1.5) -> combined salience ridge map (darkRidge + coherent grad +
 * opponent-chroma Scharr + alpha-silhouette DoG) -> Bilinear Normal-NMS -> Adaptive p65 hysteresis thresholds.
 */
export function computeStage1EdgeField(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  opts?: { maxAnalysisSide?: number; sensitivity?: number },
): Stage1EdgeField {
  const maxSide = opts?.maxAnalysisSide ?? DEFAULT_ETF_ANALYSIS_SIDE;
  const sensitivity = clamp(opts?.sensitivity ?? 0.5, 0, 1);
  const scaled = downscaleRgba(rgba, width, height, maxSide);
  const w = scaled.width;
  const h = scaled.height;
  const count = w * h;

  if (w < 3 || h < 3 || scaled.rgba.length < count * 4) {
    return {
      width: w,
      height: h,
      rgba: scaled.rgba,
      smooth: new Float32Array(count),
      tx: new Float32Array(count),
      ty: new Float32Array(count),
      nx: new Float32Array(count),
      ny: new Float32Array(count),
      coherence: new Float32Array(count),
      gradientMag: new Float32Array(count),
      edgeStrength: new Float32Array(count),
      nms: new Float32Array(count),
      tHigh: 0.22,
      tLow: 0.092,
    };
  }

  const gray = rgbaToGrayscale(scaled.rgba, w, h);
  const smooth = gaussianBlur(gray, w, h, 0.85);
  const gWide = gaussianBlur(gray, w, h, 1.6);

  const st = computeStructureTensor(smooth, w, h, 1.5);
  const tx = st.tx;
  const ty = st.ty;
  const nx = st.nx;
  const ny = st.ny;
  const coherence = st.coherence;
  const gradientMag = st.gradientMag;

  // Detect alpha silhouette presence (e.g. transparent PNG cutouts)
  let hasTransparent = false;
  let hasOpaque = false;
  for (let i = 0; i < count; i++) {
    const a = scaled.rgba[i * 4 + 3];
    if (a < 245) hasTransparent = true;
    if (a >= 32) hasOpaque = true;
    if (hasTransparent && hasOpaque) break;
  }

  let aSmooth: Float32Array | null = null;
  let aWide: Float32Array | null = null;
  if (hasTransparent && hasOpaque) {
    const alphaF = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      alphaF[i] = scaled.rgba[i * 4 + 3] / 255;
    }
    aSmooth = gaussianBlur(alphaF, w, h, 0.85);
    aWide = gaussianBlur(alphaF, w, h, 1.6);
    const alphaSt = computeStructureTensor(aSmooth, w, h, 1.5);
    for (let i = 0; i < count; i++) {
      if (alphaSt.gradientMag[i] > gradientMag[i]) {
        tx[i] = alphaSt.tx[i];
        ty[i] = alphaSt.ty[i];
        nx[i] = alphaSt.nx[i];
        ny[i] = alphaSt.ny[i];
        coherence[i] = alphaSt.coherence[i];
        gradientMag[i] = alphaSt.gradientMag[i];
      }
    }
  }

  const chromaGrad = computeOpponentChromaScharr(
    scaled.rgba,
    w,
    h,
    tx,
    ty,
    nx,
    ny,
    coherence,
    gradientMag,
  );
  const edgeStrength = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const darkRidge = Math.max(0, gWide[i] - smooth[i]) * 2.2;
    const grad = gradientMag[i] * (0.4 + 0.6 * coherence[i]);
    const chroma = chromaGrad[i] * 0.65;
    let alphaRidge = 0;
    if (aSmooth && aWide && scaled.rgba[i * 4 + 3] >= 32) {
      alphaRidge = Math.max(0, aSmooth[i] - aWide[i]) * 2.2;
    }
    let s = darkRidge > grad ? darkRidge : grad;
    if (chroma > s) s = chroma;
    if (alphaRidge > s) s = alphaRidge;
    edgeStrength[i] = s;
  }

  // Bilinear Non-Maximum Suppression along normal (nx, ny) -> crisp 1px sub-ridge crests
  const nms = new Float32Array(count);
  const hist = new Int32Array(256);
  let nonZeroCount = 0;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const s = edgeStrength[idx];
      if (s <= 1e-4) continue;

      const vnx = nx[idx];
      const vny = ny[idx];
      const sPlus = sampleBilinear(edgeStrength, w, h, x + vnx, y + vny);
      const sMinus = sampleBilinear(edgeStrength, w, h, x - vnx, y - vny);

      // Asymmetric tie-break keeps exactly 1px on flat 2px symmetric line plateaus
      if (s >= sPlus && s > sMinus) {
        nms[idx] = s;
        if (s > 0.01) {
          const bin = Math.min(255, Math.floor(clamp(s, 0, 1) * 255));
          hist[bin]++;
          nonZeroCount++;
        }
      }
    }
  }

  // Adaptive percentile hysteresis (p65 of non-zero NMS)
  let p65 = 0.22;
  if (nonZeroCount > 0) {
    const targetRank = Math.ceil(nonZeroCount * 0.65);
    let acc = 0;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc >= targetRank) {
        p65 = (b + 0.5) / 256;
        break;
      }
    }
  }

  const tHigh = clamp(p65, 0.14, 0.32) * (1.35 - 0.7 * sensitivity);
  const tLow = tHigh * 0.42;

  return {
    width: w,
    height: h,
    rgba: scaled.rgba,
    smooth,
    tx,
    ty,
    nx,
    ny,
    coherence,
    gradientMag,
    edgeStrength,
    nms,
    tHigh,
    tLow,
  };
}

/**
 * Normal-axis local ink width scan in analysis pixels around `(px, py)`.
 */
function scanNormalInkWidthPx(
  field: Stage1EdgeField,
  px: number,
  py: number,
  fallbackNx: number,
  fallbackNy: number,
): number {
  const { width: w, height: h, smooth, edgeStrength, nx, ny } = field;
  const cx = clamp(Math.round(px), 0, w - 1);
  const cy = clamp(Math.round(py), 0, h - 1);
  const idx = cy * w + cx;

  let unx = nx[idx];
  let uny = ny[idx];
  const nMag = Math.hypot(unx, uny);
  if (nMag > 0.5) {
    unx /= nMag;
    uny /= nMag;
  } else {
    unx = fallbackNx;
    uny = fallbackNy;
  }

  const lumCenter = sampleBilinear(smooth, w, h, px, py);
  const lumPlusBg = sampleBilinear(smooth, w, h, px + 4 * unx, py + 4 * uny);
  const lumMinusBg = sampleBilinear(smooth, w, h, px - 4 * unx, py - 4 * uny);
  const lumBg = lumPlusBg > lumMinusBg ? lumPlusBg : lumMinusBg;
  const contrast = lumBg - lumCenter;

  const eCenter = Math.max(0.05, sampleBilinear(edgeStrength, w, h, px, py));
  const useLumMode = contrast >= 0.08;
  const lumThreshold = lumCenter + 0.5 * contrast;
  const edgeThreshold = 0.38 * eCenter;

  let posDist = 0.5;
  for (let step = 0.5; step <= 3.5; step += 0.5) {
    const sx = px + step * unx;
    const sy = py + step * uny;
    const hit = useLumMode
      ? sampleBilinear(smooth, w, h, sx, sy) > lumThreshold
      : sampleBilinear(edgeStrength, w, h, sx, sy) < edgeThreshold;
    if (hit) {
      posDist = step;
      break;
    }
    posDist = step;
  }

  let negDist = 0.5;
  for (let step = 0.5; step <= 3.5; step += 0.5) {
    const sx = px - step * unx;
    const sy = py - step * uny;
    const hit = useLumMode
      ? sampleBilinear(smooth, w, h, sx, sy) > lumThreshold
      : sampleBilinear(edgeStrength, w, h, sx, sy) < edgeThreshold;
    if (hit) {
      negDist = step;
      break;
    }
    negDist = step;
  }

  return clamp(posDist + negDist, 0.8, 5.5);
}

/**
 * Stage 1 Back-End:
 * Bidirectional ETF-coherent ridge chaining -> 3x3 parallel suppression ->
 * length & salience filtering -> simplify (1.25) -> sharp corner split (>60°) ->
 * fit-curve (2.2) + normal-axis ink width scan clamped to [1.0, 4.5]px ->
 * border/structural/detail tiered ordering with greedy NN + windowed 2-opt + Viterbi orientation.
 */
export function chainInkStrokesFromEdgeField(
  field: Stage1EdgeField,
  opts: TraceSkeletonOptions,
): TracedStroke[] {
  const { width: w, height: h, rgba, tx, ty, nms, tHigh, tLow } = field;
  const {
    panelId,
    bounds,
    simplifyTolerance = DEFAULT_SIMPLIFY_TOLERANCE,
    fitMaxError = DEFAULT_FIT_MAX_ERROR,
    maxStrokes = DEFAULT_MAX_STROKES,
    inkColor,
  } = opts;

  const count = w * h;
  if (
    w < 3 ||
    h < 3 ||
    nms.length < count ||
    bounds.width <= 0 ||
    bounds.height <= 0 ||
    maxStrokes <= 0
  ) {
    return [];
  }

  // Scale minimum chain length naturally for canvases smaller than 384px
  const minStrokeLenPx =
    opts.minStrokeLength ??
    Math.max(8, DEFAULT_MIN_STROKE_LENGTH_AT_384 * (Math.max(w, h) / DEFAULT_ETF_ANALYSIS_SIDE));

  // Gather strong seeds (nms >= tHigh) sorted descending by strength
  const seeds: number[] = [];
  for (let i = 0; i < count; i++) {
    if (nms[i] >= tHigh) {
      seeds.push(i);
    }
  }
  if (seeds.length === 0) {
    return [];
  }

  seeds.sort((a, b) => {
    const diff = nms[b] - nms[a];
    return diff !== 0 ? diff : a - b;
  });

  const visited = new Uint8Array(count);
  // Zero-allocation reusable stamp array for local per-chain self-blocking
  const localStamp = new Int32Array(count);
  let stampId = 0;

  const markFootprint3x3 = (cx: number, cy: number): void => {
    const x0 = cx > 0 ? cx - 1 : 0;
    const x1 = cx + 1 < w ? cx + 1 : w - 1;
    const y0 = cy > 0 ? cy - 1 : 0;
    const y1 = cy + 1 < h ? cy + 1 : h - 1;
    for (let y = y0; y <= y1; y++) {
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        visited[row + x] = 1;
      }
    }
  };

  const stampFootprint3x3 = (cx: number, cy: number, mark: number): void => {
    const x0 = cx > 0 ? cx - 1 : 0;
    const x1 = cx + 1 < w ? cx + 1 : w - 1;
    const y0 = cy > 0 ? cy - 1 : 0;
    const y1 = cy + 1 < h ? cy + 1 : h - 1;
    for (let y = y0; y <= y1; y++) {
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        localStamp[row + x] = mark;
      }
    }
  };

  const maxSteps = Math.max(w, h) * 3;

  const traceOneDirection = (
    startX: number,
    startY: number,
    initHx: number,
    initHy: number,
    mark: number,
  ): { pts: Point2D[]; strengthSum: number } => {
    const pts: Point2D[] = [];
    let strengthSum = 0;
    let cx = startX;
    let cy = startY;
    let hx = initHx;
    let hy = initHy;
    const historyX: number[] = [startX];
    const historyY: number[] = [startY];

    for (let step = 0; step < maxSteps; step++) {
      const px = Math.round(cx + 1.5 * hx);
      const py = Math.round(cy + 1.5 * hy);

      const qx0 = px - 2 > 0 ? px - 2 : 0;
      const qx1 = px + 2 < w - 1 ? px + 2 : w - 1;
      const qy0 = py - 2 > 0 ? py - 2 : 0;
      const qy1 = py + 2 < h - 1 ? py + 2 : h - 1;

      let bestScore = -1;
      let bestX = -1;
      let bestY = -1;
      let bestIdx = -1;
      let bestUx = 0;
      let bestUy = 0;
      let bestEtfDot = 0;

      for (let qy = qy0; qy <= qy1; qy++) {
        const row = qy * w;
        const vy = qy - cy;
        for (let qx = qx0; qx <= qx1; qx++) {
          const qIdx = row + qx;
          const qNms = nms[qIdx];
          if (qNms < tLow) continue;
          if (visited[qIdx] !== 0 || localStamp[qIdx] === mark) continue;

          const vx = qx - cx;
          const d2 = vx * vx + vy * vy;
          if (d2 < 0.64 || d2 > 10.24) continue; // d in [0.8, 3.2]
          const d = Math.sqrt(d2);
          const ux = vx / d;
          const uy = vy / d;
          const align = ux * hx + uy * hy;
          if (align < 0.45) continue;

          const etfDot = tx[qIdx] * ux + ty[qIdx] * uy;
          const etfAlign = etfDot < 0 ? -etfDot : etfDot;
          const score =
            (qNms * (0.5 + 0.5 * align) * (0.6 + 0.4 * etfAlign)) /
            (0.6 + 0.4 * d);

          if (score > bestScore) {
            bestScore = score;
            bestX = qx;
            bestY = qy;
            bestIdx = qIdx;
            bestUx = ux;
            bestUy = uy;
            bestEtfDot = etfDot;
          }
        }
      }

      if (bestIdx < 0) break;

      pts.push({ x: bestX, y: bestY });
      strengthSum += nms[bestIdx];
      localStamp[bestIdx] = mark;
      historyX.push(bestX);
      historyY.push(bestY);

      // Delay 3x3 self-blocking by 2 steps so curves advance freely while closed loops self-terminate cleanly
      if (historyX.length >= 3) {
        const lagIdx = historyX.length - 3;
        stampFootprint3x3(historyX[lagIdx], historyY[lagIdx], mark);
      }

      const sign = bestEtfDot >= 0 ? 1 : -1;
      const ex = tx[bestIdx] * sign;
      const ey = ty[bestIdx] * sign;
      const nhx = 0.65 * bestUx + 0.35 * ex;
      const nhy = 0.65 * bestUy + 0.35 * ey;
      const nLen = Math.hypot(nhx, nhy);
      if (nLen > 1e-6) {
        hx = nhx / nLen;
        hy = nhy / nLen;
      } else {
        hx = bestUx;
        hy = bestUy;
      }

      cx = bestX;
      cy = bestY;
    }

    return { pts, strengthSum };
  };

  interface RawChain {
    pts: Point2D[];
    rawLenPx: number;
    avgStrength: number;
  }

  const rawChains: RawChain[] = [];

  for (let s = 0; s < seeds.length; s++) {
    const seedIdx = seeds[s];
    if (visited[seedIdx] !== 0) continue;

    const sx = seedIdx % w;
    const sy = (seedIdx - sx) / w;
    let hx = tx[seedIdx];
    let hy = ty[seedIdx];
    const hLen = Math.hypot(hx, hy);
    if (hLen > 0.5) {
      hx /= hLen;
      hy /= hLen;
    } else {
      hx = 1;
      hy = 0;
    }

    const fwdMark = ++stampId;
    localStamp[seedIdx] = fwdMark;
    const fwd = traceOneDirection(sx, sy, hx, hy, fwdMark);

    const bwdMark = ++stampId;
    localStamp[seedIdx] = bwdMark;
    for (let i = 0; i < fwd.pts.length; i++) {
      const fx = Math.round(fwd.pts[i].x);
      const fy = Math.round(fwd.pts[i].y);
      if (i < 2) {
        localStamp[fy * w + fx] = bwdMark;
      } else {
        stampFootprint3x3(fx, fy, bwdMark);
      }
    }
    const bwd = traceOneDirection(sx, sy, -hx, -hy, bwdMark);

    const chainPts: Point2D[] = [];
    for (let i = bwd.pts.length - 1; i >= 0; i--) {
      chainPts.push(bwd.pts[i]);
    }
    chainPts.push({ x: sx, y: sy });
    for (let i = 0; i < fwd.pts.length; i++) {
      chainPts.push(fwd.pts[i]);
    }

    const rawLenPx = computePolylineLength(chainPts);
    if (rawLenPx < minStrokeLenPx) {
      // Mark only exact pixels visited so short spurs don't suppress valid nearby strokes
      for (let i = 0; i < chainPts.length; i++) {
        visited[Math.round(chainPts[i].y) * w + Math.round(chainPts[i].x)] = 1;
      }
      continue;
    }

    // Accepted ridge: stamp 3x3 visited suppression footprint along entire stroke + midpoints
    for (let i = 0; i < chainPts.length; i++) {
      const px = Math.round(chainPts[i].x);
      const py = Math.round(chainPts[i].y);
      markFootprint3x3(px, py);
      if (i > 0) {
        const mx = Math.round(0.5 * (chainPts[i - 1].x + chainPts[i].x));
        const my = Math.round(0.5 * (chainPts[i - 1].y + chainPts[i].y));
        markFootprint3x3(mx, my);
      }
    }

    const avgStrength =
      (bwd.strengthSum + nms[seedIdx] + fwd.strengthSum) / chainPts.length;
    rawChains.push({ pts: chainPts, rawLenPx, avgStrength });
  }

  if (rawChains.length === 0) {
    return [];
  }

  const scaleX = bounds.width / w;
  const scaleY = bounds.height / h;
  const avgPixelScale = 0.5 * (scaleX + scaleY);
  const maxX = bounds.x + bounds.width;
  const maxY = bounds.y + bounds.height;

  const mapPointToBounds = (pt: Point2D): Point2D => ({
    x: clamp(bounds.x + ((pt.x + 0.5) / w) * bounds.width, bounds.x, maxX),
    y: clamp(bounds.y + ((pt.y + 0.5) / h) * bounds.height, bounds.y, maxY),
  });

  const borderMarginPx = Math.max(4, Math.min(w, h) * 0.045);
  const minBorderSpanPx = Math.min(w, h) * 0.25;

  const candidates: TracedStroke[] = [];

  for (let cIdx = 0; cIdx < rawChains.length; cIdx++) {
    const chain = rawChains[cIdx];
    const simplified = simplifyPolyline(chain.pts, simplifyTolerance, true);
    if (simplified.length < 2) continue;

    const subChains = splitAtSharpCorners(simplified);
    const pixelCubics: RawPixelCubic[] = [];
    for (let sc = 0; sc < subChains.length; sc++) {
      const fitted = fitChainToPixelCubics(subChains[sc], fitMaxError);
      for (let f = 0; f < fitted.length; f++) {
        pixelCubics.push(fitted[f]);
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

      const dx = raw.p3.x - raw.p0.x;
      const dy = raw.p3.y - raw.p0.y;
      const dLen = Math.hypot(dx, dy) || 1;
      const fallbackNx = -dy / dLen;
      const fallbackNy = dx / dLen;

      if (segments.length === 0) {
        const w0Px = scanNormalInkWidthPx(
          field,
          raw.p0.x,
          raw.p0.y,
          fallbackNx,
          fallbackNy,
        );
        widths.push(clamp(w0Px * avgPixelScale, 1.0, 4.5));
        totalVertices++;
        if (
          raw.p0.x <= borderMarginPx ||
          raw.p0.x >= w - 1 - borderMarginPx ||
          raw.p0.y <= borderMarginPx ||
          raw.p0.y >= h - 1 - borderMarginPx
        ) {
          borderVertices++;
        }
      }

      segments.push(seg);
      totalLength += segLen;

      const w3Px = scanNormalInkWidthPx(
        field,
        raw.p3.x,
        raw.p3.y,
        fallbackNx,
        fallbackNy,
      );
      widths.push(clamp(w3Px * avgPixelScale, 1.0, 4.5));
      totalVertices++;
      if (
        raw.p3.x <= borderMarginPx ||
        raw.p3.x >= w - 1 - borderMarginPx ||
        raw.p3.y <= borderMarginPx ||
        raw.p3.y >= h - 1 - borderMarginPx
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
      chain.rawLenPx >= minBorderSpanPx &&
      totalVertices > 0 &&
      borderVertices / totalVertices >= 0.7;

    const salience =
      (isBorder ? 10_000 : 0) +
      totalLength *
        (0.45 + 0.55 * clamp(chain.avgStrength, 0, 1)) *
        (1 + Math.min(avgWidth, 4.5) * 0.14);

    const color = sampleStrokeInkColor(rgba, w, h, simplified, inkColor);

    candidates.push({
      id: `${panelId}:ink:tmp:${cIdx}`,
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

  // Partition: borders -> structural (top 35%) -> details
  const borders: TracedStroke[] = [];
  const interior: TracedStroke[] = [];
  for (let i = 0; i < kept.length; i++) {
    if (kept[i].isBorder) {
      borders.push(kept[i]);
    } else {
      interior.push(kept[i]);
    }
  }

  const structuralCount =
    interior.length > 4
      ? Math.max(1, Math.ceil(interior.length * 0.35))
      : interior.length;
  const structural = interior.slice(0, structuralCount);
  const details = interior.slice(structuralCount);

  let anchor: Point2D = { x: bounds.x, y: bounds.y };

  const borderWalk = orderTierOptimized(borders, anchor, bounds);
  anchor = borderWalk.endAnchor;

  const structuralWalk = orderTierOptimized(structural, anchor, bounds);
  anchor = structuralWalk.endAnchor;

  const detailWalk = orderTierOptimized(details, anchor, bounds);

  const ordered = [
    ...borderWalk.ordered,
    ...structuralWalk.ordered,
    ...detailWalk.ordered,
  ];

  return ordered.map((stroke, idx) => ({
    ...stroke,
    id: `${panelId}:ink:${idx}`,
  }));
}

/**
 * Legacy binary-mask skeleton tracer preserved for backwards compatibility with
 * direct mask-based callers.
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
    minStrokeLength = DEFAULT_LEGACY_MIN_STROKE_LENGTH,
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
        widths.push(clamp((r0 * 2 - 0.5) * avgPixelScale, 1.0, 4.5));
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
      widths.push(clamp((r3 * 2 - 0.5) * avgPixelScale, 1.0, 4.5));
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
      totalLength * (1 + Math.min(avgWidth, 4.5) * 0.15);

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

  candidates.sort((a, b) => b.salience - a.salience);
  const kept =
    candidates.length > maxStrokes
      ? candidates.slice(0, maxStrokes)
      : candidates;

  const borders: TracedStroke[] = [];
  const interior: TracedStroke[] = [];
  for (let i = 0; i < kept.length; i++) {
    if (kept[i].isBorder) {
      borders.push(kept[i]);
    } else {
      interior.push(kept[i]);
    }
  }

  const structuralCount =
    interior.length > 4
      ? Math.max(1, Math.ceil(interior.length * 0.35))
      : interior.length;
  const structural = interior.slice(0, structuralCount);
  const details = interior.slice(structuralCount);

  let anchor: Point2D = { x: bounds.x, y: bounds.y };

  const borderWalk = orderTierOptimized(borders, anchor, bounds);
  anchor = borderWalk.endAnchor;

  const structuralWalk = orderTierOptimized(structural, anchor, bounds);
  anchor = structuralWalk.endAnchor;

  const detailWalk = orderTierOptimized(details, anchor, bounds);

  const ordered = [
    ...borderWalk.ordered,
    ...structuralWalk.ordered,
    ...detailWalk.ordered,
  ];

  return ordered.map((stroke, idx) => ({
    ...stroke,
    id: `${panelId}:ink:${idx}`,
  }));
}

export type ExtractInkStrokesOptions = Omit<
  TraceSkeletonOptions,
  "panelId" | "bounds"
> & {
  xdog?: XDoGOptions;
  sensitivity?: number;
  /** Maximum analysis side in pixels before ETF/NMS chaining. Default: 384. */
  maxAnalysisSide?: number;
};

/**
 * SOTA Direct ETF -> Bilinear Normal-NMS -> Adaptive Hysteresis ->
 * Bidirectional ETF-Coherent Calligraphic Chaining extractor directly from RGBA pixels.
 */
export function extractInkStrokes(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  panelId: string,
  bounds: Rect2D,
  opts?: ExtractInkStrokesOptions,
): TracedStroke[] {
  const field = computeStage1EdgeField(rgba, width, height, {
    maxAnalysisSide: opts?.maxAnalysisSide ?? DEFAULT_ETF_ANALYSIS_SIDE,
    sensitivity: opts?.sensitivity ?? opts?.xdog?.sensitivity ?? 0.5,
  });
  return chainInkStrokesFromEdgeField(field, {
    panelId,
    bounds,
    simplifyTolerance: opts?.simplifyTolerance,
    fitMaxError: opts?.fitMaxError,
    minStrokeLength: opts?.minStrokeLength,
    maxStrokes: opts?.maxStrokes,
    inkColor: opts?.inkColor,
  });
}

/**
 * End-to-end centerline stroke extractor (alias for SOTA `extractInkStrokes`).
 */
export const extractCenterlineStrokes = extractInkStrokes;

/**
 * Convenience alias for tracing panel strokes directly from RGBA pixels.
 */
export const tracePanelStrokes = extractInkStrokes;
