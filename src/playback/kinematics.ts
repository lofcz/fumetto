import type { Point2D } from "@/types/comic";
import type { CubicBezierSegment, TracedStroke } from "@/types/playback";
import {
  buildCubicArcLengthLUT,
  sampleCubicAtLength,
  type ArcLengthLUT,
} from "./skeleton";

export interface CompiledSegment {
  seg: CubicBezierSegment;
  lut: ArcLengthLUT;
  startDist: number;
  endDist: number;
}

export interface CompiledKinematicRibbon {
  count: number;
  dist: Float32Array;
  x: Float32Array;
  y: Float32Array;
  tx: Float32Array;
  ty: Float32Array;
  halfWidth: Float32Array;
  leftX: Float32Array;
  leftY: Float32Array;
  rightX: Float32Array;
  rightY: Float32Array;
}

export interface CompiledKinematicStroke {
  stroke: TracedStroke;
  segments: CompiledSegment[];
  totalLength: number;
  /** Curvature- and corner-weighted effective arc length `tau(L)`. */
  effectiveLength: number;
  /** Which temporal envelope was selected for this stroke. */
  envelopeKind: "sigma_lognormal" | "min_jerk_asymmetric" | "min_jerk_border";
  /** 65-entry O(1) LUT mapping normalized time `t in [0, 1]` -> arc-length distance `[0, L]`. */
  timeToDist: Float32Array;
  /** 65-entry O(1) LUT mapping normalized time `t in [0, 1]` -> normalized instantaneous speed. */
  timeToSpeed: Float32Array;
  /** Precomputed ~3.5px calligraphic ribbon geometry (G-pen nib physics + Hsu & Lee clamp). */
  ribbon: CompiledKinematicRibbon;
  startPoint: Point2D;
  endPoint: Point2D;
  startAngle: number;
  endAngle: number;
}

export interface CompiledInkSlot {
  stroke: TracedStroke;
  compiled: CompiledKinematicStroke;
  startWeight: number;
  drawStartWeight: number;
  endWeight: number;
  liftWeight: number;
  drawWeight: number;
  prevEnd: Point2D | null;
  prevEndAngle: number;
  airDistance: number;
  isClusterTransition: boolean;
}

export interface CompiledInkSchedule {
  slots: CompiledInkSlot[];
  totalWeight: number;
}

export interface BallisticLiftSample {
  point: Point2D;
  tangentAngle: number;
  liftHeight: number;
}

export interface InkScheduleEvaluation {
  phase: "idle" | "lifting" | "drawing" | "complete";
  /** Index into `schedule.slots` currently active (or `slots.length` when complete). */
  activeIndex: number;
  /** Count of fully completed strokes (`0 .. slots.length`). */
  completedCount: number;
  /** Normalized time `[0..1]` inside the active stroke (`0` during lift, `1` when complete). */
  localTime: number;
  /** Arc-length distance drawn on the active stroke (`0` during lift). */
  drawnDistance: number;
  /** Normalized instantaneous nib speed. */
  speed: number;
  /** Paper-plane cursor position `(x, y)`. */
  tip: Point2D;
  /** Nib tangent angle in radians. */
  tangentAngle: number;
  /** Vertical hover elevation `z in [0, 1]` (`0` while drawing on paper). */
  liftHeight: number;
  /** Active stroke ink color. */
  color: string;
}

// Two-Thirds Power Law constants (Viviani & Terzuolo 1982; Lacquaniti et al. 1983)
const KAPPA_MAX = 0.35;
const TWO_THIRDS_EPS = 0.008;
const MIN_GEOM_VELOCITY = 0.14;

// Corner Micro-Hesitation (>40 deg turning angles)
const CORNER_ANGLE_THRESHOLD_RAD = (40 * Math.PI) / 180;
const CORNER_FULL_DIP_RAD = (90 * Math.PI) / 180;
const CORNER_HESITATION_DEPTH = 0.72;

// Active-Window Plamondon Sigma-Lognormal parameters (peaks at t = 0.357, zero dead stall)
const LOGN_SIGMA = 0.24;
const LOGN_Z_LO = 2.5;
const LOGN_Z_HI = 2.1;
const LOGN_TAU_LO = Math.exp(-LOGN_Z_LO * LOGN_SIGMA);
const LOGN_TAU_HI = Math.exp(LOGN_Z_HI * LOGN_SIGMA);
const LOGN_TAU_SPAN = LOGN_TAU_HI - LOGN_TAU_LO;
const LOGN_INV_SIGMA_SQRT2 = 1 / (LOGN_SIGMA * Math.SQRT2);
const LOGN_INV_SIGMA_SQRT2PI = 1 / (LOGN_SIGMA * Math.sqrt(2 * Math.PI));
const LOGN_TWO_SIGMA_SQ = 2 * LOGN_SIGMA * LOGN_SIGMA;

// 65-entry O(1) LUT resolution
const KINEMATIC_LUT_STEPS = 64;
const KINEMATIC_LUT_SIZE = KINEMATIC_LUT_STEPS + 1;

