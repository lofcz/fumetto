import { getStroke, type StrokeOptions } from "perfect-freehand";
import type { InkBrushKind, InkStroke, Point2D } from "@/types/comic";

export const DEFAULT_INK_COLOR = "#18181b";
export const DEFAULT_INK_SIZE = 5;
export const DEFAULT_INK_OPACITY = 1;
export const DEFAULT_INK_BRUSH: InkBrushKind = "g-pen";

export interface InkBrushProfile {
  kind: InkBrushKind;
  sizeMultiplier: number;
  minSize: number;
  thinning: number;
  smoothing: number;
  streamline: number;
  startTaperFactor: number;
  maxStartTaper: number;
  endTaperFactor: number;
  maxEndTaper: number;
  cap: boolean;
  forceFlatPressure: boolean;
  opacityMultiplier: number;
  mixBlendMode: "normal" | "multiply";
  texturedCrayon: boolean;
}

export const INK_BRUSH_PROFILES: Readonly<Record<InkBrushKind, InkBrushProfile>> = {
  "g-pen": {
    kind: "g-pen",
    sizeMultiplier: 1,
    minSize: 1,
    thinning: 0.65,
    smoothing: 0.55,
    streamline: 0.48,
    startTaperFactor: 2.2,
    maxStartTaper: 22,
    endTaperFactor: 2.4,
    maxEndTaper: 24,
    cap: true,
    forceFlatPressure: false,
    opacityMultiplier: 1,
    mixBlendMode: "normal",
    texturedCrayon: false,
  },
  marker: {
    kind: "marker",
    sizeMultiplier: 1.15,
    minSize: 2,
    thinning: 0.15,
    smoothing: 0.62,
    streamline: 0.56,
    startTaperFactor: 0,
    maxStartTaper: 0,
    endTaperFactor: 0,
    maxEndTaper: 0,
    cap: true,
    forceFlatPressure: false,
    opacityMultiplier: 1,
    mixBlendMode: "normal",
    texturedCrayon: false,
  },
  highlighter: {
    kind: "highlighter",
    sizeMultiplier: 2.4,
    minSize: 8,
    thinning: 0.05,
    smoothing: 0.65,
    streamline: 0.64,
    startTaperFactor: 0,
    maxStartTaper: 0,
    endTaperFactor: 0,
    maxEndTaper: 0,
    cap: false,
    forceFlatPressure: true,
    opacityMultiplier: 0.35,
    mixBlendMode: "multiply",
    texturedCrayon: false,
  },
  crayon: {
    kind: "crayon",
    sizeMultiplier: 1.05,
    minSize: 1.5,
    thinning: 0.45,
    smoothing: 0.3,
    streamline: 0.28,
    startTaperFactor: 1.1,
    maxStartTaper: 10,
    endTaperFactor: 1.2,
    maxEndTaper: 12,
    cap: true,
    forceFlatPressure: false,
    opacityMultiplier: 0.86,
    mixBlendMode: "normal",
    texturedCrayon: true,
  },
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function deterministicUnitNoise(seed: number, index: number): number {
  let x = (seed ^ Math.imul(index + 1, 2654435761)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return (x / 4294967295) * 2 - 1;
}

export function normalizeInkBrush(brush?: string): InkBrushKind {
  if (
    brush === "g-pen" ||
    brush === "marker" ||
    brush === "highlighter" ||
    brush === "crayon"
  ) {
    return brush;
  }
  return DEFAULT_INK_BRUSH;
}

/**
 * Converts a `perfect-freehand` outline polygon into a smooth closed quadratic SVG path.
 */
export function getSvgPathFromStroke(stroke: number[][]): string {
  const valid = stroke.filter(
    (pt) =>
      Array.isArray(pt) &&
      pt.length >= 2 &&
      Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1]),
  );
  if (valid.length === 0) return "";
  if (valid.length === 1) {
    const [x, y] = valid[0];
    return `M ${x.toFixed(2)} ${y.toFixed(2)} Z`;
  }

  const parts: string[] = [];
  const [firstX, firstY] = valid[0];
  const [secondX, secondY] = valid[1];
  parts.push(
    `M ${firstX.toFixed(2)} ${firstY.toFixed(2)}`,
    `Q ${firstX.toFixed(2)} ${firstY.toFixed(2)} ${((firstX + secondX) / 2).toFixed(2)} ${((firstY + secondY) / 2).toFixed(2)}`,
  );

  for (let i = 1; i < valid.length; i++) {
    const [x0, y0] = valid[i];
    const [x1, y1] = valid[(i + 1) % valid.length];
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    parts.push(`Q ${x0.toFixed(2)} ${y0.toFixed(2)} ${mx.toFixed(2)} ${my.toFixed(2)}`);
  }

  parts.push("Z");
  return parts.join(" ");
}

