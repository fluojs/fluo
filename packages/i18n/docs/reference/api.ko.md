# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

### 코어 (@fluojs/i18n)

| Export | 설명 |
|---|---|
| `I18nModule` | Core i18n service surface를 등록하는 모듈 facade입니다. Provider는 기본적으로 global이며 `global: false`로 module-local로 유지할 수 있습니다. |
| `I18nService` | Detached option/catalog snapshot을 소유하고 translation을 resolve하며 static `I18nService.create(options)` 및 explicit-locale `Intl` formatting helper(`formatDateTime`, `formatNumber`, `formatCurrency`, `formatPercent`, `formatList`, `formatRelativeTime`)를 제공하는 core service입니다. |
| `I18nError` | 안정적인 에러 코드를 포함하는 기본 i18n 패키지 에러입니다. |

**타입:** `I18nModuleOptions`, `I18nMessageCatalogs`, `I18nMessageTree`, `I18nTranslateOptions`, `I18nInterpolationValues`, `I18nMissingMessageHandler`, `I18nMissingMessageContext`, `I18nLocale`, `I18nTranslationKey`, `I18nErrorCode`, `I18nFallbackLocales`, `I18nFormatOptions`, `I18nFormatterOptions`, `I18nDateTimeFormatOptions`, `I18nNumberFormatOptions`, `I18nCurrencyFormatOptions`, `I18nListFormatOptions`, `I18nRelativeTimeFormatOptions`, `I18nNamedDateTimeFormats`, `I18nNamedNumberFormats`, `I18nNamedListFormats`, `I18nNamedRelativeTimeFormats`.

### HTTP 어댑터 (@fluojs/i18n/http)

| Export | 설명 |
|---|---|
| `resolveHttpLocale` | `RequestContext`에서 로케일 메타데이터를 확인하고 저장합니다. |
| `getHttpLocale` | `RequestContext`에서 로케일 메타데이터를 가져옵니다. |
| `setHttpLocale` | `RequestContext`에 로케일 메타데이터를 수동으로 저장합니다. |
| `createAcceptLanguageLocalePolicyResolver` | Regional normalization과 wildcard fallback 제어를 제공하는 `Accept-Language` 헤더용 정책 리졸버를 생성합니다. |
| `parseAcceptLanguage` | `Accept-Language` 헤더를 q-value 선호도로 파싱하는 유틸리티입니다. |
| `HTTP_LOCALE_CONTEXT_KEY` | `RequestContext`에 로케일 메타데이터를 저장할 때 사용하는 컨텍스트 키입니다. |

**타입:** `HttpLocaleContext`, `HttpLocaleResolver`, `HttpLocaleResolverInput`, `HttpLocaleResolverResult`, `ResolveHttpLocaleOptions`, `AcceptLanguageLocaleResolverOptions`, `AcceptLanguageLocalePolicyResolverOptions`, `AcceptLanguagePreference`.

### Non-HTTP Adapters (@fluojs/i18n/adapters)

| Export | 설명 |
|---|---|
| `resolveLocale` | 명시적 non-HTTP resolver chain에서 locale metadata를 resolve합니다. |
| `bindLocale` | Caller-provided adapter store에 locale metadata를 resolve하고 저장합니다. |
| `setAdapterLocale` | Caller-provided adapter store에 locale metadata를 수동으로 저장합니다. |
| `getAdapterLocale` | Caller-provided adapter store에서 locale metadata를 가져옵니다. |
| `createWeakMapLocaleStore` | Transport context를 mutate하지 않는 per-object metadata storage를 생성합니다. |
| `createHeaderLocalePolicyResolver` | Regional normalization과 wildcard fallback handling을 갖춘 caller-owned header abstraction용 헤더 정책 리졸버를 생성합니다. |
| `createQueryLocaleResolver` | Query, CLI option, request parameter abstraction용 resolver를 생성합니다. |
| `createCookieLocaleResolver` | Caller-owned cookie abstraction용 resolver를 생성합니다. |
| `createStorageLocaleResolver` | Local storage, server session, socket data, CLI config abstraction용 resolver를 생성합니다. |

