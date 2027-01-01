# @fluojs/i18n

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Framework-agnostic internationalization core surface for fluo applications.

<a id="when-to-use"></a>

## Overview

Use this package when you need a stable fluo-native package boundary for i18n work:

- application-level module registration through `I18nModule.forRoot(...)`
- a framework-agnostic `I18nService` for explicit-locale translation lookup
- `I18nService.create(...)` for standalone non-module usage
- locale-scoped message catalogs, deterministic fallback resolution, interpolation, and missing-message hooks
- optional ICU MessageFormat plural/select formatting through `@fluojs/i18n/icu`
- standard `Intl` formatting helpers with explicit locales
- explicit HTTP `RequestContext` locale helpers through `@fluojs/i18n/http`
- opt-in non-HTTP locale adapters for WebSocket, gRPC, CLI, local storage, and server-request abstractions through `@fluojs/i18n/adapters`
- opt-in `@fluojs/validation` issue localization through `@fluojs/i18n/validation`
- provider-backed remote catalog loading and opt-in cache wrappers through `@fluojs/i18n/loaders/remote`
- opt-in catalog key declaration generation and typed translation helper declarations through `@fluojs/i18n/typegen`
- shared option, catalog, locale, translation-key, and error types

`@fluojs/i18n` is intentionally not coupled to NestJS i18n, i18next, or next-intl. Its root entry point provides a standard-first alternative that stays close to the TC39 `Intl` baseline, while ICU MessageFormat support is isolated behind the dedicated `@fluojs/i18n/icu` subpath.

## Installation

On Node.js, the [supported range](../../docs/reference/node-support.md) is `^24.11.0 || ^26.0.0`. There is no package-wide `engines.node` installation gate.

```bash
npm install @fluojs/i18n
```

The root entry point depends only on `@fluojs/core`, does not declare a Node.js engine floor, and is safe to import in framework-agnostic bundles. Optional subpaths keep their integration dependencies as optional peers: install `intl-messageformat` for `@fluojs/i18n/icu`, `@fluojs/http` for `@fluojs/i18n/http`, and `@fluojs/validation` for `@fluojs/i18n/validation` when you opt into those surfaces. Existing subpath users should add those peer dependencies to their application or package manifest before upgrading to the release that includes this dependency boundary change.

## Quick Start

This module registration fragment belongs in an existing app. It does not include a server entrypoint; retain the application's [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) and decorator configuration.

```ts
import { Module } from '@fluojs/core';
import { I18nModule } from '@fluojs/i18n';

@Module({
  imports: [
    I18nModule.forRoot({
      defaultLocale: 'en',
      supportedLocales: ['en', 'ko'],
    }),
  ],
})
class AppModule {}
```

`I18nModule.forRoot(...)` exports `I18nService` as a global provider by default so sibling modules can inject the shared service after the root package is imported once. Pass `global: false` when the service should stay visible only to the module that imports the i18n module.

`I18nModule.forRoot(...)` is synchronous and captures final options when the module graph is defined. Finish asynchronous catalog or configuration loading at the application-owned bootstrap boundary before `I18nModule.forRoot(...)`, then pass the resolved catalogs and options into that registration call. This preserves the framework-agnostic root contract; it does not provide a NestJS dynamic-module runtime bridge or a `forRootAsync(...)` compatibility surface.

## Core APIs

`I18nModule.forRoot` · `I18nService` · `I18nService.create` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Keep platform-specific loaders outside the runtime-neutral root import.

## Error recognition

`isI18nError(...)` validates the versioned i18n owner contract before code-based handling. Remote loading, cancellation, and validation localization therefore preserve compatible duplicate-copy errors while rejecting plain lookalikes and incompatible versions.

## Compatible service copies

`I18nService` supports ordinary class injection across compatible same-realm package copies; option tokens remain isolated. `IcuI18nService` also accepts a compatible foreign service only after verifying the non-enumerable versioned owner capability and the complete lookup and formatting surface. It keeps the foreign service's catalog snapshot and locale resolution, so a fallback message is formatted using its supplying locale while `defaultValue` and missing-message handling retain the requested locale.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="catalog-aggregation-and-fallback-migration"></a>[Catalog Aggregation and Fallback Migration](./docs/guides/catalogs.md)
- <a id="core-translation"></a><a id="fallback-behavior"></a>[Core Translation](./docs/guides/translation.md)
- <a id="formatting"></a>[Formatting](./docs/guides/formatting.md)
- <a id="icu-messageformat"></a>[ICU MessageFormat](./docs/guides/icu.md)
- <a id="http-locale-context-adapter"></a>[HTTP Locale Context Adapter](./docs/guides/http-locale.md)
- <a id="non-http-locale-adapters"></a>[Non-HTTP Locale Adapters](./docs/guides/locale-adapters.md)
- <a id="validation-error-localization"></a>[Validation Error Localization](./docs/guides/validation.md)
- <a id="node-filesystem-loader"></a><a id="remote-catalog-loader"></a>[Node Filesystem Loader · Remote Catalog Loader](./docs/guides/loaders.md)
- <a id="catalog-type-generation"></a>[Catalog Type Generation](./docs/guides/type-generation.md)
- <a id="public-api"></a><a id="core-fluojsi18n"></a><a id="http-adapter-fluojsi18nhttp"></a><a id="non-http-adapters-fluojsi18nadapters"></a><a id="validation-integration-fluojsi18nvalidation"></a><a id="icu-messageformat-fluojsi18nicu"></a><a id="filesystem-loader-fluojsi18nloadersfs"></a><a id="remote-loader-fluojsi18nloadersremote"></a><a id="catalog-type-generation-fluojsi18ntypegen"></a>[Public API](./docs/reference/api.md)
- <a id="ecosystem-bridge-evaluation"></a><a id="post-mvp-roadmap"></a>[Ecosystem Bridge Evaluation · Post-MVP Roadmap](./docs/concepts/ecosystem.md)
- [Namespace declarations and generation rules](./docs/catalog-typegen.md)

## Related Packages


- **`@fluojs/core`**: Provides module metadata and shared framework errors used by this package.
- **`@fluojs/config`**: The closest package layout model for module registration and option snapshotting conventions.
- **`@fluojs/validation`**: Provides the opt-in validation issue contract consumed by `@fluojs/i18n/validation`.

<a id="example-sources"></a>

## Examples

- `packages/i18n/src/module.ts`
- `packages/i18n/src/service.ts`
- `packages/i18n/src/icu.ts`
- `packages/i18n/src/loaders/fs.ts`
- `packages/i18n/src/http.ts`
- `packages/i18n/src/adapters.ts`
- `packages/i18n/src/validation.ts`
- `packages/i18n/src/index.test.ts`
- `packages/i18n/src/loaders/remote.ts`
- `packages/i18n/src/typegen.ts`
