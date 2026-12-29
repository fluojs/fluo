# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

### Core (@fluojs/i18n)

| Export | Description |
|---|---|
| `I18nModule` | Module facade for registering the core i18n service surface; providers are global by default and can be kept module-local with `global: false`. |
| `I18nService` | Core service that owns detached options/catalog snapshots, resolves translations, exposes static `I18nService.create(options)`, and provides explicit-locale `Intl` formatting helpers (`formatDateTime`, `formatNumber`, `formatCurrency`, `formatPercent`, `formatList`, `formatRelativeTime`). |
| `I18nError` | Base i18n package error with a stable error code. |

**Types:** `I18nModuleOptions`, `I18nMessageCatalogs`, `I18nMessageTree`, `I18nTranslateOptions`, `I18nInterpolationValues`, `I18nMissingMessageHandler`, `I18nMissingMessageContext`, `I18nLocale`, `I18nTranslationKey`, `I18nErrorCode`, `I18nFallbackLocales`, `I18nFormatOptions`, `I18nFormatterOptions`, `I18nDateTimeFormatOptions`, `I18nNumberFormatOptions`, `I18nCurrencyFormatOptions`, `I18nListFormatOptions`, `I18nRelativeTimeFormatOptions`, `I18nNamedDateTimeFormats`, `I18nNamedNumberFormats`, `I18nNamedListFormats`, `I18nNamedRelativeTimeFormats`.

### HTTP Adapter (@fluojs/i18n/http)

| Export | Description |
|---|---|
| `resolveHttpLocale` | Resolves and stores locale metadata on the `RequestContext`. |
| `getHttpLocale` | Retrieves locale metadata from the `RequestContext`. |
| `setHttpLocale` | Manually stores locale metadata on the `RequestContext`. |
| `createAcceptLanguageLocalePolicyResolver` | Creates a policy resolver for `Accept-Language` headers with regional normalization and wildcard fallback controls. |
| `parseAcceptLanguage` | Utility to parse `Accept-Language` header into q-value preferences. |
| `HTTP_LOCALE_CONTEXT_KEY` | Context key used to store locale metadata on `RequestContext`. |

**Types:** `HttpLocaleContext`, `HttpLocaleResolver`, `HttpLocaleResolverInput`, `HttpLocaleResolverResult`, `ResolveHttpLocaleOptions`, `AcceptLanguageLocaleResolverOptions`, `AcceptLanguageLocalePolicyResolverOptions`, `AcceptLanguagePreference`.

### Non-HTTP Adapters (@fluojs/i18n/adapters)

| Export | Description |
|---|---|
| `resolveLocale` | Resolves locale metadata from an explicit non-HTTP resolver chain. |
| `bindLocale` | Resolves and stores locale metadata in a caller-provided adapter store. |
| `setAdapterLocale` | Manually stores locale metadata in a caller-provided adapter store. |
| `getAdapterLocale` | Retrieves locale metadata from a caller-provided adapter store. |
| `createWeakMapLocaleStore` | Creates per-object metadata storage without mutating transport contexts. |
| `createHeaderLocalePolicyResolver` | Creates a header policy resolver for caller-owned header abstractions with regional normalization and wildcard fallback handling. |
| `createQueryLocaleResolver` | Creates a resolver for query, CLI option, or request parameter abstractions. |
| `createCookieLocaleResolver` | Creates a resolver for caller-owned cookie abstractions. |
| `createStorageLocaleResolver` | Creates a resolver for local storage, server session, socket data, or CLI config abstractions. |

**Types:** `LocaleAdapterContext`, `LocaleAdapterResolver`, `LocaleAdapterResolverInput`, `LocaleAdapterResolverResult`, `LocaleAdapterStore`, `ResolveLocaleOptions`, `BindLocaleOptions`, `HeaderLocaleResolverOptions`, `HeaderLocalePolicyResolverOptions`, `QueryLocaleResolverOptions`, `CookieLocaleResolverOptions`, `StorageLocaleResolverOptions`.

### Validation Integration (@fluojs/i18n/validation)

| Export | Description |
|---|---|
| `createValidationIssueTranslationKeys(issue, keyPrefix?)` | Builds default translation key candidates from validation issue source, field path, and code. |
| `localizeValidationIssue(i18n, issue, options, index?)` | Returns a validation issue snapshot with a localized message when a candidate key resolves. |
| `localizeValidationIssues(i18n, issues, options)` | Localizes an issue list without mutating the original issues. |
| `localizeDtoValidationError(i18n, error, options)` | Creates a new `DtoValidationError` with localized issue messages. |

**Types:** `LocalizeValidationIssuesOptions`, `ValidationIssueTranslationKeyBuilder`, `ValidationIssueTranslationKeyContext`.

### ICU MessageFormat (@fluojs/i18n/icu)

| Export | Description |
|---|---|
| `IcuI18nService` | Service that resolves messages through `I18nService` before ICU formatting; creates standalone instances via static `IcuI18nService.create(options)`. |

**Types:** `I18nIcuTranslateOptions`, `I18nIcuValue`, `I18nIcuValues`.

### Filesystem Loader (@fluojs/i18n/loaders/fs)

| Export | Description |
|---|---|
| `FileSystemI18nLoader` | Node.js JSON filesystem loader class with static `FileSystemI18nLoader.create(options)`. |

**Types:** `I18nLoader`, `I18nLoaderLoadOptions`, `FileSystemI18nLoaderOptions`.

### Remote Loader (@fluojs/i18n/loaders/remote)

| Export | Description |
|---|---|
| `RemoteI18nLoader` | Provider-backed remote catalog loader class with static `RemoteI18nLoader.create(options)`. |
| `CachedRemoteI18nLoader` | In-memory cache wrapper implementation with static `CachedRemoteI18nLoader.create(options)` and explicit `invalidate(...)` and `clear()` controls. |

**Types:** `I18nLoader`, `I18nLoaderLoadOptions`, `RemoteI18nCatalogProvider`, `RemoteI18nCatalogRequest`, `RemoteI18nLoaderOptions`, `CachedI18nLoader`, `CachedI18nLoaderKeyInput`, `CachedI18nLoaderOptions`.

### Catalog Type Generation (@fluojs/i18n/typegen)

| Export | Description |
|---|---|
| `generateI18nCatalogTypes(inputs, options?)` | Generates deterministic TypeScript key declarations from in-memory catalog trees. |
| `generateI18nCatalogTypesFromDirectory(options)` | Reads locale/namespace JSON catalogs from disk and generates key declarations. |

**Types:** `I18nCatalogTypegenInput`, `I18nCatalogTypegenOptions`, `I18nCatalogTypegenDirectoryOptions`. Generated declaration defaults include `I18nCatalogKey`, `I18nCatalogNamespace`, `I18nCatalogKeyByNamespace`, `I18nCatalogNamespaceKey`, `I18nCatalogTypedTranslateOptions`, `I18nCatalogTypedTranslate`, and `I18nCatalogTypedService`.
