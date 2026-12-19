# Execution operations

This is the routing index for mandatory execution procedures. Follow the
linked section **before** the named action; this index does not replace the
procedure or authorize a stage. Run commands from the repository root and
resolve file links relative to their reference.

## Files and intake

Read the [procedure](operations-intake.md#files-and-intake) before initial intake, retry-policy validation, resuming persisted state, or writing lane state.

### Adding an issue to a running lane

Read the [procedure](operations-intake.md#adding-an-issue-to-a-running-lane) before adding an approved issue or acting on its repository-bound merge or cleanup approvals.

### Registered dispatch and admission

Read the [procedure](operations-stage-preparation.md#registered-dispatch-and-admission) before any stage dispatch, success admission, or retained-review determination.

### Workflow input preparation

Read the [procedure](operations-stage-preparation.md#workflow-input-preparation) before preparing preflight, implementation, fix-back, or review input; the [fix-back evidence routes](operations-fix-back-evidence.md#implementation-context-and-evidence-routes) and [historical RED preservation procedure](operations-fix-back-evidence.md#preserve-historical-red-before-dispatch) are mandatory when applicable.

### Test-only executable fix-back

Read the [procedure](operations-fix-back-evidence.md#test-only-executable-fix-back) before classifying, assigning, or reviewing a test-only or assertion-driven fix-back.

#### Approved persisted-identity coverage proof

Read the [procedure](operations-fix-back-evidence.md#approved-persisted-identity-coverage-proof) before a fix-back or review using this explicitly accepted coverage criterion.

### Implementation and review input details

Read the [procedure](operations-stage-preparation.md#implementation-and-review-input-details) before finalizing preflight, preparing or admitting an implementer Result, or authenticating review inputs and command capture.

### Prospective managed execution (Linux)

Read the [procedure](operations-managed-execution.md#prospective-managed-execution-linux) before dispatching, binding, servicing, sealing, or admitting a fresh Linux managed assignment.

### Isolated fix-back

Read the [procedure](operations-managed-execution.md#isolated-fix-back) before creating or acting on an explicitly approved independent restart of a terminal fix-back from a previous Linux boot.

### Implementation contract recovery

Read the [procedure](operations-implementation-recovery.md#implementation-contract-recovery) before opening or resuming prospective implementation recovery or admitting its Result.

### Declared production inputs

Read the [procedure](operations-focused-verification.md#declared-production-inputs) before deciding whether declared production inputs affect consumer visibility.

### Check the toolchain where the command will run

Read the [procedure](operations-focused-verification.md#check-the-toolchain-where-the-command-will-run) after static preparation and before executing a task, using its actual child PATH and cwd.

### Indirect focused companions

Read the [procedure](operations-focused-verification.md#indirect-focused-companions) before contract finalization and again during authored-diff reconciliation before review.

### Focused checks with shared outputs

Read the [procedure](operations-focused-verification.md#focused-checks-with-shared-outputs) before changing focused execution order or running checks that may share physical outputs.

### CI Node concurrency before review

Read the [procedure](operations-focused-verification.md#ci-node-concurrency-before-review) when deciding applicability in preflight and before reviewing any head for which preflight selects the CI Node check.

### Timeout cause diagnosis and corrections

Read the [procedure](operations-focused-verification.md#timeout-cause-diagnosis-and-corrections) before attributing a timeout, designing a diagnostic comparison, or correcting the incident record.

## Decision loop and recovery

Read the [procedure](operations-decision-recovery.md#decision-loop-and-recovery) before retries, clearing blockers, or recovering observations; follow the [GitHub observation and CI watch rules](operations-decision-recovery.md#required-github-observations-and-ci-watches) whenever planning or watching them.

### Release a review grant when prior-head RED is unavailable

Read the [procedure](operations-decision-recovery.md#release-a-review-grant-when-prior-head-red-is-unavailable) before retiring a coordinated review grant for unavailable RED, and before submitting any replacement wave protected by a review sequence.
