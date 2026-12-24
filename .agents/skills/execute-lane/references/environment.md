# Lead environment protocol

Run from the trusted state root in the current OmO session. A host tool is
never permission to take a lane action. Never run it from an implementer or
reviewer. Use only a trusted `~/.local/bin/dev` or the operator's absolute
`FLUO_DEV_BIN`. Never search the candidate's PATH for the integration CLI.
The host tool is optional for legacy callers; the native `$execute-lane`
entry uses this protocol. No private repository dependency is installed
by Fluo or needed by public CI.

## Intake and restart

1. Use `--dev-env` on `init` and `resume`. The lead CLI calls `dev ensure
   --root <root> --task base --fresh --json` before creating a lane or
   after preserving checkpoints on resume. Do not substitute `dev start`
   (a second OmO and a checkout lock). Missing or incompatible CLI:
   obtain the trusted dev-env release with protocol 1, run `bin/dev setup`
   as the ordinary user and retry only the interrupted preparation. Never
   reset a lane. Use `dev capabilities --root . --task agent --json`
   to investigate the new host and model availability. `warn` does not certify a tool.
2. `plan --guide` / `plan-all --guide` adds `guide.references` and
   `guide.environment` without changing the canonical decision. Use only
   `local` validation requirements; CI-only commands never cause a local
   installation. For historical undeclared contracts inspect requirements
   explicitly. The names `base`, `build`, `container`, `browser`, `redis`
   and `release` select host checks, not alternative test commands.
3. For a ready implementation/fix-back with a newly created worktree, run
   `node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs environment
   --root . --lane <lane.json> --issue N --prepare` before assignment.
   Pass any required `--ownership-file`. Confirm no process owns or writes
   the checkout and the dependency scripts are trusted. Only this explicit
   preparation step allows frozen dependency installation or missing declared
   build/typegen outputs. The pure `plan`, `watch`, `implement-inspect` and
   `workflow-preparation.mjs implement` checks do not install or build.
   Preserve dirty, active and blocked work. A sealed private isolated checkout
   retains its own runtime and isolation rules. Re-plan after setup and
   again on head, contract, environment or ownership change.

## Explicit frozen install before review

If the accepted contract explicitly requires a frozen install before build,
and the current executable plan is `review` with a declared local `build`
environment requirement, the lead may request the install even when dev-env
already reports dependencies ready:

```sh
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs environment \
  --root . --lane <lane.json> --issue <n> --prepare --frozen-install <planned-head-sha>
```

Pass the current `obs.headSha` in full and any required `--ownership-file`.
Use the trusted lead session and confirm that the assigned checkout and its
dependency scripts are trusted and that no other session owns it. This does
not apply to recovery probes, private/independent attempts, legacy undeclared
requirements, CI-only checks, or detached review copies. The CLI requires a
clean, idle assigned worktree with no hidden index entries and a tracked
regular `pnpm-lock.yaml` whose worktree bytes match the planned HEAD. It checks
fresh base readiness, executes the trusted `dev prepare --root <worktree>`
under dev-env's exclusive lock, and revalidates the exact head, plan, ownership
and checkout before continuing with ordinary environment readiness and any
missing declared build outputs. Recheck the plan before the next command.
Process observation is point-in-time; keep other writers out of the worktree.

Retain the actual JSON privately (stdout on success, stderr on a typed block).
`frozen_install` contains the actual dev argv, cwd, head/contract binding,
exit/signal, duration and separate UTF-8 stdout/stderr from the install-only
invocation. Capture errors, including the 16 MiB per-stream limit, prevent
success. A stale or failed preparation is `input-preparation`, not a fix-back;
an install exit of zero does not override a later readiness or freshness
block. The captured output is setup evidence only: it is not proof of build,
a focused command receipt, review PASS, or permission to change lane state.
Use the accepted validation commands separately when required. Without the
option, dependency readiness and ordinary preparation are unchanged.

## Pending recovery

