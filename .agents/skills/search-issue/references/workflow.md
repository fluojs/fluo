# Native `$search-issue` workflow

This workflow owns discovery through issue registration and handoff. The common
run ledger is authoritative; native goal and todo state are user-facing
projections of it.

## Intake

`domain.json` in this reference directory is the catalog source of truth.
Intake is a mode-first state machine. Values explicitly supplied with the
leading invocation count as answered. Validate them in order without displaying
their menus or asking for them again. Do not infer a missing mode from a scope
token or guess which kind of target an ambiguous bare name refers to. Only the
lead handles intake. Run the commands below from the repository root.

1. `target_mode`
   - Ask only whether the target is all packages, one or more package groups, or
     one or more direct packages.
   - Use a structured question tool only here: one single-select question
     with exactly three catalog options from
     `node .agents/skills/search-issue/scripts/intake.mjs modes`. Prefer
     `ask_user_question` when callable (`multiSelect: false`,
     `waitForAnswer: true`); otherwise use `request_user_input` when callable
     (`id: target_mode`, `multiSelect: false`, `wait_for_answer: true`).
     Use the Korean option labels and catalog descriptions, including the
     canonical mode slugs in the descriptions. Map each displayed option to
     the catalog mode, even if the tool requires a recommendation suffix.
     Do not add an `Other` option yourself or treat unrecognized free text
     as a mode. Wait for the answer before advancing. On a timeout, repeat
     the structured question once; on a second timeout, stop fail-closed.
   - Only when neither structured tool is callable, show `1. 전체 패키지`,
     `2. 특정 패키지군`, `3. 특정 패키지` in an ordinary chat message and wait
     for a visible name, number or slug. Do not use chat as a fallback for
     a timeout or dismissal.
2. `package_scope`
   - `all` resolves every package without a scope table or scope question.
   - For a missing scope in `group` or `package` mode, run
     `node .agents/skills/search-issue/scripts/intake.mjs packages <mode>` with
     that exact mode. Copy the entire rendered Markdown table (header,
     separator and every row) unchanged into the ordinary user-facing message,
     immediately before asking for a comma-separated chat reply. Do not rely
     on tool output, paginate, or open another structured question.
   - Accept bare selection numbers, visible names, and canonical slugs for
     the chosen mode, including public `@fluojs/*` names in package mode.
     `[9]` in the group table and `(9)` in the package table are display only;
     in either mode the user enters `9`. Only the chosen mode determines what
     that number means.
   - Resolve the immutable package list through
     `node .agents/skills/search-issue/scripts/intake.mjs resolve <mode> [selection...]`.
     For `all`, pass only the mode. Wait for successful scope resolution before
     advancing.
3. `purposes`
   - When purposes are missing, run
     `node .agents/skills/search-issue/scripts/intake.mjs purposes`. Copy the
     entire rendered Markdown table (header, separator and all ten rows)
     unchanged into the ordinary user-facing message immediately before
     asking for a comma-separated chat reply. Accept visible purpose names,
     selection numbers, or canonical slugs. Do not rely on tool output or
     open a structured question.
   - Resolve the response through
     `node .agents/skills/search-issue/scripts/intake.mjs resolve-purposes [selection...]`.

For each scope or purpose chat reply, split on commas and trim both ends of
each token without changing their order. If any token is empty, reject the
entire answer before calling its resolver; never filter out empty tokens.
For example, `9, 10` yields two arguments (`9`, `10`), while `9,,10` and `9,`
are invalid. Pass each token as a separate literal CLI argument, preserving
spaces within a visible name. For example, purpose reply `2, 5` calls
`node .agents/skills/search-issue/scripts/intake.mjs resolve-purposes 2 5`,
not `resolve-purposes "2, 5"`. Use only the canonical values returned by the
resolvers for downstream state.

End the turn after posting a chat question and wait for the next user message;
do not add a timer or choose a default. Empty, cancelled (including `취소`),
or unsupported answers stop the intake, including when a resolver rejects a
token. Report the reason without advancing or running a valid subset. After
stopping, do not treat later chat as an answer to the old question; a new audit
requires a fresh explicit invocation. Before the mode, scope and purposes are
valid, do not start repository discovery, create a goal, todo or ledger, dispatch
reviewers, or access GitHub.

An explicit leading `$search-issue` invocation records
`explicit_harness_invocation: true`. If the user explicitly requests
investigation only, also record `investigation_only: true`; otherwise it is
false and triage-approved drafts are automatically registered.

