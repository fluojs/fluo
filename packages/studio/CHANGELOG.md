# @fluojs/studio

## [Unreleased]

## 3.0.0

### Major Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

### Patch Changes

- [#4867](https://github.com/fluojs/fluo/pull/4867) [`8c564f9`](https://github.com/fluojs/fluo/commit/8c564f9117bc19f8a602b296cc2f3b429cbd905a) Thanks [@ayden94](https://github.com/ayden94)! - Format the Next.js adapter and decorator loader, the Vite decorator transform, and the Studio viewer sources with no changes to routing, transform order, or rendered viewer text.

- [#4854](https://github.com/fluojs/fluo/pull/4854) [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared release build artifact acquisition script without changing artifact provenance checks, retry behavior, or cleanup.

- [#4853](https://github.com/fluojs/fluo/pull/4853) [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared Babel configuration and workspace build scripts without changing preset order, package build order, or public behavior.

- [#4788](https://github.com/fluojs/fluo/pull/4788) [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd) Thanks [@ayden94](https://github.com/ayden94)! - Reorganize the English and Korean package READMEs around installation, first use, and key limitations. Follow the linked package guides and references for detailed API and lifecycle contracts. No runtime behavior or public exports change.

- [#4498](https://github.com/fluojs/fluo/pull/4498) [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a) Thanks [@ayden94](https://github.com/ayden94)! - Streamline the English and Korean package READMEs by linking existing detailed operational guidance and reference material, while retaining public usage examples, contract summaries, and existing API behavior.

- [#4946](https://github.com/fluojs/fluo/pull/4946) [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd) Thanks [@ayden94](https://github.com/ayden94)! - Build packages with pnpm 12.31.0 and the existing dependency resolutions. This changes the release toolchain, not the package manager required by applications.

- [#4943](https://github.com/fluojs/fluo/pull/4943) [`7ebd760`](https://github.com/fluojs/fluo/commit/7ebd7605b8e199e296ae68e3e99022f1c358ab74) Thanks [@ayden94](https://github.com/ayden94)! - Fix Studio getting stuck in `connecting` when the sidecar returns `null` for the initial state. The viewer now reports `reconnecting` and opens the live stream without a replay cursor for malformed state responses.

- [#4936](https://github.com/fluojs/fluo/pull/4936) [`0a5a6f8`](https://github.com/fluojs/fluo/commit/0a5a6f8022733dfe435c8634d76df16440f177f8) Thanks [@ayden94](https://github.com/ayden94)! - Keep up to 80 requests visible and selectable in Studio. Studio loads the last 80 snapshot rows in supplied order and places each newly observed live request at the top. On overflow, it removes the first remaining snapshot row regardless of start time. Once only live requests remain, it removes the last row.

  Reconnecting within a sidecar epoch preserves the request list and selection when previously applied requests or snapshots are replayed. Studio still applies diagnostics and other non-request snapshot data before processing subsequent events. Higher sequence numbers still allow fresh updates. This relies on ordered delivery and does not recover missing events.

  Studio matches requests by ID, start instant, method, path, and sanitized URL. Equivalent timestamps (including lowercase `t` and `z`) match; unsupported timestamps are compared as written. Status updates keep their position and any omitted route details. A new request reusing a visible ID replaces just that row, even in the same millisecond or after a missed start event. If all five values match, Studio cannot distinguish a new request from an update or replay.

  Studio tracks up to 1,000 evicted in-flight requests for up to 1,000 sidecar sequence steps. Its 80 retired identities include expired predecessors of visible IDs. Beyond these limits a late update can look new. After in-flight history expires or overflows, a non-start event for an absent ID cannot displace a full list if it started strictly before every visible row.

- [#4816](https://github.com/fluojs/fluo/pull/4816) [`580bb94`](https://github.com/fluojs/fluo/commit/580bb949d5d74bf094e1ef6de17a7be581d724aa) Thanks [@ayden94](https://github.com/ayden94)! - Defer Node built-in imports in the Vite decorator plugin used by Studio's build: load `node:url` only to convert custom Babel config file URLs and `node:path` only for path-based config error diagnostics.

- [#4347](https://github.com/fluojs/fluo/pull/4347) [`9a6ff60`](https://github.com/fluojs/fluo/commit/9a6ff60c7a34e4507fed1c40af697795720d3b3e) Thanks [@ayden94](https://github.com/ayden94)! - Refresh the Vite tooling used to build the packaged Studio viewer. The published entry points and Node.js requirements are unchanged.

- Updated dependencies [[`8176057`](https://github.com/fluojs/fluo/commit/81760578073a569e15f9b370d97d337c9964b715), [`a0992d4`](https://github.com/fluojs/fluo/commit/a0992d4039ea99543a9140194581ae82d8176499), [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e), [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf), [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b), [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd), [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd)]:
  - @fluojs/diagnostics@0.3.0

## 2.0.2

### Patch Changes

- [#3930](https://github.com/fluojs/fluo/pull/3930) [`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035) Thanks [@ayden94](https://github.com/ayden94)! - Introduce portable `@fluojs/diagnostics` as the single owner of shared platform status, graph, trace, timing and static/report/live data contracts and readers. Existing runtime, core/internal, Studio root and feature status imports remain compatible. Preserve wire version 1, legacy route normalization, validation/privacy behavior, typed status details, Node support and runtime resource/lifecycle ownership.

  Migration: existing imports and stored artifacts require no changes. New data-only consumers may install `@fluojs/diagnostics` instead of runtime or Studio implementation. Filters, Mermaid rendering and viewer APIs stay in `@fluojs/studio`; the previously removed `@fluojs/studio/contracts` subpath is not restored. See `docs/getting-started/migrate-diagnostics.md`.

- Updated dependencies [[`8500d74`](https://github.com/fluojs/fluo/commit/8500d74bef6e4d9efbfd79087693d6258c7ff035)]:
  - @fluojs/diagnostics@0.2.0

## 2.0.1

### Patch Changes

- [#3783](https://github.com/fluojs/fluo/pull/3783) [`7b20f50`](https://github.com/fluojs/fluo/commit/7b20f5038f19c4d3910c5fd0bcdfdad0d5fec686) Thanks [@ayden94](https://github.com/ayden94)! - Canonical Studio parsing, filtering, Mermaid, and live-contract imports now use the `@fluojs/studio` root export. The `@fluojs/studio/contracts` subpath is removed; migrate its imports to `@fluojs/studio`, where the former contracts-only platform and timing types are available. Persisted inspect artifacts use `fluo inspect <module-path> --report --output <path>`; raw snapshots and timing artifact readers retain compatibility, while explicitly present malformed timing is rejected. Runtime live declarations reference the runtime-neutral `@fluojs/core/internal` seam rather than Studio. Mermaid output keeps stdout graph-only and sends bootstrap diagnostics to stderr.

- Updated dependencies [[`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`78fed4b`](https://github.com/fluojs/fluo/commit/78fed4bf1fcfd8c6a00c616d87131ec7b92b1a92), [`0def58e`](https://github.com/fluojs/fluo/commit/0def58eec9c7cd78a260d80c3e7faa85fd7e7711), [`7b20f50`](https://github.com/fluojs/fluo/commit/7b20f5038f19c4d3910c5fd0bcdfdad0d5fec686)]:
  - @fluojs/core@2.1.1

## 2.0.0

### Major Changes

- [#3696](https://github.com/fluojs/fluo/pull/3696) [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3) Thanks [@ayden94](https://github.com/ayden94)! - Prepare the coordinated Node.js 24 release with explicit major intent for every current stable public package and minor intent for @fluojs/react. React remains on 0.x; this is not a 1.0 graduation. Pending feature and fix Changesets contribute their notes to the same next release per package, not a second Vite or CLI release. No package versions or changelogs are generated in this preparation change.

  Node-bound packages and generated Node starters adopt the package-owned support range `>=24.0.0 <27`. Config's env-file, default `.env`, and watch features use that Node-only policy while its in-memory root stays portable. Preserve the eight package-wide engine omissions: config, email, i18n, platform-bun, platform-cloudflare-workers, platform-deno, react, and runtime.

  Migration: Node.js 20 and Node.js 22 support is removed. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before upgrading Fluo packages, then replace @fluojs/runtime/node imports with @fluojs/platform-nodejs and @fluojs/runtime/internal-node with @fluojs/platform-nodejs/internal. There is no compatibility shim. Reinstall dependencies and native addons, refresh the lockfile, and verify application startup and shutdown.

  Existing generated projects are not rewritten by a CLI upgrade. Adopt Vite ^8.2.2, Vitest and @vitest/coverage-v8 ^4.1.11 together, migrate build.rollupOptions to build.rolldownOptions, retain the separate Babel application/testing plugins, and remove the Babel ignore rule for src/\*_/_.test.ts. Node starters use node24 and @types/node ^24.0.0. The @fluojs/vite peer contract remains vite >=6.2.0; @fluojs/testing requires vitest ^4.1.11.

  Follow the [English migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.md) or [Korean migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.ko.md). Exact Node 24.0.0 and latest Node 26.x remain separate verification claims; latest Node 24.x owns release automation and Node 26 is never a publish runtime. Actual release and migration-document publication belong to the maintainer through the canonical Changesets workflow on main. This change does not claim publication; [#3169](https://github.com/fluojs/fluo/issues/3169) remains the release umbrella.

### Minor Changes

- [#3675](https://github.com/fluojs/fluo/pull/3675) [`be208de`](https://github.com/fluojs/fluo/commit/be208de88d953871463d5ec2e3bd1be026df5f32) Thanks [@ayden94](https://github.com/ayden94)! - Add explicit `graphNodeId` correlation to Runtime-produced Studio route descriptors and consume it in the Studio route panel without changing existing graph node IDs. Studio continues to parse persisted legacy route descriptors that omit the field by materializing the previous route-node ID convention at the wire boundary.

- [#2851](https://github.com/fluojs/fluo/pull/2851) [`f6385dc`](https://github.com/fluojs/fluo/commit/f6385dc4623581f47efe8a95c45d4f8f274dc7c2) Thanks [@ayden94](https://github.com/ayden94)! - Add immutable React page catalogs and expose compiled route kinds, effective paths, versions, and parameter names through runtime inspection, `fluo inspect`, and Studio diagnostics.

- [#3518](https://github.com/fluojs/fluo/pull/3518) [`e33e11f`](https://github.com/fluojs/fluo/commit/e33e11f15d9fcfe19fb4b89637102bc022885f8e) Thanks [@ayden94](https://github.com/ayden94)! - Serve the packaged Studio viewer through the supported `fluo-studio-viewer` HTTP launch command.

- [#2917](https://github.com/fluojs/fluo/pull/2917) [`93e91a6`](https://github.com/fluojs/fluo/commit/93e91a6fd9625fbc62212b443f7ac38fe06f00ff) Thanks [@ayden94](https://github.com/ayden94)! - Preserve arbitrary string route kinds in static and live Studio artifacts while retaining the legacy `http` default when `kind` is omitted.

- [#3634](https://github.com/fluojs/fluo/pull/3634) [`fe84a43`](https://github.com/fluojs/fluo/commit/fe84a438fa1544365059be80955013cccb5389e5) Thanks [@ayden94](https://github.com/ayden94)! - Make the Studio live wire schema the single type contract used by Runtime producers, and expose normalized parsed route descriptor types without narrowing legacy wire inputs.

### Patch Changes

- [#3668](https://github.com/fluojs/fluo/pull/3668) [`0a18afc`](https://github.com/fluojs/fluo/commit/0a18afc70589c33fa7d0d4974336125f330cc07e) Thanks [@ayden94](https://github.com/ayden94)! - Clarify static graph limits in Studio documentation.

- [#3616](https://github.com/fluojs/fluo/pull/3616) [`4772475`](https://github.com/fluojs/fluo/commit/4772475b02ce84ee7ad532581f5827383fdc5c1b) Thanks [@ayden94](https://github.com/ayden94)! - Correct the packaged Studio README source-entry map.

- [#3615](https://github.com/fluojs/fluo/pull/3615) [`7e04a10`](https://github.com/fluojs/fluo/commit/7e04a106aec8e1ce2d722c2800c293a2d335102e) Thanks [@ayden94](https://github.com/ayden94)! - Contain browser EventSource construction failures in Studio live mode.

- [#3447](https://github.com/fluojs/fluo/pull/3447) [`ad48313`](https://github.com/fluojs/fluo/commit/ad4831301994dd61c0b01e409424b889db8d2db2) Thanks [@ayden94](https://github.com/ayden94)! - Reject timing diagnostics that use bootstrap phase names outside the published contract.

- [#3617](https://github.com/fluojs/fluo/pull/3617) [`c9de01b`](https://github.com/fluojs/fluo/commit/c9de01b9c896657581d40e575339bcd0e6600fc0) Thanks [@ayden94](https://github.com/ayden94)! - Document deterministic filtered and serialized Mermaid rendering in the Studio README.

- [#3681](https://github.com/fluojs/fluo/pull/3681) [`a981ca4`](https://github.com/fluojs/fluo/commit/a981ca40c51ab6ba5b57d47a9e3c5e33d6dc2c9a) Thanks [@ayden94](https://github.com/ayden94)! - Render canonical inspect-report summaries and snapshot-derived fallbacks in Studio static report views.

- [#3422](https://github.com/fluojs/fluo/pull/3422) [`482af10`](https://github.com/fluojs/fluo/commit/482af10b73f50ffa08953782450729db15f2a86b) Thanks [@ayden94](https://github.com/ayden94)! - Keep Studio's Node engine contract independently installable by using runtime-neutral diagnostics declarations instead of a published runtime dependency.

- [#3470](https://github.com/fluojs/fluo/pull/3470) [`29437ff`](https://github.com/fluojs/fluo/commit/29437ffc91db6f1d904b15bdce5c3236fa6f100e) Thanks [@ayden94](https://github.com/ayden94)! - Make static diagnostics file loading failure-safe and ensure the latest selected file wins over slower reads.

## 1.0.8

### Patch Changes

- [#2475](https://github.com/fluojs/fluo/pull/2475) [`a96c675`](https://github.com/fluojs/fluo/commit/a96c675542ba4549f07001cfeb4ae7e2158924d2) Thanks [@ayden94](https://github.com/ayden94)! - Harden Studio live helper contracts by making filtered Mermaid rendering deterministic across serialized snapshots, selecting live route graph nodes by stable route ids, and documenting the Node.js viewer/runtime dependency boundary.

- [#2335](https://github.com/fluojs/fluo/pull/2335) [`ed5eb41`](https://github.com/fluojs/fluo/commit/ed5eb41b55601d47c9d81a8ac82535da20c0f228) Thanks [@ayden94](https://github.com/ayden94)! - Isolate static/report viewer state from stale live sidecar state and cover the packaged `@fluojs/studio/viewer` artifact resolution workflow.

- Updated dependencies [[`3fafdff`](https://github.com/fluojs/fluo/commit/3fafdffe85fc15f542844b977d8ca40db5c58439), [`1261d96`](https://github.com/fluojs/fluo/commit/1261d96ecae66576fe26fae0a39f03458307e6a4), [`6f75ef9`](https://github.com/fluojs/fluo/commit/6f75ef9636e136459952d273a9a189ef0b8a7b67), [`83e7a7d`](https://github.com/fluojs/fluo/commit/83e7a7ddf75812f88ab65ab280e4f5f94adea3ff), [`337c0e2`](https://github.com/fluojs/fluo/commit/337c0e2eeeabce3c4e6fa1749c6919f62a88d925)]:
  - @fluojs/runtime@2.0.0

## 1.0.7

### Patch Changes

- [#2230](https://github.com/fluojs/fluo/pull/2230) [`a82e1be`](https://github.com/fluojs/fluo/commit/a82e1be012df5e8315ba0d0efa509d9c3bc988ac) Thanks [@ayden94](https://github.com/ayden94)! - Harden Studio live request trace validation so body-like request/response payload fields are rejected before viewer state can retain them, and extend static/report artifact coverage for snapshot-plus-timing, report, and standalone timing workflows.

- [#2164](https://github.com/fluojs/fluo/pull/2164) [`c87216f`](https://github.com/fluojs/fluo/commit/c87216f246ca840b896f5f7c1ff5efdcdd31aa26) Thanks [@ayden94](https://github.com/ayden94)! - Preserve internal component identity when static Studio snapshots are filtered so hidden internal dependencies are not reclassified as external nodes in graph rendering or connection inspection.

- Updated dependencies [[`2fa4902`](https://github.com/fluojs/fluo/commit/2fa490247c329d63d32e6ad8208de380490a0451), [`be3fb55`](https://github.com/fluojs/fluo/commit/be3fb55b02f9fcdae66db5efc29089e87ce409ed)]:
  - @fluojs/runtime@1.1.8

## 1.0.6

### Patch Changes

- [#2059](https://github.com/fluojs/fluo/pull/2059) [`0892106`](https://github.com/fluojs/fluo/commit/0892106ff31f4156c8690e939adbb539058cb5e3) Thanks [@ayden94](https://github.com/ayden94)! - Expand Studio live event contract coverage, abort stale sidecar state replay during cleanup, document `isStudioLiveEvent(value)`, and align Studio docs with the shipped `fluo dev --studio` live devtool plus static artifact compatibility.

- Updated dependencies [[`6bbbf6a`](https://github.com/fluojs/fluo/commit/6bbbf6addd0f626db3bd8b0ddb442ae8f33236e1)]:
  - @fluojs/runtime@1.1.6

## 1.0.5

### Patch Changes

- [#2032](https://github.com/fluojs/fluo/pull/2032) [`439d93e`](https://github.com/fluojs/fluo/commit/439d93eb1caa850574410811bac31e8668651192) Thanks [@ayden94](https://github.com/ayden94)! - Add the runtime-connected Studio devtool path with `fluo dev --studio`, a local sidecar live event bridge, runtime snapshot/request instrumentation, and a React/FSD Studio UI while preserving static report compatibility.

- Updated dependencies [[`439d93e`](https://github.com/fluojs/fluo/commit/439d93eb1caa850574410811bac31e8668651192)]:
  - @fluojs/runtime@1.1.3

## 1.0.4

### Patch Changes

- [#2014](https://github.com/fluojs/fluo/pull/2014) [`c87ab77`](https://github.com/fluojs/fluo/commit/c87ab770f57eecbc245f38bab186a65f9d957537) Thanks [@ayden94](https://github.com/ayden94)! - Add a Studio connection explorer for inspecting selected component dependencies, dependents, external links, and related diagnostics from inspect snapshots.

- Updated dependencies [[`01db179`](https://github.com/fluojs/fluo/commit/01db1796ee7af744c2e222f0c20da1a6973e3b6b)]:
  - @fluojs/runtime@1.1.2

## 1.0.3

### Patch Changes

- [#1984](https://github.com/fluojs/fluo/pull/1984) [`8fe1869`](https://github.com/fluojs/fluo/commit/8fe1869b7c2f6ac26b50a04a50be707ac7ff93cb) Thanks [@ayden94](https://github.com/ayden94)! - Fix the packaged Studio viewer so built assets resolve from the exported HTML file path, validate `inspect --report` summaries against their snapshot and timing payloads, and keep Studio build contract tests isolated from repository `dist` artifacts.

- Updated dependencies [[`d675879`](https://github.com/fluojs/fluo/commit/d675879e7401c248baff4576974bc519c2aa6629)]:
  - @fluojs/runtime@1.1.1

## 1.0.2

### Patch Changes

- [#1861](https://github.com/fluojs/fluo/pull/1861) [`92636ee`](https://github.com/fluojs/fluo/commit/92636eee23991859a04f4590871179508dee12fb) Thanks [@ayden94](https://github.com/ayden94)! - Harden Studio viewer rendering for diagnostic documentation links, Mermaid labels, and browser graph external dependency semantics.

- Updated dependencies [[`5fa7b54`](https://github.com/fluojs/fluo/commit/5fa7b549e760cb6b1be82a7e7e7c1f7e011b0ea2)]:
  - @fluojs/runtime@1.1.0

## 1.0.0

### Minor Changes

- 185487f: Expand CLI automation outputs for generation, inspection, migration, scaffolding, and generator metadata.

  Expose Studio-owned snapshot-to-Mermaid rendering helpers and platform snapshot types.

  Refresh the published Fastify adapter dependency metadata to fastify@^5.8.5.

### Patch Changes

- ec504ae: Preserve Studio report and timing artifact parsing by accepting standalone timing diagnostics while failing malformed report envelopes without summaries.
- db1723c: Preserve Studio viewer focus while users search or filter loaded snapshots, and document the packaged viewer entry separately from repo-local development commands.
- 3ccf4e1: Clarify that `@fluojs/studio/viewer` is an asset-only manifest subpath for resolving the packaged HTML viewer entrypoint.
- Updated dependencies [da003a1]
- Updated dependencies [1b0a68a]
- Updated dependencies [93fc34b]
- Updated dependencies [37ae1c5]
- Updated dependencies [48a9f97]
- Updated dependencies [53a2b8e]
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
- Updated dependencies [d3504c6]
  - @fluojs/runtime@1.0.0

## 1.0.0-beta.5

### Patch Changes

- [#1763](https://github.com/fluojs/fluo/pull/1763) [`3ccf4e1`](https://github.com/fluojs/fluo/commit/3ccf4e180a2d8817a0fd3b4439887254808b31c5) Thanks [@ayden94](https://github.com/ayden94)! - Clarify that `@fluojs/studio/viewer` is an asset-only manifest subpath for resolving the packaged HTML viewer entrypoint.

## 1.0.0-beta.4

### Patch Changes

- [#1639](https://github.com/fluojs/fluo/pull/1639) [`db1723c`](https://github.com/fluojs/fluo/commit/db1723cde769526a6ad73e19424fc78297ec745a) Thanks [@ayden94](https://github.com/ayden94)! - Preserve Studio viewer focus while users search or filter loaded snapshots, and document the packaged viewer entry separately from repo-local development commands.

- Updated dependencies [[`b74832f`](https://github.com/fluojs/fluo/commit/b74832f7d3d17a7d0bb071dabcced291f3543f44), [`f0dce1f`](https://github.com/fluojs/fluo/commit/f0dce1f493688907e60b27701b6d7d664a352294), [`d3504c6`](https://github.com/fluojs/fluo/commit/d3504c6a822bdab95bb638852dba2d9b865fc34f)]:
  - @fluojs/runtime@1.0.0-beta.12

## 1.0.0-beta.3

### Patch Changes

- [#1347](https://github.com/fluojs/fluo/pull/1347) [`ec504ae`](https://github.com/fluojs/fluo/commit/ec504aef6cdbfbbe1dd255b067f10a7a4a4ade2e) Thanks [@ayden94](https://github.com/ayden94)! - Preserve Studio report and timing artifact parsing by accepting standalone timing diagnostics while failing malformed report envelopes without summaries.

- Updated dependencies [[`4333cee`](https://github.com/fluojs/fluo/commit/4333cee59deefe0e96e96903e8a2681cd174761f)]:
  - @fluojs/runtime@1.0.0-beta.2

## 1.0.0-beta.2

### Minor Changes

- [#1285](https://github.com/fluojs/fluo/pull/1285) [`185487f`](https://github.com/fluojs/fluo/commit/185487f01a8aaa0fe723b536f6bcaa2ab75cd84f) Thanks [@ayden94](https://github.com/ayden94)! - Expand CLI automation outputs for generation, inspection, migration, scaffolding, and generator metadata.

  Expose Studio-owned snapshot-to-Mermaid rendering helpers and platform snapshot types.

  Refresh the published Fastify adapter dependency metadata to fastify@^5.8.5.
