# Verification-only regression coverage

Use only when the lead independently confirms working behavior and **every**
unresolved, eligible finding in the stored review BLOCK requests missing tests
only. Preserve the original findings. No product defect, mixed BLOCK, failed
proof fallback, mutation, projected RED or replacement of specialized evidence.

1. Dispatch normal fix-back against that exact reviewed head. Require one direct
   child commit appending only top-level `test('new title', callback)` or `it`
   cases to one predicted existing `packages/<pkg>/src/**/*.test.ts`.
   `it.each(['first', 'second'] as const)('handles %s', callback)` and `test.each`
   also work with literal string rows, optional `as const` and one `%s`.
   Select `handles first`, then `handles second` (no suite prefix). All titles
   must be unique and absent from the old file. No edits to old bytes, imports,
   helpers, hooks or runner. Inspect the assertions for relevance and strength.
   Keep the admitted Result and run **all** normal checks on the new head.
2. For each title prepare a different clean detached `.worktrees/` checkout
   of that head resolving the preparer's installed Vitest. In trusted root
   `.omo/` retain a private regular mode `0600` lead JSON file with exactly:

   ```json
   {
     "version": 1, "decision": "working-product-missing-tests",
     "lane_id": "sample", "issue": 42,
     "implementation": { "mode": "fix-back", "previous_head_sha": "...", "head_sha": "...", "contract_sha256": "..." },
     "review_sha256": "...", "patch_sha256": "...",
     "file": "packages/sample/src/value.test.ts",
     "selections": [{ "signature": "original finding signature", "test": "new title", "checkout": "/absolute/root/.worktrees/case-1" }]
   }
   ```

   Use Result heads, `contractDigest` from `issue-preflight/scripts/contracts.mjs`
   on `.omo/lanes/<lane_id>.json`'s entire `issues[issue].facts.review`, and
   SHA-256 of `git diff --binary --full-index --no-renames --no-ext-diff --no-textconv <previous> <head>`.
   List every addition in source order; repeat a signature for multiple cases.
3. Keep `artifact_root` under root `.omo/`. Add only
   `fix_back_verification:{"authority_sha256":"<SHA-256 of exact lead file bytes>"}`
   to the usual review wrapper. **Repeat the export in each fresh shell**
   for `review-pending`, `record` and `set-fact` review admission. Use the
   same physical state root (`--root`), Node executable and preparer installation;
   `--review-delivery-authority` is separate and remains required for transfers.

   ```sh
   export FLUO_VERIFICATION_AUTHORITY="$PWD/.omo/verification-decision.json"
   node .agents/skills/execute-lane/scripts/workflow-preparation.mjs review <review-input.json>
   ```

Preparation runs each selection with the packages Vitest GREEN collector.
Keep all checkouts, seals, streams and private completions through admission.
All axes receive `common.fix_back_verification`; reviewers independently
judge each original finding and the new assertions. Neither coverage nor
preparation is product RED, reviewer PASS or permission to skip CI.
