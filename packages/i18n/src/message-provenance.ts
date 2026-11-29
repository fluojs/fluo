import { resolveCatalogMessage, resolveNestedDottedCatalogMessage } from './catalog.js';
import type { I18nLocale, I18nMessageCatalogs } from './types.js';

// Exhaust the legacy pass before trying any new match, so a requested-locale literal cannot mask an existing fallback.
const CATALOG_LOOKUP_PASSES = [resolveCatalogMessage, resolveNestedDottedCatalogMessage] as const;

export interface I18nMessageProvenance {
  readonly locale: I18nLocale;
  readonly message: string;
}

export function resolveMessageProvenance(
  catalogs: I18nMessageCatalogs | undefined,
  locales: readonly I18nLocale[],
  key: string,
): I18nMessageProvenance | undefined {
  for (const resolveMessage of CATALOG_LOOKUP_PASSES) {
    for (const locale of locales) {
      const message = resolveMessage(catalogs?.[locale], key);

      if (message !== undefined) {
        return Object.freeze({ locale, message });
      }
    }
  }

  return undefined;
}
