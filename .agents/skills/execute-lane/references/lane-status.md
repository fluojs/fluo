# Read-only lane status inventory

Use this diagnostic when deciding what to inspect after a pause, especially
when the same issue has an original assignment and a separate independent
fix-back clone. It does not make or authorize an execution decision. Follow
[operations.md](operations.md#decision-loop-and-recovery) for actual recovery.

From a trusted checkout containing the status scripts:

```sh
# Local checkout and its nested worktrees only. No Rex or GitHub calls.
node .agents/skills/execute-lane/scripts/lane-status.mjs scan --root .

# Explicitly opt in to read-only GitHub PR and CI observation.
node .agents/skills/execute-lane/scripts/lane-status.mjs scan --root . --github

# Explicitly opt in to one or more configured Rex hosts and their Linux roots.
node .agents/skills/execute-lane/scripts/lane-status.mjs scan --root . \
  --wsl wsl-dev '/home/dev/Fluo Checkout'

# A checkout predating this CLI, or a machine with no open Rex session:
node .agents/skills/execute-lane/scripts/lane-status.mjs scan --root . \
  --wsl-probe wsl-dev '/home/dev/Fluo Checkout'

# Capture on each machine separately; redirection is a caller decision.
node .agents/skills/execute-lane/scripts/lane-status.mjs snapshot --root . > mac-status.json
# On WSL, use the same source ID as a live scan via this Rex host label:
node .agents/skills/execute-lane/scripts/lane-status.mjs snapshot --root /home/dev/fluo \
  --host-id rex:wsl-dev > wsl-status.json

# Consume files already available locally; this performs no Git or Rex calls.
node .agents/skills/execute-lane/scripts/lane-status.mjs aggregate \
  --snapshot mac-status.json --snapshot wsl-status.json --max-age-seconds 3600
```

`--wsl` requires the same status CLI in the WSL checkout and an open session.
`--wsl-probe` instead runs the trusted local read-only scanner as a Node
command in a temporary Rex session with the remote root as a separate
argument. It installs no files and closes only its own block.
The selected Rex server must already be available, with Node on its command
PATH and Git available to the collector. The CLI uses `rex -S HOST` without
autostart and creates one non-focused temporary block per explicit root. It
reads the block by its returned ID, validates the complete framed snapshot
and its source, then closes only that block. A failed close is reported; a
transport failure before a block ID is returned can leave a Rex block the
caller must locate. Nothing is installed, copied into the checkout, or sent
to an inferred remote. The `--wsl` designation assumes the caller selected
the correct host; the snapshot verifies Linux, not WSL distro identity.

`--github` is valid only for `scan`. It uses the invoking machine's `gh`
credentials, even when inspecting a freshly captured Rex snapshot. It
looks only in the checkout's explicit `github.com` origin (which must also
agree with any recorded addition repository). It matches the same-repo
head branch, base branch and full commit ID, then verifies the selected PR
by number. The branch head takes precedence; after observed branch
removal a retained review head may identify the historical comparison.
The historical head is a lookup key, not a fresh review or passing gate.
An unknown head, ambiguous match or unavailable remote response never
proves completion. No matching PR is not a failed command or a pass.
The canonical `.github/workflows/ci.yml` run is selected at the exact
head, even if another head has a newer run. A passing display requires
both canonical run success and a nonempty passing PR check rollup. For the
narrow case of authenticated jobs from a cancelled predecessor, see
[CI observations](operations-decision-recovery.md).

## Reading the JSON report

- `source` identifies the platform, `hostId` (hostname by default), and
  requested root. Use `--host-id` when two machines share a hostname; keep
  IDs stable across captures. Aggregation keeps the newest snapshot per
  source and root. A `cloneId` encodes platform, host ID, and absolute Git
  common directory. It is shared by linked worktrees, not independent
  clones, even if their lane IDs, branch names, or issue numbers match.
- `checkouts` includes the explicit root, registered worktrees under each
  checkout's `.worktrees`, and nested independent Git roots found there.
  `isolated` reports the local handoff marker's presence, not its validity.
  Lane rows come from v4 files below `.omo/lanes` and `.omo/lanes-v4` in
  these checkouts; historical v2 planning inputs are not execution status.
  Use another explicit root to inspect worktrees elsewhere.
- `freshness` distinguishes a sampled local observation, stale input older
  than the age limit (one hour by default), and a future-dated input whose
  age is unknown. `facts[].freshness: matching-head` only compares commit
  IDs; it does not revalidate the contract, policy, or receipt. Even a
  fresh sample can report local observation failures or stale head facts.
- `state: parked` reports persisted blocker metadata, while `pending`
  identifies a stored unfinished recovery stage or an issue with no
  recorded preflight and no observed issue branch/worktree. Neither
  implies the worker is currently running or stopped. A stale snapshot
  preserves its blocker, pending stage, and preservation fields but asks
  for a fresh capture rather than presenting them as current.
- `lifecycle` complements the legacy `state`. `blocked` and `paused`
  describe persisted controls, not worker liveness. `interrupted` reports
  a bound, retained incomplete implementation admission; it does not
  imply that every descendant stopped. `pending` is work without recorded
  preflight; `unknown` means there is not enough evidence for a stronger
  classification. `completed` requires an exact merged PR and an
  observation of no remaining local cleanup targets in this source.
  `residual-cleanup` requires an exact merged PR and an observed local
  branch, issue worktree path, or matching detached review worktree.
  The separate `cleanup` field retains this local-only evidence even
  when an issue is paused or blocked. It is not authority to delete
  anything and does not prove the remote branch or another host is clean.
- `github` is `null` without live opt-in. When requested it reports
  `exact-pr`, `no-exact-pr`, `not-observed`, or `unavailable` separately
  from `github.ci`. An exact merged PR is a merge observation even if
  current CI history cannot be collected. Externally closed issues
  without exact PR evidence are not classified as completed here.
- `preservation` is independent of state. A dirty checkout, branch head
  beyond its local origin/base merge-base or bound recovery start, or
  retained candidate from a matching recovery return is a reason to
  preserve work. It does not authenticate the candidate or authorize
  resumption. Unavailable Git state or a missing comparison base is not
  evidence of clean status, an absent candidate, or completion.
- `sharedFailures` groups repeated structured causes (observation error
  codes, typed blocker reasons, or stored recovery reasons) and identical
  recorded retry failures by phase and SHA-256 rather than the raw payload.
  These are triage hints, not a declaration that one fix applies to every
  member. `nextDiagnostic` is an inspection suggestion, not a dispatch.

Output is JSON on stdout. `scan` and `aggregate` return 1 for partial reports
with unavailable observations or inputs; invalid invocation or ambiguous
same-time snapshots return 2. `snapshot` retains observation failures in the
JSON so a partial capture remains available for offline aggregation.

The inventory makes no Git or GitHub writes, refreshes no Git refs or index,
and never calls the lane planner, task APIs, or verification runners. Unless
explicitly requested, it does not call `gh` or Rex. It does
not inspect ignored files, submodule dirtiness, or live processes. It avoids
running configured Git clean filters; in such a checkout dirty state is
unknown. Observations are point-in-time samples, not a consistent lock across
hosts or concurrent writers. Report data contains local paths, branches,
commit IDs, and issue numbers; treat snapshots accordingly when sharing.
For a local verification run whose ID was lost, use the read-only
[exact run selector](verification-run.md#rediscover-a-run-without-its-id)
on the host and account that ran it.
