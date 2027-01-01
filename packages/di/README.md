# @fluojs/di

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

This shared runtime package omits `engines.node` to avoid imposing a Node installation gate on Bun/Workers consumers. Feature and Node version support remain governed by the [runtime policy](../../docs/reference/node-support.md#portable-package-boundaries).

Node.js support is `^24.11.0 || ^26.0.0`. See [Node.js support and migration](../../docs/reference/node-support.md) before upgrading.

Minimal token-based dependency injection container powering every fluo application.

<a id="when-to-use"></a>

## Overview

Use this package when you need to:
- Resolve classes and their dependencies at runtime.
- Manage object lifetimes (Singleton, Request, Transient).
- Override implementations for testing or environment-specific needs.
- Create isolated request-scoped containers for HTTP or background tasks.

## Installation

```bash
npm install @fluojs/di
```

## Quick Start

The container resolves tokens into instances based on their registered providers. This standalone container example declares every required class. Also install `@fluojs/core` directly and apply [decorator configuration](../../docs/architecture/decorators-and-metadata.md). The caller that creates the container disposes it in `finally`.

```typescript
import { Container } from '@fluojs/di';
import { Inject, Scope } from '@fluojs/core';

class Logger {
  log(msg: string) { console.log(msg); }
}

@Inject(Logger)
@Scope('singleton')
class UserService {
  constructor(private logger: Logger) {}
  
  async getStatus() {
    this.logger.log('Checking status...');
    return { status: 'active' };
  }
}

const container = new Container();
container.register(Logger, UserService);

try {
  const service = await container.resolve(UserService);
  const result = await service.getStatus();
  console.log(result); // { status: 'active' }
} finally {
  await container.dispose();
}
```

## Core APIs

`Container` · `ForwardRef.create` · `Optional.create` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Object providers require a `provide` token and exactly one registration strategy.

## Compatible framework service copies

Explicitly designated framework service classes resolve across compatible same-realm package copies through ordinary class injection. Unmarked classes, named tokens, scopes, overrides, and module visibility retain their existing semantics.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="key-capabilities"></a><a id="provider-types"></a><a id="typed-public-token-resolution"></a>[Provider Types](./docs/guides/providers.md)
- <a id="provider-overrides"></a><a id="testing-and-mocking"></a>[Provider Overrides · Testing and Mocking](./docs/guides/testing.md)
- <a id="container-construction-boundary"></a><a id="migrating-container-construction-from-2x-to-3x"></a>[Container Construction Boundary](./docs/guides/container.md)
- <a id="nestjs-scope-and-optional-dependency-migration"></a>[NestJS Scope and Optional Dependency Migration](./docs/guides/nestjs-migration.md)
- <a id="circular-dependency-handling"></a><a id="troubleshooting"></a><a id="circulardependencyerror"></a><a id="token-not-found"></a>[Circular Dependency Handling · Troubleshooting](./docs/guides/circular-dependencies.md)
- <a id="internal-package-integrations"></a>[Internal Package Integrations](./docs/reference/integrations.md)
- <a id="public-api"></a>[Public API](./docs/reference/api.md)
- <a id="scope-management"></a><a id="disposal-retry-ownership"></a><a id="migrating-disposal-from-2x-to-3x"></a><a id="request-scoping"></a>[Scope Management · Migrating disposal from 2.x to 3.x](./docs/concepts/scopes.md)

## Related Packages

- **`@fluojs/core`**: Defines the `@Inject()` and `@Scope()` decorators used to annotate classes.
- **`@fluojs/runtime`**: Handles automatic registration of providers during application bootstrap.
- **`@fluojs/http`**: Creates a request scope for every incoming HTTP request.

<a id="example-sources"></a>

## Examples

- `packages/di/src/container.ts`
- `packages/di/src/container.test.ts`
- `integration-apps/minimal/src/app.ts`
