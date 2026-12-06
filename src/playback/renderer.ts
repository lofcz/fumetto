import { resolveComicFontStack } from "@/configs/fonts";
import { getComicTheme } from "@/configs/themes";
import { buildBubbleSvg, getDefaultBubbleStyle } from "@/geometry/bubbles";
import { fitTextInBubble } from "@/geometry/textFit";
import type {
  FumettoDocument,
  ComicBubble,
  ComicPage,
  ComicPanel,
  Point2D,
  Rect2D,
} from "@/types/comic";
import type {
  ColorWashStroke,
  CubicBezierSegment,
  PanelPlaybackPlan,
  PlaybackOptions,
  PlaybackTimeline,
  TracedStroke,
} from "@/types/playback";
import {
  drawPlaybackCursor,
  smoothCursorAngle,
  type Canvas2DLike,
} from "./cursor";
import {
  buildCubicArcLengthLUT,
  sampleCubicAtLength,
  type ArcLengthLUT,
} from "./skeleton";
import {
  DEFAULT_PLAYBACK_OPTIONS,
  evaluateTimelineAt,
  getPanelStartTimes,
  type PanelTimelineState,
  type TimelineEvaluation,
} from "./timeline";

export type PanelImageSource =
  | HTMLImageElement
  | HTMLCanvasElement
  | ImageBitmap
  | OffscreenCanvas;

export interface PlaybackRendererConfig {
  doc: FumettoDocument;
  page: ComicPage;
  timeline: PlaybackTimeline;
  /** Optional map of panelId -> loaded image source for final color-wash blend / reduced-motion reveal. */
  panelImages?:
    | ReadonlyMap<string, PanelImageSource>
    | Record<string, PanelImageSource>;
  /** Backing pixel ratio for keyframe snapshots (clamped to 1..2). Default: 1. */
  pixelRatio?: number;
}

export interface SpotlightTransform {
  scale: number;
  translateX: number;
  translateY: number;
  focusRect: Rect2D;
}

export interface StrokeDrawTip {
  tip: Point2D;
  tangentAngle: number;
}

export interface CurvatureSample {
  distance: number;
  point: Point2D;
  tangentAngle: number;
}

export interface KeyframeCacheStats {
  cachedKeyframes: number;
  totalKeyframes: number;
  bitmapCount: number;
  hits: number;
  misses: number;
}

type OffscreenSurface = OffscreenCanvas | HTMLCanvasElement;

interface KeyframeSlot {
  surface: OffscreenSurface | null;
  bitmap: ImageBitmap | null;
  promotionPromise: Promise<void> | null;
  /** Optional logical page bounds for cropped panel layers (undefined = full page). */
  bounds?: Rect2D;
}

interface PanelPaintSurfaceCache {
  bounds: Rect2D;
  pixelWidth: number;
  pixelHeight: number;
  maskSurface: OffscreenSurface;
  paintSurface: OffscreenSurface;
  /** Last colorProgress [0..1] stamped into maskSurface (pure stamps, unsealed). */
  lastMaskProgress: number;
  /** Identity of strokes array last stamped into maskSurface. */
  strokesRef: ColorWashStroke[];
}

interface CompiledWashStroke {
  pts: Point2D[];
  cumLen: Float32Array;
  totalLength: number;
}

interface CompiledWashSlot {
  stroke: ColorWashStroke;
  compiled: CompiledWashStroke;
  startWeight: number;
  drawStartWeight: number;
  endWeight: number;
  liftWeight: number;
  drawWeight: number;
  prevEnd: Point2D | null;
}

interface CompiledWashSchedule {
  slots: CompiledWashSlot[];
  totalWeight: number;
}

const MAX_KEYFRAME_CACHE_SLOTS = 12;
const COLORING_FALLBACK_CSS_FILTER = "grayscale(1) contrast(2.3) brightness(1.08)";
const BRUSH_STAMP_SIZE = 64;
const BRUSH_STAMP_SPACING_RATIO = 0.28;

let cachedGouacheStamp: OffscreenSurface | null = null;
const compiledWashStrokeCache = new WeakMap<ColorWashStroke, CompiledWashStroke>();
const compiledWashScheduleCache = new WeakMap<ColorWashStroke[], CompiledWashSchedule>();

function releaseSurface(surface: OffscreenSurface | null): void {
  if (!surface) return;
  try {
    surface.width = 0;
    surface.height = 0;
  } catch {
    // Ignore errors on detached surfaces
  }
}

function disposeSlot(slot: KeyframeSlot): void {
  if (slot.bitmap) {
    try {
      slot.bitmap.close();
    } catch {
      // Ignore close errors
    }
    slot.bitmap = null;
  }
  releaseSurface(slot.surface);
  slot.surface = null;
}

interface CompiledSegment {
  seg: CubicBezierSegment;
  lut: ArcLengthLUT;
  startDist: number;
  endDist: number;
}

interface CompiledTracedStroke {
  segments: CompiledSegment[];
  totalLength: number;
  /** Uniformly sampled arc-length distances along the stroke. */
  sampleDists: Float32Array;
  /** Normalized cumulative curvature-modulated time [0..1] at each sample distance. */
  sampleTimes: Float32Array;
}

const CURVATURE_SAMPLES_PER_STROKE = 48;
const CURVATURE_SLOWDOWN_ALPHA = 22;
const MAX_CURVATURE_CLAMP = 0.25;
const SPOTLIGHT_TRANSITION_MS = 360;
const SPOTLIGHT_PADDING_RATIO = 0.14;
const SPOTLIGHT_MAX_ZOOM = 2.25;
const BOUNDARY_SNAP_EPSILON_MS = 0.5;

const compiledStrokeCache = new WeakMap<TracedStroke, CompiledTracedStroke>();

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Calligraphic nib taper along normalized stroke arc length `u ∈ [0, 1]`:
 * `0.35 + 0.65 * smoothstep(0, 0.12, u) * smoothstep(1, 0.88, u)`.
 */
export function computeCalligraphicTaper(u: number): number {
  const s = clamp(u, 0, 1);
  const startRamp = smoothstep(0, 0.12, s);
  const endRamp = 1 - smoothstep(0.88, 1, s);
  return 0.35 + 0.65 * startRamp * endRamp;
}

/**
 * Clean ink-overlay handoff opacity as real artwork paints in via `source-in`:
 * `1 - smoothstep(0.30, 0.92, colorProgress)` -> 0 on finished panels (zero double-ink halo!).
 */
export function computeInkOverlayAlpha(colorProgress: number): number {
  return 1 - smoothstep(0.3, 0.92, clamp(colorProgress, 0, 1));
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function evalCubicFirstDerivative(seg: CubicBezierSegment, t: number): Point2D {
  const mt = 1 - t;
  const a = 3 * mt * mt;
  const b = 6 * mt * t;
  const c = 3 * t * t;
  return {
    x:
      a * (seg.c1.x - seg.p0.x) +
      b * (seg.c2.x - seg.c1.x) +
      c * (seg.p3.x - seg.c2.x),
    y:
      a * (seg.c1.y - seg.p0.y) +
      b * (seg.c2.y - seg.c1.y) +
      c * (seg.p3.y - seg.c2.y),
  };
}

function evalCubicSecondDerivative(seg: CubicBezierSegment, t: number): Point2D {
  const mt = 1 - t;
  const a = 6 * mt;
  const b = 6 * t;
  return {
    x:
      a * (seg.c2.x - 2 * seg.c1.x + seg.p0.x) +
      b * (seg.p3.x - 2 * seg.c2.x + seg.c1.x),
    y:
      a * (seg.c2.y - 2 * seg.c1.y + seg.p0.y) +
      b * (seg.p3.y - 2 * seg.c2.y + seg.c1.y),
  };
}

function evalCubicCurvature(seg: CubicBezierSegment, t: number): number {
  const d1 = evalCubicFirstDerivative(seg, t);
  const d2 = evalCubicSecondDerivative(seg, t);
  const speedSq = d1.x * d1.x + d1.y * d1.y;
  if (speedSq < 1e-6) {
    return 0;
  }
  const cross = Math.abs(d1.x * d2.y - d1.y * d2.x);
  return cross / Math.pow(speedSq, 1.5);
}

function compileTracedStroke(stroke: TracedStroke): CompiledTracedStroke {
  const cached = compiledStrokeCache.get(stroke);
  if (cached) {
    return cached;
  }

  const compiledSegments: CompiledSegment[] = [];
  let accDist = 0;

  for (let i = 0; i < stroke.segments.length; i++) {
    const seg = stroke.segments[i];
    const lut = buildCubicArcLengthLUT(seg, 24);
    const len = lut.totalLength > 1e-5 ? lut.totalLength : Math.max(0, seg.length);
    compiledSegments.push({
      seg,
      lut,
      startDist: accDist,
      endDist: accDist + len,
    });
    accDist += len;
  }

  const totalLength = Math.max(accDist, 1e-5);
  const sampleCount = Math.max(
    8,
    Math.min(CURVATURE_SAMPLES_PER_STROKE, Math.ceil(totalLength / 6) + 8),
  );
  const sampleDists = new Float32Array(sampleCount + 1);
  const sampleTimes = new Float32Array(sampleCount + 1);

  sampleDists[0] = 0;
  sampleTimes[0] = 0;

  let totalTime = 0;
  for (let i = 1; i <= sampleCount; i++) {
    const frac = i / sampleCount;
    const dist = frac * totalLength;
    sampleDists[i] = dist;

    // Locate segment for midpoint between sample i-1 and i
    const midDist = ((i - 0.5) / sampleCount) * totalLength;
    const segEntry = locateCompiledSegment(compiledSegments, midDist);
    let curvature = 0;
    if (segEntry) {
      const localDist = midDist - segEntry.startDist;
      const sample = sampleCubicAtLength(segEntry.seg, localDist, segEntry.lut);
      curvature = Math.min(
        evalCubicCurvature(segEntry.seg, sample.t),
        MAX_CURVATURE_CLAMP,
      );
    }

    // Two-thirds power-law style deceleration in tight curves + gentle pen-down/lift-off endpoints
    const curveVelocity = 1 / (1 + CURVATURE_SLOWDOWN_ALPHA * curvature);
    const endRamp = Math.sin(clamp((i - 0.5) / sampleCount, 0.02, 0.98) * Math.PI);
    const endpointFactor = 0.65 + 0.35 * Math.pow(endRamp, 0.35);
    const velocity = Math.max(0.22, curveVelocity * endpointFactor);

    const ds = totalLength / sampleCount;
    totalTime += ds / velocity;
    sampleTimes[i] = totalTime;
  }

  if (totalTime > 1e-6) {
    for (let i = 1; i <= sampleCount; i++) {
      sampleTimes[i] /= totalTime;
    }
    sampleTimes[sampleCount] = 1;
  } else {
    for (let i = 1; i <= sampleCount; i++) {
      sampleTimes[i] = i / sampleCount;
    }
  }

  const compiled: CompiledTracedStroke = {
    segments: compiledSegments,
    totalLength,
    sampleDists,
    sampleTimes,
  };
  compiledStrokeCache.set(stroke, compiled);
  return compiled;
}

function locateCompiledSegment(
  segments: CompiledSegment[],
  dist: number,
): CompiledSegment | null {
  if (segments.length === 0) return null;
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].endDist < dist) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return segments[lo];
}

