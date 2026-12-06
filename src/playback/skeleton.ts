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
  /** Complex-moment PolyVector junction score J = sqrt(|m4 - m2^2|) in [0..1]. */
  junctionScore?: Float32Array;
  /** Secondary crossing unit tangent x at junctions (J > 0.22). */
  tx2?: Float32Array;
  /** Secondary crossing unit tangent y at junctions (J > 0.22). */
  ty2?: Float32Array;
  /** Secondary direction NMS ridge strength at junctions. */
  nms2?: Float32Array;
  /** Upsampled half-res structure-vs-texture gate W_struct in [0..1]. */
  structGate?: Float32Array;
  /** Upsampled local edge clutter density rho_tex in [0..1]. */
  texDensity?: Float32Array;
}

export const DEFAULT_ETF_ANALYSIS_SIDE = 384;

const DEFAULT_SIMPLIFY_TOLERANCE = 1.25;
const DEFAULT_FIT_MAX_ERROR = 2.2;
const DEFAULT_MIN_STROKE_LENGTH_AT_384 = 14;
const DEFAULT_LEGACY_MIN_STROKE_LENGTH = 6;
const DEFAULT_MAX_STROKES = 140;
const DEFAULT_INK_COLOR = "#18181b";
const DEFAULT_LUT_SAMPLES = 32;
// Split polyline chains at sharp corners (> 58 degrees, cos(58deg) ≈ 0.5299)
const CORNER_COS_THRESHOLD = 0.5299;
const JUNCTION_THRESHOLD = 0.22;
const DIRECTIONAL_BLOCK_COS = 0.78;
const MAX_HERO_MICRO_DETAILS = 22;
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

function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-8) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / denom, 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * O(N) single-pass separable box blur with edge clamping (running sum, row-major vertical pass
 * for CPU cache locality).
 */
function boxBlur1Pass(
  src: Float32Array,
  dst: Float32Array,
  tmp: Float32Array,
  w: number,
  h: number,
  radius: number,
  colSum?: Float32Array,
): void {
  const r = Math.max(1, Math.floor(radius));
  const win = 2 * r + 1;
  const invWin = 1 / win;
  const maxX = w - 1;
  const maxY = h - 1;

  // Horizontal pass (row-major)
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = src[row] * (r + 1);
    for (let k = 1; k <= r; k++) {
      sum += src[row + (k < maxX ? k : maxX)];
    }
    tmp[row] = sum * invWin;
    for (let x = 1; x < w; x++) {
      const addX = x + r <= maxX ? x + r : maxX;
      const remX = x - r - 1 >= 0 ? x - r - 1 : 0;
      sum += src[row + addX] - src[row + remX];
      tmp[row + x] = sum * invWin;
    }
  }

  // Vertical pass (row-major sliding column sums -> linear memory access!)
  const cols = colSum && colSum.length >= w ? colSum : new Float32Array(w);
  for (let x = 0; x < w; x++) {
    cols[x] = tmp[x] * (r + 1);
  }
  for (let k = 1; k <= r; k++) {
    const rowOff = (k < maxY ? k : maxY) * w;
    for (let x = 0; x < w; x++) {
      cols[x] += tmp[rowOff + x];
    }
  }
  for (let x = 0; x < w; x++) {
    dst[x] = cols[x] * invWin;
  }
  for (let y = 1; y < h; y++) {
    const addOff = (y + r <= maxY ? y + r : maxY) * w;
    const remOff = (y - r - 1 >= 0 ? y - r - 1 : 0) * w;
    const dstOff = y * w;
    for (let x = 0; x < w; x++) {
      const v = cols[x] + tmp[addOff + x] - tmp[remOff + x];
      cols[x] = v;
      dst[dstOff + x] = v * invWin;
    }
  }
}

/**
 * Fast 2-pass separable box blur using caller-provided scratch buffers (zero extra allocations).
 */
