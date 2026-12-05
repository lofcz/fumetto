import type { Canvas2DLike } from "@/playback/cursor";
import type { TimelineEvaluation } from "@/playback/timeline";
import type { Rect2D } from "@/types/comic";
import type { PlaybackTimeline } from "@/types/playback";

export interface SpotlightCameraConfig {
  /** Logical page width in canonical page pixels. */
  pageWidth: number;
  /** Logical page height in canonical page pixels. */
  pageHeight: number;
  /** Viewport width in CSS/canvas pixels. */
  viewportWidth: number;
  /** Viewport height in CSS/canvas pixels. */
  viewportHeight: number;
  /** Padding ratio added around each spotlighted panel's bounds. Default: 0.14. */
  paddingRatio?: number;
  /** Breathing room around the full page in viewport pixels. Default: 24. */
  stagePaddingPx?: number;
  /** Maximum zoom multiplier relative to full-page fit scale. Default: 2.25. */
  maxZoom?: number;
  /** Harmonic spring stiffness (k). Default: 120. */
  stiffness?: number;
  /** Harmonic spring damping (c). Default: 21 (near-critically damped for k=120). */
  damping?: number;
}

export interface SpotlightCameraTransform {
  /** Viewport scale factor applied to canonical page coordinates. */
  scale: number;
  /** Horizontal translation in viewport pixels (transform-origin: 0 0). */
  translateX: number;
  /** Vertical translation in viewport pixels (transform-origin: 0 0). */
  translateY: number;
  /** Currently framed region in page coordinates. */
  focusRect: Rect2D;
  /** True when the spring camera has converged to its target within epsilon. */
  isSettled: boolean;
}

interface SpringRectState {
  cx: number;
  cy: number;
  width: number;
  height: number;
}

const DEFAULT_PADDING_RATIO = 0.14;
const DEFAULT_STAGE_PADDING_PX = 24;
const DEFAULT_MAX_ZOOM = 2.25;
const DEFAULT_STIFFNESS = 120;
const DEFAULT_DAMPING = 21;
const MAX_FRAME_DT_S = 0.05;
const MAX_SUBSTEP_DT_S = 1 / 120;
const POSITION_EPSILON = 0.35;
const VELOCITY_EPSILON = 0.6;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function toCenterRect(rect: Rect2D): SpringRectState {
  const w = Math.max(1, Number.isFinite(rect.width) ? rect.width : 1);
  const h = Math.max(1, Number.isFinite(rect.height) ? rect.height : 1);
  const x = Number.isFinite(rect.x) ? rect.x : 0;
  const y = Number.isFinite(rect.y) ? rect.y : 0;
  return {
    cx: x + w * 0.5,
    cy: y + h * 0.5,
    width: w,
    height: h,
  };
}

function toTopLeftRect(state: SpringRectState): Rect2D {
  const width = Math.max(1, state.width);
  const height = Math.max(1, state.height);
  return {
    x: state.cx - width * 0.5,
    y: state.cy - height * 0.5,
    width,
    height,
  };
}

/**
 * Computes a padded focus rectangle around a panel inside `[0..pageWidth, 0..pageHeight]`,
 * preserving comfortable framing so neighboring panel edges and bubble tips stay legible.
 */
export function buildSpotlightFocusRect(
  panelBounds: Rect2D,
  pageWidth: number,
  pageHeight: number,
  paddingRatio: number = DEFAULT_PADDING_RATIO,
): Rect2D {
  const safePageW = Math.max(1, pageWidth);
  const safePageH = Math.max(1, pageHeight);
  const pad = clamp(paddingRatio, 0, 0.5);

  const padX = Math.max(24, panelBounds.width * pad);
  const padY = Math.max(24, panelBounds.height * pad);

  const x0 = clamp(panelBounds.x - padX, 0, safePageW);
  const y0 = clamp(panelBounds.y - padY, 0, safePageH);
  const x1 = clamp(panelBounds.x + panelBounds.width + padX, x0 + 1, safePageW);
  const y1 = clamp(panelBounds.y + panelBounds.height + padY, y0 + 1, safePageH);

  return {
    x: x0,
    y: y0,
    width: Math.max(1, x1 - x0),
    height: Math.max(1, y1 - y0),
  };
}

/**
 * Smooth critically-damped spring camera for Classroom Drawing Playback.
 *
 * Springs the framed page focus rectangle `(cx, cy, width, height)` rather than raw
 * translate/scale independently so pan + zoom trajectories travel in straight, wobble-free
 * lines, smoothly spotlighting the active panel and zooming back out to the full page
 * during the end-of-page hold.
 */
export class SpotlightCamera {
  private pageWidth: number;
  private pageHeight: number;
  private viewportWidth: number;
  private viewportHeight: number;
  private readonly paddingRatio: number;
  private readonly stagePaddingPx: number;
  private readonly maxZoom: number;
  private readonly stiffness: number;
  private readonly damping: number;