// Calligraphic G-pen nib physics (35 deg right-handed elliptical nib)
const NIB_ANGLE_RAD = (-35 * Math.PI) / 180;
const NIB_AXIS_MAJOR = 1.15;
const NIB_AXIS_MINOR = 0.78;
const NIB_DOWNSTROKE_BIAS = 0.06;
const RIBBON_TARGET_STEP_PX = 3.5;
const HSU_LEE_CURVATURE_MARGIN = 0.85;

// Inter-object breathing & ballistic lift peak normalization: 1 / (0.4^2 * 0.6^3)
const LIFT_PEAK_NORM = 28.935185;
const INTER_OBJECT_BREATH_WEIGHT = 14;

const compiledKinematicStrokeCache = new WeakMap<
  TracedStroke,
  CompiledKinematicStroke
>();
const compiledInkScheduleCache = new WeakMap<
  TracedStroke[],
  CompiledInkSchedule
>();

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

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function lerpAngle(from: number, to: number, t: number): number {
  const delta = normalizeAngle(to - from);
  return normalizeAngle(from + delta * t);
}

/**
 * Abramowitz & Stegun formula 7.1.26 fast error function approximation (`|err| < 1.5e-7`).
 */
export function fastErf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
    t;
  const y = 1 - poly * Math.exp(-ax * ax);
  return sign * y;
}

const LOGN_CDF_LO =
  0.5 * (1 + fastErf(Math.log(LOGN_TAU_LO) * LOGN_INV_SIGMA_SQRT2));
const LOGN_CDF_HI =
  0.5 * (1 + fastErf(Math.log(LOGN_TAU_HI) * LOGN_INV_SIGMA_SQRT2));
const LOGN_CDF_SPAN = LOGN_CDF_HI - LOGN_CDF_LO;

/**
 * Active-Window Plamondon Sigma-Lognormal temporal envelope (`sigma = 0.24`,
 * `z_lo = 2.5`, `z_hi = 2.1`). Velocity peaks cleanly at `t = 0.357` with zero dead stall.
 */
export function evaluateSigmaLognormal(t: number): {
  phi: number;
  phiDot: number;
} {
  const u = clamp(t, 0, 1);
  const tau = LOGN_TAU_LO + u * LOGN_TAU_SPAN;
  const lnTau = Math.log(tau);
  const cdf = 0.5 * (1 + fastErf(lnTau * LOGN_INV_SIGMA_SQRT2));
  const phi =
    u <= 0 ? 0 : u >= 1 ? 1 : clamp((cdf - LOGN_CDF_LO) / LOGN_CDF_SPAN, 0, 1);
  const pdf =
    (LOGN_INV_SIGMA_SQRT2PI / tau) * Math.exp(-(lnTau * lnTau) / LOGN_TWO_SIGMA_SQ);
  const phiDot = (pdf * LOGN_TAU_SPAN) / LOGN_CDF_SPAN;
  return { phi, phiDot };
}

/**
 * Quintic minimum-jerk smoothstep `q(u) = 10u^3 - 15u^4 + 6u^5` and its exact integral
 * `Q(u) = 2.5u^4 - 3u^5 + u^6` (`Q(1) = 0.5`).
 */
export function minJerkSmoothstep(u: number): number {
  const x = clamp(u, 0, 1);
  const x2 = x * x;
  return x2 * x * (10 + x * (-15 + 6 * x));
}

function minJerkIntegral(u: number): number {
  const x = clamp(u, 0, 1);
  const x2 = x * x;
  const x4 = x2 * x2;
  return x4 * (2.5 + x * (-3 + x));
}

/**
 * C2-velocity (C3-position) Minimum-Jerk Ramp-Cruise-Ramp temporal envelope.
 * Supports both symmetric (`ra === rd`) and asymmetric (`rd = 1.45 * ra`) profiles.
 */
export function evaluateMinJerkRampCruiseRamp(
  t: number,
  ra: number,
  rd: number,
): { phi: number; phiDot: number } {
  const u = clamp(t, 0, 1);
  const safeRa = clamp(ra, 0.02, 0.48);
  const safeRd = clamp(rd, 0.02, 0.96 - safeRa);
  const cruiseVel = 1 / (1 - 0.5 * (safeRa + safeRd));

  if (u <= 0) {
    return { phi: 0, phiDot: 0 };
  }
  if (u >= 1) {
    return { phi: 1, phiDot: 0 };
  }
  if (u < safeRa) {
    const q = u / safeRa;
    return {
      phi: cruiseVel * safeRa * minJerkIntegral(q),
      phiDot: cruiseVel * minJerkSmoothstep(q),
    };
  }
  const decelStart = 1 - safeRd;
  if (u <= decelStart) {
    return {
      phi: cruiseVel * (0.5 * safeRa + (u - safeRa)),
      phiDot: cruiseVel,
    };
  }
  const w = (1 - u) / safeRd;
  return {
    phi: clamp(1 - cruiseVel * safeRd * minJerkIntegral(w), 0, 1),
    phiDot: cruiseVel * minJerkSmoothstep(w),
  };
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

/**
 * Evaluates signed curvature `kappa = (d1 x d2) / |d1|^3`.
 * Positive curvature bends toward the left normal `N = (-ty, tx)`.
 */
function evalCubicSignedCurvature(seg: CubicBezierSegment, t: number): number {
  const d1 = evalCubicFirstDerivative(seg, t);
  const d2 = evalCubicSecondDerivative(seg, t);
  const speedSq = d1.x * d1.x + d1.y * d1.y;
  if (speedSq < 1e-6) {
    return 0;
  }
  const cross = d1.x * d2.y - d1.y * d2.x;
  return cross / (speedSq * Math.sqrt(speedSq));
}

function locateCompiledSegmentIndex(
  segments: CompiledSegment[],
  dist: number,
): number {
  const len = segments.length;
  if (len === 0) return -1;
  let lo = 0;
  let hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].endDist < dist) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function hashStrokeSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1024) * 0.0173;
}

