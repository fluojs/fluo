# @fluojs/platform-cloudflare-workers

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Cloudflare Workers HTTP adapter for the fluo runtime, optimized for the edge.

## Table of Contents

- [Installation](#installation)
- [When to Use](#when-to-use)
- [Quick Start](#quick-start)
- [Common Patterns](#common-patterns)
- [Lifecycle and Public Seam Notes](#lifecycle-and-public-seam-notes)
- [Conformance Coverage](#conformance-coverage)
- [Public API Overview](#public-api-overview)
- [Related Packages](#related-packages)
- [Example Sources](#example-sources)

## Installation

```bash
npm install @fluojs/platform-cloudflare-workers
```

This package is intended to run on Cloudflare Workers. The published manifest intentionally does not declare `engines.node`, so npm metadata stays aligned with the Workers runtime contract; the repository's Node.js `>=24.11.0 <27` requirement only applies to the maintainer build/test toolchain.

## When to Use

Use this package when deploying fluo applications to [Cloudflare Workers](https://workers.cloudflare.com/). It is designed for the serverless edge environment, providing a lightweight `fetch`-based adapter that respects Worker isolate constraints and native Web APIs.

The adapter binds each request lifecycle to `executionContext.waitUntil(...)` after the dispatcher is bound and keeps in-flight dispatches, WebSocket upgrades through the upgraded server socket's terminal close, and SSE (`text/event-stream`) response bodies alive during `close()` so Worker shutdown does not drop active work mid-request.

The concrete adapter stops accepting new ingress when its `close()` starts and gives active requests a bounded 10-second drain window before rejecting with a timeout. While that drain is still in progress, a concurrent `listen()` call rejects with `Cloudflare Workers adapter cannot listen while shutdown is still draining.` instead of reopening the Worker. Once closed, follow-up HTTP and WebSocket upgrade requests receive the same JSON `503` shutdown response until the adapter is explicitly listened again.

Repeated adapter or lazy-host `close()` calls share the active drain's original
deadline and result. A call during timeout recovery rejects with the existing
`Cloudflare Workers adapter shutdown timeout exceeded 10000ms.` error without
starting another 10-second window. The drain continues until active work
finishes; repeated calls neither cancel active requests nor reopen ingress or
replace the application generation.

## Quick Start

These entrypoint fragments belong in an existing Workers project. They require `AppModule` from the application-owned `./app.module`, the `@fluojs/runtime` dependency, decorator build configuration, and Worker deployment configuration. Retain the module composition in [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) and the host ownership contracts below.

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

### Host-Owned Lazy Application
Use a `CloudflareWorkerApplicationHost` only when this isolate must own lazy
bootstrap, generation replacement, retry, and close/drain recovery. It is a
different capability from direct application creation, not a second Factory.

```typescript
import { CloudflareWorkerApplicationHost } from '@fluojs/platform-cloudflare-workers';
import { AppModule } from './app.module';

const worker = CloudflareWorkerApplicationHost.create(AppModule);

export default {
  fetch: worker.fetch,
};
```

### Close Ownership and Lazy Restart

Cloudflare Workers does not provide a host-invoked shutdown callback to the exported `fetch` handler. When migrating NestJS shutdown hooks, choose an application-owned close trigger. An out-of-band lifecycle trigger, running outside any `worker.fetch` invocation, may call `await worker.close()` directly. A management route handled inside the same `worker.fetch` invocation must return its current response without awaiting `close()`, then observe it with `executionContext.waitUntil(worker.close())` or an equivalent non-self-awaiting mechanism; otherwise `close()` waits for that active request to drain and reaches the shutdown timeout. Exporting `worker.fetch` alone does not arrange a close call.

`worker.close(signal?)` and `generation.close(signal?)` (on the result of
`worker.ready(...)`) share the host-owned shutdown of that generation. Calls
that overlap share the first signal and result of that attempt. As soon as
shutdown starts, even before
runtime shutdown hooks finish, both `worker.fetch` and previously extracted
`generation.fetch` return JSON `503` (`SERVICE_UNAVAILABLE`) for new HTTP and
WebSocket upgrade requests. Already admitted requests keep running. If close starts while a fetch
waits for bootstrap and bootstrap succeeds, that fetch returns `503` instead
of dispatching to the closing generation or following its replacement.

`worker.ready(...)` waits for shutdown rather than returning a closing
generation. After a timed-out close, the host waits for the original drain and then
resumes shutdown on the same application with the first signal. Only after
shutdown completes can readiness or a later `worker.fetch(...)` start a fresh
generation, rerun bootstrap hooks, and reconstruct singleton providers. For an
env-aware host, the replacement reuses the first configuration returned by the factory
without calling it again. A failed normal shutdown or failed recovery
blocks restart and is reported by readiness. The released generation's `fetch`
still returns `503` and its `close()` cannot affect a replacement. A successful
`worker.close()` is intentionally restartable; applications that need terminal
behavior must own and enforce it explicitly.

If bootstrap fails before the host obtains a running generation, every
`ready()`, `fetch(...)`, or `close()` already waiting for that attempt receives
the original error. A later `ready()` or `fetch(...)` can try bootstrap again;
there is no generation for a follow-up `close()` to clean up.

If closing an acquired generation fails outside the timeout recovery described
above, the host retains that generation. New `fetch(...)` calls return the same
JSON `503` shutdown response, and `ready()` rejects with the close error. Neither
retries cleanup. The next explicit `worker.close(signal?)` retries the same
application's close, and overlapping close callers share that attempt's result.
The runtime decides which cleanup work remains. Only a successful close allows
the next `ready()` or `fetch(...)` to bootstrap a new generation.

### Env-Aware Lazy Host
Use the `{ fromEnv }` overload of the same `CloudflareWorkerApplicationHost.create`
method when the first Worker `env` must select the root module or bootstrap
options. The factory runs before module registration until it returns a
configuration, which every generation of that host reuses.

```typescript
import { CloudflareWorkerApplicationHost } from '@fluojs/platform-cloudflare-workers';
import { createAppModule } from './app.module';

interface WorkerEnv {
  API_PREFIX: string;
  DB: D1Database;
}

const worker = CloudflareWorkerApplicationHost.create<WorkerEnv>({
  fromEnv: (env) => ({
    rootModule: createAppModule({ database: env.DB }),
    options: {
      globalPrefix: env.API_PREFIX,
    },
  }),
});

export default {
  fetch: worker.fetch,
};
```

`worker.ready(env)` requires an explicit `env` for the same reason. The first
environment for which the factory returns determines the bootstrap configuration.
Later request environments still attach to `request.cloudflare.env`, but do not
reconfigure it. A successful `worker.close()` releases only the current
application generation: the next `ready(env)` or `fetch(...)` creates a fresh
application from the retained module and options without
calling the factory again. Use `CloudflareWorkerApplicationHost.create(AppModule,
options)` when bootstrap configuration is already available before the first
Worker request.

For the fixed-module host's request-bound `env` path, fetch-time bindings cannot
supply `ConfigModule.forRoot(...)` or singleton bootstrap providers. Read,
validate, and narrow request-varying bindings, then pass application-shaped
values to provider methods. Choose the `{ fromEnv }` overload only when the first
environment must configure the application before module registration.

If the factory itself throws, no configuration is cached and a later call can
retry with another environment. Once the factory returns, the host retains
that configuration even if application creation or `app.listen()` fails.
Separate host instances do not share configuration or generations.

## Common Patterns

### Early Hints are unsupported

The Workers `Response` API does not provide a request-handler write primitive for an informational response before the final response, so `context.response.earlyHints` is absent. Check for capability presence before use. Cloudflare deployment/cache features that may generate Early Hints are host configuration and are not exposed as a Fluo response writer.

### Streaming multipart consumption

Set `multipart: { strategy: 'stream' }` at application bootstrap to receive multipart data incrementally. For
multipart routes, `RequestContext.request.body` is an `AsyncIterableIterator<MultipartPart>`: field parts expose
`kind: 'field'`, `name`, `value`, and `headers`; file parts expose `kind: 'file'`, `name`, `filename`,
`contentType`, `headers`, and a single-consumer `ReadableStream<Uint8Array>` at `stream`. Finish or cancel each file
stream before requesting the next part.

Runtime route dispatch owns an iterator created for a route and automatically calls `return()` after the handler
finishes, cancelling and releasing an active source. Standalone `parseMultipartStream(...)` consumers own that
responsibility: consume the iterator to completion or call `return()` when ending early.

### Byte Ranges and Cache Validation

Workers preserves the shared `@fluojs/http` single-byte-range and `If-Range` contract through fetch dispatch. After conditional-request evaluation selects cache validators, a valid `Range: bytes=` request yields the portable `206` identity-byte response; `If-Range` reuses those selected validators, while malformed or multi-range fields retain the full response and an unsatisfiable range yields bodyless `416`. `HEAD` mirrors GET metadata without consuming a stream.

### Working with WebSocketPairs
The adapter supports Cloudflare's native `WebSocketPair` for real-time communication via the `@fluojs/websockets/cloudflare-workers` binding. Upgrade handling is opt-in through that binding, and `createWebSocketPair` can be injected for non-hosted runtime tests. Configure the binding before `listen()` starts the Worker dispatch boundary; once `listen()` has run, the binding identity is frozen for that adapter instance. Replacing or clearing it is rejected even after `close()`, so upgrade ownership cannot change underneath an isolate that has already crossed the public listen boundary.

```typescript
import { Module } from '@fluojs/core';
import { WebSocketGateway } from '@fluojs/websockets';
import { CloudflareWorkersWebSocketModule } from '@fluojs/websockets/cloudflare-workers';

@WebSocketGateway({ path: '/ws' })
export class EdgeGateway {}

@Module({
  imports: [CloudflareWorkersWebSocketModule.forRoot()],
  providers: [EdgeGateway],
})
export class RealtimeModule {}
```

Import `RealtimeModule` into the application module graph before bootstrap. During application bootstrap, `CloudflareWorkersWebSocketModule` discovers the gateway and installs the Worker adapter binding through the version-1 realtime capability before `app.listen()` freezes it. Direct binding configuration is removed; do not add or replace the binding after the listen boundary.

### Edge-Native Middleware
Standard fluo middleware (CORS, Global Prefix, etc.) is fully supported through
`FluoFactory.create(...)` and optimized for the Cloudflare environment.
`CloudflareWorkerHttpApplicationAdapter.create(...)` accepts adapter-owned parsing
and websocket-pair options; pass routing and middleware options to
`FluoFactory.create(...)` directly, or to the fixed-module host options when the
host-owned lazy capability is required.

```typescript
const worker = CloudflareWorkerApplicationHost.create(AppModule, {
  globalPrefix: 'api/v1',
  cors: { origin: '*' },
});
```

### Behavior Notes

- The public concrete `CloudflareWorkerHttpApplicationAdapter.fetch(request, env, executionContext)` contract requires the Worker `executionContext`; direct callers must pass the real third `ctx` argument so every HTTP, SSE, and WebSocket ingress registers active work with `executionContext.waitUntil(...)`. Migration: replace direct two-argument adapter calls with `adapter.fetch(request, env, ctx)`.
- `fetch()` registers active work with `executionContext.waitUntil(...)` after `listen()` or the lazy host binds the dispatcher; upgraded server WebSockets keep that lifecycle and the close drain open until their terminal `close` event. Before that lifecycle boundary, upgrade requests and HTTP dispatch do not reach application handlers.
- Only responses with a body and a `Content-Type` whose primary media type (before the first semicolon, trimmed and compared case-insensitively) is exactly `text/event-stream` are tracked as SSE. For example, `text/event-stream; charset=utf-8` is tracked, but another type with `text/event-stream` only in a parameter is not. Non-SSE responses pass through unchanged, and their unread bodies do not hold the drain open after dispatch completes. For SSE, `fetch()` can return the response early; `waitUntil` and `close()` wait for dispatch to settle and for the body to finish or be canceled. If handoff fails after reader acquisition, the adapter cancels the original reader and attempts to release its lock. It propagates the original error without waiting for producer cancellation to finish and continues tracking dispatch.
- Adapter options such as `maxBodySize` are validated by `CloudflareWorkerHttpApplicationAdapter.create(...)`; application options such as `globalPrefix`, `cors`, `middleware`, and `securityHeaders` belong to `FluoFactory.create(...)` or the fixed-module host configuration.
- WebSocket upgrades are owned by the same listen boundary as HTTP dispatch; upgrade requests before `listen()` do not reach the configured binding, and attempts to replace or clear a defined binding after the adapter has ever listened fail fast instead of mutating Worker upgrade ownership. Create a new adapter when a host needs a different websocket binding.
- Direct adapter `close()` gates HTTP and WebSocket upgrade requests for the duration of shutdown and after it, until an explicit `listen()`. A lazy host also gates both fetch surfaces before adapter drain starts; it releases the generation only after application shutdown succeeds, including any recovery after a timed-out drain.
- The Worker `fetch(...)` dispatch path preserves body-bearing RFC `QUERY` routes and uppercase extension methods such as `PURGE`; their method token and parsed body reach the registered route through the same fetch dispatch seam.
- Multipart requests do not preserve `rawBody`.
- The Worker `env` object is attached to each `FrameworkRequest` as `request.cloudflare.env`, with the Worker execution context available as `request.cloudflare.executionContext`. Direct `FluoFactory.create(...)` completes module registration before its exported `fetch(...)` handles traffic. `CloudflareWorkerApplicationHost.create(AppModule, options)` keeps its predeclared root module and options, so its fetch-time `env` attaches only during request dispatch. The `{ fromEnv }` overload is the opt-in alternative when the first explicit Worker environment must select the root module or final bootstrap options before module registration. Its `ready(env)` method requires that environment, caches the first environment's module and options once per host instance, and builds one application per application generation from that configuration. A successful close restarts the application without rerunning the factory or accepting later environments as bootstrap configuration. In either path, use request-bound `request.cloudflare.env` for bindings that are intentionally per-request.

## Lifecycle and Public Seam Notes

The root `@fluojs/platform-cloudflare-workers` export owns the Worker public seam for application code and first-party Worker websocket integrations. Worker-specific public types such as `CloudflareWorkerExecutionContext`, `CloudflareWorkerRequestContext`, `CloudflareWorkerWebSocketBinding`, `CloudflareWorkerWebSocketPair`, `CloudflareWorkerWebSocketPairFactory`, `CloudflareWorkerWebSocketUpgradeHost`, and `CloudflareWorkerWebSocketUpgradeResult` are exported from this package instead of asking consumers to import `@fluojs/http/internal` or `@fluojs/runtime/internal*` subpaths.

The listen, shutdown, SSE drain, and websocket binding rules above are public lifecycle behavior. Changes to those public seam types or lifecycle semantics are release-governed for `@fluojs/platform-cloudflare-workers`; user-impacting updates must be tracked with Changesets alongside the implementation, docs, and tests.

<!-- fluo-contract: realtime-capability -->
```json
{
  "closeOwnership": {
    "inFetchManagement": "wait-until",
    "outOfBand": "await",
    "restart": "restartable"
  },
  "realtimeCapability": {
    "bindingInstallationVersion": 1,
    "contract": "raw-websocket-expansion",
    "kind": "fetch-style",
    "mode": "request-upgrade",
    "support": "supported",
    "version": 1
  }
}
```

## Conformance Coverage

`packages/platform-cloudflare-workers/src/adapter.test.ts` and `packages/platform-cloudflare-workers/src/adapter-lifecycle.test.ts` are the package-local regression targets for the documented Worker contract. They cover shared Web dispatch delegation, Worker `env` request attachment, `executionContext.waitUntil(...)` SSE (`text/event-stream`) body tracking, body-cancellation and synchronous setup-failure drains, websocket upgrade binding, upgraded server-socket close tracking, pre-listen HTTP and websocket lifecycle guards, websocket binding freeze after the listen boundary, fixed-module and env-aware lazy host reuse, explicit env-aware readiness, first-environment configuration retention across successful host restarts, timeout recovery, shutdown gating, drain-time `listen()` rejection, JSON `503` responses while closing and after close for both HTTP and websocket upgrades, reliable fake-timer cleanup, public seam source imports, the structured realtime capability contract, and the bounded 10-second close timeout.

`packages/platform-cloudflare-workers/src/application-host.test.ts` covers host and generation close ownership, readiness and bootstrap races, stale generation isolation, and completion or failure of runtime shutdown after the original drain times out.

The shared edge portability suite in `packages/testing/src/portability/web-runtime-adapter-portability.test.ts` exercises Cloudflare Workers beside Bun for conditional requests, single-byte ranges and `If-Range`, body-bearing `QUERY` and `PURGE` fetch dispatch, malformed cookie preservation, query decoding, JSON/text raw-body capture, multipart raw-body exclusion, and SSE framing. The package test parses the structured realtime capability contract in both README locales and compares its machine-consumed values with the adapter capability.

## Public API Overview

- `CloudflareWorkerHttpApplicationAdapter.create(options)`: Creates the concrete Worker HTTP adapter.
- `CloudflareWorkerApplicationHost.create(AppModule, options)`: Creates a lazy fixed-module Worker host.
- `CloudflareWorkerApplicationHost.create({ fromEnv })`: Creates an env-aware lazy Worker host from its first explicit Worker environment.
- `CloudflareWorkerApplicationGeneration<Env>`: The host `ready(...)` result with `app`, concrete `adapter`, extractable `fetch`, and `close(...)`.
- Options and types: `CloudflareWorkerAdapterOptions`, `CloudflareWorkerApplicationHostOptions`, `CloudflareWorkerHostConfiguration`, `CloudflareWorkerHostFactory<Env>`, `CloudflareWorkerExecutionContext`, `CloudflareWorkerRequestContext`, `CloudflareWorkerWebSocketBinding`, `CloudflareWorkerWebSocket`, `CloudflareWorkerWebSocketMessage`, `CloudflareWorkerWebSocketPair`, `CloudflareWorkerWebSocketPairFactory`, `CloudflareWorkerWebSocketUpgradeHost`, and `CloudflareWorkerWebSocketUpgradeResult`.

## Related Packages

- `@fluojs/runtime`: Core framework runtime.
- `@fluojs/websockets`: Includes specific subpath `@fluojs/websockets/cloudflare-workers`.
- `@fluojs/http`: Shared HTTP decorators.

## Example Sources

- `packages/platform-cloudflare-workers/src/adapter.test.ts`
- `packages/websockets/src/cloudflare-workers/cloudflare-workers.test.ts`

## Bounded Body Parsing

`CloudflareWorkerAdapterOptions` inherits the runtime Web factory's HTTP-owned
`bodyParser` policy. `CloudflareWorkerHttpApplicationAdapter.create(...)` and
host configuration accept `'text'`, `'default'`, or a custom callback. Omission
retains MIME-based parsing and existing limits.

```typescript
import { CloudflareWorkerHttpApplicationAdapter } from '@fluojs/platform-cloudflare-workers';

const adapter = CloudflareWorkerHttpApplicationAdapter.create({
  bodyParser: 'text', maxBodySize: 1_048_576, rawBody: true,
});
```

Headers and native Request identity are preserved. The runtime clone path keeps
the original body readable. Multipart remains independent. Parsing happens
before HTTP middleware/guards, so text alone does not guarantee auth order.
See the [HTTP contract and matrix](../http/README.md#bounded-body-parser-policy)
for callback delegation, errors, empty bodies, and cancellation cooperation.
`src/body-parser.test.ts` runs the actual adapter with the shared wire fixture
and observes its `waitUntil` lifecycle. This is local Web conformance, not a
claim of a deployed Cloudflare isolate test.
