# Bounded lint and release metadata proofs

## Biome lint-only fix-back

For a single test-file Biome lint-only fix-back, review preparation receives
`fix_back_biome: { previous_checkout, failure: { file, line, rule } }` instead
of the assertion RED reference and runs the same fixed native Biome command
against both clean committed trees. Every axis receives the identical
`common.fix_back_biome` producer output including rule, file, runner digest,
both heads and trees, configuration digest, exit status, streams, and the
complete previous-to-current Git patch with its digest. Inspect that correction
separately from the full authored diff for lint-only scope. A passing
exact-head `pnpm lint` receipt and all other required checks still apply.

## Changeset-only fix-back

Leave all explicit fix-back proof keys absent. Review preparation
checks the complete previous-to-current Git delta: exactly one approved, newly
added regular top-level `.changeset/*.md` file, excluding `.changeset/README.md`.
The previous head's own merge-base-to-head diff must change both package-root
`README.md` and `README.ko.md` for one unambiguous public package. Its committed
manifest names the owner, and the new Changeset must declare a single valid
stable `patch` for that owner. Upstream-only README changes are not evidence.
All axes receive the same `common.fix_back_release_metadata`, identifying both
heads and trees, the issue and contract, the prior authored merge base, the
committed Changeset path/blob/byte digest, and the owner and intent. This is
Git evidence, not an execution receipt or a waiver; it never replaces an
invalid supplied proof, including `null`. Full authored diff, focused receipts,
readable index, and normal CI and release policy still apply. Inline and
bounded transfer carry identical evidence.