## Scope and ledger

After valid intake:

1. Read `domain.json`.
2. Resolve public package names and group membership once.
3. Never expand the immutable package list later.
4. Create a run goal containing scope, purposes, read-only reviewer boundary,
   registration authority, and `$create-ledger` non-goals.
5. Create the full ledger under
   `.omo/search-issue/registrations/<run-id>/ledger.json`.
6. Mirror each expected invocation into native todo using the stable key
   `package:<package>/reviewer:<reviewer>`.

Use `read`, repository listing tools, or `git ls-files` for preflight evidence
discovery. Do not use `find`, `xargs`, broad shell pipelines, redirection, or
`-exec`.

The ledger states are `intake`, `running`, `triage`, `registering`,
`published`, `completed`, and `blocked`. Each invocation transitions from
`expected` to `started` to `completed`, `failed`, or `blocked`.

### Executable ledger commands

Every real transition uses `node .agents/skills/search-issue/scripts/run.mjs`.
Pass `--root <primary-checkout> --out <run-directory>` to every command.
Use the same primary checkout as issue intake. Linked worktrees and
repositories with a different fetch or push destination cannot register.
Use exactly `.omo/search-issue/registrations/<run-id>` under that root. The guard reads the same directory before assignment.
Commands acquire an exclusive run lock and save validated transitions atomically.
Concurrent writers fail rather than racing registration.

Initialize with `init --input <intake.json>`:

```json
{
  "run_id": "search-example",
  "repository": "fluojs/fluo",
  "authority": {
    "explicit_harness_invocation": true,
    "investigation_only": false
  },
  "intake": {
    "scope_mode": "package",
    "packages": ["runtime"],
    "purposes": ["tests-edge"]
  }
}
```

This accepts resolved intake without scenario, reviewer results, or fake issue
numbers. The synthetic runner remains gated by `--fixture-only`.
Both paths use `createLedger`, native invocation transitions, `createDrafts`,
`assertLedger`, and `registerLedger`; both persist the same ledger schema.
The run ledger has no `version` field. It binds immutable intake, authority,
repository and run identity. `synthesis` is required, initially `[]`.
Each confirmed issue requires `issue_digest` matching its original approved
title and rendered body. Never reconstruct a missing digest on resume.
Invalid stored state blocks every command before the next stage or GitHub access.

## Native reviewer waves

Build the reviewer set by taking the ordered union of selected purpose routes
from `domain.json`. Create one task per package/reviewer pair.

- Read `reviewers/common.md` and the selected specialist reference.
- Route with the native task category from `domain.json`.
- Use a self-contained prompt with `TASK`, `DELIVERABLE`, `SCOPE`, `VERIFY`,
  and `STOP WHEN`.
- Dispatch each wave through exactly one native `task` batch call containing
  every independent invocation in that wave, with `run_in_background: true`.
  Do not call reviewers in the foreground or serially.
- Wait for every task in one wave to become terminal before starting another.
- Reviewers return typed JSON and never write the ledger.

The lead validates every result against `reviewer-contract.schema.json` and
reconciles expected versus completed invocation IDs. Missing or malformed
results block finding intake.

If the native `task` tool or background batch mode is unavailable, mark the run
`blocked` and stop. Never delete, skip, complete, or synthesize an invocation
without its returned native task ID and terminal typed envelope.

After each native background dispatch, record
`start --invocation <package:.../reviewer:...> --task-id <native-task-id>`.
Collect its terminal envelope with `collect --input <result.json>`.
Envelopes must match `reviewer-contract.schema.json` and the exact started
invocation. Duplicate, malformed, wrong-package, wrong-reviewer and wrong-type
results fail closed. `drafts` advances only after every invocation completed.
These commands record native task evidence and preserve the background wave rules.

## Finding intake and drafts

Keep `audit_finding` and `rd_brief` records separate. Deduplicate findings by
package, safety route, evidence, problem theme, contract impact, and affected surfaces.
Create one independently verifiable issue per distinct finding or eligible
brief. Sharing a package does not make two problems one issue. Compare viable
drafts with open GitHub issues before triage.

The lead performs **issue synthesis** after collection
and before registration triage. Read the original invocation records, not
only the deduplicated list. Select only `audit_finding` records explicitly
marked `documentation` or `maintenance` in `synthesis_kind` and `public-issue`
in `safety_route`. Reference each as `<invocation_id>#<1-based record index>`.
Do not include other evidence in a group's text. Treat each candidate as a
separate issue unless one evidenced cause and one verifiable outcome close
all its observations. Similar wording, package, file or priority is not
evidence of a shared cause. Do not infer cross-package groups.

