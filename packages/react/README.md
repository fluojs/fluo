# @fluojs/react

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

HTTP-first full-stack React application framework for fluo. Build React pages on HTTP routes and DI modules, composing streamed SSR/hydration, approved navigation, progressive forms, independent background operations, and session revocation. The package root is runtime-neutral; start your first app with the official CLI starter in [Quick Start](#quick-start) below.

The [full-stack product contract](../../docs/contracts/react-fullstack-product.md) owns shared guarantees and responsibilities. See [Current Limitations](./docs/reference/limitations.md#current-limitations) for unsupported capabilities and verification limits.

Preparing for the coordinated Node 24 release? Follow the [consumer migration guide](../../docs/getting-started/migrate-node24.md) before upgrading packages. React remains a `0.x` minor release, not a `1.0` graduation.

<a id="when-to-use"></a>

## Overview

Use this package when React page handlers need a lexical distinction from API controllers while
still participating in fluo's module graph and HTTP metadata pipeline. `ReactModule.forRoot(...)`
places React routers into ordinary module controller metadata, and `@Router(...)` plus
`@Path(...)` are React facades over `@fluojs/http` controller and `GET` route metadata, so request
DTO binding, versioning, guards, interceptors, headers, route validation, matching, and dispatch
continue to use the HTTP runtime contracts.

## Installation

Install React and React DOM as peers. Follow [Runtime and Peer Contract](#runtime-and-peer-contract) below for their supported ranges and execution environments:

```bash
npm install @fluojs/react react react-dom
```

## Runtime and Peer Contract

The root `@fluojs/react` import is runtime-neutral. Importing it must not eagerly load Node.js
built-ins, Vite, `react-dom/server`, React Server Components packages, or Server Functions code.

`react` and `react-dom` are declared as peer dependencies so applications own the React runtime
version. The package root exposes SSR helpers but resolves `react-dom/server` lazily only when a
React server entry is rendered.
The opt-in `ReactNavigationExperience` composition requires **React 19 and React DOM 19** for
page-owned title, meta, and link hoisting into `<head>` during SSR and soft navigation.
The broader React 18 peer range remains available for other package APIs; it does not provide
this composition's head-reconciliation guarantee.

<a id="zero-to-first-page-workflow"></a>

## Quick Start

This command creates a generated app with registry dependencies, not a repository example. It requires Node.js `^24.11.0 || ^26.0.0`, pnpm, and an installed [`@fluojs/cli`](../cli/README.md#installation). Run the application commands inside the generated directory.

Use the official generated composition when you want streamed SSR, hydration, and Vite assets
without assembling every stable seam before editing the first page:

```bash
fluo new my-react-app --starter react-vite-ssr
cd my-react-app
pnpm dev
```

The generated `dev` script and direct `fluo dev` share one CLI-owned Node
development lifecycle: after installation Vite transforms the SSR entry and
serves refreshable client modules, CSS and a same-origin WebSocket on Fastify
without production `dist` or a user-run build. Compatible React component edits
preserve eligible state and CSS edits update in place; a direct SSR request loads
the current page after HTTP validation. Server-only and config changes still
restart the child. Incompatible component boundaries can remount or reload;
see the [React dev HMR migration](../../docs/getting-started/migrate-react-dev-hmr.md).
Production `build`/`start` still consume the generated Vite manifest, without
development injection.

Open `/products/sku-42?preview=true`, follow the link to `/search?q=catalog`, and edit
`src/page.tsx` or `src/page-search.tsx`. Each explicit `@Router(...)` / `@Path(...)`
handler remains in `src/app.ts` and returns `ReactNavigationPage.create(page, { module, props })`,
so `@fluojs/http` still
owns matching, DTO binding and validation, middleware, guards, interceptors, request scopes, and
not-found behavior.

The generated wiring moves the incidental first-edit work into discoverable application files:

- `src/entry-server.tsx` owns the replaceable `ReactPageRenderer`, parses the application-loaded
  manifest with `@fluojs/react/vite`, and returns `ReactServerEntry` with
  `createReactServerEntry(...)`.
- `src/react-app.tsx` gives server rendering and hydration one document,
  `ReactClientRouterProvider`, route snapshot, persistent shell, and destination page slot.
- `src/entry-client.tsx` loads the validated initial page from Vite-built importers and hydrates
  that same tree; ordinary page additions only require a page component and HTTP handler/DTO.
  `src/main.ts` and `src/load-manifest.ts` keep
  filesystem loading and actionable build-output failures at the Node.js application boundary.

Advanced applications can replace the generated renderer or pass explicit hydration options to
`createReactServerEntry(...)`; the stable APIs below remain available. No runtime-neutral root export
imports Node.js, Vite, or browser code, and the starter does not add another route matcher.

For delivery evidence, distinguish emitted shell/shared modules from destination-only modules,
and observe hydration plus the rendered destination rather than only store completion.
The [client delivery diagnostic](../../docs/guides/react-performance-benchmarks.md#client-delivery-diagnostics)
records build membership, request bytes/cache behavior and cold/warm public/private traces.
Its correctness observations do not replace the frozen representative performance gate.

## Core APIs

`Router` · `Path` · `ReactNavigationPage.create` · `createReactServerEntry` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

HTTP owns route matching. The starter uses demo sessions and process-local data. RSC and Server Functions are experimental, not stable root APIs.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="reactmodule-registration"></a>[ReactModule Registration](./docs/guides/module-registration.md)
- <a id="application-page-renderer"></a>[Application Page Renderer](./docs/guides/page-rendering.md)
- <a id="http-error-documents"></a>[HTTP Error Documents](./docs/guides/error-documents.md)
- <a id="path-only-page-type-generation"></a>[Path-Only Page Type Generation](./docs/guides/page-type-generation.md)
- <a id="consumer-testing-loop"></a>[Consumer Testing Loop](./docs/guides/testing.md)
- <a id="web-streams-ssr"></a>[Web Streams SSR](./docs/guides/streaming.md)
- <a id="hydration-asset-contract"></a>[Hydration Asset Contract](./docs/guides/hydration.md)
- <a id="vite-asset-manifest-integration"></a>[Vite Asset Manifest Integration](./docs/guides/vite-integration.md)
- <a id="client-navigation-runtime"></a>[Client Navigation Runtime](./docs/guides/client-navigation.md)
- <a id="session-composition"></a>[Session composition](./docs/guides/sessions.md)
- <a id="native-form-mutations"></a>[Native Form Mutations](./docs/guides/form-mutations.md)
- <a id="render-policy-decorators"></a>[Render Policy Decorators](./docs/reference/render-policies.md)
- <a id="router-and-path-decorators"></a>[Router and Path Decorators](./docs/reference/decorators.md)
- <a id="current-limitations"></a>[Current Limitations](./docs/reference/limitations.md)
- <a id="public-api"></a>[Public API](./docs/reference/api.md)
- <a id="example-sources"></a>[Example Sources](./docs/reference/examples.md)
- <a id="stable-ssr-mental-model"></a><a id="react-user-concept-translation"></a><a id="phase-boundaries"></a>[Stable SSR Mental Model · React User Concept Translation](./docs/concepts/rendering.md)
- <a id="ssr-diagnostic-phases"></a>[SSR Diagnostic Phases](./docs/concepts/diagnostics.md)
- <a id="bootstrap-resolved-page-catalog"></a>[Bootstrap-Resolved Page Catalog](./docs/concepts/page-catalog.md)
- <a id="negotiated-navigation-payload"></a><a id="navigation-permission"></a>[Negotiated Navigation Payload · Navigation permission](./docs/concepts/navigation-protocol.md)
- <a id="experimental-rsc-prototype"></a><a id="rsc-graduation-policy"></a>[Experimental RSC Prototype · RSC Graduation Policy](./docs/experimental/rsc.md)
- <a id="experimental-server-functions"></a>[Experimental Server Functions](./docs/experimental/server-functions.md)
- [Vite asset manifest](./docs/vite-asset-manifest.md)

[React RSC Graduation Policy](../../docs/contracts/react-rsc-graduation.md)

[React Navigation Payload Contract](../../docs/contracts/react-navigation-payload.md)

## Related Packages

- `@fluojs/core`: Provides the standard `@Module` decorator used by the scaffold.
- `@fluojs/http`: Provides the controller, route, DTO, guard, interceptor, header, and version
  metadata pipeline reused by `@Router(...)` and `@Path(...)`.
- `@fluojs/runtime`: Registers the optional HTTP error representation together with the existing
  application bootstrap contracts without widening the React root import boundary.
- `@fluojs/vite`: Owns Vite's TC39 decorator transform boundary. It does not parse React hydration
  manifests; use `@fluojs/react/vite` for React server/client asset mapping.
- Application-selected Flight renderer: Encodes RSC payloads and consumes renderer-specific build
  manifests. The experimental subpath models the compatibility, manifest, and HTTP response seams
  without importing a renderer package.

## Examples

- [Source files and tests](./docs/reference/examples.md)
