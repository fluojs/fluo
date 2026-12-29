# Catalog type generation

[All topics](./README.md) · [Related section](./guides/type-generation.md#catalog-type-generation) · [한국어](./catalog-typegen.ko.md)

## Namespace declarations

The directory helper scans `${rootDir}/${locale}/**/*.json`, validates each JSON file as an `I18nMessageTree`, and emits deterministic TypeScript declaration text. Filesystem namespace paths are preserved the same way loaders receive them: `locales/en/admin/common.json` contributes namespace `admin/common`, and nested leaves become fully qualified keys such as `admin/common.dashboard.title`. This matches `I18nService.translate('dashboard.title', { namespace: 'admin/common', ... })`, which prefixes the namespace exactly before lookup.

The generated declaration text includes fully qualified key unions, namespace unions, namespace-to-leaf-key maps, and opt-in typed facade types. For example, `admin/common.dashboard.title` is available as a fully qualified key, while the same message can be represented as namespace `admin/common` plus leaf key `dashboard.title` through `I18nCatalogNamespaceKey<"admin/common">`.

## Typed facade

```ts
import type { I18nCatalogTypedService } from './generated-i18n-catalog.d.ts';

const typedI18n: I18nCatalogTypedService = {
  translate: i18n.translate.bind(i18n),
  translateInNamespace: (namespace, key, options) => i18n.translate(key, { ...options, namespace }),
};

typedI18n.translate('admin/common.dashboard.title', { locale: 'en' });
typedI18n.translateInNamespace('admin/common', 'dashboard.title', { locale: 'en' });
```

The explicit type annotation narrows the bound `translate` to generated catalog keys. Using `satisfies` alone checks the object's compatibility but preserves the broad `key: string` signature.

These helper declarations are type-only and application-owned. They do not add runtime wrappers, do not import framework bridges, and do not change the broad runtime `I18nService.translate(key: string, options)` signature.

- [Typegen implementation](../src/typegen.ts)
- [Typegen regression](../src/typegen.test.ts)
