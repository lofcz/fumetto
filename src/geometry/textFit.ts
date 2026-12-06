import {
  layoutWithLines,
  measureNaturalWidth,
  prepareWithSegments,
} from "@chenglou/pretext";
import { getComicFont } from "../configs/fonts";
import type { BubbleVariant, Rect2D } from "../types/comic";

export interface TextFitOptions {
  fontFamily: string;
  fontWeight?: number;
  minFontSize?: number;
  maxFontSize?: number;
  preferredFontSize?: number;
  lineHeightRatio?: number;
  paddingX?: number;
  paddingY?: number;
}

export interface TextFitResult {
  fontSize: number;
  lineHeight: number;
  lines: string[];
  measuredWidth: number;
  measuredHeight: number;
  overflow: boolean;
}

interface InternalMeasurement {
  lines: string[];
  width: number;
  height: number;
  hadWordBreak: boolean;
}

const DEFAULT_MIN_FONT_SIZE = 9;
const DEFAULT_MAX_FONT_SIZE = 24;
const DEFAULT_LINE_HEIGHT_RATIO = 1.24;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function roundMetric(n: number): number {
  return Math.round(n * 100) / 100;
}

function normalizeFontFamilyForCanvas(family: string): string {
  const trimmed = family.trim() || "Comic Relief";
  const matched = getComicFont(trimmed);
  if (matched) {
    return matched.stack;
  }
  if (trimmed.includes(",") || trimmed.includes('"') || trimmed.includes("'")) {
    return trimmed
      .replace(/\bShantell Sans(?!\s+Variable)\b/gi, "Shantell Sans Variable")
      .replace(/\bNunito(?!\s+Variable)\b/gi, "Nunito Variable");
  }
  return `"${trimmed}", sans-serif`;
}

export function formatCssFont(family: string, size: number, weight: number): string {
  const familyPart = normalizeFontFamilyForCanvas(family);
  return `${weight} ${size}px ${familyPart}`;
}

function hasCanvasMeasurementSupport(): boolean {
  if (typeof OffscreenCanvas !== "undefined") {
    return true;
  }
  if (
    typeof document !== "undefined" &&
    typeof document.createElement === "function"
  ) {
    try {
      const canvas = document.createElement("canvas");
      return Boolean(canvas && typeof canvas.getContext === "function" && canvas.getContext("2d"));
    } catch {
      return false;
    }
  }
  return false;
}

function getFontWidthScale(family: string, weight: number): number {
  const lower = family.toLowerCase();
  let base = 0.58;
  if (lower.includes("bangers")) {
    base = 0.47;
  } else if (lower.includes("patrick hand")) {
    base = 0.51;
  } else if (lower.includes("nunito")) {
    base = 0.57;
  } else if (lower.includes("comic relief")) {
    base = 0.59;
  } else if (lower.includes("balsamiq")) {
    base = 0.6;
  } else if (lower.includes("shantell")) {
    base = 0.61;
  }

  const weightFactor = weight >= 700 ? 1.06 : weight >= 600 ? 1.03 : 1.0;
  return base * weightFactor;
}

const COMBINING_MARK_RE = /^\p{M}$/u;
const EXTENDED_PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/u;
const graphemeSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/** Splits text into grapheme-safe clusters so combining diacritics and ZWJ emoji stay intact. */
function splitGraphemes(text: string): string[] {
  const nfc = text.normalize("NFC");
  if (graphemeSegmenter) {
    const clusters: string[] = [];
    for (const seg of graphemeSegmenter.segment(nfc)) {
      clusters.push(seg.segment);
    }
    return clusters;
  }
  const clusters: string[] = [];
  for (const ch of nfc) {
    if (COMBINING_MARK_RE.test(ch) && clusters.length > 0) {
      clusters[clusters.length - 1] += ch;
    } else {
      clusters.push(ch);
    }
  }
  return clusters;
}

/**
 * Relative horizontal advance factor for a single grapheme cluster (1.0 = average lowercase glyph).
 * Handles Czech, Slovak, and Polish diacritics accurately via base-letter decomposition.
 */
