# Native workflow validation

## Static gates

- Four entrypoints, five execution stages, and four knowledge skills match
  the machine manifest in `.agents/README.md`.
- Every skill has matching name and description frontmatter.
- Knowledge skills declare `compatibility: omo`.
- Execution uses one issue, fresh Git/GitHub observations and no session replay.
- Retired entrypoints are absent; stage imports resolve to their new owners.

## Behavioral gates

```text
node --test .agents/skills/execute-lane/scripts/*.test.mjs
pnpm exec vitest run tooling/governance/omo-native-contracts.test.ts tooling/governance/search-issue-native.test.ts tooling/governance/search-artifact-migration.test.ts tooling/governance/create-ledger-*.test.ts tooling/governance/issue-implement-native.test.ts tooling/governance/review-head-native.test.ts tooling/governance/omo-native-assets.test.ts
```

Exercise the published ledger and actual Git worktrees. Check guard and
ownership with isolated fixtures, not real remote writes. Run the original
`pnpm test:node` suite when selected. Never treat a partial run as CI.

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

## Behavioral migration

| Risk | Current verification |
| --- | --- |
| Incomplete intake, changed membership, substituted plans | create-ledger publication and source-binding governance tests |
| Real issue body, independent findings and registration | search-issue runtime and label tests with an isolated transport |
| Conflicting writers, lost responses, new checkout and failure limits | `ownership.test.mjs` |
| Changed issue, branch or HEAD, missing approvals, CI, duplicate PR | `guard.test.mjs` using an actual Git worktree and published plan |
| Review evidence and policy floor | `preflight-review.test.mjs` and review-head governance tests |
| Exact remote cleanup | `cleanup-remote.test.mjs` against a bare repository |
| Check selection, tool availability and prepared inputs | focused companions, toolchain and readiness tests |
| Unowned tests and false-green receipts | Node verification catalog, plan, reporter, runner and React receipt tests |

Contracts for worker reattachment, automatic adoption, managed command
transport, persisted execution projections and v5-only shards were retired
with those features. They are not v6 capabilities. Historical schema readers
and their fixtures do not count as live verification. The lead must also check
actual closure, evidence quality and external state as described in the
[trust boundaries](THREAT_MODEL.md).
