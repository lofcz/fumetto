import type {
  BubbleTail,
  BubbleTailStyle,
  BubbleVariant,
  ComicBubble,
  Point2D,
} from "../types/comic";

export interface ThoughtDot {
  cx: number;
  cy: number;
  r: number;
  rx?: number;
  ry?: number;
}

export interface ThoughtTailDot {
  cx: number;
  cy: number;
  r: number;
  rx: number;
  ry: number;
}

export interface BubbleRimAnchor {
  center: Point2D;
  baseCenter: Point2D;
  baseLeft: Point2D;
  baseRight: Point2D;
  angleRad: number;
  eccentricAngleRad: number;
  rx: number;
  ry: number;
  baseWidth: number;
}

export interface BubbleTailGeometry {
  enabled: boolean;
  style: NonNullable<BubbleTail["style"]>;
  /** Attachment points on the bubble perimeter (page coordinates). */
  baseLeft: Point2D;
  baseRight: Point2D;
  baseCenter: Point2D;
  tip: Point2D;
  /** Quadratic control points for curved sides (page coordinates). */
  ctrlLeft: Point2D;
  ctrlRight: Point2D;
  /** Angle in radians from bubble center toward tip. */
  angleRad: number;
  /** Closed SVG path for curved/straight tails; empty string for thought dots. */
  pathD: string;
  /** Populated when style === "thought". */
  thoughtDots: ThoughtDot[];
}

export type BubbleTailTarget = Pick<
  ComicBubble,
  "x" | "y" | "width" | "height" | "variant"
>;

export const MIN_BUBBLE_GEOMETRY_DIM = 12;

const MIN_BEND = -120;
const MAX_BEND = 120;
const CURVE_SAMPLE_STEPS = 12;
const INSIDE_RIM_THRESHOLD = 1.02;
const MIN_TIP_RADIUS_FROM_CENTER = 12;
const MIN_TIP_RIM_NORM = 1.14;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function roundCoord(n: number): number {
  return Math.round(n * 100) / 100;
}

