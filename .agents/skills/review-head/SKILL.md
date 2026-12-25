---
name: review-head
description: Review one exact local or PR head with the axes selected by preflight and reconciled against the actual diff; return pass, block, or needs-human-check without remote writes.
---

# Review head

This read-only stage belongs to `execute-lane`. A PR is optional. Review
approval is not permission to merge, and reviewers never execute local CI.

## Input and preparation

Require lane/issue identity, accepted preflight, captured base/head, actual
changed paths, implementation report with focused test evidence, and optional
PR identity. The post-review full local CI receipt is not a prerequisite.
When preflight selects CI Node concurrency validation, the lead's completed
original `pnpm test:node` receipt is required before reviewer dispatch on each
implementation, fix-back and conflict-resolution head, after focused checks.
The lead checks actual diff scope and determines the effective axes using the
preflight contract helpers. An out-of-scope change returns to preflight.
Newly implicated axes are added; never trust implementer-reported scope alone.

Before dispatch, the lead materializes the reviewed commit:

```text
git worktree add --detach .worktrees/review-<issue>-<head-prefix> <head-sha>
git -C .worktrees/review-<issue>-<head-prefix> rev-parse HEAD
```

Give each reviewer the absolute checkout path, preflight contract and digest,
captured diff, exact head, and applicable evidence. Reviewers read changed
files from that checkout, never `main`. Inline head observations and captured
check results because a read-only reviewer may have no shell access.

After canonical `plan` selects review and before any reviewer is spawned,
read [exact-head review preparation](references/preparation.md) and run:

```text
node .agents/skills/execute-lane/scripts/workflow-preparation.mjs review <review-input.json>
```

Supply the accepted contract, complete canonical observation, actual diff and
authored paths, and complete exact-head receipts with raw streams. For fix-back,
bind `implementation` to the actual previous/current heads in the implementer Result.

Preparation does not dispatch or record a verdict. Resolve or re-observe an
`input-preparation` gap (`fix_back_eligible:false`), without a product BLOCK or PASS.
Real current-head check failures still follow the local-failure/fix-back path.

## Fix-back evidence

Before assigning and preparing fix-back, read the applicable proof procedure.
Ordinary implementation and conflict resolution do not require fix-back proof.
Do not switch mode, pass a null proof or use supplemental evidence to evade an
unresolved required blocker.

- [Verification coverage](../execute-lane/references/verification-coverage.md):
  check the original findings against the added tests. Reject an unexercised
  path, a weakened assertion, or a change to production behavior.
- [Projected assertion RED/GREEN](references/projected-assertions.md): preserve
  historical evidence before assignment; prove a genuine named test-body
  assertion RED and same-command/argv GREEN. Projection PASS and diagnostic
  mutation are distinct observations, not RED. Follow the preparation reference
  for the bounded persisted-identity coverage proof when explicitly accepted.
