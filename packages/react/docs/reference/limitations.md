# Current Limitations

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./limitations.ko.md)

The official starter's demo sessions and process-local private products are not production authentication or durable storage. The [product acceptance guide](../../../../docs/guides/react-product-acceptance.md) distinguishes original numeric FAIL/INCONCLUSIVE, required correctness/stability/cleanup, the one-hour acceptance soak, and the scheduled two-hour default. Original numeric verdicts are disclosed nonblocking diagnostics; evidence quality failures and Fluo measured/warmup errors still block acceptance. Physical mobile/tablet verification is deferred to #3906, not PASS. Consult the [long-session guide](../../../../docs/guides/react-long-session-reliability.md) and actual receipts. Neither the shipped code nor this list of limitations establishes product acceptance for the current checkout.

This package currently does **not** provide:

- automatic revalidation for arbitrary mutations outside `useForm`; for those mutations, call
  `router.invalidate()` and then await `router.refresh()` when the application chooses to refresh.
  Confirmed `useForm` saves run their HTTP-approved follow-up automatically; background saves
  share a coalesced fresh current-page read. The official starter preserves network/5xx and
  recoverable mapped import failures, while the low-level provider defaults to document fallback
- a stable RSC root or `@fluojs/react/rsc` subpath; RSC is available only from the explicitly unstable
  `@fluojs/react/experimental/rsc` prototype
- automatic `"use server"` transforms/export discovery or a built-in Flight renderer/build plugin
- SPA document swapping, a general client data/loader cache, and automatic navigation prefetching
- a Next.js App Router, TanStack route tree, Angular `Routes[]`, file-route scanner, or React-owned
  `routes: []` table
- automatic client bundle generation
- href generation for versioned header/media/custom routes or routes without selection provenance;
  unversioned and provenance-backed URI routes are supported
- filesystem scanning or automatic manifest file discovery; pass an already-loaded manifest value to
  `@fluojs/react/vite`
- automatic serialization of arbitrary data into `bootstrapScriptContent`
- Node-only `react-dom/server` pipeable stream root APIs such as `renderToPipeableStream(...)`
- Next.js-style segment `loading`, `error`, `notFound`, template, or layout ancestry semantics;
  `@SuspenseFallback(...)` is SSR-descendant Suspense metadata only
- a generic page error-presentation policy or page-local not-found renderer; optional HTML is a
  global/application HTTP representation and does not add page ancestry or matching semantics