function boxBlur2PassReusable(
  src: Float32Array,
  dst: Float32Array,
  pass1: Float32Array,
  tmp: Float32Array,
  w: number,
  h: number,
  r1: number,
  r2: number = r1,
  colSum?: Float32Array,
): void {
  const cols = colSum && colSum.length >= w ? colSum : new Float32Array(w);
  boxBlur1Pass(src, pass1, tmp, w, h, r1, cols);
  boxBlur1Pass(pass1, dst, tmp, w, h, r2, cols);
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
  if (chain.length <= 4) {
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
 * Half-res (~192x192) RTV-style Structure-vs-Texture Gate W_struct:
 * Combines signed-cancellation step score S_step = L / (D + 0.015),
 * sign-invariant macro coherence C_macro (sigma ~ 4 full-res),
 * local edge clutter density rho_tex (sigma ~ 5 full-res),
 * and dark ink-core prior D_ink = smoothstep(0.52, 0.24, luma).
 * Suppresses repetitive bricks/foliage/cobblestones ~4x while keeping hero ink crisp.
 */
function computeHalfResStructureGate(
  smooth: Float32Array,
  rawEdge: Float32Array,
  chromaGrad: Float32Array,
  gradientMag: Float32Array,
  coherence: Float32Array,
  alphaRidgeArr: Float32Array | null,
  w: number,
  h: number,
): { structGate: Float32Array; texDensity: Float32Array } {
  const count = w * h;
  const structGate = new Float32Array(count);
  const texDensity = new Float32Array(count);

  if (w < 8 || h < 8) {
    structGate.fill(1);
    return { structGate, texDensity };
  }

  const hw = Math.max(4, w >> 1);
  const hh = Math.max(4, h >> 1);
  const hCount = hw * hh;
  const grayHalf = new Float32Array(hCount);
  const edgeHalf = new Float32Array(hCount);

  // 2x2 box downsample to half-res
  for (let hy = 0; hy < hh; hy++) {
    const sy0 = Math.floor((hy * h) / hh);
    const sy1 = Math.max(sy0 + 1, Math.floor(((hy + 1) * h) / hh));
    const hRow = hy * hw;
    for (let hx = 0; hx < hw; hx++) {
      const sx0 = Math.floor((hx * w) / hw);
      const sx1 = Math.max(sx0 + 1, Math.floor(((hx + 1) * w) / hw));
      let sg = 0;
      let se = 0;
      let n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const sRow = sy * w;
        for (let sx = sx0; sx < sx1; sx++) {
          const idx = sRow + sx;
          sg += smooth[idx];
          se += rawEdge[idx];
          n++;
        }
      }
      const inv = n > 0 ? 1 / n : 0;
      grayHalf[hRow + hx] = sg * inv;
      edgeHalf[hRow + hx] = se * inv;
    }
  }

  // Half-res Scharr gradients + structure tensor raw components
  const gxH = new Float32Array(hCount);
  const gyH = new Float32Array(hCount);
  const gMagH = new Float32Array(hCount);
  const eH = new Float32Array(hCount);
  const fH = new Float32Array(hCount);
  const gH = new Float32Array(hCount);
  const inv16 = 1 / 16;

  for (let y = 1; y < hh - 1; y++) {
    const r0 = y * hw;
    const rM = r0 - hw;
    const rP = r0 + hw;
    for (let x = 1; x < hw - 1; x++) {
      const tl = grayHalf[rM + x - 1];
      const tc = grayHalf[rM + x];
      const tr = grayHalf[rM + x + 1];
      const ml = grayHalf[r0 + x - 1];
      const mr = grayHalf[r0 + x + 1];
      const bl = grayHalf[rP + x - 1];
      const bc = grayHalf[rP + x];
      const br = grayHalf[rP + x + 1];

      const gx = (3 * (tr - tl + br - bl) + 10 * (mr - ml)) * inv16;
      const gy = (3 * (bl - tl + br - tr) + 10 * (bc - tc)) * inv16;
      const idx = r0 + x;
      gxH[idx] = gx;
      gyH[idx] = gy;
      const e = gx * gx;
      const g = gy * gy;
      eH[idx] = e;
      fH[idx] = gx * gy;
      gH[idx] = g;
      gMagH[idx] = Math.sqrt(e + g);
    }
  }

  // 2-pass box blurs at half-res with shared scratch buffers:
  // r=2+2 -> sigma_half = 2.0 (~4.0 full-res); r=2+3 -> sigma_half ~ 2.45 (~4.9 full-res)
  const hPass1 = new Float32Array(hCount);
  const hTmp = new Float32Array(hCount);
  const blurGx = new Float32Array(hCount);
  const blurGy = new Float32Array(hCount);
  const blurGMag = new Float32Array(hCount);
  const blurE = new Float32Array(hCount);
  const blurF = new Float32Array(hCount);
  const blurG = new Float32Array(hCount);
  const rhoTexHalf = new Float32Array(hCount);

  boxBlur2PassReusable(gxH, blurGx, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(gyH, blurGy, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(gMagH, blurGMag, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(eH, blurE, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(fH, blurF, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(gH, blurG, hPass1, hTmp, hw, hh, 2, 2);
  boxBlur2PassReusable(edgeHalf, rhoTexHalf, hPass1, hTmp, hw, hh, 2, 3);

  const sStepHalf = new Float32Array(hCount);
  const cMacroHalf = new Float32Array(hCount);
  for (let i = 0; i < hCount; i++) {
    const L = Math.hypot(blurGx[i], blurGy[i]);
    const D = blurGMag[i];
    sStepHalf[i] = clamp(L / (D + 0.015), 0, 1);

    const e = blurE[i];
    const f = blurF[i];
    const g = blurG[i];
    const trace = e + g;
    if (trace > 1e-7) {
      const diff = e - g;
      const disc = Math.sqrt(diff * diff + 4 * f * f);
      cMacroHalf[i] = clamp(disc / trace, 0, 1);
    }
  }

  // Bilinearly upsample to full-res and combine with dark ink-core prior + chroma/alpha protection
  const scaleX = hw / w;
  const scaleY = hh / h;
  for (let y = 0; y < h; y++) {
    const hy = clamp((y + 0.5) * scaleY - 0.5, 0, hh - 1);
    const y0 = Math.floor(hy);
    const y1 = y0 + 1 < hh ? y0 + 1 : y0;
    const fy = hy - y0;
    const hRow0 = y0 * hw;
    const hRow1 = y1 * hw;
    const dstRow = y * w;

    for (let x = 0; x < w; x++) {
      const hx = clamp((x + 0.5) * scaleX - 0.5, 0, hw - 1);
      const x0 = Math.floor(hx);
      const x1 = x0 + 1 < hw ? x0 + 1 : x0;
      const fx = hx - x0;

      const i00 = hRow0 + x0;
      const i10 = hRow0 + x1;
      const i01 = hRow1 + x0;
      const i11 = hRow1 + x1;

      const sStep =
        (sStepHalf[i00] + (sStepHalf[i10] - sStepHalf[i00]) * fx) * (1 - fy) +
        (sStepHalf[i01] + (sStepHalf[i11] - sStepHalf[i01]) * fx) * fy;
      const cMacro =
        (cMacroHalf[i00] + (cMacroHalf[i10] - cMacroHalf[i00]) * fx) * (1 - fy) +
        (cMacroHalf[i01] + (cMacroHalf[i11] - cMacroHalf[i01]) * fx) * fy;
      const rhoTex =
        (rhoTexHalf[i00] + (rhoTexHalf[i10] - rhoTexHalf[i00]) * fx) * (1 - fy) +
        (rhoTexHalf[i01] + (rhoTexHalf[i11] - rhoTexHalf[i01]) * fx) * fy;

      const idx = dstRow + x;
      texDensity[idx] = rhoTex;

      const dInk = smoothstep(0.52, 0.24, smooth[idx]);
      const inkSupport = dInk * (0.45 + 0.55 * cMacro);
      const stepCoh = 0.42 * sStep + 0.58 * cMacro;
      let structCore = sStep > stepCoh ? sStep : stepCoh;
      if (inkSupport > structCore) structCore = inkSupport;

      // Preserve clean isoluminant chroma boundaries and alpha cutouts
      const chroma = chromaGrad[idx] * 0.65;
      if (chroma > gradientMag[idx] * (0.4 + 0.6 * coherence[idx]) && chroma > 0.05) {
        if (coherence[idx] > structCore) structCore = coherence[idx];
      }
      if (alphaRidgeArr && alphaRidgeArr[idx] > 0.06) {
        structCore = 1.0;
      }

      // Penalize dense repetitive background texture (~4x suppression when cluttered & non-hero)
      const clutterMask = smoothstep(0.12, 0.3, rhoTex);
      const clutterGate = 1 - 0.82 * clutterMask * (1 - 0.55 * dInk * cMacro);

      structGate[idx] = clamp(0.16 + 0.84 * structCore * clutterGate, 0.16, 1.0);
    }
  }

  return { structGate, texDensity };
}

/**
 * Closed-form Complex-Moment 2-Direction PolyVector Frame Field:
 * Smooths 2-fold (t^2) and 4-fold (t^4) complex moments with separable 2-pass blur (sigma ~ 2.2).
 * Junction score J = sqrt(|m4 - m2^2|). Where J > 0.22, recovers both crossing unit tangents {u, v}
 * in exact closed form via chord-circle intersection of m2 along sqrt(m4 - m2^2).
 */
function computePolyVectorFrameField(
  tx: Float32Array,
  ty: Float32Array,
  nx: Float32Array,
  ny: Float32Array,
  coherence: Float32Array,
  edgeStrength: Float32Array,
  w: number,
  h: number,
): { junctionScore: Float32Array; tx2: Float32Array; ty2: Float32Array } {
  const count = w * h;
  const junctionScore = new Float32Array(count);
  const tx2 = new Float32Array(count);
  const ty2 = new Float32Array(count);

  if (w < 4 || h < 4) {
    return { junctionScore, tx2, ty2 };
  }

  const wc2 = new Float32Array(count);
  const ws2 = new Float32Array(count);
  const wc4 = new Float32Array(count);
  const ws4 = new Float32Array(count);
  const wt = new Float32Array(count);

  // Weight only real edge pixels (e^2 * coherence) so flat-region gradient noise never pollutes junctions
  for (let i = 0; i < count; i++) {
    const e = edgeStrength[i];
    if (e <= 0.045) continue;
    const coh = coherence[i];
    if (coh <= 0.15) continue;
    const wgt = e * e * coh;
    const txi = tx[i];
    const tyi = ty[i];
    const c2 = txi * txi - tyi * tyi;
    const s2 = 2 * txi * tyi;
    const c4 = c2 * c2 - s2 * s2;
    const s4 = 2 * c2 * s2;
    wc2[i] = wgt * c2;
    ws2[i] = wgt * s2;
    wc4[i] = wgt * c4;
    ws4[i] = wgt * s4;
    wt[i] = wgt;
  }

  // 2-pass separable box blur reusing shared scratch buffers (r=2, r=1 -> tight 7x7 support)
  const pPass1 = new Float32Array(count);
  const pTmp = new Float32Array(count);
  const sc2 = new Float32Array(count);
  const ss2 = new Float32Array(count);
  const sc4 = new Float32Array(count);
  const ss4 = new Float32Array(count);
  const sw = new Float32Array(count);
  boxBlur2PassReusable(wc2, sc2, pPass1, pTmp, w, h, 2, 1);
  boxBlur2PassReusable(ws2, ss2, pPass1, pTmp, w, h, 2, 1);
  boxBlur2PassReusable(wc4, sc4, pPass1, pTmp, w, h, 2, 1);
  boxBlur2PassReusable(ws4, ss4, pPass1, pTmp, w, h, 2, 1);
  boxBlur2PassReusable(wt, sw, pPass1, pTmp, w, h, 2, 1);

  for (let i = 0; i < count; i++) {
    if (edgeStrength[i] <= 0.045) continue;
    const wSum = sw[i];
    if (wSum <= 1e-4) continue;
    const invW = 1 / wSum;
    const m2x = sc2[i] * invW;
    const m2y = ss2[i] * invW;
    const m4x = sc4[i] * invW;
    const m4y = ss4[i] * invW;

    // m4 - m2^2 = p(1-p)(u2 - v2)^2
    const dx = m4x - (m2x * m2x - m2y * m2y);
    const dy = m4y - 2 * m2x * m2y;
    const diffMag = Math.hypot(dx, dy);
    const J = clamp(Math.sqrt(diffMag), 0, 1);
    junctionScore[i] = J;

    if (J > JUNCTION_THRESHOLD && diffMag > 1e-6) {
      // Chord unit direction dHat = sqrt(m4 - m2^2) / |sqrt(m4 - m2^2)|
      const halfPhi = 0.5 * Math.atan2(dy, dx);
      const dirX = Math.cos(halfPhi);
      const dirY = Math.sin(halfPhi);

      // Chord-circle intersection: |m2 + s * dHat|^2 = 1
      const m2Sq = m2x * m2x + m2y * m2y;
      const bProj = m2x * dirX + m2y * dirY;
      const cVal = m2Sq < 1 ? m2Sq - 1 : 0;
      const disc = Math.sqrt(Math.max(0, bProj * bProj - cVal));
      const sPlus = -bProj + disc;
      const sMinus = -bProj - disc;

      const u2x = m2x + sPlus * dirX;
      const u2y = m2y + sPlus * dirY;
      const v2x = m2x + sMinus * dirX;
      const v2y = m2y + sMinus * dirY;

      const angU = 0.5 * Math.atan2(u2y, u2x);
      const angV = 0.5 * Math.atan2(v2y, v2x);
      const ux = Math.cos(angU);
      const uy = Math.sin(angU);
      const vx = Math.cos(angV);
      const vy = Math.sin(angV);

      // Require crossing directions to be genuinely distinct (>= 32 deg apart, |cos| <= 0.85)
      if (Math.abs(ux * vx + uy * vy) > 0.85) {
        junctionScore[i] = 0;
        continue;
      }

      // Keep whichever recovered tangent aligns closer to local ETF as primary, other as secondary
      const dotU = Math.abs(ux * tx[i] + uy * ty[i]);
      const dotV = Math.abs(vx * tx[i] + vy * ty[i]);
      if (dotU >= dotV) {
        tx[i] = ux;
        ty[i] = uy;
        nx[i] = -uy;
        ny[i] = ux;
        tx2[i] = vx;
        ty2[i] = vy;
      } else {
        tx[i] = vx;
        ty[i] = vy;
        nx[i] = -vy;
        ny[i] = vx;
        tx2[i] = ux;
        ty2[i] = uy;
      }
    }
  }

  return { junctionScore, tx2, ty2 };
}

/**
 * Stage 1 Front-End:
 * Downscale to `maxAnalysisSide` (default 384px) -> BT.601 grayscale -> Gaussian blur (0.85)
 * -> Structure Tensor ETF (sigma = 1.5) -> combined salience ridge map (darkRidge + coherent grad +
 * opponent-chroma Scharr + alpha-silhouette DoG) -> Half-Res Structure-vs-Texture Gate W_struct ->
 * Closed-Form Complex-Moment 2-Direction PolyVector Frame Field -> 2-Direction Normal-NMS ->
 * Adaptive p65 hysteresis thresholds.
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
      junctionScore: new Float32Array(count),
      tx2: new Float32Array(count),
      ty2: new Float32Array(count),
      nms2: new Float32Array(count),
      structGate: new Float32Array(count).fill(1),
      texDensity: new Float32Array(count),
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
  let alphaRidgeArr: Float32Array | null = null;
  if (hasTransparent && hasOpaque) {
    const alphaF = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      alphaF[i] = scaled.rgba[i * 4 + 3] / 255;
    }
    aSmooth = gaussianBlur(alphaF, w, h, 0.85);
    aWide = gaussianBlur(alphaF, w, h, 1.6);
    const alphaSt = computeStructureTensor(aSmooth, w, h, 1.5);
    alphaRidgeArr = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      if (alphaSt.gradientMag[i] > gradientMag[i]) {
        tx[i] = alphaSt.tx[i];
        ty[i] = alphaSt.ty[i];
        nx[i] = alphaSt.nx[i];
        ny[i] = alphaSt.ny[i];
        coherence[i] = alphaSt.coherence[i];
        gradientMag[i] = alphaSt.gradientMag[i];
      }
      if (scaled.rgba[i * 4 + 3] >= 32) {
        alphaRidgeArr[i] = Math.max(0, aSmooth[i] - aWide[i]) * 2.2;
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

  const rawEdge = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const darkRidge = Math.max(0, gWide[i] - smooth[i]) * 2.2;
    const grad = gradientMag[i] * (0.4 + 0.6 * coherence[i]);
    const chroma = chromaGrad[i] * 0.65;
    const alphaRidge = alphaRidgeArr ? alphaRidgeArr[i] : 0;
    let s = darkRidge > grad ? darkRidge : grad;
    if (chroma > s) s = chroma;
    if (alphaRidge > s) s = alphaRidge;
    rawEdge[i] = s;
  }

  // 1. Half-res Structure-vs-Texture Gate W_struct
  const { structGate, texDensity } = computeHalfResStructureGate(
    smooth,
    rawEdge,
    chromaGrad,
    gradientMag,
    coherence,
    alphaRidgeArr,
    w,
    h,
  );

  const edgeStrength = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    edgeStrength[i] = rawEdge[i] * structGate[i];
  }

  // 2. Closed-Form Complex-Moment 2-Direction PolyVector Frame Field
  const { junctionScore, tx2, ty2 } = computePolyVectorFrameField(
    tx,
    ty,
    nx,
    ny,
    coherence,
    edgeStrength,
    w,
    h,
  );

  // 3. 2-Direction Bilinear Normal-NMS (prevents T/X/Y crossing blackouts)
  const nms = new Float32Array(count);
  const nms2 = new Float32Array(count);
  const hist = new Int32Array(256);
  let nonZeroCount = 0;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const s = edgeStrength[idx];
      if (s <= 1e-4) continue;

      const isJunc =
        junctionScore[idx] > JUNCTION_THRESHOLD &&
        (tx2[idx] !== 0 || ty2[idx] !== 0);

      if (isJunc) {
        const n1x = -ty[idx];
        const n1y = tx[idx];
        const n2x = -ty2[idx];
        const n2y = tx2[idx];

        const s1Plus = sampleBilinear(edgeStrength, w, h, x + n1x, y + n1y);
        const s1Minus = sampleBilinear(edgeStrength, w, h, x - n1x, y - n1y);
        const max1 = s >= s1Plus * 0.96 && s > s1Minus * 0.96;

        const s2Plus = sampleBilinear(edgeStrength, w, h, x + n2x, y + n2y);
        const s2Minus = sampleBilinear(edgeStrength, w, h, x - n2x, y - n2y);
        const max2 = s >= s2Plus * 0.96 && s > s2Minus * 0.96;

        if (max1 && max2) {
          nms[idx] = s;
          nms2[idx] = s;
        } else if (max1) {
          nms[idx] = s;
        } else if (max2) {
          // Promote active secondary direction to primary so seeding finds it cleanly
          const ox = tx[idx];
          const oy = ty[idx];
          tx[idx] = tx2[idx];
          ty[idx] = ty2[idx];
          nx[idx] = -ty[idx];
          ny[idx] = tx[idx];
          tx2[idx] = ox;
          ty2[idx] = oy;
          nms[idx] = s;
          nms2[idx] = s;
        }

        if (nms[idx] > 0.01) {
          const bin = Math.min(255, Math.floor(clamp(nms[idx], 0, 1) * 255));
          hist[bin]++;
          nonZeroCount++;
        }
      } else {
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
    junctionScore,
    tx2,
    ty2,
    nms2,
    structGate,
    texDensity,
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

interface RawTracedChain {
  pts: Point2D[];
  rawLenPx: number;
  avgStrength: number;
  isHeroDetail?: boolean;
  inkDarkness?: number;
}

/**
 * Refines interior traced ridge vertices perpendicular to local tangent via 3-point
 * parabolic peak fit on `edgeStrength` for sub-pixel smoothness. Skips junction pixels
 * so crossings are never pulled toward the intersecting line.
 */
function refinePolylineParabolic(
  pts: Point2D[],
  edgeStrength: Float32Array,
  junctionScore: Float32Array | undefined,
  w: number,
  h: number,
): Point2D[] {
  const n = pts.length;
  if (n < 3) return pts;

  const out: Point2D[] = new Array(n);
  out[0] = pts[0];
  out[n - 1] = pts[n - 1];

  for (let i = 1; i < n - 1; i++) {
    const curr = pts[i];
    const ix = clamp(Math.round(curr.x), 0, w - 1);
    const iy = clamp(Math.round(curr.y), 0, h - 1);
    if (junctionScore && junctionScore[iy * w + ix] > JUNCTION_THRESHOLD) {
      out[i] = curr;
      continue;
    }

    const prev = pts[i - 1];
    const next = pts[i + 1];
    const tdx = next.x - prev.x;
    const tdy = next.y - prev.y;
    const tLen = Math.hypot(tdx, tdy);
    if (tLen < 1e-4) {
      out[i] = curr;
      continue;
    }

    const lnx = -tdy / tLen;
    const lny = tdx / tLen;
    const e0 = sampleBilinear(edgeStrength, w, h, curr.x, curr.y);
    const eP = sampleBilinear(edgeStrength, w, h, curr.x + lnx, curr.y + lny);
    const eM = sampleBilinear(edgeStrength, w, h, curr.x - lnx, curr.y - lny);
    const denom = 2 * (eM - 2 * e0 + eP);

    if (denom < -1e-5) {
      const delta = clamp((eM - eP) / denom, -0.5, 0.5);
      out[i] = {
        x: clamp(curr.x + delta * lnx, 0, w - 1),
        y: clamp(curr.y + delta * lny, 0, h - 1),
      };
    } else {
      out[i] = curr;
    }
  }

  return out;
}

/**
 * Trims 1–2px noisy hook stubs at open stroke endpoints where the terminal step kinks
 * sharply (> 70 deg) over a very short distance.
 */
function trimEndpointStubs(pts: Point2D[]): Point2D[] {
  if (pts.length <= 4) return pts;
  let start = 0;
  let end = pts.length - 1;

  for (let pass = 0; pass < 2 && end - start >= 4; pass++) {
    const a = pts[start];
    const b = pts[start + 1];
    const c = pts[start + 2];
    const v1x = b.x - a.x;
    const v1y = b.y - a.y;
    const v2x = c.x - b.x;
    const v2y = c.y - b.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 <= 2.4 && l1 > 1e-4 && l2 > 1e-4) {
      const cosA = (v1x * v2x + v1y * v2y) / (l1 * l2);
      if (cosA < 0.35) {
        start++;
      } else {
        break;
      }
    } else {
      break;
    }
  }

  for (let pass = 0; pass < 2 && end - start >= 4; pass++) {
    const a = pts[end - 2];
    const b = pts[end - 1];
    const c = pts[end];
    const v1x = b.x - a.x;
    const v1y = b.y - a.y;
    const v2x = c.x - b.x;
    const v2y = c.y - b.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l2 <= 2.4 && l1 > 1e-4 && l2 > 1e-4) {
      const cosA = (v1x * v2x + v1y * v2y) / (l1 * l2);
      if (cosA < 0.35) {
        end--;
      } else {
        break;
      }
    } else {
      break;
    }
  }

  return start === 0 && end === pts.length - 1 ? pts : pts.slice(start, end + 1);
}

/**
 * Estimates outward unit tangent at start (`isEnd = false`) or end (`isEnd = true`) of a polyline
 * over a ~4px chord window so elastica gap bridging is insensitive to single-pixel jitter.
 */
function estimateOutwardEndTangent(pts: Point2D[], isEnd: boolean): Point2D {
  const n = pts.length;
  if (n < 2) return { x: 1, y: 0 };

  if (!isEnd) {
    const p0 = pts[0];
    let target = pts[1];
    let acc = 0;
    for (let i = 1; i < n; i++) {
      acc += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      target = pts[i];
      if (acc >= 4.0) break;
    }
    const dx = p0.x - target.x;
    const dy = p0.y - target.y;
    const len = Math.hypot(dx, dy);
    return len > 1e-5 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
  }

  const pEnd = pts[n - 1];
  let target = pts[n - 2];
  let acc = 0;
  for (let i = n - 2; i >= 0; i--) {
    acc += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    target = pts[i];
    if (acc >= 4.0) break;
  }
  const dx = pEnd.x - target.x;
  const dy = pEnd.y - target.y;
  const len = Math.hypot(dx, dy);
  return len > 1e-5 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

/**
 * Noris/Favreau spatial-hash elastica gap bridging (R_gap ~ 11px):
 * Merges open endpoints whose outward tangents align smoothly AND whose connecting
 * cubic Hermite arc has raster edge evidence (`bridgeSupport >= 0.55`).
 */
function bridgeElasticaGaps(
  chains: RawTracedChain[],
  edgeStrength: Float32Array,
  smooth: Float32Array,
  tLow: number,
  w: number,
  h: number,
): RawTracedChain[] {
  const n = chains.length;
  if (n < 2) return chains;

  const rGap = clamp(11 * (Math.max(w, h) / DEFAULT_ETF_ANALYSIS_SIDE), 8.5, 12);
  const rGapSq = rGap * rGap;
  const cellSize = Math.max(6, Math.ceil(rGap));

  interface EndpointInfo {
    chainIdx: number;
    isEnd: boolean;
    x: number;
    y: number;
    tx: number;
    ty: number;
  }

  const endpoints: EndpointInfo[] = [];
  const grid = new Map<number, number[]>();

  const cellKey = (cx: number, cy: number): number => ((cy + 16) << 16) | (cx + 16);

  for (let i = 0; i < n; i++) {
    const pts = chains[i].pts;
    if (pts.length < 2) continue;
    // Do not bridge already-closed loops
    const endDist = Math.hypot(
      pts[pts.length - 1].x - pts[0].x,
      pts[pts.length - 1].y - pts[0].y,
    );
    if (chains[i].rawLenPx > 20 && endDist <= Math.max(6, 0.04 * chains[i].rawLenPx)) {
      continue;
    }

    const tStart = estimateOutwardEndTangent(pts, false);
    const tEnd = estimateOutwardEndTangent(pts, true);

    const e0Idx = endpoints.length;
    endpoints.push({
      chainIdx: i,
      isEnd: false,
      x: pts[0].x,
      y: pts[0].y,
      tx: tStart.x,
      ty: tStart.y,
    });
    const k0 = cellKey(Math.floor(pts[0].x / cellSize), Math.floor(pts[0].y / cellSize));
    const b0 = grid.get(k0);
    if (b0) b0.push(e0Idx);
    else grid.set(k0, [e0Idx]);

    const e1Idx = endpoints.length;
    endpoints.push({
      chainIdx: i,
      isEnd: true,
      x: pts[pts.length - 1].x,
      y: pts[pts.length - 1].y,
      tx: tEnd.x,
      ty: tEnd.y,
    });
    const k1 = cellKey(
      Math.floor(pts[pts.length - 1].x / cellSize),
      Math.floor(pts[pts.length - 1].y / cellSize),
    );
    const b1 = grid.get(k1);
    if (b1) b1.push(e1Idx);
    else grid.set(k1, [e1Idx]);
  }

  interface BridgeCandidate {
    epA: number;
    epB: number;
    dist: number;
    cost: number;
  }

  const candidates: BridgeCandidate[] = [];
  const supportThresh = Math.max(0.03, tLow * 0.68);

  for (let a = 0; a < endpoints.length; a++) {
    const ea = endpoints[a];
    const cx = Math.floor(ea.x / cellSize);
    const cy = Math.floor(ea.y / cellSize);

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = grid.get(cellKey(cx + dx, cy + dy));
        if (!bucket) continue;
        for (let bi = 0; bi < bucket.length; bi++) {
          const b = bucket[bi];
          if (b <= a) continue;
          const eb = endpoints[b];
          if (ea.chainIdx === eb.chainIdx) continue;

          const vx = eb.x - ea.x;
          const vy = eb.y - ea.y;
          const d2 = vx * vx + vy * vy;
          if (d2 > rGapSq || d2 < 0.25) continue;

          const dist = Math.sqrt(d2);
          const ux = vx / dist;
          const uy = vy / dist;

          const alignA = ea.tx * ux + ea.ty * uy;
          const alignB = -(eb.tx * ux + eb.ty * uy);
          const mutual = -(ea.tx * eb.tx + ea.ty * eb.ty);

          if (alignA < 0.7 || alignB < 0.7 || mutual < 0.65) continue;

          // Sample cubic Hermite arc connecting (ea, tA) -> (eb, -tB) for raster edge evidence
          const handle = dist * 0.35;
          const p0x = ea.x;
          const p0y = ea.y;
          const c1x = ea.x + ea.tx * handle;
          const c1y = ea.y + ea.ty * handle;
          const c2x = eb.x + eb.tx * handle;
          const c2y = eb.y + eb.ty * handle;
          const p3x = eb.x;
          const p3y = eb.y;
          const nx = -uy;
          const ny = ux;

          const samples = Math.max(4, Math.min(8, Math.ceil(dist)));
          const endLumA = sampleBilinear(smooth, w, h, ea.x, ea.y);
          const endLumB = sampleBilinear(smooth, w, h, eb.x, eb.y);
          const bothDarkInk = endLumA < 0.48 && endLumB < 0.48;
          let supported = 0;
          for (let s = 1; s < samples; s++) {
            const t = s / samples;
            const mt = 1 - t;
            const mt2 = mt * mt;
            const t2 = t * t;
            const hx =
              mt2 * mt * p0x +
              3 * mt2 * t * c1x +
              3 * mt * t2 * c2x +
              t2 * t * p3x;
            const hy =
              mt2 * mt * p0y +
              3 * mt2 * t * c1y +
              3 * mt * t2 * c2y +
              t2 * t * p3y;

            const eMid = sampleBilinear(edgeStrength, w, h, hx, hy);
            const ePos = sampleBilinear(edgeStrength, w, h, hx + 0.75 * nx, hy + 0.75 * ny);
            const eNeg = sampleBilinear(edgeStrength, w, h, hx - 0.75 * nx, hy - 0.75 * ny);
            const eBest = Math.max(eMid, ePos, eNeg);
            const inkCoreOk =
              bothDarkInk && sampleBilinear(smooth, w, h, hx, hy) < 0.46;
            if (eBest >= supportThresh || inkCoreOk) {
              supported++;
            }
          }

          const bridgeSupport = supported / Math.max(1, samples - 1);
          if (bridgeSupport < 0.55) continue;

          const cost =
            (1 - alignA) +
            (1 - alignB) +
            0.035 * dist -
            0.35 * bridgeSupport;
          candidates.push({ epA: a, epB: b, dist, cost });
        }
      }
    }
  }

  if (candidates.length === 0) return chains;
  candidates.sort((c1, c2) => c1.cost - c2.cost);

  // Track which endpoints are already consumed and current chain ownership via union-find + active deque
  const epUsed = new Uint8Array(endpoints.length);
  const alive = new Uint8Array(n);
  alive.fill(1);

  // Map each chain id to its current live merged chain record
  const mergedPts: Point2D[][] = chains.map((c) => c.pts.slice());
  const mergedStrSum: number[] = chains.map((c) => c.avgStrength * c.pts.length);
  const mergedHero: boolean[] = chains.map((c) => Boolean(c.isHeroDetail));
  // Track where each original endpoint currently sits (which live chain & whether it is still at start or end)
  const epLiveChain = new Int32Array(endpoints.length);
  const epAtEnd = new Uint8Array(endpoints.length);
  for (let i = 0; i < endpoints.length; i++) {
    epLiveChain[i] = endpoints[i].chainIdx;
    epAtEnd[i] = endpoints[i].isEnd ? 1 : 0;
  }
  // Map live chain -> [startEpIdx, endEpIdx] (-1 if none)
  const chainStartEp = new Int32Array(n).fill(-1);
  const chainEndEp = new Int32Array(n).fill(-1);
  for (let i = 0; i < endpoints.length; i++) {
    if (endpoints[i].isEnd) chainEndEp[endpoints[i].chainIdx] = i;
    else chainStartEp[endpoints[i].chainIdx] = i;
  }

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    if (epUsed[cand.epA] !== 0 || epUsed[cand.epB] !== 0) continue;

    const cA = epLiveChain[cand.epA];
    const cB = epLiveChain[cand.epB];
    if (cA === cB || alive[cA] === 0 || alive[cB] === 0) continue;

    // Orient cA so cand.epA is at the END of cA
    if (epAtEnd[cand.epA] === 0) {
      mergedPts[cA].reverse();
      const sEp = chainStartEp[cA];
      const eEp = chainEndEp[cA];
      chainStartEp[cA] = eEp;
      chainEndEp[cA] = sEp;
      if (sEp >= 0) epAtEnd[sEp] = 1;
      if (eEp >= 0) epAtEnd[eEp] = 0;
    }

    // Orient cB so cand.epB is at the START of cB
    if (epAtEnd[cand.epB] === 1) {
      mergedPts[cB].reverse();
      const sEp = chainStartEp[cB];
      const eEp = chainEndEp[cB];
      chainStartEp[cB] = eEp;
      chainEndEp[cB] = sEp;
      if (sEp >= 0) epAtEnd[sEp] = 1;
      if (eEp >= 0) epAtEnd[eEp] = 0;
    }

    // Insert 1 smooth Hermite midpoint if gap > 3px
    if (cand.dist > 3.0) {
      const ea = endpoints[cand.epA];
      const eb = endpoints[cand.epB];
      const handleLen = cand.dist * 0.35;
      const mx =
        0.125 * (ea.x + eb.x) +
        0.375 * (ea.x + ea.tx * handleLen + eb.x + eb.tx * handleLen);
      const my =
        0.125 * (ea.y + eb.y) +
        0.375 * (ea.y + ea.ty * handleLen + eb.y + eb.ty * handleLen);
      mergedPts[cA].push({
        x: clamp(mx, 0, w - 1),
        y: clamp(my, 0, h - 1),
      });
    }

    const ptsB = mergedPts[cB];
    for (let k = 0; k < ptsB.length; k++) {
      mergedPts[cA].push(ptsB[k]);
    }
    mergedStrSum[cA] += mergedStrSum[cB];
    mergedHero[cA] = mergedHero[cA] || mergedHero[cB];
    alive[cB] = 0;

    epUsed[cand.epA] = 1;
    epUsed[cand.epB] = 1;

    const newEndEp = chainEndEp[cB];
    chainEndEp[cA] = newEndEp;
    if (newEndEp >= 0) {
      epLiveChain[newEndEp] = cA;
      epAtEnd[newEndEp] = 1;
    }
  }

  const out: RawTracedChain[] = [];
  for (let i = 0; i < n; i++) {
    if (alive[i] === 0) continue;
    const pts = mergedPts[i];
    const rawLenPx = computePolylineLength(pts);
    out.push({
      pts,
      rawLenPx,
      avgStrength: mergedStrSum[i] / Math.max(1, pts.length),
      ...(mergedHero[i] ? { isHeroDetail: true } : {}),
    });
  }
  return out;
}

/**
 * Pre-RDP Sliding-Chord Corner Pinning:
 * Detects sharp turning angles (> 58 deg) on the dense raw polyline over a ~3px chord span
 * and splits into pinned sub-polylines BEFORE Ramer-Douglas-Peucker simplification so crisp
 * comic corners (chins, collars, roofs, boxes) stay razor-sharp.
 */
function pinSharpCornersBeforeRdp(pts: Point2D[]): Point2D[][] {
  const n = pts.length;
  if (n < 7) return [pts];

  // Build cumulative arc lengths for exact ~3px chord lookback/lookahead
  const cumLen = new Float32Array(n);
  for (let i = 1; i < n; i++) {
    cumLen[i] =
      cumLen[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  if (cumLen[n - 1] < 8) return [pts];

  const spanPx = 3.0;
  const cornerScore = new Float32Array(n);

  let lo = 0;
  let hi = 0;
  for (let i = 2; i < n - 2; i++) {
    const s = cumLen[i];
    if (s < spanPx || cumLen[n - 1] - s < spanPx) continue;
    while (lo + 1 < i && s - cumLen[lo + 1] >= spanPx) lo++;
    if (hi < i) hi = i;
    while (hi + 1 < n && cumLen[hi] - s < spanPx) hi++;

    const v1x = pts[i].x - pts[lo].x;
    const v1y = pts[i].y - pts[lo].y;
    const v2x = pts[hi].x - pts[i].x;
    const v2y = pts[hi].y - pts[i].y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 > 1.5 && l2 > 1.5) {
      const cosA = (v1x * v2x + v1y * v2y) / (l1 * l2);
      if (cosA < CORNER_COS_THRESHOLD) {
        cornerScore[i] = CORNER_COS_THRESHOLD - cosA;
      }
    }
  }

  // Non-maximum suppression of corner peaks within ±3px
  const splitIndices: number[] = [];
  for (let i = 2; i < n - 2; i++) {
    const sc = cornerScore[i];
    if (sc <= 0) continue;
    let isPeak = true;
    for (let j = i - 1; j >= 0 && cumLen[i] - cumLen[j] <= 3.5; j--) {
      if (cornerScore[j] > sc) {
        isPeak = false;
        break;
      }
    }
    if (!isPeak) continue;
    for (let j = i + 1; j < n && cumLen[j] - cumLen[i] <= 3.5; j++) {
      if (cornerScore[j] >= sc) {
        isPeak = false;
        break;
      }
    }
    if (isPeak) {
      splitIndices.push(i);
    }
  }

  if (splitIndices.length === 0) return [pts];

  const subChains: Point2D[][] = [];
  let start = 0;
  for (let k = 0; k < splitIndices.length; k++) {
    const idx = splitIndices[k];
    if (idx > start) {
      subChains.push(pts.slice(start, idx + 1));
      start = idx;
    }
  }
  if (start < n - 1) {
    subChains.push(pts.slice(start));
  }
  return subChains.length > 0 ? subChains : [pts];
}

// ============================================================================
// Part B: Fu et al. (SIGGRAPH Asia 2011) + Van Sommers (1984) Semantic Ordering
// ============================================================================

interface StrokeMeta {
  idx: number;
  stroke: TracedStroke;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  area: number;
  chordLen: number;
  straightness: number;
  isBridge: boolean;
  inkDarkness: number;
  samples: Point2D[];
}

function parseHexDarkness(hex: string): number {
  if (!hex || hex.length < 7 || hex[0] !== "#") return 0.85;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return 0.85;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return clamp(1 - lum, 0, 1);
}

function buildStrokeMeta(stroke: TracedStroke, idx: number, bounds: Rect2D): StrokeMeta {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const segs = stroke.segments;
  const samples: Point2D[] = [];

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const pts = [s.p0, s.c1, s.c2, s.p3];
    for (let k = 0; k < 4; k++) {
      const p = pts[k];
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    if (i === 0) samples.push(s.p0);
    samples.push(evalCubicPoint(s, 0.5));
    samples.push(s.p3);
  }

  // Downsample to at most 7 representative points for fast pairwise proximity checks
  let compactSamples = samples;
  if (samples.length > 7) {
    compactSamples = [];
    for (let k = 0; k < 7; k++) {
      compactSamples.push(samples[Math.floor((k * (samples.length - 1)) / 6)]);
    }
  }

  const sp = segs[0].p0;
  const ep = segs[segs.length - 1].p3;
  const chordLen = Math.hypot(ep.x - sp.x, ep.y - sp.y);
  const straightness = chordLen / Math.max(1e-4, stroke.totalLength);
  const maxDim = Math.max(bounds.width, bounds.height);
  const isBridge =
    !stroke.isBorder &&
    !stroke.isHeroDetail &&
    straightness > 0.9 &&
    chordLen > 0.32 * maxDim;

  const w = Math.max(0, maxX - minX);
  const h = Math.max(0, maxY - minY);

  return {
    idx,
    stroke,
    minX,
    minY,
    maxX,
    maxY,
    w,
    h,
    cx: 0.5 * (minX + maxX),
    cy: 0.5 * (minY + maxY),
    area: w * h,
    chordLen,
    straightness,
    isBridge,
    inkDarkness: parseHexDarkness(stroke.color),
    samples: compactSamples,
  };
}

function minStrokeMetaDistSq(a: StrokeMeta, b: StrokeMeta, limit: number): number {
  // Fast padded AABB rejection
  const dxBox =
    a.maxX < b.minX ? b.minX - a.maxX : b.maxX < a.minX ? a.minX - b.maxX : 0;
  if (dxBox > limit) return Infinity;
  const dyBox =
    a.maxY < b.minY ? b.minY - a.maxY : b.maxY < a.minY ? a.minY - b.maxY : 0;
  if (dyBox > limit) return Infinity;

  let bestSq = Infinity;
  const sa = a.samples;
  const sb = b.samples;
  for (let i = 0; i < sa.length; i++) {
    const ax = sa[i].x;
    const ay = sa[i].y;
    for (let j = 0; j < sb.length; j++) {
      const dx = ax - sb[j].x;
      const dy = ay - sb[j].y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestSq) bestSq = d2;
    }
  }
  return bestSq;
}

function strokeExitTangent(stroke: TracedStroke): Point2D {
  return evalCubicUnitTangent(stroke.segments[stroke.segments.length - 1], 1);
}

function strokeEntryTangent(stroke: TracedStroke): Point2D {
  return evalCubicUnitTangent(stroke.segments[0], 0);
}

/**
 * Van Sommers (1984) motor-direction preference penalty:
 * Humans draw preferentially top-to-bottom (dy >= 0) and left-to-right (dx >= 0).
 * Mild penalty ensures pen-jump minimization still dominates while naturally orienting
 * standalone or ambiguous strokes in natural drawing direction.
 */
function vanSommersMotorPenalty(start: Point2D, end: Point2D): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return 0;
  let penalty = 0;
  if (dy < -0.25 * len) penalty += 0.12 * -dy;
  if (dx < -0.25 * len) penalty += 0.08 * -dx;
  return penalty;
}

/**
 * Runs exact O(N) 2-state Viterbi DP with Van Sommers motor-direction bias
 * to pick globally optimal forward/reversed stroke orientations.
 */
function applyVanSommersViterbiOrientation(
  ordered: TracedStroke[],
  startAnchor: Point2D,
): TracedStroke[] {
  const n = ordered.length;
  if (n === 0) return ordered;
  if (n === 1) {
    const s = strokeStartPoint(ordered[0]);
    const e = strokeEndPoint(ordered[0]);
    const cFwd =
      Math.hypot(s.x - startAnchor.x, s.y - startAnchor.y) +
      vanSommersMotorPenalty(s, e);
    const cRev =
      Math.hypot(e.x - startAnchor.x, e.y - startAnchor.y) +
      vanSommersMotorPenalty(e, s);
    return [cRev < cFwd ? reverseStroke(ordered[0]) : ordered[0]];
  }

  const dp0 = new Float64Array(n);
  const dp1 = new Float64Array(n);
  const back0 = new Uint8Array(n);
  const back1 = new Uint8Array(n);

  const s0 = strokeStartPoint(ordered[0]);
  const e0 = strokeEndPoint(ordered[0]);
  dp0[0] =
    Math.hypot(s0.x - startAnchor.x, s0.y - startAnchor.y) +
    vanSommersMotorPenalty(s0, e0);
  dp1[0] =
    Math.hypot(e0.x - startAnchor.x, e0.y - startAnchor.y) +
    vanSommersMotorPenalty(e0, s0);

  for (let k = 1; k < n; k++) {
    const prevS = strokeStartPoint(ordered[k - 1]);
    const prevE = strokeEndPoint(ordered[k - 1]);
    const currS = strokeStartPoint(ordered[k]);
    const currE = strokeEndPoint(ordered[k]);

    const motorFwd = vanSommersMotorPenalty(currS, currE);
    const motorRev = vanSommersMotorPenalty(currE, currS);

    const c00 = dp0[k - 1] + Math.hypot(currS.x - prevE.x, currS.y - prevE.y) + motorFwd;
    const c10 = dp1[k - 1] + Math.hypot(currS.x - prevS.x, currS.y - prevS.y) + motorFwd;
    if (c00 <= c10) {
      dp0[k] = c00;
      back0[k] = 0;
    } else {
      dp0[k] = c10;
      back0[k] = 1;
    }

    const c01 = dp0[k - 1] + Math.hypot(currE.x - prevE.x, currE.y - prevE.y) + motorRev;
    const c11 = dp1[k - 1] + Math.hypot(currE.x - prevS.x, currE.y - prevS.y) + motorRev;
    if (c01 <= c11) {
      dp1[k] = c01;
      back1[k] = 0;
    } else {
      dp1[k] = c11;
      back1[k] = 1;
    }
  }

  const result = ordered.slice();
  let state = dp1[n - 1] < dp0[n - 1] ? 1 : 0;
  for (let k = n - 1; k >= 0; k--) {
    if (state === 1) {
      result[k] = reverseStroke(result[k]);
    }
    state = state === 0 ? back0[k] : back1[k];
  }
  return result;
}

/**
 * Splits a wide merged object cluster (> 0.52 * panelWidth) if its 1D horizontal ink-density
 * projection has a deep valley (< 0.35 * min(leftPeak, rightPeak)), separating touching
 * shoulder-to-shoulder characters cleanly.
 */
function splitClusterByValley1D(
  members: StrokeMeta[],
  panelWidth: number,
  depth = 0,
): StrokeMeta[][] {
  if (depth >= 3 || members.length < 6) return [members];

  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < members.length; i++) {
    if (members[i].minX < minX) minX = members[i].minX;
    if (members[i].maxX > maxX) maxX = members[i].maxX;
  }
  const span = maxX - minX;
  if (span <= 0.52 * panelWidth) return [members];

  const BINS = 40;
  const hist = new Float32Array(BINS);
  const invSpan = BINS / Math.max(1e-3, span);

  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    const wgt = m.stroke.totalLength / Math.max(1, m.samples.length);
    for (let k = 0; k < m.samples.length; k++) {
      const bin = clamp(Math.floor((m.samples[k].x - minX) * invSpan), 0, BINS - 1);
      hist[bin] += wgt;
    }
  }

  // Smooth 1D histogram twice with [0.25, 0.5, 0.25]
  const tmp = new Float32Array(BINS);
  for (let pass = 0; pass < 2; pass++) {
    for (let b = 0; b < BINS; b++) {
      const l = b > 0 ? hist[b - 1] : hist[b];
      const r = b + 1 < BINS ? hist[b + 1] : hist[b];
      tmp[b] = 0.25 * l + 0.5 * hist[b] + 0.25 * r;
    }
    hist.set(tmp);
  }

  // Prefix & suffix max to locate deepest valley between two real peaks
  const leftPeak = new Float32Array(BINS);
  const rightPeak = new Float32Array(BINS);
  leftPeak[0] = hist[0];
  for (let b = 1; b < BINS; b++) {
    leftPeak[b] = hist[b] > leftPeak[b - 1] ? hist[b] : leftPeak[b - 1];
  }
  rightPeak[BINS - 1] = hist[BINS - 1];
  for (let b = BINS - 2; b >= 0; b--) {
    rightPeak[b] = hist[b] > rightPeak[b + 1] ? hist[b] : rightPeak[b + 1];
  }

  const loBin = Math.floor(BINS * 0.2);
  const hiBin = Math.ceil(BINS * 0.8);
  let bestBin = -1;
  let bestRatio = 0.35;

  for (let b = loBin; b <= hiBin; b++) {
    const minPeak = leftPeak[b] < rightPeak[b] ? leftPeak[b] : rightPeak[b];
    if (minPeak <= 1e-4) continue;
    const ratio = hist[b] / minPeak;
    if (ratio < bestRatio) {
      bestRatio = ratio;
      bestBin = b;
    }
  }

  if (bestBin < 0) return [members];

  const splitX = minX + ((bestBin + 0.5) / BINS) * span;
  const leftGroup: StrokeMeta[] = [];
  const rightGroup: StrokeMeta[] = [];
  for (let i = 0; i < members.length; i++) {
    if (members[i].cx < splitX) leftGroup.push(members[i]);
    else rightGroup.push(members[i]);
  }

  if (leftGroup.length < 2 || rightGroup.length < 2) {
    return [members];
  }

  return [
    ...splitClusterByValley1D(leftGroup, panelWidth, depth + 1),
    ...splitClusterByValley1D(rightGroup, panelWidth, depth + 1),
  ];
}

