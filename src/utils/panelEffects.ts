import type {
  ComicPanel,
  PanelEffectKind,
  PanelToneKind,
  Rect2D,
} from "@/types/comic";

export const DEFAULT_PANEL_TONE_OPACITY = 0.28;
export const DEFAULT_PANEL_EFFECT_OPACITY = 0.45;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0 || 1;
}

function createSeededRng(seedKey: string): () => number {
  let state = hashSeed(seedKey);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function resolvePanelTone(panel?: ComicPanel): PanelToneKind {
  return panel?.tone ?? "none";
}

export function resolvePanelToneOpacity(panel?: ComicPanel): number {
  const raw = panel?.toneOpacity;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return DEFAULT_PANEL_TONE_OPACITY;
  }
  return clamp(raw, 0.05, 0.8);
}

export function resolvePanelEffect(panel?: ComicPanel): PanelEffectKind {
  return panel?.effect ?? "none";
}

export function resolvePanelEffectOpacity(panel?: ComicPanel): number {
  const raw = panel?.effectOpacity;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return DEFAULT_PANEL_EFFECT_OPACITY;
  }
  return clamp(raw, 0.1, 0.9);
}

export interface GradientDotSpec {
  cx: number;
  cy: number;
  r: number;
}

export interface GradientDotsPatternSpec {
  width: number;
  height: number;
  dots: GradientDotSpec[];
}

/**
 * Generates a single horizontal-tiling vertical column of graduated manga halftone dots
 * (fine dots near top, bold halftone dots near bottom).
 */
export function buildGradientDotsColumnSpec(
  boundsHeight: number,
): GradientDotsPatternSpec {
  const colWidth = 10;
  const colHeight = Math.max(20, Math.ceil(boundsHeight));
  const rowStep = 7.5;
  const dots: GradientDotSpec[] = [];

  let row = 0;
  for (let y = rowStep * 0.5; y < colHeight; y += rowStep) {
    const progress = clamp(y / colHeight, 0, 1);
    // Ease-in curve so upper half stays airy and lower third builds rich manga dot fade
    const eased = progress * progress;
    const radius = round2(0.32 + eased * 2.45);
    if (radius >= 0.42) {
      const cx = row % 2 === 0 ? colWidth * 0.25 : colWidth * 0.75;
      dots.push({ cx: round2(cx), cy: round2(y), r: radius });
    }
    row += 1;
  }

  return { width: colWidth, height: colHeight, dots };
}

export interface SpeedLineWedge {
  points: [number, number, number, number, number, number];
  opacityScale: number;
}

/**
 * Generates deterministic radial manga focus / speed-line wedges converging on the panel center.
 */
export function buildSpeedLinesGeometry(
  bounds: Rect2D,
  seedKey: string,
): SpeedLineWedge[] {
  const rng = createSeededRng(`speed:${seedKey}`);
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const halfW = Math.max(12, bounds.width / 2);
  const halfH = Math.max(12, bounds.height / 2);
  const outerR = Math.hypot(halfW, halfH) * 1.18;
  const count = 48;
  const wedges: SpeedLineWedge[] = [];

  for (let i = 0; i < count; i++) {
    const baseAngle = (i / count) * Math.PI * 2;
    const angleJitter = (rng() - 0.5) * ((Math.PI * 2) / count) * 0.42;
    const theta = baseAngle + angleJitter;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);

    // Rhythmic inner ellipse clearing so center subject stays completely legible
    const reachFactor = 0.58 + rng() * 0.28;
    const innerX = cx + cos * halfW * reachFactor;
    const innerY = cy + sin * halfH * reachFactor;

    const halfAngularSpread = (0.006 + rng() * 0.015) * (i % 3 === 0 ? 1.45 : 0.9);
    const outer1X = cx + Math.cos(theta - halfAngularSpread) * outerR;
    const outer1Y = cy + Math.sin(theta - halfAngularSpread) * outerR;
    const outer2X = cx + Math.cos(theta + halfAngularSpread) * outerR;
    const outer2Y = cy + Math.sin(theta + halfAngularSpread) * outerR;

    wedges.push({
      points: [
        round2(innerX),
        round2(innerY),
        round2(outer1X),
        round2(outer1Y),
        round2(outer2X),
        round2(outer2Y),
      ],
      opacityScale: i % 4 === 0 ? 1 : 0.72,
    });
  }

  return wedges;
}

