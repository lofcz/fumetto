import { resolveComicFontStack } from "@/configs/fonts";
import type { ComicSticker, FumettoLocale } from "@/types/comic";

export type GeometricShapeStickerKind =
  | "shape-rect"
  | "shape-circle"
  | "shape-arrow"
  | "shape-curved-arrow"
  | "shape-highlight"
  | "shape-ring"
  | "shape-line";

export type ImageTextCategory = "action" | "titles" | "badges";

export type ImageTextStickerKind =
  // Action & Sound (5)
  | "image-text-impact"
  | "image-text-whoosh"
  | "image-text-pop3d"
  | "image-text-halftone"
  | "image-text-burst"
  // Titles & Story Captions (5)
  | "image-text-hand"
  | "image-text-chapter"
  | "image-text-arched"
  | "image-text-typewriter"
  | "image-text-chalk"
  // Highlights, Stamps & Classroom Badges (4)
  | "image-text-stamp"
  | "image-text-marker"
  | "image-text-ribbon"
  | "image-text-quiz";

export interface ImageTextPresetSpec {
  kind: ImageTextStickerKind;
  category: ImageTextCategory;
  aliases: readonly string[];
  defaultColor: string;
  defaultWidth: number;
  defaultHeight: number;
  fontFamily: string;
  fontWeight: number;
  uppercase: boolean;
  samples: Readonly<Record<FumettoLocale, string>>;
  labels: Readonly<Record<FumettoLocale, string>>;
}

export const MONOSPACE_TYPEWRITER_STACK =
  '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

export const IMAGE_TEXT_PRESET_SPECS: readonly ImageTextPresetSpec[] = [
  // Action & Sound (5)
  {
    kind: "image-text-impact",
    category: "action",
    aliases: ["comic-title", "impact-text", "display-text"],
    defaultColor: "#ef4444",
    defaultWidth: 220,
    defaultHeight: 76,
    fontFamily: "Bangers",
    fontWeight: 400,
    uppercase: true,
    samples: {
      en: "BOOM!",
      cs: "BUM!",
      sk: "BUM!",
      pl: "BUM!",
    },
    labels: {
      en: "Comic impact",
      cs: "Komiksový efekt",
      sk: "Komiksový efekt",
      pl: "Efekt komiksowy",
    },
  },
  {
    kind: "image-text-whoosh",
    category: "action",
    aliases: ["whoosh", "speed-text", "motion-text", "action-whoosh"],
    defaultColor: "#0284c7",
    defaultWidth: 240,
    defaultHeight: 72,
    fontFamily: "Bangers",
    fontWeight: 400,
    uppercase: true,
    samples: {
      en: "WHOOSH!",
      cs: "SVIŠŤ!",
      sk: "SVIŠŤ!",
      pl: "ŚWIST!",
    },
    labels: {
      en: "Speed swoosh",
      cs: "Rychlý pohyb",
      sk: "Rýchly pohyb",
      pl: "Szybki ruch",
    },
  },
  {
    kind: "image-text-pop3d",
    category: "action",
    aliases: ["pop3d", "3d-text", "extruded-text", "retro-3d"],
    defaultColor: "#f59e0b",
    defaultWidth: 232,
    defaultHeight: 78,
    fontFamily: "Bangers",
    fontWeight: 400,
    uppercase: true,
    samples: {
      en: "POW!",
      cs: "PRÁSK!",
      sk: "PRÁSK!",
      pl: "TRZASK!",
    },
    labels: {
      en: "3D Comic Pop",
      cs: "3D komiks",
      sk: "3D komiks",
      pl: "Komiks 3D",
    },
  },
  {
    kind: "image-text-halftone",
    category: "action",
    aliases: ["halftone", "pop-art-text", "benday-text", "retro-pop"],
    defaultColor: "#ec4899",
    defaultWidth: 232,
    defaultHeight: 78,
    fontFamily: "Bangers",
    fontWeight: 400,
    uppercase: true,
    samples: {
      en: "ZAP!",
      cs: "BZZZ!",
      sk: "BZZZ!",
      pl: "BZZZ!",
    },
    labels: {
      en: "Pop Halftone",
      cs: "Pop-art rastr",
      sk: "Pop-art raster",
      pl: "Pop-art raster",
    },
  },
  {
    kind: "image-text-burst",
    category: "action",
    aliases: ["kapow", "burst-text", "starburst-text", "explosion-text"],
    defaultColor: "#ef4444",
    defaultWidth: 236,
    defaultHeight: 112,
    fontFamily: "Bangers",
    fontWeight: 400,
    uppercase: true,
    samples: {
      en: "KAPOW!",
      cs: "RÁNA!",
      sk: "RANA!",
      pl: "ŁUP!",
    },
    labels: {
      en: "Action Burst",
      cs: "Výbuch",
      sk: "Výbuch",
      pl: "Wybuch",
    },
  },
  // Titles & Story Captions (5)
  {
    kind: "image-text-hand",
    category: "titles",
    aliases: ["hand-caption", "floating-text", "image-caption"],
    defaultColor: "#18181b",
    defaultWidth: 210,
    defaultHeight: 58,
    fontFamily: "Shantell Sans Variable",
    fontWeight: 700,
    uppercase: false,
    samples: {
      en: "Meanwhile...",
      cs: "Mezitím...",
      sk: "Medzitým...",
      pl: "Tymczasem...",
    },
    labels: {
      en: "Floating caption",
      cs: "Ruční popisek",
      sk: "Ručný popisok",
      pl: "Odręczny podpis",
    },
  },
  {
    kind: "image-text-chapter",
    category: "titles",
    aliases: ["chapter", "chapter-plaque", "title-card", "cartouche"],
    defaultColor: "#18181b",
    defaultWidth: 228,
    defaultHeight: 62,
    fontFamily: "Nunito Variable",
    fontWeight: 800,
    uppercase: true,
    samples: {
      en: "CHAPTER 1",
      cs: "KAPITOLA 1",
      sk: "KAPITOLA 1",
      pl: "ROZDZIAŁ 1",
    },
    labels: {
      en: "Chapter plaque",
      cs: "Kapitola",
      sk: "Kapitola",
      pl: "Rozdział",
    },
  },
  {
    kind: "image-text-arched",
    category: "titles",
    aliases: ["arched", "arched-text", "curved-title", "arc-title"],
    defaultColor: "#2563eb",
    defaultWidth: 248,
    defaultHeight: 88,
    fontFamily: "Bangers",
    fontWeight: 400,
    uppercase: true,
    samples: {
      en: "ADVENTURE!",
      cs: "DOBRODRUŽSTVÍ!",
      sk: "DOBRODRUŽSTVO!",
      pl: "PRZYGODA!",
    },
    labels: {
      en: "Arched title",
      cs: "Obloukový nadpis",
      sk: "Oblúkový nadpis",
      pl: "Tytuł łukowy",
    },
  },
  {
    kind: "image-text-typewriter",
    category: "titles",
    aliases: ["typewriter", "date-stamp", "location-tag", "archive-label"],
    defaultColor: "#27272a",
    defaultWidth: 224,
    defaultHeight: 52,
    fontFamily: MONOSPACE_TYPEWRITER_STACK,
    fontWeight: 700,
    uppercase: false,
    samples: {
      en: "London, 1989",
      cs: "Praha, 1989",
      sk: "Bratislava, 1989",
      pl: "Kraków, 1989",
    },
    labels: {
      en: "Typewriter tag",
      cs: "Psací stroj",
      sk: "Písací stroj",
      pl: "Maszyna do pisania",
    },
  },
  {
    kind: "image-text-chalk",
    category: "titles",
    aliases: ["chalk", "chalkboard", "slate-note", "blackboard"],
    defaultColor: "#1e293b",
    defaultWidth: 224,
    defaultHeight: 66,
    fontFamily: "Shantell Sans Variable",
    fontWeight: 700,
    uppercase: false,
    samples: {
      en: "Key Idea",
      cs: "Hlavní myšlenka",
      sk: "Hlavná myšlienka",
      pl: "Główna myśl",
    },
    labels: {
      en: "Chalkboard note",
      cs: "Školní tabule",
      sk: "Školská tabuľa",
      pl: "Tablica szkolna",
    },
  },
  // Highlights, Stamps & Classroom Badges (4)
  {
    kind: "image-text-stamp",
    category: "badges",
    aliases: ["stamp-text", "comic-stamp", "badge-text"],
    defaultColor: "#dc2626",
    defaultWidth: 188,
    defaultHeight: 64,
    fontFamily: "Nunito Variable",
    fontWeight: 800,
    uppercase: true,
    samples: {
      en: "TOP SECRET",
      cs: "TAJNÉ",
      sk: "TAJNÉ",
      pl: "TAJNE",
    },
    labels: {
      en: "Comic stamp",
      cs: "Razítko",
      sk: "Pečiatka",
      pl: "Pieczątka",
    },
  },
  {
    kind: "image-text-marker",
    category: "badges",
    aliases: ["marker-text", "highlighter-text", "tip-highlight", "marker-callout"],
    defaultColor: "#fde047",
    defaultWidth: 196,
    defaultHeight: 54,
    fontFamily: "Nunito Variable",
    fontWeight: 800,
    uppercase: true,
    samples: {
      en: "TIP!",
      cs: "POZOR!",
      sk: "POZOR!",
      pl: "UWAGA!",
    },
    labels: {
      en: "Highlighter",
      cs: "Zvýraznění",
      sk: "Zvýraznenie",
      pl: "Zakreślacz",
    },
  },
  {
    kind: "image-text-ribbon",
    category: "badges",
    aliases: ["ribbon-text", "ribbon-banner", "banner-tag", "award-ribbon"],
    defaultColor: "#4f46e5",
    defaultWidth: 224,
    defaultHeight: 60,
    fontFamily: "Nunito Variable",
    fontWeight: 800,
    uppercase: true,
    samples: {
      en: "IMPORTANT",
      cs: "DŮLEŽITÉ",
      sk: "DÔLEŽITÉ",
      pl: "WAŻNE",
    },
    labels: {
      en: "Ribbon banner",
      cs: "Stuha",
      sk: "Stuha",
      pl: "Wstęga",
    },
  },
  {
    kind: "image-text-quiz",
    category: "badges",
    aliases: ["quiz", "quiz-badge", "qa-badge", "question-pill", "classroom-badge"],
    defaultColor: "#16a34a",
    defaultWidth: 184,
    defaultHeight: 50,
    fontFamily: "Nunito Variable",
    fontWeight: 800,
    uppercase: true,
    samples: {
      en: "Q&A",
      cs: "OTÁZKA",
      sk: "OTÁZKA",
      pl: "PYTANIE",
    },
    labels: {
      en: "Quiz badge",
      cs: "Otázka",
      sk: "Otázka",
      pl: "Pytanie",
    },
  },
] as const;

