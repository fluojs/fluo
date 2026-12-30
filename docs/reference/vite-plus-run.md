# Vite+ Run evaluation: local task cache

<p><strong><kbd>English</kbd></strong> <a href="./vite-plus-run.ko.md"><kbd>한국어</kbd></a></p>

## Decision

Do not adopt Vite+ Run in default CI. If the local latency matters, consider it only for opt-in, deterministic, file-producing developer tasks with explicit inputs and an independently checked uncached result. Never cache deployment, publishing, work that reads mutable external state, or CI verification evidence. A cache hit is a replay, not proof that verification executed. This #4801 evaluation does not change the [toolchain contract](./toolchain-contract-matrix.md) or the [standalone lint, format, and test decision](./vite-plus-evaluation.md).

## Workload and controls

The task executes the built Fluo CLI's [`fluo inspect --json`](../../packages/cli/docs/guides/inspection.md) against a local application module. Fluo bootstraps the module, compiles its HTTP route, and closes the application without listening. The wrapper writes only the CLI JSON's `routes` array to `out/routes.json`; the timestamp-bearing snapshot and timing are not outputs of the task. An import failure is propagated before the wrapper writes anything.

The isolated pnpm workspace installs exactly `vite-plus@1.12.0` and links a sibling `@probe/routes` package through `workspace:*`. Prepared Fluo CLI/runtime/HTTP builds and their installed dependencies are held fixed; they are not keyed independently in this probe. The task uses:

- `cache.input`: the task wrapper, app source, the app's `route.config.json`, `vite.config.mjs`, root manifest, workspace manifest, resolved `pnpm-lock.yaml`, and both the manifest and loaded source of `@probe/routes`. This is an explicit list, not a test of Vite+'s automatic input discovery.
- `cache.env`: `FLUO_RUN_PROBE_ROUTE`, whose value is part of the route. Do not pass output-affecting variables through `untrackedEnv`.
- `cache.output`: `out/routes.json`. Task caching is on, script caching and remote caching are off. The uncached oracle uses the same task with `--no-cache`; it is not another tool or another implementation.

The harness starts with a fresh local cache and removes the output before **every** trial. It checks the runner's `-vv` hit/miss/disabled status, the process exit, the HTTP method/path, and the SHA-256 of the entire output file. Each mutation is measured from the baseline; the harness compares input fingerprints to check that only the intended file or variable changed. The lockfile change adds a valid YAML comment without reinstalling or changing resolution: it tests byte invalidation, not correctness across a dependency upgrade.

## Observed results

Measured December 30, 2026 (11:24–11:25 UTC), at `336aab5938fb6a4731764a33f026ce0de6a50e2d`, on Linux x64 (`7.0.0-48-generic`, Intel Core i5-9400), Node `24.21.0`, pnpm `10.4.1`, Fluo CLI `4.0.1`, and Vite+ `1.12.0`. The Vite+ banner reported Vite `8.4.5`, Rolldown `1.5.1`, Vitest `5.1.2`, Oxfmt `0.84.0`, Oxlint `1.99.0`, tsrs `7.1.0`, and tsdown `0.23.11`; the task itself only runs the Fluo CLI. Wall time covers the `vp run` process through exit, including configuration load, task execution or restoration, and log capture. It excludes installation, input mutation, output deletion, and post-run hashing.

| Baseline mode | Result | Wall time (ms) |
| --- | --- | --- |
| Fresh cache | miss, exit `0` | 411.5 |
| Warm, output removed | hit and restored, exit `0` | 214.9, 208.3, 206.7 |
| Explicit `--no-cache` | disabled, exit `0` | 392.8, 395.4, 399.2 |

The warm median was **208.3 ms** versus **395.4 ms** uncached (about **47% less**). The single cold run was **16.1 ms slower** than the uncached median. All seven files were identical (254 bytes). These are small, same-machine samples, not statistically established latency or CI savings.