/**
 * Orders strokes within a single semantic cluster:
 * 1. Outer silhouette/envelope strokes first, starting near top-center (e.g. top of head)
 * 2. Interior details top-to-bottom with Gestalt continuation bonus + horizontal symmetry pair bonus (R5)
 * 3. Van Sommers (1984) top-to-bottom / left-to-right Viterbi orientation optimization
 */
function orderClusterInternally(
  members: StrokeMeta[],
  clusterBox: { minX: number; minY: number; maxX: number; maxY: number; w: number; h: number; cx: number; cy: number },
  bounds: Rect2D,
): TracedStroke[] {
  if (members.length === 0) return [];
  if (members.length === 1) {
    return applyVanSommersViterbiOrientation(
      [members[0].stroke],
      { x: clusterBox.cx, y: clusterBox.minY },
    );
  }

  let maxLen = 0;
  for (let i = 0; i < members.length; i++) {
    if (members[i].stroke.totalLength > maxLen) {
      maxLen = members[i].stroke.totalLength;
    }
  }

  const edgePadX = Math.max(6, clusterBox.w * 0.14);
  const edgePadY = Math.max(6, clusterBox.h * 0.14);

  const silhouette: StrokeMeta[] = [];
  const interior: StrokeMeta[] = [];

  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (m.stroke.isHeroDetail) {
      interior.push(m);
      continue;
    }
    const touchesHull =
      m.minX <= clusterBox.minX + edgePadX ||
      m.maxX >= clusterBox.maxX - edgePadX ||
      m.minY <= clusterBox.minY + edgePadY ||
      m.maxY >= clusterBox.maxY - edgePadY;
    const isMajor = m.stroke.totalLength >= maxLen * 0.3;

    if (touchesHull || isMajor) {
      silhouette.push(m);
    } else {
      interior.push(m);
    }
  }

  // Ensure silhouette starts near top-center of object (e.g. crown of head)
  const topCenterAnchor: Point2D = { x: clusterBox.cx, y: clusterBox.minY };

  const walkWithGestalt = (
    items: StrokeMeta[],
    startAnchor: Point2D,
    isInteriorDetails: boolean,
  ): { ordered: TracedStroke[]; endAnchor: Point2D } => {
    if (items.length === 0) return { ordered: [], endAnchor: startAnchor };

    const remaining = items.slice();
    const ordered: TracedStroke[] = [];
    let cursor = startAnchor;
    let prevExitTan: Point2D | null = null;
    let prevMeta: StrokeMeta | null = null;
    const gestRadius = Math.max(12, Math.min(bounds.width, bounds.height) * 0.055);
    const symTolY = Math.max(8, clusterBox.h * 0.085);

    while (remaining.length > 0) {
      let bestIdx = 0;
      let bestScore = Infinity;
      let bestRev = false;

      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i];
        const s = strokeStartPoint(cand.stroke);
        const e = strokeEndPoint(cand.stroke);
        const dStart = Math.hypot(s.x - cursor.x, s.y - cursor.y);
        const dEnd = Math.hypot(e.x - cursor.x, e.y - cursor.y);
        const useRev = dEnd < dStart;
        const dist = useRev ? dEnd : dStart;
        const entryPt = useRev ? e : s;

        // Top-down bias inside cluster (stronger for interior facial/body details)
        const yWeight = isInteriorDetails ? 0.24 : 0.1;
        const xWeight = isInteriorDetails ? 0.04 : 0.025;
        let score =
          dist +
          (entryPt.y - clusterBox.minY) * yWeight +
          (entryPt.x - clusterBox.minX) * xWeight;

        // Gestalt continuation bonus for smoothly aligned nearby endpoints
        if (prevExitTan && dist <= gestRadius) {
          const entryTan = useRev
            ? {
                x: -strokeExitTangent(cand.stroke).x,
                y: -strokeExitTangent(cand.stroke).y,
              }
            : strokeEntryTangent(cand.stroke);
          const dot = prevExitTan.x * entryTan.x + prevExitTan.y * entryTan.y;
          if (dot > 0.55) {
            score -= (1 - dist / gestRadius) * dot * 18;
          }
        }

        // Horizontal symmetry pair bonus (R5): draw paired eyes/eyebrows/ears consecutively!
        if (isInteriorDetails && prevMeta) {
          const dySym = Math.abs(cand.cy - prevMeta.cy);
          const lenRatio =
            cand.stroke.totalLength / Math.max(1e-3, prevMeta.stroke.totalLength);
          if (dySym <= symTolY && lenRatio >= 0.4 && lenRatio <= 2.5) {
            const mirrorX = 2 * clusterBox.cx - prevMeta.cx;
            const dxMirror = Math.abs(cand.cx - mirrorX);
            const dxPeer = Math.abs(cand.cx - prevMeta.cx);
            if (
              dxPeer > 3 &&
              dxPeer <= clusterBox.w * 0.65 &&
              (dxMirror <= Math.max(14, clusterBox.w * 0.22) ||
                (prevMeta.stroke.isHeroDetail && cand.stroke.isHeroDetail))
            ) {
              score -= 28 * (1 - dySym / (symTolY + 1));
            }
          }
        }

        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
          bestRev = useRev;
        }
      }

      const picked = remaining.splice(bestIdx, 1)[0];
      const oriented = bestRev ? reverseStroke(picked.stroke) : picked.stroke;
      ordered.push(oriented);
      cursor = strokeEndPoint(oriented);
      prevExitTan = strokeExitTangent(oriented);
      prevMeta = picked;
    }

    return { ordered, endAnchor: cursor };
  };

  const silWalk = walkWithGestalt(silhouette, topCenterAnchor, false);
  const intWalk = walkWithGestalt(interior, silWalk.endAnchor, true);
  const combined = [...silWalk.ordered, ...intWalk.ordered];

  return applyVanSommersViterbiOrientation(combined, topCenterAnchor);
}

