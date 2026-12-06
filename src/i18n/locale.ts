import type { Locales } from "./i18n-types";
import { isLocale } from "./i18n-util";

export type { Locales };

declare global {
  interface Window {
    /** Set by the embedding host (e.g. sciobot-next) before Fumetto mount in embed mode */
    __FUMETTO_LOCALE__?: string;
  }
}

export const FUMETTO_LOCALES: readonly Locales[] = ["en", "cs", "sk", "pl"] as const;

export const fumettoDefaultLocale: Locales = "en";

export function isFumettoLocale(value: unknown): value is Locales {
  return typeof value === "string" && isLocale(value);
}

function detectLocale(): Locales {
  if (typeof window === "undefined") return fumettoDefaultLocale;

  try {
    const urlLocale = new URLSearchParams(window.location.search).get("locale");
    if (urlLocale && isFumettoLocale(urlLocale)) return urlLocale;
  } catch {
    // Ignore non-standard location objects in test/embed environments
  }

  const hostLocale = window.__FUMETTO_LOCALE__;
  if (hostLocale && isFumettoLocale(hostLocale)) return hostLocale;

  return fumettoDefaultLocale;
}

let currentLocale: Locales | null = null;
const listeners = new Set<(locale: Locales) => void>();

export function getFumettoLocale(): Locales {
  return currentLocale ?? detectLocale();
}

export function setFumettoLocale(locale: Locales): void {
  if (!isFumettoLocale(locale)) return;
  const previous = getFumettoLocale();
  currentLocale = locale;

  if (typeof document !== "undefined") {
    document.documentElement.lang = locale;
  }

  if (previous !== locale) {
    for (const listener of listeners) {
      listener(locale);
    }
  }
}

export function subscribeFumettoLocale(listener: (locale: Locales) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
