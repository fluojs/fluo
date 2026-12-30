# Vite+ evaluation: keep the standalone checks

<p><strong><kbd>English</kbd></strong> <a href="./vite-plus-evaluation.ko.md"><kbd>한국어</kbd></a></p>

## Decision

Keep `oxlint`, `oxfmt`, and `vitest` in the repository scripts and full and scoped CI plans. Do not add `vite-plus` to the workspace or switch CLI starters, public peers, or release gates. This is a repository-tooling decision for #4799, not a change to the [public Vite and Vitest contract](./toolchain-contract-matrix.md). pnpm, `node --test`, public export TSDoc, typegen, and `tsc` are unaffected.

The comparison ran on December 30, 2026 on Linux x64, Node `24.21.0`, and pnpm `10.4.1` at `ab0cd357b6c8b6e31932ac2a6839c77e4dbabdf1`. It used separate copies of the frozen workspace and independently installed each exact Vite+ version. The workspace resolved Vite `8.2.4`, Vitest `4.1.12`, Oxlint `1.100.0`, and Oxfmt `0.45.0`. Version banners, executable traces, and package manifests distinguished the engine used by a command from the one shipped with Vite+.

| Vite+ | Candidate packages | What blocks substitution |
| --- | --- | --- |
| `1.12.0` | Vite alias `@voidzero-dev/vite-plus-core@8.4.5000`, Vitest `5.1.2`, Oxlint `1.99.0`, Oxfmt `0.84.0` | Explicitly applying the unchanged Oxfmt config flags 10 existing baseline files. A focused Vitest run passes four cases but fails the actual CI selection check: e.g. `901944109_0_0` in the independent collector is `-175939065_0_0` in the emitted report. The packed email tests also pass assertions but fail the selection check. |
| `0.3.3` | Vite alias `@voidzero-dev/vite-plus-core@0.3.3`, Vitest `4.1.11`, Oxlint `1.83.0`, Oxfmt `0.68.0` | Workspace `vp lint` and explicit-config `vp fmt` call the already-installed standalone tools; a matching result there is not bundle equivalence. The bundled formatter flags seven baseline files. Default `vp fmt` cannot load this repository’s `vite.config.ts` because its config loader cannot resolve `packages/vite/src/decorators-plugin.js` from TypeScript source. Focused Vitest selection passes, but full collection from the independent prefix cannot resolve `happy-dom`; the CLI exits `0` without a complete inventory. |
| `0.1.19` | `@voidzero-dev/vite-plus-core@0.1.19`, `@voidzero-dev/vite-plus-test@0.1.19`, Oxlint `1.60.0`, Oxfmt `0.45.0` | The bundled linter rejects configured rules including `jsx-a11y/interactive-supports-focus`. Bundled Oxfmt with explicit config matches the checked baseline and fixture bytes, but the workspace wrapper delegates to the standalone executable and default Vite+ config loading fails as with `0.3.3`. The fork runs through `dist/cli.js`, not the CI preload’s `vitest.mjs` entry, and produces no authenticated selection report. Full collection from the independent prefix has the same `happy-dom` error and exit `0` without a complete inventory. |

Formatting was checked with the existing explicit config and tracked-file scope, then written to isolated TypeScript, CSS, and `package.json` fixtures with a generated-file exclusion. Default `1.12.0` formatting rewrote that excluded file. For 2,075 linted tracked files, bundled Oxlint `1.99.0` matched the baseline's 59 warnings by rule, severity, and span. Bundled `1.83.0` reported 51: it missed eight `eslint(no-unused-private-class-members)` warnings. The injected `debugger` and `==` diagnostics and an injected failing Vitest assertion were negative controls. Matching a single fixture, or leaving standalone tools installed so Vite+ delegates to them, does not establish parity.

The frozen planner and receipt validator recognize standalone `vitest run` or the existing owning scripts. The preload collects and records a separate inventory of `[file, id, fullName]` tuples, and `checkVitestSelection` requires exact equality with the executed cases. Changing the spelling of the command does not migrate that contract. A passing native test summary, equal names, and the same total are insufficient. All runners propagated the failing assertion and no-match filter as exit `1`. All ran the actual `packages` global setup and passed both [packed email consumer tests](../../packages/email/src/node/packed-consumer-typecheck.test.ts); only standalone Vitest and `0.3.3` also passed the selection check. This did not replace the release gate or execute the full suite through Vite+.

