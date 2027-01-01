# @fluojs/platform-fastify

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Fastify-backed HTTP adapter for the fluo runtime.

<a id="when-to-use"></a>

## Overview

Use this package when you need a high-performance HTTP adapter for your fluo application. Fastify is known for its low overhead and efficient request handling, making it the recommended choice for production fluo applications requiring high throughput and concurrency.

## Installation

```bash
npm install @fluojs/platform-fastify
```

`fastify`, `@fastify/multipart`, and raw-body support are bundled as runtime dependencies of this adapter package, so application projects do not need a separate `fastify` dependency unless they use Fastify APIs directly outside fluo.

## Runtime Requirements

`@fluojs/platform-fastify` is a Node.js HTTP adapter and declares `engines.node ^24.11.0 || ^26.0.0`. Run local development, CI, containers, and production hosts on a version in that exact range when this package owns the HTTP server. Fluo's support policy excludes Node versions below 24.11.0, Node 25, prereleases and Node 27+. Listener tests verify that RFC `QUERY` requests reach Fastify wildcard fallback and fluo dispatch on supported runtimes. Use `@fluojs/platform-bun` or `@fluojs/platform-cloudflare-workers` for non-Node runtimes instead of importing this Node-specific adapter. `@fluojs/platform-deno` is deprecated and retained only for existing-app migration. See the [Deno migration guide](../../docs/getting-started/migrate-from-deno.md).

The adapter owns a Fastify-backed Node `http` or `https` listener. Keep process-specific values such as ports, certificate material, and hostnames at the application boundary, then pass the final options into the adapter explicitly.

## Quick Start

The default CLI Node/Fastify application uses the Factory recipe. This fragment assumes generated `src/app.ts`, its config/greeting/health registrations, installed dependencies, and standard decorator tooling:

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger, createNodeShutdownSignalRegistration } from '@fluojs/platform-nodejs';
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { AppModule } from './app';

const app = await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  logger: createConsoleApplicationLogger(),
  shutdownRegistration: createNodeShutdownSignalRegistration(),
});
await app.listen();
```

`app.listen()` awaits adapter listening and the selected shutdown registration. The CLI entrypoint also preserves its `PORT` parseInt/fallback policy. [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) owns the environment, metadata, and configuration-validation boundaries.

The example below uses the canonical Factory recipe with the application-owned `./app.module`. Factory owns middleware composition and creation/startup failure cleanup; pass an optional `logger` and host signal callback.

```typescript
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({ port: 3000 }),
});

await app.listen();
```

`FastifyHttpApplicationAdapter.create()` defaults to port `3000` and does not read `process.env.PORT`; invalid explicit numeric options such as `port`, `maxBodySize`, `retryDelayMs`, `retryLimit`, and `shutdownTimeoutMs` throw during adapter setup. `maxBodySize` and `shutdownTimeoutMs` are non-negative integer byte/time limits, so `0` is valid: `maxBodySize: 0` allows only empty request bodies, and `shutdownTimeoutMs: 0` starts Fastify close immediately. The zero value bounds only the wait: if close has not settled, the wait may time out on the next timer turn while the underlying Fastify close and cleanup continue.

## Core APIs

`FastifyHttpApplicationAdapter.create` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

The default port is `3000`. Pass the port explicitly rather than relying on `process.env.PORT`.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="early-hints"></a><a id="byte-ranges-and-cache-validation"></a><a id="httpstls-startup"></a>[HTTP features and TLS](./docs/guides/http.md)
- <a id="multipart-and-raw-body"></a><a id="multipart-streaming"></a>[Multipart and Raw Body · Multipart streaming](./docs/guides/multipart.md)
- <a id="native-raw-request-and-response-objects"></a><a id="server-backed-real-time"></a><a id="streaming-responses"></a><a id="native-fastify-configuration"></a><a id="native-route-registration-with-safe-fallback"></a>[Native Raw Request and Response Objects · Server-Backed Real-Time](./docs/guides/native.md)
- <a id="cors-configuration"></a><a id="global-prefix"></a><a id="logging"></a><a id="middleware"></a>[CORS Configuration](./docs/guides/configuration.md)
- <a id="troubleshooting"></a>[Troubleshooting](./docs/guides/troubleshooting.md)
- <a id="performance"></a><a id="conformance-coverage"></a>[Performance · Conformance Coverage](./docs/reference/performance.md)
- <a id="public-api-overview"></a>[Public API](./docs/reference/api.md)
- [Native Fastify integration](./docs/native-integration.md)

## Related Packages

- `@fluojs/runtime`: Core framework runtime.
- `@fluojs/platform-express`: Alternative Express-based adapter.
- `@fluojs/websockets`: Real-time gateway support.

<a id="example-sources"></a>

## Examples

- `packages/platform-fastify/src/adapter.test.ts`
- `integration-apps/minimal/src/main.ts`
- `integration-apps/realworld-api/src/main.ts`
