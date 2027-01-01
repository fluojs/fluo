# Vite Oxc evaluation: lowering decorators does not preload metadata

<p><strong><kbd>English</kbd></strong> <a href="./vite-oxc-preload.ko.md"><kbd>한국어</kbd></a></p>

**Keep `fluoDecoratorsPlugin()` as the default.** In [#4952](https://github.com/fluojs/fluo/issues/4952), only the Vite `8.4.6` / Rolldown `1.6.0` pair with an explicit pre-stage Oxc transform **and** automatic preload matched the Babel baseline for the tested ESM field. Native Vite alone did not. This experiment for [#4887](https://github.com/fluojs/fluo/issues/4887) does not change the [toolchain contract](./toolchain-contract-matrix.md) or [Vite peer range](../../packages/vite/README.md).

## Results

The SSR, dev and Vitest table records the January 1, 2027 run of [the matrix runner](../../tooling/governance/vite-oxc-preload/run.mjs) at HEAD `09dd04ba379a2fa6e470f0ffe3cdcc41181b8d20`. The framework packages, including the [Vite plugin](../../packages/vite/src/decorators-plugin.ts) and [DTO fixture](../../packages/vite/test-fixtures/vite8-field-decorator.ts), were unchanged from base `9d76730a1e68322588e9b562fd282291c5913041`. The base did not contain the runner; the table compares transforms at one HEAD, not two checkouts.

Environment: macOS arm64, Node `24.21.0`, npm `11.19.0`, pnpm `12.31.0`, Vitest `4.1.12`, TypeScript `6.0.2`, Babel core/decorators/TypeScript preset `8.0.6` / `8.0.2` / `8.0.1`. The same minimal app used TypeScript `target: ES2022`, `experimentalDecorators: false` and Vite SSR `target: node24`. `native` has only an observer. `off` and `on` both call `transformWithOxc` with `target: node24` before the normal hook; only `on` adds a missing preload. Neither calls Babel.

`@` means decorator syntax remains; `JS` means it is gone. SSR shows the normal hook → emitted entry, then the fresh Node exit. Dev shows the client and server normal hooks, then `ssrLoadModule`. Vitest shows its normal hook and exit. These rows use **no source imports** in the decorated app and no Vitest setup preload.

| Vite / Rolldown | Transform       | SSR build → Node      | Dev         | Vitest           |
| --------------- | --------------- | --------------------- | ----------- | ---------------- |
| Both pairs      | Babel           | JS → JS, 0            | JS, pass    | JS, 0            |
| 8.2.4 / 1.2.7   | native, off, on | @ → @, 1 (syntax)     | @, syntax   | @, 1 (syntax)    |
| 8.4.6 / 1.6.0   | native          | @ → JS, 1 (metadata)  | JS, missing | JS, 1 (metadata) |
| 8.4.6 / 1.6.0   | off             | JS → JS, 1 (metadata) | JS, missing | JS, 1 (metadata) |
| 8.4.6 / 1.6.0   | on              | JS → JS, 0            | JS, pass    | JS, 0            |

- **Compatibility failure:** All SSR builds returned output. On `8.2.4` without Babel, Node rejected `@mark` or `@FromBody` before evaluation (`SyntaxError: Invalid or unexpected token`), even with explicit preload. Separately, direct Oxc with `useDefineForClassFields: false` removed the field decorator without calling it. Syntax removal alone is not a pass.
- **Negative controls:** Each SSR entry starts in a new Node process without `Symbol.metadata`. On `8.4.6`, native and off called `mark` once, but the Fluo symbol was absent at decoration and the class had no own metadata under `Symbol.metadata`. The identical assertion failed with no import, `import type` from `@fluojs/core/metadata-preload`, or `import '@fluojs/core'`. Explicit `import '@fluojs/core/metadata-preload'` passed. With Babel on either pair or `on` on `8.4.6`, all four passed: one runtime preload import, one module load, one decorator call, and the class's own bag was `context.metadata` with `mark: 'name'`. The hook also checks for duplicate imports before bundling.
- **Independent DTO:** The unchanged [fixture](../../packages/vite/test-fixtures/vite8-field-decorator.ts) returned `propertyKey: 'name'`, `source: 'body'`, `key: 'display_name'` with Babel on both pairs and all three Oxc paths on `8.4.6`, even without injection. [HTTP](../../packages/http/src/decorators.ts) calls `ensureMetadataSymbol()` itself.

## Reproduce

From a [frozen workspace install](../../CONTRIBUTING.md#local-development-setup), run in order. The workspace pins `pnpm@12.31.0`, but the [isolated Babel fixture](../../packages/vite/test-fixtures/babel8/package.json) pins `pnpm@10.4.1`. The last command allows the fixture to select its own version.

```sh
pnpm --filter-prod '@fluojs/http...' --filter @fluojs/vite --workspace-concurrency=1 run build
node tooling/governance/vite-oxc-preload/run.mjs
pnpm --filter @fluojs/vite exec vitest run -c vitest.config.ts --maxWorkers=1 src/index.test.ts src/transform-options.test.ts src/transform-boundary.test.ts src/source-map-preservation.test.ts
env -u npm_config_manage_package_manager_versions pnpm --filter @fluojs/vite exec vitest run -c vitest.config.ts --maxWorkers=1 src/vite8-rolldown.test.ts src/declaration-boundary.test.ts
```

Build and [runner](../../tooling/governance/vite-oxc-preload/run.mjs) exited `0`. The runner installs each direct pair and Vitest with npm in a private temporary directory under `.omo`, links local built packages, prints HEAD, resolved paths and child outcomes, and removes the install in `finally`. Registry or cached packages are required; transitive npm versions are not locked. The [probe](../../tooling/governance/vite-oxc-preload/probe.mjs) checks all eight runs, including [40 Node evaluations](../../tooling/governance/vite-oxc-preload/evaluate.mjs): 19 successes, 15 syntax failures and 6 expected metadata failures. Unexpected results fail the runner.

To trace a table row in the second command's output, match `head` and the Vite/Rolldown/mode line. Each of the eight runs printed its resolved paths under `.omo/preload-<vite>-<suffix>/node_modules/` and ended with `probe exit 0`. For the no-import case, `bare` shows `normal` and `emitted`; `evaluate.mjs` reports the Node exit for `built.mjs`. `dev` shows both hooks. `normal:test` and `node_modules/vitest/vitest.mjs` show the Vitest hook and exit. A child exit `1` is not a runner failure when it matches the table.

The third command exited `0` (65 tests). **Separate fixture comparison:** only the last command compares the existing Vite tests at base `9d76730a1e68322588e9b562fd282291c5913041` and the commit that added the runner, `6cf1566816c51907435ea4958597fbc79d34a89f`. It exited `0` (5/5 passed) on both.

To reproduce the setup failure, replace `env -u npm_config_manage_package_manager_versions` in the last command with `env npm_config_manage_package_manager_versions=false`. This prevents the switch to the fixture's pinned pnpm. On both revisions, pnpm 12 rejected the frozen overrides (`ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`, exit `1`): two declaration tests passed and three integration tests were skipped. This result depends on the forced environment, not the Oxc transform.

## Limits

The [probe-only adapter](../../tooling/governance/vite-oxc-preload/plugins.mjs) checks `.ts`, `.tsx` with JSX, `.mts`, `.cts`, query/hash stripping, application versus test/spec selection, declaration and `node_modules` exclusions, map policy, mappings and original content. These are hook checks, not runtime parity for every extension: Babel emits `require` for `.cts`, the adapter emits an ESM import. No browser execution, HMR, full starter, exact map positions or other Node versions were tested.

Keep the [existing Babel path](../../packages/vite/src/decorators-plugin.ts) for Vite 6.2, 7 (neither run here), and 8. Do not infer a version floor from two points. The adapter rejects custom `babelConfigFile` values. It cannot replace [path, file URL or resolver selection, config errors with causes and lazy missing-peer diagnostics](../../packages/vite/docs/babel-configuration.md). Keep the [Vitest setup preload](../contracts/testing-guide.md) in real projects. Before any default change, resolve the incompatible paths or retain Babel there and rerun on current `main`.