/**
 * Fu et al. (SIGGRAPH Asia 2011) + Van Sommers (1984) Human Drawing Order & Semantic
 * Object-First Ordering (~2–3ms):
 * 1. Bridge-line exclusion (long straight structural lines never weld separate characters)
 * 2. Union-find proximity + ink-compatibility clustering + 1D vertical projection valley split
 *    + enclosure & micro-fragment absorption (eyes/brows/mouths stay inside their character)
 * 3. Foreground-to-background layer ranking (Layer 0 borders -> Layer 1 hero foreground LTR ->
 *    Layer 2 midground LTR -> Layer 3 background & bridge lines)
 * 4. Within each cluster: outer silhouette from top-center -> top-down interior details with
 *    Gestalt continuation & horizontal symmetry pair bonus + Van Sommers motor orientation.
 */
export function orderStrokesSemantically(
  strokes: TracedStroke[],
  bounds: Rect2D,
): TracedStroke[] {
  if (strokes.length === 0) return [];
  if (strokes.length === 1) {
    const oriented = applyVanSommersViterbiOrientation(strokes, {
      x: bounds.x,
      y: bounds.y,
    });
    return [{ ...oriented[0], clusterId: oriented[0].isBorder ? 0 : 1 }];
  }

  const panelArea = Math.max(1, bounds.width * bounds.height);
  const panelDiag = Math.hypot(bounds.width, bounds.height);
  const minDim = Math.min(bounds.width, bounds.height);

  const borders: TracedStroke[] = [];
  const bridgeMetas: StrokeMeta[] = [];
  const mainMetas: StrokeMeta[] = [];
  const microMetas: StrokeMeta[] = [];

  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    if (s.isBorder) {
      borders.push(s);
      continue;
    }
    const meta = buildStrokeMeta(s, i, bounds);
    if (meta.isBridge) {
      bridgeMetas.push(meta);
    } else if (
      s.isHeroDetail ||
      (meta.area < 0.04 * panelArea && s.totalLength < 0.16 * minDim)
    ) {
      microMetas.push(meta);
    } else {
      mainMetas.push(meta);
    }
  }

  // If all interior strokes were small/micro, cluster them directly as mainMetas
  if (mainMetas.length === 0 && microMetas.length > 0) {
    for (let i = 0; i < microMetas.length; i++) {
      mainMetas.push(microMetas[i]);
    }
    microMetas.length = 0;
  }

  // 1. Proximity + ink-compatibility union-find on non-border, non-bridge strokes
  const mCount = mainMetas.length;
  const parent = new Int32Array(mCount);
  for (let i = 0; i < mCount; i++) parent[i] = i;

  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let cur = x;
    while (parent[cur] !== r) {
      const nxt = parent[cur];
      parent[cur] = r;
      cur = nxt;
    }
    return r;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const proxThresh = clamp(minDim * 0.045, 9, 24);
  const proxThreshSq = proxThresh * proxThresh;

  for (let i = 0; i < mCount; i++) {
    const a = mainMetas[i];
    for (let j = i + 1; j < mCount; j++) {
      const b = mainMetas[j];
      if (Math.abs(a.inkDarkness - b.inkDarkness) > 0.48) continue;
      const d2 = minStrokeMetaDistSq(a, b, proxThresh);
      if (d2 <= proxThreshSq) {
        union(i, j);
      }
    }
  }

  const rawGroupMap = new Map<number, StrokeMeta[]>();
  for (let i = 0; i < mCount; i++) {
    const root = find(i);
    const arr = rawGroupMap.get(root);
    if (arr) arr.push(mainMetas[i]);
    else rawGroupMap.set(root, [mainMetas[i]]);
  }

  // 2. 1D vertical projection valley split on wide merged clusters (> 0.52 * panelWidth)
  const splitClusters: StrokeMeta[][] = [];
  for (const group of rawGroupMap.values()) {
    const parts = splitClusterByValley1D(group, bounds.width, 0);
    for (let p = 0; p < parts.length; p++) {
      splitClusters.push(parts[p]);
    }
  }

  interface ObjectCluster {
    members: StrokeMeta[];
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    w: number;
    h: number;
    cx: number;
    cy: number;
    bboxArea: number;
    score: number;
    layer: 1 | 2 | 3;
    clusterId: number;
  }

  const computeBox = (members: StrokeMeta[]) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      if (m.minX < minX) minX = m.minX;
      if (m.minY < minY) minY = m.minY;
      if (m.maxX > maxX) maxX = m.maxX;
      if (m.maxY > maxY) maxY = m.maxY;
    }
    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxY - minY);
    return {
      minX,
      minY,
      maxX,
      maxY,
      w,
      h,
      cx: 0.5 * (minX + maxX),
      cy: 0.5 * (minY + maxY),
      bboxArea: w * h,
    };
  };

  const clusters: ObjectCluster[] = splitClusters.map((members) => ({
    members,
    ...computeBox(members),
    score: 0,
    layer: 2,
    clusterId: 0,
  }));

  // 3. Enclosure & Micro-Fragment Absorption
  const absorbDistMax = panelDiag * 0.16;
  const heroAbsorbDistMax = panelDiag * 0.25;
  const padContain = Math.max(6, minDim * 0.025);
  const orphanMicros: StrokeMeta[] = [];

  for (let i = 0; i < microMetas.length; i++) {
    const micro = microMetas[i];
    let bestContainIdx = -1;
    let bestContainArea = Infinity;

    for (let c = 0; c < clusters.length; c++) {
      const cl = clusters[c];
      if (
        micro.cx >= cl.minX - padContain &&
        micro.cx <= cl.maxX + padContain &&
        micro.cy >= cl.minY - padContain &&
        micro.cy <= cl.maxY + padContain
      ) {
        if (cl.bboxArea < bestContainArea) {
          bestContainArea = cl.bboxArea;
          bestContainIdx = c;
        }
      }
    }

    if (bestContainIdx >= 0) {
      clusters[bestContainIdx].members.push(micro);
      continue;
    }

    // Fall back to nearest cluster within threshold
    let nearestIdx = -1;
    let nearestDist = micro.stroke.isHeroDetail ? heroAbsorbDistMax : absorbDistMax;
    for (let c = 0; c < clusters.length; c++) {
      const cl = clusters[c];
      const dx =
        micro.cx < cl.minX
          ? cl.minX - micro.cx
          : micro.cx > cl.maxX
            ? micro.cx - cl.maxX
            : 0;
      const dy =
        micro.cy < cl.minY
          ? cl.minY - micro.cy
          : micro.cy > cl.maxY
            ? micro.cy - cl.maxY
            : 0;
      const d = Math.hypot(dx, dy);
      if (d < nearestDist) {
        nearestDist = d;
        nearestIdx = c;
      }
    }

    if (nearestIdx >= 0) {
      clusters[nearestIdx].members.push(micro);
    } else {
      orphanMicros.push(micro);
    }
  }

  if (orphanMicros.length > 0) {
    clusters.push({
      members: orphanMicros,
      ...computeBox(orphanMicros),
      score: 0,
      layer: 3,
      clusterId: 0,
    });
  }

  // Recompute cluster boxes after absorption & score foreground-to-background layers
  let maxClusterLen = 1e-4;
  let maxMeanSalience = 1e-4;
  const clusterLengths = new Float64Array(clusters.length);
  const clusterMeanSal = new Float64Array(clusters.length);
  const clusterHeroCount = new Int32Array(clusters.length);
  const clusterInkDark = new Float64Array(clusters.length);

  for (let c = 0; c < clusters.length; c++) {
    const cl = clusters[c];
    const box = computeBox(cl.members);
    cl.minX = box.minX;
    cl.minY = box.minY;
    cl.maxX = box.maxX;
    cl.maxY = box.maxY;
    cl.w = box.w;
    cl.h = box.h;
    cl.cx = box.cx;
    cl.cy = box.cy;
    cl.bboxArea = box.bboxArea;

    let sumLen = 0;
    let sumSal = 0;
    let sumDark = 0;
    let heroCnt = 0;
    for (let k = 0; k < cl.members.length; k++) {
      const m = cl.members[k];
      sumLen += m.stroke.totalLength;
      sumSal += m.stroke.salience;
      sumDark += m.inkDarkness * m.stroke.totalLength;
      if (m.stroke.isHeroDetail || m.stroke.isClosed) heroCnt++;
    }
    clusterLengths[c] = sumLen;
    clusterMeanSal[c] = sumSal / Math.max(1, cl.members.length);
    clusterHeroCount[c] = heroCnt;
    clusterInkDark[c] = sumLen > 0 ? sumDark / sumLen : 0.7;

    if (sumLen > maxClusterLen) maxClusterLen = sumLen;
    if (clusterMeanSal[c] > maxMeanSalience) maxMeanSalience = clusterMeanSal[c];
  }

  let maxScore = 1e-4;
  for (let c = 0; c < clusters.length; c++) {
    const cl = clusters[c];
    const aInk = clusterInkDark[c];
    const nx = (cl.cx - bounds.x) / Math.max(1, bounds.width);
    const ny = (cl.cy - bounds.y) / Math.max(1, bounds.height);
    const aPos = Math.exp(
      -(((nx - 0.5) / 0.38) ** 2 + ((ny - 0.48) / 0.38) ** 2),
    );
    const bottomProx = clamp((cl.maxY - bounds.y) / Math.max(1, bounds.height), 0, 1);
    const vertExt = clamp(cl.h / Math.max(1, bounds.height), 0, 1);
    const aDepth = 0.55 * bottomProx + 0.45 * vertExt;
    const aSem = clamp(
      (clusterHeroCount[c] > 0 ? 0.45 : 0) +
        0.25 * clamp(clusterHeroCount[c] / 3, 0, 1) +
        0.3 * clamp(clusterMeanSal[c] / maxMeanSalience, 0, 1),
      0,
      1,
    );
    const aMass = clamp(clusterLengths[c] / (0.35 * maxClusterLen), 0, 1);

    cl.score =
      0.22 * aInk +
      0.22 * aPos +
      0.2 * aDepth +
      0.2 * aSem +
      0.16 * aMass;
    if (cl.score > maxScore) maxScore = cl.score;
  }

  const heroLayer: ObjectCluster[] = [];
  const midLayer: ObjectCluster[] = [];
  const bgLayer: ObjectCluster[] = [];

  for (let c = 0; c < clusters.length; c++) {
    const cl = clusters[c];
    if (cl.score >= maxScore * 0.62) {
      cl.layer = 1;
      heroLayer.push(cl);
    } else if (cl.score >= maxScore * 0.35) {
      cl.layer = 2;
      midLayer.push(cl);
    } else {
      cl.layer = 3;
      bgLayer.push(cl);
    }
  }

  // Sort each layer left-to-right (Girl -> Boy -> Plant, Characters 1 -> 2 -> 3 -> 4)
  const sortLtr = (a: ObjectCluster, b: ObjectCluster): number => {
    const ax = a.minX + 0.35 * a.w;
    const bx = b.minX + 0.35 * b.w;
    if (Math.abs(ax - bx) > 1e-2) return ax - bx;
    return a.minY - b.minY;
  };
  heroLayer.sort(sortLtr);
  midLayer.sort(sortLtr);
  bgLayer.sort(sortLtr);

  const orderedOut: TracedStroke[] = [];
  let anchor: Point2D = { x: bounds.x, y: bounds.y };

  // Layer 0: Panel borders (clusterId = 0)
  if (borders.length > 0) {
    const borderWalk = orderTierOptimized(borders, anchor, bounds);
    anchor = borderWalk.endAnchor;
    for (let i = 0; i < borderWalk.ordered.length; i++) {
      orderedOut.push({ ...borderWalk.ordered[i], clusterId: 0 });
    }
  }

  // Layers 1, 2, 3: Object clusters sorted LTR within each depth layer
  let nextClusterId = 1;
  const allOrderedClusters = [...heroLayer, ...midLayer, ...bgLayer];
  for (let c = 0; c < allOrderedClusters.length; c++) {
    const cl = allOrderedClusters[c];
    const cid = nextClusterId++;
    cl.clusterId = cid;
    const internal = orderClusterInternally(cl.members, cl, bounds);
    for (let i = 0; i < internal.length; i++) {
      orderedOut.push({ ...internal[i], clusterId: cid });
    }
    if (internal.length > 0) {
      anchor = strokeEndPoint(internal[internal.length - 1]);
    }
  }

  // Layer 3 tail: Bridge lines (structural background horizons/desks/roofs)
  if (bridgeMetas.length > 0) {
    const bridgeCid = nextClusterId++;
    const bridgeStrokes = bridgeMetas.map((m) => m.stroke);
    const bridgeWalk = orderTierOptimized(bridgeStrokes, anchor, bounds);
    const bridgeOriented = applyVanSommersViterbiOrientation(
      bridgeWalk.ordered,
      anchor,
    );
    for (let i = 0; i < bridgeOriented.length; i++) {
      orderedOut.push({ ...bridgeOriented[i], clusterId: bridgeCid });
    }
  }

  return orderedOut;
}

