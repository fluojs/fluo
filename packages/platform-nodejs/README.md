# @fluojs/platform-nodejs

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Raw Node.js HTTP adapter package for the fluo runtime.

Preparing for the coordinated Node 24 release? Follow the [consumer migration guide](../../docs/getting-started/migrate-node24.md) before upgrading packages.

<a id="when-to-use"></a>

## Overview

Use this package when you want to run a fluo application directly on the Node.js built-in `http` or `https` modules without the overhead of an intermediate framework like Express or Fastify. It is ideal for minimal footprints, custom low-level optimizations, or environments where standard Node APIs are preferred.

## Installation

```bash
npm install @fluojs/platform-nodejs
```

This package targets Node.js `^24.11.0 || ^26.0.0` and declares that exact `engines.node` range. The Node 24.11.0 floor is a support-policy decision; listener-level RFC `QUERY` remains verified on the supported runtimes. The package owns the Node listener, filesystem, logger, compression, and process-signal implementations used by raw Node, Express, and Fastify hosts.

## Quick Start

This entrypoint fragment uses `AppModule` from the application-owned `./app.module`. It requires that module file, the directly imported `@fluojs/runtime` dependency, and standard decorator configuration. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for module authoring and startup order.

```typescript
import { NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ port: 3000 }),
});

await app.listen();
```

## Core APIs

`NodeHttpApplicationAdapter.create` · `NodeHttpAdapterOptions` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Specify at most one of `http` and `https`. Oversize request bodies receive `413`.

## Runtime Node Import Migration

The former mixed-runtime entrypoints have no compatibility shim. Update imports directly, then apply the adapter-creation migration below:

| Removed import | Replacement |
| :--- | :--- |
| `@fluojs/runtime/node` | `@fluojs/platform-nodejs` |
| `@fluojs/runtime/internal-node` | `@fluojs/platform-nodejs/internal` |

Adapter creation is consolidated in `NodeHttpApplicationAdapter.create(options)`. Follow the [Node adapter creation migration](../../docs/getting-started/migrate-node-adapter-create.md) for both removed factories and type aliases. The `NodeHttpApplicationAdapter` class and public positional constructor remain. Bootstrap/run helpers and Nodejs aliases are removed; logger, shutdown registration, and filesystem utilities remain.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="early-hints"></a><a id="multipart-streaming"></a>[Early Hints and multipart streaming](./docs/guides/http.md)
- <a id="customizing-server-options"></a><a id="direct-application-execution"></a>[Server options and execution](./docs/guides/hosting.md)
- <a id="public-api-overview"></a>[Public API](./docs/reference/api.md)
- <a id="behavioral-contracts"></a><a id="conformance-coverage"></a>[Behavioral Contracts · Conformance Coverage](./docs/concepts/lifecycle.md)

## Related Packages

- `@fluojs/runtime`: The core runtime facade.
- `@fluojs/websockets`: Real-time gateway support.
- `@fluojs/http`: Shared HTTP abstractions and decorators.

<a id="example-sources"></a>

## Examples

- `packages/platform-nodejs/src/index.test.ts`
- `packages/platform-nodejs/src/lifecycle.test.ts`
- `packages/platform-nodejs/src/lifecycle.integration.test.ts`

`createNodeShutdownSignalRegistration(...)` rolls back partially installed handlers on registration failure and attempts every removal after an individual failure. Factory close retains unregistration failure for concurrent/later callers without skipping runtime cleanup; `factory-signals.test.ts` covers this boundary. New apps use the Factory recipe above and the [migration guide](../../docs/getting-started/migrate-http-factory.md).
