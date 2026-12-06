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
  ColorWashBrushKind,
  ColorWashStroke,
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
  compileInkSchedule,
  compileKinematicStroke,
  evaluateBallisticLift,
  evaluateInkScheduleAt,
  sampleCompiledStrokeAtDist,
  sampleKinematicStrokeAtTime,
  type CompiledKinematicStroke,
} from "./kinematics";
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
  /** Half-resolution scratch surface for live wet-edge watercolor pigment pooling. */
  wetEdgeSurface: OffscreenSurface | null;
  wetEdgeWidth: number;
  wetEdgeHeight: number;
  /** Lazily allocated full-panel scratch surface for mask-aware local ink handoff. */
  inkScratchSurface: OffscreenSurface | null;
  /** Last colorProgress [0..1] stamped into maskSurface (pure stamps, unsealed). */
  lastMaskProgress: number;
  /** Identity of strokes array last stamped into maskSurface. */
  strokesRef: ColorWashStroke[];
}

interface PanelDryInkCache {
  bounds: Rect2D;
  pixelWidth: number;
  pixelHeight: number;
  drySurface: OffscreenSurface;
  /** Count of completed strokes [0 .. dryStrokeCount - 1] already stamped onto drySurface. */
  dryStrokeCount: number;
  /** Identity of strokes array last stamped into drySurface. */
  strokesRef: TracedStroke[];
}

interface CompiledWashStroke {
  pts: Point2D[];
  cumLen: Float32Array;
  totalLength: number;
  startAngle: number;
  endAngle: number;
}

interface CompiledWashSlot {
  stroke: ColorWashStroke;
  compiled: CompiledWashStroke;
  brushKind: ColorWashBrushKind;
  startWeight: number;
  drawStartWeight: number;
  endWeight: number;
  liftWeight: number;
  drawWeight: number;
  prevEnd: Point2D | null;
  prevEndAngle: number;
}

interface CompiledWashSchedule {
  slots: CompiledWashSlot[];
  totalWeight: number;
}

const MAX_KEYFRAME_CACHE_SLOTS = 12;
const COLORING_FALLBACK_CSS_FILTER = "grayscale(1) contrast(2.3) brightness(1.08)";
const BRUSH_STAMP_SIZE = 64;
const PAPER_TILE_SIZE = 128;
const WASH_REGION_BREATH_WEIGHT = 12;

const cachedBrushStamps: Record<ColorWashBrushKind, OffscreenSurface | null> = {
  hake_broad: null,
  filbert_contour: null,
  sable_focal: null,
};
let cachedBristolPaperTile: OffscreenSurface | null = null;
let cachedColdPressTile: OffscreenSurface | null = null;
const bristolPatternByCtx = new WeakMap<Canvas2DLike, CanvasPattern | null>();
const coldPressPatternByCtx = new WeakMap<Canvas2DLike, CanvasPattern | null>();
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

const SPOTLIGHT_TRANSITION_MS = 360;
const SPOTLIGHT_PADDING_RATIO = 0.14;
const SPOTLIGHT_MAX_ZOOM = 2.25;
const BOUNDARY_SNAP_EPSILON_MS = 0.5;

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

