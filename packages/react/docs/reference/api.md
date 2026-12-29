# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

- `Router` — class decorator that writes HTTP controller metadata plus React router marker metadata.
- `Path` — method decorator that writes HTTP `GET` route metadata plus React render metadata.
- `getReactRouterMetadata` — reads React router marker metadata from a router class.
- `getReactPathMetadata` — reads React render metadata from a router method.
- `createReactPageCatalog` — creates a frozen, read-only React page catalog from authoritative
  compiled HTTP descriptors without participating in matching or dispatch.
- `ReactPageCatalogEntry` — type-only bootstrap-resolved page descriptor with effective HTTP
  method/path/version/params plus the originating router and handler.
- `@fluojs/react/typegen` subpath — `generateReactPageTypes(...)`,
  `inspectReactPageTypeArtifact(...)`, `REACT_PAGE_TYPEGEN_ARTIFACT_VERSION`,
  `ReactPageTypeArtifactInspection`, `ReactPageTypegenError`, `REACT_PAGE_TYPEGEN_ERROR_CODES`, and
  `ReactPageTypegenErrorCode` for deterministic path/query declarations, versioned artifact checks,
  absolute href builders, route-bound `Link` props, and typed `push`/`replace` methods without
  widening the package root or adding a runtime route table. Compiler projection also emits
  limited JSON module props and saved-data contracts through this same lifecycle.
- `ReactModule` — runtime-neutral module facade whose `forRoot(...)` registers React routers through
  the existing fluo module/controller metadata path.
- `ReactNavigationPage.create(...)` — opts a matched page into HTTP-negotiated JSON while keeping
  the ordinary streamed HTML path; `ReactNavigationDestination`, `ReactNavigationPageResult`,
  and `ReactNavigationPayload` are type-only contracts.
- `REACT_PAGE_RENDERER` — dependency-injection token for the application page renderer registered by
  `ReactModule.forRoot({ renderPage })`.
- `ReactPageRenderer` — type-only application callback that composes a `ReactElement` and active
  `ReactRenderContext` plus resolved `ReactRenderPolicies` into an existing `ReactServerEntry`.
- `PageLayout`, `SuspenseFallback`, and `PageMetadata` — class-or-method decorators that record
  renderer-only component references or one synchronous metadata factory.
- `resolveReactPageMetadata` — composes ordered metadata factories for the active request without
  exposing response mutation authority.
- `createReactPageMetadataElements` — creates ordinary escaped React title, meta, and link elements
  from one resolved metadata snapshot.
- `getReactRenderPolicies` — resolves inherited class/method policies in outer-to-inner order.
- `REACT_RENDER_POLICY_DIAGNOSTIC_CODES` and `ReactRenderPolicyConfigurationError` — stable
  bootstrap diagnostics for duplicate, invalid-target, invalid-reference, and missing-renderer policy
  declarations.
- `ReactPageLayout`, `ReactPageLayoutProps`, `ReactSuspenseFallback`,
  `ReactSuspenseFallbackProps`, `ReactRenderPolicies`, and `ReactRenderPolicyDiagnosticCode` —
  type-only render-policy composition contracts.
- `ReactPageMetadata`, `ReactPageMetadataFactory`, `ReactPageMetadataContext`, `ReactPageMeta`, and
  `ReactPageLink` — type-only bounded page metadata contracts.
- `REACT_SSR_DIAGNOSTIC_PHASES` and `REACT_SSR_DIAGNOSTIC_CODES` — stable machine-readable SSR
  lifecycle phase and diagnostic code constants.
- `ReactSsrDiagnosticError` — typed pre-commit configuration/render failure with stable `code` and
  `phase` metadata. `isReactSsrDiagnosticError(...)` validates those fields and the versioned React owner contract across compatible duplicate copies. SSR diagnostic markers cross compatible same-realm copies with original error identity, code, and phase intact; they are request-local and consumed once.
- `ReactSsrDiagnostic`, `ReactSsrDiagnosticCode`, `ReactSsrDiagnosticErrorOptions`,
  `ReactSsrDiagnosticHandler`, and `ReactSsrDiagnosticPhase` — type-only contracts for application
  diagnostics tooling.
- `createReactErrorRepresentationProvider` — adapts an application React error document renderer to
  the HTTP-owned HTML provider seam while buffering before commit.
- `ReactErrorDocumentRenderer` and `ReactErrorRepresentationProviderOptions` — type-only contracts
  for the application callback, optional availability constraint, and renderer override.
- `createReactServerEntry` — creates a runtime-neutral React server entry returned by page handlers
  for Web Streams SSR.
