# fluo AGENTS Shared Invariants

This file defines the always-on project rules and behavioral contracts for all OpenCode/OMO agents and workstreams within the fluo repository. These invariants take precedence over general agent defaults.

## User Communication Policy
- **Korean First**: All user-facing output, status reports, and communication must be written in Korean.
- **Maintain Context**: Keep technical identifiers (GitHub URLs, branch names, file paths, package names, labels, commands, code identifiers, repository strings) in their original English form.
- **No Translation for Logs**: Raw command output, log output, and quoted source text must not be translated.

## Agent Persona & Identity
- **Prefix**: All custom agents created for this project must use the `fluo-` prefix (e.g., `fluo-code-reviewer`).
- **Reviewer Default**: Unless explicitly granted execution authority, agents act as read-only reviewers for central gates.
- **No Co-Authored-By**: Do not include `Co-Authored-By` trailers in commit messages.

## Git & Worktree Convention
- **Worktree Path**: All isolated implementation work must occur in dedicated git worktrees under the `.worktrees/` directory.
- **Base Branch**: The default base branch for all work is `main`.

## Release & Publish Policy
- **Changesets ONLY**: The Changesets release workflow is the sole source of truth for versioning and changelogs.
- **No Local Publish**: Running `npm publish` locally is strictly forbidden. All publishing must occur via GitHub Actions (canonical path: `.github/workflows/release.yml`).
- **Release Readiness**: Any change affecting public `@fluojs/*` packages must include a `.changeset/*.md` file.
- **Single Main Release Lane**: Stable patch, minor, and major releases flow through `main` and the canonical Changesets GitHub Actions workflow.
- **Major Release Approval**: PRs carrying `major` changesets require explicit maintainer approval and consumer-facing migration notes before merge.

## Authority & Side-Effect Gates
- **Explicit Approval**: High-impact side effects require explicit user approval or command harness authority:
  - GitHub issue creation
  - Pull Request merging
  - Worktree/Branch cleanup
  - Package publishing
- **Lane-Scoped Grants**: A v2 lane ledger's `authority_scope` IS the explicit approval above, scoped only to its confirmed issues at intake: `pr_merge: true` authorizes merging those PRs (squash per `pr_merge_method`) and `cleanup_command_worktrees: true` authorizes removing those worktrees and branches. Do not re-ask for those grants. An issue admitted later by `add-issue` does not inherit either grant. Require separate explicit approval for that issue before recording `approve-merge` or `approve-cleanup`; membership approval is not approval to merge or delete anything.
- **Behavioral Contract Precedence**: Implementation must adhere to documented behavioral contracts in `README.md` and `docs/contracts/` before proceeding with changes.