interface DetectedCorner {
  dist: number;
  alpha: number;
}

function addCornerDedup(
  corners: DetectedCorner[],
  dist: number,
  angleRad: number,
  minSpacing: number,
): void {
  if (angleRad <= CORNER_ANGLE_THRESHOLD_RAD) return;
  const alpha = clamp(
    (angleRad - CORNER_ANGLE_THRESHOLD_RAD) /
      (CORNER_FULL_DIP_RAD - CORNER_ANGLE_THRESHOLD_RAD),
    0,
    1,
  );
  if (alpha <= 1e-4) return;

  for (let i = 0; i < corners.length; i++) {
    if (Math.abs(corners[i].dist - dist) < minSpacing) {
      if (alpha > corners[i].alpha) {
        corners[i].dist = dist;
        corners[i].alpha = alpha;
      }
      return;
    }
  }
  corners.push({ dist, alpha });
}

function invertMonotonicTable(table: Float32Array, target: number): number {
  const n = table.length - 1;
  if (n <= 0 || target <= table[0]) return 0;
  if (target >= table[n]) return 1;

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
  const span = table[lo + 1] - table[lo];
  const frac = span > 1e-9 ? (target - table[lo]) / span : 0;
  return clamp((lo + frac) / n, 0, 1);
}

/**
 * Compiles a `TracedStroke` into zero-allocation 60fps motor-control kinematics:
 * 1. Two-Thirds Power Law curvature modulation (`kappa_max = 0.35`, 3-tap smoothed, `eps = 0.008`)
 * 2. Corner micro-hesitation Gaussian dips for `>40 deg` turning angles (C0 junctions + interior window)
 * 3. Singularity-free chain-rule composition `u(t) = tau_geom^-1(phi(t))` baked to a 65-entry O(1) LUT
 * 4. Precomputed ~3.5px calligraphic G-pen ribbon geometry with Hsu & Lee inner-curvature bowtie clamp
 */