export const IMAGE_TEXT_PRESET_MAP: Readonly<
  Record<ImageTextStickerKind, ImageTextPresetSpec>
> = Object.fromEntries(
  IMAGE_TEXT_PRESET_SPECS.map((spec) => [spec.kind, spec]),
) as Record<ImageTextStickerKind, ImageTextPresetSpec>;

export const GEOMETRIC_SHAPE_KINDS: readonly GeometricShapeStickerKind[] = [
  "shape-rect",
  "shape-circle",
  "shape-arrow",
  "shape-curved-arrow",
  "shape-highlight",
  "shape-ring",
  "shape-line",
] as const;

export const IMAGE_TEXT_KINDS: readonly ImageTextStickerKind[] =
  IMAGE_TEXT_PRESET_SPECS.map((spec) => spec.kind);

const IMAGE_TEXT_SET: ReadonlySet<string> = new Set(IMAGE_TEXT_KINDS);
const BOUNDS_SHAPE_SET: ReadonlySet<string> = new Set([
  "shape-rect",
  "shape-circle",
  "shape-highlight",
  "shape-ring",
  "shape-line",
]);

export function isImageTextKind(kind: string): kind is ImageTextStickerKind {
  return IMAGE_TEXT_SET.has(kind);
}

export function isImageTextStickerKind(
  kind: string,
): kind is ImageTextStickerKind {
  return IMAGE_TEXT_SET.has(kind);
}

export function isBoundsAwareShapeKind(
  kind: string,
): kind is Exclude<
  GeometricShapeStickerKind,
  "shape-arrow" | "shape-curved-arrow"
> {
  return BOUNDS_SHAPE_SET.has(kind);
}

export function getImageTextPresetSpec(
  kind: ImageTextStickerKind,
): ImageTextPresetSpec {
  return IMAGE_TEXT_PRESET_MAP[kind];
}

