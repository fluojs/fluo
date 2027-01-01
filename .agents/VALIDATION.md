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
pnpm exec vitest run tooling/governance/omo-native-contracts.test.ts tooling/governance/search-issue-native.test.ts tooling/governance/search-issue-handoff.test.ts tooling/governance/verify-lane-ledger*.test.ts tooling/governance/create-ledger-*.test.ts tooling/governance/issue-implement-native.test.ts tooling/governance/review-head-native.test.ts tooling/governance/omo-native-assets.test.ts
```

Exercise the published ledger and actual Git worktrees. Check guard and
ownership with isolated fixtures, not real remote writes. Run the original
`pnpm test:node` suite when selected, [directly or once inside verify](skills/execute-lane/references/guard.md#one-node-run).
Never treat a partial run as CI.

## Coverage

| Risk | Current verification |
| --- | --- |
| Incomplete intake, changed membership, substituted plans | create-ledger publication and source-binding governance tests |
| Real issue body, independent findings and registration | search-issue runtime and label tests with an isolated transport |
| Conflicting writers, lost responses, new checkout, shared slots, 429 cooldown and pending failures | `ownership.test.mjs` |
| Prior databases, mixed-stage failure history, fresh proof and competing retries | `failure-history.test.mjs` |
| Wrong sources, replacement inputs, same-task reissues and deferred Node plans | `review-correction.test.mjs` |
| Changed issue, branch or HEAD, missing approvals, CI, duplicate PR | `guard.test.mjs` using an actual Git worktree and published plan |
| Review evidence and policy floor | `preflight-review.test.mjs` and review-head governance tests |
| Exact remote cleanup | `cleanup-remote.test.mjs` against a bare repository |
| Check selection, tool availability and prepared inputs | focused companions, toolchain and readiness tests |
| Same-attempt `verify` coverage, partial execution and stale proof rejection | `verify-with-node.test.mjs` |
| Unowned tests and false-green receipts | Node verification catalog, plan, reporter, runner and React receipt tests |

Use current evidence only. Keep checks and reviewer responses bound to the
issue, checkout, attempt, selected checks and exact HEAD. The lead verifies
closure, evidence quality and external state as described in the
[trust boundaries](THREAT_MODEL.md).