function lerpPoint(a: Point2D, b: Point2D, t: number): Point2D {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

function evalQuadBezier(p0: Point2D, ctrl: Point2D, p2: Point2D, t: number): Point2D {
  const mt = 1 - t;
  return {
    x: mt * mt * p0.x + 2 * mt * t * ctrl.x + t * t * p2.x,
    y: mt * mt * p0.y + 2 * mt * t * ctrl.y + t * t * p2.y,
  };
}

function resolveTailStyle(variant: BubbleVariant, style?: BubbleTailStyle): BubbleTailStyle {
  if (style) return style;
  return variant === "thought" ? "thought" : "curved";
}

function getSafeDimensions(bubble: Pick<ComicBubble, "width" | "height">): {
  width: number;
  height: number;
  rx: number;
  ry: number;
} {
  const width = Math.max(
    MIN_BUBBLE_GEOMETRY_DIM,
    Number.isFinite(bubble.width) ? bubble.width : 120,
  );
  const height = Math.max(
    MIN_BUBBLE_GEOMETRY_DIM,
    Number.isFinite(bubble.height) ? bubble.height : 64,
  );
  return {
    width,
    height,
    rx: width / 2,
    ry: height / 2,
  };
}

function isTipInsideBubble(
  center: Point2D,
  rx: number,
  ry: number,
  tip: Point2D,
): boolean {
  const rimDist = Math.hypot((tip.x - center.x) / rx, (tip.y - center.y) / ry);
  return rimDist <= INSIDE_RIM_THRESHOLD;
}

function computeCappedBendOffset(bend: number, tailLength: number): number {
  const clampedBend = clamp(bend, MIN_BEND, MAX_BEND);
  const maxBendOffset = Math.max(0, tailLength) * 0.52;
  return clamp(clampedBend * 0.48, -maxBendOffset, maxBendOffset);
}

function normalizeTip(
  center: Point2D,
  ry: number,
  tipX: number,
  tipY: number,
): { tip: Point2D; dx: number; dy: number } {
  const safeTipX = Number.isFinite(tipX) ? tipX : center.x;
  const safeTipY = Number.isFinite(tipY) ? tipY : center.y + ry + 28;
  let dx = safeTipX - center.x;
  let dy = safeTipY - center.y;

  if (Math.hypot(dx, dy) < 1e-3) {
    dx = 0;
    dy = ry + 24;
    return {
      tip: { x: center.x, y: center.y + dy },
      dx,
      dy,
    };
  }

  return {
    tip: { x: safeTipX, y: safeTipY },
    dx,
    dy,
  };
}

/**
 * Computes the anchor point and symmetric base spread along the bubble's elliptical rim
 * facing `(tipX, tipY)`.
 */
export function computeBubbleRimAnchor(
  bubble: Pick<ComicBubble, "x" | "y" | "width" | "height">,
  tipX: number,
  tipY: number,
  baseWidth?: number,
): BubbleRimAnchor {
  const { width, height, rx, ry } = getSafeDimensions(bubble);
  const center: Point2D = {
    x: bubble.x + width / 2,
    y: bubble.y + height / 2,
  };

  const { dx, dy } = normalizeTip(center, ry, tipX, tipY);
  const angleRad = Math.atan2(dy, dx);
  // Eccentric angle phi puts (cx + rx cos phi, cy + ry sin phi) strictly on both the ray and ellipse.
  const eccentricAngleRad = Math.atan2(dy / ry, dx / rx);

  const minDim = Math.min(width, height);
  const defaultBaseWidth = clamp(minDim * 0.24, 12, 28);
  const resolvedBaseWidth = clamp(
    baseWidth ?? defaultBaseWidth,
    6,
    Math.max(8, minDim * 0.62),
  );

  const speedAtRim = Math.hypot(
    rx * Math.sin(eccentricAngleRad),
    ry * Math.cos(eccentricAngleRad),
  );
  const halfAngle = clamp(
    resolvedBaseWidth / 2 / Math.max(1, speedAtRim),
    0.05,
    0.42,
  );

  const baseCenter: Point2D = {
    x: center.x + rx * Math.cos(eccentricAngleRad),
    y: center.y + ry * Math.sin(eccentricAngleRad),
  };
  const baseLeft: Point2D = {
    x: center.x + rx * Math.cos(eccentricAngleRad - halfAngle),
    y: center.y + ry * Math.sin(eccentricAngleRad - halfAngle),
  };
  const baseRight: Point2D = {
    x: center.x + rx * Math.cos(eccentricAngleRad + halfAngle),
    y: center.y + ry * Math.sin(eccentricAngleRad + halfAngle),
  };

  return {
    center,
    baseCenter,
    baseLeft,
    baseRight,
    angleRad,
    eccentricAngleRad,
    rx,
    ry,
    baseWidth: resolvedBaseWidth,
  };
}

function computeTailControls(
  anchor: BubbleRimAnchor,
  tip: Point2D,
  style: BubbleTailStyle,
  bend: number,
): { ctrlLeft: Point2D; ctrlRight: Point2D } {
  const clampedBend = clamp(bend, MIN_BEND, MAX_BEND);

  if (style === "straight" || Math.abs(clampedBend) < 1e-3) {
    return {
      ctrlLeft: lerpPoint(anchor.baseLeft, tip, 0.5),
      ctrlRight: lerpPoint(anchor.baseRight, tip, 0.5),
    };
  }

  const vx = tip.x - anchor.baseCenter.x;
  const vy = tip.y - anchor.baseCenter.y;
  const len = Math.hypot(vx, vy);
  const dirX = len > 1e-3 ? vx / len : Math.cos(anchor.angleRad);
  const dirY = len > 1e-3 ? vy / len : Math.sin(anchor.angleRad);
  const perpX = -dirY;
  const perpY = dirX;

  const bendOffset = computeCappedBendOffset(clampedBend, len);
  const midLeft = lerpPoint(anchor.baseLeft, tip, 0.48);
  const midRight = lerpPoint(anchor.baseRight, tip, 0.48);

  return {
    ctrlLeft: {
      x: midLeft.x + perpX * bendOffset,
      y: midLeft.y + perpY * bendOffset,
    },
    ctrlRight: {
      x: midRight.x + perpX * bendOffset,
      y: midRight.y + perpY * bendOffset,
    },
  };
}

/**
 * Builds 3–4 graduated ellipses trailing from the thought-cloud rim toward the speaker tip.
 */
export function buildThoughtTailDots(
  bubble: Pick<ComicBubble, "x" | "y" | "width" | "height">,
  tail: BubbleTail,
): ThoughtTailDot[] {
  const anchor = computeBubbleRimAnchor(bubble, tail.tipX, tail.tipY, tail.baseWidth);
  const { tip } = normalizeTip(anchor.center, anchor.ry, tail.tipX, tail.tipY);
  if (isTipInsideBubble(anchor.center, anchor.rx, anchor.ry, tip)) {
    return [];
  }

  const clampedBend = clamp(tail.bend ?? 0, MIN_BEND, MAX_BEND);

  const dx = tip.x - anchor.baseCenter.x;
  const dy = tip.y - anchor.baseCenter.y;
  const dist = Math.hypot(dx, dy);

  const dirX = dist > 1e-3 ? dx / dist : Math.cos(anchor.angleRad);
  const dirY = dist > 1e-3 ? dy / dist : Math.sin(anchor.angleRad);
  const perpX = -dirY;
  const perpY = dirX;

  const effectiveDist = Math.max(dist, 24);
  const endPoint: Point2D =
    dist > 1e-3
      ? tip
      : {
          x: anchor.baseCenter.x + dirX * effectiveDist,
          y: anchor.baseCenter.y + dirY * effectiveDist,
        };

  const mid = lerpPoint(anchor.baseCenter, endPoint, 0.5);
  const maxBendOffset = effectiveDist * 0.52;
  const bendOffset = clamp(clampedBend * 0.45, -maxBendOffset, maxBendOffset);
  const curveCtrl: Point2D = {
    x: mid.x + perpX * bendOffset,
    y: mid.y + perpY * bendOffset,
  };

  const minDim = Math.min(anchor.rx * 2, anchor.ry * 2);
  const count = effectiveDist >= 75 ? 4 : 3;
  const maxR = clamp(minDim * 0.105, 6.5, 13);
  const minR = clamp(minDim * 0.042, 3, 5.5);

  // Place dots from slightly outside the bubble rim (t = 0.14) to near the tip (t = 0.92).
  const tStart = 0.14;
  const tEnd = 0.92;
  const dots: ThoughtTailDot[] = [];

  for (let i = 0; i < count; i++) {
    const frac = i / (count - 1);
    const t = tStart + (tEnd - tStart) * frac;
    const pos = evalQuadBezier(anchor.baseCenter, curveCtrl, endPoint, t);
    const r = roundCoord(maxR + (minR - maxR) * frac);
    const rx = roundCoord(r * 1.12);
    const ry = roundCoord(r * 0.9);
    dots.push({
      cx: roundCoord(pos.x),
      cy: roundCoord(pos.y),
      r,
      rx,
      ry,
    });
  }

  return dots;
}

/**
 * Builds a closed polygon approximating a speech/shout/whisper tail.
 * Anchors the tail root slightly inside the bubble interior so polygon boolean union
 * with the bubble body produces a seamless single outline with no hairline gaps.
 */
export function buildSpeechTailPolygon(
  bubble: Pick<ComicBubble, "x" | "y" | "width" | "height" | "variant">,
  tail: BubbleTail,
): Point2D[] {
  const style = resolveTailStyle(bubble.variant, tail.style);
  if (style === "thought") return [];

  const anchor = computeBubbleRimAnchor(bubble, tail.tipX, tail.tipY, tail.baseWidth);
  const { tip } = normalizeTip(anchor.center, anchor.ry, tail.tipX, tail.tipY);
  if (isTipInsideBubble(anchor.center, anchor.rx, anchor.ry, tip)) {
    return [];
  }

  // Inset the tail root inside the bubble body so boolean union produces a single seamless outline.
  const insetFactor =
    bubble.variant === "shout" ||
    bubble.variant === "burst" ||
    bubble.variant === "radio"
      ? 0.36
      : bubble.variant === "thought" || bubble.variant === "wavy"
        ? 0.28
        : 0.22;
  const rootCenter = lerpPoint(anchor.baseCenter, anchor.center, insetFactor);

  const rimVx = tip.x - anchor.baseCenter.x;
  const rimVy = tip.y - anchor.baseCenter.y;
  const rimToTipLen = Math.hypot(rimVx, rimVy);

  const rootVx = tip.x - rootCenter.x;
  const rootVy = tip.y - rootCenter.y;
  const rootToTipLen = Math.hypot(rootVx, rootVy);
  if (rootToTipLen < 1e-3) return [];

  const dirX = rootVx / rootToTipLen;
  const dirY = rootVy / rootToTipLen;
  const perpX = -dirY;
  const perpY = dirX;

  const insetDist = Math.hypot(
    anchor.baseCenter.x - rootCenter.x,
    anchor.baseCenter.y - rootCenter.y,
  );
  const minDim = Math.min(anchor.rx * 2, anchor.ry * 2);
  const tRim = clamp(insetDist / rootToTipLen, 0, 0.7);
  const desiredRimHalfW = anchor.baseWidth / 2;
  const hw0 = clamp(
    desiredRimHalfW / Math.max(0.45, 1 - tRim),
    2,
    Math.min(anchor.baseWidth * 0.85, minDim * 0.34),
  );

  const rawBend = style === "straight" ? 0 : (tail.bend ?? 0);
  const isStraight = style === "straight" || Math.abs(rawBend) < 1e-3;
  const bendOffset = isStraight ? 0 : computeCappedBendOffset(rawBend, rimToTipLen);

  const mid = lerpPoint(anchor.baseCenter, tip, 0.48);
  const ctrlCenter: Point2D = {
    x: mid.x + perpX * bendOffset,
    y: mid.y + perpY * bendOffset,
  };

  // Sample centerline quadratic Bezier and offset left/right along its unit normal,
  // clamping the inner-bend offset below the local radius of curvature so sides never cross.
  const steps = isStraight ? 2 : CURVE_SAMPLE_STEPS;
  const leftSide: Point2D[] = [];
  const rightSide: Point2D[] = [];

  const d2x = 2 * (rootCenter.x - 2 * ctrlCenter.x + tip.x);
  const d2y = 2 * (rootCenter.y - 2 * ctrlCenter.y + tip.y);

  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const p = evalQuadBezier(rootCenter, ctrlCenter, tip, t);
    const d1x =
      2 * (1 - t) * (ctrlCenter.x - rootCenter.x) +
      2 * t * (tip.x - ctrlCenter.x);
    const d1y =
      2 * (1 - t) * (ctrlCenter.y - rootCenter.y) +
      2 * t * (tip.y - ctrlCenter.y);
    const speed = Math.hypot(d1x, d1y);
    const tx = speed > 1e-6 ? d1x / speed : dirX;
    const ty = speed > 1e-6 ? d1y / speed : dirY;
    const nx = -ty;
    const ny = tx;

    const kappa =
      speed > 1e-6 ? (d1x * d2y - d1y * d2x) / (speed * speed * speed) : 0;
    const hw = hw0 * (1 - t);
    const leftHw = kappa < -1e-6 ? Math.min(hw, 0.6 / Math.abs(kappa)) : hw;
    const rightHw = kappa > 1e-6 ? Math.min(hw, 0.6 / Math.abs(kappa)) : hw;

    leftSide.push({
      x: p.x - nx * leftHw,
      y: p.y - ny * leftHw,
    });
    rightSide.push({
      x: p.x + nx * rightHw,
      y: p.y + ny * rightHw,
    });
  }

  const pts: Point2D[] = [...leftSide, tip];
  for (let i = rightSide.length - 1; i >= 0; i--) {
    pts.push(rightSide[i]);
  }

  return pts;
}

