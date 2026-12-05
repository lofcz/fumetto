import type { Locales } from "./i18n-types";
import { isLocale } from "./i18n-util";

export type { Locales };

declare global {
  interface Window {
    /** Set by the embedding host (e.g. sciobot-next) before Bubla mount in embed mode */
    __BUBLA_LOCALE__?: string;
  }
}

export const BUBLA_LOCALES: readonly Locales[] = ["en", "cs", "sk", "pl"] as const;

export const bublaDefaultLocale: Locales = "en";

export function isBublaLocale(value: unknown): value is Locales {
  return typeof value === "string" && isLocale(value);
}

function detectLocale(): Locales {
  if (typeof window === "undefined") return bublaDefaultLocale;

  try {
    const urlLocale = new URLSearchParams(window.location.search).get("locale");
    if (urlLocale && isBublaLocale(urlLocale)) return urlLocale;
  } catch {
    // Ignore non-standard location objects in test/embed environments
  }

  const hostLocale = window.__BUBLA_LOCALE__;
  if (hostLocale && isBublaLocale(hostLocale)) return hostLocale;

  return bublaDefaultLocale;
}

let currentLocale: Locales | null = null;
const listeners = new Set<(locale: Locales) => void>();

export function getBublaLocale(): Locales {
  return currentLocale ?? detectLocale();
}

export function setBublaLocale(locale: Locales): void {
  if (!isBublaLocale(locale)) return;
  const previous = getBublaLocale();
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

export function subscribeBublaLocale(listener: (locale: Locales) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