- `renderReactResponse` — renders one React server entry to a fluo HTML response with lazy
  `react-dom/server` loading.
- `ReactAssetMap`, `ReactBootstrapAsset`, and `ReactBootstrapScriptDescriptor` — type-only contracts
  for build-produced asset maps and React DOM bootstrap script/module entries.
- `ReactModuleOptions` — options accepted by `ReactModule.forRoot(...)`, including `controllers`,
  `imports`, `providers`, `exports`, module-level `middleware`, and optional `renderPage` registration.
- `ReactServerEntry`, `ReactServerEntryOptions`, `ReactServerEntryHeaders`,
  `ReactRecoverableErrorHandler`, `ReactRecoverableErrorContext`, `ReactRenderContext`,
  `ReactReadableStream`, `ReactReadableStreamRenderer`, `ReactReadableStreamRenderOptions`, and
  `RenderReactResponseOptions` — type-only contracts for streamed React SSR and hydration assets.
- `ReactScaffoldPhase` — type-only planning marker for the `0.1.0` scaffold surface.
- `ReactRouterMetadata`, `ReactPathMetadata`, `ReactPathOptions` — type-only metadata contracts for
  diagnostics and future rendering integration.
- `@fluojs/react/vite` subpath — `createReactViteAssetManifest(...)` plus
  `ReactViteBuildManifest`, `ReactViteBuildManifestChunk`, `ReactViteManifestEntries`,
  `ReactViteManifestOptions`, `ReactViteManifestDiagnostic`, `ReactViteManifestDiagnosticCode`,
  `ReactViteAssetManifest`, `ReactViteAssetManifestResult`, `ReactViteHydrationOptions`,
  `ReactViteJavaScriptAssets`, `ReactViteBootstrapData`, and `ReactViteResolvedEntry` for parsing Vite
  manifests into the stable hydration asset contract without importing Vite from the root.
- `@fluojs/react/client` subpath — `Link`, `ReactClientRouterProvider`, `ReactNavigationExperience`,
  `loadReactNavigationDestination(...)`, and
  `ReactClientNavigationError`, `ReactClientRouterContextError`, `createReactRouteSnapshot(...)`,
  `useRouter()`, `usePathname()`, `useParams()`, `useSearchParams()`, `useNavigation()`, and
  `useRouterState()` for progressive HTTP-first browser navigation without widening the root package
  or adding a client route grammar. Type exports are `LinkProps`, `ReactClientNavigationErrorCode`,
  `ReactClientRouterProviderProps`, `ReactNavigationEffect`, `ReactNavigationExperienceProps`,
  `ReactNavigationSnapshot`, `ReactNavigationStatus`,
  `ReactNavigationType`, `ReactReadonlySearchParams`, `ReactRouteSnapshot`,
  `ReactRouteSnapshotInput`, `ReactRouter`, `ReactNavigationModules`, and
  `ReactNavigationLoadResult`.
- `@fluojs/react/experimental/rsc` subpath — runtime exports are `REACT_RSC_DIAGNOSTIC_CODES`,
  `REACT_RSC_FLIGHT_CONTENT_TYPE`, `REACT_RSC_SUPPORTED_VERSION`,
  `REACT_SERVER_FUNCTION_ERROR_CODES`, `REACT_SERVER_FUNCTION_REQUEST_HEADER`,
  `ReactServerFunctionClientError`, `ReactServerFunctionConfigurationError`,
  `createReactFlightResponse(...)`, `createReactRscManifest(...)`,
  `createReactServerFunctionClient(...)`, `createReactServerFunctionRegistry(...)`, and
  `inspectReactRscEnvironment(...)`. Type exports are `ReactFlightPayload`, `ReactFlightResponse`,
  `ReactFlightResponseHeaders`, `ReactFlightResponseOptions`, `ReactRscBuildCapabilities`,
  `ReactRscClientReference`, `ReactRscClientReferenceManifest`, `ReactRscDiagnostic`,
  `ReactRscDiagnosticCode`, `ReactRscEnvironmentOptions`, `ReactRscManifest`,
  `ReactRscManifestInput`, `ReactRscManifestResult`, `ReactRscRuntimeCapabilities`,
  `ReactRscServerClientModuleMap`, `ReactRscSupportResult`, `ReactServerFunctionClient`,
  `ReactServerFunctionClientOptions`, `ReactServerFunctionErrorCode`, `ReactServerFunctionFetch`,
  `ReactServerFunctionHandler`, `ReactServerFunctionReference`, `ReactServerFunctionRegistry`,
  `ReactServerFunctionRegistryOptions`, `ReactServerFunctionResponse`, and
  `ReactServerFunctionValue`. None are re-exported from the root or stable client subpath.
