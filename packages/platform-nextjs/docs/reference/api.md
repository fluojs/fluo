# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

| Public import owner | Exports and responsibility |
| --- | --- |
| `@fluojs/platform-nextjs` | `NextHttpApplicationAdapter.create(options)` creates an independent, unbound adapter. `NextAdapterOptions`, `NextAdapterLoader`, and `InvalidNextAdapterOptionError` also belong to the root. |
| `@fluojs/platform-nextjs` | `defineNextApplication(options)` and `NextApplicationOptions<T>` own the process-local application Promise for an explicit key. |
| `@fluojs/platform-nextjs/app-router` | `createNextAppRouterHandler(loadAdapter)`, `NextAppRouteHandler`, `NextAppRouterMethodHandlers`: lazy Web Request callbacks and the seven method exports required by Next. |
| `@fluojs/platform-nextjs/pages-router` | `createNextPagesRouterHandler(loadAdapter)`, `NextPagesRouterConfig`: the Node stream bridge and required static `bodyParser: false` type. |
| `@fluojs/platform-nextjs/next-config` | `withFluoNextBackend(config, options?)`, `FluoNextBackendOptions`: Turbopack compiler configuration and opt-in scope/path preservation. |
| `@fluojs/platform-nextjs/decorators-loader` | The packaged compiler loader used by the config helper. |

The adapter retains its `HttpApplicationAdapter` class identity, public
constructor and inheritance, and instance `fetch(request)`, `listen(dispatcher)`,
`close()`, and `getRealtimeCapability()`. Creation does not bind a dispatcher or
open a socket; instance execution state is not shared through static fields.
Host callbacks and the compiler helper remain distinct capabilities rather than
being wrapped in creation classes.