- [Biome lint-only fix-back](references/lint-and-release-metadata.md#biome-lint-only-fix-back):
  compare the fixed native linter on both clean committed trees and retain the
  exact-head passing focused `pnpm lint` receipt.
- [Test timeout to assertion](../execute-lane/references/test-sensitivity.md):
  only for an explicitly approved test-only correction. Check both healthy
  passes and each matched timeout/assertion pair, not just the new assertion.
  This cannot clear a product blocker or substitute for projected RED.

### Unchanged existing tooling Vitest assertions

Use the [unchanged tooling comparison](references/tooling-vitest.md#unchanged-existing-tooling-vitest-assertions)
only for selected tests already committed unchanged on both heads. Shared-runner
assertions and independent corrected-head frozen install have distinct scopes.

### Migration receipt correction

Follow the [bounded migration receipt procedure](references/migration-receipt.md)
only for an already approved migration receipt EN/KO pair's historical correction.
Keep original verdicts and evidence; supplemental Linux execution is not reviewer
PASS, the original environment or a substitute for accepted host checks.

### Missing-directory test-assumption correction

Use the [one-file stale-directory exception](references/tooling-vitest.md#missing-directory-test-assumption-correction)
only with explicit preflight approval, observed test-body ENOENT/scandir, fresh
replay and full-file evidence. It is not projected RED or a product behavior proof.

### Changeset-only fix-back

Follow the [Git-only release metadata procedure](references/lint-and-release-metadata.md#changeset-only-fix-back)
for the narrow approved bilingual package README correction. Leave explicit
fix-back proof keys absent; Git metadata does not replace ordinary checks or CI.

### Review evidence handoff

Follow the [readable index and inline handoff](references/preparation.md#review-evidence-handoff).
Give each selected child the returned inline `reviewers[i].input` unchanged;
all axes get the same authenticated common evidence, including the complete
focused command inventory and readable index. No summary or count substitutes.

### Bounded complete review transfer

For `kind:"review-transfer"`, follow the [transfer reader and delivery authority](references/review-transfer.md)
through admission. Give each selected reviewer the unchanged transfer and exact
head binding. [Issue the per-axis challenge](references/review-transfer.md#new-process-reviewers-issue-a-challenge-before-dispatch)
before dispatch. Bind the task ID to that challenge, not to a guessed
session path. Prepare grant-specific `review-read-files.mjs` copies and give
each reviewer the returned directory, count and page ends with the native
`read` instructions, including when reviewing an older checkout. No reviewer
MCP or shell is required. Each assigned reviewer must authenticate and consume the entire
ordered transfer through its own reader before judging; the lead supplies
`--review-delivery-authority` to both review writers. Reading every page is not
PASS; unavailable or invalid delivery prevents a verdict.

## Review wave

Read only the references for selected axes:

- [contract](references/reviewers/contract.md)
- [code](references/reviewers/code.md)
- [verification](references/reviewers/verification.md)

Dispatch all selected axes in one background task batch using each returned
`reviewers[i].dispatch.subagent_type`:
`fluo-contract-reviewer`, `fluo-code-reviewer`, or
`fluo-verification-reviewer`, with `run_in_background: true`. Each registered
agent first reads its matching role reference from the supplied exact-head
checkout. Missing registration or runtime unavailability is typed
`input-preparation` with `fix_back_eligible: false`, recorded through
`execute-lane`'s dispatch admission contract; never use a category substitute
or turn this into implementation fix-back. Each child stays
read-only and reports against the same head and preflight contract. Missing
PR checks before a PR exists are not missing local evidence: the verification
axis judges regression coverage and the implementer's focused test results.
Full local CI runs only for explicitly requested reproduction or diagnosis,
after the selected reviews pass. All approved changes, including
CI/configuration, manifests and lockfiles, proceed directly to publication
after focused checks, any preflight-selected original `pnpm test:node`, and
reviews; full remote CI follows publication. The selected pre-review command
does not claim completion of canonical `pnpm verify:local`.

Use [`scripts/contracts.mjs`](scripts/contracts.mjs) to aggregate exactly one result per selected axis.
Before aggregation or rejecting any envelope, retain each raw reviewer response
with `lane-v4-cli.mjs retro-record --kind review` (see [retrospective-lane](../retrospective-lane/SKILL.md)).
Record lead adjudications/reproductions as separate incident observations.
This preserves false, stale, missing-input and confirmed blockers instead of
overwriting them with the final PASS; it never substitutes for this review gate.
Reject missing, duplicate, malformed, unexpected, or stale evidence. Never
invent a skipped reviewer's PASS. Concrete remediation produces canonical
blockers; unavailable intent or authority produces `needs-human-check`.

Revalidate the head and preflight before accepting the aggregate. Any new
implementation or conflict-resolution head requires fresh review of every
required axis. The only exception is Git-authenticated retention below;
raw old-head envelopes never combine with new-head results.

### Explanatory-document retention

Use the [Git-authenticated retention contract](references/review-admission.md#explanatory-document-retention)
only with a canonical prior PASS, identical contract and full effective policy,
and an admitted explanatory-only authored delta. Contract is always fresh; only
active code/verification axes may retain PASS. Do not submit caller-supplied
retention or mix raw old-head envelopes with fresh ones.

## Machine interface

Use the [envelope and fact admission contract](references/review-admission.md#machine-interface).
The external payload is `{head_sha,preflight_sha256,active_axes,reviews}`.
`preflight_sha256` is the current effective policy digest from `obs.preflightPolicy`;
`active_axes` is the full effective policy, and `reviews` has only fresh required
envelopes. Each new envelope uses the registered agent identity, exact-head
binding, semantic evidence and observations. Only the CLI derives retention from
stored facts and Git, re-observes policy/head and accepts the canonical fact.

## Output and stop

Return `pass | block | needs-human-check`, the head and preflight binding,
effective axes, individual envelopes, and canonical blockers. Record the
review fact through `execute-lane`; it decides fix-back or publication.
An absent full local CI receipt or waiver is not a gate; applicable current-head
local failures still require fix-back, and omission is never a local CI PASS.
Do not push, create/update a PR, merge, or clean up. Review checkout cleanup
belongs to the lead's lane cleanup, not reviewer authority.
