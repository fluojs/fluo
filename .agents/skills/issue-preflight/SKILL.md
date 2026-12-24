---
name: issue-preflight
description: Fix one lane issue's implementation contract and selective review policy before implementation; reassess when issue, base, or approved scope changes.
---

# Issue preflight

This mandatory `execute-lane` stage fixes what can change and how it will be
verified. It neither implements nor chooses the next lane action, and it never
creates a PR. The child investigates and proposes; the lead authenticates and
records the accepted contract.

## Bind the investigation

Use the prepared `dispatch` with `subagent_type: "fluo-issue-preflight"` and
`run_in_background: true`. The registered read-only child starts with
[its role reference](references/preflight.md) in the supplied checkout.
Missing registration, unavailable routing or missing required evidence blocks
as `input-preparation`, `fix_back_eligible: false`; do not substitute a
category worker or route the block to implementation.

Supply lane/issue identity, fresh issue content, pinned base, any existing
implementation identity and relevant source contracts. Read `CONTRIBUTING.md`,
`docs/contracts/behavioral-contract-policy.md`, affected README pairs,
implementation seams and regression tests; inspect existing local changes
before defining a resumed issue's scope.

Before dispatch the lead prepares the source sidecar with
`workflow-preparation.mjs preflight <input.json>`, attaches its authenticated
`footprint` to the actual child input, and retains it for finalization and
review preparation. The child uses it to select scope, companions and checks,
and reports missing investigation before proposing a contract. See
[source-footprint and caller searches](references/source-footprint.md) for the
exact wrapper, category evidence and Git authentication rules.

## Fix the contract

State approved scope, non-goals, governing sources, observable acceptance
criteria, validation and predicted changed files. Resolve conflicting source
claims; a missing product decision does not authorize narrowing behavior.
Use repo-relative file paths or directory prefixes ending in `/`, never
globs. Predict concrete files within scope. Include source references and
behavioral non-goals in the criteria; both `acceptance` and `validation` are
nonempty string arrays.

Classify the role of the change, not its extension:

| Change role | Required review axes |
| --- | --- |
| Explanatory documentation only | contract |
| Tests and fixtures only | code, verification |
| Runtime/API, mixed or unknown | contract, code, verification |
| Workflow instructions, skills, enforcement or governance | contract, code, verification |

`SKILL.md`, agent instructions, machine-consumed Markdown and executable
examples are not automatically explanatory prose. Keep all axes on ambiguity.
Additional axes are allowed; omit an axis only for empty review scope, with a
concrete rationale for each omission.

### Indirect focused companions

Before accepting preflight the lead runs `focused-companions.mjs --node-impact`
from the trusted workflow checkout with the full NUL-delimited predicted
paths, including removed manifests/owners. Supply an initial report to the
child when predictions are available and rerun on its final predictions.
Add the resulting `companions` checks to both
`validation` and `validation_requirements`, with runtime/PATH and prerequisites.
Keep the selector's trigger paths and rationale. Repeat with the complete
actual authored diff before review. If scope or validation needs to change,
return to preflight; never silently drop a check or replace direct checks or CI.
See [validation selection](references/validation-selection.md) for the command
and deleted-target handling.

### Behavioral boundaries and concurrency

For affected lifetime, cleanup, cancellation, error identity or
existing-input compatibility guarantees, connect previous and intended
behavior to the relevant boundary combinations and regression fixtures. Select
checks for them, not just for a passing normal path. Do not invent a matrix
for prose without such an effect.

Record in both acceptance and validation whether the CI `pnpm test:node`
path or concurrent resource use is affected, with inspected paths and a cost
rationale. Use `nodeImpact.paths`, `impacted`, `reason` and `cost` as a
starting point. Include it on uncertainty or resource impact even for an
otherwise isolated path (`--node-impact --resource-impact`). Before review
compare `verification-order` on actual authored paths with the contract;
`nodeImpact.needsPreflight` requires reconciliation before proceeding.
An exclusion never cancels an accepted command or changes CI.
When applicable, the lead runs the
original concurrent suite after focused checks and before review on every new
implementation, fix-back and conflict-resolution head. See
[selection examples and receipt rules](references/validation-selection.md).

## Declare executable requirements

Each unchanged validation string needs exactly one `validation_requirements`
entry in a new contract. For a local entry use `{validation,kind:"local",
command,prerequisites:{tools:[{name,path_dirs}],artifacts:[{path,kind}]}}`.
Provide a directly runnable command with any needed PATH prefix, absolute tool
directories, and safe worktree-relative dependency directories and concrete
build artifacts (`file` or `directory`). State any required prior install/build
commands; empty prerequisite lists mean none. Use
`{validation,kind:"ci-only",check,reason}` for a remote-only check. It cannot
claim local success. Legacy contracts may lack the field without digest changes.

The lead uses **accepted** `validation_requirements` to select environment
setup after the assigned worktree exists and before implementation dispatch.
The [lead environment step](../issue-implement/SKILL.md#lead-prepares-the-assignment)
is separate from this contract and is not evidence that a check passed. See
[PATH and prerequisite semantics](references/validation-prerequisites.md)
before specifying a local command.

## Accept, bind and recheck

The child returns digest-free version 1 `contract_input` with issue and base
bindings, scope and non-goals, acceptance, validation and requirements,
predicted paths, active axes, omitted-axis reasons and separate source rationale.
Never include `sha256`, `dispatch` or `agent` in the input.

The lead authenticates the footprint and finalizes via
`workflow-preparation.mjs finalize-preflight <input.json>`, records the accepted
artifact, and reruns `plan`. Preserve `agent: "fluo-issue-preflight"` in the
separate successful `record` wrapper, outside the artifact and its digest.
The exact keys and commands are in
[contract acceptance](references/contract-acceptance.md). The artifact digest
binds implementation; `obs.preflightPolicy.sha256` binds review.

Ordinary implementation commits and advancement of `origin/<base_branch>`
alone do not invalidate preflight. The pinned base must still exist and be an
ancestor of both the base branch and issue head, if any. Changed issue intent,
invalid or changed approved base, or scope drift require fresh preflight.
Identical digests retain bound facts and timestamps; new digests invalidate
earlier evidence.

Before review the lead reconciles the current merge-base-to-head authored diff
with scope, checks and review policy. Upstream conflict-resolution changes
are not authored paths, and the merge base does not replace the pinned
verification base. Add newly implicated axes; a child cannot shrink policy.
Prose-only evidence retention does not alter classification or the policy
floor; see [its narrower proof](references/contract-acceptance.md).

The child stops at the proposed contract and rationale. Only the lead accepts
it and resumes the lane.
