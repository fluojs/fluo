# Node Static Asset Source · Runtime-Specific Entry Points

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./entry-points.ko.md)

## Node Static Asset Source

`@fluojs/http` owns portable static middleware and representation-selection contracts. `@fluojs/platform-nodejs` exports `createNodeFileSystemAssetSource(...)`, its Node filesystem `StaticAssetSource` implementation: it validates the root directory during configuration, keeps lexical and realpath resolution inside that root (including symlink checks), and can select `.br` or `.gz` siblings. For each selected regular-file representation, it opens the verified file, eagerly copies the entire file into an immutable byte snapshot, and closes its `FileHandle` before response writing. Its returned `source()` replays only that snapshot and never reopens or lazily streams the pathname; application owners therefore bound memory by the selected whole-file size, and `size` plus the strong `ETag` describe those exact bytes. Raw Node, Express, and Fastify adapters share this portable middleware/source seam and preserve the selected representation boundary rather than applying adapter-specific re-encoding. This Node-only helper is intentionally absent from `@fluojs/runtime/web`; Web and edge deployments must provide an application-owned source.

## Runtime-Specific Entry Points

Use `@fluojs/platform-nodejs` for Node-host responsibilities and `@fluojs/runtime/web` for portable Web-standard helpers. Runtime's published `internal*` subpaths remain runtime-neutral package-integration seams for first-party adapters and runtime-aware packages.

Migration is direct and intentionally has no compatibility shim:

| Removed import | Replacement |
| :--- | :--- |
| `@fluojs/runtime/node` | `@fluojs/platform-nodejs` |
| `@fluojs/runtime/internal-node` | `@fluojs/platform-nodejs/internal` |

Use the supported Node adapter, logger, filesystem, and shutdown registration exports at the replacement entrypoint. Duplicate Nodejs aliases and platform bootstrap/run exports are removed.

| Subpath | Purpose |
| :--- | :--- |
| `@fluojs/platform-nodejs` | Supported Node.js entrypoint for logger factories, the concrete Node adapter, and shutdown signal registration. |
| `@fluojs/runtime/web` | Shared Web-standard request/response utilities for Bun, Deno, and Cloudflare Workers, including `createWebRequestResponseFactory`, `dispatchWebRequest`, `createWebFrameworkRequest`, buffered `parseMultipart`, and streaming `parseMultipartStream`. |
| `@fluojs/runtime/internal` | Internal package-integration seam for runtime wiring tokens, runtime-owned metadata and route-inspection helpers, plus `defineModule(...)` and `createRuntimeRouteInspection(...)` for first-party runtime-neutral integrations that must align with compiled runtime descriptors. |
| `@fluojs/platform-nodejs/internal` | Node-only internal seam for adapter/runtime plumbing; prefer `@fluojs/platform-nodejs` in application code. |
| `@fluojs/runtime/internal/http-adapter` | Internal HTTP adapter seam for platform packages. |
| `@fluojs/runtime/internal/request-response-factory` | Internal request/response factory seam for platform packages. |

### Node-Specific Package (`@fluojs/platform-nodejs`)

Logger factories, `createNodeFileSystemAssetSource({ root, precompressed })` for eager immutable Node/Express/Fastify static asset snapshots, and other supported Node-only helpers are **not** on the portable runtime root. Import them from the Node platform package:

```typescript
import {
  createConsoleApplicationLogger,
  createJsonApplicationLogger,
  createNodeFileSystemAssetSource,
  NodeHttpApplicationAdapter,
  type NodeFileSystemAssetPrecompression,
  type NodeFileSystemAssetSourceOptions,
} from '@fluojs/platform-nodejs';
```

```typescript
const adapter = NodeHttpApplicationAdapter.create({
  port: 3000,
  maxBodySize: 1_048_576,
});
```

For the public Node runtime surface, `maxBodySize`, `retryDelayMs`, `retryLimit`, and `shutdownTimeoutMs` are number-only non-negative integers. Values such as `'1mb'`, fractional retry counts, or negative shutdown timeouts are rejected immediately during adapter creation instead of being coerced later. Node request context IDs prefer `x-request-id`; when it is absent, `x-correlation-id` is used as the request ID fallback for runtime error responses and request-aware integrations.

