import type { StoreApi, UseBoundStore } from "zustand";
import type { EducationalStickerKind } from "@/components/Canvas/StickerLayer";
import type { TranslationFunctions } from "@/i18n/i18n-types";
import { loadLocale } from "@/i18n/i18n-util.sync";
import { setFumettoLocale } from "@/i18n/locale";
import type { ComicStore } from "@/store/comicStore";
import type {
  ComicCommandEnvelope,
  ComicCommandType,
} from "@/store/commands";
import { MIN_ZOOM } from "@/store/uiStore";
import type { FumettoLocale } from "@/types/comic";
import {
  IMAGE_TEXT_PRESET_MAP,
  isImageTextKind,
} from "@/utils/stickerArtwork";

export const STAGE_FIT_PADDING_PX = 48;
export const RIGHT_OVERLAY_BREAKPOINT_PX = 1120;
export const LEFT_OVERLAY_BREAKPOINT_PX = 820;

/**
 * Computes the zoom factor needed to fit a comic page inside the visible stage
 * viewport with breathing room, never exceeding 100% or dropping below MIN_ZOOM.
 */
export function computeFitZoom(
  stageWidth: number,
  stageHeight: number,
  pageWidth: number,
  pageHeight: number,
  paddingPx: number = STAGE_FIT_PADDING_PX,
): number {
  if (
    !Number.isFinite(stageWidth) ||
    !Number.isFinite(stageHeight) ||
    !Number.isFinite(pageWidth) ||
    !Number.isFinite(pageHeight) ||
    stageWidth <= 0 ||
    stageHeight <= 0 ||
    pageWidth <= 0 ||
    pageHeight <= 0
  ) {
    return 1;
  }
  const availableWidth = Math.max(1, stageWidth - paddingPx);
  const availableHeight = Math.max(1, stageHeight - paddingPx);
  const rawFit = Math.min(availableWidth / pageWidth, availableHeight / pageHeight, 1);
  const clamped = Math.max(MIN_ZOOM, Math.min(1, rawFit));
  return Math.max(MIN_ZOOM, Math.floor(clamped * 100) / 100);
}

/**
 * Determines which sidebars should start open so floating overlay drawers do not
 * cover the canvas or controls on narrow viewports.
 */
export function getResponsiveSidebarDefaults(viewportWidth: number): {
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
} {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return { leftSidebarOpen: true, rightSidebarOpen: true };
  }
  return {
    leftSidebarOpen: viewportWidth > LEFT_OVERLAY_BREAKPOINT_PX,
    rightSidebarOpen: viewportWidth > RIGHT_OVERLAY_BREAKPOINT_PX,
  };
}

export const STICKER_I18N_KEY: Readonly<
  Partial<Record<EducationalStickerKind, keyof TranslationFunctions["stickers"]>>
> = {
  "arrow-right": "arrowRight",
  "arrow-left": "arrowLeft",
  "arrow-up": "arrowUp",
  "arrow-down": "arrowDown",
  "arrow-curved": "arrowCurved",
  lightbulb: "lightbulb",
  checkmark: "checkmark",
  question: "question",
  star: "star",
  exclamation: "exclamation",
  microscope: "microscope",
  burst: "burst",
};

const EXTENDED_STICKER_LABELS: Readonly<
  Record<FumettoLocale, Readonly<Record<string, string>>>