export function compileKinematicStroke(
  stroke: TracedStroke,
): CompiledKinematicStroke {
  const cached = compiledKinematicStrokeCache.get(stroke);
  if (cached) {
    return cached;
  }

  const compiledSegments: CompiledSegment[] = [];
  let accDist = 0;
  for (let i = 0; i < stroke.segments.length; i++) {
    const seg = stroke.segments[i];
    const lut = buildCubicArcLengthLUT(seg, 24);
    const len =
      lut.totalLength > 1e-5 ? lut.totalLength : Math.max(0, seg.length);
    compiledSegments.push({
      seg,
      lut,
      startDist: accDist,
      endDist: accDist + len,
    });
    accDist += len;
  }

  const totalLength = Math.max(accDist, 1e-5);
  const timeToDist = new Float32Array(KINEMATIC_LUT_SIZE);
  const timeToSpeed = new Float32Array(KINEMATIC_LUT_SIZE);

  if (compiledSegments.length === 0) {
    const emptyRibbon: CompiledKinematicRibbon = {
      count: 0,
      dist: new Float32Array(0),
      x: new Float32Array(0),
      y: new Float32Array(0),
      tx: new Float32Array(0),
      ty: new Float32Array(0),
      halfWidth: new Float32Array(0),
      leftX: new Float32Array(0),
      leftY: new Float32Array(0),
      rightX: new Float32Array(0),
      rightY: new Float32Array(0),
    };
    const emptyCompiled: CompiledKinematicStroke = {
      stroke,
      segments: compiledSegments,
      totalLength: 0,
      effectiveLength: 0,
      envelopeKind: "sigma_lognormal",
      timeToDist,
      timeToSpeed,
      ribbon: emptyRibbon,
      startPoint: { x: 0, y: 0 },
      endPoint: { x: 0, y: 0 },
      startAngle: 0,
      endAngle: 0,
    };
    compiledKinematicStrokeCache.set(stroke, emptyCompiled);
    return emptyCompiled;
  }

  // 1. Sample uniform arc-length grid for curvature & interior corner detection
  const gridN = clamp(Math.ceil(totalLength / 4), 16, 128);
  const ds = totalLength / gridN;
  const kappaRaw = new Float32Array(gridN + 1);
  const gridTx = new Float32Array(gridN + 1);
  const gridTy = new Float32Array(gridN + 1);

  for (let i = 0; i <= gridN; i++) {
    const d = i * ds;
    const segIdx = locateCompiledSegmentIndex(compiledSegments, d);
    const entry = compiledSegments[segIdx];
    const localDist = clamp(d - entry.startDist, 0, entry.endDist - entry.startDist);
    const sampled = sampleCubicAtLength(entry.seg, localDist, entry.lut);
    gridTx[i] = sampled.tangent.x;
    gridTy[i] = sampled.tangent.y;
    kappaRaw[i] = Math.min(
      Math.abs(evalCubicSignedCurvature(entry.seg, sampled.t)),
      KAPPA_MAX,
    );
  }

  // 3-tap smoothed curvature clamped to KAPPA_MAX = 0.35
  const kappaSmooth = new Float32Array(gridN + 1);
  for (let i = 0; i <= gridN; i++) {
    const kPrev = i > 0 ? kappaRaw[i - 1] : kappaRaw[i];
    const kNext = i < gridN ? kappaRaw[i + 1] : kappaRaw[i];
    kappaSmooth[i] = Math.min(
      KAPPA_MAX,
      0.25 * kPrev + 0.5 * kappaRaw[i] + 0.25 * kNext,
    );
  }

  // 2. Corner detection (>40 deg turning angles at C0 Bezier junctions AND interior +-1 sample windows)
  const sigmaC = clamp(0.08 * totalLength, 6, 18);
  const twoSigmaCSq = 2 * sigmaC * sigmaC;
  const cornerMinSpacing = sigmaC * 0.55;
  const corners: DetectedCorner[] = [];

  // 2a. C0 Bezier segment junctions
  for (let j = 1; j < compiledSegments.length; j++) {
    const prevEntry = compiledSegments[j - 1];
    const currEntry = compiledSegments[j];
    const prevLen = Math.max(0, prevEntry.endDist - prevEntry.startDist);
    const tOut = sampleCubicAtLength(prevEntry.seg, prevLen, prevEntry.lut).tangent;
    const tIn = sampleCubicAtLength(currEntry.seg, 0, currEntry.lut).tangent;
    const dot = clamp(tOut.x * tIn.x + tOut.y * tIn.y, -1, 1);
    const angle = Math.acos(dot);
    addCornerDedup(corners, currEntry.startDist, angle, cornerMinSpacing);
  }

  // 2b. Interior +-1 sample window tangents
  for (let i = 1; i < gridN; i++) {
    const dot = clamp(
      gridTx[i - 1] * gridTx[i + 1] + gridTy[i - 1] * gridTy[i + 1],
      -1,
      1,
    );
    const angle = Math.acos(dot);
    addCornerDedup(corners, i * ds, angle, cornerMinSpacing);
  }

  // 3. Two-Thirds Power Law + Corner Micro-Hesitation -> integrate tau_tilde(s)
  const vGeomGrid = new Float32Array(gridN + 1);
  for (let i = 0; i <= gridN; i++) {
    const s = i * ds;
    const vCurv = Math.cbrt(TWO_THIRDS_EPS / (kappaSmooth[i] + TWO_THIRDS_EPS));
    let fCorner = 1;
    for (let c = 0; c < corners.length; c++) {
      const diff = s - corners[c].dist;
      const dip =
        CORNER_HESITATION_DEPTH *
        corners[c].alpha *
        Math.exp(-(diff * diff) / twoSigmaCSq);
      fCorner *= 1 - dip;
    }
    vGeomGrid[i] = Math.max(MIN_GEOM_VELOCITY, vCurv * fCorner);
  }

  const tauRaw = new Float32Array(gridN + 1);
  tauRaw[0] = 0;
  for (let i = 1; i <= gridN; i++) {
    const vMid = 0.5 * (vGeomGrid[i - 1] + vGeomGrid[i]);
    tauRaw[i] = tauRaw[i - 1] + ds / Math.max(MIN_GEOM_VELOCITY, vMid);
  }

  const effectiveLength = Math.max(totalLength, tauRaw[gridN]);
  const tauGeom = new Float32Array(gridN + 1);
  tauGeom[0] = 0;
  for (let i = 1; i < gridN; i++) {
    tauGeom[i] = tauRaw[i] / effectiveLength;
  }
  tauGeom[gridN] = 1;

  // 4. Select temporal envelope phi(t)
  let envelopeKind: CompiledKinematicStroke["envelopeKind"];
  let ra = 0.14;
  let rd = 0.14;
  if (stroke.isBorder) {
    envelopeKind = "min_jerk_border";
    ra = 0.14;
    rd = 0.14;
  } else if (totalLength > 120) {
    envelopeKind = "min_jerk_asymmetric";
    ra = clamp(28 / totalLength, 0.08, 0.28);
    rd = 1.45 * ra;
  } else {
    envelopeKind = "sigma_lognormal";
  }

  const evalEnvelope = (t: number) =>
    envelopeKind === "sigma_lognormal"
      ? evaluateSigmaLognormal(t)
      : evaluateMinJerkRampCruiseRamp(t, ra, rd);

  // 5. Singularity-free chain-rule composition u(t) = tau_geom^-1(phi(t)) baked into 65-entry O(1) LUT
  for (let k = 0; k <= KINEMATIC_LUT_STEPS; k++) {
    const t = k / KINEMATIC_LUT_STEPS;
    const { phi, phiDot } = evalEnvelope(t);
    const uDist = k === 0 ? 0 : k === KINEMATIC_LUT_STEPS ? 1 : invertMonotonicTable(tauGeom, phi);
    const dist = uDist * totalLength;
    timeToDist[k] = dist;

    // Sample geometric speed v_geom(s) at uDist
    const gf = uDist * gridN;
    const gi = Math.min(gridN - 1, gf | 0);
    const gFrac = gf - gi;
    const vGeom = lerp(vGeomGrid[gi], vGeomGrid[gi + 1], gFrac);
    timeToSpeed[k] = vGeom * phiDot;
  }
  timeToDist[0] = 0;
  timeToDist[KINEMATIC_LUT_STEPS] = totalLength;

  // 6. Precompute ~3.5px calligraphic G-pen ribbon geometry with Hsu & Lee bowtie clamp
  const ribbonCount = clamp(
    Math.ceil(totalLength / RIBBON_TARGET_STEP_PX) + 1,
    4,
    256,
  );
  const rDist = new Float32Array(ribbonCount);
  const rx = new Float32Array(ribbonCount);
  const ry = new Float32Array(ribbonCount);
  const rtx = new Float32Array(ribbonCount);
  const rty = new Float32Array(ribbonCount);
  const rHalfW = new Float32Array(ribbonCount);
  const rLeftX = new Float32Array(ribbonCount);
  const rLeftY = new Float32Array(ribbonCount);
  const rRightX = new Float32Array(ribbonCount);
  const rRightY = new Float32Array(ribbonCount);
  const rSignedKappa = new Float32Array(ribbonCount);
  const rBaseWidth = new Float32Array(ribbonCount);
  const rSpeed = new Float32Array(ribbonCount);

  for (let i = 0; i < ribbonCount; i++) {
    const u = ribbonCount > 1 ? i / (ribbonCount - 1) : 0;
    const d = u * totalLength;
    rDist[i] = d;

    const segIdx = locateCompiledSegmentIndex(compiledSegments, d);
    const entry = compiledSegments[segIdx];
    const segLen = Math.max(1e-5, entry.endDist - entry.startDist);
    const localDist = clamp(d - entry.startDist, 0, segLen);
    const localFrac = clamp(localDist / segLen, 0, 1);
    const sampled = sampleCubicAtLength(entry.seg, localDist, entry.lut);

    rx[i] = sampled.point.x;
    ry[i] = sampled.point.y;
    rtx[i] = sampled.tangent.x;
    rty[i] = sampled.tangent.y;
    rSignedKappa[i] = evalCubicSignedCurvature(entry.seg, sampled.t);

    const w0 = stroke.widths[segIdx] ?? stroke.widths[0] ?? 1.8;
    const w1 = stroke.widths[segIdx + 1] ?? w0;
    rBaseWidth[i] = Math.max(0.45, lerp(w0, w1, localFrac));

    // Invert timeToDist to obtain physical speed at arc length d
    const tNorm = invertMonotonicTable(timeToDist, d);
    const tf = tNorm * KINEMATIC_LUT_STEPS;
    const ti = Math.min(KINEMATIC_LUT_STEPS - 1, tf | 0);
    rSpeed[i] = lerp(timeToSpeed[ti], timeToSpeed[ti + 1], tf - ti);
  }

  // Exit speed near final 15% of stroke slightly extends razor exit flick
  const exitSampleIdx = Math.max(0, Math.floor((ribbonCount - 1) * 0.88));
  const exitSpeed = rSpeed[exitSampleIdx];
  const suppressTaper = Boolean(stroke.isClosed || stroke.isBorder);
  const entryTaperLen = suppressTaper ? 0 : Math.min(14, 0.18 * totalLength);
  const baseExitTaperLen = suppressTaper ? 0 : Math.min(18, 0.24 * totalLength);
  const exitTaperLen = suppressTaper
    ? 0
    : Math.min(
        totalLength * 0.32,
        baseExitTaperLen * clamp(0.85 + 0.3 * exitSpeed, 0.85, 1.35),
      );
  const strokeSeed = hashStrokeSeed(stroke.id || "s");
  const isBorder = Boolean(stroke.isBorder);

  for (let i = 0; i < ribbonCount; i++) {
    const d = rDist[i];
    const tx = rtx[i];
    const ty = rty[i];
    // Left normal N = (-ty, tx)
    const nx = -ty;
    const ny = tx;

    // Velocity-coupled nib pressure: slower curves/corners press heavier, fast sweeps thin slightly
    const speed = rSpeed[i];
    const pressureFactor = isBorder
      ? 1.0
      : clamp(1 + 0.32 * (0.82 - speed), 0.78, 1.24);

    // 35 deg right-handed elliptical G-pen nib anisotropy + ergonomic downstroke bias
    let nibAniso = 1.0;
    if (!isBorder) {
      const theta = Math.atan2(ty, tx);
      const delta = theta - NIB_ANGLE_RAD;
      const sinD = Math.sin(delta);
      const cosD = Math.cos(delta);
      nibAniso =
        Math.hypot(NIB_AXIS_MAJOR * sinD, NIB_AXIS_MINOR * cosD) +
        NIB_DOWNSTROKE_BIAS * Math.sin(theta);
    }

    // Asymmetric arc-length calligraphic taper (entry touchdown bite + fast razor exit flick)
    let taper = 1.0;
    if (!suppressTaper) {
      const entryT =
        entryTaperLen > 1e-4 && d < entryTaperLen
          ? lerp(0.24, 1.0, smoothstep(0, entryTaperLen, d))
          : 1.0;
      const rem = totalLength - d;
      const exitT =
        exitTaperLen > 1e-4 && rem < exitTaperLen
          ? lerp(0.08, 1.0, smoothstep(0, exitTaperLen, rem))
          : 1.0;
      taper = entryT * exitT;
    }

    const baseHalfW = Math.max(
      0.24,
      0.5 * rBaseWidth[i] * pressureFactor * nibAniso * taper,
    );
    rHalfW[i] = baseHalfW;

    // Deterministic +-4% capillary edge tooth
    const toothL = isBorder
      ? 1
      : 1 +
        0.04 *
          Math.sin(d * 0.73 + strokeSeed) *
          Math.cos(d * 0.31 + strokeSeed * 1.7);
    const toothR = isBorder
      ? 1
      : 1 +
        0.04 *
          Math.cos(d * 0.67 + strokeSeed * 1.3) *
          Math.sin(d * 0.29 + strokeSeed * 0.7);

    let rL = baseHalfW * toothL;
    let rR = baseHalfW * toothR;

    // Combine analytical signed curvature with discrete turning curvature so C0 junctions also clamp
    let kappaEff = rSignedKappa[i];
    if (i > 0 && i < ribbonCount - 1) {
      const tPrevX = rtx[i - 1];
      const tPrevY = rty[i - 1];
      const tNextX = rtx[i + 1];
      const tNextY = rty[i + 1];
      const cross = tPrevX * tNextY - tPrevY * tNextX;
      const dot = clamp(tPrevX * tNextX + tPrevY * tNextY, -1, 1);
      const turnAngle = Math.atan2(cross, dot);
      const spanDist = Math.max(1e-3, rDist[i + 1] - rDist[i - 1]);
      const discreteKappa = (2 * Math.sin(turnAngle * 0.5)) / (spanDist * 0.5);
      if (Math.abs(discreteKappa) > Math.abs(kappaEff)) {
        kappaEff = discreteKappa;
      }
    }

    // Hsu & Lee inner-curvature bowtie clamp: r_inner <= 0.85 / max(1e-4, |kappa|)
    if (kappaEff > 1e-4) {
      const maxInner = HSU_LEE_CURVATURE_MARGIN / kappaEff;
      if (rL > maxInner) rL = Math.max(0.15, maxInner);
    } else if (kappaEff < -1e-4) {
      const maxInner = HSU_LEE_CURVATURE_MARGIN / -kappaEff;
      if (rR > maxInner) rR = Math.max(0.15, maxInner);
    }

    rLeftX[i] = rx[i] + nx * rL;
    rLeftY[i] = ry[i] + ny * rL;
    rRightX[i] = rx[i] - nx * rR;
    rRightY[i] = ry[i] - ny * rR;
  }

  const startPoint: Point2D = { x: rx[0], y: ry[0] };
  const endPoint: Point2D = {
    x: rx[ribbonCount - 1],
    y: ry[ribbonCount - 1],
  };
  const startAngle = Math.atan2(rty[0], rtx[0]);
  const endAngle = Math.atan2(rty[ribbonCount - 1], rtx[ribbonCount - 1]);

  const compiled: CompiledKinematicStroke = {
    stroke,
    segments: compiledSegments,
    totalLength,
    effectiveLength,
    envelopeKind,
    timeToDist,
    timeToSpeed,
    ribbon: {
      count: ribbonCount,
      dist: rDist,
      x: rx,
      y: ry,
      tx: rtx,
      ty: rty,
      halfWidth: rHalfW,
      leftX: rLeftX,
      leftY: rLeftY,
      rightX: rRightX,
      rightY: rRightY,
    },
    startPoint,
    endPoint,
    startAngle,
    endAngle,
  };

  compiledKinematicStrokeCache.set(stroke, compiled);
  return compiled;
}

