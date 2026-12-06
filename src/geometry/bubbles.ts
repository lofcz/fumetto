import polybool, { type Polygon, type Vec2, type Vec6 } from "@velipso/polybool";
import { nanoid } from "nanoid";
import rough from "roughjs";
import type {
  BubbleVariant,
  ComicBubble,
  ComicThemeId,
  Point2D,
  Rect2D,
} from "../types/comic";
import {
  buildSpeechTailPolygon,
  computeTailGeometry,
  getDefaultTailForBubble,
  MIN_BUBBLE_GEOMETRY_DIM,
  type BubbleTailGeometry,
  type ThoughtDot,
} from "./tails";
import { textHasPartialFimBlanks } from "../utils/bubbleMathFim";

export interface BubbleVisualDefaults {
  fill: string;
  stroke: string;
  strokeWidth: number;
  textColor: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  textAlign: NonNullable<ComicBubble["textAlign"]>;
  strokeDasharray?: string;
  hasTailByDefault: boolean;
  defaultWidth: number;
  defaultHeight: number;
}

export interface BubbleSvgGeometry {
  /** Primary bubble body SVG path (page coordinates). */
  bodyPath: string;
  /** Seamless union/combined path of body + tail when tail is curved/straight; equals bodyPath otherwise. */
  combinedPath: string;
  /** Tail geometry if enabled and variant supports tails. */
  tail: BubbleTailGeometry | null;
  /** Convenience mirror of tail?.thoughtDots ?? []. */
  thoughtDots: ThoughtDot[];
  /** Safe inner text bounding box in page coordinates. */
  textBox: Rect2D;
  /** Resolved paint attributes ready for SVG rendering. */
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeDasharray?: string;
  textColor: string;
  /** Optional roughjs sketch stroke/fill SVG paths when bubble.rough is true. */
  roughPaths?: {
    fillPath?: string;
    strokePath: string;
  };
  /** Optional secondary accent stroke paths (double-border inset, sticky-note fold, ribbon ticks, focus rays). */
  accentPaths?: string[];
  /** Optional blank-fill ruled guide lines (y coordinates in page space) for worksheet mode. */
  guideLinesY?: number[];
}

export interface BuildBubbleSvgOptions {
  themeId?: ComicThemeId;
  worksheetBlankBubbles?: boolean;
  roughOverride?: boolean;
}

interface ThemeBubblePalette {
  bubbleFill: string;
  bubbleStroke: string;
  bubbleStrokeWidth: number;
  bubbleTextColor: string;
  whisperTextColor: string;
  captionFill: string;
  captionTextColor: string;
  narrationFill: string;
  stickyFill: string;
  sfxColor: string;
  blankFillBg: string;
  dialogueFont: string;
  captionFont: string;
  sfxFont: string;
  defaultFontSize: number;
}

const THEME_PALETTES: Readonly<Record<ComicThemeId, ThemeBubblePalette>> = {
  "classroom-clean": {
    bubbleFill: "#ffffff",
    bubbleStroke: "#18181b",
    bubbleStrokeWidth: 2.2,
    bubbleTextColor: "#18181b",
    whisperTextColor: "#52525b",
    captionFill: "#fef9c3",
    captionTextColor: "#18181b",
    narrationFill: "#f4f4f5",
    stickyFill: "#fef08a",
    sfxColor: "#dc2626",
    blankFillBg: "#ffffff",
    dialogueFont: "Comic Relief",
    captionFont: "Nunito Variable",
    sfxFont: "Bangers",
    defaultFontSize: 15,
  },
  "franco-belgian": {
    bubbleFill: "#fffdf7",
    bubbleStroke: "#18181b",
    bubbleStrokeWidth: 2.4,
    bubbleTextColor: "#18181b",
    whisperTextColor: "#52525b",
    captionFill: "#fde68a",
    captionTextColor: "#18181b",
    narrationFill: "#fef3c7",
    stickyFill: "#fde68a",
    sfxColor: "#b91c1c",
    blankFillBg: "#fffdf7",
    dialogueFont: "Balsamiq Sans",
    captionFont: "Nunito Variable",
    sfxFont: "Bangers",
    defaultFontSize: 15,
  },
  "warm-notebook": {
    bubbleFill: "#fffbeb",
    bubbleStroke: "#292524",
    bubbleStrokeWidth: 2.2,
    bubbleTextColor: "#292524",
    whisperTextColor: "#57534e",
    captionFill: "#fef3c7",
    captionTextColor: "#292524",
    narrationFill: "#f5f5f4",
    stickyFill: "#fef08a",
    sfxColor: "#c2410c",
    blankFillBg: "#ffffff",
    dialogueFont: "Shantell Sans Variable",
    captionFont: "Nunito Variable",
    sfxFont: "Bangers",
    defaultFontSize: 15,
  },
  "dyslexia-contrast": {
    bubbleFill: "#fefce8",
    bubbleStroke: "#09090b",
    bubbleStrokeWidth: 2.8,
    bubbleTextColor: "#09090b",
    whisperTextColor: "#18181b",
    captionFill: "#fde047",
    captionTextColor: "#09090b",
    narrationFill: "#fef9c3",
    stickyFill: "#fde047",
    sfxColor: "#1d4ed8",
    blankFillBg: "#fefce8",
    dialogueFont: "Nunito Variable",
    captionFont: "Nunito Variable",
    sfxFont: "Bangers",
    defaultFontSize: 16,
  },
  "coloring-book": {
    bubbleFill: "#ffffff",
    bubbleStroke: "#000000",
    bubbleStrokeWidth: 2.5,
    bubbleTextColor: "#000000",
    whisperTextColor: "#27272a",
    captionFill: "#ffffff",
    captionTextColor: "#000000",
    narrationFill: "#ffffff",
    stickyFill: "#ffffff",
    sfxColor: "#000000",
    blankFillBg: "#ffffff",
    dialogueFont: "Comic Relief",
    captionFont: "Nunito Variable",
    sfxFont: "Bangers",
    defaultFontSize: 15,
  },
  chalkboard: {
    bubbleFill: "#27272a",
    bubbleStroke: "#f4f4f5",
    bubbleStrokeWidth: 2.2,
    bubbleTextColor: "#fafafa",
    whisperTextColor: "#d4d4d8",
    captionFill: "#3f3f46",
    captionTextColor: "#fafafa",
    narrationFill: "#3f3f46",
    stickyFill: "#3f3f46",
    sfxColor: "#facc15",
    blankFillBg: "#27272a",
    dialogueFont: "Patrick Hand",
    captionFont: "Nunito Variable",
    sfxFont: "Bangers",
    defaultFontSize: 16,
  },
};

const roughApi =
  (rough as unknown as { default?: typeof rough }).default ?? rough;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function roundCoord(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Deterministic 31-bit integer seed from string (FNV-1a). */
function hashStringToSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 2147483647 || 1;
}

