# Diagnostics verification

[All topics](./README.md)

<p><strong><kbd>English</kbd></strong> <a href="./verification.ko.md"><kbd>한국어</kbd></a></p>

The [package README](../README.md) owns the public API and compatibility contracts. See also the [optional import migration](../../../docs/getting-started/migrate-diagnostics.md).

## Execution evidence

Execution evidence: [`src/contracts.test.ts`](../src/contracts.test.ts), [`src/portable-boundary.test.ts`](../src/portable-boundary.test.ts), [`../runtime/src/diagnostics-conformance.test.ts`](../../runtime/src/diagnostics-conformance.test.ts), [`../studio/src/contracts.test.ts`](../../studio/src/contracts.test.ts), [`../cli/src/cli.test.ts`](../../cli/src/cli.test.ts) and feature `src/status.test.ts` suites. Isolated consumer tests install built dist and verify public imports and declarations with diagnostics alone.

Run the existing verification commands from the repository root after preparing the workspace as described in [CONTRIBUTING.md](../../../CONTRIBUTING.md):

```bash
pnpm --filter @fluojs/diagnostics build
pnpm exec vitest run packages/diagnostics/src packages/runtime/src/diagnostics-conformance.test.ts packages/studio/src/contracts.test.ts --maxWorkers=1
```

These paths and commands identify existing evidence, not a new test execution receipt.