/**
 * O(1) lookup on the baked 65-entry kinematic LUT. Zero allocations.
 */
export function sampleKinematicStrokeAtTime(
  compiled: CompiledKinematicStroke,
  t: number,
): { distance: number; speed: number } {
  if (t <= 0) {
    return { distance: 0, speed: compiled.timeToSpeed[0] };
  }
  if (t >= 1) {
    return {
      distance: compiled.totalLength,
      speed: compiled.timeToSpeed[KINEMATIC_LUT_STEPS],
    };
  }
  const f = t * KINEMATIC_LUT_STEPS;
  const idx = f | 0;
  const frac = f - idx;
  const d0 = compiled.timeToDist[idx];
  const d1 = compiled.timeToDist[idx + 1];
  const s0 = compiled.timeToSpeed[idx];
  const s1 = compiled.timeToSpeed[idx + 1];
  return {
    distance: d0 + (d1 - d0) * frac,
    speed: s0 + (s1 - s0) * frac,
  };
}

/**
 * Samples a compiled stroke's exact centerline point and tangent angle at arc length `dist`.
 */
export function sampleCompiledStrokeAtDist(
  compiled: CompiledKinematicStroke,
  dist: number,
): { point: Point2D; tangentAngle: number } {
  if (compiled.segments.length === 0) {
    return { point: { x: 0, y: 0 }, tangentAngle: 0 };
  }
  const clampedDist = clamp(dist, 0, compiled.totalLength);
  if (clampedDist <= 1e-6) {
    return { point: compiled.startPoint, tangentAngle: compiled.startAngle };
  }
  if (clampedDist >= compiled.totalLength - 1e-6) {
    return { point: compiled.endPoint, tangentAngle: compiled.endAngle };
  }
  const segIdx = locateCompiledSegmentIndex(compiled.segments, clampedDist);
  const entry = compiled.segments[segIdx];
  const localDist = clamp(
    clampedDist - entry.startDist,
    0,
    entry.endDist - entry.startDist,
  );
  const sampled = sampleCubicAtLength(entry.seg, localDist, entry.lut);
  return {
    point: sampled.point,
    tangentAngle: Math.atan2(sampled.tangent.y, sampled.tangent.x),
  };
}

