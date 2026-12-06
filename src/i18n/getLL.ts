import { i18nObject } from "./i18n-util";
import { loadAllLocales } from "./i18n-util.sync";
import type { Locales, TranslationFunctions } from "./i18n-types";
import { getFumettoLocale } from "./locale";

const cache: Partial<Record<Locales, TranslationFunctions>> = {};
let localesLoaded = false;

/**
 * Synchronous translation accessor for plain `.ts` files (stores, exporters, commands, configs).
 * Loads all locales via the sync util on first call and caches per-locale `LL` instances.
 */
export function getLL(locale?: Locales): TranslationFunctions {
  if (!localesLoaded) {
    loadAllLocales();
    localesLoaded = true;
  }
  const loc = locale ?? getFumettoLocale();
  let ll = cache[loc];
  if (!ll) {
    ll = i18nObject(loc);
    cache[loc] = ll;
  }
  return ll;
}

/** Clear cached LL instances (e.g. after dynamic reload or in tests). */
export function clearLLCache(): void {
  for (const key of Object.keys(cache)) {
    delete cache[key as Locales];
  }
}