For each successful variant, the ordered results below are **miss → restored hit → uncached**. All three exited `0` and produced the same bytes for that variant.

| Only changed input | Effective `GET` path | Wall time (ms) | Bytes | Output SHA-256 |
| --- | --- | --- | ---: | --- |
| Baseline | `/source/config/env/dep` | See above | 254 | `223f1ab5c5d7ec5628daa5663e52f8838d572d01a1b1faabb5ce7de258e79713` |
| `app.mjs` | `/edit/config/env/dep` | 405.7 / 209.6 / 399.0 | 250 | `339ed83a70557fc4f2c920b501ca72e82694d33504019c40f58dceb5b6544da8` |
| `route.config.json` | `/source/settings/env/dep` | 407.7 / 213.3 / 401.0 | 258 | `e0d52b1f292fb941b5fbe62c58960e761fb5c7f520b0c9c849fd137b67527327` |
| `FLUO_RUN_PROBE_ROUTE` | `/source/config/other/dep` | 407.1 / 207.0 / 394.9 | 258 | `68223ff19cf44cca01890884c5d6f2a5debfd82e9d18ec15e7827c92e9f41b9d` |
| `pnpm-lock.yaml` bytes | `/source/config/env/dep` | 405.3 / 212.4 / 387.8 | 254 | `223f1ab5c5d7ec5628daa5663e52f8838d572d01a1b1faabb5ce7de258e79713` |
| `packages/routes/index.mjs` | `/source/config/env/linked` | 417.0 / 213.7 / 389.2 | 260 | `ddb619374144f34c383097e4878b435fda69d69bb77fca43be86125c0128db5a` |
| `app.mjs` repaired with new route | `/repaired/config/env/dep` | 406.3 / 213.5 / 411.9 | 258 | `39ee0be8eb05d16499bb0a4eb009c12a9f8000e5cc4aec062cb8ad8ef7719358` |

- **Failure and recovery:** A controlled import error under `app.mjs` missed twice (399.9 and 402.1 ms); `--no-cache` also failed (386.7 ms). All three exited `1` with the injected error and no output. Reverting to the immediately preceding good state hit and restored the baseline in 212.8 ms. A distinct repair missed, then restored its own output as shown above. Do not assume every historical key stays warm: several resets after other successful variants missed.
- **Deliberately incomplete key:** A separate task used `untrackedEnv` for the same output-affecting variable. After priming (411.8 ms), changing only that value produced a **stale hit** (219.3 ms): it restored the baseline hash, while the uncached oracle (403.3 ms) produced the environment-variant hash. All three exited `0`. This control shows why a successful exit or a hit alone is not an integrity check.

No stale hits were observed with the declared key in these cases. Before reusing this pattern for a different task, key all output-affecting source, config, environment, lockfiles, dependency/build outputs, and runtime/toolchain inputs, or isolate them in a fixed cache scope. Revalidate when any of those boundaries change. This run does not establish automatic tracking, cross-machine reuse, remote cache integrity, or behavior of other tasks or versions.

## Reproduce

From the repository root, prepare the frozen install and built packages using the [contributor setup](../../CONTRIBUTING.md#local-development-setup). The following commands use pnpm 10 and a compatible Node.js version. Skip the first two if already prepared. Registry access is required for the isolated install; the task itself does not need a network service.

```sh
pnpm install --frozen-lockfile
pnpm build
node docs/reference/vite-plus-run.mjs
```

The [harness](./vite-plus-run.mjs) and its [fixture](./vite-plus-run-fixture.mjs) generate all scratch inputs without untracked prerequisites. The harness exits nonzero on an unexpected status, route, or hash. It prints a fresh, ignored `.omo/issue-4801/run-*` path containing `summary.json` (absolute commands, versions, times, statuses and hashes), the scratch workspace and resolved lockfile, raw `logs/*.stdout` and `logs/*.stderr`, the mutated input fingerprints, and one saved `logs/*.routes.json` per successful trial. These are local evaluation receipts, not CI or release evidence.