/**
 * Evaluates a natural 2.5D ergonomic ballistic lift arc between two stroke endpoints:
 * - Minimum-Jerk horizontal progress `s(q)` along a gently upward-bowed Quadratic Bezier
 * - Asymmetric C1 vertical hover elevation `z(q) = clamp(d/140, 0.25, 1) * 28.935185 * q^2 * (1 - q)^3 * maxLift` (peaks at `q = 0.40`)
 * - Anticipatory nib angle pre-shaping (`s(min(1, 1.1 * q))`)
 */
export function evaluateBallisticLift(
  fromPt: Point2D,
  toPt: Point2D,
  fromAngle: number,
  toAngle: number,
  q: number,
  maxLift = 1,
): BallisticLiftSample {
  const uq = clamp(q, 0, 1);
  const dx = toPt.x - fromPt.x;
  const dy = toPt.y - fromPt.y;
  const d = Math.hypot(dx, dy);

  // Minimum-Jerk horizontal progress along gently upward-bowed Quadratic Bezier
  const s = minJerkSmoothstep(uq);
  const mx = 0.5 * (fromPt.x + toPt.x);
  const my = 0.5 * (fromPt.y + toPt.y);
  const bowUp = Math.min(24, d * 0.12);
  const bowSide = clamp(dy * 0.04, -10, 10);
  const ctrlX = mx + bowSide;
  const ctrlY = my - bowUp;

  const ms = 1 - s;
  const x = ms * ms * fromPt.x + 2 * ms * s * ctrlX + s * s * toPt.x;
  const y = ms * ms * fromPt.y + 2 * ms * s * ctrlY + s * s * toPt.y;

  // Asymmetric C1 hover height peaking at q = 0.40
  const oneMinusQ = 1 - uq;
  const heightAmp = clamp(d / 140, 0.25, 1) * clamp(maxLift, 0, 1);
  const liftHeight = clamp(
    heightAmp * LIFT_PEAK_NORM * uq * uq * oneMinusQ * oneMinusQ * oneMinusQ,
    0,
    1,
  );

  // Anticipatory nib angle pre-shaping
  const angleProgress = minJerkSmoothstep(Math.min(1, 1.1 * uq));
  const tangentAngle = lerpAngle(fromAngle, toAngle, angleProgress);

  return {
    point: { x, y },
    tangentAngle,
    liftHeight,
  };
}

