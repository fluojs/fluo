# Lead checks before a write

Run from the trusted **primary checkout**, never load tools from the issue
branch. Use `node .agents/skills/execute-lane/scripts/guard.mjs <action>`
with a single JSON object on stdin, or import `guard(root, action, input)`
in the lead. Publication checks are read-only. `inspect` records minimum
review and Node requirements; `accept-local` records a local verification
requirement. Neither grants authority.
It does not contact GitHub. Use independent, fresh GitHub observations;
never pass a worker-provided object as the lead's input.

## Before the first assignment

Run `issue` with `ledger`, `repository`, `issue`, `base` and any `dependencies`
as below. The returned `digest` identifies the issue for this assignment.
Use the original search handoff for AI registrations. Even on number-only
intake, the guard checks the repository's published search artifacts and
confirmed registration receipts for this issue. Keep these in the primary
checkout. On a different host, transfer the original approved evidence
before proceeding; a fresh clone has no independent record of authorship.
The registration marker prevents duplicates; it cannot prove content.
On mismatch, stop and resolve the discrepancy on the same issue with the
owner. Do not strip the marker, mint another issue or replace old evidence.
Do not replace a conflicting digest by reissuing a number-only plan. Ordinary
reports with no AI registration need no reformatting or extra specification.

If a registration has no confirmed number, do not assume an unmarked issue
is unrelated. Reconcile the pending create in the original search run first.
Do not send a second request. Until resolved, only independently identified
registrations in that repository may proceed. When non-creation is proven,
[close that failed draft](../../search-issue/references/workflow.md) to
release unrelated work without retrying the request.

**Same-issue clarification.** Only after explicit owner approval of the
exact corrected title and body, re-read GitHub and compare with that approval.
For an AI registration the lead records the approval once, without overwriting
the original, at `.omo/approvals/issue-<number>-<digest>.json` in the primary
checkout: `{repository,issue,original,digest,approved:true,approval_id}`.
`issue` is the number, `original` the initial registration digest, `digest`
the approved new `issueDigest({title, body})`, and `approval_id` references
the independent owner decision. No second specification or new grants.
Rerun `issue`, checks and reviews; never relabel old evidence.

A registration without its original text digest cannot establish scope.
An interrupted search can contain both confirmed and unconfirmed issues.
Use a new number-based plan for an already confirmed issue; do not resume
the search or require the rest of the batch to have been published.

## Inspect the actual change

For `inspect`, supply:

- `ledger`: the published `.omo/ledgers/<id>.json` path, `repository`:
  `owner/repo`, `issue`: `{repository,number,state,title,body}` from GitHub.
  Use uppercase states. Compare the title/body digest with the original
  assignment. Resolve missing criteria before inspecting code.
- `token`: the current [ownership](ownership.md) UUID, `branch`: the assigned
  branch under `.worktrees/`, `base`: approved starting base SHA. Fetch the
  base first. For each dependency provide `dependencies[number]` containing
  `{repository,number,state:"MERGED",mergeSha}` after confirming the actual
  change is present and not reverted. A prerequisite outside `confirmed_issues`
  is read-only: verify its merge on the approved base without assigning it
  work or extending the plan's authority to it.
- `axes`: minimum reviewer names selected for the issue. Set `resourceImpact`
  for shared resources or uncertainty. The actual diff may add requirements.

Use the returned `paths`, `checks` and `axes` to check scope and add direct
tests. `work_sha256` is `contractDigest(binding)`, including the current
ownership attempt, issue, target, intake, effective review axes and companion
checks. Keep the same minimum axes and resource constraints through every
operation. `inspect` can raise but cannot lower the current attempt's
review axes or drop a required Node run. Keep the earlier axes and set
`resourceImpact` if a later diff alone would require less. Whenever the
requirements grow, inspect and collect fresh evidence.
Before collecting evidence give
this exact value to reviewers and record it with each command as it runs.
Keep `binding` with the observed evidence **in this attempt only**.
Recheck the issue after each worker returns. Never relabel a result with a
fresh binding. Changed issue, target, outstanding failure, paused work,
reopened review or lost ownership means stop before writing.

## Review input