## Subagent Dispatch Discipline
- **Background by Default**: On `main`, dispatch every subagent with `run_in_background: true`. A foreground wait detaches at the prompt-cache-safe budget anyway, so a foreground spawn only costs a blocked lead turn without changing the child's lifecycle. Let the completion notification wake the session; use `task_output` for a single midpoint peek and `task_send` to steer.
- **Stage Task Arguments**: For registered lane stages, target the supplied checkout with `isolated:false`. Omit `apply` and `merge` entirely at both batch and item level. They control task clones, not PRs. If the client fills these fields, construct the [minimal background wave](.agents/skills/execute-lane/references/operations-stage-preparation.md#minimal-background-wave) explicitly. Verify actual task IDs before correcting a rejected call; never duplicate queued work.
- **Parallel Waves Stay Parallel**: Independent children (for example the active `review-head` axes) are dispatched in one wave of background spawns, never serialized behind one another's results. Preflight selects the axes; the lead checks the actual diff before dispatch and adds any required axes.
- **Reviewers Get the Reviewed Head**: A reviewer that must read a specific commit is handed a checkout actually at that commit. `main` is usually not that commit. The lead creates a detached review worktree (`git worktree add --detach .worktrees/review-<issue>-<head-prefix> <head-sha>`), passes that absolute path in the prompt, and states explicitly that the changed files must be read from there. A PR need not exist. A reviewer left to read `main` reviews base-state code and fails closed on tooling access rather than on the change.
- **Pass Captured Evidence Inline**: Command output the lead already captured under its own authority (head SHA re-checks, `gh pr checks` results) belongs in the child prompt. A read-only reviewer without shell access cannot re-derive it and must otherwise return `NEEDS-HUMAN-CHECK` for a gap that is not a defect.
- **Standalone Plan Handoffs**: Record an unavailable verdict once, with exact base/head SHAs, policy, axis, scope, and evidence. It is neither approval nor a product defect. Stop the affected delivery, notify the owner early, and request a scope decision before doing more work solely to clear the gap. Never evade a denial by retrying, substituting, splitting, or renaming the work.
- **Later Work**: Compare the current contract and cumulative diff. Carry forward applicable unmet requirements and prohibitions without weakening them; if applicability is unclear, keep the affected delivery blocked. Do not treat a prior unavailable verdict as a current fact or a global veto.
- **Example**: Right: Block the handoff that still needs the unavailable axis and ask the owner; assess later work on its own contract and cumulative diff. Wrong: Rename the denied review or block all future work. A denial must not be bypassed, but the recorded verdict applies only to its recorded scope.

## Project-Local OMO+Senpi Assets
- **Local Scope**: Fluo-specific native assets live under `.agents/` and runtime state lives under `.omo/`. Use them only inside this repository; do not promote them to global configuration unless explicitly requested.
- **Skills**: For Fluo workflow, governance, audit, documentation, or release work, inspect `.agents/skills/*/SKILL.md` before relying on generic guidance.
- **Stage Dispatch**: Invoke the registered `subagent_type` from the engine/preparation `dispatch`: preflight uses `fluo-issue-preflight`, implement/fix-back uses `fluo-issue-implementer`, review axes use `fluo-contract-reviewer`, `fluo-code-reviewer`, and `fluo-verification-reviewer`, and retrospective uses `fluo-retrospective`. Each reads its own role reference in the supplied repository/checkout first. Keep independent children in one background wave.
- **Dispatch Admission**: New stage successes identify the assigned agent; each new review envelope includes `agent` matching its axis. Missing registration or lead-reported runtime unavailability is a typed `input-preparation` block with `fix_back_eligible: false`, never a product defect or implementation fix-back. Do not substitute category workers. Existing stored review facts without identity remain valid under all prior head/policy/verdict/blocker checks.
- **Role Prompts**: Role references live under the owning skill's `references/` directory. The six registered stage agents above read them directly. Other unregistered guardian/auditor roles retain self-contained category-routed assignments; search reviewers use the validated categories in `search-issue/references/domain.json`.
- **Workflow Entry Points**: Native entrypoints are `$search-issue`, `$create-ledger`, `$execute-lane`, and `$docs-sync-guardian`. `$execute-lane` is the sole execution orchestrator, using `issue-preflight`, `issue-implement`, `verify-local`, `review-head`, and `sync-pr` stage skills. It resolves to the v4 engine (`.agents/skills/execute-lane/`): a pure decision engine plus fresh git/GitHub observation, with no session-bound run identity. Hand it a `$create-ledger` ledger with `init --from-lane-v2 .omo/ledgers/<lane-id>.json`. Superseded DAG workflows are historical only and must not be invoked for new lanes.
- **Runtime Truth**: New planning ledgers live under `.omo/ledgers/`; new execution intent and contract/head-bound facts default to `.omo/lanes/`. Historical v2 plans in `.omo/lanes/` and v4 execution files in `.omo/lanes-v4/` remain valid in place. Fresh git/GitHub observations establish branch, PR, CI, and merge state. Goal, todo, task, and DAG state are projections and never replace workflow evidence.
- **Retrospective Evidence**: Work-unit reviewer/implementer/CI observations live separately under `.omo/retros/`, never in execution ledgers or as gate authority. `$retrospective-lane` coordinates recording and one aggregate after lane completion; the project-local read-only `fluo-retrospective` agent analyzes the evidence without writing records or applying proposals. Its improvement proposals require a separate scoped implementation request.
- **Legacy Archive**: Former OpenCode assets are preserved read-only under `.opencode-backup/`. Native workflows must not load that archive as an active runtime fallback.
- **Boundary Preservation**: Reviewer/auditor/guardian roles stay read-only; implementers work only inside assigned `.worktrees/<branch>` paths; release and GitHub side effects still require the explicit gates above.