/**
 * Compiles a WeakMap-cached ink drawing schedule with:
 * - Effective curvature- and corner-weighted stroke budgets
 * - Fitts's-Law ballistic air-time weights `clamp(6 + 10 * log2(1 + d/12), 8, 52)`
 * - Inter-object breath pause (`+14` px-eq) whenever `clusterId` changes between strokes
 */
export function compileInkSchedule(
  strokes: TracedStroke[],
): CompiledInkSchedule {
  const cached = compiledInkScheduleCache.get(strokes);
  if (cached) {
    return cached;
  }

  const slots: CompiledInkSlot[] = new Array(strokes.length);
  let cursorWeight = 0;
  let prevEnd: Point2D | null = null;
  let prevEndAngle = 0;
  let prevClusterId: number | undefined;

  for (let i = 0; i < strokes.length; i++) {
    const stroke = strokes[i];
    const compiled = compileKinematicStroke(stroke);
    const drawWeight = Math.max(12, compiled.effectiveLength);

    let liftWeight = 0;
    let airDistance = 0;
    let isClusterTransition = false;

    if (prevEnd !== null) {
      airDistance = Math.hypot(
        compiled.startPoint.x - prevEnd.x,
        compiled.startPoint.y - prevEnd.y,
      );
      const fittsWeight = clamp(
        6 + 10 * Math.log2(1 + airDistance / 12),
        8,
        52,
      );
      if (
        prevClusterId !== undefined &&
        stroke.clusterId !== undefined &&
        prevClusterId !== stroke.clusterId
      ) {
        isClusterTransition = true;
      }
      liftWeight =
        fittsWeight + (isClusterTransition ? INTER_OBJECT_BREATH_WEIGHT : 0);
    }

    const startWeight = cursorWeight;
    const drawStartWeight = startWeight + liftWeight;
    const endWeight = drawStartWeight + drawWeight;

    slots[i] = {
      stroke,
      compiled,
      startWeight,
      drawStartWeight,
      endWeight,
      liftWeight,
      drawWeight,
      prevEnd,
      prevEndAngle,
      airDistance,
      isClusterTransition,
    };

    cursorWeight = endWeight;
    if (compiled.segments.length > 0) {
      prevEnd = compiled.endPoint;
      prevEndAngle = compiled.endAngle;
    }
    prevClusterId = stroke.clusterId;
  }

  const schedule: CompiledInkSchedule = {
    slots,
    totalWeight: Math.max(1, cursorWeight),
  };
  compiledInkScheduleCache.set(strokes, schedule);
  return schedule;
}