- `createConsoleApplicationLogger()`: Colorized console logger using `process.stdout`/`process.stderr`. The default remains the pretty format. Pass `{ mode: 'minimal' }` for concise `[fluo] LEVEL [context] message` lines, `{ mode: 'silent' }` to suppress runtime logger output, `{ level: 'warn' }` or another threshold to filter lower-severity messages, and `{ color: false }` when you need deterministic non-colored output.
- `createJsonApplicationLogger()`: Structured JSON logger using `process.stdout`/`process.stderr`.
- `createNodeFileSystemAssetSource(options)`: Node-only filesystem implementation of the `@fluojs/http` `StaticAssetSource` contract. `NodeFileSystemAssetSourceOptions` names its `{ root, precompressed }` boundary and `NodeFileSystemAssetPrecompression` selects `.br` / `.gz` siblings. Each accepted representation is securely opened, eagerly copied into an immutable in-memory byte snapshot, and its `FileHandle` is closed before middleware response writing. The returned `source()` only replays that snapshot; it never reopens the pathname. Application owners therefore bound memory by the selected asset size, while `size` and the strong `ETag` describe those exact snapshot bytes.
- `NodeHttpApplicationAdapter.create()`: Raw Node `http`/`https` adapter factory for adapter-first runtime setup. The helper normalizes the primary Node request `content-type` before JSON/multipart detection and accepts `maxBodySize`, `retryDelayMs`, `retryLimit`, and `shutdownTimeoutMs` only as non-negative integers.
- `createNodeShutdownSignalRegistration(...)`, `defaultNodeShutdownSignals()`, `registerShutdownSignals(...)`: Node-owned signal APIs. Supply the registration callback to Factory; lower-level host integrations can register directly.

Runtime app logging is separate from CLI lifecycle reporting. Configure `ApplicationLogger` when you want to change logs emitted by the application/runtime itself:

```typescript
import { createConsoleApplicationLogger, createJsonApplicationLogger } from '@fluojs/platform-nodejs';

const minimalLogger = createConsoleApplicationLogger({ mode: 'minimal', level: 'warn' });
const jsonLogger = createJsonApplicationLogger();
```

Use CLI reporter flags such as `fluo dev --verbose` when you need raw child-process output from the development command instead.

### Node Compression Failure Migration

**Breaking change:** When response compression fails before a Node response commits,
`FrameworkResponse.send()` rejects. Adapter integrations must await that promise and handle the
rejection; they must not swallow it or assume that an uncompressed success response was sent.

For dispatcher-managed requests, the runtime recovers by writing its JSON 500 envelope. The
adapter removes a `Content-Type` it assigned for the failed body so the envelope uses
`application/json`; an explicit `Content-Type` set by application code remains unchanged.
Consumers that relied on a fulfilled `send()` or a stale adapter-assigned `text/plain` or
`application/octet-stream` header must handle the rejection or fallback explicitly and set any
required application-owned header themselves.

Lower-level Node compression internals stay behind the `@fluojs/platform-nodejs/internal` seam rather than the public `@fluojs/platform-nodejs` contract.

### Runtime Cleanup Callbacks

Providers that receive the internal `RUNTIME_CLEANUP_REGISTRATION` token may register cleanup
callbacks that return `void` or `Promise<void>`. Runtime close and bootstrap-failure cleanup run
the callbacks in registration order and await each one before entering later cleanup phases.
Failures do not prevent later callbacks from running: `close()` aggregates failures from the current
attempt. An explicit close retry runs only failed registrations, in their original order; registrations
that returned `void` or fulfilled never run again. Completion belongs to each registration on one
application or context, even when the same function is registered twice. The cleanup phase completes
once every registration succeeds. Lifecycle hook retries remain phase-wide. Bootstrap preserves its
original failure and reports cleanup failures through `ApplicationLogger`.