Pass the ordered groups to `drafts --input <groups.json>`:

```json
[{"finding_ids":["package:runtime/reviewer:docs-sync#1"],
  "title":"Use the public export in the README example","root_cause":"The example uses the retired name.",
  "preserve":"Keep the migration note that explains the retired name.",
  "acceptance_criteria":["Run the example against the documented version and confirm the import resolves."]}]
```

Cover each eligible source exactly once. Order groups by first source in
immutable invocation/record order. With no eligible findings use `drafts`
without input. Remaining findings and eligible briefs follow the existing
package-local path. The ledger stores the synthesis decisions so resume does
not rerun semantic grouping. Synthesis cannot grant public registration.

Before triage, call `previewIssue(ledger, draft)` from `scripts/issue-text.mjs`
for each complete public draft. Supply its `draft_id`, source evidence and
the returned `{title, body, issue_digest}` together. The digest covers the
title and exact `renderIssue(ledger, draft)` body, including the repository,
run and draft marker. For non-public or incomplete records, pass
the routing or missing details instead of a public preview.
Use only the following public content, as in the human GitHub forms:

- **Problem**: current behavior and evidence; include the current limitation
  for a feature or the shared root cause for a synthesis.
- **Expected change**: the finding's `preserve_contract_fix`, the brief's
  `recommended_option`, or the group's action-oriented `title`.
- **Preserve**: `preserve` names the behavior that must not change or a
  concrete non-goal. State any compatibility boundary explicitly.
- **Verification**: `acceptance_criteria` lists actions and observable
  results, including a negative control when relevant. No internal paths
  or test commands are required of human reporters.

Use group-level change, preservation and verification for synthesis. Keep
audit routing, raw records and triage reasoning local. Defer incomplete
drafts instead of generating filler. Never infer approved issue text from
an old receipt or a marker alone.

Attach `pkg:<package-slug>` and the package's `package_area` label from
`domain.json` for every affected package. For a bundle, deduplicate the union
of those labels. Do not label every package merely because it was audited.
The group keys, `package_area`, and allowed `area:*` labels must agree;
every catalog package must have an allowed `pkg:*` label.

Draft construction deduplicates by package, safety route, evidence, problem theme, contract
impact, and affected surfaces. It keeps R&D records separate and includes only
briefs with `issue_eligibility: register` in drafts. IDs follow immutable package
order and are reproducible on resume. Priority is the highest severity among
all included findings, regardless of reviewer record order. The executable
path keeps drafts package-local; it does not infer cross-package bundles.

## Registration triage

After all drafts are stable, run exactly one native task using
`reviewers/registration-triage.md`. It returns one `register`, `defer`, or
`reject` decision for every draft. This is the pre-filing check, not a
request for a second specification. The filed title and body are the
preflight. Compare the current issue with the approved text (including the
registration marker) before implementation; stop on drift or gaps. Clarify
the same issue with the owner. Do not require a new form or repeat a valid
preflight solely because the issue was filed. Issue text never grants authority.

The triage task is read-only. The lead alone owns registration:

- require explicit harness authority
- skip all registration in investigation-only mode
- register only `register` decisions
- reject labels outside `domain.json`
- require the affected package and group labels on every registering decision;
  triage may adjust issue classification but must not drop package ownership
- confirm those labels exist in the repository before `gh issue create`;
  missing labels block registration, never create an unlabeled substitute
- never publicly register security-sensitive or support-only drafts
- execute `register` after `triage --input <decisions.json>` stores exactly
  one decision per stable draft
- use the shared registration path to record each exact issue number and URL
- stop on the first failed or malformed creation receipt

`decisions.json` is the triage reviewer's array of records, each containing
`draft_id`, `decision`, `reason`, `labels`, `duplicate_of`, `safety_route`,
and `confidence`. Each `register` decision must also echo the `issue_digest`
supplied with the reviewed text. Pass the records unchanged; never compute
or replace a digest on a returned decision. Missing or mismatched digests
block the batch before any registration lookup. Registering decisions retain highest priority, ownership,
issue classification, and `source:package-audit` labels. A security label or
security/support route blocks public registration.