/**
 * Evaluates an ink schedule at normalized progress `[0..1]` in `O(log N)` time with zero allocations.
 */
export function evaluateInkScheduleAt(
  schedule: CompiledInkSchedule,
  progress: number,
): InkScheduleEvaluation {
  const { slots, totalWeight } = schedule;
  const n = slots.length;
  const p = clamp(progress, 0, 1);

  if (n === 0 || p <= 0) {
    const first = slots[0];
    return {
      phase: "idle",
      activeIndex: 0,
      completedCount: 0,
      localTime: 0,
      drawnDistance: 0,
      speed: 0,
      tip: first ? first.compiled.startPoint : { x: 0, y: 0 },
      tangentAngle: first ? first.compiled.startAngle : 0,
      liftHeight: 0,
      color: first?.stroke.color || "#18181b",
    };
  }

  if (p >= 1) {
    const last = slots[n - 1];
    return {
      phase: "complete",
      activeIndex: n,
      completedCount: n,
      localTime: 1,
      drawnDistance: last.compiled.totalLength,
      speed: 0,
      tip: last.compiled.endPoint,
      tangentAngle: last.compiled.endAngle,
      liftHeight: 0,
      color: last.stroke.color || "#18181b",
    };
  }

  const budget = p * totalWeight;

  // Binary search for the slot containing `budget`
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (slots[mid].endWeight <= budget) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  const slot = slots[lo];
  const color = slot.stroke.color || "#18181b";

  // Ballistic pen-lift arc before drawing this stroke
  if (
    slot.liftWeight > 1e-4 &&
    budget < slot.drawStartWeight &&
    slot.prevEnd !== null
  ) {
    const q = clamp((budget - slot.startWeight) / slot.liftWeight, 0, 1);
    const lift = evaluateBallisticLift(
      slot.prevEnd,
      slot.compiled.startPoint,
      slot.prevEndAngle,
      slot.compiled.startAngle,
      q,
      1,
    );
    return {
      phase: "lifting",
      activeIndex: lo,
      completedCount: lo,
      localTime: 0,
      drawnDistance: 0,
      speed: 0,
      tip: lift.point,
      tangentAngle: lift.tangentAngle,
      liftHeight: lift.liftHeight,
      color,
    };
  }

  // Active stroke drawing with kinematic LUT
  const localTime = clamp(
    (budget - slot.drawStartWeight) / Math.max(1e-4, slot.drawWeight),
    0,
    1,
  );
  const { distance, speed } = sampleKinematicStrokeAtTime(
    slot.compiled,
    localTime,
  );
  const sampled = sampleCompiledStrokeAtDist(slot.compiled, distance);

  return {
    phase: "drawing",
    activeIndex: lo,
    completedCount: lo,
    localTime,
    drawnDistance: distance,
    speed,
    tip: sampled.point,
    tangentAngle: sampled.tangentAngle,
    liftHeight: 0,
    color,
  };
}