/** Deterministic PRNG (Mulberry32) in [0, 1). */
function createSeededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pointsToSvgPath(points: readonly Point2D[]): string {
  if (points.length === 0) return "";
  const parts: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const cmd = i === 0 ? "M" : "L";
    parts.push(`${cmd} ${roundCoord(p.x)} ${roundCoord(p.y)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

function dedupePolygonRing(points: readonly Point2D[]): Vec2[] {
  const ring: Vec2[] = [];
  const epsSq = 1e-4;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const prev = ring[ring.length - 1];
    if (prev) {
      const dx = p.x - prev[0];
      const dy = p.y - prev[1];
      if (dx * dx + dy * dy < epsSq) continue;
    }
    ring.push([p.x, p.y]);
  }
  if (ring.length > 1) {
    const first = ring[0];
    const last = ring[ring.length - 1];
    const dx = first[0] - last[0];
    const dy = first[1] - last[1];
    if (dx * dx + dy * dy < epsSq) {
      ring.pop();
    }
  }
  return ring;
}

function segmentEndpoint(seg: Vec2 | Vec6): Vec2 {
  return seg.length === 2 ? seg : [seg[4], seg[5]];
}

function regionUnsignedArea(region: Array<Vec2 | Vec6>): number {
  let area2 = 0;
  for (let i = 0; i < region.length; i++) {
    const [x1, y1] = segmentEndpoint(region[i]);
    const [x2, y2] = segmentEndpoint(region[(i + 1) % region.length]);
    area2 += x1 * y2 - x2 * y1;
  }
  return Math.abs(area2) * 0.5;
}

function pointInRegion(pt: Point2D, region: Array<Vec2 | Vec6>): boolean {
  let inside = false;
  for (let i = 0, j = region.length - 1; i < region.length; j = i++) {
    const [xi, yi] = segmentEndpoint(region[i]);
    const [xj, yj] = segmentEndpoint(region[j]);
    const intersects =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function cleanRoundedLinearRegion(region: Vec2[]): Vec2[] {
  let pts: Vec2[] = [];
  for (const [x, y] of region) {
    const rx = roundCoord(x);
    const ry = roundCoord(y);
    const prev = pts[pts.length - 1];
    if (prev && prev[0] === rx && prev[1] === ry) continue;
    pts.push([rx, ry]);
  }
  while (
    pts.length > 1 &&
    pts[0][0] === pts[pts.length - 1][0] &&
    pts[0][1] === pts[pts.length - 1][1]
  ) {
    pts.pop();
  }

  // Strip degenerate 180-degree backtracking hairpin spikes introduced by coordinate rounding.
  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    const next: Vec2[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const after = pts[(i + 1) % n];
      const v1x = curr[0] - prev[0];
      const v1y = curr[1] - prev[1];
      const v2x = after[0] - curr[0];
      const v2y = after[1] - curr[1];
      const len1 = Math.hypot(v1x, v1y);
      const len2 = Math.hypot(v2x, v2y);
      if (len1 < 1e-4 || len2 < 1e-4) {
        changed = true;
        continue;
      }
      const cross = Math.abs(v1x * v2y - v1y * v2x);
      const dot = v1x * v2x + v1y * v2y;
      // Collinear backtracking spike (angle ~180 deg)
      if (dot < 0 && cross <= 0.02 * len1 * len2) {
        changed = true;
        continue;
      }
      next.push(curr);
    }
    pts = next;
  }

  return pts;
}

function polyboolRegionsToSvgPath(regions: Array<Array<Vec2 | Vec6>>): string {
  const subpaths: string[] = [];
  for (const region of regions) {
    if (region.length < 3) continue;
    const isAllLinear = region.every((seg) => seg.length === 2);
    if (isAllLinear) {
      const cleaned = cleanRoundedLinearRegion(region as Vec2[]);
      if (cleaned.length < 3) continue;
      const parts: string[] = [];
      for (let i = 0; i < cleaned.length; i++) {
        const [x, y] = cleaned[i];
        parts.push(`${i === 0 ? "M" : "L"} ${x} ${y}`);
      }
      parts.push("Z");
      subpaths.push(parts.join(" "));
      continue;
    }

    const parts: string[] = [];
    for (let i = 0; i < region.length; i++) {
      const seg = region[i];
      if (seg.length === 2) {
        const [x, y] = seg;
        parts.push(`${i === 0 ? "M" : "L"} ${roundCoord(x)} ${roundCoord(y)}`);
      } else {
        const [cp1x, cp1y, cp2x, cp2y, x, y] = seg;
        if (i === 0) {
          parts.push(`M ${roundCoord(x)} ${roundCoord(y)}`);
        } else {
          parts.push(
            `C ${roundCoord(cp1x)} ${roundCoord(cp1y)} ${roundCoord(cp2x)} ${roundCoord(cp2y)} ${roundCoord(x)} ${roundCoord(y)}`,
          );
        }
      }
    }
    parts.push("Z");
    subpaths.push(parts.join(" "));
  }
  return subpaths.join(" ");
}

function selectPrimaryOuterRegion(
  regions: Array<Array<Vec2 | Vec6>>,
  bubbleCenter?: Point2D,
): Array<Vec2 | Vec6> {
  if (regions.length === 1) return regions[0];

  const scored = regions.map((region) => ({
    region,
    area: regionUnsignedArea(region),
    containsCenter: bubbleCenter ? pointInRegion(bubbleCenter, region) : false,
  }));

  const containingCenter = scored.filter((entry) => entry.containsCenter);
  const pool = containingCenter.length > 0 ? containingCenter : scored;
  pool.sort((a, b) => b.area - a.area);
  return pool[0].region;
}

function unionBodyAndTailPolygons(
  bodyPoints: readonly Point2D[],
  tailPoints: readonly Point2D[],
  bubbleCenter?: Point2D,
): string | null {
  const bodyRing = dedupePolygonRing(bodyPoints);
  const tailRing = dedupePolygonRing(tailPoints);
  if (bodyRing.length < 3 || tailRing.length < 3) {
    return null;
  }

  try {
    const polyA: Polygon = { regions: [bodyRing], inverted: false };
    const polyB: Polygon = { regions: [tailRing], inverted: false };
    const merged = polybool.union(polyA, polyB);
    if (!merged || merged.regions.length === 0) {
      return null;
    }
    const validRegions = merged.regions.filter((r) => r.length >= 3);
    if (validRegions.length === 0) {
      return null;
    }
    const primaryRegion = selectPrimaryOuterRegion(validRegions, bubbleCenter);
    const path = polyboolRegionsToSvgPath([primaryRegion]);
    return path.length > 0 ? path : null;
  } catch {
    return null;
  }
}

/** Smooth Western comic oval (superellipse exponent ~2.25). */
function buildSpeechOvalPolygon(
  x: number,
  y: number,
  width: number,
  height: number,
  segments = 64,
): Point2D[] {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const rx = width / 2;
  const ry = height / 2;
  const exp = 2 / 2.25;
  const pts: Point2D[] = [];

  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const px = cx + Math.sign(cosT) * Math.pow(Math.abs(cosT), exp) * rx;
    const py = cy + Math.sign(sinT) * Math.pow(Math.abs(sinT), exp) * ry;
    pts.push({ x: px, y: py });
  }
  return pts;
}

/** Fluffy scalloped cloud polygon for thought bubbles, staying strictly within bounds. */
function buildThoughtCloudPolygon(
  x: number,
  y: number,
  width: number,
  height: number,
  seed: number,
): Point2D[] {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const rx = width / 2;
  const ry = height / 2;
  const rand = createSeededRandom(seed);

  const perimeter =
    Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  let lobes = Math.round(clamp(perimeter / 34, 10, 20));
  if (lobes % 2 !== 0) lobes += 1;

  const baseRx = rx * 0.84;
  const baseRy = ry * 0.84;
  const maxBumpX = rx - baseRx;
  const maxBumpY = ry - baseRy;

  const knots: Point2D[] = [];
  for (let i = 0; i < lobes; i++) {
    const jitter = (rand() - 0.5) * (0.14 / lobes) * Math.PI * 2;
    const theta = (i / lobes) * Math.PI * 2 + jitter;
    knots.push({
      x: cx + Math.cos(theta) * baseRx,
      y: cy + Math.sin(theta) * baseRy,
    });
  }

  const pts: Point2D[] = [];
  const samplesPerLobe = 6;

  for (let i = 0; i < lobes; i++) {
    const a = knots[i];
    const b = knots[(i + 1) % lobes];
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    const outX = midX - cx;
    const outY = midY - cy;
    const outLen = Math.hypot(outX, outY) || 1;
    const nx = outX / outLen;
    const ny = outY / outLen;

    const bumpScale = 0.82 + rand() * 0.16;
    const bumpDist = Math.hypot(nx * maxBumpX, ny * maxBumpY) * bumpScale;

    for (let s = 0; s < samplesPerLobe; s++) {
      const t = s / samplesPerLobe;
      const arch = Math.sin(t * Math.PI);
      const px = a.x + (b.x - a.x) * t + nx * bumpDist * arch;
      const py = a.y + (b.y - a.y) * t + ny * bumpDist * arch;
      pts.push({
        x: clamp(px, x, x + width),
        y: clamp(py, y, y + height),
      });
    }
  }

  return pts;
}

/** Starburst polygon for shout and sfx variants. */
function buildStarburstPolygon(
  x: number,
  y: number,
  width: number,
  height: number,
  seed: number,
  valleyRatio = 0.76,
): Point2D[] {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const rx = width / 2;
  const ry = height / 2;
  const rand = createSeededRandom(seed);

  const perimeter =
    Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  const spikes = Math.round(clamp(perimeter / 30, 12, 22));
  const totalVertices = spikes * 2;
  const pts: Point2D[] = [];

  for (let i = 0; i < totalVertices; i++) {
    const isPeak = i % 2 === 0;
    const angleJitter = (rand() - 0.5) * (0.28 / totalVertices) * Math.PI * 2;
    const theta = (i / totalVertices) * Math.PI * 2 + angleJitter;
    const rScale = isPeak
      ? 0.92 + rand() * 0.08
      : valleyRatio - 0.04 + rand() * 0.08;
    pts.push({
      x: cx + Math.cos(theta) * rx * rScale,
      y: cy + Math.sin(theta) * ry * rScale,
    });
  }

  return pts;
}

/** Rounded rectangle polygon for caption & blank-fill variants. */
function buildRoundedRectPolygon(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  cornerSegments = 4,
): Point2D[] {
  const r = clamp(radius, 0, Math.min(width, height) / 2);
  if (r < 0.5) {
    return [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    ];
  }

  const corners: Array<{ cx: number; cy: number; start: number; end: number }> = [
    { cx: x + width - r, cy: y + r, start: -Math.PI / 2, end: 0 },
    { cx: x + width - r, cy: y + height - r, start: 0, end: Math.PI / 2 },
    { cx: x + r, cy: y + height - r, start: Math.PI / 2, end: Math.PI },
    { cx: x + r, cy: y + r, start: Math.PI, end: (Math.PI * 3) / 2 },
  ];

  const pts: Point2D[] = [];
  for (const c of corners) {
    for (let i = 0; i <= cornerSegments; i++) {
      const a = c.start + ((c.end - c.start) * i) / cornerSegments;
      pts.push({
        x: c.cx + Math.cos(a) * r,
        y: c.cy + Math.sin(a) * r,
      });
    }
  }
  return pts;
}

/** Chamfered editorial narration box polygon. */
function buildChamferedRectPolygon(
  x: number,
  y: number,
  width: number,
  height: number,
): Point2D[] {
  const c = clamp(Math.min(width, height) * 0.16, 4, 12);
  return [
    { x: x + c, y },
    { x: x + width - c, y },
    { x: x + width, y: y + c },
    { x: x + width, y: y + height - c },
    { x: x + width - c, y: y + height },
    { x: x + c, y: y + height },
    { x, y: y + height - c },
    { x, y: y + c },
  ];
}

/** Jagged electric / radio / phone / robot voice balloon polygon. */
function buildRadioBalloonPolygon(
  x: number,
  y: number,
  width: number,
  height: number,
  seed: number,
): Point2D[] {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const rx = width / 2;
  const ry = height / 2;
  const rand = createSeededRandom(seed);
  const perimeter =
    Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  const teeth = Math.round(clamp(perimeter / 26, 14, 26));
  const totalVertices = teeth * 2;
  const step = (Math.PI * 2) / totalVertices;
  const exp = 2 / 3.4;
  const pts: Point2D[] = [];

  for (let i = 0; i < totalVertices; i++) {
    const isPeak = i % 2 === 0;
    const jitter = (rand() - 0.5) * step * 0.24;
    const theta = i * step + jitter;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const baseX = Math.sign(cosT) * Math.pow(Math.abs(cosT), exp);
    const baseY = Math.sign(sinT) * Math.pow(Math.abs(sinT), exp);
    const rScale = isPeak ? 0.96 + rand() * 0.04 : 0.84 + rand() * 0.04;
    pts.push({
      x: clamp(cx + baseX * rx * rScale, x, x + width),
      y: clamp(cy + baseY * ry * rScale, y, y + height),
    });
  }
  return pts;
}

/** Wobbly / shaky / nervous wavy-edge speech balloon polygon. */
function buildWavyBalloonPolygon(
  x: number,
  y: number,
  width: number,
  height: number,
  seed: number,
): Point2D[] {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const rx = width / 2;
  const ry = height / 2;
  const rand = createSeededRandom(seed);
  const perimeter =
    Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  let waves = Math.round(clamp(perimeter / 34, 10, 18));
  if (waves % 2 !== 0) waves += 1;
  const phase = rand() * Math.PI * 2;
  const segments = waves * 6;
  const exp = 2 / 2.25;
  const pts: Point2D[] = [];

  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const baseX = Math.sign(cosT) * Math.pow(Math.abs(cosT), exp);
    const baseY = Math.sign(sinT) * Math.pow(Math.abs(sinT), exp);
    const wave =
      Math.sin(theta * waves + phase) * 0.065 +
      Math.sin(theta * (waves / 2) - phase) * 0.022;
    const rScale = 0.91 + wave;
    pts.push({
      x: clamp(cx + baseX * rx * rScale, x, x + width),
      y: clamp(cy + baseY * ry * rScale, y, y + height),
    });
  }
  return pts;
}

/** Dramatic dense radial flash/eureka burst polygon with alternating major/minor spikes. */
function buildFlashBurstPolygon(
  x: number,
  y: number,
  width: number,
  height: number,
  seed: number,
): Point2D[] {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const rx = width / 2;
  const ry = height / 2;
  const rand = createSeededRandom(seed);
  const perimeter =
    Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  let spikes = Math.round(clamp(perimeter / 20, 20, 34));
  if (spikes % 2 !== 0) spikes += 1;
  const totalVertices = spikes * 2;
  const step = (Math.PI * 2) / totalVertices;
  const pts: Point2D[] = [];

  for (let i = 0; i < totalVertices; i++) {
    const isPeak = i % 2 === 0;
    const spikeIdx = Math.floor(i / 2);
    const isMajor = spikeIdx % 2 === 0;
    const jitter = (rand() - 0.5) * step * 0.22;
    const theta = i * step + jitter;
    const rScale = isPeak
      ? isMajor
        ? 0.95 + rand() * 0.05
        : 0.84 + rand() * 0.06
      : 0.68 + rand() * 0.06;
    pts.push({
      x: clamp(cx + Math.cos(theta) * rx * rScale, x, x + width),
      y: clamp(cy + Math.sin(theta) * ry * rScale, y, y + height),
    });
  }
  return pts;
}

/** Crisp inner inset oval path for double-border emphasis balloons. */
function buildDoubleBorderAccentPaths(
  x: number,
  y: number,
  width: number,
  height: number,
): string[] {
  const inset = clamp(Math.min(width, height) * 0.075, 4, 8);
  const innerW = width - inset * 2;
  const innerH = height - inset * 2;
  if (innerW <= 10 || innerH <= 10) return [];
  const innerPoly = buildSpeechOvalPolygon(
    x + inset,
    y + inset,
    innerW,
    innerH,
    56,
  );
  return [pointsToSvgPath(innerPoly)];
}

/** Classic swallowtail comic banner / ribbon scroll polygon. */
function buildRibbonBannerPolygon(
  x: number,
  y: number,
  width: number,
  height: number,
): Point2D[] {
  const notchDepth = clamp(Math.min(width * 0.11, height * 0.45), 6, 20);
  const midY = y + height / 2;
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width - notchDepth, y: midY },
    { x: x + width, y: y + height },
    { x, y: y + height },
    { x: x + notchDepth, y: midY },
  ];
}

/** Subtle vertical scroll-fold crease accents near ribbon banner wings. */
function buildRibbonAccentPaths(
  x: number,
  y: number,
  width: number,
  height: number,
): string[] {
  const notchDepth = clamp(Math.min(width * 0.11, height * 0.45), 6, 20);
  const foldOffset = clamp(notchDepth + 6, 10, width * 0.2);
  if (width - foldOffset * 2 < 24 || height < 18) return [];
  const leftX = roundCoord(x + foldOffset);
  const rightX = roundCoord(x + width - foldOffset);
  const padY = Math.min(4, height * 0.1);
  const topY = roundCoord(y + padY);
  const bottomY = roundCoord(y + height - padY);
  return [
    `M ${leftX} ${topY} L ${leftX} ${bottomY}`,
    `M ${rightX} ${topY} L ${rightX} ${bottomY}`,
  ];
}

/** Folded-corner classroom sticky note polygon. */
function buildStickyNotePolygon(
  x: number,
  y: number,
  width: number,
  height: number,
): Point2D[] {
  const fold = clamp(Math.min(width, height) * 0.2, 8, 22);
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height - fold },
    { x: x + width - fold, y: y + height },
    { x, y: y + height },
  ];
}

/** Bottom-right dog-ear fold crease path for sticky note boxes. */
function buildStickyNoteAccentPaths(
  x: number,
  y: number,
  width: number,
  height: number,
): string[] {
  const fold = clamp(Math.min(width, height) * 0.2, 8, 22);
  const fx = roundCoord(x + width - fold);
  const fy = roundCoord(y + height - fold);
  const rx = roundCoord(x + width);
  const by = roundCoord(y + height);
  return [`M ${fx} ${by} L ${fx} ${fy} L ${rx} ${fy}`];
}

/** Inner oval frame for soft radial emphasis / focus-lines balloons. */
function buildFocusLinesBodyPolygon(
  x: number,
  y: number,
  width: number,
  height: number,
): Point2D[] {
  const insetX = width * 0.1;
  const insetY = height * 0.1;
  return buildSpeechOvalPolygon(
    x + insetX,
    y + insetY,
    Math.max(8, width - insetX * 2),
    Math.max(8, height - insetY * 2),
    56,
  );
}

/** Crisp radiating inward emphasis lines surrounding a focus-lines bubble. */
function buildFocusLinesAccentPaths(
  x: number,
  y: number,
  width: number,
  height: number,
  seed: number,
): string[] {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const rx = width / 2;
  const ry = height / 2;
  const rand = createSeededRandom(seed);
  const perimeter =
    Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  const rayCount = Math.round(clamp(perimeter / 24, 18, 32));
  const exp = 2 / 2.25;
  const paths: string[] = [];

  for (let i = 0; i < rayCount; i++) {
    const theta =
      (i / rayCount) * Math.PI * 2 +
      (rand() - 0.5) * ((Math.PI * 2) / rayCount) * 0.28;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const dirX = Math.sign(cosT) * Math.pow(Math.abs(cosT), exp);
    const dirY = Math.sign(sinT) * Math.pow(Math.abs(sinT), exp);
    const outerScale = 0.96 + rand() * 0.04;
    const innerScale = 0.8 + rand() * 0.05;
    const x1 = roundCoord(clamp(cx + dirX * rx * outerScale, x, x + width));
    const y1 = roundCoord(clamp(cy + dirY * ry * outerScale, y, y + height));
    const x2 = roundCoord(cx + dirX * rx * innerScale);
    const y2 = roundCoord(cy + dirY * ry * innerScale);
    paths.push(`M ${x1} ${y1} L ${x2} ${y2}`);
  }
  return paths;
}

function variantSupportsTail(variant: BubbleVariant): boolean {
  return (
    variant === "speech" ||
    variant === "thought" ||
    variant === "shout" ||
    variant === "whisper" ||
    variant === "round-rect" ||
    variant === "radio" ||
    variant === "wavy" ||
    variant === "burst" ||
    variant === "double-border"
  );
}

function computeTextBox(
  x: number,
  y: number,
  width: number,
  height: number,
  variant: BubbleVariant,
): Rect2D {
  let ratioX: number;
  let ratioY: number;

  switch (variant) {
    case "speech":
    case "whisper":
      ratioX = 0.14;
      ratioY = 0.16;
      break;
    case "thought":
      ratioX = 0.2;
      ratioY = 0.22;
      break;
    case "shout":
      ratioX = 0.23;
      ratioY = 0.24;
      break;
    case "caption":
      ratioX = 0.07;
      ratioY = 0.12;
      break;
    case "narration":
      ratioX = 0.1;
      ratioY = 0.14;
      break;
    case "sfx":
      ratioX = 0.06;
      ratioY = 0.08;
      break;
    case "blank-fill":
      ratioX = 0.08;
      ratioY = 0.13;
      break;
    case "round-rect":
      ratioX = 0.1;
      ratioY = 0.14;
      break;
    case "radio":
      ratioX = 0.17;
      ratioY = 0.2;
      break;
    case "wavy":
      ratioX = 0.17;
      ratioY = 0.19;
      break;
    case "burst":
      ratioX = 0.25;
      ratioY = 0.26;
      break;
    case "double-border":
      ratioX = 0.18;
      ratioY = 0.2;
      break;
    case "ribbon":
      ratioX = 0.15;
      ratioY = 0.16;
      break;
    case "sticky-note":
      ratioX = 0.09;
      ratioY = 0.13;
      break;
    case "focus-lines":
      ratioX = 0.21;
      ratioY = 0.23;
      break;
  }

  const insetX = clamp(width * ratioX, Math.min(2, width * 0.1), width * 0.42);
  const insetY = clamp(height * ratioY, Math.min(2, height * 0.1), height * 0.42);

  return {
    x: roundCoord(x + insetX),
    y: roundCoord(y + insetY),
    width: roundCoord(Math.max(1, width - insetX * 2)),
    height: roundCoord(Math.max(1, height - insetY * 2)),
  };
}

function computeGuideLinesY(textBox: Rect2D): number[] {
  const usableHeight = Math.max(1, textBox.height);
  const targetSpacing = 22;
  const lineCount = clamp(Math.floor(usableHeight / targetSpacing), 1, 6);
  const step = usableHeight / (lineCount + 1);
  const lines: number[] = [];

  for (let i = 1; i <= lineCount; i++) {
    lines.push(roundCoord(textBox.y + step * i));
  }
  return lines;
}

function buildRoughPaths(
  svgPath: string,
  opts: {
    seed: number;
    fill: string;
    stroke: string;
    strokeWidth: number;
  },
): { fillPath?: string; strokePath: string } {
  const generator = roughApi.generator();
  const hasFill = opts.fill !== "none" && opts.fill !== "transparent";
  const hasStroke = opts.stroke !== "none" && opts.strokeWidth > 0;

  const drawable = generator.path(svgPath, {
    seed: opts.seed,
    roughness: 1.35,
    bowing: 1.15,
    stroke: hasStroke ? opts.stroke : "none",
    strokeWidth: hasStroke ? opts.strokeWidth : 1,
    fill: hasFill ? opts.fill : undefined,
    fillStyle: "solid",
    disableMultiStroke: false,
  });

  const pathInfos = generator.toPaths(drawable);
  let fillPath: string | undefined;
  const strokeParts: string[] = [];

  for (const info of pathInfos) {
    if (!info.d) continue;
    if (info.fill && info.fill !== "none") {
      fillPath = fillPath ? `${fillPath} ${info.d}` : info.d;
    } else if (info.stroke && info.stroke !== "none") {
      strokeParts.push(info.d);
    }
  }

  return {
    ...(fillPath ? { fillPath } : {}),
    strokePath: strokeParts.join(" ") || svgPath,
  };
}

/**
 * Returns default visual styling and sizing for a given bubble variant and theme.
 */
export function getDefaultBubbleStyle(
  variant: BubbleVariant,
  themeId: ComicThemeId = "dyslexia-contrast",
): BubbleVisualDefaults {
  const palette = THEME_PALETTES[themeId] ?? THEME_PALETTES["dyslexia-contrast"];

  switch (variant) {
    case "speech":
      return {
        fill: palette.bubbleFill,
        stroke: palette.bubbleStroke,
        strokeWidth: palette.bubbleStrokeWidth,
        textColor: palette.bubbleTextColor,
        fontFamily: palette.dialogueFont,
        fontSize: palette.defaultFontSize,
        fontWeight: 400,
        textAlign: "center",
        hasTailByDefault: true,
        defaultWidth: 192,
        defaultHeight: 96,
      };
    case "thought":
      return {
        fill: palette.bubbleFill,
        stroke: palette.bubbleStroke,
        strokeWidth: palette.bubbleStrokeWidth,
        textColor: palette.bubbleTextColor,
        fontFamily: palette.dialogueFont,
        fontSize: palette.defaultFontSize,
        fontWeight: 400,
        textAlign: "center",
        hasTailByDefault: true,
        defaultWidth: 200,
        defaultHeight: 108,
      };
    case "shout":
      return {
        fill: palette.bubbleFill,
        stroke: palette.bubbleStroke,
        strokeWidth: roundCoord(palette.bubbleStrokeWidth + 0.6),
        textColor: palette.bubbleTextColor,
        fontFamily: palette.sfxFont,
        fontSize: palette.defaultFontSize + 4,
        fontWeight: 700,
        textAlign: "center",
        hasTailByDefault: true,
        defaultWidth: 204,
        defaultHeight: 112,
      };
    case "whisper":
      return {
        fill: palette.bubbleFill,
        stroke: palette.bubbleStroke,
        strokeWidth: roundCoord(Math.max(1.4, palette.bubbleStrokeWidth * 0.78)),
        textColor: palette.whisperTextColor,
        fontFamily: palette.dialogueFont,
        fontSize: Math.max(12, palette.defaultFontSize - 2),
        fontWeight: 400,
        textAlign: "center",
        strokeDasharray: "6 5",
        hasTailByDefault: true,
        defaultWidth: 184,
        defaultHeight: 88,
      };
    case "caption":
      return {
        fill: palette.captionFill,
        stroke: palette.bubbleStroke,
        strokeWidth: palette.bubbleStrokeWidth,
        textColor: palette.captionTextColor,
        fontFamily: palette.captionFont,
        fontSize: Math.max(13, palette.defaultFontSize - 1),
        fontWeight: 600,
        textAlign: "left",
        hasTailByDefault: false,
        defaultWidth: 224,
        defaultHeight: 58,
      };
    case "narration":
      return {
        fill: palette.narrationFill,
        stroke: palette.bubbleStroke,
        strokeWidth: palette.bubbleStrokeWidth,
        textColor: palette.captionTextColor,
        fontFamily: palette.captionFont,
        fontSize: Math.max(13, palette.defaultFontSize - 1),
        fontWeight: 600,
        textAlign: "left",
        hasTailByDefault: false,
        defaultWidth: 236,
        defaultHeight: 64,
      };
    case "sfx":
      return {
        fill: "none",
        stroke: "none",
        strokeWidth: 0,
        textColor: palette.sfxColor,
        fontFamily: palette.sfxFont,
        fontSize: 28,
        fontWeight: 700,
        textAlign: "center",
        hasTailByDefault: false,
        defaultWidth: 170,
        defaultHeight: 72,
      };
    case "blank-fill":
      return {
        fill: palette.blankFillBg,
        stroke: palette.bubbleStroke,
        strokeWidth: roundCoord(Math.max(1.6, palette.bubbleStrokeWidth * 0.85)),
        textColor: palette.bubbleTextColor,
        fontFamily: palette.dialogueFont,
        fontSize: palette.defaultFontSize,
        fontWeight: 400,
        textAlign: "left",
        strokeDasharray: "7 5",
        hasTailByDefault: false,
        defaultWidth: 210,
        defaultHeight: 92,
      };
    case "round-rect":
      return {
        fill: palette.bubbleFill,
        stroke: palette.bubbleStroke,
        strokeWidth: palette.bubbleStrokeWidth,
        textColor: palette.bubbleTextColor,
        fontFamily: palette.dialogueFont,
        fontSize: palette.defaultFontSize,
        fontWeight: 400,
        textAlign: "center",
        hasTailByDefault: true,
        defaultWidth: 198,
        defaultHeight: 94,
      };
    case "radio":
      return {
        fill: palette.bubbleFill,
        stroke: palette.bubbleStroke,
        strokeWidth: roundCoord(palette.bubbleStrokeWidth + 0.2),
        textColor: palette.bubbleTextColor,
        fontFamily: palette.dialogueFont,
        fontSize: palette.defaultFontSize,
        fontWeight: 600,
        textAlign: "center",
        hasTailByDefault: true,
        defaultWidth: 200,
        defaultHeight: 98,
      };
    case "wavy":
      return {
        fill: palette.bubbleFill,
        stroke: palette.bubbleStroke,
        strokeWidth: palette.bubbleStrokeWidth,
        textColor: palette.bubbleTextColor,
        fontFamily: palette.dialogueFont,
        fontSize: palette.defaultFontSize,
        fontWeight: 400,
        textAlign: "center",
        hasTailByDefault: true,
        defaultWidth: 196,
        defaultHeight: 100,
      };
    case "burst":
      return {
        fill: palette.bubbleFill,
        stroke: palette.bubbleStroke,
        strokeWidth: roundCoord(palette.bubbleStrokeWidth + 0.5),
        textColor: palette.bubbleTextColor,
        fontFamily: palette.sfxFont,
        fontSize: palette.defaultFontSize + 3,
        fontWeight: 700,
        textAlign: "center",
        hasTailByDefault: true,
        defaultWidth: 212,
        defaultHeight: 120,
      };
    case "double-border":
      return {
        fill: palette.bubbleFill,
        stroke: palette.bubbleStroke,
        strokeWidth: palette.bubbleStrokeWidth,
        textColor: palette.bubbleTextColor,
        fontFamily: palette.dialogueFont,
        fontSize: palette.defaultFontSize,
        fontWeight: 600,
        textAlign: "center",
        hasTailByDefault: true,
        defaultWidth: 202,
        defaultHeight: 102,
      };
    case "ribbon":
      return {
        fill: palette.captionFill,
        stroke: palette.bubbleStroke,
        strokeWidth: palette.bubbleStrokeWidth,
        textColor: palette.captionTextColor,
        fontFamily: palette.captionFont,
        fontSize: palette.defaultFontSize,
        fontWeight: 700,
        textAlign: "center",
        hasTailByDefault: false,
        defaultWidth: 244,
        defaultHeight: 58,
      };
    case "sticky-note":
      return {
        fill: palette.stickyFill,
        stroke: palette.bubbleStroke,
        strokeWidth: roundCoord(Math.max(1.6, palette.bubbleStrokeWidth * 0.85)),
        textColor: palette.captionTextColor,
        fontFamily: palette.captionFont,
        fontSize: Math.max(13, palette.defaultFontSize - 1),
        fontWeight: 500,
        textAlign: "left",
        hasTailByDefault: false,
        defaultWidth: 184,
        defaultHeight: 136,
      };
    case "focus-lines":
      return {
        fill: palette.bubbleFill,
        stroke: palette.bubbleStroke,
        strokeWidth: roundCoord(Math.max(1.5, palette.bubbleStrokeWidth * 0.85)),
        textColor: palette.bubbleTextColor,
        fontFamily: palette.dialogueFont,
        fontSize: palette.defaultFontSize + 1,
        fontWeight: 700,
        textAlign: "center",
        hasTailByDefault: false,
        defaultWidth: 210,
        defaultHeight: 118,
      };
  }
}

/**
 * Creates a complete `ComicBubble` populated with variant/theme defaults and overrides.
 */
export function createBubbleDefaults(
  variant: BubbleVariant,
  overrides?: Partial<ComicBubble> & { themeId?: ComicThemeId },
): ComicBubble {
  const { themeId, ...rest } = overrides ?? {};
  const style = getDefaultBubbleStyle(variant, themeId);

  const id = rest.id ?? nanoid();
  const x = rest.x ?? 40;
  const y = rest.y ?? 40;
  const width = rest.width ?? style.defaultWidth;
  const height = rest.height ?? style.defaultHeight;

  const tail =
    rest.tail !== undefined
      ? rest.tail
      : style.hasTailByDefault
        ? getDefaultTailForBubble({ x, y, width, height, variant })
        : undefined;

  return {
    id,
    panelId: rest.panelId,
    variant,
    x,
    y,
    width,
    height,
    rotation: rest.rotation ?? (variant === "sfx" ? -6 : 0),
    text: rest.text ?? "",
    speaker: rest.speaker,
    fontFamily: rest.fontFamily ?? style.fontFamily,
    fontSize: rest.fontSize ?? style.fontSize,
    fontWeight: rest.fontWeight ?? style.fontWeight,
    textAlign: rest.textAlign ?? style.textAlign,
    fill: rest.fill ?? style.fill,
    stroke: rest.stroke ?? style.stroke,
    strokeWidth: rest.strokeWidth ?? style.strokeWidth,
    textColor: rest.textColor ?? style.textColor,
    tail,
    rough: rest.rough ?? false,
    seed: rest.seed ?? hashStringToSeed(id),
    zIndex: rest.zIndex ?? 1,
    locked: rest.locked,
  };
}

/**
 * Builds complete SVG path geometry, boolean-unioned tail, accent paths, roughjs paths,
 * worksheet guide lines, and inner text box for all 16 comic bubble variants.
 */
export function buildBubbleSvg(
  bubble: ComicBubble,
  options?: BuildBubbleSvgOptions,
): BubbleSvgGeometry {
  const defaults = getDefaultBubbleStyle(bubble.variant, options?.themeId);
  const width = Math.max(
    MIN_BUBBLE_GEOMETRY_DIM,
    Number.isFinite(bubble.width) ? bubble.width : defaults.defaultWidth,
  );
  const height = Math.max(
    MIN_BUBBLE_GEOMETRY_DIM,
    Number.isFinite(bubble.height) ? bubble.height : defaults.defaultHeight,
  );
  const x = Number.isFinite(bubble.x) ? bubble.x : 0;
  const y = Number.isFinite(bubble.y) ? bubble.y : 0;

  const seed =
    typeof bubble.seed === "number" && Number.isFinite(bubble.seed)
      ? Math.max(1, Math.floor(Math.abs(bubble.seed)))
      : hashStringToSeed(bubble.id || `${bubble.variant}:${x}:${y}`);

  let bodyPolygon: Point2D[];
  let accentPaths: string[] | undefined;
  switch (bubble.variant) {
    case "speech":
    case "whisper":
      bodyPolygon = buildSpeechOvalPolygon(x, y, width, height);
      break;
    case "thought":
      bodyPolygon = buildThoughtCloudPolygon(x, y, width, height, seed);
      break;
    case "shout":
      bodyPolygon = buildStarburstPolygon(x, y, width, height, seed, 0.76);
      break;
    case "caption":
      bodyPolygon = buildRoundedRectPolygon(x, y, width, height, 2, 2);
      break;
    case "narration":
      bodyPolygon = buildChamferedRectPolygon(x, y, width, height);
      break;
    case "sfx":
      bodyPolygon = buildStarburstPolygon(x, y, width, height, seed, 0.64);
      break;
    case "blank-fill":
      bodyPolygon = buildRoundedRectPolygon(x, y, width, height, 10, 4);
      break;
    case "round-rect":
      bodyPolygon = buildRoundedRectPolygon(
        x,
        y,
        width,
        height,
        clamp(Math.min(width, height) * 0.26, 8, 22),
        6,
      );
      break;
    case "radio":
      bodyPolygon = buildRadioBalloonPolygon(x, y, width, height, seed);
      break;
    case "wavy":
      bodyPolygon = buildWavyBalloonPolygon(x, y, width, height, seed);
      break;
    case "burst":
      bodyPolygon = buildFlashBurstPolygon(x, y, width, height, seed);
      break;
    case "double-border":
      bodyPolygon = buildSpeechOvalPolygon(x, y, width, height);
      accentPaths = buildDoubleBorderAccentPaths(x, y, width, height);
      break;
    case "ribbon":
      bodyPolygon = buildRibbonBannerPolygon(x, y, width, height);
      accentPaths = buildRibbonAccentPaths(x, y, width, height);
      break;
    case "sticky-note":
      bodyPolygon = buildStickyNotePolygon(x, y, width, height);
      accentPaths = buildStickyNoteAccentPaths(x, y, width, height);
      break;
    case "focus-lines":
      bodyPolygon = buildFocusLinesBodyPolygon(x, y, width, height);
      accentPaths = buildFocusLinesAccentPaths(x, y, width, height, seed);
      break;
  }

  const bodyPath = pointsToSvgPath(bodyPolygon);
  const supportsTail = variantSupportsTail(bubble.variant);
  const tail = supportsTail
    ? computeTailGeometry({
        x,
        y,
        width,
        height,
        variant: bubble.variant,
        tail: bubble.tail,
      })
    : null;

  let combinedPath = bodyPath;
  if (
    tail &&
    tail.enabled &&
    tail.style !== "thought" &&
    bubble.tail &&
    supportsTail
  ) {
    const tailPolygon = buildSpeechTailPolygon(
      { x, y, width, height, variant: bubble.variant },
      bubble.tail,
    );
    if (tailPolygon.length >= 3) {
      const unionPath = unionBodyAndTailPolygons(bodyPolygon, tailPolygon, {
        x: x + width / 2,
        y: y + height / 2,
      });
      combinedPath = unionPath ?? (tail.pathD ? `${bodyPath} ${tail.pathD}` : bodyPath);
    }
  }

  const fill = bubble.fill ?? defaults.fill;
  const stroke = bubble.stroke ?? defaults.stroke;
  const strokeWidth = bubble.strokeWidth ?? defaults.strokeWidth;
  const textColor = bubble.textColor ?? defaults.textColor;
  const strokeDasharray = defaults.strokeDasharray;

  const textBox = computeTextBox(x, y, width, height, bubble.variant);
  const useRough =
    options?.roughOverride !== undefined
      ? options.roughOverride
      : Boolean(bubble.rough);

  const roughPaths = useRough
    ? buildRoughPaths(combinedPath, {
        seed,
        fill,
        stroke,
        strokeWidth,
      })
    : undefined;

  const hasFilledBlankText =
    bubble.variant === "blank-fill" &&
    !options?.worksheetBlankBubbles &&
    bubble.text.trim().length > 0;

  const isPartialFimWorksheet =
    Boolean(options?.worksheetBlankBubbles) &&
    textHasPartialFimBlanks(bubble.text);

  const shouldRenderGuides =
    !isPartialFimWorksheet &&
    ((bubble.variant === "blank-fill" && !hasFilledBlankText) ||
      (Boolean(options?.worksheetBlankBubbles) && bubble.variant !== "sfx"));

  const guideLinesY = shouldRenderGuides ? computeGuideLinesY(textBox) : undefined;

  return {
    bodyPath,
    combinedPath,
    tail,
    thoughtDots: tail?.thoughtDots ?? [],
    textBox,
    fill,
    stroke,
    strokeWidth,
    ...(strokeDasharray ? { strokeDasharray } : {}),
    textColor,
    ...(roughPaths ? { roughPaths } : {}),
    ...(accentPaths && accentPaths.length > 0 ? { accentPaths } : {}),
    ...(guideLinesY ? { guideLinesY } : {}),
  };
}

export type BoxResizeCorner = "nw" | "ne" | "sw" | "se";

/**
 * Computes a clamped, rotation-aware resized box (bubble or sticker) within `[0, pageWidth] × [0, pageHeight]`.
 * Preserves aspect ratio cleanly at all 4 page boundaries when `preserveAspect` is true.
 */
export function computeResizedBoxRect(params: {
  corner: BoxResizeCorner;
  startX: number;
  startY: number;
  startWidth: number;
  startHeight: number;
  minWidth: number;
  minHeight: number;
  rotationDeg?: number;
  rawDx: number;
  rawDy: number;
  pageWidth: number;
  pageHeight: number;
  preserveAspect?: boolean;
}): { x: number; y: number; width: number; height: number } {
  const {
    corner,
    startX,
    startY,
    startWidth,
    startHeight,
    minWidth,
    minHeight,
    rotationDeg = 0,
    rawDx,
    rawDy,
    pageWidth,
    pageHeight,
    preserveAspect = false,
  } = params;

  let dx = rawDx;
  let dy = rawDy;
  if (Math.abs(rotationDeg) > 1e-3) {
    const rad = (-rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    dx = rawDx * cos - rawDy * sin;
    dy = rawDx * sin + rawDy * cos;
  }

  const safePageW = Math.max(1, pageWidth);
  const safePageH = Math.max(1, pageHeight);
  const minW = Math.min(minWidth, safePageW);
  const minH = Math.min(minHeight, safePageH);

  const rightEdge = clamp(startX + startWidth, 0, safePageW);
  const bottomEdge = clamp(startY + startHeight, 0, safePageH);

  const isLeft = corner === "nw" || corner === "sw";
  const isTop = corner === "nw" || corner === "ne";

  let nextX = clamp(startX, 0, Math.max(0, safePageW - minW));
  let nextY = clamp(startY, 0, Math.max(0, safePageH - minH));
  let nextWidth = clamp(startWidth, minW, safePageW);
  let nextHeight = clamp(startHeight, minH, safePageH);

  if (isLeft) {
    const maxLeft = Math.max(0, rightEdge - minW);
    nextX = clamp(startX + dx, 0, maxLeft);
    nextWidth = clamp(
      rightEdge - nextX,
      minW,
      Math.max(minW, safePageW - nextX),
    );
    if (nextX + nextWidth > safePageW) {
      nextX = Math.max(0, safePageW - nextWidth);
    }
  } else {
    const maxRightWidth = Math.max(0, safePageW - startX);
    if (maxRightWidth >= minW) {
      nextX = clamp(startX, 0, safePageW - minW);
      nextWidth = clamp(startWidth + dx, minW, safePageW - nextX);
    } else {
      nextWidth = minW;
      nextX = Math.max(0, safePageW - nextWidth);
    }
  }

  if (isTop) {
    const maxTop = Math.max(0, bottomEdge - minH);
    nextY = clamp(startY + dy, 0, maxTop);
    nextHeight = clamp(
      bottomEdge - nextY,
      minH,
      Math.max(minH, safePageH - nextY),
    );
    if (nextY + nextHeight > safePageH) {
      nextY = Math.max(0, safePageH - nextHeight);
    }
  } else {
    const maxBottomHeight = Math.max(0, safePageH - startY);
    if (maxBottomHeight >= minH) {
      nextY = clamp(startY, 0, safePageH - minH);
      nextHeight = clamp(startHeight + dy, minH, safePageH - nextY);
    } else {
      nextHeight = minH;
      nextY = Math.max(0, safePageH - nextHeight);
    }
  }

  if (preserveAspect && startWidth > 0 && startHeight > 0) {
    const aspect = startWidth / startHeight;
    const anchorRight = clamp(rightEdge, minW, safePageW);
    const anchorLeft = clamp(startX, 0, Math.max(0, safePageW - minW));
    const anchorBottom = clamp(bottomEdge, minH, safePageH);
    const anchorTop = clamp(startY, 0, Math.max(0, safePageH - minH));

    const availW = isLeft ? anchorRight : safePageW - anchorLeft;
    const availH = isTop ? anchorBottom : safePageH - anchorTop;

    const maxUniformW = Math.min(availW, availH * aspect);
    const minUniformW = Math.max(minW, minH * aspect);
    if (maxUniformW >= minUniformW) {
      nextWidth = clamp(nextWidth, minUniformW, maxUniformW);
      nextHeight = nextWidth / aspect;
    } else {
      nextHeight = clamp(nextWidth / aspect, minH, Math.max(minH, availH));
      nextWidth = clamp(nextHeight * aspect, minW, Math.max(minW, availW));
    }

    nextX = isLeft ? anchorRight - nextWidth : anchorLeft;
    nextY = isTop ? anchorBottom - nextHeight : anchorTop;

    nextX = clamp(nextX, 0, Math.max(0, safePageW - nextWidth));
    nextY = clamp(nextY, 0, Math.max(0, safePageH - nextHeight));
  }

  return {
    x: roundCoord(nextX),
    y: roundCoord(nextY),
    width: roundCoord(nextWidth),
    height: roundCoord(nextHeight),
  };
}

export type InlineEditorKeyAction = "ignore" | "cancel" | "commit";

export function resolveInlineEditorKeyAction(input: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  isComposing: boolean;
  keyCode?: number;
}): InlineEditorKeyAction {
  if (input.isComposing || input.keyCode === 229) {
    return "ignore";
  }
  if (input.key === "Escape") {
    return "cancel";
  }
  if ((input.metaKey || input.ctrlKey) && input.key === "Enter") {
    return "commit";
  }
  return "ignore";
}

export function shouldCommitInlineEditOnUnmount(params: {
  alreadyFinalized: boolean;
  initialText: string;
  draftText: string;
}): boolean {
  return !params.alreadyFinalized && params.draftText !== params.initialText;
}

export function isBubbleHiddenByWordlessMode(
  variant: BubbleVariant,
  wordlessMode: boolean,
): boolean {
  return wordlessMode && variant !== "blank-fill";
}

export function shouldRenderBubbleGuideLines(params: {
  variant: BubbleVariant;
  text: string;
  worksheetBlankBubbles: boolean;
  isEditing: boolean;
  guideLinesY?: readonly number[];
}): boolean {
  if (params.worksheetBlankBubbles && textHasPartialFimBlanks(params.text)) {
    return false;
  }
  const isWorksheetBlank =
    params.variant === "blank-fill" ||
    (params.worksheetBlankBubbles && params.variant !== "sfx");
  const shouldHideText =
    (params.worksheetBlankBubbles && params.variant !== "sfx") ||
    (params.variant === "blank-fill" && params.text.trim().length === 0);
  return (
    isWorksheetBlank &&
    shouldHideText &&
    !params.isEditing &&
    Boolean(params.guideLinesY && params.guideLinesY.length > 0)
  );
}

export function computeGuideLineXRange(textBox: {
  x: number;
  width: number;
}): { x1: number; x2: number } {
  const guidePad = Math.min(4, Math.max(0, textBox.width) * 0.15);
  const x1 = roundCoord(textBox.x + guidePad);
  const x2 = roundCoord(textBox.x + Math.max(0, textBox.width) - guidePad);
  return { x1, x2: Math.max(x1, x2) };
}
