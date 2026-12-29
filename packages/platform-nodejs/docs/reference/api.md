# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

- `NodeHttpApplicationAdapter.create(options)`: Primary factory for the raw Node.js HTTP adapter.
- `NodeHttpAdapterOptions`: Transport-level options for `NodeHttpApplicationAdapter.create(...)`, including `compression`, `multipart`, `port`, `host`, mutually exclusive `http` or `https` construction options, `maxBodySize`, retry settings, raw body preservation, and shutdown timeout.
- `app.listen()` retries honor `retryLimit`/`retryDelayMs`. Adapter close stops idle keep-alive connections before bounded drain.
- `NodeShutdownSignal`: The `SIGINT` and `SIGTERM` names accepted by the Node shutdown callback.
- `NodeHttpApplicationAdapter`: The concrete `create(...)` return type and existing DI class token. `instanceof`, inheritance, the public positional constructor, and instance `listen`/`close` remain supported.
- Node logger, signal registration, and filesystem exports remain. Bootstrap/run exports, duplicate adapter factories, and their type aliases are removed; follow the migration guide.
- `@fluojs/platform-nodejs/internal`: First-party Node adapter integration seam replacing `@fluojs/runtime/internal-node`; it includes lower-level compression and request/response helpers.
