---
name: verify-local
description: Reproduce full local CI only on explicit request after independent reviews pass.
---

# Optional local verification

Only the [lead](../execute-lane/SKILL.md) runs this diagnostic, after all
selected reviewers pass. No path automatically requires a run or waiver.
Confirm the original issue digest, pinned base SHA, clean reviewed HEAD and
absence of other writers. Use the canonical runner in the assigned checkout:

```text
pnpm verify:local --plan --base-ref <base-sha>
pnpm verify:local --base-ref <base-sha>
```

The plan is not execution. For a lane, record the current `work_sha256`
with this run when it starts. Keep actual logs, environment, runner receipt
and exit status. Recheck identity after completion. Report omission as not
run, never PASS. Resolve applicable failures before publication. A correction
requires fresh checks and reviews. This stage cannot replace focused tests,
selected `pnpm test:node` or required GitHub CI, or authorize remote actions.
