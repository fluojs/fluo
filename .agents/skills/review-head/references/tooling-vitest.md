# Tooling Vitest fix-back proofs

## Unchanged existing tooling Vitest assertions

When a fix-back corrects inputs and the selected committed
`tooling/**/*.test.ts` files already exist unchanged on both heads, the lead
may compare them without a test projection:

```text
node .agents/skills/execute-lane/scripts/workflow-preparation.mjs fix-back-existing-vitest <input.json>
```

The exact input is `{version:1,stage:"fix-back-existing-vitest",root,checkout,
previous_checkout,artifact_root,accepted_contract_path,issue,contract,
implementation,vitest_version,selections}`. Supply the accepted contract and review
`implementation` unchanged. Use absolute paths, including two separate clean
checkouts in the same repository at the actual prior and corrected commits.
Do not bring ignored build output, `.env.local`, or other local inputs into
either checkout; only the shared root `node_modules` is allowed.
`artifact_root` is a new directory inside the review artifact root, outside
both execution checkouts. `selections` holds one to four distinct
`{file,line,test}` objects, one per independent named test. Use the reporter's
full name (`suite > test`) and the CI assertion's first file/line, not a regex.
No command, argv, runner/config override, preload, test delta or fixture
projection is an input.

Set `vitest_version` to the exact version observed for the original blocker.
The trusted preparer's root `package.json` supplies the exact lower bound of
its Vitest caret range and any exact override for that bound. A matching
declaration alone is insufficient: the installed version must match the
request and the runner body must match its independently audited hash. Use a
dedicated lead-approved installation at the preparer's `node_modules` with
that version and the audited `@vitest/runner` body artifact. Both
execution checkouts must resolve their root `node_modules` and actual
entrypoint to that same installation; do not link either one to an active
product worktree. The manifests/lockfiles at the exact heads remain untouched
and may be the inputs under test. Their declared version ranges do not select
the runner. If the preparer's normal install resolves a different Vitest,
prepare an isolated approval-scoped installation first; never fall back to
the base's or either target's separate dependency install. The narrow mode
uses the committed `vitest.config.ts` with its default bundle loader, the
isolated `tooling` forks project, no global setup or custom exec arguments
and at most the tracked `tooling/vitest/src/symbol-metadata.setup.ts`.

Each pair uses identical generated argv and independently proves one expected
test-body assertion RED (exit 1) followed by the same selected test GREEN
(exit 0). Preparations bind the committed test and config bytes, issue and
accepted contract, both heads/trees, and runner/Node/reporter fingerprints.
The collector uses a fresh nonce and matching private fd 3 completion for
each run, retaining complete raw streams, report, completion and receipt
without overwriting. No-test, skip, setup, fixture, hook, retry, unrelated
failure or stale/dirty checkout cannot supply proof.

Both executions share the preparer's dependencies. The receipt and replay
classify this as `evidence_scope.dependencies:"shared-preparer-node-modules"`
and `evidence_scope.proves:"unchanged-selected-assertions-only"`, with both
target installed-dependency certification and graph comparison set to `false`.
Changing a manifest or lockfile under test does not change the installed
dependencies used by these executions.

Before `review`, obtain a separate passing exact-current-head focused receipt
for `pnpm install --frozen-lockfile`. The accepted preflight must declare it
as a `local` requirement, either bare or with one supported leading `PATH=...`
assignment and that exact remainder. Preserve the full approved command
unchanged in `required_checks`, `evidence`, and the receipt. In addition to
the usual head/tree/contract,
exit and complete stdout/stderr bindings, the receipt must include
`argv:["pnpm","install","--frozen-lockfile"]` and the absolute real `cwd` of
the actual, separate clean corrected-head checkout with its own `node_modules`.
Keep that checkout available through admission. Do not install in either
assertion checkout or link to the preparer's `node_modules` for the install.
Compound commands, export/env wrappers, extra flags, CI-only approval, and
receipt or stream artifacts outside the review `artifact_root` do not qualify.
A successful frozen install
only witnesses that install at the corrected head; it proves neither the
assertions against that installation nor a comparison of dependency graphs.
To claim a prior-to-current installed dependency or resolution change, retain
separate exact-head install and actual resolution evidence for **each** head.

