# @fluojs/http

## [Unreleased]

## 4.0.0

### Major Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

### Minor Changes

- [#4068](https://github.com/fluojs/fluo/pull/4068) [`559fd2d`](https://github.com/fluojs/fluo/commit/559fd2df4c7a230a6bbdb4b89a23f1a5f8991f32) Thanks [@ayden94](https://github.com/ayden94)! - Align single-byte ranges with RFC 9110: apply Range only to GET representations
  whose effective ordinary response status is 200, preserve route and handler
  non-200 statuses, and clamp arbitrary-length decimal end offsets and suffix
  lengths to the selected representation without precision loss.

  Migration: HEAD now ignores Range and returns complete representation metadata
  instead of mirroring a partial GET response. A successful six-byte representation
  returns 200 with Content-Length: 6, no Content-Range, and no body or stream-factory
  invocation. Use GET to inspect a selected range. Conditional and bodyless status
  decisions retain precedence. Static assets and explicit byte-range writers use
  the same semantics.

  Update the published listener and fetch portability harnesses to enforce full
  HEAD framing, effective-200-only selection, and oversized-endpoint clamping.

- [#4059](https://github.com/fluojs/fluo/pull/4059) [`31082f9`](https://github.com/fluojs/fluo/commit/31082f9e405d90edfea1646c60536316614bf7d1) Thanks [@ayden94](https://github.com/ayden94)! - Add optional atomic `RateLimitStore.consume(key, { now, windowMs })` and use it in HTTP rate-limit middleware. The built-in memory store now initializes, resets, and increments windows atomically under concurrent requests while preserving fixed deadlines and 429 responses.

  Existing custom stores retain the get/set/increment/evict fallback without source changes. Add backend-atomic consume to enforce concurrent or distributed quotas; the legacy fallback remains non-atomic.

- [#4121](https://github.com/fluojs/fluo/pull/4121) [`021afd7`](https://github.com/fluojs/fluo/commit/021afd76b8c48684c1e14f051412236bd5108357) Thanks [@ayden94](https://github.com/ayden94)! - Bound live keys in the default memory rate-limit store with a new `maxKeys` option on `createRateLimitMiddleware(...)` and `createMemoryRateLimitStore({ maxKeys })`, defaulting to 5,000. While the store is full, requests for new keys receive 429 with `Retry-After` set to the earliest live window deadline; active counters are never evicted to grant fresh budgets.

  This changes the default for existing configurations: more than 5,000 distinct live keys within one window previously each received a budget. Raise `maxKeys`, or pass `Number.POSITIVE_INFINITY` to restore the unbounded behavior. Invalid `maxKeys` values throw a `RangeError`, and `maxKeys` combined with a custom `store` throws a `TypeError`. Custom stores are unaffected.

### Patch Changes

- [#4064](https://github.com/fluojs/fluo/pull/4064) [`1fe212d`](https://github.com/fluojs/fluo/commit/1fe212d4b49e6e2d1ef577d6ee62962e6da5bafb) Thanks [@ayden94](https://github.com/ayden94)! - Emit `Vary: Origin` for array and function CORS policies even when the request origin is rejected or absent, or a function returns a wildcard, including preflight responses. Preserve allow-origin selection and explicit or default wildcard policy behavior.

- [#4061](https://github.com/fluojs/fluo/pull/4061) [`93f2213`](https://github.com/fluojs/fluo/commit/93f22136266b93238c8db6a11160949867ce97ba) Thanks [@ayden94](https://github.com/ayden94)! - Preserve the canonical `/*` middleware pattern during normalization so root wildcard middleware runs on root and non-root paths. Keep request-scoped middleware dependencies active and preserve root wildcard global-prefix exclusions.

- [#4939](https://github.com/fluojs/fluo/pull/4939) [`0a4d31b`](https://github.com/fluojs/fluo/commit/0a4d31b029ee39d20c75aa1318ed3bdb0e8a2c2d) Thanks [@ayden94](https://github.com/ayden94)! - Respect quoted parameters and all nonblank `Accept` field values when negotiating success and error responses. Skip HTML error rendering if the request aborts or the response is committed while `canRender()` is pending.

- [#4933](https://github.com/fluojs/fluo/pull/4933) [`9e1c4e1`](https://github.com/fluojs/fluo/commit/9e1c4e1e2112cb881885aad4d6332837056f0056) Thanks [@ayden94](https://github.com/ayden94)! - Release byte-range stream readers and remove registered listeners when response setup fails, without waiting for source cancellation or replacing the original error.

- [#4760](https://github.com/fluojs/fluo/pull/4760) [`feeb91d`](https://github.com/fluojs/fluo/commit/feeb91d0f4d1b4516feba377efb9e0546068ff72) Thanks [@ayden94](https://github.com/ayden94)! - Dispose the request-scoped container after finish observers settle even when logging a finish observer failure throws. When cleanup succeeds, dispatch still rejects with the original logger error.

- [#4115](https://github.com/fluojs/fluo/pull/4115) [`8817120`](https://github.com/fluojs/fluo/commit/8817120f21180ced38dda95b9fbbfb1133bb2a82) Thanks [@ayden94](https://github.com/ayden94)! - Require an `If-Range` HTTP date to exactly match the selected `Last-Modified` date at one-second precision before applying a byte range. A newer but different date now returns the complete `200` representation instead of `206`, matching RFC 9110 section 13.1.5; exact matches, strong `ETag` validators, and older or malformed dates keep their existing behavior.

- [#4766](https://github.com/fluojs/fluo/pull/4766) [`8ca44e9`](https://github.com/fluojs/fluo/commit/8ca44e9534ff2e9aba274f16568790ca1541c4d2) Thanks [@ayden94](https://github.com/ayden94)! - Managed SSE now awaits an unfinished iterator's cleanup even if closing the response stream throws. Error hooks receive the first failure unchanged, including `undefined`, after cleanup settles. Request-finish observers and request-scoped disposal also wait for cleanup, and committed SSE responses are not replaced.

- [#4063](https://github.com/fluojs/fluo/pull/4063) [`c0e0cb7`](https://github.com/fluojs/fluo/commit/c0e0cb7e67f07752c554a811a1d04e9e0e8f4337) Thanks [@ayden94](https://github.com/ayden94)! - Finalize managed SSE source iterators on write, frame encoding, drain, and source read failures. Await iterator cleanup before request observers finish and request-scoped resources dispose, preserving the original operation error if cleanup also fails.

- [#4062](https://github.com/fluojs/fluo/pull/4062) [`7c3ded4`](https://github.com/fluojs/fluo/commit/7c3ded4f98f96ff702d3cf6466ef2e158045883e) Thanks [@ayden94](https://github.com/ayden94)! - Read only own properties when binding class DTO fields from body, query, path,
  and cookie sources. Inherited values now follow the existing missing-field path:
  required fields return HTTP 400 with MISSING_FIELD, while Optional fields retain
  their constructor-initialized values without invoking converters.

- [#4066](https://github.com/fluojs/fluo/pull/4066) [`d642f02`](https://github.com/fluojs/fluo/commit/d642f0281c34206b9684fe2bd116a9b230c29f0e) Thanks [@ayden94](https://github.com/ayden94)! - Correct the HTTP README navigation protocol to v2 and document the existing safe form rejection, error types and representation provider in English and Korean.

- [#4120](https://github.com/fluojs/fluo/pull/4120) [`c28bf37`](https://github.com/fluojs/fluo/commit/c28bf37a82d62932b30138191e28451d5c2f3b5b) Thanks [@ayden94](https://github.com/ayden94)! - Recheck request cancellation and response commitment after an integration response value finalizer settles. When the request aborts or another path commits the response while the finalizer is pending, the ordinary success path no longer selects a response writer, formats, or sends a late response; uninterrupted finalizers keep their existing writer selection, ordering, HEAD, conditional, and byte-range behavior.

- [#4119](https://github.com/fluojs/fluo/pull/4119) [`24646e5`](https://github.com/fluojs/fluo/commit/24646e5a87e1a85bc0b822e07f619f92800e0d3c) Thanks [@ayden94](https://github.com/ayden94)! - Acquire managed SSE source iterators before committing the SSE response. When `[Symbol.asyncIterator]()` throws, no SSE transport or abort/close listener is left open and the failure follows the standard dispatch error path; a failure while committing the SSE response releases the acquired iterator through `return()`.

- [#4854](https://github.com/fluojs/fluo/pull/4854) [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared release build artifact acquisition script without changing artifact provenance checks, retry behavior, or cleanup.

- [#4862](https://github.com/fluojs/fluo/pull/4862) [`8267465`](https://github.com/fluojs/fluo/commit/8267465b22c0daa6e23398e5afe4898d23a7ec69) Thanks [@ayden94](https://github.com/ayden94)! - Format HTTP request and response implementation sources and document the compiled DTO binding plan without changing HTTP behavior or public APIs.

- [#4853](https://github.com/fluojs/fluo/pull/4853) [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared Babel configuration and workspace build scripts without changing preset order, package build order, or public behavior.

- [#4788](https://github.com/fluojs/fluo/pull/4788) [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd) Thanks [@ayden94](https://github.com/ayden94)! - Reorganize the English and Korean package READMEs around installation, first use, and key limitations. Follow the linked package guides and references for detailed API and lifecycle contracts. No runtime behavior or public exports change.

- [#4498](https://github.com/fluojs/fluo/pull/4498) [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a) Thanks [@ayden94](https://github.com/ayden94)! - Streamline the English and Korean package READMEs by linking existing detailed operational guidance and reference material, while retaining public usage examples, contract summaries, and existing API behavior.

- [#4946](https://github.com/fluojs/fluo/pull/4946) [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd) Thanks [@ayden94](https://github.com/ayden94)! - Build packages with pnpm 12.31.0 and the existing dependency resolutions. This changes the release toolchain, not the package manager required by applications.

- [#4011](https://github.com/fluojs/fluo/pull/4011) [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93) Thanks [@ayden94](https://github.com/ayden94)! - Remove package-wide Node engine installation gates from shared runtime packages
  and existing Bun/Workers integration paths. This also removes transitive
  first-party Node engine gates from native adapters.

  Supported Node versions remain `>=24.0.0 <27`; Node-specific subpaths, crypto,
  drivers, optional peers and native runtime limitations retain their documented
  contracts. Omitting `engines.node` does not add support for unverified runtimes
  or make every exported feature portable.

- [#4808](https://github.com/fluojs/fluo/pull/4808) [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607) Thanks [@ayden94](https://github.com/ayden94)! - Update documentation references after moving standalone examples to fluojs/fluo-examples. Local integration tests now live in integration-apps/. No runtime or API changes.

- [#4065](https://github.com/fluojs/fluo/pull/4065) [`ab19f61`](https://github.com/fluojs/fluo/commit/ab19f610ec89c246a771f1664d1c8a780a696285) Thanks [@ayden94](https://github.com/ayden94)! - Share strict Accept media-range and quality parsing between success and error negotiation. Ignore malformed ranges, invalid qvalues, and duplicate quality parameters individually, returning canonical JSON 406 without invoking the HTML provider when no acceptable offer remains.

- [#4709](https://github.com/fluojs/fluo/pull/4709) [`5148ced`](https://github.com/fluojs/fluo/commit/5148ced427a2037b3fbf1c7faba46f769a9304f7) Thanks [@ayden94](https://github.com/ayden94)! - Preserve adapter-owned request extensions during HTTP dispatch so Cloudflare Workers controllers receive each request's original `request.cloudflare.env` and `request.cloudflare.executionContext` objects. No consumer migration is required.

- Updated dependencies [[`87b37b5`](https://github.com/fluojs/fluo/commit/87b37b5b33c15fea5197ed6c635d0e11cbe03b70), [`c7d8153`](https://github.com/fluojs/fluo/commit/c7d8153fce0974fad55423591374ba41ac58ed36), [`59e9955`](https://github.com/fluojs/fluo/commit/59e995560248a19533e1d0e4d58cf10ed57555e1), [`54dced9`](https://github.com/fluojs/fluo/commit/54dced97e2c87646f0ff1f782dea360ac3393e88), [`81e5c81`](https://github.com/fluojs/fluo/commit/81e5c81e8587cc39f1ce9f009e74e03046d792ca), [`0292be2`](https://github.com/fluojs/fluo/commit/0292be25da54ccf22ac24feebc6b971822b59526), [`1271a87`](https://github.com/fluojs/fluo/commit/1271a87d1599cbd7ff85fe11dd20bb3aaddc1fbe), [`064609c`](https://github.com/fluojs/fluo/commit/064609ce31bf8aa8ed1eb9f1ae0852e67b2871ac), [`2a05748`](https://github.com/fluojs/fluo/commit/2a0574891d6de44b866b8ca337bf01d782bd5fde), [`ac7ce8d`](https://github.com/fluojs/fluo/commit/ac7ce8d09a0631ab993ca326a2680dd80fe30380), [`5b2a293`](https://github.com/fluojs/fluo/commit/5b2a293c49533e4f536c3328e255bf83df3c4c9d), [`432f765`](https://github.com/fluojs/fluo/commit/432f7658e3794aa8ef56ce2836c72f300c6badaf), [`2deb5dd`](https://github.com/fluojs/fluo/commit/2deb5ddea68fcf5ea776253932f54e3740fca635), [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e), [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf), [`358cd84`](https://github.com/fluojs/fluo/commit/358cd84a2735cbbb91ef90b97454499b484b7ae1), [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b), [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd), [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a), [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd), [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93), [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607), [`2afd87f`](https://github.com/fluojs/fluo/commit/2afd87f67501281fac933d1b3264858a807b3494), [`685cdc6`](https://github.com/fluojs/fluo/commit/685cdc6a1e9356e1004268be915405372bcc2e1d), [`e6fd415`](https://github.com/fluojs/fluo/commit/e6fd4152f5dde89735dddc501d548e4086281dd2)]:
  - @fluojs/core@3.0.0
  - @fluojs/di@4.0.0
  - @fluojs/validation@3.0.0
  - @fluojs/auth@0.3.0

## 3.2.0

### Minor Changes

- [#3903](https://github.com/fluojs/fluo/pull/3903) [`63920ab`](https://github.com/fluojs/fluo/commit/63920ab592ec57e39c3155906b0068de26238b5a) Thanks [@ayden94](https://github.com/ayden94)! - Extend the existing React typegen workflow with compiler-derived HTTP query
  bindings, build-mapped page props, and native form field/saved-data contracts.
  Add the type-only `HttpWire<Server, Wire>` converter-input declaration and
  authoritative HTTP version-selection provenance.

  Generated artifact version 2 includes source/type-only/configuration freshness
  and limited JSON decoders. Regenerate older artifacts before enabling typegen
  checks in application typecheck and build scripts. Strict generated consumers
  must use the registered browser module/props pairs and the existing
  `useForm({ action, contract })` path rather than copied DTO interfaces or casts.

- [#3901](https://github.com/fluojs/fluo/pull/3901) [`adedc3a`](https://github.com/fluojs/fluo/commit/adedc3a1f4dcdfde8c9325d063ce36cfbb5f5d7e) Thanks [@ayden94](https://github.com/ayden94)! - Add one progressive native HTTP form path through `useForm` and the existing
  React provider, with `ReactModule.formResult` for confirmed persistence.
  Preserve native POST/303/GET, HTTP-owned DTO/auth/CSRF/status/error behavior,
  and v2 navigation build identity.

  Expose typed independent pending/dirty state, bounded safe field/form rejection,
  skipped busy activation, uncertain persistence, and separately typed post-save
  read outcomes with GET-only recovery. There is no automatic POST retry or native
  POST replay. Existing HTML error configuration and explicit refresh semantics
  remain compatible.

  Include production CRUD in the official Vite starter and runnable example.
  Upgrade the affected React/HTTP/CLI releases together; follow
  `docs/getting-started/migrate-react-progressive-forms.md` for native encoding,
  safe error projection, destination policies and recovery UI.

- [#3855](https://github.com/fluojs/fluo/pull/3855) [`985dcd0`](https://github.com/fluojs/fluo/commit/985dcd0e532bc63d59253bafc0a9bf8cf73781f6) Thanks [@ayden94](https://github.com/ayden94)! - Add an opt-in, HTTP-negotiated React navigation payload for matched GET pages. Browser clients can validate the server-confirmed URL and params and render an explicitly Vite-built destination while direct document requests, errors, and existing Link/router navigation remain unchanged.

- [#3867](https://github.com/fluojs/fluo/pull/3867) [`8f7c69d`](https://github.com/fluojs/fluo/commit/8f7c69d3c0c50b8a0cbd6abff51dba4d08e67991) Thanks [@ayden94](https://github.com/ayden94)! - Add opt-in hover and viewport React navigation prefetch with a scoped, bounded, single-use public payload cache, and grant reuse only for explicit identity-independent pages after the HTTP response passes final credential, status, cookie, and cache-header checks. Ordinary navigation remains credentialed and fresh by default.

### Patch Changes

- [#3965](https://github.com/fluojs/fluo/pull/3965) [`ce70426`](https://github.com/fluojs/fluo/commit/ce70426f3bf29430c4eb941f8e94baaf8f78d364) Thanks [@ayden94](https://github.com/ayden94)! - Consolidate dispatcher request-scope completion and separate GraphQL HTTP and WebSocket operation-scope ownership without changing public APIs, execution order, or cleanup and retry behavior.

- [#3931](https://github.com/fluojs/fluo/pull/3931) [`a719508`](https://github.com/fluojs/fluo/commit/a7195088aaaa787db909bcdb63e1fe31bf15bfa3) Thanks [@ayden94](https://github.com/ayden94)! - Separate transport-neutral identity, authentication results, strategies and account-linking policy into `@fluojs/auth`, and HTTP guards, registration, bearer, cookie and refresh integration into `@fluojs/auth-http`.

  Passport.js action binding remains in `@fluojs/passport`. Existing Passport, HTTP Principal and JWT JwtPrincipal imports remain compatible, including class tokens, metadata and versioned error identities. New applications use auth/auth-http as the canonical owners; JWT signing, verification and refresh rotation semantics are unchanged.

- [#3856](https://github.com/fluojs/fluo/pull/3856) [`a34789a`](https://github.com/fluojs/fluo/commit/a34789af807b87f134feb66f756ab1242946bf05) Thanks [@ayden94](https://github.com/ayden94)! - Add a Bun-supported filesystem static asset source for the portable HTTP middleware, with contained snapshot reads and optional precompressed representation selection. Document its HTTP middleware integration and clarify that React Vite asset manifests map URLs while applications serve the bytes.

- [#3902](https://github.com/fluojs/fluo/pull/3902) [`00525a8`](https://github.com/fluojs/fluo/commit/00525a81b37166889cbf9d742d5a7cc0ca2b92ef) Thanks [@ayden94](https://github.com/ayden94)! - Preserve canonical HTTP error statuses for exact GET v2 React navigation requests
  when an HTML error provider is configured. Authentication and not-found errors
  no longer become 406 responses; unsupported media, versions and methods retain
  ordinary error negotiation.

- [#3900](https://github.com/fluojs/fluo/pull/3900) [`942f673`](https://github.com/fluojs/fluo/commit/942f673d34d58a9093d7012253913aec9143ff45) Thanks [@ayden94](https://github.com/ayden94)! - Require v2 React navigation payloads and build identity for production navigation; derive the identity from the complete Vite manifest and asset base. The generated React starter serves hashed same-origin assets and offers explicit recovery across deployments.

  Consumers of the previous v1 negotiation must pass the manifest-derived `navigationBuildId` to `ReactModule.forRoot(...)` and `ReactClientRouterProvider`, update their Accept handling to `v=2`, and deploy retained old-build assets before switching the manifest. Old v1 tabs use document fallback; no automatic reload or cross-origin CDN support is implied.

- [#3863](https://github.com/fluojs/fluo/pull/3863) [`12c47ae`](https://github.com/fluojs/fluo/commit/12c47ae9a3da31bc6a6d336ccfc6f5f61d11674d) Thanks [@ayden94](https://github.com/ayden94)! - Use the existing Link and router methods to render HTTP-approved React destinations without
  reloading, with confirmed history and route hooks, fresh back/forward approval, and full-document
  fallback for unsupported or rejected responses.

  Clarify HTTP ownership of React navigation approval and history traversal in the shipped
  @fluojs/http English and Korean package documentation.

- [#3970](https://github.com/fluojs/fluo/pull/3970) [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8) Thanks [@ayden94](https://github.com/ayden94)! - Clarify README prerequisites and distinguish application fragments from complete examples. Repair first-use examples, align English/Korean guidance and toolchain requirements, and separate deprecated Deno migration paths from new-project recommendations.

- Updated dependencies [[`a719508`](https://github.com/fluojs/fluo/commit/a7195088aaaa787db909bcdb63e1fe31bf15bfa3), [`6320fdd`](https://github.com/fluojs/fluo/commit/6320fdd52f40a9c3d2e5dca3694e84c17a6e1dcf), [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8), [`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035)]:
  - @fluojs/auth@0.2.0
  - @fluojs/core@2.1.3
  - @fluojs/di@3.1.3

## 3.1.3

### Patch Changes

- [#3832](https://github.com/fluojs/fluo/pull/3832) [`862fb52`](https://github.com/fluojs/fluo/commit/862fb52acb2d2a67c4aa6667f93d8a7c4f82718d) Thanks [@ayden94](https://github.com/ayden94)! - Recognize complete, versioned owner capabilities from compatible duplicate package copies without sharing application, request, transaction, cache, catalog, or metrics state.

- [#3828](https://github.com/fluojs/fluo/pull/3828) [`96a0180`](https://github.com/fluojs/fluo/commit/96a0180f00f14296e9961d703de2ede386a8489a) Thanks [@ayden94](https://github.com/ayden94)! - Preserve public error classification and structured fields across compatible same-realm duplicate package copies by using validated, version-aware owner contracts at first-party package boundaries.

- [#3826](https://github.com/fluojs/fluo/pull/3826) [`c8a2906`](https://github.com/fluojs/fluo/commit/c8a29069f758341f6b9103a3419c9a194d79a6fa) Thanks [@ayden94](https://github.com/ayden94)! - Stabilize framework-owned shared symbol identities across compatible same-realm duplicate package copies. Redis and Queue now preserve application- and scope-owned duplicate registration checks across copies before external clients or workers start.

- [#3830](https://github.com/fluojs/fluo/pull/3830) [`10b121f`](https://github.com/fluojs/fluo/commit/10b121fc044fa1e348dfd95af26798c65597a631) Thanks [@ayden94](https://github.com/ayden94)! - Preserve request, Fastify adapter handoff, abort, and request-id behavior, container, dispatch-context, and Registry-owner-bound state across compatible same-realm package copies without globalizing independent applications, containers, registries, or transaction context.

- Updated dependencies [[`96a0180`](https://github.com/fluojs/fluo/commit/96a0180f00f14296e9961d703de2ede386a8489a), [`5ff6861`](https://github.com/fluojs/fluo/commit/5ff686131040d9b02fdc79cfc9da849e98bb4744), [`10b121f`](https://github.com/fluojs/fluo/commit/10b121fc044fa1e348dfd95af26798c65597a631), [`f4b7257`](https://github.com/fluojs/fluo/commit/f4b72574ecf3f57ca22716fe334ce2a0629357f5)]:
  - @fluojs/core@2.1.2
  - @fluojs/di@3.1.2
  - @fluojs/validation@2.1.2

## 3.1.2

### Patch Changes

- [#3813](https://github.com/fluojs/fluo/pull/3813) [`0137d72`](https://github.com/fluojs/fluo/commit/0137d725a565718ab7c7422ca850158187b0e57b) Thanks [@ayden94](https://github.com/ayden94)! - Preserve default security headers while allowing otherwise eligible routes to use
  the lightweight dispatch path without allocating a scope solely for those headers.
  Keep controller instance overrides and thrown values intact on the newly eligible path.

  Avoid speculative Fastify native request/response construction for known-full
  routes, and keep absent request-ID headers and unused cancellation signals lazy
  on native fast requests. General middleware, cancellation, request scopes and
  response semantics remain unchanged.

## 3.1.1

### Patch Changes

- [#3771](https://github.com/fluojs/fluo/pull/3771) [`4617a9c`](https://github.com/fluojs/fluo/commit/4617a9c0097281603d6fb5ce97a60941b2f310d4) Thanks [@ayden94](https://github.com/ayden94)! - Make `FluoFactory.create(AppModule, { adapter })` the sole HTTP application
  creation implementation. Remove `fluoFactory` and `bootstrapApplication` from
  every runtime public entrypoint and emitted JavaScript/declaration surface.
  Factory accepts `logger` and owns common middleware composition, original-error
  preserving startup cleanup, and optional host shutdown registration.

  Migration: import `FluoFactory` instead of `fluoFactory`, replace
  `bootstrapApplication({ rootModule, ...options })` with
  `FluoFactory.create(rootModule, options)`, then call instance `app.listen()` and
  `app.close()`. Security headers now default on for direct Factory and testing
  applications; set `securityHeaders: false` to retain a header-free baseline.
  Readiness/listen/post-listen setup failure enters terminal shutdown; create a
  new application instead of retrying listen on the failed shell. A signal
  unregistration failure is retained for concurrent and later closes without
  skipping runtime teardown.

  Upgrade `@fluojs/cron` together with `@fluojs/runtime`. Cron retains its mandatory
  Runtime dependency, and these coordinated updates leave scheduling behavior unchanged.

  Node CLI HTTP and mixed starters now emit Factory creation, the explicit Node
  console logger, and Node shutdown registration. Add a direct
  `@fluojs/platform-nodejs` dependency when importing its logger or signals from a
  Fastify/Express application. Node signal registration rolls back partially
  installed handlers and attempts every removal after an individual failure.
  The additive optional `HttpApplicationAdapter.getListenTarget()` capability
  supplies startup-log metadata without requiring a socket on Fetch hosts.

  See `docs/getting-started/migrate-http-factory.md` and its Korean companion for
  defaults, ownership, cleanup errors, PublicToken inference, and the distinction
  between `app.dispatch()` admission and low-level container/dispatcher access.
  DI class identities, public constructors, instance operations, context-only
  creation, and microservice creation retain their separate contracts.

  Existing platform bootstrap/run helpers and their host-specific consumers remain
  supported through Factory until their platform migrations. Other listed package
  patches only align README imports and recipes shipped in their tarballs; they
  introduce no independent runtime behavior. Repository Docs, Book, examples, and
  test-only consumer migrations have no separate package-release effect.

- [#3769](https://github.com/fluojs/fluo/pull/3769) [`30e2295`](https://github.com/fluojs/fluo/commit/30e229563ce56fe20b82fd978883d248f57acd66) Thanks [@ayden94](https://github.com/ayden94)! - Consolidate raw Node adapter creation in `NodeHttpApplicationAdapter.create(options)`, including compression and multipart settings. Remove `createNodejsAdapter`, `createNodeHttpAdapter`, `NodejsAdapterOptions`, and `NodejsHttpApplicationAdapter` from public exports and implementations. Preserve the existing adapter class, public positional constructor, DI identity, and instance lifecycle.

  Migration: Import `NodeHttpApplicationAdapter` and `NodeHttpAdapterOptions` from `@fluojs/platform-nodejs`. Replace `createNodejsAdapter(options)` with `NodeHttpApplicationAdapter.create(options)` and `createNodeHttpAdapter(options, compression, multipart)` with `NodeHttpApplicationAdapter.create({ ...options, compression, multipart })`. Replace the Nodejs instance type alias with the concrete class. First-party `/internal` consumers use the same class and options type.

  The raw Node CLI starter now uses `FluoFactory.create(AppModule, { adapter })` followed by `app.listen()`. Existing applications are not rewritten. The integrated Factory applies default security headers; the CLI explicitly supplies its Node console logger and shutdown registration callback. When migrating from a run helper, retain required middleware and logging, and opt into Node signals through that callback. Existing bootstrap/run helper behavior remains supported.

  Align shipped HTTP/runtime README recipes without changing their runtime behavior. Full EN/KO migration guidance: `docs/getting-started/migrate-node-adapter-create.md` and `docs/getting-started/migrate-node-adapter-create.ko.md`.

- [#3776](https://github.com/fluojs/fluo/pull/3776) [`5ad001e`](https://github.com/fluojs/fluo/commit/5ad001ecf0bb091a1447930ede22be2e0a17078a) Thanks [@ayden94](https://github.com/ayden94)! - Unify realtime binding installation and remove duplicate websocket authoring and legacy binding APIs.

- Updated dependencies [[`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`e0b559c`](https://github.com/fluojs/fluo/commit/e0b559c0e481c48917386e23f0a09af0532cbb1b), [`78fed4b`](https://github.com/fluojs/fluo/commit/78fed4bf1fcfd8c6a00c616d87131ec7b92b1a92), [`11b9270`](https://github.com/fluojs/fluo/commit/11b9270a3e42a108b4d9b8617690aeddbe98b400), [`0def58e`](https://github.com/fluojs/fluo/commit/0def58eec9c7cd78a260d80c3e7faa85fd7e7711), [`7b20f50`](https://github.com/fluojs/fluo/commit/7b20f5038f19c4d3910c5fd0bcdfdad0d5fec686)]:
  - @fluojs/core@2.1.1
  - @fluojs/di@3.1.1
  - @fluojs/validation@2.1.1

## 3.1.0

### Minor Changes

- [#3730](https://github.com/fluojs/fluo/pull/3730) [`e65604b`](https://github.com/fluojs/fluo/commit/e65604be0e7c1f13f9193761e2196eda8756bf90) Thanks [@ayden94](https://github.com/ayden94)! - Add opt-in bounded text and custom body parsing without rewriting Content-Type
  or reconstructing Requests. HTTP owns BodyParser and BodyParserContext; runtime
  Web helpers implement byte-limited materialization, and Next plus the existing
  Workers Web option inheritance expose it. Custom parsers may delegate unchanged
  MIME behavior with context.parseDefault(). Existing default JSON/multipart and
  HEAD policies remain unchanged. Text mode does not guarantee authentication
  order: authenticate explicitly before application-owned JSON interpretation.

- [#3732](https://github.com/fluojs/fluo/pull/3732) [`493b3da`](https://github.com/fluojs/fluo/commit/493b3dacafc247a81193ecfb6bf23387f71358d1) Thanks [@ayden94](https://github.com/ayden94)! - Add opt-in DTO and route input policies for unknown body fields and non-object
  bodies while preserving strict defaults, dangerous-key rejection, and original
  request visibility for guards and interceptors.

  Add createSchemaDto and StandardSchemaBinder for explicit body/path/query
  mappings, transport aliases, repeated-query policies, and typed Standard Schema
  output binding. Add parseStandardSchema to preserve transformed/defaulted output
  and await asynchronous validators without changing validation-only ValidateClass.
  Schema failures, including empty issues arrays, remain explicit failures.

  Add a bootstrap binder factory that composes once with the configured default
  binder, preserving global converters for ordinary DTOs. Pure application contexts,
  native parser behavior, and HEAD policies are unchanged.

  Declare the validation development dependency used by the testing package's
  input conformance suite so package-local typechecking resolves its public types.

- [#3727](https://github.com/fluojs/fluo/pull/3727) [`3c715d4`](https://github.com/fluojs/fluo/commit/3c715d467b9c587839c863a98a46b8d7b09318bb) Thanks [@ayden94](https://github.com/ayden94)! - Add opt-in `createNextAdapter({ headRouting: 'explicit-or-get' })` routing for
  Next automatic HEAD and direct HEAD exports. Select explicit HEAD, then ALL,
  then GET before one dispatch, preserve the original HEAD method and response
  metadata, and cancel active response streams before awaiting request cleanup.
  Handler-produced 404 responses never trigger a retry.

  The shared HTTP matcher accepts the corresponding adapter-owned
  `FrameworkRequest.headRouting` field. Existing generic routing and adapters
  without the option retain their defaults; no path wildcard grammar is added.

  Migration: consumers opting in can remove wrappers that rewrite HEAD to GET and
  discard the body. Middleware, guards, and handlers now observe the original
  HEAD instead of that wrapper's GET, so update method-based application branches.

### Patch Changes

- Updated dependencies [[`493b3da`](https://github.com/fluojs/fluo/commit/493b3dacafc247a81193ecfb6bf23387f71358d1), [`b90fba6`](https://github.com/fluojs/fluo/commit/b90fba6836b64160c9c903500a9b5832f7c0427d)]:
  - @fluojs/validation@2.1.0
  - @fluojs/core@2.1.0
  - @fluojs/di@3.1.0

## 3.0.0

### Major Changes

- [#3696](https://github.com/fluojs/fluo/pull/3696) [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3) Thanks [@ayden94](https://github.com/ayden94)! - Prepare the coordinated Node.js 24 release with explicit major intent for every current stable public package and minor intent for @fluojs/react. React remains on 0.x; this is not a 1.0 graduation. Pending feature and fix Changesets contribute their notes to the same next release per package, not a second Vite or CLI release. No package versions or changelogs are generated in this preparation change.

  Node-bound packages and generated Node starters adopt the package-owned support range `>=24.0.0 <27`. Config's env-file, default `.env`, and watch features use that Node-only policy while its in-memory root stays portable. Preserve the eight package-wide engine omissions: config, email, i18n, platform-bun, platform-cloudflare-workers, platform-deno, react, and runtime.

  Migration: Node.js 20 and Node.js 22 support is removed. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before upgrading Fluo packages, then replace @fluojs/runtime/node imports with @fluojs/platform-nodejs and @fluojs/runtime/internal-node with @fluojs/platform-nodejs/internal. There is no compatibility shim. Reinstall dependencies and native addons, refresh the lockfile, and verify application startup and shutdown.

  Existing generated projects are not rewritten by a CLI upgrade. Adopt Vite ^8.2.2, Vitest and @vitest/coverage-v8 ^4.1.11 together, migrate build.rollupOptions to build.rolldownOptions, retain the separate Babel application/testing plugins, and remove the Babel ignore rule for src/\*_/_.test.ts. Node starters use node24 and @types/node ^24.0.0. The @fluojs/vite peer contract remains vite >=6.2.0; @fluojs/testing requires vitest ^4.1.11.

  Follow the [English migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.md) or [Korean migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.ko.md). Exact Node 24.0.0 and latest Node 26.x remain separate verification claims; latest Node 24.x owns release automation and Node 26 is never a publish runtime. Actual release and migration-document publication belong to the maintainer through the canonical Changesets workflow on main. This change does not claim publication; [#3169](https://github.com/fluojs/fluo/issues/3169) remains the release umbrella.

### Minor Changes

- [#3562](https://github.com/fluojs/fluo/pull/3562) [`06c5c62`](https://github.com/fluojs/fluo/commit/06c5c620ae821fb4181ea019cb16d3756d1fa81a) Thanks [@ayden94](https://github.com/ayden94)! - Add `createAccessLogObserver(...)` for safe, structured HTTP access logging with awaited application-owned sinks, trusted client identity, header allowlisting and redaction, monotonic durations, lifecycle outcomes, and native adapter fallback parity.

- [#3319](https://github.com/fluojs/fluo/pull/3319) [`903a56e`](https://github.com/fluojs/fluo/commit/903a56e1c081b5f939331cb1390aa1b7db7be192) Thanks [@ayden94](https://github.com/ayden94)! - Add an optional request-scoped Early Hints capability with deterministic write, error, and disconnect behavior.

  Emit observable HTTP `103` responses from Node.js, Express, and Fastify without mutating or committing the independently configured final response. Keep Fetch-style Web, Bun, Deno, and Cloudflare Workers responses detectably unsupported through capability absence instead of a silent no-op.

- [#3560](https://github.com/fluojs/fluo/pull/3560) [`23ca767`](https://github.com/fluojs/fluo/commit/23ca7678677b9dc492add364873b210e8d0a6317) Thanks [@ayden94](https://github.com/ayden94)! - Add portable RFC single-byte-range responses with conditional `If-Range` integration, identity-byte partial delivery, and cross-adapter conformance coverage.

- [#3402](https://github.com/fluojs/fluo/pull/3402) [`6c927c1`](https://github.com/fluojs/fluo/commit/6c927c16e8e728f91583dc398444dfbab86befa3) Thanks [@ayden94](https://github.com/ayden94)! - Add typed internal HTTP response writer and result-finalizer integration seams, plus a portable HTTP authoring entrypoint that avoids Node async-context bootstrap.

  Keep the `@fluojs/react` root free of eager Node built-ins by consuming the portable HTTP and runtime-internal authoring seams while preserving stable SSR, direct page finalization, and experimental Flight response behavior.

- [#3552](https://github.com/fluojs/fluo/pull/3552) [`3509d7c`](https://github.com/fluojs/fluo/commit/3509d7cc9307635580b377b77ca7151b8603a5d9) Thanks [@ayden94](https://github.com/ayden94)! - Add RFC 9110 conditional request handling with explicit representation existence, validated entity-tag and HTTP-date parsing, middleware/guard-safe evaluation, and Node.js/Express/Fastify listener plus Bun/Deno/Cloudflare fetch-adapter conformance coverage.

- [#3549](https://github.com/fluojs/fluo/pull/3549) [`deca575`](https://github.com/fluojs/fluo/commit/deca575cad1405fa7a45034fa4880ee7d1a808ea) Thanks [@ayden94](https://github.com/ayden94)! - Add `@FromFiles(fieldname?)` for binding portable multipart file arrays into request DTOs.

- [#2898](https://github.com/fluojs/fluo/pull/2898) [`a7cffb1`](https://github.com/fluojs/fluo/commit/a7cffb16d9f1ba4ad8eea4ffc7d751b2913dd51d) Thanks [@ayden94](https://github.com/ayden94)! - Add an HTTP-owned, content-negotiated error representation seam that preserves canonical JSON by default, optionally renders application-owned HTML for classified errors and route misses, and keeps status, headers, `HEAD`, abort, commit, and one-shot fallback behavior in the dispatcher.

  Expose runtime bootstrap wiring, a buffered React error-document provider adapter, and typed network/fetch-style portability assertions for the new representation contract.

  Preserve existing Express response `Vary` values when HTTP error representation negotiation adds `Accept`.

- [#3554](https://github.com/fluojs/fluo/pull/3554) [`af7485d`](https://github.com/fluojs/fluo/commit/af7485d4c02cd262a99a89d7b130897a04c516a7) Thanks [@ayden94](https://github.com/ayden94)! - Expose runtime bootstrap content negotiation, deterministic formatter selection, and canonical successful `Vary: Accept` responses.

- [#3548](https://github.com/fluojs/fluo/pull/3548) [`8354f8c`](https://github.com/fluojs/fluo/commit/8354f8cb3b038ff85948296e18bb97880a291389) Thanks [@ayden94](https://github.com/ayden94)! - Add portable response-header lookup helpers and safe `Content-Disposition` filename formatting
  with escaped ASCII fallback and deterministic UTF-8 `filename*` parameters.

- [#3534](https://github.com/fluojs/fluo/pull/3534) [`2aef2a7`](https://github.com/fluojs/fluo/commit/2aef2a7cabe819e32b6bcc07ebc3ecbad34cc049) Thanks [@ayden94](https://github.com/ayden94)! - Add portable `setCookie` and `clearCookie` response helpers with ordered, non-folded `Set-Cookie` fields and whole-second lifetime semantics across adapters. Add response-cookie portability assertions for Node, Express, Fastify, Web, Bun, Deno, and Workers.

- [#3564](https://github.com/fluojs/fluo/pull/3564) [`af24ce9`](https://github.com/fluojs/fluo/commit/af24ce9c5410ea16550f9dca280d005817674c6a) Thanks [@ayden94](https://github.com/ayden94)! - Add portable static asset middleware backed by explicit application-owned sources. Node applications can use `createNodeFileSystemAssetSource` for root-confined files, representation-specific cache validators, byte ranges, and precompressed variants; Web and edge applications provide their own source.

- [#3704](https://github.com/fluojs/fluo/pull/3704) [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a) Thanks [@ayden94](https://github.com/ayden94)! - Allow omitted or undefined paths for HTTP verb decorators, Sse, Query, Route(method), and React Path, preserving the empty relative path and controller/router prefix. Allow Module(), ApiOperation(), and ApiBody() with the existing empty-object metadata semantics.

  Keep required semantic arguments, metadata merge and stacking behavior, React options absence, route validation, and lifecycle contracts unchanged. These fifteen conveniences add factory caller paths, not bare decorator overloads. React uses minor metadata under the current 0.x policy; Changesets combines this intent with pending releases.

- [#3300](https://github.com/fluojs/fluo/pull/3300) [`78b0a8f`](https://github.com/fluojs/fluo/commit/78b0a8fb59e69a4526f247211f0eb244f4a3abd2) Thanks [@ayden94](https://github.com/ayden94)! - Add an optional, independently versioned fetch-style realtime binding installation extension while preserving the public capability version 1 contract, and expose the shared internal gateway discovery seam for protocol adapters.

  Make Socket.IO attach connection lifecycle buffering before asynchronous gateway resolution, drain accepted gateway work before clearing managed state, share one bounded attempt across runtime shutdown hooks with explicit `retryShutdown()` recovery, clean pre-listen Bun bindings after bootstrap failure, reject unsupported `serverBacked` gateways consistently, dispatch through canonical handler indexes, and align runtime manifests, migration, and bilingual option documentation.

  Existing Socket.IO gateways configured with `@WebSocketGateway({ serverBacked })` must remove that option and use the shared application listener. Consumers that require a dedicated listener must migrate that gateway to `@fluojs/websockets/node` or own a separate Socket.IO server outside this adapter.

- [#3317](https://github.com/fluojs/fluo/pull/3317) [`1817f04`](https://github.com/fluojs/fluo/commit/1817f04a2629f05147faea76cd3615cf1cca28ac) Thanks [@ayden94](https://github.com/ayden94)! - Add portable `getRequestHeader(request, name)` and `appendVaryHeader(response, ...fields)` helpers to
  `@fluojs/http`, then route DTO header binding, request-id extraction, version header reads, CORS,
  and negotiated error responses through the shared contract.

- [#3078](https://github.com/fluojs/fluo/pull/3078) [`7b61b03`](https://github.com/fluojs/fluo/commit/7b61b03239f2f4f7bc9692fbf430731798909317) Thanks [@ayden94](https://github.com/ayden94)! - Add validated uppercase custom HTTP route authoring with `Route(method, path)` and first-class RFC `Query(path)` support while preserving exact-method precedence, versioning, DTO validation, and default response semantics.

  Widen the internal route metadata method declaration so HTTP integrations can carry custom tokens, keep custom methods on Bun fetch fallback, and let Fastify wildcard fallback receive registered custom method names without creating native fluo route handoffs.

  Expose shared network and fetch-style portability assertions for body-bearing `QUERY` and extension-method routes across supported adapters.

  Require Node.js `>=24.0.0 <27` for published Node listener paths and generated Node HTTP starters so RFC `QUERY` reaches framework dispatch. This final coordinated-release policy supersedes the earlier listener-only Node floor. Bun and Deno fetch-style adapter contracts are unchanged. Cloudflare Workers' documented fetch-style contract includes body-bearing `QUERY` and extension-method dispatch through its Worker fetch handler.

  Migration: Node.js 20 and Node.js 22 support is removed; all Node.js versions below 24 and Node.js 27+ are unsupported. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before installing this coordinated release. Regenerated Node HTTP projects use the same Node support range. Custom-method and portability additions remain part of this one upcoming release per package.

- [#3559](https://github.com/fluojs/fluo/pull/3559) [`b245fba`](https://github.com/fluojs/fluo/commit/b245fba06dcb7f9762c2ff15b674a6fac8d39758) Thanks [@ayden94](https://github.com/ayden94)! - Add immutable, trust-aware HTTP connection resolution with explicit hop, CIDR, and predicate proxy policies. Node-backed adapters now snapshot portable transport metadata, and rate-limit consumers can migrate from `trustProxyHeaders` to `trustProxy`.

### Patch Changes

- [#2848](https://github.com/fluojs/fluo/pull/2848) [`c6b0af7`](https://github.com/fluojs/fluo/commit/c6b0af7926e1f94b36ead0ed2678dbd984790ac6) Thanks [@ayden94](https://github.com/ayden94)! - Add the request-local HTTP response-finalization seam used by React page rendering. Allow `@Path(...)` handlers to return one `ReactElement` through the configured application page renderer, and add stable SSR diagnostic codes and phases for HTTP pipeline failures, pre-commit shell failures, request aborts, and post-shell recoverable errors.

- [#2985](https://github.com/fluojs/fluo/pull/2985) [`eb0ee7f`](https://github.com/fluojs/fluo/commit/eb0ee7fc97bb174607fa87f2deeb93ebd46d6340) Thanks [@ayden94](https://github.com/ayden94)! - Cancel managed SSE backpressure waits on request abort or stream close so an unsettled adapter drain cannot delay iterator cleanup or request-scope disposal.

- [#2885](https://github.com/fluojs/fluo/pull/2885) [`8e191c2`](https://github.com/fluojs/fluo/commit/8e191c2c9664bf58b402875b7a40b02b5ade012e) Thanks [@ayden94](https://github.com/ayden94)! - Correct the public TSDoc classification for the fast-path observability symbols.

- [#3316](https://github.com/fluojs/fluo/pull/3316) [`81e4fb5`](https://github.com/fluojs/fluo/commit/81e4fb5743d83e286fc3d3dac6999ce281c2a9a3) Thanks [@ayden94](https://github.com/ayden94)! - Defer request success observers until application and module middleware have fully settled, so middleware failures after `next()` emit only the request error observation.

- [#3567](https://github.com/fluojs/fluo/pull/3567) [`9380550`](https://github.com/fluojs/fluo/commit/9380550c6986dd8af05896899c2b1c5814c7db79) Thanks [@ayden94](https://github.com/ayden94)! - Correct the README Quick Start DTO example so the documented snippet compiles with the Babel decorator configuration Fluo ships. Decorated DTO fields are now initialized instead of using a definite assignment assertion, and both READMEs state that constraint.

- [#3550](https://github.com/fluojs/fluo/pull/3550) [`0d130d5`](https://github.com/fluojs/fluo/commit/0d130d5210ee3b4a02811aedd4f86bcc06818a7d) Thanks [@ayden94](https://github.com/ayden94)! - Freeze HandlerMapping descriptors so route inspection remains synchronized with matching.

- [#3556](https://github.com/fluojs/fluo/pull/3556) [`790bef1`](https://github.com/fluojs/fluo/commit/790bef16538c17e081f7f1f1677b093e61ff695a) Thanks [@ayden94](https://github.com/ayden94)! - Keep manual SSE dispatch active through stream close or abort. Late client aborts no longer
  emit request-success observation, custom Web response factories remain compatible without
  `responseReady`, and Cloudflare Worker ownership now waits for both response-body termination
  and dispatcher completion.

- [#3025](https://github.com/fluojs/fluo/pull/3025) [`1ecaea2`](https://github.com/fluojs/fluo/commit/1ecaea2bfe3f9fa5c229fe5707e2b6c94378136b) Thanks [@ayden94](https://github.com/ayden94)! - Assign deterministic compiler-owned route identities and prevent distinct compiled handlers with matching display names or source from sharing rate-limit buckets.

- [#3053](https://github.com/fluojs/fluo/pull/3053) [`b6343ea`](https://github.com/fluojs/fluo/commit/b6343ea89db7d7131aded2d3b829425046e70a1b) Thanks [@ayden94](https://github.com/ayden94)! - Isolate fast-path eligibility per dispatcher so shared handler mappings cannot select the wrong request pipeline, and freeze the exposed eligibility diagnostics.

- [#2974](https://github.com/fluojs/fluo/pull/2974) [`44125db`](https://github.com/fluojs/fluo/commit/44125db098f68fc751bc5300c5abe7036a403736) Thanks [@ayden94](https://github.com/ayden94)! - Preserve transient controller and dependency identity by resolving fast-path controllers through the active DI container for every dispatch.

- [#3553](https://github.com/fluojs/fluo/pull/3553) [`50a22dd`](https://github.com/fluojs/fluo/commit/50a22dd22774eedfa4847e81d22f6cb592d2a30e) Thanks [@ayden94](https://github.com/ayden94)! - Preserve registered DTO converter resolution failures while retaining direct construction only for explicitly unregistered converter classes. Request-scoped converters now keep their container-owned lifecycle and disposal behavior during HTTP binding.

- [#2826](https://github.com/fluojs/fluo/pull/2826) [`ac6e32c`](https://github.com/fluojs/fluo/commit/ac6e32c0e108e236800c497342d8e5e66b9175a9) Thanks [@ayden94](https://github.com/ayden94)! - Treat either request abort surface as authoritative and preserve request context through promise-returning callbacks without patching global promise continuations.

- [#3545](https://github.com/fluojs/fluo/pull/3545) [`605a0fc`](https://github.com/fluojs/fluo/commit/605a0fcd1194332d51694f7e59323c897fe5c566) Thanks [@ayden94](https://github.com/ayden94)! - Reuse the portable HTTP cookie serializer for Passport authentication cookies while preserving established defaults, attribute ordering, and append behavior. Values such as `token with spaces` now emit as `token%20with%20spaces`, and invalid cookie names or attributes fail the portable serializer's validation instead of producing malformed headers.

- [#3461](https://github.com/fluojs/fluo/pull/3461) [`2dc5ee8`](https://github.com/fluojs/fluo/commit/2dc5ee8771e4b6dfb24a740e44bae0000bee1409) Thanks [@ayden94](https://github.com/ayden94)! - Route HTTP and GraphQL DTO metadata reads through `@fluojs/core/request-pipeline` so first-party request processing remains on the documented integration seam.

- [#3074](https://github.com/fluojs/fluo/pull/3074) [`19a1abe`](https://github.com/fluojs/fluo/commit/19a1abe728bda9dae7c2eb90b4174ca4e2b15cf8) Thanks [@ayden94](https://github.com/ayden94)! - Suppress framework-managed response bodies for `HEAD` requests while preserving selected status and headers across successful, canonical JSON error, negotiated error, and `406` outcomes.

  Extend the shared HTTP adapter portability assertion to cover successful and canonical JSON `HEAD` responses across supported network and fetch-style adapters.

  Preserve Express response metadata by committing framework-suppressed `HEAD` bodies without reserializing them as empty text.

- [#3695](https://github.com/fluojs/fluo/pull/3695) [`cc3ea1c`](https://github.com/fluojs/fluo/commit/cc3ea1cc01292e7d91606cd11c1ae9937b431367) Thanks [@ayden94](https://github.com/ayden94)! - Make the runtime and config package boundaries truthful for edge consumers. `@fluojs/runtime` and `@fluojs/config` no longer publish package-wide Node engine requirements, while config's env-file, default `.env`, and watch features retain the executable `CONFIG_RUNTIME_UNAVAILABLE` guard on unsupported hosts.

  Migration: replace every `@fluojs/runtime/node` import with `@fluojs/platform-nodejs`, and replace every `@fluojs/runtime/internal-node` import with `@fluojs/platform-nodejs/internal`. Moved symbols retain their existing names; no compatibility shim remains on `@fluojs/runtime`. Express and Fastify now consume the Node integration seam from its platform-owned package.

- Updated dependencies [[`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3), [`8b63f78`](https://github.com/fluojs/fluo/commit/8b63f78b87f4cd28c040d4a5bf50bb26501b5b7d), [`71b72d2`](https://github.com/fluojs/fluo/commit/71b72d2138e255740216d3a4a76c9a60e054ccbd), [`d5f38c2`](https://github.com/fluojs/fluo/commit/d5f38c2137a93f2f7bd5d268cadb629efc024c8d), [`6dbb83a`](https://github.com/fluojs/fluo/commit/6dbb83abe63ac413256778d31c803c21440a0e67), [`857ff80`](https://github.com/fluojs/fluo/commit/857ff80a7cd62f475a64853de9be17b8d1fe8604), [`deca575`](https://github.com/fluojs/fluo/commit/deca575cad1405fa7a45034fa4880ee7d1a808ea), [`4f89ac4`](https://github.com/fluojs/fluo/commit/4f89ac4dc77169badb160804d86f78d612989af4), [`01aaf36`](https://github.com/fluojs/fluo/commit/01aaf368394bfab437eea90304b5e84c1ef2d406), [`e161518`](https://github.com/fluojs/fluo/commit/e161518bba08151ba4f801409e6343e22f7c5dab), [`758fa42`](https://github.com/fluojs/fluo/commit/758fa42f64317751123d5a9ff8e03c414fc20fb2), [`1e06150`](https://github.com/fluojs/fluo/commit/1e0615082fd6b9a449a20adeced131eeea856faf), [`2cce586`](https://github.com/fluojs/fluo/commit/2cce58646b5b10e6fb39c4b54c1d74734e7308c5), [`5e59219`](https://github.com/fluojs/fluo/commit/5e59219c5346d9fa3d70719f7204fcf5e9f602f6), [`344d9bc`](https://github.com/fluojs/fluo/commit/344d9bc15c59ac45572eb63aa3d3c06858d19549), [`6e4272a`](https://github.com/fluojs/fluo/commit/6e4272afd17ea18177330a4e9de6d2745fb2d6d9), [`1ba9703`](https://github.com/fluojs/fluo/commit/1ba970357e404638f513a84a45da7358ea7384b4), [`5dec76e`](https://github.com/fluojs/fluo/commit/5dec76e05a229b4ef52d112fd593bc167e650a3c), [`08ea346`](https://github.com/fluojs/fluo/commit/08ea346cdfb087da050f961cdb4d5841dc922e51), [`fbc2d1b`](https://github.com/fluojs/fluo/commit/fbc2d1b76077079e325b30eca93f36d573f5093d), [`152a25e`](https://github.com/fluojs/fluo/commit/152a25e986eaad51634c0ef77cbe2f12b86807c7), [`f8af8e3`](https://github.com/fluojs/fluo/commit/f8af8e36731378121835396025e3b847c66c10bb), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`29f2766`](https://github.com/fluojs/fluo/commit/29f2766eba394f50291b3413b85fd637286165c7), [`7b61b03`](https://github.com/fluojs/fluo/commit/7b61b03239f2f4f7bc9692fbf430731798909317), [`fc36262`](https://github.com/fluojs/fluo/commit/fc362629bac81234dc52fe1c50d3b717bbb9fbd9)]:
  - @fluojs/core@2.0.0
  - @fluojs/di@3.0.0
  - @fluojs/validation@2.0.0

## 2.0.1

### Patch Changes

- [#2760](https://github.com/fluojs/fluo/pull/2760) [`c0ebd48`](https://github.com/fluojs/fluo/commit/c0ebd485d5dcd0922ab93f2e4086428a3e64cf04) Thanks [@ayden94](https://github.com/ayden94)! - Reject managed SSE async iterables when the active adapter does not expose `FrameworkResponse.stream` instead of silently reporting the stream as handled. The dispatcher now surfaces an unsupported-stream failure through the standard dispatch error path before marking the response committed, aligning managed SSE with the documented adapter contract.

## 2.0.0

### Major Changes

- [#2439](https://github.com/fluojs/fluo/pull/2439) [`2854c36`](https://github.com/fluojs/fluo/commit/2854c366d99c191eae3416e375b9db577711aaff) Thanks [@ayden94](https://github.com/ayden94)! - Change the public `ResponseFormatter.format(...)` return contract from Node-specific `Buffer` to runtime-neutral `Uint8Array` bytes, preserving the root HTTP API portability guarantee. Existing Node.js formatters that return `Buffer` still satisfy the interface because `Buffer` implements `Uint8Array`; callers should use `Uint8Array` byte APIs instead of Buffer-specific methods.

### Patch Changes

- [#2638](https://github.com/fluojs/fluo/pull/2638) [`bfc2aeb`](https://github.com/fluojs/fluo/commit/bfc2aebb3a2dd03c2ce0509585bca4b5d78a5588) Thanks [@ayden94](https://github.com/ayden94)! - Await managed SSE iterator cleanup before disposing request-scoped resources, and report cleanup failures without rewriting committed responses.

- [#2381](https://github.com/fluojs/fluo/pull/2381) [`e6d0c70`](https://github.com/fluojs/fluo/commit/e6d0c70868a520dd2a4379789dc5ccbfb1e01351) Thanks [@ayden94](https://github.com/ayden94)! - Harden the Fastify adapter lifecycle so shutdown cancels retrying startup before later binds can occur, refresh native route descriptor handoffs across adapter reuse, let explicit OPTIONS routes run instead of being mistaken for CORS preflight requests, and remove the adapter-local runtime-specific FrameworkRequest file type augmentation.

- [#2507](https://github.com/fluojs/fluo/pull/2507) [`a951bc1`](https://github.com/fluojs/fluo/commit/a951bc195261331810bc8791df1041ab51d14ebb) Thanks [@ayden94](https://github.com/ayden94)! - Add the React Web Streams SSR core so React page handlers can return `ReactServerEntry` values that preserve the existing HTTP pipeline before streamed HTML finalization.

- Updated dependencies [[`c3bc3d6`](https://github.com/fluojs/fluo/commit/c3bc3d6c45fd08d43dbd28eb0d87f780430d9caa), [`2c09f35`](https://github.com/fluojs/fluo/commit/2c09f3541a6ffb33a26e045f531fbecbabd5dfe7), [`d7e3a98`](https://github.com/fluojs/fluo/commit/d7e3a981e9edd6ec098af1827b2081c49c5197e7), [`33fac0d`](https://github.com/fluojs/fluo/commit/33fac0de23de4e2585355c914bda0427c8eed100), [`94f6518`](https://github.com/fluojs/fluo/commit/94f6518bf26b6bb412759c48d043e05e153ce533), [`83e7a7d`](https://github.com/fluojs/fluo/commit/83e7a7ddf75812f88ab65ab280e4f5f94adea3ff), [`337c0e2`](https://github.com/fluojs/fluo/commit/337c0e2eeeabce3c4e6fa1749c6919f62a88d925), [`ea78a19`](https://github.com/fluojs/fluo/commit/ea78a1985114392a1658509bd7132987dd289942), [`ccb11fa`](https://github.com/fluojs/fluo/commit/ccb11fab16cc3f8db4dd000ca609b0bf544b72c6), [`e8dd36e`](https://github.com/fluojs/fluo/commit/e8dd36e53e1be1bc96f69587cc7d3641ffdf3896)]:
  - @fluojs/di@2.0.0
  - @fluojs/validation@1.0.6
  - @fluojs/core@1.1.0

## 1.1.2

### Patch Changes

- [#2244](https://github.com/fluojs/fluo/pull/2244) [`5d8fc23`](https://github.com/fluojs/fluo/commit/5d8fc23b199d4b617c6342f109c24e03970af9b4) Thanks [@ayden94](https://github.com/ayden94)! - Preserve adapter `isAborted()` probes on dispatch request clones and keep lazy Node request context resolution isolated for overlapping promise-returning callbacks.

## 1.1.1

### Patch Changes

- [#2077](https://github.com/fluojs/fluo/pull/2077) [`06f35cb`](https://github.com/fluojs/fluo/commit/06f35cbef3a0343a6745e658c120eb19d15d4480) Thanks [@ayden94](https://github.com/ayden94)! - Guard request-context storage resolution so importing `@fluojs/http` does not crash when host `async_hooks` probes throw, while preserving lazy ALS resolution and synchronous fallback behavior.

## 1.1.0

### Minor Changes

- [#1962](https://github.com/fluojs/fluo/pull/1962) [`494c6f6`](https://github.com/fluojs/fluo/commit/494c6f667e0487c149124b5af28a720f22cd9016) Thanks [@ayden94](https://github.com/ayden94)! - Support managed `AsyncIterable<SseMessage<T> | T>` return values from `@Sse()` handlers, including SSE framing, abort cleanup, backpressure drain handling, and documented stream error behavior without adding an RxJS dependency.

- [#1957](https://github.com/fluojs/fluo/pull/1957) [`3dddc88`](https://github.com/fluojs/fluo/commit/3dddc88748bd3fac07cc059ff79b2995fe9292b0) Thanks [@ayden94](https://github.com/ayden94)! - Add the Phase 1 `@Sse(path)` route decorator that registers a GET route with `text/event-stream` produces metadata while keeping `SseResponse` creation in handlers.

### Patch Changes

- Updated dependencies [[`d675879`](https://github.com/fluojs/fluo/commit/d675879e7401c248baff4576974bc519c2aa6629), [`45b50e6`](https://github.com/fluojs/fluo/commit/45b50e649b5f3a833555523c20b11d3bb0a07f5b), [`0c6f149`](https://github.com/fluojs/fluo/commit/0c6f1497db78d1d6c8175206df0f1cb5d1bc74f8)]:
  - @fluojs/core@1.0.3
  - @fluojs/validation@1.0.4
  - @fluojs/di@1.0.3

## 1.0.0

### Minor Changes

- 28ca2ef: Expose `Dispatcher.describeRoutes?.()` for adapter-side route introspection and let the Bun adapter pre-register semver-safe `Bun.serve({ routes })` entries for compatible static and parameter routes. Same-shape parameter routes, `ALL` handlers, older Bun runtimes, and other unsupported shapes continue to fall back to fetch-only dispatch so fluo path, error, and request-body semantics stay unchanged.

### Patch Changes

- 01d5e65: Improve `@fluojs/http` dispatcher and route-matching hot paths by short-circuiting empty middleware/guard/interceptor/observer chains and pre-indexing static routes for faster request matching.
- 4fdb48c: Support Bun legacy decorator bundle output for HTTP route metadata while preserving the TC39 standard decorator metadata path.
- 72462e3: Reduce `@RequestDto()` binding overhead by reusing compiled HTTP DTO binding plans while preserving request-scoped converter resolution and existing validation/binding error contracts.
- fa0ecca: Reduce module and class DI metadata read-path allocations by returning frozen snapshots that may reuse stable references between metadata writes. Standard metadata bag helpers now document and preserve mixed-era lookup semantics across current/native `Symbol.metadata` and the fallback symbol: own metadata from either era overrides inherited metadata for the same key while preserving inherited keys when the child owns different metadata. Downstream packages receive patch releases because their source now consumes the centralized `@fluojs/core/internal` standard metadata helpers instead of local mixed-era `Symbol.metadata` lookups, preserving the same native/fallback lookup behavior while sharing the core implementation. Migration caveat: consumers of `@fluojs/core/internal` must treat `getModuleMetadata()`, `getOwnClassDiMetadata()`, `getInheritedClassDiMetadata()`, and `getClassDiMetadata()` results, their collection fields, and module provider descriptor wrappers and middleware route-config wrappers (including their `routes` arrays) as immutable. `useValue` payload objects and runtime middleware/guard/interceptor instances remain mutable references and are not frozen by this change.
- 1dda8b5: Ensure first-party standard decorator modules install `Symbol.metadata` before decorated classes evaluate, preventing missing metadata bags in runtimes such as Bun.
- 3f70169: Route semantically safe Express native matches through the shared dispatcher native fast path when eligible while preserving full dispatcher fallback, body materialization, error handling, and documented route fallback semantics. Synthetic dispatch requests also preserve request extension data so testing helpers can continue injecting principals into `RequestContext`.
- a625716: Allow simple `@RequestDto` routes to use the shared dispatcher fast path while preserving binding, validation, request-scope, middleware, guard, and interceptor behavior.
- 45e0f1b: Keep fetch-style platform adapter runtime imports off the HTTP root barrel and remove eager Node built-in imports from HTTP request-id/context helpers so edge bundles can instantiate without Node built-in shims.
- b82b28f: Reduce dispatcher route-param update overhead by using direct assignment for standard writable request objects while preserving descriptor-based fallback behavior for custom request shapes.
- 37ae1c5: Add conservative HTTP fast-path execution and native route handoff optimizations for singleton-safe routes while preserving middleware, guards, pipes, interceptors, error handling, adapter fallback, raw-body, multipart, streaming, abort, and request-scope behavior.
- 16420f9: Improve `@fluojs/platform-fastify` request dispatch by registering Fastify-native per-route handlers when fluo route metadata can be translated safely, while keeping wildcard fallback behavior for unmatched requests.

  Preserve fluo route semantics for params, versioning, middleware/guard/interceptor/observer lifecycle, error handling, SSE, multipart, raw body, and streaming with regression coverage for native route selection.

- 53a2b8e: Avoid duplicate route matching when semantically safe adapter-native routes hand a pre-matched descriptor into the shared `@fluojs/http` dispatcher.

  Keep `@All(...)`, same-shape params, normalization-sensitive paths, `OPTIONS`/CORS ownership, and versioning-sensitive routes on the generic fallback path so adapter portability contracts stay unchanged.

- e1bce3d: Reduce singleton-route dispatcher overhead by caching stable execution plans while preserving lazy request-scope promotion, route-matched middleware behavior, observer callbacks, and request-scoped DI isolation.
- 3baf5df: Improve `@RequestDto` request-pipeline throughput by skipping unnecessary validation work for DTOs without validation rules and by reducing per-request binding overhead on the common no-converter path.
- 7b50db8: Apply opt-in fast-path debug headers to adapter-native route handoffs and document explicit HTTP DTO field binding in the beginner routing guide.
- 69936b1: Add a conservative fast path for successful object and array JSON responses while preserving existing formatter, streaming, redirect, binary, string, header, status, and error semantics.
- 35f60fd: Skip HTTP request-scope container creation for singleton-only routes while preserving isolated request-scoped DI whenever a controller graph, middleware, guard, interceptor, observer, DTO converter, or custom binder may require it.
- Updated dependencies [4fdb48c]
- Updated dependencies [c5aebdf]
- Updated dependencies [33987e4]
- Updated dependencies [fa0ecca]
- Updated dependencies [1d43614]
- Updated dependencies [2159d4f]
- Updated dependencies [f086fa5]
- Updated dependencies [288a0b1]
- Updated dependencies [33d51e1]
- Updated dependencies [b15ac1b]
- Updated dependencies [1dda8b5]
- Updated dependencies [1911e11]
- Updated dependencies [aaab8c4]
- Updated dependencies [65a08db]
- Updated dependencies [35f60fd]
- Updated dependencies [8422e56]
  - @fluojs/core@1.0.0
  - @fluojs/di@1.0.0
  - @fluojs/validation@1.0.0

## 1.0.0-beta.11

### Patch Changes

- [#1764](https://github.com/fluojs/fluo/pull/1764) [`45e0f1b`](https://github.com/fluojs/fluo/commit/45e0f1bf877ba69544d93094d9c54657ea941e74) Thanks [@ayden94](https://github.com/ayden94)! - Keep fetch-style platform adapter runtime imports off the HTTP root barrel and remove eager Node built-in imports from HTTP request-id/context helpers so edge bundles can instantiate without Node built-in shims.

- [#1815](https://github.com/fluojs/fluo/pull/1815) [`7b50db8`](https://github.com/fluojs/fluo/commit/7b50db85e95e2341f82d006f1e665c2bbcebeaa5) Thanks [@ayden94](https://github.com/ayden94)! - Apply opt-in fast-path debug headers to adapter-native route handoffs and document explicit HTTP DTO field binding in the beginner routing guide.

- Updated dependencies [[`33987e4`](https://github.com/fluojs/fluo/commit/33987e4b3168154b06693a5fbf062472e06ab157)]:
  - @fluojs/core@1.0.0-beta.6
  - @fluojs/di@1.0.0-beta.8

## 1.0.0-beta.10

### Patch Changes

- [#1550](https://github.com/fluojs/fluo/pull/1550) [`4fdb48c`](https://github.com/fluojs/fluo/commit/4fdb48ca03c76a4164856cd1f9cb18c743bfbad3) Thanks [@ayden94](https://github.com/ayden94)! - Support Bun legacy decorator bundle output for HTTP route metadata while preserving the TC39 standard decorator metadata path.

- [#1544](https://github.com/fluojs/fluo/pull/1544) [`1dda8b5`](https://github.com/fluojs/fluo/commit/1dda8b5e8c949123125dfc73a4e20ad98b1e7cf5) Thanks [@ayden94](https://github.com/ayden94)! - Ensure first-party standard decorator modules install `Symbol.metadata` before decorated classes evaluate, preventing missing metadata bags in runtimes such as Bun.

- Updated dependencies [[`4fdb48c`](https://github.com/fluojs/fluo/commit/4fdb48ca03c76a4164856cd1f9cb18c743bfbad3), [`1dda8b5`](https://github.com/fluojs/fluo/commit/1dda8b5e8c949123125dfc73a4e20ad98b1e7cf5)]:
  - @fluojs/core@1.0.0-beta.4
  - @fluojs/validation@1.0.0-beta.3

## 1.0.0-beta.9

### Patch Changes

- [#1491](https://github.com/fluojs/fluo/pull/1491) [`b82b28f`](https://github.com/fluojs/fluo/commit/b82b28fbba8cd8bae631384757737db1bae2ff7f) Thanks [@ayden94](https://github.com/ayden94)! - Reduce dispatcher route-param update overhead by using direct assignment for standard writable request objects while preserving descriptor-based fallback behavior for custom request shapes.

## 1.0.0-beta.8

### Patch Changes

- [#1485](https://github.com/fluojs/fluo/pull/1485) [`a625716`](https://github.com/fluojs/fluo/commit/a625716f023ad18b3a6d0c6beb1fe8325612048c) Thanks [@ayden94](https://github.com/ayden94)! - Allow simple `@RequestDto` routes to use the shared dispatcher fast path while preserving binding, validation, request-scope, middleware, guard, and interceptor behavior.

## 1.0.0-beta.7

### Patch Changes

- [#1483](https://github.com/fluojs/fluo/pull/1483) [`3f70169`](https://github.com/fluojs/fluo/commit/3f70169c25e9cc04db6d01e7d4b17572d9174102) Thanks [@ayden94](https://github.com/ayden94)! - Route semantically safe Express native matches through the shared dispatcher native fast path when eligible while preserving full dispatcher fallback, body materialization, error handling, and documented route fallback semantics. Synthetic dispatch requests also preserve request extension data so testing helpers can continue injecting principals into `RequestContext`.

## 1.0.0-beta.6

### Patch Changes

- [#1480](https://github.com/fluojs/fluo/pull/1480) [`37ae1c5`](https://github.com/fluojs/fluo/commit/37ae1c594e0a2330cae10faddb350cd2a039643c) Thanks [@ayden94](https://github.com/ayden94)! - Add conservative HTTP fast-path execution and native route handoff optimizations for singleton-safe routes while preserving middleware, guards, pipes, interceptors, error handling, adapter fallback, raw-body, multipart, streaming, abort, and request-scope behavior.

## 1.0.0-beta.5

### Patch Changes

- [#1478](https://github.com/fluojs/fluo/pull/1478) [`e1bce3d`](https://github.com/fluojs/fluo/commit/e1bce3d758794b5a58704f5ccda7e0bf4aed01f0) Thanks [@ayden94](https://github.com/ayden94)! - Reduce singleton-route dispatcher overhead by caching stable execution plans while preserving lazy request-scope promotion, route-matched middleware behavior, observer callbacks, and request-scoped DI isolation.

- [#1475](https://github.com/fluojs/fluo/pull/1475) [`3baf5df`](https://github.com/fluojs/fluo/commit/3baf5dfc1e09d95f4869cd7d847b545c49609ed7) Thanks [@ayden94](https://github.com/ayden94)! - Improve `@RequestDto` request-pipeline throughput by skipping unnecessary validation work for DTOs without validation rules and by reducing per-request binding overhead on the common no-converter path.

## 1.0.0-beta.4

### Patch Changes

- [#1450](https://github.com/fluojs/fluo/pull/1450) [`72462e3`](https://github.com/fluojs/fluo/commit/72462e34b4e5f41ff46ca8a98dce2f35d0ead5a0) Thanks [@ayden94](https://github.com/ayden94)! - Reduce `@RequestDto()` binding overhead by reusing compiled HTTP DTO binding plans while preserving request-scoped converter resolution and existing validation/binding error contracts.

- [#1454](https://github.com/fluojs/fluo/pull/1454) [`53a2b8e`](https://github.com/fluojs/fluo/commit/53a2b8e5206937f10f0be947179d9ae6390c1a27) Thanks [@ayden94](https://github.com/ayden94)! - Avoid duplicate route matching when semantically safe adapter-native routes hand a pre-matched descriptor into the shared `@fluojs/http` dispatcher.

  Keep `@All(...)`, same-shape params, normalization-sensitive paths, `OPTIONS`/CORS ownership, and versioning-sensitive routes on the generic fallback path so adapter portability contracts stay unchanged.

- [#1459](https://github.com/fluojs/fluo/pull/1459) [`69936b1`](https://github.com/fluojs/fluo/commit/69936b13ff6ff8c12c90f025213d6dce8ebb2946) Thanks [@ayden94](https://github.com/ayden94)! - Add a conservative fast path for successful object and array JSON responses while preserving existing formatter, streaming, redirect, binary, string, header, status, and error semantics.

- [#1458](https://github.com/fluojs/fluo/pull/1458) [`35f60fd`](https://github.com/fluojs/fluo/commit/35f60fd7dff3c1271e839f3a046b6c66fccbb08f) Thanks [@ayden94](https://github.com/ayden94)! - Skip HTTP request-scope container creation for singleton-only routes while preserving isolated request-scoped DI whenever a controller graph, middleware, guard, interceptor, observer, DTO converter, or custom binder may require it.

- Updated dependencies [[`35f60fd`](https://github.com/fluojs/fluo/commit/35f60fd7dff3c1271e839f3a046b6c66fccbb08f)]:
  - @fluojs/di@1.0.0-beta.5

## 1.0.0-beta.3

### Minor Changes

- [#1441](https://github.com/fluojs/fluo/pull/1441) [`28ca2ef`](https://github.com/fluojs/fluo/commit/28ca2efb3d3464cc3573da5143924908146b459d) Thanks [@ayden94](https://github.com/ayden94)! - Expose `Dispatcher.describeRoutes?.()` for adapter-side route introspection and let the Bun adapter pre-register semver-safe `Bun.serve({ routes })` entries for compatible static and parameter routes. Same-shape parameter routes, `ALL` handlers, older Bun runtimes, and other unsupported shapes continue to fall back to fetch-only dispatch so fluo path, error, and request-body semantics stay unchanged.

### Patch Changes

- [#1438](https://github.com/fluojs/fluo/pull/1438) [`01d5e65`](https://github.com/fluojs/fluo/commit/01d5e65f053db99704d9cb30585c75b94dd38367) Thanks [@ayden94](https://github.com/ayden94)! - Improve `@fluojs/http` dispatcher and route-matching hot paths by short-circuiting empty middleware/guard/interceptor/observer chains and pre-indexing static routes for faster request matching.

- [#1439](https://github.com/fluojs/fluo/pull/1439) [`16420f9`](https://github.com/fluojs/fluo/commit/16420f9055ca885a459522625f8ff605f0b109b6) Thanks [@ayden94](https://github.com/ayden94)! - Improve `@fluojs/platform-fastify` request dispatch by registering Fastify-native per-route handlers when fluo route metadata can be translated safely, while keeping wildcard fallback behavior for unmatched requests.

  Preserve fluo route semantics for params, versioning, middleware/guard/interceptor/observer lifecycle, error handling, SSE, multipart, raw body, and streaming with regression coverage for native route selection.

- Updated dependencies [[`1911e11`](https://github.com/fluojs/fluo/commit/1911e110e7dbb5296238ccc0a2e167ed6f34df86)]:
  - @fluojs/di@1.0.0-beta.4

## 1.0.0-beta.2

### Patch Changes

- [#1380](https://github.com/fluojs/fluo/pull/1380) [`fa0ecca`](https://github.com/fluojs/fluo/commit/fa0eccae6d31f2df5b759061c48b3973c141c440) Thanks [@ayden94](https://github.com/ayden94)! - Reduce module and class DI metadata read-path allocations by returning frozen snapshots that may reuse stable references between metadata writes. Standard metadata bag helpers now document and preserve mixed-era lookup semantics across current/native `Symbol.metadata` and the fallback symbol: own metadata from either era overrides inherited metadata for the same key while preserving inherited keys when the child owns different metadata. Downstream packages receive patch releases because their source now consumes the centralized `@fluojs/core/internal` standard metadata helpers instead of local mixed-era `Symbol.metadata` lookups, preserving the same native/fallback lookup behavior while sharing the core implementation. Migration caveat: consumers of `@fluojs/core/internal` must treat `getModuleMetadata()`, `getOwnClassDiMetadata()`, `getInheritedClassDiMetadata()`, and `getClassDiMetadata()` results, their collection fields, and module provider descriptor wrappers and middleware route-config wrappers (including their `routes` arrays) as immutable. `useValue` payload objects and runtime middleware/guard/interceptor instances remain mutable references and are not frozen by this change.

- Updated dependencies [[`fa0ecca`](https://github.com/fluojs/fluo/commit/fa0eccae6d31f2df5b759061c48b3973c141c440), [`33d51e1`](https://github.com/fluojs/fluo/commit/33d51e163b2fc6d2cf43b820a91d0b95ee552e75)]:
  - @fluojs/core@1.0.0-beta.2
  - @fluojs/di@1.0.0-beta.3
