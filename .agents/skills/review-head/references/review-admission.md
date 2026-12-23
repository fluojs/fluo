# Exact-head review admission

## Explanatory-document retention

The CLI observes previous/current merge-bases against immutable origin/base,
both authored path sets, and their actual head-to-head delta with
`--no-renames -z`. The delta intersected with the union of authored paths must
be nonempty explanatory Markdown. A closed allowlist admits root/package
README pairs, `docs/guides`, `docs/getting-started` and `docs/architecture` Markdown. Instructions, governance, tests/fixtures,
generated or machine-read Markdown, MDX and unknown roles are excluded.
Every non-explanatory authored path must retain identical raw blob SHA-256
and Git mode at both heads, including paths previously authored then removed.
Unavailable or uncertain Git evidence requires full review.

Only a canonical previous PASS under the identical contract and full effective
policy permits retaining active code/verification axes. Contract is always
fresh; no inactive axis gains a PASS. Preparation independently re-observes Git
and matches the canonical fresh dispatch. Every fresh reviewer still receives
the complete diff, source footprint and new-head focused receipts. Full policy,
its digest and the approved axis floor remain unchanged.

The current-head fact's optional `retention` has exactly:
`version:1`, `previous_head_sha`, `new_head_sha`, `contract_sha256`,
`policy_sha256`, `previous_merge_base_sha`, `new_merge_base_sha`,
`previous_review`, `previous_accepted_at`, `changed_files`, `compared_files`.
`previous_review` preserves the complete canonical PASS and original identities.
`changed_files` is the sorted unique authored delta. Each sorted unique
comparison is exactly `{path, axes, previous_sha256, new_sha256,
previous_mode, new_mode}`, with sorted unique retained code/verification axes.
Git observes absence as null; absent, changed or unreadable non-prose blobs/modes
cannot retain PASS. Every nested hop and original envelope head is validated.
The CLI reauthenticates complete coverage and bytes both at admission and
observation. Changed contract/policy, missing previous PASS or tampering removes
the exception. Local-checks, omission audits, generated-integration receipts
and full current-head GitHub CI retain their independent exact-head gates.

## Machine interface

Take the current `obs.preflightPolicy` from lane `plan`. Its `sha256` binds
both the fixed contract and effective axes. Do not substitute the artifact's
own `sha256` (the implementation binding) for this policy digest.

Each new reviewer returns exactly `reviewer`, `agent`, `reviewed_head_sha`,
`preflight_sha256`, `verdict_signal`, `blockers`, `evidence`, and `observations`;
`preflight_sha256` equals
the effective policy digest.
`agent` must equal the registered target for that axis. New `record` review
successes carry this complete aggregate input with `ok:true`. Stored legacy
facts with the old five keys or six keys including `agent` retain full
head/policy/verdict/blocker validation and their original bytes and acceptance
bindings, including every retention hop; new inputs cannot use that path.
Stored envelopes with modern evidence must include both new fields and meet
all new requirements. Partial shapes and unknown keys are rejected.
`evidence` contains exact `{acceptance,locations}` entries: a non-empty
criterion identifier and a non-empty array of repository-relative `file:line`
locations. PASS requires at least one entry. Every verdict includes
`observations`, an array of non-empty strings (possibly empty), which never
changes the aggregate verdict or canonical blockers.
Assemble:

```text
{ head_sha, preflight_sha256, active_axes, reviews }
```

`aggregateReviewerGate(input, policy, retention?)` validates this payload.
`buildReviewFact(input, headSha, policy, retention?)` derives the persisted verdict; the
lead must not invent aggregate fields independently of the envelopes.
Only the CLI supplies the optional final argument from stored facts and Git.
The external four-key payload stays unchanged: `active_axes` is the full
effective policy and `reviews` contains exactly the fresh required envelopes.
Caller-supplied retention is rejected. Omitting the final argument preserves
the original exact-head behavior. `validateReviewFact(value, headSha, policy)`
accepts optional stored retention, validating fresh and retained coverage
without rewriting original reviewer heads or legacy facts.
Record the input through the CLI, which re-observes the policy and head.
The inline command is shown below. For a [transfer](review-transfer.md) append
`--review-delivery-authority <absolute-path>`; never put the authority in
`--value` or the reviewer envelope.

```text
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs set-fact --root . --lane <lane.json> --issue <n> --kind review --head <sha> --value '<input-json>'
```

For a native transfer, use `review-pending` with the delivery authority. A
non-null `submission` is assembled from complete authenticated responses only;
pass it unedited to `set-fact --kind review` with its head, the same authority
and `--review-sequence` when the returned sequence is non-null. Missing axes
must be completed. If all axes are present but the grant changed, re-plan and
prepare the current wave; never relabel an old submission. The writer repeats
all checks. Only `admission: "stored"` confirms the fact. An ignored outcome or a
stage-only record is not a fact, regardless of the process exit status.
