# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

- `ExpressHttpApplicationAdapter.create(options)`: Factory for the Express HTTP adapter.
- `isExpressMultipartTooLargeError(error)`: Normalizes multipart limit detection across adapter error shapes.
- `ExpressServer`: Public type alias for the adapter-owned `node:http` `Server` or `node:https` `Server` union returned by `ExpressHttpApplicationAdapter.getServer()` at infrastructure boundaries.
- `ExpressHttpApplicationAdapter`: The core adapter implementation class. `getServer()` exposes the underlying Node HTTP/HTTPS server for narrow platform integrations and returns `ExpressServer`, `getListenTarget()` reports the resolved bind target and public URL after startup, and `getRealtimeCapability()` returns the server-backed capability used by realtime packages. Keep these helpers at infrastructure boundaries instead of threading native server objects through ordinary application code.
- Option types: `ExpressAdapterOptions`, `ExpressNativeMiddleware`.

`ExpressHttpApplicationAdapter.create(options)` supports `host`, `https`, `maxBodySize`, `nativeMiddleware`, `port`, `rawBody`, `retryDelayMs`, `retryLimit`, and `shutdownTimeoutMs`. Direct `ExpressHttpApplicationAdapter` construction applies the same numeric validation as the factory.


Factory defaults to its portable logger. Pass `logger: createConsoleApplicationLogger()` for Node console output, or supply a custom `ApplicationLogger` for startup and shutdown diagnostics.
