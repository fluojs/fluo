# Edge-Native Middleware

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./middleware.ko.md)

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

## Behavior Notes

- The public concrete `CloudflareWorkerHttpApplicationAdapter.fetch(request, env, executionContext)` contract requires the Worker `executionContext`; direct callers must pass the real third `ctx` argument so every HTTP, SSE, and WebSocket ingress registers active work with `executionContext.waitUntil(...)`. Migration: replace direct two-argument adapter calls with `adapter.fetch(request, env, ctx)`.
- `fetch()` registers active work with `executionContext.waitUntil(...)` after `listen()` or the lazy host binds the dispatcher; upgraded server WebSockets keep that lifecycle and the close drain open until their terminal `close` event. Before that lifecycle boundary, upgrade requests and HTTP dispatch do not reach application handlers.
- Only responses with a body and a `Content-Type` whose primary media type (before the first semicolon, trimmed and compared case-insensitively) is exactly `text/event-stream` are tracked as SSE. For example, `text/event-stream; charset=utf-8` is tracked, but another type with `text/event-stream` only in a parameter is not. Non-SSE responses pass through unchanged, and their unread bodies do not hold the drain open after dispatch completes. For SSE, `fetch()` can return the response early; `waitUntil` and `close()` wait for dispatch to settle and for the body to finish or be canceled. If handoff fails after reader acquisition, the adapter cancels the original reader and attempts to release its lock. It propagates the original error without waiting for producer cancellation to finish and continues tracking dispatch.
- Adapter options such as `maxBodySize` are validated by `CloudflareWorkerHttpApplicationAdapter.create(...)`; application options such as `globalPrefix`, `cors`, `middleware`, and `securityHeaders` belong to `FluoFactory.create(...)` or the fixed-module host configuration.
- WebSocket upgrades are owned by the same listen boundary as HTTP dispatch; upgrade requests before `listen()` do not reach the configured binding, and attempts to replace or clear a defined binding after the adapter has ever listened fail fast instead of mutating Worker upgrade ownership. Create a new adapter when a host needs a different websocket binding.
- Direct adapter `close()` gates HTTP and WebSocket upgrade requests for the duration of shutdown and after it, until an explicit `listen()`. A lazy host also gates both fetch surfaces before adapter drain starts; it releases the generation only after application shutdown succeeds, including any recovery after a timed-out drain.
- The Worker `fetch(...)` dispatch path preserves body-bearing RFC `QUERY` routes and uppercase extension methods such as `PURGE`; their method token and parsed body reach the registered route through the same fetch dispatch seam.
- Multipart requests do not preserve `rawBody`.
- The Worker `env` object is attached to each `FrameworkRequest` as `request.cloudflare.env`, with the Worker execution context available as `request.cloudflare.executionContext`. Direct `FluoFactory.create(...)` completes module registration before its exported `fetch(...)` handles traffic. `CloudflareWorkerApplicationHost.create(AppModule, options)` keeps its predeclared root module and options, so its fetch-time `env` attaches only during request dispatch. The `{ fromEnv }` overload is the opt-in alternative when the first explicit Worker environment must select the root module or final bootstrap options before module registration. Its `ready(env)` method requires that environment, caches the first environment's module and options once per host instance, and builds one application per application generation from that configuration. A successful close restarts the application without rerunning the factory or accepting later environments as bootstrap configuration. In either path, use request-bound `request.cloudflare.env` for bindings that are intentionally per-request.