All four runners listed the same 891 workspace files by project: 678 `packages`, 16 `examples`, 197 `tooling`, and none in `apps`. With the exact Git `HEAD` in each copy, the full case list had 13,951 entries in standalone Vitest and 8,694 in `1.12.0`. In the Email scope, all runners listed eight files; standalone Vitest, `0.3.3`, and `0.1.19` listed 105 cases, while `1.12.0` listed 90. Some parameterized cases appeared as unexpanded templates in the latter inventory. With `--filesOnly --shard` on `packages`, `1.12.0` listed 170/170/169/169 files, while standalone and the other candidates still listed 678 for each shard. These are listing differences, not proof that the corresponding cases would be skipped during execution. Actual filtered `tooling` runs selected one and three cases in shards `1/2` and `2/2`; their reports were checked independently.

Adding each candidate as a private root dev dependency in a disposable copy and resolving a real pnpm lockfile left both `package.json` and `pnpm-lock.yaml` unclassified under the [existing Changesets dependency classifier](../../tooling/release/changeset-lockfile.mjs). The `1.12.0` and `0.3.3` locks also produced 46 public owners each. That is a result of the classifier for these proposed graphs, not evidence that every package has a consumer-visible fix to release. Do not add an unrelated Changeset or exempt Vite+ from the classifier.

## Reproduce

Use a disposable copy per candidate of the checkout above, including its frozen install, package build outputs, and prepared React typegen. Preserve the exact Git `HEAD` in copies used for dynamic collection: some test modules read it while registering cases. Follow the [contributor setup](../../CONTRIBUTING.md#local-development-setup); install Vite+ into a separate prefix in each copy. The following commands are run from one copy at a time:

```sh
version=1.12.0                  # repeat with 0.3.3 and 0.1.19
prefix="$PWD/.vp-candidate"
mkdir -p "$prefix"
npm install --prefix "$prefix" --no-audit --no-fund --save-exact "vite-plus@$version"
vp="$prefix/node_modules/.bin/vp"
pnpm exec vitest --version
strace -f -e execve "$vp" lint --version
strace -f -e execve "$vp" fmt --version
(cd "$prefix" && "$vp" lint --version && "$vp" fmt --version)
strace -f -e execve "$vp" test list --filesOnly --project tooling
```

Inspect the installed manifests under the prefix as well as the workspace-resolved binaries. In these releases `vp test --version` can start a test run; use `list` with an executable trace instead. Do not count canceled version probes or directory lint scans that match zero files.

Use the same disposable inputs for both sides:

- Run `pnpm exec oxlint -c .oxlintrc.json -f json <tracked-files>` and `"$vp" lint` with the same arguments. Include a linted `tooling/ci/*.ts` fixture with `debugger` and `==` to compare rule, severity, and location, and run `"$prefix/node_modules/.bin/oxlint"` to check the bundled linter without workspace dispatch.
- Run `pnpm format:check` on the prepared workspace. Pass the tracked inputs selected by [`format.mjs`](../../tooling/ci/format.mjs) to `"$vp" fmt --check --config .oxfmtrc.json --no-error-on-unmatched-pattern -- <tracked-files>` and to the prefix’s `oxfmt`; batch the paths as needed. Repeat with `--write` only on disposable copies and compare file bytes and ignored files, then repeat `--check`. Test `"$vp" fmt --check <files>` separately to expose default config differences.
- Compare `pnpm exec vitest list --filesOnly --json` and `"$vp" test list --filesOnly --json`, with and without `--project`, `--shard=1/4` through `--shard=4/4`, and the `packages/email/` filter. Omit `--filesOnly` to collect cases without running them. Use [`buildVerificationPlan`](../../tooling/ci/local-verification.mjs) with `vite.config.ts` and `packages/email/src/node/node.ts` as representative changed paths for full and scoped plans.
- Run each runner with `run --project tooling --maxWorkers=1` against `tooling/governance/vite-compatibility-contract.test.ts` and `tooling/ci/vitest-project-boundaries.test.ts`, including `--shard=1/2` and `--shard=2/2` against those filters. Set `NODE_OPTIONS=--import=<absolute>/tooling/ci/verification-reporter.mjs` and `FLUO_TEST_OBSERVER` to JSON with `directory`, `root`, `vitestFiles: { workspace: [...] }`, and the `shard` when selected. Pass the emitted JSON report to `checkVitestSelection` from [`verification-origin.mjs`](../../tooling/ci/verification-origin.mjs). Repeat with an intentional assertion failure, a no-match filter, and `run --project packages --maxWorkers=1 packages/email/src/node/packed-consumer-typecheck.test.ts`. No report is not success.
- In a separate source copy, put the exact candidate in root `devDependencies`, run `pnpm install --lockfile-only --ignore-scripts --no-frozen-lockfile`, then compare the two manifests and locks with `dependencyInputImpacts` and the base production-input snapshot. Do not run a release.

The execution handoff keeps the original stdout, stderr, selected and emitted case IDs, package locks, and byte samples under `.omo/vp-4799/`. Its plain-text `INDEX` gives absolute file paths, versions, statuses, and commands. Those artifacts are local to the evaluation checkout, not repository inputs or release evidence.
