# @fluojs/platform-fastify

## [Unreleased]

## 3.0.0

### Major Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

### Patch Changes

- [#4940](https://github.com/fluojs/fluo/pull/4940) [`a6e3ef0`](https://github.com/fluojs/fluo/commit/a6e3ef00525dfce5b55336c948a5e2ed264b705c) Thanks [@ayden94](https://github.com/ayden94)! - Serialize simple JSON responses before committing them so the HTTP error handler can return a standard 500 response when serialization fails.

- [#4812](https://github.com/fluojs/fluo/pull/4812) [`57547a2`](https://github.com/fluojs/fluo/commit/57547a2f100e47adbbdb959ae634223cfbb1b8d4) Thanks [@ayden94](https://github.com/ayden94)! - Snapshot Fastify's simple query values when creating native requests so later host mutations cannot change the strings or repeated-key arrays seen by controllers. The shared Node helper preserves enumerable own keys such as `__proto__` as ordinary data properties. Unsupported host values still fall back to parsing the original URL.

- [#4628](https://github.com/fluojs/fluo/pull/4628) [`bf6b7aa`](https://github.com/fluojs/fluo/commit/bf6b7aa52e2c630c939e95cb965ef872f2680b87) Thanks [@ayden94](https://github.com/ayden94)! - Keep the server exposed during application bootstrap attached to the actual next listener when reusing a Fastify adapter after shutdown. Server and realtime capability lookups now acquire the same next lifecycle host as listen, so realtime integrations such as Socket.IO continue to accept connections after adapter reuse.

- [#4739](https://github.com/fluojs/fluo/pull/4739) [`330de24`](https://github.com/fluojs/fluo/commit/330de24971fc15f186ee7c1d1a498ff9a463dbae) Thanks [@ayden94](https://github.com/ayden94)! - Point package documentation to maintained framework guides, examples and API references. Runtime behavior is unchanged.

- [#4854](https://github.com/fluojs/fluo/pull/4854) [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared release build artifact acquisition script without changing artifact provenance checks, retry behavior, or cleanup.

- [#4865](https://github.com/fluojs/fluo/pull/4865) [`19715ad`](https://github.com/fluojs/fluo/commit/19715ad202108b20d3cea494ace1e6ed5cd64d75) Thanks [@ayden94](https://github.com/ayden94)! - Format the Bun, Cloudflare Workers, Express, Fastify, and Node.js adapter sources without changing public imports, request and response handling, or lifecycle behavior.

- [#4853](https://github.com/fluojs/fluo/pull/4853) [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared Babel configuration and workspace build scripts without changing preset order, package build order, or public behavior.

- [#4788](https://github.com/fluojs/fluo/pull/4788) [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd) Thanks [@ayden94](https://github.com/ayden94)! - Reorganize the English and Korean package READMEs around installation, first use, and key limitations. Follow the linked package guides and references for detailed API and lifecycle contracts. No runtime behavior or public exports change.

- [#4498](https://github.com/fluojs/fluo/pull/4498) [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a) Thanks [@ayden94](https://github.com/ayden94)! - Streamline the English and Korean package READMEs by linking existing detailed operational guidance and reference material, while retaining public usage examples, contract summaries, and existing API behavior.

- [#4946](https://github.com/fluojs/fluo/pull/4946) [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd) Thanks [@ayden94](https://github.com/ayden94)! - Build packages with pnpm 12.31.0 and the existing dependency resolutions. This changes the release toolchain, not the package manager required by applications.

- [#4808](https://github.com/fluojs/fluo/pull/4808) [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607) Thanks [@ayden94](https://github.com/ayden94)! - Update documentation references after moving standalone examples to fluojs/fluo-examples. Local integration tests now live in integration-apps/. No runtime or API changes.

- Updated dependencies [[`54dced9`](https://github.com/fluojs/fluo/commit/54dced97e2c87646f0ff1f782dea360ac3393e88), [`2a05748`](https://github.com/fluojs/fluo/commit/2a0574891d6de44b866b8ca337bf01d782bd5fde), [`57547a2`](https://github.com/fluojs/fluo/commit/57547a2f100e47adbbdb959ae634223cfbb1b8d4), [`1fe212d`](https://github.com/fluojs/fluo/commit/1fe212d4b49e6e2d1ef577d6ee62962e6da5bafb), [`93f2213`](https://github.com/fluojs/fluo/commit/93f22136266b93238c8db6a11160949867ce97ba), [`3c0d9e0`](https://github.com/fluojs/fluo/commit/3c0d9e0b1e23f77eba3c65ba1444dad704d70631), [`330de24`](https://github.com/fluojs/fluo/commit/330de24971fc15f186ee7c1d1a498ff9a463dbae), [`0a4d31b`](https://github.com/fluojs/fluo/commit/0a4d31b029ee39d20c75aa1318ed3bdb0e8a2c2d), [`559fd2d`](https://github.com/fluojs/fluo/commit/559fd2df4c7a230a6bbdb4b89a23f1a5f8991f32), [`9e1c4e1`](https://github.com/fluojs/fluo/commit/9e1c4e1e2112cb881885aad4d6332837056f0056), [`feeb91d`](https://github.com/fluojs/fluo/commit/feeb91d0f4d1b4516feba377efb9e0546068ff72), [`8817120`](https://github.com/fluojs/fluo/commit/8817120f21180ced38dda95b9fbbfb1133bb2a82), [`8ca44e9`](https://github.com/fluojs/fluo/commit/8ca44e9534ff2e9aba274f16568790ca1541c4d2), [`c0e0cb7`](https://github.com/fluojs/fluo/commit/c0e0cb7e67f07752c554a811a1d04e9e0e8f4337), [`7c3ded4`](https://github.com/fluojs/fluo/commit/7c3ded4f98f96ff702d3cf6466ef2e158045883e), [`31082f9`](https://github.com/fluojs/fluo/commit/31082f9e405d90edfea1646c60536316614bf7d1), [`021afd7`](https://github.com/fluojs/fluo/commit/021afd76b8c48684c1e14f051412236bd5108357), [`d642f02`](https://github.com/fluojs/fluo/commit/d642f0281c34206b9684fe2bd116a9b230c29f0e), [`c28bf37`](https://github.com/fluojs/fluo/commit/c28bf37a82d62932b30138191e28451d5c2f3b5b), [`24646e5`](https://github.com/fluojs/fluo/commit/24646e5a87e1a85bc0b822e07f619f92800e0d3c), [`d6b3d0a`](https://github.com/fluojs/fluo/commit/d6b3d0a28f4140251c15180f50260ff40938499d), [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e), [`f937d7d`](https://github.com/fluojs/fluo/commit/f937d7d8f8ce06b4b86dafe1866a6cd51dcdbcf5), [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf), [`8267465`](https://github.com/fluojs/fluo/commit/8267465b22c0daa6e23398e5afe4898d23a7ec69), [`19715ad`](https://github.com/fluojs/fluo/commit/19715ad202108b20d3cea494ace1e6ed5cd64d75), [`ce71410`](https://github.com/fluojs/fluo/commit/ce71410291c388301c83c03dca4bee6347b0a5e7), [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b), [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd), [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a), [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd), [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93), [`b1a5604`](https://github.com/fluojs/fluo/commit/b1a5604c7b7430d239342c15446c9da26df48ab4), [`73d14ba`](https://github.com/fluojs/fluo/commit/73d14ba7f2b1e32976a2578d2904861c939a277d), [`b9c267d`](https://github.com/fluojs/fluo/commit/b9c267d1bf609f5f6d720ac9888f45d93c274ab8), [`a300bde`](https://github.com/fluojs/fluo/commit/a300bde7122ba41c39c25e101bd485a115538505), [`abc2046`](https://github.com/fluojs/fluo/commit/abc2046f13836b6972b188b06598998706ff3416), [`8f80684`](https://github.com/fluojs/fluo/commit/8f80684659d786b6866c6ac852c3ba0e8274c79e), [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607), [`ab19f61`](https://github.com/fluojs/fluo/commit/ab19f610ec89c246a771f1664d1c8a780a696285), [`5148ced`](https://github.com/fluojs/fluo/commit/5148ced427a2037b3fbf1c7faba46f769a9304f7)]:
  - @fluojs/runtime@4.0.0
  - @fluojs/platform-nodejs@3.0.0
  - @fluojs/http@4.0.0

## 2.0.6

### Patch Changes

- [#4000](https://github.com/fluojs/fluo/pull/4000) [`4c2f534`](https://github.com/fluojs/fluo/commit/4c2f5342f9223a65b50de3b4b17156b03d7cbacf) Thanks [@ayden94](https://github.com/ayden94)! - Require patched Fastify 5.12.7 and raise the optional gRPC peer security floor to @grpc/grpc-js 1.14.5. Existing transport APIs and resource ownership remain unchanged.

  Generated gRPC projects now require @grpc/grpc-js ^1.14.5, matching the microservices peer contract and the CLI installation guidance.

  Migration: Applications using @grpc/grpc-js 1.14.4 must install @grpc/grpc-js ^1.14.5 and refresh their lockfile before upgrading @fluojs/microservices. The gRPC peers remain optional when the application does not use gRPC.

## 2.0.5

### Patch Changes

- [#3961](https://github.com/fluojs/fluo/pull/3961) [`a3b7830`](https://github.com/fluojs/fluo/commit/a3b78304b178742896bcbbc6be570dccd9836f1b) Thanks [@ayden94](https://github.com/ayden94)! - Share first-party Node HTTP adapter numeric setup policy through the existing internal entrypoint while preserving defaults, validation order, error messages, and host-owned request and shutdown behavior.

- [#3917](https://github.com/fluojs/fluo/pull/3917) [`75bcfcc`](https://github.com/fluojs/fluo/commit/75bcfcc06d9d8832d146c46a5f6e221c351c0f95) Thanks [@ayden94](https://github.com/ayden94)! - Clarify the Node/Fastify React shell delivery, proxy compression, slow-client cleanup, and buffered-host limitations in the package guides. No public API or runtime behavior changes.

- [#3970](https://github.com/fluojs/fluo/pull/3970) [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8) Thanks [@ayden94](https://github.com/ayden94)! - Clarify README prerequisites and distinguish application fragments from complete examples. Repair first-use examples, align English/Korean guidance and toolchain requirements, and separate deprecated Deno migration paths from new-project recommendations.

- Updated dependencies [[`364061e`](https://github.com/fluojs/fluo/commit/364061e43ae0e90e25b2fb71303ff60fa51976a2), [`ce70426`](https://github.com/fluojs/fluo/commit/ce70426f3bf29430c4eb941f8e94baaf8f78d364), [`a3b7830`](https://github.com/fluojs/fluo/commit/a3b78304b178742896bcbbc6be570dccd9836f1b), [`a719508`](https://github.com/fluojs/fluo/commit/a7195088aaaa787db909bcdb63e1fe31bf15bfa3), [`a34789a`](https://github.com/fluojs/fluo/commit/a34789af807b87f134feb66f756ab1242946bf05), [`00525a8`](https://github.com/fluojs/fluo/commit/00525a81b37166889cbf9d742d5a7cc0ca2b92ef), [`6320fdd`](https://github.com/fluojs/fluo/commit/6320fdd52f40a9c3d2e5dca3694e84c17a6e1dcf), [`63920ab`](https://github.com/fluojs/fluo/commit/63920ab592ec57e39c3155906b0068de26238b5a), [`adedc3a`](https://github.com/fluojs/fluo/commit/adedc3a1f4dcdfde8c9325d063ce36cfbb5f5d7e), [`985dcd0`](https://github.com/fluojs/fluo/commit/985dcd0e532bc63d59253bafc0a9bf8cf73781f6), [`942f673`](https://github.com/fluojs/fluo/commit/942f673d34d58a9093d7012253913aec9143ff45), [`8f7c69d`](https://github.com/fluojs/fluo/commit/8f7c69d3c0c50b8a0cbd6abff51dba4d08e67991), [`12c47ae`](https://github.com/fluojs/fluo/commit/12c47ae9a3da31bc6a6d336ccfc6f5f61d11674d), [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8), [`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035)]:
  - @fluojs/runtime@3.1.3
  - @fluojs/http@3.2.0
  - @fluojs/platform-nodejs@2.0.3

## 2.0.4

### Patch Changes

- [#3828](https://github.com/fluojs/fluo/pull/3828) [`96a0180`](https://github.com/fluojs/fluo/commit/96a0180f00f14296e9961d703de2ede386a8489a) Thanks [@ayden94](https://github.com/ayden94)! - Preserve public error classification and structured fields across compatible same-realm duplicate package copies by using validated, version-aware owner contracts at first-party package boundaries.

- [#3830](https://github.com/fluojs/fluo/pull/3830) [`10b121f`](https://github.com/fluojs/fluo/commit/10b121fc044fa1e348dfd95af26798c65597a631) Thanks [@ayden94](https://github.com/ayden94)! - Preserve request, Fastify adapter handoff, abort, and request-id behavior, container, dispatch-context, and Registry-owner-bound state across compatible same-realm package copies without globalizing independent applications, containers, registries, or transaction context.

- Updated dependencies [[`862fb52`](https://github.com/fluojs/fluo/commit/862fb52acb2d2a67c4aa6667f93d8a7c4f82718d), [`96a0180`](https://github.com/fluojs/fluo/commit/96a0180f00f14296e9961d703de2ede386a8489a), [`5ff6861`](https://github.com/fluojs/fluo/commit/5ff686131040d9b02fdc79cfc9da849e98bb4744), [`c8a2906`](https://github.com/fluojs/fluo/commit/c8a29069f758341f6b9103a3419c9a194d79a6fa), [`10b121f`](https://github.com/fluojs/fluo/commit/10b121fc044fa1e348dfd95af26798c65597a631), [`f4b7257`](https://github.com/fluojs/fluo/commit/f4b72574ecf3f57ca22716fe334ce2a0629357f5)]:
  - @fluojs/http@3.1.3
  - @fluojs/runtime@3.1.2
  - @fluojs/platform-nodejs@2.0.2

## 2.0.3

### Patch Changes

- [#3813](https://github.com/fluojs/fluo/pull/3813) [`0137d72`](https://github.com/fluojs/fluo/commit/0137d725a565718ab7c7422ca850158187b0e57b) Thanks [@ayden94](https://github.com/ayden94)! - Preserve default security headers while allowing otherwise eligible routes to use
  the lightweight dispatch path without allocating a scope solely for those headers.
  Keep controller instance overrides and thrown values intact on the newly eligible path.

  Avoid speculative Fastify native request/response construction for known-full
  routes, and keep absent request-ID headers and unused cancellation signals lazy
  on native fast requests. General middleware, cancellation, request scopes and
  response semantics remain unchanged.

- Updated dependencies [[`0137d72`](https://github.com/fluojs/fluo/commit/0137d725a565718ab7c7422ca850158187b0e57b)]:
  - @fluojs/http@3.1.2

## 2.0.2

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

- [#3774](https://github.com/fluojs/fluo/pull/3774) [`ed57b76`](https://github.com/fluojs/fluo/commit/ed57b760ba6f73c38e5a91a77606e4e1c1af74ca) Thanks [@ayden94](https://github.com/ayden94)! - Consolidate managed HTTP startup on concrete adapter static creation and `FluoFactory.create(...)`.
  Keep migrated GraphQL test fixtures out of published build artifacts.
- Updated dependencies [[`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`4617a9c`](https://github.com/fluojs/fluo/commit/4617a9c0097281603d6fb5ce97a60941b2f310d4), [`ed57b76`](https://github.com/fluojs/fluo/commit/ed57b760ba6f73c38e5a91a77606e4e1c1af74ca), [`30e2295`](https://github.com/fluojs/fluo/commit/30e229563ce56fe20b82fd978883d248f57acd66), [`5ad001e`](https://github.com/fluojs/fluo/commit/5ad001ecf0bb091a1447930ede22be2e0a17078a), [`7b20f50`](https://github.com/fluojs/fluo/commit/7b20f5038f19c4d3910c5fd0bcdfdad0d5fec686), [`146d6a0`](https://github.com/fluojs/fluo/commit/146d6a072e9027a83cb908905047be2f3334d049)]:
  - @fluojs/runtime@3.1.1
  - @fluojs/platform-nodejs@2.0.1
  - @fluojs/http@3.1.1

## 2.0.1

### Patch Changes

- [#3722](https://github.com/fluojs/fluo/pull/3722) [`3f5afea`](https://github.com/fluojs/fluo/commit/3f5afea7763009df75082a5a07b70ee821ab718e) Thanks [@ayden94](https://github.com/ayden94)! - Clarify the default Node/Fastify run helper in the English and Korean README, distinguishing bootstrap-only and explicit Factory composition, middleware and logger defaults, and startup cleanup and signal ownership. Runtime behavior is unchanged.

- Updated dependencies [[`e65604b`](https://github.com/fluojs/fluo/commit/e65604be0e7c1f13f9193761e2196eda8756bf90), [`493b3da`](https://github.com/fluojs/fluo/commit/493b3dacafc247a81193ecfb6bf23387f71358d1), [`3c715d4`](https://github.com/fluojs/fluo/commit/3c715d467b9c587839c863a98a46b8d7b09318bb)]:
  - @fluojs/http@3.1.0
  - @fluojs/runtime@3.1.0

## 2.0.0

### Major Changes

- [#3696](https://github.com/fluojs/fluo/pull/3696) [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3) Thanks [@ayden94](https://github.com/ayden94)! - Prepare the coordinated Node.js 24 release with explicit major intent for every current stable public package and minor intent for @fluojs/react. React remains on 0.x; this is not a 1.0 graduation. Pending feature and fix Changesets contribute their notes to the same next release per package, not a second Vite or CLI release. No package versions or changelogs are generated in this preparation change.

  Node-bound packages and generated Node starters adopt the package-owned support range `>=24.0.0 <27`. Config's env-file, default `.env`, and watch features use that Node-only policy while its in-memory root stays portable. Preserve the eight package-wide engine omissions: config, email, i18n, platform-bun, platform-cloudflare-workers, platform-deno, react, and runtime.

  Migration: Node.js 20 and Node.js 22 support is removed. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before upgrading Fluo packages, then replace @fluojs/runtime/node imports with @fluojs/platform-nodejs and @fluojs/runtime/internal-node with @fluojs/platform-nodejs/internal. There is no compatibility shim. Reinstall dependencies and native addons, refresh the lockfile, and verify application startup and shutdown.

  Existing generated projects are not rewritten by a CLI upgrade. Adopt Vite ^8.2.2, Vitest and @vitest/coverage-v8 ^4.1.11 together, migrate build.rollupOptions to build.rolldownOptions, retain the separate Babel application/testing plugins, and remove the Babel ignore rule for src/\*_/_.test.ts. Node starters use node24 and @types/node ^24.0.0. The @fluojs/vite peer contract remains vite >=6.2.0; @fluojs/testing requires vitest ^4.1.11.

  Follow the [English migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.md) or [Korean migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.ko.md). Exact Node 24.0.0 and latest Node 26.x remain separate verification claims; latest Node 24.x owns release automation and Node 26 is never a publish runtime. Actual release and migration-document publication belong to the maintainer through the canonical Changesets workflow on main. This change does not claim publication; [#3169](https://github.com/fluojs/fluo/issues/3169) remains the release umbrella.

- [#3078](https://github.com/fluojs/fluo/pull/3078) [`7b61b03`](https://github.com/fluojs/fluo/commit/7b61b03239f2f4f7bc9692fbf430731798909317) Thanks [@ayden94](https://github.com/ayden94)! - Add validated uppercase custom HTTP route authoring with `Route(method, path)` and first-class RFC `Query(path)` support while preserving exact-method precedence, versioning, DTO validation, and default response semantics.

  Widen the internal route metadata method declaration so HTTP integrations can carry custom tokens, keep custom methods on Bun fetch fallback, and let Fastify wildcard fallback receive registered custom method names without creating native fluo route handoffs.

  Expose shared network and fetch-style portability assertions for body-bearing `QUERY` and extension-method routes across supported adapters.

  Require Node.js `>=24.0.0 <27` for published Node listener paths and generated Node HTTP starters so RFC `QUERY` reaches framework dispatch. This final coordinated-release policy supersedes the earlier listener-only Node floor. Bun and Deno fetch-style adapter contracts are unchanged. Cloudflare Workers' documented fetch-style contract includes body-bearing `QUERY` and extension-method dispatch through its Worker fetch handler.

  Migration: Node.js 20 and Node.js 22 support is removed; all Node.js versions below 24 and Node.js 27+ are unsupported. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before installing this coordinated release. Regenerated Node HTTP projects use the same Node support range. Custom-method and portability additions remain part of this one upcoming release per package.

### Minor Changes

- [#3319](https://github.com/fluojs/fluo/pull/3319) [`903a56e`](https://github.com/fluojs/fluo/commit/903a56e1c081b5f939331cb1390aa1b7db7be192) Thanks [@ayden94](https://github.com/ayden94)! - Add an optional request-scoped Early Hints capability with deterministic write, error, and disconnect behavior.

  Emit observable HTTP `103` responses from Node.js, Express, and Fastify without mutating or committing the independently configured final response. Keep Fetch-style Web, Bun, Deno, and Cloudflare Workers responses detectably unsupported through capability absence instead of a silent no-op.

- [#3432](https://github.com/fluojs/fluo/pull/3432) [`4757b4a`](https://github.com/fluojs/fluo/commit/4757b4ab68392a8e6c212f66b0494bfeda60108f) Thanks [@ayden94](https://github.com/ayden94)! - Add `configureFastify` for construction-time Fastify-native plugin, hook, and instance configuration, including cleanup after configuration failures.

- [#3561](https://github.com/fluojs/fluo/pull/3561) [`c7210fe`](https://github.com/fluojs/fluo/commit/c7210fed9b5883d5bee92863197c344ff6b6210c) Thanks [@ayden94](https://github.com/ayden94)! - Add portable `parseMultipartStream(...)` multipart consumption with typed field/file parts, bounded streaming limits, cancellation propagation, eager single-consumer protection, deterministic source cleanup, and Node.js/Express/Fastify/Web application opt-in through `multipart.strategy: 'stream'`. Buffered `parseMultipart(...)` restores valid token-form `Content-Disposition` name and filename parameters and correctly handles escaped quoted parameters while retaining its existing defaults unless limits are explicitly configured, so existing buffered consumers need no migration. Runtime route dispatch automatically returns route-owned iterators after handler completion to release active request resources; standalone `parseMultipartStream(...)` consumers must consume to completion or call `return()` themselves.

### Patch Changes

- [#3610](https://github.com/fluojs/fluo/pull/3610) [`9aad8bd`](https://github.com/fluojs/fluo/commit/9aad8bd13b8b49264a3be1431cdc735a2f410a0c) Thanks [@ayden94](https://github.com/ayden94)! - Clarify the asymmetric Fastify raw request and response objects exposed through `RequestContext` and recommend portable framework APIs by default.

- [#3458](https://github.com/fluojs/fluo/pull/3458) [`16b1d36`](https://github.com/fluojs/fluo/commit/16b1d361e94fd771a4c7f28a41817ae20a326bdb) Thanks [@ayden94](https://github.com/ayden94)! - Parse only the normalized primary `Content-Type` media type when selecting multipart raw-body handling and JSON string response serialization. Treat `application/json` and structured `+json` suffixes as JSON-compatible so media-type parameters cannot misclassify requests or responses.

- [#3425](https://github.com/fluojs/fluo/pull/3425) [`6c7d587`](https://github.com/fluojs/fluo/commit/6c7d5874c583b5cd86719e9450e05f95bda56dfd) Thanks [@ayden94](https://github.com/ayden94)! - Run Fastify `onClose` cleanup when shutdown cancels startup, including after the final port bind completes, without masking the startup failure when cleanup also rejects. Startup rejection objects retain their identity and expose cleanup failures through `cause` only when that property can be read, written, and read back; every other rejection instead throws a startup-first `AggregateError` because identity preservation and cleanup reachability cannot both be guaranteed.

- [#3564](https://github.com/fluojs/fluo/pull/3564) [`af24ce9`](https://github.com/fluojs/fluo/commit/af24ce9c5410ea16550f9dca280d005817674c6a) Thanks [@ayden94](https://github.com/ayden94)! - Preserve the public static-response compression boundary: Express and Fastify leave the `@fluojs/http`-selected representation bytes intact instead of adapter-specific re-encoding when compression is enabled.

- [#3703](https://github.com/fluojs/fluo/pull/3703) [`b985cef`](https://github.com/fluojs/fluo/commit/b985cef3cbc68f3055981c86778939905db4054a) Thanks [@ayden94](https://github.com/ayden94)! - Require Fastify `^5.12.3`, including the upstream proxy-identity and root-primitive schema validation fixes, instead of allowing `5.8.5`. Existing Fluo routing, query parsing, proxy trust, and validation contracts remain unchanged.

  Fastify now rejects malformed RFC 10008 `QUERY` requests without content or a matching `Content-Type`; send a JSON body with `Content-Type: application/json` rather than using an empty `QUERY` as a `GET` substitute.

  After upgrading to the release carrying this change, refresh application lockfiles and verify every transitive `fast-uri` copy is at least `3.1.6` (`qs` must be at least `6.16.0` in Express applications). Repository pnpm overrides do not propagate to published consumers. See the [consumer dependency update guide](https://github.com/fluojs/fluo/blob/main/docs/reference/dependency-security-update.md).

- [#3695](https://github.com/fluojs/fluo/pull/3695) [`cc3ea1c`](https://github.com/fluojs/fluo/commit/cc3ea1cc01292e7d91606cd11c1ae9937b431367) Thanks [@ayden94](https://github.com/ayden94)! - Make the runtime and config package boundaries truthful for edge consumers. `@fluojs/runtime` and `@fluojs/config` no longer publish package-wide Node engine requirements, while config's env-file, default `.env`, and watch features retain the executable `CONFIG_RUNTIME_UNAVAILABLE` guard on unsupported hosts.

  Migration: replace every `@fluojs/runtime/node` import with `@fluojs/platform-nodejs`, and replace every `@fluojs/runtime/internal-node` import with `@fluojs/platform-nodejs/internal`. Moved symbols retain their existing names; no compatibility shim remains on `@fluojs/runtime`. Express and Fastify now consume the Node integration seam from its platform-owned package.

- Updated dependencies [[`06c5c62`](https://github.com/fluojs/fluo/commit/06c5c620ae821fb4181ea019cb16d3756d1fa81a), [`903a56e`](https://github.com/fluojs/fluo/commit/903a56e1c081b5f939331cb1390aa1b7db7be192), [`c6b0af7`](https://github.com/fluojs/fluo/commit/c6b0af7926e1f94b36ead0ed2678dbd984790ac6), [`21866e5`](https://github.com/fluojs/fluo/commit/21866e5356eff74c95eeb8ce3785f44635726d58), [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3), [`296056b`](https://github.com/fluojs/fluo/commit/296056bcd9579be703da21a9eb6584698bef2b8b), [`520573c`](https://github.com/fluojs/fluo/commit/520573c4e0324962e31ae59a0ba2612aafbd9639), [`eb0ee7f`](https://github.com/fluojs/fluo/commit/eb0ee7fc97bb174607fa87f2deeb93ebd46d6340), [`45f8fbd`](https://github.com/fluojs/fluo/commit/45f8fbd8f5302558369eb6e9697e64c4ecd7e2a1), [`23ca767`](https://github.com/fluojs/fluo/commit/23ca7678677b9dc492add364873b210e8d0a6317), [`6c927c1`](https://github.com/fluojs/fluo/commit/6c927c16e8e728f91583dc398444dfbab86befa3), [`8cf4e8c`](https://github.com/fluojs/fluo/commit/8cf4e8cd19394918f0c642ad0d01a08932d1fb84), [`91c7b32`](https://github.com/fluojs/fluo/commit/91c7b3245b7d168b49eeff551be06998cb20b8cd), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`9b1c3ed`](https://github.com/fluojs/fluo/commit/9b1c3ed648e4c48c24384879cc587aedec1ba00e), [`3509d7c`](https://github.com/fluojs/fluo/commit/3509d7cc9307635580b377b77ca7151b8603a5d9), [`8e191c2`](https://github.com/fluojs/fluo/commit/8e191c2c9664bf58b402875b7a40b02b5ade012e), [`be208de`](https://github.com/fluojs/fluo/commit/be208de88d953871463d5ec2e3bd1be026df5f32), [`81e4fb5`](https://github.com/fluojs/fluo/commit/81e4fb5743d83e286fc3d3dac6999ce281c2a9a3), [`07ee78e`](https://github.com/fluojs/fluo/commit/07ee78ef2ace90727645896fd4cc78c083f6d438), [`8a54766`](https://github.com/fluojs/fluo/commit/8a547669f1fa2151aca018304fe1e833e3bc5230), [`8fef9fa`](https://github.com/fluojs/fluo/commit/8fef9fa22b82f6ca878c19eaae7b06c31cfb0573), [`4ba6ca5`](https://github.com/fluojs/fluo/commit/4ba6ca596c86a6b04c130c7985f9bce264eff9fa), [`9380550`](https://github.com/fluojs/fluo/commit/9380550c6986dd8af05896899c2b1c5814c7db79), [`418b02e`](https://github.com/fluojs/fluo/commit/418b02e82d99721469ae535a8d22fc2835c75aa3), [`746a853`](https://github.com/fluojs/fluo/commit/746a853d71ca7fc2903b8bccb9b4d9b35818f976), [`5da3256`](https://github.com/fluojs/fluo/commit/5da325630b49718b9e1711f93287ebc40df145ea), [`0d130d5`](https://github.com/fluojs/fluo/commit/0d130d5210ee3b4a02811aedd4f86bcc06818a7d), [`3659e65`](https://github.com/fluojs/fluo/commit/3659e652400060a2a8171ebe520df40dd1466a58), [`deca575`](https://github.com/fluojs/fluo/commit/deca575cad1405fa7a45034fa4880ee7d1a808ea), [`b8e9bbd`](https://github.com/fluojs/fluo/commit/b8e9bbdfac77ac83ccbc250948cc6e13146f265c), [`790bef1`](https://github.com/fluojs/fluo/commit/790bef16538c17e081f7f1f1677b093e61ff695a), [`1ecaea2`](https://github.com/fluojs/fluo/commit/1ecaea2bfe3f9fa5c229fe5707e2b6c94378136b), [`b6343ea`](https://github.com/fluojs/fluo/commit/b6343ea89db7d7131aded2d3b829425046e70a1b), [`e9971be`](https://github.com/fluojs/fluo/commit/e9971be5b0dc30acec10b86f0de128b202fb91a4), [`f6385dc`](https://github.com/fluojs/fluo/commit/f6385dc4623581f47efe8a95c45d4f8f274dc7c2), [`8e79be1`](https://github.com/fluojs/fluo/commit/8e79be1d5520e2144eb16bb40766f3619dfba6a9), [`a7cffb1`](https://github.com/fluojs/fluo/commit/a7cffb16d9f1ba4ad8eea4ffc7d751b2913dd51d), [`e161518`](https://github.com/fluojs/fluo/commit/e161518bba08151ba4f801409e6343e22f7c5dab), [`ba71ce7`](https://github.com/fluojs/fluo/commit/ba71ce75291c12846ebeae0b90d73fc908c71f33), [`26b1ae7`](https://github.com/fluojs/fluo/commit/26b1ae73a4901201094da154b63904091baba835), [`af7485d`](https://github.com/fluojs/fluo/commit/af7485d4c02cd262a99a89d7b130897a04c516a7), [`8131ce1`](https://github.com/fluojs/fluo/commit/8131ce135cbcef8ba3d9b2eb7628176ab850c36b), [`8354f8c`](https://github.com/fluojs/fluo/commit/8354f8cb3b038ff85948296e18bb97880a291389), [`95d8b23`](https://github.com/fluojs/fluo/commit/95d8b23c238cf6aa61fb89a3874a7f11d8434685), [`2aef2a7`](https://github.com/fluojs/fluo/commit/2aef2a7cabe819e32b6bcc07ebc3ecbad34cc049), [`af24ce9`](https://github.com/fluojs/fluo/commit/af24ce9c5410ea16550f9dca280d005817674c6a), [`44125db`](https://github.com/fluojs/fluo/commit/44125db098f68fc751bc5300c5abe7036a403736), [`50a22dd`](https://github.com/fluojs/fluo/commit/50a22dd22774eedfa4847e81d22f6cb592d2a30e), [`a431f72`](https://github.com/fluojs/fluo/commit/a431f72580b8d94b643dcb94071d1bc903c00b88), [`ac6e32c`](https://github.com/fluojs/fluo/commit/ac6e32c0e108e236800c497342d8e5e66b9175a9), [`605a0fc`](https://github.com/fluojs/fluo/commit/605a0fcd1194332d51694f7e59323c897fe5c566), [`2dc5ee8`](https://github.com/fluojs/fluo/commit/2dc5ee8771e4b6dfb24a740e44bae0000bee1409), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`acd28a9`](https://github.com/fluojs/fluo/commit/acd28a962b35f577890c47c9c535e4058f373846), [`78b0a8f`](https://github.com/fluojs/fluo/commit/78b0a8fb59e69a4526f247211f0eb244f4a3abd2), [`547c6d4`](https://github.com/fluojs/fluo/commit/547c6d4ff3328eab7423d32dd01a7f51ca979758), [`1817f04`](https://github.com/fluojs/fluo/commit/1817f04a2629f05147faea76cd3615cf1cca28ac), [`c7210fe`](https://github.com/fluojs/fluo/commit/c7210fed9b5883d5bee92863197c344ff6b6210c), [`fe84a43`](https://github.com/fluojs/fluo/commit/fe84a438fa1544365059be80955013cccb5389e5), [`7b61b03`](https://github.com/fluojs/fluo/commit/7b61b03239f2f4f7bc9692fbf430731798909317), [`19a1abe`](https://github.com/fluojs/fluo/commit/19a1abe728bda9dae7c2eb90b4174ca4e2b15cf8), [`68e03c4`](https://github.com/fluojs/fluo/commit/68e03c4b5702fa182317e9ea8413fe0557cd3617), [`b245fba`](https://github.com/fluojs/fluo/commit/b245fba06dcb7f9762c2ff15b674a6fac8d39758), [`cc3ea1c`](https://github.com/fluojs/fluo/commit/cc3ea1cc01292e7d91606cd11c1ae9937b431367), [`80505f3`](https://github.com/fluojs/fluo/commit/80505f388e3c96f4aaccc6d9b89975919827481c)]:
  - @fluojs/http@3.0.0
  - @fluojs/runtime@3.0.0
  - @fluojs/platform-nodejs@2.0.0

## 1.0.9

### Patch Changes

- [#2640](https://github.com/fluojs/fluo/pull/2640) [`6aa7ea2`](https://github.com/fluojs/fluo/commit/6aa7ea24fd186fa44f942adfb875048e545c16e2) Thanks [@ayden94](https://github.com/ayden94)! - Make Fastify adapter startup single-flight, keep repeated `listen()` calls idempotent, and wait for an in-flight `close()` before relistening.

- [#2381](https://github.com/fluojs/fluo/pull/2381) [`e6d0c70`](https://github.com/fluojs/fluo/commit/e6d0c70868a520dd2a4379789dc5ccbfb1e01351) Thanks [@ayden94](https://github.com/ayden94)! - Harden the Fastify adapter lifecycle so shutdown cancels retrying startup before later binds can occur, refresh native route descriptor handoffs across adapter reuse, let explicit OPTIONS routes run instead of being mistaken for CORS preflight requests, and remove the adapter-local runtime-specific FrameworkRequest file type augmentation.

- Updated dependencies [[`3fafdff`](https://github.com/fluojs/fluo/commit/3fafdffe85fc15f542844b977d8ca40db5c58439), [`bfc2aeb`](https://github.com/fluojs/fluo/commit/bfc2aebb3a2dd03c2ce0509585bca4b5d78a5588), [`1261d96`](https://github.com/fluojs/fluo/commit/1261d96ecae66576fe26fae0a39f03458307e6a4), [`e6d0c70`](https://github.com/fluojs/fluo/commit/e6d0c70868a520dd2a4379789dc5ccbfb1e01351), [`6f75ef9`](https://github.com/fluojs/fluo/commit/6f75ef9636e136459952d273a9a189ef0b8a7b67), [`2854c36`](https://github.com/fluojs/fluo/commit/2854c366d99c191eae3416e375b9db577711aaff), [`83e7a7d`](https://github.com/fluojs/fluo/commit/83e7a7ddf75812f88ab65ab280e4f5f94adea3ff), [`a951bc1`](https://github.com/fluojs/fluo/commit/a951bc195261331810bc8791df1041ab51d14ebb), [`337c0e2`](https://github.com/fluojs/fluo/commit/337c0e2eeeabce3c4e6fa1749c6919f62a88d925)]:
  - @fluojs/runtime@2.0.0
  - @fluojs/http@2.0.0

## 1.0.8

### Patch Changes

- [#2247](https://github.com/fluojs/fluo/pull/2247) [`4496288`](https://github.com/fluojs/fluo/commit/4496288c9b26eae38b8219e1a536b7db048adce5) Thanks [@ayden94](https://github.com/ayden94)! - Harden Fastify request correlation and raw-body capture by honoring `x-correlation-id` as the request id fallback on native and wildcard paths, preserving raw-body byte chunks without UTF-8 re-encoding, and documenting direct multipart option configuration.

- Updated dependencies [[`5d8fc23`](https://github.com/fluojs/fluo/commit/5d8fc23b199d4b617c6342f109c24e03970af9b4), [`2fa4902`](https://github.com/fluojs/fluo/commit/2fa490247c329d63d32e6ad8208de380490a0451), [`be3fb55`](https://github.com/fluojs/fluo/commit/be3fb55b02f9fcdae66db5efc29089e87ce409ed)]:
  - @fluojs/http@1.1.2
  - @fluojs/runtime@1.1.8

## 1.0.7

### Patch Changes

- [#2086](https://github.com/fluojs/fluo/pull/2086) [`e8f2844`](https://github.com/fluojs/fluo/commit/e8f284469a3b1bf5d5453ba005b8c63cc4ffdd65) Thanks [@ayden94](https://github.com/ayden94)! - Keep the runtime internal HTTP adapter seam free of Node-specific console logger globals, and route platform defaults through either the transport-neutral logger or the explicit Node runtime subpath.

- Updated dependencies [[`06f35cb`](https://github.com/fluojs/fluo/commit/06f35cbef3a0343a6745e658c120eb19d15d4480), [`e8f2844`](https://github.com/fluojs/fluo/commit/e8f284469a3b1bf5d5453ba005b8c63cc4ffdd65)]:
  - @fluojs/http@1.1.1
  - @fluojs/runtime@1.1.7

## 1.0.6

### Patch Changes

- [#2053](https://github.com/fluojs/fluo/pull/2053) [`6bbbf6a`](https://github.com/fluojs/fluo/commit/6bbbf6addd0f626db3bd8b0ddb442ae8f33236e1) Thanks [@ayden94](https://github.com/ayden94)! - Add an explicit DI container resolution-state introspection seam for framework testing helpers, remove HTTP portability startup-log assertions from global console monkey-patching, cache Vitest workspace alias scans per repository root, and harden testing package documentation and regression coverage.

- Updated dependencies [[`6bbbf6a`](https://github.com/fluojs/fluo/commit/6bbbf6addd0f626db3bd8b0ddb442ae8f33236e1)]:
  - @fluojs/runtime@1.1.6

## 1.0.5

### Patch Changes

- [#2038](https://github.com/fluojs/fluo/pull/2038) [`4403acd`](https://github.com/fluojs/fluo/commit/4403acdf90ed3335895c4eb43a304161476cff57) Thanks [@ayden94](https://github.com/ayden94)! - Restore generated Node starter runtime log colors by using platform startup helpers and internalizing runtime logger selection instead of accepting logger overrides in app options.

- Updated dependencies [[`4403acd`](https://github.com/fluojs/fluo/commit/4403acdf90ed3335895c4eb43a304161476cff57)]:
  - @fluojs/runtime@1.1.5

## 1.0.4

### Patch Changes

- [#2028](https://github.com/fluojs/fluo/pull/2028) [`625b8d4`](https://github.com/fluojs/fluo/commit/625b8d4229a9cfceae3e58d7b8cfc525bb0a56a7) Thanks [@ayden94](https://github.com/ayden94)! - Harden platform adapter option validation, shutdown lifecycle reuse, and contract documentation for Bun, Deno, Cloudflare Workers, Express, and Fastify.

- Updated dependencies [[`01db179`](https://github.com/fluojs/fluo/commit/01db1796ee7af744c2e222f0c20da1a6973e3b6b)]:
  - @fluojs/runtime@1.1.2

## 1.0.3

### Patch Changes

- [#1985](https://github.com/fluojs/fluo/pull/1985) [`de839f2`](https://github.com/fluojs/fluo/commit/de839f24946638c0afe963d608f384dd5e354041) Thanks [@ayden94](https://github.com/ayden94)! - Treat multipart content-type media values case-insensitively before raw-body capture so Fastify skips rawBody for mixed-case `Multipart/Form-Data` requests.

- Updated dependencies [[`d675879`](https://github.com/fluojs/fluo/commit/d675879e7401c248baff4576974bc519c2aa6629), [`494c6f6`](https://github.com/fluojs/fluo/commit/494c6f667e0487c149124b5af28a720f22cd9016), [`3dddc88`](https://github.com/fluojs/fluo/commit/3dddc88748bd3fac07cc059ff79b2995fe9292b0)]:
  - @fluojs/runtime@1.1.1
  - @fluojs/http@1.1.0

## 1.0.2

### Patch Changes

- [#1859](https://github.com/fluojs/fluo/pull/1859) [`5607dc0`](https://github.com/fluojs/fluo/commit/5607dc020c7e62fb1f3c0e64b0125df6abdf7f4a) Thanks [@ayden94](https://github.com/ayden94)! - Preserve Fastify raw-body portability and body-limit enforcement under the shared HTTP adapter harness.

- Updated dependencies [[`5fa7b54`](https://github.com/fluojs/fluo/commit/5fa7b549e760cb6b1be82a7e7e7c1f7e011b0ea2)]:
  - @fluojs/runtime@1.1.0

## 1.0.0

### Patch Changes

- 185487f: Expand CLI automation outputs for generation, inspection, migration, scaffolding, and generator metadata.

  Expose Studio-owned snapshot-to-Mermaid rendering helpers and platform snapshot types.

  Refresh the published Fastify adapter dependency metadata to fastify@^5.8.5.

- a17bd5f: Preserve `FrameworkRequest.rawBody` as the exact original bytes in the Fastify adapter when `rawBody: true` is enabled for non-multipart requests.
- 6130e63: Reduce Fastify adapter request and response hot-path overhead while preserving request headers, query, cookie, raw-body, multipart, streaming, and abort behavior.
- e22c645: Add Fastify coverage for the shared HTTP adapter portability harness and extend the harness to verify stream drain waiters settle when a response stream closes before a drain event.
- 1b0a68a: Optimize Node-backed request shell creation so Express, Fastify, and raw Node adapters reuse host-parsed request data where possible without changing query, body, raw body, multipart, or native route handoff behavior.
- 37ae1c5: Add conservative HTTP fast-path execution and native route handoff optimizations for singleton-safe routes while preserving middleware, guards, pipes, interceptors, error handling, adapter fallback, raw-body, multipart, streaming, abort, and request-scope behavior.
- 16420f9: Improve `@fluojs/platform-fastify` request dispatch by registering Fastify-native per-route handlers when fluo route metadata can be translated safely, while keeping wildcard fallback behavior for unmatched requests.

  Preserve fluo route semantics for params, versioning, middleware/guard/interceptor/observer lifecycle, error handling, SSE, multipart, raw body, and streaming with regression coverage for native route selection.

- 53a2b8e: Avoid duplicate route matching when semantically safe adapter-native routes hand a pre-matched descriptor into the shared `@fluojs/http` dispatcher.

  Keep `@All(...)`, same-shape params, normalization-sensitive paths, `OPTIONS`/CORS ownership, and versioning-sensitive routes on the generic fallback path so adapter portability contracts stay unchanged.

- 69936b1: Add a conservative fast path for successful object and array JSON responses while preserving existing formatter, streaming, redirect, binary, string, header, status, and error semantics.
- Updated dependencies [01d5e65]
- Updated dependencies [4fdb48c]
- Updated dependencies [72462e3]
- Updated dependencies [da003a1]
- Updated dependencies [fa0ecca]
- Updated dependencies [1dda8b5]
- Updated dependencies [3f70169]
- Updated dependencies [1b0a68a]
- Updated dependencies [93fc34b]
- Updated dependencies [a625716]
- Updated dependencies [45e0f1b]
- Updated dependencies [b82b28f]
- Updated dependencies [37ae1c5]
- Updated dependencies [48a9f97]
- Updated dependencies [16420f9]
- Updated dependencies [53a2b8e]
- Updated dependencies [e1bce3d]
- Updated dependencies [3baf5df]
- Updated dependencies [7b50db8]
- Updated dependencies [005d3d7]
- Updated dependencies [f8d05fa]
- Updated dependencies [b74832f]
- Updated dependencies [4333cee]
- Updated dependencies [f28a8c8]
- Updated dependencies [6b8e8a9]
- Updated dependencies [89f6379]
- Updated dependencies [f0dce1f]
- Updated dependencies [c509e27]
- Updated dependencies [c3ef937]
- Updated dependencies [69936b1]
- Updated dependencies [35f60fd]
- Updated dependencies [28ca2ef]
- Updated dependencies [d3504c6]
  - @fluojs/http@1.0.0
  - @fluojs/runtime@1.0.0

## 1.0.0-beta.8

### Patch Changes

- [#1480](https://github.com/fluojs/fluo/pull/1480) [`37ae1c5`](https://github.com/fluojs/fluo/commit/37ae1c594e0a2330cae10faddb350cd2a039643c) Thanks [@ayden94](https://github.com/ayden94)! - Add conservative HTTP fast-path execution and native route handoff optimizations for singleton-safe routes while preserving middleware, guards, pipes, interceptors, error handling, adapter fallback, raw-body, multipart, streaming, abort, and request-scope behavior.

- Updated dependencies [[`37ae1c5`](https://github.com/fluojs/fluo/commit/37ae1c594e0a2330cae10faddb350cd2a039643c)]:
  - @fluojs/http@1.0.0-beta.6
  - @fluojs/runtime@1.0.0-beta.8

## 1.0.0-beta.7

### Patch Changes

- [#1477](https://github.com/fluojs/fluo/pull/1477) [`1b0a68a`](https://github.com/fluojs/fluo/commit/1b0a68a1537ebd508f7dcefac92be97cbd20b84b) Thanks [@ayden94](https://github.com/ayden94)! - Optimize Node-backed request shell creation so Express, Fastify, and raw Node adapters reuse host-parsed request data where possible without changing query, body, raw body, multipart, or native route handoff behavior.

- Updated dependencies [[`1b0a68a`](https://github.com/fluojs/fluo/commit/1b0a68a1537ebd508f7dcefac92be97cbd20b84b), [`e1bce3d`](https://github.com/fluojs/fluo/commit/e1bce3d758794b5a58704f5ccda7e0bf4aed01f0), [`3baf5df`](https://github.com/fluojs/fluo/commit/3baf5dfc1e09d95f4869cd7d847b545c49609ed7), [`005d3d7`](https://github.com/fluojs/fluo/commit/005d3d78dd490ee9278bb5a736572d327ab7d3dc)]:
  - @fluojs/runtime@1.0.0-beta.7
  - @fluojs/http@1.0.0-beta.5

## 1.0.0-beta.6

### Patch Changes

- [#1465](https://github.com/fluojs/fluo/pull/1465) [`6130e63`](https://github.com/fluojs/fluo/commit/6130e6302669fa85b3416d243c4813df08b1fe47) Thanks [@ayden94](https://github.com/ayden94)! - Reduce Fastify adapter request and response hot-path overhead while preserving request headers, query, cookie, raw-body, multipart, streaming, and abort behavior.

- Updated dependencies [[`c3ef937`](https://github.com/fluojs/fluo/commit/c3ef9375d83e9c3ee0e3caf52f6b3414c5b8e5d3)]:
  - @fluojs/runtime@1.0.0-beta.6

## 1.0.0-beta.5

### Patch Changes

- [#1454](https://github.com/fluojs/fluo/pull/1454) [`53a2b8e`](https://github.com/fluojs/fluo/commit/53a2b8e5206937f10f0be947179d9ae6390c1a27) Thanks [@ayden94](https://github.com/ayden94)! - Avoid duplicate route matching when semantically safe adapter-native routes hand a pre-matched descriptor into the shared `@fluojs/http` dispatcher.

  Keep `@All(...)`, same-shape params, normalization-sensitive paths, `OPTIONS`/CORS ownership, and versioning-sensitive routes on the generic fallback path so adapter portability contracts stay unchanged.

- [#1459](https://github.com/fluojs/fluo/pull/1459) [`69936b1`](https://github.com/fluojs/fluo/commit/69936b13ff6ff8c12c90f025213d6dce8ebb2946) Thanks [@ayden94](https://github.com/ayden94)! - Add a conservative fast path for successful object and array JSON responses while preserving existing formatter, streaming, redirect, binary, string, header, status, and error semantics.

- Updated dependencies [[`72462e3`](https://github.com/fluojs/fluo/commit/72462e34b4e5f41ff46ca8a98dce2f35d0ead5a0), [`48a9f97`](https://github.com/fluojs/fluo/commit/48a9f9761c093e6622922719869a29a84f7d0079), [`53a2b8e`](https://github.com/fluojs/fluo/commit/53a2b8e5206937f10f0be947179d9ae6390c1a27), [`69936b1`](https://github.com/fluojs/fluo/commit/69936b13ff6ff8c12c90f025213d6dce8ebb2946), [`35f60fd`](https://github.com/fluojs/fluo/commit/35f60fd7dff3c1271e839f3a046b6c66fccbb08f)]:
  - @fluojs/http@1.0.0-beta.4
  - @fluojs/runtime@1.0.0-beta.5

## 1.0.0-beta.4

### Patch Changes

- [#1426](https://github.com/fluojs/fluo/pull/1426) [`a17bd5f`](https://github.com/fluojs/fluo/commit/a17bd5f18e09960f38966f43aca0ddc043a6dc13) Thanks [@ayden94](https://github.com/ayden94)! - Preserve `FrameworkRequest.rawBody` as the exact original bytes in the Fastify adapter when `rawBody: true` is enabled for non-multipart requests.

- [#1439](https://github.com/fluojs/fluo/pull/1439) [`16420f9`](https://github.com/fluojs/fluo/commit/16420f9055ca885a459522625f8ff605f0b109b6) Thanks [@ayden94](https://github.com/ayden94)! - Improve `@fluojs/platform-fastify` request dispatch by registering Fastify-native per-route handlers when fluo route metadata can be translated safely, while keeping wildcard fallback behavior for unmatched requests.

  Preserve fluo route semantics for params, versioning, middleware/guard/interceptor/observer lifecycle, error handling, SSE, multipart, raw body, and streaming with regression coverage for native route selection.

- Updated dependencies [[`01d5e65`](https://github.com/fluojs/fluo/commit/01d5e65f053db99704d9cb30585c75b94dd38367), [`16420f9`](https://github.com/fluojs/fluo/commit/16420f9055ca885a459522625f8ff605f0b109b6), [`89f6379`](https://github.com/fluojs/fluo/commit/89f637935736c0fe9c52668a5b714c5c0e394af1), [`28ca2ef`](https://github.com/fluojs/fluo/commit/28ca2efb3d3464cc3573da5143924908146b459d)]:
  - @fluojs/http@1.0.0-beta.3
  - @fluojs/runtime@1.0.0-beta.4

## 1.0.0-beta.3

### Patch Changes

- [#1354](https://github.com/fluojs/fluo/pull/1354) [`e22c645`](https://github.com/fluojs/fluo/commit/e22c645f0ad78ec1e050db9f6b9d8e2479884959) Thanks [@ayden94](https://github.com/ayden94)! - Add Fastify coverage for the shared HTTP adapter portability harness and extend the harness to verify stream drain waiters settle when a response stream closes before a drain event.

- Updated dependencies [[`4333cee`](https://github.com/fluojs/fluo/commit/4333cee59deefe0e96e96903e8a2681cd174761f)]:
  - @fluojs/runtime@1.0.0-beta.2

## 1.0.0-beta.2

### Patch Changes

- [#1285](https://github.com/fluojs/fluo/pull/1285) [`185487f`](https://github.com/fluojs/fluo/commit/185487f01a8aaa0fe723b536f6bcaa2ab75cd84f) Thanks [@ayden94](https://github.com/ayden94)! - Expand CLI automation outputs for generation, inspection, migration, scaffolding, and generator metadata.

  Expose Studio-owned snapshot-to-Mermaid rendering helpers and platform snapshot types.

  Refresh the published Fastify adapter dependency metadata to fastify@^5.8.5.
