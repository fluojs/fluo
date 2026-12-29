# Stable SSR Mental Model · React User Concept Translation

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./rendering.ko.md)

## Stable SSR Mental Model

The stable `0.1.0` model is HTTP-first React SSR. `@Router(...)` and `@Path(...)` are lexical
React facades over `@fluojs/http` metadata: they mark classes and methods as React page surfaces for
readability and diagnostics, then write the same controller and `GET` route metadata that the HTTP
runtime already understands. URL matching remains owned by `@fluojs/http`, not React, so React page
paths inherit the HTTP route grammar, conflict detection, versioning, DTO materialization,
validation, guards, interceptors, headers, module middleware, request scopes, and request lifecycle.

This package is therefore **not** a Next.js App Router clone, React Server Components framework,
TanStack route tree, Angular `Routes[]` table, file-route scanner, or primary React-owned
`routes: []` configuration model. Treat React routers as page-shaped HTTP handlers. Route discovery
and dispatch stay in the existing fluo module/controller pipeline. Page handlers may return ordinary
HTTP values, return one valid `ReactElement` for the configured application page renderer, or return
`createReactServerEntry(...)` explicitly when they need per-route SSR options.

## React User Concept Translation

If your starting vocabulary is pages, layouts, loaders, actions, navigation, pending UI, metadata,
hydration, or build assets, use the concise
[React concepts in fluo guide](../../../../docs/guides/react-user-concepts.md). It separates shipped
equivalents, intentionally different behavior, experimental surfaces, and unsupported concepts,
then follows one runnable path from `@Router(...)`/`@Path(...)` through the application renderer,
Vite assets, hydration, client navigation, and a native form mutation.

## Phase Boundaries

`@fluojs/react` uses explicit subpath boundaries so the stable root stays small and runtime-neutral:

- **root `@fluojs/react`** — stable `0.1.0` SSR MVP contracts: `ReactModule.forRoot(...)`,
  `@Router(...)`, `@Path(...)`, metadata readers, `createReactServerEntry(...)`,
  `renderReactResponse(...)`, Web Streams SSR, and explicit hydration asset options.
- **`@fluojs/react/vite`** — Vite build manifest parsing, React server/client entry selection,
  deterministic stylesheet and JavaScript ordering, manifest diagnostics, and hydration option
  creation. The root package still accepts explicit asset options without discovering or scanning
  manifests.
- **`@fluojs/react/client`** — progressive anchors, HTTP-approved soft navigation with document fallback, and
  hydration-safe URL, path-param, and navigation lifecycle hooks. Browser APIs remain isolated from
  the runtime-neutral root.
- **`@fluojs/react/experimental/rsc`** — an explicitly unstable React Server Components prototype
  for exact-version compatibility diagnostics, client-reference/server-module manifest seams, and
  Flight payload responses plus signed Server Function transport through ordinary fluo HTTP
  handlers. It does not export from the stable root or `@fluojs/react/client`.