> = {
  en: {
    "shape-rect": "Rectangle",
    "shape-circle": "Circle",
    "shape-arrow": "Arrow",
    "shape-curved-arrow": "Curved arrow",
    "shape-highlight": "Highlight band",
    "shape-ring": "Focus ring",
    "shape-line": "Line",
    "image-text-impact": "Impact title",
    "image-text-hand": "Floating caption",
    "image-text-stamp": "Comic stamp",
  },
  cs: {
    "shape-rect": "Obdélník",
    "shape-circle": "Kruh",
    "shape-arrow": "Šipka",
    "shape-curved-arrow": "Zahnutá šipka",
    "shape-highlight": "Zvýrazňovač",
    "shape-ring": "Kroužek",
    "shape-line": "Čára",
    "image-text-impact": "Komiksový titulek",
    "image-text-hand": "Ruční popisek",
    "image-text-stamp": "Razítko",
  },
  sk: {
    "shape-rect": "Obdĺžnik",
    "shape-circle": "Kruh",
    "shape-arrow": "Šípka",
    "shape-curved-arrow": "Zahnutá šípka",
    "shape-highlight": "Zvýrazňovač",
    "shape-ring": "Krúžok",
    "shape-line": "Čiara",
    "image-text-impact": "Komiksový titulok",
    "image-text-hand": "Ručný popisok",
    "image-text-stamp": "Pečiatka",
  },
  pl: {
    "shape-rect": "Prostokąt",
    "shape-circle": "Koło",
    "shape-arrow": "Strzałka",
    "shape-curved-arrow": "Zakrzywiona strzałka",
    "shape-highlight": "Zakreślenie",
    "shape-ring": "Pierścień",
    "shape-line": "Linia",
    "image-text-impact": "Tytuł komiksowy",
    "image-text-hand": "Odręczny podpis",
    "image-text-stamp": "Pieczątka",
  },
};

function inferLocaleFromLL(LL: TranslationFunctions): FumettoLocale {
  try {
    const wordless = LL.topBar.wordlessMode();
    if (/Němý/i.test(wordless)) return "cs";
    if (/Nemý/i.test(wordless)) return "sk";
    if (/bez słów/i.test(wordless)) return "pl";
  } catch {
    // Fallback to English
  }
  return "en";
}

export function getStickerLabel(
  kind: EducationalStickerKind,
  LL: TranslationFunctions,
  locale?: FumettoLocale,
): string {
  const key = STICKER_I18N_KEY[kind];
  if (key) {
    return LL.stickers[key]();
  }
  const effectiveLocale = locale ?? inferLocaleFromLL(LL);
  if (isImageTextKind(kind)) {
    const preset = IMAGE_TEXT_PRESET_MAP[kind];
    return preset.labels[effectiveLocale] ?? preset.labels.en;
  }
  return (
    EXTENDED_STICKER_LABELS[effectiveLocale]?.[kind] ??
    EXTENDED_STICKER_LABELS.en[kind] ??
    kind
  );
}

export interface ApplyTopBarLocaleChangeParams {
  nextLocale: FumettoLocale;
  readOnly: boolean;
  comicStore: UseBoundStore<StoreApi<ComicStore>>;
  setStoreLocale: (locale: FumettoLocale) => void;
  setI18nLocale?: (locale: FumettoLocale) => void;
  onLocaleChange?: (locale: FumettoLocale) => void;
  dispatchCommand: <T extends ComicCommandType>(
    command: ComicCommandEnvelope<T>,
  ) => unknown;
}

/**
 * Applies a locale switch initiated from TopBar, notifying the host before
 * touching document metadata so host-managed unmodified starters re-localize
 * without tripping a stale documentVersion guard.
 */
export function applyTopBarLocaleChange({
  nextLocale,
  readOnly,
  comicStore,
  setStoreLocale,
  setI18nLocale,
  onLocaleChange,
  dispatchCommand,
}: ApplyTopBarLocaleChangeParams): void {
  loadLocale(nextLocale);
  setFumettoLocale(nextLocale);
  setStoreLocale(nextLocale);
  setI18nLocale?.(nextLocale);
  onLocaleChange?.(nextLocale);
  if (!readOnly && comicStore.getState().document.locale !== nextLocale) {
    dispatchCommand({
      type: "comic.setDescription",
      payload: { locale: nextLocale },
      meta: { source: "ui", label: "Change locale", commit: false },
    });
  }
}