/**
 * Evaluates the spring pop-in scale for speech bubbles (`0.85 -> 1.03 -> 1.0`).
 * C1-continuous with exact overshoot peak `1.03` at `progress = 0.6` and clean settle at `1.0`.
 */
export function evaluateBubbleSpringScale(progress: number): number {
  const p = clamp(progress, 0, 1);
  if (p <= 0) return 0;
  if (p >= 1) return 1;

  const peakT = 0.6;
  if (p <= peakT) {
    const u = p / peakT;
    return 0.85 + 0.18 * Math.sin((u * Math.PI) / 2);
  }

  const v = (p - peakT) / (1 - peakT);
  return 1.03 - 0.03 * (0.5 - 0.5 * Math.cos(v * Math.PI));
}

/**
 * Maps normalized stroke time progress `[0..1]` through a curvature-modulated
 * velocity curve so the pen naturally slows down around tight curves and cruises
 * smoothly across straight strokes.
 */
export function computeCurvatureEasedDistance(
  stroke: TracedStroke,
  progress: number,
): CurvatureSample {
  const compiled = compileTracedStroke(stroke);
  const p = clamp(progress, 0, 1);

  if (compiled.segments.length === 0) {
    return {
      distance: 0,
      point: { x: 0, y: 0 },
      tangentAngle: 0,
    };
  }

  const { sampleTimes, sampleDists, totalLength } = compiled;
  const n = sampleTimes.length - 1;

  let distance = 0;
  if (p <= 0) {
    distance = 0;
  } else if (p >= 1) {
    distance = totalLength;
  } else {
    let lo = 0;
    let hi = n;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (sampleTimes[mid] <= p) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const span = sampleTimes[lo + 1] - sampleTimes[lo];
    const frac = span > 1e-9 ? (p - sampleTimes[lo]) / span : 0;
    distance = lerp(sampleDists[lo], sampleDists[lo + 1], frac);
  }

  const segEntry = locateCompiledSegment(compiled.segments, distance)!;
  const localDist = clamp(
    distance - segEntry.startDist,
    0,
    segEntry.endDist - segEntry.startDist,
  );
  const sampled = sampleCubicAtLength(segEntry.seg, localDist, segEntry.lut);
  const tangentAngle = Math.atan2(sampled.tangent.y, sampled.tangent.x);

  return {
    distance,
    point: sampled.point,
    tangentAngle,
  };
}

/**
 * Draws a traced Bézier centerline stroke up to `progress` `[0..1]` using
 * curvature-modulated velocity easing and smoothly interpolated variable EDT widths.
 */
export function drawTracedStrokeProgress(
  ctx: Canvas2DLike,
  stroke: TracedStroke,
  progress: number,
  colorOverride?: string,
): StrokeDrawTip | null {
  const p = clamp(progress, 0, 1);
  if (p <= 0 || stroke.segments.length === 0) {
    return null;
  }

  const compiled = compileTracedStroke(stroke);
  const eased =
    p >= 1
      ? {
          distance: compiled.totalLength,
          ...(() => {
            const last = compiled.segments[compiled.segments.length - 1];
            const s = sampleCubicAtLength(
              last.seg,
              last.endDist - last.startDist,
              last.lut,
            );
            return {
              point: s.point,
              tangentAngle: Math.atan2(s.tangent.y, s.tangent.x),
            };
          })(),
        }
      : computeCurvatureEasedDistance(stroke, p);

  const targetDist = eased.distance;
  if (targetDist <= 1e-4) {
    return { tip: eased.point, tangentAngle: eased.tangentAngle };
  }

  const strokeColor = colorOverride ?? stroke.color ?? "#18181b";
  const strokeTotalLen = Math.max(1e-4, compiled.totalLength);

  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (let i = 0; i < compiled.segments.length; i++) {
    const entry = compiled.segments[i];
    if (entry.startDist >= targetDist) {
      break;
    }

    const segLen = Math.max(1e-4, entry.endDist - entry.startDist);
    const drawnLen = Math.min(segLen, targetDist - entry.startDist);
    const w0 = stroke.widths[i] ?? stroke.widths[0] ?? 1.8;
    const w1 = stroke.widths[i + 1] ?? w0;

    const uStart = entry.startDist / strokeTotalLen;
    const uEnd = entry.endDist / strokeTotalLen;
    const inFlatMid = uStart >= 0.12 && uEnd <= 0.88;

    // Fast path: uniform width, full segment, strictly inside untapered body [0.12..0.88]
    if (inFlatMid && drawnLen >= segLen - 1e-3 && Math.abs(w1 - w0) < 0.25) {
      ctx.lineWidth = Math.max(0.45, (w0 + w1) * 0.5);
      ctx.beginPath();
      ctx.moveTo(entry.seg.p0.x, entry.seg.p0.y);
      ctx.bezierCurveTo(
        entry.seg.c1.x,
        entry.seg.c1.y,
        entry.seg.c2.x,
        entry.seg.c2.y,
        entry.seg.p3.x,
        entry.seg.p3.y,
      );
      ctx.stroke();
      continue;
    }

    // Variable width, calligraphic nib taper, or partial segment -> smooth micro-capsules
    const steps = Math.max(3, Math.min(24, Math.ceil(drawnLen / 4.5)));
    let prevSample = sampleCubicAtLength(entry.seg, 0, entry.lut);
    let prevFrac = 0;

    for (let step = 1; step <= steps; step++) {
      const distHere = (step / steps) * drawnLen;
      const fracHere = clamp(distHere / segLen, 0, 1);
      const currSample = sampleCubicAtLength(entry.seg, distHere, entry.lut);
      const midFrac = 0.5 * (prevFrac + fracHere);
      const midDistOnStroke = entry.startDist + midFrac * segLen;
      const taper = computeCalligraphicTaper(midDistOnStroke / strokeTotalLen);

      ctx.lineWidth = Math.max(0.45, lerp(w0, w1, midFrac) * taper);
      ctx.beginPath();
      ctx.moveTo(prevSample.point.x, prevSample.point.y);
      ctx.lineTo(currSample.point.x, currSample.point.y);
      ctx.stroke();

      prevSample = currSample;
      prevFrac = fracHere;
    }
  }

  ctx.restore();
  return { tip: eased.point, tangentAngle: eased.tangentAngle };
}

/**
 * Lazily pre-bakes a 64x64 multi-bristle feathered gouache brush stamp once
 * (radial soft core 1.0 -> 0.75 -> 0.0 + 3 subtle bristle lobes) for stamping
 * onto per-panel reveal masks.
 */
function getOrCreateGouacheBrushStamp(): OffscreenSurface | null {
  if (cachedGouacheStamp) {
    return cachedGouacheStamp;
  }

  const surface = createOffscreenSurface(BRUSH_STAMP_SIZE, BRUSH_STAMP_SIZE);
  if (!surface) {
    return null;
  }

  const sctx = getOffscreenContext(surface);
  if (!sctx || typeof sctx.createRadialGradient !== "function") {
    releaseSurface(surface);
    return null;
  }

  const cx = BRUSH_STAMP_SIZE * 0.5;
  const cy = BRUSH_STAMP_SIZE * 0.5;
  const coreR = BRUSH_STAMP_SIZE * 0.44;

  // Radial soft core: 1.0 -> 0.75 -> 0.0
  const coreGrad = sctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
  coreGrad.addColorStop(0, "rgba(255, 255, 255, 1.0)");
  coreGrad.addColorStop(0.58, "rgba(255, 255, 255, 0.75)");
  coreGrad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
  sctx.fillStyle = coreGrad;
  sctx.beginPath();
  sctx.arc(cx, cy, coreR, 0, Math.PI * 2);
  sctx.fill();

  // 3 subtle bristle lobes elongated along brush tangent (local X axis)
  const lobes: Array<{ dx: number; dy: number; rx: number; ry: number; alpha: number }> = [
    { dx: 3.5, dy: -8.5, rx: 22, ry: 11, alpha: 0.46 },
    { dx: -2.0, dy: 0.5, rx: 25, ry: 12, alpha: 0.52 },
    { dx: 3.0, dy: 8.5, rx: 21, ry: 10.5, alpha: 0.44 },
  ];

  for (let i = 0; i < lobes.length; i++) {
    const lobe = lobes[i];
    sctx.save();
    sctx.translate(cx + lobe.dx, cy + lobe.dy);
    sctx.scale(1, lobe.ry / lobe.rx);
    const lGrad = sctx.createRadialGradient(0, 0, 0, 0, 0, lobe.rx);
    lGrad.addColorStop(0, `rgba(255, 255, 255, ${lobe.alpha})`);
    lGrad.addColorStop(0.65, `rgba(255, 255, 255, ${(lobe.alpha * 0.45).toFixed(3)})`);
    lGrad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
    sctx.fillStyle = lGrad;
    sctx.beginPath();
    sctx.arc(0, 0, lobe.rx, 0, Math.PI * 2);
    sctx.fill();
    sctx.restore();
  }

  cachedGouacheStamp = surface;
  return surface;
}

function compileWashStroke(stroke: ColorWashStroke): CompiledWashStroke {
  const cached = compiledWashStrokeCache.get(stroke);
  if (cached) return cached;

  const raw = stroke.points;
  const pts: Point2D[] = [];
  if (raw.length >= 2) {
    pts.push(raw[0]);
    if (raw.length === 2) {
      pts.push(raw[1]);
    } else {
      // Subdivide smooth quadratic midpoint spline for curved brush stamping
      let prevAnchor = raw[0];
      for (let i = 1; i < raw.length - 1; i++) {
        const ctrl = raw[i];
        const nextAnchor: Point2D = {
          x: 0.5 * (raw[i].x + raw[i + 1].x),
          y: 0.5 * (raw[i].y + raw[i + 1].y),
        };
        const subSteps = 3;
        for (let s = 1; s <= subSteps; s++) {
          const t = s / subSteps;
          const mt = 1 - t;
          pts.push({
            x: mt * mt * prevAnchor.x + 2 * mt * t * ctrl.x + t * t * nextAnchor.x,
            y: mt * mt * prevAnchor.y + 2 * mt * t * ctrl.y + t * t * nextAnchor.y,
          });
        }
        prevAnchor = nextAnchor;
      }
      pts.push(raw[raw.length - 1]);
    }
  }

  const cumLen = new Float32Array(pts.length);
  let totalLength = 0;
  for (let i = 1; i < pts.length; i++) {
    totalLength += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cumLen[i] = totalLength;
  }

  const compiled: CompiledWashStroke = { pts, cumLen, totalLength };
  compiledWashStrokeCache.set(stroke, compiled);
  return compiled;
}

