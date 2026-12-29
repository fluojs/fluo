# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="public-api"></a>

- `Router` — HTTP controller metadata와 React router marker metadata를 함께 기록하는 class decorator입니다.
- `Path` — HTTP `GET` route metadata와 React render metadata를 함께 기록하는 method decorator입니다.
- `getReactRouterMetadata` — router class에서 React router marker metadata를 읽습니다.
- `getReactPathMetadata` — router method에서 React render metadata를 읽습니다.
- `createReactPageCatalog` — matching이나 dispatch에 관여하지 않고 authoritative compiled HTTP
  descriptor에서 freeze된 read-only React page catalog를 만듭니다.
- `ReactPageCatalogEntry` — effective HTTP method/path/version/params와 originating router/handler를
  담는 type-only bootstrap-resolved page descriptor입니다.
- `@fluojs/react/typegen` subpath — package root를 넓히거나 runtime route table을 추가하지 않고
  deterministic path/query declaration, versioned artifact check, absolute href builder, route-bound `Link` prop,
  typed `push`/`replace` method를 제공하는 `generateReactPageTypes(...)`,
  `inspectReactPageTypeArtifact(...)`, `REACT_PAGE_TYPEGEN_ARTIFACT_VERSION`,
  `ReactPageTypeArtifactInspection`, `ReactPageTypegenError`, `REACT_PAGE_TYPEGEN_ERROR_CODES`,
  `ReactPageTypegenErrorCode`를 제공합니다. Compiler projection은 같은 lifecycle에서
  limited JSON module props와 saved-data contract도 생성합니다.
- `ReactModule` — `forRoot(...)`가 기존 fluo module/controller metadata path를 통해 React router를
  등록하는 런타임 중립 module facade입니다.
- `ReactNavigationPage.create(...)` — 일반 streamed HTML을 유지하면서 matched page를
  HTTP-negotiated JSON에 opt-in합니다. `ReactNavigationDestination`, `ReactNavigationPageResult`,
  `ReactNavigationPayload`는 type-only contract입니다.
- `REACT_PAGE_RENDERER` — `ReactModule.forRoot({ renderPage })`가 등록하는 application page renderer의
  dependency-injection token입니다.
- `ReactPageRenderer` — `ReactElement`와 활성 `ReactRenderContext`를 기존 `ReactServerEntry`로 compose하는
  과정에 resolved `ReactRenderPolicies`도 전달받는 type-only application callback입니다.
- `PageLayout`, `SuspenseFallback`, `PageMetadata` — renderer-only component reference 또는 synchronous
  metadata factory 하나를 기록하는 class-or-method decorator입니다.
- `resolveReactPageMetadata` — response mutation authority를 노출하지 않고 active request의 ordered metadata
  factory를 compose합니다.
- `createReactPageMetadataElements` — resolved metadata snapshot에서 ordinary escaped React title, meta, link
  element를 생성합니다.
- `getReactRenderPolicies` — inherited class/method policy를 outer-to-inner order로 resolve합니다.
- `REACT_RENDER_POLICY_DIAGNOSTIC_CODES` 및 `ReactRenderPolicyConfigurationError` — duplicate,
  invalid-target, invalid-reference, missing-renderer policy declaration을 위한 stable bootstrap diagnostic입니다.
- `ReactPageLayout`, `ReactPageLayoutProps`, `ReactSuspenseFallback`,
  `ReactSuspenseFallbackProps`, `ReactRenderPolicies`, `ReactRenderPolicyDiagnosticCode` — type-only
  render-policy composition contract입니다.
- `ReactPageMetadata`, `ReactPageMetadataFactory`, `ReactPageMetadataContext`, `ReactPageMeta`,
  `ReactPageLink` — type-only bounded page metadata contract입니다.
- `REACT_SSR_DIAGNOSTIC_PHASES` 및 `REACT_SSR_DIAGNOSTIC_CODES` — stable machine-readable SSR
  lifecycle phase 및 diagnostic code constant입니다.
- `ReactSsrDiagnosticError` — stable `code`와 `phase` metadata를 가진 typed pre-commit
  configuration/render failure입니다. `isReactSsrDiagnosticError(...)`는 호환되는 중복 사본의 해당 field와 versioned React owner contract를 검증합니다. SSR diagnostic marker는 original error identity, code, phase를 보존한 채 호환되는 same-realm 사본을 통과하며 request-local이고 한 번만 consume됩니다.
- `ReactSsrDiagnostic`, `ReactSsrDiagnosticCode`, `ReactSsrDiagnosticErrorOptions`,
  `ReactSsrDiagnosticHandler`, `ReactSsrDiagnosticPhase` — application diagnostics tooling을 위한
  type-only contract입니다.
- `createReactErrorRepresentationProvider` — application React error document renderer를 HTTP-owned HTML
  provider seam에 adapt하고 commit 전에 buffer합니다.
- `ReactErrorDocumentRenderer`, `ReactErrorRepresentationProviderOptions` — application callback, optional
  availability constraint, renderer override를 위한 type-only contract입니다.