/**
 * Computes full geometric metadata and SVG path / thought dots for a bubble tail.
 * Returns `null` if the tail is missing or disabled.
 */
export function computeTailGeometry(
  bubble: Pick<ComicBubble, "x" | "y" | "width" | "height" | "variant" | "tail">,
  overrideTail?: BubbleTail,
): BubbleTailGeometry | null {
  const effectiveTail = overrideTail ?? bubble.tail;
  if (!effectiveTail || !effectiveTail.enabled) {
    return null;
  }

  const style = resolveTailStyle(bubble.variant, effectiveTail.style);
  const anchor = computeBubbleRimAnchor(
    bubble,
    effectiveTail.tipX,
    effectiveTail.tipY,
    effectiveTail.baseWidth,
  );
  const { tip } = normalizeTip(
    anchor.center,
    anchor.ry,
    effectiveTail.tipX,
    effectiveTail.tipY,
  );
  const { ctrlLeft, ctrlRight } = computeTailControls(
    anchor,
    tip,
    style,
    effectiveTail.bend ?? 0,
  );

  if (style === "thought") {
    const thoughtDots = buildThoughtTailDots(bubble, effectiveTail);
    return {
      enabled: true,
      style,
      baseLeft: anchor.baseLeft,
      baseRight: anchor.baseRight,
      baseCenter: anchor.baseCenter,
      tip,
      ctrlLeft,
      ctrlRight,
      angleRad: anchor.angleRad,
      pathD: "",
      thoughtDots,
    };
  }

  if (isTipInsideBubble(anchor.center, anchor.rx, anchor.ry, tip)) {
    return {
      enabled: true,
      style,
      baseLeft: anchor.baseLeft,
      baseRight: anchor.baseRight,
      baseCenter: anchor.baseCenter,
      tip,
      ctrlLeft,
      ctrlRight,
      angleRad: anchor.angleRad,
      pathD: "",
      thoughtDots: [],
    };
  }

  const blx = roundCoord(anchor.baseLeft.x);
  const bly = roundCoord(anchor.baseLeft.y);
  const brx = roundCoord(anchor.baseRight.x);
  const bry = roundCoord(anchor.baseRight.y);
  const tx = roundCoord(tip.x);
  const ty = roundCoord(tip.y);

  let pathD: string;
  if (style === "straight") {
    pathD = `M ${blx} ${bly} L ${tx} ${ty} L ${brx} ${bry} Z`;
  } else {
    const clx = roundCoord(ctrlLeft.x);
    const cly = roundCoord(ctrlLeft.y);
    const crx = roundCoord(ctrlRight.x);
    const cry = roundCoord(ctrlRight.y);
    pathD = `M ${blx} ${bly} Q ${clx} ${cly} ${tx} ${ty} Q ${crx} ${cry} ${brx} ${bry} Z`;
  }

  return {
    enabled: true,
    style,
    baseLeft: anchor.baseLeft,
    baseRight: anchor.baseRight,
    baseCenter: anchor.baseCenter,
    tip,
    ctrlLeft,
    ctrlRight,
    angleRad: anchor.angleRad,
    pathD,
    thoughtDots: [],
  };
}