function sampleWashStrokeAtDist(
  compiled: CompiledWashStroke,
  dist: number,
): { point: Point2D; tangentAngle: number } {
  const { pts, cumLen, totalLength } = compiled;
  if (pts.length === 0) {
    return { point: { x: 0, y: 0 }, tangentAngle: 0 };
  }
  if (pts.length === 1 || totalLength <= 1e-5) {
    return { point: pts[0], tangentAngle: 0 };
  }

  const target = clamp(dist, 0, totalLength);
  let lo = 0;
  let hi = pts.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumLen[mid] <= target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = pts[lo];
  const b = pts[lo + 1];
  const segSpan = Math.max(1e-5, cumLen[lo + 1] - cumLen[lo]);
  const frac = clamp((target - cumLen[lo]) / segSpan, 0, 1);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const tangentAngle = Math.hypot(dx, dy) > 1e-5 ? Math.atan2(dy, dx) : 0;

  return {
    point: { x: lerp(a.x, b.x, frac), y: lerp(a.y, b.y, frac) },
    tangentAngle,
  };
}

function compileWashSchedule(strokes: ColorWashStroke[]): CompiledWashSchedule {
  const cached = compiledWashScheduleCache.get(strokes);
  if (cached) return cached;

  const slots: CompiledWashSlot[] = [];
  let cursorWeight = 0;
  let prevEnd: Point2D | null = null;

  for (let i = 0; i < strokes.length; i++) {
    const stroke = strokes[i];
    const compiled = compileWashStroke(stroke);
    const startPt = compiled.pts.length > 0 ? compiled.pts[0] : null;
    const liftDist =
      prevEnd && startPt
        ? Math.hypot(startPt.x - prevEnd.x, startPt.y - prevEnd.y)
        : 0;
    const drawWeight = Math.max(18, compiled.totalLength);
    const liftWeight = prevEnd ? Math.min(26, liftDist * 0.2) : 0;
    const startWeight = cursorWeight;
    const drawStartWeight = startWeight + liftWeight;
    const endWeight = drawStartWeight + drawWeight;

    slots.push({
      stroke,
      compiled,
      startWeight,
      drawStartWeight,
      endWeight,
      liftWeight,
      drawWeight,
      prevEnd,
    });

    cursorWeight = endWeight;
    if (compiled.pts.length > 0) {
      prevEnd = compiled.pts[compiled.pts.length - 1];
    }
  }

  const schedule: CompiledWashSchedule = {
    slots,
    totalWeight: Math.max(1, cursorWeight),
  };
  compiledWashScheduleCache.set(strokes, schedule);
  return schedule;
}

/**
 * Stamps the pre-baked 64x64 feathered gouache brush along a stroke's curve for
 * the incremental arc-length interval `(fromDist, toDist]` onto `maskCtx`.
 */
function stampWashMaskInterval(
  maskCtx: Canvas2DLike,
  stroke: ColorWashStroke,
  compiled: CompiledWashStroke,
  fromDist: number,
  toDist: number,
  stamp: OffscreenSurface | null,
): void {
  if (compiled.pts.length < 2 || compiled.totalLength <= 1e-4 || toDist <= fromDist + 1e-4) {
    return;
  }

  const brushW = Math.max(4, stroke.brushWidth);
  const baseOpacity = clamp(stroke.opacity ?? 0.85, 0.15, 1.0);
  const step = Math.max(2, brushW * BRUSH_STAMP_SPACING_RATIO);

  if (stamp) {
    const stampW = brushW * 1.12;
    const stampH = brushW * 0.88;
    const halfW = stampW * 0.5;
    const halfH = stampH * 0.5;

    // Align stamps cleanly to deterministic multiples of `step` so incremental frames match full replay
    const startStep = fromDist <= 1e-4 ? 0 : Math.floor(fromDist / step) + 1;
    const endStep = Math.floor(toDist / step);

    maskCtx.save();
    for (let k = startStep; k <= endStep; k++) {
      const d = Math.min(compiled.totalLength, k * step);
      if (d < fromDist - 1e-4 && k > 0) continue;
      const sample = sampleWashStrokeAtDist(compiled, d);
      const u = d / compiled.totalLength;
      const endSoft = 0.72 + 0.28 * Math.sin(clamp(u, 0, 1) * Math.PI);
      maskCtx.save();
      maskCtx.translate(sample.point.x, sample.point.y);
      maskCtx.rotate(sample.tangentAngle);
      maskCtx.globalAlpha = clamp(baseOpacity * endSoft, 0.12, 1);
      maskCtx.drawImage(stamp, -halfW, -halfH, stampW, stampH);
      maskCtx.restore();
    }

    // Ensure final endpoint stamp is placed when completing the stroke
    if (toDist >= compiled.totalLength - 1e-3) {
      const endSample = sampleWashStrokeAtDist(compiled, compiled.totalLength);
      maskCtx.save();
      maskCtx.translate(endSample.point.x, endSample.point.y);
      maskCtx.rotate(endSample.tangentAngle);
      maskCtx.globalAlpha = clamp(baseOpacity * 0.85, 0.12, 1);
      maskCtx.drawImage(stamp, -halfW, -halfH, stampW, stampH);
      maskCtx.restore();
    }
    maskCtx.restore();
    return;
  }

  // Fallback when brush stamp surface is unavailable (e.g. minimal mock ctx)
  const samples = Math.max(2, Math.ceil((toDist - fromDist) / Math.max(4, step)));
  maskCtx.save();
  maskCtx.strokeStyle = "#ffffff";
  maskCtx.lineCap = "round";
  maskCtx.lineJoin = "round";
  maskCtx.lineWidth = brushW;
  maskCtx.globalAlpha = baseOpacity;
  maskCtx.beginPath();
  for (let i = 0; i <= samples; i++) {
    const d = lerp(fromDist, toDist, i / samples);
    const s = sampleWashStrokeAtDist(compiled, d);
    if (i === 0) maskCtx.moveTo(s.point.x, s.point.y);
    else maskCtx.lineTo(s.point.x, s.point.y);
  }
  maskCtx.stroke();
  maskCtx.restore();
}

/**
 * Draws a region-aware feathered watercolor wash stroke up to `progress` `[0..1]`.
 * Intended to be composited underneath crisp ink strokes.
 */
export function drawColorWashStrokeProgress(
  ctx: Canvas2DLike,
  stroke: ColorWashStroke,
  progress: number,
): StrokeDrawTip | null {
  const p = clamp(progress, 0, 1);
  const pts = stroke.points;
  if (p <= 0 || pts.length < 2) {
    return null;
  }

  // Compute cumulative polyline arc lengths
  const cumLen = new Float32Array(pts.length);
  let totalLen = 0;
  for (let i = 1; i < pts.length; i++) {
    totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cumLen[i] = totalLen;
  }
  if (totalLen <= 1e-4) {
    return null;
  }

  const targetLen = easeInOutCubic(p) * totalLen;
  const subPoints: Point2D[] = [pts[0]];
  let tip: Point2D = pts[0];
  let tangentAngle = 0;

  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const segStart = cumLen[i - 1];
    const segEnd = cumLen[i];

    if (segEnd <= targetLen || p >= 1) {
      subPoints.push(curr);
      tip = curr;
      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      if (Math.hypot(dx, dy) > 1e-4) {
        tangentAngle = Math.atan2(dy, dx);
      }
    } else {
      const segSpan = Math.max(1e-5, segEnd - segStart);
      const frac = clamp((targetLen - segStart) / segSpan, 0, 1);
      const interp: Point2D = {
        x: lerp(prev.x, curr.x, frac),
        y: lerp(prev.y, curr.y, frac),
      };
      subPoints.push(interp);
      tip = interp;
      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      if (Math.hypot(dx, dy) > 1e-4) {
        tangentAngle = Math.atan2(dy, dx);
      }
      break;
    }
  }

  if (subPoints.length < 2) {
    return { tip, tangentAngle };
  }

  const traceSmoothPolyline = () => {
    ctx.beginPath();
    ctx.moveTo(subPoints[0].x, subPoints[0].y);
    if (subPoints.length === 2) {
      ctx.lineTo(subPoints[1].x, subPoints[1].y);
      return;
    }
    for (let i = 1; i < subPoints.length - 1; i++) {
      const mx = 0.5 * (subPoints[i].x + subPoints[i + 1].x);
      const my = 0.5 * (subPoints[i].y + subPoints[i + 1].y);
      ctx.quadraticCurveTo(subPoints[i].x, subPoints[i].y, mx, my);
    }
    const last = subPoints[subPoints.length - 1];
    ctx.lineTo(last.x, last.y);
  };

  const baseAlpha = clamp(stroke.opacity ?? 0.85, 0.08, 0.95);
  const brushW = Math.max(2, stroke.brushWidth);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = stroke.color;

  // Soft outer watercolor halo
  ctx.globalAlpha *= baseAlpha * 0.34;
  ctx.lineWidth = brushW * 1.32;
  traceSmoothPolyline();
  ctx.stroke();

  // Richer feathered wash core
  ctx.restore();
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = stroke.color;
  ctx.globalAlpha *= baseAlpha * 0.82;
  ctx.lineWidth = brushW;
  traceSmoothPolyline();
  ctx.stroke();
  ctx.restore();

  return { tip, tangentAngle };
}

/**
 * Renders a comic speech/thought/shout/caption/narration/sfx/blank-fill bubble
 * onto a Canvas 2D context with spring pop-in (`0.85 -> 1.03 -> 1.0`) or clean
 * reduced-motion crossfade, reusing the exact SVG geometry & Pretext wrapping.
 */
