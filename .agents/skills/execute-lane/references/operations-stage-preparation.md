# Stage preparation and admission

If an original PID observation lists `potentialSharedServers`, the Biome
server's working directory alone does not establish exclusive ownership.
Compare live client socket endpoints across checkouts and wait for normal
disconnect. A server hint never removes a PID from `remaining`, authorizes
a signal, or substitutes for re-observing the original process list.

Run commands from the repository root; resolve file links relative to this reference.

## Registered dispatch and admission

Use the returned `dispatch` as the native task route (`subagent_type`), with
`run_in_background: true`. `preflight` selects `fluo-issue-preflight`;
`implement` and every `fix-back` select `fluo-issue-implementer`. A `review`
decision maps each effective axis to `fluo-contract-reviewer`,
`fluo-code-reviewer`, or `fluo-verification-reviewer`. Review preparation puts
the same route on `reviewers[i].dispatch`, leaving `common` identical.
Retrospective analysis selects `fluo-retrospective`. These six agents are
registered in `.omo/omo.jsonc` and read their own role reference first.
`../scripts/dispatch-targets.mjs` supplies routing values, shared registration
reading and validation. The JSONC configuration and its own `agents` map must
be plain objects. A registered name is an own key with a plain-object definition
(including null-prototype maps); inherited keys never count. Missing, unreadable
or structurally invalid registration produces `dispatch-registration-unreadable`.
A missing or invalid agent entry produces `dispatch-target-unavailable`. Both
are typed input-preparation blocks with `fix_back_eligible: false`.

### Minimal background wave

The lane already supplies the source checkout, dedicated implementation
worktree or exact-head review checkout. A second task clone would change
that path. Build the native `task` request from an allowlist, not a full
tool schema. For example, in a lead's JS eval cell where `tool.task` is
available, `ready` contains only prepared assignments for this wave. Each
`prompt` is the full English dispatch with its required paths, evidence and
standalone markers, not a summary.

```js
const tasks = ready.map(({ dispatch, prompt, task_summary, description }) => ({
  subagent_type: dispatch.subagent_type, prompt, task_summary, description,
  isolated: false,
}));
const receipt = await tool.task({ run_in_background: true, tasks });
print(receipt.text);
```

Use one top-level background flag, no top-level prompt for a batch, and
no `category` or model override. For a single task put the same item fields
and `run_in_background: true` at the top level instead of sending `tasks`.
Omit **both** `apply` and `merge` everywhere, including inherited options.
Even `apply: false` or `merge: "patch"` requests clone-specific behavior.
Do not enable isolation to silence an argument error. This does not change
the separate private fix-back sandbox, issue worktrees or PR merge authority.

Inspect the actual response, not just the tool error flag. If it says
`apply and merge require isolated: true or task.isolation.enabled`, check
the task store and receipts for this wave before resubmitting anything.
Only a confirmed pre-dispatch rejection with no created task permits a
corrected submission of that assignment. Keep any returned IDs, including
`pending` ones; a queued task is neither failed nor ready for live binding.
Observe its actual start and session before binding and releasing it. If
creation is ambiguous, reconcile first. Do not count this request-shape
error as a missing agent, product failure or consumed implementation attempt.

### Registration and admission

Observation stays independent of registration: `plan`, `plan-all` without
`--with-retro`, and `watch` while work remains keep working with unreadable
configuration. Their intended `dispatch` metadata is not an availability check.
Preparation, success admission and a new retrospective analysis request validate
registration. When every issue is done, `watch` can therefore exit nonzero with
the typed JSON block while preparing `RETRO-READY`; readable registration retains
the existing output and exit behavior. Existing retrospective reports remain
reusable without reading registration again.