/**
 * Generates a sensible default tail for the given bubble bounds and variant.
 */
export function getDefaultTailForBubble(bubble: BubbleTailTarget): BubbleTail {
  const { width, height } = getSafeDimensions(bubble);
  const supportsTail =
    bubble.variant === "speech" ||
    bubble.variant === "thought" ||
    bubble.variant === "shout" ||
    bubble.variant === "whisper" ||
    bubble.variant === "round-rect" ||
    bubble.variant === "radio" ||
    bubble.variant === "wavy" ||
    bubble.variant === "burst" ||
    bubble.variant === "double-border";

  const tailDrop = clamp(height * 0.42, 24, 52);
  const baseWidth = roundCoord(clamp(Math.min(width, height) * 0.24, 14, 28));
  const isSharpTail =
    bubble.variant === "shout" ||
    bubble.variant === "radio" ||
    bubble.variant === "burst";

  return {
    enabled: supportsTail,
    tipX: roundCoord(bubble.x + width * 0.34),
    tipY: roundCoord(bubble.y + height + tailDrop),
    bend: isSharpTail ? 0 : 18,
    baseWidth,
    style:
      bubble.variant === "thought"
        ? "thought"
        : isSharpTail
          ? "straight"
          : "curved",
  };
}

/**
 * Resolves the tail style after a bend adjustment while preserving thought bubbles'
 * graduated-dot style even when `tail.style` was omitted (`undefined`).
 */
