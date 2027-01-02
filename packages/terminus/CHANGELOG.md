# @fluojs/terminus

## [Unreleased]

## 4.0.0

### Major Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

### Patch Changes

- [#4873](https://github.com/fluojs/fluo/pull/4873) [`a0992d4`](https://github.com/fluojs/fluo/commit/a0992d4039ea99543a9140194581ae82d8176499) Thanks [@ayden94](https://github.com/ayden94)! - Format the diagnostics, i18n, metrics, and Terminus sources without changing their diagnostic schemas, ICU messages, scrape ordering, or health and readiness behavior.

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

- [#4058](https://github.com/fluojs/fluo/pull/4058) [`b1a5604`](https://github.com/fluojs/fluo/commit/b1a5604c7b7430d239342c15446c9da26df48ab4) Thanks [@ayden94](https://github.com/ayden94)! - Document the separate default 5000 ms runtime callback budget for Terminus `/ready`. Indicator or platform work that exceeds this budget returns HTTP 503 unavailable. `TerminusModuleOptions` currently cannot raise the callback budget, and increasing indicator or platform probe timeouts alone does not extend it.

- Updated dependencies [[`87b37b5`](https://github.com/fluojs/fluo/commit/87b37b5b33c15fea5197ed6c635d0e11cbe03b70), [`c7d8153`](https://github.com/fluojs/fluo/commit/c7d8153fce0974fad55423591374ba41ac58ed36), [`59e9955`](https://github.com/fluojs/fluo/commit/59e995560248a19533e1d0e4d58cf10ed57555e1), [`54dced9`](https://github.com/fluojs/fluo/commit/54dced97e2c87646f0ff1f782dea360ac3393e88), [`81e5c81`](https://github.com/fluojs/fluo/commit/81e5c81e8587cc39f1ce9f009e74e03046d792ca), [`0292be2`](https://github.com/fluojs/fluo/commit/0292be25da54ccf22ac24feebc6b971822b59526), [`1271a87`](https://github.com/fluojs/fluo/commit/1271a87d1599cbd7ff85fe11dd20bb3aaddc1fbe), [`064609c`](https://github.com/fluojs/fluo/commit/064609ce31bf8aa8ed1eb9f1ae0852e67b2871ac), [`2a05748`](https://github.com/fluojs/fluo/commit/2a0574891d6de44b866b8ca337bf01d782bd5fde), [`ac7ce8d`](https://github.com/fluojs/fluo/commit/ac7ce8d09a0631ab993ca326a2680dd80fe30380), [`5b2a293`](https://github.com/fluojs/fluo/commit/5b2a293c49533e4f536c3328e255bf83df3c4c9d), [`5fb1827`](https://github.com/fluojs/fluo/commit/5fb18273a55d09ca4096b270122bd27544865cd4), [`51af097`](https://github.com/fluojs/fluo/commit/51af0975f9ea5ff05c4024637d7946943b250b91), [`b3324b1`](https://github.com/fluojs/fluo/commit/b3324b19005dc791c7a1ebb1d286e95dadb02113), [`56bdbf6`](https://github.com/fluojs/fluo/commit/56bdbf6ec8f2791a53f54827ac3fea5e5e6ccb1d), [`8ee09f7`](https://github.com/fluojs/fluo/commit/8ee09f7e86cb5247da65fed94848933e62213695), [`1fe212d`](https://github.com/fluojs/fluo/commit/1fe212d4b49e6e2d1ef577d6ee62962e6da5bafb), [`93f2213`](https://github.com/fluojs/fluo/commit/93f22136266b93238c8db6a11160949867ce97ba), [`330de24`](https://github.com/fluojs/fluo/commit/330de24971fc15f186ee7c1d1a498ff9a463dbae), [`0a4d31b`](https://github.com/fluojs/fluo/commit/0a4d31b029ee39d20c75aa1318ed3bdb0e8a2c2d), [`559fd2d`](https://github.com/fluojs/fluo/commit/559fd2df4c7a230a6bbdb4b89a23f1a5f8991f32), [`9e1c4e1`](https://github.com/fluojs/fluo/commit/9e1c4e1e2112cb881885aad4d6332837056f0056), [`feeb91d`](https://github.com/fluojs/fluo/commit/feeb91d0f4d1b4516feba377efb9e0546068ff72), [`8817120`](https://github.com/fluojs/fluo/commit/8817120f21180ced38dda95b9fbbfb1133bb2a82), [`8ca44e9`](https://github.com/fluojs/fluo/commit/8ca44e9534ff2e9aba274f16568790ca1541c4d2), [`c0e0cb7`](https://github.com/fluojs/fluo/commit/c0e0cb7e67f07752c554a811a1d04e9e0e8f4337), [`7c3ded4`](https://github.com/fluojs/fluo/commit/7c3ded4f98f96ff702d3cf6466ef2e158045883e), [`31082f9`](https://github.com/fluojs/fluo/commit/31082f9e405d90edfea1646c60536316614bf7d1), [`021afd7`](https://github.com/fluojs/fluo/commit/021afd76b8c48684c1e14f051412236bd5108357), [`d642f02`](https://github.com/fluojs/fluo/commit/d642f0281c34206b9684fe2bd116a9b230c29f0e), [`c28bf37`](https://github.com/fluojs/fluo/commit/c28bf37a82d62932b30138191e28451d5c2f3b5b), [`24646e5`](https://github.com/fluojs/fluo/commit/24646e5a87e1a85bc0b822e07f619f92800e0d3c), [`501e133`](https://github.com/fluojs/fluo/commit/501e133a5a55d75e2c9df57333d5fedb14d1617b), [`0058c45`](https://github.com/fluojs/fluo/commit/0058c453fbbdbb7279dd1e89483d1cd0bc1ee1fa), [`582171e`](https://github.com/fluojs/fluo/commit/582171e97b94c201bfd9a10cd23bbc3630f238aa), [`020502f`](https://github.com/fluojs/fluo/commit/020502f6b2e0c422e47c805924233c3d45cae152), [`39fd20a`](https://github.com/fluojs/fluo/commit/39fd20a3304b7dde87f88219e9914ddd61d4992c), [`8d85512`](https://github.com/fluojs/fluo/commit/8d85512e23be52f2fbfed650080f2960eb85bd7f), [`2deb5dd`](https://github.com/fluojs/fluo/commit/2deb5ddea68fcf5ea776253932f54e3740fca635), [`63453a4`](https://github.com/fluojs/fluo/commit/63453a4a9e8d6dbd462841e1d646837a2d46659d), [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e), [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf), [`8267465`](https://github.com/fluojs/fluo/commit/8267465b22c0daa6e23398e5afe4898d23a7ec69), [`6bc36b2`](https://github.com/fluojs/fluo/commit/6bc36b24ee6a266ff08e7ecb744e6d15cf6af8d6), [`ce71410`](https://github.com/fluojs/fluo/commit/ce71410291c388301c83c03dca4bee6347b0a5e7), [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b), [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd), [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a), [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd), [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93), [`74672b8`](https://github.com/fluojs/fluo/commit/74672b88ae81e4425518dd84288a4a46e0b9e4be), [`67c7426`](https://github.com/fluojs/fluo/commit/67c74265bb177b6652c79744932eec585968dfac), [`4eae1bc`](https://github.com/fluojs/fluo/commit/4eae1bcfd9fe0db90b6ed608cf58969a6f4acc6d), [`44d7d68`](https://github.com/fluojs/fluo/commit/44d7d68497d4c2013ace9dcafdf185ba67f92c4e), [`9f05606`](https://github.com/fluojs/fluo/commit/9f0560690a54e325b4eb90d0a156c5a751f0868b), [`1bdd6be`](https://github.com/fluojs/fluo/commit/1bdd6becdb77881f29e05b3d94fe79a56fccc17a), [`56e25f9`](https://github.com/fluojs/fluo/commit/56e25f9a8aadabcd9e8f9560903999bcfa8a5248), [`56bdbf6`](https://github.com/fluojs/fluo/commit/56bdbf6ec8f2791a53f54827ac3fea5e5e6ccb1d), [`a0b1bf7`](https://github.com/fluojs/fluo/commit/a0b1bf7b8663d32f17c8b14feb65c4a5d7ae1535), [`7447bf4`](https://github.com/fluojs/fluo/commit/7447bf49d1beea2c4b9943a0eb826bfcca0c7937), [`6dc7de3`](https://github.com/fluojs/fluo/commit/6dc7de31c82d669dd79febe3c86577112604bf40), [`b1a5604`](https://github.com/fluojs/fluo/commit/b1a5604c7b7430d239342c15446c9da26df48ab4), [`73d14ba`](https://github.com/fluojs/fluo/commit/73d14ba7f2b1e32976a2578d2904861c939a277d), [`b9c267d`](https://github.com/fluojs/fluo/commit/b9c267d1bf609f5f6d720ac9888f45d93c274ab8), [`a300bde`](https://github.com/fluojs/fluo/commit/a300bde7122ba41c39c25e101bd485a115538505), [`abc2046`](https://github.com/fluojs/fluo/commit/abc2046f13836b6972b188b06598998706ff3416), [`8f80684`](https://github.com/fluojs/fluo/commit/8f80684659d786b6866c6ac852c3ba0e8274c79e), [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607), [`ab19f61`](https://github.com/fluojs/fluo/commit/ab19f610ec89c246a771f1664d1c8a780a696285), [`5148ced`](https://github.com/fluojs/fluo/commit/5148ced427a2037b3fbf1c7faba46f769a9304f7)]:
  - @fluojs/core@3.0.0
  - @fluojs/runtime@4.0.0
  - @fluojs/drizzle@4.0.0
  - @fluojs/redis@3.0.0
  - @fluojs/di@4.0.0
  - @fluojs/prisma@3.0.0
  - @fluojs/http@4.0.0

## 3.0.0

### Major Changes

- [#3986](https://github.com/fluojs/fluo/pull/3986) [`70dab3f`](https://github.com/fluojs/fluo/commit/70dab3f22c65939aa315a7e6a8fc9eb20f4b9bd0) Thanks [@ayden94](https://github.com/ayden94)! - Version Terminus together with the Drizzle 3 peer dependency transition. Terminus
  keeps its health indicator API and runtime behavior, but its optional
  `@fluojs/drizzle` peer now targets the new major rather than Drizzle 2.

  Migration: Applications using Terminus Drizzle health indicators must upgrade
  `@fluojs/drizzle` to 3 alongside Terminus 3. Keep one unnamed default Drizzle
  registration and assign distinct names to additional registrations; inject
  additional clients through their matching `getDrizzle*Token(name)` tokens.
  Applications not using the optional Drizzle integration do not need to install
  Drizzle. The Prisma and Redis integrations remain available.

### Patch Changes

- [#3964](https://github.com/fluojs/fluo/pull/3964) [`3030e5e`](https://github.com/fluojs/fluo/commit/3030e5e4f00414fb11c856633bb3a767af81ceac) Thanks [@ayden94](https://github.com/ayden94)! - Consolidate internal blank and duplicate health-result diagnostic key allocation while preserving collision suffixes, encounter order, and public health/readiness behavior.

- Updated dependencies [[`364061e`](https://github.com/fluojs/fluo/commit/364061e43ae0e90e25b2fb71303ff60fa51976a2), [`ce70426`](https://github.com/fluojs/fluo/commit/ce70426f3bf29430c4eb941f8e94baaf8f78d364), [`a719508`](https://github.com/fluojs/fluo/commit/a7195088aaaa787db909bcdb63e1fe31bf15bfa3), [`a34789a`](https://github.com/fluojs/fluo/commit/a34789af807b87f134feb66f756ab1242946bf05), [`b09163b`](https://github.com/fluojs/fluo/commit/b09163b28b7a7c8b093d904f7eefe360729ac33f), [`ae7ac12`](https://github.com/fluojs/fluo/commit/ae7ac128cf6555ae752031f57390a5f186fe8016), [`00525a8`](https://github.com/fluojs/fluo/commit/00525a81b37166889cbf9d742d5a7cc0ca2b92ef), [`6320fdd`](https://github.com/fluojs/fluo/commit/6320fdd52f40a9c3d2e5dca3694e84c17a6e1dcf), [`63920ab`](https://github.com/fluojs/fluo/commit/63920ab592ec57e39c3155906b0068de26238b5a), [`adedc3a`](https://github.com/fluojs/fluo/commit/adedc3a1f4dcdfde8c9325d063ce36cfbb5f5d7e), [`985dcd0`](https://github.com/fluojs/fluo/commit/985dcd0e532bc63d59253bafc0a9bf8cf73781f6), [`942f673`](https://github.com/fluojs/fluo/commit/942f673d34d58a9093d7012253913aec9143ff45), [`8f7c69d`](https://github.com/fluojs/fluo/commit/8f7c69d3c0c50b8a0cbd6abff51dba4d08e67991), [`12c47ae`](https://github.com/fluojs/fluo/commit/12c47ae9a3da31bc6a6d336ccfc6f5f61d11674d), [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8), [`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035)]:
  - @fluojs/runtime@3.1.3
  - @fluojs/http@3.2.0
  - @fluojs/drizzle@3.0.0
  - @fluojs/core@2.1.3
  - @fluojs/di@3.1.3

## 2.0.3

### Patch Changes

- [#3831](https://github.com/fluojs/fluo/pull/3831) [`f4b7257`](https://github.com/fluojs/fluo/commit/f4b72574ecf3f57ca22716fe334ce2a0629357f5) Thanks [@ayden94](https://github.com/ayden94)! - Make explicitly designated framework-owned public service classes resolve through compatible same-realm package copies while preserving named token isolation and existing module visibility rules.

- Updated dependencies [[`862fb52`](https://github.com/fluojs/fluo/commit/862fb52acb2d2a67c4aa6667f93d8a7c4f82718d), [`96a0180`](https://github.com/fluojs/fluo/commit/96a0180f00f14296e9961d703de2ede386a8489a), [`5ff6861`](https://github.com/fluojs/fluo/commit/5ff686131040d9b02fdc79cfc9da849e98bb4744), [`c8a2906`](https://github.com/fluojs/fluo/commit/c8a29069f758341f6b9103a3419c9a194d79a6fa), [`10b121f`](https://github.com/fluojs/fluo/commit/10b121fc044fa1e348dfd95af26798c65597a631), [`f4b7257`](https://github.com/fluojs/fluo/commit/f4b72574ecf3f57ca22716fe334ce2a0629357f5)]:
  - @fluojs/http@3.1.3
  - @fluojs/runtime@3.1.2
  - @fluojs/core@2.1.2
  - @fluojs/di@3.1.2

## 2.0.2

### Patch Changes

- [#3768](https://github.com/fluojs/fluo/pull/3768) [`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4) Thanks [@ayden94](https://github.com/ayden94)! - Migrate first-party consumers to the consolidated Core and DI declarations.
  Generated application and mixed starters retain their global module visibility
  through `Module({ global: true })`; microservice starters retain local module
  visibility. Runtime and testing use the shared wrapper type names and scope
  literals, and Terminus uses `Optional.create` for its existing optional dependencies.
  Commands, starter modes, provider resolution, and resource ownership are unchanged.

  Upgrade these consumers together with the Core and DI updates.
  Migration details are in `docs/getting-started/migrate-core-di-declarations.md`
  and its Korean companion.

- [#3777](https://github.com/fluojs/fluo/pull/3777) [`146d6a0`](https://github.com/fluojs/fluo/commit/146d6a072e9027a83cb908905047be2f3334d049) Thanks [@ayden94](https://github.com/ayden94)! - Unify Terminus standalone indicator construction on `XHealthIndicator.create(options)`. Remove the dedicated `createHttpHealthIndicator`, `createMemoryHealthIndicator`, `createDiskHealthIndicator`, `createPrismaHealthIndicator`, `createDrizzleHealthIndicator`, and `createRedisHealthIndicator` free factories. Memory and disk indicators are now exported only from `@fluojs/terminus/node`; their root exports and value-provider helpers are removed. Preserve the DI-backed Prisma, Drizzle, and Redis provider factories, class identity, constructors, readiness behavior, response semantics, and timeout-settlement ownership.

  Remove the redundant runtime `createHealthModule` compatibility helper. `HealthModule.forRoot(options)` remains the sole runtime health module registration path and continues to expose the same `/health` and `/ready` behavior.

  Remove `createHttpHealthIndicatorProvider` as well. Replace its entry in `indicatorProviders` with `HttpHealthIndicator.create(options)` in `TerminusModule.forRoot({ indicators: [...] })`; the HTTP indicator is a standalone instance and does not require DI-backed provider assembly.

  Migration: replace `createXHealthIndicator(options)` with `XHealthIndicator.create(options)`. Import `MemoryHealthIndicator` and `DiskHealthIndicator` from `@fluojs/terminus/node`; register standalone instances through `TerminusModule.forRoot({ indicators: [...] })`. Keep `createPrismaHealthIndicatorProvider`, `createDrizzleHealthIndicatorProvider`, and `createRedisHealthIndicatorProvider` only when Terminus must resolve those dependencies from DI. Replace `createHealthModule(options)` with `HealthModule.forRoot(options)`.

- Updated dependencies [[`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`e0b559c`](https://github.com/fluojs/fluo/commit/e0b559c0e481c48917386e23f0a09af0532cbb1b), [`4617a9c`](https://github.com/fluojs/fluo/commit/4617a9c0097281603d6fb5ce97a60941b2f310d4), [`ed57b76`](https://github.com/fluojs/fluo/commit/ed57b760ba6f73c38e5a91a77606e4e1c1af74ca), [`78fed4b`](https://github.com/fluojs/fluo/commit/78fed4bf1fcfd8c6a00c616d87131ec7b92b1a92), [`0def58e`](https://github.com/fluojs/fluo/commit/0def58eec9c7cd78a260d80c3e7faa85fd7e7711), [`30e2295`](https://github.com/fluojs/fluo/commit/30e229563ce56fe20b82fd978883d248f57acd66), [`5ad001e`](https://github.com/fluojs/fluo/commit/5ad001ecf0bb091a1447930ede22be2e0a17078a), [`7b20f50`](https://github.com/fluojs/fluo/commit/7b20f5038f19c4d3910c5fd0bcdfdad0d5fec686), [`146d6a0`](https://github.com/fluojs/fluo/commit/146d6a072e9027a83cb908905047be2f3334d049)]:
  - @fluojs/core@2.1.1
  - @fluojs/di@3.1.1
  - @fluojs/runtime@3.1.1
  - @fluojs/http@3.1.1

## 2.0.1

### Patch Changes

- [#3722](https://github.com/fluojs/fluo/pull/3722) [`3f5afea`](https://github.com/fluojs/fluo/commit/3f5afea7763009df75082a5a07b70ee821ab718e) Thanks [@ayden94](https://github.com/ayden94)! - Link the Terminus README to the canonical health/readiness and lifecycle Docs, clarifying readiness admission, endpoint protection, and shutdown ownership without changing runtime behavior.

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

- [#3578](https://github.com/fluojs/fluo/pull/3578) [`cebc230`](https://github.com/fluojs/fluo/commit/cebc2304da92856c1ec148401d6aa496a34163cb) Thanks [@ayden94](https://github.com/ayden94)! - Reject duplicate default and trimmed named `RedisModule.forRoot(...)` registration identities during bootstrap before a Redis client is created.

  Migration: Register the unnamed default Redis client at most once, and give every additional Redis registration a distinct trimmed `name`. Consumers using `@fluojs/cache-manager`, `@fluojs/cron`, `@fluojs/email`, `@fluojs/queue`, `@fluojs/terminus`, or `@fluojs/throttler` with Redis must use the corresponding major release.

### Minor Changes

- [#3683](https://github.com/fluojs/fluo/pull/3683) [`21866e5`](https://github.com/fluojs/fluo/commit/21866e5356eff74c95eeb8ce3785f44635726d58) Thanks [@ayden94](https://github.com/ayden94)! - Add `TerminusModule.forRoot({ imports })` so DI-backed Prisma, Drizzle, and named Redis indicator providers can resolve dependency tokens owned by ordinary sibling modules. Terminus registers `indicatorProviders` in its own module scope, so a dependency module imported only into the surrounding application module is invisible to the indicators. `@fluojs/runtime` now preserves that module isolation for optional tokens: an optional token is `undefined` only when no provider registers it anywhere in the bootstrap graph; an existing but inaccessible sibling token fails module-graph validation with `MODULE_VISIBILITY_ERROR`. A missing required named Redis token and an existing but unimported optional Prisma or Drizzle owner token therefore fail bootstrap, while absent optional Prisma or Drizzle owner modules still let the application bootstrap and report the corresponding indicator as `down` at health-check request time.

- [#3638](https://github.com/fluojs/fluo/pull/3638) [`7192cc4`](https://github.com/fluojs/fluo/commit/7192cc45852412730c9cf75cb158fce3e358dd6d) Thanks [@ayden94](https://github.com/ayden94)! - Allow health indicators to opt out of `/ready` with `readiness: false` while preserving their `/health` diagnostics.

- [#3689](https://github.com/fluojs/fluo/pull/3689) [`547c6d4`](https://github.com/fluojs/fluo/commit/547c6d4ff3328eab7423d32dd01a7f51ca979758) Thanks [@ayden94](https://github.com/ayden94)! - Add DI-backed route-scoped middleware options for generated health and readiness endpoints.

### Patch Changes

- [#3637](https://github.com/fluojs/fluo/pull/3637) [`f9ca2fd`](https://github.com/fluojs/fluo/commit/f9ca2fd7ff7c32caeb014dea424f2f9e47be8d5c) Thanks [@ayden94](https://github.com/ayden94)! - Remove stale pending changelog content that was already released in `1.0.5`.

- [#3685](https://github.com/fluojs/fluo/pull/3685) [`0c910f8`](https://github.com/fluojs/fluo/commit/0c910f8b962ee42a6980c2c69975342bfc984313) Thanks [@ayden94](https://github.com/ayden94)! - Keep lifecycle-aware dependency health probes serialized through raw probe settlement and normalize thrown health-check failures as unavailable.

- [#3690](https://github.com/fluojs/fluo/pull/3690) [`542cdb6`](https://github.com/fluojs/fluo/commit/542cdb6cec4ff02dd648e2d7c967ba2b4838416c) Thanks [@ayden94](https://github.com/ayden94)! - Align the published Terminus NestJS migration guidance with shipped health and readiness endpoint behavior, including binary traffic admission, readiness body states, and additive readiness checks.

- [#3695](https://github.com/fluojs/fluo/pull/3695) [`cc3ea1c`](https://github.com/fluojs/fluo/commit/cc3ea1cc01292e7d91606cd11c1ae9937b431367) Thanks [@ayden94](https://github.com/ayden94)! - Clarify in the published README that moving Node listener helpers to `@fluojs/platform-nodejs` preserves application-owned Terminus registration and health/readiness behavior.

- Updated dependencies [[`06c5c62`](https://github.com/fluojs/fluo/commit/06c5c620ae821fb4181ea019cb16d3756d1fa81a), [`903a56e`](https://github.com/fluojs/fluo/commit/903a56e1c081b5f939331cb1390aa1b7db7be192), [`c6b0af7`](https://github.com/fluojs/fluo/commit/c6b0af7926e1f94b36ead0ed2678dbd984790ac6), [`21866e5`](https://github.com/fluojs/fluo/commit/21866e5356eff74c95eeb8ce3785f44635726d58), [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3), [`9b0072a`](https://github.com/fluojs/fluo/commit/9b0072ac78a3e014d71cf5905a1c1fa82ed12eb1), [`71b72d2`](https://github.com/fluojs/fluo/commit/71b72d2138e255740216d3a4a76c9a60e054ccbd), [`296056b`](https://github.com/fluojs/fluo/commit/296056bcd9579be703da21a9eb6584698bef2b8b), [`520573c`](https://github.com/fluojs/fluo/commit/520573c4e0324962e31ae59a0ba2612aafbd9639), [`eb0ee7f`](https://github.com/fluojs/fluo/commit/eb0ee7fc97bb174607fa87f2deeb93ebd46d6340), [`45f8fbd`](https://github.com/fluojs/fluo/commit/45f8fbd8f5302558369eb6e9697e64c4ecd7e2a1), [`23ca767`](https://github.com/fluojs/fluo/commit/23ca7678677b9dc492add364873b210e8d0a6317), [`6c927c1`](https://github.com/fluojs/fluo/commit/6c927c16e8e728f91583dc398444dfbab86befa3), [`17b943e`](https://github.com/fluojs/fluo/commit/17b943ec3ca550a832801f82687d490fa79eb68b), [`8cf4e8c`](https://github.com/fluojs/fluo/commit/8cf4e8cd19394918f0c642ad0d01a08932d1fb84), [`91c7b32`](https://github.com/fluojs/fluo/commit/91c7b3245b7d168b49eeff551be06998cb20b8cd), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`9b1c3ed`](https://github.com/fluojs/fluo/commit/9b1c3ed648e4c48c24384879cc587aedec1ba00e), [`3509d7c`](https://github.com/fluojs/fluo/commit/3509d7cc9307635580b377b77ca7151b8603a5d9), [`d5f38c2`](https://github.com/fluojs/fluo/commit/d5f38c2137a93f2f7bd5d268cadb629efc024c8d), [`0519dba`](https://github.com/fluojs/fluo/commit/0519dba35d2e8f41a9b9722814c7c291517e1bf2), [`8e191c2`](https://github.com/fluojs/fluo/commit/8e191c2c9664bf58b402875b7a40b02b5ade012e), [`be208de`](https://github.com/fluojs/fluo/commit/be208de88d953871463d5ec2e3bd1be026df5f32), [`81e4fb5`](https://github.com/fluojs/fluo/commit/81e4fb5743d83e286fc3d3dac6999ce281c2a9a3), [`6dbb83a`](https://github.com/fluojs/fluo/commit/6dbb83abe63ac413256778d31c803c21440a0e67), [`fe20982`](https://github.com/fluojs/fluo/commit/fe2098252d6ed29a0eaae2b755f44593fab07bbb), [`07ee78e`](https://github.com/fluojs/fluo/commit/07ee78ef2ace90727645896fd4cc78c083f6d438), [`8a54766`](https://github.com/fluojs/fluo/commit/8a547669f1fa2151aca018304fe1e833e3bc5230), [`8fef9fa`](https://github.com/fluojs/fluo/commit/8fef9fa22b82f6ca878c19eaae7b06c31cfb0573), [`857ff80`](https://github.com/fluojs/fluo/commit/857ff80a7cd62f475a64853de9be17b8d1fe8604), [`c378726`](https://github.com/fluojs/fluo/commit/c3787268fa10004e1dac8864dba3b43c01f6112c), [`4ba6ca5`](https://github.com/fluojs/fluo/commit/4ba6ca596c86a6b04c130c7985f9bce264eff9fa), [`ade494a`](https://github.com/fluojs/fluo/commit/ade494a6fd6f81a7605ab45781fbe0a754c22b93), [`9380550`](https://github.com/fluojs/fluo/commit/9380550c6986dd8af05896899c2b1c5814c7db79), [`583c7fc`](https://github.com/fluojs/fluo/commit/583c7fcb28ed127ced8ac05eff5bd81fce2c4eb6), [`746a853`](https://github.com/fluojs/fluo/commit/746a853d71ca7fc2903b8bccb9b4d9b35818f976), [`5da3256`](https://github.com/fluojs/fluo/commit/5da325630b49718b9e1711f93287ebc40df145ea), [`0d130d5`](https://github.com/fluojs/fluo/commit/0d130d5210ee3b4a02811aedd4f86bcc06818a7d), [`3659e65`](https://github.com/fluojs/fluo/commit/3659e652400060a2a8171ebe520df40dd1466a58), [`deca575`](https://github.com/fluojs/fluo/commit/deca575cad1405fa7a45034fa4880ee7d1a808ea), [`b8e9bbd`](https://github.com/fluojs/fluo/commit/b8e9bbdfac77ac83ccbc250948cc6e13146f265c), [`790bef1`](https://github.com/fluojs/fluo/commit/790bef16538c17e081f7f1f1677b093e61ff695a), [`eeb915e`](https://github.com/fluojs/fluo/commit/eeb915e9f65dba01e518ddb85c5928f39374b282), [`1ecaea2`](https://github.com/fluojs/fluo/commit/1ecaea2bfe3f9fa5c229fe5707e2b6c94378136b), [`b6343ea`](https://github.com/fluojs/fluo/commit/b6343ea89db7d7131aded2d3b829425046e70a1b), [`01aaf36`](https://github.com/fluojs/fluo/commit/01aaf368394bfab437eea90304b5e84c1ef2d406), [`e9971be`](https://github.com/fluojs/fluo/commit/e9971be5b0dc30acec10b86f0de128b202fb91a4), [`f6385dc`](https://github.com/fluojs/fluo/commit/f6385dc4623581f47efe8a95c45d4f8f274dc7c2), [`8e79be1`](https://github.com/fluojs/fluo/commit/8e79be1d5520e2144eb16bb40766f3619dfba6a9), [`a7cffb1`](https://github.com/fluojs/fluo/commit/a7cffb16d9f1ba4ad8eea4ffc7d751b2913dd51d), [`403ceda`](https://github.com/fluojs/fluo/commit/403ceda12b252cc8796d2ce531e0a306892aea01), [`e161518`](https://github.com/fluojs/fluo/commit/e161518bba08151ba4f801409e6343e22f7c5dab), [`ba71ce7`](https://github.com/fluojs/fluo/commit/ba71ce75291c12846ebeae0b90d73fc908c71f33), [`26b1ae7`](https://github.com/fluojs/fluo/commit/26b1ae73a4901201094da154b63904091baba835), [`af7485d`](https://github.com/fluojs/fluo/commit/af7485d4c02cd262a99a89d7b130897a04c516a7), [`8131ce1`](https://github.com/fluojs/fluo/commit/8131ce135cbcef8ba3d9b2eb7628176ab850c36b), [`8354f8c`](https://github.com/fluojs/fluo/commit/8354f8cb3b038ff85948296e18bb97880a291389), [`adf739a`](https://github.com/fluojs/fluo/commit/adf739a14c8584497c5bf09504e0f523fefc2fff), [`95d8b23`](https://github.com/fluojs/fluo/commit/95d8b23c238cf6aa61fb89a3874a7f11d8434685), [`2aef2a7`](https://github.com/fluojs/fluo/commit/2aef2a7cabe819e32b6bcc07ebc3ecbad34cc049), [`af24ce9`](https://github.com/fluojs/fluo/commit/af24ce9c5410ea16550f9dca280d005817674c6a), [`1e06150`](https://github.com/fluojs/fluo/commit/1e0615082fd6b9a449a20adeced131eeea856faf), [`44125db`](https://github.com/fluojs/fluo/commit/44125db098f68fc751bc5300c5abe7036a403736), [`50a22dd`](https://github.com/fluojs/fluo/commit/50a22dd22774eedfa4847e81d22f6cb592d2a30e), [`3315deb`](https://github.com/fluojs/fluo/commit/3315debb05f38b69645a6c396192e4a5736958b0), [`344d9bc`](https://github.com/fluojs/fluo/commit/344d9bc15c59ac45572eb63aa3d3c06858d19549), [`a431f72`](https://github.com/fluojs/fluo/commit/a431f72580b8d94b643dcb94071d1bc903c00b88), [`c69aa43`](https://github.com/fluojs/fluo/commit/c69aa43c951398a34ab6593479e9785f1adf4c18), [`6e4272a`](https://github.com/fluojs/fluo/commit/6e4272afd17ea18177330a4e9de6d2745fb2d6d9), [`cebc230`](https://github.com/fluojs/fluo/commit/cebc2304da92856c1ec148401d6aa496a34163cb), [`1ba9703`](https://github.com/fluojs/fluo/commit/1ba970357e404638f513a84a45da7358ea7384b4), [`fbc2d1b`](https://github.com/fluojs/fluo/commit/fbc2d1b76077079e325b30eca93f36d573f5093d), [`1890041`](https://github.com/fluojs/fluo/commit/18900418405732b2452402d8b3537050349c9473), [`ac6e32c`](https://github.com/fluojs/fluo/commit/ac6e32c0e108e236800c497342d8e5e66b9175a9), [`152a25e`](https://github.com/fluojs/fluo/commit/152a25e986eaad51634c0ef77cbe2f12b86807c7), [`f8af8e3`](https://github.com/fluojs/fluo/commit/f8af8e36731378121835396025e3b847c66c10bb), [`605a0fc`](https://github.com/fluojs/fluo/commit/605a0fcd1194332d51694f7e59323c897fe5c566), [`2dc5ee8`](https://github.com/fluojs/fluo/commit/2dc5ee8771e4b6dfb24a740e44bae0000bee1409), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`29f2766`](https://github.com/fluojs/fluo/commit/29f2766eba394f50291b3413b85fd637286165c7), [`edf4092`](https://github.com/fluojs/fluo/commit/edf4092030e434ca306735953298d81808b69995), [`acd28a9`](https://github.com/fluojs/fluo/commit/acd28a962b35f577890c47c9c535e4058f373846), [`6f421dc`](https://github.com/fluojs/fluo/commit/6f421dc9e8313948166b9bd8a70a68bdd2c1bae7), [`78b0a8f`](https://github.com/fluojs/fluo/commit/78b0a8fb59e69a4526f247211f0eb244f4a3abd2), [`547c6d4`](https://github.com/fluojs/fluo/commit/547c6d4ff3328eab7423d32dd01a7f51ca979758), [`1817f04`](https://github.com/fluojs/fluo/commit/1817f04a2629f05147faea76cd3615cf1cca28ac), [`c7210fe`](https://github.com/fluojs/fluo/commit/c7210fed9b5883d5bee92863197c344ff6b6210c), [`fe84a43`](https://github.com/fluojs/fluo/commit/fe84a438fa1544365059be80955013cccb5389e5), [`7b61b03`](https://github.com/fluojs/fluo/commit/7b61b03239f2f4f7bc9692fbf430731798909317), [`19a1abe`](https://github.com/fluojs/fluo/commit/19a1abe728bda9dae7c2eb90b4174ca4e2b15cf8), [`68e03c4`](https://github.com/fluojs/fluo/commit/68e03c4b5702fa182317e9ea8413fe0557cd3617), [`9d91b0e`](https://github.com/fluojs/fluo/commit/9d91b0e1ed02e2f8db1676e67ba1dd655f8311b2), [`b245fba`](https://github.com/fluojs/fluo/commit/b245fba06dcb7f9762c2ff15b674a6fac8d39758), [`cc3ea1c`](https://github.com/fluojs/fluo/commit/cc3ea1cc01292e7d91606cd11c1ae9937b431367), [`80505f3`](https://github.com/fluojs/fluo/commit/80505f388e3c96f4aaccc6d9b89975919827481c), [`fc36262`](https://github.com/fluojs/fluo/commit/fc362629bac81234dc52fe1c50d3b717bbb9fbd9)]:
  - @fluojs/http@3.0.0
  - @fluojs/runtime@3.0.0
  - @fluojs/core@2.0.0
  - @fluojs/di@3.0.0
  - @fluojs/drizzle@2.0.0
  - @fluojs/prisma@2.0.0
  - @fluojs/redis@2.0.0

## 1.1.0

### Minor Changes

- [#2473](https://github.com/fluojs/fluo/pull/2473) [`6f75ef9`](https://github.com/fluojs/fluo/commit/6f75ef9636e136459952d273a9a189ef0b8a7b67) Thanks [@ayden94](https://github.com/ayden94)! - Expose the runtime health module readiness-registration contract and harden Terminus health/readiness optional-peer regression coverage for consumer-visible readiness composition seams.

### Patch Changes

- [#2340](https://github.com/fluojs/fluo/pull/2340) [`31d9a8e`](https://github.com/fluojs/fluo/commit/31d9a8ef71d78e0e6f6bb81216248ff1ded1220a) Thanks [@ayden94](https://github.com/ayden94)! - Harden Terminus health indicators by rejecting invalid indicator timeout budgets and cancelling HTTP probe response bodies after status checks.

- [#2393](https://github.com/fluojs/fluo/pull/2393) [`1e87363`](https://github.com/fluojs/fluo/commit/1e873635cf4d8af4c831aa96e5efbc9992f5fddd) Thanks [@ayden94](https://github.com/ayden94)! - Export the documented Terminus indicator-provider token, make Prisma health provider resolution prefer lifecycle-aware default or named Prisma service seams while retaining raw-client fallback and root optional-peer safety, and scope in-flight indicator serialization to each Terminus service/container.

- Updated dependencies [[`3fafdff`](https://github.com/fluojs/fluo/commit/3fafdffe85fc15f542844b977d8ca40db5c58439), [`c3bc3d6`](https://github.com/fluojs/fluo/commit/c3bc3d6c45fd08d43dbd28eb0d87f780430d9caa), [`bfc2aeb`](https://github.com/fluojs/fluo/commit/bfc2aebb3a2dd03c2ce0509585bca4b5d78a5588), [`1261d96`](https://github.com/fluojs/fluo/commit/1261d96ecae66576fe26fae0a39f03458307e6a4), [`d7e3a98`](https://github.com/fluojs/fluo/commit/d7e3a981e9edd6ec098af1827b2081c49c5197e7), [`33fac0d`](https://github.com/fluojs/fluo/commit/33fac0de23de4e2585355c914bda0427c8eed100), [`e6d0c70`](https://github.com/fluojs/fluo/commit/e6d0c70868a520dd2a4379789dc5ccbfb1e01351), [`6f75ef9`](https://github.com/fluojs/fluo/commit/6f75ef9636e136459952d273a9a189ef0b8a7b67), [`2854c36`](https://github.com/fluojs/fluo/commit/2854c366d99c191eae3416e375b9db577711aaff), [`83e7a7d`](https://github.com/fluojs/fluo/commit/83e7a7ddf75812f88ab65ab280e4f5f94adea3ff), [`a951bc1`](https://github.com/fluojs/fluo/commit/a951bc195261331810bc8791df1041ab51d14ebb), [`337c0e2`](https://github.com/fluojs/fluo/commit/337c0e2eeeabce3c4e6fa1749c6919f62a88d925), [`ea78a19`](https://github.com/fluojs/fluo/commit/ea78a1985114392a1658509bd7132987dd289942), [`ccb11fa`](https://github.com/fluojs/fluo/commit/ccb11fab16cc3f8db4dd000ca609b0bf544b72c6), [`e8dd36e`](https://github.com/fluojs/fluo/commit/e8dd36e53e1be1bc96f69587cc7d3641ffdf3896)]:
  - @fluojs/runtime@2.0.0
  - @fluojs/di@2.0.0
  - @fluojs/http@2.0.0
  - @fluojs/core@1.1.0

## 1.0.5

### Patch Changes

- [#2227](https://github.com/fluojs/fluo/pull/2227) [`54d99c4`](https://github.com/fluojs/fluo/commit/54d99c4ddb0318767a9fa774eb76bd895739e41b) Thanks [@ayden94](https://github.com/ayden94)! - Harden Terminus health/readiness diagnostics by preventing overlapping probes for the same timed-out indicator instance and preserving platform diagnostic payloads when user indicator keys collide with reserved platform keys.

- Updated dependencies [[`5d8fc23`](https://github.com/fluojs/fluo/commit/5d8fc23b199d4b617c6342f109c24e03970af9b4), [`2fa4902`](https://github.com/fluojs/fluo/commit/2fa490247c329d63d32e6ad8208de380490a0451), [`be3fb55`](https://github.com/fluojs/fluo/commit/be3fb55b02f9fcdae66db5efc29089e87ce409ed)]:
  - @fluojs/http@1.1.2
  - @fluojs/runtime@1.1.8

## 1.0.4

### Patch Changes

- [#2050](https://github.com/fluojs/fluo/pull/2050) [`7228f64`](https://github.com/fluojs/fluo/commit/7228f64da296096ced9971b7926c2731d7177271) Thanks [@ayden94](https://github.com/ayden94)! - Clarify Terminus runtime-boundary documentation and route memory sampling through the Node runtime seam while preserving existing health indicator behavior.

- Updated dependencies [[`6bbbf6a`](https://github.com/fluojs/fluo/commit/6bbbf6addd0f626db3bd8b0ddb442ae8f33236e1)]:
  - @fluojs/di@1.1.0
  - @fluojs/runtime@1.1.6

## 1.0.3

### Patch Changes

- [#1993](https://github.com/fluojs/fluo/pull/1993) [`d27a381`](https://github.com/fluojs/fluo/commit/d27a3810f7a0053ff490c21564f419af9f80e33f) Thanks [@ayden94](https://github.com/ayden94)! - Align Terminus Redis diagnostics and Metrics option responsibility contracts with lifecycle-aware tests, public documentation, and TSDoc coverage.

- Updated dependencies [[`d675879`](https://github.com/fluojs/fluo/commit/d675879e7401c248baff4576974bc519c2aa6629), [`0c6f149`](https://github.com/fluojs/fluo/commit/0c6f1497db78d1d6c8175206df0f1cb5d1bc74f8), [`778e748`](https://github.com/fluojs/fluo/commit/778e748b30ff272a3b9d013f71f0e807c4563b57), [`494c6f6`](https://github.com/fluojs/fluo/commit/494c6f667e0487c149124b5af28a720f22cd9016), [`6e92478`](https://github.com/fluojs/fluo/commit/6e924781c31d4be551ec3f3a9a196a07dc637940), [`3dddc88`](https://github.com/fluojs/fluo/commit/3dddc88748bd3fac07cc059ff79b2995fe9292b0)]:
  - @fluojs/core@1.0.3
  - @fluojs/runtime@1.1.1
  - @fluojs/di@1.0.3
  - @fluojs/drizzle@1.0.1
  - @fluojs/http@1.1.0
  - @fluojs/prisma@1.0.1

## 1.0.2

### Patch Changes

- [#1871](https://github.com/fluojs/fluo/pull/1871) [`62ec07f`](https://github.com/fluojs/fluo/commit/62ec07f15abe872b47a6373832ff0deeba4dc6e6) Thanks [@ayden94](https://github.com/ayden94)! - Allow repeatable same-type Terminus indicator providers to coexist without DI token collisions and cover indicator timeout behavior through request-facing health/readiness endpoint tests.

- Updated dependencies [[`01ea60e`](https://github.com/fluojs/fluo/commit/01ea60eff7a8d3b30509aff8aaf21649178a9fad), [`5fa7b54`](https://github.com/fluojs/fluo/commit/5fa7b549e760cb6b1be82a7e7e7c1f7e011b0ea2), [`3aa93d9`](https://github.com/fluojs/fluo/commit/3aa93d9bbea28342f225b727f2ec0640acdf7986)]:
  - @fluojs/di@1.0.1
  - @fluojs/runtime@1.1.0
  - @fluojs/core@1.0.1

## 1.0.0

### Patch Changes

- 758d1df: Reject blank health indicator result keys as down diagnostics and lazy-load Node filesystem access so root Terminus imports stay runtime-safe. Node-specific memory/disk indicators are also available from the `@fluojs/terminus/node` subpath.
- 967840a: Harden Terminus health diagnostics so malformed indicator results and platform health/readiness failures remain visible as deterministic down contributors.
- d3504c6: Make Terminus Drizzle health checks lifecycle-aware by resolving the public Drizzle wrapper token before raw ping fallback, so shutdown and stopped Drizzle integrations now report unavailable health/readiness.

  Expose the `/ready` request context to runtime health readiness checks so integrations can resolve public runtime status providers without importing runtime internals.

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
- Updated dependencies [c5521e0]
- Updated dependencies [3465437]
- Updated dependencies [d9bff54]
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
- Updated dependencies [ea08719]
- Updated dependencies [9f168b1]
- Updated dependencies [49c22da]
- Updated dependencies [b6f8754]
- Updated dependencies [00f4d90]
- Updated dependencies [f1a94b2]
- Updated dependencies [ea86ded]
- Updated dependencies [de78f42]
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
- Updated dependencies [dc8fff1]
- Updated dependencies [d3504c6]
  - @fluojs/http@1.0.0
  - @fluojs/core@1.0.0
  - @fluojs/runtime@1.0.0
  - @fluojs/di@1.0.0
  - @fluojs/drizzle@1.0.0
  - @fluojs/prisma@1.0.0
  - @fluojs/redis@1.0.0

## 1.0.0-beta.6

### Patch Changes

- [#1629](https://github.com/fluojs/fluo/pull/1629) [`758d1df`](https://github.com/fluojs/fluo/commit/758d1dfbe2d4c5de32077f832cbbbca957a271a4) Thanks [@ayden94](https://github.com/ayden94)! - Reject blank health indicator result keys as down diagnostics and lazy-load Node filesystem access so root Terminus imports stay runtime-safe. Node-specific memory/disk indicators are also available from the `@fluojs/terminus/node` subpath.

- [#1704](https://github.com/fluojs/fluo/pull/1704) [`d3504c6`](https://github.com/fluojs/fluo/commit/d3504c6a822bdab95bb638852dba2d9b865fc34f) Thanks [@ayden94](https://github.com/ayden94)! - Make Terminus Drizzle health checks lifecycle-aware by resolving the public Drizzle wrapper token before raw ping fallback, so shutdown and stopped Drizzle integrations now report unavailable health/readiness.

  Expose the `/ready` request context to runtime health readiness checks so integrations can resolve public runtime status providers without importing runtime internals.

- Updated dependencies [[`2159d4f`](https://github.com/fluojs/fluo/commit/2159d4f35993af7f5b6e056afd535a02d1831cab), [`3465437`](https://github.com/fluojs/fluo/commit/3465437399e8e6ecdfca68fa8f5ccb02d5a9c52f), [`d9bff54`](https://github.com/fluojs/fluo/commit/d9bff543e337eaa7654fae5e25dcaef2784fa8d1), [`aaab8c4`](https://github.com/fluojs/fluo/commit/aaab8c440caddbf32e7657b859e36a238c7ea3f0), [`9f168b1`](https://github.com/fluojs/fluo/commit/9f168b1121760b8e32faee34332cc4590008fdff), [`b6f8754`](https://github.com/fluojs/fluo/commit/b6f8754e3d3247b29c412b5b5b20353ac60115a8), [`f1a94b2`](https://github.com/fluojs/fluo/commit/f1a94b2e184c8f4507294a826676d36b218a5bbb), [`b74832f`](https://github.com/fluojs/fluo/commit/b74832f7d3d17a7d0bb071dabcced291f3543f44), [`f0dce1f`](https://github.com/fluojs/fluo/commit/f0dce1f493688907e60b27701b6d7d664a352294), [`d3504c6`](https://github.com/fluojs/fluo/commit/d3504c6a822bdab95bb638852dba2d9b865fc34f)]:
  - @fluojs/di@1.0.0-beta.7
  - @fluojs/drizzle@1.0.0-beta.4
  - @fluojs/core@1.0.0-beta.5
  - @fluojs/prisma@1.0.0-beta.5
  - @fluojs/redis@1.0.0-beta.4
  - @fluojs/runtime@1.0.0-beta.12

## 1.0.0-beta.5

### Patch Changes

- Updated dependencies [[`de78f42`](https://github.com/fluojs/fluo/commit/de78f42839c54af97369c37e6fc1cc7985b9f5fb)]:
  - @fluojs/prisma@1.0.0-beta.4

## 1.0.0-beta.4

### Patch Changes

- Updated dependencies [[`dc8fff1`](https://github.com/fluojs/fluo/commit/dc8fff11bc0880667cebba3aa808ed4e9eef1299)]:
  - @fluojs/drizzle@1.0.0-beta.3
  - @fluojs/prisma@1.0.0-beta.3
  - @fluojs/redis@1.0.0-beta.3

## 1.0.0-beta.3

### Patch Changes

- Updated dependencies [[`01d5e65`](https://github.com/fluojs/fluo/commit/01d5e65f053db99704d9cb30585c75b94dd38367), [`1911e11`](https://github.com/fluojs/fluo/commit/1911e110e7dbb5296238ccc0a2e167ed6f34df86), [`16420f9`](https://github.com/fluojs/fluo/commit/16420f9055ca885a459522625f8ff605f0b109b6), [`ea08719`](https://github.com/fluojs/fluo/commit/ea08719da615cf60bcd6d9ac848c0d19f8ac538a), [`89f6379`](https://github.com/fluojs/fluo/commit/89f637935736c0fe9c52668a5b714c5c0e394af1), [`28ca2ef`](https://github.com/fluojs/fluo/commit/28ca2efb3d3464cc3573da5143924908146b459d)]:
  - @fluojs/http@1.0.0-beta.3
  - @fluojs/di@1.0.0-beta.4
  - @fluojs/prisma@1.0.0-beta.2
  - @fluojs/runtime@1.0.0-beta.4

## 1.0.0-beta.2

### Patch Changes

- [#1365](https://github.com/fluojs/fluo/pull/1365) [`967840a`](https://github.com/fluojs/fluo/commit/967840a02b6fee7dfcdb9b051cb83b0e62abe385) Thanks [@ayden94](https://github.com/ayden94)! - Harden Terminus health diagnostics so malformed indicator results and platform health/readiness failures remain visible as deterministic down contributors.

- Updated dependencies [[`288a0b1`](https://github.com/fluojs/fluo/commit/288a0b1a9a7ee26fd94a1ff66d20390ec94cfd06), [`00f4d90`](https://github.com/fluojs/fluo/commit/00f4d9015c597a7f6dd660a5697cf8389022611a), [`4333cee`](https://github.com/fluojs/fluo/commit/4333cee59deefe0e96e96903e8a2681cd174761f)]:
  - @fluojs/di@1.0.0-beta.2
  - @fluojs/drizzle@1.0.0-beta.2
  - @fluojs/redis@1.0.0-beta.2
  - @fluojs/runtime@1.0.0-beta.2