function applyCrayonTooth(
  outline: Array<[number, number]>,
  safeSize: number,
  seed: number,
): Array<[number, number]> {
  if (outline.length < 4) return outline;
  const amp = clamp(safeSize * 0.14, 0.4, 1.8);
  const out: Array<[number, number]> = new Array(outline.length);
  for (let i = 0; i < outline.length; i++) {
    const [x, y] = outline[i];
    const nx = deterministicUnitNoise(seed, i * 2) * amp;
    const ny = deterministicUnitNoise(seed, i * 2 + 1) * amp;
    out[i] = [x + nx, y + ny];
  }
  return out;
}

/**
 * Builds a brush-aware variable-width organic ink polygon SVG path for an `InkStroke`.
 */
export function buildInkStrokeSvgPath(
  points: ReadonlyArray<[number, number, number?]>,
  size: number,
  options?: Partial<StrokeOptions>,
  brush?: InkBrushKind,
  seedKey?: string,
): string {
  if (points.length === 0) return "";

  const safeSize =
    Number.isFinite(size) && size > 0 ? size : DEFAULT_INK_SIZE;
  const profile = INK_BRUSH_PROFILES[normalizeInkBrush(brush)];

  const normalizedPoints: Array<[number, number, number]> = [];
  for (let i = 0; i < points.length; i++) {
    const [x, y, pressure] = points[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const safePressure =
      !profile.forceFlatPressure &&
      typeof pressure === "number" &&
      Number.isFinite(pressure) &&
      pressure > 0
        ? pressure
        : 0.5;
    normalizedPoints.push([x, y, safePressure]);
  }
  if (normalizedPoints.length === 0) return "";

  const hasVaryingPressure =
    !profile.forceFlatPressure &&
    normalizedPoints.some((p) => Math.abs(p[2] - 0.5) > 0.02);

  const effectiveSize = Math.max(
    profile.minSize,
    safeSize * profile.sizeMultiplier,
  );
  const startTaper =
    profile.startTaperFactor > 0
      ? Math.min(safeSize * profile.startTaperFactor, profile.maxStartTaper)
      : 0;
  const endTaper =
    profile.endTaperFactor > 0
      ? Math.min(safeSize * profile.endTaperFactor, profile.maxEndTaper)
      : 0;

  let outline = getStroke(normalizedPoints, {
    size: effectiveSize,
    thinning: profile.thinning,
    smoothing: profile.smoothing,
    streamline: profile.streamline,
    easing: (t) => t,
    start: { taper: startTaper, cap: profile.cap },
    end: { taper: endTaper, cap: profile.cap },
    simulatePressure: profile.forceFlatPressure ? false : !hasVaryingPressure,
    last: true,
    ...options,
  });

  if (profile.texturedCrayon) {
    const seed = seedKey
      ? hashString(seedKey)
      : hashString(
          `${normalizedPoints[0][0].toFixed(1)},${normalizedPoints[0][1].toFixed(1)},${normalizedPoints.length}`,
        );
    outline = applyCrayonTooth(outline, safeSize, seed);
  }

  return getSvgPathFromStroke(outline);
}

export interface RenderedInkStrokeSpec {
  d: string;
  brush: InkBrushKind;
  fill: string;
  fillOpacity: number;
  mixBlendMode: "normal" | "multiply";
  crayonEdge?: {
    stroke: string;
    strokeWidth: number;
    strokeOpacity: number;
    dashArray: [number, number];
  };
}

export function buildInkStrokeRenderSpec(
  stroke: Pick<InkStroke, "points" | "color" | "size" | "opacity" | "brush"> & {
    id?: string;
  },
  opts?: { coloringMode?: boolean; last?: boolean },
): RenderedInkStrokeSpec | null {
  const brush = normalizeInkBrush(stroke.brush);
  const profile = INK_BRUSH_PROFILES[brush];
  const safeSize =
    Number.isFinite(stroke.size) && stroke.size > 0
      ? stroke.size
      : DEFAULT_INK_SIZE;

  const d = buildInkStrokeSvgPath(
    stroke.points,
    safeSize,
    opts?.last === false ? { last: false } : undefined,
    brush,
    stroke.id,
  );
  if (!d) return null;

  const baseOpacity = clamp(stroke.opacity ?? DEFAULT_INK_OPACITY, 0, 1);
  const fillOpacity = clamp(
    baseOpacity * profile.opacityMultiplier,
    0.04,
    1,
  );
  const fill = opts?.coloringMode
    ? "#000000"
    : stroke.color || DEFAULT_INK_COLOR;

  const crayonEdge = profile.texturedCrayon
    ? {
        stroke: fill,
        strokeWidth: Math.round(clamp(safeSize * 0.22, 0.75, 2.8) * 100) / 100,
        strokeOpacity: clamp(fillOpacity * 0.75, 0.08, 0.9),
        dashArray: [
          Math.round(clamp(safeSize * 0.42, 1.2, 5.5) * 100) / 100,
          Math.round(clamp(safeSize * 0.56, 1.5, 6.8) * 100) / 100,
        ] as [number, number],
      }
    : undefined;

  return {
    d,
    brush,
    fill,
    fillOpacity,
    mixBlendMode: opts?.coloringMode ? "normal" : profile.mixBlendMode,
    ...(crayonEdge ? { crayonEdge } : {}),
  };
}

/**
 * Renders an `InkStroke` to Canvas2D with 1:1 visual parity across all 4 brush styles.
 */
export function drawInkStrokeOnCanvas(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  coloringMode = false,
): void {
  const spec = buildInkStrokeRenderSpec(stroke, { coloringMode });
  if (!spec) return;

  const path2d = new Path2D(spec.d);
  ctx.save();
  if (spec.mixBlendMode === "multiply") {
    ctx.globalCompositeOperation = "multiply";
  }
  ctx.globalAlpha = spec.fillOpacity;
  ctx.fillStyle = spec.fill;
  ctx.fill(path2d);

  if (spec.crayonEdge) {
    ctx.globalAlpha = spec.crayonEdge.strokeOpacity;
    ctx.strokeStyle = spec.crayonEdge.stroke;
    ctx.lineWidth = spec.crayonEdge.strokeWidth;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash(spec.crayonEdge.dashArray);
    ctx.stroke(path2d);
    ctx.setLineDash([]);
  }
  ctx.restore();
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Builds standalone SVG markup for an `InkStroke` matching Canvas2D & `InkLayer` 1:1.
 */
export function buildInkStrokeSvgMarkup(
  stroke: InkStroke,
  coloringMode = false,
): string {
  const spec = buildInkStrokeRenderSpec(stroke, { coloringMode });
  if (!spec) return "";

  const blendStyle =
    spec.mixBlendMode === "multiply"
      ? ` style="mix-blend-mode:multiply"`
      : "";
  const crayonAttrs = spec.crayonEdge
    ? ` stroke="${escapeXmlAttr(spec.crayonEdge.stroke)}" stroke-width="${spec.crayonEdge.strokeWidth}" stroke-opacity="${Math.round(spec.crayonEdge.strokeOpacity * 1000) / 1000}" stroke-dasharray="${spec.crayonEdge.dashArray[0]} ${spec.crayonEdge.dashArray[1]}" stroke-linecap="round" stroke-linejoin="round"`
    : "";

  return `<path data-ink-id="${escapeXmlAttr(stroke.id)}" data-ink-brush="${spec.brush}" d="${spec.d}" fill="${escapeXmlAttr(spec.fill)}" fill-opacity="${Math.round(spec.fillOpacity * 1000) / 1000}"${crayonAttrs}${blendStyle} />`;
}

function distanceToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq <= 1e-6) {
    return apx * apx + apy * apy;
  }
  const t = clamp((apx * abx + apy * aby) / abLenSq, 0, 1);
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

/**
 * Hit-tests whether a page-space point touches an `InkStroke` for the stroke eraser tool.
 */
export function hitTestInkStroke(
  point: Point2D,
  stroke: InkStroke,
  eraserRadius = 10,
): boolean {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return false;

  const profile = INK_BRUSH_PROFILES[normalizeInkBrush(stroke.brush)];
  const safeSize =
    Number.isFinite(stroke.size) && stroke.size > 0
      ? stroke.size
      : DEFAULT_INK_SIZE;
  const effectiveHalfWidth =
    Math.max(profile.minSize, safeSize * profile.sizeMultiplier) * 0.55;
  const threshold = Math.max(8, eraserRadius + effectiveHalfWidth);
  const thresholdSq = threshold * threshold;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  if (
    point.x < minX - threshold ||
    point.x > maxX + threshold ||
    point.y < minY - threshold ||
    point.y > maxY + threshold
  ) {
    return false;
  }

  if (pts.length === 1) {
    const dx = point.x - pts[0][0];
    const dy = point.y - pts[0][1];
    return dx * dx + dy * dy <= thresholdSq;
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    if (distanceToSegmentSq(point.x, point.y, ax, ay, bx, by) <= thresholdSq) {
      return true;
    }
  }
  return false;
}
