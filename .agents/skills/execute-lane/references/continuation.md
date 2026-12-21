# Continue a v4 lane

Run `node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs <command>`
with `--root . --lane <existing-v4.json>` from the trusted checkout. Every
mutation below is lead-owned. Use the same repository, issue, branch and PR.
No command here creates a GitHub issue or grants merge, cleanup or publication.

## Recover before doing more work

`resume [--issue N]` captures the current Git state and re-plans from live
observations. `checkpoint [--issue N]` only captures. Save a checkpoint at
handoffs and before stopping a lead. Failed implement/fix-back records and
incomplete or blocked recovery returns also capture automatically. Abrupt
termination leaves the actual worktree in place; the next resume reads it.
This is not continuous backup against file deletion or loss of the host.
`.omo/checkpoints/<id>.json` is private, local and content-addressed. Keep it
out of prompts, remote logs and Git. The committed, staged and unstaged
fields are base64 binary Git diffs; nonignored untracked files include bytes
or symlink targets. Never reset, stash, clean or delete the original checkout.

1. An active process, pending worker or unknown owner means reattach and
   observe. Never infer termination from disconnect, age, a missing PID or a
   watcher timeout. Reuse an authenticated terminal return via `recovery
   --action return` first. Preserve earlier failed attempts and their receipts.
2. If the original managed worker ended before any command or edit and the
   checkpoint is empty, use the [reserved but never started procedure](operations-implementation-recovery.md)
   only when its strict `restart-unstarted` checks hold. Empty is not an
   adoptable change. Otherwise, review the terminal worker's snapshot and its
   ownership. Confirm no live writer, delegated workload or unresolved resource
   ownership. The lead records the evidence location; that text alone cannot
   authenticate an old Result. Use `recovery --action adopt --assignment-file
   <original-wrapper> --checkpoint <id> --settlement-evidence <reference>`.
   Use only for an eligible settled candidate. Active assignments, changed
   inputs, conflicting scope, unavailable process inspection and private
   isolated restarts are not eligible. Use the existing separate procedure
   for [interrupted previous-boot fix-back](operations.md#isolated-fix-back).
   For a dirty `fix-back` still at its reviewed starting HEAD after sibling
   integration, refresh `origin/<base>` and keep the original checkpoint ID.
   When the full snapshot contains upstream paths outside the contract,
   adoption requires the current BLOCK and matching blockers. Check the
   authored diff from the unique merge base with `origin/<base>` and every
   staged, unstaged and untracked path separately against the contract. A
   local edit to an upstream file is not exempt. The checkpoint still keeps
   the full pinned-base diff; do not trim it or change the preflight base.
   For a first `adoption-failed` with an accepted native Result, ordinary
   adoption is forbidden. See the [one-time upstream repair](operations-implementation-recovery.md#upstream-test-repair)
   exception for a verified Node suite baseline failure.
3. Dispatch the returned registered implementer with the exact marker(s),
   `adoption` id, original cumulative diff anchor and `revalidate` requirements.
   Bind while live, **before** work. For Linux this needs a fresh managed
   binding. Never accept an old session's attempted Result. Use the new
   recovery epoch's `return`, `verify` and `record` for admission; the unqualified
   legacy observer cannot certify the new managed execution.
4. A clean candidate may be revalidated unchanged. Dirty work must be
   completed in place after preserving prior edits. Run all required checks
   anew and return a fresh Result. Require the same complete diff, scope,
   exact-head review, publication and CI gates as normal work.
   `verify` executes the accepted local checks against the actual candidate,
   retains separate streams and binds them to the head, tree and contract.
   A failed check, missing local requirements or altered receipt cannot
   advance. A Linux committed `return-pending` handoff requires the original
   detached producer and its preserved enrollment; `--historical-producer`
   explicitly requests this guard. This is not retroactive success. For
   unobservable owners or changed evidence, retain the blocker. Never use a
   candidate checkout as either trusted producer.

## Change scope without starting over

- **Same acceptance goal, larger scope:** checkpoint and run `reassess
  --issue N --reason <specific delta>`. Give the registered preflight agent
  the recorded request, actual diff and old contract. Record a validated new
  contract with the existing `set-fact --kind preflight` procedure. The same
  digest does not resolve the request. Review axes cannot shrink. Changing
  the digest retires previous review and local facts. For an outstanding
  implementation retain the [recovery reconciliation](operations.md#implementation-contract-recovery)
  constraints. Never clear an independent blocker as a scope change.
- **Separate deliverable:** if all new dispatches should stop immediately,
  use `pause --reason <why>`. Drain existing work and keep its evidence.
  Find an existing issue or obtain explicit approval to create a GitHub issue
  and confirm its membership. Then run `insert-prerequisite --issue P
  --before N,M --scope lane --reason <why>`. One atomic lane write admits
  the observed open issue and inserts dependency edges. `P` may already
  be a member. It need not have the same package or theme. With `lane`,
  only P and its transitive prerequisites may advance. Use `--scope
  dependents` without a global pause to keep unrelated work moving.
  The graph must be acyclic; new membership starts with no merge or
  cleanup approval. The v2 ledger is untouched.
- `resume-lane --reason <why>` lifts the explicit pause, **not** dependency
  edges. Run `resume` to confirm GitHub closure and re-evaluate scope before
  resuming dependent edits. Never clear the pause to infer prerequisite success.

## Checks and retry controls

Supply `FLUO_AVAILABLE_MODELS` as a JSON string array when the host exposes
its current model inventory. Without it only registration, configured models
and tools are checked, not provider availability. Declare Docker as a local
tool only when required: its server must be accessible before dispatch.
Use `verification-order --issue N` for focused checks, indirect companions,
selected concurrent Node checks and remote obligations. Investigate legacy
undeclared checks, never discard them. Use the [verification runner](verification-run.md)
after focused work. Reuse requires complete matching inputs and full evidence.

For a transfer with missing sibling returns, `review-pending --issue N
--review-delivery-authority <absolute authority file>` checks the current
prepared grant and individual native delivery. Redispatch only missing or
invalid axes on identical bytes after prior workers settle. `retained` means
delivered, not PASS. Use normal complete aggregate admission. Inline
transfers have no native page history; inspect them separately.

After approval, `enable-recovery-budget` opts an existing execution into
[bounded recovery](retry-budget.md). For a due retry run `begin-retry --issue N
--phase <phase>` and pass `--operation-id <active.operation_id>` to `record`.
For an interrupted terminal retry use `interrupt-retry --issue N --phase
<phase> --operation-id <id> --settlement-evidence <reference>` instead.
The interruption parks only that issue. Diagnose before explicit release.
