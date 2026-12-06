import type { ComicThemeId, PanelBorderStyle } from "@/types/comic";

export type ComicThemeLabelKey =
  | "classroomClean"
  | "francoBelgian"
  | "warmNotebook"
  | "dyslexiaContrast"
  | "coloringBook"
  | "chalkboard";

export interface ComicThemeSpec {
  id: ComicThemeId;
  labelKey: ComicThemeLabelKey;
  pageBg: string;
  panelBg: string;
  borderColor: string;
  borderWidth: number;
  borderStyle: PanelBorderStyle;
  bubbleFill: string;
  bubbleStroke: string;
  bubbleTextColor: string;
  captionFill: string;
  captionTextColor: string;
  sfxColor: string;
  defaultFontFamily: string;
  defaultFontSize: number;
  gutter: number;
  margin: number;
  forceColoringMode?: boolean;
}

export const DEFAULT_COMIC_THEME_ID: ComicThemeId = "dyslexia-contrast";

/**
 * Six WCAG-AA contrast-safe educational Western/European comic themes.
 * Every text/surface pair meets or exceeds WCAG AA (>= 4.5:1) contrast.
 */
export const COMIC_THEMES: Record<ComicThemeId, ComicThemeSpec> = {
  "classroom-clean": {
    id: "classroom-clean",
    labelKey: "classroomClean",
    pageBg: "#ffffff",
    panelBg: "#fafafa",
    borderColor: "#18181b",
    borderWidth: 2.5,
    borderStyle: "clean",
    bubbleFill: "#ffffff",
    bubbleStroke: "#18181b",
    bubbleTextColor: "#18181b",
    captionFill: "#fef9c3",
    captionTextColor: "#18181b",
    sfxColor: "#dc2626",
    defaultFontFamily: "Comic Relief",
    defaultFontSize: 16,
    gutter: 14,
    margin: 28,
  },
  "franco-belgian": {
    id: "franco-belgian",
    labelKey: "francoBelgian",
    pageBg: "#fdfbf7",
    panelBg: "#fffdf9",
    borderColor: "#1c1917",
    borderWidth: 2,
    borderStyle: "clean",
    bubbleFill: "#ffffff",
    bubbleStroke: "#1c1917",
    bubbleTextColor: "#1c1917",
    captionFill: "#fef3c7",
    captionTextColor: "#1c1917",
    sfxColor: "#b91c1c",
    defaultFontFamily: "Balsamiq Sans",
    defaultFontSize: 15,
    gutter: 12,
    margin: 28,
  },
  "warm-notebook": {
    id: "warm-notebook",
    labelKey: "warmNotebook",
    pageBg: "#faf6ee",
    panelBg: "#fffdf8",
    borderColor: "#44403c",
    borderWidth: 2.5,
    borderStyle: "rough",
    bubbleFill: "#fffef9",
    bubbleStroke: "#44403c",
    bubbleTextColor: "#292524",
    captionFill: "#fde68a",
    captionTextColor: "#292524",
    sfxColor: "#c2410c",
    defaultFontFamily: "Shantell Sans Variable",
    defaultFontSize: 16,
    gutter: 16,
    margin: 30,
  },
  "dyslexia-contrast": {
    id: "dyslexia-contrast",
    labelKey: "dyslexiaContrast",
    pageBg: "#fffbeb",
    panelBg: "#ffffff",
    borderColor: "#09090b",
    borderWidth: 3,
    borderStyle: "clean",
    bubbleFill: "#fffef5",
    bubbleStroke: "#09090b",
    bubbleTextColor: "#09090b",
    captionFill: "#fef08a",
    captionTextColor: "#09090b",
    sfxColor: "#1d4ed8",
    defaultFontFamily: "Nunito Variable",
    defaultFontSize: 18,
    gutter: 18,
    margin: 32,
  },
  "coloring-book": {
    id: "coloring-book",
    labelKey: "coloringBook",
    pageBg: "#ffffff",
    panelBg: "#ffffff",
    borderColor: "#000000",
    borderWidth: 3,
    borderStyle: "clean",
    bubbleFill: "#ffffff",
    bubbleStroke: "#000000",
    bubbleTextColor: "#000000",
    captionFill: "#ffffff",
    captionTextColor: "#000000",
    sfxColor: "#000000",
    defaultFontFamily: "Comic Relief",
    defaultFontSize: 16,
    gutter: 16,
    margin: 32,
    forceColoringMode: true,
  },
  chalkboard: {
    id: "chalkboard",
    labelKey: "chalkboard",
    pageBg: "#1e293b",
    panelBg: "#0f172a",
    borderColor: "#f8fafc",
    borderWidth: 2.5,
    borderStyle: "rough",
    bubbleFill: "#1e293b",
    bubbleStroke: "#f8fafc",
    bubbleTextColor: "#f8fafc",
    captionFill: "#334155",
    captionTextColor: "#f8fafc",
    sfxColor: "#fde047",
    defaultFontFamily: "Patrick Hand",
    defaultFontSize: 17,
    gutter: 16,
    margin: 28,
  },
};

export const COMIC_THEME_IDS: readonly ComicThemeId[] = [
  "classroom-clean",
  "franco-belgian",
  "warm-notebook",
  "dyslexia-contrast",
  "coloring-book",
  "chalkboard",
] as const;

export const COMIC_THEME_LIST: readonly ComicThemeSpec[] = COMIC_THEME_IDS.map(
  (id) => COMIC_THEMES[id],
);

export function getComicTheme(id: ComicThemeId): ComicThemeSpec {
  return COMIC_THEMES[id] ?? COMIC_THEMES[DEFAULT_COMIC_THEME_ID];
}
