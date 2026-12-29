# Consumer Testing Loop

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./testing.ko.md)

Use existing React, HTTP, testing, TypeScript, and browser seams as one layered consumer loop. No
React-specific testing helper is needed because the repeated setup is already isolated by ordinary
fixtures and the real dispatcher remains the subject of request tests.

1. **Render-policy units**: call pure policy and metadata helpers directly. Cover broad-to-specific
   layout order, nearest fallback or metadata precedence, and configuration diagnostics without
   bootstrapping a browser.
2. **Request dispatch**: build the authored module with `Test.createApp({ rootModule })`, request the
   explicit `@Path(...)` route through `app.request(...).send()`, and close the app in `finally`.
   Include a direct `ReactElement` return and the missing-renderer diagnostic so the real HTTP
   dispatcher, request scope, response ownership, and application renderer stay covered.
3. **Generated-route compilation**: generate from the bootstrapped `HandlerDescriptor` catalog, run
   TypeScript over positive and negative consumer fixtures, and run `fluo typegen ... --check` in CI.
   Positive fixtures use known route ids and complete params; negative fixtures cover unknown ids,
   missing or extra params, and stale, malformed, missing, or unsupported-version artifacts.
4. **Hydration**: render the same application component on the server and hydrate it with
   `hydrateRoot(...)`. The positive fixture expects interaction with no diagnostics. A deliberately
   mismatched fixture captures `onRecoverableError` so mismatch reporting itself cannot regress.
5. **Production browser and progressive enhancement**: run Playwright against built assets, fail on
   console/page errors, and use a separate `javaScriptEnabled: false` context to submit the native
   form through the ordinary `POST` → `303` → `GET` flow.

Executable references are [`src/render-policy.test.ts`](../../src/render-policy.test.ts), [`src/direct-page-return.test.ts`](../../src/direct-page-return.test.ts),
[`packages/cli/src/commands/typegen-navigation.test.ts`](../../../cli/src/commands/typegen-navigation.test.ts), [`integration-apps/react-vite-ssr/src/app.test.ts`](../../../../integration-apps/react-vite-ssr/src/app.test.ts),
[`integration-apps/react-vite-ssr/src/hydration.test.ts`](../../../../integration-apps/react-vite-ssr/src/hydration.test.ts), and
[`integration-apps/react-vite-ssr/tests/production-hydration.spec.ts`](../../../../integration-apps/react-vite-ssr/tests/production-hydration.spec.ts).
