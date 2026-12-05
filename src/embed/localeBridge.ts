import type { StoreApi } from "zustand";
import { loadAllLocales, loadLocale } from "@/i18n/i18n-util.sync";
import {
  bublaDefaultLocale,
  isBublaLocale,
  setBublaLocale,
} from "@/i18n/locale";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { BublaLocale } from "@/types/comic";

export type EmbedI18nLocaleSetter = (locale: BublaLocale) => void;

export interface ApplyEmbedLocaleOptions {
  /** Optional isolated UI store instance (also updates shared `useUiStore`). */
  uiStore?: StoreApi<UiStore>;
  /** Optional direct `TypesafeI18n` `setLocale` callback. */
  setI18nLocale?: EmbedI18nLocaleSetter;
}

let allLocalesPreloaded = false;
const activeI18nSetters = new Set<EmbedI18nLocaleSetter>();

/**
 * Normalizes any host-provided locale string to a supported Bubla locale (`en`, `cs`, `sk`, `pl`).
 */
export function normalizeEmbedLocale(locale: unknown): BublaLocale {
  if (typeof locale === "string") {
    const trimmed = locale.trim().toLowerCase();
    if (isBublaLocale(trimmed)) {
      return trimmed;
    }
    const base = trimmed.split(/[-_]/)[0];
    if (base && isBublaLocale(base)) {
      return base;
    }
  }
  return bublaDefaultLocale;
}

/**
 * Synchronously loads all four Bubla translation dictionaries (`en`, `cs`, `sk`, `pl`)
 * into `typesafe-i18n` so switching locales never flickers or suspends.
 */
export function ensureEmbedLocalesLoaded(): void {
  if (allLocalesPreloaded) return;
  loadAllLocales();
  allLocalesPreloaded = true;
}

/**
 * Registers an active `<TypesafeI18n>` instance's `setLocale` function so
 * imperative `applyEmbedLocale(locale)` updates React i18n context immediately.
 */
export function registerEmbedLocaleSetter(
  setter: EmbedI18nLocaleSetter,
): () => void {
  activeI18nSetters.add(setter);
  return () => {
    activeI18nSetters.delete(setter);
  };
}

/**
 * Applies a Bubla UI locale across `TypesafeI18n`, `setBublaLocale`, and `useUiStore`
 * (plus any isolated embed `uiStore` passed via `options`).
 */
export function applyEmbedLocale(
  locale: BublaLocale | string,
  options?: ApplyEmbedLocaleOptions,
): BublaLocale {
  const normalized = normalizeEmbedLocale(locale);

  ensureEmbedLocalesLoaded();
  loadLocale(normalized);
  setBublaLocale(normalized);

  const isIsolatedStore = Boolean(options?.uiStore && options.uiStore !== useUiStore);

  if (isIsolatedStore) {
    if (options!.uiStore!.getState().locale !== normalized) {
      options!.uiStore!.getState().setLocale(normalized);
    }
  } else {
    if (useUiStore.getState().locale !== normalized) {
      useUiStore.getState().setLocale(normalized);
    }
  }

  if (options?.setI18nLocale) {
    try {
      options.setI18nLocale(normalized);
    } catch {
      // Isolate React context setter errors during concurrent teardown
    }
  }

  if (!isIsolatedStore) {
    for (const setter of Array.from(activeI18nSetters)) {
      if (setter === options?.setI18nLocale) continue;
      try {
        setter(normalized);
      } catch {
        // Isolate individual mounted instance errors
      }
    }
  }

  return normalized;
}
