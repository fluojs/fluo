# @fluojs/prisma

## [Unreleased]

## 3.0.0

### Major Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

- [#4352](https://github.com/fluojs/fluo/pull/4352) [`1bdd6be`](https://github.com/fluojs/fluo/commit/1bdd6becdb77881f29e05b3d94fe79a56fccc17a) Thanks [@ayden94](https://github.com/ayden94)! - Reject duplicate Prisma module registrations during application bootstrap, before running any Prisma registration factory or connection lifecycle hook. Previously, the general DI default warned and only the last provider participated in the Prisma lifecycle. The general DI policy is unchanged, but `warn` and `ignore` no longer let conflicting Prisma registrations boot.

  Migration: Keep at most one unnamed registration per app. Share the module returned by one registration when features use the same client. For each extra client, set a unique top-level `name` after trimming (alongside `useFactory` for `forRootAsync`) and pass it to the matching `getPrismaServiceToken`, `getPrismaClientToken`, and `getPrismaOptionsToken` helpers. See the [migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-prisma-registration.md#resolve-duplicate-registrations) and its [Korean companion](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-prisma-registration.ko.md#중복-등록-정리).

### Patch Changes

- [#4758](https://github.com/fluojs/fluo/pull/4758) [`56bdbf6`](https://github.com/fluojs/fluo/commit/56bdbf6ec8f2791a53f54827ac3fea5e5e6ccb1d) Thanks [@ayden94](https://github.com/ayden94)! - Remove the package-wide Node installation requirement from shared entry points. The supported Node range remains `>=24.0.0 <27`. GraphQL server and WebSocket support, TCP networking, Prisma transaction context and real listener tests retain their host requirements. Install Vitest explicitly when using `@fluojs/testing/mock`.

- [#4222](https://github.com/fluojs/fluo/pull/4222) [`501e133`](https://github.com/fluojs/fluo/commit/501e133a5a55d75e2c9df57333d5fedb14d1617b) Thanks [@ayden94](https://github.com/ayden94)! - Document the public `PRISMA_OPTIONS` runtime option shape as `{ strictTransactions: boolean; rollbackObserver?: TransactionRollbackObserver }` in the Prisma package README (EN/KO) and the docs package guide. A registered rollback observer is exposed by reference and the key is omitted when no observer is registered, including through `getPrismaOptionsToken(name?)` named registrations. Add Vitest regressions that resolve the default and named options tokens through `forRoot`/`forRootAsync`, verify observer reference identity, own-key omission, the limited public own-key set, explicit `strictTransactions` preservation, and per-registration observer isolation.

- [#4295](https://github.com/fluojs/fluo/pull/4295) [`0058c45`](https://github.com/fluojs/fluo/commit/0058c453fbbdbb7279dd1e89483d1cd0bc1ee1fa) Thanks [@ayden94](https://github.com/ayden94)! - Share a single Prisma connection attempt across concurrent initialization calls. Shutdown waits for that attempt to finish before disconnecting, and initialization no longer reconnects an already initialized or shutting-down service.

- [#4227](https://github.com/fluojs/fluo/pull/4227) [`582171e`](https://github.com/fluojs/fluo/commit/582171e97b94c201bfd9a10cd23bbc3630f238aa) Thanks [@ayden94](https://github.com/ayden94)! - Keep non-strict `requestTransaction(...)` fallback tracking tied to the real callback settlement during shutdown. When the registered client has no native `$transaction` runner, cancellation still rejects the caller immediately, but the request stays tracked until the actual callback completes or rejects, so `details.activeRequestTransactions` holds above zero and `$disconnect()` no longer races an in-flight fallback callback.

- [#4230](https://github.com/fluojs/fluo/pull/4230) [`8d85512`](https://github.com/fluojs/fluo/commit/8d85512e23be52f2fbfed650080f2960eb85bd7f) Thanks [@ayden94](https://github.com/ayden94)! - Apply the package owner capability check to `@Transaction` decorators invoked with only `requireAfterCommit: true`. A target that supplies `transaction` and a callable `afterCommit` but is not a compatible same-realm package owner (missing owner/version marker or incomplete consumed surface) is now rejected with `AfterCommitCapabilityError` before the target runner, the decorated method, or any hook executes, restoring the documented capability preflight. Omitting the requirement or passing `requireAfterCommit: false` keeps the legacy allowed path, native option positions, and fail-open behavior unchanged, and `shouldRollback` keeps its existing `TransactionRollbackCapabilityError` priority.

- [#4870](https://github.com/fluojs/fluo/pull/4870) [`63453a4`](https://github.com/fluojs/fluo/commit/63453a4a9e8d6dbd462841e1d646837a2d46659d) Thanks [@ayden94](https://github.com/ayden94)! - Standardize formatting across Persistence, Prisma, and Drizzle without changing public types or transaction behavior, including cancellation, rollback, and after-commit ordering.

- [#4854](https://github.com/fluojs/fluo/pull/4854) [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared release build artifact acquisition script without changing artifact provenance checks, retry behavior, or cleanup.

- [#4853](https://github.com/fluojs/fluo/pull/4853) [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared Babel configuration and workspace build scripts without changing preset order, package build order, or public behavior.

- [#4788](https://github.com/fluojs/fluo/pull/4788) [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd) Thanks [@ayden94](https://github.com/ayden94)! - Reorganize the English and Korean package READMEs around installation, first use, and key limitations. Follow the linked package guides and references for detailed API and lifecycle contracts. No runtime behavior or public exports change.

- [#4498](https://github.com/fluojs/fluo/pull/4498) [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a) Thanks [@ayden94](https://github.com/ayden94)! - Streamline the English and Korean package READMEs by linking existing detailed operational guidance and reference material, while retaining public usage examples, contract summaries, and existing API behavior.

- [#4946](https://github.com/fluojs/fluo/pull/4946) [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd) Thanks [@ayden94](https://github.com/ayden94)! - Build packages with pnpm 12.31.0 and the existing dependency resolutions. This changes the release toolchain, not the package manager required by applications.

- [#4205](https://github.com/fluojs/fluo/pull/4205) [`74672b8`](https://github.com/fluojs/fluo/commit/74672b88ae81e4425518dd84288a4a46e0b9e4be) Thanks [@ayden94](https://github.com/ayden94)! - Reject `@Transaction()` accessors that return `null` or `undefined` before any transaction runner or decorated method body starts. The decorator no longer falls back to automatic single-target discovery when an explicit accessor is empty, so another registered Prisma client is never selected implicitly. That fallback was undocumented; consumers that relied on it must update their accessor to return the intended registered Prisma service.

- [#4225](https://github.com/fluojs/fluo/pull/4225) [`67c7426`](https://github.com/fluojs/fluo/commit/67c74265bb177b6652c79744932eec585968dfac) Thanks [@ayden94](https://github.com/ayden94)! - Correct the ALS-unavailable transaction and readiness documentation: native Prisma transaction runners require ALS, while clients without a native runner can execute callbacks directly in non-strict mode without rollback or after-commit capability requirements. After initialization, that non-transactional path remains ready even when the transaction context is unavailable. Runtime behavior and public APIs are unchanged.

- [#4309](https://github.com/fluojs/fluo/pull/4309) [`4eae1bc`](https://github.com/fluojs/fluo/commit/4eae1bcfd9fe0db90b6ed608cf58969a6f4acc6d) Thanks [@ayden94](https://github.com/ayden94)! - Clean up Prisma adapter transactions acquired but rejected by the rollback observer before application work starts. Preserve the capability inspection failure alongside any native rollback or cleanup failures so callers can diagnose each cause.

- [#4217](https://github.com/fluojs/fluo/pull/4217) [`44d7d68`](https://github.com/fluojs/fluo/commit/44d7d68497d4c2013ace9dcafdf185ba67f92c4e) Thanks [@ayden94](https://github.com/ayden94)! - Store the Prisma wrapper's internal transaction option state under a symbol-keyed property instead of the facade's `serviceOptions` name. A generated Prisma delegate named `serviceOptions` now routes through the module-owned facade to the root client outside transaction boundaries and to the active transaction client inside them, matching `current()`, while public wrapper methods keep their existing priority and internal `strictTransactions`/rollback-observer handling is unchanged.

- [#4223](https://github.com/fluojs/fluo/pull/4223) [`9f05606`](https://github.com/fluojs/fluo/commit/9f0560690a54e325b4eb90d0a156c5a751f0868b) Thanks [@ayden94](https://github.com/ayden94)! - Fix the English and Korean checkout examples to bind the request body DTO before opening the request transaction and document the application-owned orders service.

- [#4298](https://github.com/fluojs/fluo/pull/4298) [`56e25f9`](https://github.com/fluojs/fluo/commit/56e25f9a8aadabcd9e8f9560903999bcfa8a5248) Thanks [@ayden94](https://github.com/ayden94)! - Reject a third `Transaction` argument without an accessor function in strict TypeScript and at decorator creation, before the method body runs. Put boundary policy in the second argument for compatibility calls, or use `Transaction(accessor, nativeOptions, boundary)`.

  This is a patch defect fix: all documented working call forms keep their behavior; the rejected form previously discarded policy silently.

- Updated dependencies [[`87b37b5`](https://github.com/fluojs/fluo/commit/87b37b5b33c15fea5197ed6c635d0e11cbe03b70), [`c7d8153`](https://github.com/fluojs/fluo/commit/c7d8153fce0974fad55423591374ba41ac58ed36), [`59e9955`](https://github.com/fluojs/fluo/commit/59e995560248a19533e1d0e4d58cf10ed57555e1), [`54dced9`](https://github.com/fluojs/fluo/commit/54dced97e2c87646f0ff1f782dea360ac3393e88), [`81e5c81`](https://github.com/fluojs/fluo/commit/81e5c81e8587cc39f1ce9f009e74e03046d792ca), [`0292be2`](https://github.com/fluojs/fluo/commit/0292be25da54ccf22ac24feebc6b971822b59526), [`1271a87`](https://github.com/fluojs/fluo/commit/1271a87d1599cbd7ff85fe11dd20bb3aaddc1fbe), [`064609c`](https://github.com/fluojs/fluo/commit/064609ce31bf8aa8ed1eb9f1ae0852e67b2871ac), [`2a05748`](https://github.com/fluojs/fluo/commit/2a0574891d6de44b866b8ca337bf01d782bd5fde), [`ac7ce8d`](https://github.com/fluojs/fluo/commit/ac7ce8d09a0631ab993ca326a2680dd80fe30380), [`5b2a293`](https://github.com/fluojs/fluo/commit/5b2a293c49533e4f536c3328e255bf83df3c4c9d), [`8176057`](https://github.com/fluojs/fluo/commit/81760578073a569e15f9b370d97d337c9964b715), [`1fe212d`](https://github.com/fluojs/fluo/commit/1fe212d4b49e6e2d1ef577d6ee62962e6da5bafb), [`93f2213`](https://github.com/fluojs/fluo/commit/93f22136266b93238c8db6a11160949867ce97ba), [`0a4d31b`](https://github.com/fluojs/fluo/commit/0a4d31b029ee39d20c75aa1318ed3bdb0e8a2c2d), [`559fd2d`](https://github.com/fluojs/fluo/commit/559fd2df4c7a230a6bbdb4b89a23f1a5f8991f32), [`9e1c4e1`](https://github.com/fluojs/fluo/commit/9e1c4e1e2112cb881885aad4d6332837056f0056), [`feeb91d`](https://github.com/fluojs/fluo/commit/feeb91d0f4d1b4516feba377efb9e0546068ff72), [`8817120`](https://github.com/fluojs/fluo/commit/8817120f21180ced38dda95b9fbbfb1133bb2a82), [`8ca44e9`](https://github.com/fluojs/fluo/commit/8ca44e9534ff2e9aba274f16568790ca1541c4d2), [`c0e0cb7`](https://github.com/fluojs/fluo/commit/c0e0cb7e67f07752c554a811a1d04e9e0e8f4337), [`7c3ded4`](https://github.com/fluojs/fluo/commit/7c3ded4f98f96ff702d3cf6466ef2e158045883e), [`31082f9`](https://github.com/fluojs/fluo/commit/31082f9e405d90edfea1646c60536316614bf7d1), [`021afd7`](https://github.com/fluojs/fluo/commit/021afd76b8c48684c1e14f051412236bd5108357), [`d642f02`](https://github.com/fluojs/fluo/commit/d642f0281c34206b9684fe2bd116a9b230c29f0e), [`c28bf37`](https://github.com/fluojs/fluo/commit/c28bf37a82d62932b30138191e28451d5c2f3b5b), [`24646e5`](https://github.com/fluojs/fluo/commit/24646e5a87e1a85bc0b822e07f619f92800e0d3c), [`46f9b46`](https://github.com/fluojs/fluo/commit/46f9b46bf9780e956d36666bad2750f4f68d050f), [`bae15c5`](https://github.com/fluojs/fluo/commit/bae15c50cfb9f8ccaf2eaceebb7e87a80b399031), [`2deb5dd`](https://github.com/fluojs/fluo/commit/2deb5ddea68fcf5ea776253932f54e3740fca635), [`63453a4`](https://github.com/fluojs/fluo/commit/63453a4a9e8d6dbd462841e1d646837a2d46659d), [`a0992d4`](https://github.com/fluojs/fluo/commit/a0992d4039ea99543a9140194581ae82d8176499), [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e), [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf), [`8267465`](https://github.com/fluojs/fluo/commit/8267465b22c0daa6e23398e5afe4898d23a7ec69), [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b), [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd), [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a), [`fb64bc6`](https://github.com/fluojs/fluo/commit/fb64bc642a21b31dd80040971f1d0f3be03742ef), [`5396767`](https://github.com/fluojs/fluo/commit/5396767931116b2b0ec75eda77f6e39aab9a5c14), [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd), [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93), [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607), [`ab19f61`](https://github.com/fluojs/fluo/commit/ab19f610ec89c246a771f1664d1c8a780a696285), [`5148ced`](https://github.com/fluojs/fluo/commit/5148ced427a2037b3fbf1c7faba46f769a9304f7)]:
  - @fluojs/core@3.0.0
  - @fluojs/di@4.0.0
  - @fluojs/diagnostics@0.3.0
  - @fluojs/http@4.0.0
  - @fluojs/persistence@0.2.0

## 2.1.3

### Patch Changes

- [#3976](https://github.com/fluojs/fluo/pull/3976) [`8275806`](https://github.com/fluojs/fluo/commit/8275806112a3d836a4cbb4e1b4e4f11c3134503a) Thanks [@ayden94](https://github.com/ayden94)! - Preserve emitted declaration artifacts while validating packed Email and Prisma consumers during concurrent workspace builds.

- [#3929](https://github.com/fluojs/fluo/pull/3929) [`6320fdd`](https://github.com/fluojs/fluo/commit/6320fdd52f40a9c3d2e5dca3694e84c17a6e1dcf) Thanks [@ayden94](https://github.com/ayden94)! - Extract shared transaction contracts, Result rollback policy, hook settlement,
  and active request work into the independent portable `@fluojs/persistence`
  package. Existing core, runtime, and ORM public imports remain compatible and
  re-export the canonical constructors without wrappers. Driver observation and
  native transaction execution remain in their ORM packages.

- [#3970](https://github.com/fluojs/fluo/pull/3970) [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8) Thanks [@ayden94](https://github.com/ayden94)! - Clarify README prerequisites and distinguish application fragments from complete examples. Repair first-use examples, align English/Korean guidance and toolchain requirements, and separate deprecated Deno migration paths from new-project recommendations.

- [#3930](https://github.com/fluojs/fluo/pull/3930) [`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035) Thanks [@ayden94](https://github.com/ayden94)! - Introduce portable `@fluojs/diagnostics` as the single owner of shared platform status, graph, trace, timing and static/report/live data contracts and readers. Existing runtime, core/internal, Studio root and feature status imports remain compatible. Preserve wire version 1, legacy route normalization, validation/privacy behavior, typed status details, Node support and runtime resource/lifecycle ownership.

  Migration: existing imports and stored artifacts require no changes. New data-only consumers may install `@fluojs/diagnostics` instead of runtime or Studio implementation. Filters, Mermaid rendering and viewer APIs stay in `@fluojs/studio`; the previously removed `@fluojs/studio/contracts` subpath is not restored. See `docs/getting-started/migrate-diagnostics.md`.

- Updated dependencies [[`ce70426`](https://github.com/fluojs/fluo/commit/ce70426f3bf29430c4eb941f8e94baaf8f78d364), [`a719508`](https://github.com/fluojs/fluo/commit/a7195088aaaa787db909bcdb63e1fe31bf15bfa3), [`a34789a`](https://github.com/fluojs/fluo/commit/a34789af807b87f134feb66f756ab1242946bf05), [`00525a8`](https://github.com/fluojs/fluo/commit/00525a81b37166889cbf9d742d5a7cc0ca2b92ef), [`6320fdd`](https://github.com/fluojs/fluo/commit/6320fdd52f40a9c3d2e5dca3694e84c17a6e1dcf), [`63920ab`](https://github.com/fluojs/fluo/commit/63920ab592ec57e39c3155906b0068de26238b5a), [`adedc3a`](https://github.com/fluojs/fluo/commit/adedc3a1f4dcdfde8c9325d063ce36cfbb5f5d7e), [`985dcd0`](https://github.com/fluojs/fluo/commit/985dcd0e532bc63d59253bafc0a9bf8cf73781f6), [`942f673`](https://github.com/fluojs/fluo/commit/942f673d34d58a9093d7012253913aec9143ff45), [`8f7c69d`](https://github.com/fluojs/fluo/commit/8f7c69d3c0c50b8a0cbd6abff51dba4d08e67991), [`12c47ae`](https://github.com/fluojs/fluo/commit/12c47ae9a3da31bc6a6d336ccfc6f5f61d11674d), [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8), [`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035)]:
  - @fluojs/http@3.2.0
  - @fluojs/persistence@0.1.0
  - @fluojs/core@2.1.3
  - @fluojs/di@3.1.3
  - @fluojs/diagnostics@0.2.0

## 2.1.2

### Patch Changes

- [#3832](https://github.com/fluojs/fluo/pull/3832) [`862fb52`](https://github.com/fluojs/fluo/commit/862fb52acb2d2a67c4aa6667f93d8a7c4f82718d) Thanks [@ayden94](https://github.com/ayden94)! - Recognize complete, versioned owner capabilities from compatible duplicate package copies without sharing application, request, transaction, cache, catalog, or metrics state.

- [#3831](https://github.com/fluojs/fluo/pull/3831) [`f4b7257`](https://github.com/fluojs/fluo/commit/f4b72574ecf3f57ca22716fe334ce2a0629357f5) Thanks [@ayden94](https://github.com/ayden94)! - Make explicitly designated framework-owned public service classes resolve through compatible same-realm package copies while preserving named token isolation and existing module visibility rules.

- Updated dependencies [[`862fb52`](https://github.com/fluojs/fluo/commit/862fb52acb2d2a67c4aa6667f93d8a7c4f82718d), [`96a0180`](https://github.com/fluojs/fluo/commit/96a0180f00f14296e9961d703de2ede386a8489a), [`5ff6861`](https://github.com/fluojs/fluo/commit/5ff686131040d9b02fdc79cfc9da849e98bb4744), [`c8a2906`](https://github.com/fluojs/fluo/commit/c8a29069f758341f6b9103a3419c9a194d79a6fa), [`10b121f`](https://github.com/fluojs/fluo/commit/10b121fc044fa1e348dfd95af26798c65597a631), [`f4b7257`](https://github.com/fluojs/fluo/commit/f4b72574ecf3f57ca22716fe334ce2a0629357f5)]:
  - @fluojs/http@3.1.3
  - @fluojs/core@2.1.2
  - @fluojs/di@3.1.2

## 2.1.1

### Patch Changes

- [#3794](https://github.com/fluojs/fluo/pull/3794) [`5e37b00`](https://github.com/fluojs/fluo/commit/5e37b00bf59315ae17a942e7edd2fcd02815d0d2) Thanks [@ayden94](https://github.com/ayden94)! - Consolidate Prisma registration under `PrismaModule.forRoot(...)` and `PrismaModule.forRootAsync(...)`, with the module-owned `PrismaService` facade as the single injection path.

  **Breaking migration:** `PrismaService.createFacade(...)` and `PrismaTransactionInterceptor` are removed. Register Prisma through `PrismaModule`, inject `PrismaService` (typed as `PrismaServiceFacade<TClient>` where generated delegates are used), and replace interceptor registrations with an application-owned `requestTransaction(...)` boundary that forwards the request `AbortSignal`.

- [#3795](https://github.com/fluojs/fluo/pull/3795) [`78fed4b`](https://github.com/fluojs/fluo/commit/78fed4bf1fcfd8c6a00c616d87131ec7b92b1a92) Thanks [@ayden94](https://github.com/ayden94)! - Unify transaction boundary errors through `@fluojs/core`, so `AfterCommitError`,
  `AfterCommitCapabilityError`, and Result rollback errors retain one runtime identity
  when imported from any ORM package. Driver-specific rollback observers and Mongoose
  session-cleanup errors remain package-owned.

  Prisma now supports the canonical explicit-target form
  `@Transaction((self) => self.prisma, nativeOptions, boundary)`. Prisma and Drizzle
  normal usage should select the wrapper first, then pass driver-native options, then
  the Fluo boundary policy; Mongoose uses
  `@Transaction((self) => self.conn, boundary)` because it has no decorator-native
  options. Existing no-argument discovery remains only as legacy single-target
  compatibility. Migrate it to an accessor before registering another database or ORM
  to prevent selecting the wrong transaction owner.

- Updated dependencies [[`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`e0b559c`](https://github.com/fluojs/fluo/commit/e0b559c0e481c48917386e23f0a09af0532cbb1b), [`4617a9c`](https://github.com/fluojs/fluo/commit/4617a9c0097281603d6fb5ce97a60941b2f310d4), [`78fed4b`](https://github.com/fluojs/fluo/commit/78fed4bf1fcfd8c6a00c616d87131ec7b92b1a92), [`0def58e`](https://github.com/fluojs/fluo/commit/0def58eec9c7cd78a260d80c3e7faa85fd7e7711), [`30e2295`](https://github.com/fluojs/fluo/commit/30e229563ce56fe20b82fd978883d248f57acd66), [`5ad001e`](https://github.com/fluojs/fluo/commit/5ad001ecf0bb091a1447930ede22be2e0a17078a), [`7b20f50`](https://github.com/fluojs/fluo/commit/7b20f5038f19c4d3910c5fd0bcdfdad0d5fec686)]:
  - @fluojs/core@2.1.1
  - @fluojs/di@3.1.1
  - @fluojs/http@3.1.1

## 2.1.0

### Minor Changes

- [#3728](https://github.com/fluojs/fluo/pull/3728) [`083858d`](https://github.com/fluojs/fluo/commit/083858dd458827b28f43e73d31fa8b1cc1bafbe6) Thanks [@ayden94](https://github.com/ayden94)! - Add `afterCommit(callback)` to the Prisma, Drizzle, and Mongoose wrappers for
  cache invalidation and other in-process work after a successful native commit.
  Export `AfterCommitCallback`, `TransactionBoundaryOptions`,
  `AfterCommitCapabilityError`, and `AfterCommitError`. Transaction and request
  boundaries and their decorators accept Fluo boundary options after their existing
  arguments. Opt into `{ requireAfterCommit: true }` to reject unsupported native
  commit capability before the user callback without changing legacy native options,
  transaction defaults, or fail-open fallback.

  Callback registration scopes close before native commit begins. Hooks drain
  sequentially in registration order outside the ended transaction
  context, with nested boundaries sharing the owning queue and Mongoose callback
  retries retaining only the final successful attempt's queue. Shutdown awaits
  drain. Registration without an open supported native scope is rejected.
  All hooks settle even after failures; `AfterCommitError` reports
  `committed: true`, every FIFO result, and all failure reasons. Do not retry the
  already-committed database write after this error.

  Mongoose also exports `AfterCommitCleanupError`, a separate direct subclass of
  `AggregateError`, for manual `endSession()` failure after confirmed commit when
  hooks are registered or `requireAfterCommit: true` is required by a root or nested
  boundary. It still attempts all hooks outside the ended context, reports `committed: true`
  and the cleanup failure as `cause`, keeps `results` limited to FIFO hook outcomes,
  and orders `errors` as the cleanup failure followed by rejected hook reasons.
  Handle it separately from `AfterCommitError` without retrying the database write.
  Legacy boundaries with no hooks and no opt-in preserve raw cleanup error identity
  and the existing request cancellation `AbortError`.

  Document bilingual consumer examples and the shared transaction contract.
  This does not track external raw-client transactions or Redis commits, provide
  DB+Redis atomicity, or guarantee durable outbox delivery or crash/network
  exactly-once execution.

- [#3731](https://github.com/fluojs/fluo/pull/3731) [`f4e5710`](https://github.com/fluojs/fluo/commit/f4e571025f92e0940394a01a6f62a9858e4e52e4) Thanks [@ayden94](https://github.com/ayden94)! - Add a typed `shouldRollback(value)` predicate to the existing, separate
  `TransactionBoundaryOptions<T>` for Prisma, Drizzle, and Mongoose transactions,
  request transactions, and service decorators. Without this explicit opt-in,
  arbitrary resolved values and caught nested exceptions keep their existing
  behavior.

  A root value rejected by its predicate is returned unchanged only after the
  native rollback is positively confirmed. Register the paired `rollbackObserver`
  from `createPrismaRollbackObserver`, `createDrizzleRollbackObserver`, or
  `createMongooseRollbackObserver` in Fluo runtime/module options. These public
  driver capabilities observe Prisma adapter-pg SQL rollback plus cleanup,
  node-postgres rollback plus pooled release, and correlated Mongo abort command
  acknowledgements. Missing capability rejects before callbacks; insufficient
  evidence throws `TransactionRollbackUnconfirmedError`, never a normal Result.
  Driver-hidden rollback errors, commit errors, and observed cleanup failures are
  not converted into normal Results. Opaque preconstructed Prisma clients, other
  drivers without verified observation, and monitoring-disabled Mongo clients do
  not implicitly acquire this capability. An opted-in nested failure marks
  the shared owner rollback-only. If the outer callback ignores it or returns
  success, the boundary rejects with the new `TransactionRollbackOnlyError`, whose
  `result` identifies the first rejected nested value. An outer predicate that
  rejects its own result instead returns that original outer failure after rollback.

  Rollback discards all afterCommit hooks, and native callback retries isolate
  policy state and hooks by attempt. Unsupported fail-open boundaries and legacy
  decorator targets reject with `TransactionRollbackCapabilityError` before user
  work. Native transaction options remain separate, and Mongoose gains no native
  options overload. External raw transactions, Redis MULTI/EXEC, savepoints, and
  distributed atomicity remain outside this API.

### Patch Changes

- Updated dependencies [[`e65604b`](https://github.com/fluojs/fluo/commit/e65604be0e7c1f13f9193761e2196eda8756bf90), [`493b3da`](https://github.com/fluojs/fluo/commit/493b3dacafc247a81193ecfb6bf23387f71358d1), [`3c715d4`](https://github.com/fluojs/fluo/commit/3c715d467b9c587839c863a98a46b8d7b09318bb), [`b90fba6`](https://github.com/fluojs/fluo/commit/b90fba6836b64160c9c903500a9b5832f7c0427d)]:
  - @fluojs/http@3.1.0
  - @fluojs/core@2.1.0
  - @fluojs/di@3.1.0

## 2.0.0

### Major Changes

- [#3696](https://github.com/fluojs/fluo/pull/3696) [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3) Thanks [@ayden94](https://github.com/ayden94)! - Prepare the coordinated Node.js 24 release with explicit major intent for every current stable public package and minor intent for @fluojs/react. React remains on 0.x; this is not a 1.0 graduation. Pending feature and fix Changesets contribute their notes to the same next release per package, not a second Vite or CLI release. No package versions or changelogs are generated in this preparation change.

  Node-bound packages and generated Node starters adopt the package-owned support range `>=24.0.0 <27`. Config's env-file, default `.env`, and watch features use that Node-only policy while its in-memory root stays portable. Preserve the eight package-wide engine omissions: config, email, i18n, platform-bun, platform-cloudflare-workers, platform-deno, react, and runtime.

  Migration: Node.js 20 and Node.js 22 support is removed. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before upgrading Fluo packages, then replace @fluojs/runtime/node imports with @fluojs/platform-nodejs and @fluojs/runtime/internal-node with @fluojs/platform-nodejs/internal. There is no compatibility shim. Reinstall dependencies and native addons, refresh the lockfile, and verify application startup and shutdown.

  Existing generated projects are not rewritten by a CLI upgrade. Adopt Vite ^8.2.2, Vitest and @vitest/coverage-v8 ^4.1.11 together, migrate build.rollupOptions to build.rolldownOptions, retain the separate Babel application/testing plugins, and remove the Babel ignore rule for src/\*_/_.test.ts. Node starters use node24 and @types/node ^24.0.0. The @fluojs/vite peer contract remains vite >=6.2.0; @fluojs/testing requires vitest ^4.1.11.

  Follow the [English migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.md) or [Korean migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.ko.md). Exact Node 24.0.0 and latest Node 26.x remain separate verification claims; latest Node 24.x owns release automation and Node 26 is never a publish runtime. Actual release and migration-document publication belong to the maintainer through the canonical Changesets workflow on main. This change does not claim publication; [#3169](https://github.com/fluojs/fluo/issues/3169) remains the release umbrella.

### Minor Changes

- [#3609](https://github.com/fluojs/fluo/pull/3609) [`17b943e`](https://github.com/fluojs/fluo/commit/17b943ec3ca550a832801f82687d490fa79eb68b) Thanks [@ayden94](https://github.com/ayden94)! - Expose active outer service and manual transaction boundaries through Prisma platform status snapshots.

- [#3613](https://github.com/fluojs/fluo/pull/3613) [`c378726`](https://github.com/fluojs/fluo/commit/c3787268fa10004e1dac8864dba3b43c01f6112c) Thanks [@ayden94](https://github.com/ayden94)! - Export reusable async module registration and platform status snapshot input contracts.

### Patch Changes

- [#3594](https://github.com/fluojs/fluo/pull/3594) [`583c7fc`](https://github.com/fluojs/fluo/commit/583c7fcb28ed127ced8ac05eff5bd81fce2c4eb6) Thanks [@ayden94](https://github.com/ayden94)! - Correct Prisma README examples to include their required explicit dependencies.

- [#3606](https://github.com/fluojs/fluo/pull/3606) [`eeb915e`](https://github.com/fluojs/fluo/commit/eeb915e9f65dba01e518ddb85c5928f39374b282) Thanks [@ayden94](https://github.com/ayden94)! - Avoid duplicate Prisma disconnects when application shutdown lifecycle hooks retry.

- [#3602](https://github.com/fluojs/fluo/pull/3602) [`3315deb`](https://github.com/fluojs/fluo/commit/3315debb05f38b69645a6c396192e4a5736958b0) Thanks [@ayden94](https://github.com/ayden94)! - Preserve the published Node.js 20+ support contract without inheriting `@fluojs/runtime`'s narrower engine range.

- [#3015](https://github.com/fluojs/fluo/pull/3015) [`6f421dc`](https://github.com/fluojs/fluo/commit/6f421dc9e8313948166b9bd8a70a68bdd2c1bae7) Thanks [@ayden94](https://github.com/ayden94)! - Serialize overlapping Prisma connect and shutdown transitions so a late `$connect()` completion cannot restore readiness or transaction admission, and `$disconnect()` waits for the connect attempt to settle.

- Updated dependencies [[`06c5c62`](https://github.com/fluojs/fluo/commit/06c5c620ae821fb4181ea019cb16d3756d1fa81a), [`903a56e`](https://github.com/fluojs/fluo/commit/903a56e1c081b5f939331cb1390aa1b7db7be192), [`c6b0af7`](https://github.com/fluojs/fluo/commit/c6b0af7926e1f94b36ead0ed2678dbd984790ac6), [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3), [`71b72d2`](https://github.com/fluojs/fluo/commit/71b72d2138e255740216d3a4a76c9a60e054ccbd), [`eb0ee7f`](https://github.com/fluojs/fluo/commit/eb0ee7fc97bb174607fa87f2deeb93ebd46d6340), [`23ca767`](https://github.com/fluojs/fluo/commit/23ca7678677b9dc492add364873b210e8d0a6317), [`6c927c1`](https://github.com/fluojs/fluo/commit/6c927c16e8e728f91583dc398444dfbab86befa3), [`3509d7c`](https://github.com/fluojs/fluo/commit/3509d7cc9307635580b377b77ca7151b8603a5d9), [`d5f38c2`](https://github.com/fluojs/fluo/commit/d5f38c2137a93f2f7bd5d268cadb629efc024c8d), [`8e191c2`](https://github.com/fluojs/fluo/commit/8e191c2c9664bf58b402875b7a40b02b5ade012e), [`81e4fb5`](https://github.com/fluojs/fluo/commit/81e4fb5743d83e286fc3d3dac6999ce281c2a9a3), [`6dbb83a`](https://github.com/fluojs/fluo/commit/6dbb83abe63ac413256778d31c803c21440a0e67), [`857ff80`](https://github.com/fluojs/fluo/commit/857ff80a7cd62f475a64853de9be17b8d1fe8604), [`9380550`](https://github.com/fluojs/fluo/commit/9380550c6986dd8af05896899c2b1c5814c7db79), [`0d130d5`](https://github.com/fluojs/fluo/commit/0d130d5210ee3b4a02811aedd4f86bcc06818a7d), [`deca575`](https://github.com/fluojs/fluo/commit/deca575cad1405fa7a45034fa4880ee7d1a808ea), [`790bef1`](https://github.com/fluojs/fluo/commit/790bef16538c17e081f7f1f1677b093e61ff695a), [`1ecaea2`](https://github.com/fluojs/fluo/commit/1ecaea2bfe3f9fa5c229fe5707e2b6c94378136b), [`b6343ea`](https://github.com/fluojs/fluo/commit/b6343ea89db7d7131aded2d3b829425046e70a1b), [`01aaf36`](https://github.com/fluojs/fluo/commit/01aaf368394bfab437eea90304b5e84c1ef2d406), [`a7cffb1`](https://github.com/fluojs/fluo/commit/a7cffb16d9f1ba4ad8eea4ffc7d751b2913dd51d), [`e161518`](https://github.com/fluojs/fluo/commit/e161518bba08151ba4f801409e6343e22f7c5dab), [`af7485d`](https://github.com/fluojs/fluo/commit/af7485d4c02cd262a99a89d7b130897a04c516a7), [`8354f8c`](https://github.com/fluojs/fluo/commit/8354f8cb3b038ff85948296e18bb97880a291389), [`2aef2a7`](https://github.com/fluojs/fluo/commit/2aef2a7cabe819e32b6bcc07ebc3ecbad34cc049), [`af24ce9`](https://github.com/fluojs/fluo/commit/af24ce9c5410ea16550f9dca280d005817674c6a), [`1e06150`](https://github.com/fluojs/fluo/commit/1e0615082fd6b9a449a20adeced131eeea856faf), [`44125db`](https://github.com/fluojs/fluo/commit/44125db098f68fc751bc5300c5abe7036a403736), [`50a22dd`](https://github.com/fluojs/fluo/commit/50a22dd22774eedfa4847e81d22f6cb592d2a30e), [`344d9bc`](https://github.com/fluojs/fluo/commit/344d9bc15c59ac45572eb63aa3d3c06858d19549), [`6e4272a`](https://github.com/fluojs/fluo/commit/6e4272afd17ea18177330a4e9de6d2745fb2d6d9), [`1ba9703`](https://github.com/fluojs/fluo/commit/1ba970357e404638f513a84a45da7358ea7384b4), [`fbc2d1b`](https://github.com/fluojs/fluo/commit/fbc2d1b76077079e325b30eca93f36d573f5093d), [`ac6e32c`](https://github.com/fluojs/fluo/commit/ac6e32c0e108e236800c497342d8e5e66b9175a9), [`152a25e`](https://github.com/fluojs/fluo/commit/152a25e986eaad51634c0ef77cbe2f12b86807c7), [`f8af8e3`](https://github.com/fluojs/fluo/commit/f8af8e36731378121835396025e3b847c66c10bb), [`605a0fc`](https://github.com/fluojs/fluo/commit/605a0fcd1194332d51694f7e59323c897fe5c566), [`2dc5ee8`](https://github.com/fluojs/fluo/commit/2dc5ee8771e4b6dfb24a740e44bae0000bee1409), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`29f2766`](https://github.com/fluojs/fluo/commit/29f2766eba394f50291b3413b85fd637286165c7), [`78b0a8f`](https://github.com/fluojs/fluo/commit/78b0a8fb59e69a4526f247211f0eb244f4a3abd2), [`1817f04`](https://github.com/fluojs/fluo/commit/1817f04a2629f05147faea76cd3615cf1cca28ac), [`7b61b03`](https://github.com/fluojs/fluo/commit/7b61b03239f2f4f7bc9692fbf430731798909317), [`19a1abe`](https://github.com/fluojs/fluo/commit/19a1abe728bda9dae7c2eb90b4174ca4e2b15cf8), [`b245fba`](https://github.com/fluojs/fluo/commit/b245fba06dcb7f9762c2ff15b674a6fac8d39758), [`cc3ea1c`](https://github.com/fluojs/fluo/commit/cc3ea1cc01292e7d91606cd11c1ae9937b431367), [`fc36262`](https://github.com/fluojs/fluo/commit/fc362629bac81234dc52fe1c50d3b717bbb9fbd9)]:
  - @fluojs/http@3.0.0
  - @fluojs/core@2.0.0
  - @fluojs/di@3.0.0

## 1.1.1

### Patch Changes

- [#2373](https://github.com/fluojs/fluo/pull/2373) [`f0bb1af`](https://github.com/fluojs/fluo/commit/f0bb1af6a46218762f40f76ec17b189e373ac34b) Thanks [@ayden94](https://github.com/ayden94)! - Harden default `@Transaction()` target resolution so it selects only branded Prisma service/facade handles, treats unavailable or throwing AsyncLocalStorage host lookups as a graceful unavailable transaction context, and documents the Node.js 20+ runtime boundary.

- [#2460](https://github.com/fluojs/fluo/pull/2460) [`220bf05`](https://github.com/fluojs/fluo/commit/220bf054272d0edb8b411da08f7b66b5ccfe92b0) Thanks [@ayden94](https://github.com/ayden94)! - Reject new outer manual `transaction(...)` and service `@Transaction()` boundaries after Prisma shutdown starts while preserving the existing drain-before-disconnect contract for already-open boundaries.

- [#2334](https://github.com/fluojs/fluo/pull/2334) [`39a38fc`](https://github.com/fluojs/fluo/commit/39a38fc064b149c176d81961ae5ee71d54fee2de) Thanks [@ayden94](https://github.com/ayden94)! - Preserve Prisma transaction boundaries during shutdown by draining active service/manual transactions before disconnect, and avoid binding `@Transaction()` to non-Prisma transaction-like host properties.

- [#2674](https://github.com/fluojs/fluo/pull/2674) [`71d83f1`](https://github.com/fluojs/fluo/commit/71d83f13c4264ceeaaba05111eb9e3f33c5ce371) Thanks [@ayden94](https://github.com/ayden94)! - Restore the governed `Unreleased` changelog placeholder for persistence packages and preserve it when Changesets generates future package versions.

- [#2659](https://github.com/fluojs/fluo/pull/2659) [`4781600`](https://github.com/fluojs/fluo/commit/47816000b85ac0c1c817ed2783736c5eed8387d2) Thanks [@ayden94](https://github.com/ayden94)! - Restore the deprecated Prisma and Mongoose transaction interceptor exports for 1.x compatibility while keeping service transactions and explicit request boundaries as the preferred migration path.

- Updated dependencies [[`3fafdff`](https://github.com/fluojs/fluo/commit/3fafdffe85fc15f542844b977d8ca40db5c58439), [`c3bc3d6`](https://github.com/fluojs/fluo/commit/c3bc3d6c45fd08d43dbd28eb0d87f780430d9caa), [`bfc2aeb`](https://github.com/fluojs/fluo/commit/bfc2aebb3a2dd03c2ce0509585bca4b5d78a5588), [`1261d96`](https://github.com/fluojs/fluo/commit/1261d96ecae66576fe26fae0a39f03458307e6a4), [`d7e3a98`](https://github.com/fluojs/fluo/commit/d7e3a981e9edd6ec098af1827b2081c49c5197e7), [`33fac0d`](https://github.com/fluojs/fluo/commit/33fac0de23de4e2585355c914bda0427c8eed100), [`e6d0c70`](https://github.com/fluojs/fluo/commit/e6d0c70868a520dd2a4379789dc5ccbfb1e01351), [`6f75ef9`](https://github.com/fluojs/fluo/commit/6f75ef9636e136459952d273a9a189ef0b8a7b67), [`2854c36`](https://github.com/fluojs/fluo/commit/2854c366d99c191eae3416e375b9db577711aaff), [`83e7a7d`](https://github.com/fluojs/fluo/commit/83e7a7ddf75812f88ab65ab280e4f5f94adea3ff), [`a951bc1`](https://github.com/fluojs/fluo/commit/a951bc195261331810bc8791df1041ab51d14ebb), [`337c0e2`](https://github.com/fluojs/fluo/commit/337c0e2eeeabce3c4e6fa1749c6919f62a88d925), [`ea78a19`](https://github.com/fluojs/fluo/commit/ea78a1985114392a1658509bd7132987dd289942), [`ccb11fa`](https://github.com/fluojs/fluo/commit/ccb11fab16cc3f8db4dd000ca609b0bf544b72c6), [`e8dd36e`](https://github.com/fluojs/fluo/commit/e8dd36e53e1be1bc96f69587cc7d3641ffdf3896)]:
  - @fluojs/runtime@2.0.0
  - @fluojs/di@2.0.0
  - @fluojs/http@2.0.0
  - @fluojs/core@1.1.0

## 1.1.0

### Minor Changes

- [#2089](https://github.com/fluojs/fluo/pull/2089) [`0e0348b`](https://github.com/fluojs/fluo/commit/0e0348b11ec2ad1e33b7aef26b3af40a3b5ac50d) Thanks [@ayden94](https://github.com/ayden94)! - Add a Prisma service `Transaction` decorator and current-less client delegate facade.

  Remove the previously exported `PrismaTransactionInterceptor`; use `@Transaction()` or explicit `requestTransaction()` boundaries instead.

### Patch Changes

- [#2123](https://github.com/fluojs/fluo/pull/2123) [`50b282f`](https://github.com/fluojs/fluo/commit/50b282f569b1a0b2d2dbf3822f8c5d3f78f37ed5) Thanks [@ayden94](https://github.com/ayden94)! - Expose a typed Prisma service facade for direct generated delegate calls and align Prisma documentation with the runtime facade contract.

- Updated dependencies [[`5d8fc23`](https://github.com/fluojs/fluo/commit/5d8fc23b199d4b617c6342f109c24e03970af9b4), [`2fa4902`](https://github.com/fluojs/fluo/commit/2fa490247c329d63d32e6ad8208de380490a0451), [`be3fb55`](https://github.com/fluojs/fluo/commit/be3fb55b02f9fcdae66db5efc29089e87ce409ed)]:
  - @fluojs/http@1.1.2
  - @fluojs/runtime@1.1.8

## 1.0.2

### Patch Changes

- [#2022](https://github.com/fluojs/fluo/pull/2022) [`d69612a`](https://github.com/fluojs/fluo/commit/d69612a2fb13b884eacc7a4ef04cd37bf215c7aa) Thanks [@ayden94](https://github.com/ayden94)! - Redact sensitive refresh-token backing store diagnostics in passport status surfaces and remove Prisma's static Node async-hooks import while preserving transaction context behavior where host AsyncLocalStorage is available. Prisma now rejects transaction boundaries and reports `transactionContext: 'unavailable'` instead of using a synchronous fallback that can lose context across async boundaries when the host cannot provide AsyncLocalStorage.

- [#2008](https://github.com/fluojs/fluo/pull/2008) [`225759e`](https://github.com/fluojs/fluo/commit/225759e3103d0e7581ceec93694980623c037a78) Thanks [@ayden94](https://github.com/ayden94)! - Tighten persistence module registration input validation and document strict transaction handling for Mongoose connection-level transaction boundaries.

- Updated dependencies [[`01db179`](https://github.com/fluojs/fluo/commit/01db1796ee7af744c2e222f0c20da1a6973e3b6b)]:
  - @fluojs/runtime@1.1.2

## 1.0.1

### Patch Changes

- [#1996](https://github.com/fluojs/fluo/pull/1996) [`6e92478`](https://github.com/fluojs/fluo/commit/6e924781c31d4be551ec3f3a9a196a07dc637940) Thanks [@ayden94](https://github.com/ayden94)! - Report Prisma created/pre-connect snapshots as not-ready, align nested request transaction tracking docs, and keep validation as a test-only dependency.

- Updated dependencies [[`d675879`](https://github.com/fluojs/fluo/commit/d675879e7401c248baff4576974bc519c2aa6629), [`0c6f149`](https://github.com/fluojs/fluo/commit/0c6f1497db78d1d6c8175206df0f1cb5d1bc74f8), [`494c6f6`](https://github.com/fluojs/fluo/commit/494c6f667e0487c149124b5af28a720f22cd9016), [`3dddc88`](https://github.com/fluojs/fluo/commit/3dddc88748bd3fac07cc059ff79b2995fe9292b0)]:
  - @fluojs/core@1.0.3
  - @fluojs/runtime@1.1.1
  - @fluojs/di@1.0.3
  - @fluojs/http@1.1.0

## 1.0.0

### Major Changes

- de78f42: Remove the `PrismaModule.forName` and `PrismaModule.forNameAsync` convenience aliases. Register named Prisma clients through `PrismaModule.forRoot({ name, ... })` or `PrismaModule.forRootAsync({ name, ... })` instead.

### Minor Changes

- ea08719: Add explicit named PrismaModule registrations so one fluo application container can safely resolve multiple Prisma clients with isolated service, client, and options tokens.
- dc8fff1: Standardize runtime module visibility options on `global?: boolean` across `forRoot` APIs, remove the legacy `isGlobal` spelling from config/cache-manager, and replace Redis named registration with `RedisModule.forRoot({ name, ... })`.

### Patch Changes

- 9f168b1: Ensure request-scoped transaction bookkeeping is released when Prisma transaction validation fails before the request transaction starts.
- 49c22da: Reject new request-scoped Prisma transactions after shutdown starts and keep nested request transaction cleanup visible until the outer manual transaction settles.
- b6f8754: Clarify public Prisma DI tokens versus internal normalized module tokens, and document the nested transaction option guard with regression coverage.
- Updated dependencies [01d5e65]
- Updated dependencies [4fdb48c]
- Updated dependencies [72462e3]
- Updated dependencies [da003a1]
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
- Updated dependencies [3f70169]
- Updated dependencies [1911e11]
- Updated dependencies [1b0a68a]
- Updated dependencies [aaab8c4]
- Updated dependencies [65a08db]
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
- Updated dependencies [8422e56]
  - @fluojs/http@1.0.0
  - @fluojs/core@1.0.0
  - @fluojs/runtime@1.0.0
  - @fluojs/di@1.0.0
  - @fluojs/validation@1.0.0

## 1.0.0-beta.6

### Patch Changes

- [#1816](https://github.com/fluojs/fluo/pull/1816) [`49c22da`](https://github.com/fluojs/fluo/commit/49c22da803c716abe637389b2cd8c07a05a4b931) Thanks [@ayden94](https://github.com/ayden94)! - Reject new request-scoped Prisma transactions after shutdown starts and keep nested request transaction cleanup visible until the outer manual transaction settles.

- Updated dependencies [[`33987e4`](https://github.com/fluojs/fluo/commit/33987e4b3168154b06693a5fbf062472e06ab157), [`45e0f1b`](https://github.com/fluojs/fluo/commit/45e0f1bf877ba69544d93094d9c54657ea941e74), [`7b50db8`](https://github.com/fluojs/fluo/commit/7b50db85e95e2341f82d006f1e665c2bbcebeaa5)]:
  - @fluojs/core@1.0.0-beta.6
  - @fluojs/di@1.0.0-beta.8
  - @fluojs/http@1.0.0-beta.11

## 1.0.0-beta.5

### Patch Changes

- [#1696](https://github.com/fluojs/fluo/pull/1696) [`9f168b1`](https://github.com/fluojs/fluo/commit/9f168b1121760b8e32faee34332cc4590008fdff) Thanks [@ayden94](https://github.com/ayden94)! - Ensure request-scoped transaction bookkeeping is released when Prisma transaction validation fails before the request transaction starts.

- [#1656](https://github.com/fluojs/fluo/pull/1656) [`b6f8754`](https://github.com/fluojs/fluo/commit/b6f8754e3d3247b29c412b5b5b20353ac60115a8) Thanks [@ayden94](https://github.com/ayden94)! - Clarify public Prisma DI tokens versus internal normalized module tokens, and document the nested transaction option guard with regression coverage.

- Updated dependencies [[`2159d4f`](https://github.com/fluojs/fluo/commit/2159d4f35993af7f5b6e056afd535a02d1831cab), [`b15ac1b`](https://github.com/fluojs/fluo/commit/b15ac1bacccf53b39862ef0243182107840e9a3a), [`aaab8c4`](https://github.com/fluojs/fluo/commit/aaab8c440caddbf32e7657b859e36a238c7ea3f0), [`65a08db`](https://github.com/fluojs/fluo/commit/65a08db23814e2234bf5739fecf04f710b02a996), [`b74832f`](https://github.com/fluojs/fluo/commit/b74832f7d3d17a7d0bb071dabcced291f3543f44), [`f0dce1f`](https://github.com/fluojs/fluo/commit/f0dce1f493688907e60b27701b6d7d664a352294), [`d3504c6`](https://github.com/fluojs/fluo/commit/d3504c6a822bdab95bb638852dba2d9b865fc34f)]:
  - @fluojs/di@1.0.0-beta.7
  - @fluojs/validation@1.0.0-beta.4
  - @fluojs/core@1.0.0-beta.5
  - @fluojs/runtime@1.0.0-beta.12

## 1.0.0-beta.4

### Major Changes

- [#1571](https://github.com/fluojs/fluo/pull/1571) [`de78f42`](https://github.com/fluojs/fluo/commit/de78f42839c54af97369c37e6fc1cc7985b9f5fb) Thanks [@ayden94](https://github.com/ayden94)! - Remove the `PrismaModule.forName` and `PrismaModule.forNameAsync` convenience aliases. Register named Prisma clients through `PrismaModule.forRoot({ name, ... })` or `PrismaModule.forRootAsync({ name, ... })` instead.

## 1.0.0-beta.3

### Minor Changes

- [#1568](https://github.com/fluojs/fluo/pull/1568) [`dc8fff1`](https://github.com/fluojs/fluo/commit/dc8fff11bc0880667cebba3aa808ed4e9eef1299) Thanks [@ayden94](https://github.com/ayden94)! - Standardize runtime module visibility options on `global?: boolean` across `forRoot` APIs, remove the legacy `isGlobal` spelling from config/cache-manager, and replace Redis named registration with `RedisModule.forRoot({ name, ... })`.

## 1.0.0-beta.2

### Minor Changes

- [#1421](https://github.com/fluojs/fluo/pull/1421) [`ea08719`](https://github.com/fluojs/fluo/commit/ea08719da615cf60bcd6d9ac848c0d19f8ac538a) Thanks [@ayden94](https://github.com/ayden94)! - Add explicit named PrismaModule registrations so one fluo application container can safely resolve multiple Prisma clients with isolated service, client, and options tokens.

### Patch Changes

- Updated dependencies [[`01d5e65`](https://github.com/fluojs/fluo/commit/01d5e65f053db99704d9cb30585c75b94dd38367), [`1911e11`](https://github.com/fluojs/fluo/commit/1911e110e7dbb5296238ccc0a2e167ed6f34df86), [`16420f9`](https://github.com/fluojs/fluo/commit/16420f9055ca885a459522625f8ff605f0b109b6), [`89f6379`](https://github.com/fluojs/fluo/commit/89f637935736c0fe9c52668a5b714c5c0e394af1), [`28ca2ef`](https://github.com/fluojs/fluo/commit/28ca2efb3d3464cc3573da5143924908146b459d)]:
  - @fluojs/http@1.0.0-beta.3
  - @fluojs/di@1.0.0-beta.4
  - @fluojs/runtime@1.0.0-beta.4
