# Behavioral Contracts · Conformance Coverage

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./lifecycle.ko.md)

## Behavioral Contracts

- `NodeHttpApplicationAdapter.create(options)` is the adapter-first entrypoint for running fluo directly on Node's built-in `http` or `https` server primitives.
- While a direct `adapter.listen(dispatcher)` startup is pending, overlapping calls join that startup result and preserve its first dispatcher. Once listening, repeated calls with the same or a different dispatcher reject before changing the dispatcher, server, or event listeners or starting native listen/retry work. Calls during close reject; if close fails and the server remains listening, its dispatcher stays bound and later listen calls still reject after close settles. After `adapter.close()` completes successfully, the same adapter can explicitly restart with a new dispatcher. This does not change the terminal Application lifecycle, which rejects `app.listen()` once shutdown starts.
- `http` accepts Node `node:http` `ServerOptions` for plain HTTP server construction, while `https` keeps its existing TLS construction options; callers must supply at most one of those fields.
- `maxBodySize` accepts a non-negative integer byte count, is enforced while raw Node request bytes are still streaming, and becomes the default multipart total-size cap unless `multipart.maxTotalSize` is explicitly provided in the adapter options object.
- The raw Node adapter normalizes mixed-case JSON and multipart `content-type` values, returns `413` when request bodies exceed `maxBodySize`, propagates `x-request-id` with `x-correlation-id` fallback into the request context and error responses, and exposes a server-backed realtime capability through `getServer()` / `getRealtimeCapability()`.
- Supported Node logger, shutdown, filesystem, and raw adapter helpers live on the package root; lower-level request/response/compression plumbing lives on `@fluojs/platform-nodejs/internal`.

## Conformance Coverage

`packages/platform-nodejs/src/adapter-create.test.ts`, `packages/platform-nodejs/src/published-declaration-surface.test.ts`, `packages/platform-nodejs/src/index.test.ts`, `packages/platform-nodejs/src/lifecycle.test.ts`, and `packages/platform-nodejs/src/lifecycle.integration.test.ts` are the package-local regression targets for the documented Node.js contract. The adapter portability suite runs the shared `HttpAdapterPortabilityHarness.create(...)` checks for malformed cookie preservation, JSON/text raw-body capture, byte-exact raw-body capture, single byte-range status/header/body semantics, multipart raw-body exclusion, multipart total-size defaults, SSE framing, response stream drain settlement, host and HTTPS startup logging, and shutdown signal listener cleanup.

This package exposes an `HttpApplicationAdapter`; it is not a runtime-managed `PlatformComponent` registered under `platform.components`. Therefore the generic `PlatformConformanceHarness.create(...)` component lifecycle checks are outside this package's supported contract, while `HttpAdapterPortabilityHarness.create(...)` is the applicable shared harness.

The same regression targets also cover the package-specific public surface, canonical static creation, adapter-first startup, plain HTTP construction options and their HTTPS conflict boundary, lifecycle option validation, observed listen retries, active-request bounded drain, normal and failed signal-driven shutdown, `process.env.PORT` isolation, zero and default `maxBodySize` boundaries, idle keep-alive shutdown, mixed-case JSON and multipart content-type parsing, `x-correlation-id` request ID fallback, and server-backed realtime capability exposure. Keep README example pointers aligned with the [example sources](../../README.md#examples) when changing startup behavior.
