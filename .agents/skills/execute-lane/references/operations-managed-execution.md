# Managed and isolated execution

Run commands from the repository root; resolve file links relative to this reference.

## Prospective managed execution (Linux)

This is the default profile for fresh Linux assignments prepared by
`implement`. Use it only from separately adopted, trusted lead code,
before any worktree command in a new assignment. The first #4624 assignment is legacy:
keep any `EACCES` from its unchanged lead gate. Reviewing candidate code does
not adopt it. If the legacy gate cannot pass, a maintainer must separately
approve the exact reviewed producer/gate source, trusted location and limited
bootstrap scope. Neither adoption nor a pre-existing commit is an assignment,
a Result, an exact-head review, or merge authority. Never enroll an old task,
reuse a Result, create an empty commit or change the starting HEAD.

The `lane-v4-cli.mjs` managed commands take `--root`, `--lane`, `--issue` and
`--assignment-file` (the original implement preparation wrapper):

`--root` is the canonical state repository, not the producer executable's
location. Invoke the separately approved code directly from its clean detached
checkout in the same Git repository (or from the clean state checkout itself).
Prefer a pinned detached producer for shared state checkouts that may advance
while independent assignments are running.
The candidate cannot provide the producer. Enrollment pins the code path,
commit and source inventory; subsequent requests, wait transport and admission
must match that binding. Do not copy the lane or evidence into the code checkout.

1. Use the exact `execution.marker` from `implement` as a line in the
   registered implementer's dispatch (`managed-marker` remains available for
   the existing explicit managed recovery protocol). Tell the worker to await
   binding without running any command. This marker does not itself register
   or release a task.