/**
 * Stage 1 Back-End:
 * 2-Slot Directional Occupancy + Junction Inertia Lock + Sub-Pixel Parabolic Ridge Refinement
 * -> Endpoint Stub Trimming -> Spatial-Hash Elastica Gap Bridging -> Hero Micro-Detail Rescue
 * -> Closed-Loop Detection -> Pre-RDP Sliding-Chord Corner Pinning (>58°) -> simplify (1.25)
 * -> fit-curve (2.2) + normal-axis ink width scan [1.0, 4.5]px ->
 * Fu/Van Sommers Semantic Object-First Ordering.
 */
export function chainInkStrokesFromEdgeField(
  field: Stage1EdgeField,
  opts: TraceSkeletonOptions,
): TracedStroke[] {
  const {
    width: w,
    height: h,
    rgba,
    smooth,
    tx,
    ty,
    edgeStrength,
    nms,
    tHigh,
    tLow,
    junctionScore,
    tx2,
    ty2,
    nms2,
    texDensity,
  } = field;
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

  const analysisScale = Math.max(w, h) / DEFAULT_ETF_ANALYSIS_SIDE;
  const minStrokeLenPx =
    opts.minStrokeLength ??
    Math.max(8, DEFAULT_MIN_STROKE_LENGTH_AT_384 * analysisScale);
  const microMinLenPx = Math.max(4.5, 5.5 * analysisScale);
  const microMaxLenPx = Math.max(minStrokeLenPx, 14 * analysisScale);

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

  // 2-Slot Directional Occupancy table (allows crossing strokes through T/X junctions)
  const slotCount = new Uint8Array(count);
  const slotTx1 = new Float32Array(count);
  const slotTy1 = new Float32Array(count);

  const isDirBlocked = (idx: number, dirX: number, dirY: number): boolean => {
    const sc = slotCount[idx];
    if (sc === 0) return false;
    if (sc >= 2) return true;
    const dot = slotTx1[idx] * dirX + slotTy1[idx] * dirY;
    return (dot < 0 ? -dot : dot) > DIRECTIONAL_BLOCK_COS;
  };

  const markDirSlot = (idx: number, dirX: number, dirY: number): void => {
    const sc = slotCount[idx];
    if (sc === 0) {
      slotCount[idx] = 1;
      slotTx1[idx] = dirX;
      slotTy1[idx] = dirY;
    } else if (sc === 1) {
      const dot = slotTx1[idx] * dirX + slotTy1[idx] * dirY;
      if ((dot < 0 ? -dot : dot) <= DIRECTIONAL_BLOCK_COS) {
        slotCount[idx] = 2;
      }
    }
  };

  const markDirFootprint3x3 = (
    cx: number,
    cy: number,
    dirX: number,
    dirY: number,
  ): void => {
    const x0 = cx > 0 ? cx - 1 : 0;
    const x1 = cx + 1 < w ? cx + 1 : w - 1;
    const y0 = cy > 0 ? cy - 1 : 0;
    const y1 = cy + 1 < h ? cy + 1 : h - 1;
    for (let y = y0; y <= y1; y++) {
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        markDirSlot(row + x, dirX, dirY);
      }
    }
  };

  // Zero-allocation reusable stamp array for local per-chain self-blocking
  const localStamp = new Int32Array(count);
  let stampId = 0;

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

  const pickBestTangentAt = (
    idx: number,
    refX: number,
    refY: number,
  ): { ex: number; ey: number; absDot: number } => {
    let bx = tx[idx];
    let by = ty[idx];
    let bDot = bx * refX + by * refY;
    let bAbs = bDot < 0 ? -bDot : bDot;

    if (
      junctionScore &&
      tx2 &&
      ty2 &&
      junctionScore[idx] > JUNCTION_THRESHOLD &&
      (tx2[idx] !== 0 || ty2[idx] !== 0)
    ) {
      const d2 = tx2[idx] * refX + ty2[idx] * refY;
      const a2 = d2 < 0 ? -d2 : d2;
      if (a2 > bAbs) {
        bx = tx2[idx];
        by = ty2[idx];
        bDot = d2;
        bAbs = a2;
      }
    }

    if (bDot < 0) {
      bx = -bx;
      by = -by;
    }
    return { ex: bx, ey: by, absDot: bAbs };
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
      const currIdx = cy * w + cx;
      const inJunction = junctionScore
        ? junctionScore[currIdx] > 0.34
        : false;

      // In a junction zone, lock inertia and look further ahead (~4.5px) to cross cleanly
      const lookStep = inJunction ? 2.1 : 1.5;
      const searchRad = inJunction ? 3 : 2;
      const maxD2 = inJunction ? 21.16 : 10.24; // 4.6px vs 3.2px

      const px = Math.round(cx + lookStep * hx);
      const py = Math.round(cy + lookStep * hy);

      const qx0 = px - searchRad > 0 ? px - searchRad : 0;
      const qx1 = px + searchRad < w - 1 ? px + searchRad : w - 1;
      const qy0 = py - searchRad > 0 ? py - searchRad : 0;
      const qy1 = py + searchRad < h - 1 ? py + searchRad : h - 1;

      let bestScore = -1;
      let bestX = -1;
      let bestY = -1;
      let bestIdx = -1;
      let bestUx = 0;
      let bestUy = 0;
      let bestEx = 0;
      let bestEy = 0;
      let bestEtfAbs = 0;
      let bestIsJunc = false;

      for (let qy = qy0; qy <= qy1; qy++) {
        const row = qy * w;
        const vy = qy - cy;
        for (let qx = qx0; qx <= qx1; qx++) {
          const qIdx = row + qx;
          const qNms =
            nms2 && nms2[qIdx] > nms[qIdx] ? nms2[qIdx] : nms[qIdx];
          if (qNms < tLow) continue;
          if (localStamp[qIdx] === mark) continue;

          const vx = qx - cx;
          const d2 = vx * vx + vy * vy;
          if (d2 < 0.64 || d2 > maxD2) continue;
          const d = Math.sqrt(d2);
          const ux = vx / d;
          const uy = vy / d;

          const align = ux * hx + uy * hy;
          const minAlign = inJunction ? (d > 2.2 ? 0.82 : 0.72) : 0.45;
          if (align < minAlign) continue;

          if (isDirBlocked(qIdx, ux, uy)) continue;

          const qIsJunc = junctionScore
            ? junctionScore[qIdx] > JUNCTION_THRESHOLD
            : false;
          const tanPick = pickBestTangentAt(qIdx, hx, hy);

          // At a junction pixel, reject candidates whose best tangent doesn't match incoming heading
          if (inJunction && qIsJunc && tanPick.absDot < 0.7) continue;

          const etfAlign = Math.abs(tanPick.ex * ux + tanPick.ey * uy);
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
            bestEx = tanPick.ex;
            bestEy = tanPick.ey;
            bestEtfAbs = tanPick.absDot;
            bestIsJunc = qIsJunc;
          }
        }
      }

      if (bestIdx < 0) break;

      pts.push({ x: bestX, y: bestY });
      strengthSum += nms[bestIdx] || (nms2 ? nms2[bestIdx] : 0);
      localStamp[bestIdx] = mark;
      historyX.push(bestX);
      historyY.push(bestY);

      // Delay 3x3 self-blocking by 2 steps so curves advance freely while closed loops self-terminate
      if (historyX.length >= 3) {
        const lagIdx = historyX.length - 3;
        stampFootprint3x3(historyX[lagIdx], historyY[lagIdx], mark);
      }

      // Junction Inertia Lock: preserve straight momentum through T/X crossings
      let nhx: number;
      let nhy: number;
      if (inJunction || bestIsJunc) {
        if (bestEtfAbs >= 0.82) {
          nhx = 0.8 * hx + 0.2 * bestEx;
          nhy = 0.8 * hy + 0.2 * bestEy;
        } else {
          nhx = 0.85 * hx + 0.15 * bestUx;
          nhy = 0.85 * hy + 0.15 * bestUy;
        }
      } else {
        nhx = 0.65 * bestUx + 0.35 * bestEx;
        nhy = 0.65 * bestUy + 0.35 * bestEy;
      }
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

  const rawChains: RawTracedChain[] = [];
  interface MicroCandidate {
    chain: RawTracedChain;
    rescueScore: number;
  }
  const microCandidates: MicroCandidate[] = [];
  const borderMarginPx = Math.max(4, Math.min(w, h) * 0.045);

  const traceFromSeed = (seedIdx: number, initHx: number, initHy: number): void => {
    const sx = seedIdx % w;
    const sy = (seedIdx - sx) / w;

    const fwdMark = ++stampId;
    localStamp[seedIdx] = fwdMark;
    const fwd = traceOneDirection(sx, sy, initHx, initHy, fwdMark);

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
    const bwd = traceOneDirection(sx, sy, -initHx, -initHy, bwdMark);

    const assembled: Point2D[] = [];
    for (let i = bwd.pts.length - 1; i >= 0; i--) {
      assembled.push(bwd.pts[i]);
    }
    assembled.push({ x: sx, y: sy });
    for (let i = 0; i < fwd.pts.length; i++) {
      assembled.push(fwd.pts[i]);
    }

    const trimmed = trimEndpointStubs(assembled);
    const refined = refinePolylineParabolic(trimmed, edgeStrength, junctionScore, w, h);
    const rawLenPx = computePolylineLength(refined);
    const avgStrength =
      (bwd.strengthSum + nms[seedIdx] + fwd.strengthSum) / Math.max(1, assembled.length);

    if (rawLenPx < minStrokeLenPx) {
      // Check Hero Micro-Detail Rescue eligibility (eyes, eyebrows, smiles, finger details)
      if (rawLenPx >= microMinLenPx && rawLenPx <= microMaxLenPx) {
        let darkSum = 0;
        let clutterSum = 0;
        let cxSum = 0;
        let cySum = 0;
        let borderHits = 0;
        for (let i = 0; i < refined.length; i++) {
          const px = clamp(Math.round(refined[i].x), 0, w - 1);
          const py = clamp(Math.round(refined[i].y), 0, h - 1);
          const pIdx = py * w + px;
          darkSum += 1 - smooth[pIdx];
          clutterSum += texDensity ? texDensity[pIdx] : 0;
          cxSum += refined[i].x;
          cySum += refined[i].y;
          if (
            px <= borderMarginPx ||
            px >= w - 1 - borderMarginPx ||
            py <= borderMarginPx ||
            py >= h - 1 - borderMarginPx
          ) {
            borderHits++;
          }
        }
        const avgDark = darkSum / refined.length;
        const avgClutter = clutterSum / refined.length;
        const borderRatio = borderHits / refined.length;

        if (
          avgDark >= 0.48 &&
          avgStrength >= tHigh * 0.9 &&
          avgClutter < 0.22 &&
          borderRatio < 0.5
        ) {
          const mcx = cxSum / refined.length / w;
          const mcy = cySum / refined.length / h;
          const centerProx = 1 - 0.35 * Math.hypot(mcx - 0.5, mcy - 0.45);
          const rescueScore = avgDark * avgStrength * (1 - avgClutter) * centerProx;
          microCandidates.push({
            chain: {
              pts: refined,
              rawLenPx,
              avgStrength,
              isHeroDetail: true,
              inkDarkness: avgDark,
            },
            rescueScore,
          });
        }
      }

      // Mark exact pixels so noise spurs are not re-traced from adjacent seeds
      for (let i = 0; i < refined.length; i++) {
        const px = clamp(Math.round(refined[i].x), 0, w - 1);
        const py = clamp(Math.round(refined[i].y), 0, h - 1);
        slotCount[py * w + px] = 2;
      }
      return;
    }

    // Accepted ridge: stamp directional 3x3 occupancy footprint along stroke + midpoints
    for (let i = 0; i < refined.length; i++) {
      const curr = refined[i];
      const prev = i > 0 ? refined[i - 1] : curr;
      const next = i + 1 < refined.length ? refined[i + 1] : curr;
      let ltx = next.x - prev.x;
      let lty = next.y - prev.y;
      const lLen = Math.hypot(ltx, lty);
      if (lLen > 1e-4) {
        ltx /= lLen;
        lty /= lLen;
      } else {
        ltx = initHx;
        lty = initHy;
      }

      const px = clamp(Math.round(curr.x), 0, w - 1);
      const py = clamp(Math.round(curr.y), 0, h - 1);
      markDirFootprint3x3(px, py, ltx, lty);
      if (i > 0) {
        const mx = clamp(Math.round(0.5 * (prev.x + curr.x)), 0, w - 1);
        const my = clamp(Math.round(0.5 * (prev.y + curr.y)), 0, h - 1);
        markDirFootprint3x3(mx, my, ltx, lty);
      }
    }

    rawChains.push({ pts: refined, rawLenPx, avgStrength });
  };

  for (let s = 0; s < seeds.length; s++) {
    const seedIdx = seeds[s];
    if (slotCount[seedIdx] >= 2) continue;

    // Try primary direction if unblocked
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

    if (!isDirBlocked(seedIdx, hx, hy)) {
      traceFromSeed(seedIdx, hx, hy);
    }

    // At T/X junctions, also seed the secondary crossing direction if unblocked
    if (
      slotCount[seedIdx] < 2 &&
      junctionScore &&
      tx2 &&
      ty2 &&
      nms2 &&
      junctionScore[seedIdx] > JUNCTION_THRESHOLD &&
      nms2[seedIdx] >= tHigh &&
      (tx2[seedIdx] !== 0 || ty2[seedIdx] !== 0)
    ) {
      let hx2 = tx2[seedIdx];
      let hy2 = ty2[seedIdx];
      const h2Len = Math.hypot(hx2, hy2);
      if (h2Len > 0.5) {
        hx2 /= h2Len;
        hy2 /= h2Len;
        if (!isDirBlocked(seedIdx, hx2, hy2)) {
          traceFromSeed(seedIdx, hx2, hy2);
        }
      }
    }
  }

  // Merge small gaps across breaks via spatial-hash elastica gap bridging
  const bridgedChains = bridgeElasticaGaps(
    rawChains,
    edgeStrength,
    smooth,
    tLow,
    w,
    h,
  );

  // Pre-rank regular chains before cubic Bezier fitting (keep top maxStrokes + 16)
  const preCapLimit = maxStrokes + 16;
  let regularChainsForFit = bridgedChains;
  if (bridgedChains.length > preCapLimit) {
    regularChainsForFit = bridgedChains
      .slice()
      .sort(
        (a, b) =>
          b.rawLenPx * (0.45 + 0.55 * clamp(b.avgStrength, 0, 1)) -
          a.rawLenPx * (0.45 + 0.55 * clamp(a.avgStrength, 0, 1)),
      )
      .slice(0, preCapLimit);
  }

  // Select top rescued hero micro-details (up to MAX_HERO_MICRO_DETAILS = 22)
  microCandidates.sort((a, b) => b.rescueScore - a.rescueScore);
  const rescuedLimit = Math.min(
    MAX_HERO_MICRO_DETAILS,
    Math.max(0, Math.floor(maxStrokes * 0.25)),
  );
  const rescuedMicros = microCandidates
    .slice(0, rescuedLimit)
    .map((m) => m.chain);

  const allChains = [...regularChainsForFit, ...rescuedMicros];
  if (allChains.length === 0) {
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

  const minBorderSpanPx = Math.min(w, h) * 0.25;

  const regularCandidates: TracedStroke[] = [];
  const heroDetailCandidates: TracedStroke[] = [];

  for (let cIdx = 0; cIdx < allChains.length; cIdx++) {
    const chain = allChains[cIdx];

    // Pre-RDP sliding-chord corner pinning (> 58°) -> RDP simplify -> post-RDP sharp corner split -> cubic fit
    const pinnedSubChains = pinSharpCornersBeforeRdp(chain.pts);
    const pixelCubics: RawPixelCubic[] = [];
    const simplifiedAll: Point2D[] = [];

    for (let pc = 0; pc < pinnedSubChains.length; pc++) {
      const simplified = simplifyPolyline(
        pinnedSubChains[pc],
        chain.isHeroDetail ? Math.min(simplifyTolerance, 0.85) : simplifyTolerance,
        true,
      );
      if (simplified.length < 2) continue;
      for (let si = 0; si < simplified.length; si++) {
        simplifiedAll.push(simplified[si]);
      }
      const subChains = splitAtSharpCorners(simplified);
      for (let sc = 0; sc < subChains.length; sc++) {
        const fitted = fitChainToPixelCubics(subChains[sc], fitMaxError);
        for (let f = 0; f < fitted.length; f++) {
          pixelCubics.push(fitted[f]);
        }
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
      !chain.isHeroDetail &&
      chain.rawLenPx >= minBorderSpanPx &&
      totalVertices > 0 &&
      borderVertices / totalVertices >= 0.7;

    // Closed-loop detection in analysis pixel space
    const firstRaw = chain.pts[0];
    const lastRaw = chain.pts[chain.pts.length - 1];
    const endGapPx = Math.hypot(lastRaw.x - firstRaw.x, lastRaw.y - firstRaw.y);
    const isClosed =
      chain.rawLenPx > 20 && endGapPx <= Math.max(6, 0.04 * chain.rawLenPx);

    const salience =
      (isBorder ? 10_000 : 0) +
      totalLength *
        (0.45 + 0.55 * clamp(chain.avgStrength, 0, 1)) *
        (1 + Math.min(avgWidth, 4.5) * 0.14);

    const color = sampleStrokeInkColor(rgba, w, h, simplifiedAll, inkColor);

    const built: TracedStroke = {
      id: `${panelId}:ink:tmp:${cIdx}`,
      panelId,
      segments,
      widths,
      totalLength,
      color,
      salience,
      ...(isBorder ? { isBorder: true } : {}),
      ...(isClosed ? { isClosed: true } : {}),
      ...(chain.isHeroDetail ? { isHeroDetail: true } : {}),
    };

    if (chain.isHeroDetail) {
      heroDetailCandidates.push(built);
    } else {
      regularCandidates.push(built);
    }
  }

  if (regularCandidates.length === 0 && heroDetailCandidates.length === 0) {
    return [];
  }

  // Salience-ranked cap while preserving rescued hero micro-details within maxStrokes
  regularCandidates.sort((a, b) => b.salience - a.salience);
  const heroCap = Math.min(heroDetailCandidates.length, Math.min(MAX_HERO_MICRO_DETAILS, maxStrokes));
  const regularCap = Math.max(0, maxStrokes - heroCap);
  const kept = [
    ...regularCandidates.slice(0, regularCap),
    ...heroDetailCandidates.slice(0, heroCap),
  ];

  // Semantic Object-First Ordering (Fu et al. + Van Sommers)
  const ordered = orderStrokesSemantically(kept, bounds);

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
