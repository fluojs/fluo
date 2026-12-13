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
   reset a lane. Use `dev capabilities --root . --task agent --deep --json`
   to investigate new host, model or MCP availability. `warn` does not
   certify a tool. Absent verified child MCP requires the original managed
   auto transport for **new** assignments only.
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

## Execute without changing evidence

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
- On non-isolated `managed-bind`, `managed-run`, and `recovery --action`
  `open`, `adopt`, `restart-unbound`, `restart-rejected`, `prepare`, `failure`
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
