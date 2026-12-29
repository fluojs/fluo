# FluoFactory Integration

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./factory.ko.md)

The Next adapter follows the same platform contract as Fastify and the other
Fluo HTTP adapters. Application code creates the adapter, supplies it to
`FluoFactory.create()`, and calls `app.listen()`. The runtime constructs the
application and dispatcher, then attaches the dispatcher through
`NextHttpApplicationAdapter.listen()`.

The Next adapter does not create the application and does not open a socket.
It dispatches through instance `fetch(request)` after the dispatcher is attached,
while Next.js continues to own the HTTP server. Use the [App Router facade](./app-router.md) for
ordinary App route integration.

Route facades dynamically import `src/backend.ts` on the first request.
Import completion includes its top-level `FluoFactory.create()` and
`app.listen()`, so handlers cannot observe an unbound adapter. `next build`
compiles the backend chunk without executing that bootstrap.