  private current: SpringRectState;
  private target: SpringRectState;
  private velocity: SpringRectState = { cx: 0, cy: 0, width: 0, height: 0 };
  private settled = true;

  constructor(config: SpotlightCameraConfig) {
    this.pageWidth = Math.max(1, config.pageWidth);
    this.pageHeight = Math.max(1, config.pageHeight);
    this.viewportWidth = Math.max(1, config.viewportWidth);
    this.viewportHeight = Math.max(1, config.viewportHeight);
    this.paddingRatio = clamp(config.paddingRatio ?? DEFAULT_PADDING_RATIO, 0, 0.5);
    this.stagePaddingPx = Math.max(0, config.stagePaddingPx ?? DEFAULT_STAGE_PADDING_PX);
    this.maxZoom = clamp(config.maxZoom ?? DEFAULT_MAX_ZOOM, 1, 4);
    this.stiffness = Math.max(10, config.stiffness ?? DEFAULT_STIFFNESS);
    this.damping = Math.max(2, config.damping ?? DEFAULT_DAMPING);

    const full = this.fullPageState();
    this.current = { ...full };
    this.target = { ...full };
  }

  get isSettled(): boolean {
    return this.settled;
  }

  /** Updates canonical page dimensions (snapping if the page size itself changed). */
  setPageSize(pageWidth: number, pageHeight: number): void {
    const nextW = Math.max(1, pageWidth);
    const nextH = Math.max(1, pageHeight);
    if (
      Math.abs(nextW - this.pageWidth) < 0.5 &&
      Math.abs(nextH - this.pageHeight) < 0.5
    ) {
      return;
    }
    this.pageWidth = nextW;
    this.pageHeight = nextH;
    const full = this.fullPageState();
    this.current = { ...full };
    this.target = { ...full };
    this.velocity = { cx: 0, cy: 0, width: 0, height: 0 };
    this.settled = true;
  }

  /** Updates the surrounding presentation viewport dimensions (e.g., on window resize or fullscreen toggle). */
  setViewportSize(viewportWidth: number, viewportHeight: number): void {
    this.viewportWidth = Math.max(1, viewportWidth);
    this.viewportHeight = Math.max(1, viewportHeight);
  }

  /**
   * Sets the camera target to either the full comic page or a padded spotlight around `panelBounds`.
   */
  setTargetPanel(
    panelBounds: Rect2D | null,
    enabled: boolean,
    opts?: { snap?: boolean },
  ): void {
    const nextTarget =
      enabled && panelBounds
        ? this.clampedSpotlightState(panelBounds)
        : this.fullPageState();

    const changed =
      Math.abs(nextTarget.cx - this.target.cx) > 0.25 ||
      Math.abs(nextTarget.cy - this.target.cy) > 0.25 ||
      Math.abs(nextTarget.width - this.target.width) > 0.25 ||
      Math.abs(nextTarget.height - this.target.height) > 0.25;

    this.target = nextTarget;

    if (opts?.snap) {
      this.snapToTarget();
      return;
    }

    if (changed) {
      this.settled = false;
    }
  }

  /**
   * Convenience helper deriving the spotlight target directly from a `PlaybackTimeline`
   * and its current `TimelineEvaluation`. Automatically zooms back out to the full page
   * at `evaluation.isComplete` (end-of-page hold) or when `enabled === false`.
   */
  setTargetFromEvaluation(
    timeline: PlaybackTimeline,
    evaluation: TimelineEvaluation,
    enabled: boolean,
    opts?: { snap?: boolean },
  ): void {
    this.setPageSize(timeline.width, timeline.height);

    if (
      !enabled ||
      evaluation.isComplete ||
      evaluation.activePanelIndex < 0 ||
      evaluation.activePanelIndex >= timeline.panels.length
    ) {
      this.setTargetPanel(null, false, opts);
      return;
    }

    const activePlan = timeline.panels[evaluation.activePanelIndex];
    this.setTargetPanel(activePlan ? activePlan.bounds : null, true, opts);
  }

  /** Immediately snaps the camera to the current target (used for `prefers-reduced-motion` or initial mount). */
  snapToTarget(): SpotlightCameraTransform {
    this.current = { ...this.target };
    this.velocity = { cx: 0, cy: 0, width: 0, height: 0 };
    this.settled = true;
    return this.getTransform();
  }

  /** Resets the camera immediately back to the full comic page. */
  resetToFullPage(): SpotlightCameraTransform {
    this.target = this.fullPageState();
    return this.snapToTarget();
  }

