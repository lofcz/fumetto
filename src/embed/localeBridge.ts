import type { StoreApi } from "zustand";
import { loadAllLocales, loadLocale } from "@/i18n/i18n-util.sync";
import {
  fumettoDefaultLocale,
  isFumettoLocale,
  setFumettoLocale,
} from "@/i18n/locale";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { FumettoLocale } from "@/types/comic";

export type EmbedI18nLocaleSetter = (locale: FumettoLocale) => void;

export interface ApplyEmbedLocaleOptions {
  /** Optional isolated UI store instance (also updates shared `useUiStore`). */
  uiStore?: StoreApi<UiStore>;
  /** Optional direct `TypesafeI18n` `setLocale` callback. */
  setI18nLocale?: EmbedI18nLocaleSetter;
}

let allLocalesPreloaded = false;
const activeI18nSetters = new Set<EmbedI18nLocaleSetter>();
const i18nSettersByUiStore = new WeakMap<
  StoreApi<UiStore>,
  Set<EmbedI18nLocaleSetter>
>();

/**
 * Normalizes any host-provided locale string to a supported Fumetto locale (`en`, `cs`, `sk`, `pl`).
 */
export function normalizeEmbedLocale(locale: unknown): FumettoLocale {
  if (typeof locale === "string") {
    const trimmed = locale.trim().toLowerCase();
    if (isFumettoLocale(trimmed)) {
      return trimmed;
    }
    const base = trimmed.split(/[-_]/)[0];
    if (base && isFumettoLocale(base)) {
      return base;
    }
  }
  return fumettoDefaultLocale;
}

/**
 * Synchronously loads all four Fumetto translation dictionaries (`en`, `cs`, `sk`, `pl`)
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
 * When `uiStore` is an isolated embed store (`uiStore !== useUiStore`), the
 * setter is scoped strictly to that store so concurrent mounts never leak.
 */
export function registerEmbedLocaleSetter(
  setter: EmbedI18nLocaleSetter,
  uiStore?: StoreApi<UiStore>,
): () => void {
  const isIsolatedStore = Boolean(uiStore && uiStore !== useUiStore);
  if (isIsolatedStore && uiStore) {
    let storeSetters = i18nSettersByUiStore.get(uiStore);
    if (!storeSetters) {
      storeSetters = new Set();
      i18nSettersByUiStore.set(uiStore, storeSetters);
    }
    storeSetters.add(setter);
    return () => {
      storeSetters?.delete(setter);
    };
  }

  activeI18nSetters.add(setter);
  return () => {
    activeI18nSetters.delete(setter);
  };
}

/**
 * Applies a Fumetto UI locale across `TypesafeI18n` and `uiStore` (or global
 * `setFumettoLocale` + shared `useUiStore` when not using an isolated embed store).
 */
export function applyEmbedLocale(
  locale: FumettoLocale | string,
  options?: ApplyEmbedLocaleOptions,
): FumettoLocale {
  const normalized = normalizeEmbedLocale(locale);

  ensureEmbedLocalesLoaded();
  loadLocale(normalized);

  const isIsolatedStore = Boolean(options?.uiStore && options.uiStore !== useUiStore);

  if (isIsolatedStore && options?.uiStore) {
    if (options.uiStore.getState().locale !== normalized) {
      options.uiStore.getState().setLocale(normalized);
    }
  } else {
    setFumettoLocale(normalized);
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

  if (isIsolatedStore && options?.uiStore) {
    const storeSetters = i18nSettersByUiStore.get(options.uiStore);
    if (storeSetters) {
      for (const setter of Array.from(storeSetters)) {
        if (setter === options.setI18nLocale) continue;
        try {
          setter(normalized);
        } catch {
          // Isolate individual mounted instance errors
        }
      }
    }
  } else {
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