function graphemeWidthFactor(cluster: string): number {
  if (cluster === " ") return 0.52;
  if (cluster === "\t") return 2.08;
  if (EXTENDED_PICTOGRAPHIC_RE.test(cluster)) return 1.85;

  const first = cluster.charAt(0);
  // Special Latin-extended letters that do not decompose in NFD.
  if (first === "ł") return 0.56;
  if (first === "Ł") return 1.02;
  if (first === "ß") return 1.06;

  const decomposed = first.normalize("NFD");
  const base = decomposed.charAt(0);
  const hasCaronHook = first === "ď" || first === "ť" || first === "ľ" || first === "Ľ";
  const caronExtra = hasCaronHook ? 0.08 : 0;

  switch (base) {
    case "i":
    case "l":
    case "I":
    case "j":
    case "!":
    case "|":
    case ".":
    case ",":
    case ":":
    case ";":
    case "'":
    case "‘":
    case "’":
      return 0.5 + caronExtra;
    case "f":
    case "r":
    case "t":
    case "J":
    case "(":
    case ")":
    case "[":
    case "]":
    case "-":
    case "–":
    case "/":
      return 0.66 + caronExtra;
    case "m":
    case "w":
    case "M":
    case "W":
    case "—":
    case "@":
    case "%":
      return 1.48;
    case "A":
    case "B":
    case "C":
    case "D":
    case "E":
    case "F":
    case "G":
    case "H":
    case "K":
    case "L":
    case "N":
    case "O":
    case "P":
    case "Q":
    case "R":
    case "S":
    case "T":
    case "U":
    case "V":
    case "X":
    case "Y":
    case "Z":
      return 1.18 + caronExtra;
    case "?":
    case "\"":
    case "„":
    case "“":
    case "”":
      return 0.86;
    default:
      if (base >= "0" && base <= "9") return 0.98;
      return 0.98 + caronExtra;
  }
}

function estimateStringWidth(
  str: string,
  fontSize: number,
  fontScale: number,
): number {
  const clusters = splitGraphemes(str);
  let units = 0;
  for (const cluster of clusters) {
    units += graphemeWidthFactor(cluster);
  }
  return units * fontSize * fontScale;
}

function breakLongWordFallback(
  word: string,
  maxWidth: number,
  fontSize: number,
  fontScale: number,
): { chunks: string[]; maxChunkWidth: number } {
  const clusters = splitGraphemes(word);
  const chunks: string[] = [];
  let current = "";
  let currentWidth = 0;
  let maxChunkWidth = 0;

  for (const cluster of clusters) {
    const cw = graphemeWidthFactor(cluster) * fontSize * fontScale;
    if (current.length > 0 && currentWidth + cw > maxWidth) {
      chunks.push(current);
      if (currentWidth > maxChunkWidth) maxChunkWidth = currentWidth;
      current = cluster;
      currentWidth = cw;
    } else {
      current += cluster;
      currentWidth += cw;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
    if (currentWidth > maxChunkWidth) maxChunkWidth = currentWidth;
  }

  return { chunks, maxChunkWidth };
}

function measureLinesFallback(
  text: string,
  maxWidth: number,
  fontSize: number,
  family: string,
  weight: number,
  lineHeight: number,
): InternalMeasurement {
  const normalized = text.replace(/\r\n?/g, "\n");
  if (normalized.length === 0) {
    return { lines: [], width: 0, height: 0, hadWordBreak: false };
  }

  const fontScale = getFontWidthScale(family, weight);
  const spaceWidth = graphemeWidthFactor(" ") * fontSize * fontScale;
  const paragraphs = normalized.split("\n");
  const lines: string[] = [];
  let widest = 0;
  let hadWordBreak = false;

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (trimmed.length === 0) {
      lines.push("");
      continue;
    }

    const words = trimmed.split(/\s+/);
    let currentLine = "";
    let currentWidth = 0;

    for (const word of words) {
      const wordWidth = estimateStringWidth(word, fontSize, fontScale);

      if (wordWidth > maxWidth) {
        hadWordBreak = true;
        if (currentLine.length > 0) {
          lines.push(currentLine);
          if (currentWidth > widest) widest = currentWidth;
          currentLine = "";
          currentWidth = 0;
        }
        const { chunks, maxChunkWidth } = breakLongWordFallback(
          word,
          maxWidth,
          fontSize,
          fontScale,
        );
        if (maxChunkWidth > widest) widest = maxChunkWidth;
        for (let i = 0; i < chunks.length - 1; i++) {
          lines.push(chunks[i]);
        }
        const tail = chunks[chunks.length - 1] ?? "";
        currentLine = tail;
        currentWidth = estimateStringWidth(tail, fontSize, fontScale);
        continue;
      }

      if (currentLine.length === 0) {
        currentLine = word;
        currentWidth = wordWidth;
      } else if (currentWidth + spaceWidth + wordWidth <= maxWidth) {
        currentLine = `${currentLine} ${word}`;
        currentWidth += spaceWidth + wordWidth;
      } else {
        lines.push(currentLine);
        if (currentWidth > widest) widest = currentWidth;
        currentLine = word;
        currentWidth = wordWidth;
      }
    }

    if (currentLine.length > 0) {
      lines.push(currentLine);
      if (currentWidth > widest) widest = currentWidth;
    }
  }

  return {
    lines,
    width: roundMetric(widest),
    height: roundMetric(lines.length * lineHeight),
    hadWordBreak,
  };
}