export function getDefaultImageTextLabel(
  kind: ImageTextStickerKind,
  locale: FumettoLocale = "en",
): string {
  const spec = IMAGE_TEXT_PRESET_MAP[kind];
  return spec.samples[locale] ?? spec.samples.en;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function parseHexRgb(color: string): [number, number, number] | null {
  const trimmed = color.trim();
  if (!trimmed.startsWith("#")) return null;
  const hex = trimmed.slice(1);
  if (hex.length === 3) {
    const r = parseInt(hex[0] + hex[0], 16);
    const g = parseInt(hex[1] + hex[1], 16);
    const b = parseInt(hex[2] + hex[2], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  if (hex.length === 6) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  return null;
}

function isLightHexColor(color: string): boolean {
  const rgb = parseHexRgb(color);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.58;
}

function darkenHexColor(color: string, amount: number): string {
  const rgb = parseHexRgb(color);
  if (!rgb) return "#18181b";
  const factor = clamp(1 - amount, 0, 1);
  const toHex = (v: number) =>
    Math.round(clamp(v * factor, 0, 255))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`;
}

function isCyanishHexColor(color: string): boolean {
  const rgb = parseHexRgb(color);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  return r < 95 && g > 140 && b > 165;
}

function buildStarburstPolygon(
  width: number,
  height: number,
  scaleX: number,
  scaleY: number,
): Array<[number, number]> {
  const cx = width / 2;
  const cy = height / 2;
  const rx = Math.max(8, (width / 2 - 3) * scaleX);
  const ry = Math.max(8, (height / 2 - 3) * scaleY);
  const spikeCount = 16;
  const outerMods = [
    1.0, 0.9, 0.98, 0.88, 1.0, 0.92, 0.97, 0.89, 1.0, 0.91, 0.96, 0.88, 1.0,
    0.9, 0.97, 0.91,
  ];
  const innerMods = [
    0.66, 0.61, 0.65, 0.6, 0.67, 0.62, 0.65, 0.61, 0.66, 0.62, 0.65, 0.6, 0.67,
    0.61, 0.64, 0.62,
  ];
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < spikeCount * 2; i++) {
    const angle = (i * Math.PI) / spikeCount - Math.PI / 2;
    const isOuter = i % 2 === 0;
    const idx = Math.floor(i / 2);
    const mod = isOuter ? outerMods[idx] : innerMods[idx];
    pts.push([
      round2(cx + Math.cos(angle) * rx * mod),
      round2(cy + Math.sin(angle) * ry * mod),
    ]);
  }
  return pts;
}

function formatPointsAttr(points: ReadonlyArray<readonly [number, number]>): string {
  return points.map(([x, y]) => `${round2(x)},${round2(y)}`).join(" ");
}

export interface ImageTextLayoutSpec {
  kind: ImageTextStickerKind;
  lines: string[];
  fontFamily: string;
  fontStack: string;
  fontSize: number;
  lineHeight: number;
  fontWeight: number;
  fontStyle?: "normal" | "italic";
  letterSpacing: number;
  tiltDeg: number;
  skewXDeg?: number;
  textOffsetX?: number;
  textOffsetY?: number;
  fillColor: string;
  inlineEditorColor: string;
  outerHaloColor?: string;
  outerHaloWidth: number;
  innerStrokeColor?: string;
  innerStrokeWidth: number;
  dropShadow?: {
    dx: number;
    dy: number;
    color: string;
    opacity: number;
  };
  extrusion?: {
    steps: number;
    dxPerStep: number;
    dyPerStep: number;
    color: string;
    strokeWidth: number;
  };
  speedStreaks?: Array<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    width: number;
    color: string;
    opacity: number;
  }>;
  halftone?: {
    dots: Array<{ cx: number; cy: number; r: number }>;
    dotColor: string;
    dotOpacity: number;
    offsetColor: string;
    offsetDx: number;
    offsetDy: number;
  };
  burst?: {
    outerPoints: Array<[number, number]>;
    innerPoints: Array<[number, number]>;
    outerFill: string;
    innerFill: string;
    strokeColor: string;
    strokeWidth: number;
  };
  arched?: {
    x1: number;
    y1: number;
    cx: number;
    cy: number;
    x2: number;
    y2: number;
    pathD: string;
    accentRuleD: string;
    accentColor: string;
  };
  chapterFrame?: {
    x: number;
    y: number;
    width: number;
    height: number;
    rx: number;
    bgFill: string;
    borderColor: string;
    outerStrokeWidth: number;
    innerInset: number;
    innerStrokeWidth: number;
    cornerDots: Array<{ cx: number; cy: number; r: number }>;
  };
  typewriterCard?: {
    x: number;
    y: number;
    width: number;
    height: number;
    bgFill: string;
    borderColor: string;
    ruleColor: string;
    ruleY: number;
    ruleX1: number;
    ruleX2: number;
    tickXLeft: number;
    tickXRight: number;
  };
  chalkCard?: {
    x: number;
    y: number;
    width: number;
    height: number;
    rx: number;
    bgFill: string;
    outerBorderColor: string;
    innerInset: number;
    innerBorderColor: string;
    innerOpacity: number;
    underlineY: number;
    underlineX1: number;
    underlineX2: number;
    underlineColor: string;
  };
  stampFrame?: {
    x: number;
    y: number;
    width: number;
    height: number;
    rx: number;
    borderColor: string;
    bgFill: string;
    outerStrokeWidth: number;
    innerInset: number;
    innerStrokeWidth: number;
  };
  markerSweep?: {
    polygonPoints: Array<[number, number]>;
    highlightLine: { x1: number; y1: number; x2: number; y2: number };
    fillColor: string;
    fillOpacity: number;
    coloringBorderColor?: string;
  };
  ribbonBanner?: {
    leftTailPoints: Array<[number, number]>;
    rightTailPoints: Array<[number, number]>;
    leftFoldPoints: Array<[number, number]>;
    rightFoldPoints: Array<[number, number]>;
    centerRect: { x: number; y: number; width: number; height: number; rx: number };
    fillColor: string;
    tailFillColor: string;
    foldFillColor: string;
    strokeColor: string;
    strokeWidth: number;
  };
  quizPill?: {
    x: number;
    y: number;
    width: number;
    height: number;
    rx: number;
    bgFill: string;
    borderColor: string;
    strokeWidth: number;
    dotCx: number;
    dotCy: number;
    dotR: number;
    dotColor: string;
  };
}

/**
 * Computes crisp deterministic comic image-text lettering layout shared 1:1
 * across `StickerLayer` (SVG), `TextPoolPopover` miniature specimens,
 * Canvas2D export, and standalone SVG export.
 */
export function computeImageTextLayout(
  kind: ImageTextStickerKind,
  width: number,
  height: number,
  color?: string,
  rawLabel?: string,
  coloringMode = false,
): ImageTextLayoutSpec {
  const safeW = Math.max(36, width);
  const safeH = Math.max(24, height);
  const spec = IMAGE_TEXT_PRESET_MAP[kind];
  const baseText =
    rawLabel && rawLabel.trim().length > 0
      ? rawLabel.trim()
      : getDefaultImageTextLabel(kind);

  const formattedText = spec.uppercase ? baseText.toUpperCase() : baseText;

  const lines = formattedText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    lines.push(getDefaultImageTextLabel(kind));
  }

  const longestLineChars = Math.max(...lines.map((l) => l.length), 1);

  if (kind === "image-text-impact") {
    const fontFamily = "Bangers";
    const fontStack = resolveComicFontStack(fontFamily);
    const maxByHeight = (safeH * 0.78) / Math.max(1, lines.length * 1.06);
    const maxByWidth = (safeW * 0.88) / Math.max(2.5, longestLineChars * 0.56);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 12, 96));
    const fillColor = coloringMode ? "#ffffff" : color || spec.defaultColor;

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.08),
      fontWeight: 400,
      letterSpacing: round2(fontSize * 0.045),
      tiltDeg: -3,
      fillColor,
      inlineEditorColor: "#18181b",
      outerHaloColor: "#ffffff",
      outerHaloWidth: round2(clamp(fontSize * 0.24, 4.5, 16)),
      innerStrokeColor: "#18181b",
      innerStrokeWidth: round2(clamp(fontSize * 0.11, 2, 7.5)),
      dropShadow: coloringMode
        ? undefined
        : {
            dx: round2(clamp(fontSize * 0.075, 1.8, 5)),
            dy: round2(clamp(fontSize * 0.085, 2, 5.5)),
            color: "#18181b",
            opacity: 0.85,
          },
    };
  }

  if (kind === "image-text-whoosh") {
    const fontFamily = "Bangers";
    const fontStack = resolveComicFontStack(fontFamily);
    const maxByHeight = (safeH * 0.74) / Math.max(1, lines.length * 1.08);
    const maxByWidth = (safeW * 0.78) / Math.max(2.8, longestLineChars * 0.56);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 12, 86));
    const fillColor = coloringMode ? "#ffffff" : color || spec.defaultColor;
    const streakColor = coloringMode ? "#18181b" : color || spec.defaultColor;
    const streakYFracs = [0.22, 0.36, 0.5, 0.64, 0.78];
    const streakLengths = [0.46, 0.58, 0.52, 0.62, 0.42];
    const streakStarts = [0.06, 0.02, 0.09, 0.03, 0.11];

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.08),
      fontWeight: 400,
      letterSpacing: round2(fontSize * 0.045),
      tiltDeg: -2,
      skewXDeg: -14,
      textOffsetX: round2(safeW * 0.055),
      fillColor,
      inlineEditorColor: "#18181b",
      outerHaloColor: "#ffffff",
      outerHaloWidth: round2(clamp(fontSize * 0.22, 4, 13)),
      innerStrokeColor: "#18181b",
      innerStrokeWidth: round2(clamp(fontSize * 0.1, 1.8, 6.5)),
      speedStreaks: streakYFracs.map((yf, idx) => ({
        x1: round2(safeW * streakStarts[idx]),
        y1: round2(safeH * yf),
        x2: round2(safeW * (streakStarts[idx] + streakLengths[idx])),
        y2: round2(safeH * yf),
        width: round2(clamp(safeH * (idx % 2 === 0 ? 0.045 : 0.03), 1.4, 3.6)),
        color: idx % 2 === 1 ? "#18181b" : streakColor,
        opacity: idx % 2 === 1 ? 0.28 : 0.62,
      })),
    };
  }

  if (kind === "image-text-pop3d") {
    const fontFamily = "Bangers";
    const fontStack = resolveComicFontStack(fontFamily);
    const maxByHeight = (safeH * 0.74) / Math.max(1, lines.length * 1.06);
    const maxByWidth = (safeW * 0.84) / Math.max(2.5, longestLineChars * 0.56);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 12, 90));
    const fillColor = coloringMode ? "#ffffff" : color || spec.defaultColor;
    const steps = 5;
    const dxPerStep = round2(clamp(fontSize * 0.032, 0.75, 1.7));
    const dyPerStep = round2(clamp(fontSize * 0.038, 0.85, 2.0));
    const innerStrokeWidth = round2(clamp(fontSize * 0.095, 1.8, 6));

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.08),
      fontWeight: 400,
      letterSpacing: round2(fontSize * 0.05),
      tiltDeg: -2.5,
      textOffsetX: round2(-steps * dxPerStep * 0.35),
      textOffsetY: round2(-steps * dyPerStep * 0.35),
      fillColor,
      inlineEditorColor: "#18181b",
      outerHaloColor: "#ffffff",
      outerHaloWidth: round2(clamp(fontSize * 0.16, 3.5, 10)),
      innerStrokeColor: "#18181b",
      innerStrokeWidth,
      extrusion: {
        steps,
        dxPerStep,
        dyPerStep,
        color: "#18181b",
        strokeWidth: innerStrokeWidth,
      },
    };
  }

  if (kind === "image-text-halftone") {
    const fontFamily = "Bangers";
    const fontStack = resolveComicFontStack(fontFamily);
    const maxByHeight = (safeH * 0.74) / Math.max(1, lines.length * 1.06);
    const maxByWidth = (safeW * 0.84) / Math.max(2.5, longestLineChars * 0.56);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 12, 90));
    const fillColor = coloringMode ? "#ffffff" : color || spec.defaultColor;
    const offsetColor = coloringMode
      ? "#18181b"
      : isCyanishHexColor(fillColor)
        ? "#facc15"
        : "#06b6d4";

    const cols = clamp(Math.round(safeW / 16), 7, 13);
    const rows = 4;
    const xStart = safeW * 0.14;
    const xSpan = safeW * 0.76;
    const yStart = safeH * 0.32;
    const ySpan = safeH * 0.54;
    const dots: Array<{ cx: number; cy: number; r: number }> = [];
    for (let r = 0; r < rows; r++) {
      const yFrac = rows > 1 ? r / (rows - 1) : 0.5;
      const cy = round2(yStart + yFrac * ySpan);
      const radius = round2(clamp(safeH * (0.02 + yFrac * 0.022), 1.1, 3.1));
      const rowOffset = r % 2 === 1 ? xSpan / (cols * 2) : 0;
      for (let c = 0; c < cols; c++) {
        const cx = round2(xStart + (c / Math.max(1, cols - 1)) * xSpan + rowOffset);
        if (cx <= safeW * 0.94) {
          dots.push({ cx, cy, r: radius });
        }
      }
    }

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.08),
      fontWeight: 400,
      letterSpacing: round2(fontSize * 0.045),
      tiltDeg: -2,
      fillColor,
      inlineEditorColor: "#18181b",
      outerHaloColor: "#ffffff",
      outerHaloWidth: round2(clamp(fontSize * 0.2, 4, 12)),
      innerStrokeColor: "#18181b",
      innerStrokeWidth: round2(clamp(fontSize * 0.1, 1.8, 6.5)),
      halftone: {
        dots,
        dotColor: coloringMode ? "#18181b" : offsetColor,
        dotOpacity: coloringMode ? 0.22 : 0.42,
        offsetColor,
        offsetDx: round2(clamp(fontSize * 0.095, 2.2, 5.5)),
        offsetDy: round2(clamp(fontSize * 0.095, 2.2, 5.5)),
      },
    };
  }

  if (kind === "image-text-burst") {
    const fontFamily = "Bangers";
    const fontStack = resolveComicFontStack(fontFamily);
    const maxByHeight = (safeH * 0.46) / Math.max(1, lines.length * 1.08);
    const maxByWidth = (safeW * 0.62) / Math.max(2.6, longestLineChars * 0.56);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 11, 72));
    const fillColor = coloringMode ? "#ffffff" : color || spec.defaultColor;

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.06),
      fontWeight: 400,
      letterSpacing: round2(fontSize * 0.04),
      tiltDeg: -5,
      fillColor,
      inlineEditorColor: "#18181b",
      outerHaloColor: "#ffffff",
      outerHaloWidth: round2(clamp(fontSize * 0.24, 4, 13)),
      innerStrokeColor: "#18181b",
      innerStrokeWidth: round2(clamp(fontSize * 0.1, 1.8, 6)),
      burst: {
        outerPoints: buildStarburstPolygon(safeW, safeH, 1, 1),
        innerPoints: buildStarburstPolygon(safeW, safeH, 0.74, 0.72),
        outerFill: coloringMode ? "#ffffff" : "#f97316",
        innerFill: coloringMode ? "#ffffff" : "#fef08a",
        strokeColor: "#18181b",
        strokeWidth: round2(clamp(Math.min(safeW, safeH) * 0.03, 1.8, 3)),
      },
    };
  }

  if (kind === "image-text-hand") {
    const fontFamily = "Shantell Sans Variable";
    const fontStack = resolveComicFontStack(fontFamily);
    const maxByHeight = (safeH * 0.72) / Math.max(1, lines.length * 1.24);
    const maxByWidth = (safeW * 0.9) / Math.max(3, longestLineChars * 0.58);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 11, 56));
    const fillColor = coloringMode ? "#000000" : color || spec.defaultColor;

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.24),
      fontWeight: 700,
      letterSpacing: 0,
      tiltDeg: 0,
      fillColor,
      inlineEditorColor: fillColor,
      outerHaloColor: "#ffffff",
      outerHaloWidth: round2(clamp(fontSize * 0.26, 4.5, 12)),
      innerStrokeWidth: 0,
    };
  }

  if (kind === "image-text-chapter") {
    const fontFamily = "Nunito Variable";
    const fontStack = resolveComicFontStack(fontFamily);
    const inset = 3;
    const innerInset = clamp(Math.min(safeW, safeH) * 0.09, 3.5, 6);
    const padX = Math.max(12, safeW * 0.11);
    const padY = Math.max(8, safeH * 0.2);
    const innerW = Math.max(24, safeW - padX * 2);
    const innerH = Math.max(14, safeH - padY * 2);
    const maxByHeight = innerH / Math.max(1, lines.length * 1.18);
    const maxByWidth = innerW / Math.max(3, longestLineChars * 0.72);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 10, 42));
    const inkColor = coloringMode ? "#000000" : color || spec.defaultColor;
    const frameW = Math.max(12, safeW - inset * 2);
    const frameH = Math.max(12, safeH - inset * 2);
    const dotInset = inset + innerInset + 4;
    const dotR = round2(clamp(Math.min(safeW, safeH) * 0.025, 1.2, 2.2));

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.16),
      fontWeight: 800,
      letterSpacing: round2(fontSize * 0.1),
      tiltDeg: 0,
      fillColor: inkColor,
      inlineEditorColor: inkColor,
      outerHaloWidth: 0,
      innerStrokeWidth: 0,
      chapterFrame: {
        x: inset,
        y: inset,
        width: frameW,
        height: frameH,
        rx: 3,
        bgFill: coloringMode ? "#ffffff" : "#fffbeb",
        borderColor: inkColor,
        outerStrokeWidth: round2(clamp(Math.min(safeW, safeH) * 0.036, 1.8, 2.6)),
        innerInset: round2(innerInset),
        innerStrokeWidth: 1,
        cornerDots: [
          { cx: round2(dotInset), cy: round2(dotInset), r: dotR },
          { cx: round2(safeW - dotInset), cy: round2(dotInset), r: dotR },
          { cx: round2(dotInset), cy: round2(safeH - dotInset), r: dotR },
          { cx: round2(safeW - dotInset), cy: round2(safeH - dotInset), r: dotR },
        ],
      },
    };
  }

  if (kind === "image-text-arched") {
    const fontFamily = "Bangers";
    const fontStack = resolveComicFontStack(fontFamily);
    const singleLine = lines.join(" ");
    const maxByHeight = safeH * 0.56;
    const maxByWidth = (safeW * 0.88) / Math.max(3, singleLine.length * 0.54);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 11, 72));
    const fillColor = coloringMode ? "#ffffff" : color || spec.defaultColor;

    const x1 = round2(safeW * 0.06);
    const x2 = round2(safeW * 0.94);
    const cx = round2(safeW * 0.5);
    const yBase = round2(safeH * 0.8);
    const yCtrl = round2(safeH * 0.14);
    const ruleX1 = round2(safeW * 0.18);
    const ruleX2 = round2(safeW * 0.82);
    const ruleYBase = round2(safeH * 0.9);
    const ruleYCtrl = round2(safeH * 0.52);

    return {
      kind,
      lines: [singleLine],
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.08),
      fontWeight: 400,
      letterSpacing: round2(fontSize * 0.045),
      tiltDeg: 0,
      fillColor,
      inlineEditorColor: "#18181b",
      outerHaloColor: "#ffffff",
      outerHaloWidth: round2(clamp(fontSize * 0.22, 4, 12)),
      innerStrokeColor: "#18181b",
      innerStrokeWidth: round2(clamp(fontSize * 0.1, 1.8, 6)),
      arched: {
        x1,
        y1: yBase,
        cx,
        cy: yCtrl,
        x2,
        y2: yBase,
        pathD: `M ${x1} ${yBase} Q ${cx} ${yCtrl} ${x2} ${yBase}`,
        accentRuleD: `M ${ruleX1} ${ruleYBase} Q ${cx} ${ruleYCtrl} ${ruleX2} ${ruleYBase}`,
        accentColor: coloringMode ? "#18181b" : color || spec.defaultColor,
      },
    };
  }

  if (kind === "image-text-typewriter") {
    const fontFamily = MONOSPACE_TYPEWRITER_STACK;
    const fontStack = MONOSPACE_TYPEWRITER_STACK;
    const padX = Math.max(12, safeW * 0.1);
    const padY = Math.max(7, safeH * 0.2);
    const innerW = Math.max(24, safeW - padX * 2);
    const innerH = Math.max(14, safeH - padY * 2);
    const maxByHeight = innerH / Math.max(1, lines.length * 1.24);
    const maxByWidth = innerW / Math.max(3, longestLineChars * 0.66);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 10, 36));
    const inkColor = coloringMode ? "#000000" : color || spec.defaultColor;
    const cardInset = 3;

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.22),
      fontWeight: 700,
      letterSpacing: round2(fontSize * 0.04),
      tiltDeg: 0,
      textOffsetY: round2(-safeH * 0.04),
      fillColor: inkColor,
      inlineEditorColor: inkColor,
      outerHaloWidth: 0,
      innerStrokeWidth: 0,
      typewriterCard: {
        x: cardInset,
        y: cardInset,
        width: round2(Math.max(12, safeW - cardInset * 2)),
        height: round2(Math.max(12, safeH - cardInset * 2)),
        bgFill: coloringMode ? "#ffffff" : "#fafaf9",
        borderColor: coloringMode ? "#000000" : "#3f3f46",
        ruleColor: inkColor,
        ruleY: round2(safeH - cardInset - Math.max(5.5, safeH * 0.15)),
        ruleX1: round2(cardInset + Math.max(8, safeW * 0.07)),
        ruleX2: round2(safeW - cardInset - Math.max(8, safeW * 0.07)),
        tickXLeft: round2(cardInset + 4.5),
        tickXRight: round2(safeW - cardInset - 4.5),
      },
    };
  }

  if (kind === "image-text-chalk") {
    const fontFamily = "Shantell Sans Variable";
    const fontStack = resolveComicFontStack(fontFamily);
    const padX = Math.max(12, safeW * 0.11);
    const padY = Math.max(8, safeH * 0.19);
    const innerW = Math.max(24, safeW - padX * 2);
    const innerH = Math.max(14, safeH - padY * 2);
    const maxByHeight = innerH / Math.max(1, lines.length * 1.22);
    const maxByWidth = innerW / Math.max(3, longestLineChars * 0.62);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 10, 44));
    const boardFill = coloringMode ? "#ffffff" : color || spec.defaultColor;
    const isLightBoard = coloringMode || isLightHexColor(boardFill);
    const textColor = coloringMode
      ? "#000000"
      : isLightBoard
        ? "#18181b"
        : "#f8fafc";
    const cardInset = 3;

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.2),
      fontWeight: 700,
      letterSpacing: 0,
      tiltDeg: -1,
      textOffsetY: round2(-safeH * 0.03),
      fillColor: textColor,
      inlineEditorColor: textColor,
      outerHaloWidth: 0,
      innerStrokeWidth: 0,
      chalkCard: {
        x: cardInset,
        y: cardInset,
        width: round2(Math.max(12, safeW - cardInset * 2)),
        height: round2(Math.max(12, safeH - cardInset * 2)),
        rx: round2(Math.min(8, safeH * 0.16)),
        bgFill: boardFill,
        outerBorderColor: coloringMode ? "#000000" : "#0f172a",
        innerInset: 4.5,
        innerBorderColor: isLightBoard ? "#18181b" : "#f8fafc",
        innerOpacity: isLightBoard ? 0.35 : 0.42,
        underlineY: round2(safeH - cardInset - Math.max(6.5, safeH * 0.16)),
        underlineX1: round2(safeW * 0.24),
        underlineX2: round2(safeW * 0.76),
        underlineColor: isLightBoard ? "#18181b" : "#fde047",
      },
    };
  }

  if (kind === "image-text-marker") {
    const fontFamily = "Nunito Variable";
    const fontStack = resolveComicFontStack(fontFamily);
    const padX = Math.max(12, safeW * 0.11);
    const padY = Math.max(6, safeH * 0.18);
    const innerW = Math.max(24, safeW - padX * 2);
    const innerH = Math.max(14, safeH - padY * 2);
    const maxByHeight = innerH / Math.max(1, lines.length * 1.18);
    const maxByWidth = innerW / Math.max(2.6, longestLineChars * 0.66);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 11, 46));
    const markerColor = coloringMode ? "#ffffff" : color || spec.defaultColor;
    const textColor = coloringMode
      ? "#000000"
      : isLightHexColor(markerColor)
        ? "#18181b"
        : "#ffffff";
    const slant = clamp(safeW * 0.045, 5, 11);
    const topY = round2(safeH * 0.14);
    const botY = round2(safeH * 0.86);

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.16),
      fontWeight: 800,
      letterSpacing: round2(fontSize * 0.05),
      tiltDeg: -1.5,
      fillColor: textColor,
      inlineEditorColor: textColor,
      outerHaloWidth: 0,
      innerStrokeWidth: 0,
      markerSweep: {
        polygonPoints: [
          [round2(slant + 2), round2(topY + 1.5)],
          [round2(safeW - 2), round2(topY - 1.5)],
          [round2(safeW - slant - 2), round2(botY - 1.5)],
          [round2(2), round2(botY + 1.5)],
        ],
        highlightLine: {
          x1: round2(slant + 8),
          y1: round2(topY + (botY - topY) * 0.24),
          x2: round2(safeW - slant - 6),
          y2: round2(topY + (botY - topY) * 0.18),
        },
        fillColor: markerColor,
        fillOpacity: coloringMode ? 1 : 0.9,
        coloringBorderColor: coloringMode ? "#000000" : undefined,
      },
    };
  }

  if (kind === "image-text-ribbon") {
    const fontFamily = "Nunito Variable";
    const fontStack = resolveComicFontStack(fontFamily);
    const tailW = round2(clamp(safeW * 0.13, 14, 28));
    const foldDrop = round2(clamp(safeH * 0.12, 4, 8));
    const centerX = round2(tailW * 0.76);
    const centerY = 3;
    const centerW = round2(Math.max(24, safeW - centerX * 2));
    const centerH = round2(Math.max(18, safeH - centerY - foldDrop - 3));
    const tailY = round2(centerY + foldDrop);
    const tailH = round2(Math.max(14, centerH - 1));
    const notchDepth = round2(tailW * 0.44);

    const innerW = Math.max(20, centerW - 16);
    const innerH = Math.max(12, centerH - 10);
    const maxByHeight = innerH / Math.max(1, lines.length * 1.18);
    const maxByWidth = innerW / Math.max(3, longestLineChars * 0.68);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 10, 40));

    const bannerFill = coloringMode ? "#ffffff" : color || spec.defaultColor;
    const textColor = coloringMode
      ? "#000000"
      : isLightHexColor(bannerFill)
        ? "#18181b"
        : "#ffffff";
    const foldInset = round2(Math.min(10, tailW * 0.42));

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.14),
      fontWeight: 800,
      letterSpacing: round2(fontSize * 0.06),
      tiltDeg: 0,
      textOffsetY: round2(centerY + centerH / 2 - safeH / 2),
      fillColor: textColor,
      inlineEditorColor: textColor,
      outerHaloWidth: 0,
      innerStrokeWidth: 0,
      ribbonBanner: {
        leftTailPoints: [
          [2, tailY],
          [round2(centerX + foldInset), tailY],
          [round2(centerX + foldInset), round2(tailY + tailH)],
          [2, round2(tailY + tailH)],
          [round2(2 + notchDepth), round2(tailY + tailH / 2)],
        ],
        rightTailPoints: [
          [round2(safeW - 2), tailY],
          [round2(safeW - centerX - foldInset), tailY],
          [round2(safeW - centerX - foldInset), round2(tailY + tailH)],
          [round2(safeW - 2), round2(tailY + tailH)],
          [round2(safeW - 2 - notchDepth), round2(tailY + tailH / 2)],
        ],
        leftFoldPoints: [
          [centerX, round2(centerY + centerH)],
          [round2(centerX + foldInset), round2(centerY + centerH)],
          [round2(centerX + foldInset), round2(tailY + tailH)],
        ],
        rightFoldPoints: [
          [round2(centerX + centerW), round2(centerY + centerH)],
          [round2(centerX + centerW - foldInset), round2(centerY + centerH)],
          [round2(centerX + centerW - foldInset), round2(tailY + tailH)],
        ],
        centerRect: {
          x: centerX,
          y: centerY,
          width: centerW,
          height: centerH,
          rx: 3,
        },
        fillColor: bannerFill,
        tailFillColor: coloringMode ? "#ffffff" : darkenHexColor(bannerFill, 0.16),
        foldFillColor: coloringMode ? "#e4e4e7" : darkenHexColor(bannerFill, 0.36),
        strokeColor: "#18181b",
        strokeWidth: round2(clamp(Math.min(safeW, safeH) * 0.032, 1.6, 2.4)),
      },
    };
  }

  if (kind === "image-text-quiz") {
    const fontFamily = "Nunito Variable";
    const fontStack = resolveComicFontStack(fontFamily);
    const inset = 3;
    const pillW = round2(Math.max(24, safeW - inset * 2));
    const pillH = round2(Math.max(18, safeH - inset * 2));
    const dotR = round2(clamp(pillH * 0.16, 3.5, 7.5));
    const dotCx = round2(inset + Math.max(dotR * 2.2, pillH * 0.48));
    const dotCy = round2(safeH / 2);
    const accentColor = coloringMode ? "#000000" : color || spec.defaultColor;

    const textAvailW = Math.max(20, pillW - dotR * 5.2 - 14);
    const textAvailH = Math.max(12, pillH - 10);
    const maxByHeight = textAvailH / Math.max(1, lines.length * 1.18);
    const maxByWidth = textAvailW / Math.max(2.4, longestLineChars * 0.68);
    const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 10, 38));

    return {
      kind,
      lines,
      fontFamily,
      fontStack,
      fontSize,
      lineHeight: round2(fontSize * 1.15),
      fontWeight: 800,
      letterSpacing: round2(fontSize * 0.06),
      tiltDeg: 0,
      textOffsetX: round2(dotR * 1.15),
      fillColor: coloringMode ? "#000000" : "#18181b",
      inlineEditorColor: "#18181b",
      outerHaloWidth: 0,
      innerStrokeWidth: 0,
      quizPill: {
        x: inset,
        y: inset,
        width: pillW,
        height: pillH,
        rx: round2(pillH / 2),
        bgFill: "#ffffff",
        borderColor: accentColor,
        strokeWidth: round2(clamp(pillH * 0.055, 1.8, 2.8)),
        dotCx,
        dotCy,
        dotR,
        dotColor: accentColor,
      },
    };
  }

  // image-text-stamp (default fallback & backwards-compatible)
  const fontFamily = "Nunito Variable";
  const fontStack = resolveComicFontStack(fontFamily);
  const padX = Math.max(10, safeW * 0.1);
  const padY = Math.max(8, safeH * 0.18);
  const innerW = Math.max(24, safeW - padX * 2);
  const innerH = Math.max(16, safeH - padY * 2);
  const maxByHeight = innerH / Math.max(1, lines.length * 1.18);
  const maxByWidth = innerW / Math.max(3, longestLineChars * 0.68);
  const fontSize = Math.round(clamp(Math.min(maxByHeight, maxByWidth), 10, 48));
  const stampColor = coloringMode ? "#000000" : color || spec.defaultColor;
  const frameInset = 3;

  return {
    kind,
    lines,
    fontFamily,
    fontStack,
    fontSize,
    lineHeight: round2(fontSize * 1.16),
    fontWeight: 800,
    letterSpacing: round2(fontSize * 0.08),
    tiltDeg: -4,
    fillColor: stampColor,
    inlineEditorColor: stampColor,
    outerHaloWidth: 0,
    innerStrokeWidth: 0,
    stampFrame: {
      x: frameInset,
      y: frameInset,
      width: Math.max(12, safeW - frameInset * 2),
      height: Math.max(12, safeH - frameInset * 2),
      rx: Math.min(8, safeH * 0.18),
      borderColor: stampColor,
      bgFill: coloringMode ? "#ffffff" : "rgba(255, 255, 255, 0.84)",
      outerStrokeWidth: 3,
      innerInset: 4.5,
      innerStrokeWidth: 1.25,
    },
  };
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  rx: number,
): void {
  const r = Math.min(rx, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function tracePolygon(
  ctx: CanvasRenderingContext2D,
  points: ReadonlyArray<readonly [number, number]>,
  offsetX = 0,
  offsetY = 0,
): void {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(offsetX + points[0][0], offsetY + points[0][1]);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(offsetX + points[i][0], offsetY + points[i][1]);
  }
  ctx.closePath();
}

function sampleQuadBezier(
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
  t: number,
): { x: number; y: number; angle: number } {
  const mt = 1 - t;
  const x = mt * mt * x1 + 2 * mt * t * cx + t * t * x2;
  const y = mt * mt * y1 + 2 * mt * t * cy + t * t * y2;
  const dx = 2 * mt * (cx - x1) + 2 * t * (x2 - cx);
  const dy = 2 * mt * (cy - y1) + 2 * t * (y2 - cy);
  return { x, y, angle: Math.atan2(dy, dx) };
}

function drawArchedTextOnCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  layout: ImageTextLayoutSpec,
  offsetX: number,
  offsetY: number,
): void {
  const arc = layout.arched;
  if (!arc || !text) return;

  const samples = 64;
  const lut: Array<{ t: number; dist: number; x: number; y: number; angle: number }> = [];
  let accum = 0;
  let prevX = arc.x1;
  let prevY = arc.y1;

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const pt = sampleQuadBezier(arc.x1, arc.y1, arc.cx, arc.cy, arc.x2, arc.y2, t);
    if (i > 0) {
      accum += Math.hypot(pt.x - prevX, pt.y - prevY);
    }
    lut.push({ t, dist: accum, x: pt.x, y: pt.y, angle: pt.angle });
    prevX = pt.x;
    prevY = pt.y;
  }

  const totalArcLen = Math.max(1, accum);
  const chars = Array.from(text);
  const widths = chars.map((ch) => {
    const measured =
      typeof ctx.measureText === "function" ? ctx.measureText(ch).width : 0;
    return measured > 0 ? measured : layout.fontSize * 0.54;
  });
  const totalTextWidth =
    widths.reduce((acc, w) => acc + w, 0) +
    Math.max(0, chars.length - 1) * layout.letterSpacing;

  const findPointAtDistance = (targetDist: number) => {
    const clamped = clamp(targetDist, 0, totalArcLen);
    for (let i = 1; i < lut.length; i++) {
      if (lut[i].dist >= clamped) {
        const prev = lut[i - 1];
        const curr = lut[i];
        const span = Math.max(1e-4, curr.dist - prev.dist);
        const frac = (clamped - prev.dist) / span;
        const t = prev.t + frac * (curr.t - prev.t);
        return sampleQuadBezier(arc.x1, arc.y1, arc.cx, arc.cy, arc.x2, arc.y2, t);
      }
    }
    const last = lut[lut.length - 1];
    return { x: last.x, y: last.y, angle: last.angle };
  };

  let cursor = (totalArcLen - totalTextWidth) / 2;

  const drawPass = (mode: "halo" | "stroke" | "fill") => {
    cursor = (totalArcLen - totalTextWidth) / 2;
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const w = widths[i];
      const pt = findPointAtDistance(cursor + w / 2);
      ctx.save();
      ctx.translate(offsetX + pt.x, offsetY + pt.y);
      ctx.rotate(pt.angle);
      if (mode === "halo" && layout.outerHaloColor && layout.outerHaloWidth > 0) {
        ctx.strokeStyle = layout.outerHaloColor;
        ctx.lineWidth = layout.outerHaloWidth;
        ctx.strokeText(ch, 0, 0);
      } else if (
        mode === "stroke" &&
        layout.innerStrokeColor &&
        layout.innerStrokeWidth > 0
      ) {
        ctx.strokeStyle = layout.innerStrokeColor;
        ctx.lineWidth = layout.innerStrokeWidth;
        ctx.strokeText(ch, 0, 0);
      } else if (mode === "fill") {
        ctx.fillStyle = layout.fillColor;
        ctx.fillText(ch, 0, 0);
      }
      ctx.restore();
      cursor += w + layout.letterSpacing;
    }
  };

  if (layout.outerHaloColor && layout.outerHaloWidth > 0) {
    drawPass("halo");
  }
  if (layout.innerStrokeColor && layout.innerStrokeWidth > 0) {
    drawPass("stroke");
  }
  drawPass("fill");
}

/**
 * Draws a bounds-aware geometric shape (`shape-rect`, `shape-circle`, `shape-highlight`,
 * `shape-ring`, `shape-line`) or `image-text-*` sticker onto Canvas2D.
 * Returns `true` if handled, `false` if caller should use the standard 64x64 stamp path.
 */
export function drawExtendedStickerOnCanvas(
  ctx: CanvasRenderingContext2D,
  sticker: ComicSticker,
  normalizedKind: string,
  fill: string,
  ink: string,
  coloringMode: boolean,
): boolean {
  const cx = sticker.x + sticker.width / 2;
  const cy = sticker.y + sticker.height / 2;

  if (isImageTextStickerKind(normalizedKind)) {
    const layout = computeImageTextLayout(
      normalizedKind,
      sticker.width,
      sticker.height,
      sticker.color,
      sticker.label,
      coloringMode,
    );

    ctx.save();
    const totalRot = (sticker.rotation ?? 0) + layout.tiltDeg;
    if (Math.abs(totalRot) > 1e-3) {
      ctx.translate(cx, cy);
      ctx.rotate((totalRot * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }

    // 1. Backdrops & decorative frames
    if (layout.speedStreaks) {
      ctx.save();
      ctx.lineCap = "round";
      for (const s of layout.speedStreaks) {
        ctx.globalAlpha = s.opacity;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width;
        ctx.beginPath();
        ctx.moveTo(sticker.x + s.x1, sticker.y + s.y1);
        ctx.lineTo(sticker.x + s.x2, sticker.y + s.y2);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (layout.halftone) {
      ctx.save();
      ctx.globalAlpha = layout.halftone.dotOpacity;
      ctx.fillStyle = layout.halftone.dotColor;
      for (const dot of layout.halftone.dots) {
        ctx.beginPath();
        ctx.arc(sticker.x + dot.cx, sticker.y + dot.cy, dot.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (layout.burst) {
      const b = layout.burst;
      ctx.save();
      ctx.lineJoin = "round";
      tracePolygon(ctx, b.outerPoints, sticker.x, sticker.y);
      ctx.fillStyle = b.outerFill;
      ctx.fill();
      ctx.strokeStyle = b.strokeColor;
      ctx.lineWidth = b.strokeWidth;
      ctx.stroke();

      tracePolygon(ctx, b.innerPoints, sticker.x, sticker.y);
      ctx.fillStyle = b.innerFill;
      ctx.fill();
      ctx.restore();
    }

    if (layout.chapterFrame) {
      const f = layout.chapterFrame;
      traceRoundedRect(
        ctx,
        sticker.x + f.x,
        sticker.y + f.y,
        f.width,
        f.height,
        f.rx,
      );
      ctx.fillStyle = f.bgFill;
      ctx.fill();
      ctx.strokeStyle = f.borderColor;
      ctx.lineWidth = f.outerStrokeWidth;
      ctx.stroke();

      traceRoundedRect(
        ctx,
        sticker.x + f.x + f.innerInset,
        sticker.y + f.y + f.innerInset,
        Math.max(4, f.width - f.innerInset * 2),
        Math.max(4, f.height - f.innerInset * 2),
        Math.max(1, f.rx - 1),
      );
      ctx.strokeStyle = f.borderColor;
      ctx.lineWidth = f.innerStrokeWidth;
      ctx.stroke();

      ctx.fillStyle = f.borderColor;
      for (const dot of f.cornerDots) {
        ctx.beginPath();
        ctx.arc(sticker.x + dot.cx, sticker.y + dot.cy, dot.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (layout.typewriterCard) {
      const c = layout.typewriterCard;
      traceRoundedRect(ctx, sticker.x + c.x, sticker.y + c.y, c.width, c.height, 2);
      ctx.fillStyle = c.bgFill;
      ctx.fill();
      ctx.strokeStyle = c.borderColor;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = c.ruleColor;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(sticker.x + c.ruleX1, sticker.y + c.ruleY);
      ctx.lineTo(sticker.x + c.ruleX2, sticker.y + c.ruleY);
      ctx.moveTo(sticker.x + c.tickXLeft, sticker.y + c.y + 6);
      ctx.lineTo(sticker.x + c.tickXLeft, sticker.y + c.y + c.height - 6);
      ctx.moveTo(sticker.x + c.tickXRight, sticker.y + c.y + 6);
      ctx.lineTo(sticker.x + c.tickXRight, sticker.y + c.y + c.height - 6);
      ctx.stroke();
      ctx.restore();
    }

    if (layout.chalkCard) {
      const c = layout.chalkCard;
      traceRoundedRect(
        ctx,
        sticker.x + c.x,
        sticker.y + c.y,
        c.width,
        c.height,
        c.rx,
      );
      ctx.fillStyle = c.bgFill;
      ctx.fill();
      ctx.strokeStyle = c.outerBorderColor;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      traceRoundedRect(
        ctx,
        sticker.x + c.x + c.innerInset,
        sticker.y + c.y + c.innerInset,
        Math.max(4, c.width - c.innerInset * 2),
        Math.max(4, c.height - c.innerInset * 2),
        Math.max(2, c.rx - 2),
      );
      ctx.save();
      ctx.globalAlpha = c.innerOpacity;
      ctx.strokeStyle = c.innerBorderColor;
      ctx.lineWidth = 1.15;
      ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.globalAlpha = 0.65;
      ctx.strokeStyle = c.underlineColor;
      ctx.lineWidth = 1.6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(sticker.x + c.underlineX1, sticker.y + c.underlineY);
      ctx.lineTo(sticker.x + c.underlineX2, sticker.y + c.underlineY);
      ctx.stroke();
      ctx.restore();
    }

    if (layout.stampFrame) {
      const f = layout.stampFrame;
      traceRoundedRect(
        ctx,
        sticker.x + f.x,
        sticker.y + f.y,
        f.width,
        f.height,
        f.rx,
      );
      ctx.fillStyle = f.bgFill;
      ctx.fill();
      ctx.strokeStyle = f.borderColor;
      ctx.lineWidth = f.outerStrokeWidth;
      ctx.stroke();

      traceRoundedRect(
        ctx,
        sticker.x + f.x + f.innerInset,
        sticker.y + f.y + f.innerInset,
        Math.max(4, f.width - f.innerInset * 2),
        Math.max(4, f.height - f.innerInset * 2),
        Math.max(2, f.rx - 2.5),
      );
      ctx.save();
      ctx.globalAlpha = 0.78;
      ctx.strokeStyle = f.borderColor;
      ctx.lineWidth = f.innerStrokeWidth;
      ctx.setLineDash([4, 2.5]);
      ctx.stroke();
      ctx.restore();
    }

    if (layout.markerSweep) {
      const m = layout.markerSweep;
      ctx.save();
      tracePolygon(ctx, m.polygonPoints, sticker.x, sticker.y);
      ctx.globalAlpha = m.fillOpacity;
      ctx.fillStyle = m.fillColor;
      ctx.fill();
      if (m.coloringBorderColor) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = m.coloringBorderColor;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.globalAlpha = 0.38;
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(sticker.x + m.highlightLine.x1, sticker.y + m.highlightLine.y1);
        ctx.lineTo(sticker.x + m.highlightLine.x2, sticker.y + m.highlightLine.y2);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (layout.ribbonBanner) {
      const r = layout.ribbonBanner;
      ctx.save();
      ctx.lineJoin = "round";

      // Left & right swallowtail tails
      tracePolygon(ctx, r.leftTailPoints, sticker.x, sticker.y);
      ctx.fillStyle = r.tailFillColor;
      ctx.fill();
      ctx.strokeStyle = r.strokeColor;
      ctx.lineWidth = r.strokeWidth;
      ctx.stroke();

      tracePolygon(ctx, r.rightTailPoints, sticker.x, sticker.y);
      ctx.fillStyle = r.tailFillColor;
      ctx.fill();
      ctx.strokeStyle = r.strokeColor;
      ctx.lineWidth = r.strokeWidth;
      ctx.stroke();

      // Under-fold shadow triangles
      tracePolygon(ctx, r.leftFoldPoints, sticker.x, sticker.y);
      ctx.fillStyle = r.foldFillColor;
      ctx.fill();
      ctx.strokeStyle = r.strokeColor;
      ctx.lineWidth = Math.max(1, r.strokeWidth * 0.75);
      ctx.stroke();

      tracePolygon(ctx, r.rightFoldPoints, sticker.x, sticker.y);
      ctx.fillStyle = r.foldFillColor;
      ctx.fill();
      ctx.strokeStyle = r.strokeColor;
      ctx.lineWidth = Math.max(1, r.strokeWidth * 0.75);
      ctx.stroke();

      // Main raised center banner
      traceRoundedRect(
        ctx,
        sticker.x + r.centerRect.x,
        sticker.y + r.centerRect.y,
        r.centerRect.width,
        r.centerRect.height,
        r.centerRect.rx,
      );
      ctx.fillStyle = r.fillColor;
      ctx.fill();
      ctx.strokeStyle = r.strokeColor;
      ctx.lineWidth = r.strokeWidth;
      ctx.stroke();
      ctx.restore();
    }

    if (layout.quizPill) {
      const q = layout.quizPill;
      traceRoundedRect(
        ctx,
        sticker.x + q.x,
        sticker.y + q.y,
        q.width,
        q.height,
        q.rx,
      );
      ctx.fillStyle = q.bgFill;
      ctx.fill();
      ctx.strokeStyle = q.borderColor;
      ctx.lineWidth = q.strokeWidth;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sticker.x + q.dotCx, sticker.y + q.dotCy, q.dotR, 0, Math.PI * 2);
      ctx.fillStyle = q.dotColor;
      ctx.fill();
    }

    if (layout.arched) {
      const a = layout.arched;
      ctx.save();
      ctx.strokeStyle = a.accentColor;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.beginPath();
      const ruleX1 = sticker.x + sticker.width * 0.18;
      const ruleX2 = sticker.x + sticker.width * 0.82;
      const ruleYBase = sticker.y + sticker.height * 0.9;
      const ruleYCtrl = sticker.y + sticker.height * 0.52;
      ctx.moveTo(ruleX1, ruleYBase);
      ctx.quadraticCurveTo(cx, ruleYCtrl, ruleX2, ruleYBase);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Typography rendering
    const fontStylePrefix = layout.fontStyle === "italic" ? "italic " : "";
    ctx.font = `${fontStylePrefix}${layout.fontWeight} ${layout.fontSize}px ${layout.fontStack}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    if (layout.arched) {
      drawArchedTextOnCanvas(
        ctx,
        layout.lines[0] ?? "",
        layout,
        sticker.x,
        sticker.y,
      );
      ctx.restore();
      return true;
    }

    const textCx = cx + (layout.textOffsetX ?? 0);
    const totalH = layout.lines.length * layout.lineHeight;
    const startY =
      sticker.y +
      (sticker.height - totalH) / 2 +
      layout.lineHeight / 2 +
      (layout.textOffsetY ?? 0);

    if (layout.skewXDeg && Math.abs(layout.skewXDeg) > 1e-3) {
      const skewTan = Math.tan((layout.skewXDeg * Math.PI) / 180);
      ctx.translate(textCx, cy);
      ctx.transform(1, 0, skewTan, 1, 0, 0);
      ctx.translate(-textCx, -cy);
    }

    for (let i = 0; i < layout.lines.length; i++) {
      const line = layout.lines[i];
      const ly = startY + i * layout.lineHeight;

      if (layout.dropShadow && layout.dropShadow.opacity > 0) {
        ctx.save();
        ctx.globalAlpha = layout.dropShadow.opacity;
        ctx.fillStyle = layout.dropShadow.color;
        ctx.strokeStyle = layout.dropShadow.color;
        ctx.lineWidth = Math.max(layout.innerStrokeWidth, 2);
        ctx.strokeText(
          line,
          textCx + layout.dropShadow.dx,
          ly + layout.dropShadow.dy,
        );
        ctx.fillText(
          line,
          textCx + layout.dropShadow.dx,
          ly + layout.dropShadow.dy,
        );
        ctx.restore();
      }

      if (layout.halftone) {
        ctx.save();
        const hx = textCx + layout.halftone.offsetDx;
        const hy = ly + layout.halftone.offsetDy;
        ctx.strokeStyle = "#18181b";
        ctx.lineWidth = Math.max(1.5, layout.innerStrokeWidth * 0.7);
        ctx.strokeText(line, hx, hy);
        ctx.fillStyle = layout.halftone.offsetColor;
        ctx.fillText(line, hx, hy);
        ctx.restore();
      }

      if (layout.outerHaloColor && layout.outerHaloWidth > 0) {
        ctx.strokeStyle = layout.outerHaloColor;
        ctx.lineWidth = layout.outerHaloWidth;
        ctx.strokeText(line, textCx, ly);
      }

      if (layout.extrusion) {
        const ext = layout.extrusion;
        ctx.fillStyle = ext.color;
        ctx.strokeStyle = ext.color;
        ctx.lineWidth = ext.strokeWidth;
        for (let step = ext.steps; step >= 1; step--) {
          const ex = textCx + step * ext.dxPerStep;
          const ey = ly + step * ext.dyPerStep;
          ctx.strokeText(line, ex, ey);
          ctx.fillText(line, ex, ey);
        }
      }

      if (layout.innerStrokeColor && layout.innerStrokeWidth > 0) {
        ctx.strokeStyle = layout.innerStrokeColor;
        ctx.lineWidth = layout.innerStrokeWidth;
        ctx.strokeText(line, textCx, ly);
      }
      ctx.fillStyle = layout.fillColor;
      ctx.fillText(line, textCx, ly);
    }

    ctx.restore();
    return true;
  }

  if (!isBoundsAwareShapeKind(normalizedKind)) {
    return false;
  }

  ctx.save();
  if (sticker.rotation) {
    ctx.translate(cx, cy);
    ctx.rotate((sticker.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  const w = Math.max(4, sticker.width);
  const h = Math.max(4, sticker.height);
  const pad = 2.5;

  if (normalizedKind === "shape-rect") {
    const rx = Math.min(10, Math.min(w, h) * 0.16);
    traceRoundedRect(
      ctx,
      sticker.x + pad,
      sticker.y + pad,
      Math.max(4, w - pad * 2),
      Math.max(4, h - pad * 2),
      rx,
    );
    ctx.save();
    ctx.globalAlpha = coloringMode ? 1 : 0.22;
    ctx.fillStyle = coloringMode ? "#ffffff" : fill;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = coloringMode ? ink : fill;
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.stroke();
  } else if (normalizedKind === "shape-circle") {
    const rx = Math.max(2, w / 2 - pad);
    const ry = Math.max(2, h / 2 - pad);
    ctx.beginPath();
    if (typeof ctx.ellipse === "function") {
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(cx, cy, Math.min(rx, ry), 0, Math.PI * 2);
    }
    ctx.save();
    ctx.globalAlpha = coloringMode ? 1 : 0.22;
    ctx.fillStyle = coloringMode ? "#ffffff" : fill;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = coloringMode ? ink : fill;
    ctx.lineWidth = 3;
    ctx.stroke();
  } else if (normalizedKind === "shape-highlight") {
    const rx = Math.min(12, h * 0.36);
    traceRoundedRect(ctx, sticker.x + 1, sticker.y + 1, w - 2, h - 2, rx);
    if (!coloringMode) {
      ctx.globalCompositeOperation = "multiply";
      ctx.globalAlpha = 0.44;
      ctx.fillStyle = fill;
      ctx.fill();
    } else {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  } else if (normalizedKind === "shape-ring") {
    const ringStroke = clamp(Math.min(w, h) * 0.1, 4, 10);
    const rx = Math.max(2, w / 2 - ringStroke / 2 - 2);
    const ry = Math.max(2, h / 2 - ringStroke / 2 - 2);
    ctx.beginPath();
    if (typeof ctx.ellipse === "function") {
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(cx, cy, Math.min(rx, ry), 0, Math.PI * 2);
    }
    if (!coloringMode) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.82)";
      ctx.lineWidth = ringStroke + 3;
      ctx.stroke();
    }
    ctx.strokeStyle = coloringMode ? ink : fill;
    ctx.lineWidth = ringStroke;
    ctx.stroke();
  } else if (normalizedKind === "shape-line") {
    const strokeW = clamp(Math.min(w, h) * 0.18, 3, 7);
    const inset = Math.min(8, w * 0.08);
    ctx.beginPath();
    ctx.moveTo(sticker.x + inset, cy);
    ctx.lineTo(sticker.x + w - inset, cy);
    ctx.lineCap = "round";
    if (!coloringMode) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
      ctx.lineWidth = strokeW + 2.5;
      ctx.stroke();
    }
    ctx.strokeStyle = coloringMode ? ink : fill;
    ctx.lineWidth = strokeW;
    ctx.stroke();
  }

  const label = sticker.label?.trim();
  if (label) {
    const fontSize = clamp(Math.round(Math.min(w, h) * 0.22), 11, 18);
    ctx.font = `700 ${fontSize}px ${resolveComicFontStack("Nunito Variable")}`;
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, cx, sticker.y + h + 10, Math.max(w * 1.4, 80));
  }

  ctx.restore();
  return true;
}

/**
 * Builds standalone SVG markup for bounds-aware geometric shapes & `image-text-*` stickers.
 * Returns `null` if caller should use the standard 64x64 stamp markup.
 */
export function buildExtendedStickerSvgMarkup(
  sticker: ComicSticker,
  normalizedKind: string,
  fill: string,
  ink: string,
  coloringMode: boolean,
): string | null {
  const cx = round2(sticker.x + sticker.width / 2);
  const cy = round2(sticker.y + sticker.height / 2);

  if (isImageTextStickerKind(normalizedKind)) {
    const layout = computeImageTextLayout(
      normalizedKind,
      sticker.width,
      sticker.height,
      sticker.color,
      sticker.label,
      coloringMode,
    );
    const totalRot = round2((sticker.rotation ?? 0) + layout.tiltDeg);
    const transformAttr =
      Math.abs(totalRot) > 1e-3
        ? ` transform="rotate(${totalRot} ${cx} ${cy})"`
        : "";

    const localParts: string[] = [];
    const localCx = round2(sticker.width / 2);
    const localCy = round2(sticker.height / 2);

    if (layout.speedStreaks) {
      for (const s of layout.speedStreaks) {
        localParts.push(
          `<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" stroke="${escapeXml(s.color)}" stroke-opacity="${s.opacity}" stroke-width="${s.width}" stroke-linecap="round" />`,
        );
      }
    }

    if (layout.halftone) {
      const dotMarkup = layout.halftone.dots
        .map((d) => `<circle cx="${d.cx}" cy="${d.cy}" r="${d.r}" />`)
        .join("");
      localParts.push(
        `<g fill="${escapeXml(layout.halftone.dotColor)}" fill-opacity="${layout.halftone.dotOpacity}">${dotMarkup}</g>`,
      );
    }

    if (layout.burst) {
      const b = layout.burst;
      localParts.push(
        `<polygon points="${formatPointsAttr(b.outerPoints)}" fill="${escapeXml(b.outerFill)}" stroke="${escapeXml(b.strokeColor)}" stroke-width="${b.strokeWidth}" stroke-linejoin="round" />`,
        `<polygon points="${formatPointsAttr(b.innerPoints)}" fill="${escapeXml(b.innerFill)}" stroke="none" />`,
      );
    }

    if (layout.chapterFrame) {
      const f = layout.chapterFrame;
      localParts.push(
        `<rect x="${f.x}" y="${f.y}" width="${round2(f.width)}" height="${round2(f.height)}" rx="${f.rx}" fill="${escapeXml(f.bgFill)}" stroke="${escapeXml(f.borderColor)}" stroke-width="${f.outerStrokeWidth}" />`,
        `<rect x="${round2(f.x + f.innerInset)}" y="${round2(f.y + f.innerInset)}" width="${round2(Math.max(4, f.width - f.innerInset * 2))}" height="${round2(Math.max(4, f.height - f.innerInset * 2))}" rx="${Math.max(1, f.rx - 1)}" fill="none" stroke="${escapeXml(f.borderColor)}" stroke-width="${f.innerStrokeWidth}" />`,
        ...f.cornerDots.map(
          (dot) =>
            `<circle cx="${dot.cx}" cy="${dot.cy}" r="${dot.r}" fill="${escapeXml(f.borderColor)}" />`,
        ),
      );
    }

    if (layout.typewriterCard) {
      const c = layout.typewriterCard;
      localParts.push(
        `<rect x="${c.x}" y="${c.y}" width="${c.width}" height="${c.height}" rx="2" fill="${escapeXml(c.bgFill)}" stroke="${escapeXml(c.borderColor)}" stroke-width="1.4" />`,
        `<line x1="${c.ruleX1}" y1="${c.ruleY}" x2="${c.ruleX2}" y2="${c.ruleY}" stroke="${escapeXml(c.ruleColor)}" stroke-opacity="0.55" stroke-width="1.1" />`,
        `<line x1="${c.tickXLeft}" y1="${round2(c.y + 6)}" x2="${c.tickXLeft}" y2="${round2(c.y + c.height - 6)}" stroke="${escapeXml(c.ruleColor)}" stroke-opacity="0.45" stroke-width="1.1" />`,
        `<line x1="${c.tickXRight}" y1="${round2(c.y + 6)}" x2="${c.tickXRight}" y2="${round2(c.y + c.height - 6)}" stroke="${escapeXml(c.ruleColor)}" stroke-opacity="0.45" stroke-width="1.1" />`,
      );
    }

    if (layout.chalkCard) {
      const c = layout.chalkCard;
      localParts.push(
        `<rect x="${c.x}" y="${c.y}" width="${c.width}" height="${c.height}" rx="${c.rx}" fill="${escapeXml(c.bgFill)}" stroke="${escapeXml(c.outerBorderColor)}" stroke-width="2.2" />`,
        `<rect x="${round2(c.x + c.innerInset)}" y="${round2(c.y + c.innerInset)}" width="${round2(Math.max(4, c.width - c.innerInset * 2))}" height="${round2(Math.max(4, c.height - c.innerInset * 2))}" rx="${round2(Math.max(2, c.rx - 2))}" fill="none" stroke="${escapeXml(c.innerBorderColor)}" stroke-opacity="${c.innerOpacity}" stroke-width="1.15" stroke-dasharray="5 3" />`,
        `<line x1="${c.underlineX1}" y1="${c.underlineY}" x2="${c.underlineX2}" y2="${c.underlineY}" stroke="${escapeXml(c.underlineColor)}" stroke-opacity="0.65" stroke-width="1.6" stroke-linecap="round" />`,
      );
    }

    if (layout.stampFrame) {
      const f = layout.stampFrame;
      localParts.push(
        `<rect x="${round2(f.x)}" y="${round2(f.y)}" width="${round2(f.width)}" height="${round2(f.height)}" rx="${round2(f.rx)}" fill="${escapeXml(f.bgFill)}" stroke="${escapeXml(f.borderColor)}" stroke-width="${f.outerStrokeWidth}" />`,
        `<rect x="${round2(f.x + f.innerInset)}" y="${round2(f.y + f.innerInset)}" width="${round2(Math.max(4, f.width - f.innerInset * 2))}" height="${round2(Math.max(4, f.height - f.innerInset * 2))}" rx="${round2(Math.max(2, f.rx - 2.5))}" fill="none" stroke="${escapeXml(f.borderColor)}" stroke-width="${f.innerStrokeWidth}" stroke-opacity="0.78" stroke-dasharray="4 2.5" />`,
      );
    }

    if (layout.markerSweep) {
      const m = layout.markerSweep;
      if (m.coloringBorderColor) {
        localParts.push(
          `<polygon points="${formatPointsAttr(m.polygonPoints)}" fill="${escapeXml(m.fillColor)}" stroke="${escapeXml(m.coloringBorderColor)}" stroke-width="1.5" stroke-dasharray="5 3" />`,
        );
      } else {
        localParts.push(
          `<polygon points="${formatPointsAttr(m.polygonPoints)}" fill="${escapeXml(m.fillColor)}" fill-opacity="${m.fillOpacity}" />`,
          `<line x1="${m.highlightLine.x1}" y1="${m.highlightLine.y1}" x2="${m.highlightLine.x2}" y2="${m.highlightLine.y2}" stroke="#ffffff" stroke-opacity="0.38" stroke-width="2" stroke-linecap="round" />`,
        );
      }
    }

    if (layout.ribbonBanner) {
      const r = layout.ribbonBanner;
      const foldStroke = round2(Math.max(1, r.strokeWidth * 0.75));
      localParts.push(
        `<polygon points="${formatPointsAttr(r.leftTailPoints)}" fill="${escapeXml(r.tailFillColor)}" stroke="${escapeXml(r.strokeColor)}" stroke-width="${r.strokeWidth}" stroke-linejoin="round" />`,
        `<polygon points="${formatPointsAttr(r.rightTailPoints)}" fill="${escapeXml(r.tailFillColor)}" stroke="${escapeXml(r.strokeColor)}" stroke-width="${r.strokeWidth}" stroke-linejoin="round" />`,
        `<polygon points="${formatPointsAttr(r.leftFoldPoints)}" fill="${escapeXml(r.foldFillColor)}" stroke="${escapeXml(r.strokeColor)}" stroke-width="${foldStroke}" stroke-linejoin="round" />`,
        `<polygon points="${formatPointsAttr(r.rightFoldPoints)}" fill="${escapeXml(r.foldFillColor)}" stroke="${escapeXml(r.strokeColor)}" stroke-width="${foldStroke}" stroke-linejoin="round" />`,
        `<rect x="${r.centerRect.x}" y="${r.centerRect.y}" width="${r.centerRect.width}" height="${r.centerRect.height}" rx="${r.centerRect.rx}" fill="${escapeXml(r.fillColor)}" stroke="${escapeXml(r.strokeColor)}" stroke-width="${r.strokeWidth}" />`,
      );
    }

    if (layout.quizPill) {
      const q = layout.quizPill;
      localParts.push(
        `<rect x="${q.x}" y="${q.y}" width="${q.width}" height="${q.height}" rx="${q.rx}" fill="${escapeXml(q.bgFill)}" stroke="${escapeXml(q.borderColor)}" stroke-width="${q.strokeWidth}" />`,
        `<circle cx="${q.dotCx}" cy="${q.dotCy}" r="${q.dotR}" fill="${escapeXml(q.dotColor)}" />`,
      );
    }

    const letterSpacingAttr =
      layout.letterSpacing > 0
        ? ` letter-spacing="${layout.letterSpacing}"`
        : "";
    const fontStyleAttr =
      layout.fontStyle === "italic" ? ' font-style="italic"' : "";
    const baseTextAttrs = `font-family="${escapeXml(layout.fontStack)}" font-size="${layout.fontSize}" font-weight="${layout.fontWeight}"${fontStyleAttr} text-anchor="middle" dominant-baseline="central"${letterSpacingAttr}`;

    if (layout.arched) {
      const arc = layout.arched;
      const safeId = `fumetto-arc-${sticker.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
      const textContent = escapeXml(layout.lines[0] ?? "");
      localParts.push(
        `<defs><path id="${safeId}" d="${arc.pathD}" /></defs>`,
        `<path d="${arc.accentRuleD}" fill="none" stroke="${escapeXml(arc.accentColor)}" stroke-opacity="0.65" stroke-width="2" stroke-linecap="round" />`,
      );
      if (layout.outerHaloColor && layout.outerHaloWidth > 0) {
        localParts.push(
          `<text ${baseTextAttrs} fill="none" stroke="${escapeXml(layout.outerHaloColor)}" stroke-width="${layout.outerHaloWidth}" stroke-linejoin="round" stroke-linecap="round"><textPath href="#${safeId}" startOffset="50%">${textContent}</textPath></text>`,
        );
      }
      localParts.push(
        `<text ${baseTextAttrs} fill="${escapeXml(layout.fillColor)}" stroke="${escapeXml(layout.innerStrokeColor ?? "#18181b")}" stroke-width="${layout.innerStrokeWidth}" paint-order="stroke fill" stroke-linejoin="round" stroke-linecap="round"><textPath href="#${safeId}" startOffset="50%">${textContent}</textPath></text>`,
      );
    } else {
      const textCx = round2(localCx + (layout.textOffsetX ?? 0));
      const totalH = layout.lines.length * layout.lineHeight;
      const startY =
        (sticker.height - totalH) / 2 +
        layout.lineHeight / 2 +
        (layout.textOffsetY ?? 0);

      const buildTspans = (dx = 0, dy = 0) =>
        layout.lines
          .map(
            (line, idx) =>
              `<tspan x="${round2(textCx + dx)}" y="${round2(startY + idx * layout.lineHeight + dy)}">${escapeXml(line)}</tspan>`,
          )
          .join("");

      const textParts: string[] = [];

      if (layout.dropShadow && layout.dropShadow.opacity > 0) {
        const ds = layout.dropShadow;
        textParts.push(
          `<text ${baseTextAttrs} fill="${escapeXml(ds.color)}" fill-opacity="${ds.opacity}" stroke="${escapeXml(ds.color)}" stroke-opacity="${ds.opacity}" stroke-width="${Math.max(layout.innerStrokeWidth, 2)}" paint-order="stroke fill" stroke-linejoin="round" stroke-linecap="round">${buildTspans(ds.dx, ds.dy)}</text>`,
        );
      }

      if (layout.halftone) {
        textParts.push(
          `<text ${baseTextAttrs} fill="${escapeXml(layout.halftone.offsetColor)}" stroke="#18181b" stroke-width="${round2(Math.max(1.5, layout.innerStrokeWidth * 0.7))}" paint-order="stroke fill" stroke-linejoin="round" stroke-linecap="round">${buildTspans(layout.halftone.offsetDx, layout.halftone.offsetDy)}</text>`,
        );
      }

      if (
        layout.outerHaloColor &&
        layout.outerHaloWidth > 0 &&
        ((layout.innerStrokeColor && layout.innerStrokeWidth > 0) ||
          layout.extrusion)
      ) {
        textParts.push(
          `<text ${baseTextAttrs} fill="none" stroke="${escapeXml(layout.outerHaloColor)}" stroke-width="${layout.outerHaloWidth}" stroke-linejoin="round" stroke-linecap="round">${buildTspans()}</text>`,
        );
      }

      if (layout.extrusion) {
        const ext = layout.extrusion;
        for (let step = ext.steps; step >= 1; step--) {
          textParts.push(
            `<text ${baseTextAttrs} fill="${escapeXml(ext.color)}" stroke="${escapeXml(ext.color)}" stroke-width="${ext.strokeWidth}" paint-order="stroke fill" stroke-linejoin="round" stroke-linecap="round">${buildTspans(step * ext.dxPerStep, step * ext.dyPerStep)}</text>`,
          );
        }
      }

      if (layout.innerStrokeColor && layout.innerStrokeWidth > 0) {
        textParts.push(
          `<text ${baseTextAttrs} fill="${escapeXml(layout.fillColor)}" stroke="${escapeXml(layout.innerStrokeColor)}" stroke-width="${layout.innerStrokeWidth}" paint-order="stroke fill" stroke-linejoin="round" stroke-linecap="round">${buildTspans()}</text>`,
        );
      } else if (layout.outerHaloColor && layout.outerHaloWidth > 0) {
        textParts.push(
          `<text ${baseTextAttrs} fill="${escapeXml(layout.fillColor)}" stroke="${escapeXml(layout.outerHaloColor)}" stroke-width="${layout.outerHaloWidth}" paint-order="stroke fill" stroke-linejoin="round" stroke-linecap="round">${buildTspans()}</text>`,
        );
      } else {
        textParts.push(
          `<text ${baseTextAttrs} fill="${escapeXml(layout.fillColor)}">${buildTspans()}</text>`,
        );
      }

      if (layout.skewXDeg && Math.abs(layout.skewXDeg) > 1e-3) {
        localParts.push(
          `<g transform="translate(${textCx} ${localCy}) skewX(${layout.skewXDeg}) translate(${-textCx} ${-localCy})">${textParts.join("")}</g>`,
        );
      } else {
        localParts.push(...textParts);
      }
    }

    return `<g data-sticker-id="${escapeXml(sticker.id)}" data-sticker-kind="${escapeXml(normalizedKind)}"${transformAttr}><g transform="translate(${round2(sticker.x)} ${round2(sticker.y)})">${localParts.join("")}</g></g>`;
  }

  if (!isBoundsAwareShapeKind(normalizedKind)) {
    return null;
  }

  const transformAttr = sticker.rotation
    ? ` transform="rotate(${round2(sticker.rotation)} ${cx} ${cy})"`
    : "";
  const w = Math.max(4, sticker.width);
  const h = Math.max(4, sticker.height);
  const pad = 2.5;
  const shapeParts: string[] = [];

  if (normalizedKind === "shape-rect") {
    const rx = round2(Math.min(10, Math.min(w, h) * 0.16));
    shapeParts.push(
      `<rect x="${round2(sticker.x + pad)}" y="${round2(sticker.y + pad)}" width="${round2(Math.max(4, w - pad * 2))}" height="${round2(Math.max(4, h - pad * 2))}" rx="${rx}" fill="${escapeXml(coloringMode ? "#ffffff" : fill)}" fill-opacity="${coloringMode ? 1 : 0.22}" stroke="${escapeXml(coloringMode ? ink : fill)}" stroke-width="3" stroke-linejoin="round" />`,
    );
  } else if (normalizedKind === "shape-circle") {
    const rx = round2(Math.max(2, w / 2 - pad));
    const ry = round2(Math.max(2, h / 2 - pad));
    shapeParts.push(
      `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${escapeXml(coloringMode ? "#ffffff" : fill)}" fill-opacity="${coloringMode ? 1 : 0.22}" stroke="${escapeXml(coloringMode ? ink : fill)}" stroke-width="3" />`,
    );
  } else if (normalizedKind === "shape-highlight") {
    const rx = round2(Math.min(12, h * 0.36));
    if (coloringMode) {
      shapeParts.push(
        `<rect x="${round2(sticker.x + 1)}" y="${round2(sticker.y + 1)}" width="${round2(w - 2)}" height="${round2(h - 2)}" rx="${rx}" fill="none" stroke="${escapeXml(ink)}" stroke-width="1.5" stroke-dasharray="5 3" />`,
      );
    } else {
      shapeParts.push(
        `<rect x="${round2(sticker.x + 1)}" y="${round2(sticker.y + 1)}" width="${round2(w - 2)}" height="${round2(h - 2)}" rx="${rx}" fill="${escapeXml(fill)}" fill-opacity="0.44" style="mix-blend-mode:multiply" />`,
      );
    }
  } else if (normalizedKind === "shape-ring") {
    const ringStroke = round2(clamp(Math.min(w, h) * 0.1, 4, 10));
    const rx = round2(Math.max(2, w / 2 - ringStroke / 2 - 2));
    const ry = round2(Math.max(2, h / 2 - ringStroke / 2 - 2));
    if (!coloringMode) {
      shapeParts.push(
        `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="#ffffff" stroke-opacity="0.82" stroke-width="${round2(ringStroke + 3)}" />`,
      );
    }
    shapeParts.push(
      `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${escapeXml(coloringMode ? ink : fill)}" stroke-width="${ringStroke}" />`,
    );
  } else if (normalizedKind === "shape-line") {
    const strokeW = round2(clamp(Math.min(w, h) * 0.18, 3, 7));
    const inset = Math.min(8, w * 0.08);
    const x1 = round2(sticker.x + inset);
    const x2 = round2(sticker.x + w - inset);
    if (!coloringMode) {
      shapeParts.push(
        `<line x1="${x1}" y1="${cy}" x2="${x2}" y2="${cy}" stroke="#ffffff" stroke-opacity="0.78" stroke-width="${round2(strokeW + 2.5)}" stroke-linecap="round" />`,
      );
    }
    shapeParts.push(
      `<line x1="${x1}" y1="${cy}" x2="${x2}" y2="${cy}" stroke="${escapeXml(coloringMode ? ink : fill)}" stroke-width="${strokeW}" stroke-linecap="round" />`,
    );
  }

  const label = sticker.label?.trim();
  const labelSvg = label
    ? `<text x="${cx}" y="${round2(sticker.y + h + 10)}" font-family="${escapeXml(resolveComicFontStack("Nunito Variable"))}" font-size="${clamp(Math.round(Math.min(w, h) * 0.22), 11, 18)}" font-weight="700" fill="${escapeXml(ink)}" dominant-baseline="central" text-anchor="middle">${escapeXml(label)}</text>`
    : "";

  return `<g data-sticker-id="${escapeXml(sticker.id)}" data-sticker-kind="${escapeXml(normalizedKind)}"${transformAttr}>${shapeParts.join("")}${labelSvg}</g>`;
}
