# @fluojs/core

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

This shared runtime package omits `engines.node` to avoid imposing a Node installation gate on Bun/Workers consumers. Feature and Node version support remain governed by the [runtime policy](../../docs/reference/node-support.md#portable-package-boundaries).

Node.js support is `^24.11.0 || ^26.0.0`. See [Node.js support and migration](../../docs/reference/node-support.md) before upgrading.

Shared contracts, standard decorators, and metadata primitives that every fluo package builds on.

<a id="when-to-use"></a>

## Overview

Use this package when you are:

- defining modules or providers with fluo's standard decorators
- building framework extensions that need to participate in the module graph
- working with shared framework errors, tokens, or constructor-based utility types

## Installation

```bash
npm install @fluojs/core
```

## Quick Start

Every fluo application starts with module metadata declared through `@fluojs/core`. This module composition example declares every required class. `DatabaseService` is an example provider without an external database connection, illustrating `global: true`, provider registration, and export visibility. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) to run an HTTP server.

```ts
import { Inject, Module, Scope } from '@fluojs/core';

class DatabaseService {
  status() {
    return 'ready';
  }
}

@Inject(DatabaseService)
@Scope('singleton')
class UserService {
  constructor(private readonly db: DatabaseService) {}

  status() {
    return this.db.status();
  }
}

@Module({
  global: true,
  providers: [DatabaseService],
  exports: [DatabaseService],
})
class CoreModule {}

@Module({
  imports: [CoreModule],
  providers: [UserService],
})
class AppModule {}
```

## Core APIs

`Module` · `Global` · `Scope` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Metadata uses fluo stores and `Symbol.metadata`, not compiler-emitted design types.

## Duplicate-copy error identity

Public fluo errors carry a versioned package-owner contract. Use `isFluoError(...)`, or an owner package's narrower predicate, instead of constructor identity when errors can cross package boundaries; unbranded lookalikes and incompatible contract versions are rejected.

If a non-configurable value at the internal `Symbol.for('fluo.metadata.registry.v1')` key is not a compatible metadata registry, core metadata access throws `InvariantError` (`INVARIANT_ERROR`) instead of silently splitting metadata stores. Configurable invalid values are replaced with a shared registry; the legacy `fluo.metadata.registry` key is ignored.

## Compatible framework service copies

Internal framework-owned service compatibility metadata is versioned and opt-in. It is not a public token API and never changes ordinary application constructor identity.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="key-capabilities"></a><a id="standard-decorators-with-tc39-decorator-support"></a><a id="empty-module-metadata"></a>[Standard decorators with TC39 decorator support](./docs/guides/decorators.md)
- <a id="explicit-dependency-metadata"></a><a id="shared-metadata-helpers-for-sibling-packages"></a>[Explicit dependency metadata](./docs/guides/metadata.md)
- <a id="asyncmoduleoptions-for-dynamic-configuration"></a>[AsyncModuleOptions for dynamic configuration](./docs/guides/async-options.md)
- <a id="typed-public-token"></a>[Typed public token](./docs/guides/tokens.md)
- <a id="troubleshooting"></a><a id="decorator-metadata-not-found"></a><a id="circular-dependencies-in-modules"></a><a id="missing-inject-for-abstract-classes"></a>[Troubleshooting](./docs/guides/troubleshooting.md)
- <a id="public-api"></a>[Public API](./docs/reference/api.md)
- <a id="deterministic-internal-cloning"></a>[Deterministic internal cloning](./docs/concepts/cloning.md)
- <a id="lifecycle-scopes-with-scope"></a><a id="provider-lifecycle-hook-contracts"></a>[Lifecycle scopes with @Scope](./docs/concepts/lifecycle.md)
- [Internal cloning details](./docs/internal-cloning.md)

## Related Packages

- `@fluojs/di`: resolves the tokens and scopes defined here into live instances
- `@fluojs/runtime`: compiles the module graph from `@Module` metadata
- `@fluojs/http`: consumes controller and route metadata built on the same primitives

<a id="example-sources"></a>

## Examples

- `packages/core/src/index.ts`
- `packages/core/src/decorators.ts`
- `packages/core/src/metadata.ts`
