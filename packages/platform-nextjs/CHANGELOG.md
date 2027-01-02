# @fluojs/platform-nextjs

## [Unreleased]

## 3.0.0

### Major Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

### Patch Changes

- [#4739](https://github.com/fluojs/fluo/pull/4739) [`330de24`](https://github.com/fluojs/fluo/commit/330de24971fc15f186ee7c1d1a498ff9a463dbae) Thanks [@ayden94](https://github.com/ayden94)! - Point package documentation to maintained framework guides, examples and API references. Runtime behavior is unchanged.

- [#4867](https://github.com/fluojs/fluo/pull/4867) [`8c564f9`](https://github.com/fluojs/fluo/commit/8c564f9117bc19f8a602b296cc2f3b429cbd905a) Thanks [@ayden94](https://github.com/ayden94)! - Format the Next.js adapter and decorator loader, the Vite decorator transform, and the Studio viewer sources with no changes to routing, transform order, or rendered viewer text.

- [#4713](https://github.com/fluojs/fluo/pull/4713) [`4153fd8`](https://github.com/fluojs/fluo/commit/4153fd8896767ad2c2469f73023e9dbbf286a6a0) Thanks [@ayden94](https://github.com/ayden94)! - Reject unsupported `headRouting` and `rawBody` values synchronously with
  `InvalidNextAdapterOptionError` in both the adapter constructor and `.create()`.
  Supported settings are unchanged. JavaScript callers passing unsupported values
  should omit the option or use `'explicit-or-get'` for `headRouting` and a
  primitive boolean for `rawBody`.

- [#4626](https://github.com/fluojs/fluo/pull/4626) [`2c57bf4`](https://github.com/fluojs/fluo/commit/2c57bf4502d7cbb13286ea8f9c788c69e9a55408) Thanks [@ayden94](https://github.com/ayden94)! - Cache the pending adapter promise before running an App or Pages Router facade's
  loader so synchronous reentry shares the first initialization. Preserve immediate
  loader startup, cached success and failure, and independent facade caches.

- [#4703](https://github.com/fluojs/fluo/pull/4703) [`9176060`](https://github.com/fluojs/fluo/commit/9176060eb82f3037406ff165ed58faa0d8fc6bf8) Thanks [@ayden94](https://github.com/ayden94)! - Treat Pages Router requests without `Content-Length` or `Transfer-Encoding` as bodyless, while preserving explicitly framed zero-byte bodies for text and custom parsers. Request streaming and post-response draining are unchanged.

- [#4711](https://github.com/fluojs/fluo/pull/4711) [`735c0f1`](https://github.com/fluojs/fluo/commit/735c0f1919458db6fe58e909753eda24ded15057) Thanks [@ayden94](https://github.com/ayden94)! - Cancel the Pages Router response body when transferring it to Next.js fails,
  including during header copying, without masking the original transfer error.

- [#4698](https://github.com/fluojs/fluo/pull/4698) [`c42102f`](https://github.com/fluojs/fluo/commit/c42102fd6edfbb75b8e2c7ab03872f7afe88d6d3) Thanks [@ayden94](https://github.com/ayden94)! - Send Pages Router SSE response headers to the HTTP client before waiting for
  the first event, without requiring an initial event or heartbeat.

- [#4854](https://github.com/fluojs/fluo/pull/4854) [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared release build artifact acquisition script without changing artifact provenance checks, retry behavior, or cleanup.

- [#4853](https://github.com/fluojs/fluo/pull/4853) [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared Babel configuration and workspace build scripts without changing preset order, package build order, or public behavior.

- [#4788](https://github.com/fluojs/fluo/pull/4788) [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd) Thanks [@ayden94](https://github.com/ayden94)! - Reorganize the English and Korean package READMEs around installation, first use, and key limitations. Follow the linked package guides and references for detailed API and lifecycle contracts. No runtime behavior or public exports change.

- [#4946](https://github.com/fluojs/fluo/pull/4946) [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd) Thanks [@ayden94](https://github.com/ayden94)! - Build packages with pnpm 12.31.0 and the existing dependency resolutions. This changes the release toolchain, not the package manager required by applications.

- [#4808](https://github.com/fluojs/fluo/pull/4808) [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607) Thanks [@ayden94](https://github.com/ayden94)! - Update documentation references after moving standalone examples to fluojs/fluo-examples. Local integration tests now live in integration-apps/. No runtime or API changes.

- Updated dependencies [[`54dced9`](https://github.com/fluojs/fluo/commit/54dced97e2c87646f0ff1f782dea360ac3393e88), [`2a05748`](https://github.com/fluojs/fluo/commit/2a0574891d6de44b866b8ca337bf01d782bd5fde), [`1fe212d`](https://github.com/fluojs/fluo/commit/1fe212d4b49e6e2d1ef577d6ee62962e6da5bafb), [`93f2213`](https://github.com/fluojs/fluo/commit/93f22136266b93238c8db6a11160949867ce97ba), [`0a4d31b`](https://github.com/fluojs/fluo/commit/0a4d31b029ee39d20c75aa1318ed3bdb0e8a2c2d), [`559fd2d`](https://github.com/fluojs/fluo/commit/559fd2df4c7a230a6bbdb4b89a23f1a5f8991f32), [`9e1c4e1`](https://github.com/fluojs/fluo/commit/9e1c4e1e2112cb881885aad4d6332837056f0056), [`feeb91d`](https://github.com/fluojs/fluo/commit/feeb91d0f4d1b4516feba377efb9e0546068ff72), [`8817120`](https://github.com/fluojs/fluo/commit/8817120f21180ced38dda95b9fbbfb1133bb2a82), [`8ca44e9`](https://github.com/fluojs/fluo/commit/8ca44e9534ff2e9aba274f16568790ca1541c4d2), [`c0e0cb7`](https://github.com/fluojs/fluo/commit/c0e0cb7e67f07752c554a811a1d04e9e0e8f4337), [`7c3ded4`](https://github.com/fluojs/fluo/commit/7c3ded4f98f96ff702d3cf6466ef2e158045883e), [`31082f9`](https://github.com/fluojs/fluo/commit/31082f9e405d90edfea1646c60536316614bf7d1), [`021afd7`](https://github.com/fluojs/fluo/commit/021afd76b8c48684c1e14f051412236bd5108357), [`d642f02`](https://github.com/fluojs/fluo/commit/d642f0281c34206b9684fe2bd116a9b230c29f0e), [`c28bf37`](https://github.com/fluojs/fluo/commit/c28bf37a82d62932b30138191e28451d5c2f3b5b), [`24646e5`](https://github.com/fluojs/fluo/commit/24646e5a87e1a85bc0b822e07f619f92800e0d3c), [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e), [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf), [`8267465`](https://github.com/fluojs/fluo/commit/8267465b22c0daa6e23398e5afe4898d23a7ec69), [`ce71410`](https://github.com/fluojs/fluo/commit/ce71410291c388301c83c03dca4bee6347b0a5e7), [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b), [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd), [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a), [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd), [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93), [`b1a5604`](https://github.com/fluojs/fluo/commit/b1a5604c7b7430d239342c15446c9da26df48ab4), [`73d14ba`](https://github.com/fluojs/fluo/commit/73d14ba7f2b1e32976a2578d2904861c939a277d), [`b9c267d`](https://github.com/fluojs/fluo/commit/b9c267d1bf609f5f6d720ac9888f45d93c274ab8), [`a300bde`](https://github.com/fluojs/fluo/commit/a300bde7122ba41c39c25e101bd485a115538505), [`abc2046`](https://github.com/fluojs/fluo/commit/abc2046f13836b6972b188b06598998706ff3416), [`8f80684`](https://github.com/fluojs/fluo/commit/8f80684659d786b6866c6ac852c3ba0e8274c79e), [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607), [`ab19f61`](https://github.com/fluojs/fluo/commit/ab19f610ec89c246a771f1664d1c8a780a696285), [`5148ced`](https://github.com/fluojs/fluo/commit/5148ced427a2037b3fbf1c7faba46f769a9304f7)]:
  - @fluojs/runtime@4.0.0
  - @fluojs/http@4.0.0

## 2.0.0

### Major Changes

- [#3868](https://github.com/fluojs/fluo/pull/3868) [`0b8c491`](https://github.com/fluojs/fluo/commit/0b8c4918f6aff322e3c27bd85d296cb6cb76a2f6) Thanks [@ayden94](https://github.com/ayden94)! - Upgrade the compiler toolchain to Babel 8 and raise its Node.js floor.

  `@fluojs/vite` now requires Babel 8 peers (`@babel/core` `>=8.0.0`, `@babel/plugin-proposal-decorators` `>=8.0.0`, `@babel/preset-typescript` `>=8.0.0`), `@fluojs/platform-nextjs` ships Babel 8 dependencies (`@babel/core` `^8.0.6`, `@babel/plugin-proposal-decorators` `^8.0.2`, `@babel/preset-typescript` `^8.0.1`), and CLI-generated projects install the same Babel 8 baseline without passing the removed `allowDeclareFields` preset option. The TC39 `{ version: '2023-11' }` decorator transform and decorated field behavior are preserved, and the `@babel/core@<8` override keeps third-party Babel 7 resolutions pinned to the security-fixed 7.29.7 line.

  These compiler toolchain packages and generated compiler-toolchain projects now require Node.js `>=24.11.0 <27` (Babel 8's own upstream floor; Node 22 stays excluded). Other Node runtime packages keep `>=24.0.0 <27`, and CI moves the exact `24.0.0` verification to a separately required runtime-only lane that executes real built-runtime imports and HTTP/listener/config behavior on artifacts built under a supported compiler Node without loading Babel 8. Migrate hosts and configs with the updated [Node.js support guide](../../docs/reference/node-support.md) and [Node 24 migration guide](../../docs/getting-started/migrate-node24.md) (Korean: `node-support.ko.md`, `migrate-node24.ko.md`) before upgrading.

  Parenthesize conditional async transport factories in Discord, Email, and Slack for Babel 8 parser compatibility without changing their runtime APIs or supported runtime floors.

  Migration: Node.js >=24.0.0 <24.11.0 support is removed for the compiler toolchain packages. Upgrade development, CI, and Next.js hosting environments to Node.js >=24.11.0 <27 before installing these versions. Update generated Node projects to the same engine range, install the Babel 8 dependencies listed above, and remove `allowDeclareFields` from custom Babel configs while retaining decorators `{ version: '2023-11' }`. Runtime-only packages retain their existing Node.js >=24.0.0 <27 support.

### Patch Changes

- [#3857](https://github.com/fluojs/fluo/pull/3857) [`68b1dd0`](https://github.com/fluojs/fluo/commit/68b1dd0c58c14127c94ca0578a166318b3d2d3ad) Thanks [@ayden94](https://github.com/ayden94)! - Use the TypeScript preset's `allowDeclareFields` option only with Babel 7, preserving declaration-only fields while letting built-in decorator transforms and newly generated configs compile with Babel 8.

- Updated dependencies [[`ce70426`](https://github.com/fluojs/fluo/commit/ce70426f3bf29430c4eb941f8e94baaf8f78d364), [`a719508`](https://github.com/fluojs/fluo/commit/a7195088aaaa787db909bcdb63e1fe31bf15bfa3), [`a34789a`](https://github.com/fluojs/fluo/commit/a34789af807b87f134feb66f756ab1242946bf05), [`00525a8`](https://github.com/fluojs/fluo/commit/00525a81b37166889cbf9d742d5a7cc0ca2b92ef), [`63920ab`](https://github.com/fluojs/fluo/commit/63920ab592ec57e39c3155906b0068de26238b5a), [`adedc3a`](https://github.com/fluojs/fluo/commit/adedc3a1f4dcdfde8c9325d063ce36cfbb5f5d7e), [`985dcd0`](https://github.com/fluojs/fluo/commit/985dcd0e532bc63d59253bafc0a9bf8cf73781f6), [`942f673`](https://github.com/fluojs/fluo/commit/942f673d34d58a9093d7012253913aec9143ff45), [`8f7c69d`](https://github.com/fluojs/fluo/commit/8f7c69d3c0c50b8a0cbd6abff51dba4d08e67991), [`12c47ae`](https://github.com/fluojs/fluo/commit/12c47ae9a3da31bc6a6d336ccfc6f5f61d11674d), [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8)]:
  - @fluojs/http@3.2.0

## 1.1.1

### Patch Changes

- [#3766](https://github.com/fluojs/fluo/pull/3766) [`bbc8a7f`](https://github.com/fluojs/fluo/commit/bbc8a7fe0c7b883ed4840b61e76cf311b5375676) Thanks [@ayden94](https://github.com/ayden94)! - Consolidate Next adapter creation into root `NextHttpApplicationAdapter.create(options)`
  and give each public capability one import owner. Remove `createNextAdapter`
  from source and all package entry points, root App/Pages handler re-exports,
  router-subpath adapter re-exports, and adapter `GET`, `POST`, `PUT`, `PATCH`,
  `DELETE`, `HEAD`, and `OPTIONS` aliases.

  Migration: import `NextHttpApplicationAdapter`, `NextAdapterOptions`,
  `NextAdapterLoader`, and `InvalidNextAdapterOptionError` from
  `@fluojs/platform-nextjs`. Replace `createNextAdapter(options)` with
  `NextHttpApplicationAdapter.create(options)`, pass the adapter to
  `FluoFactory.create(AppModule, { adapter })`, and call `app.listen()`.
  Import `createNextAppRouterHandler`, `NextAppRouteHandler`, and
  `NextAppRouterMethodHandlers` only from `/app-router`; import
  `createNextPagesRouterHandler` and `NextPagesRouterConfig` only from `/pages-router`.
  Replace direct adapter method exports with destructured lazy App facade exports.
  Keep Next's required route methods, including `GET`, `POST`, and `HEAD`.

  The public constructor, class identity, inheritance, and instance
  `fetch`/`listen`/`close` operations remain supported. Pages still owns the Node
  stream bridge with `bodyParser: false`, backpressure, abort, and post-response
  upload draining; it is not an App Web Request callback. Root
  `defineNextApplication` retains process-local keyed identity and sticky failures,
  distinct from each router facade's closure cache. Compiler configuration remains
  on `/next-config`. There are no permanent compatibility aliases.

  See the English and Korean `packages/platform-nextjs/README*.md#api-migration`
  guides for the full removed-surface table and canonical recipes.

- Updated dependencies [[`4617a9c`](https://github.com/fluojs/fluo/commit/4617a9c0097281603d6fb5ce97a60941b2f310d4), [`30e2295`](https://github.com/fluojs/fluo/commit/30e229563ce56fe20b82fd978883d248f57acd66), [`5ad001e`](https://github.com/fluojs/fluo/commit/5ad001ecf0bb091a1447930ede22be2e0a17078a)]:
  - @fluojs/http@3.1.1

## 1.1.0

### Minor Changes

- [#3730](https://github.com/fluojs/fluo/pull/3730) [`e65604b`](https://github.com/fluojs/fluo/commit/e65604be0e7c1f13f9193761e2196eda8756bf90) Thanks [@ayden94](https://github.com/ayden94)! - Add opt-in bounded text and custom body parsing without rewriting Content-Type
  or reconstructing Requests. HTTP owns BodyParser and BodyParserContext; runtime
  Web helpers implement byte-limited materialization, and Next plus the existing
  Workers Web option inheritance expose it. Custom parsers may delegate unchanged
  MIME behavior with context.parseDefault(). Existing default JSON/multipart and
  HEAD policies remain unchanged. Text mode does not guarantee authentication
  order: authenticate explicitly before application-owned JSON interpretation.

- [#3724](https://github.com/fluojs/fluo/pull/3724) [`6024e63`](https://github.com/fluojs/fluo/commit/6024e6339abc3c20ea0a1615b6e9ae869266f3f6) Thanks [@ayden94](https://github.com/ayden94)! - Add optional `include` and `exclude` Turbopack path conditions to
  `withFluoNextBackend`, plus `preserveModulePaths` to retain original TypeScript
  module paths instead of renaming loader output to JavaScript paths. These
  independent opt-ins prevent unrelated client SSR stores from being transformed
  and avoid the reproduced Next 16.3 SSR import identity failure. Existing helper
  defaults and user rule order remain unchanged.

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

- [#3725](https://github.com/fluojs/fluo/pull/3725) [`b90fba6`](https://github.com/fluojs/fluo/commit/b90fba6836b64160c9c903500a9b5832f7c0427d) Thanks [@ayden94](https://github.com/ayden94)! - Add opt-in `defineNextApplication({ key, load })` for sharing one lazy application
  Promise across Next server bundles in the same JavaScript global. Initialization
  success and failure remain cached; the caller owns shutdown and host restart,
  without automatic retries, HMR replacement, or cross-process sharing.

  Add `publicToken<T>(namespace)` and `PublicToken<T>` in core, with inferred
  `Container.resolve()` results in DI. Tokens retain `Symbol.for` identity and
  existing explicit `useExisting`, module visibility, scope, and class-token
  contracts. Existing lazy handlers keep their per-closure behavior.

### Patch Changes

- Updated dependencies [[`e65604b`](https://github.com/fluojs/fluo/commit/e65604be0e7c1f13f9193761e2196eda8756bf90), [`493b3da`](https://github.com/fluojs/fluo/commit/493b3dacafc247a81193ecfb6bf23387f71358d1), [`3c715d4`](https://github.com/fluojs/fluo/commit/3c715d467b9c587839c863a98a46b8d7b09318bb)]:
  - @fluojs/http@3.1.0

## 1.0.0

### Major Changes

- [#3709](https://github.com/fluojs/fluo/pull/3709) [`296e680`](https://github.com/fluojs/fluo/commit/296e68007178df231d70ceeaba5356b73087f0b0) Thanks [@ayden94](https://github.com/ayden94)! - Release the initial stable 1.0.0 decorator-first Next.js platform for `FluoFactory.create()`, supporting
  App Router Route Handlers and streaming Pages Router API Routes on Next.js 16.x
  (peer `>=16.0.0 <17`), Node.js `>=24.0.0 <27`, and `@fluojs/runtime`
  `>=3.0.0 <4`. Packaged decorator compiler integration uses Turbopack only;
  webpack and Edge Runtime are outside the support contract.

  `createNextAppRouterHandler()` returns one method-keyed handler record
  (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`) that route modules
  destructure directly into named App Router exports.

  Both router facades load the backend lazily on the first request. Application
  code owns Fluo bootstrap and close; Next.js owns the HTTP server and process
  lifecycle. The adapter exposes no raw WebSocket upgrade seam and does not
  extend Next.js routing with additional HTTP methods. Hybrid App/Pages Router
  server bundles each own a lazy Fluo application rather than sharing one
  process-wide singleton.

  Pages requests propagate client disconnects through Fluo's request signal, stop
  waiting on a disconnected lazy request without cancelling shared startup, and
  cancel pending response reads. Demand-driven input preserves raw bytes and
  delivers HTTP 413 before draining the remaining upload without closing the
  host-owned socket.

  Migration: Existing Next.js applications must use Next.js 16.x and Node.js
  `>=24.0.0 <27`, install Fluo runtime 3.x, configure `withFluoNextBackend()`,
  and connect one App Router or Pages Router catch-all to their Fluo backend.
  This is the package's first stable release; it does not provide compatibility
  with Next.js 15, Node.js 20/22, webpack, or Edge Runtime.
