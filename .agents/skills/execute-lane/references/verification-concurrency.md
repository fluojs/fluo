# Independent recovery verification

Follow [implementation recovery](operations-implementation-recovery.md) through
the accepted return. From the trusted state root, use the same CLI as the
return (the pinned enrolling producer for managed Linux). For non-isolated
dev-env execution:

```sh
node "$cli" recovery --root "$PWD" --lane "$lane" --issue "$issue" \
  --action verify --dev-env
```

Include `--ownership-file "$grants"` when required. Keep isolated execution
on its sealed profile without `--dev-env`. No parallelism flag is needed.
Run once per eligible issue. Independent siblings may write their own
state while verification runs; this does not authorize concurrent readers
and writers of the same build outputs. Follow [focused check ordering](operations.md#focused-checks-with-shared-outputs).

The CLI reserves `<lane-path>.verify-<issue>.lock` without waiting under
the short lane lock. It releases the lane for observations and local commands,
keeping the issue lock until publication or error. It reloads the lane under
lock before each local check and before publication, checking the owner
epoch, pause history, prerequisites, assignment, contract, recovery and clean
candidate HEAD. A pause does not terminate the current check. Even if the
lane resumes before that check finishes, the pause in `adjustments` prevents
the next check and publication by this invocation. The latest lane, not the
starting snapshot, receives the recovery fact.

If another verifier is active, observe that invocation. After interruption,
preserve the run directory and both SQLite lock files. The OS releases a
dead CLI's lock, but its subprocesses may still be alive. Even a partial
`check-*` or `adopt-*` stream blocks replacement. Before a non-managed
`--version` probe, the verifier exclusively creates a `probe-check-*` or
`probe-adopt-*` marker. The marker alone blocks a retry even when there are
no streams yet; it is not a receipt of completion. Managed Linux retains its
own exclusive supervisor requests and settlement checks. Never delete or
rewrite evidence, infer PASS from a closed stream, or restart an uncertain
command. On exit 1, retain the diagnostic, establish actual settlement and
re-plan; unresolved execution or stale evidence requires operator diagnosis.
On exit 2 retain the incomplete evidence; do not repeat verification.

## Interrupted macOS adoption only

For long runs use the host's background command session from the actual
native lead, retaining its session ID, stdout, stderr and exit notification.
Detach the **observer**, not a replacement command. Keep the shared
[Node reservation](dispatch-budget.md#original-node-runs) through actual
settlement. On a requested pause, stop new dispatch and let the running CLI
capture its command receipt. Reattach to that invocation and inspect the
run directory and current lane; a timeout or lost observer is not evidence
of interruption. The standalone [Node runner](verification-run.md) cannot
produce or replace a recovery receipt.

One exception to the partial-stream block is available **only with explicit
operator approval for the exact recovery ID**. For example, in the #4361
pause scenario a verifier disappeared after successful commands, leaving
both `adopt-N.stdout` and `adopt-N.stderr` but no `adopt-N.json`. The last
command has unknown outcome, not PASS. Do not use this path for a failed
command, cancellation receipt, missing probe payload, completed suite,
managed execution, or failed publication of a replacement.

1. From the trusted root, reconcile the original command session, process
   tree, both streams and any work outside the checkout. Confirm the CLI,
   payload, descendants and all other writers have stopped. Check the
   original logs for failure and retain the pause request and observations.
   A process that left the checkout **and** closed both descriptors may
   escape host observation; if its settlement is unknown, stop. Never kill
   work, edit evidence or clear locks to qualify.
2. After authorized resume, re-plan. Require the same `ordinary-completed`
   adoption and accepted native Result, clean candidate, contract, ownership
   and available budget. Read `run_id` from the issue's
   `facts["implementation-recovery"].value.id`, not the lane ID or task ID.
   Obtain approval for one **full** execution and reserve applicable capacity.
   Record the concrete interruption and settlement observations in `evidence`.
   Use the usual `--ownership-file "$grants"` if required.

   ```sh
   node "$cli" recovery --root "$PWD" --lane "$lane" --issue 4361 \
     --action verify --dev-env --approve-interrupted-verify "$run_id" \
     --settlement-evidence "$evidence"
   ```

3. The issue lock, native lead and task, worktree process scan and macOS
   `lsof` descriptor check must all succeed. The CLI requires a nonempty
   contiguous passing prefix and exactly one next stream pair without a
   receipt. It exclusively creates `interrupted-verify.json` before any
   replacement probe, retaining approval and original artifact hashes.
   All local commands run in declaration order from `adopt-fresh-0`, with
   no PASS reuse. An interruption or failure consumes this opportunity;
   preserve both attempts and stop. A newly published `adoption-verified`
   still requires ordinary `record` of the same Result, which checks both
   evidence sets. No new handoff, upstream repair, review or release
   authority is granted.

Only a captured result published to the current recovery is eligible for
the ordinary next step (`admit` for follow-up, direct `record` for verified
adoption or unstarted restart). The registered implementer Result, selected
reviews, CI and approval requirements are unchanged.

Run the isolated regression fixtures from the repository root:

```sh
node --test .agents/skills/execute-lane/scripts/verification-concurrency.test.mjs
```