export interface MotionStreak {
  points: [number, number, number, number, number, number];
  isHighlight: boolean;
  opacityScale: number;
}

/**
 * Generates horizontal kinetic motion streaks weighted toward panel edges & top/bottom bands.
 */
export function buildMotionHorizontalGeometry(
  bounds: Rect2D,
  seedKey: string,
): MotionStreak[] {
  const rng = createSeededRng(`motion-h:${seedKey}`);
  const streaks: MotionStreak[] = [];
  const count = 28;
  const w = Math.max(20, bounds.width);
  const h = Math.max(20, bounds.height);

  for (let i = 0; i < count; i++) {
    const yNorm = (i + 0.35 + rng() * 0.35) / count;
    const y = bounds.y + yNorm * h;
    // Slightly thinner density right across the vertical center band
    const distFromMid = Math.abs(yNorm - 0.5) * 2;
    const fromLeft = i % 2 === 0;
    const lengthRatio = 0.24 + rng() * 0.44 + distFromMid * 0.16;
    const length = Math.min(w * 0.92, w * lengthRatio);
    const thickness = clamp(1 + rng() * 2.4 + distFromMid * 1.1, 0.9, 4.2);

    const startX = fromLeft ? bounds.x - 4 : bounds.x + w + 4;
    const tipX = fromLeft ? bounds.x + length : bounds.x + w - length;
    const isHighlight = i % 5 === 2;

    streaks.push({
      points: [
        round2(startX),
        round2(y - thickness / 2),
        round2(tipX),
        round2(y),
        round2(startX),
        round2(y + thickness / 2),
      ],
      isHighlight,
      opacityScale: isHighlight ? 0.78 : 0.65 + distFromMid * 0.35,
    });
  }

  return streaks;
}

export interface SparkleStarSpec {
  cx: number;
  cy: number;
  size: number;
  pathD: string;
}

export interface SparkleDotSpec {
  cx: number;
  cy: number;
  r: number;
  hollow: boolean;
}

export interface SparkleGeometry {
  stars: SparkleStarSpec[];
  dots: SparkleDotSpec[];
}

function buildFourPointStarPath(cx: number, cy: number, r: number): string {
  const inner = r * 0.24;
  return [
    `M ${round2(cx)} ${round2(cy - r)}`,
    `Q ${round2(cx + inner * 0.45)} ${round2(cy - inner * 0.45)} ${round2(cx + r)} ${round2(cy)}`,
    `Q ${round2(cx + inner * 0.45)} ${round2(cy + inner * 0.45)} ${round2(cx)} ${round2(cy + r)}`,
    `Q ${round2(cx - inner * 0.45)} ${round2(cy + inner * 0.45)} ${round2(cx - r)} ${round2(cy)}`,
    `Q ${round2(cx - inner * 0.45)} ${round2(cy - inner * 0.45)} ${round2(cx)} ${round2(cy - r)}`,
    "Z",
  ].join(" ");
}

/**
 * Generates crisp manga discovery sparkles & twinkling halos around the panel perimeter.
 */