function parseHexRgb(color: string): [number, number, number] | null {
  const trimmed = color.trim();
  if (trimmed.length !== 7 || trimmed[0] !== "#") return null;
  const n = Number.parseInt(trimmed.slice(1), 16);
  if (!Number.isFinite(n)) return null;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Blends warm wet sepia-ink (`#2f241d`) smoothly into settled ink color as a stroke dries.
 */
function blendWarmWetInkColor(settledColor: string, dryRatio: number): string {
  const rgb = parseHexRgb(settledColor);
  if (!rgb) return settledColor;
  const t = clamp(dryRatio, 0, 1);
  const r = Math.round(lerp(47, rgb[0], t));
  const g = Math.round(lerp(36, rgb[1], t));
  const b = Math.round(lerp(29, rgb[2], t));
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Deterministic 2D hash in `[0, 1]` for tileable paper grain synthesis.
 */
function tileHash2D(x: number, y: number, period: number, seed: number): number {
  const wx = ((x % period) + period) % period;
  const wy = ((y % period) + period) % period;
  let h = Math.imul(wx + 374761393, 668265263) ^ Math.imul(wy + 1274126177, 2246822519) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * Lazily generates a tileable 128x128 world-space Bristol board paper tooth pattern.
 * Uses sparse warm-white paper micro-peaks so ink gains organic tooth without darkening edges.
 */
function getOrCreateBristolPaperPattern(ctx: Canvas2DLike): CanvasPattern | null {
  if (typeof ctx.createPattern !== "function") {
    return null;
  }
  if (bristolPatternByCtx.has(ctx)) {
    return bristolPatternByCtx.get(ctx) ?? null;
  }

  if (!cachedBristolPaperTile) {
    const surface = createOffscreenSurface(PAPER_TILE_SIZE, PAPER_TILE_SIZE);
    const sctx = surface ? getOffscreenContext(surface) : null;
    if (surface && sctx && typeof sctx.createImageData === "function" && typeof sctx.putImageData === "function") {
      const img = sctx.createImageData(PAPER_TILE_SIZE, PAPER_TILE_SIZE);
      const data = img.data;
      for (let y = 0; y < PAPER_TILE_SIZE; y++) {
        for (let x = 0; x < PAPER_TILE_SIZE; x++) {
          const fine = tileHash2D(x, y, PAPER_TILE_SIZE, 1337);
          const fiber = tileHash2D(x >> 1, y, PAPER_TILE_SIZE >> 1, 7919);
          const tooth = 0.68 * fine + 0.32 * fiber;
          const idx = (y * PAPER_TILE_SIZE + x) * 4;
          // Sparse micro-tooth peaks only: zero dark pixels so edges never darken
          const a = tooth > 0.62 ? Math.round(((tooth - 0.62) / 0.38) * 92) : 0;
          data[idx] = 255;
          data[idx + 1] = 252;
          data[idx + 2] = 246;
          data[idx + 3] = a;
        }
      }
      sctx.putImageData(img, 0, 0);
      cachedBristolPaperTile = surface;
    } else if (surface) {
      releaseSurface(surface);
    }
  }

  const pattern = cachedBristolPaperTile
    ? ctx.createPattern(cachedBristolPaperTile, "repeat")
    : null;
  bristolPatternByCtx.set(ctx, pattern);
  return pattern;
}

/**
 * Lazily generates a tileable 128x128 cold-press watercolor paper grain pattern
 * (warm light neutral valleys for subtle `multiply` texturing that dries to 0 by p = 1).
 */
function getOrCreateColdPressPattern(ctx: Canvas2DLike): CanvasPattern | null {
  if (typeof ctx.createPattern !== "function") {
    return null;
  }
  if (coldPressPatternByCtx.has(ctx)) {
    return coldPressPatternByCtx.get(ctx) ?? null;
  }

  if (!cachedColdPressTile) {
    const surface = createOffscreenSurface(PAPER_TILE_SIZE, PAPER_TILE_SIZE);
    const sctx = surface ? getOffscreenContext(surface) : null;
    if (surface && sctx && typeof sctx.createImageData === "function" && typeof sctx.putImageData === "function") {
      const img = sctx.createImageData(PAPER_TILE_SIZE, PAPER_TILE_SIZE);
      const data = img.data;
      const cell = 4;
      const grid = PAPER_TILE_SIZE / cell;
      for (let y = 0; y < PAPER_TILE_SIZE; y++) {
        const gy0 = Math.floor(y / cell);
        const gy1 = (gy0 + 1) % grid;
        const fy = (y - gy0 * cell) / cell;
        const sy = fy * fy * (3 - 2 * fy);
        for (let x = 0; x < PAPER_TILE_SIZE; x++) {
          const gx0 = Math.floor(x / cell);
          const gx1 = (gx0 + 1) % grid;
          const fx = (x - gx0 * cell) / cell;
          const sx = fx * fx * (3 - 2 * fx);
          const n00 = tileHash2D(gx0, gy0, grid, 4021);
          const n10 = tileHash2D(gx1, gy0, grid, 4021);
          const n01 = tileHash2D(gx0, gy1, grid, 4021);
          const n11 = tileHash2D(gx1, gy1, grid, 4021);
          const coarse = lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy);
          const grain = tileHash2D(x, y, PAPER_TILE_SIZE, 9103);
          const v = 0.72 * coarse + 0.28 * grain;
          const shade = Math.round(lerp(182, 255, v));
          const idx = (y * PAPER_TILE_SIZE + x) * 4;
          data[idx] = shade;
          data[idx + 1] = Math.max(0, shade - 3);
          data[idx + 2] = Math.max(0, shade - 9);
          data[idx + 3] = 255;
        }
      }
      sctx.putImageData(img, 0, 0);
      cachedColdPressTile = surface;
    } else if (surface) {
      releaseSurface(surface);
    }
  }

  const pattern = cachedColdPressTile
    ? ctx.createPattern(cachedColdPressTile, "repeat")
    : null;
  coldPressPatternByCtx.set(ctx, pattern);
  return pattern;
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
 * Maps normalized stroke time progress `[0..1]` through the Two-Thirds Power Law,
 * corner micro-hesitation, and Sigma-Lognormal / Minimum-Jerk kinematic LUT.
 */
export function computeCurvatureEasedDistance(
  stroke: TracedStroke,
  progress: number,
): CurvatureSample {
  const compiled = compileKinematicStroke(stroke);
  const p = clamp(progress, 0, 1);

  if (compiled.segments.length === 0) {
    return {
      distance: 0,
      point: { x: 0, y: 0 },
      tangentAngle: 0,
    };
  }

  const { distance } = sampleKinematicStrokeAtTime(compiled, p);
  const sampled = sampleCompiledStrokeAtDist(compiled, distance);

  return {
    distance,
    point: sampled.point,
    tangentAngle: sampled.tangentAngle,
  };
}

/**
 * Renders a precompiled calligraphic G-pen ribbon up to `targetDist` as ONE clean closed
 * midpoint-quadratic polygon via `ctx.fill()`, with optional world-space Bristol paper grain
 * and ephemeral wet-tip meniscus glistening while actively drawing. Zero per-frame allocations.
 */
function drawCalligraphicRibbon(
  ctx: Canvas2DLike,
  compiled: CompiledKinematicStroke,
  targetDist: number,
  fillColor: string,
  isActiveTip: boolean,
  useBristolGrain: boolean,
): void {
  const { ribbon, totalLength } = compiled;
  const count = ribbon.count;
  if (count < 2 || targetDist <= 1e-4 || totalLength <= 1e-5) {
    return;
  }

  const clampedDist = Math.min(targetDist, totalLength);
  const { dist, x, y, tx, ty, halfWidth, leftX, leftY, rightX, rightY } = ribbon;

  // Locate highest precomputed sample index <= clampedDist via binary search
  let lastIdx = count - 1;
  let hasInterpTip = false;
  let tipX = x[count - 1];
  let tipY = y[count - 1];
  let tipTx = tx[count - 1];
  let tipTy = ty[count - 1];
  let tipHalfW = halfWidth[count - 1];
  let tipLeftX = leftX[count - 1];
  let tipLeftY = leftY[count - 1];
  let tipRightX = rightX[count - 1];
  let tipRightY = rightY[count - 1];

  if (clampedDist < totalLength - 1e-4) {
    let lo = 0;
    let hi = count - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (dist[mid] <= clampedDist) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    lastIdx = lo;
    const span = Math.max(1e-5, dist[lo + 1] - dist[lo]);
    const frac = clamp((clampedDist - dist[lo]) / span, 0, 1);
    if (frac > 1e-4) {
      hasInterpTip = true;
      tipX = lerp(x[lo], x[lo + 1], frac);
      tipY = lerp(y[lo], y[lo + 1], frac);
      const rawTx = lerp(tx[lo], tx[lo + 1], frac);
      const rawTy = lerp(ty[lo], ty[lo + 1], frac);
      const tLen = Math.hypot(rawTx, rawTy);
      tipTx = tLen > 1e-5 ? rawTx / tLen : tx[lo];
      tipTy = tLen > 1e-5 ? rawTy / tLen : ty[lo];
      tipHalfW = lerp(halfWidth[lo], halfWidth[lo + 1], frac);
      tipLeftX = lerp(leftX[lo], leftX[lo + 1], frac);
      tipLeftY = lerp(leftY[lo], leftY[lo + 1], frac);
      tipRightX = lerp(rightX[lo], rightX[lo + 1], frac);
      tipRightY = lerp(rightY[lo], rightY[lo + 1], frac);
    } else {
      tipX = x[lo];
      tipY = y[lo];
      tipTx = tx[lo];
      tipTy = ty[lo];
      tipHalfW = halfWidth[lo];
      tipLeftX = leftX[lo];
      tipLeftY = leftY[lo];
      tipRightX = rightX[lo];
      tipRightY = rightY[lo];
    }
  }

  const endCount = lastIdx + 1 + (hasInterpTip ? 1 : 0);
  if (endCount < 2) {
    // Tiny initial touchdown dot before passing first ribbon step
    ctx.save();
    ctx.fillStyle = fillColor;
    ctx.beginPath();
    ctx.arc(tipX, tipY, Math.max(0.35, tipHalfW), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.fillStyle = fillColor;
  ctx.beginPath();

  // Left edge forward with smooth midpoint-quadratic smoothing (zero closure allocations)
  ctx.moveTo(leftX[0], leftY[0]);
  if (endCount === 2) {
    ctx.lineTo(hasInterpTip ? tipLeftX : leftX[1], hasInterpTip ? tipLeftY : leftY[1]);
  } else {
    const secondLX = lastIdx >= 1 ? leftX[1] : tipLeftX;
    const secondLY = lastIdx >= 1 ? leftY[1] : tipLeftY;
    ctx.lineTo(0.5 * (leftX[0] + secondLX), 0.5 * (leftY[0] + secondLY));
    for (let i = 1; i < lastIdx; i++) {
      const cpx = leftX[i];
      const cpy = leftY[i];
      ctx.quadraticCurveTo(
        cpx,
        cpy,
        0.5 * (cpx + leftX[i + 1]),
        0.5 * (cpy + leftY[i + 1]),
      );
    }
    if (hasInterpTip && lastIdx >= 1) {
      const cpx = leftX[lastIdx];
      const cpy = leftY[lastIdx];
      ctx.quadraticCurveTo(
        cpx,
        cpy,
        0.5 * (cpx + tipLeftX),
        0.5 * (cpy + tipLeftY),
      );
    }
    ctx.lineTo(
      hasInterpTip ? tipLeftX : leftX[lastIdx],
      hasInterpTip ? tipLeftY : leftY[lastIdx],
    );
  }

  // Rounded / tapered tip cap
  const tipCapExt = isActiveTip
    ? Math.max(0.4, tipHalfW * 0.85)
    : compiled.stroke.isClosed || compiled.stroke.isBorder
      ? Math.max(0.3, tipHalfW * 0.65)
      : Math.max(0.25, tipHalfW * 1.15);
  ctx.quadraticCurveTo(
    tipX + tipTx * tipCapExt,
    tipY + tipTy * tipCapExt,
    hasInterpTip ? tipRightX : rightX[lastIdx],
    hasInterpTip ? tipRightY : rightY[lastIdx],
  );

  // Right edge backward with smooth midpoint-quadratic smoothing
  if (endCount === 2) {
    ctx.lineTo(rightX[0], rightY[0]);
  } else {
    if (hasInterpTip) {
      ctx.lineTo(
        0.5 * (tipRightX + rightX[lastIdx]),
        0.5 * (tipRightY + rightY[lastIdx]),
      );
      if (lastIdx >= 1) {
        const cpx = rightX[lastIdx];
        const cpy = rightY[lastIdx];
        ctx.quadraticCurveTo(
          cpx,
          cpy,
          0.5 * (cpx + rightX[lastIdx - 1]),
          0.5 * (cpy + rightY[lastIdx - 1]),
        );
      }
    } else {
      ctx.lineTo(
        0.5 * (rightX[lastIdx] + rightX[lastIdx - 1]),
        0.5 * (rightY[lastIdx] + rightY[lastIdx - 1]),
      );
    }
    for (let i = lastIdx - 1; i >= 1; i--) {
      const cpx = rightX[i];
      const cpy = rightY[i];
      ctx.quadraticCurveTo(
        cpx,
        cpy,
        0.5 * (cpx + rightX[i - 1]),
        0.5 * (cpy + rightY[i - 1]),
      );
    }
    ctx.lineTo(rightX[0], rightY[0]);
  }

  // Start touchdown cap
  const startCapExt =
    compiled.stroke.isClosed || compiled.stroke.isBorder
      ? Math.max(0.3, halfWidth[0] * 0.65)
      : Math.max(0.25, halfWidth[0] * 0.85);
  ctx.quadraticCurveTo(
    x[0] - tx[0] * startCapExt,
    y[0] - ty[0] * startCapExt,
    leftX[0],
    leftY[0],
  );
  ctx.closePath();
  ctx.fill();

  // World-space 128x128 Bristol paper tooth overlay inside the active ribbon path
  if (useBristolGrain) {
    const bristolPattern = getOrCreateBristolPaperPattern(ctx);
    if (bristolPattern) {
      ctx.save();
      ctx.fillStyle = bristolPattern;
      ctx.globalAlpha *= 0.14;
      ctx.fill();
      ctx.restore();
    }
  }

  // Ephemeral wet-tip meniscus bead + micro-wicking specular glint right at active nib contact
  if (isActiveTip) {
    const beadR = clamp(tipHalfW * 1.15, 0.85, 3.1);
    ctx.beginPath();
    ctx.arc(tipX, tipY, beadR, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(38, 28, 22, 0.32)";
    ctx.fill();

    // Subtle top-left wet specular glint
    const glintR = Math.max(0.35, beadR * 0.36);
    ctx.beginPath();
    ctx.arc(tipX - beadR * 0.32, tipY - beadR * 0.32, glintR, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 250, 240, 0.36)";
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Draws a traced Bézier centerline stroke up to `progress` `[0..1]` using
 * Two-Thirds Power Law / Sigma-Lognormal kinematics and calligraphic G-pen ribbon physics.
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

  const compiled = compileKinematicStroke(stroke);
  const targetDist =
    p >= 1
      ? compiled.totalLength
      : sampleKinematicStrokeAtTime(compiled, p).distance;
  const sampled =
    p >= 1
      ? { point: compiled.endPoint, tangentAngle: compiled.endAngle }
      : sampleCompiledStrokeAtDist(compiled, targetDist);

  if (targetDist <= 1e-4) {
    return { tip: sampled.point, tangentAngle: sampled.tangentAngle };
  }

  const settledColor = colorOverride ?? stroke.color ?? "#18181b";
  const isActive = p < 0.999;
  const fillColor = isActive
    ? blendWarmWetInkColor(settledColor, smoothstep(0.15, 1.0, p))
    : settledColor;

  drawCalligraphicRibbon(ctx, compiled, targetDist, fillColor, isActive, true);
  return { tip: sampled.point, tangentAngle: sampled.tangentAngle };
}

function resolveWashBrushKind(stroke: ColorWashStroke): ColorWashBrushKind {
  if (stroke.brushKind) {
    return stroke.brushKind;
  }
  if (stroke.pass === 0) {
    return "hake_broad";
  }
  if (stroke.pass === 2) {
    return "sable_focal";
  }
  return "filbert_contour";
}

/**
 * Lazily pre-bakes 3 specialized 64x64 procedural watercolor brush stamps:
 * - `hake_broad`: wide flat directional bristle wash stamp (Pass 0 sky/ground)
 * - `filbert_contour`: rounded organic tapered painter's bristle stamp (Pass 1-2 & crevice closure)
 * - `sable_focal`: soft velvety pointed round sable stamp (focal face intimate climax)
 */
function getOrCreateWatercolorBrushStamp(
  kind: ColorWashBrushKind,
): OffscreenSurface | null {
  const existing = cachedBrushStamps[kind];
  if (existing) {
    return existing;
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

  if (kind === "hake_broad") {
    // Wide flat directional hake brush: soft rectangular body + 6 parallel bristle wash bands
    sctx.save();
    sctx.translate(cx, cy);
    sctx.scale(0.84, 1.06);
    const bodyGrad = sctx.createRadialGradient(0, 0, 2, 0, 0, 27);
    bodyGrad.addColorStop(0, "rgba(255, 255, 255, 0.82)");
    bodyGrad.addColorStop(0.68, "rgba(255, 255, 255, 0.56)");
    bodyGrad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
    sctx.fillStyle = bodyGrad;
    sctx.beginPath();
    sctx.arc(0, 0, 27, 0, Math.PI * 2);
    sctx.fill();
    sctx.restore();

    const bandOffsets = [-18, -11, -4, 3.5, 10.5, 17.5];
    for (let i = 0; i < bandOffsets.length; i++) {
      const dy = bandOffsets[i];
      const dx = (i % 2 === 0 ? 1.8 : -1.5);
      const rx = 24 - Math.abs(dy) * 0.22;
      const ry = 4.6;
      const alpha = 0.44 - Math.abs(dy) * 0.008;
      sctx.save();
      sctx.translate(cx + dx, cy + dy);
      sctx.scale(1, ry / rx);
      const bGrad = sctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      bGrad.addColorStop(0, `rgba(255, 255, 255, ${alpha.toFixed(3)})`);
      bGrad.addColorStop(0.7, `rgba(255, 255, 255, ${(alpha * 0.48).toFixed(3)})`);
      bGrad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
      sctx.fillStyle = bGrad;
      sctx.beginPath();
      sctx.arc(0, 0, rx, 0, Math.PI * 2);
      sctx.fill();
      sctx.restore();
    }
  } else if (kind === "sable_focal") {
    // Soft velvety pointed round sable brush: smooth tear-drop core for delicate facial washes
    const bellyGrad = sctx.createRadialGradient(cx - 2, cy, 0, cx, cy, 26);
    bellyGrad.addColorStop(0, "rgba(255, 255, 255, 1.0)");
    bellyGrad.addColorStop(0.52, "rgba(255, 255, 255, 0.84)");
    bellyGrad.addColorStop(0.84, "rgba(255, 255, 255, 0.28)");
    bellyGrad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
    sctx.fillStyle = bellyGrad;
    sctx.beginPath();
    sctx.arc(cx, cy, 26, 0, Math.PI * 2);
    sctx.fill();

    // Silky pointed front tip lobe along +X tangent
    sctx.save();
    sctx.translate(cx + 8, cy);
    sctx.scale(1, 0.56);
    const tipGrad = sctx.createRadialGradient(0, 0, 0, 0, 0, 20);
    tipGrad.addColorStop(0, "rgba(255, 255, 255, 0.72)");
    tipGrad.addColorStop(0.65, "rgba(255, 255, 255, 0.26)");
    tipGrad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
    sctx.fillStyle = tipGrad;
    sctx.beginPath();
    sctx.arc(0, 0, 20, 0, Math.PI * 2);
    sctx.fill();
    sctx.restore();
  } else {
    // `filbert_contour`: rounded organic tapered painter's bristle stamp
    const coreR = BRUSH_STAMP_SIZE * 0.44;
    const coreGrad = sctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    coreGrad.addColorStop(0, "rgba(255, 255, 255, 1.0)");
    coreGrad.addColorStop(0.58, "rgba(255, 255, 255, 0.75)");
    coreGrad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
    sctx.fillStyle = coreGrad;
    sctx.beginPath();
    sctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    sctx.fill();

    const lobes: Array<{
      dx: number;
      dy: number;
      rx: number;
      ry: number;
      alpha: number;
    }> = [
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
      lGrad.addColorStop(
        0.65,
        `rgba(255, 255, 255, ${(lobe.alpha * 0.45).toFixed(3)})`,
      );
      lGrad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
      sctx.fillStyle = lGrad;
      sctx.beginPath();
      sctx.arc(0, 0, lobe.rx, 0, Math.PI * 2);
      sctx.fill();
      sctx.restore();
    }
  }

  cachedBrushStamps[kind] = surface;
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

  let startAngle = 0;
  let endAngle = 0;
  if (pts.length >= 2) {
    const sdx = pts[1].x - pts[0].x;
    const sdy = pts[1].y - pts[0].y;
    if (Math.hypot(sdx, sdy) > 1e-5) {
      startAngle = Math.atan2(sdy, sdx);
    }
    const last = pts.length - 1;
    const edx = pts[last].x - pts[last - 1].x;
    const edy = pts[last].y - pts[last - 1].y;
    if (Math.hypot(edx, edy) > 1e-5) {
      endAngle = Math.atan2(edy, edx);
    }
  }

  const compiled: CompiledWashStroke = {
    pts,
    cumLen,
    totalLength,
    startAngle,
    endAngle,
  };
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
  let prevEndAngle = 0;
  let prevRegionGroupId: number | undefined;

  for (let i = 0; i < strokes.length; i++) {
    const stroke = strokes[i];
    const compiled = compileWashStroke(stroke);
    const brushKind = resolveWashBrushKind(stroke);
    const startPt = compiled.pts.length > 0 ? compiled.pts[0] : null;
    const liftDist =
      prevEnd && startPt
        ? Math.hypot(startPt.x - prevEnd.x, startPt.y - prevEnd.y)
        : 0;

    // Respect per-stroke choreography tempoScale (slower intimate sable faces, brisk broad sky washes)
    const tempoScale = clamp(stroke.tempoScale ?? 1.0, 0.35, 3.0);
    const drawWeight = Math.max(18, compiled.totalLength) * tempoScale;

    let liftWeight = 0;
    if (prevEnd) {
      const fittsLift = clamp(5 + 8 * Math.log2(1 + liftDist / 16), 6, 30);
      const regionChanged =
        prevRegionGroupId !== undefined &&
        stroke.regionGroupId !== undefined &&
        prevRegionGroupId !== stroke.regionGroupId;
      liftWeight = fittsLift + (regionChanged ? WASH_REGION_BREATH_WEIGHT : 0);
    }

    const startWeight = cursorWeight;
    const drawStartWeight = startWeight + liftWeight;
    const endWeight = drawStartWeight + drawWeight;

    slots.push({
      stroke,
      compiled,
      brushKind,
      startWeight,
      drawStartWeight,
      endWeight,
      liftWeight,
      drawWeight,
      prevEnd,
      prevEndAngle,
    });

    cursorWeight = endWeight;
    if (compiled.pts.length > 0) {
      prevEnd = compiled.pts[compiled.pts.length - 1];
      prevEndAngle = compiled.endAngle;
    }
    prevRegionGroupId = stroke.regionGroupId;
  }

  const schedule: CompiledWashSchedule = {
    slots,
    totalWeight: Math.max(1, cursorWeight),
  };
  compiledWashScheduleCache.set(strokes, schedule);
  return schedule;
}

/**
 * Stamps the specialized 64x64 procedural watercolor brush (`hake_broad`, `filbert_contour`,
 * or `sable_focal`) along a stroke's curve for the incremental interval `(fromDist, toDist]`.
 */
function stampWashMaskInterval(
  maskCtx: Canvas2DLike,
  stroke: ColorWashStroke,
  compiled: CompiledWashStroke,
  brushKind: ColorWashBrushKind,
  fromDist: number,
  toDist: number,
  stamp: OffscreenSurface | null,
): void {
  if (
    compiled.pts.length < 2 ||
    compiled.totalLength <= 1e-4 ||
    toDist <= fromDist + 1e-4
  ) {
    return;
  }

  const brushW = Math.max(4, stroke.brushWidth);
  const baseOpacity = clamp(stroke.opacity ?? 0.85, 0.15, 1.0);
  const spacingRatio =
    brushKind === "hake_broad"
      ? 0.24
      : brushKind === "sable_focal"
        ? 0.22
        : 0.28;
  const step = Math.max(2, brushW * spacingRatio);

  if (stamp) {
    const stampW =
      brushKind === "hake_broad"
        ? brushW * 0.94
        : brushKind === "sable_focal"
          ? brushW * 1.05
          : brushW * 1.12;
    const stampH =
      brushKind === "hake_broad"
        ? brushW * 1.18
        : brushKind === "sable_focal"
          ? brushW * 0.94
          : brushW * 0.88;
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
  /** Per-panel incremental dry-ink offscreen canvas (`0 .. completedCount - 1` stamped once). */
  private readonly panelDryInkCache = new Map<string, PanelDryInkCache>();
  /** Per-panel incremental watercolor reveal mask, wet-edge, ink-handoff, and `source-in` composite scratch surfaces. */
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

    for (const dry of this.panelDryInkCache.values()) {
      releaseSurface(dry.drySurface);
    }
    this.panelDryInkCache.clear();

    for (const paint of this.panelPaintCache.values()) {
      releaseSurface(paint.maskSurface);
      releaseSurface(paint.paintSurface);
      releaseSurface(paint.wetEdgeSurface);
      releaseSurface(paint.inkScratchSurface);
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
      liftHeight: number;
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
        cursorTip.liftHeight,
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
      liftHeight: number;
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
        activeCursor.liftHeight,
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
    liftHeight: number;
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
      liftHeight: number;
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
            liftHeight: washTip.liftHeight,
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
            liftHeight: washTip.liftHeight,
          };
        }
      }
    }

    // 3. INK LAYER (composited strictly ON TOP of color wash; mask-aware local handoff keeps unpainted faces razor-sharp!)
    if (state.inkProgress > 0) {
      const inkOverlayAlpha =
        realImg && !isColoring
          ? computeInkOverlayAlpha(state.colorProgress)
          : 1;
      const canUseLocalInkHandoff = Boolean(
        realImg &&
          !isColoring &&
          !opts.reducedMotion &&
          state.inkProgress >= 1 &&
          state.colorProgress > 0 &&
          state.colorProgress < 1 &&
          plan.colorStrokes.length > 0 &&
          this.panelPaintCache.has(plan.panelId),
      );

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
      } else if (canUseLocalInkHandoff) {
        const handedOffLocally = this.drawMaskAwareLocalInkHandoff(
          ctx,
          plan,
          state.colorProgress,
        );
        if (!handedOffLocally && inkOverlayAlpha > 0.005) {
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
          // Fast path when color wash hasn't started yet or when realImg is absent: blit cached ink layer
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
            plan,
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
              liftHeight: inkTip.liftHeight,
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

  private getOrCreatePanelDryInkCache(
    plan: PanelPlaybackPlan,
  ): PanelDryInkCache | null {
    const bx = Math.floor(plan.bounds.x);
    const by = Math.floor(plan.bounds.y);
    const bw = Math.max(1, Math.ceil(plan.bounds.x + plan.bounds.width) - bx);
    const bh = Math.max(1, Math.ceil(plan.bounds.y + plan.bounds.height) - by);
    const pixelWidth = Math.max(1, Math.round(bw * this.pixelRatio));
    const pixelHeight = Math.max(1, Math.round(bh * this.pixelRatio));

    const existing = this.panelDryInkCache.get(plan.panelId);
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
      releaseSurface(existing.drySurface);
      this.panelDryInkCache.delete(plan.panelId);
    }

    const drySurface = createOffscreenSurface(pixelWidth, pixelHeight);
    if (!drySurface) {
      return null;
    }

    const entry: PanelDryInkCache = {
      bounds: { x: bx, y: by, width: bw, height: bh },
      pixelWidth,
      pixelHeight,
      drySurface,
      dryStrokeCount: 0,
      strokesRef: plan.inkStrokes,
    };
    this.panelDryInkCache.set(plan.panelId, entry);
    return entry;
  }

  /**
   * Renders active panel ink using an incremental per-panel `drySurface` offscreen buffer:
   * completed strokes `0 .. completedCount - 1` are stamped ONCE onto `drySurface`, and
   * only the active stroke is drawn live in warm wet-ink sepia with an ephemeral wet-tip meniscus.
   */
  private drawPanelInkStrokes(
    ctx: Canvas2DLike,
    plan: PanelPlaybackPlan,
    progress: number,
  ): { tip: StrokeDrawTip; color: string; liftHeight: number } | null {
    const strokes = plan.inkStrokes;
    if (strokes.length === 0 || progress <= 0) {
      return null;
    }

    const schedule = compileInkSchedule(strokes);
    const evalInk = evaluateInkScheduleAt(schedule, progress);
    if (evalInk.phase === "idle") {
      return null;
    }

    const completedCount = evalInk.completedCount;
    const dryCache = this.getOrCreatePanelDryInkCache(plan);
    const dryCtx = dryCache ? getOffscreenContext(dryCache.drySurface) : null;

    if (dryCache && dryCtx) {
      // Backward scrub or stroke array swap -> clear and re-stamp cleanly
      if (
        dryCache.strokesRef !== strokes ||
        completedCount < dryCache.dryStrokeCount
      ) {
        dryCtx.save();
        this.clearSurfaceContext(dryCtx, dryCache.pixelWidth, dryCache.pixelHeight);
        dryCtx.restore();
        dryCache.dryStrokeCount = 0;
        dryCache.strokesRef = strokes;
      }

      // Stamp ONLY newly completed strokes onto drySurface once in settled ink
      if (completedCount > dryCache.dryStrokeCount) {
        dryCtx.save();
        dryCtx.scale(this.pixelRatio, this.pixelRatio);
        dryCtx.translate(-dryCache.bounds.x, -dryCache.bounds.y);
        tracePolygonPath(dryCtx, plan.polygon, plan.bounds);
        dryCtx.clip();

        for (let i = dryCache.dryStrokeCount; i < completedCount; i++) {
          const slot = schedule.slots[i];
          const settledColor = slot.stroke.color || "#18181b";
          drawCalligraphicRibbon(
            dryCtx,
            slot.compiled,
            slot.compiled.totalLength,
            settledColor,
            false,
            true,
          );
        }

        dryCtx.restore();
        dryCache.dryStrokeCount = completedCount;
      }

      if (dryCache.dryStrokeCount > 0) {
        ctx.drawImage(
          dryCache.drySurface,
          dryCache.bounds.x,
          dryCache.bounds.y,
          dryCache.bounds.width,
          dryCache.bounds.height,
        );
      }
    } else {
      // Graceful fallback without offscreen surface
      for (let i = 0; i < completedCount; i++) {
        const slot = schedule.slots[i];
        const settledColor = slot.stroke.color || "#18181b";
        drawCalligraphicRibbon(
          ctx,
          slot.compiled,
          slot.compiled.totalLength,
          settledColor,
          false,
          true,
        );
      }
    }

    // Draw ONLY the single active stroke in warm wet-ink sepia + ephemeral wet-tip meniscus
    if (
      evalInk.phase === "drawing" &&
      evalInk.activeIndex < schedule.slots.length &&
      evalInk.drawnDistance > 1e-4
    ) {
      const activeSlot = schedule.slots[evalInk.activeIndex];
      const settledColor = activeSlot.stroke.color || "#18181b";
      const wetColor = blendWarmWetInkColor(
        settledColor,
        smoothstep(0.1, 1.0, evalInk.localTime),
      );
      drawCalligraphicRibbon(
        ctx,
        activeSlot.compiled,
        evalInk.drawnDistance,
        wetColor,
        true,
        true,
      );
    }

    return {
      tip: { tip: evalInk.tip, tangentAngle: evalInk.tangentAngle },
      color: evalInk.color,
      liftHeight: evalInk.liftHeight,
    };
  }

  /**
   * Mask-Aware Local Ink Handoff:
   * Draws completed traced ink into `inkScratchSurface`, punches out ONLY the already-painted
   * regions via `destination-out` against `maskSurface` (alpha ramping `0.92 -> 1.0`), and
   * composites `inkScratchSurface` on top. Unpainted focal regions (faces/eyes) stay 100%
   * razor-sharp inked right until the brush touches them, with zero double-darkening!
   */
  private drawMaskAwareLocalInkHandoff(
    ctx: Canvas2DLike,
    plan: PanelPlaybackPlan,
    colorProgress: number,
  ): boolean {
    const paintCache = this.panelPaintCache.get(plan.panelId);
    if (!paintCache) return false;

    if (!paintCache.inkScratchSurface) {
      paintCache.inkScratchSurface = createOffscreenSurface(
        paintCache.pixelWidth,
        paintCache.pixelHeight,
      );
    }
    const scratch = paintCache.inkScratchSurface;
    if (!scratch) return false;

    const scratchCtx = getOffscreenContext(scratch);
    if (!scratchCtx) return false;

    const { bounds: layerBounds, pixelWidth, pixelHeight } = paintCache;

    scratchCtx.save();
    scratchCtx.globalCompositeOperation = "source-over";
    scratchCtx.globalAlpha = 1;
    this.clearSurfaceContext(scratchCtx, pixelWidth, pixelHeight);

    const dryCache = this.panelDryInkCache.get(plan.panelId);
    const hasCompletedDrySurface = Boolean(
      dryCache &&
        dryCache.strokesRef === plan.inkStrokes &&
        dryCache.dryStrokeCount === plan.inkStrokes.length &&
        dryCache.pixelWidth === pixelWidth &&
        dryCache.pixelHeight === pixelHeight,
    );

    if (hasCompletedDrySurface && dryCache) {
      scratchCtx.drawImage(dryCache.drySurface, 0, 0, pixelWidth, pixelHeight);
    } else {
      const cachedInk = this.getOrBuildPanelInkLayer(plan);
      const inkSource = cachedInk
        ? (cachedInk.bitmap ?? cachedInk.surface)
        : null;
      if (inkSource) {
        scratchCtx.drawImage(inkSource, 0, 0, pixelWidth, pixelHeight);
      } else {
        scratchCtx.save();
        scratchCtx.scale(this.pixelRatio, this.pixelRatio);
        scratchCtx.translate(-layerBounds.x, -layerBounds.y);
        tracePolygonPath(scratchCtx, plan.polygon, plan.bounds);
        scratchCtx.clip();
        for (let i = 0; i < plan.inkStrokes.length; i++) {
          drawTracedStrokeProgress(scratchCtx, plan.inkStrokes[i], 1);
        }
        scratchCtx.restore();
      }
    }

    // Punch out painted regions locally using the panel's live watercolor mask
    const eraseAlpha = lerp(
      0.92,
      1.0,
      smoothstep(0.7, 0.98, clamp(colorProgress, 0, 1)),
    );
    scratchCtx.globalCompositeOperation = "destination-out";
    scratchCtx.globalAlpha = eraseAlpha;
    scratchCtx.drawImage(paintCache.maskSurface, 0, 0, pixelWidth, pixelHeight);

    // Match the final [0.91 .. 1.00] capillary soak seal so no unmasked ink lingers at p = 1.0
    if (colorProgress > 0.91) {
      const sealErase = smoothstep(0.91, 1.0, colorProgress);
      if (sealErase > 1e-4) {
        scratchCtx.globalAlpha = sealErase;
        scratchCtx.fillStyle = "#ffffff";
        scratchCtx.fillRect(0, 0, pixelWidth, pixelHeight);
      }
    }

    scratchCtx.globalCompositeOperation = "source-over";
    scratchCtx.restore();

    ctx.drawImage(
      scratch,
      layerBounds.x,
      layerBounds.y,
      layerBounds.width,
      layerBounds.height,
    );
    return true;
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
      releaseSurface(existing.wetEdgeSurface);
      releaseSurface(existing.inkScratchSurface);
      this.panelPaintCache.delete(plan.panelId);
    }

    const maskSurface = createOffscreenSurface(pixelWidth, pixelHeight);
    if (!maskSurface) return null;
    const paintSurface = createOffscreenSurface(pixelWidth, pixelHeight);
    if (!paintSurface) {
      releaseSurface(maskSurface);
      return null;
    }

    const wetEdgeWidth = Math.max(1, Math.ceil(pixelWidth * 0.5));
    const wetEdgeHeight = Math.max(1, Math.ceil(pixelHeight * 0.5));
    const wetEdgeSurface = createOffscreenSurface(wetEdgeWidth, wetEdgeHeight);

    const entry: PanelPaintSurfaceCache = {
      bounds: { x: bx, y: by, width: bw, height: bh },
      pixelWidth,
      pixelHeight,
      maskSurface,
      paintSurface,
      wetEdgeSurface,
      wetEdgeWidth,
      wetEdgeHeight,
      inkScratchSurface: null,
      lastMaskProgress: 0,
      strokesRef: plan.colorStrokes,
    };
    this.panelPaintCache.set(plan.panelId, entry);
    return entry;
  }

  /**
   * Evaluates the proportional brush cursor position, tangent angle, active color,
   * alpha, and 2.5D ballistic hover elevation (`liftHeight` capped at `0.75`).
   */
  private evaluateWashCursorAt(
    schedule: CompiledWashSchedule,
    progress: number,
  ): { tip: StrokeDrawTip; color: string; alpha: number; liftHeight: number } | null {
    const { slots, totalWeight } = schedule;
    if (slots.length === 0 || progress <= 0) return null;

    const budget = clamp(progress, 0, 1) * totalWeight;
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (budget > slot.endWeight && i < slots.length - 1) {
        continue;
      }

      // Smooth Minimum-Jerk quadratic ballistic brush-lift arc between strokes
      if (
        slot.liftWeight > 1e-4 &&
        budget < slot.drawStartWeight &&
        slot.prevEnd &&
        slot.compiled.pts.length > 0
      ) {
        const liftFrac = clamp(
          (budget - slot.startWeight) / slot.liftWeight,
          0,
          1,
        );
        const startPt = slot.compiled.pts[0];
        const lift = evaluateBallisticLift(
          slot.prevEnd,
          startPt,
          slot.prevEndAngle,
          slot.compiled.startAngle,
          liftFrac,
          0.75,
        );
        return {
          tip: {
            tip: lift.point,
            tangentAngle: lift.tangentAngle,
          },
          color: slot.stroke.color,
          alpha: 1,
          liftHeight: lift.liftHeight,
        };
      }

      const localP = clamp(
        (budget - slot.drawStartWeight) / Math.max(1e-4, slot.drawWeight),
        0,
        1,
      );
      const dist = easeInOutCubic(localP) * slot.compiled.totalLength;
      const sample = sampleWashStrokeAtDist(slot.compiled, dist);
      return {
        tip: { tip: sample.point, tangentAngle: sample.tangentAngle },
        color: slot.stroke.color,
        alpha: 1,
        liftHeight: 0,
      };
    }

    return null;
  }

  /**
   * 60fps Incremental Watercolor Reveal Composite:
   * - Stamps 3 specialized 64x64 brush stamps (`hake_broad`, `filbert_contour`, `sable_focal`)
   *   incrementally over `(lastMaskProgress -> progress]` onto `maskSurface`
   * - Backward scrub clears `maskSurface` & replays cleanly
   * - Half-res live wet-edge watercolor pigment pooling (`M_dilated * (1 - M)` -> `source-in realImg` -> `multiply`)
   *   + whisper-subtle cold-press grain (`0.06 * wetness`), both drying smoothly to `0` by `p = 1.0`
   * - Smooth capillary soak seal over `[0.91 .. 1.00]`
   */
  private drawPanelPainterlyMaskedImage(
    ctx: Canvas2DLike,
    plan: PanelPlaybackPlan,
    panel: ComicPanel | undefined,
    realImg: PanelImageSource,
    progress: number,
  ): { tip: StrokeDrawTip; color: string; alpha: number; liftHeight: number } | null {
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
          const stamp = getOrCreateWatercolorBrushStamp(slot.brushKind);
          stampWashMaskInterval(
            maskCtx,
            slot.stroke,
            slot.compiled,
            slot.brushKind,
            fromDist,
            toDist,
            stamp,
          );
        }
      }

      maskCtx.restore();
      cache.lastMaskProgress = p;
    }

    // Composite mask -> paintSurface, apply [0.91 .. 1.00] capillary soak seal, then `source-in` REAL artwork
    paintCtx.save();
    paintCtx.globalCompositeOperation = "source-over";
    paintCtx.globalAlpha = 1;
    this.clearSurfaceContext(paintCtx, pixelWidth, pixelHeight);
    paintCtx.drawImage(cache.maskSurface, 0, 0, pixelWidth, pixelHeight);

    if (p > 0.91) {
      const sealAlpha = smoothstep(0.91, 1.0, p);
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
    const cssFilter = resolvePanelImageCssFilter(panel, false);
    ctx.save();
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

    // Half-res live wet-edge watercolor pigment pooling + cold-press paper grain (dries to 0 by p = 1.0)
    const wetness = p >= 0.99 ? 0 : 1 - smoothstep(0.78, 0.99, p);
    if (wetness > 0.01) {
      if (cache.wetEdgeSurface) {
        const wetCtx = getOffscreenContext(cache.wetEdgeSurface);
        if (wetCtx) {
          const wW = cache.wetEdgeWidth;
          const wH = cache.wetEdgeHeight;
          wetCtx.save();
          wetCtx.globalCompositeOperation = "source-over";
          this.clearSurfaceContext(wetCtx, wW, wH);

          // Approximate dilated wet perimeter M_dilated via 4 micro-offsets
          wetCtx.globalAlpha = 0.52;
          wetCtx.drawImage(cache.maskSurface, -1.4, -1.4, wW, wH);
          wetCtx.drawImage(cache.maskSurface, 1.4, -1.4, wW, wH);
          wetCtx.drawImage(cache.maskSurface, -1.4, 1.4, wW, wH);
          wetCtx.drawImage(cache.maskSurface, 1.4, 1.4, wW, wH);

          // Punch out interior -> M_dilated * (1 - M)
          wetCtx.globalCompositeOperation = "destination-out";
          wetCtx.globalAlpha = 0.94;
          wetCtx.drawImage(cache.maskSurface, 0, 0, wW, wH);

          // Tint fresh boundary ring with actual artwork pigment
          wetCtx.globalCompositeOperation = "source-in";
          wetCtx.globalAlpha = 1;
          wetCtx.save();
          wetCtx.scale(wW / layerBounds.width, wH / layerBounds.height);
          wetCtx.translate(-layerBounds.x, -layerBounds.y);
          drawPanelImageCover(wetCtx, realImg, panel, plan.bounds, false);
          wetCtx.restore();
          wetCtx.globalCompositeOperation = "source-over";
          wetCtx.restore();

          ctx.save();
          if (cssFilter && "filter" in ctx) {
            ctx.filter = cssFilter;
          }
          ctx.globalCompositeOperation = "multiply";
          ctx.globalAlpha *= 0.28 * wetness;
          ctx.drawImage(
            cache.wetEdgeSurface,
            layerBounds.x,
            layerBounds.y,
            layerBounds.width,
            layerBounds.height,
          );
          ctx.restore();
        }
      }

      // Whisper-subtle cold-press paper texture that dries completely to 0 at p = 1.0
      const coldPressPattern = getOrCreateColdPressPattern(ctx);
      if (coldPressPattern) {
        ctx.save();
        ctx.globalCompositeOperation = "multiply";
        ctx.globalAlpha *= 0.06 * wetness;
        ctx.fillStyle = coldPressPattern;
        ctx.fillRect(
          layerBounds.x,
          layerBounds.y,
          layerBounds.width,
          layerBounds.height,
        );
        ctx.restore();
      }
    }

    return cursor;
  }

  private drawPanelColorWashes(
    ctx: Canvas2DLike,
    strokes: ColorWashStroke[],
    progress: number,
  ): { tip: StrokeDrawTip; color: string; alpha: number; liftHeight: number } | null {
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