Run native recovery and binding operations in the **actual lead** session.
An observer such as `monitor` may lack `PI_SESSION_FILE` or `PI_SESSION_ID`
even if PATH and dev-env are correct. If so, keep it observation-only and
invoke the operation from the original native lead shell with its inherited
metadata. Never search for, copy, export or invent session identities.
Check the existing state and retained evidence before retrying.

When `guide.environment.mode` is `recovery-probe` (`open`, `bound` or
`incomplete` under `implementation-recovery-pending`), diagnose the host
from the trusted state root before choosing a recovery action:

```sh
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs environment --root . --lane <lane.json> --issue <n> --recovery
```

Supply `--ownership-file` when required. Never combine this with `--prepare`.
The CLI checks the current binding, accepted contract and checkout identity,
then runs `dev capabilities --fresh` for the contract's tasks at the **lead**
root. The report covers the host and lead dependencies only. It does not run
candidate scripts, install dependencies, build outputs or repair services.
It returns no worker prefix. A healthy host does not establish checkout
readiness, process settlement, producer identity or permission to dispatch.

Keep the decision blocked. Follow the [recovery protocol](operations-implementation-recovery.md)
with the original producer and unchanged evidence. Never use a diagnostic
failure to defer capture of a terminal native return. A missing grant, stale
contract, isolated checkout or unsupported stage is not a reason to force setup.

## Execute without changing evidence

- `pnpm verify:release-readiness` requires executable `npm` even with
  `--skip-build`. A ready `release` report alone is insufficient. Ordinary
  `environment` checks effective PATH under the actual `dev exec` prefixes
  (managed Linux inherits the producer PATH), including command PATH overrides.
  This is a lookup, not a command receipt. Run the [release probe](operations-focused-verification.md#check-the-toolchain-where-the-command-will-run)
  in the worker before the workload. If missing, stop for operator repair;
  never splice in another shell's PATH or change the accepted command.
- Environment changes do not persist in a parent shell. Always prepend the
  returned `lead_argv` to the executable and arguments for subsequent
  `workflow-preparation.mjs` calls, including `implement` and `implement-result`;
  use absolute paths from the trusted lead. Include the returned `worker_argv`
  verbatim in every macOS dispatch, including older checkout assignments.
  Require that prefix on every non-managed worker command; it sets the
  child PATH and cwd, without performing preparation. It is null for Linux.
  Never save either prefix as evidence or append it to a managed payload.
- After preparation, use `dev exec --root <worktree> --task <comma-list>
  -- <original-executable> <args...>` for lead-owned synchronous checks.
  Use the exact approved argv; never build a shell expression from an issue,
  environment report or a worker message. Keep the actual command, outputs,
  cwd, environment, pinned tool versions and close receipts. Do not treat
  readiness as validation or a wrapper's return as a command receipt.
- For fresh non-isolated managed auto, start the [per-worker receiver](operations-managed-execution.md#per-worker-receiver)
  with `managed-bind --serve --dev-env`; the same process retains the lead
  context for all requests. Reattach only via `managed-serve --dev-env`.
- On non-isolated `managed-bind`, `managed-run`, and `recovery --action`
  `open`, `adopt`, `restart-unbound`, `restart-unstarted`, `prepare`, `failure`
  or `verify`, include `--dev-env`. The CLI re-enters the **same** lead
  executable through `dev exec` once, before locking. It derives the task
  list from the accepted contract. The actual supervisor still receives
  the worker's literal payload; binding, seal, evidence and admission do
  not change. Never wrap worker wait calls or change an enrolled producer.
- For the host runner's `start` use `dev exec --root <worktree> --task
  build -- node <absolute-runner> start ...`. This sets the toolchain PATH;
  detached workers must not depend on transient Docker client directories.
  Preserve `pnpm test:node` concurrency and use its actual close evidence.
- The CLI can repair its private runtime and request local Desktop startup.
  Privileged installs, permission changes, credential repair, missing
  external services and unsupported platforms remain operator decisions.
  A failed environment step is `input-preparation`, not a product defect,
  reviewer verdict or retry of the original workload. Keep other issues
  moving. Environment reports grant no approval and are never lane facts.
