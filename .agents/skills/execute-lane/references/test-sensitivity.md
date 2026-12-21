# Test timeout to assertion

Use only when the maintainer explicitly selects this comparison for an
unresolved **test** defect: a named packages Vitest test waits for its own
release instead of reporting a violated assertion. A healthy product passes
both versions. This does not authorize a product edit, turn a timeout into
RED, or clear an existing blocker without a new review.

## Before assignment

Preserve the previous review, exact HEAD/tree, original projection PASS,
diagnostics and maintainer decision outside disposable worktrees. The
trusted lead fixes the entire test patch, test selection, expected assertion
and every fault before assignment. Do not accept a candidate's proof,
arbitrary runner, changed assertion or selection after seeing the results.
Dispatch a normal `fix-back` with the original blocker and patch. Keep
the accepted contract, all local checks and all three review axes.

Prepare an exclusive, clean, detached `<root>/.worktrees/sensitivity-<name>`
at the previous HEAD with the preparer's approved Vitest installation.
It must not be the implementation or review checkout. Do not share it with
any other writer. Prepare required build outputs before capture; installation
and build contents must remain stable across the comparison. Do not use
hidden index entries or unrelated ignored inputs. Keep the scratch and output
until admission. On interruption
inspect partial artifacts and preserve them; never clean a foreign edit.

Store a private regular JSON file under the lead root's `.omo/` (mode 0600).
Select it outside the request via `FLUO_TEST_SENSITIVITY_AUTHORITY`. Its
exact fields are:

- `version: 1`, `decision: "test-timeout-to-assertion"`, `lane_id`, `issue`,
  `previous_head_sha`, `contract_sha256`, `policy_sha256`, `blocker_signature`.
  The canonical plan must carry the prior, matching, single unresolved
  fix-back-eligible code BLOCK on the named test.
- `test_patch_sha256`: digest of the complete `git diff --binary --full-index
  --no-renames` patch against the previous HEAD. The new commit must have
  that sole parent and modify exactly one existing `packages/*/src/*.test.ts`
  file. No fixture, dependency, mode, runner, product or config changes.
- `checkout`: absolute scratch path. `product_file`: unchanged regular source
  in the same package. Both it and the test must be in the authored PR.
- `selection`: exact test title, `failure: {file, test, line}`: test path,
  full reporter name including suite and first corrected assertion line.
- `probes`: one to four distinct `{name, before, after, message}` objects.
  `name` is a short lowercase identifier. `before` is a unique literal in
  the original product source and `after` its exact replacement. `message`
  is the distinct expected assertion message prefix. Approve only minimal
  fault injections tied to the blocker, never general-purpose scripts.

For one blocker affecting **several named tests in the same file**, use
`version: 2` with exactly one shared probe. Keep the first selection and
failure above. Add `additional`, an array of one to three
`{selection, test, line, message}` objects. List each expanded parameterized
case by its own literal title and full reporter name. The same reviewed
patch and product mutation apply to every selection; only the test name,
corrected assertion line and message may differ. Never use a broad pattern
or substitute one parameter value for the others.

## Admission

Add only `fix_back_sensitivity: {authority_sha256}` to the normal review
input, hashing the exact authority file bytes. Run the trusted lead's
`workflow-preparation.mjs review` with the absolute authority path in its
environment. Never combine with another fix-back proof or retention. The
preparer checks the actual committed delta and all current local receipts.
It runs the same packages command for both test versions on the same source
tree, first unchanged, then with each identical authorized mutation. Only
the test file differs between the two sides. Do not use precomputed output.

Both healthy runs must pass. Each original test must hit the internal
5,000 ms test timeout, not an external kill, hook, import or setup error.
Each corrected test must fail at the approved body assertion with its own
probe message. The reporter file and fd 3 must match for each distinct run.
The scratch must return to its original clean state. Inspect
`common.fix_back_sensitivity`, its receipt, patch, raw streams and reports
on all axes. Review the actual fault, determinism and cleanup semantics
independently. Both review writers recheck the same lane and original
review digest. Missing proof stops preparation. The original BLOCK and
projection remain in history. Normal complete review, CI and authority
gates still decide publication and merge.

For version 2, `commands` lists the exact invocations and each run's
zero-based `selection_index` identifies the corresponding invocation.
Require four separate runs per selection (healthy previous and corrected,
then timeout and assertion), unique run IDs and the same installation and
build digest throughout. A missing or failed comparison invalidates the
entire proof. The original single-selection format remains unchanged.
