# @fluojs/react

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo를 위한 HTTP-first 풀스택 React application framework입니다. HTTP route와 DI module 위에서 React page를 만들고 streamed SSR/hydration, 승인 navigation, progressive form, 독립 background 작업 및 session 철회를 조합합니다. Package root는 런타임 중립이며, 첫 앱은 아래 [빠른 시작](#빠른-시작)의 공식 CLI starter로 시작하세요.

공통 보장과 소유권은 [풀스택 제품 계약](../../docs/contracts/react-fullstack-product.ko.md)이 규정합니다. 지원하지 않는 기능과 검증 한계는 [현재 제한 사항](./docs/reference/limitations.ko.md#현재-제한-사항)을 확인하세요.

Coordinated Node 24 릴리스를 준비한다면 패키지 업그레이드 전에 [소비자 마이그레이션 가이드](../../docs/getting-started/migrate-node24.ko.md)를 따르세요. React는 `0.x`의 `minor` 릴리스를 유지하며 `1.0`으로 승격하지 않습니다.

<a id="사용-시점"></a>

## 개요

React page handler가 API controller와 구문상 구분되어야 하지만 fluo module graph 및 HTTP metadata
pipeline에는 그대로 참여해야 할 때 이 패키지를 사용하세요. `ReactModule.forRoot(...)`는 React
router를 일반 module controller metadata에 배치하고, `@Router(...)`와 `@Path(...)`는 `@fluojs/http`
controller 및 `GET` route metadata 위의 React facade이므로 request DTO binding, versioning,
guards, interceptors, headers, route validation, matching, dispatch는 계속 HTTP runtime contract를 사용합니다.

## 설치

React와 React DOM을 peer로 함께 설치합니다. 두 peer의 지원 범위와 실행 환경은 아래 [런타임 및 피어 계약](#런타임-및-피어-계약)을 따르세요.

```bash
npm install @fluojs/react react react-dom
```

## 런타임 및 피어 계약

루트 `@fluojs/react` import는 런타임 중립입니다. import 시점에 Node.js built-in, Vite,
`react-dom/server`, React Server Components 패키지, Server Functions 코드를 eager load하면 안 됩니다.

`react`와 `react-dom`은 애플리케이션이 React 런타임 버전을 소유하도록 peer dependencies로 선언합니다.
패키지 루트는 SSR helper를 노출하지만 React server entry를 렌더링할 때만 `react-dom/server`를 lazy
resolve합니다.
Opt-in `ReactNavigationExperience` 조립의 page-owned title, meta, link를 SSR과 soft navigation
중 `<head>`로 옮기려면 **React 19와 React DOM 19**가 필요합니다. 더 넓은 React 18 peer 범위는
다른 패키지 API를 위해 유지되며, 이 조립의 head reconciliation을 보장하지 않습니다.

<a id="zero-to-first-page-workflow"></a>

## 빠른 시작

이 명령은 저장소 example이 아니라 registry dependency를 설치하는 generated app을 만듭니다. Node.js `^24.11.0 || ^26.0.0`, pnpm과 설치된 [`@fluojs/cli`](../cli/README.ko.md#설치)가 필요합니다. 생성된 디렉터리에서 실행하세요.

첫 page를 편집하기 전에 모든 stable seam을 직접 조립하지 않고 streamed SSR, hydration, Vite asset을
사용하려면 공식 generated composition으로 시작하세요.

```bash
fluo new my-react-app --starter react-vite-ssr
cd my-react-app
pnpm dev
```

생성된 `dev` script와 직접 실행한 `fluo dev`는 CLI가 소유하는 동일한 Node 개발
lifecycle을 사용합니다. 설치 후 Vite가 SSR entry를 변환하고 Fastify에서 refresh
가능한 client module, CSS와 동일 origin WebSocket을 제공하므로 production `dist`나
수동 build가 필요하지 않습니다. 호환 가능한 React component 수정은 보존 가능한
state를 유지하며 CSS는 제자리에서 갱신됩니다. 직접 SSR 요청은 HTTP validation 후
최신 page를 로드합니다. Server-only/config 수정은 계속 child를 재시작합니다.
호환되지 않는 component boundary는 remount/reload할 수 있습니다.
[React dev HMR 이전](../../docs/getting-started/migrate-react-dev-hmr.ko.md)을 참고하세요.
Production `build`/`start`는 개발 코드 주입 없이 생성된 Vite manifest를 사용합니다.

`/products/sku-42?preview=true`를 열고 `/search?q=catalog` 링크로 이동한 뒤
`src/page.tsx` 또는 `src/page-search.tsx`를 편집합니다. 명시적인 `@Router(...)` /
`@Path(...)` handler는 `src/app.ts`에 남아
`ReactNavigationPage.create(page, { module, props })`를 반환하므로 matching,
DTO binding/validation, middleware, guard, interceptor, request scope,
not-found behavior는 계속 `@fluojs/http`가 소유합니다.

Generated wiring은 첫 편집에 부수적인 작업을 다음 application file로 이동합니다.

- `src/entry-server.tsx`는 교체 가능한 `ReactPageRenderer`를 소유하고, application이 로드한 manifest를
  `@fluojs/react/vite`로 parse하며, `createReactServerEntry(...)`로 `ReactServerEntry`를 반환합니다.
- `src/react-app.tsx`는 server rendering과 hydration에 하나의 document,
  `ReactClientRouterProvider`, route snapshot, 유지되는 shell 및 destination page slot을 제공합니다.
- `src/entry-client.tsx`는 Vite build importer에서 검증된 초기 page를 로드하고 같은 tree를
  hydrate합니다. 일반 page 추가에는 page component와 HTTP handler/DTO만 필요합니다.
  `src/main.ts`와 `src/load-manifest.ts`는
  filesystem loading 및 actionable build-output failure를 Node.js application boundary에 유지합니다.

Advanced application은 generated renderer를 교체하거나 `createReactServerEntry(...)`에 명시적인
hydration option을 전달할 수 있으며 아래 stable API도 그대로 사용할 수 있습니다. Runtime-neutral root
export는 Node.js, Vite, browser code를 import하지 않고, starter는 별도 route matcher를 추가하지 않습니다.

Delivery 증거에서는 emitted shell/shared module과 destination-only module을 구분하고,
store completion만이 아니라 hydration과 실제 destination render를 관찰합니다.
[Client delivery diagnostic](../../docs/guides/react-performance-benchmarks.ko.md#client-delivery-diagnostics)은
build membership, request byte/cache 동작, cold/warm public/private trace를 기록합니다.
이 correctness 관측은 frozen representative performance gate를 대체하지 않습니다.

## 핵심 API

`Router` · `Path` · `ReactNavigationPage.create` · `createReactServerEntry` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

라우팅은 HTTP가 담당합니다. 스타터의 세션과 프로세스 내부 데이터는 데모용입니다. RSC와 Server Functions는 안정 루트 API가 아닌 실험 기능입니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="reactmodule-registration"></a>[ReactModule 등록](./docs/guides/module-registration.ko.md)
- <a id="application-page-renderer"></a>[페이지 렌더러 구성](./docs/guides/page-rendering.ko.md)
- <a id="http-error-documents"></a>[HTTP 오류 문서 렌더링](./docs/guides/error-documents.ko.md)
- <a id="path-only-page-type-generation"></a>[경로 기반 페이지 타입 생성](./docs/guides/page-type-generation.ko.md)
- <a id="consumer-testing-loop"></a>[애플리케이션 테스트](./docs/guides/testing.ko.md)
- <a id="web-streams-ssr"></a>[Web Streams 기반 서버 렌더링](./docs/guides/streaming.ko.md)
- <a id="hydration-asset-contract"></a>[하이드레이션 에셋 계약](./docs/guides/hydration.ko.md)
- <a id="vite-asset-manifest-integration"></a>[Vite 에셋 매니페스트 연동](./docs/guides/vite-integration.ko.md)
- <a id="client-navigation-runtime"></a>[클라이언트 탐색 구성](./docs/guides/client-navigation.ko.md)
- <a id="session-composition"></a>[세션 연동](./docs/guides/sessions.ko.md)
- <a id="native-form-mutations"></a>[기본 폼으로 데이터 변경](./docs/guides/form-mutations.ko.md)
- <a id="render-policy-decorators"></a>[렌더링 정책 데코레이터](./docs/reference/render-policies.ko.md)
- <a id="router-및-path-decorators"></a>[Router 및 Path Decorators](./docs/reference/decorators.ko.md)
- <a id="현재-제한-사항"></a>[현재 제한 사항](./docs/reference/limitations.ko.md)
- <a id="public-api"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="예제-소스"></a>[예제 소스](./docs/reference/examples.ko.md)
- <a id="stable-ssr-mental-model"></a><a id="react-사용자-개념-번역"></a><a id="phase-boundaries"></a>[Stable SSR Mental Model · React 사용자 개념 번역](./docs/concepts/rendering.ko.md)
- <a id="ssr-diagnostic-phases"></a>[서버 렌더링 단계별 진단](./docs/concepts/diagnostics.ko.md)
- <a id="bootstrap-resolved-page-catalog"></a>[부트스트랩 시점의 페이지 카탈로그](./docs/concepts/page-catalog.ko.md)
- <a id="negotiated-navigation-payload"></a><a id="navigation-permission"></a>[탐색 요청의 응답 형식과 권한](./docs/concepts/navigation-protocol.ko.md)
- <a id="experimental-rsc-prototype"></a><a id="rsc-graduation-policy"></a>[RSC 프로토타입과 안정화 기준](./docs/experimental/rsc.ko.md)
- <a id="experimental-server-functions"></a>[실험적 서버 함수](./docs/experimental/server-functions.ko.md)
- [Vite 에셋 매니페스트 형식](./docs/vite-asset-manifest.ko.md)

[React RSC Graduation Policy](../../docs/contracts/react-rsc-graduation.ko.md)

[React Navigation Payload Contract](../../docs/contracts/react-navigation-payload.ko.md)

## 관련 패키지

- `@fluojs/core`: 스캐폴드가 사용하는 standard `@Module` decorator를 제공합니다.
- `@fluojs/http`: `@Router(...)`와 `@Path(...)`가 재사용하는 controller, route, DTO, guard,
  interceptor, header, version metadata pipeline을 제공합니다.
- `@fluojs/runtime`: React root import boundary를 넓히지 않고 기존 application bootstrap contract와 함께
  optional HTTP error representation을 등록합니다.
- `@fluojs/vite`: Vite TC39 decorator transform boundary를 소유합니다. React hydration manifest를 파싱하지
  않으므로 React server/client asset mapping에는 `@fluojs/react/vite`를 사용하세요.
- Application-selected Flight renderer: RSC payload를 encode하고 renderer-specific build manifest를
  소비합니다. Experimental subpath는 renderer package를 import하지 않고 compatibility, manifest, HTTP
  response seam만 모델링합니다.

## 예제

- [소스 파일과 테스트](./docs/reference/examples.ko.md)
