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
  Record<EducationalStickerKind, keyof TranslationFunctions["stickers"]>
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

export function getStickerLabel(
  kind: EducationalStickerKind,
  LL: TranslationFunctions,
): string {
  const key = STICKER_I18N_KEY[kind];
  return LL.stickers[key]();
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