  /**
   * Advances the damped harmonic spring by `dtSeconds` (clamped and sub-stepped for
   * frame-rate independent numerical stability) and returns the current viewport transform.
   */
  step(dtSeconds: number, reducedMotion = false): SpotlightCameraTransform {
    if (reducedMotion) {
      return this.snapToTarget();
    }

    if (this.settled) {
      return this.getTransform();
    }

    const clampedDt = clamp(
      Number.isFinite(dtSeconds) ? dtSeconds : 0,
      0,
      MAX_FRAME_DT_S,
    );
    if (clampedDt <= 0) {
      return this.getTransform();
    }

    const steps = Math.max(1, Math.ceil(clampedDt / MAX_SUBSTEP_DT_S));
    const subDt = clampedDt / steps;

    for (let i = 0; i < steps; i++) {
      this.integrateAxis("cx", subDt);
      this.integrateAxis("cy", subDt);
      this.integrateAxis("width", subDt);
      this.integrateAxis("height", subDt);
    }

    // Guard against degenerate negative dimensions during aggressive transitions
    this.current.width = Math.max(16, this.current.width);
    this.current.height = Math.max(16, this.current.height);

    const maxPosErr = Math.max(
      Math.abs(this.target.cx - this.current.cx),
      Math.abs(this.target.cy - this.current.cy),
      Math.abs(this.target.width - this.current.width),
      Math.abs(this.target.height - this.current.height),
    );
    const maxVel = Math.max(
      Math.abs(this.velocity.cx),
      Math.abs(this.velocity.cy),
      Math.abs(this.velocity.width),
      Math.abs(this.velocity.height),
    );

    if (maxPosErr <= POSITION_EPSILON && maxVel <= VELOCITY_EPSILON) {
      this.current = { ...this.target };
      this.velocity = { cx: 0, cy: 0, width: 0, height: 0 };
      this.settled = true;
    }

    return this.getTransform();
  }

  /** Returns the current viewport transform without advancing time. */
  getTransform(): SpotlightCameraTransform {
    const usableW = Math.max(1, this.viewportWidth - this.stagePaddingPx * 2);
    const usableH = Math.max(1, this.viewportHeight - this.stagePaddingPx * 2);
    const baseFitScale = Math.min(
      usableW / this.pageWidth,
      usableH / this.pageHeight,
    );
    const desiredScale = Math.min(
      usableW / Math.max(1, this.current.width),
      usableH / Math.max(1, this.current.height),
    );
    const scale = Math.min(desiredScale, baseFitScale * this.maxZoom);

    const translateX = this.viewportWidth * 0.5 - this.current.cx * scale;
    const translateY = this.viewportHeight * 0.5 - this.current.cy * scale;

    return {
      scale,
      translateX,
      translateY,
      focusRect: toTopLeftRect(this.current),
      isSettled: this.settled,
    };
  }

  private fullPageState(): SpringRectState {
    return {
      cx: this.pageWidth * 0.5,
      cy: this.pageHeight * 0.5,
      width: this.pageWidth,
      height: this.pageHeight,
    };
  }

  private clampedSpotlightState(panelBounds: Rect2D): SpringRectState {
    const padded = buildSpotlightFocusRect(
      panelBounds,
      this.pageWidth,
      this.pageHeight,
      this.paddingRatio,
    );
    const minWidth = this.pageWidth / this.maxZoom;
    const minHeight = this.pageHeight / this.maxZoom;

    const state = toCenterRect(padded);
    state.width = Math.max(state.width, minWidth);
    state.height = Math.max(state.height, minHeight);

    // Keep framed spotlight cleanly inside page bounds when enlarged to minWidth/minHeight
    const halfW = Math.min(state.width * 0.5, this.pageWidth * 0.5);
    const halfH = Math.min(state.height * 0.5, this.pageHeight * 0.5);
    state.cx = clamp(state.cx, halfW, this.pageWidth - halfW);
    state.cy = clamp(state.cy, halfH, this.pageHeight - halfH);
    state.width = Math.min(state.width, this.pageWidth);
    state.height = Math.min(state.height, this.pageHeight);
    return state;
  }

  private integrateAxis(axis: keyof SpringRectState, dt: number): void {
    const displacement = this.target[axis] - this.current[axis];
    const accel = displacement * this.stiffness - this.velocity[axis] * this.damping;
    this.velocity[axis] += accel * dt;
    this.current[axis] += this.velocity[axis] * dt;
  }
}

/**
 * Formats a `SpotlightCameraTransform` into a GPU-composited CSS `transform` string
 * (expected with `transform-origin: 0 0`).
 */
export function toCssSpotlightTransform(
  transform: SpotlightCameraTransform,
): string {
  const tx = Math.round(transform.translateX * 100) / 100;
  const ty = Math.round(transform.translateY * 100) / 100;
  const scale = Math.round(transform.scale * 10000) / 10000;
  return `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
}

/**
 * Applies a `SpotlightCameraTransform` directly onto a Canvas 2D context.
 */
export function applySpotlightTransform(
  ctx: Pick<Canvas2DLike, "translate" | "scale">,
  transform: SpotlightCameraTransform,
): void {
  ctx.translate(transform.translateX, transform.translateY);
  ctx.scale(transform.scale, transform.scale);
}
