# Native workflow validation

## Static gates

- Four entrypoints, five execution stages, and four knowledge skills match
  the machine manifest in `.agents/README.md`.
- Every skill has matching name and description frontmatter.
- Knowledge skills declare `compatibility: omo`.
- Active execution uses v4 observations, not DAG/session-bound control state.
- Retired entrypoints are absent; stage imports resolve to their new owners.

## Behavioral gates

```text
node --test .agents/skills/execute-lane/scripts/*.test.mjs
pnpm exec vitest run tooling/governance/omo-native-contracts.test.ts tooling/governance/search-issue-native.test.ts tooling/governance/search-artifact-migration.test.ts tooling/governance/create-ledger-*.test.ts tooling/governance/issue-implement-native.test.ts tooling/governance/review-head-native.test.ts tooling/governance/omo-native-assets.test.ts
```

Exercise the real CLI with isolated git/GitHub fixtures. Cover mandatory
preflight, docs/test/full axis selection, actual-diff expansion, out-of-scope
re-preflight, malformed/missing/stale reviews, review-before-local-CI ordering,
fix-back, PR creation/push gating, remote CI, authority, cleanup, and resume.
No test should pin prose wording or use fixed sleeps for correctness.

## Manual migration capture operation

The `manualChecks` entry `migration-receipt-capture` in
`tooling/ci/local-verification-manifest.json` inventories an independent manual
operation. From the repository root (`cwd: "."`), run:

```sh
node tooling/ci/verification-environment.mjs prepare
node --test .agents/skills/execute-lane/scripts/migration-receipt-capture.integration.mjs
```

Use a clean committed checkout, the locked Node/pnpm toolchain, Git, and a local
Unix Docker daemon supporting Linux/arm64. Preparation builds the pinned
verification image; retain its image ID, key and platform separately from the
integration result. Operational capture additionally needs network access to
fetch the approved producer's dependencies and space for independent Git
checkouts and temporary images. Candidate installation and execution stay
offline, without host mounts or credentials. The test uses controlled test
authority; it grants no real lane or historical receipt authority.

The unit route remains
`node --test .agents/skills/execute-lane/scripts/migration-receipt-capture.test.mjs`.
It checks the closed two-command profile, authority rejection and manual
classification without running Docker. The `.integration.mjs` file is excluded
from `test:node` and Vitest discovery. It is not a PR task, required host check,
release job or replacement for the existing `runner-integration` host check.
It requires separate image builds, actual dependency fetch, isolated Git
fixtures and incomplete termination checks; no automatic cadence or measured
execution cost currently justifies adding it to those routes.

Retain the complete integration stdout/stderr (including TAP when selected by
the Node test reporter) and the printed evidence roots under
`node_modules/.cache/migration-integration-*` and `migration-operational-*`
before worktree cleanup. These owner-controlled roots contain separate capture
streams, receipt/observation references, CLI invocation results and Docker
cleanup observations. Successful non-fixture capture is checked through the
independent reader with exact producer, contract, Git and pinned runtime
bindings. Fixture success is rejected by that reader. Fixture timeout and a
separate committed operational candidate's production timeout retain partial
streams without a completed receipt or observation; cleanup checks target only
the resources belonging to each capture. The shared pinned base image remains.

Image preparation, plan selection, synthetic receipts, fixture rejection and
skip are never operational PASS. Report unavailable Docker, image, network,
dependency fetch or completion observation as unavailable/failure. Actual
successful non-fixture execution, pre-admission rejection and incomplete
execution have distinct evidence, independent of remote canonical CI.

## Evidence and authority

Preflight binds source/base evidence and the implementation contract. Reviewer
envelopes bind exact head and accepted contract; the aggregate includes exactly
the effective axes. Local CI runs after review and captures individual command
exit codes. A new head requires fresh review except for the Git-authenticated
explanatory retention exception; changed contract or policy invalidates it.
Cover closed role exclusions, both merge-bases and authored diffs, disjoint
upstream changes, complete raw blob SHA-256/mode comparisons,
deletion/rename/symlink/mode changes, original canonical PASS/identity and every
nested hop. Missing, uncertain, stale or tampered proof requires full review.
Full policy/floor/digest remain fixed; only fresh dispatch shrinks. Preparation
independently checks Git, complete diff/footprint and focused receipts. Legacy
callers without optional retention keep their original exact-head behavior and
stored bytes. Local-check/waiver and remote CI never inherit previous-head evidence.

The lead validates branch/worktree/optional PR identity before mutation. Merge
requires same-head review, local CI, remote CI, mergeability, and a grant.
Publishing remains GitHub Actions-only. Test fixtures never grant authority.

Historical shared schemas and lane-ledger verifier tests remain regression
coverage for planning and old artifacts, not prerequisites for a v4 DAG run.