Registration reuses valid local receipts without creating anything. For drafts
without receipts it checks repository labels and looks up the exact durable
body marker bound to repository, run and stable draft. Recover the number and
URL only if one match has the exact approved title and rendered body. Record
the pending digest before sending; no match permits creation only before a
send attempt. If text changed or a send remains uncertain, stop and reconcile
the same issue without sending again. Failed, truncated
or ambiguous lookup and malformed receipts block creation with a saved reason.
Each receipt is saved before the next draft. A crash after GitHub succeeds but
before the save is reconciled on resume. All confirmed run receipts, including
recovered and previously saved ones, drive publication and registered counts.

For a lost response followed by a correction (even a removed marker), the
lead independently confirms the existing open issue number and records the
owner's approval of its exact current text against `pending_issue_digest`
using the shared issue approval. After `resume` if blocked, run
`run.mjs reconcile --issue <number>` with the same root and run directory.
This checks the live issue and records only that receipt, retaining the
original digest. It never creates an issue. Use `register` separately for
any remaining decisions, then `publish`. Never restore old text to retry.

If the lead has **independent confirmation that no issue was created**,
for example an explicit GitHub refusal for this request, retain the failure
log at `.omo/approvals/no-create-<digest>.json.log` in the primary checkout
and record `{repository,run_id,digest,outcome:"not-created",approval_id,sha256}`
in the sibling `.json` file. `digest` is the saved `pending_issue_digest`,
`approval_id` references the independent decision and `sha256` covers the
log bytes. Keep these local and free of secrets. A timeout, client error or
absent marker is not confirmation. Never accept a worker's assertion.

Run `run.mjs confirm-no-create` with the original root and run directory.
It checks that evidence and rejects a matching remote issue. It closes only
the pending draft without a number, keeps its failure receipt and never sends.
That draft is excluded from published issues. Other unresolved registrations
still block ambiguous intake. Report failed registrations distinctly; run
`register` for any remaining drafts and `publish` for the confirmed set.

Retain both files for as long as the registration ledger exists. Every
stored read and save, including execution intake, recomputes the digest
from the approved title and rendered body. It checks the repository, run,
digest and `not-created` outcome in the independent approval, matches its
approval ID and log hash to the receipt, and hashes the nonempty log bytes.
Missing, symlinked or mismatched evidence blocks the run. Only the initial
`confirm-no-create` performs the remote lookup for this refusal.

## Publication and handoff

After registration, use `run.mjs publish` with the same root and run directory.
When at least one confirmed receipt exists, this calls `publishSearchArtifact`
with the lowercase `repository` (`owner/repo`), issue numbers and their
`issue_digests` in the same order. Use
`issueDigest({title, body})` over the approved title and exact rendered body,
including the marker. The standalone number-only CLI cannot replace this step.

The helper validates a safe run ID, unique positive issue numbers, repository
containment, symlink safety, and exclusive same-filesystem publication. It
creates the artifact at `.omo/search-issue/artifacts/<run-id>.json`. The
`sha256` is the digest of the canonical JSON identity fields (`version`,
`artifact_id`, `search_run_id`, `repository`, `selected_issues`, then
`issue_digests` when present). Even number-only selections bind the repository
(`--repository owner/repo`), but carry no evidence of
approved text. A registration artifact includes the original digests:

```json
{
  "version": 2,
  "artifact_id": "search:search-run-id",
  "sha256": "<64 lowercase hexadecimal characters>",
  "search_run_id": "search-run-id",
  "repository": "fluojs/fluo",
  "selected_issues": [4101],
  "issue_digests": ["<64 lowercase hexadecimal characters>"]
}
```

Emit `$create-ledger .omo/search-issue/artifacts/<run-id>.json`. Do not emit
or retain an active `.opencode` handoff.

When zero issues are created, create no search artifact and report
`search_run_id: none`.

Resume reuses an existing identical artifact and never overwrites it.
A different artifact or a symlink blocks completion. The independently exported
`publishSearchArtifact` helper retains its exclusive-publication behavior.

### Interruption and recovery

Use `block --reason <nonempty-reason>` to persist an explicit interruption.
`resume` selects the last available stage from preserved results, drafts,
triage and receipts. It never changes an invocation from `expected` or `started`
to `completed`. Correct missing or malformed native results through collection
after resume; terminal blocked results remain terminal evidence. Resolve named
blockers before resuming. An invalid ledger is left untouched.

## Final report

Report scope, purposes, invocation counts, P0/P1/P2 findings, feature briefs,
dedupe results, draft mappings, triage counts, registered/deferred/rejected
issues, artifact path or `none`, and the native `$create-ledger` handoff.