export function buildSparkleGeometry(
  bounds: Rect2D,
  seedKey: string,
): SparkleGeometry {
  const rng = createSeededRng(`sparkle:${seedKey}`);
  const minDim = Math.max(40, Math.min(bounds.width, bounds.height));
  const baseUnit = clamp(minDim * 0.065, 8, 22);

  // Curated perimeter anchor zones so sparkles frame artwork cleanly without covering center
  const starAnchors: Array<[number, number, number]> = [
    [0.12, 0.16, 1.15],
    [0.86, 0.14, 1.25],
    [0.24, 0.12, 0.68],
    [0.9, 0.32, 0.72],
    [0.1, 0.78, 0.9],
    [0.84, 0.82, 1.05],
    [0.72, 0.18, 0.6],
  ];

  const stars: SparkleStarSpec[] = starAnchors.map(([nx, ny, scale]) => {
    const jitterX = (rng() - 0.5) * 0.06;
    const jitterY = (rng() - 0.5) * 0.06;
    const cx = round2(bounds.x + clamp(nx + jitterX, 0.06, 0.94) * bounds.width);
    const cy = round2(bounds.y + clamp(ny + jitterY, 0.06, 0.94) * bounds.height);
    const size = round2(baseUnit * scale * (0.88 + rng() * 0.24));
    return {
      cx,
      cy,
      size,
      pathD: buildFourPointStarPath(cx, cy, size),
    };
  });

  const dotAnchors: Array<[number, number, boolean]> = [
    [0.18, 0.25, false],
    [0.8, 0.24, true],
    [0.08, 0.44, false],
    [0.92, 0.54, false],
    [0.22, 0.86, true],
    [0.74, 0.88, false],
    [0.46, 0.1, false],
    [0.58, 0.13, true],
    [0.15, 0.64, false],
    [0.87, 0.68, false],
  ];

  const dots: SparkleDotSpec[] = dotAnchors.map(([nx, ny, hollow]) => ({
    cx: round2(bounds.x + clamp(nx + (rng() - 0.5) * 0.05, 0.05, 0.95) * bounds.width),
    cy: round2(bounds.y + clamp(ny + (rng() - 0.5) * 0.05, 0.05, 0.95) * bounds.height),
    r: round2(clamp(minDim * (hollow ? 0.022 : 0.012), hollow ? 3 : 1.8, hollow ? 7 : 4)),
    hollow,
  }));

  return { stars, dots };
}

// ============================================================================
// Canvas2D Painters (1:1 parity with SVG PanelView & SVG export)
// ============================================================================

function createTonePatternCanvas(
  tone: Exclude<PanelToneKind, "none">,
  boundsHeight: number,
  inkColor: string,
): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const tile = document.createElement("canvas");
  const tctx = tile.getContext("2d");
  if (!tctx) return null;

  if (tone === "dots-light") {
    tile.width = 12;
    tile.height = 12;
    tctx.fillStyle = inkColor;
    tctx.beginPath();
    tctx.arc(3, 3, 1.35, 0, Math.PI * 2);
    tctx.arc(9, 9, 1.35, 0, Math.PI * 2);
    tctx.fill();
    return tile;
  }

  if (tone === "dots-dense") {
    tile.width = 8;
    tile.height = 8;
    tctx.fillStyle = inkColor;
    tctx.beginPath();
    tctx.arc(2, 2, 1.85, 0, Math.PI * 2);
    tctx.arc(6, 6, 1.85, 0, Math.PI * 2);
    tctx.fill();
    return tile;
  }

  if (tone === "hatch-diag") {
    tile.width = 8;
    tile.height = 8;
    tctx.strokeStyle = inkColor;
    tctx.lineWidth = 1.2;
    tctx.beginPath();
    tctx.moveTo(-2, 10);
    tctx.lineTo(10, -2);
    tctx.moveTo(-2, 2);
    tctx.lineTo(2, -2);
    tctx.moveTo(6, 10);
    tctx.lineTo(10, 6);
    tctx.stroke();
    return tile;
  }

  if (tone === "hatch-cross") {
    tile.width = 9;
    tile.height = 9;
    tctx.strokeStyle = inkColor;
    tctx.lineWidth = 1.05;
    tctx.beginPath();
    // 45 deg
    tctx.moveTo(-2, 11);
    tctx.lineTo(11, -2);
    tctx.moveTo(-2, 2);
    tctx.lineTo(2, -2);
    tctx.moveTo(7, 11);
    tctx.lineTo(11, 7);
    // -45 deg
    tctx.moveTo(-2, -2);
    tctx.lineTo(11, 11);
    tctx.moveTo(7, -2);
    tctx.lineTo(11, 2);
    tctx.moveTo(-2, 7);
    tctx.lineTo(2, 11);
    tctx.stroke();
    return tile;
  }

  // gradient-dots
  const spec = buildGradientDotsColumnSpec(boundsHeight);
  tile.width = spec.width;
  tile.height = spec.height;
  tctx.fillStyle = inkColor;
  for (const dot of spec.dots) {
    tctx.beginPath();
    tctx.arc(dot.cx, dot.cy, dot.r, 0, Math.PI * 2);
    tctx.fill();
  }
  return tile;
}