Before dispatch, compare the actual prompt, attachments and inline output
with the current issue, clean checkout and original results. From the
trusted [review contracts](../../review-head/scripts/contracts.mjs) call
`reviewInputDigest(reviewInput, checks, {binding, cwd})` with the lead's
independently observed checks, `inspect` binding and verified absolute path
of the assigned implementation checkout. Never take `cwd` from a log or
reviewer. Stop on error. Send the same verified input to every selected axis.
Keep the digest in the [dispatch record](../../review-head/SKILL.md#binding-a-decision).

- Use `{id, checks, artifacts}` with a fresh delivery UUID as `id`. It
  distinguishes deliveries; it is not new evidence. Include **all** available
  successful check records in order, with their exact absolute log paths,
  bytes and work digests. Deliver completed `pnpm verify` and `pnpm test:node`
  logs even if Node was not selected. Neither replaces focused checks.
- Only a validated observer report counts `pnpm verify` toward Node.
  For an ordinary successful `pnpm verify` keep its log and, if selected,
  include the direct `pnpm test:node` result or declare that direct run
  for later. Keep separate original logs for the two runs. Do not
  repeat `verify`, double-count coverage or downgrade
  a stale or invalid observer report to an ordinary log.
- Only when Node was selected and the additional run is still pending,
  include `afterReviewNode: "pnpm test:node"` or, for the [observed
  substitute](#one-node-run), `afterReviewNode: "pnpm verify"`. Never
  defer direct proof. The input digest binds the plan, not its outcome.
  After review append exactly that one successful record to `proof.checks`;
  never change `reviewInput`. Without a declaration the arrays must match
  exactly. A changed plan requires new input and review.
- In `artifacts` include every supplemental observation as `{path,sha256}`
  (empty array if none). Use the absolute path and SHA-256 of the original
  JSON bytes, with `head` and `work_sha256` recorded at collection. The
  guard rereads them and checks both identities. If the original cannot
  be verified, do not relabel it. Repeat the affected experiment only
  with fresh evidence and authority.
- Record `reviewTasks` by axis as `{assigned,returned,source}` from actual
  OMO task IDs and `source: {dispatch,completion}` as captured above.
  For a [format reissue](../../review-head/SKILL.md#live-correction) preserve
  the first completion in `source.original` and its bound envelope in
  `original: {task,review}`. Keep the same delivery for presentation only. Replace a wrong
  shared delivery for **all** recipients and obtain fresh responses.

Keep all original failures and replies separately. Revalidate sources,
assignments and responses before closing the group and at publication.
Run `assertReviewSources(reviewTasks, reviews, reviewInput.id)` alongside
`assertReviewTasks`; the guard reconstructs the same envelopes from the originals.
A digest cannot authenticate a message, task identity or live session.

## One Node run

`inspect` examines the assigned checkout using the trusted selector. A
`pnpm test:node` requirement is about coverage, not two launches. Keep it
in `inspect` even while pending. Run direct and companion checks first.
Wait for independent review to pass before reserving the Node slot for
the additional suite. Do not defer a check that is itself required to
demonstrate the fix (for example, a concurrent failure reproducible only
in the full suite). Reserve the slot for that run and retain its result
for the same binding; do not launch it again just because review passed.

Normally run just `pnpm test:node`. **Only if `pnpm verify` is already needed**, run it
through this observer instead, from the clean assigned checkout:

```sh
node "$trusted_root/.agents/skills/execute-lane/scripts/verify-with-node.mjs" \
  "$work_sha256" "$new_absolute_log_path"
```

Use a fresh path outside the checkout. The observer runs `pnpm verify`,
retains its output and Node report, and prints one `checks` entry on
success. Pass that entry unchanged; never relabel a log or remove the Node
requirement from the binding. Keep the slot until the command closes.
Inspect the results before `accept-local`, push, PR creation or merge.
A failed command still blocks publication. If it contradicts the review,
reopen the affected findings; a changed HEAD requires fresh checks and
all selected reviews.

Before launch and when accepting the result, compare the committed Node
inventory to the actual files and their Git blob IDs, including `package.json`.
Use a complete checkout without hidden index entries. The guard checks the
observed full file inventory, original Node arguments,
statuses, output marker, checkout, HEAD and current work digest. A bare
`pnpm verify` exit code, historical log or `verify:local` receipt cannot
substitute. If the successful run lacks suitable evidence, use the direct
concurrent suite. Do not run `verify` just to satisfy Node. No credit
carries across attempts or replaces focused checks, reviews or GitHub CI.

## Accept reviews before requested local CI

Only for a requested [local run](../../verify-local/SKILL.md), run `accept-local`
from the primary checkout with the `inspect` inputs and `proof` containing
`binding`, `reviewInput`, `reviewTasks`, `reviews` and `checks` as below.
No remote input is needed. The
guard validates the current checks and independent reviews and returns
`{work_sha256,reviews_sha256,headSha,baseSha,reviewAcceptedAt}`. Keep that
JSON unchanged in an attempt-specific file outside the tracked checkout.
`reviews_sha256` is `contractDigest(proof.reviews)` in the submitted order.
This is runner input, not a publication grant or proof of execution.
The owner records the request digest before returning, including when the
request arrived after `claim`. `local: null` can no longer skip that check,
even if the runner failed or the issue changed hands. A new acceptance
supersedes the previous one. Recheck on the current attempt and supply the
matching successful receipt before any push, PR creation or merge.

## Check one specific operation

The guard and release CLI compare committed Changesets against the merge
base using `tooling/release/changeset-coverage.mjs`. Check each affected
public package against newly added entries. Internal-only changes may use
`pnpm changeset --empty`; never add an unrelated package bump to pass.

Repeat the live inputs. Supply `remote: {repository,issue,branch,tip,prs}`
where `issue` is the issue number, `tip` is the current remote branch SHA
or confirmed absence (`null`), and `prs` contains all matching PRs, including
closed ones. Use the **previously assigned** `prNumber` or explicit `null`.
Each PR has `repository,issue,number,headBranch,headSha,baseBranch,state`.
Reject forks, unmatched or conflicting links and incomplete lookups.

For `push`, `create-pr`, or `merge`, supply `proof`:

- The original `binding`, [reviewInput and reviewTasks](#review-input),
  fresh `reviews` (the selected [envelopes](../../review-head/SKILL.md)),
  and `checks` from the lead's observed runs, each
  `{command,exitCode,signal,log,sha256,work_sha256}`. Keep an absolute log path and
  its exact bytes. Include direct checks and each required command returned
  by `inspect`. The lead checks actual coverage and output, not just exit 0.
- `local: null` only if [full reproduction](../../verify-local/SKILL.md) was
  not requested. Otherwise provide `{receiptPath,receiptSha256,reviewAcceptedAt,work_sha256}`
  using the original `accept-local` values and the exact receipt bytes.
  Use the runner's worktree-relative path
  `.omo/verification/ci-parity/runner/<head>-<laneReviewKey>/receipt.json`,
  not a standalone receipt named only by HEAD. The trusted guard reads the
  candidate Dockerfile and installer as Git blobs, never as executable code.
  The receipt and runner's `host-launch.json` must bind that same acceptance,
  strictly before launch. A standalone receipt, another attempt or different
  reviews cannot count. Failed or incomplete runs cannot be omitted.

Even for the same HEAD, a new attempt requires new commands and reviewer
responses. Do not add or replace `work_sha256` on returned evidence.

| Action | Extra observations and constraints |
| --- | --- |
| `push` | `expectedTip` is the prior SHA or `null` for first creation. After a successful check, record first push intent before sending. For proven non-delivery follow the [one-use retry](ownership.md). Push the exact SHA conditionally, fast-forward only. |
| `create-pr` | The push is observed at this head and no PR exists. Recheck for an existing PR immediately before creating. |
| `merge` | PR includes `draft`, count `unresolved`, `mergeable`, and `verify:{headSha,conclusion}` from the current GitHub Verify job. Check every required status and approval; merge only with `matchHeadSha`. |
| `cleanup` | Supply the observed merged PR with `mergeSha`. No prior proof or merge permission grants deletion. Check unchanged ownership, local files and exact remote ref separately before cleanup. |

Exit 1 or any missing observation means **no write**. Exit 0 is not evidence
that the operation happened. Compare the actual remote result after each
write, including when the reply is lost. A decision does not survive a session.
