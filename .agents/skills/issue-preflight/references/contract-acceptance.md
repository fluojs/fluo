# Preflight contract acceptance

Use `../scripts/contracts.mjs`. The accepted version 1 artifact has these
fields:

```text
version, issue, issue_sha256, base_sha, scope, non_scope,
acceptance, validation, predicted_files, active_axes, omitted_axes, sha256,
validation_requirements (optional for legacy artifacts)
```

Use `issueDigest({ title, body })` on the fresh issue observation.
`omitted_axes` maps each inactive axis to its rationale. The constructor
computes the digest; never invent one or add unrecognized keys. The child
does not return the accepted artifact or compute its digest.

The lead supplies `{version:1,stage:"finalize-preflight",root,
footprint:<authenticated raw footprint>,contract_input}` to:

```text
node .agents/skills/execute-lane/scripts/workflow-preparation.mjs finalize-preflight <input.json>
```

`contract_input` contains no `sha256`, `dispatch` or `agent`. Finalization
authenticates the footprint, binds issue/digest/base and validates complete
requirements through `createPreflight` and `validatePreflight`. Success is
`{status:"prepared",kind:"preflight-contract",contract}` and writes no file,
fact or ledger. The lead separately records the artifact from the repository
root:

```text
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs set-fact --root . --lane <lane.json> --issue <n> --kind preflight --value '<artifact-json>'
```

Preserve registered agent identity in the separate successful `record`
wrapper. Rerun `plan`: `obs.preflightPolicy` is the effective policy derived
from the accepted artifact and actual diff. The artifact's `sha256` binds
implementation; the effective policy's `sha256` binds review.

## Explanatory prose retention

This exception does not change the classifier, accepted axes, policy floor
or digest. `isRetentionProsePath` is a narrower closed classification used
only with CLI Git observation: root/package README pairs, selected explanatory
docs directories and numbered Book chapters. Generated, executable,
instruction, governance and machine-read Markdown are excluded. Uncertainty
requires full review. The CLI must authenticate both authored path sets, their
head delta and unchanged non-prose blobs/modes before retaining an active
code/verification PASS; contract always receives fresh review. See
[`review-head`](../../review-head/SKILL.md) for proof shape, nested validation
and invalidation.