/**
 * Draws the panel's procedural comic screentone inside an already-clipped Canvas2D panel region.
 */
export function drawPanelToneOnCanvas(
  ctx: CanvasRenderingContext2D,
  panel: ComicPanel,
  bounds: Rect2D,
  coloringMode = false,
): void {
  const tone = resolvePanelTone(panel);
  if (tone === "none") return;

  const opacity = resolvePanelToneOpacity(panel);
  const inkColor = coloringMode ? "#000000" : "#18181b";
  const tile = createTonePatternCanvas(tone, bounds.height, inkColor);
  if (!tile) return;

  const pattern = ctx.createPattern(tile, "repeat");
  if (!pattern) return;

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(bounds.x, bounds.y);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, bounds.width, bounds.height);
  ctx.restore();
}

/**
 * Draws the panel's procedural comic action effect inside an already-clipped Canvas2D panel region.
 */
export function drawPanelEffectOnCanvas(
  ctx: CanvasRenderingContext2D,
  panel: ComicPanel,
  bounds: Rect2D,
  coloringMode = false,
): void {
  const effect = resolvePanelEffect(panel);
  if (effect === "none") return;

  const opacity = resolvePanelEffectOpacity(panel);
  const inkColor = coloringMode ? "#000000" : "#18181b";

  ctx.save();

  if (effect === "speed-lines") {
    const wedges = buildSpeedLinesGeometry(bounds, panel.id);
    ctx.fillStyle = inkColor;
    for (const wedge of wedges) {
      const [x0, y0, x1, y1, x2, y2] = wedge.points;
      ctx.globalAlpha = opacity * wedge.opacityScale;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.closePath();
      ctx.fill();
    }
  } else if (effect === "motion-h") {
    const streaks = buildMotionHorizontalGeometry(bounds, panel.id);
    for (const streak of streaks) {
      const [x0, y0, x1, y1, x2, y2] = streak.points;
      ctx.globalAlpha = opacity * streak.opacityScale;
      ctx.fillStyle =
        streak.isHighlight && !coloringMode ? "#ffffff" : inkColor;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.closePath();
      ctx.fill();
    }
  } else if (effect === "sparkle") {
    const geom = buildSparkleGeometry(bounds, panel.id);
    const starFill = coloringMode ? "#ffffff" : "#fef9c3";
    for (const star of geom.stars) {
      const p2d = new Path2D(star.pathD);
      ctx.globalAlpha = clamp(opacity * 1.15, 0.15, 0.96);
      ctx.fillStyle = starFill;
      ctx.fill(p2d);
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = 1.4;
      ctx.lineJoin = "round";
      ctx.stroke(p2d);
    }
    for (const dot of geom.dots) {
      ctx.globalAlpha = clamp(opacity * 0.95, 0.12, 0.9);
      ctx.beginPath();
      ctx.arc(dot.cx, dot.cy, dot.r, 0, Math.PI * 2);
      if (dot.hollow) {
        ctx.strokeStyle = inkColor;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      } else {
        ctx.fillStyle = coloringMode ? inkColor : "#ffffff";
        ctx.fill();
        ctx.strokeStyle = inkColor;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  } else if (effect === "vignette") {
    const cx = bounds.x + bounds.width / 2;
    const cy = bounds.y + bounds.height / 2;
    const rx = Math.max(10, bounds.width * 0.56);
    const ry = Math.max(10, bounds.height * 0.56);
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const grad = ctx.createRadialGradient(0, 0, rx * 0.42, 0, 0, rx * 1.18);
    grad.addColorStop(0, "rgba(24, 24, 27, 0)");
    grad.addColorStop(0.58, `rgba(24, 24, 27, ${round2(opacity * 0.22)})`);
    grad.addColorStop(1, `rgba(24, 24, 27, ${round2(opacity)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(
      -bounds.width * 0.6,
      -(bounds.height * 0.6) * (rx / ry),
      bounds.width * 1.2,
      bounds.height * 1.2 * (rx / ry),
    );
  }

  ctx.restore();
}

// ============================================================================
// Standalone SVG Export Builders (1:1 parity with PanelView & Canvas2D)
// ============================================================================

export interface SvgOverlayExport {
  defs: string[];
  markup: string;
}

export function buildPanelToneSvgExport(
  panel: ComicPanel,
  bounds: Rect2D,
  idPrefix: string,
  coloringMode = false,
): SvgOverlayExport | null {
  const tone = resolvePanelTone(panel);
  if (tone === "none") return null;

  const opacity = round2(resolvePanelToneOpacity(panel));
  const ink = coloringMode ? "#000000" : "#18181b";
  const patternId = `${idPrefix}-tone-${tone}`;
  const x = round2(bounds.x);
  const y = round2(bounds.y);
  const w = round2(bounds.width);
  const h = round2(bounds.height);

  let patternDef = "";
  if (tone === "dots-light") {
    patternDef = `<pattern id="${patternId}" patternUnits="userSpaceOnUse" x="${x}" y="${y}" width="12" height="12"><circle cx="3" cy="3" r="1.35" fill="${ink}" /><circle cx="9" cy="9" r="1.35" fill="${ink}" /></pattern>`;
  } else if (tone === "dots-dense") {
    patternDef = `<pattern id="${patternId}" patternUnits="userSpaceOnUse" x="${x}" y="${y}" width="8" height="8"><circle cx="2" cy="2" r="1.85" fill="${ink}" /><circle cx="6" cy="6" r="1.85" fill="${ink}" /></pattern>`;
  } else if (tone === "hatch-diag") {
    patternDef = `<pattern id="${patternId}" patternUnits="userSpaceOnUse" x="${x}" y="${y}" width="8" height="8"><path d="M-2,10 L10,-2 M-2,2 L2,-2 M6,10 L10,6" stroke="${ink}" stroke-width="1.2" fill="none" /></pattern>`;
  } else if (tone === "hatch-cross") {
    patternDef = `<pattern id="${patternId}" patternUnits="userSpaceOnUse" x="${x}" y="${y}" width="9" height="9"><path d="M-2,11 L11,-2 M-2,2 L2,-2 M7,11 L11,7 M-2,-2 L11,11 M7,-2 L11,2 M-2,7 L2,11" stroke="${ink}" stroke-width="1.05" fill="none" /></pattern>`;
  } else {
    const spec = buildGradientDotsColumnSpec(bounds.height);
    const circles = spec.dots
      .map((d) => `<circle cx="${d.cx}" cy="${d.cy}" r="${d.r}" fill="${ink}" />`)
      .join("");
    patternDef = `<pattern id="${patternId}" patternUnits="userSpaceOnUse" x="${x}" y="${y}" width="${spec.width}" height="${spec.height}">${circles}</pattern>`;
  }

  return {
    defs: [patternDef],
    markup: `<rect data-panel-tone="${tone}" x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${patternId})" opacity="${opacity}" />`,
  };
}

export function buildPanelEffectSvgExport(
  panel: ComicPanel,
  bounds: Rect2D,
  idPrefix: string,
  coloringMode = false,
): SvgOverlayExport | null {
  const effect = resolvePanelEffect(panel);
  if (effect === "none") return null;

  const opacity = round2(resolvePanelEffectOpacity(panel));
  const ink = coloringMode ? "#000000" : "#18181b";
  const x = round2(bounds.x);
  const y = round2(bounds.y);
  const w = round2(bounds.width);
  const h = round2(bounds.height);

  if (effect === "speed-lines") {
    const wedges = buildSpeedLinesGeometry(bounds, panel.id);
    const polys = wedges
      .map((wedge) => {
        const [x0, y0, x1, y1, x2, y2] = wedge.points;
        return `<polygon points="${x0},${y0} ${x1},${y1} ${x2},${y2}" fill="${ink}" fill-opacity="${round2(opacity * wedge.opacityScale)}" />`;
      })
      .join("");
    return {
      defs: [],
      markup: `<g data-panel-effect="speed-lines">${polys}</g>`,
    };
  }

  if (effect === "motion-h") {
    const streaks = buildMotionHorizontalGeometry(bounds, panel.id);
    const polys = streaks
      .map((streak) => {
        const [x0, y0, x1, y1, x2, y2] = streak.points;
        const fill = streak.isHighlight && !coloringMode ? "#ffffff" : ink;
        return `<polygon points="${x0},${y0} ${x1},${y1} ${x2},${y2}" fill="${fill}" fill-opacity="${round2(opacity * streak.opacityScale)}" />`;
      })
      .join("");
    return {
      defs: [],
      markup: `<g data-panel-effect="motion-h">${polys}</g>`,
    };
  }

  if (effect === "sparkle") {
    const geom = buildSparkleGeometry(bounds, panel.id);
    const starFill = coloringMode ? "#ffffff" : "#fef9c3";
    const starOp = round2(clamp(opacity * 1.15, 0.15, 0.96));
    const dotOp = round2(clamp(opacity * 0.95, 0.12, 0.9));
    const parts: string[] = [];
    for (const star of geom.stars) {
      parts.push(
        `<path d="${star.pathD}" fill="${starFill}" stroke="${ink}" stroke-width="1.4" stroke-linejoin="round" opacity="${starOp}" />`,
      );
    }
    for (const dot of geom.dots) {
      if (dot.hollow) {
        parts.push(
          `<circle cx="${dot.cx}" cy="${dot.cy}" r="${dot.r}" fill="none" stroke="${ink}" stroke-width="1.25" opacity="${dotOp}" />`,
        );
      } else {
        parts.push(
          `<circle cx="${dot.cx}" cy="${dot.cy}" r="${dot.r}" fill="${coloringMode ? ink : "#ffffff"}" stroke="${ink}" stroke-width="1" opacity="${dotOp}" />`,
        );
      }
    }
    return {
      defs: [],
      markup: `<g data-panel-effect="sparkle">${parts.join("")}</g>`,
    };
  }

  // vignette
  const gradId = `${idPrefix}-effect-vignette`;
  const gradDef = `<radialGradient id="${gradId}" cx="50%" cy="50%" r="65%" fx="50%" fy="50%"><stop offset="38%" stop-color="${ink}" stop-opacity="0" /><stop offset="72%" stop-color="${ink}" stop-opacity="${round2(opacity * 0.24)}" /><stop offset="100%" stop-color="${ink}" stop-opacity="${opacity}" /></radialGradient>`;
  return {
    defs: [gradDef],
    markup: `<rect data-panel-effect="vignette" x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${gradId})" />`,
  };
}
