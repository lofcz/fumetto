export type ComicFontId =
  | "comic-relief"
  | "balsamiq-sans"
  | "shantell-sans"
  | "patrick-hand"
  | "bangers"
  | "nunito";

export type ComicFontRole = "dialogue" | "handwritten" | "sfx" | "caption";

export interface ComicFontSpec {
  id: ComicFontId;
  label: string;
  /** Exact CSS font-family name registered by the corresponding @fontsource package. */
  family: string;
  /** Full CSS font-family stack with graceful fallbacks. */
  stack: string;
  role: ComicFontRole;
  weights: readonly number[];
  supportsItalic: boolean;
  verifiedLocales: readonly ["cs", "sk", "pl", "en"];
}

export interface ComicFontOption {
  id: ComicFontId;
  label: string;
  family: string;
  role: "dialogue" | "hand" | "sfx" | "caption";
}

export interface FontSizePreset {
  id: "xs" | "sm" | "md" | "lg" | "xl" | "sfx";
  label: string;
  size: number;
}

/**
 * Empirically verified CS/SK/PL/EN OFL comic fonts.
 * Comic Neue and Fredoka are intentionally excluded because they drop Central European diacritics.
 */
export const COMIC_FONTS: readonly ComicFontSpec[] = [
  {
    id: "comic-relief",
    label: "Comic Relief",
    family: "Comic Relief",
    stack: '"Comic Relief", "Balsamiq Sans", sans-serif',
    role: "dialogue",
    weights: [400, 700],
    supportsItalic: false,
    verifiedLocales: ["cs", "sk", "pl", "en"],
  },
  {
    id: "balsamiq-sans",
    label: "Balsamiq Sans",
    family: "Balsamiq Sans",
    stack: '"Balsamiq Sans", "Comic Relief", sans-serif',
    role: "dialogue",
    weights: [400, 700],
    supportsItalic: true,
    verifiedLocales: ["cs", "sk", "pl", "en"],
  },
  {
    id: "shantell-sans",
    label: "Shantell Sans",
    family: "Shantell Sans Variable",
    stack: '"Shantell Sans Variable", "Patrick Hand", cursive',
    role: "handwritten",
    weights: [300, 400, 500, 600, 700, 800],
    supportsItalic: true,
    verifiedLocales: ["cs", "sk", "pl", "en"],
  },
  {
    id: "patrick-hand",
    label: "Patrick Hand",
    family: "Patrick Hand",
    stack: '"Patrick Hand", "Shantell Sans Variable", cursive',
    role: "handwritten",
    weights: [400],
    supportsItalic: false,
    verifiedLocales: ["cs", "sk", "pl", "en"],
  },
  {
    id: "bangers",
    label: "Bangers",
    family: "Bangers",
    stack: '"Bangers", "Comic Relief", sans-serif',
    role: "sfx",
    weights: [400],
    supportsItalic: false,
    verifiedLocales: ["cs", "sk", "pl", "en"],
  },
  {
    id: "nunito",
    label: "Nunito",
    family: "Nunito Variable",
    stack:
      '"Nunito Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    role: "caption",
    weights: [400, 600, 700, 800],
    supportsItalic: true,
    verifiedLocales: ["cs", "sk", "pl", "en"],
  },
] as const;

export const COMIC_FONT_OPTIONS: readonly ComicFontOption[] = COMIC_FONTS.map(
  (font) => ({
    id: font.id,
    label: font.label,
    family: font.family,
    role: font.role === "handwritten" ? "hand" : font.role,
  }),
);

export const DEFAULT_COMIC_FONT_ID: ComicFontId = "comic-relief";
export const DEFAULT_COMIC_FONT_FAMILY = "Comic Relief";

export const FONT_SIZE_PRESETS: readonly FontSizePreset[] = [
  { id: "xs", label: "12 px", size: 12 },
  { id: "sm", label: "14 px", size: 14 },
  { id: "md", label: "16 px", size: 16 },
  { id: "lg", label: "20 px", size: 20 },
  { id: "xl", label: "26 px", size: 26 },
  { id: "sfx", label: "36 px", size: 36 },
] as const;

export function getComicFont(idOrFamily: string): ComicFontSpec | undefined {
  const normalized = idOrFamily.trim().toLowerCase().replace(/^["']|["']$/g, "");
  return COMIC_FONTS.find(
    (font) =>
      font.id === normalized ||
      font.family.toLowerCase() === normalized ||
      font.label.toLowerCase() === normalized,
  );
}

export function resolveComicFontStack(idOrFamily?: string): string {
  if (!idOrFamily) {
    return COMIC_FONTS[0].stack;
  }
  const match = getComicFont(idOrFamily);
  if (match) {
    return match.stack;
  }
  return idOrFamily;
}
