# Runtime Contract

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./runtime.ko.md)

- App Router Route Handlers and Pages Router API Routes
- Next.js 16.x (peer `>=16.0.0 <17`)
- Node.js `^24.11.0 || ^26.0.0` hosting only; no Edge Runtime
- Current checkout: adapter 2.0.0 packs with `@fluojs/runtime` peer `^3.1.3` from `workspace:^`.
- Planned adapter 3.x requires Runtime 4.x. After publication, [upgrade the adapter, Runtime and direct Fluo dependencies together](../../README.md#installation). Add only the adapter if both peers and direct dependencies already match.
- `withFluoNextBackend()` in `next.config.ts` for Turbopack only
- request-lazy dynamic backend module import
- App Router exports: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and `OPTIONS`
- Pages Router default `NextApiHandler` export with `bodyParser: false`
- HTTP method availability remains bounded by Next.js routing; the adapter
  does not add `QUERY` or other custom method support beyond that host boundary
- Web-standard `Request` and `Response`
- No raw WebSocket upgrade seam
- No custom server or process signal ownership
- Separate lazy applications per catch-all bundle with the default per-closure
  recipe. Consumers explicitly using `defineNextApplication` with the same key
  share only within the same JS global (`globalThis`), under the
  [opt-in contract](../guides/application-accessor.md#process-local-application-accessor).
  Different processes, workers, serverless instances, and JS globals remain isolated

Use a Fluo Node or Fastify platform adapter when the application requires raw Node.js transport ownership, WebSocket upgrades, or an independently hosted backend.
