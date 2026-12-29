# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

- `BunHttpApplicationAdapter.create(options)`: Recommended factory for the Bun adapter.
- `createBunFetchHandler(options)`: Creates a native `fetch(request)` handler for custom `Bun.serve()` setups.
- `createBunFileSystemAssetSource({ root, precompressed? })`: Bun-supported filesystem `StaticAssetSource` for `createStaticAssetsMiddleware(...)`; `BunFileSystemAssetSourceOptions` and `BunFileSystemAssetPrecompression` describe its options.

The adapter also exports the typed Bun integration seams used by realtime packages:

- `BunHttpApplicationAdapter`: `HttpApplicationAdapter` implementation backed by `Bun.serve()`; its `getRealtimeCapability()` preserves fetch-style capability version 1 and includes optional `bindingInstallation`.
- `createBunShutdownSignalRegistration(signals?)`: Bun host callback supplied to Factory. Shutdown failures are reported through logs and `process.exitCode`; the host owns final process termination.
- `BunAdapterOptions`: host, port, TLS, raw-body, multipart, and shutdown options accepted by `BunHttpApplicationAdapter.create()`.
- `BunWebSocketBinding` and `BunWebSocketUpgradeHost`: platform-owned binding contracts used by `@fluojs/websockets/bun` before normal HTTP dispatch. Bindings receive only an upgrade-capable host, not the adapter-owned Bun server lifecycle or raw fetch handler.
- `BunServeOptions`, `BunServerLike`, `BunWebSocketHandler`, `BunServerWebSocket`, `BunWebSocketMessage`, `BunShutdownSignal`, `BunTlsOptions`, and `CreateBunFetchHandlerOptions`: Lower-level Bun host, websocket, signal, TLS, and fetch-handler integration types.
