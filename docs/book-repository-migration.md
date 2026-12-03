# Book repository migration (#4330)

[한국어](./book-repository-migration.ko.md)

Read the [current series](https://github.com/fluojs/fluo-books/blob/main/book/README.md) in `fluojs/fluo-books`. For a citation to the previous location use the [immutable framework snapshot](https://github.com/fluojs/fluo/tree/984140aec8e1cab4d6c84da27bc2c8fa75a33d51/book). Old `fluo/blob/main/book/...` links still work because this change retains the files, not because GitHub redirects them. #4331 must decide which old links to preserve before removing those files.

| Revision | Evidence |
| --- | --- |
| Framework source `984140aec8e1cab4d6c84da27bc2c8fa75a33d51` | 299 tracked paths under `book/`, including previous editions, editorial guidance and the manifest. |
| Preservation import `b5138c96da1568e0c2634765ea67407da57ef8df` | Reachable from destination `main`; all 299 path, mode and blob entries match the source. |
| [Destination `69ee98e`](https://github.com/fluojs/fluo-books/tree/69ee98e608a515e1e5390c9d01d78dd1599c137f) | All 299 paths retained. Framework links use pinned evidence; independent CI [run 46862730062](https://github.com/fluojs/fluo-books/actions/runs/46862730062) succeeded. |

On December 2, 2026 the destination frozen install, `book:check:ko`, `book:check`, `test` and `verify` exited 0. Verification covered 72 chapters (24/28/20), 1,324 internal fragments in bilingual mode, and 22 tests. The fragment audit corrected 58 broken links; none remained in that run. A separate private backup matched all 299 source blobs. Manuscript checks are not builds of 72 applications, deployments, or live database, broker, mail and payment integrations.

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

## Root verification

On Node 24.21.0 and pnpm 10.4.1, `pnpm book:check:ko && pnpm book:check` retained all 72 chapters. Platform governance also completed with filesystem reads of the preserved `book/` denied. `pnpm verify:docs` built 113 static pages; six rendered pages linked to the new repository. The five affected package test files passed 66 tests. `node --test tooling/ci/verification-plan.test.mjs` passed 63 tests: executable Markdown selects the regression shards while ordinary prose retains its documentation-only plan.

The initial read-only release-readiness run is not a pass. After pinning npm and pnpm for subprocesses, the release gate passed its package, app and tooling test runs but the full CLI sandbox could not launch its required Chrome channel. The maintainer subsequently installed Chrome. On December 3, 2026, a later full run of `pnpm verify:release-readiness && node tooling/release/verify-changeset-release-lane.mjs --lane=stable --base-ref=origin/main` exited 0 on root head `d0f46e37bedfc1c4bf38d5e4dbc2c486b9a5b64e`: the full CLI sandbox, read-only release readiness and stable Changesets lane passed. Earlier failed runs remain historical failures; smoke-only results are not full verification.

That successful receipt applies only to the recorded root head, not to the commit correcting this document or any later head. Applicable checks on the corrected head and root GitHub `Verify` require separate exact-head evidence; destination CI does not satisfy either. The canonical release workflow still requires full release-readiness verification.