**타입:** `LocaleAdapterContext`, `LocaleAdapterResolver`, `LocaleAdapterResolverInput`, `LocaleAdapterResolverResult`, `LocaleAdapterStore`, `ResolveLocaleOptions`, `BindLocaleOptions`, `HeaderLocaleResolverOptions`, `HeaderLocalePolicyResolverOptions`, `QueryLocaleResolverOptions`, `CookieLocaleResolverOptions`, `StorageLocaleResolverOptions`.

### Validation Integration (@fluojs/i18n/validation)

| Export | 설명 |
|---|---|
| `createValidationIssueTranslationKeys(issue, keyPrefix?)` | validation issue source, field path, code에서 기본 translation key candidate를 생성합니다. |
| `localizeValidationIssue(i18n, issue, options, index?)` | candidate key가 resolve되면 localized message가 포함된 validation issue snapshot을 반환합니다. |
| `localizeValidationIssues(i18n, issues, options)` | 원본 issue를 mutate하지 않고 issue list를 localize합니다. |
| `localizeDtoValidationError(i18n, error, options)` | localized issue message를 가진 새 `DtoValidationError`를 생성합니다. |

**타입:** `LocalizeValidationIssuesOptions`, `ValidationIssueTranslationKeyBuilder`, `ValidationIssueTranslationKeyContext`.

### ICU MessageFormat (@fluojs/i18n/icu)

| Export | 설명 |
|---|---|
| `IcuI18nService` | `I18nService`로 메시지를 resolve한 뒤 ICU formatting을 수행하는 service이며 static `IcuI18nService.create(options)`로 독립 인스턴스를 생성합니다. |

**타입:** `I18nIcuTranslateOptions`, `I18nIcuValue`, `I18nIcuValues`.

### 파일시스템 로더 (@fluojs/i18n/loaders/fs)

| Export | 설명 |
|---|---|
| `FileSystemI18nLoader` | Static `FileSystemI18nLoader.create(options)`를 제공하는 Node.js JSON 파일시스템 로더 클래스입니다. |

**타입:** `I18nLoader`, `I18nLoaderLoadOptions`, `FileSystemI18nLoaderOptions`.

### Remote Loader (@fluojs/i18n/loaders/remote)

| Export | 설명 |
|---|---|
| `RemoteI18nLoader` | Static `RemoteI18nLoader.create(options)`를 제공하는 Provider-backed remote catalog loader 클래스 구현체입니다. |
| `CachedRemoteI18nLoader` | Static `CachedRemoteI18nLoader.create(options)`와 explicit `invalidate(...)` 및 `clear()` control을 제공하는 cache wrapper 구현체입니다. |

**타입:** `I18nLoader`, `I18nLoaderLoadOptions`, `RemoteI18nCatalogProvider`, `RemoteI18nCatalogRequest`, `RemoteI18nLoaderOptions`, `CachedI18nLoader`, `CachedI18nLoaderKeyInput`, `CachedI18nLoaderOptions`.

### Catalog Type Generation (@fluojs/i18n/typegen)

| Export | 설명 |
|---|---|
| `generateI18nCatalogTypes(inputs, options?)` | In-memory catalog tree에서 deterministic TypeScript key declaration을 생성합니다. |
| `generateI18nCatalogTypesFromDirectory(options)` | Disk의 locale/namespace JSON catalog를 읽고 key declaration을 생성합니다. |

**타입:** `I18nCatalogTypegenInput`, `I18nCatalogTypegenOptions`, `I18nCatalogTypegenDirectoryOptions`. Generated declaration 기본값에는 `I18nCatalogKey`, `I18nCatalogNamespace`, `I18nCatalogKeyByNamespace`, `I18nCatalogNamespaceKey`, `I18nCatalogTypedTranslateOptions`, `I18nCatalogTypedTranslate`, `I18nCatalogTypedService`가 포함됩니다.
