# Book repository migration (#4330)

[한국어](./book-repository-migration.ko.md)

Read the [current series](https://github.com/fluojs/fluo-books/blob/main/book/README.md) in `fluojs/fluo-books`. For a citation to the previous location use the [immutable framework snapshot](https://github.com/fluojs/fluo/tree/984140aec8e1cab4d6c84da27bc2c8fa75a33d51/book). GitHub does not redirect old framework Book URLs to the new repository.

## Root retirement (#4331)

The retirement candidate removes 273 manuscript paths from the framework checkout. The exact retained set is the following 26 compatibility pages (both listed locales):

| English | Korean |
| --- | --- |
| `ch01-microservices-intro.md` | `ch01-microservices-intro.ko.md` |
| `ch02-tcp.md` | `ch02-tcp.ko.md` |
| `ch03-redis-transport.md` | `ch03-redis-transport.ko.md` |
| `ch04-rabbitmq.md` | `ch04-rabbitmq.ko.md` |
| `ch05-kafka.md` | `ch05-kafka.ko.md` |
| `ch06-nats.md` | `ch06-nats.ko.md` |
| `ch07-mqtt.md` | `ch07-mqtt.ko.md` |
| `ch08-grpc.md` | `ch08-grpc.ko.md` |
| `ch18-graphql.md` | `ch18-graphql.ko.md` |
| `ch21-express-node.md` | `ch21-express-node.ko.md` |
| `ch16-email.md` | `ch16-email.ko.md` |

All paths in the preceding table are under `book/intermediate/`. The remaining four are under `book/beginner/`:

| English | Korean |
| --- | --- |
| `ch18-health.md` | `ch18-health.ko.md` |
| `ch19-metrics.md` | `ch19-metrics.ko.md` |

These paths preserve shipped GraphQL, Microservices and Platform NodeJS README references, including `123-transport-capability-chooser` in both introductions. The six additional pages preserve the protected Email migration section and Terminus and Observability discoverability references in the bilingual migration guides and CONTEXT. They link to the corresponding canonical chapters; they are not redirects or full manuscripts. Other old framework `blob/main/book/` and `tree/main/book/` URLs, including the series hubs, manifest, editorial documents, volume contents, chapters and their fragments, are discontinued at the old location. Use the equivalent destination paths for reading or the immutable source for historical citations.

Root `verify:docs` retains its original command composition: knowledge, package-guide coverage and `book:check`. Both root `book:check` and `book:check:ko` now verify all 13 EN/KO compatibility pairs (26 paths), exact canonical chapter URLs and required legacy headings and fragments offline. Run `pnpm docs:examples-check` and `pnpm exec vitest run --project tooling tooling/docs/verify-book-series.test.ts --maxWorkers=1` separately for executable framework examples and strict manuscript fixture regressions. Actual manuscript authorship verification belongs to the Book repository. Earlier receipts below apply to their recorded historical heads, not to this retirement candidate.

In CONTEXT, chapter-path link labels and inline code/path names identify the corresponding Book chapter, not a required local framework input. The remaining relative links point only to retained compatibility pages; the other live chapter links use the destination repository. Historical snapshot citations and synthetic fixture paths retain their original meaning.

| Revision | Evidence |
| --- | --- |
| Framework source `984140aec8e1cab4d6c84da27bc2c8fa75a33d51` | 299 tracked paths under `book/`, including previous editions, editorial guidance and the manifest. |
| Preservation import `b5138c96da1568e0c2634765ea67407da57ef8df` | Reachable from destination `main`; all 299 path, mode and blob entries match the source. |
| [Initial destination `69ee98e`](https://github.com/fluojs/fluo-books/tree/69ee98e608a515e1e5390c9d01d78dd1599c137f) | Historical independent CI [run 46862730062](https://github.com/fluojs/fluo-books/actions/runs/46862730062) succeeded before the two coverage and anchor fixes. |
| [Corrected destination main `c52b5196a35f94202964383f4bdbd746520c8e78`](https://github.com/fluojs/fluo-books/tree/c52b5196a35f94202964383f4bdbd746520c8e78) | All 299 manuscript paths unchanged from the initial destination. Independent main CI [run 47080088369](https://github.com/fluojs/fluo-books/actions/runs/47080088369) succeeded. |

On December 2, 2026 the destination frozen install, `book:check:ko`, `book:check`, `test` and `verify` exited 0. Verification covered 72 chapters (24/28/20), 1,324 internal fragments in bilingual mode, and 22 tests. The fragment audit corrected 58 broken links; none remained in that run. A separate private backup matched all 299 source blobs. Manuscript checks are not builds of 72 applications, deployments, or live database, broker, mail and payment integrations.

On December 3, 2026, [PR #1](https://github.com/fluojs/fluo-books/pull/1) corrected two independent-review blockers. Package coverage now binds the pinned inventory of 46 manifests to digest `9107e4019f7b890816e70fbf8c9a4090ef5492b6bb7a27c9da7751df27350cf2`; a negative regression rejects simultaneous reduction of chapter packages and framework inventory. Framework website aliases now check fragments against actual pinned anchors for eight MDX files, with a negative regression for nonexistent fragments. Independent review passed at `f1c0b48c5f0703208bf0c0c02723f8c88c988c5c`, as did [PR CI 47078744737](https://github.com/fluojs/fluo-books/actions/runs/47078744737). That head and corrected main share tree `1342c8d1fa4a863e57348c2797bf7eac90019850`. Local verification on corrected main independently confirmed remote main equality, import ancestry and the exact 299-entry import tree; frozen install, `book:check:ko`, `book:check`, `test` and `verify` all exited 0 (Node 24.21.0, pnpm 10.4.1). Both modes checked 72 chapters and all 25 tests passed. The bilingual internal Markdown fragment count remained 1,324, with zero broken; this is not a count of framework website anchors.

The Book owns FluoBlog's product sequence, FluoShop's payment and inventory experiments, and Internals' source traces. Deliberately failing examples and comparisons are teaching material, not framework guarantees. Framework Docs and delegated package READMEs still own public imports, defaults, failures, lifecycle, and resource ownership. Root CI must be able to check these without network access to the Book.

## Reference inventory and compatibility

`node tooling/docs/book-reference-inventory.mjs HEAD` reports the old and new Git trees, path and line for each literal match, reference kind, and canonical destinations for tracked manuscripts. At the fixed source, 739 lines contain `book/` (883 occurrences); five of those lines also contain `main/book/`. These are not disjoint counts. Of the 739 lines, 422 are in `tooling/`, 166 in `docs/`, 74 in historical `metrics.txt` and `pr.diff`, 39 in `packages/`, 12 in `examples/`, 10 in `apps/`, eight in `.agents/`, four in the two root READMEs, and four in `book/`.

| Previous consumer | Owner after migration | Decision and evidence |
| --- | --- | --- |
| Root, Docs and example indexes; English website links | `fluojs/fluo-books` for reading; Docs for framework guarantees | Current entry points link to the corresponding language or chapter. Historical deep links in framework summaries still resolve to the preserved tree. Do not assume a redirect after #4331. |
| Shipped README references | The corresponding package owns its API | Retain working legacy links rather than releasing packages solely for navigation. The Email migration gate requires paired README companions: its new framework guide is accompanied by a patch Changeset. |
| Raw chapter reads, code fences, sentinels and change triggers | Local framework guides, package source and executable tests | JWT still compiles and probes its provider graph, Config still mutates all four recipes, HTTP adapters still check public imports, and both testing guides check `.test` and `.spec` discovery. Runtime/DI source ranges are checked against the shared SHA-256 fixtures. |
| Book structure and selection paths | Destination checks for ongoing authorship; root checks for the preserved copy | Keep manifest, both locales, negative path fixtures and CI full-scope selection. Framework CI does not download the Book or treat destination CI as a framework test. |
| Agent guidance, archived reports, old URLs | Repository workflow owners; historical artifacts remain fixed | Agents use the destination for educational changes. Do not rewrite historical reports. The path-by-path inventory identifies old URLs separately from local paths and synthetic fixtures. |

The import is a manuscript and includes no independent application build. Its verification runs the executable test/spec discovery exercise; it does not certify the chapter projects. For the root authored diff use `git merge-base origin/main HEAD`, `git diff --exit-code <merge-base> HEAD -- book/`, and the actual root `git rev-parse HEAD`, not the destination SHA. At implementation the observed `origin/main` was `528cb7d312d71435288da085b20172932532ecb0`; its merge-base with the issue was the fixed source. There was no sibling diff in the Book or the inspected website entry points. Full local `pnpm verify:local` was not requested.

After #4326 merged as `8071311a76571728cc334b8918b21d4598bbc031`, the integration retained that sibling's Book changes without authoring changes to the 299 preserved paths and kept `apps/docs/` removed. Website validation now belongs to `fluojs/fluo-docs`. Its [PR #1](https://github.com/fluojs/fluo-docs/pull/1) corrected five messaging-guide Book links (Event Bus, CQRS, Queue, Cron and Notifications); reviewed head `c8850b1799000f261a2abb62b1c47eb683af0365` passed [PR CI 47090856035](https://github.com/fluojs/fluo-docs/actions/runs/47090856035). The merged main `da4ec46ab617d31b89a063220d7c6aa1b311f2be` passed [independent main CI 47091404610](https://github.com/fluojs/fluo-docs/actions/runs/47091404610). Local pre-commit verification also checked 114 guide tests, 109 routes, 1,812 internal links/anchors and five rendered Book links; that dirty artifact is not the clean main CI receipt. Framework root `pnpm verify:docs` now runs knowledge, package-guide coverage and Book checks; the website build and locale checks remain independently owned. No deployment was performed.

## Root verification

The following historical results precede the destination fix-back.

On Node 24.21.0 and pnpm 10.4.1, `pnpm book:check:ko && pnpm book:check` retained all 72 chapters. Platform governance also completed with filesystem reads of the preserved `book/` denied. `pnpm verify:docs` built 113 static pages; six rendered pages linked to the new repository. The five affected package test files passed 66 tests. `node --test tooling/ci/verification-plan.test.mjs` passed 63 tests: executable Markdown selects the regression shards while ordinary prose retains its documentation-only plan.

The initial read-only release-readiness run is not a pass. After pinning npm and pnpm for subprocesses, the release gate passed its package, app and tooling test runs but the full CLI sandbox could not launch its required Chrome channel. The maintainer subsequently installed Chrome. On December 3, 2026, a later full run of `pnpm verify:release-readiness && node tooling/release/verify-changeset-release-lane.mjs --lane=stable --base-ref=origin/main` exited 0 on root head `d0f46e37bedfc1c4bf38d5e4dbc2c486b9a5b64e`: the full CLI sandbox, read-only release readiness and stable Changesets lane passed. Earlier failed runs remain historical failures; smoke-only results are not full verification.

That successful receipt applies only to the recorded root head, not to the commit correcting this document or any later head. Applicable checks on the corrected head and root GitHub `Verify` require separate exact-head evidence; destination CI does not satisfy either. The canonical release workflow still requires full release-readiness verification.

During the December 3 fix-back, root HEAD `fe8796b44a5dcaab3673ea4fb0bc1d9b38e656fb` with the two migration receipt edits was checked against merge-base `984140aec8e1cab4d6c84da27bc2c8fa75a33d51`: zero authored `book/` changes and all 299 paths present. V5–V8, V9b and V10 exited 0; V9a (`FLUO_CLI_SANDBOX_PROFILE=smoke pnpm verify:release-readiness`) exited 1 in the package Vitest suite (4 failed, 8,828 passed). This is not a successful smoke or full release-readiness run. Private backup revalidation (V3) and the original concurrent Node suite (V11) remain lead-owned checks; the final committed root head requires separate evidence. Local browser checks (V9c) are not run; planner-selected remote checks require their actual results.

The failed run lacked an executable `npm` in its inherited PATH; individual assertion messages were not retained, so this is an observed environment difference rather than a proven cause of all four failures.

The subsequently verified integration head was `660f83cfbfb298e66c0d1a6e16b3f8c96df36386`, with actual merge-base `8071311a76571728cc334b8918b21d4598bbc031`. All 13 focused command receipts exited 0 on that head:

| Check | Command and result |
| --- | --- |
| Preparation | `pnpm install --frozen-lockfile` and `pnpm build && pnpm prepare:react-typegen` passed. |
| V1 | Git merge-base, authored Book diff and preserved path checks: zero authored Book changes, 299 paths. |
| V2–V4 | Destination Git tree/remote-main checks, private backup blob comparison (299 matches, lead-owned), and destination frozen install, `book:check:ko`, `book:check`, `test`, `verify` passed. |
| V5 | `pnpm book:check:ko && pnpm book:check` passed. |
| V6 | `pnpm exec vitest run --project tooling tooling/docs/verify-book-series.test.ts tooling/governance tooling/ci/detect-pr-verification-scope.test.ts --maxWorkers=1`: 104 files, 3,483 tests passed. |
| V7 | `pnpm verify:platform-consistency-governance && node tooling/governance/package-production-inputs.mjs` passed. |
| V8 | `pnpm verify:docs` passed (knowledge, coverage and Book checks, not the former root website build). |
| V9a | `FLUO_CLI_SANDBOX_PROFILE=smoke pnpm verify:release-readiness` passed: packages 664 files/8,832 tests, apps 16 files/108 tests, tooling 193 files/4,203 tests, and CLI sandbox smoke including HTTP, WebSocket HMR, build, typecheck, tests and generators. |
| V9b | `node tooling/release/verify-changeset-release-lane.mjs --lane=stable --base-ref=origin/main` passed. |
| V10 | `node --test tooling/ci/verification-plan.test.mjs`: 65 tests passed. |

V9a ran on Darwin arm64 with Node 24.21.0, pnpm 10.4.1 and executable npm 11.19.0, with the pinned pnpm bin and official Node bin prepended to the inherited subprocess PATH; `CI` and `NODE_OPTIONS` were unset. The root catalog selected the apps tests above, not a website suite; independent website verification is recorded separately. The lead-owned original `pnpm test:node` (V11), using default inter-file concurrency, also passed on the integration head: 1,866 total, 1,865 passed, one skipped, zero failed.

These are historical exact-head results, not self-verification of the documentation-only commit recording them. That new head requires separately attached fresh lane evidence and exact-head review. V9a is smoke only: V9c Chrome interaction/browser HMR and full-only `test:browser` remain deferred locally by maintainer direction; planner-selected PR browser checks require actual results, and the canonical release workflow still requires full `pnpm verify:release-readiness --skip-build`. Neither full `pnpm verify:local` nor fresh root PR CI is claimed.