The lead binds actual child routing to the new `record` success wrapper:
`{ok:true, agent:"fluo-issue-preflight", ...}` or
`{ok:true, agent:"fluo-issue-implementer", ...}`. Keep the preflight artifact,
implementer `Result`, and effective policy digest unchanged. Review `record`
successes include `{ok:true, head_sha, preflight_sha256, active_axes, reviews}`;
every new envelope includes the assigned `agent`, `evidence` and `observations`.
Evidence entries identify checked acceptance with repository-relative
`file:line` locations; a PASS without evidence is rejected. Observations never
affect the aggregate verdict. `set-fact --kind review` applies
the same strict new-input admission. Missing, wrong-axis, unregistered, or
category substitute identity cannot record success. Keep raw failures as
retrospective evidence under the existing retry contract. Independently bind the
actual `taskId` returned by each native background spawn to the lane, issue,
stage (and individual review axis). Follow
[native stage lifecycle capture](retrospective.md#native-stage-lifecycle-capture)
while the child is live and again after settlement or interruption. Telemetry
is best effort: result admission and retries never wait for it.

If a target is unregistered or cannot run, do not use a category worker.
Record the lead's observation as
`{ok:false,error:{kind:"input-preparation",code:"dispatch-target-unavailable",
subagent_type:"<assigned target>",fix_back_eligible:false}}` for that phase.
This parks it as `input-preparation` without an implementation retry; restore
the route and clear that phase's blocker before planning again. It is never a
reviewer product BLOCK or an implementation fix-back.

Stored canonical review facts with the old five or six envelope keys retain their original validation,
content, `accepted_at` and local-check/waiver bindings. Only stored-fact reading
allows these legacy shapes; new `record` and `set-fact` inputs require identity
and both new arrays. Legacy `previous_review` remains unchanged in every
retention hop; partial modern fields and unknown keys are rejected.
Dispatch metadata never enters accepted preflight or effective policy digests.

`obs.reviewRetention` is derived solely from canonical stored PASS plus Git:
both merge-bases against immutable origin/base, both `--no-renames -z` authored
diffs, their union intersected with the head delta, and raw non-prose blob
SHA-256/mode comparisons. The full policy/floor/digest remain unchanged;
`freshReviewAxes` and review dispatch describe only fresh work. Contract is
always fresh. Closed explanatory-role classification excludes instruction,
governance, generated and machine-read Markdown. Unreadable or uncertain
observation means no reduction. `record --phase review` and
`set-fact --kind review` use the same derived proof and reject caller claims.
Stored optional `retention` follows the exact shape in `review-head/SKILL.md`,
preserving original PASS, identities, acceptance time, comparison coverage and
every nested hop. Observation reauthenticates it against Git. Preparation
independently checks fresh dispatch and complete evidence. New-head local
checks/waivers and full remote CI are never inherited through retention.


## Workflow input preparation

`../scripts/workflow-preparation.mjs` is the runnable preparation entry, not
another orchestrator. Before the preflight child, run its `preflight` mode and
pass the authenticated source-footprint sidecar into that stage. After the
existing engine returns `review`, materialize the exact-head checkout and run
its `review` mode with fresh observations, complete authored diff and the
accepted focused-evidence inventory. The schemas and artifact references live
in `../../issue-preflight/SKILL.md` and `../../review-head/SKILL.md`; executable
validation lives in the preparation source. Reuse the accepted contract and
canonical `obs.preflightPolicy`; do not alter engine actions or ledgers.

The unchanged `review <input.json>` command selects bounded file transfer when
the actual inline output would exceed 49,999 UTF-8 bytes or 1,500 lines.
Small inputs keep the original prepared JSON and need no new argument or
decoder. For `kind:"review-transfer"`, preserve the returned transfer reference,
binding and absolute artifact root and pass the identical transfer to all
selected axes with their returned registered dispatch routes. Before dispatch,
use `review-read` to authenticate the manifest and complete unit inventory.
Each reviewer must read every ordered unit without clipping before judging.
The complete protocol, fixed per-file/total limits, manifest authentication,
reader input and reconstruction are in
`../../review-head/SKILL.md#bounded-complete-review-transfer`.
Preparation retains its actual output in the trusted root's ignored
`.omo/review-delivery/<issue>/<head>-<policy>.json`; do not synthesize or edit
this file. Neither preparation nor successful producer-side `review-read`
proves a reviewer received evidence. For transfers, pass the independent
`--review-delivery-authority` described in the protocol to both review writers
before revoking the grant. For a new wave, [issue a challenge per axis](../../review-head/references/review-transfer.md#new-process-reviewers-issue-a-challenge-before-dispatch)
before spawning any reviewer. Bind the returned task IDs in parallel.
Use `review-pending` to revalidate retained responses against the same
head, policy and envelope contract as the final writers.
Keep the original successful sibling records and
repeat only the failed assignment on identical bytes; changed bindings cannot
reuse them. Preparation writes no lane facts or Git changes. It
rechecks accepted contract and checkout/base freshness after retaining them.
Transfer failures are non-fixable `input-preparation`, never product blockers
or partial review success. Preserve the original accepted contract, canonical
plan, source footprint and caller searches, complete authored diff,
implementation/fix-back evidence, required checks, receipt inventory, raw stdout/
stderr and packed evidence admission; transfer does not replace any of them.

For the required implementation context and bounded fix-back evidence routes,
read [fix-back review evidence](operations-fix-back-evidence.md#implementation-context-and-evidence-routes) before preparing review.
Use the [historical RED preservation procedure](operations-fix-back-evidence.md#preserve-historical-red-before-dispatch) before assigning a projected assertion fix-back.

## Implementation and review input details

### Preflight finalization

New `preflight` inputs require complete `caller_searches` at the pinned base;
the preparer authenticates repository-wide fixed-argv Git results, including
tooling and governance fixtures. The read-only child returns `contract_input`
and rationale, without a digest or dispatch identity. Run
`workflow-preparation.mjs finalize-preflight <input.json>` with exactly
`{version:1,stage:"finalize-preflight",root,footprint,contract_input}`.
The raw authenticated footprint binds the same issue/issue digest/base.
`contract_input` excludes `sha256`, `dispatch` and `agent`, and declares one
`validation_requirements` entry per validation string. Success returns
`{status:"prepared",kind:"preflight-contract",contract}` without registration
or writes. The lead records this artifact with child identity outside its digest.

### Implementation and fix-back dispatch

Before each fresh implement or fix-back dispatch, run `workflow-preparation.mjs implement
<input.json>` with exactly `{version:1,stage:"implement",root,
accepted_contract_path,contract,input}`. Use absolute repository root and
authoritative accepted-contract path, the complete accepted contract and the
unchanged issue-implement Input. It checks contract equality/binding, realpaths,
Git common directory, exact branch/starting HEAD and clean status. PR remote
observation stays with the lead. Success returns `{status:"prepared",
kind:"implement-input",dispatch,input,contract,prerequisites,execution}` using
the registered implementer for either input mode. On Linux, `execution` is
`{profile:"managed-linux",marker}` and preparation exclusively reserves
the exact assignment's managed requirement in `.omo/managed-execution/`.
Repeated preparation before binding returns the same marker; a changed Input
or an already enrolled assignment blocks rather than replacing the reservation.
Do not dispatch without the marker, or admit a prepared but unbound assignment
using legacy process observation. On other hosts `execution` is
`{profile:"legacy"}` and existing observation rules apply.
The `implement-inspect` command retains the original read-only prerequisite interface
for historical evidence and diagnostics; it is not the fresh dispatch entry.
For a fresh prospective recovery original, prepare dispatch before opening
recovery; `open` retains the reserved managed profile and returns both
required markers. Historical recovery keeps its original observation profile.

### Implementation Result admission

Immediately after an implement or fix-back child returns, before any success
`record` or review preparation, run `workflow-preparation.mjs implement-result
<input.json>`. Always run it, including when no Result was returned. Its exact
wrapper is `{version:1,stage:"implement-result",root,accepted_contract_path,
contract,input,result}`. Paths are absolute; contract and Input are unchanged;
`result` is the original version 1 Result or `null`. API callers use
`prepareImplementResult(wrapper)`. Do not run starting-HEAD preparation again
on a newly committed implementation. Read [managed execution](operations-managed-execution.md#prospective-managed-execution-linux)
for live Linux binding, transport and seal. Use [implementation contract recovery](operations-implementation-recovery.md#implementation-contract-recovery)
only for its eligible, prospectively bound recovery paths.

The read-only gate authenticates accepted-file equality, issue/preflight,
worktree realpath/common repository, branch, starting ancestry and current HEAD.
It compares the nonempty committed diff and approved scope against changed_files,
rejects staged/unstaged/untracked residue, and observes running commands using
the bound managed profile or the legacy observer. The latter uses actual cwd
and system-wide parent relationships. On macOS it uses `ps` and
`lsof`; on Linux it uses `ps` and `/proc/<pid>/cwd`. Cwd roots cover the current
effective user's commands, with descendants attributed through the full process
table even when they change directories. Run the lead and child under the same
user. Paths use component boundaries; sibling worktrees are excluded. The
checker itself is excluded. Missing cwd for a still-live process, failed tools,
unreadable observations and unsupported platforms fail closed, never as an
empty process list. This is a point-in-time observation, not a process lock.

Linux only: a host administrator can install the reviewed `scripts/fluo-cwd-check`
at `/usr/local/libexec/fluo-cwd-check` (root-owned, non-writable by group/others,
as must be its parent directories). Authorize only that exact digest and no
arguments in sudoers for the lead user, with `NOSETENV`, and validate using
`visudo`. Never grant the interpreter, Node or the worker general privileges.
The installer and authorization are intentionally outside this workflow.
Enable per lead checkout with a local, untracked `.omo/fluo-cwd-check.enabled`
marker or per invocation with `FLUO_CWD_CHECK=1`; `FLUO_CWD_CHECK=0` disables
it even when the marker exists. Only denied same-user cwd reads are sent
to the helper. It returns membership, not unrelated paths. Unknown, missing
or inconsistent evidence cannot authorize completion. A vanished process
still requires a second process table. To test a provisioned host, run
`FLUO_CWD_CHECK_TEST=1 node --test --test-name-pattern='Linux protected cwd' .agents/skills/execute-lane/scripts/workflow-preparation.test.mjs`
as the ordinary lead user.

Success returns `{status:"accepted",kind:"implement-result",result}` (CLI stdout,
exit 0) with the original Result unchanged. Only then pass that Result into the
existing `{ok:true,agent:"fluo-issue-implementer",...}` success record and use a
fresh plan for review preparation. Passed focused verification remains child
self-report; admission does not independently execute or certify tests.

Ordinary unfinished work returns `{version:1,status:"incomplete",
kind:"incomplete-run",lane_id,issue_number,mode,preflight_sha256,worktree,
starting_head_sha,current_head_sha,branch,changes,result,processes,reasons}`
(CLI stderr, exit 2, no success stdout). `worktree` is the real path;
`changes` contains `staged`, `unstaged`, `untracked` path arrays. `result` is
`{present,valid,error}` with `error:null` unless validation failed. Each process
has `{pid,ppid,command,attribution}`; attribution is `{kind:"cwd",path}` or
`{kind:"descendant",ancestor_pid}`. Reasons retain every observed cause:
`missing-result` or `invalid-result`, `running-processes`, `unchanged-head`
(or `empty-diff` for a new commit with no tree change), and `dirty-worktree`.
No Result is inferred even for a clean new commit.

Retain the complete incomplete-run wrapper and raw child return in work-unit
evidence, without publishing an implementation success fact or starting review.
For a valid Result blocked only by per-worktree Biome LSP processes, use
[the original PID settlement procedure](#observe-original-biome-lsp-settlement)
without resuming the child. Otherwise monitor existing commands to their
actual exits before using any separately authorized continuation. Do not rerun
commands, terminate processes, auto-commit, automatically retry, or synthesize
missing evidence. Binding mismatches and observation
failures instead throw/emit `kind:"input-preparation"`,
`fix_back_eligible:false` (CLI stderr, exit 1). Unobserved values remain
unavailable in that diagnostic; never guess them or turn an unavailable probe
into incomplete-run. Restore input/observation access before continuing.
Neither wrapper changes Result, exported issue-implement validators,
implementerAuthority/leadAuthority, old facts/digests, engine decisions, Git,
ledgers or remote state.

#### Observe original Biome LSP settlement

On the same host, user and PID namespace as the original observation, retain
the first exit-2 JSON as `blocked.json` and the exact assignment, original
Result and raw native return. Record the input file's SHA-256 before waiting
(for example, `shasum -a 256 "$input_json"`). Require
`reasons:["running-processes"]`, a clean committed HEAD and a valid Result.
Check the reported command, PID, parent and attribution for every row.
A per-worktree Biome LSP client and its descendant may be children of a shared
`lsp-daemon`; the shared parent is not the target. Do not discard any gate row
or infer its worktree from the executable name. If any row has unexplained
ownership or work, stop for diagnosis, not readmission.

From the trusted lead checkout, configure one bounded monitor whose command
below watches only the original rows. Give it the absolute evidence path and
canonical path of the existing assigned worktree. Preserve the last
observation alongside the original failure. An unavailable/failed probe or
monitor timeout leaves the work blocked; no signal is sent.

```sh
observer=.agents/skills/execute-lane/scripts/observe-blocking-pids.mjs
while :; do
  if node "$observer" "$blocked_json" "$worktree"; then
    printf '%s\n' ORIGINAL_PIDS_ABSENT
    break
  else
    status=$?
    [ "$status" -eq 2 ] || exit "$status"
  fi
  sleep 1
done
```

On `ORIGINAL_PIDS_ABSENT`, compare the saved input digest and confirm unchanged
assignment, original Result and candidate HEAD. Run the same `implement-result`
command once with the same input file. For a prospectively bound recovery,
repeat `recovery --action return` from its pinned producer instead; do not re-open
or bind. Retain the fresh observation separately. An absent PID is not an
implementation PASS or a guarantee of a successful exit. A new worktree
process or any other gate failure still blocks. Do not send signals, omit
other processes, re-run validation commands, redispatch, or change the
assignment/Result to get acceptance.

### Local validation requirements and PATH

Local requirements name executable tools with absolute `path_dirs`, and safe
worktree-relative file/directory artifacts, including dependency directories and
concrete dist files. Without a PATH assignment, tools are searched in `path_dirs`
followed by inherited PATH. A leading `PATH=... cmd` or `export PATH=...; cmd`
instead uses only that command's PATH, in order; `path_dirs` never adds directories
to it. Literal single/double quotes are supported, including spaces inside quotes.
Unquoted or double-quoted `$PATH` (also `${PATH}`) expands inherited PATH exactly
at that position; single-quoted `$PATH` stays literal. Relative/empty PATH entries
resolve from the assigned worktree.

The non-export form supports one simple command only. A following unquoted
command boundary (`&&`, `||`, `;`, `|`, `&`, newline or grouping) is unsupported:
`PATH=/cmd-tools pnpm --version && node check.mjs` cannot apply that PATH to
both tools. Use `export PATH=/cmd-tools; pnpm --version && node check.mjs`
for a persistent PATH. Quoted operator arguments such as `pnpm '&&' ';'`
remain ordinary literals.

Good: `PATH=/opt/node/bin:/opt/pnpm/bin:$PATH pnpm test:node` or
`export PATH="/opt/node/bin:/opt/pnpm/bin:$PATH"; pnpm test:node`.
Good literal replacement: `PATH='/opt/node/bin:/opt/pnpm/bin:/usr/bin' pnpm test:node`.
Wrong: `PATH=/opt/node/bin pnpm test:node` with pnpm available only in inherited
PATH or declared `/opt/pnpm/bin`; preparation blocks the missing tool and names
its command. Wrong: `PATH=$(find-tools) pnpm test:node` or `PATH=$HOME/bin pnpm test`.
Command/backtick substitution, other variables/parameter operations, unquoted
tilde/glob expansion, escapes, malformed quotes, wrapped/later or multiple PATH
assignments are unsupported and produce `kind:"input-preparation"`,
`fix_back_eligible:false`, not an inherited-PATH success.
The same block applies to wrapped env resets: `env -u PATH pnpm test`,
`env --unset=PATH pnpm test` and `env -i pnpm test` (including `--unset PATH`,
`-uPATH`, `--ignore-environment` and `env -`). These cannot fall back to
declared or inherited tools. Ordinary arguments such as
`pnpm 'env -u PATH' '-i'` and `env -u OTHER pnpm 'PATH='` remain ordinary
non-PATH-modifying contexts.
Short env option groups are scanned in order: `-vi` and `-iv` also reset PATH.
`-u` consumes its attached or following name, so `-vuindirect` does not treat
the name's `i` as a flag. Unknown env options receive the same typed block;
for example, `env --chdir /tmp -i pnpm test` is rejected without interpreting
the option's operand.

This is filesystem inspection and static string parsing only: the preparer
checks executable regular files and artifact existence/kind without running the
validation command, declared tools, a shell or command substitution. The lead
must provide the declared PATH and complete required install/build work before
dispatch. All missing items name their command in the input block. CI-only
requirements are returned separately and never marked locally passed. Legacy
contracts without requirements return `prerequisites.status:"undeclared"` without
inference, rewriting or a PASS claim. Legacy footprints retain their original
digest. Fix preparation failures at the input/environment boundary, returning to
preflight for a real contract conflict.

### Review preparation failures and dispatch

Review takes the raw `prepared.footprint`, never the entire prepared wrapper.
Malformed footprint shapes produce `code:"invalid-source-footprint"` on the
typed error and CLI stderr. Every preparation failure has nonzero CLI exit,
`kind:"input-preparation"` and `fix_back_eligible:false`, without success stdout.
These preflight, finalization, implement and review modes perform no dispatch,
Git mutation, commit, PR operation or ledger write.

Only `status:"prepared"` with a dispatch payload authorizes dispatch. Send
identical `common` evidence to all returned reviewer axes in one background wave;
independent issues stay parallel. Correct missing/stale inputs or re-open preflight
for real scope expansion; an input block is not a reviewer BLOCK or fix-back.

### Browser and command capture

For browser reproduction use the existing
`node tooling/ci/react-product-acceptance.mjs capture tooling <absolute-new-output>`
entry. CI and local capture consume the same `productDomainPlan`, package-local
runner/config and prepared normal/form entries. Preserve seed/actions, evidence
paths, original suite coverage, assertions, retries and timeouts. Subscribe
through the host monitor with `persistent:true` until command close, descendant
cleanup and normal deployment restoration. Repository code declares this host
observer requirement; it does not modify workstation monitor defaults.
Observer timeout is missing observation, never a test verdict. Retain failed
and cancelled receipts and restoration results as well as successful ones.

Canonical captures and isolated diagnostics must claim a fresh evidence root
before any affected command spawns. A root with artifacts or an existing owner
marker is rejected without changing its bytes. Child directories inside the
owning canonical run are permitted; an isolated diagnosis never reuses that run.
The existing owned runners retain separate complete stdout/stderr, the combined
log, command metadata and actual close/cancellation state. Their terminal output
is a bounded reference to the retained command receipt, not the raw stream.
Do not rerun a completed command merely to recover clipped terminal output.
The prepared reviewer input includes one identical readable, authenticated index
of actual focused results and packed command/report metadata for every axis.
