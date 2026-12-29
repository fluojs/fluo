# Catalog Aggregation and Fallback Migration

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./catalogs.ko.md)

When migrating from NestJS i18n, load every required locale and namespace before the synchronous `I18nModule.forRoot(...)` call. Do not carry a NestJS loader configuration into module registration:

```ts
import { Module } from '@fluojs/core';
import { I18nModule } from '@fluojs/i18n';
import { FileSystemI18nLoader } from '@fluojs/i18n/loaders/fs';

const locales = ['en', 'ko'] as const;
const namespaces = ['common', 'validation'] as const;
const catalogLoader = FileSystemI18nLoader.create({
  rootDir: new URL('./locales', import.meta.url).pathname,
});

const catalogEntries = await Promise.all(
  locales.map(async (locale) => {
    const namespaceEntries = await Promise.all(
      namespaces.map(async (namespace) => [
        namespace,
        await catalogLoader.load(locale, namespace),
      ] as const),
    );

    return [locale, Object.fromEntries(namespaceEntries)] as const;
  }),
);
const catalogs = Object.fromEntries(catalogEntries);

@Module({
  imports: [
    I18nModule.forRoot({
      defaultLocale: 'en',
      supportedLocales: locales,
      fallbackLocales: { ko: ['en'] },
      catalogs,
    }),
  ],
})
class AppModule {}
```

The aggregate preserves namespace boundaries: use `i18n.translate('title', { locale: 'ko', namespace: 'common' })` for `locales/ko/common.json`, rather than shallow-merging namespace trees. A missing catalog file rejects aggregation with `I18N_MISSING_CATALOG`; `fallbackLocales` applies only to message lookup after catalogs exist.

Convert NestJS i18n fallback intent explicitly:

```ts
// NestJS i18n
I18nModule.forRoot({
  fallbackLanguage: 'en',
  fallbacks: { ko: 'en' },
});

// fluo
I18nModule.forRoot({
  defaultLocale: 'en',
  fallbackLocales: { ko: ['en'] },
  catalogs,
});
```

Completing asynchronous aggregation before registration does not change the [translation lookup order](./translation.md) or add `forRootAsync(...)`.