export function resolveBentTailStyle(
  variant: BubbleVariant,
  baseStyle: BubbleTail["style"],
  nextBend: number,
): NonNullable<BubbleTail["style"]> {
  if (variant === "thought" || baseStyle === "thought") {
    return "thought";
  }
  if (Math.abs(nextBend) > 0) {
    return "curved";
  }
  return baseStyle ?? "curved";
}

/**
 * Clamps an interactive tail tip drag position inside page bounds and outside the
 * bubble's elliptical rim so dragged tails never fold across bubble text.
 */
export function clampTailTipPoint(params: {
  bubble: Pick<ComicBubble, "x" | "y" | "width" | "height">;
  rawX: number;
  rawY: number;
  pageWidth: number;
  pageHeight: number;
  shiftKey: boolean;
  snapToGuides: boolean;
  zoom: number;
}): Point2D {
  const {
    bubble,
    rawX,
    rawY,
    pageWidth,
    pageHeight,
    shiftKey,
    snapToGuides,
    zoom,
  } = params;
  const cx = bubble.x + bubble.width / 2;
  const cy = bubble.y + bubble.height / 2;
  let nextX = clamp(rawX, 0, pageWidth);
  let nextY = clamp(rawY, 0, pageHeight);

  if (shiftKey) {
    const dx = nextX - cx;
    const dy = nextY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > 1) {
      const step = Math.PI / 12; // 15 deg increments
      const snappedAngle = Math.round(Math.atan2(dy, dx) / step) * step;
      nextX = clamp(cx + Math.cos(snappedAngle) * dist, 0, pageWidth);
      nextY = clamp(cy + Math.sin(snappedAngle) * dist, 0, pageHeight);
    }
  } else if (snapToGuides) {
    const snapThreshold = 6 / Math.max(0.25, zoom);
    if (Math.abs(nextX - cx) <= snapThreshold) {
      nextX = cx;
    }
    if (Math.abs(nextY - cy) <= snapThreshold) {
      nextY = cy;
    }
  }

  const rx = Math.max(6, bubble.width / 2);
  const ry = Math.max(6, bubble.height / 2);
  const dx = nextX - cx;
  const dy = nextY - cy;
  const dist = Math.hypot(dx, dy);
  const rimNorm = Math.hypot(dx / rx, dy / ry);

  if (rimNorm < MIN_TIP_RIM_NORM || dist < MIN_TIP_RADIUS_FROM_CENTER) {
    const eccAngle =
      dist > 1e-3 ? Math.atan2(dy / ry, dx / rx) : Math.PI / 2;
    const rimX = cx + Math.cos(eccAngle) * rx * MIN_TIP_RIM_NORM;
    const rimY = cy + Math.sin(eccAngle) * ry * MIN_TIP_RIM_NORM;
    const rimDist = Math.hypot(rimX - cx, rimY - cy);
    if (rimDist < MIN_TIP_RADIUS_FROM_CENTER) {
      const angle = dist > 1e-3 ? Math.atan2(dy, dx) : Math.PI / 2;
      nextX = clamp(
        cx + Math.cos(angle) * MIN_TIP_RADIUS_FROM_CENTER,
        0,
        pageWidth,
      );
      nextY = clamp(
        cy + Math.sin(angle) * MIN_TIP_RADIUS_FROM_CENTER,
        0,
        pageHeight,
      );
    } else {
      nextX = clamp(rimX, 0, pageWidth);
      nextY = clamp(rimY, 0, pageHeight);
    }
  }

  return {
    x: roundCoord(nextX),
    y: roundCoord(nextY),
  };
}
