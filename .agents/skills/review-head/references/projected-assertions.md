# Projected assertion RED/GREEN

For [a first regression after a code or contract product BLOCK](../../execute-lane/references/operations-fix-back-evidence.md#first-assertion-after-a-review-finding)
the lead additionally supplies `fix_back_first_red` and an ordered array
of canonical `fix_back_red` references. Compare each signature in
`common.fix_back_first_red.findings` with its original unresolved blocker,
the corresponding `common.fix_back_red` entry and the matching GREEN
command. Verify the actual behavior and complete patch, not just the counts.
No single pair covers another finding. This prospective path cannot replace
missing historical evidence. Otherwise the single receipt below is unchanged.

Resolve original evidence from the **trusted lead root**, never from the
review checkout or `common.artifact_root`. Start at
`common.fix_back_first_red.reference.path`. Beside that aggregate receipt,
follow each `findings[i].reference.path` exactly (including `setup-reentry/`
when present). Its report, private completion, patch and streams are relative
to that individual receipt's directory. In contrast, replay references and
GREEN evidence start at `common.artifact_root`. The lead should identify both
absolute roots in the handoff. Never substitute a same-named file.

For missing tests of already-correct behavior, see the distinct
[verification coverage route](../../execute-lane/references/verification-coverage.md).
It cannot replace required assertion evidence. For product fixes the lead applies the
[test-only executable fix-back rules](../../execute-lane/references/operations.md#test-only-executable-fix-back)
before dispatch. A pass of the complete test/fixture projection on the actual
previous head is not RED, even if a separate diagnostic mutation fails; retain
those observations separately under `execute-lane`. The bounded, explicitly
approved coverage-only proof does not reclassify either observation as RED
and does not waive the separate admission RED/GREEN. The supported runner must
show the genuine named test-body assertion failure on the projected previous
head at the required source location, then a pass of the same selection on
the corrected head with identical command and argv. Without that pair, stop
as `input-preparation`, `fix_back_eligible:false`: no reviewer verdict, no PASS
and no remediation of the original required blocker. Preserve it as unresolved
for maintainer/scope adjudication. Neither the bounded Changeset-only path
[described separately](lint-and-release-metadata.md#changeset-only-fix-back) nor a mode change can admit it. The distinct missing-directory
[test-assumption route](tooling-vitest.md#missing-directory-test-assumption-correction) applies only to an explicitly approved correction
of an existing test's own stale assumption, not to projected assertion RED.
Separately approved extra coverage can
go through ordinary implementation only after the original acceptance and
review are independently satisfied without that coverage or mutation evidence
and no required blocker remains.

For executable fix-back, the lead prepares a separate clean checkout at
`previous_head_sha`, then runs:

```text
node .agents/skills/execute-lane/scripts/workflow-preparation.mjs fix-back-red <input.json>
```

Capture input has exactly `version:1`, `stage:"fix-back-red"`, absolute `root`,
`checkout`, a new `artifact_root`, `issue`, accepted `contract`, `implementation`,
`command`, `argv`, `regression_patch:{path,sha256,bytes}`, and
`failure:{file,line,test}`. The input patch reference is relative to `root`.
Capture validates commit/tree/ancestry and projects only complete regression
test and necessary test-fixture changes actually present at the corrected
head. Product changes are forbidden. The focused runner uses
`argv:[<node executable>,"--test","--test-reporter=tap",<regression paths>]`,
optionally with `--test-name-pattern=...`; use that same command and argv in the
corrected head's passing focused receipt. Prepare tooling regression tests
with this runner; do not substitute a shell command that prints a failure.

Packages regressions may instead use this exact Vitest argv shape:

```text
[<node executable>, "node_modules/vitest/vitest.mjs", "run",
 "--project=packages", <one projected packages test file>,
 "--testNamePattern=<selection>",
 "--reporter=<absolute approved fix-back-vitest-reporter.mjs>",
 "--outputFile=.omo/fix-back-vitest.json", "--maxWorkers=1",
 "--no-file-parallelism"]
```

The executable and installed entrypoint must resolve to the preparer's actual
Node and installed Vitest. Resolve the relative entrypoint from the actual
execution checkout: the previous-head reproduction checkout before capture
spawns, and the corrected-head review checkout during GREEN authentication.
The repository root need not have its own dependency installation; separate
worktrees may link to the preparer's approved installation. A valid root
installation cannot authorize a different checkout entrypoint.
The reporter is the approved sibling of
`workflow-preparation.mjs`, not a caller-selected replacement. No extra runner
options, alternative entrypoints or shell wrappers are accepted. The command
is the argv joined by spaces, using `node` or the absolute executable for its
first token and single-quoting tokens outside `[\w./=:-]+` (embedded single
quotes use shell `'\''` escaping). Retain this exact string and argv for GREEN.

Before assigning projected assertion fix-back, the lead follows the
[historical evidence preservation procedure](../../execute-lane/references/operations.md#workflow-input-preparation):
verify recoverability of the observed prior HEAD/tree, original blocker/source,
complete projection, supported runner, named selection, command/argv,
assertion location, exit/signal and full streams outside cleanup targets.
Missing evidence is non-fixable input preparation, not authorization to
start remediation. This preparatory check does not attest future GREEN.
After correction, bind the preserved complete projection to the actual
implementer Result's previous/current heads and committed test/fixture delta.
Use the existing canonical captures and admission in this reference, preserving original
and subsequent observations separately. A new run cannot replace missing
historical evidence, and a projection PASS, diagnostic mutation, different
head, setup/hook/import/runtime failure or clipped output is not historical
assertion RED. Do not rewrite an unsupported regression in a different runner
to manufacture RED. Existing reporter, private completion and retained
corrected-checkout evidence requirements remain mandatory.

For Vitest GREEN, run `workflow-preparation.mjs fix-back-green <input.json>`.
Use the same input keys as `fix-back-red`, with `stage:"fix-back-green"`,
`checkout` set to the clean corrected-head review checkout, and
`artifact_root` set to the existing review evidence directory. Supply the
same command, argv, test-only patch and failure identity planned for RED.
Use the returned `receipt` reference in matching focused evidence.

The collector must reserve a separate pipe at runner fd 3
(`stdio:["ignore","pipe","pipe","pipe"]`). After its exclusive file write,
the approved reporter writes identical complete report bytes to that pipe.
Both captures require the pipe and `.omo/fix-back-vitest.json` to match,
including the unique collector run ID. GREEN retains separate `test_results`
and `completion` references and preserves an exact receipt copy at
`.omo/fix-back-vitest-green-receipt.json` in the corrected checkout. Admission
rechecks both channels, their run ID, the retained report and receipt, and
complete stdout/stderr references. Keep both ignored checkout files through
review preparation; use a fresh checkout or archive prior capture files
before a separate run. Capture never overwrites them. Worker stdout or a
worker-created report file cannot prove reporter completion: failure of the
exclusive write leaves the private channel empty and capture rejects it.
The reporter admits only the isolated `packages` forks pool before workers
start. Thread/custom pools are unsupported because worker threads can share
the runner's file descriptors.

The report binds the actual reporter implementation hash and complete runner
outcome, modules, suites, unhandled errors and selected tests. Exactly one
specified test must run once, with matching repository-relative file/name;
other collected tests may only be skipped by selection. The selected test
cannot be skipped/todo, retried, repeated or marked `fails`. RED requires one
genuine assertion with its first valid source frame at the supplied file/line.
Later matching frames cannot hide an earlier helper location. Module/setup,
hook, runtime and unhandled failures are rejected, including hook assertions
reported as test failures. Vitest batches final task state before replaying
events, so hook-event `result().errors` is not proof of where an error arose;
the report preserves terminal hook states and suite errors. Successful hooks
and assertion expected/actual values containing error names remain valid.
The collector instruments the verified installed runner in memory to trace
the registered test function's original error, after fixture setup and through
awaited I/O. It requires the worker to record that same error as the test
callback failure for the current run; the invocation frame need not survive
in the stack. Unsupported runner source, unknown provenance, fixture errors,
around-hook and test-finished hook assertions fail closed. The first unfiltered
source file must agree with the source-mapped first frame, so a later matching
frame cannot hide a filtered helper.
GREEN must show that same selected test actually passed with no remaining
runner errors. Malformed/incomplete reports fail closed.

The capture applies the patch to the reproduction index, executes argv, retains
complete stdout/stderr and patch bytes in the new artifact directory, and emits
`receipt.json` only for one named assertion failure at the supplied positive
file/line. GREEN, spawn/import/setup errors, signal termination, and unrelated
failures are rejected. It leaves the reproduction checkout with its test patch
for inspection; cleanup belongs to the lead. This focused lead reproduction is
review preparation only. It changes neither issue-implement's `leadAuthority`
nor reviewer permissions.

The receipt has exactly `version`, `complete`, `producer`, `issue`,
`previous_head_sha`, `head_sha`, `previous_tree_sha`, `contract_sha256`,
`command`, `argv`, `regression_patch`, `exit_code`, `signal`, `duration_ms`,
`stdout`, `stderr`, `failure`. It requires `version:1`, `complete:true`,
`producer:"lead"`, positive integer exit, null signal, finite nonnegative
duration, and hash/byte references for patch and both streams (relative to the
receipt directory). Review preparation authenticates these artifacts, the
complete patch and failure output, commit/tree/ancestry and issue/contract/head,
and matches command/argv to a passing focused receipt. All axes receive the
same `common.fix_back_red:{reference,receipt}`. A child's failed claim or
producer string alone supplies no execution evidence.

Vitest receipts add exactly `test_results:{path,sha256,bytes}` to these RED
keys. Node TAP receipt keys and accepted argv remain unchanged. Preparation
authenticates and rechecks the Vitest artifact along with the existing raw
streams/patch/head/tree/contract bindings and shares it in the same common
evidence/readable index with every active reviewer axis.