Pass the returned `proof:{path,sha256,bytes}` as `fix_back_existing_vitest`
on `review`, with its path relative to the review `artifact_root` (include the
comparison subdirectory). Nested streams/report references are relative to
their respective receipt's directory. This key must be absent for all other
modes; it is mutually exclusive with projected RED, Biome, and Changeset-only
evidence. A null or invalid reference blocks instead of falling back.
Admission authenticates the original receipt and streams, then executes a
fresh paired replay before dispatch and rejects differing normalized reports
or raw logs. All axes receive the same
`common.fix_back_existing_vitest:{reference,receipt,frozen_install,replay}`;
`frozen_install` links to the independent focused receipt. Reviewers inspect
that evidence read-only. This proof does not replace ordinary focused
receipts, canonical review, or remote CI.

## Missing-directory test-assumption correction

When an existing tooling test itself contains a stale assumption that a
top-level repository directory still exists, the lead may use the distinct
`fix-back-test-assumption-vitest` capture. The accepted preflight must
explicitly name the one regular `tooling/**/*.test.ts` file in both `scope`
and `predicted_files`, describe the original failure and required assertion
preservation, and approve the full-file focused suite. This is not a
general-purpose test-only or runtime-error exception, nor projected RED.

Use the same exact input keys, two clean execution checkouts, approved runner
installation, fixed args, frozen-install requirements, and output confinement
as the unchanged tooling comparison above, with `stage` set to
`fix-back-test-assumption-vitest`. Supply exactly one selection
`{file,line,test,missing_directory}`; `missing_directory` is a safe single
top-level directory name. The entire Git delta from actual previous head to
corrected head must be exactly one modified authored regular selected test
file with unchanged Git mode and different committed bytes. The named
directory must be absent in both committed trees and both real checkouts.
All runner config and setup bytes remain unchanged.

The lead runs the same named existing test, using the original unprojected
test bytes at the previous head and corrected bytes at the new head. The
previous run must exit 1 with exactly one authenticated test-body `Error`
with `code: "ENOENT"`, `syscall: "scandir"`, the declared missing directory
and first source file/line. Setup, fixture, hook, unrelated errors, other
syscalls or error classes, multiple failures, skip/retry, and a passing
previous test are rejected. The corrected run must execute the same test
once and pass. The collector binds both test blobs, exact patch, both trees,
runner, raw streams and private completion, and review admission performs
a fresh replay. The receipt's evidence scope is
`changed-test-missing-directory-assumption-only`; it proves neither
projected RED nor product behavior or dependency graph equality.

Pass the returned proof as `fix_back_test_assumption_vitest` on `review`,
mutually exclusive with all other fix-back proof keys. Keep the separately
authenticated frozen-install receipt and an approved passing focused
`pnpm exec vitest run --project tooling <file> --maxWorkers=1` full-file
suite receipt (bare or supported single leading `PATH=...` prefix).
The full-file receipt records exact `argv`, canonical absolute `cwd` of a
clean current-head checkout in the same repository, and the normal
head/tree/contract/stream bindings. A name-filtered run cannot substitute.
Each axis receives identical `common.fix_back_test_assumption_vitest`
with the capture, replay, frozen install and full-file receipt.

Reviewers must determine whether the missing directory is genuinely no
longer a required owner, whether the changed test preserves the independent
expected outcome, adjacent checks and negative cases, and whether all
original blockers are resolved. A silent skip, weakened assertion,
dummy directory, unrelated missing input, or product change cannot qualify.
A successful selected test is not evidence that the assertions were
preserved; judge the complete correction diff and full-file test evidence.
All ordinary focused checks, review and exact-head remote CI remain required.
