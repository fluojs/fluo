# @fluojs/testing

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Request-level testing helpers, testing module construction, and provider overrides for fluo applications.

Preparing for the coordinated Node 24 release? Follow the [consumer migration guide](../../docs/getting-started/migrate-node24.md) before upgrading packages.

<a id="when-to-use"></a>

## Overview

- when you want to compile a real module graph but replace a few explicit providers with fakes
- when route-level tests should run through fluo's real dispatch stack without starting a network server
- when library or adapter packages need conformance and portability harnesses from responsibility-specific subpaths
- when starter templates need a stable baseline for unit, integration, and e2e-style tests

## Installation

On Node.js, the [supported range](../../docs/reference/node-support.md) is `^24.11.0 || ^26.0.0`. There is no package-wide `engines.node` installation gate.

The root package and the `./module`, `./http`, and `./types` subpaths require neither Vitest nor a Node.js listener.

```bash
pnpm add -D @fluojs/testing
```

Vitest `^4.1.11 || ^5.1.2` is an optional peer. Install it before importing [`@fluojs/testing/mock`](./docs/guides/mocks.md). For the Vitest examples below, install the decorator tooling as well:

```bash
pnpm add -D @babel/core @babel/plugin-proposal-decorators @babel/preset-typescript @fluojs/testing @fluojs/vite vitest
```

Configure decorators through `@fluojs/vite`, which owns the single lazy Babel transform:

```ts
import { fluoDecoratorsPlugin } from '@fluojs/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })],
  test: { setupFiles: ['@fluojs/core/metadata-preload'] },
});
```

## Quick Start

This fragment belongs inside an existing Vitest test. Import the application-under-test `AppModule` and Vitest's `expect`; register a route that returns 201 for `POST /users/`. `Test.createApp` here does not open a real network listener.

`Test` is the only public entrypoint for app and testing-module construction. Import it from `@fluojs/testing` (or the non-mock `@fluojs/testing/module` subpath).

**Breaking migration:** replace free-function imports of `createTestApp` / `createTestingModule` with `Test`, then call `Test.createApp(options)` / `Test.createTestingModule(options)`. The free functions and `@fluojs/testing/app` subpath are removed, not compatibility aliases. Keep explicit `rootModule`, bootstrap options, override chains, and unconditional app/container cleanup unchanged.

```ts
import { Test } from '@fluojs/testing';

const app = await Test.createApp({ rootModule: AppModule });

try {
  const response = await app
    .request('POST', '/users/')
    .header('x-request-id', 'test-request-1')
    .query('include', 'profile')
    .principal({ subject: 'user-1', roles: ['admin'] })
    .body({ name: 'Ada' })
    .send();

  expect(response.status).toBe(201);
} finally {
  await app.close();
}
```

Use `Test.createApp({ rootModule })` as the default HTTP/e2e-style path for application routes, guards, interceptors, DTO validation, request bodies, query parameters, headers, synthetic principals, request-scoped provider isolation, and serialized responses. Reach for `Test.createTestingModule(...)` when the contract is module wiring, provider visibility, or provider/guard/interceptor overrides inside one slice.

## Core APIs

`Test.createTestingModule` · `Test.createApp` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Use a real Node.js listener for the custom HTTP method portability check. Virtual requests do not require one.

## Compatible framework service copies

`Test.createTestingModule()` resolves explicitly designated framework service classes through compatible same-realm package copies while retaining ordinary override and named-token isolation.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="override-providers-before-compilation"></a><a id="preserve-module-identity-with-overridemodule"></a>[Provider and module overrides](./docs/guides/providers.md)
- <a id="request-level-tests-with-createtestapp"></a><a id="request-level-tests-with-testcreateapp"></a>[Request-level tests with `Test.createApp()`](./docs/guides/http.md)
- <a id="mock-helpers-from-explicit-subpaths"></a>[Mock helpers from explicit subpaths](./docs/guides/mocks.md)
- <a id="conformance-and-portability-harnesses"></a>[Conformance and portability harnesses](./docs/guides/conformance.md)
- <a id="canonical-tdd-ladder"></a>[Canonical TDD Ladder](./docs/guides/testing-strategy.md)
- <a id="react-consumer-testing-recipe"></a>[React Consumer Testing Recipe](./docs/guides/react.md)
- <a id="public-api"></a>[Public API](./docs/reference/api.md)

## Related Packages

- `@fluojs/di`: powers provider resolution in compiled test containers
- `@fluojs/runtime`: provides the module graph behavior that testing builds on
- `@fluojs/http`: powers request dispatch used by `Test.createApp()`

<a id="example-sources"></a>

## Examples

- `packages/testing/src/module.test.ts`
- `packages/testing/src/portability/error-representation-portability.ts`
- `integration-apps/minimal/src/app.test.ts`
- `integration-apps/auth-jwt-passport/src/app.test.ts`
