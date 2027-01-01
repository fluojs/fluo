# @fluojs/platform-express

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Express-backed HTTP adapter for the fluo runtime.

<a id="when-to-use"></a>

## Overview

Use this package when you want to run a fluo application using Express as the underlying HTTP engine. This is useful when existing Express operational assets, hosting conventions, or server integrations need to stay near the platform boundary while controllers, providers, guards, interceptors, and middleware keep using fluo's runtime contracts.

Keeping Express as the host does not preserve NestJS legacy decorator or reflection-metadata semantics. Before changing the HTTP host, migrate controllers and providers to TC39 standard decorators, declare constructor tokens with class-level `@Inject(...)`, and use explicit module/provider registration. Keep `experimentalDecorators` and `emitDecoratorMetadata` disabled; an Express adapter replacement is not a compatibility layer for NestJS dependency discovery.

Express compatibility does not mean that native Express/Connect `(req, res, next)` middleware can be passed directly to fluo's application-level `middleware` option. That option accepts fluo middleware (`handle(context, next)`) or route-scoped fluo middleware providers. Register migration-only native handlers through the adapter's explicit `nativeMiddleware` option, or wrap the behavior behind the fluo `Middleware` contract so it remains portable to Fastify, raw Node.js, Bun, Deno, and Workers adapters.

## Installation

```bash
npm install @fluojs/platform-express express
```

`@fluojs/platform-express` requires Node.js `^24.11.0 || ^26.0.0`. Its package manifest declares `engines.node ^24.11.0 || ^26.0.0` under Fluo's support policy, which excludes Node versions below 24.11.0, Node 25, prereleases and Node 27+. Listener tests verify that RFC `QUERY` requests reach Express and fluo dispatch on supported runtimes. Choose a fetch-style adapter instead when the deployment host is Bun or Cloudflare Workers. The existing Deno adapter is a deprecated migration path. Do not adopt it for new apps; follow the [Deno migration guide](../../docs/getting-started/migrate-from-deno.md).

## Quick Start

This entrypoint fragment uses `AppModule` from the application-owned `./app.module`. It requires that module file, the directly imported `@fluojs/runtime` dependency, and standard decorator configuration. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for module authoring and startup order.

```typescript
import { ExpressHttpApplicationAdapter } from '@fluojs/platform-express';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: ExpressHttpApplicationAdapter.create({ port: 3000 }),
});

await app.listen();
```

`ExpressHttpApplicationAdapter.create()` defaults to port `3000` and does not read `process.env.PORT`; invalid explicit numeric options such as `port`, `maxBodySize`, `retryDelayMs`, `retryLimit`, and `shutdownTimeoutMs` throw during adapter setup. `maxBodySize` and `shutdownTimeoutMs` are non-negative integer byte/time limits, so `0` is valid: `maxBodySize: 0` allows only empty request bodies, and `shutdownTimeoutMs: 0` force-closes connections as soon as shutdown yields to the timer queue.

## Core APIs

`ExpressHttpApplicationAdapter.create` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

The adapter creates its own Express application. The default port is `3000`; `process.env.PORT` is not read.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="early-hints"></a><a id="handling-streaming-responses-sse"></a><a id="body-parsing-and-multipart"></a><a id="expressconnect-middleware-boundary"></a><a id="native-route-registration-with-safe-fallback"></a><a id="startup-retry-and-shutdown"></a><a id="multipart-streaming"></a>[HTTP, middleware and shutdown](./docs/guides/hosting.md)
- <a id="public-api-overview"></a>[Public API](./docs/reference/api.md)
- <a id="adapter-contract"></a>[Adapter Contract](./docs/concepts/lifecycle.md)

## Related Packages

- `@fluojs/runtime`: Core framework runtime.
- `@fluojs/platform-fastify`: Alternative high-performance adapter.
- `@fluojs/websockets`: Real-time gateway support for Express.

<a id="example-sources"></a>

## Examples

- `packages/platform-express/src/adapter.test.ts`
- This package does not currently ship a dedicated `examples/platform-express` app. See [Quick Start](#quick-start) for Express bootstrap, the [native middleware example](./docs/guides/hosting.md#expressconnect-middleware-boundary) for Express/Connect integration, and `packages/platform-express/src/adapter.test.ts` for executable Express adapter coverage, including native middleware ordering/termination/error propagation, SSE framing, native-route fallback parity, native descriptor refresh after close/relisten, duplicate listen idempotency, retry exhaustion, startup retry cancellation during shutdown, idle keep-alive drain, and forced shutdown. `integration-apps/minimal/src/main.ts` is Fastify-based and should not be treated as an Express example source.
