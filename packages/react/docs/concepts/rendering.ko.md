# Stable SSR Mental Model · React 사용자 개념 번역

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./rendering.md)

## Stable SSR Mental Model

안정 `0.1.0` 모델은 HTTP-first React SSR입니다. `@Router(...)`와 `@Path(...)`는
`@fluojs/http` metadata 위의 lexical React facade입니다. 즉 class와 method를 readability 및
diagnostics를 위한 React page surface로 표시한 뒤, HTTP runtime이 이미 이해하는 controller와 `GET`
route metadata를 기록합니다. URL matching은 React가 아니라 `@fluojs/http`가 계속 소유하므로 React
page path는 HTTP route grammar, conflict detection, versioning, DTO materialization, validation,
guards, interceptors, headers, module middleware, request scope, request lifecycle을 그대로 상속합니다.

따라서 이 패키지는 Next.js App Router clone, React Server Components framework, TanStack route tree,
Angular `Routes[]` table, file-route scanner, primary React-owned `routes: []` configuration model이
**아닙니다**. React router는 page 형태를 가진 HTTP handler로 이해하세요. Route discovery와 dispatch는
기존 fluo module/controller pipeline에 남아 있습니다. Page handler는 일반 HTTP 값을 반환하거나,
configured application page renderer가 처리할 유효한 `ReactElement` 하나를 반환하거나, route별 SSR option이
필요할 때 `createReactServerEntry(...)`를 명시적으로 반환할 수 있습니다.

## React 사용자 개념 번역

Page, layout, loader, action, navigation, pending UI, metadata, hydration, build asset 용어에서
출발한다면 간결한 [fluo의 React 개념 가이드](../../../../docs/guides/react-user-concepts.ko.md)를 사용하세요.
이 가이드는 shipped equivalent, intentionally different behavior, experimental surface, unsupported
concept를 구분하고, `@Router(...)`/`@Path(...)`에서 application renderer, Vite asset, hydration,
client navigation, native form mutation으로 이어지는 실행 가능한 path 하나를 따라갑니다.

## Phase Boundaries

`@fluojs/react`는 안정 root가 작고 runtime-neutral 상태로 남도록 명시적인 subpath boundary를 사용합니다.

- **root `@fluojs/react`** — 안정 `0.1.0` SSR MVP 계약입니다. `ReactModule.forRoot(...)`,
  `@Router(...)`, `@Path(...)`, metadata reader, `createReactServerEntry(...)`,
  `renderReactResponse(...)`, Web Streams SSR, 명시적인 hydration asset option을 포함합니다.
- **`@fluojs/react/vite`** — Vite build manifest parsing, React server/client entry selection,
  deterministic stylesheet 및 JavaScript ordering, manifest diagnostics, hydration option 생성을 위한
  경계입니다. Root package는 여전히 manifest discovery나 scanning 없이 명시적인 asset option만 받습니다.
- **`@fluojs/react/client`** — progressive anchor, HTTP 승인 기반 soft navigation과 document fallback,
  hydration-safe URL/path-param/navigation lifecycle hook을 위한 경계입니다. Browser API는
  runtime-neutral root에서 계속 분리됩니다.
- **`@fluojs/react/experimental/rsc`** — exact-version compatibility diagnostics,
  client-reference/server-module manifest seam, 일반 fluo HTTP handler를 통한 Flight payload response를
  제공하고 일반 fluo HTTP handler 위에 signed Server Function transport를 추가하는 명시적으로 불안정한
  React Server Components prototype입니다. Stable root나 `@fluojs/react/client`에서는 export하지 않습니다.
