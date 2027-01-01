---
name: verify-local
description: Reproduce full local CI only on explicit request after independent reviews pass.
---

# Optional local verification

Only the [lead](../execute-lane/SKILL.md) runs this diagnostic, after all
selected reviewers pass. No path automatically requires a run or waiver.
Confirm the original issue digest, pinned base SHA, clean reviewed HEAD and
absence of other writers. For a lane, first save the trusted primary guard's
[`accept-local` output](../execute-lane/references/guard.md#accept-reviews-before-requested-local-ci)
for this attempt and exact set of reviews. Use the canonical runner in the
assigned checkout:

```text
pnpm verify:local --plan --base-ref <base-sha>
pnpm verify:local --base-ref <base-sha> --lane-review <absolute-acceptance-json-path>
```

The plan is not execution. Omit `--lane-review` only for standalone runs.
The runner consumes a lane acceptance once and freezes `laneReview` in
`host-launch.json` before checks start. Its digest binds task output to
the launch. Use the receipt path printed by the CLI: each lane run stores
its own `receipt.json` alongside its plan, including on failure. A retry
requires fresh acceptance; never delete or reuse a run directory.
Keep the original acceptance, logs, environment, receipt and exit status.
Recheck identity after completion. Report omission as not
run, never PASS. After environment repair repeat failed or affected checks;
never splice partial runs into a full receipt. A changed target needs fresh
checks and reviews. Resolve applicable failures before publication.
This stage cannot replace focused tests,
selected `pnpm test:node` or required GitHub CI, or authorize remote actions.
