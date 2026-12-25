# Fix-back evidence exceptions

For a newly reviewed code defect with passing original checks and **no**
prior regression run, wait for the lead's [first assertion capture](../../execute-lane/references/operations-fix-back-evidence.md#first-assertion-after-a-review-finding)
before remediation. The registered implementer receives the exact approved
test/fixture patch, digest and selections outside Input. Apply only those
test bytes on the assigned unchanged starting HEAD, check the staged diff
against the approved digest, then correct the product and run every named
selection and required focused check. Stop on drift. Do not edit reproduction
checkouts, produce lead receipts, change the test delta, or add fields to
Result. An earlier lost RED is not a new finding.

At first regression observation, and no later than before assigning projected
assertion fix-back, the lead confirms historical RED recoverability and
preserves the original observation and replay inputs under
[workflow input preparation](../../execute-lane/references/operations.md#workflow-input-preparation).
Keep the prior HEAD/tree, blocker provenance, complete projected test and
necessary fixture patch, named assertion and first source file/positive line,
supported runner, exact command/argv, actual exit/signal and full streams in
durable evidence outside cleanup targets. Missing required evidence within
existing authority is `input-preparation`, `fix_back_eligible:false`. This
does not certify a nonexistent corrected head or GREEN. After the actual
Result, the lead matches that projection to the committed test/fixture delta
and obtains the canonical pair.

Supported projection runners are the existing Node TAP and canonical packages
Vitest runners in [`review-head`](../../review-head/SKILL.md). Setup, hook,
import or runtime failure is not assertion RED. Return unsupported regressions
to preparation; do not duplicate them in another runner just for a receipt.

## Test-only executable fix-back

For [verification coverage](../../execute-lane/references/verification-coverage.md),
add only the missing tests authorized by the lead. Exercise the public behavior,
keep existing assertions intact and report the selected names and results.
If a new assertion exposes a defect, preserve that failure and stop before
changing product code. A passing test is not a historical RED.

For an explicitly approved [timeout-to-assertion comparison](../../execute-lane/references/test-sensitivity.md)
the lead supplies a single exact test patch and its digest with the original
BLOCK. Apply only that patch to the assigned starting HEAD. Do not apply
the diagnostic product mutations, change timeouts or run the lead's comparison.
Run every required check, preserve the ordinary fix-back Result and report
any mismatch before committing.

For projected product fixes use the lead-owned
[decision and retention procedure](../../execute-lane/references/operations.md#test-only-executable-fix-back).
The complete test/fixture projection on the actual previous head must fail
at the named test-body assertion, then the same selection must pass on the
corrected head with identical command and argv. A focused pass or diagnostic
mutation does not establish remediation. If the projection passes, report it
to the lead as non-fixable preparation evidence, not a product verdict.
Leave required blockers unresolved for maintainer/scope adjudication. Do not
relabel fix-back; independently extra coverage can be a separately approved
ordinary implementation only after original acceptance and review are met
without it or mutation evidence, and no required blocker remains.

## Existing tooling Vitest assertion

Preserve the selected test files and report the full named tests and first
assertion locations. The lead may use the
[unchanged tooling comparison](../../review-head/SKILL.md#unchanged-existing-tooling-vitest-assertions)
with the same pinned runner on both committed heads. Do not manufacture a
projection or infer an installed graph from the shared preparer dependencies.
Review requires an independent accepted current-head frozen-install receipt.

## Approved persisted-identity coverage

Only an expressly accepted
[persisted-identity coverage criterion](../../execute-lane/references/operations.md#approved-persisted-identity-coverage-proof)
uses healthy PASS and guard-removal FAIL. Preserve the working guard and add
its first-observation regression. Preserve the original BLOCK and projection
PASS as diagnostic evidence, not RED. The executable admission change still
needs its own historical assertion RED and same-argv GREEN. Retain the
test-only projection and exact assertion location for the lead. The lead owns
both captures after the actual commit and unchanged Result, including the
isolated guard-removal procedure and restoration proof. Report focused checks
only; no proof keys or review verdict enter Result.
