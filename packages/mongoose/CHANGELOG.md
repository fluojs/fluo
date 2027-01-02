# @fluojs/mongoose

## [Unreleased]

## 3.0.0

### Major Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

### Patch Changes

- [#4013](https://github.com/fluojs/fluo/pull/4013) [`54dced9`](https://github.com/fluojs/fluo/commit/54dced97e2c87646f0ff1f782dea360ac3393e88) Thanks [@ayden94](https://github.com/ayden94)! - Move the shared provider lifecycle hook contracts to `@fluojs/core`. New code should import the five hook types from core; existing `@fluojs/runtime` type imports remain compatible through direct re-exports.

  The sixteen consumer packages listed above now reference core-owned lifecycle types in their shipped declarations. Hook signatures, execution order, signal delivery, failure cleanup, and resource ownership remain unchanged. Runtime continues to execute the hooks.

  The JWT change only updates a test import and does not require a release. NestJS `beforeApplicationShutdown` remains unsupported.

- [#4318](https://github.com/fluojs/fluo/pull/4318) [`bd8572e`](https://github.com/fluojs/fluo/commit/bd8572e9051304205c16bb0dd2b764893f8b4183) Thanks [@ayden94](https://github.com/ayden94)! - Keep nested request transactions tracked until their owning session settles. Manual and delegated transactions now wait for started nested request work before rolling back and cleaning up the session when the outer callback fails. Work in the nested request's context can still use the ambient session while the outer callback is open. Once the outer callback settles, only still-running nested request callbacks can use that session, and they cannot open a new transaction boundary during the wait.

- [#4216](https://github.com/fluojs/fluo/pull/4216) [`0b62911`](https://github.com/fluojs/fluo/commit/0b62911bef9f35aa1cfc62c63703f625ea667bc4) Thanks [@ayden94](https://github.com/ayden94)! - Restore delegated `connection.transaction(...)` session cleanup settlement ordering. The installed Mongoose peer fires `endSession()` from its transaction `finally` without awaiting the returned promise, so after-commit hooks and shutdown `dispose(connection)` could run before the peer-owned cleanup settled. Delegated boundaries now wait for that cleanup settlement before draining hooks and before active-session tracking ends, matching the documented manual-session guarantee without calling `endSession()` a second time or replacing the native delegate.

- [#4212](https://github.com/fluojs/fluo/pull/4212) [`2a2f604`](https://github.com/fluojs/fluo/commit/2a2f604d281abe2823b4a2d7354d23db715b0980) Thanks [@ayden94](https://github.com/ayden94)! - Preserve the input document's identity when `MongooseConnection.saveDocument()` succeeds, even if the native `save()` resolves to a different document. The helper waits for the native save to settle and continues to forward the ambient session, caller options, and original save errors.

- [#4209](https://github.com/fluojs/fluo/pull/4209) [`ef6749f`](https://github.com/fluojs/fluo/commit/ef6749f92415a80221979a69bb0ee2bb34a9fcab) Thanks [@ayden94](https://github.com/ayden94)! - Fix the English and Korean manual-session README examples to use a concrete native connection and narrow ambient sessions to native ClientSession values. The examples now compile with Mongoose public types, preserve active session identity, and reject incompatible sessions before executing a query.

- [#4224](https://github.com/fluojs/fluo/pull/4224) [`68ab28f`](https://github.com/fluojs/fluo/commit/68ab28fa762037241895f7a7cffc8ae947ba6e2e) Thanks [@ayden94](https://github.com/ayden94)! - Restore registration typing for concrete Mongoose connections whose only surface is `model(...)`. Such connections now satisfy `MongooseConnectionLike` directly, so `MongooseModule.forRoot(...)`, `MongooseModule.forRootAsync(...)`, and direct `MongooseConnection` construction accept them without empty-object fixtures or double type assertions while `current()` and `dispose(connection)` keep the concrete type. Runtime fail-open behavior, strict transaction rejection, and existing session-capable consumers are unchanged.

- [#4315](https://github.com/fluojs/fluo/pull/4315) [`11d2568`](https://github.com/fluojs/fluo/commit/11d25682903eacd841c0acc55d40046fabc3ab7e) Thanks [@ayden94](https://github.com/ayden94)! - Resolve the active session when invoking a supported operation on a retained model facade or method. Reusing it in a later transaction on the same wrapper uses that transaction's session; calls without an active session forward arguments unchanged.

- [#4319](https://github.com/fluojs/fluo/pull/4319) [`7c30207`](https://github.com/fluojs/fluo/commit/7c30207d898493c2bdb691defa1b26a61ecef4ff) Thanks [@ayden94](https://github.com/ayden94)! - Reject a top-level delegated `MongooseConnection.requestTransaction()` with an `AbortError` when its signal is already aborted, without starting the native transaction or calling application code. Cancellation after native startup retains the existing cleanup and drain behavior.

- [#4220](https://github.com/fluojs/fluo/pull/4220) [`bb58d1f`](https://github.com/fluojs/fluo/commit/bb58d1f263865a6e6cf21481c6a9fd68482d23ef) Thanks [@ayden94](https://github.com/ayden94)! - Accept callable Mongoose connections that return the observer's monitored client from `getClient()`, preserving the connection receiver and strict native rollback confirmation.

- [#4312](https://github.com/fluojs/fluo/pull/4312) [`d3bdb4c`](https://github.com/fluojs/fluo/commit/d3bdb4c0518dc6883dd7b99838e5b539027b93d0) Thanks [@ayden94](https://github.com/ayden94)! - Reject incomplete manual sessions before starting a native transaction or running the callback when `transaction()` or `requestTransaction()` requires after-commit support. End the acquired session once when possible and preserve the existing Result rollback capability error when both options require unsupported methods.

- [#4230](https://github.com/fluojs/fluo/pull/4230) [`8d85512`](https://github.com/fluojs/fluo/commit/8d85512e23be52f2fbfed650080f2960eb85bd7f) Thanks [@ayden94](https://github.com/ayden94)! - Apply the package owner capability check to `@Transaction` decorators invoked with only `requireAfterCommit: true`. A target that supplies `transaction` and a callable `afterCommit` but is not a compatible same-realm package owner (missing owner/version marker or incomplete consumed surface) is now rejected with `AfterCommitCapabilityError` before the target runner, the decorated method, or any hook executes, restoring the documented capability preflight. Omitting the requirement or passing `requireAfterCommit: false` keeps the legacy allowed path, native option positions, and fail-open behavior unchanged, and `shouldRollback` keeps its existing `TransactionRollbackCapabilityError` priority.

- [#4854](https://github.com/fluojs/fluo/pull/4854) [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared release build artifact acquisition script without changing artifact provenance checks, retry behavior, or cleanup.

- [#4871](https://github.com/fluojs/fluo/pull/4871) [`6bc36b2`](https://github.com/fluojs/fluo/commit/6bc36b24ee6a266ff08e7ecb744e6d15cf6af8d6) Thanks [@ayden94](https://github.com/ayden94)! - Format the Cache Manager, Mongoose, and Redis sources without changing public APIs, cache updates and expiration, transaction cleanup, or Redis client ownership.

- [#4853](https://github.com/fluojs/fluo/pull/4853) [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared Babel configuration and workspace build scripts without changing preset order, package build order, or public behavior.

- [#4788](https://github.com/fluojs/fluo/pull/4788) [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd) Thanks [@ayden94](https://github.com/ayden94)! - Reorganize the English and Korean package READMEs around installation, first use, and key limitations. Follow the linked package guides and references for detailed API and lifecycle contracts. No runtime behavior or public exports change.

- [#4498](https://github.com/fluojs/fluo/pull/4498) [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a) Thanks [@ayden94](https://github.com/ayden94)! - Streamline the English and Korean package READMEs by linking existing detailed operational guidance and reference material, while retaining public usage examples, contract summaries, and existing API behavior.

- [#4946](https://github.com/fluojs/fluo/pull/4946) [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd) Thanks [@ayden94](https://github.com/ayden94)! - Build packages with pnpm 12.31.0 and the existing dependency resolutions. This changes the release toolchain, not the package manager required by applications.

- Updated dependencies [[`87b37b5`](https://github.com/fluojs/fluo/commit/87b37b5b33c15fea5197ed6c635d0e11cbe03b70), [`c7d8153`](https://github.com/fluojs/fluo/commit/c7d8153fce0974fad55423591374ba41ac58ed36), [`59e9955`](https://github.com/fluojs/fluo/commit/59e995560248a19533e1d0e4d58cf10ed57555e1), [`54dced9`](https://github.com/fluojs/fluo/commit/54dced97e2c87646f0ff1f782dea360ac3393e88), [`81e5c81`](https://github.com/fluojs/fluo/commit/81e5c81e8587cc39f1ce9f009e74e03046d792ca), [`0292be2`](https://github.com/fluojs/fluo/commit/0292be25da54ccf22ac24feebc6b971822b59526), [`1271a87`](https://github.com/fluojs/fluo/commit/1271a87d1599cbd7ff85fe11dd20bb3aaddc1fbe), [`064609c`](https://github.com/fluojs/fluo/commit/064609ce31bf8aa8ed1eb9f1ae0852e67b2871ac), [`2a05748`](https://github.com/fluojs/fluo/commit/2a0574891d6de44b866b8ca337bf01d782bd5fde), [`ac7ce8d`](https://github.com/fluojs/fluo/commit/ac7ce8d09a0631ab993ca326a2680dd80fe30380), [`5b2a293`](https://github.com/fluojs/fluo/commit/5b2a293c49533e4f536c3328e255bf83df3c4c9d), [`8176057`](https://github.com/fluojs/fluo/commit/81760578073a569e15f9b370d97d337c9964b715), [`1fe212d`](https://github.com/fluojs/fluo/commit/1fe212d4b49e6e2d1ef577d6ee62962e6da5bafb), [`93f2213`](https://github.com/fluojs/fluo/commit/93f22136266b93238c8db6a11160949867ce97ba), [`0a4d31b`](https://github.com/fluojs/fluo/commit/0a4d31b029ee39d20c75aa1318ed3bdb0e8a2c2d), [`559fd2d`](https://github.com/fluojs/fluo/commit/559fd2df4c7a230a6bbdb4b89a23f1a5f8991f32), [`9e1c4e1`](https://github.com/fluojs/fluo/commit/9e1c4e1e2112cb881885aad4d6332837056f0056), [`feeb91d`](https://github.com/fluojs/fluo/commit/feeb91d0f4d1b4516feba377efb9e0546068ff72), [`8817120`](https://github.com/fluojs/fluo/commit/8817120f21180ced38dda95b9fbbfb1133bb2a82), [`8ca44e9`](https://github.com/fluojs/fluo/commit/8ca44e9534ff2e9aba274f16568790ca1541c4d2), [`c0e0cb7`](https://github.com/fluojs/fluo/commit/c0e0cb7e67f07752c554a811a1d04e9e0e8f4337), [`7c3ded4`](https://github.com/fluojs/fluo/commit/7c3ded4f98f96ff702d3cf6466ef2e158045883e), [`31082f9`](https://github.com/fluojs/fluo/commit/31082f9e405d90edfea1646c60536316614bf7d1), [`021afd7`](https://github.com/fluojs/fluo/commit/021afd76b8c48684c1e14f051412236bd5108357), [`d642f02`](https://github.com/fluojs/fluo/commit/d642f0281c34206b9684fe2bd116a9b230c29f0e), [`c28bf37`](https://github.com/fluojs/fluo/commit/c28bf37a82d62932b30138191e28451d5c2f3b5b), [`24646e5`](https://github.com/fluojs/fluo/commit/24646e5a87e1a85bc0b822e07f619f92800e0d3c), [`46f9b46`](https://github.com/fluojs/fluo/commit/46f9b46bf9780e956d36666bad2750f4f68d050f), [`bae15c5`](https://github.com/fluojs/fluo/commit/bae15c50cfb9f8ccaf2eaceebb7e87a80b399031), [`2deb5dd`](https://github.com/fluojs/fluo/commit/2deb5ddea68fcf5ea776253932f54e3740fca635), [`63453a4`](https://github.com/fluojs/fluo/commit/63453a4a9e8d6dbd462841e1d646837a2d46659d), [`a0992d4`](https://github.com/fluojs/fluo/commit/a0992d4039ea99543a9140194581ae82d8176499), [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e), [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf), [`8267465`](https://github.com/fluojs/fluo/commit/8267465b22c0daa6e23398e5afe4898d23a7ec69), [`ce71410`](https://github.com/fluojs/fluo/commit/ce71410291c388301c83c03dca4bee6347b0a5e7), [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b), [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd), [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a), [`fb64bc6`](https://github.com/fluojs/fluo/commit/fb64bc642a21b31dd80040971f1d0f3be03742ef), [`5396767`](https://github.com/fluojs/fluo/commit/5396767931116b2b0ec75eda77f6e39aab9a5c14), [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd), [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93), [`b1a5604`](https://github.com/fluojs/fluo/commit/b1a5604c7b7430d239342c15446c9da26df48ab4), [`73d14ba`](https://github.com/fluojs/fluo/commit/73d14ba7f2b1e32976a2578d2904861c939a277d), [`b9c267d`](https://github.com/fluojs/fluo/commit/b9c267d1bf609f5f6d720ac9888f45d93c274ab8), [`a300bde`](https://github.com/fluojs/fluo/commit/a300bde7122ba41c39c25e101bd485a115538505), [`abc2046`](https://github.com/fluojs/fluo/commit/abc2046f13836b6972b188b06598998706ff3416), [`8f80684`](https://github.com/fluojs/fluo/commit/8f80684659d786b6866c6ac852c3ba0e8274c79e), [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607), [`ab19f61`](https://github.com/fluojs/fluo/commit/ab19f610ec89c246a771f1664d1c8a780a696285), [`5148ced`](https://github.com/fluojs/fluo/commit/5148ced427a2037b3fbf1c7faba46f769a9304f7)]:
  - @fluojs/core@3.0.0
  - @fluojs/runtime@4.0.0
  - @fluojs/di@4.0.0
  - @fluojs/diagnostics@0.3.0
  - @fluojs/http@4.0.0
  - @fluojs/persistence@0.2.0

## 2.1.3

### Patch Changes

- [#3929](https://github.com/fluojs/fluo/pull/3929) [`6320fdd`](https://github.com/fluojs/fluo/commit/6320fdd52f40a9c3d2e5dca3694e84c17a6e1dcf) Thanks [@ayden94](https://github.com/ayden94)! - Extract shared transaction contracts, Result rollback policy, hook settlement,
  and active request work into the independent portable `@fluojs/persistence`
  package. Existing core, runtime, and ORM public imports remain compatible and
  re-export the canonical constructors without wrappers. Driver observation and
  native transaction execution remain in their ORM packages.

- [#3970](https://github.com/fluojs/fluo/pull/3970) [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8) Thanks [@ayden94](https://github.com/ayden94)! - Clarify README prerequisites and distinguish application fragments from complete examples. Repair first-use examples, align English/Korean guidance and toolchain requirements, and separate deprecated Deno migration paths from new-project recommendations.

- [#3930](https://github.com/fluojs/fluo/pull/3930) [`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035) Thanks [@ayden94](https://github.com/ayden94)! - Introduce portable `@fluojs/diagnostics` as the single owner of shared platform status, graph, trace, timing and static/report/live data contracts and readers. Existing runtime, core/internal, Studio root and feature status imports remain compatible. Preserve wire version 1, legacy route normalization, validation/privacy behavior, typed status details, Node support and runtime resource/lifecycle ownership.

  Migration: existing imports and stored artifacts require no changes. New data-only consumers may install `@fluojs/diagnostics` instead of runtime or Studio implementation. Filters, Mermaid rendering and viewer APIs stay in `@fluojs/studio`; the previously removed `@fluojs/studio/contracts` subpath is not restored. See `docs/getting-started/migrate-diagnostics.md`.

- Updated dependencies [[`364061e`](https://github.com/fluojs/fluo/commit/364061e43ae0e90e25b2fb71303ff60fa51976a2), [`ce70426`](https://github.com/fluojs/fluo/commit/ce70426f3bf29430c4eb941f8e94baaf8f78d364), [`a719508`](https://github.com/fluojs/fluo/commit/a7195088aaaa787db909bcdb63e1fe31bf15bfa3), [`a34789a`](https://github.com/fluojs/fluo/commit/a34789af807b87f134feb66f756ab1242946bf05), [`00525a8`](https://github.com/fluojs/fluo/commit/00525a81b37166889cbf9d742d5a7cc0ca2b92ef), [`6320fdd`](https://github.com/fluojs/fluo/commit/6320fdd52f40a9c3d2e5dca3694e84c17a6e1dcf), [`63920ab`](https://github.com/fluojs/fluo/commit/63920ab592ec57e39c3155906b0068de26238b5a), [`adedc3a`](https://github.com/fluojs/fluo/commit/adedc3a1f4dcdfde8c9325d063ce36cfbb5f5d7e), [`985dcd0`](https://github.com/fluojs/fluo/commit/985dcd0e532bc63d59253bafc0a9bf8cf73781f6), [`942f673`](https://github.com/fluojs/fluo/commit/942f673d34d58a9093d7012253913aec9143ff45), [`8f7c69d`](https://github.com/fluojs/fluo/commit/8f7c69d3c0c50b8a0cbd6abff51dba4d08e67991), [`12c47ae`](https://github.com/fluojs/fluo/commit/12c47ae9a3da31bc6a6d336ccfc6f5f61d11674d), [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8), [`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035)]:
  - @fluojs/runtime@3.1.3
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
  - @fluojs/runtime@3.1.2
  - @fluojs/core@2.1.2
  - @fluojs/di@3.1.2

## 2.1.1

### Patch Changes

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

- [#3792](https://github.com/fluojs/fluo/pull/3792) [`5889734`](https://github.com/fluojs/fluo/commit/588973406ab6bdf14899ae421c74c58231ca4012) Thanks [@ayden94](https://github.com/ayden94)! - Remove `createMongooseProviders()` and `MongooseTransactionInterceptor`.
  Register application-owned connections with `MongooseModule.forRoot()` or
  `MongooseModule.forRootAsync()`, inject `MongooseConnection`, and keep
  request-wide transaction interceptors application-owned by forwarding the
  request `AbortSignal` to `requestTransaction(...)`. Connection/session/model
  facade behavior and shutdown/disposal ordering are unchanged.
- Updated dependencies [[`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`e0b559c`](https://github.com/fluojs/fluo/commit/e0b559c0e481c48917386e23f0a09af0532cbb1b), [`4617a9c`](https://github.com/fluojs/fluo/commit/4617a9c0097281603d6fb5ce97a60941b2f310d4), [`ed57b76`](https://github.com/fluojs/fluo/commit/ed57b760ba6f73c38e5a91a77606e4e1c1af74ca), [`78fed4b`](https://github.com/fluojs/fluo/commit/78fed4bf1fcfd8c6a00c616d87131ec7b92b1a92), [`0def58e`](https://github.com/fluojs/fluo/commit/0def58eec9c7cd78a260d80c3e7faa85fd7e7711), [`30e2295`](https://github.com/fluojs/fluo/commit/30e229563ce56fe20b82fd978883d248f57acd66), [`5ad001e`](https://github.com/fluojs/fluo/commit/5ad001ecf0bb091a1447930ede22be2e0a17078a), [`7b20f50`](https://github.com/fluojs/fluo/commit/7b20f5038f19c4d3910c5fd0bcdfdad0d5fec686), [`146d6a0`](https://github.com/fluojs/fluo/commit/146d6a072e9027a83cb908905047be2f3334d049)]:
  - @fluojs/core@2.1.1
  - @fluojs/di@3.1.1
  - @fluojs/runtime@3.1.1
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
  - @fluojs/runtime@3.1.0
  - @fluojs/core@2.1.0
  - @fluojs/di@3.1.0

## 2.0.0

### Major Changes

- [#3696](https://github.com/fluojs/fluo/pull/3696) [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3) Thanks [@ayden94](https://github.com/ayden94)! - Prepare the coordinated Node.js 24 release with explicit major intent for every current stable public package and minor intent for @fluojs/react. React remains on 0.x; this is not a 1.0 graduation. Pending feature and fix Changesets contribute their notes to the same next release per package, not a second Vite or CLI release. No package versions or changelogs are generated in this preparation change.

  Node-bound packages and generated Node starters adopt the package-owned support range `>=24.0.0 <27`. Config's env-file, default `.env`, and watch features use that Node-only policy while its in-memory root stays portable. Preserve the eight package-wide engine omissions: config, email, i18n, platform-bun, platform-cloudflare-workers, platform-deno, react, and runtime.

  Migration: Node.js 20 and Node.js 22 support is removed. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before upgrading Fluo packages, then replace @fluojs/runtime/node imports with @fluojs/platform-nodejs and @fluojs/runtime/internal-node with @fluojs/platform-nodejs/internal. There is no compatibility shim. Reinstall dependencies and native addons, refresh the lockfile, and verify application startup and shutdown.

  Existing generated projects are not rewritten by a CLI upgrade. Adopt Vite ^8.2.2, Vitest and @vitest/coverage-v8 ^4.1.11 together, migrate build.rollupOptions to build.rolldownOptions, retain the separate Babel application/testing plugins, and remove the Babel ignore rule for src/\*_/_.test.ts. Node starters use node24 and @types/node ^24.0.0. The @fluojs/vite peer contract remains vite >=6.2.0; @fluojs/testing requires vitest ^4.1.11.

  Follow the [English migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.md) or [Korean migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.ko.md). Exact Node 24.0.0 and latest Node 26.x remain separate verification claims; latest Node 24.x owns release automation and Node 26 is never a publish runtime. Actual release and migration-document publication belong to the maintainer through the canonical Changesets workflow on main. This change does not claim publication; [#3169](https://github.com/fluojs/fluo/issues/3169) remains the release umbrella.

- [#3603](https://github.com/fluojs/fluo/pull/3603) [`746a853`](https://github.com/fluojs/fluo/commit/746a853d71ca7fc2903b8bccb9b4d9b35818f976) Thanks [@ayden94](https://github.com/ayden94)! - **Breaking change:** Node response `send()` now rejects when compression fails before the
  response commits. Dispatcher-managed requests recover with the standard JSON 500 envelope.

  Migration: Await and handle Node response `send()` rejections in adapter integrations. The
  fallback removes only the adapter-assigned default `Content-Type`, so its JSON envelope uses
  `application/json`; application-owned explicit `Content-Type` values remain unchanged.
  Node integration packages own their Node support contract; the portable runtime root has no package-wide Node engine. Node.js 20 and Node.js 22 support is removed; all Node.js versions below 24 and Node.js 27+ are unsupported. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before installing this coordinated release.

### Minor Changes

- [#3601](https://github.com/fluojs/fluo/pull/3601) [`c5eb4ef`](https://github.com/fluojs/fluo/commit/c5eb4efcf63f633711d2184964f3df80ee2ddbda) Thanks [@ayden94](https://github.com/ayden94)! - Add the opt-in `MongooseConnection.saveDocument(...)` helper for saving existing documents with the active transaction session.

### Patch Changes

- [#3590](https://github.com/fluojs/fluo/pull/3590) [`c33835d`](https://github.com/fluojs/fluo/commit/c33835d2a98b754b2248b9af73af4965822006fa) Thanks [@ayden94](https://github.com/ayden94)! - Preserve transaction shutdown ownership while a manual session is acquired and cleaned up.

- [#3593](https://github.com/fluojs/fluo/pull/3593) [`39a1352`](https://github.com/fluojs/fluo/commit/39a135290df25322801e99da9430da6643574240) Thanks [@ayden94](https://github.com/ayden94)! - Preserve zero-argument aggregate calls while attaching ambient transaction sessions.

- [#3596](https://github.com/fluojs/fluo/pull/3596) [`bb6029d`](https://github.com/fluojs/fluo/commit/bb6029d0586c6251d1ea019f1da249a81c2599b2) Thanks [@ayden94](https://github.com/ayden94)! - Correct Mongoose transaction and NestJS migration guidance, including explicit DI and transaction-target examples.

- [#3695](https://github.com/fluojs/fluo/pull/3695) [`cc3ea1c`](https://github.com/fluojs/fluo/commit/cc3ea1cc01292e7d91606cd11c1ae9937b431367) Thanks [@ayden94](https://github.com/ayden94)! - Make the runtime and config package boundaries truthful for edge consumers. `@fluojs/runtime` and `@fluojs/config` no longer publish package-wide Node engine requirements, while config's env-file, default `.env`, and watch features retain the executable `CONFIG_RUNTIME_UNAVAILABLE` guard on unsupported hosts.

  Migration: replace every `@fluojs/runtime/node` import with `@fluojs/platform-nodejs`, and replace every `@fluojs/runtime/internal-node` import with `@fluojs/platform-nodejs/internal`. Moved symbols retain their existing names; no compatibility shim remains on `@fluojs/runtime`. Express and Fastify now consume the Node integration seam from its platform-owned package.

- Updated dependencies [[`06c5c62`](https://github.com/fluojs/fluo/commit/06c5c620ae821fb4181ea019cb16d3756d1fa81a), [`903a56e`](https://github.com/fluojs/fluo/commit/903a56e1c081b5f939331cb1390aa1b7db7be192), [`c6b0af7`](https://github.com/fluojs/fluo/commit/c6b0af7926e1f94b36ead0ed2678dbd984790ac6), [`21866e5`](https://github.com/fluojs/fluo/commit/21866e5356eff74c95eeb8ce3785f44635726d58), [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3), [`71b72d2`](https://github.com/fluojs/fluo/commit/71b72d2138e255740216d3a4a76c9a60e054ccbd), [`296056b`](https://github.com/fluojs/fluo/commit/296056bcd9579be703da21a9eb6584698bef2b8b), [`520573c`](https://github.com/fluojs/fluo/commit/520573c4e0324962e31ae59a0ba2612aafbd9639), [`eb0ee7f`](https://github.com/fluojs/fluo/commit/eb0ee7fc97bb174607fa87f2deeb93ebd46d6340), [`45f8fbd`](https://github.com/fluojs/fluo/commit/45f8fbd8f5302558369eb6e9697e64c4ecd7e2a1), [`23ca767`](https://github.com/fluojs/fluo/commit/23ca7678677b9dc492add364873b210e8d0a6317), [`6c927c1`](https://github.com/fluojs/fluo/commit/6c927c16e8e728f91583dc398444dfbab86befa3), [`8cf4e8c`](https://github.com/fluojs/fluo/commit/8cf4e8cd19394918f0c642ad0d01a08932d1fb84), [`91c7b32`](https://github.com/fluojs/fluo/commit/91c7b3245b7d168b49eeff551be06998cb20b8cd), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`9b1c3ed`](https://github.com/fluojs/fluo/commit/9b1c3ed648e4c48c24384879cc587aedec1ba00e), [`3509d7c`](https://github.com/fluojs/fluo/commit/3509d7cc9307635580b377b77ca7151b8603a5d9), [`d5f38c2`](https://github.com/fluojs/fluo/commit/d5f38c2137a93f2f7bd5d268cadb629efc024c8d), [`8e191c2`](https://github.com/fluojs/fluo/commit/8e191c2c9664bf58b402875b7a40b02b5ade012e), [`be208de`](https://github.com/fluojs/fluo/commit/be208de88d953871463d5ec2e3bd1be026df5f32), [`81e4fb5`](https://github.com/fluojs/fluo/commit/81e4fb5743d83e286fc3d3dac6999ce281c2a9a3), [`6dbb83a`](https://github.com/fluojs/fluo/commit/6dbb83abe63ac413256778d31c803c21440a0e67), [`07ee78e`](https://github.com/fluojs/fluo/commit/07ee78ef2ace90727645896fd4cc78c083f6d438), [`8a54766`](https://github.com/fluojs/fluo/commit/8a547669f1fa2151aca018304fe1e833e3bc5230), [`8fef9fa`](https://github.com/fluojs/fluo/commit/8fef9fa22b82f6ca878c19eaae7b06c31cfb0573), [`857ff80`](https://github.com/fluojs/fluo/commit/857ff80a7cd62f475a64853de9be17b8d1fe8604), [`4ba6ca5`](https://github.com/fluojs/fluo/commit/4ba6ca596c86a6b04c130c7985f9bce264eff9fa), [`9380550`](https://github.com/fluojs/fluo/commit/9380550c6986dd8af05896899c2b1c5814c7db79), [`746a853`](https://github.com/fluojs/fluo/commit/746a853d71ca7fc2903b8bccb9b4d9b35818f976), [`5da3256`](https://github.com/fluojs/fluo/commit/5da325630b49718b9e1711f93287ebc40df145ea), [`0d130d5`](https://github.com/fluojs/fluo/commit/0d130d5210ee3b4a02811aedd4f86bcc06818a7d), [`3659e65`](https://github.com/fluojs/fluo/commit/3659e652400060a2a8171ebe520df40dd1466a58), [`deca575`](https://github.com/fluojs/fluo/commit/deca575cad1405fa7a45034fa4880ee7d1a808ea), [`b8e9bbd`](https://github.com/fluojs/fluo/commit/b8e9bbdfac77ac83ccbc250948cc6e13146f265c), [`790bef1`](https://github.com/fluojs/fluo/commit/790bef16538c17e081f7f1f1677b093e61ff695a), [`1ecaea2`](https://github.com/fluojs/fluo/commit/1ecaea2bfe3f9fa5c229fe5707e2b6c94378136b), [`b6343ea`](https://github.com/fluojs/fluo/commit/b6343ea89db7d7131aded2d3b829425046e70a1b), [`01aaf36`](https://github.com/fluojs/fluo/commit/01aaf368394bfab437eea90304b5e84c1ef2d406), [`e9971be`](https://github.com/fluojs/fluo/commit/e9971be5b0dc30acec10b86f0de128b202fb91a4), [`f6385dc`](https://github.com/fluojs/fluo/commit/f6385dc4623581f47efe8a95c45d4f8f274dc7c2), [`8e79be1`](https://github.com/fluojs/fluo/commit/8e79be1d5520e2144eb16bb40766f3619dfba6a9), [`a7cffb1`](https://github.com/fluojs/fluo/commit/a7cffb16d9f1ba4ad8eea4ffc7d751b2913dd51d), [`e161518`](https://github.com/fluojs/fluo/commit/e161518bba08151ba4f801409e6343e22f7c5dab), [`ba71ce7`](https://github.com/fluojs/fluo/commit/ba71ce75291c12846ebeae0b90d73fc908c71f33), [`26b1ae7`](https://github.com/fluojs/fluo/commit/26b1ae73a4901201094da154b63904091baba835), [`af7485d`](https://github.com/fluojs/fluo/commit/af7485d4c02cd262a99a89d7b130897a04c516a7), [`8131ce1`](https://github.com/fluojs/fluo/commit/8131ce135cbcef8ba3d9b2eb7628176ab850c36b), [`8354f8c`](https://github.com/fluojs/fluo/commit/8354f8cb3b038ff85948296e18bb97880a291389), [`95d8b23`](https://github.com/fluojs/fluo/commit/95d8b23c238cf6aa61fb89a3874a7f11d8434685), [`2aef2a7`](https://github.com/fluojs/fluo/commit/2aef2a7cabe819e32b6bcc07ebc3ecbad34cc049), [`af24ce9`](https://github.com/fluojs/fluo/commit/af24ce9c5410ea16550f9dca280d005817674c6a), [`1e06150`](https://github.com/fluojs/fluo/commit/1e0615082fd6b9a449a20adeced131eeea856faf), [`44125db`](https://github.com/fluojs/fluo/commit/44125db098f68fc751bc5300c5abe7036a403736), [`50a22dd`](https://github.com/fluojs/fluo/commit/50a22dd22774eedfa4847e81d22f6cb592d2a30e), [`344d9bc`](https://github.com/fluojs/fluo/commit/344d9bc15c59ac45572eb63aa3d3c06858d19549), [`a431f72`](https://github.com/fluojs/fluo/commit/a431f72580b8d94b643dcb94071d1bc903c00b88), [`6e4272a`](https://github.com/fluojs/fluo/commit/6e4272afd17ea18177330a4e9de6d2745fb2d6d9), [`1ba9703`](https://github.com/fluojs/fluo/commit/1ba970357e404638f513a84a45da7358ea7384b4), [`fbc2d1b`](https://github.com/fluojs/fluo/commit/fbc2d1b76077079e325b30eca93f36d573f5093d), [`ac6e32c`](https://github.com/fluojs/fluo/commit/ac6e32c0e108e236800c497342d8e5e66b9175a9), [`152a25e`](https://github.com/fluojs/fluo/commit/152a25e986eaad51634c0ef77cbe2f12b86807c7), [`f8af8e3`](https://github.com/fluojs/fluo/commit/f8af8e36731378121835396025e3b847c66c10bb), [`605a0fc`](https://github.com/fluojs/fluo/commit/605a0fcd1194332d51694f7e59323c897fe5c566), [`2dc5ee8`](https://github.com/fluojs/fluo/commit/2dc5ee8771e4b6dfb24a740e44bae0000bee1409), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`29f2766`](https://github.com/fluojs/fluo/commit/29f2766eba394f50291b3413b85fd637286165c7), [`acd28a9`](https://github.com/fluojs/fluo/commit/acd28a962b35f577890c47c9c535e4058f373846), [`78b0a8f`](https://github.com/fluojs/fluo/commit/78b0a8fb59e69a4526f247211f0eb244f4a3abd2), [`547c6d4`](https://github.com/fluojs/fluo/commit/547c6d4ff3328eab7423d32dd01a7f51ca979758), [`1817f04`](https://github.com/fluojs/fluo/commit/1817f04a2629f05147faea76cd3615cf1cca28ac), [`c7210fe`](https://github.com/fluojs/fluo/commit/c7210fed9b5883d5bee92863197c344ff6b6210c), [`fe84a43`](https://github.com/fluojs/fluo/commit/fe84a438fa1544365059be80955013cccb5389e5), [`7b61b03`](https://github.com/fluojs/fluo/commit/7b61b03239f2f4f7bc9692fbf430731798909317), [`19a1abe`](https://github.com/fluojs/fluo/commit/19a1abe728bda9dae7c2eb90b4174ca4e2b15cf8), [`68e03c4`](https://github.com/fluojs/fluo/commit/68e03c4b5702fa182317e9ea8413fe0557cd3617), [`b245fba`](https://github.com/fluojs/fluo/commit/b245fba06dcb7f9762c2ff15b674a6fac8d39758), [`cc3ea1c`](https://github.com/fluojs/fluo/commit/cc3ea1cc01292e7d91606cd11c1ae9937b431367), [`80505f3`](https://github.com/fluojs/fluo/commit/80505f388e3c96f4aaccc6d9b89975919827481c), [`fc36262`](https://github.com/fluojs/fluo/commit/fc362629bac81234dc52fe1c50d3b717bbb9fbd9)]:
  - @fluojs/http@3.0.0
  - @fluojs/runtime@3.0.0
  - @fluojs/core@2.0.0
  - @fluojs/di@3.0.0

## 1.1.1

### Patch Changes

- [#2663](https://github.com/fluojs/fluo/pull/2663) [`f358fef`](https://github.com/fluojs/fluo/commit/f358feff29b9ca440b2d83e7b6b141bfd478265c) Thanks [@ayden94](https://github.com/ayden94)! - Keep aborted request callbacks tracked through session and connection cleanup, forward positional `create()` documents without appending session options, and expose consumer-specializable model facade result types.

- [#2466](https://github.com/fluojs/fluo/pull/2466) [`388f4e7`](https://github.com/fluojs/fluo/commit/388f4e7a5d657364fe10c063c36d3e10dd962b71) Thanks [@ayden94](https://github.com/ayden94)! - Track fail-open manual `transaction(...)` callbacks during shutdown so `dispose(connection)` waits for direct execution to settle before closing application-owned resources.

- [#2341](https://github.com/fluojs/fluo/pull/2341) [`c9af8cf`](https://github.com/fluojs/fluo/commit/c9af8cf63cb0a2a2e9897b39cc508ad81ee0a759) Thanks [@ayden94](https://github.com/ayden94)! - Preserve nested request transaction tracking for ambient manual Mongoose transactions and avoid false session-conflict errors for projection/document fields named `session`.

- [#2674](https://github.com/fluojs/fluo/pull/2674) [`71d83f1`](https://github.com/fluojs/fluo/commit/71d83f13c4264ceeaaba05111eb9e3f33c5ce371) Thanks [@ayden94](https://github.com/ayden94)! - Restore the governed `Unreleased` changelog placeholder for persistence packages and preserve it when Changesets generates future package versions.

- [#2659](https://github.com/fluojs/fluo/pull/2659) [`4781600`](https://github.com/fluojs/fluo/commit/47816000b85ac0c1c817ed2783736c5eed8387d2) Thanks [@ayden94](https://github.com/ayden94)! - Restore the deprecated Prisma and Mongoose transaction interceptor exports for 1.x compatibility while keeping service transactions and explicit request boundaries as the preferred migration path.

- Updated dependencies [[`3fafdff`](https://github.com/fluojs/fluo/commit/3fafdffe85fc15f542844b977d8ca40db5c58439), [`c3bc3d6`](https://github.com/fluojs/fluo/commit/c3bc3d6c45fd08d43dbd28eb0d87f780430d9caa), [`bfc2aeb`](https://github.com/fluojs/fluo/commit/bfc2aebb3a2dd03c2ce0509585bca4b5d78a5588), [`1261d96`](https://github.com/fluojs/fluo/commit/1261d96ecae66576fe26fae0a39f03458307e6a4), [`d7e3a98`](https://github.com/fluojs/fluo/commit/d7e3a981e9edd6ec098af1827b2081c49c5197e7), [`33fac0d`](https://github.com/fluojs/fluo/commit/33fac0de23de4e2585355c914bda0427c8eed100), [`e6d0c70`](https://github.com/fluojs/fluo/commit/e6d0c70868a520dd2a4379789dc5ccbfb1e01351), [`6f75ef9`](https://github.com/fluojs/fluo/commit/6f75ef9636e136459952d273a9a189ef0b8a7b67), [`2854c36`](https://github.com/fluojs/fluo/commit/2854c366d99c191eae3416e375b9db577711aaff), [`83e7a7d`](https://github.com/fluojs/fluo/commit/83e7a7ddf75812f88ab65ab280e4f5f94adea3ff), [`a951bc1`](https://github.com/fluojs/fluo/commit/a951bc195261331810bc8791df1041ab51d14ebb), [`337c0e2`](https://github.com/fluojs/fluo/commit/337c0e2eeeabce3c4e6fa1749c6919f62a88d925), [`ea78a19`](https://github.com/fluojs/fluo/commit/ea78a1985114392a1658509bd7132987dd289942), [`ccb11fa`](https://github.com/fluojs/fluo/commit/ccb11fab16cc3f8db4dd000ca609b0bf544b72c6), [`e8dd36e`](https://github.com/fluojs/fluo/commit/e8dd36e53e1be1bc96f69587cc7d3641ffdf3896)]:
  - @fluojs/runtime@2.0.0
  - @fluojs/di@2.0.0
  - @fluojs/http@2.0.0
  - @fluojs/core@1.1.0

## 1.1.0

### Minor Changes

- [#2089](https://github.com/fluojs/fluo/pull/2089) [`e1ad29d`](https://github.com/fluojs/fluo/commit/e1ad29dfe7b5d976da852d652a9861ce8248aa7e) Thanks [@ayden94](https://github.com/ayden94)! - Add a Mongoose service `Transaction` decorator and conservative model auto-session facade.

  Remove the previously exported `MongooseTransactionInterceptor`; use `@Transaction()` or explicit `requestTransaction()` boundaries instead.

### Patch Changes

- [#2115](https://github.com/fluojs/fluo/pull/2115) [`08b07de`](https://github.com/fluojs/fluo/commit/08b07de6c5d93af078e1cf6f310e5f8049f53107) Thanks [@ayden94](https://github.com/ayden94)! - Fix Mongoose transaction shutdown ordering and model facade ownership so shutdown is checked before ambient manual transaction reuse, automatic model session injection stays scoped to `MongooseConnection.model(...)`, and raw Mongoose connection objects are not mutated.

- Updated dependencies [[`5d8fc23`](https://github.com/fluojs/fluo/commit/5d8fc23b199d4b617c6342f109c24e03970af9b4), [`2fa4902`](https://github.com/fluojs/fluo/commit/2fa490247c329d63d32e6ad8208de380490a0451), [`be3fb55`](https://github.com/fluojs/fluo/commit/be3fb55b02f9fcdae66db5efc29089e87ce409ed)]:
  - @fluojs/http@1.1.2
  - @fluojs/runtime@1.1.8

## 1.0.5

### Patch Changes

- [#2008](https://github.com/fluojs/fluo/pull/2008) [`225759e`](https://github.com/fluojs/fluo/commit/225759e3103d0e7581ceec93694980623c037a78) Thanks [@ayden94](https://github.com/ayden94)! - Tighten persistence module registration input validation and document strict transaction handling for Mongoose connection-level transaction boundaries.

- Updated dependencies [[`01db179`](https://github.com/fluojs/fluo/commit/01db1796ee7af744c2e222f0c20da1a6973e3b6b)]:
  - @fluojs/runtime@1.1.2

## 1.0.4

### Patch Changes

- [#1995](https://github.com/fluojs/fluo/pull/1995) [`7c65940`](https://github.com/fluojs/fluo/commit/7c659407460caff40b4b3868a9f58c6d425ea1b6) Thanks [@ayden94](https://github.com/ayden94)! - Track nested Mongoose request transaction boundaries during manual transactions and isolate async module factory results per application container.

- Updated dependencies [[`d675879`](https://github.com/fluojs/fluo/commit/d675879e7401c248baff4576974bc519c2aa6629), [`0c6f149`](https://github.com/fluojs/fluo/commit/0c6f1497db78d1d6c8175206df0f1cb5d1bc74f8), [`494c6f6`](https://github.com/fluojs/fluo/commit/494c6f667e0487c149124b5af28a720f22cd9016), [`3dddc88`](https://github.com/fluojs/fluo/commit/3dddc88748bd3fac07cc059ff79b2995fe9292b0)]:
  - @fluojs/core@1.0.3
  - @fluojs/runtime@1.1.1
  - @fluojs/di@1.0.3
  - @fluojs/http@1.1.0

## 1.0.3

### Patch Changes

- [#1927](https://github.com/fluojs/fluo/pull/1927) [`705f5df`](https://github.com/fluojs/fluo/commit/705f5df2b54f0318aaeedfa34c759d21392a082b) Thanks [@ayden94](https://github.com/ayden94)! - Export the documented async module options and platform status snapshot input types, and clarify that `createMongooseProviders(...)` is reserved for manual composition compatibility while `MongooseModule.forRoot(...)` / `forRootAsync(...)` remain the primary registration APIs.

## 1.0.1

### Patch Changes

- [#1841](https://github.com/fluojs/fluo/pull/1841) [`673c98f`](https://github.com/fluojs/fluo/commit/673c98f2f9b653fca4804f2dfe5f73e28c0feb12) Thanks [@ayden94](https://github.com/ayden94)! - Race Mongoose request transaction session acquisition and delegated `connection.transaction(...)` startup against request aborts, and reject new manual/request transaction boundaries once application shutdown begins.

- Updated dependencies [[`01ea60e`](https://github.com/fluojs/fluo/commit/01ea60eff7a8d3b30509aff8aaf21649178a9fad), [`5fa7b54`](https://github.com/fluojs/fluo/commit/5fa7b549e760cb6b1be82a7e7e7c1f7e011b0ea2), [`3aa93d9`](https://github.com/fluojs/fluo/commit/3aa93d9bbea28342f225b727f2ec0640acdf7986)]:
  - @fluojs/di@1.0.1
  - @fluojs/runtime@1.1.0
  - @fluojs/core@1.0.1

## 1.0.0

### Minor Changes

- dc8fff1: Standardize runtime module visibility options on `global?: boolean` across `forRoot` APIs, remove the legacy `isGlobal` spelling from config/cache-manager, and replace Redis named registration with `RedisModule.forRoot({ name, ... })`.

### Patch Changes

- adb52ec: Preserve Mongoose connection.transaction ambient session scope while tracking active sessions through shutdown so dispose hooks wait for transaction cleanup.
- 6280186: Document and preserve Mongoose request transaction shutdown lifecycle guarantees, including session cleanup before dispose and lifecycle status reporting while transactions drain.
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
- Updated dependencies [1dda8b5]
- Updated dependencies [3f70169]
- Updated dependencies [1911e11]
- Updated dependencies [1b0a68a]
- Updated dependencies [aaab8c4]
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
  - @fluojs/core@1.0.0
  - @fluojs/runtime@1.0.0
  - @fluojs/di@1.0.0

## 1.0.0-beta.4

### Patch Changes

- [#1634](https://github.com/fluojs/fluo/pull/1634) [`adb52ec`](https://github.com/fluojs/fluo/commit/adb52ec6bb684b87da9656f9cc8f3de208ff4ec9) Thanks [@ayden94](https://github.com/ayden94)! - Preserve Mongoose connection.transaction ambient session scope while tracking active sessions through shutdown so dispose hooks wait for transaction cleanup.

- Updated dependencies [[`2159d4f`](https://github.com/fluojs/fluo/commit/2159d4f35993af7f5b6e056afd535a02d1831cab), [`aaab8c4`](https://github.com/fluojs/fluo/commit/aaab8c440caddbf32e7657b859e36a238c7ea3f0), [`b74832f`](https://github.com/fluojs/fluo/commit/b74832f7d3d17a7d0bb071dabcced291f3543f44), [`f0dce1f`](https://github.com/fluojs/fluo/commit/f0dce1f493688907e60b27701b6d7d664a352294), [`d3504c6`](https://github.com/fluojs/fluo/commit/d3504c6a822bdab95bb638852dba2d9b865fc34f)]:
  - @fluojs/di@1.0.0-beta.7
  - @fluojs/core@1.0.0-beta.5
  - @fluojs/runtime@1.0.0-beta.12

## 1.0.0-beta.3

### Minor Changes

- [#1568](https://github.com/fluojs/fluo/pull/1568) [`dc8fff1`](https://github.com/fluojs/fluo/commit/dc8fff11bc0880667cebba3aa808ed4e9eef1299) Thanks [@ayden94](https://github.com/ayden94)! - Standardize runtime module visibility options on `global?: boolean` across `forRoot` APIs, remove the legacy `isGlobal` spelling from config/cache-manager, and replace Redis named registration with `RedisModule.forRoot({ name, ... })`.

## 1.0.0-beta.2

### Patch Changes

- [#1355](https://github.com/fluojs/fluo/pull/1355) [`6280186`](https://github.com/fluojs/fluo/commit/6280186a965bbfec4b83bfb3c9445726a32e7d15) Thanks [@ayden94](https://github.com/ayden94)! - Document and preserve Mongoose request transaction shutdown lifecycle guarantees, including session cleanup before dispose and lifecycle status reporting while transactions drain.

- Updated dependencies [[`288a0b1`](https://github.com/fluojs/fluo/commit/288a0b1a9a7ee26fd94a1ff66d20390ec94cfd06), [`4333cee`](https://github.com/fluojs/fluo/commit/4333cee59deefe0e96e96903e8a2681cd174761f)]:
  - @fluojs/di@1.0.0-beta.2
  - @fluojs/runtime@1.0.0-beta.2
