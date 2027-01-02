# @fluojs/di

## [Unreleased]

## 4.0.0

### Major Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

### Minor Changes

- [#4050](https://github.com/fluojs/fluo/pull/4050) [`2a05748`](https://github.com/fluojs/fluo/commit/2a0574891d6de44b866b8ca337bf01d782bd5fde) Thanks [@ayden94](https://github.com/ayden94)! - Honor `multi: true` on `useExisting` providers instead of silently treating them as single aliases. Alias contributions preserve registration order, target identity and scope, scope validation, full-set overrides, and indexed internal resolution.

  Keep single and multi aliases distinct in runtime module graph cache keys, and preserve target lifetimes when testing modules resolve multi aliases through synchronous `get()`.

- [#4113](https://github.com/fluojs/fluo/pull/4113) [`ac7ce8d`](https://github.com/fluojs/fluo/commit/ac7ce8d09a0631ab993ca326a2680dd80fe30380) Thanks [@ayden94](https://github.com/ayden94)! - Close provider registration validation gaps and honor explicit scopes on value and alias providers.

  - Non-boolean `multi` flags, non-constructor factory `resolverClass` values, and direct self-aliases such as `{ provide: 'S', useExisting: 'S' }` now throw `InvalidProviderError` at registration instead of being misclassified, failing with a raw `TypeError`, or failing later as a circular dependency.
  - `ValueProvider` and `ExistingProvider` accept an optional `scope` (default `'singleton'`). Value providers honor it: `'transient'` values are neither cached nor disposed by the container, and `'request'` values are cached per request scope, so request scopes can register value and alias providers with `scope: 'request'`.
  - Aliases never own an instance; the target's scope still decides the instance lifetime. A `'request'` alias is resolvable only inside a request scope and makes singleton consumers fail with `ScopeMismatchError` naming the alias.

  Inputs that were silently accepted before now either throw or behave according to their declared scope. Remove invalid `multi`/`resolverClass` values and self-aliases, and drop an explicit `scope` from value or alias providers if you relied on it being ignored.

### Patch Changes

- [#4118](https://github.com/fluojs/fluo/pull/4118) [`1271a87`](https://github.com/fluojs/fluo/commit/1271a87d1599cbd7ff85fe11dd20bb3aaddc1fbe) Thanks [@ayden94](https://github.com/ayden94)! - Correct the internal `cacheFor()` documentation shipped in `dist/container.d.ts`: `register()` rejects singleton-scope providers on request-scope containers with `ScopeMismatchError`, so a request-local singleton cache entry is reachable only through `container.override()` of an already-visible token. The unreachable alias branch in provider instantiation now throws `InvariantError` instead of starting a fresh resolution that would drop cycle-detection state. Alias resolution behavior is unchanged.

- [#4052](https://github.com/fluojs/fluo/pull/4052) [`064609c`](https://github.com/fluojs/fluo/commit/064609ce31bf8aa8ed1eb9f1ae0852e67b2871ac) Thanks [@ayden94](https://github.com/ayden94)! - Dispose cached dependencies materialized by in-flight resolutions after disposal starts, including uncached transient and multi-provider roots and resolutions started from request children, preserving reverse creation order and failed-hook retry ownership.

- [#4042](https://github.com/fluojs/fluo/pull/4042) [`5b2a293`](https://github.com/fluojs/fluo/commit/5b2a293c49533e4f536c3328e255bf83df3c4c9d) Thanks [@ayden94](https://github.com/ayden94)! - Format class token names in the ScopeMismatchError message when registering singleton providers on a request-scope container instead of including the class source.

- [#4859](https://github.com/fluojs/fluo/pull/4859) [`2deb5dd`](https://github.com/fluojs/fluo/commit/2deb5ddea68fcf5ea776253932f54e3740fca635) Thanks [@ayden94](https://github.com/ayden94)! - Format Core decorators, metadata, and lifecycle types and DI provider code without changing public APIs or runtime behavior.

- [#4854](https://github.com/fluojs/fluo/pull/4854) [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared release build artifact acquisition script without changing artifact provenance checks, retry behavior, or cleanup.

- [#4853](https://github.com/fluojs/fluo/pull/4853) [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared Babel configuration and workspace build scripts without changing preset order, package build order, or public behavior.

- [#4788](https://github.com/fluojs/fluo/pull/4788) [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd) Thanks [@ayden94](https://github.com/ayden94)! - Reorganize the English and Korean package READMEs around installation, first use, and key limitations. Follow the linked package guides and references for detailed API and lifecycle contracts. No runtime behavior or public exports change.

- [#4946](https://github.com/fluojs/fluo/pull/4946) [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd) Thanks [@ayden94](https://github.com/ayden94)! - Build packages with pnpm 12.31.0 and the existing dependency resolutions. This changes the release toolchain, not the package manager required by applications.

- [#4011](https://github.com/fluojs/fluo/pull/4011) [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93) Thanks [@ayden94](https://github.com/ayden94)! - Remove package-wide Node engine installation gates from shared runtime packages
  and existing Bun/Workers integration paths. This also removes transitive
  first-party Node engine gates from native adapters.

  Supported Node versions remain `>=24.0.0 <27`; Node-specific subpaths, crypto,
  drivers, optional peers and native runtime limitations retain their documented
  contracts. Omitting `engines.node` does not add support for unverified runtimes
  or make every exported feature portable.

- [#4808](https://github.com/fluojs/fluo/pull/4808) [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607) Thanks [@ayden94](https://github.com/ayden94)! - Update documentation references after moving standalone examples to fluojs/fluo-examples. Local integration tests now live in integration-apps/. No runtime or API changes.

- Updated dependencies [[`87b37b5`](https://github.com/fluojs/fluo/commit/87b37b5b33c15fea5197ed6c635d0e11cbe03b70), [`c7d8153`](https://github.com/fluojs/fluo/commit/c7d8153fce0974fad55423591374ba41ac58ed36), [`59e9955`](https://github.com/fluojs/fluo/commit/59e995560248a19533e1d0e4d58cf10ed57555e1), [`54dced9`](https://github.com/fluojs/fluo/commit/54dced97e2c87646f0ff1f782dea360ac3393e88), [`81e5c81`](https://github.com/fluojs/fluo/commit/81e5c81e8587cc39f1ce9f009e74e03046d792ca), [`0292be2`](https://github.com/fluojs/fluo/commit/0292be25da54ccf22ac24feebc6b971822b59526), [`2deb5dd`](https://github.com/fluojs/fluo/commit/2deb5ddea68fcf5ea776253932f54e3740fca635), [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e), [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf), [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b), [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd), [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a), [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd), [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93)]:
  - @fluojs/core@3.0.0

## 3.1.3

### Patch Changes

- [#3970](https://github.com/fluojs/fluo/pull/3970) [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8) Thanks [@ayden94](https://github.com/ayden94)! - Clarify README prerequisites and distinguish application fragments from complete examples. Repair first-use examples, align English/Korean guidance and toolchain requirements, and separate deprecated Deno migration paths from new-project recommendations.

- Updated dependencies [[`6320fdd`](https://github.com/fluojs/fluo/commit/6320fdd52f40a9c3d2e5dca3694e84c17a6e1dcf), [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8), [`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035)]:
  - @fluojs/core@2.1.3

## 3.1.2

### Patch Changes

- [#3828](https://github.com/fluojs/fluo/pull/3828) [`96a0180`](https://github.com/fluojs/fluo/commit/96a0180f00f14296e9961d703de2ede386a8489a) Thanks [@ayden94](https://github.com/ayden94)! - Preserve public error classification and structured fields across compatible same-realm duplicate package copies by using validated, version-aware owner contracts at first-party package boundaries.

- [#3830](https://github.com/fluojs/fluo/pull/3830) [`10b121f`](https://github.com/fluojs/fluo/commit/10b121fc044fa1e348dfd95af26798c65597a631) Thanks [@ayden94](https://github.com/ayden94)! - Preserve request, Fastify adapter handoff, abort, and request-id behavior, container, dispatch-context, and Registry-owner-bound state across compatible same-realm package copies without globalizing independent applications, containers, registries, or transaction context.

- [#3831](https://github.com/fluojs/fluo/pull/3831) [`f4b7257`](https://github.com/fluojs/fluo/commit/f4b72574ecf3f57ca22716fe334ce2a0629357f5) Thanks [@ayden94](https://github.com/ayden94)! - Make explicitly designated framework-owned public service classes resolve through compatible same-realm package copies while preserving named token isolation and existing module visibility rules.

- Updated dependencies [[`96a0180`](https://github.com/fluojs/fluo/commit/96a0180f00f14296e9961d703de2ede386a8489a), [`5ff6861`](https://github.com/fluojs/fluo/commit/5ff686131040d9b02fdc79cfc9da849e98bb4744), [`f4b7257`](https://github.com/fluojs/fluo/commit/f4b72574ecf3f57ca22716fe334ce2a0629357f5)]:
  - @fluojs/core@2.1.2

## 3.1.1

### Patch Changes

- [#3768](https://github.com/fluojs/fluo/pull/3768) [`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4) Thanks [@ayden94](https://github.com/ayden94)! - Consolidate Core and DI declarations and migrate first-party consumers and generated starters.

  Migration: replace `@Global()` with `global: true` in `@Module(...)`, legacy
  `@Inject([A, B])` with `@Inject(A, B)` (or spread an existing list), and DI
  `Scope.DEFAULT`/`REQUEST`/`TRANSIENT` with `'singleton'`/`'request'`/`'transient'`.
  The Core `Scope` decorator and DI `Scope` type union remain.
  Use `ForwardRef.create(fn)` and `Optional.create(token)` from `@fluojs/di`
  instead of the removed `forwardRef` and `optional` functions. Rename DI
  `ForwardRefFn<T>` and `OptionalToken<T>` to the shared `ForwardRefToken<T>`
  and `OptionalInjectToken<T>` names. No compatibility exports remain.

  Empty `@Inject()` still clears inherited tokens. Wrapper freeze, resolver/token
  identity, explicit provider strategies, class identity, Container construction,
  instance operations, scope and disposal ownership are preserved. Optional
  dependencies and deferred references remain distinct; neither bypasses scope or
  constructor-cycle errors. Upgrade Core, DI, and their first-party consumers together.

  See `docs/getting-started/migrate-core-di-declarations.md` and its Korean companion
  for the public-surface inventory, entrypoint audiences, unchanged contracts, and
  executable verification. The documentation and Book updates accompany these
  breaking public changes; they do not introduce an additional runtime behavior.

- [#3804](https://github.com/fluojs/fluo/pull/3804) [`e0b559c`](https://github.com/fluojs/fluo/commit/e0b559c0e481c48917386e23f0a09af0532cbb1b) Thanks [@ayden94](https://github.com/ayden94)! - Unify GraphQL resolver registration and operation-scoped DataLoader creation around canonical public APIs.

  `@fluojs/di` now preserves factory `resolverClass` metadata in normalized provider snapshots so framework integrations can inspect the effective runtime provider without evaluating factories.

  Migration:

  - Register resolver classes in the owning module's `providers`. Use `resolvers` only as an optional allowlist of registered resolver candidates; omit it or pass `[]` to discover all registered resolvers.
  - Replace `createDataLoader(batch, options)` with `OperationScopedDataLoader.create(batch, options)`.
  - Import the upstream `dataloader` package directly when code needs its constructor or types; `@fluojs/graphql` no longer re-exports `DataLoader`.
  - Replace `@Query('name')`, `@Mutation('name')`, `@Subscription('name')`, and `@FieldResolver('name')` with their `{ fieldName: 'name' }` option-object forms.

- Updated dependencies [[`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`78fed4b`](https://github.com/fluojs/fluo/commit/78fed4bf1fcfd8c6a00c616d87131ec7b92b1a92), [`0def58e`](https://github.com/fluojs/fluo/commit/0def58eec9c7cd78a260d80c3e7faa85fd7e7711), [`7b20f50`](https://github.com/fluojs/fluo/commit/7b20f5038f19c4d3910c5fd0bcdfdad0d5fec686)]:
  - @fluojs/core@2.1.1

## 3.1.0

### Minor Changes

- [#3725](https://github.com/fluojs/fluo/pull/3725) [`b90fba6`](https://github.com/fluojs/fluo/commit/b90fba6836b64160c9c903500a9b5832f7c0427d) Thanks [@ayden94](https://github.com/ayden94)! - Add opt-in `defineNextApplication({ key, load })` for sharing one lazy application
  Promise across Next server bundles in the same JavaScript global. Initialization
  success and failure remain cached; the caller owns shutdown and host restart,
  without automatic retries, HMR replacement, or cross-process sharing.

  Add `publicToken<T>(namespace)` and `PublicToken<T>` in core, with inferred
  `Container.resolve()` results in DI. Tokens retain `Symbol.for` identity and
  existing explicit `useExisting`, module visibility, scope, and class-token
  contracts. Existing lazy handlers keep their per-closure behavior.

### Patch Changes

- Updated dependencies [[`b90fba6`](https://github.com/fluojs/fluo/commit/b90fba6836b64160c9c903500a9b5832f7c0427d)]:
  - @fluojs/core@2.1.0

## 3.0.0

### Major Changes

- [#3696](https://github.com/fluojs/fluo/pull/3696) [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3) Thanks [@ayden94](https://github.com/ayden94)! - Prepare the coordinated Node.js 24 release with explicit major intent for every current stable public package and minor intent for @fluojs/react. React remains on 0.x; this is not a 1.0 graduation. Pending feature and fix Changesets contribute their notes to the same next release per package, not a second Vite or CLI release. No package versions or changelogs are generated in this preparation change.

  Node-bound packages and generated Node starters adopt the package-owned support range `>=24.0.0 <27`. Config's env-file, default `.env`, and watch features use that Node-only policy while its in-memory root stays portable. Preserve the eight package-wide engine omissions: config, email, i18n, platform-bun, platform-cloudflare-workers, platform-deno, react, and runtime.

  Migration: Node.js 20 and Node.js 22 support is removed. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before upgrading Fluo packages, then replace @fluojs/runtime/node imports with @fluojs/platform-nodejs and @fluojs/runtime/internal-node with @fluojs/platform-nodejs/internal. There is no compatibility shim. Reinstall dependencies and native addons, refresh the lockfile, and verify application startup and shutdown.

  Existing generated projects are not rewritten by a CLI upgrade. Adopt Vite ^8.2.2, Vitest and @vitest/coverage-v8 ^4.1.11 together, migrate build.rollupOptions to build.rolldownOptions, retain the separate Babel application/testing plugins, and remove the Babel ignore rule for src/\*_/_.test.ts. Node starters use node24 and @types/node ^24.0.0. The @fluojs/vite peer contract remains vite >=6.2.0; @fluojs/testing requires vitest ^4.1.11.

  Follow the [English migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.md) or [Korean migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.ko.md). Exact Node 24.0.0 and latest Node 26.x remain separate verification claims; latest Node 24.x owns release automation and Node 26 is never a publish runtime. Actual release and migration-document publication belong to the maintainer through the canonical Changesets workflow on main. This change does not claim publication; [#3169](https://github.com/fluojs/fluo/issues/3169) remains the release umbrella.

- [#3094](https://github.com/fluojs/fluo/pull/3094) [`152a25e`](https://github.com/fluojs/fluo/commit/152a25e986eaad51634c0ef77cbe2f12b86807c7) Thanks [@ayden94](https://github.com/ayden94)! - Change container-managed shutdown from one-shot failed cleanup to retryable failed-hook disposal. In 2.x, a failed `onDestroy()` hook was attempted once. After upgrading to 3.x, a later explicit `Container.dispose()` call or application/application-context `close()` retries only failed hooks, while hooks that completed successfully remain exactly-once. Consumers must make failing cleanup hooks safe to attempt again.

  Direct child disposal now detaches the child from its parent after the attempt settles, including failed attempts. A caller that retains the child reference may retry its failed hooks. Parent- or root-started failures remain owned by the parent hierarchy until cleanup succeeds or a later direct child attempt settles.

- [#3517](https://github.com/fluojs/fluo/pull/3517) [`f8af8e3`](https://github.com/fluojs/fluo/commit/f8af8e36731378121835396025e3b847c66c10bb) Thanks [@ayden94](https://github.com/ayden94)! - Extend retryable failed-hook disposal to stale instances retired by `override(...)`. A failed stale `onDestroy()` hook is now retained by the container that scheduled its cleanup instead of being discarded once its error is consumed, so a later explicit `Container.dispose()` invokes that hook again. Error delivery stays separate from retry ownership: a replacement resolution still surfaces the failure exactly once and can continue, only the scheduling container retries the hook so an observing ancestor does not repeat a descendant hook in the same shutdown, and stale hooks that already completed successfully are never repeated.

  Consumers whose override-retired cleanup can fail must make those `onDestroy()` hooks safe to attempt again. A shutdown that previously resolved after a failed stale cleanup now rejects with the repeated failure until that hook succeeds.

- [#3475](https://github.com/fluojs/fluo/pull/3475) [`29f2766`](https://github.com/fluojs/fluo/commit/29f2766eba394f50291b3413b85fd637286165c7) Thanks [@ayden94](https://github.com/ayden94)! - Seal `Container` child-scope construction behind `createRequestScope()`. `new Container()` continues to create a root container, but direct constructor arguments now fail at runtime and are no longer accepted by the emitted declaration. Replace direct child construction with `parent.createRequestScope()`.

### Minor Changes

- [#3598](https://github.com/fluojs/fluo/pull/3598) [`e161518`](https://github.com/fluojs/fluo/commit/e161518bba08151ba4f801409e6343e22f7c5dab) Thanks [@ayden94](https://github.com/ayden94)! - Add the internal contribution-resolution seam used by framework packages while keeping index-based contribution resolution off the root `Container` API. Run lifecycle hooks for every eligible singleton `multi: true` provider contribution in provider order, with reverse contribution order during shutdown and bootstrap rollback. Make testing-module lifecycle compilation report the canonical DI scope and circular-dependency errors.

- [#3457](https://github.com/fluojs/fluo/pull/3457) [`fc36262`](https://github.com/fluojs/fluo/commit/fc362629bac81234dc52fe1c50d3b717bbb9fbd9) Thanks [@ayden94](https://github.com/ayden94)! - Validate singleton dependency scopes across multi-provider registrations.

  A singleton that injects a multi token whose contributions include a request-scoped provider now fails with `ScopeMismatchError` before any provider factory or constructor runs, instead of materializing part of the contribution set and then failing with `RequestScopeResolutionError`. The same traversal now covers alias (`useExisting`) chains that target a multi token.

### Patch Changes

- [#3456](https://github.com/fluojs/fluo/pull/3456) [`71b72d2`](https://github.com/fluojs/fluo/commit/71b72d2138e255740216d3a4a76c9a60e054ccbd) Thanks [@ayden94](https://github.com/ayden94)! - Validate the whole `Container.override(...)` batch before mutating the graph so a rejected call leaves every earlier provider, cached instance, and disposal ownership unchanged.

- [#3510](https://github.com/fluojs/fluo/pull/3510) [`d5f38c2`](https://github.com/fluojs/fluo/commit/d5f38c2137a93f2f7bd5d268cadb629efc024c8d) Thanks [@ayden94](https://github.com/ayden94)! - Correct `CircularDependencyError` guidance to explain that `forwardRef()` cannot resolve true constructor cycles.

- [#3520](https://github.com/fluojs/fluo/pull/3520) [`6dbb83a`](https://github.com/fluojs/fluo/commit/6dbb83abe63ac413256778d31c803c21440a0e67) Thanks [@ayden94](https://github.com/ayden94)! - Document NestJS scoped and optional dependency migration guidance in the package README.

- [#3011](https://github.com/fluojs/fluo/pull/3011) [`01aaf36`](https://github.com/fluojs/fluo/commit/01aaf368394bfab437eea90304b5e84c1ef2d406) Thanks [@ayden94](https://github.com/ayden94)! - Keep nested request-scope overrides owned and cached by their nearest request scope instead of leaking request-local instances into root singleton caches.

- [#2977](https://github.com/fluojs/fluo/pull/2977) [`1e06150`](https://github.com/fluojs/fluo/commit/1e0615082fd6b9a449a20adeced131eeea856faf) Thanks [@ayden94](https://github.com/ayden94)! - Dispose cached single and multi-provider instances together in reverse materialization order so dependents shut down before their dependencies.

- [#2823](https://github.com/fluojs/fluo/pull/2823) [`6e4272a`](https://github.com/fluojs/fluo/commit/6e4272afd17ea18177330a4e9de6d2745fb2d6d9) Thanks [@ayden94](https://github.com/ayden94)! - Reject cycles across pending singleton and request-scoped resolutions, and prevent request-scope overrides from introducing new singleton providers.

- [#2980](https://github.com/fluojs/fluo/pull/2980) [`1ba9703`](https://github.com/fluojs/fluo/commit/1ba970357e404638f513a84a45da7358ea7384b4) Thanks [@ayden94](https://github.com/ayden94)! - Reject malformed `provide` and `useExisting` provider tokens during registration with `InvalidProviderError`.

- [#2882](https://github.com/fluojs/fluo/pull/2882) [`fbc2d1b`](https://github.com/fluojs/fluo/commit/fbc2d1b76077079e325b30eca93f36d573f5093d) Thanks [@ayden94](https://github.com/ayden94)! - Reject value providers that declare `inject` metadata instead of silently discarding the invalid dependency declaration.

- Updated dependencies [[`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3), [`857ff80`](https://github.com/fluojs/fluo/commit/857ff80a7cd62f475a64853de9be17b8d1fe8604), [`deca575`](https://github.com/fluojs/fluo/commit/deca575cad1405fa7a45034fa4880ee7d1a808ea), [`344d9bc`](https://github.com/fluojs/fluo/commit/344d9bc15c59ac45572eb63aa3d3c06858d19549), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`7b61b03`](https://github.com/fluojs/fluo/commit/7b61b03239f2f4f7bc9692fbf430731798909317)]:
  - @fluojs/core@2.0.0

## 2.0.0

### Major Changes

- [#2302](https://github.com/fluojs/fluo/pull/2302) [`ccb11fa`](https://github.com/fluojs/fluo/commit/ccb11fab16cc3f8db4dd000ca609b0bf544b72c6) Thanks [@ayden94](https://github.com/ayden94)! - Harden DI request-scope lifecycle and introspection ownership by recursively disposing nested request scopes from their owners, returning read-only introspection state, and keeping testing cache adoption on controlled container-owned APIs.

  Migration note: callers that used `inspectResolutionState()` as a mutable escape hatch must stop mutating returned registration/cache maps or normalized provider records. Framework-owned tooling should use the returned `cacheOwner` helpers for controlled cache adoption instead of writing to the maps directly.

### Patch Changes

- [#2645](https://github.com/fluojs/fluo/pull/2645) [`c3bc3d6`](https://github.com/fluojs/fluo/commit/c3bc3d6c45fd08d43dbd28eb0d87f780430d9caa) Thanks [@ayden94](https://github.com/ayden94)! - Ensure provider replacement resolution waits for stale instance disposal across materialized descendant request scopes and propagates descendant disposal failures consistently.

- [#2454](https://github.com/fluojs/fluo/pull/2454) [`33fac0d`](https://github.com/fluojs/fluo/commit/33fac0de23de4e2585355c914bda0427c8eed100) Thanks [@ayden94](https://github.com/ayden94)! - Harden DI introspection snapshots and override stale-instance disposal ordering so framework-owned state cannot be observed through live maps and replacement resolution waits for stale teardown failures. Update testing module sync cache adoption to consume the snapshot introspection contract.

- [#2665](https://github.com/fluojs/fluo/pull/2665) [`83e7a7d`](https://github.com/fluojs/fluo/commit/83e7a7ddf75812f88ab65ab280e4f5f94adea3ff) Thanks [@ayden94](https://github.com/ayden94)! - Normalize malformed provider `inject` arrays, dependency wrappers, and `scope` values to structured `InvalidProviderError` failures during direct registration and module-graph compilation while preserving class `@Inject(...)` metadata fallback for omitted or `undefined` `inject` values.

- [#2648](https://github.com/fluojs/fluo/pull/2648) [`337c0e2`](https://github.com/fluojs/fluo/commit/337c0e2eeeabce3c4e6fa1749c6919f62a88d925) Thanks [@ayden94](https://github.com/ayden94)! - Restore the governed `Unreleased` changelog placeholder for foundation packages and preserve it when Changesets generates future package versions.

- Updated dependencies [[`d7e3a98`](https://github.com/fluojs/fluo/commit/d7e3a981e9edd6ec098af1827b2081c49c5197e7), [`337c0e2`](https://github.com/fluojs/fluo/commit/337c0e2eeeabce3c4e6fa1749c6919f62a88d925), [`ea78a19`](https://github.com/fluojs/fluo/commit/ea78a1985114392a1658509bd7132987dd289942), [`e8dd36e`](https://github.com/fluojs/fluo/commit/e8dd36e53e1be1bc96f69587cc7d3641ffdf3896)]:
  - @fluojs/core@1.1.0

## 1.1.0

### Minor Changes

- [#2053](https://github.com/fluojs/fluo/pull/2053) [`6bbbf6a`](https://github.com/fluojs/fluo/commit/6bbbf6addd0f626db3bd8b0ddb442ae8f33236e1) Thanks [@ayden94](https://github.com/ayden94)! - Add an explicit DI container resolution-state introspection seam for framework testing helpers, remove HTTP portability startup-log assertions from global console monkey-patching, cache Vitest workspace alias scans per repository root, and harden testing package documentation and regression coverage.

## 1.0.3

### Patch Changes

- [#1980](https://github.com/fluojs/fluo/pull/1980) [`0c6f149`](https://github.com/fluojs/fluo/commit/0c6f1497db78d1d6c8175206df0f1cb5d1bc74f8) Thanks [@ayden94](https://github.com/ayden94)! - Invalidate cached singleton and request-scope consumers when provider overrides replace one of their dependencies.

- Updated dependencies [[`d675879`](https://github.com/fluojs/fluo/commit/d675879e7401c248baff4576974bc519c2aa6629)]:
  - @fluojs/core@1.0.3

## 1.0.2

### Patch Changes

- [#1837](https://github.com/fluojs/fluo/pull/1837) [`01ea60e`](https://github.com/fluojs/fluo/commit/01ea60eff7a8d3b30509aff8aaf21649178a9fad) Thanks [@ayden94](https://github.com/ayden94)! - Invalidate already-materialized request-scope child caches when parent or root providers are overridden so request-scoped resolutions cannot reuse stale instances after an override.

- Updated dependencies [[`3aa93d9`](https://github.com/fluojs/fluo/commit/3aa93d9bbea28342f225b727f2ec0640acdf7986)]:
  - @fluojs/core@1.0.1

## 1.0.0

### Minor Changes

- 288a0b1: Validate DI provider object shapes during registration and prevent request scopes from owning implicit singleton multi-provider registrations.

  Migration: consumers that registered default-scope multi providers directly on a request container must move those registrations to the root container before calling `createRequestScope()`. If the multi provider is intentionally request-local, declare it with `scope: 'request'`/`Scope.REQUEST`, or replace the request-local set with `override()` so the ownership boundary is explicit.

### Patch Changes

- 33987e4: Fix documented `@Inject(forwardRef(...))` and `@Inject(optional(...))` TypeScript compatibility by sharing wrapper-aware injection token types across core decorators and DI helpers.
- 1d43614: Preserve DI shutdown progress when request-scope child disposal fails, aggregate child/root disposal failures, and reject singleton dependency graphs that reach request scope through transient or factory providers.
- 2159d4f: Preserve every replacement passed to a multi-provider `override()` call and align DI circular-dependency guidance with the runtime `forwardRef()` contract.
- f086fa5: Cache DI provider resolution plans so repeated resolves and request-scope checks avoid redundant provider graph traversal without caching transient or request-scoped instances.
- 33d51e1: Cache forwardRef token lookups and avoid extra singleton cache traversal work on repeated DI resolutions.
- 1911e11: Lazily materialize request-scope container tracking and caches so singleton-only request paths avoid the fixed request-scope lifecycle overhead while preserving request-local isolation and disposal behavior.
- 35f60fd: Skip HTTP request-scope container creation for singleton-only routes while preserving isolated request-scoped DI whenever a controller graph, middleware, guard, interceptor, observer, DTO converter, or custom binder may require it.
- Updated dependencies [4fdb48c]
- Updated dependencies [c5aebdf]
- Updated dependencies [33987e4]
- Updated dependencies [fa0ecca]
- Updated dependencies [aaab8c4]
  - @fluojs/core@1.0.0

## 1.0.0-beta.8

### Patch Changes

- [#1814](https://github.com/fluojs/fluo/pull/1814) [`33987e4`](https://github.com/fluojs/fluo/commit/33987e4b3168154b06693a5fbf062472e06ab157) Thanks [@ayden94](https://github.com/ayden94)! - Fix documented `@Inject(forwardRef(...))` and `@Inject(optional(...))` TypeScript compatibility by sharing wrapper-aware injection token types across core decorators and DI helpers.

- Updated dependencies [[`33987e4`](https://github.com/fluojs/fluo/commit/33987e4b3168154b06693a5fbf062472e06ab157)]:
  - @fluojs/core@1.0.0-beta.6

## 1.0.0-beta.7

### Patch Changes

- [#1633](https://github.com/fluojs/fluo/pull/1633) [`2159d4f`](https://github.com/fluojs/fluo/commit/2159d4f35993af7f5b6e056afd535a02d1831cab) Thanks [@ayden94](https://github.com/ayden94)! - Preserve every replacement passed to a multi-provider `override()` call and align DI circular-dependency guidance with the runtime `forwardRef()` contract.

- Updated dependencies [[`aaab8c4`](https://github.com/fluojs/fluo/commit/aaab8c440caddbf32e7657b859e36a238c7ea3f0)]:
  - @fluojs/core@1.0.0-beta.5

## 1.0.0-beta.6

### Patch Changes

- [#1502](https://github.com/fluojs/fluo/pull/1502) [`1d43614`](https://github.com/fluojs/fluo/commit/1d4361416e56ec935d67da096ba8b72d3886f7ee) Thanks [@ayden94](https://github.com/ayden94)! - Preserve DI shutdown progress when request-scope child disposal fails, aggregate child/root disposal failures, and reject singleton dependency graphs that reach request scope through transient or factory providers.

- [#1521](https://github.com/fluojs/fluo/pull/1521) [`f086fa5`](https://github.com/fluojs/fluo/commit/f086fa58827617bda8bdef50e0b694bd5e85dfaa) Thanks [@ayden94](https://github.com/ayden94)! - Cache DI provider resolution plans so repeated resolves and request-scope checks avoid redundant provider graph traversal without caching transient or request-scoped instances.

- Updated dependencies [[`c5aebdf`](https://github.com/fluojs/fluo/commit/c5aebdfe141bda72a6701516c48ace0f5caf5ee2)]:
  - @fluojs/core@1.0.0-beta.3

## 1.0.0-beta.5

### Patch Changes

- [#1458](https://github.com/fluojs/fluo/pull/1458) [`35f60fd`](https://github.com/fluojs/fluo/commit/35f60fd7dff3c1271e839f3a046b6c66fccbb08f) Thanks [@ayden94](https://github.com/ayden94)! - Skip HTTP request-scope container creation for singleton-only routes while preserving isolated request-scoped DI whenever a controller graph, middleware, guard, interceptor, observer, DTO converter, or custom binder may require it.

## 1.0.0-beta.4

### Patch Changes

- [#1436](https://github.com/fluojs/fluo/pull/1436) [`1911e11`](https://github.com/fluojs/fluo/commit/1911e110e7dbb5296238ccc0a2e167ed6f34df86) Thanks [@ayden94](https://github.com/ayden94)! - Lazily materialize request-scope container tracking and caches so singleton-only request paths avoid the fixed request-scope lifecycle overhead while preserving request-local isolation and disposal behavior.

## 1.0.0-beta.3

### Patch Changes

- [#1381](https://github.com/fluojs/fluo/pull/1381) [`33d51e1`](https://github.com/fluojs/fluo/commit/33d51e163b2fc6d2cf43b820a91d0b95ee552e75) Thanks [@ayden94](https://github.com/ayden94)! - Cache forwardRef token lookups and avoid extra singleton cache traversal work on repeated DI resolutions.

- Updated dependencies [[`fa0ecca`](https://github.com/fluojs/fluo/commit/fa0eccae6d31f2df5b759061c48b3973c141c440)]:
  - @fluojs/core@1.0.0-beta.2

## 1.0.0-beta.2

### Minor Changes

- [#1351](https://github.com/fluojs/fluo/pull/1351) [`288a0b1`](https://github.com/fluojs/fluo/commit/288a0b1a9a7ee26fd94a1ff66d20390ec94cfd06) Thanks [@ayden94](https://github.com/ayden94)! - Validate DI provider object shapes during registration and prevent request scopes from owning implicit singleton multi-provider registrations.

  Migration: consumers that registered default-scope multi providers directly on a request container must move those registrations to the root container before calling `createRequestScope()`. If the multi provider is intentionally request-local, declare it with `scope: 'request'`/`Scope.REQUEST`, or replace the request-local set with `override()` so the ownership boundary is explicit.
