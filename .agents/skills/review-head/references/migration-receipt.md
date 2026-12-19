# Migration receipt correction

Use this separate bounded route only for an already approved migration receipt
EN/KO pair's historical verification correction. Keep the original BLOCKs,
native registered reviewer returns, authenticated delivery and canonical
aggregate; compare them with the actual native implementer assignment,
Result and accepted `implement-result` admission. Do not count the child's
`remediated` as an independent verdict.

The authenticated lead chooses the approved producer from its independent clean
checkout. Invoke `node <trusted-checkout>/.agents/skills/execute-lane/scripts/migration-receipt-capture.mjs <lead-input.json>`.
The input contains `checkout`, `base`, `head`, `lane_id`, `issue`,
`contract_sha256`, `accepted_contract_path`, `evidence_parent`, and
`approved_producer: {path,sha256,head}`. The approved profile is a structural
`git diff --check <base> <head>` and the accepted
`node --test tooling/ci/verification-plan.test.mjs` command. No arbitrary
commands, shell strings, image, environment or output writer can be supplied.
The producer requires the already prepared pinned image from the repository's
verification environment recipe, constructs the candidate from a local Git
bundle, and collects complete streams on the host. It returns references to
fresh receipt and observation artifacts. Synthetic fixture captures cannot be
used for admission.
The operational profile first compares the candidate's committed dependency
inventory with the independently approved producer's inventory. A separate
trusted-source-only build fetches the pinned public dependencies with empty
package-manager configuration and disabled lifecycle scripts. The candidate's
frozen install is offline, without scripts or network access; its execution
containers retain read-only source, no host mounts, no host credentials and no
network. Vite's generated cache paths are container-only tmpfs scratch. The
dependency-fetch and candidate-build raw streams remain separate preparation
evidence, not substitute host-local checks.

The lead separately retains the observed capture binding and independently
selected source records in an owner-controlled authority file (not in the
candidate). Set `FLUO_MIGRATION_RECEIPT_AUTHORITY` only in the lead's review
preparation invocation. The file contains:

- `lane_id`, `parent_session_id`, canonical `native_root` (the lead's selected
  native `senpi-task` storage), `approved_pair` (EN path followed by KO),
  `approved_delta_sha256` (complete binary, full-index, no-renames correction
  diff independently approved by the lead), and `unavailable` (original
  evidence gaps);
- `claims`: independently approved exact EN/KO statement snippets,
  `preserved:[{en,ko}]` for earlier failures and unavailable assertions,
  `delivery:{head_sha,en,ko}` identifying the original reviewed head in both
  locales, and `rerun_scope:{en,ko}` stating that subsequent verification is
  separate. Read both complete committed documents before approving the diff;
  a hash calculated from unreviewed candidate text is not approval.
- `capture`: the returned `capture_id`, `receipt`, `observation` references,
  independently observed `evidence_parent`, `identity`, `lane_id`, `issue`,
  `contract_sha256`, `producer`, `image_id`, `image_key` and `candidate_image_id`;
- `original`: absolute `prepared` transfer descriptor and `aggregate` paths,
  `reviewers` in dispatch order with absolute native `task` and `session` paths;
- `fix_back`: absolute `assignment` prepared input, `wrapper`, `admission`,
  and `native: {task,session}` paths;
- `current`: independently selected `artifact_root`, `accepted_contract` path,
  canonical `observation` reference and complete host `evidence` inventory.

Supply only `fix_back_migration_receipt: {capture_id}` on the review input.
Preparation checks the original delivery pages and native returns, original
BLOCK and actual fix-back result, exact paired delta, current checkout and
complete focused receipt inventory. All axes receive the same supplemental
evidence in `common.fix_back_migration_receipt` and readable index. It is
required that the original manifest and pages be delivered in the exact
`null, 0, 1, …, last` sequence without duplicate or replayed calls/results.
Canonical blocker inventories compare the full blocker content rather than
the harmless order of reviewer envelopes or assignment blockers.
The evidence is
supplemental Linux execution evidence, not the original Darwin environment,
a replacement for the host command inventory, test adequacy or reviewer PASS.
Do not rewrite original failures, invent missing assertion messages, describe
a historical delivery as independently captured execution, or claim deferred
browser/full release-readiness/remote CI checks passed. Preserve every original
CI-only obligation and use fresh independent review on the corrected head.