function measureLinesWithPretext(
  text: string,
  maxWidth: number,
  fontSize: number,
  family: string,
  weight: number,
  lineHeight: number,
): InternalMeasurement | null {
  if (!hasCanvasMeasurementSupport()) {
    return null;
  }

  try {
    const cssFont = formatCssFont(family, fontSize, weight);
    const normalized = text.replace(/\r\n?/g, "\n").normalize("NFC");
    if (normalized.length === 0) {
      return { lines: [], width: 0, height: 0, hadWordBreak: false };
    }

    const prepared = prepareWithSegments(normalized, cssFont, {
      whiteSpace: "pre-wrap",
    });
    const laidOut = layoutWithLines(prepared, maxWidth, lineHeight);
    const lines = laidOut.lines.map((line) => line.text.trimEnd());
    let widest = 0;
    for (const line of laidOut.lines) {
      if (line.width > widest) widest = line.width;
    }

    // Detect if any whitespace-delimited token exceeded maxWidth (forced mid-word wrap).
    let hadWordBreak = false;
    const words = normalized.trim().split(/\s+/).filter(Boolean);
    for (const word of words) {
      const wordPrep = prepareWithSegments(word, cssFont, {
        whiteSpace: "pre-wrap",
      });
      if (measureNaturalWidth(wordPrep) > maxWidth + 0.5) {
        hadWordBreak = true;
        break;
      }
    }

    return {
      lines,
      width: roundMetric(widest),
      height: roundMetric(laidOut.height),
      hadWordBreak,
    };
  } catch {
    return null;
  }
}

function measureLinesInternal(
  text: string,
  maxWidth: number,
  font: { family: string; size: number; weight?: number; lineHeightRatio?: number },
): InternalMeasurement {
  const safeMaxWidth = Math.max(1, Number.isFinite(maxWidth) ? maxWidth : 1);
  const safeSize = Math.max(1, Number.isFinite(font.size) ? font.size : 14);
  const weight = font.weight ?? 400;
  const lineHeightRatio = font.lineHeightRatio ?? DEFAULT_LINE_HEIGHT_RATIO;
  const lineHeight = safeSize * lineHeightRatio;

  const pretextResult = measureLinesWithPretext(
    text,
    safeMaxWidth,
    safeSize,
    font.family,
    weight,
    lineHeight,
  );
  if (pretextResult) {
    return pretextResult;
  }

  return measureLinesFallback(
    text,
    safeMaxWidth,
    safeSize,
    font.family,
    weight,
    lineHeight,
  );
}

/**
 * Measures wrapped lines and total width/height for a given font and maximum width.
 * Uses `@chenglou/pretext` when browser Canvas measurement is available, falling back
 * to a deterministic diacritic-aware estimator in headless Node/test environments.
 */
export function measureTextLines(
  text: string,
  maxWidth: number,
  font: { family: string; size: number; weight?: number; lineHeightRatio?: number },
): { lines: string[]; width: number; height: number } {
  const measured = measureLinesInternal(text, maxWidth, font);
  return {
    lines: measured.lines,
    width: measured.width,
    height: measured.height,
  };
}

/**
 * Fits text inside a bubble's inner `textBox` by choosing the largest font size
 * (up to `preferredFontSize` / `maxFontSize`, down to `minFontSize`) that fits
 * without vertical or horizontal overflow.
 */