export function drawComicBubbleOnCanvas(
  ctx: Canvas2DLike,
  bubble: ComicBubble,
  doc: FumettoDocument,
  popProgress: number,
  reducedMotion: boolean,
): void {
  const p = clamp(popProgress, 0, 1);
  if (p <= 0) return;

  const scale = reducedMotion ? 1 : evaluateBubbleSpringScale(p);
  const alpha = reducedMotion ? easeOutCubic(p) : clamp(p / 0.3, 0, 1);
  if (scale <= 0.01 || alpha <= 0.005) return;

  const worksheetBlank = Boolean(doc.styleOptions.worksheetBlankBubbles);
  const svgGeo = buildBubbleSvg(bubble, {
    themeId: doc.themeId,
    worksheetBlankBubbles: worksheetBlank,
  });
  const defaults = getDefaultBubbleStyle(bubble.variant, doc.themeId);

  const cx = bubble.x + bubble.width * 0.5;
  const cy = bubble.y + bubble.height * 0.5;
  const rotationRad = ((bubble.rotation ?? 0) * Math.PI) / 180;

  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(cx, cy);
  if (Math.abs(rotationRad) > 1e-4) {
    ctx.rotate(rotationRad);
  }
  if (Math.abs(scale - 1) > 1e-4) {
    ctx.scale(scale, scale);
  }
  ctx.translate(-cx, -cy);

  const hasFill =
    svgGeo.fill !== "none" && svgGeo.fill !== "transparent" && svgGeo.fill !== "";
  const hasStroke =
    svgGeo.stroke !== "none" &&
    svgGeo.stroke !== "transparent" &&
    svgGeo.strokeWidth > 0;

  const dashSegments = svgGeo.strokeDasharray
    ? svgGeo.strokeDasharray
        .split(/[\s,]+/)
        .map(Number)
        .filter((n) => Number.isFinite(n) && n > 0)
    : [];

  const drawPathString = (
    pathD: string,
    fillColor: string | null,
    strokeColor: string | null,
    strokeWidth: number,
  ) => {
    if (typeof Path2D === "function") {
      const path2d = new Path2D(pathD);
      if (fillColor) {
        ctx.fillStyle = fillColor;
        ctx.fill(path2d);
      }
      if (strokeColor && strokeWidth > 0) {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = strokeWidth;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        if (dashSegments.length > 0) {
          ctx.setLineDash(dashSegments);
        }
        ctx.stroke(path2d);
        if (dashSegments.length > 0) {
          ctx.setLineDash([]);
        }
      }
      return;
    }

    // Minimal fallback for environments without Path2D
    ctx.beginPath();
    ctx.rect(bubble.x, bubble.y, bubble.width, bubble.height);
    if (fillColor) {
      ctx.fillStyle = fillColor;
      ctx.fill();
    }
    if (strokeColor && strokeWidth > 0) {
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidth;
      ctx.stroke();
    }
  };

  // Thought tail dots (drawn underneath main cloud body)
  if (svgGeo.thoughtDots.length > 0) {
    for (let i = 0; i < svgGeo.thoughtDots.length; i++) {
      const dot = svgGeo.thoughtDots[i];
      ctx.beginPath();
      ctx.arc(dot.cx, dot.cy, Math.max(1.5, dot.r), 0, Math.PI * 2);
      if (hasFill) {
        ctx.fillStyle = svgGeo.fill;
        ctx.fill();
      }
      if (hasStroke) {
        ctx.strokeStyle = svgGeo.stroke;
        ctx.lineWidth = Math.max(1.2, svgGeo.strokeWidth * 0.85);
        ctx.stroke();
      }
    }
  }

  // Bubble body + unioned tail
  if (svgGeo.roughPaths) {
    if (hasFill) {
      drawPathString(svgGeo.combinedPath, svgGeo.fill, null, 0);
    }
    if (svgGeo.roughPaths.fillPath && hasFill) {
      drawPathString(svgGeo.roughPaths.fillPath, null, svgGeo.fill, 1);
    }
    if (hasStroke) {
      drawPathString(
        svgGeo.roughPaths.strokePath,
        null,
        svgGeo.stroke,
        svgGeo.strokeWidth,
      );
    }
  } else {
    drawPathString(
      svgGeo.combinedPath,
      hasFill ? svgGeo.fill : null,
      hasStroke ? svgGeo.stroke : null,
      svgGeo.strokeWidth,
    );
  }

  // Secondary accent paths (double-border inset, sticky-note fold, ribbon ticks, focus rays)
  if (svgGeo.accentPaths && svgGeo.accentPaths.length > 0 && hasStroke) {
    const accentWidth = Math.max(1, svgGeo.strokeWidth * 0.78);
    for (let i = 0; i < svgGeo.accentPaths.length; i++) {
      drawPathString(svgGeo.accentPaths[i], null, svgGeo.stroke, accentWidth);
    }
  }

  // Worksheet blank-fill ruled guide lines
  if (svgGeo.guideLinesY && svgGeo.guideLinesY.length > 0) {
    ctx.save();
    ctx.strokeStyle = "rgba(113, 113, 122, 0.45)";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    const leftX = svgGeo.textBox.x + 6;
    const rightX = svgGeo.textBox.x + svgGeo.textBox.width - 6;
    if (rightX > leftX) {
      for (let i = 0; i < svgGeo.guideLinesY.length; i++) {
        const gy = svgGeo.guideLinesY[i];
        ctx.beginPath();
        ctx.moveTo(leftX, gy);
        ctx.lineTo(rightX, gy);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Crisp editable dialogue text (suppressed when worksheetBlankBubbles applies to non-SFX bubbles)
  const hideTextForWorksheet =
    bubble.variant === "blank-fill" ||
    (worksheetBlank && bubble.variant !== "sfx");

  if (!hideTextForWorksheet && bubble.text.trim().length > 0) {
    const family =
      bubble.fontFamily ??
      (bubble.variant === "sfx"
        ? defaults.fontFamily
        : doc.styleOptions.defaultFontFamily || defaults.fontFamily);
    const fontStack = resolveComicFontStack(family);
    const fontWeight = bubble.fontWeight ?? defaults.fontWeight;
    const preferredFontSize = bubble.fontSize ?? defaults.fontSize;

    const fitted = fitTextInBubble(bubble.text, svgGeo.textBox, {
      fontFamily: family,
      fontWeight,
      preferredFontSize,
      maxFontSize: Math.max(preferredFontSize, bubble.variant === "sfx" ? 44 : 24),
      minFontSize: 9,
      paddingX: 2,
      paddingY: 2,
    });

    const align = bubble.textAlign ?? defaults.textAlign;
    ctx.font = `${fontWeight} ${fitted.fontSize}px ${fontStack}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = align;

    const totalTextHeight = fitted.lines.length * fitted.lineHeight;
    const startY =
      svgGeo.textBox.y +
      (svgGeo.textBox.height - totalTextHeight) * 0.5 +
      fitted.lineHeight * 0.5;

    let textX = svgGeo.textBox.x + svgGeo.textBox.width * 0.5;
    if (align === "left") {
      textX = svgGeo.textBox.x + 2;
    } else if (align === "right") {
      textX = svgGeo.textBox.x + svgGeo.textBox.width - 2;
    }

    for (let i = 0; i < fitted.lines.length; i++) {
      const line = fitted.lines[i];
      const ly = startY + i * fitted.lineHeight;

      if (bubble.variant === "sfx") {
        // High-contrast white outline halo so SFX reads crisply over artwork
        ctx.strokeStyle =
          doc.themeId === "chalkboard" ? "#0f172a" : "#ffffff";
        ctx.lineWidth = Math.max(3, fitted.fontSize * 0.16);
        ctx.lineJoin = "round";
        ctx.strokeText(line, textX, ly);
      }

      ctx.fillStyle = svgGeo.textColor;
      ctx.fillText(line, textX, ly);
    }
  }

  ctx.restore();
}

function buildPaddedFocusRect(
  bounds: Rect2D,
  pageWidth: number,
  pageHeight: number,
): Rect2D {
  const padX = Math.max(24, bounds.width * SPOTLIGHT_PADDING_RATIO);
  const padY = Math.max(24, bounds.height * SPOTLIGHT_PADDING_RATIO);
  const x = clamp(bounds.x - padX, 0, Math.max(0, pageWidth - 1));
  const y = clamp(bounds.y - padY, 0, Math.max(0, pageHeight - 1));
  const right = clamp(bounds.x + bounds.width + padX, x + 1, pageWidth);
  const bottom = clamp(bounds.y + bounds.height + padY, y + 1, pageHeight);
  return {
    x,
    y,
    width: Math.max(1, right - x),
    height: Math.max(1, bottom - y),
  };
}

function lerpRect(a: Rect2D, b: Rect2D, t: number): Rect2D {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    width: lerp(a.width, b.width, t),
    height: lerp(a.height, b.height, t),
  };
}

/**
 * Computes the Spotlight Camera viewport transform for the current timeline evaluation.
 * Smoothly eases from the previous panel into the active panel and returns cleanly
 * to the full comic page upon completion or when `enabled === false`.
 */
export function computeSpotlightTransform(
  timeline: PlaybackTimeline,
  evaluation: TimelineEvaluation,
  viewportWidth: number,
  viewportHeight: number,
  enabled: boolean,
  reducedMotion = false,
): SpotlightTransform {
  const pageW = Math.max(1, timeline.width);
  const pageH = Math.max(1, timeline.height);
  const viewW = Math.max(1, viewportWidth);
  const viewH = Math.max(1, viewportHeight);
  const fullPageRect: Rect2D = { x: 0, y: 0, width: pageW, height: pageH };

  let focusRect = fullPageRect;

  if (
    enabled &&
    !evaluation.isComplete &&
    evaluation.activePanelIndex >= 0 &&
    evaluation.activePanelIndex < timeline.panels.length
  ) {
    const activePlan = timeline.panels[evaluation.activePanelIndex];
    const targetRect = buildPaddedFocusRect(activePlan.bounds, pageW, pageH);

    if (reducedMotion) {
      focusRect = targetRect;
    } else {
      // Smooth camera pan/zoom across panel transitions
      const spans = getPanelStartTimes(timeline);
      const activeSpan = spans.find(
        (s) => s.panelIndex === evaluation.activePanelIndex,
      );
      const elapsedInPanel = activeSpan
        ? Math.max(0, evaluation.timeMs - activeSpan.startMs)
        : SPOTLIGHT_TRANSITION_MS;

      if (elapsedInPanel < SPOTLIGHT_TRANSITION_MS) {
        const prevPlan =
          evaluation.activePanelIndex > 0
            ? timeline.panels[evaluation.activePanelIndex - 1]
            : null;
        const fromRect = prevPlan
          ? buildPaddedFocusRect(prevPlan.bounds, pageW, pageH)
          : fullPageRect;
        const blend = easeInOutCubic(elapsedInPanel / SPOTLIGHT_TRANSITION_MS);
        focusRect = lerpRect(fromRect, targetRect, blend);
      } else {
        focusRect = targetRect;
      }

      // Smoothly ease back out to full page over the final ~360ms so completion never hard-cuts
      const isLastPanel =
        evaluation.activePanelIndex === timeline.panels.length - 1;
      const remainingMs = Math.max(0, timeline.totalDurationMs - evaluation.timeMs);
      if (
        isLastPanel &&
        timeline.totalDurationMs > SPOTLIGHT_TRANSITION_MS &&
        remainingMs < SPOTLIGHT_TRANSITION_MS
      ) {
        const zoomOutBlend = easeInOutCubic(
          1 - remainingMs / SPOTLIGHT_TRANSITION_MS,
        );
        focusRect = lerpRect(focusRect, fullPageRect, zoomOutBlend);
      }
    }
  }

  const baseFitScale = Math.min(viewW / pageW, viewH / pageH);
  const desiredScale = Math.min(
    viewW / Math.max(1, focusRect.width),
    viewH / Math.max(1, focusRect.height),
  );
  const scale = enabled
    ? Math.min(desiredScale, baseFitScale * SPOTLIGHT_MAX_ZOOM)
    : baseFitScale;

  const focusCenterX = focusRect.x + focusRect.width * 0.5;
  const focusCenterY = focusRect.y + focusRect.height * 0.5;
  const translateX = viewW * 0.5 - focusCenterX * scale;
  const translateY = viewH * 0.5 - focusCenterY * scale;

  return {
    scale,
    translateX,
    translateY,
    focusRect,
  };
}

function createOffscreenSurface(
  width: number,
  height: number,
): OffscreenSurface | null {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));

  if (typeof OffscreenCanvas === "function") {
    try {
      return new OffscreenCanvas(safeW, safeH);
    } catch {
      // Fall through to HTMLCanvasElement
    }
  }

  if (
    typeof document !== "undefined" &&
    typeof document.createElement === "function"
  ) {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = safeW;
      canvas.height = safeH;
      return canvas;
    } catch {
      return null;
    }
  }

  return null;
}

function getOffscreenContext(surface: OffscreenSurface): Canvas2DLike | null {
  try {
    return surface.getContext("2d") as Canvas2DLike | null;
  } catch {
    return null;
  }
}

function yieldSlice(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => resolve());
    } else if (typeof setTimeout === "function") {
      setTimeout(resolve, 0);
    } else {
      queueMicrotask(resolve);
    }
  });
}

function tracePolygonPath(ctx: Canvas2DLike, polygon: Point2D[], bounds: Rect2D): void {
  ctx.beginPath();
  if (polygon.length >= 3) {
    ctx.moveTo(polygon[0].x, polygon[0].y);
    for (let i = 1; i < polygon.length; i++) {
      ctx.lineTo(polygon[i].x, polygon[i].y);
    }
    ctx.closePath();
  } else {
    ctx.rect(bounds.x, bounds.y, bounds.width, bounds.height);
  }
}

function resolvePanelImageCssFilter(
  panel: ComicPanel | undefined,
  isColoring: boolean,
  overrideFilter?: string,
): string | null {
  if (overrideFilter) return overrideFilter;
  if (isColoring) return null;
  if (panel?.filter === "sepia") return "sepia(0.85)";
  if (panel?.filter === "grayscale") return "grayscale(1)";
  return null;
}

function drawPanelImageCover(
  ctx: Canvas2DLike,
  image: PanelImageSource,
  panel: ComicPanel | undefined,
  bounds: Rect2D,
  isColoring = false,
  overrideFilter?: string,
): void {
  const imgW =
    "naturalWidth" in image && image.naturalWidth > 0
      ? image.naturalWidth
      : image.width;
  const imgH =
    "naturalHeight" in image && image.naturalHeight > 0
      ? image.naturalHeight
      : image.height;
  if (imgW <= 0 || imgH <= 0) return;

  const transform = panel?.imageTransform ?? { x: 0, y: 0, scale: 1, rotation: 0 };
  const coverScale = Math.max(bounds.width / imgW, bounds.height / imgH);
  const drawW = imgW * coverScale * (transform.scale || 1);
  const drawH = imgH * coverScale * (transform.scale || 1);
  const cx = bounds.x + bounds.width * 0.5 + (transform.x || 0);
  const cy = bounds.y + bounds.height * 0.5 + (transform.y || 0);

  ctx.save();
  const cssFilter = resolvePanelImageCssFilter(panel, isColoring, overrideFilter);
  if (cssFilter && "filter" in ctx) {
    ctx.filter = cssFilter;
  }
  ctx.translate(cx, cy);
  if (transform.rotation) {
    ctx.rotate((transform.rotation * Math.PI) / 180);
  }
  ctx.drawImage(image, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
  ctx.restore();
}

/**
 * High-performance Canvas 2D comic playback renderer with:
 * - Beat-boundary `ImageBitmap` (or offscreen canvas fallback) keyframe snapshot cache for `<1ms` scrubbing
 * - Variable EDT stroke width + curvature-modulated velocity easing for Bézier centerline ink strokes
 * - Region-aware watercolor wash composited strictly underneath crisp ink
 * - Spring pop-in (`0.85 -> 1.03 -> 1.0`) for speech bubbles AFTER panel art finishes
 * - Tangent-following fountain pen nib / watercolor brush cursor
 * - Spotlight Panel Camera & `prefers-reduced-motion` crossfade mode
 */
export class PlaybackRenderer {
  private readonly doc: FumettoDocument;
  private readonly page: ComicPage;
  private readonly _timeline: PlaybackTimeline;
  private readonly pixelRatio: number;
  private readonly bubbleById = new Map<string, ComicBubble>();
  private readonly panelImages = new Map<string, PanelImageSource>();

  /**
   * Panel-art-only keyframe snapshots indexed by completed panel count:
   * `0` = blank static page shell, `k` = panels `0..k-1` completed (NO bubbles baked in,
   * so overhanging speech bubbles are always composited cleanly on top of all panels).
   * Bounded by LRU capacity (`MAX_KEYFRAME_CACHE_SLOTS`).
   */
  private readonly keyframeCache = new Map<number, KeyframeSlot>();
  /** Per-panel bounds-cropped transparent completed ink layers so `panel_color` composites color wash strictly underneath ink. */
  private readonly panelInkCache = new Map<string, KeyframeSlot>();
  /** Per-panel incremental gouache reveal mask + `source-in` composite scratch surfaces. */
  private readonly panelPaintCache = new Map<string, PanelPaintSurfaceCache>();

  private cachedReducedMotion: boolean | null = null;
  private lastCursorAngle: number | null = null;
  private lastCursorBeatId: string | null = null;
  private cacheHits = 0;
  private cacheMisses = 0;
  private disposed = false;

  constructor(config: PlaybackRendererConfig) {
    this.doc = config.doc;
    this.page = config.page;
    this._timeline = config.timeline;
    this.pixelRatio = clamp(config.pixelRatio ?? 1, 1, 2);

    for (let i = 0; i < config.page.bubbles.length; i++) {
      const b = config.page.bubbles[i];
      this.bubbleById.set(b.id, b);
    }

    if (config.panelImages) {
      if (config.panelImages instanceof Map) {
        for (const [id, src] of config.panelImages.entries()) {
          this.panelImages.set(id, src);
        }
      } else {
        for (const [id, src] of Object.entries(config.panelImages)) {
          if (src) {
            this.panelImages.set(id, src);
          }
        }
      }
    }
  }

  get timeline(): PlaybackTimeline {
    return this._timeline;
  }

  setPanelImage(panelId: string, image: PanelImageSource): void {
    if (this.disposed) return;
    this.panelImages.set(panelId, image);
    this.invalidateCache();
  }

  invalidateCache(): void {
    for (const slot of this.keyframeCache.values()) {
      disposeSlot(slot);
    }
    this.keyframeCache.clear();

    for (const slot of this.panelInkCache.values()) {
      disposeSlot(slot);
    }
    this.panelInkCache.clear();

    for (const paint of this.panelPaintCache.values()) {
      releaseSurface(paint.maskSurface);
      releaseSurface(paint.paintSurface);
    }
    this.panelPaintCache.clear();
    this.lastCursorAngle = null;
    this.lastCursorBeatId = null;
  }

  getCacheStats(): KeyframeCacheStats {
    let bitmapCount = 0;
    for (const slot of this.keyframeCache.values()) {
      if (slot.bitmap) bitmapCount++;
    }
    return {
      cachedKeyframes: this.keyframeCache.size,
      totalKeyframes: this._timeline.panels.length + 1,
      bitmapCount,
      hits: this.cacheHits,
      misses: this.cacheMisses,
    };
  }

  /**
   * Pre-builds panel-boundary `ImageBitmap` keyframe snapshots incrementally so
   * random forward/backward scrubbing hits GPU bitmaps in `<1ms` within a bounded memory budget.
   */
  async warmKeyframes(
    opts?: Partial<PlaybackOptions>,
    signal?: AbortSignal,
  ): Promise<void> {
    if (this.disposed || signal?.aborted) return;

    const reducedMotion = Boolean(opts?.reducedMotion);
    this.syncCacheMode(reducedMotion);

    const maxPanelCount = Math.min(
      this._timeline.panels.length,
      MAX_KEYFRAME_CACHE_SLOTS - 1,
    );
    for (let completedPanels = 0; completedPanels <= maxPanelCount; completedPanels++) {
      if (this.disposed || signal?.aborted) return;
      const slot = this.getOrBuildKeyframe(completedPanels, reducedMotion);
      if (slot) {
        await this.scheduleBitmapPromotion(
          completedPanels,
          slot,
          this.keyframeCache,
        );
      }
      await yieldSlice();
    }
  }

  /**
   * Renders the comic page at `timeMs` onto `ctx`, returning the `TimelineEvaluation`
   * for UI synchronization (scrubber, active beat label, discussion pause banner).
   */
  renderAt(
    ctx: Canvas2DLike,
    timeMs: number,
    opts?: Partial<PlaybackOptions>,
    viewport?: { width: number; height: number },
  ): TimelineEvaluation {
    const resolvedOpts: PlaybackOptions = {
      ...DEFAULT_PLAYBACK_OPTIONS,
      ...opts,
    };
    const evaluation = evaluateTimelineAt(this._timeline, timeMs);

    if (this.disposed) {
      return evaluation;
    }

    this.syncCacheMode(resolvedOpts.reducedMotion);

    const canvasDims = (ctx as { canvas?: { width: number; height: number } })
      .canvas;
    const viewW = Math.max(
      1,
      viewport?.width ?? canvasDims?.width ?? this._timeline.width,
    );
    const viewH = Math.max(
      1,
      viewport?.height ?? canvasDims?.height ?? this._timeline.height,
    );

    const spotlight = computeSpotlightTransform(
      this._timeline,
      evaluation,
      viewW,
      viewH,
      resolvedOpts.spotlightZoom,
      resolvedOpts.reducedMotion,
    );

    // Clear outer viewport with subtle backdrop matching page paper
    const theme = getComicTheme(this.doc.themeId);
    ctx.save();
    ctx.fillStyle = this.page.backgroundColor || theme.pageBg || "#ffffff";
    ctx.fillRect(0, 0, viewW, viewH);

    ctx.translate(spotlight.translateX, spotlight.translateY);
    ctx.scale(spotlight.scale, spotlight.scale);

    // Clip to canonical page bounds
    ctx.beginPath();
    ctx.rect(0, 0, this._timeline.width, this._timeline.height);
    ctx.clip();

    this.renderPageAt(ctx, evaluation, resolvedOpts, spotlight.scale);

    ctx.restore();
    return evaluation;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.invalidateCache();
  }

  private syncCacheMode(reducedMotion: boolean): void {
    if (
      this.cachedReducedMotion !== null &&
      this.cachedReducedMotion !== reducedMotion
    ) {
      this.invalidateCache();
    }
    this.cachedReducedMotion = reducedMotion;
  }

  private countCompletedPanelArt(evaluation: TimelineEvaluation): number {
    let count = 0;
    for (let i = 0; i < evaluation.panels.length; i++) {
      const state = evaluation.panels[i];
      if (
        state &&
        state.started &&
        state.inkProgress >= 1 &&
        (!state.hasColorBeat || state.colorProgress >= 1)
      ) {
        count++;
      } else {
        break;
      }
    }
    return count;
  }

  private drawVisibleBubbles(
    ctx: Canvas2DLike,
    evaluation: TimelineEvaluation,
    reducedMotion: boolean,
  ): void {
    for (let i = 0; i < evaluation.visibleBubbleIds.length; i++) {
      const id = evaluation.visibleBubbleIds[i];
      const bubble = this.bubbleById.get(id);
      if (!bubble) continue;
      const popP = evaluation.bubblePopProgress[id] ?? 1;
      drawComicBubbleOnCanvas(ctx, bubble, this.doc, popP, reducedMotion);
    }
  }

  private renderPageAt(
    ctx: Canvas2DLike,
    evaluation: TimelineEvaluation,
    opts: PlaybackOptions,
    viewportScale: number,
  ): void {
    const beats = this._timeline.beats;

    // 1. Exact start (t == 0) or empty timeline
    if (beats.length === 0 || evaluation.timeMs <= BOUNDARY_SNAP_EPSILON_MS) {
      const slot = this.getOrBuildKeyframe(0, opts.reducedMotion);
      if (slot) {
        this.blitSlot(ctx, slot);
      } else {
        this.drawStaticPageShell(ctx);
      }
      return;
    }

    // 2. Panel-art keyframe blit + in-progress panel art + ALL visible bubbles strictly ON TOP
    const completedArtCount = evaluation.isComplete
      ? this._timeline.panels.length
      : this.countCompletedPanelArt(evaluation);
    const baseSlot = this.getOrBuildKeyframe(completedArtCount, opts.reducedMotion);

    if (!baseSlot) {
      // Graceful fallback when offscreen canvases are unavailable (e.g. minimal mock ctx)
      this.drawFullStateUncached(ctx, evaluation, opts, viewportScale);
      return;
    }

    this.blitSlot(ctx, baseSlot);

    let cursorTip: {
      tip: Point2D;
      angle: number;
      tool: "pen" | "brush";
      color: string;
      alpha: number;
    } | null = null;

    if (!evaluation.isComplete) {
      for (let i = completedArtCount; i < this._timeline.panels.length; i++) {
        const plan = this._timeline.panels[i];
        const panelState = evaluation.panels[i];
        if (!panelState || !panelState.started) continue;
        if (panelState.inkProgress <= 0 && panelState.colorProgress <= 0) continue;

        const isActivePanel = evaluation.activeBeat?.panelId === plan.panelId;
        const tip = this.drawPanelIncremental(
          ctx,
          plan,
          panelState,
          opts,
          isActivePanel ? evaluation.activeBeat?.id ?? null : null,
        );
        if (isActivePanel && tip) {
          cursorTip = tip;
        }
      }
    }

    // Always composite all visible bubbles AFTER all panels so overhanging speech bubbles
    // are never clipped or overwritten by subsequent panels (matches uncached Z-order).
    this.drawVisibleBubbles(ctx, evaluation, opts.reducedMotion);

    if (cursorTip && opts.showPenCursor && !opts.reducedMotion) {
      const cursorScale = clamp(1 / Math.sqrt(Math.max(0.5, viewportScale)), 0.7, 1.3);
      drawPlaybackCursor(
        ctx,
        cursorTip.tip.x,
        cursorTip.tip.y,
        cursorTip.angle,
        cursorTip.tool,
        cursorTip.color,
        cursorTip.alpha,
        cursorScale,
      );
    }
  }

  private evictKeyframesIfNeeded(): void {
    while (this.keyframeCache.size >= MAX_KEYFRAME_CACHE_SLOTS) {
      const oldestKey = this.keyframeCache.keys().next().value;
      if (oldestKey === undefined) break;
      const evicted = this.keyframeCache.get(oldestKey);
      this.keyframeCache.delete(oldestKey);
      if (evicted) {
        disposeSlot(evicted);
      }
    }
  }

  private getOrBuildKeyframe(
    completedPanels: number,
    reducedMotion: boolean,
  ): KeyframeSlot | null {
    const clampedCount = clamp(
      Math.floor(completedPanels),
      0,
      this._timeline.panels.length,
    );
    const existing = this.keyframeCache.get(clampedCount);
    if (existing) {
      // Refresh LRU recency
      this.keyframeCache.delete(clampedCount);
      this.keyframeCache.set(clampedCount, existing);
      this.cacheHits++;
      return existing;
    }

    this.cacheMisses++;
    const surface = createOffscreenSurface(
      this._timeline.width * this.pixelRatio,
      this._timeline.height * this.pixelRatio,
    );
    if (!surface) {
      return null;
    }

    const sctx = getOffscreenContext(surface);
    if (!sctx) {
      releaseSurface(surface);
      return null;
    }

    sctx.save();
    sctx.scale(this.pixelRatio, this.pixelRatio);

    if (clampedCount === 0) {
      this.drawStaticPageShell(sctx);
    } else {
      const prevSlot = this.keyframeCache.get(clampedCount - 1);
      if (prevSlot) {
        // Fast incremental build on top of previous cached panel-art keyframe
        this.blitSlot(sctx, prevSlot);
        this.drawCompletedPanelArt(sctx, clampedCount - 1, reducedMotion);
      } else {
        this.drawStaticPageShell(sctx);
        for (let i = 0; i < clampedCount; i++) {
          this.drawCompletedPanelArt(sctx, i, reducedMotion);
        }
      }
    }

    sctx.restore();

    this.evictKeyframesIfNeeded();
    const slot: KeyframeSlot = {
      surface,
      bitmap: null,
      promotionPromise: null,
    };
    this.keyframeCache.set(clampedCount, slot);
    void this.scheduleBitmapPromotion(clampedCount, slot, this.keyframeCache);
    return slot;
  }

  private drawCompletedPanelArt(
    ctx: Canvas2DLike,
    panelIndex: number,
    reducedMotion: boolean,
  ): void {
    const plan = this._timeline.panels[panelIndex];
    if (!plan) return;

    const hasColorBeat = plan.colorDurationMs > 0;
    const panelState: PanelTimelineState = {
      panelId: plan.panelId,
      panelIndex,
      started: true,
      completed: true,
      inkProgress: 1,
      colorProgress: hasColorBeat ? 1 : 0,
      hasColorBeat,
      isWaitingForDiscussion: false,
      visibleBubbleIds: [],
      bubblePopProgress: {},
    };

    this.drawPanelIncremental(
      ctx,
      plan,
      panelState,
      { ...DEFAULT_PLAYBACK_OPTIONS, reducedMotion, showPenCursor: false },
      null,
    );
  }

  private getOrBuildPanelInkLayer(plan: PanelPlaybackPlan): KeyframeSlot | null {
    const existing = this.panelInkCache.get(plan.panelId);
    if (existing) {
      return existing;
    }

    const bx = Math.floor(plan.bounds.x);
    const by = Math.floor(plan.bounds.y);
    const bw = Math.max(1, Math.ceil(plan.bounds.x + plan.bounds.width) - bx);
    const bh = Math.max(1, Math.ceil(plan.bounds.y + plan.bounds.height) - by);
    const layerBounds: Rect2D = { x: bx, y: by, width: bw, height: bh };

    const surface = createOffscreenSurface(
      bw * this.pixelRatio,
      bh * this.pixelRatio,
    );
    if (!surface) {
      return null;
    }

    const sctx = getOffscreenContext(surface);
    if (!sctx) {
      releaseSurface(surface);
      return null;
    }

    sctx.save();
    sctx.scale(this.pixelRatio, this.pixelRatio);
    sctx.translate(-layerBounds.x, -layerBounds.y);
    tracePolygonPath(sctx, plan.polygon, plan.bounds);
    sctx.clip();

    for (let i = 0; i < plan.inkStrokes.length; i++) {
      drawTracedStrokeProgress(sctx, plan.inkStrokes[i], 1);
    }

    sctx.restore();

    const slot: KeyframeSlot = {
      surface,
      bitmap: null,
      promotionPromise: null,
      bounds: layerBounds,
    };
    this.panelInkCache.set(plan.panelId, slot);
    void this.scheduleBitmapPromotion(plan.panelId, slot, this.panelInkCache);
    return slot;
  }

  private scheduleBitmapPromotion<K>(
    key: K,
    slot: KeyframeSlot,
    map: Map<K, KeyframeSlot>,
  ): Promise<void> {
    if (slot.bitmap || !slot.surface || typeof createImageBitmap !== "function") {
      return Promise.resolve();
    }
    if (slot.promotionPromise) {
      return slot.promotionPromise;
    }

    const surfaceToPromote = slot.surface;
    const promise = createImageBitmap(surfaceToPromote)
      .then((bmp) => {
        if (this.disposed || map.get(key) !== slot || slot.bitmap) {
          bmp.close();
          return;
        }
        slot.bitmap = bmp;
        // Release backing OffscreenCanvas immediately so memory is not doubled!
        if (slot.surface === surfaceToPromote) {
          releaseSurface(slot.surface);
          slot.surface = null;
        }
      })
      .catch(() => {
        // Offscreen canvas fallback remains active
      })
      .finally(() => {
        slot.promotionPromise = null;
      });

    slot.promotionPromise = promise;
    return promise;
  }

  private blitSlot(ctx: Canvas2DLike, slot: KeyframeSlot): void {
    const source: CanvasImageSource | null = slot.bitmap ?? slot.surface;
    if (!source) return;
    if (slot.bounds) {
      ctx.drawImage(
        source,
        slot.bounds.x,
        slot.bounds.y,
        slot.bounds.width,
        slot.bounds.height,
      );
    } else {
      ctx.drawImage(source, 0, 0, this._timeline.width, this._timeline.height);
    }
  }

  private drawStaticPageShell(ctx: Canvas2DLike): void {
    const theme = getComicTheme(this.doc.themeId);
    const pageBg = this.page.backgroundColor || theme.pageBg || "#ffffff";
    ctx.fillStyle = pageBg;
    ctx.fillRect(0, 0, this._timeline.width, this._timeline.height);

    // Faint pencil-style layout guides for panels before they are drawn
    const borderColor = this.doc.styleOptions.borderColor || theme.borderColor;
    for (let i = 0; i < this._timeline.panels.length; i++) {
      const plan = this._timeline.panels[i];
      ctx.save();
      tracePolygonPath(ctx, plan.polygon, plan.bounds);
      ctx.strokeStyle = borderColor;
      ctx.globalAlpha = 0.14;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  private drawFullStateUncached(
    ctx: Canvas2DLike,
    evaluation: TimelineEvaluation,
    opts: PlaybackOptions,
    viewportScale: number,
  ): void {
    this.drawStaticPageShell(ctx);

    let activeCursor: {
      tip: Point2D;
      angle: number;
      tool: "pen" | "brush";
      color: string;
      alpha: number;
    } | null = null;

    // Draw panels in strict LTR reading order
    for (let i = 0; i < this._timeline.panels.length; i++) {
      const plan = this._timeline.panels[i];
      const state = evaluation.panels[i];
      if (!state || !state.started) continue;
      if (state.inkProgress <= 0 && state.colorProgress <= 0) continue;

      const isActivePanel =
        evaluation.activeBeat?.panelId === plan.panelId &&
        !evaluation.isComplete;

      const tip = this.drawPanelIncremental(
        ctx,
        plan,
        state,
        opts,
        isActivePanel ? evaluation.activeBeat?.id ?? null : null,
      );
      if (isActivePanel && tip) {
        activeCursor = tip;
      }
    }

    // Draw visible bubbles sorted by zIndex / reading reveal order
    this.drawVisibleBubbles(ctx, evaluation, opts.reducedMotion);

    if (activeCursor && opts.showPenCursor && !opts.reducedMotion) {
      const cursorScale = clamp(1 / Math.sqrt(Math.max(0.5, viewportScale)), 0.7, 1.3);
      drawPlaybackCursor(
        ctx,
        activeCursor.tip.x,
        activeCursor.tip.y,
        activeCursor.angle,
        activeCursor.tool,
        activeCursor.color,
        activeCursor.alpha,
        cursorScale,
      );
    }
  }

  private drawPanelIncremental(
    ctx: Canvas2DLike,
    plan: PanelPlaybackPlan,
    state: PanelTimelineState,
    opts: PlaybackOptions,
    activeBeatId: string | null,
  ): {
    tip: Point2D;
    angle: number;
    tool: "pen" | "brush";
    color: string;
    alpha: number;
  } | null {
    const theme = getComicTheme(this.doc.themeId);
    const panel = this.page.panels[plan.panelId];
    const isColoring = Boolean(
      this.doc.styleOptions.coloringMode || panel?.filter === "coloring",
    );
    const panelBg = isColoring
      ? "#ffffff"
      : panel?.backgroundColor || theme.panelBg || "#ffffff";

    let cursorInfo: {
      tip: Point2D;
      angle: number;
      tool: "pen" | "brush";
      color: string;
      alpha: number;
    } | null = null;

    ctx.save();
    tracePolygonPath(ctx, plan.polygon, plan.bounds);
    ctx.clip();

    // 1. Panel paper fill
    ctx.fillStyle = panelBg;
    ctx.fillRect(
      plan.bounds.x - 2,
      plan.bounds.y - 2,
      plan.bounds.width + 4,
      plan.bounds.height + 4,
    );

    const realImg = this.panelImages.get(plan.panelId);

    // 2. PAINTERLY COLOR REVEAL LAYER (composited strictly UNDER crisp ink!)
    if (!isColoring && state.colorProgress > 0) {
      if (opts.reducedMotion) {
        const alpha = easeOutCubic(state.colorProgress);
        ctx.save();
        ctx.globalAlpha *= alpha;
        if (realImg) {
          drawPanelImageCover(ctx, realImg, panel, plan.bounds, isColoring);
        } else {
          for (let i = 0; i < plan.colorStrokes.length; i++) {
            drawColorWashStrokeProgress(ctx, plan.colorStrokes[i], 1);
          }
        }
        ctx.restore();
      } else if (realImg && plan.colorStrokes.length > 0) {
        // SOTA 60fps Incremental Feathered-Mask `source-in` Composite of REAL pristine artwork
        const washTip = this.drawPanelPainterlyMaskedImage(
          ctx,
          plan,
          panel,
          realImg,
          state.colorProgress,
        );

        if (washTip && state.colorProgress < 1) {
          const angle = this.nextSmoothedAngle(
            activeBeatId,
            washTip.tip.tangentAngle,
          );
          const fadeOut =
            state.colorProgress > 0.92
              ? clamp((1 - state.colorProgress) / 0.08, 0, 1)
              : 1;
          cursorInfo = {
            tip: washTip.tip.tip,
            angle,
            tool: "brush",
            color: washTip.color,
            alpha: fadeOut * washTip.alpha,
          };
        }
      } else if (realImg) {
        // Panel has real artwork but no color strokes -> smooth fade-in
        ctx.save();
        ctx.globalAlpha *= easeInOutCubic(state.colorProgress);
        drawPanelImageCover(ctx, realImg, panel, plan.bounds, isColoring);
        ctx.restore();
      } else {
        // Graceful fallback when realImg is absent: stamp colored strokes directly
        const washTip = this.drawPanelColorWashes(
          ctx,
          plan.colorStrokes,
          state.colorProgress,
        );
        if (washTip && state.colorProgress < 1) {
          const angle = this.nextSmoothedAngle(
            activeBeatId,
            washTip.tip.tangentAngle,
          );
          const fadeOut =
            state.colorProgress > 0.92
              ? clamp((1 - state.colorProgress) / 0.08, 0, 1)
              : 1;
          cursorInfo = {
            tip: washTip.tip.tip,
            angle,
            tool: "brush",
            color: washTip.color,
            alpha: fadeOut * washTip.alpha,
          };
        }
      }
    }

    // 3. INK LAYER (composited strictly ON TOP of color wash; cleanly fades out as real artwork reveals!)
    if (state.inkProgress > 0) {
      const inkOverlayAlpha =
        realImg && !isColoring
          ? computeInkOverlayAlpha(state.colorProgress)
          : 1;

      if (isColoring && plan.inkStrokes.length === 0) {
        // Fallback for cross-origin non-CORS images in Coloring Mode where getImageData
        // threw SecurityError: reveal via high-contrast grayscale CSS filter instead of blank white.
        if (realImg) {
          ctx.save();
          ctx.globalAlpha *= easeOutCubic(state.inkProgress);
          drawPanelImageCover(
            ctx,
            realImg,
            panel,
            plan.bounds,
            true,
            COLORING_FALLBACK_CSS_FILTER,
          );
          ctx.restore();
        }
      } else if (inkOverlayAlpha > 0.005) {
        if (opts.reducedMotion) {
          ctx.save();
          ctx.globalAlpha *= easeOutCubic(state.inkProgress) * inkOverlayAlpha;
          const cachedInk = this.getOrBuildPanelInkLayer(plan);
          if (cachedInk) {
            this.blitSlot(ctx, cachedInk);
          } else {
            for (let i = 0; i < plan.inkStrokes.length; i++) {
              drawTracedStrokeProgress(ctx, plan.inkStrokes[i], 1);
            }
          }
          ctx.restore();
        } else if (state.inkProgress >= 1) {
          // Fast path during color wash or completed panel: blit cached transparent ink layer with clean handoff alpha
          ctx.save();
          ctx.globalAlpha *= inkOverlayAlpha;
          const cachedInk = this.getOrBuildPanelInkLayer(plan);
          if (cachedInk) {
            this.blitSlot(ctx, cachedInk);
          } else {
            for (let i = 0; i < plan.inkStrokes.length; i++) {
              drawTracedStrokeProgress(ctx, plan.inkStrokes[i], 1);
            }
          }
          ctx.restore();
        } else {
          const inkTip = this.drawPanelInkStrokes(
            ctx,
            plan.inkStrokes,
            state.inkProgress,
          );
          if (inkTip) {
            const angle = this.nextSmoothedAngle(
              activeBeatId,
              inkTip.tip.tangentAngle,
            );
            const fadeOut =
              state.inkProgress > 0.95
                ? clamp((1 - state.inkProgress) / 0.05, 0, 1)
                : 1;
            cursorInfo = {
              tip: inkTip.tip.tip,
              angle,
              tool: "pen",
              color: inkTip.color,
              alpha: fadeOut,
            };
          }
        }
      }
    }

    // 4. Optional panel caption strip inside panel
    if (panel?.caption && panel.caption.trim().length > 0 && state.inkProgress >= 0.85) {
      const capAlpha = clamp((state.inkProgress - 0.85) / 0.15, 0, 1);
      this.drawPanelCaptionStrip(ctx, plan.bounds, panel, theme, capAlpha);
    }

    ctx.restore();

    // 5. Crisp panel border drawn cleanly over clipped panel edges
    if (this.doc.styleOptions.borderStyle !== "none") {
      const borderAlpha =
        state.inkProgress >= 1 ? 1 : clamp(state.inkProgress * 3.5, 0.25, 1);
      ctx.save();
      ctx.globalAlpha *= borderAlpha;
      tracePolygonPath(ctx, plan.polygon, plan.bounds);
      ctx.strokeStyle = this.doc.styleOptions.borderColor || theme.borderColor;
      ctx.lineWidth = Math.max(
        1,
        this.doc.styleOptions.borderWidth || theme.borderWidth,
      );
      ctx.lineJoin = "miter";
      ctx.stroke();
      ctx.restore();
    }

    return cursorInfo;
  }

  private drawPanelInkStrokes(
    ctx: Canvas2DLike,
    strokes: TracedStroke[],
    progress: number,
  ): { tip: StrokeDrawTip; color: string } | null {
    if (strokes.length === 0 || progress <= 0) {
      return null;
    }

    // Weight each stroke's time budget smoothly by arc length + small pen-lift cost
    const weights = new Float64Array(strokes.length);
    let totalWeight = 0;
    for (let i = 0; i < strokes.length; i++) {
      const w = Math.max(12, strokes[i].totalLength) + 14;
      weights[i] = w;
      totalWeight += w;
    }

    const budget = clamp(progress, 0, 1) * totalWeight;
    let consumed = 0;
    let lastTip: { tip: StrokeDrawTip; color: string } | null = null;

    for (let i = 0; i < strokes.length; i++) {
      const stroke = strokes[i];
      const w = weights[i];

      if (consumed + w <= budget) {
        const tip = drawTracedStrokeProgress(ctx, stroke, 1);
        if (tip) {
          lastTip = { tip, color: stroke.color || "#18181b" };
        }
        consumed += w;
      } else {
        const localP = clamp((budget - consumed) / w, 0, 1);
        if (localP > 0) {
          const tip = drawTracedStrokeProgress(ctx, stroke, localP);
          if (tip) {
            lastTip = { tip, color: stroke.color || "#18181b" };
          }
        }
        break;
      }
    }

    return lastTip;
  }

  private clearSurfaceContext(
    sctx: Canvas2DLike,
    pixelWidth: number,
    pixelHeight: number,
  ): void {
    if (typeof sctx.clearRect === "function") {
      sctx.clearRect(0, 0, pixelWidth, pixelHeight);
    }
  }

  private getOrCreatePanelPaintCache(
    plan: PanelPlaybackPlan,
  ): PanelPaintSurfaceCache | null {
    const bx = Math.floor(plan.bounds.x);
    const by = Math.floor(plan.bounds.y);
    const bw = Math.max(1, Math.ceil(plan.bounds.x + plan.bounds.width) - bx);
    const bh = Math.max(1, Math.ceil(plan.bounds.y + plan.bounds.height) - by);
    const pixelWidth = Math.max(1, Math.round(bw * this.pixelRatio));
    const pixelHeight = Math.max(1, Math.round(bh * this.pixelRatio));

    const existing = this.panelPaintCache.get(plan.panelId);
    if (
      existing &&
      existing.pixelWidth === pixelWidth &&
      existing.pixelHeight === pixelHeight &&
      existing.bounds.x === bx &&
      existing.bounds.y === by
    ) {
      return existing;
    }

    if (existing) {
      releaseSurface(existing.maskSurface);
      releaseSurface(existing.paintSurface);
      this.panelPaintCache.delete(plan.panelId);
    }

    const maskSurface = createOffscreenSurface(pixelWidth, pixelHeight);
    if (!maskSurface) return null;
    const paintSurface = createOffscreenSurface(pixelWidth, pixelHeight);
    if (!paintSurface) {
      releaseSurface(maskSurface);
      return null;
    }

    const entry: PanelPaintSurfaceCache = {
      bounds: { x: bx, y: by, width: bw, height: bh },
      pixelWidth,
      pixelHeight,
      maskSurface,
      paintSurface,
      lastMaskProgress: 0,
      strokesRef: plan.colorStrokes,
    };
    this.panelPaintCache.set(plan.panelId, entry);
    return entry;
  }

  /**
   * Evaluates the proportional brush cursor position, tangent angle, active color,
   * and lift-travel alpha at normalized `progress ∈ [0, 1]`.
   */
  private evaluateWashCursorAt(
    schedule: CompiledWashSchedule,
    progress: number,
  ): { tip: StrokeDrawTip; color: string; alpha: number } | null {
    const { slots, totalWeight } = schedule;
    if (slots.length === 0 || progress <= 0) return null;

    const budget = clamp(progress, 0, 1) * totalWeight;
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (budget > slot.endWeight && i < slots.length - 1) {
        continue;
      }

      // Smooth brush-lift travel between consecutive strokes
      if (slot.liftWeight > 1e-4 && budget < slot.drawStartWeight && slot.prevEnd && slot.compiled.pts.length > 0) {
        const liftFrac = clamp((budget - slot.startWeight) / slot.liftWeight, 0, 1);
        const easedLift = easeInOutCubic(liftFrac);
        const startPt = slot.compiled.pts[0];
        const dx = startPt.x - slot.prevEnd.x;
        const dy = startPt.y - slot.prevEnd.y;
        const angle = Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : 0;
        return {
          tip: {
            tip: {
              x: lerp(slot.prevEnd.x, startPt.x, easedLift),
              y: lerp(slot.prevEnd.y, startPt.y, easedLift),
            },
            tangentAngle: angle,
          },
          color: slot.stroke.color,
          alpha: 0.65,
        };
      }

      const localP = clamp((budget - slot.drawStartWeight) / Math.max(1e-4, slot.drawWeight), 0, 1);
      const dist = easeInOutCubic(localP) * slot.compiled.totalLength;
      const sample = sampleWashStrokeAtDist(slot.compiled, dist);
      return {
        tip: { tip: sample.point, tangentAngle: sample.tangentAngle },
        color: slot.stroke.color,
        alpha: 1,
      };
    }

    return null;
  }

  /**
   * 60fps Incremental Feathered-Mask `source-in` Composite:
   * - Forward playback stamps ONLY newly covered `(lastMaskProgress -> progress]` onto `maskSurface`
   * - Backward scrub clears `maskSurface` & replays cleanly
   * - Over `[0.88, 1.0]`, smoothly seals `paintSurface` mask to full `alpha = 1.0`
   * - Composites REAL pristine panel artwork via `globalCompositeOperation = "source-in"`
   */
  private drawPanelPainterlyMaskedImage(
    ctx: Canvas2DLike,
    plan: PanelPlaybackPlan,
    panel: ComicPanel | undefined,
    realImg: PanelImageSource,
    progress: number,
  ): { tip: StrokeDrawTip; color: string; alpha: number } | null {
    const p = clamp(progress, 0, 1);
    const schedule = compileWashSchedule(plan.colorStrokes);
    const cursor = this.evaluateWashCursorAt(schedule, p);

    const cache = this.getOrCreatePanelPaintCache(plan);
    const maskCtx = cache ? getOffscreenContext(cache.maskSurface) : null;
    const paintCtx = cache ? getOffscreenContext(cache.paintSurface) : null;

    // Graceful fallback if offscreen canvases are unavailable in the host environment
    if (!cache || !maskCtx || !paintCtx) {
      this.drawPanelColorWashes(ctx, plan.colorStrokes, p);
      const blendP = easeInOutCubic(clamp((p - 0.35) / 0.65, 0, 1));
      if (blendP > 0.005) {
        ctx.save();
        ctx.globalAlpha *= blendP;
        drawPanelImageCover(ctx, realImg, panel, plan.bounds, false);
        ctx.restore();
      }
      return cursor;
    }

    const { bounds: layerBounds, pixelWidth, pixelHeight } = cache;

    // Backward scrub or stroke-list replacement -> clear maskSurface and replay cleanly
    if (cache.strokesRef !== plan.colorStrokes || p < cache.lastMaskProgress - 1e-5) {
      maskCtx.save();
      this.clearSurfaceContext(maskCtx, pixelWidth, pixelHeight);
      maskCtx.restore();
      cache.lastMaskProgress = 0;
      cache.strokesRef = plan.colorStrokes;
    }

    // Incremental O(delta) mask stamping on forward playback
    if (p > cache.lastMaskProgress + 1e-5) {
      const prevBudget = cache.lastMaskProgress * schedule.totalWeight;
      const currBudget = p * schedule.totalWeight;
      const stamp = getOrCreateGouacheBrushStamp();

      maskCtx.save();
      maskCtx.scale(this.pixelRatio, this.pixelRatio);
      maskCtx.translate(-layerBounds.x, -layerBounds.y);
      tracePolygonPath(maskCtx, plan.polygon, plan.bounds);
      maskCtx.clip();

      for (let i = 0; i < schedule.slots.length; i++) {
        const slot = schedule.slots[i];
        if (slot.endWeight <= prevBudget) continue;
        if (slot.drawStartWeight >= currBudget) break;

        const prevLocalP = clamp(
          (prevBudget - slot.drawStartWeight) / Math.max(1e-4, slot.drawWeight),
          0,
          1,
        );
        const currLocalP = clamp(
          (currBudget - slot.drawStartWeight) / Math.max(1e-4, slot.drawWeight),
          0,
          1,
        );
        const fromDist = easeInOutCubic(prevLocalP) * slot.compiled.totalLength;
        const toDist = easeInOutCubic(currLocalP) * slot.compiled.totalLength;

        if (toDist > fromDist + 1e-4) {
          stampWashMaskInterval(
            maskCtx,
            slot.stroke,
            slot.compiled,
            fromDist,
            toDist,
            stamp,
          );
        }
      }

      maskCtx.restore();
      cache.lastMaskProgress = p;
    }

    // Composite mask -> paintSurface, apply [0.88, 1.0] full-alpha seal, then `source-in` REAL artwork
    paintCtx.save();
    paintCtx.globalCompositeOperation = "source-over";
    paintCtx.globalAlpha = 1;
    this.clearSurfaceContext(paintCtx, pixelWidth, pixelHeight);
    paintCtx.drawImage(cache.maskSurface, 0, 0, pixelWidth, pixelHeight);

    if (p > 0.88) {
      const sealAlpha = smoothstep(0.88, 1.0, p);
      if (sealAlpha > 1e-4) {
        paintCtx.globalAlpha = sealAlpha;
        paintCtx.fillStyle = "#ffffff";
        paintCtx.fillRect(0, 0, pixelWidth, pixelHeight);
      }
    }

    paintCtx.globalCompositeOperation = "source-in";
    paintCtx.globalAlpha = 1;
    paintCtx.save();
    paintCtx.scale(this.pixelRatio, this.pixelRatio);
    paintCtx.translate(-layerBounds.x, -layerBounds.y);
    drawPanelImageCover(paintCtx, realImg, panel, plan.bounds, false);
    paintCtx.restore();
    paintCtx.globalCompositeOperation = "source-over";
    paintCtx.restore();

    // Blit masked real artwork onto main canvas (preserving panel sepia/grayscale CSS filters!)
    ctx.save();
    const cssFilter = resolvePanelImageCssFilter(panel, false);
    if (cssFilter && "filter" in ctx) {
      ctx.filter = cssFilter;
    }
    ctx.drawImage(
      cache.paintSurface,
      layerBounds.x,
      layerBounds.y,
      layerBounds.width,
      layerBounds.height,
    );
    ctx.restore();

    return cursor;
  }

  private drawPanelColorWashes(
    ctx: Canvas2DLike,
    strokes: ColorWashStroke[],
    progress: number,
  ): { tip: StrokeDrawTip; color: string; alpha: number } | null {
    if (strokes.length === 0 || progress <= 0) {
      return null;
    }

    const p = clamp(progress, 0, 1);
    const schedule = compileWashSchedule(strokes);
    const budget = p * schedule.totalWeight;

    for (let i = 0; i < schedule.slots.length; i++) {
      const slot = schedule.slots[i];
      if (slot.drawStartWeight >= budget) break;
      const localP = clamp(
        (budget - slot.drawStartWeight) / Math.max(1e-4, slot.drawWeight),
        0,
        1,
      );
      if (localP > 0) {
        drawColorWashStrokeProgress(ctx, slot.stroke, localP);
      }
    }

    return this.evaluateWashCursorAt(schedule, p);
  }

  private drawPanelCaptionStrip(
    ctx: Canvas2DLike,
    bounds: Rect2D,
    panel: ComicPanel,
    theme: ReturnType<typeof getComicTheme>,
    alpha: number,
  ): void {
    const text = panel.caption?.trim();
    if (!text) return;

    const stripH = Math.min(34, Math.max(24, bounds.height * 0.16));
    const stripY =
      panel.captionPosition === "bottom"
        ? bounds.y + bounds.height - stripH
        : bounds.y;

    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.fillStyle = theme.captionFill;
    ctx.fillRect(bounds.x, stripY, bounds.width, stripH);

    ctx.strokeStyle = this.doc.styleOptions.borderColor || theme.borderColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const borderY =
      panel.captionPosition === "bottom" ? stripY : stripY + stripH;
    ctx.moveTo(bounds.x, borderY);
    ctx.lineTo(bounds.x + bounds.width, borderY);
    ctx.stroke();

    ctx.fillStyle = theme.captionTextColor;
    ctx.font = `600 13px ${resolveComicFontStack("Nunito")}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText(
      text,
      bounds.x + 10,
      stripY + stripH * 0.5,
      Math.max(10, bounds.width - 20),
    );
    ctx.restore();
  }

  private nextSmoothedAngle(
    activeBeatId: string | null,
    targetAngle: number,
  ): number {
    if (activeBeatId !== this.lastCursorBeatId) {
      this.lastCursorBeatId = activeBeatId;
      this.lastCursorAngle = targetAngle;
      return targetAngle;
    }
    const smoothed = smoothCursorAngle(this.lastCursorAngle, targetAngle, 0.3);
    this.lastCursorAngle = smoothed;
    return smoothed;
  }
}
