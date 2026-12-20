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

Only a captured result published to the current recovery is eligible for
the ordinary next step (`admit` for follow-up, direct `record` for verified
adoption or unstarted restart). The registered implementer Result, selected
reviews, CI and approval requirements are unchanged.

Run the isolated regression fixtures from the repository root:

```sh
node --test .agents/skills/execute-lane/scripts/verification-concurrency.test.mjs
```
