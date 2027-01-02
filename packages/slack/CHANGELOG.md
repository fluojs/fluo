# @fluojs/slack

## [Unreleased]

## 3.0.0

### Major Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

### Patch Changes

- [#4013](https://github.com/fluojs/fluo/pull/4013) [`54dced9`](https://github.com/fluojs/fluo/commit/54dced97e2c87646f0ff1f782dea360ac3393e88) Thanks [@ayden94](https://github.com/ayden94)! - Move the shared provider lifecycle hook contracts to `@fluojs/core`. New code should import the five hook types from core; existing `@fluojs/runtime` type imports remain compatible through direct re-exports.

  The sixteen consumer packages listed above now reference core-owned lifecycle types in their shipped declarations. Hook signatures, execution order, signal delivery, failure cleanup, and resource ownership remain unchanged. Runtime continues to execute the hooks.

  The JWT change only updates a test import and does not require a release. NestJS `beforeApplicationShutdown` remains unsupported.

- [#4854](https://github.com/fluojs/fluo/pull/4854) [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared release build artifact acquisition script without changing artifact provenance checks, retry behavior, or cleanup.

- [#4874](https://github.com/fluojs/fluo/pull/4874) [`863e3b3`](https://github.com/fluojs/fluo/commit/863e3b34455fa5bab00b18991a9312b201332d0d) Thanks [@ayden94](https://github.com/ayden94)! - Reformat the four notification delivery packages and keep the Discord, Email, and Slack transport factories compatible with the Babel build. Public types and delivery behavior are unchanged.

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

- [#4261](https://github.com/fluojs/fluo/pull/4261) [`0102131`](https://github.com/fluojs/fluo/commit/01021317414d8d22fd8275573a47b611c00fc806) Thanks [@ayden94](https://github.com/ayden94)! - Treat injected Slack transports with a non-callable `create` field as app-owned instances in both sync and async module registration, preserving bootstrap, delivery, and shutdown ownership.

- [#4287](https://github.com/fluojs/fluo/pull/4287) [`b990ce1`](https://github.com/fluojs/fluo/commit/b990ce1a7be8badb4809166d2daa160bb92ba13a) Thanks [@ayden94](https://github.com/ayden94)! - Correct the English and Korean README explanations of the shared `SLACK_CHANNEL` DI key across compatible package copies using the same symbol registry. Clarify that key identity does not share channel instances across application containers, that `global: false` controls module visibility, and that multiple clients use app-owned modules/providers around distinct transports. Runtime behavior is unchanged; no migration is required.

- [#4281](https://github.com/fluojs/fluo/pull/4281) [`afb21db`](https://github.com/fluojs/fluo/commit/afb21db64fe522ce2bd9ef2ee9b7bd959f4a5cf8) Thanks [@ayden94](https://github.com/ayden94)! - Correct the failed readiness reason to `Slack transport failed.` so shutdown failures are no longer reported as initialization failures. Initialization failures also use this neutral reason; consumers that compare the previous `readiness.reason` string exactly must update their comparison. Lifecycle states, readiness and health classifications, and initialization/shutdown exceptions remain unchanged.

- [#4290](https://github.com/fluojs/fluo/pull/4290) [`a4c97a7`](https://github.com/fluojs/fluo/commit/a4c97a78bfdb607307da8de8f9478414f16b21ec) Thanks [@ayden94](https://github.com/ayden94)! - Forward the caller's abort signal into Slack template rendering: `SlackTemplateRenderInput` gains an optional `signal` field and `SlackService.sendNotification(...)` passes the original caller signal to `renderer.render(...)`. Renderers that ignore the new optional field keep compiling and behaving unchanged; renderers that observe it can return early on cancellation while `sendNotification(...)` still rejects with `AbortError` before any transport call.

- [#4277](https://github.com/fluojs/fluo/pull/4277) [`892d9dc`](https://github.com/fluojs/fluo/commit/892d9dc39b29bc5082072d65518ca79150d146b4) Thanks [@ayden94](https://github.com/ayden94)! - Correct sendMany failure classification for unsuccessful transport receipts, caller cancellation during the final delivery, and validation or lifecycle errors with continueOnError enabled. Preserve standalone send receipt behavior and sequential batch ordering.

- [#4292](https://github.com/fluojs/fluo/pull/4292) [`d714db9`](https://github.com/fluojs/fluo/commit/d714db98c979ccad4160f2bd95d1b0ab66d3ba7e) Thanks [@ayden94](https://github.com/ayden94)! - Propagate the original error when reading a delivered Slack webhook response body is cancelled instead of returning an empty success receipt, and reject locally unserializable webhook payloads (such as bigint `metadata` values) with `SlackTransportError` before the first `fetch` call instead of retrying them through backoff.

- Updated dependencies [[`87b37b5`](https://github.com/fluojs/fluo/commit/87b37b5b33c15fea5197ed6c635d0e11cbe03b70), [`c7d8153`](https://github.com/fluojs/fluo/commit/c7d8153fce0974fad55423591374ba41ac58ed36), [`59e9955`](https://github.com/fluojs/fluo/commit/59e995560248a19533e1d0e4d58cf10ed57555e1), [`54dced9`](https://github.com/fluojs/fluo/commit/54dced97e2c87646f0ff1f782dea360ac3393e88), [`81e5c81`](https://github.com/fluojs/fluo/commit/81e5c81e8587cc39f1ce9f009e74e03046d792ca), [`0292be2`](https://github.com/fluojs/fluo/commit/0292be25da54ccf22ac24feebc6b971822b59526), [`1271a87`](https://github.com/fluojs/fluo/commit/1271a87d1599cbd7ff85fe11dd20bb3aaddc1fbe), [`064609c`](https://github.com/fluojs/fluo/commit/064609ce31bf8aa8ed1eb9f1ae0852e67b2871ac), [`2a05748`](https://github.com/fluojs/fluo/commit/2a0574891d6de44b866b8ca337bf01d782bd5fde), [`ac7ce8d`](https://github.com/fluojs/fluo/commit/ac7ce8d09a0631ab993ca326a2680dd80fe30380), [`5b2a293`](https://github.com/fluojs/fluo/commit/5b2a293c49533e4f536c3328e255bf83df3c4c9d), [`8176057`](https://github.com/fluojs/fluo/commit/81760578073a569e15f9b370d97d337c9964b715), [`2deb5dd`](https://github.com/fluojs/fluo/commit/2deb5ddea68fcf5ea776253932f54e3740fca635), [`a0992d4`](https://github.com/fluojs/fluo/commit/a0992d4039ea99543a9140194581ae82d8176499), [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e), [`8ed2fa5`](https://github.com/fluojs/fluo/commit/8ed2fa57c4e485839de546447cfd929fe2f7453a), [`536900f`](https://github.com/fluojs/fluo/commit/536900fe282790415eb94bbafb4640196c6b2af2), [`e2da5f2`](https://github.com/fluojs/fluo/commit/e2da5f29f7e5613ab15a84d77df7317cc19e5029), [`d24e1de`](https://github.com/fluojs/fluo/commit/d24e1dea0057ae1cbbd0aa200f32970b51b9caa7), [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf), [`863e3b3`](https://github.com/fluojs/fluo/commit/863e3b34455fa5bab00b18991a9312b201332d0d), [`ce71410`](https://github.com/fluojs/fluo/commit/ce71410291c388301c83c03dca4bee6347b0a5e7), [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b), [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd), [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a), [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd), [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93), [`b1a5604`](https://github.com/fluojs/fluo/commit/b1a5604c7b7430d239342c15446c9da26df48ab4), [`73d14ba`](https://github.com/fluojs/fluo/commit/73d14ba7f2b1e32976a2578d2904861c939a277d), [`b9c267d`](https://github.com/fluojs/fluo/commit/b9c267d1bf609f5f6d720ac9888f45d93c274ab8), [`a300bde`](https://github.com/fluojs/fluo/commit/a300bde7122ba41c39c25e101bd485a115538505), [`abc2046`](https://github.com/fluojs/fluo/commit/abc2046f13836b6972b188b06598998706ff3416), [`8f80684`](https://github.com/fluojs/fluo/commit/8f80684659d786b6866c6ac852c3ba0e8274c79e), [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607)]:
  - @fluojs/core@3.0.0
  - @fluojs/runtime@4.0.0
  - @fluojs/di@4.0.0
  - @fluojs/diagnostics@0.3.0
  - @fluojs/notifications@3.0.0

## 2.0.3

### Patch Changes

- [#3868](https://github.com/fluojs/fluo/pull/3868) [`0b8c491`](https://github.com/fluojs/fluo/commit/0b8c4918f6aff322e3c27bd85d296cb6cb76a2f6) Thanks [@ayden94](https://github.com/ayden94)! - Upgrade the compiler toolchain to Babel 8 and raise its Node.js floor.

  `@fluojs/vite` now requires Babel 8 peers (`@babel/core` `>=8.0.0`, `@babel/plugin-proposal-decorators` `>=8.0.0`, `@babel/preset-typescript` `>=8.0.0`), `@fluojs/platform-nextjs` ships Babel 8 dependencies (`@babel/core` `^8.0.6`, `@babel/plugin-proposal-decorators` `^8.0.2`, `@babel/preset-typescript` `^8.0.1`), and CLI-generated projects install the same Babel 8 baseline without passing the removed `allowDeclareFields` preset option. The TC39 `{ version: '2023-11' }` decorator transform and decorated field behavior are preserved, and the `@babel/core@<8` override keeps third-party Babel 7 resolutions pinned to the security-fixed 7.29.7 line.

  These compiler toolchain packages and generated compiler-toolchain projects now require Node.js `>=24.11.0 <27` (Babel 8's own upstream floor; Node 22 stays excluded). Other Node runtime packages keep `>=24.0.0 <27`, and CI moves the exact `24.0.0` verification to a separately required runtime-only lane that executes real built-runtime imports and HTTP/listener/config behavior on artifacts built under a supported compiler Node without loading Babel 8. Migrate hosts and configs with the updated [Node.js support guide](../../docs/reference/node-support.md) and [Node 24 migration guide](../../docs/getting-started/migrate-node24.md) (Korean: `node-support.ko.md`, `migrate-node24.ko.md`) before upgrading.

  Parenthesize conditional async transport factories in Discord, Email, and Slack for Babel 8 parser compatibility without changing their runtime APIs or supported runtime floors.

  Migration: Node.js >=24.0.0 <24.11.0 support is removed for the compiler toolchain packages. Upgrade development, CI, and Next.js hosting environments to Node.js >=24.11.0 <27 before installing these versions. Update generated Node projects to the same engine range, install the Babel 8 dependencies listed above, and remove `allowDeclareFields` from custom Babel configs while retaining decorators `{ version: '2023-11' }`. Runtime-only packages retain their existing Node.js >=24.0.0 <27 support.

- [#3970](https://github.com/fluojs/fluo/pull/3970) [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8) Thanks [@ayden94](https://github.com/ayden94)! - Clarify README prerequisites and distinguish application fragments from complete examples. Repair first-use examples, align English/Korean guidance and toolchain requirements, and separate deprecated Deno migration paths from new-project recommendations.

- [#3930](https://github.com/fluojs/fluo/pull/3930) [`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035) Thanks [@ayden94](https://github.com/ayden94)! - Introduce portable `@fluojs/diagnostics` as the single owner of shared platform status, graph, trace, timing and static/report/live data contracts and readers. Existing runtime, core/internal, Studio root and feature status imports remain compatible. Preserve wire version 1, legacy route normalization, validation/privacy behavior, typed status details, Node support and runtime resource/lifecycle ownership.

  Migration: existing imports and stored artifacts require no changes. New data-only consumers may install `@fluojs/diagnostics` instead of runtime or Studio implementation. Filters, Mermaid rendering and viewer APIs stay in `@fluojs/studio`; the previously removed `@fluojs/studio/contracts` subpath is not restored. See `docs/getting-started/migrate-diagnostics.md`.

- Updated dependencies [[`364061e`](https://github.com/fluojs/fluo/commit/364061e43ae0e90e25b2fb71303ff60fa51976a2), [`6320fdd`](https://github.com/fluojs/fluo/commit/6320fdd52f40a9c3d2e5dca3694e84c17a6e1dcf), [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8), [`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035)]:
  - @fluojs/runtime@3.1.3
  - @fluojs/core@2.1.3
  - @fluojs/di@3.1.3
  - @fluojs/notifications@2.0.3
  - @fluojs/diagnostics@0.2.0

## 2.0.2

### Patch Changes

- [#3831](https://github.com/fluojs/fluo/pull/3831) [`f4b7257`](https://github.com/fluojs/fluo/commit/f4b72574ecf3f57ca22716fe334ce2a0629357f5) Thanks [@ayden94](https://github.com/ayden94)! - Make explicitly designated framework-owned public service classes resolve through compatible same-realm package copies while preserving named token isolation and existing module visibility rules.

- Updated dependencies [[`862fb52`](https://github.com/fluojs/fluo/commit/862fb52acb2d2a67c4aa6667f93d8a7c4f82718d), [`96a0180`](https://github.com/fluojs/fluo/commit/96a0180f00f14296e9961d703de2ede386a8489a), [`5ff6861`](https://github.com/fluojs/fluo/commit/5ff686131040d9b02fdc79cfc9da849e98bb4744), [`c8a2906`](https://github.com/fluojs/fluo/commit/c8a29069f758341f6b9103a3419c9a194d79a6fa), [`10b121f`](https://github.com/fluojs/fluo/commit/10b121fc044fa1e348dfd95af26798c65597a631), [`f4b7257`](https://github.com/fluojs/fluo/commit/f4b72574ecf3f57ca22716fe334ce2a0629357f5)]:
  - @fluojs/runtime@3.1.2
  - @fluojs/core@2.1.2
  - @fluojs/di@3.1.2
  - @fluojs/notifications@2.0.2

## 2.0.1

### Patch Changes

- [#3801](https://github.com/fluojs/fluo/pull/3801) [`291bff9`](https://github.com/fluojs/fluo/commit/291bff9bd993960c94b92194e6f171afc20827f4) Thanks [@ayden94](https://github.com/ayden94)! - Consolidate notifications on module registration, service dispatch, and explicit channel tokens. Remove compatibility facade tokens, duplicate public creators, single-result `queued`, and Slack/Discord payload destination fields.

  ### Migration Guide

  #### `@fluojs/notifications`

  - **Compatibility facade token removal**: Replace `@Inject(NOTIFICATIONS)` or `container.resolve(NOTIFICATIONS)` with `NotificationsService`. `NotificationsModule.forRoot(...)` and `forRootAsync(...)` now export `NotificationsService` as the single canonical entrypoint.
  - **Single result `queued` flag**: In `NotificationDispatchResult`, `queued: boolean` has been removed. Check `result.status === 'queued'` (or `'delivered'` / `'failed'`). Batch summary `queued: number` count remains available.
  - **Channel token**: `NOTIFICATION_CHANNELS` is no longer exported from `NotificationsModule`; supply channels explicitly to `NotificationsModule.forRoot({ channels })`.

  #### `@fluojs/email`

  - **Compatibility facade token removal**: Replace `@Inject(EMAIL)` or `container.resolve(EMAIL)` with `EmailService`. For notifications channel integration, inject `EMAIL_CHANNEL`.
  - **Nodemailer transport construction (`@fluojs/email/node`)**: Replaced free functions with class static methods on `NodemailerEmailTransport`:
    - Replace `createNodemailerEmailTransport({ transporter })` with `NodemailerEmailTransport.create({ transporter })`.
    - Replace `createNodemailerEmailTransportFactory({ smtp, kind? })` with `NodemailerEmailTransport.createFactory({ smtp, kind? })`.
  - **Queue worker options type alias**: `EmailQueueWorkerOptions` has been removed. Import `QueueWorkerOptions` from `@fluojs/queue`.

  #### `@fluojs/slack`

  - **Manual provider helper and facade removal**: `createSlackProviders(...)` and the `SLACK` injection token have been removed. Use `SlackModule.forRoot(...)` or `SlackModule.forRootAsync(...)` for registration, inject `SlackService` for direct deliveries, and inject `SLACK_CHANNEL` for notifications channel wiring.
  - **Envelope destination unification**: Removed `channel` from `SlackNotificationPayload`. Provide target channel names in the notification envelope `recipients` (or rely on module `defaultChannel`).

  #### `@fluojs/discord`

  - **Compatibility facade token removal**: The `DISCORD` injection token has been removed. Use `DiscordModule.forRoot(...)` or `DiscordModule.forRootAsync(...)` for registration, inject `DiscordService` for direct deliveries, and inject `DISCORD_CHANNEL` for notifications channel wiring.
  - **Envelope destination unification**: Removed `threadId` from `DiscordNotificationPayload`. Provide target thread IDs in the notification envelope `recipients` (or rely on module `defaultThreadId`).

- Updated dependencies [[`291bff9`](https://github.com/fluojs/fluo/commit/291bff9bd993960c94b92194e6f171afc20827f4), [`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`e0b559c`](https://github.com/fluojs/fluo/commit/e0b559c0e481c48917386e23f0a09af0532cbb1b), [`4617a9c`](https://github.com/fluojs/fluo/commit/4617a9c0097281603d6fb5ce97a60941b2f310d4), [`ed57b76`](https://github.com/fluojs/fluo/commit/ed57b760ba6f73c38e5a91a77606e4e1c1af74ca), [`78fed4b`](https://github.com/fluojs/fluo/commit/78fed4bf1fcfd8c6a00c616d87131ec7b92b1a92), [`6c682dc`](https://github.com/fluojs/fluo/commit/6c682dceecaca7588141796a12281551e5c1718c), [`0def58e`](https://github.com/fluojs/fluo/commit/0def58eec9c7cd78a260d80c3e7faa85fd7e7711), [`30e2295`](https://github.com/fluojs/fluo/commit/30e229563ce56fe20b82fd978883d248f57acd66), [`7b20f50`](https://github.com/fluojs/fluo/commit/7b20f5038f19c4d3910c5fd0bcdfdad0d5fec686), [`146d6a0`](https://github.com/fluojs/fluo/commit/146d6a072e9027a83cb908905047be2f3334d049)]:
  - @fluojs/notifications@2.0.1
  - @fluojs/core@2.1.1
  - @fluojs/di@3.1.1
  - @fluojs/runtime@3.1.1

## 2.0.0

### Major Changes

- [#3696](https://github.com/fluojs/fluo/pull/3696) [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3) Thanks [@ayden94](https://github.com/ayden94)! - Prepare the coordinated Node.js 24 release with explicit major intent for every current stable public package and minor intent for @fluojs/react. React remains on 0.x; this is not a 1.0 graduation. Pending feature and fix Changesets contribute their notes to the same next release per package, not a second Vite or CLI release. No package versions or changelogs are generated in this preparation change.

  Node-bound packages and generated Node starters adopt the package-owned support range `>=24.0.0 <27`. Config's env-file, default `.env`, and watch features use that Node-only policy while its in-memory root stays portable. Preserve the eight package-wide engine omissions: config, email, i18n, platform-bun, platform-cloudflare-workers, platform-deno, react, and runtime.

  Migration: Node.js 20 and Node.js 22 support is removed. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before upgrading Fluo packages, then replace @fluojs/runtime/node imports with @fluojs/platform-nodejs and @fluojs/runtime/internal-node with @fluojs/platform-nodejs/internal. There is no compatibility shim. Reinstall dependencies and native addons, refresh the lockfile, and verify application startup and shutdown.

  Existing generated projects are not rewritten by a CLI upgrade. Adopt Vite ^8.2.2, Vitest and @vitest/coverage-v8 ^4.1.11 together, migrate build.rollupOptions to build.rolldownOptions, retain the separate Babel application/testing plugins, and remove the Babel ignore rule for src/\*_/_.test.ts. Node starters use node24 and @types/node ^24.0.0. The @fluojs/vite peer contract remains vite >=6.2.0; @fluojs/testing requires vitest ^4.1.11.

  Follow the [English migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.md) or [Korean migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.ko.md). Exact Node 24.0.0 and latest Node 26.x remain separate verification claims; latest Node 24.x owns release automation and Node 26 is never a publish runtime. Actual release and migration-document publication belong to the maintainer through the canonical Changesets workflow on main. This change does not claim publication; [#3169](https://github.com/fluojs/fluo/issues/3169) remains the release umbrella.

- [#3612](https://github.com/fluojs/fluo/pull/3612) [`dbd704e`](https://github.com/fluojs/fluo/commit/dbd704ed981a4de99aa705e0a276bfef8429ac73) Thanks [@ayden94](https://github.com/ayden94)! - Declare the package-owned Node.js support range `>=24.0.0 <27` for `@fluojs/slack` in the upcoming coordinated release. The portable `@fluojs/runtime` package no longer supplies a transitive Node engine requirement.

  Migration: Node.js 20 and Node.js 22 support is removed; all Node.js versions below 24 and Node.js 27+ are unsupported. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before installing this coordinated release.

- [#3603](https://github.com/fluojs/fluo/pull/3603) [`746a853`](https://github.com/fluojs/fluo/commit/746a853d71ca7fc2903b8bccb9b4d9b35818f976) Thanks [@ayden94](https://github.com/ayden94)! - **Breaking change:** Node response `send()` now rejects when compression fails before the
  response commits. Dispatcher-managed requests recover with the standard JSON 500 envelope.

  Migration: Await and handle Node response `send()` rejections in adapter integrations. The
  fallback removes only the adapter-assigned default `Content-Type`, so its JSON envelope uses
  `application/json`; application-owned explicit `Content-Type` values remain unchanged.
  Node integration packages own their Node support contract; the portable runtime root has no package-wide Node engine. Node.js 20 and Node.js 22 support is removed; all Node.js versions below 24 and Node.js 27+ are unsupported. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before installing this coordinated release.

### Patch Changes

- [#3030](https://github.com/fluojs/fluo/pull/3030) [`ffcf18e`](https://github.com/fluojs/fluo/commit/ffcf18ebdc6de3732f57e6658c5391bb4e4d7d32) Thanks [@ayden94](https://github.com/ayden94)! - Keep factory-owned Slack transports open until bootstrap verification settles before shutdown cleanup closes them.

- [#3695](https://github.com/fluojs/fluo/pull/3695) [`cc3ea1c`](https://github.com/fluojs/fluo/commit/cc3ea1cc01292e7d91606cd11c1ae9937b431367) Thanks [@ayden94](https://github.com/ayden94)! - Make the runtime and config package boundaries truthful for edge consumers. `@fluojs/runtime` and `@fluojs/config` no longer publish package-wide Node engine requirements, while config's env-file, default `.env`, and watch features retain the executable `CONFIG_RUNTIME_UNAVAILABLE` guard on unsupported hosts.

  Migration: replace every `@fluojs/runtime/node` import with `@fluojs/platform-nodejs`, and replace every `@fluojs/runtime/internal-node` import with `@fluojs/platform-nodejs/internal`. Moved symbols retain their existing names; no compatibility shim remains on `@fluojs/runtime`. Express and Fastify now consume the Node integration seam from its platform-owned package.

- Updated dependencies [[`903a56e`](https://github.com/fluojs/fluo/commit/903a56e1c081b5f939331cb1390aa1b7db7be192), [`21866e5`](https://github.com/fluojs/fluo/commit/21866e5356eff74c95eeb8ce3785f44635726d58), [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3), [`71b72d2`](https://github.com/fluojs/fluo/commit/71b72d2138e255740216d3a4a76c9a60e054ccbd), [`296056b`](https://github.com/fluojs/fluo/commit/296056bcd9579be703da21a9eb6584698bef2b8b), [`520573c`](https://github.com/fluojs/fluo/commit/520573c4e0324962e31ae59a0ba2612aafbd9639), [`45f8fbd`](https://github.com/fluojs/fluo/commit/45f8fbd8f5302558369eb6e9697e64c4ecd7e2a1), [`23ca767`](https://github.com/fluojs/fluo/commit/23ca7678677b9dc492add364873b210e8d0a6317), [`6c927c1`](https://github.com/fluojs/fluo/commit/6c927c16e8e728f91583dc398444dfbab86befa3), [`8cf4e8c`](https://github.com/fluojs/fluo/commit/8cf4e8cd19394918f0c642ad0d01a08932d1fb84), [`91c7b32`](https://github.com/fluojs/fluo/commit/91c7b3245b7d168b49eeff551be06998cb20b8cd), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`9b1c3ed`](https://github.com/fluojs/fluo/commit/9b1c3ed648e4c48c24384879cc587aedec1ba00e), [`3509d7c`](https://github.com/fluojs/fluo/commit/3509d7cc9307635580b377b77ca7151b8603a5d9), [`d5f38c2`](https://github.com/fluojs/fluo/commit/d5f38c2137a93f2f7bd5d268cadb629efc024c8d), [`0c977f1`](https://github.com/fluojs/fluo/commit/0c977f164a650e33e058b18489e9d37ba44ea298), [`be208de`](https://github.com/fluojs/fluo/commit/be208de88d953871463d5ec2e3bd1be026df5f32), [`6dbb83a`](https://github.com/fluojs/fluo/commit/6dbb83abe63ac413256778d31c803c21440a0e67), [`07ee78e`](https://github.com/fluojs/fluo/commit/07ee78ef2ace90727645896fd4cc78c083f6d438), [`8a54766`](https://github.com/fluojs/fluo/commit/8a547669f1fa2151aca018304fe1e833e3bc5230), [`8fef9fa`](https://github.com/fluojs/fluo/commit/8fef9fa22b82f6ca878c19eaae7b06c31cfb0573), [`65e1b87`](https://github.com/fluojs/fluo/commit/65e1b87934b8351ea0e860085a63f147b47b7ef7), [`857ff80`](https://github.com/fluojs/fluo/commit/857ff80a7cd62f475a64853de9be17b8d1fe8604), [`4ba6ca5`](https://github.com/fluojs/fluo/commit/4ba6ca596c86a6b04c130c7985f9bce264eff9fa), [`746a853`](https://github.com/fluojs/fluo/commit/746a853d71ca7fc2903b8bccb9b4d9b35818f976), [`5da3256`](https://github.com/fluojs/fluo/commit/5da325630b49718b9e1711f93287ebc40df145ea), [`3659e65`](https://github.com/fluojs/fluo/commit/3659e652400060a2a8171ebe520df40dd1466a58), [`deca575`](https://github.com/fluojs/fluo/commit/deca575cad1405fa7a45034fa4880ee7d1a808ea), [`b8e9bbd`](https://github.com/fluojs/fluo/commit/b8e9bbdfac77ac83ccbc250948cc6e13146f265c), [`790bef1`](https://github.com/fluojs/fluo/commit/790bef16538c17e081f7f1f1677b093e61ff695a), [`01aaf36`](https://github.com/fluojs/fluo/commit/01aaf368394bfab437eea90304b5e84c1ef2d406), [`dbd704e`](https://github.com/fluojs/fluo/commit/dbd704ed981a4de99aa705e0a276bfef8429ac73), [`cfc9fcf`](https://github.com/fluojs/fluo/commit/cfc9fcfc016c2fbb12e7b1c3ab26311282f3eb21), [`e9971be`](https://github.com/fluojs/fluo/commit/e9971be5b0dc30acec10b86f0de128b202fb91a4), [`f6385dc`](https://github.com/fluojs/fluo/commit/f6385dc4623581f47efe8a95c45d4f8f274dc7c2), [`8e79be1`](https://github.com/fluojs/fluo/commit/8e79be1d5520e2144eb16bb40766f3619dfba6a9), [`a7cffb1`](https://github.com/fluojs/fluo/commit/a7cffb16d9f1ba4ad8eea4ffc7d751b2913dd51d), [`e161518`](https://github.com/fluojs/fluo/commit/e161518bba08151ba4f801409e6343e22f7c5dab), [`ba71ce7`](https://github.com/fluojs/fluo/commit/ba71ce75291c12846ebeae0b90d73fc908c71f33), [`26b1ae7`](https://github.com/fluojs/fluo/commit/26b1ae73a4901201094da154b63904091baba835), [`af7485d`](https://github.com/fluojs/fluo/commit/af7485d4c02cd262a99a89d7b130897a04c516a7), [`8131ce1`](https://github.com/fluojs/fluo/commit/8131ce135cbcef8ba3d9b2eb7628176ab850c36b), [`0ed3cc0`](https://github.com/fluojs/fluo/commit/0ed3cc041f656e2a1b3b0912b898feb063d2dc0c), [`95d8b23`](https://github.com/fluojs/fluo/commit/95d8b23c238cf6aa61fb89a3874a7f11d8434685), [`af24ce9`](https://github.com/fluojs/fluo/commit/af24ce9c5410ea16550f9dca280d005817674c6a), [`1e06150`](https://github.com/fluojs/fluo/commit/1e0615082fd6b9a449a20adeced131eeea856faf), [`344d9bc`](https://github.com/fluojs/fluo/commit/344d9bc15c59ac45572eb63aa3d3c06858d19549), [`a431f72`](https://github.com/fluojs/fluo/commit/a431f72580b8d94b643dcb94071d1bc903c00b88), [`6e4272a`](https://github.com/fluojs/fluo/commit/6e4272afd17ea18177330a4e9de6d2745fb2d6d9), [`1ba9703`](https://github.com/fluojs/fluo/commit/1ba970357e404638f513a84a45da7358ea7384b4), [`fbc2d1b`](https://github.com/fluojs/fluo/commit/fbc2d1b76077079e325b30eca93f36d573f5093d), [`152a25e`](https://github.com/fluojs/fluo/commit/152a25e986eaad51634c0ef77cbe2f12b86807c7), [`f8af8e3`](https://github.com/fluojs/fluo/commit/f8af8e36731378121835396025e3b847c66c10bb), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`29f2766`](https://github.com/fluojs/fluo/commit/29f2766eba394f50291b3413b85fd637286165c7), [`acd28a9`](https://github.com/fluojs/fluo/commit/acd28a962b35f577890c47c9c535e4058f373846), [`547c6d4`](https://github.com/fluojs/fluo/commit/547c6d4ff3328eab7423d32dd01a7f51ca979758), [`0d1aca9`](https://github.com/fluojs/fluo/commit/0d1aca91d45db68861821481c36327e155f829f7), [`c7210fe`](https://github.com/fluojs/fluo/commit/c7210fed9b5883d5bee92863197c344ff6b6210c), [`fe84a43`](https://github.com/fluojs/fluo/commit/fe84a438fa1544365059be80955013cccb5389e5), [`7b61b03`](https://github.com/fluojs/fluo/commit/7b61b03239f2f4f7bc9692fbf430731798909317), [`68e03c4`](https://github.com/fluojs/fluo/commit/68e03c4b5702fa182317e9ea8413fe0557cd3617), [`b245fba`](https://github.com/fluojs/fluo/commit/b245fba06dcb7f9762c2ff15b674a6fac8d39758), [`cc3ea1c`](https://github.com/fluojs/fluo/commit/cc3ea1cc01292e7d91606cd11c1ae9937b431367), [`7255c0d`](https://github.com/fluojs/fluo/commit/7255c0dc96d465d61eead1a3d6c30f5a2e1fadce), [`80505f3`](https://github.com/fluojs/fluo/commit/80505f388e3c96f4aaccc6d9b89975919827481c), [`fc36262`](https://github.com/fluojs/fluo/commit/fc362629bac81234dc52fe1c50d3b717bbb9fbd9)]:
  - @fluojs/runtime@3.0.0
  - @fluojs/core@2.0.0
  - @fluojs/di@3.0.0
  - @fluojs/notifications@2.0.0

## 1.1.4

### Patch Changes

- [#2307](https://github.com/fluojs/fluo/pull/2307) [`6e3bb42`](https://github.com/fluojs/fluo/commit/6e3bb424343f5249d7261c00ad949bc3c7d55d01) Thanks [@ayden94](https://github.com/ayden94)! - Close factory-owned Slack transports when bootstrap verification fails after the transport has already been created.

- [#2611](https://github.com/fluojs/fluo/pull/2611) [`1e7988b`](https://github.com/fluojs/fluo/commit/1e7988b770e8e51ffac8b39b71cafa2722c6691a) Thanks [@ayden94](https://github.com/ayden94)! - Drain active Slack deliveries before closing factory-owned transports during application shutdown.

- [#2621](https://github.com/fluojs/fluo/pull/2621) [`f7db1be`](https://github.com/fluojs/fluo/commit/f7db1be5100da2cfcc4b2232e18048aea1e3abae) Thanks [@ayden94](https://github.com/ayden94)! - Preserve caller cancellation across tolerant Slack batches and notification-channel delivery.

- [#2624](https://github.com/fluojs/fluo/pull/2624) [`0bf4841`](https://github.com/fluojs/fluo/commit/0bf484123ac5134a2175833f1d51d2523425809f) Thanks [@ayden94](https://github.com/ayden94)! - Preserve renderer and subject text fallbacks when notification payload text is blank.

- [#2628](https://github.com/fluojs/fluo/pull/2628) [`03e0bf5`](https://github.com/fluojs/fluo/commit/03e0bf52ead6adf047f702aea7407f1b8f991caa) Thanks [@ayden94](https://github.com/ayden94)! - Consume transient webhook response bodies before retrying delivery.

- [#2309](https://github.com/fluojs/fluo/pull/2309) [`a7d9206`](https://github.com/fluojs/fluo/commit/a7d9206f4a9477ecb343159e223eb37dd466e506) Thanks [@ayden94](https://github.com/ayden94)! - Reject Slack notification dispatches that include multiple non-empty recipients even when the payload also supplies a channel, preserving the documented one-destination boundary.

- [#2384](https://github.com/fluojs/fluo/pull/2384) [`0105a6a`](https://github.com/fluojs/fluo/commit/0105a6a14564e856bf104a436bf65fdc3743e659) Thanks [@ayden94](https://github.com/ayden94)! - Resolve Slack async module options through each application container so reusing one `SlackModule.forRootAsync(...)` module definition cannot leak resolved or rejected configuration across app boundaries.

- [#2380](https://github.com/fluojs/fluo/pull/2380) [`436cace`](https://github.com/fluojs/fluo/commit/436cace4097711b9be480854da3b55881c8d2b51) Thanks [@ayden94](https://github.com/ayden94)! - Gate Slack direct and notification-backed delivery on completed module readiness so bootstrap transport creation and optional verification finish before any provider handoff.

- [#2485](https://github.com/fluojs/fluo/pull/2485) [`20214b1`](https://github.com/fluojs/fluo/commit/20214b1385073c714d0cbe8f735f894dd5e782a8) Thanks [@ayden94](https://github.com/ayden94)! - Serialize factory-owned Slack transport cleanup across bootstrap failure and shutdown, document singleton provider wiring and public error failure modes, and add lifecycle regression coverage.

- Updated dependencies [[`3fafdff`](https://github.com/fluojs/fluo/commit/3fafdffe85fc15f542844b977d8ca40db5c58439), [`c3bc3d6`](https://github.com/fluojs/fluo/commit/c3bc3d6c45fd08d43dbd28eb0d87f780430d9caa), [`1261d96`](https://github.com/fluojs/fluo/commit/1261d96ecae66576fe26fae0a39f03458307e6a4), [`d7e3a98`](https://github.com/fluojs/fluo/commit/d7e3a981e9edd6ec098af1827b2081c49c5197e7), [`33fac0d`](https://github.com/fluojs/fluo/commit/33fac0de23de4e2585355c914bda0427c8eed100), [`6f75ef9`](https://github.com/fluojs/fluo/commit/6f75ef9636e136459952d273a9a189ef0b8a7b67), [`83e7a7d`](https://github.com/fluojs/fluo/commit/83e7a7ddf75812f88ab65ab280e4f5f94adea3ff), [`a1dcd40`](https://github.com/fluojs/fluo/commit/a1dcd401e72c1a9b15400c0e55b578bb48a32d3b), [`337c0e2`](https://github.com/fluojs/fluo/commit/337c0e2eeeabce3c4e6fa1749c6919f62a88d925), [`ea78a19`](https://github.com/fluojs/fluo/commit/ea78a1985114392a1658509bd7132987dd289942), [`ccb11fa`](https://github.com/fluojs/fluo/commit/ccb11fab16cc3f8db4dd000ca609b0bf544b72c6), [`e8dd36e`](https://github.com/fluojs/fluo/commit/e8dd36e53e1be1bc96f69587cc7d3641ffdf3896)]:
  - @fluojs/runtime@2.0.0
  - @fluojs/di@2.0.0
  - @fluojs/core@1.1.0
  - @fluojs/notifications@1.0.3

## 1.1.3

### Patch Changes

- [#2049](https://github.com/fluojs/fluo/pull/2049) [`c21d4fa`](https://github.com/fluojs/fluo/commit/c21d4fa2011542818bb9ab19006a35d492021c46) Thanks [@ayden94](https://github.com/ayden94)! - Preserve Slack abort, shutdown, and webhook retry contracts by checking already-aborted empty batches, making owned transport shutdown idempotent, and avoiding transient retry response body reads before retry decisions.

- Updated dependencies [[`6bbbf6a`](https://github.com/fluojs/fluo/commit/6bbbf6addd0f626db3bd8b0ddb442ae8f33236e1)]:
  - @fluojs/di@1.1.0
  - @fluojs/runtime@1.1.6

## 1.1.2

### Patch Changes

- [#2025](https://github.com/fluojs/fluo/pull/2025) [`223aa65`](https://github.com/fluojs/fluo/commit/223aa65135466d7c670186e3f18a6910fcab843a) Thanks [@ayden94](https://github.com/ayden94)! - Harden messaging and realtime lifecycle contracts by documenting Slack webhook ambient fetch fallback while preserving the existing optional fetch API, preventing Socket.IO raw server recreation after shutdown starts, preserving portable Socket.IO guard request typing, and deferring Queue metadata setup until decorator execution.

- Updated dependencies [[`01db179`](https://github.com/fluojs/fluo/commit/01db1796ee7af744c2e222f0c20da1a6973e3b6b)]:
  - @fluojs/runtime@1.1.2

## 1.1.1

### Patch Changes

- [#1983](https://github.com/fluojs/fluo/pull/1983) [`e0c855e`](https://github.com/fluojs/fluo/commit/e0c855eee03d8b59e19420ea1c22ee73ef66fe44) Thanks [@ayden94](https://github.com/ayden94)! - Align notification provider delivery semantics by closing owned email transports when bootstrap verification fails, documenting Slack abort/retry handling and Discord direct batch fan-out boundaries, and strengthening notification dependency diagnostics coverage.

- Updated dependencies [[`d675879`](https://github.com/fluojs/fluo/commit/d675879e7401c248baff4576974bc519c2aa6629), [`0c6f149`](https://github.com/fluojs/fluo/commit/0c6f1497db78d1d6c8175206df0f1cb5d1bc74f8), [`e0c855e`](https://github.com/fluojs/fluo/commit/e0c855eee03d8b59e19420ea1c22ee73ef66fe44)]:
  - @fluojs/core@1.0.3
  - @fluojs/runtime@1.1.1
  - @fluojs/di@1.0.3
  - @fluojs/notifications@1.0.1

## 1.1.0

### Minor Changes

- [#1869](https://github.com/fluojs/fluo/pull/1869) [`41b2e38`](https://github.com/fluojs/fluo/commit/41b2e3862380f8e823e542b2e2c0279b7e4e87c8) Thanks [@ayden94](https://github.com/ayden94)! - Require `fetch` when creating the built-in Slack webhook transport so delivery uses an explicit runtime boundary, and align the public API documentation with the exported option/template contracts.

### Patch Changes

- Updated dependencies [[`01ea60e`](https://github.com/fluojs/fluo/commit/01ea60eff7a8d3b30509aff8aaf21649178a9fad), [`d23049a`](https://github.com/fluojs/fluo/commit/d23049a59a49bdaea110a5f542ae18606c782db8), [`3aa93d9`](https://github.com/fluojs/fluo/commit/3aa93d9bbea28342f225b727f2ec0640acdf7986)]:
  - @fluojs/di@1.0.2
  - @fluojs/runtime@1.1.0
  - @fluojs/core@1.0.2

## 1.0.0

### Minor Changes

- 7db5223: Add lifecycle-gated email and Slack delivery failures once shutdown begins so factory-owned notification transports are not reused or recreated during teardown, and expose lifecycle error classes for callers that handle send/shutdown races.
- dc8fff1: Standardize runtime module visibility options on `global?: boolean` across `forRoot` APIs, remove the legacy `isGlobal` spelling from config/cache-manager, and replace Redis named registration with `RedisModule.forRoot({ name, ... })`.

### Patch Changes

- 9c46186: Stop retrying permanent Slack webhook HTTP failures (such as 403, 404).

  Previously, the built-in webhook transport would mistakenly retry all errors if the attempt count had not been exhausted, ignoring the intent to only retry transient (408, 429, 5xx) failures. Now, non-transient HTTP errors correctly throw `SlackTransportError` immediately, aligning with the documented behavioral contract.

- da9e66b: Preserve Slack transport lifecycle ownership and tutorial status snapshot contracts with focused regression coverage and aligned package/book documentation.
- Updated dependencies [4fdb48c]
- Updated dependencies [da003a1]
- Updated dependencies [c5aebdf]
- Updated dependencies [33987e4]
- Updated dependencies [fa0ecca]
- Updated dependencies [1d43614]
- Updated dependencies [2159d4f]
- Updated dependencies [f086fa5]
- Updated dependencies [288a0b1]
- Updated dependencies [33d51e1]
- Updated dependencies [3785a42]
- Updated dependencies [1911e11]
- Updated dependencies [1b0a68a]
- Updated dependencies [aaab8c4]
- Updated dependencies [93fc34b]
- Updated dependencies [37ae1c5]
- Updated dependencies [48a9f97]
- Updated dependencies [53a2b8e]
- Updated dependencies [005d3d7]
- Updated dependencies [f8d05fa]
- Updated dependencies [8fb13ad]
- Updated dependencies [512bfd7]
- Updated dependencies [00f4d90]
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
- Updated dependencies [dc8fff1]
- Updated dependencies [d3504c6]
  - @fluojs/core@1.0.0
  - @fluojs/runtime@1.0.0
  - @fluojs/di@1.0.0

## 1.0.0-beta.5

### Minor Changes

- [#1761](https://github.com/fluojs/fluo/pull/1761) [`7db5223`](https://github.com/fluojs/fluo/commit/7db522316b8204f80631e2594afbe9d6f9093382) Thanks [@ayden94](https://github.com/ayden94)! - Add lifecycle-gated email and Slack delivery failures once shutdown begins so factory-owned notification transports are not reused or recreated during teardown, and expose lifecycle error classes for callers that handle send/shutdown races.

### Patch Changes

- Updated dependencies [[`33987e4`](https://github.com/fluojs/fluo/commit/33987e4b3168154b06693a5fbf062472e06ab157), [`512bfd7`](https://github.com/fluojs/fluo/commit/512bfd7edabd1d906e1964c0ecf5d7041d2f0477)]:
  - @fluojs/core@1.0.0-beta.6
  - @fluojs/di@1.0.0-beta.8
  - @fluojs/notifications@1.0.0-beta.5

## 1.0.0-beta.4

### Patch Changes

- [#1649](https://github.com/fluojs/fluo/pull/1649) [`9c46186`](https://github.com/fluojs/fluo/commit/9c461866856fc75d24c31c1641aab0fea7d375fe) Thanks [@ayden94](https://github.com/ayden94)! - Stop retrying permanent Slack webhook HTTP failures (such as 403, 404).

  Previously, the built-in webhook transport would mistakenly retry all errors if the attempt count had not been exhausted, ignoring the intent to only retry transient (408, 429, 5xx) failures. Now, non-transient HTTP errors correctly throw `SlackTransportError` immediately, aligning with the documented behavioral contract.

- Updated dependencies [[`2159d4f`](https://github.com/fluojs/fluo/commit/2159d4f35993af7f5b6e056afd535a02d1831cab), [`3785a42`](https://github.com/fluojs/fluo/commit/3785a42a2206104fe3f799394446fd99ef9fb7d2), [`aaab8c4`](https://github.com/fluojs/fluo/commit/aaab8c440caddbf32e7657b859e36a238c7ea3f0), [`8fb13ad`](https://github.com/fluojs/fluo/commit/8fb13ad86cdb78d4a7a0316c68aa75d6b317b69a), [`b74832f`](https://github.com/fluojs/fluo/commit/b74832f7d3d17a7d0bb071dabcced291f3543f44), [`f0dce1f`](https://github.com/fluojs/fluo/commit/f0dce1f493688907e60b27701b6d7d664a352294), [`d3504c6`](https://github.com/fluojs/fluo/commit/d3504c6a822bdab95bb638852dba2d9b865fc34f)]:
  - @fluojs/di@1.0.0-beta.7
  - @fluojs/notifications@1.0.0-beta.4
  - @fluojs/core@1.0.0-beta.5
  - @fluojs/runtime@1.0.0-beta.12

## 1.0.0-beta.3

### Minor Changes

- [#1568](https://github.com/fluojs/fluo/pull/1568) [`dc8fff1`](https://github.com/fluojs/fluo/commit/dc8fff11bc0880667cebba3aa808ed4e9eef1299) Thanks [@ayden94](https://github.com/ayden94)! - Standardize runtime module visibility options on `global?: boolean` across `forRoot` APIs, remove the legacy `isGlobal` spelling from config/cache-manager, and replace Redis named registration with `RedisModule.forRoot({ name, ... })`.

### Patch Changes

- Updated dependencies [[`dc8fff1`](https://github.com/fluojs/fluo/commit/dc8fff11bc0880667cebba3aa808ed4e9eef1299)]:
  - @fluojs/notifications@1.0.0-beta.3

## 1.0.0-beta.2

### Patch Changes

- [#1357](https://github.com/fluojs/fluo/pull/1357) [`da9e66b`](https://github.com/fluojs/fluo/commit/da9e66b54cbf5404b1526258d2d06e3dc9235462) Thanks [@ayden94](https://github.com/ayden94)! - Preserve Slack transport lifecycle ownership and tutorial status snapshot contracts with focused regression coverage and aligned package/book documentation.

- Updated dependencies [[`288a0b1`](https://github.com/fluojs/fluo/commit/288a0b1a9a7ee26fd94a1ff66d20390ec94cfd06), [`00f4d90`](https://github.com/fluojs/fluo/commit/00f4d9015c597a7f6dd660a5697cf8389022611a), [`4333cee`](https://github.com/fluojs/fluo/commit/4333cee59deefe0e96e96903e8a2681cd174761f)]:
  - @fluojs/di@1.0.0-beta.2
  - @fluojs/notifications@1.0.0-beta.2
  - @fluojs/runtime@1.0.0-beta.2
