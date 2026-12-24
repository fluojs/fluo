# Preflight validation selection

## Indirect focused companions

From the trusted workflow checkout pass the complete predicted
repository-relative changed paths (including removed manifests/owners) as
NUL-delimited input to:

```sh
node .agents/skills/execute-lane/scripts/focused-companions.mjs --node-impact
```

This returns `{companions, nodeImpact}`; without the flag the CLI still
returns only the companions array. Use each companion's `file`, `reasons`
(trigger paths and rationale) and `argv` to
add existing checks to `validation` and corresponding `validation_requirements`
with runtime/PATH and install/build prerequisites. Shared manifest paths are
conservative triggers because affected dependency fields may change. For
deleted benchmark tests retain selection rationale and reconcile the runnable
lint target and coverage with the actual diff; do not claim deleted files
passed lint. No result replaces a direct check or canonical CI.

Repeat with the complete actual authored diff before review under
[execution operations](../../execute-lane/references/operations.md#indirect-focused-companions).
If scope or the accepted validation contract changes, return to preflight.


### Owner-specific regressions

For Cron task discovery or changes to DI registration that affect scheduling,
use the existing package tests under `packages/cron/src/`:

- `singleton-discovery.test.ts`: registering the same class with several ordinary
  singleton tokens schedules one method per **actual** property key.
- `discovery-contract.test.ts`: follow the winning registration for a repeated
  token; preserve independent multi contributions and distinct symbol keys even
  when their descriptions are equal. Do not deduplicate by display name.
- `decorator-inheritance.test.ts`: inherited and overridden methods retain their
  metadata rules. This is not a new runtime feature or a gate for unrelated edits.

Run the selected packages-project arrays before wider checks. If a DI edit
outside the Cron directory changes discovery behavior, include the discovery
suites explicitly in preflight. Check both predicted and actual changes.
The selector also maps Config reload, Worker reuse, Mongoose transactions,
Discord cancellation, ICU interpolation and Redis provider scope to the
existing focused tests. Audit the selected test bodies, not only path counts.

## Risk-specific boundary combinations

Use the acceptance and validation string arrays; no new field, generator or
gate is required. Distinguish intentional corrections from behavior that
must remain unchanged under `CONTRIBUTING.md` and
`docs/contracts/behavioral-contract-policy.md`. These cases illustrate
selection, not a universal matrix or automatic rerun requirement:

- **#4186 — transaction drain:** inspect `runOwnerCallback`,
  `requestTransaction`, `currentSession` and both manual and delegated paths
  in `packages/mongoose/src/connection.ts`, and the drain fixtures in
  `packages/mongoose/src/module.test.ts`. Close new admission but retain the
  already admitted child's session until settlement, even on owner failure.
  Distinguish independent asynchronous parent failure with shutdown, drain
  without shutdown, and synchronous parent failure after child admission.
  Assert original parent failure identity, child session use, rejected new
  boundaries without new native acquisition, then native abort and session
  end (then dispose with shutdown), after child work settles.
- **#4250 — ICU interpolation compatibility:** inspect
  `packages/i18n/src/icu-pattern.ts`, `packages/i18n/src/icu.ts` and
  `packages/i18n/src/icu.test.ts`. Preserve ordinary core interpolation without
  consuming ICU branch braces as a placeholder or treating all overlapping
  placeholders as ICU arguments. Select argument-only branches,
  interpolation-dependent apostrophe quoting that hides versus exposes a
  branch, and legacy dotted/hyphenated names alongside valid names. Distinguish
  valid and malformed raw patterns yielding identical interpolated core text.
  Select catalog (including fallback), default and missing-message hook
  origins as relevant, preserving formatting or stable invalid-format errors
  and the supplying versus requested locale.
- **#4240 — Discord response-body cancellation:** inspect `readResponseBody`
  in `packages/discord/src/webhook.ts` and
  `packages/discord/src/webhook-cancellation.test.ts`. Preserve rejection
  identity rather than swallow cancellation as an empty body or enter
  transient retry. Select HTTP 200 and 429/503 bodies, caller abort reasons
  including `null`, and same-/cross-realm `AbortError` without caller signal.
  Assert original reason/error, one fetch and no backoff; also cover
  zero-delay retry cancellation.

Negative control: changing only the learning link in
`docs/getting-started/migrate-diagnostics.md` affects no lifetime or compatibility behavior.
Do not require boundary combinations, product regression execution or
duplicate full checks for it.

## CI Node concurrency selection

Use the same selector before contract acceptance and before review.
`nodeImpact` reports sorted `paths`, `impacted`, `reason`, `cost` and
`argv`. An impacted result calls for the original `pnpm test:node`, not an
expanded list of files. The cost is a local duplicate-run consideration,
never a time budget or permission to reduce required coverage.

For example, send `packages/i18n/src/icu-pattern.ts` with its ICU test and
top-level Changeset, or `packages/discord/src/status.test.ts` alone. Only
explicitly inspected product boundaries with the expected root script,
present inputs and a scoped workspace graph without additional consumers,
tasks or tooling paths qualify for `impacted: false`. Retain `graphDigest`
with the rationale. Direct package checks and companions still apply.
Unrecognized paths, missing inputs, changed scripts, CLI and tooling,
fixtures, shared helpers and watch paths default to full. This conservative
fallback is not a claim that every unknown file is executed.

Paths cannot establish what a new diff does. Inspect the bodies, imports,
fixtures and current graph against the trusted checkout. Append
`--resource-impact` to `--node-impact` for subprocesses, watches, locks,
shared state, external resources, graph drift or unresolved risk even in
an otherwise isolated file. Positive evidence always wins. Repeat with the
complete authored inventory on each head. `verification-order` reports the
path assessment alongside the unchanged accepted `concurrent` list; it
does not carry a prior CLI override. If `nodeImpact.needsPreflight` is true
or inspection reveals missing requirements, return to preflight. A negative
path signal never discharges an accepted requirement, proves a run or
modifies canonical CI.

Inspect `package.json`'s actual `test:node` file set and the tests,
fixtures and shared helpers. Consider long-running work, subprocesses,
watches, locks, external observations and resource contention on that path.
Exclude procedure-only docs only with investigated evidence; extensions alone
do not justify exclusion. Record inspected paths and cost rationale in both
acceptance and validation; include the command on uncertainty.

When applicable require the lead to run the original `pnpm test:node` after
focused checks and before review on every implementation, fix-back and
conflict-resolution head. Preserve its file set and default inter-file
concurrency; split files, `--test-concurrency=1` and individual passes do
not substitute. Declare install/build prerequisites, exact runtime and PATH,
environment and concurrent work observations, and the
[`required_checks`/`evidence` receipt](../../execute-lane/references/operations.md#ci-node-concurrency-before-review).
Account for execution cost without inventing a duration threshold or treating
it as full `pnpm verify:local`.

For example, a shared helper changing watch/subprocess lifetimes is included
even if focused tests pass. In #4141 the four internal workflow documents
changed no Node test, helper, fixture, execution path or resource use. Select
existing preflight/review-preparation regressions on primary Node 24.21.0 and
floor Node 24.11.0 plus three-axis review, not new deterministic tests or the
full concurrent suite. If scope expands into execution code, return to
preflight and include primary Node 24.21.0 `pnpm test:node` and Node 24.11.0
affected tests rather than retaining this exclusion.

### Test audit inventory

Before drafting paired audit reports run
`node .agents/skills/execute-lane/scripts/audit-inventory.mjs <full-commit>`
with JSON stdin `{"paths":["packages/studio/src/example.test.ts"]}` using actual
tracked paths. Count one physical suite once, even if several root projects
select it. The nearest manifest owns the file; inspect its test script and
any delegated runner separately. An empty projects array is not proof that a
Node, browser or package-local test is unused. Before dispatch repeat with
`en` and `ko` arrays of `{path,owner,projects,status:"reviewed"}` from the two
reports. Missing, incomplete or inconsistent rows must be reconciled. This
compares inventories only; it neither audits test bodies nor proves execution.
Keep model authorization, executable and host setup failures separate from
implementation findings. Check availability in the actual worker environment.
