# Resume an acceptance-specific `pnpm test:node` run

Use this lead-owned runner only for an already selected pre-review check. First
follow [CI Node concurrency before review](operations.md#ci-node-concurrency-before-review):
finish focused checks and declared install/build prerequisites, accept the exact
preflight contract, and make sure no implementer or other command is writing
the issue checkout. This runner does not determine applicability or acquire
lane, issue, review, publication, merge or cleanup authority.

## Start and reattach

Reserve the [shared Node slot](dispatch-budget.md#original-node-runs) before
starting, not before attaching to a known run. The runner still enforces
the host-level reservation. Directory events only wake the observer: the
observer also reconciles persisted state every 250 ms and at the deadline.
It neither polls by launching the command again nor infers success from a
quiet interval. The original timeout and recorded-close requirements apply.

From a trusted checkout of the runner, use absolute paths and the declared
runtime PATH. Run `start` once. Save its JSON and run ID.

```sh
runner=/absolute/trusted/fluo/.agents/skills/execute-lane/scripts/verification-run.mjs
export PATH="/absolute/node/bin:/absolute/pnpm/bin:$PATH"
node "$runner" start --worktree /absolute/issue-checkout \
  --contract-sha256 <accepted-contract-digest>

node "$runner" status
node "$runner" status --id <run-id>
node "$runner" attach --id <run-id> --timeout-ms 300000
```

- `started`: a detached worker owns the run. `reattach`: the same key already
  owns the slot. Observe its ID; do not start another command.
- `busy`: another key owns the same host slot, even from another worktree.
  Observe that run for availability only. It is not evidence for the caller.
  `contended` means a competing reservation appeared and disappeared during
  admission; this invocation did not start anything. There is no queue.
- `reserved` / `running`: the worker is starting, or its PID is observable.
  `attach` waits for state changes in the run directory. Its deadline reports
  `observer_timed_out: true` without changing the command or its reservation.
  End, restart or replace a monitor without restarting the run.
- `passed`, `failed`, `cancelled`, `input-preparation` and `inputs-changed`
  distinguish command outcomes from a preparation or input-freshness failure.
  Read the JSON `status`, `exit_code` and `signal`; the CLI process exit code
  only signals whether the observation request itself succeeded. A settled
  result becomes visible after its reservation moves to `released.json`.
- `unknown`: ownership or completion is unconfirmed. The runner does not
  kill processes or clear an unknown reservation on age, timeout, a stale PID,
  monitor loss or reboot. Inspect the retained `worker.json`, `command.json`,
  `worker.log` and logs (when present) and check the host for live workers and
  command descendants. Request operator reconciliation of the reservation
  before another `start`; do not clear it based on status alone.
  On a private, non-shared host store, if `previous_boot: true`, confirm
  ownership and absence of external work, then use `retire-previous-boot
  --id <run-id>`. It checks the recorded OS boot UUID and matching active
  reservation, retains the run as unknown and frees only that reservation.
  A new `start` is a separate decision. No same-boot timeout qualifies.

The slot and per-run state are under the OS account's home
(`~/.fluo-verification-runs/<hostname digest>/`) on macOS/Linux. Concurrent
callers contend on a single atomic reservation there, not on a lane file.
Use the same host/account and private local filesystem; distinct OS accounts,
containers, hostnames, users bypassing this runner, or filesystem failures are
outside its coordination boundary. PID probes are liveness hints, not process
identity proofs. A detached worker survives its launcher and monitor, not a
host reboot or forcible termination. The runner observes its test process
group and streams, not unrelated host jobs or descendants that intentionally
leave that group. Keep the trusted producer checkout and its helper files
unchanged while a run is active.

## Rediscover a run without its ID

Use `status` with the physical worktree, the full commit ID from a fresh
Git observation and the accepted preflight contract digest. Run it on the
same host and OS account that ran verification:

```sh
node "$runner" status --worktree /absolute/issue-checkout \
  --head <exact-head-sha> --contract-sha256 <accepted-contract-digest>
```

This does not start or attach a process, mutate the slot, or recompute the
current toolchain and input fingerprints. It finds the newest actual
execution at that exact binding, not the newest passing attempt or an
unrelated host reservation. An observed running execution includes its
original ID, which can be used with `attach`. A cache lookup is not a new
execution. `not-found` is not evidence of success, failure, or safe
restart; an ambiguous, incomplete or unreadable record remains `unknown`.

For a recorded command close, the matching release record, outcome, raw
command receipt and complete log hashes are checked again. This also finds
non-cacheable completions. `observation: "recorded-command-close"` means
only that the recorded command outcome was verified; it says nothing about
current prepared inputs, in-progress work elsewhere, or admissibility for
the lane. Use the normal lead-owned gate checks. If the worktree path,
exact head, accepted digest, host or account cannot be established, do not
substitute a similar run.

The only accepted execution is `pnpm test:node` with no command or shell
fragment supplied by the caller. The worktree root must be clean; its
`test:node` must be a direct `node --test` file/glob script without `pretest:node`
or `posttest:node` hooks. The existing toolchain preflight checks the actual PATH
executables and pinned Node/pnpm versions. The runner is **not a sandbox**: only
give it a trusted checkout, tools, package-manager configuration and environment.

## Exact success reuse (optional)

Without `--reuse`, `start` requests fresh execution if the slot is available.
To make a successful run eligible for reuse, supply `--reuse` and each
**complete** prepared or external execution input as an absolute file or
directory:

```sh
node "$runner" start --worktree /absolute/issue-checkout \
  --contract-sha256 <accepted-contract-digest> --reuse \
  --input /absolute/issue-checkout/node_modules \
  --input /absolute/issue-checkout/packages/some-package/dist \
  --input /absolute/complete-external-input
```

These are illustrative paths, not the complete prerequisites. Include all
ignored install/build artifacts and external tools/configuration used by this
run, including package-local dependency roots and files behind launcher
shims that the executable hash alone cannot identify. Directory inputs are
read recursively, following symlinks; do not designate the state store or
volatile output as an input. If dependencies, configuration, local services,
or other relevant inputs cannot be pinned, do **not** use `--reuse`.
Fingerprinting can be expensive and does not replace controlling concurrent
writers; a transient change reverted between captures is not detectable by
snapshots.

The key includes the physical checkout, exact HEAD/tree and contract digest,
fixed command and package script, PATH, observed executable bytes, runtime
pins, producer bytes, OS/arch/kernel, a digest of the complete inherited
environment, and digests of tracked and declared file contents/modes and
symlink targets. Reuse also binds the symbolic HEAD, observed refs and Git
configuration.
Raw environment values are not stored (the declared PATH is). `passed` is
reusable only when the key matches, the input snapshot remained current at
completion, and the recorded successful close and full log hashes verify.
A reused outcome has `reused: true` and refers to the original run ID. A new
worktree does not reuse a prior worktree's pass, even on the same commit.
For an explicit fresh run with the same input list, omit `--reuse`: it
supersedes any prior cached pass at that key. Failure, missing observation,
changed inputs and tampered evidence cannot supply a cached success.

`latest_infra_hint`, when present, notes a symptom from a failed run on
the same host (for example a Docker daemon or host-resource error). It can
also be seen while the slot is idle. It may be stale or incidental; it is
never a root-cause diagnosis, a shared test outcome or a failure waiver.

## Keep the gate separate

The detached worker uses `tooling/ci/command-evidence.mjs` to retain complete
stdout/stderr, combined log, duration and observed command close. Its
`command-receipt.json` is the ordinary raw command capture, **not** the
review gate's head/contract-bound receipt or the post-review `verify:local`
receipt. The lead still checks the exact accepted selection, head, inputs and
command and must follow existing review preparation and receipt admission.
The runner does not write any lane facts, call review preparation, or turn a
reused pass, hint, partial execution or observer event into a gate receipt.
