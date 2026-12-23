# Intake and lane membership

Run commands from the repository root; resolve file links relative to this reference.

## Files and intake

- `../scripts/lane-v4.mjs`: pure next-action engine.
- `../scripts/lane-v4-cli.mjs`: observation, validation, and persistence.
- `.omo/lanes/<lane-id>.json`: default execution state.

Use the full script path:

```text
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs init --from-lane-v2 .omo/ledgers/<lane-id>.json
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs plan --root . --lane <lane.json> --issue <n>
```

The v2 ledger supplies the lane id, base, confirmed issues, dependencies,
merge grant and approved `retry_policy`. Its source path and byte digest remain
provenance. External issue dependencies are rejected. Read predicted conflicts before dispatch.
Hand-initialized lanes need an explicit merge grant; importing a ledger does
not authorize expanding its issue set.

An imported `retry_policy` must contain exactly `retry_count_is_terminal`,
`max_same_failure_repeats`, `max_wall_clock_minutes` and
`stop_on_child_contract_error`. The terminal flag is boolean and the stop flag
is exactly true. Both limits must be positive integers, or both null with the
terminal flag false. Invalid policies raise `TypeError` before any lane is
created. The pure engine applies the same validation before handling any result;
a missing or nonnumeric bounded limit never becomes unlimited retries.

`init` prints the execution state path. A historical v2 plan can still be
imported from `.omo/lanes/`; when that plan occupies the target filename, its
initial execution state goes under `.omo/lanes-v4/` instead. Nothing is moved.
`init` rejects an existing lane file in either location, preserving its bytes.
Resume it with `--lane` pointing at the existing v4 state, not the v2 plan.
State writers
(`add-issue`, `record`, `record-review-preparation-blocker`, `set-fact`,
`approve-merge`, `approve-cleanup`, `clear-blocker`) serialize the entire
read/validate/update operation with a per-file exclusive lock and publish complete
JSON atomically. Readers can continue during a write. Node's built-in SQLite
holds an OS-owned write transaction on the persistent `.lock` file, with a
60 second contention timeout that fails without changing lane state. The OS
releases a killed writer's ownership, so subsequent writers recover without
deleting the lock file or stealing ownership from a live process. Concurrent
recovery contenders serialize through that same OS lock; no PID reuse or
elapsed-time guess determines ownership. Lane data remains JSON, not SQL.

## Adding an issue to a running lane

Obtain explicit membership approval naming the target lane and one already
registered issue. The lead records the reason supplied with that approval:

```sh
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs add-issue \
  --root . --lane .omo/lanes/my-lane.json --issue 1234 \
  --reason "Follow-up discovered while verifying the lane"
```

Use `.omo/lanes-v4/<lane-id>.json` instead if that is the existing execution
file. The file must be v4 state within the root repository. The CLI resolves
the repository from its `github.com` Git `origin` and performs a read-only
GitHub lookup. A closed or missing issue, PR, mismatched identity, failed
observation or duplicate membership rejects the request without changing lane
state. Do not create an issue, edit the v2 source, or rerun `init`.

For legacy v4 state with no stored repository identity, the first successful
`add-issue` binds subsequent admissions to the repository in its receipt.
Every later addition must match all existing addition receipts
case-insensitively. Changing the checkout's `origin` does not rebind the lane.
A conflicting repository or malformed prior receipt rejects the addition
under the same write lock without changing the execution file.

One atomic write adds the member and its `addition` receipt (reason,
observation time, repository, issue number, URL, observed state, title/body
digest, and monotone admission sequence). Existing entries, dependencies, and
planning evidence remain intact.
The new member has no dependencies, completed stages, review evidence, or
inherited merge or cleanup grant. Run ordinary fresh preflight even if a
branch, worktree or PR already exists. Admission does not replan existing work:
it changes no stored dependencies, grants, or approved scope. In opted-in lanes,
the normal live [overlap and ancestry rules](integration.md) still apply.
An added issue externally closed or merged after any accepted preflight
continues terminal handling after an issue-body edit. An edit on an issue
with live work still requires a current preflight. Both paths require fresh,
repository-bound observation; cleanup remains a separate approval.

For an added member, the admission repository pins issue, PR, CI, and
retrospective lookups independently of `gh`'s default repository. The root
checkout's GitHub `origin` must still match that repository. For preflight,
take the current issue URL, title, and body from `plan`'s `obs.issueData`,
and use its `obs.issueSha256` for the contract binding. Do not dispatch on
`observation-failed`. For operator GitHub checks outside the CLI, use
`--repo github.com/<obs.repository>` with issue/PR/run commands and explicit
`repos/<obs.repository>/…` endpoints with `gh api --hostname github.com`.

For an added issue, obtain separate issue-specific approval before
`approve-merge`. After an observed merge, `request-cleanup-approval` means
do not delete any worktree or branch. Obtain separate explicit approval for
cleanup of that issue, then run:

```sh
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs approve-cleanup \
  --root . --lane .omo/lanes/my-lane.json --issue 1234
```

This records a grant for both the admission repository and the issue's
currently observed merged PR number; it does not delete anything. Re-plan
and act only on `cleanup` for that repository and PR together. A previously
recorded PR number alone does not authorize cleanup for an added member.
Original members retain their existing approval rules.

## Guarded remote cleanup

A cleanup decision never expands the existing grant. Before local branch
removal, the trusted lead must use the following command for an authorized
remote deletion, never a hand-written push or a patched temporary hook:

    node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs cleanup-remote --root . --lane <lane.json> --issue 1234 --cleanup-input .omo/cleanup-1234.json

The protected input must name the approved lowercase repository
(`github.com/owner/repo`), numeric `pr`, full `ref` (for example
`refs/heads/issue-1234`) and 40-character merged PR source `head`, not the merge commit.
Use the actual grant, not values copied from an unexpected remote update.
The command re-plans under lock, checks both origin URLs, the local branch,
merged PR and advertised tip, verifies the scoped hook before a leased push,
and checks absence afterwards. On an error, inspect remote state before any
further action. It never deletes a local branch, worktree or sibling ref.
