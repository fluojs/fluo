# API Migration

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./migration.ko.md)

This is a major release removing public APIs. There are no permanent compatibility aliases.

| Removed surface | Replacement |
| --- | --- |
| Root/App/Pages `createNextAdapter(options)` | Import `NextHttpApplicationAdapter` from the root and call `.create(options)`. The same option validation and class instance are preserved. |
| App/Pages `NextHttpApplicationAdapter`, `NextAdapterOptions`, `NextAdapterLoader` | Move imports to the root. Import App's former `InvalidNextAdapterOptionError` from the root too. |
| Root `createNextAppRouterHandler`, `NextAppRouteHandler`, `NextAppRouterMethodHandlers` | Import from `/app-router`. |
| Root `createNextPagesRouterHandler`, `NextPagesRouterConfig` | Import from `/pages-router`. |
| Adapter `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS` fields | Destructure the result of `createNextAppRouterHandler(loadAdapter)` into route module exports. Lazily import the backend as in the [App Router recipe](./app-router.md). |

Do not delete Next route module exports such as `GET`/`POST`/`HEAD`.
The adapter's low-level instance dispatch remains `fetch(request)`, but do not
replace lazy bootstrap with an eager backend import or direct bound handler
export in a route. Do not convert Pages into a Web Request callback. Preserve
`bodyParser: false`, demand-driven input, `drain` waits for
`ServerResponse.write()` backpressure, disconnect abort, and remaining-upload
drain after the response completes. Next retains socket ownership.

Each facade's closure cache retains only that facade's loader Promise.
The `defineNextApplication` keyed cache retains the first Promise and failure
across consumers in the same JS global. Do not attribute one cache's guarantees
to the other. Neither automatically retries failure or reopens a closed application.

The consumer audit includes package tests/public declarations, the real Next
fixture, and Docs runtime-adapters/http-platform pages. Current CLI generators and `integration-apps/` have no consumers
of this Next API. The executable example is the [package fixture](../../e2e/README.md).
Historical changelogs retain the API that existed at the time. New source and
distributed JavaScript/`.d.ts` do not retain the removed exports.

[`src/public-api.test.ts`](../../src/public-api.test.ts), [`src/app-router.test.ts`](../../src/app-router.test.ts),
[`src/head-routing-public-types.test.ts`](../../src/head-routing-public-types.test.ts), and real Next E2E verify creation, host
methods, cache distinctions, and import ownership. Internal
`createLazyNextAdapterResolver` is the actual closure-cache implementation shared
by the App/Pages bridges, not a public package export. Documentation code-fence
import ownership is checked by `pnpm verify:platform-consistency-governance`.
