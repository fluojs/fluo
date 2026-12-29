# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

- `CloudflareWorkerHttpApplicationAdapter.create(options)`: Creates the concrete Worker HTTP adapter.
- `CloudflareWorkerApplicationHost.create(AppModule, options)`: Creates a lazy fixed-module Worker host.
- `CloudflareWorkerApplicationHost.create({ fromEnv })`: Creates an env-aware lazy Worker host from its first explicit Worker environment.
- `CloudflareWorkerApplicationGeneration<Env>`: The host `ready(...)` result with `app`, concrete `adapter`, extractable `fetch`, and `close(...)`.
- Options and types: `CloudflareWorkerAdapterOptions`, `CloudflareWorkerApplicationHostOptions`, `CloudflareWorkerHostConfiguration`, `CloudflareWorkerHostFactory<Env>`, `CloudflareWorkerExecutionContext`, `CloudflareWorkerRequestContext`, `CloudflareWorkerWebSocketBinding`, `CloudflareWorkerWebSocket`, `CloudflareWorkerWebSocketMessage`, `CloudflareWorkerWebSocketPair`, `CloudflareWorkerWebSocketPairFactory`, `CloudflareWorkerWebSocketUpgradeHost`, and `CloudflareWorkerWebSocketUpgradeResult`.
