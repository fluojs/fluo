# @fluojs/platform-bun

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Bun-backed HTTP adapter for the fluo runtime, built on native `Bun.serve()`.

<a id="when-to-use"></a>

## Overview

Use this package when running fluo applications on the [Bun](https://bun.sh/) runtime. This adapter leverages Bun's high-performance `Request`/`Response` bridge and native `fetch`-style architecture, providing a seamless and fast experience for Bun users.

During application shutdown, the adapter stops all new ingress, including websocket upgrade attempts, with a `503` shutdown response and starts `server.stop(stopActiveConnections)` before draining accepted work from realtime binding evaluation through its HTTP response or upgrade outcome. The bounded timeout only rejects the caller-facing `close()` promise: accepted work and adapter state remain retained until the underlying drain settles, so the timeout does not force another teardown. If signal-driven shutdown exceeds `forceExitTimeoutMs` or fails, fluo reports that condition through logging and `process.exitCode` while leaving final process termination to Bun or the surrounding host.

## Installation

```bash
npm install @fluojs/platform-bun
```

This package is intended to run on Bun. The published manifest intentionally does not declare `engines.node`, so npm metadata stays aligned with the Bun runtime contract; the repository's Node.js `^24.11.0 || ^26.0.0` requirement only applies to the maintainer build/test toolchain.

## Quick Start

This entrypoint fragment uses `AppModule` from the application-owned `./app.module`. It requires that module file, the directly imported `@fluojs/runtime` dependency, and standard decorator configuration. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for module authoring and startup order.

```typescript
import { BunHttpApplicationAdapter, createBunShutdownSignalRegistration } from '@fluojs/platform-bun';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: BunHttpApplicationAdapter.create({ port: 3000, shutdownTimeoutMs: 30_000 }),
  shutdownRegistration: createBunShutdownSignalRegistration(),
});

await app.listen();
```

## Core APIs

`BunHttpApplicationAdapter.create` · `createBunFetchHandler` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Direct adapter creation defaults `shutdownTimeoutMs` to 10 seconds. This managed starter explicitly preserves the former 30-second drain budget. Factory `forceExitTimeoutMs` independently bounds host signal completion and defaults to 30 seconds. Omit the callback when the host owns signals directly.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="early-hints-are-unsupported"></a><a id="streaming-multipart-consumption"></a><a id="byte-ranges-and-cache-validation"></a><a id="filesystem-static-assets"></a>[HTTP features and static assets](./docs/guides/http.md)
- <a id="manual-fetch-handling"></a><a id="native-websocket-upgrade"></a><a id="native-routes-object-acceleration"></a>[Manual Fetch Handling](./docs/guides/hosting.md)
- <a id="public-api-overview"></a>[Public API](./docs/reference/api.md)
- <a id="adapter-contract"></a><a id="stable-diagnostic-codes"></a><a id="conformance-coverage"></a>[Adapter Contract · Conformance Coverage](./docs/concepts/lifecycle.md)

## Related Packages

- `@fluojs/runtime`: Core framework runtime.
- `@fluojs/websockets`: Includes specific subpath `@fluojs/websockets/bun`.
- `@fluojs/socket.io`: Supports the native Bun engine.

<a id="example-sources"></a>

## Examples

- `packages/platform-bun/src/adapter.test.ts`
- `packages/websockets/src/bun/bun.test.ts`
