# Focused verification and timeout diagnosis

Run commands from the repository root; resolve file links relative to this reference.

## Declared production inputs

When `verification-order` supplies `--node-suite` for `verify-inputs`,
keep that flag even for an HTTP-only diff. The original Node file set also
consumes the React catalogs. Check both against the built CLI without
writing them. A stale output blocks verification: preserve its bytes, use
only the authorized producer in the assigned checkout, then check again.
Take the [shared Node reservation](dispatch-budget.md#original-node-runs)
only for the execution, not while waiting for setup.

Use the owning [release contract](../../../../docs/contracts/release-governance.md#production-input-declarations)
and `tooling/governance/package-production-inputs.json`. The CLI and existing
governance runner share `package-production-inputs.mjs`; no build executes during
plan. Read the actual issue head and comparison base, not dirty files or the
engine checkout. Declared root/tooling/sibling inputs and packed payloads precede
test/fixture/Markdown names and explicit nonshipping rules.

Package/build owners review complete reader/transitive-input scopes, including
computed paths, and refresh command/producer/config definitions when they change.
Structural validation is not code-dependency analysis. Invalid, stale, deleted
or narrowed evidence remains consumer-visible and fails governance. A new
declaration cannot exempt a diff against an undeclared old base; retain the pinned
base/engine and reconcile preflight through the normal post-merge process.
Validate with `node tooling/governance/package-production-inputs.mjs` and
`pnpm verify:platform-consistency-governance`, retaining actual receipts.

## Check the toolchain where the command will run

After static preparation and before executing a task, use its actual child PATH
and working directory. For ordinary focused checks, run
`node .agents/skills/execute-lane/scripts/toolchain-preflight.mjs --focused`.
For local `pnpm verify:release-readiness` (including `--skip-build`), append
`--release` to probe `npm --version` as well. Use the actual worker prefix,
checkout and the same command PATH assignment, not the lead's login PATH.
The Node running the probe, not the planner, selects the version unless
`--node-version <version>` precedes `--focused`. The selected Node must
satisfy the workspace `engines.node` and the child
must report that exact Node. Stable pnpm 10 patches are accepted.
For a locked verification run or isolated fixture, omit `--focused` and
pass the exact Node selected by `tooling/ci/environment.lock.json` (primary
or the declared compatibility profile). This requires an exact workspace
`packageManager` match. Inspect the JSON for the cwd, PATH, executable paths and
expected/observed versions. Keep the job's pnpm version-selection settings.
With automatic selection enabled or unset, the probe requires a direct
`#!/usr/bin/env node` launcher and no caller `NODE_OPTIONS`. The child PATH
must resolve Node to the same executable as the probe, not merely report the
same version. The probe runs that binary directly with permission flags,
offline, with Node writes and subprocesses denied. If selection cannot be observed
under those limits, stop; do not disable it just for the probe. A managed
shell shim or caller `NODE_OPTIONS` can prevent safe observation before
any pnpm version is reported. Use the trusted `dev exec` environment for
both the probe and the actual job, then check the reported paths again.
Repeat after changing cwd, PATH, version-selection settings or toolchain;
in particular, probe again inside the isolated after-commit fixture before install.
A nonzero exit blocks the task as `input-preparation`, `fix_back_eligible:false`.
Do not substitute a root pass, install a missing tool or change PATH to pass.
This standalone check neither runs validation commands during static preparation
nor verifies any external launcher or published runtime support range.

## Indirect focused companions

Before contract finalization, use the predicted paths and
`../scripts/focused-companions.mjs` as described in
`../../issue-preflight/SKILL.md#indirect-focused-companions`. The lead retains
the returned selection and adds its runnable commands, with the declared
runtime and prerequisites, to the existing validation requirements.

Before review, compare that selection with the actual authored change
inventory. From the issue checkout, use the same merge base and head as the
existing authored-diff reconciliation (without rename inference), for example:

```sh
git diff --name-only --no-renames -z "$merge_base" "$issue_head" |
  node .agents/skills/execute-lane/scripts/focused-companions.mjs
```

Use the selector from the trusted workflow checkout if the candidate changes
it. Deleted paths remain in the inventory; the selector does not ask whether
an owner still exists. Reconcile any changed scope or missing validation
requirements through ordinary preflight reevaluation before review. Selected
checks are focused evidence only; the canonical CI planner, original Node
suite and GitHub Verify remain unchanged.


## Recheck inputs after integration

Use `verification-order` to separate focused checks from non-reusable final
verification. On `wait-preflight-overlap` keep the winning sibling and head,
run only already-authorized independent diagnostics, and defer the long
command. Re-plan after the merge, integrate the observed commit, and run
**all** original checks and reviews on the integrated HEAD. A changed head,
READY grant, or unresolved external pagination must never be treated as
proof that validation was reused. A partial external list is not a clear path.

In the actual issue checkout, check pinned tools before building. After
writers finish and before consumers run, pipe the NUL-delimited authored
paths to the trusted script, for example:

    git diff --name-only -z --no-renames origin/main...HEAD | node .agents/skills/execute-lane/scripts/verification-readiness.mjs "$(git rev-parse HEAD)"

Keep the JSON output with its cwd, argv and reasons. A missing or stale
catalog is an input failure, not permission to regenerate it silently. Preserve
its bytes first, then explicitly rebuild the affected writer and check again.
Do not launch the same expensive consumer on an already diagnosed common
baseline failure. Separate worktrees may continue. Run mandatory validation
on each corrected, integrated head. Never trust a candidate-modified probe
for approval; use the trusted checkout's absolute path in that case.

## Focused checks with shared outputs

Before changing an execution procedure, investigate the actual commands on the
same head and real worktree. Record their cwd, physical output paths, execution
intervals and outcomes; use observed overlap or a confirmed shared-output
contract. Do not infer overlap from command names or a passing rerun.

For each focused command, trace its complete write/read footprint through
`prebuild`, `pretest`, cleanup, build closures, fixture builds and transitive
declaration/runtime consumers. Resolve symlinks and package output paths to
their physical locations, including outputs temporarily absent during cleanup.
Order only commands whose footprints conflict at the same physical output:

- Complete a build/clean/rebuild (including its actual emitting subprocesses)
  before a dependent typecheck, lint or test starts. Check that the required
  outputs exist; command launch or prebuild completion is not writer completion.
- Finish consuming commands and their subprocesses before another writer
  changes their shared output. Order competing writers to the same output too.
- Keep independent output paths, reader/reader checks, separate worktree
  artifacts and independent reviewer dispatch parallel. Distinct command
  names or worktree names alone do not establish independence.

For example, `pnpm --dir packages/prisma build` runs `prebuild` to clean
`packages/prisma/dist`, then emits JS and declarations. `tsconfig.tools.json`
maps `@fluojs/*` to `packages/*/dist/index.d.ts`, so run the tooling
declaration typecheck after that writer closes. Package typechecks also consume
transitive declarations: Terminus reads Redis status types, which extend
Persistence types. Check the actual dependency footprint before overlapping a
Drizzle/Terminus typecheck with any build that writes its inputs.
Root `pretest` builds the React and CLI dependency closures before preparing
React typegen; root `typecheck` also prepares typegen.
`tooling/ci/prepare-react-typegen.mjs` invokes the real CLI in subprocesses.
The preparation test consumes the repository CLI via fixture links and copies
its `dist` into a fresh consumer archive. Do not overlap these consumers with
writers of the CLI or its consumed dependency outputs. Account for generated
typegen outputs as well as package declarations.

For checkpoint adoption, a missing Prisma `dist` directory or `index.js` /
`index.d.ts` can be deferred only behind a preceding local workspace or Prisma
build. A workspace build alone does **not** prepare the two React `react-pages.ts`
catalogs; they need a preceding `pnpm prepare:react-typegen` or `pnpm typecheck`.
`available: false, deferred: true` is not readiness. Never run setup in a dirty
checkout. Execute the approved checks in order, and verify each declared input's
kind and real path inside the checkout immediately before its consumer, including
after any release test that removes outputs. Do not require a consumed output
to survive cleanup or treat an earlier successful build as proof it still exists.

`clean-dist.mjs` holds a writer lease during deletion, not through the subsequent
direct package build. `runWorkspaceBuildClosure` reserves and activates leases
for its own build order and downgrades emitted artifacts; its snapshot/consume
operations and `withWorkspaceArtifactSnapshot` protect their participating
readers. A plain `pnpm --dir ... build`, `tsc`, or CLI typegen invocation does not
thereby acquire a full closure/snapshot lease. The workspace build-closure
regressions exercise contention in isolated fixture outputs, independent
artifacts/worktrees and shared readers. Preserve that coverage and the existing
lease semantics; do not introduce a global lock, new orchestrator, changed CI
topology or additional authority.

For #4507, retain #4174's initial declaration typecheck failure, Prisma build
restoration and same-head passing typecheck, separately from #4184's initial
package typecheck failure and serial success at the same observed head.
These are historical failures and recoveries, not proof of writer overlap or
its causation. Unless supported by actual evidence, retain that attribution as
a hypothesis/inconclusive. Keep the original receipts and the current-head
comparison and verification receipts separately, with command/PATH, real cwd,
physical outputs, head, runtime, environment, concurrent work conditions,
actual start/end and duration, exit/signal and complete stdout/stderr.
An intentional overlap diagnostic is not a final passing receipt.

This ordering governs focused work, never a reduction of the [original
concurrent Node suite](#ci-node-concurrency-before-review). Shared-resource
changes to focused execution are applicable to that gate. Preserve the suite
assertions, timeouts and retries as well as its original execution scope.

## CI Node concurrency before review

Preflight records applicability and cost in acceptance and validation after
inspecting `package.json`'s `test:node`, its tests, called implementation,
fixtures and shared helpers. Changes affecting long-running work, subprocesses,
watches, locks, external observations or resource contention on that path are
included; uncertainty is included. A procedure-only document with no execution
path effect can be excluded with inspected evidence, never by extension alone.

For every applicable implementation, fix-back or conflict-resolution head, the
lead completes focused checks, then runs the original `pnpm test:node` before
review preparation/dispatch. Complete declared install/build prerequisites
first. Preserve the script's entire file set and default inter-file concurrency.
Do not substitute split commands, `--test-concurrency=1` or individual passes.
Record the actual Node executable and `node --version`, pnpm version, OS/arch,
relevant environment and concurrent work/resource load conditions with the
run's output or an accompanying incident. Use the declared primary runtime,
not the machine default; a host run does not establish canonical container or
remote CI parity. Do not run while another child writes the same worktree.

Put the actual command string, including its declared PATH prefix, in existing
`required_checks` and the matching `evidence[].command` and receipt `command`.
Retain the existing receipt's `version`, `complete`, exact `head_sha`,
`tree_sha`, `contract_sha256`, `status`, `exit_code`, `signal`, monotonic
`duration_ms` and full stdout/stderr artifact references. Use review
preparation's authenticated `common` and `readable_index` unchanged for every
selected axis. No optional CI-evidence field, receipt/contract schema, duration
threshold, comparison helper or engine action is added.

The lead supplies missing or stale-head evidence before dispatch; this is
`input-preparation` with `fix_back_eligible:false`, not a product defect.
Preserve actual failed, timed-out or cancelled executions and original logs
as incident evidence; they cannot be submitted as passing receipts. An
unresolved current-head command failure remains blocking under the existing
local-failure/fix-back boundary. A split success or new review PASS cannot erase
it. After remediation, keep the earlier incident and obtain a completed
passing original-command receipt on the corrected head before review.
An observer timeout alone remains missing observation, not a command verdict.

This selected command is an acceptance-specific pre-review check, not full
canonical local CI. `pnpm verify:local` remains available only for explicitly
requested post-review reproduction/diagnosis; final remote CI and merge gates
remain unchanged.

## Timeout cause diagnosis and corrections

Record the first cause attribution as a hypothesis alongside the original
incident, head, command, actual elapsed time, exit/signal and complete logs.
An increase in test duration is an observation, not proof that the change is
the sole cause of a timeout. Review existing `duration_ms` and reporter output
without inventing a threshold or interpreting a passing status as no slowdown.

Before confirming a cause, compare a clean comparison base and the problem
head with the same original command, exact Node executable/version, completed
install/build preparation, environment and concurrent-work load conditions.
Keep both comparison commits, commands (including PATH), runtime and pnpm
versions, preparation, environment/load observations, actual durations,
exit/signal and full logs. Use separate clean checkouts and evidence roots;
do not replace the accepted verification base or reuse a stale receipt.
If conditions cannot be matched or results do not support a difference,
retain `hypothesis` or record `inconclusive`. Even a matched comparison showing
a difference does not automatically establish a sole cause: evaluate contrary
observations and competing explanations before recording a confirmed claim.

For example, a timeout in the original concurrent command followed by a passing
isolated watch test is diagnostic evidence only. Compare the original command
on base and head under matched runtime/load; if both pass, that observation
does not establish which change caused the earlier timeout. Retain isolated or
split diagnostic runs separately from original concurrent runs. Never weaken
assertions, timeouts, retries or execution scope to manufacture success.

Append corrections linked to the original incident rather than replacing it.
Retain the initial attribution, supporting and contrary runs, corrected claim
and remaining uncertainty together. In particular, do not reuse the
pre-correction #4130 cause wording in `overlap-measurements.json` as established
fact; read its accompanying correction evidence. Increased duration and proof
of a timeout's sole cause are distinct claims.

## Recover an interrupted observer

Run the original Node check with the detached verification runner and retain
the run ID, absolute checkout path, exact HEAD and contract digest at launch.
Never wrap the command lifetime in an observer timeout. After disconnect use:

    node .agents/skills/execute-lane/scripts/verification-run.mjs recover --id <id> --worktree <absolute> --head <sha> --contract-sha256 <digest> --timeout-ms 60000

When only the observer expires, pass the returned resume arguments to the
same runner. It does not launch a new command or release the reservation.
Only a matching recorded command close with verified output is terminal
execution evidence. Unknown, mismatched or missing receipts require inspection,
not a product failure or an implicit rerun. Keep the original command timeout.
