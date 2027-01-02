# @fluojs/persistence

## [Unreleased]

## 0.2.0

### Minor Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

### Patch Changes

- [#4221](https://github.com/fluojs/fluo/pull/4221) [`46f9b46`](https://github.com/fluojs/fluo/commit/46f9b46bf9780e956d36666bad2750f4f68d050f) Thanks [@ayden94](https://github.com/ayden94)! - Preserve request cancellation forwarding and reason identity when an earlier caller signal listener stops event propagation. Keep cleanup idempotent and local controller cancellation independent from the caller.

- [#4213](https://github.com/fluojs/fluo/pull/4213) [`bae15c5`](https://github.com/fluojs/fluo/commit/bae15c50cfb9f8ccaf2eaceebb7e87a80b399031) Thanks [@ayden94](https://github.com/ayden94)! - Snapshot the input array and settlement records in AfterCommitError so results and errors retain their creation-time FIFO outcomes when callers mutate the original input. Preserve rejection reason identity without cloning or freezing reason objects.

- [#4870](https://github.com/fluojs/fluo/pull/4870) [`63453a4`](https://github.com/fluojs/fluo/commit/63453a4a9e8d6dbd462841e1d646837a2d46659d) Thanks [@ayden94](https://github.com/ayden94)! - Standardize formatting across Persistence, Prisma, and Drizzle without changing public types or transaction behavior, including cancellation, rollback, and after-commit ordering.

- [#4854](https://github.com/fluojs/fluo/pull/4854) [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared release build artifact acquisition script without changing artifact provenance checks, retry behavior, or cleanup.

- [#4853](https://github.com/fluojs/fluo/pull/4853) [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared Babel configuration and workspace build scripts without changing preset order, package build order, or public behavior.

- [#4788](https://github.com/fluojs/fluo/pull/4788) [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd) Thanks [@ayden94](https://github.com/ayden94)! - Reorganize the English and Korean package READMEs around installation, first use, and key limitations. Follow the linked package guides and references for detailed API and lifecycle contracts. No runtime behavior or public exports change.

- [#4202](https://github.com/fluojs/fluo/pull/4202) [`fb64bc6`](https://github.com/fluojs/fluo/commit/fb64bc642a21b31dd80040971f1d0f3be03742ef) Thanks [@ayden94](https://github.com/ayden94)! - Document the existing Mongoose cleanup error identity split in both language READMEs: without registered hooks or a `requireAfterCommit` opt-in, a manual-session `endSession()` failure after a confirmed commit still propagates with its original identity, while hook registration or `requireAfterCommit: true` reports it as the already-committed `AfterCommitCleanupError` with `committed === true` and `cause === cleanupFailure`, and overlapping Result rollback failures stay preserved in `AggregateError.errors` with the earlier failure as `cause`. Documentation clarification of existing behavior only; no runtime change.

- [#4308](https://github.com/fluojs/fluo/pull/4308) [`5396767`](https://github.com/fluojs/fluo/commit/5396767931116b2b0ec75eda77f6e39aab9a5c14) Thanks [@ayden94](https://github.com/ayden94)! - Call application-provided `shouldRollback` predicates without a receiver in both root and nested transactions, passing the original callback result to each predicate.

- [#4946](https://github.com/fluojs/fluo/pull/4946) [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd) Thanks [@ayden94](https://github.com/ayden94)! - Build packages with pnpm 12.31.0 and the existing dependency resolutions. This changes the release toolchain, not the package manager required by applications.

## 0.1.0

### Minor Changes

- [#3929](https://github.com/fluojs/fluo/pull/3929) [`6320fdd`](https://github.com/fluojs/fluo/commit/6320fdd52f40a9c3d2e5dca3694e84c17a6e1dcf) Thanks [@ayden94](https://github.com/ayden94)! - Extract shared transaction contracts, Result rollback policy, hook settlement,
  and active request work into the independent portable `@fluojs/persistence`
  package. Existing core, runtime, and ORM public imports remain compatible and
  re-export the canonical constructors without wrappers. Driver observation and
  native transaction execution remain in their ORM packages.