- `createReactServerEntry` — page handler가 Web Streams SSR을 위해 반환하는 runtime-neutral React server
  entry를 생성합니다.
- `renderReactResponse` — lazy `react-dom/server` loading으로 React server entry 하나를 fluo HTML
  response에 렌더링합니다.
- `ReactAssetMap`, `ReactBootstrapAsset`, `ReactBootstrapScriptDescriptor` — build-produced asset map 및
  React DOM bootstrap script/module entry를 위한 type-only contract입니다.
- `ReactModuleOptions` — `controllers`, `imports`, `providers`, `exports`, module-level `middleware`, optional
  `renderPage` registration을 포함하는 `ReactModule.forRoot(...)` option입니다.
- `ReactServerEntry`, `ReactServerEntryOptions`, `ReactServerEntryHeaders`,
  `ReactRecoverableErrorHandler`, `ReactRecoverableErrorContext`, `ReactRenderContext`,
  `ReactReadableStream`, `ReactReadableStreamRenderer`, `ReactReadableStreamRenderOptions`,
  `RenderReactResponseOptions` — streamed React SSR 및 hydration asset을 위한 type-only contract입니다.
- `ReactScaffoldPhase` — `0.1.0` scaffold surface를 위한 type-only planning marker입니다.
- `ReactRouterMetadata`, `ReactPathMetadata`, `ReactPathOptions` — diagnostics 및 향후 rendering
  integration을 위한 type-only metadata contract입니다.
- `@fluojs/react/vite` subpath — Vite manifest를 root에서 Vite를 import하지 않고 안정 hydration asset contract로
  파싱하는 `createReactViteAssetManifest(...)`, `ReactViteBuildManifest`, `ReactViteBuildManifestChunk`,
  `ReactViteManifestEntries`, `ReactViteManifestOptions`, `ReactViteManifestDiagnostic`,
  `ReactViteManifestDiagnosticCode`, `ReactViteAssetManifest`, `ReactViteAssetManifestResult`,
  `ReactViteHydrationOptions`, `ReactViteJavaScriptAssets`, `ReactViteBootstrapData`,
  `ReactViteResolvedEntry`를 제공합니다.
- `@fluojs/react/client` subpath — root package를 넓히거나 client route grammar를 추가하지 않고
  progressive HTTP-first browser navigation을 제공하는 `Link`, `ReactClientRouterProvider`,
  `ReactNavigationExperience`,
  `loadReactNavigationDestination(...)`,
  `ReactClientNavigationError`, `ReactClientRouterContextError`, `createReactRouteSnapshot(...)`,
  `useRouter()`, `usePathname()`, `useParams()`, `useSearchParams()`, `useNavigation()`,
  `useRouterState()`를 제공합니다. Type export는 `LinkProps`, `ReactClientNavigationErrorCode`,
  `ReactClientRouterProviderProps`, `ReactNavigationEffect`, `ReactNavigationExperienceProps`,
  `ReactNavigationSnapshot`, `ReactNavigationStatus`,
  `ReactNavigationType`, `ReactReadonlySearchParams`, `ReactRouteSnapshot`,
  `ReactRouteSnapshotInput`, `ReactRouter`, `ReactNavigationModules`,
  `ReactNavigationLoadResult`입니다.
- `@fluojs/react/experimental/rsc` subpath — runtime export는 `REACT_RSC_DIAGNOSTIC_CODES`,
  `REACT_RSC_FLIGHT_CONTENT_TYPE`, `REACT_RSC_SUPPORTED_VERSION`,
  `REACT_SERVER_FUNCTION_ERROR_CODES`, `REACT_SERVER_FUNCTION_REQUEST_HEADER`,
  `ReactServerFunctionClientError`, `ReactServerFunctionConfigurationError`,
  `createReactFlightResponse(...)`, `createReactRscManifest(...)`,
  `createReactServerFunctionClient(...)`, `createReactServerFunctionRegistry(...)`,
  `inspectReactRscEnvironment(...)`입니다. Type export는 `ReactFlightPayload`, `ReactFlightResponse`,
  `ReactFlightResponseHeaders`, `ReactFlightResponseOptions`, `ReactRscBuildCapabilities`,
  `ReactRscClientReference`, `ReactRscClientReferenceManifest`, `ReactRscDiagnostic`,
  `ReactRscDiagnosticCode`, `ReactRscEnvironmentOptions`, `ReactRscManifest`,
  `ReactRscManifestInput`, `ReactRscManifestResult`, `ReactRscRuntimeCapabilities`,
  `ReactRscServerClientModuleMap`, `ReactRscSupportResult`, `ReactServerFunctionClient`,
  `ReactServerFunctionClientOptions`, `ReactServerFunctionErrorCode`, `ReactServerFunctionFetch`,
  `ReactServerFunctionHandler`, `ReactServerFunctionReference`, `ReactServerFunctionRegistry`,
  `ReactServerFunctionRegistryOptions`, `ReactServerFunctionResponse`,
  `ReactServerFunctionValue`이며 root나 stable client subpath에서 re-export하지 않습니다.