2. For a new, trusted, non-isolated Linux auto assignment, use the
   [per-worker receiver](#per-worker-receiver) below, including on a new
   recovery follow-up. Isolated assignments keep their separate managed
   protocol. `managed-bind --task-id <id>` authenticates live native custody,
   verifies the clean starting checkout and probes the compiled subreaper.
   Use the task's recorded session path. Its filename need not equal the child
   session ID: the session header must match the task's child ID and lineage.
   Give the worker the returned `transport_prefix`, including the trailing
   space. Binding is exclusive. Never replace an interrupted enrollment.
3. The lead appends `--dev-env` to each non-isolated `managed-run` invocation
   as specified in [environment delivery](environment.md#execute-without-changing-evidence).
   For each new native `bash` request the worker uses foreground
   `<transport_prefix>auto '<literal command>'`. Existing explicit 32-hex
   requests remain readable. The request key binds the execution, call and
   payload. Never type a token, or submit identical simultaneous requests.
   Escape each embedded single quote as `'\''`; no extra shell syntax outside
   the literal. The transport waits for evidence; it cannot launch the payload.
   With the receiver running, **do not** poll or forward commands manually.
   Only for the existing manual protocol the lead executes the returned
   `requests_argv` directly, selects the
   matching open native call and forwards its `lane_argv` with the four
   common arguments to the lane CLI. Reattach using the identical call and
   argv: an existing request is observed, not launched twice. A matching
   settled command with complete streams can reconstruct a missing receipt;
   unknown settlement is not authorization to rerun.
   Watch the bound native session for requests while the worker is live;
   waiting only for child completion cannot service the wait-only transport.
   Its sole workload is `/bin/sh -c` with those exact bytes in the bound real
   worktree. The producer retains both complete streams, actual root status
   and the separate supervisor settlement. A successful wait only confirms
   delivery. Read `managed exit=... signal=...` for the payload outcome; a
   nonzero or signalled run is not a passing test. Use a fresh request after
   a correction; retain both runs.
4. After native return, run `managed-seal`, then ordinary `implement-result`
   with the unchanged Input and Result or null. Seal closes intake; it does
   not stop anything. Reconciliation rejects unknown tools, raw shell, missing
   or duplicate requests/results and unmatched producer evidence. Missing
   ownership evidence is `input-preparation`, not an empty process list.
   A same-epoch `error`, `interrupted` or `cancelled` return can enter recovery
   only with complete native coverage and settled producer receipts. This
   preserves custody of a failed execution, never a successful Result.

### Per-worker receiver

From the **real lead session** in the state root, after successful recovery
bind and before releasing the child, start one persistent background Bash
process per assignment. Run the pinned trusted CLI directly, not a monitor
that lacks the lead session. Use a monitor only for its output/exit:

```sh
node "$cli" managed-bind --serve --dev-env --root "$root" --lane "$lane" \
  --issue "$issue" --assignment-file "$assignment" --task-id "$task"
```

Include the same `--ownership-file` if required. No session IDs, credentials
or command text are copied into a launcher. The actual lead environment
must already provide native session custody. If the host strips it, stop
before worker release; never synthesize a session or send a raw command.

The initial recovery bind observes missing child identity or session path outside
of the lane lock for at most five seconds, then validates the original live
assignment again before writing. A wrong parent, execution epoch, or terminal
task is not a pending registration. Use the same task, never a second dispatch.
For a quoted payload use the canonical encoder in `managed-request.mjs`;
commands run under POSIX sh, so list paths explicitly instead of brace expansion.

Stage the bind arguments and receiver launch before spawning the child.
Include the wait-first instruction in the actual prompt even on an older
checkout. Do not interleave unrelated checks, progress reports or waits for
other children between dispatch, live binding and release. A waiting
acknowledgement must be commentary, not a terminal worker response.

Read the first JSON line without waiting for process exit. Only `status:
ready` matching the live `task_id`, `epoch` and execution permits release.
Send `identity_command` verbatim and the exact `transport_prefix` to that
worker. A revived epoch is not the bound child. Require its first actual
native request and matching checkout, branch and starting HEAD before edits.
In the initial dispatch and release, require one foreground Bash at a time:
even after automatic detach wait for the real managed exit, then continue
the same assignment. Never return a partial Result just because of detach.

The receiver watches the registered native transcript, not an editable
command queue. It rechecks the assignment, live task and issue before each
launch. Independent assignments have independent receivers. `closed` lines
summarize actual receipts; a failed payload does not stop subsequent
authorized corrections. `worker-terminal` only ends delivery. Always run
the existing `managed-seal`, return and admission gates separately.

If the receiver exits unexpectedly, withhold new requests. Observe the
worker and producer first. For the **same live** binding only, start
`managed-serve --task-id "$task" --execution-id "$execution" --dev-env`
with the same four common arguments and ownership file. Do not bind again.
Reattachment checks the prior receiver's boot, PID and start ticks and
observes existing claims without launching them again. A returned auto call
without a claim, missing settlement, ambiguous custody or a changed epoch
is a preparation failure, not permission to retry. Keep existing evidence.

Only registered workloads and their actual descendants are covered. There is
no claim about unrelated terminals or jobs delegated to external services.
Do not use this profile for a job with known external delegation or uncertain
ownership. Admission never sends a signal. Linux subreaper initialization
precedes fork; root exit, pipe close and even process-group exit do not prove
final `ECHILD`. Unsupported hosts stay on the existing legacy path for
unregistered assignments; managed enrollment cannot fall back to it.

The former MCP transport is retired. Preserve any structured binding and its
transcript as historical evidence. Inspect it with its original pinned producer;
do not rebind it as managed auto or replay its commands from this checkout.

Updating the state checkout does not migrate an already-started legacy run.
Preserve its original input, native return, worktree and evidence; use its
existing admission/recovery contract or retain the typed block. Do not prepare
dispatch again to retrofit an enrollment. Keep an active managed producer at
its pinned clean commit until the assignment is sealed and admitted; to update
the shared state checkout while such work is active, use an already pinned
detached producer instead of moving that producer's source.

## Isolated fix-back

This is a new implementation from main after an interrupted fix-back, not
readmission. Never run a proposed producer from a candidate checkout. After
independent review and adoption, the authenticated lead may use the following
operation with explicit approval for this issue:

```text
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs isolate-fix-back --root . --lane .omo/lanes/<source>.json --issue <n> --assignment-file <original-fix-back-wrapper> --bwrap <absolute-trusted-binary> --isolation-decision <absolute-owner-json>
```

Only a standalone issue with an accepted implementation, a current review
block, no published branch or PR and a terminal registered fix-back is eligible.
Check competing PRs and external ownership before preparation and again before
publication. Stop on an ambiguous observation, known external delegation, or a
shared resource the private environment cannot exclude. The CLI locks the
source lane and checks its original typed non-success return, detached pinned
producer, intake seal and command inventory. Exactly one **issued request**
must lack both events and completion. Its complete command must unambiguously
match a declared local check; every other request requires a complete receipt.
The handoff maps all declared local checks to their exact requests. An empty
list means there was no standalone request, never a PASS. Do not infer results
from substrings of compound commands or require post-admission lead checks to
have run on an unadmitted head. No old check counts toward the new run.
All issued requests must be from an earlier Linux boot. That excludes live
local descendants on this kernel; it does not prove historical settlement or
the absence of remote jobs. Keep every source artifact, blocker and dirty file.
Never clear the source blocker to retry.

The lead records explicit authorization and ownership inspection under the
current root's `.omo/`, outside the candidate. Supply `action`
(`isolate-fix-back`), `issue`, `repository` (`owner/name`), `execution_id`
(old binding), `head` (source head), `approved: true`, nonempty `approval_ref`
and `resource_evidence`, `external_delegation: false`, `resource_conflict:
false` and `checked_at` (UTC timestamp within the past ten minutes).
Only the trusted lead can attest to this decision; JSON does not authenticate
a person or grant merge authority. The CLI separately reads open PRs and
closing references, rejects incomplete observations, and authenticates the
number, branch and head when excluding the current PR.
Before `create-pr`, `push` or `merge`, pass a new `--isolation-decision` to
`plan` in the private root using that action, the current head, the same
authorization reference and a fresh resource inspection after preparation.
Preserve the returned `obs.isolationDecision` with the plan. Never reuse the
preparation observation. No missing decision or incomplete PR inventory
authorizes a write.

The supported profile is Ubuntu noble amd64 with the pinned bubblewrap
0.9.0-1ubuntu0.3 binary. Before preparation, provision Node and pnpm in
`/opt/fluo-tools`, linked from `/usr/local/bin`, to match the adopted clean
`main` commit: `node.primary` in `tooling/ci/environment.lock.json` and the
exact pnpm pin shared by that lock and the root `package.json`. Update both
pnpm declarations together. The lead reads these files from the verified
`main` Git objects, not from the candidate, handoff or ambient toolchain.
Preparation runs `node --version` and `pnpm --version` inside the isolated
namespace and rejects either mismatch before writing the handoff or creating
the lane. The handoff pins the runtime entry paths and bytes; changes block
execution. No permission changes, Docker socket, host network or alternate
execution profile. Supported Linux validation must set
`FLUO_TEST_BWRAP` to that binary and retain the positive integration diagnostic
from `lane-v4-cli.test.mjs`; an unset variable reports the integration as unrun.

The result identifies a fresh repository under `.worktrees/isolated-fix-back-<n>`
and private branch `issue-<n>-isolated`. It imports only history reachable from
verified main. The private Git store, branch, checkout and command store share
no writable directory with the source checkout; source hooks, templates,
inherited Git configuration, alternates and local clone hard links are excluded.
A second request or partially prepared directory is not a release; preserve it
for inspection. Never replace a reservation. A changed source lane stops work.

Start the lead in the returned root and resume its lane with `plan`.
Use a new registered preflight, preserving required coverage and the original
unresolved review concerns. Do not import the original contract or Result.
Prepare dependencies offline with private copies, build and typegen before
assignment. Use `isolatedCommand` from `isolated-fix-back.mjs` for local
preparation and independent validation, passing the root, issue, pinned sandbox
from `.omo/isolated-fix-back.json` and exact argv. Never expose a writable host
store. Missing tools or dependencies block.

Run ordinary [implementation preparation](operations-stage-preparation.md#implementation-and-fix-back-dispatch)
and [`recovery --action open`](operations-implementation-recovery.md#implementation-contract-recovery),
then bind both live identities using the
[managed execution protocol](#prospective-managed-execution-linux) before work.
Native edits must use absolute paths inside
the private issue checkout. Managed payloads use private network (loopback only),
PID, mount, IPC and UTS namespaces, empty inherited environment, disposable HOME
and temp space. Read-only mounts expose system binaries, libraries, shared tool
data and `/opt/fluo-tools`. Only private Git data and the new issue checkout are
writable host mounts. The original repository, control `.omo`, other worktrees,
credentials, host sockets and host temp directories are absent.
Run the producer outside a short-lived evaluation cell; a transport timeout
is never command completion. Use `managed-seal`, ordinary admission, recovery
return and record as usual. The recorded head must match before review.
Repeat exact checks, selected reviews and canonical CI. No merge or cleanup
approval is transferred. A private checkout or sandbox probe grants no stage.
