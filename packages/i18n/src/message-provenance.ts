import { resolveCatalogMessage, resolveNestedDottedCatalogMessage } from './catalog.js';
import type { I18nLocale, I18nMessageCatalogs } from './types.js';

// Exhaust the legacy pass before trying any new match, so a requested-locale literal cannot mask an existing fallback.
const CATALOG_LOOKUP_PASSES = [resolveCatalogMessage, resolveNestedDottedCatalogMessage] as const;

/** A catalog message paired with the locale that supplied it. */
export interface I18nMessageProvenance {
  readonly locale: I18nLocale;
  readonly message: string;
}

/**
 * Resolves a catalog message and its supplying locale, exhausting legacy lookup across the locale chain before trying nested dotted literals.
 *
 * @param catalogs Locale-scoped message catalogs, if configured.
 * @param locales Ordered locale chain to search in each pass.
 * @param lookup Fully qualified key and whether the caller needs the previous v1 lookup only.
 * @returns The matched message and supplying locale, or `undefined` if no enabled pass finds a message.
 */
export function resolveMessageProvenance(
  catalogs: I18nMessageCatalogs | undefined,
  locales: readonly I18nLocale[],
  { key, legacyOnly = false }: { readonly key: string; readonly legacyOnly?: boolean },
): I18nMessageProvenance | undefined {
  for (const resolveMessage of CATALOG_LOOKUP_PASSES) {
    for (const locale of locales) {
      const message = resolveMessage(catalogs?.[locale], key);

      if (message !== undefined) {
        return Object.freeze({ locale, message });
      }
    }

    if (legacyOnly) {
      break;
    }
  }

  return undefined;
}
