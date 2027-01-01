# @fluojs/platform-cloudflare-workers

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Cloudflare Workers HTTP adapter for the fluo runtime, optimized for the edge.

<a id="when-to-use"></a>

## Overview

Use this package when deploying fluo applications to [Cloudflare Workers](https://workers.cloudflare.com/). It is designed for the serverless edge environment, providing a lightweight `fetch`-based adapter that respects Worker isolate constraints and native Web APIs.

The adapter binds each request lifecycle to `executionContext.waitUntil(...)` after the dispatcher is bound and keeps in-flight dispatches, WebSocket upgrades through the upgraded server socket's terminal close, and SSE (`text/event-stream`) response bodies alive during `close()` so Worker shutdown does not drop active work mid-request.

The concrete adapter stops accepting new ingress when its `close()` starts and gives active requests a bounded 10-second drain window before rejecting with a timeout. While that drain is still in progress, a concurrent `listen()` call rejects with `Cloudflare Workers adapter cannot listen while shutdown is still draining.` instead of reopening the Worker. Once closed, follow-up HTTP and WebSocket upgrade requests receive the same JSON `503` shutdown response until the adapter is explicitly listened again.

Repeated adapter or lazy-host `close()` calls share the active drain's original
deadline and result. A call during timeout recovery rejects with the existing
`Cloudflare Workers adapter shutdown timeout exceeded 10000ms.` error without
starting another 10-second window. The drain continues until active work
finishes; repeated calls neither cancel active requests nor reopen ingress or
replace the application generation.

## Installation

```bash
npm install @fluojs/platform-cloudflare-workers
```

This package is intended to run on Cloudflare Workers. The published manifest intentionally does not declare `engines.node`, so npm metadata stays aligned with the Workers runtime contract; the repository's Node.js `^24.11.0 || ^26.0.0` requirement only applies to the maintainer build/test toolchain.

## Quick Start

These entrypoint fragments belong in an existing Workers project. They require `AppModule` from the application-owned `./app.module`, the `@fluojs/runtime` dependency, decorator build configuration, and Worker deployment configuration. Retain the module composition in [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) and the [host ownership contracts](./docs/guides/lazy-host.md).

### Direct Application Creation
Create the concrete adapter first, then let `FluoFactory.create` own application
creation and call `app.listen()` to bind its dispatcher without opening a socket.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { CloudflareWorkerHttpApplicationAdapter } from '@fluojs/platform-cloudflare-workers';
import { AppModule } from './app.module';

const adapter = CloudflareWorkerHttpApplicationAdapter.create();
const app = await FluoFactory.create(AppModule, { adapter });

await app.listen();

export default {
  fetch: (req, env, ctx) => adapter.fetch(req, env, ctx),
};
```

## Core APIs

`CloudflareWorkerHttpApplicationAdapter.create` · `CloudflareWorkerApplicationHost.create` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

`app.listen()` binds the dispatcher without opening a socket. Workers owns the network listener.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="host-owned-lazy-application"></a><a id="close-ownership-and-lazy-restart"></a>[Host-Owned Lazy Application](./docs/guides/lazy-host.md)
- <a id="env-aware-lazy-host"></a>[Env-Aware Lazy Host](./docs/guides/environment.md)
- <a id="common-patterns"></a><a id="early-hints-are-unsupported"></a><a id="streaming-multipart-consumption"></a><a id="byte-ranges-and-cache-validation"></a>[HTTP features and byte ranges](./docs/guides/http.md)
- <a id="working-with-websocketpairs"></a>[Working with WebSocketPairs](./docs/guides/websockets.md)
- <a id="edge-native-middleware"></a><a id="behavior-notes"></a>[Edge-Native Middleware](./docs/guides/middleware.md)
- <a id="public-api-overview"></a>[Public API](./docs/reference/api.md)
- <a id="bounded-body-parsing"></a>[Bounded Body Parsing](./docs/reference/body-parser.md)
- <a id="lifecycle-and-public-seam-notes"></a><a id="conformance-coverage"></a>[Lifecycle and Public Seam Notes · Conformance Coverage](./docs/concepts/lifecycle.md)

## Related Packages

- `@fluojs/runtime`: Core framework runtime.
- `@fluojs/websockets`: Includes specific subpath `@fluojs/websockets/cloudflare-workers`.
- `@fluojs/http`: Shared HTTP decorators.

<a id="example-sources"></a>

## Examples

- `packages/platform-cloudflare-workers/src/adapter.test.ts`
- `packages/websockets/src/cloudflare-workers/cloudflare-workers.test.ts`