export function fitTextInBubble(
  text: string,
  textBox: Rect2D,
  options: TextFitOptions,
): TextFitResult {
  const minFontSize = Math.max(4, options.minFontSize ?? DEFAULT_MIN_FONT_SIZE);
  const rawMax =
    options.maxFontSize ??
    Math.max(DEFAULT_MAX_FONT_SIZE, options.preferredFontSize ?? DEFAULT_MAX_FONT_SIZE);
  const maxFontSize = Math.max(minFontSize, rawMax);
  const startFontSize = clamp(
    options.preferredFontSize ?? maxFontSize,
    minFontSize,
    maxFontSize,
  );
  const lineHeightRatio = options.lineHeightRatio ?? DEFAULT_LINE_HEIGHT_RATIO;
  const fontWeight = options.fontWeight ?? 400;
  const paddingX = Math.max(0, options.paddingX ?? 0);
  const paddingY = Math.max(0, options.paddingY ?? 0);

  const safeBoxWidth = Number.isFinite(textBox.width) ? textBox.width : 0;
  const safeBoxHeight = Number.isFinite(textBox.height) ? textBox.height : 0;
  const availWidth = Math.max(0, safeBoxWidth - paddingX * 2);
  const availHeight = Math.max(0, safeBoxHeight - paddingY * 2);

  if (text.trim().length === 0) {
    return {
      fontSize: roundMetric(startFontSize),
      lineHeight: roundMetric(startFontSize * lineHeightRatio),
      lines: [],
      measuredWidth: 0,
      measuredHeight: 0,
      overflow: false,
    };
  }

  if (availWidth <= 1 || availHeight <= 1) {
    const fallback = measureLinesInternal(text, Math.max(1, availWidth), {
      family: options.fontFamily,
      size: minFontSize,
      weight: fontWeight,
      lineHeightRatio,
    });
    return {
      fontSize: roundMetric(minFontSize),
      lineHeight: roundMetric(minFontSize * lineHeightRatio),
      lines: fallback.lines,
      measuredWidth: fallback.width,
      measuredHeight: fallback.height,
      overflow: true,
    };
  }

  const fitsAt = (size: number): { fits: boolean; m: InternalMeasurement } => {
    const m = measureLinesInternal(text, availWidth, {
      family: options.fontFamily,
      size,
      weight: fontWeight,
      lineHeightRatio,
    });
    const fits =
      !m.hadWordBreak &&
      m.height <= availHeight + 0.5 &&
      m.width <= availWidth + 0.5;
    return { fits, m };
  };

  // Fast path: check preferred/starting font size first.
  const initialCheck = fitsAt(startFontSize);
  if (initialCheck.fits) {
    return {
      fontSize: roundMetric(startFontSize),
      lineHeight: roundMetric(startFontSize * lineHeightRatio),
      lines: initialCheck.m.lines,
      measuredWidth: initialCheck.m.width,
      measuredHeight: initialCheck.m.height,
      overflow: false,
    };
  }

  // Check lower bound; if even minFontSize overflows, return minFontSize with overflow: true.
  const minCheck = fitsAt(minFontSize);
  if (!minCheck.fits) {
    return {
      fontSize: roundMetric(minFontSize),
      lineHeight: roundMetric(minFontSize * lineHeightRatio),
      lines: minCheck.m.lines,
      measuredWidth: minCheck.m.width,
      measuredHeight: minCheck.m.height,
      overflow: true,
    };
  }

  // Binary search in [minFontSize, startFontSize] at 0.5px resolution.
  let low = minFontSize;
  let high = startFontSize;
  let bestSize = minFontSize;
  let bestMeasure = minCheck.m;

  for (let i = 0; i < 12 && high - low > 0.45; i++) {
    const mid = Math.floor(((low + high) / 2) * 2) / 2;
    if (mid <= low) break;
    const check = fitsAt(mid);
    if (check.fits) {
      bestSize = mid;
      bestMeasure = check.m;
      low = mid;
    } else {
      high = mid;
    }
  }

  return {
    fontSize: roundMetric(bestSize),
    lineHeight: roundMetric(bestSize * lineHeightRatio),
    lines: bestMeasure.lines,
    measuredWidth: bestMeasure.width,
    measuredHeight: bestMeasure.height,
    overflow: false,
  };
}

/**
 * Shape-aware convenience wrapper around `fitTextInBubble` that derives appropriate
 * inner margins from the bubble dimensions and variant.
 */
export function fitBubbleText(
  text: string,
  width: number,
  height: number,
  fontFamily: string,
  preferredSize?: number,
  variant: BubbleVariant = "speech",
  fontWeight?: number,
): TextFitResult {
  let ratioX = 0.14;
  let ratioY = 0.16;

  switch (variant) {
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
    case "speech":
    case "whisper":
      ratioX = 0.14;
      ratioY = 0.16;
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

  const safeW = Math.max(1, Number.isFinite(width) ? width : 120);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 64);
  const insetX = clamp(safeW * ratioX, Math.min(2, safeW * 0.1), safeW * 0.42);
  const insetY = clamp(safeH * ratioY, Math.min(2, safeH * 0.1), safeH * 0.42);

  const textBox: Rect2D = {
    x: insetX,
    y: insetY,
    width: Math.max(1, safeW - insetX * 2),
    height: Math.max(1, safeH - insetY * 2),
  };

  return fitTextInBubble(text, textBox, {
    fontFamily,
    fontWeight,
    preferredFontSize: preferredSize,
    maxFontSize: preferredSize ? Math.max(preferredSize, 24) : 24,
    minFontSize: 9,
  });
}
