# Next compiler regression fixture

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

This fixture uses only distribution files and public exports from the current
checkout, not newly published packages. It requires Node.js `>=24.11.0 <27` (the Babel 8 compiler toolchain floor),
independently installed worktree dependencies, and the affected dependency
closure build. Run from the repository root.

```bash
pnpm --filter '@fluojs/platform-nextjs...' build
pnpm --filter @fluojs/platform-nextjs test:e2e
```

By default, the suite uses the worktree's installed Next 16. Other versions can
be installed in an ignored directory in the same worktree. Next and the React
renderer use all three packages from that installation to avoid loading
different React copies. React and React DOM are resolved from Next's actual
dependency installation, including pnpm's peer layout; root workspace links
for those two packages are not required.

```bash
mkdir -p .omo/next-16.3
pnpm --dir .omo/next-16.3 add --ignore-workspace next@16.3.4 react@19.2.7 react-dom@19.2.7
FLUO_E2E_NEXT_ROOT="$PWD/.omo/next-16.3" pnpm --filter @fluojs/platform-nextjs test:e2e
```

Similarly, install `next@16.0.0` separately in `.omo/next-16.0` to exercise the
peer range floor. This is not a claim that every 16.x patch was tested.
`FLUO_E2E_NEXT_ROOT` must stay inside the worktree.

## Automated regressions

- Real HTTP exercises decorated server controllers/field DTOs, GET and JSON POST,
  cookie conversion, malformed JSON/404 through App Router and Pages Router.
- A server page imports a `'use client'` TypeScript store. Its `@store` comment
  deliberately matches the legacy content condition. Dev and build/start must
  render `<output id="store">FLUO_SSR_STORE_OK</output>` in the HTML.
- Production builds must not bootstrap the backend; concurrent first GETs share
  one bootstrap per bundle, and SSE/error cleanup must complete.
- Next build checks shipped public option types through `next-config.types.ts`.
  `src/next-config.test.ts` covers rule order, non-mutation, and scope conditions.
- `public-api.types.ts` checks root static adapter creation/accessors and each
  router subpath's callback types in the actual Next build. Preflight compares
  distributed JavaScript export names and verifies the absence of adapter method
  aliases. Backend fixtures use only `NextHttpApplicationAdapter.create()` and
  lazy route facades. Negative declaration regressions for removed imports and
  instance methods live in `src/head-routing-public-types.test.ts`.

Consumer configuration uses only the helper and scope declarations. It does not
manually resolve loaders or configure `type: 'ecmascript'`.
`preserveModulePaths` omits `as` and retains the original `.ts` path.

## Comparison experiments

`FLUO_E2E_COMPILER` is a fixture-only switch, not a public package API.

| Value | Helper options | Purpose |
| --- | --- | --- |
| Omitted / `scoped` | include + exclude + preserveModulePaths | Recommended scoped consumer path |
| `scope-only` | include + exclude | Verify scope independently of output path changes |
| `preserve` | preserveModulePaths | Verify path preservation independently of scope |
| `legacy` | Empty options | Reproduce the legacy helper's SSR import failure |

```bash
FLUO_E2E_NEXT_ROOT="$PWD/.omo/next-16.3" FLUO_E2E_COMPILER=preserve pnpm --filter @fluojs/platform-nextjs test:e2e
FLUO_E2E_NEXT_ROOT="$PWD/.omo/next-16.3" FLUO_E2E_COMPILER=scope-only pnpm --filter @fluojs/platform-nextjs test:e2e
FLUO_E2E_NEXT_ROOT="$PWD/.omo/next-16.3" FLUO_E2E_COMPILER=legacy pnpm --filter @fluojs/platform-nextjs test:e2e
```

Legacy mode intentionally fails on Next 16.3.4: dev GET `/` returns 500 and build
exits with `Can't resolve './store.ts.js'`. Scope alone leaves the SSR store
untransformed, while path preservation alone lets the transformed store resolve
at its original import path. The import defect and the need for scope options
are separate regressions. Existing defaults remain for compatibility.

Each run uses a unique `.omo/platform-nextjs-e2e-*` directory and ephemeral
ports. Readiness/stream events are subscribed before actions, with bounded
failure timeouts and no sleeps or readiness polling. `report.json` and command
logs remain after the temporary app and servers are cleaned up.
Full PR/extended and affected scoped plans run this command explicitly in the
existing primary `packages-1` task after frozen install and authenticated build
restoration. The runner retains the report and child logs as task diagnostics on
success and failure; ordinary Vitest or compiler companions do not replace it.
For a controlled outer operation failure after the full host matrix, run
`FLUO_E2E_FAIL_OPERATION=1 pnpm --filter @fluojs/platform-nextjs test:e2e`.
This must exit nonzero with `FLUO_E2E_EXPECTED_OPERATION_FAILURE`. The report
retains that failure and records every child's settlement, gate closure and
temporary app removal. Cleanup settles all owners and preserves the original
failure first if cleanup also fails.
Do not confuse these automated regressions with a separate manual
browser/hydration demonstration.

## Bounded parser regression

The same fixture uses public `bodyParser` callbacks for text/custom routes and
`context.parseDefault()` for existing JSON/DTO routes. App and Pages HTTP cases
compare original MIME, exact raw bytes, empty/malformed/non-JSON bodies, UTF-8
byte-limit 413, and explicitly authenticated handler-owned JSON interpretation.
No request reconstruction or header rewrite is used. Existing HEAD, SSE, compiler,
and lifecycle cases continue to run with this parser configuration.
