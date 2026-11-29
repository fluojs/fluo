# Isolated React application comparison

This suite is a scoped exception to the [existing local-only internal and HTTP
benchmarks](../README.md). It compares Fluo with pinned Next.js App Router, React Router
Framework Mode, and TanStack Start builds on the same seeded public listing/detail,
authenticated CRUD, and shell-preserving jukebox journey. The
[EN](../../../docs/guides/react-performance-benchmarks.md) and
[KO](../../../docs/guides/react-performance-benchmarks.ko.md) guides explain what
these comparisons can and cannot establish. This suite does not claim that the
current Fluo reference example already implements the complete product contract.

## Reproduction boundary

The #3992 security update pins source-map-js 1.2.2 separately in all four
application install roots and advances the React Router fixture's Vite from
8.0.3 to 8.0.16. The workspace also resolves brace-expansion 2.x to 2.1.7.
These updated dependency inputs differ from the historical frozen environment
described below. Existing baseline, configuration, raw measurements and
FAIL/INCONCLUSIVE receipts retain their original versions and meaning.
Production build, HTTP and browser correctness checks on this updated graph
are not new performance measurements or a performance PASS.

Install with this suite's isolated `pnpm-lock.yaml`; do not resolve framework versions
from the root workspace or update the lockfile during a timed run. Build linked Fluo
packages from the selected source commit, then build each application using its native
production command. Capture `git rev-parse HEAD`, `git status --short`, the lockfile
SHA-256, exact Node/pnpm/framework/browser versions, commands and exit codes with
every run. An uncommitted worktree is a different build input; retain its patch. Never
use data from a failed correctness journey or a failed production build as timing
evidence.

Production server children run with `NODE_ENV=production` identically for all
four frozen apps; provenance records `environment.serverNodeEnv`. A production
bundle alone does not select the production external React server renderer.
Earlier runs that inherited an unset/development environment remain archived
and do not establish a matched production comparison. Recollect both sides
with the same production environment. The seeded workload, peer versions,
prefetch defaults, repetitions, budgets and all metric definitions remain
unchanged, including post-workload `ps` CPU/RSS snapshots. Development runners
remain separate from this production startup helper.

The shared passive Chromium NetLog observer authenticates missing CDP cancellation
terminals only through a unique exact native source clock and reciprocal lifetime
chain before capture. Original CDP observations remain intact; missing, contradictory
or ambiguous chains remain inconclusive. Native/CDP trace hashes and containment
are checked before evaluation. Logging overhead is included on both matched sides,
not measured separately. The page stays live through throughput and the unchanged
post-workload `ps` CPU/RSS snapshot; budgets, peer defaults and metric meanings do
not change.

### Opt-in exact native lifetime observation

Historical production measurement optionally accepts `nativeLifetime: { "enabled": true,
"python": "/opt/fluo-native-debug/bin/python" }` (under `measurement` in a
`run-gate.mjs` config). Omit it for the unchanged passive NetLog path:
the default never imports, starts, installs or requires Frida/Python.
FA-V3 production requires same-execution integrated native observation.
The FA-V2 timing/native-conformance split below is historical; its native
requirements also apply to FA-V3 production integrated observation.
The mode is `chromium-native-lifetime-v1`, with a retained versioned
symbol/argument/clock schema and agent/host source hashes.

The initial adapter supports only Linux/AArch64 ELF64 little-endian canonical
Playwright revision `1228` **headless_shell**, Chromium `149.0.7827.0`,
SHA-256 `b6f53f7e40c3ad6727cb3a12536026dcd93281e5965923752c8130ed53e5e8c4`,
GNU build ID `afcd146a627911fb30269f995d093903636ed886`.
It checks the executed executable, executable renderer mappings, native ABI
and exact retained symbols/offsets before installing hooks. A version string
alone is insufficient. Full Chromium, other builds/architectures and macOS
are unsupported; Linux evidence does not establish macOS representative support.
The external runtime is Python `3.11.2` executable SHA-256
`304aa87a76ebb13fd22d253ac157f14980ff2cdb23e6274f3b045571405e07dc`,
Frida `17.21.0`, and the exact Python/Frida file identities enforced by the
adapter. Provision that runtime separately in an isolated environment; the
benchmark does not install it or change host signing/attach permissions.

For the retained diagnostic container, verify and execute the opt-in config:

```sh
docker exec fluo-3884-native-debug-20261003 /opt/fluo-native-debug/bin/python --version
docker exec fluo-3884-native-debug-20261003 /opt/fluo-native-debug/bin/python \
  -c 'import frida; print(frida.__version__)'
docker exec fluo-3884-native-debug-20261003 sha256sum \
  /opt/fluo-native-debug/bin/python \
  /benchmark/browsers/chromium_headless_shell-1228/chrome-linux/headless_shell
# Run from an isolated copy of the collector with Linux-installed dependencies.
# Supply a fresh output root and the unchanged frozen config plus measurement.nativeLifetime.
PLAYWRIGHT_BROWSERS_PATH=/benchmark/browsers node src/run-gate.mjs \
  --config /absolute/native-opt-in-config.json --output-dir /absolute/fresh-results
```

Hooks are ready before entry navigation. Only owned browser descendants are
gated; new children get independent hooks before resume, and CDP must prove
their renderer role. PID/process birth, Resource birth and independent native
Loader birth, target/session and request occurrence must form a unique chain
through actual `IdentifiersFactory::RequestId` calls. Native loader pointers
are not CDP `loaderId`s. Only pending records can acquire cancellation from
matching `Cancel` entry, nested `HandleError` entry and both normal returns
strictly before the original CDP cutoff, with authenticated monotonic-clock
units. Actual CDP terminals stay unchanged. Cancellation is
`request-failed`, `canceled:true`, and counts in the existing error-rate
numerator/denominator; no body bytes, CDP status/error code or settled time
are synthesized.

Native events are buffered in host-retained shared memory without per-event IPC. Hook overhead
remains in measured work; setup/drain and separate observer costs are retained,
not separately measured or subtracted. Drain happens before BrowserServer
close but after unchanged throughput and `ps` samples, without moving the
original request cutoff. Raw native events, CDP ledger, coverage, schema/source
hashes, host logs and cleanup receipts remain in each fresh output root and
are authenticated and replayed by `verifyTraceFiles`, including warmups and
combined production/development sources.

For final #3879 acceptance, the operator's 2026-10-06
`whole_product_numeric_acceptance=apply` decision makes original numerical
FAIL/INCONCLUSIVE disclosed, nonblocking diagnostics in both BEFORE and AFTER.
Keep every original absolute budget, peer band, observed min/max decision,
profile, workload, pinned peer and raw verdict; never relabel them PASS.
Source/environment/method authentication, complete inventory, valid available
metrics, quality, correctness, stability and ownership/cleanup still block.
Fluo measured and warmup error rates must remain zero in both phases.
Existing FA-V2/FA-V3 evaluators retain their original numerical verdicts.
Authenticated historical evidence retains its original collector/evaluator
head and file hashes, with explicit seam equivalence and limits; it is not
a fresh measurement of the integrated product. Do not recollect or optimize
solely to turn those numerical diagnostics green.

Each owned Frida session and child gate remain resident until
that process exits naturally. Original observer hooks stop at drain without
changing a resuming exec child's gate. Final close cleans remaining sessions;
session detach/unload follows process exit, never precedes
BrowserServer close. Resident memory/runtime overhead stays
included, without subtraction. An eternalized inert script per session prevents live-agent unload when
failed/aborted preparation forces bounded observer-child termination.
Transport schema v2 retains an append-only memfd journal for each
PID/starttime/exec epoch. The host acquires and verifies its descriptor before
acknowledging hooks readiness or gated resume. The 500000 fixed-width records
never wrap: the native writer publishes each payload with AArch64 release
ordering, and the host reads markers with acquire ordering. Attempted/committed
counts, sequence markers, drops, native callback and invocation counts, ownership
and the original binary header/records remain in hashed raw evidence. Missing
ownership, an interrupted publication/callback, overflow or an incomplete call
cannot become complete by recomputing hashes.

Retired images are read from the retained mapping, without RPC to a destroyed
script. A live interval must cover the original cutoff; an earlier retired
interval requires authenticated detach plus a birth-bound normal status.
The early browser lifecycle observer may retain a separate zombie `/proc` status
witness; it never replaces a missing pidfd status or treats a signal to a zombie
as its cause.
When that witness is unavailable, only the authenticated owned browser/zygote
parent's actual `waitpid`/`wait4` normal return can supply an independent raw
reap status. Its pre-call kernel PID/starttime/parent, original stat, return PID,
status and observer sequence are retained. A NULL wait
status destination remains NULL; a separate birth-bound zombie `stat` exit-code
field captured before the actual reap may supply status, without rewriting
either the wait result or pidfd status. Raw SIGTERM 15 is admitted for an
earlier retirement only with its own complete pre-cutoff Chromium normal
termination caller/return chain and successful live-target send. It stays 15;
missing pidfd status stays missing. This proof does not borrow or backdate
`graceful-close` and is separate from the existing post-close shutdown proof.
Successful gated exec retains distinct old/new histories and
requires successor readiness before resume; failed exec cannot close the old
epoch. Unknown roles/status, crashes and unproved transitions stay inconclusive.
Neither the production COOP first navigation nor the capture boundary changes.
Nonempty retirement is also checked in a separately labeled two-document
correctness fixture, never a preliminary navigation in a measured cohort.
Journal mappings, native writer/callback accounting and lifecycle observation
costs remain included. Correctness evidence is not a paired performance verdict.

The Python host retains pidfd exit subscriptions through BrowserServer termination
and then finalizes the original-cutoff
evidence. Main exit/error/disconnect and owned descendant wait statuses are
retained even on failure. Known abnormal exits are rejected before NetLog parsing;
Python exit 0 or successful detach is not browser health. A reaped descendant's
unavailable wait status remains missing, not zero, so main exit 0 does not prove
every descendant exited normally.
Separate post-drain shutdown observation classifies raw status 15 as intentional
only when the authenticated Chromium main's normal-shutdown caller, live owned
target PID/start identity, successful SIGTERM send, explicit-close ordering and
normal main exit all agree. Its IPC/setup cost is not subtracted. Zombie targets,
failed sends, missing callers, unknown causes and other abnormal exits are not
admitted; status 15 and missing statuses are never rewritten to zero.

Unsupported identity, late attach, partial hooks, drops, incomplete returns,
transport/script errors, unproven renderer retirement, ambiguous reuse,
unverified child role or worker target coverage produce unavailable/inconclusive
evidence, never fallback coverage or invented cancellation. Observer sessions,
listeners and children are closed with bounded event-based waits on success,
failure, timeout and abort; cleanup failures remain recorded. Worker/service-worker
paths are not supported by the frame adapter. The two earlier canonical headless
diagnostics had no unresolved pending requests: their 36 already-canceled
bindings demonstrate viability, not missing-terminal integration or performance
acceptance. Focused runtime checks likewise do not replace identical-collector
before/after recollection across four frameworks/profiles, five samples/two
warmups or original budgets/statistics. The amended local representative pair
uses the explicit isolated Linux boundary below; macOS native observation
remains unsupported.
Historical fail/inconclusive receipts remain unchanged.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --dir tooling/benchmarks/react-app-comparison --ignore-workspace install --frozen-lockfile
for app in fluo next react-router tanstack-start; do
  pnpm --dir "tooling/benchmarks/react-app-comparison/apps/$app" --ignore-workspace install --frozen-lockfile
done
pnpm --dir tooling/benchmarks/react-app-comparison --ignore-workspace build
pnpm --dir tooling/benchmarks/react-app-comparison --ignore-workspace typecheck
pnpm --dir tooling/benchmarks/react-app-comparison --ignore-workspace test:smoke
node tooling/benchmarks/react-app-comparison/src/run-gate.mjs \
  --config tooling/benchmarks/react-app-comparison/config/representative.json \
  --output-dir tooling/benchmarks/react-app-comparison/results/<head-sha> \
  --mode discovery --historical-replay
```

`--mode discovery` records the first honest measurement before optimization. Its
`verdict.json` still contains the actual `fail` or `inconclusive` performance
verdict; exit status zero means only that the four-app correctness runs completed
and raw traces were retained. Omit the flag for the representative regression
gate: a `fail` or `inconclusive` verdict then exits nonzero. Never use discovery
mode in the representative CI workflow or describe discovery's exit status as
a performance PASS.
The command above reproduces the historical method. FA-V3 production collection
uses the explicit derived integrated/kind/phase config described below; the unchanged
tracked config alone is not a versioned acceptance invocation.
Keep each invocation in a fresh `results/<head-sha>/discovery/` or
`results/<head-sha>/regression/` directory. The gate rejects nonempty output
directories so a failed retry cannot reuse an older receipt.

For #3885's **server-only before/after assessment**, coordinate an exclusive
representative-host window first, then use the same frozen builds and four
production apps with `node src/run-server-only.mjs --config <frozen-FA-V3-integrated-config> --output-dir
results/$(git rev-parse HEAD)/before` (or `after` on the verified new head).
This runs the existing seeded production journeys with the frozen four profiles,
two warmups, five independent runs per app and alternating order, but **does
not run development edits or use client metrics in its decision**. `server-verdict.json`
filters the selected version's evaluator to cold/warm TTFB, throughput, error rate,
CPU, and RSS; all raw production observations, quality failures, exact browser
version and environment remain in per-run `traces/`. Its verdict applies only
to this server subset, not the 22-metric product gate. Browser
`shellArrivalMs` is first-contentful-paint, so a separately gated direct
HTTP socket proves shell delivery rather than silently renaming that metric.
Each profile also records two warmups and five direct Node loopback socket
samples of the same built Fluo public listing in `<profile>-socket.json`:
first body byte and identifiable shell marker are measured independently.
These socket samples do **not** inherit the browser's tablet CPU/network
emulation and have no invented numeric SLA.
The runner fingerprints tracked and untracked source inputs, the isolated and
root lockfiles, the four app build trees and directly linked Fluo build trees.
It emits per-slot correctness/measurement and completed-trace events so an
interrupted profile can be located without treating partial traces as a receipt.
SIGINT/SIGTERM cancels the pending measurement and reaps all owned server
groups before writing a nonpassing verdict. A 15-minute per-profile execution
deadline aborts a stalled measurement; it is an operational runner deadline,
not a new performance or slow-client SLA. A forced coordinator/runner SIGKILL
cannot execute JavaScript cleanup: inspect and reap any proven owned detached
groups before another run. A dirty-source fingerprint never proves an untouched
historical baseline or a later committed head.
For short coordinated windows, append `--profile desktop-native` (or another
frozen profile name) and use a fresh profile-specific output root. This preserves
the full two-warmup/five-run alternating workload for that profile. The verdict
still evaluates the unchanged four-profile baseline: a single-profile receipt
cannot pass the server subset. Aggregate only complete profile receipts whose
source, build and lockfile fingerprints match, retaining each original root
and checking all raw trace paths under the common exact-head result root.
`src/buffered-memory.mjs` separately probes buffered body sizes/concurrency
under the same exclusive window: pass `--body-bytes`, `--concurrency` and
`--output results/<head-sha>/<window>/<case>.json`. The reported RSS and
array-buffer peaks are process observations, not an adapter output limit;
the chunk-plus-result value describes the temporary two-copy collection
mechanism, not a measured whole-process ceiling.

The PR workflow runs `test:smoke` for suite changes after the isolated frozen install
and a root build within the existing 16-task catalog's conditional `static` task;
HTTP comparison retains its separate `isolated-benchmark` selector. It is a correctness and deterministic size/request-count gate, not
one noisy shared-runner performance sample. A separate representative-environment
workflow runs repeated profile measurements. A genuine failed measurement must remain
a failed gate; unknown or noisy data has an inconclusive verdict, never `pass`.
The existing GitHub representative workflow requires a provisioned `self-hosted, macOS, ARM64,
react-app-performance-m4-pro` runner. Without that runner, its GitHub dispatch
cannot be claimed as executed; local results must identify the actual host.
The runner starts built production servers with exact ready events, keeps raw
trace files under the supplied `results/` directory, then combines all four
profile receipts through `src/gate.mjs`. A single profile is not a gate pass.

### Explicit isolated Linux representative pair

The amended local #3884/#3885 pair uses one OrbStack Linux ARM64 environment
on the Apple M4 Pro host: kernel `7.0.14-orbstack-00380-ga7e0a2dc9535`,
12 logical CPUs and 8392974336 bytes of VM memory, image reference
`fluo-verification:sha256-81a185cd17d652f2d9fe7dbbaad1647262d17094e49eac533e7de30d2b37293e`
and actual immutable image ID
`sha256:f240abbe0c9fadb08df3b4f8b409111f5fd87733dfade0c69d6dfd839682d56b`.
Container CPU quota/period/nanoCPUs, memory/swap limits are zero and cpuset is
empty. These mean shared VM capacity, **not** a dedicated 12-CPU reservation.
Actual Node is `v24.21.0`; historical macOS observations used Node `24.20.0`.
`baseline.json` retains those historical facts and is not rewritten or paired
with Linux numbers.

This mode is explicitly opt-in. Keep `config/representative.json` unchanged;
make an isolated invocation config with
`measurement.methodVersion: "FA-V3"`, `measurement.measurementPurpose: "integrated"`,
`measurement.measurementKind: "production"`, a frozen nonempty `measurement.pairId`,
`measurement.pairPhase: "before"` or `"after"`, and
`measurement.nativeLifetime: { enabled: true, python: "/opt/fluo-native-debug/bin/python" }`.
For direct `measure.mjs`, put `nativeLifetime` at the config root instead.
The already-provisioned running container must see the current collector source,
config and fresh output paths, the existing Linux SDK and the canonical browser.
No Docker socket mount, permission change, install or browser rebuild is needed
by the launcher. Python/Frida were provisioned after image creation and are
authenticated separately, not inferred from the image ID.

Run the launcher **on the host**, substituting real paths visible inside the
selected running container:

```sh
node tooling/benchmarks/react-app-comparison/src/run-gate.mjs \
  --isolated-container fluo-3884-native-debug-20261003 \
  --config <isolated-config.json> --output-dir <fresh-suite-output> \
  --mode discovery
# For the after invocation, also require the before receipt's immutable hash:
# --environment-identity <before-environmentBinding.identitySha256>
# --environment-config-identity <before-environmentBinding.configSha256>
```

`measure.mjs --config <config> --output <receipt>` accepts the same
`--isolated-container` and both pair identity flags for focused invocation.
Pair comparison requires the environment and configuration hashes together;
matching tools with different frozen settings is rejected except for the
authenticated directional Fluo React-edit relation below. For that alternative,
also pass `--environment-before-record <original-before-environment.json>` and
`--environment-before-root <original-before-output-root>`. The collector authenticates
the original record before importing its unchanged bytes into the after output.
The flags alone do not authorize a config difference.
Capture the before side with `--react-edit-pair-source` when preparing this
unequal-config comparison. `run-gate.mjs` forwards that intent to development
children, not production-only children. The after side requires source proof
automatically when its authenticated before record has a different edit descriptor.
Ordinary isolated captures and exact-config pairs without this opt-in do not
require the historical source anchors or a production build for a dev-only run.
The internal `--isolated-guest` stdin transport is owned by the host launcher;
prepared environment JSON and caller-supplied image/version strings are not
observation inputs. The host actually runs Docker inspect/info against the selected
running container and rechecks container/VM/allocation after execution. The guest
cross-checks its hostname, kernel, CPUs/memory and cgroup allocation and measures
Node, pnpm, Playwright/TypeScript SDK, actual headless executable, external
Python/Frida files and observer schema/source hashes. Executable/source/allocation
bindings are revalidated around each sample.

Each fresh invocation retains `environment-<invocationId>.json` inside its output
root. Its byte digest, immutable `identitySha256`, separate `configSha256` and
invocation identity propagate through production/development/warmup samples,
combined source bindings, receipt provenance and aggregate provenance.
`verifyEnvironmentBinding`, `verifyMeasurementEnvironment` and `verifyTraceFiles`
reject missing/mismatched bindings, changed bytes, escaped realpaths, config/run
reuse and inconsistent combined sources. Missing observation exits nonzero rather
than synthesizing evidence. Run-specific PID/container instance/timestamps and
CPU samples are separate from immutable before/after comparison identity;
source provenance still identifies each runtime being compared. Comparable
identity uses content hashes rather than executable/SDK/collector absolute paths;
the actual paths and file bindings remain in `guestEvidence.guest` and the original
config remains in `configurationEvidence`. Product commit/build differences stay
in provenance, not in the comparable environment hash. Config locators under the
observed product root or framework development cwd normalize to root labels, and
the separately authenticated Python locator is excluded from comparable config.
Relocating before/after worktree/build roots therefore preserves comparability;
changing tool/collector content, allocation or frozen measurement settings does not.

The only unequal-config development pair is before product
`8a09eb8d216e555b97760a86539dea31e79c86a8` with Fluo
`src/document.ts` / `reload:true`, versus reviewed final product
`f9f5ac6722957cbe2752b9959e657a46594c0a1b` (or its source-verified implementation
descendant) with `src/catalog-destination.tsx` / `reload:false`.
Both replace `Editor login` once with `Editor login changed` on `/login`, observe
the same visible `h1`, and restore the exact source bytes. Only
`/dev/fluo/edits/react-edit/file` and `/dev/fluo/edits/react-edit/reload`
may differ in that direction in addition to the authenticated versioned
before-to-after phase transition; all other fields and peers remain identical.
The original representative config hashes are respectively
`b7e8cfc2c53a57006197357542b6831b9ccb58835297ee01e22a7a1afc5a5b5d` and
`a48953e1f5825e26afc5865a5177af988619bdceebec801cf8b4025b1a2fad73`;
each invocation and derived profile retains its own full exact config/hash.
The relation authenticates both contained original records, source blobs/head
lineage, actual build/dependency identities and final collector closure.
Production-only comparisons permit only the authenticated versioned phase transition,
with all other config fields identical. Aggregate, profile,
development, warmup and combined replay must retain their distinct invocation
bindings and relation evidence; an aggregate relation is not a shared derived hash.

Before completion is a changed marker in a new main-frame document
(`reload-to-visible`); final completion requires the correlated component update
and changed marker in the same document (`hmr-to-visible`). Observers subscribe
before the source edit. Fallback document replacement is recorded as fallback,
not HMR, and cannot satisfy the selected HMR alternative. Raw edit evidence
retains initial/final visible markers, document tokens, exact HMR socket/update
identity and original/edited/restored bytes and hashes.
This product-native comparison was selected by the lead on best judgment after
the unanswered question expired, not by an affirmative user choice or waiver.
Merge base `942f673d34d58a9093d7012253913aec9143ff45` and final upstream
`f3e699047bfa51bbb69d9abeb2717eeb9e1871b0` include CLI/HTTP/React typegen,
background-form, navigation, store and provider changes. Product-level gains
cannot be attributed solely to #3884 or a same-upstream single optimization.
Narrow relation/runtime checks are not performance acceptance: the full fresh
four-framework/four-profile pair, two warmups/five alternating samples, original
budgets and versioned FA-V3 decisions, exact-head reviews and final GitHub CI remain required.

Schedule exclusive timing windows for the pair, including all four frameworks,
with the same actual toolchain/browser/observer/config/resources and final
collector. CPU-counter snapshots over entry-navigation through the unchanged
post-throughput `ps` boundary record actual generator CPU, ambient VM busy
percentage and idle CPU equivalents; development records its existing cold-ready
and edit-to-visible windows. They do not replace server CPU/RSS metrics, subtract
observer overhead or introduce an acceptance budget. VM idle capacity is a
measured observation, not proof of exclusivity; coordinate other timing work
before starting. Preserve five samples/two warmups, all profiles, alternating
order, budgets, versioned FA-V3 decisions and every historical fail/inconclusive.
Small runtime/replay checks establish the boundary, not full performance acceptance,
cross-platform parity, macOS support or physical-device verification. Ordinary
CI/default/macOS invocations remain unchanged and require no Docker/Python/Frida.

## Frozen decision policy

### FA-V3 same-execution production acceptance

New production acceptance sets `methodVersion: "FA-V3"`,
`measurementPurpose: "integrated"` and `measurementKind: "production"`.
Use the existing CLI and an explicitly enabled provisioned native observer;
never a separate native counterpart. `evaluateAcceptedEvidence` and
`evaluateAcceptedServerEvidence` authenticate the same run's method/config,
product, environment, pair/phase, ordered warmup/measured inventory, raw CPU,
request cutoff and canonical native raw/schema/host receipts before evaluation
or the six-server-metric filter. Metricless quality failures remain visible.
The existing FA-V2 observed min/max formulas and exact decimal equality apply,
without a new MAD/spread veto, tolerance, budget or sample-selection rule.
FA-V2/unversioned captures retain their historical meaning and cannot be reused.

Active FA-V3 separates observed peer performance from collection quality.
A fully observed, authenticated same-execution peer cancellation/error remains
in raw evidence and computed peer `errorRate`; a positive peer rate alone is
not a metricless measurement-quality failure. Fluo `errorRate` must be zero in
both measured and warmup runs; original Fluo absolute/errorRate budgets and
peer numeric comparisons remain active. Failed correctness, unavailable/missing
terminals/native hooks/schema/coverage, `qualityFailures`, ownership/cleanup
failures and quality INCONCLUSIVE cannot pass in either phase. Do not guess or borrow terminals, remove
samples, subtract observer cost or change peer defaults, budgets, workload,
profiles, repetitions, binary/source/environment or statistics. Preserve FA-V2's
historical quality classification and prior raw/verdicts; replay cannot be
relabeled as a fresh acceptance PASS. Preserve authenticated canonical historical
before/final evidence under the numerical policy below; fresh current-head
integrated correctness, all three exact-head reviews and full GitHub CI remain gates.

For each fresh before/final cohort, derive the unchanged representative config,
set a common nonempty `pairId` and explicit `pairPhase: "before"` / `"after"`,
and freeze each full config/source/build/environment identity separately.
Use the explicit isolated Linux representative invocation above for the full client suite.
The Linux server-only command below reproduces production server evidence.
Full-suite `run-gate.mjs` also collects fresh development timing with
`measurementKind: "development"`, `measurementPurpose: "timing"` and
`nativeLifetime: { enabled: false }`.
It authenticates kind, purpose, phase and shared tools/source identity before
merging; production terminals/metrics never become dev evidence. RE-A01's
client-owned source-edit authentication remains required, not bypassed.

The canonical agent uses CModule request callbacks for all seven hooks,
independent Resource/Loader births, stable invocation frames and per-thread
parent chains. The 124-byte payload/128-byte stride/512-byte header/500000-event
journal retains native release/acquire publication and all drop/failure/ownership
checks. Source hashes are taken from the actual canonical agent/host/collector,
not private candidates or transformed decoders. Signal entry must precede target
exit/reap; a successful normal sender return may be observed later. Raw NULL,
missing statuses and SIGTERM 15 remain unchanged. Partial hooks/coverage,
missing returns, cutoff drift, foreign evidence or cleanup failure are unavailable
or INCONCLUSIVE, not success. Observer/setup/drain cost is not subtracted.
Default disabled collection requires no Python/Frida; macOS native support is
unsupported. Development/HMR and original browser/readiness/throughput/CPU
boundaries, all budgets, four frameworks/profiles and 2 warmups/5 independent
alternating samples with workload 200/8 remain unchanged.

Provisioned SDK checks live in `tests/native-sdk/`: compile `fixture.c` as
`headless_shell` on Linux ARM64, run `run-fixture.py <fresh-output-root>`
with the pinned Python, then `node verify-fixture.mjs <fresh-output-root>`.
These use the canonical agent and decoder for 65-level nesting, real pthread
interleaving, publication/accounting, pointer reuse, failure and retirement.
The old private 65-level bridge exit-1 finding remains preserved, not made green.
`qualify-browser.mjs <prepared-root>` and its independent `--verify` run
bind the new canonical source closure to the original Next 2-warmup/1-measured
prefix in the prepared guest; preserve all raw artifacts and original exits.
These finite checks prove mechanism qualification, not before/final performance
PASS, socket/lifecycle/buffered acceptance, issue closure or final-head reviews.
Fresh paired fixed-cycle gates, independent exact-head reviews and GitHub CI
remain later stages.

### FA-V2 acceptance migration

**Historical method.** This section preserves FA-V2's purpose split and commands.
FA-V3 above supersedes only separate production timing/native-conformance
acceptance. The min/max formulas, decimal equality, CPU units and budgets remain.

FA-V2 changes acceptance meaning, not numeric budgets or product behavior.
`baseline.json` remains unchanged. Its median/spread/MAD vetoes are historical
replay only: `evaluatePerformance(..., "historical-v1")`, `evaluateEvidence`,
`evaluateServerEvidence`, or CLI `--historical-replay`. Archived FAIL/
INCONCLUSIVE receipts cannot be relabeled or reused as FA-V2 acceptance.

Acceptance authenticates the exact rotating plan, not just sample counts:
cycles 1-2 are warmups, cycles 3-7 are measured, and each cycle retains all
four framework slots in order. Receipts and raw/combined traces bind `warmup`,
`cycle`, `slot`, run/profile/cache/framework identity and the raw device/URL.
Moving a low-valued warmup into measured evidence fails even when both purposes
are swapped consistently and all original raw files/config hashes are retained.

Production journeys (including actions/status/selectors), interactions and
throughput (including `/products/sku-42`, 200 requests and concurrency 8) must
equal the approved `config/representative.json.measurement` descriptor.
Its production-only SHA-256 is
`b8d8a51b4b40660c796d952a5af3a066dc2c5837a33841e5556c5d050cedc119`
and is bound into method receipts. A consistently altered or rehashed endpoint,
route or action across purposes/phases does not establish approved workload.
Purpose/phase/root and independently authenticated source-bound development
edit differences do not change this production descriptor. These guards do not
resolve missing timing/native pairs or the known Next terminal coverage gap.

Use every one of five independent observations. L/U are observed min/max,
B the original absolute budget, and b the original peer band. All three peers
are required:

| Comparison | PASS | FAIL |
| --- | --- | --- |
| Upper absolute | U_F <= B | L_F > B |
| Throughput absolute | L_F >= B | U_F < B |
| Upper peer | U_F <= b * L_peer | L_F > b * U_peer |
| Throughput peer | b * L_F >= U_peer | b * U_F < L_peer |

Boundary crossing is INCONCLUSIVE; equality and zero use exact decimal
comparison without tolerance widening. MAD/spread remain diagnostics, not
independent vetoes, and cannot hide proven budget failures. The old separate
repeatability veto is lost. Observed extrema are not confidence intervals,
future-population bounds or statistical guarantees. No samples are removed.
Missing/invalid/duplicate/quality/correctness/authentication failures cannot
pass. Keep 200 requests/concurrency 8, five measured/two warmups, alternating
order, four frameworks/four profiles, all 22 client and six server metrics and
every numeric budget/band, peer version and cache/prefetch default.

Derive separate configs with `measurement.methodVersion: "FA-V2"`,
`measurement.measurementPurpose: "timing"` or `"native-conformance"`,
the same nonempty `measurement.pairId`, and `measurement.pairPhase: "before"`
or `"after"`. Timing requires `nativeLifetime: { enabled: false }`; native
conformance requires `{ enabled: true, python: "/absolute/provisioned/python" }`.
This purpose is distinct from cache `native`/`matched-cache` and execution
`discovery`/`regression`. Timing retains CDP/React readiness, passive NetLog
authentication, request cutoff and browser lifetime through throughput/server
sampling without Frida. Native conformance retains original ownership,
coverage, journals, retirement, raw exits and cleanup with the same
product/build/stimuli/repetitions but separate config/execution identities.
Native performance values never enter timing verdicts; terminals cannot be
borrowed across executions. Native conformance alone is not performance PASS.

`evaluateAcceptedEvidence(baseline, timingReceipts, commonOutputRoot,
nativeReceipts)` requires both purposes; `evaluateAcceptedServerEvidence`
filters the original six server metrics. `evaluateAcceptedPair` and
`evaluateAcceptedServerPair` additionally authenticate fresh before/after.
Retain original configs, raw traces and environment bindings under the common
root. Runner `--native-receipts <JSON>` takes a JSON array of matching receipt
paths. Use `--trace-root <common-root>` for sibling purpose directories.
Full-suite `<profile>.json` preserves the merged production/development receipt
and original source traces. Without counterparts timing
collection reports INCONCLUSIVE. Normal gate CLI rejects unversioned evidence.
Method tests do not prove pair PASS; fresh frozen pairs, independent reviews
and full GitHub CI remain required.

Client adoption preserves the approved RE-A01 source-bound React-edit relation:
before `src/document.ts`/`reload:true` versus after
`src/catalog-destination.tsx`/`reload:false`, with exactly the same
from/to/path/selector/expectedText and no other field changes. Full config,
source/build and edit-source hashes remain separate and authenticated, never
converted to one alias. `pairStimuliComparison` only identifies that development
relation; it does not authenticate or accept it. The aggregate must invoke the
existing client `authenticateReactEditPair` on both original environment bindings
and retain its source-bound evidence. Missing verifier/proof fails closed.
Server-only production comparisons require identical stimuli. Timing/native
counterparts within each product still require identical stimuli, including the
actual React-edit descriptor; the cross-product exception cannot be borrowed
for purpose pairing.
The client verifier authenticates the same FA-V2 method, pair ID and purpose
and only the before-to-after phase transition, retaining original source proof
and relation replay. Production permits that phase transition only, not the dev
edit exception. Keep `pairPhase` in each original full config/hash. Freeze separate
before/after config identities, not a shared hash alias.

CPU is the configured SERVER PID post-workload lifetime average on one logical
CPU: `100 * (utime + stime) / CLK_TCK /
(uptimeSeconds - starttime / CLK_TCK)`. Authenticate/replay original
`/proc/<pid>/stat`, a second birth/counter check, `/proc/uptime`,
`getconf CLK_TCK` and retained raw `ps`. RSS stays the `ps` snapshot in bytes.
No display rounding, client CPU, request-window substitution or logical-core
division is permitted; the original 85% budget remains. Tick/birth quantization
and 0.01-second uptime resolution stay explicit: unrounded arithmetic does not
create continuous-time precision. Generator headroom remains diagnostic.

Passive NetLog does not guarantee missing CDP terminals are resolved. Actual
Next RSC requests without ExtraInfo have been observed with renderer/native
millisecond mismatch and absent `ResourceFinish`, despite complete tracing.
Same-URL native chains do not prove ownership. The exact classifier remains
unchanged: no clock window/nearest URL, guessed cancellation, peer prefetch edit
or borrowed native-conformance terminal. Pending timing remains a quality
blocker.
Chromium's Blink InspectorId/CDP request ID and renderer-generated network
request ID are separate identity spaces. The reviewed `ResourceLoader::Dispose`
GC prefinalizer can bypass `HandleError`/`DidFailLoading` and detach the URLLoader
client, so complete tracing does not imply terminal callback coverage. This is
a source coverage counterexample, not a diagnosis of an actual pending request.

### Explicit Linux server-only invocation

The observer/runtime/journal requirements below govern FA-V3 production
`integrated`. Historical FA-V2 timing excludes Python/Frida. FA-V3 development
uses `measurementKind: "development"`, purpose `"timing"` and
`nativeLifetime.enabled: false`, preserving non-invasive HMR and separate source
bindings. Update `pairPhase` to `"after"` for the final-runtime config; retain
each original before/after config identity.

The historical macOS ARM64 Apple M4 Pro baseline, including Node 24.20.0,
remains unchanged. The existing representative GitHub workflow still requires
`self-hosted, macOS, ARM64, react-app-performance-m4-pro`; it does not dispatch
this Linux path. Ordinary CI/macOS invocations keep the default disabled native
lifetime observer and do not require Docker, Python or Frida.

#3885's new representative path explicitly selects a running Linux ARM64
container on the same Apple M4 Pro host: OrbStack kernel
`7.0.14-orbstack-00380-ga7e0a2dc9535`, image reference
`fluo-verification:sha256-81a185cd17d652f2d9fe7dbbaad1647262d17094e49eac533e7de30d2b37293e`,
actual image ID
`sha256:f240abbe0c9fadb08df3b4f8b409111f5fd87733dfade0c69d6dfd839682d56b`,
Node `v24.21.0`/V8 `13.6.233.17-node.53`, 12 logical CPUs and
8,392,974,336 bytes of shared VM memory, without an additional per-container
CPU quota, cpuset or memory limit. These are observed shared capacity, not a
dedicated reservation. Coordinate an exclusive timing window before invoking it.
The environment choice was lead best judgment after an unanswered question,
not an affirmative user selection or a budget waiver.

Prepare the dependencies and production builds separately in that environment.
The selected container must see the checkout at the same absolute path, with
the actual provisioned SDK and browser available to that checkout. Derive a
local config from the unchanged tracked defaults, explicitly enabling the
observer with the provisioned absolute Python path:

```sh
# From the suite directory; replace the Python locator with the actual provisioned path.
node --input-type=module -e '
import { mkdir, readFile, writeFile } from "node:fs/promises";
const config = JSON.parse(await readFile("config/representative.json", "utf8"));
config.measurement.nativeLifetime = { enabled: true, python: process.argv[1] };
config.measurement.methodVersion = "FA-V3";
config.measurement.measurementPurpose = "integrated";
config.measurement.measurementKind = "production";
config.measurement.pairId = "replace-with-frozen-pair-id";
config.measurement.pairPhase = "before";
await mkdir("../../../.omo/verification/issue-3885", { recursive: true });
await writeFile("../../../.omo/verification/issue-3885/server-environment-config.json",
  JSON.stringify(config, null, 2) + "\n");
' /absolute/provisioned/python
node src/run-server-only.mjs \
  --config ../../../.omo/verification/issue-3885/server-environment-config.json \
  --output-dir "$(pwd)/results/$(git rev-parse HEAD)/before" \
  --isolated-container <running-container>
```

The host launcher observes actual Docker info/inspect, selects that running
container and transports a fresh invocation to its Node executable. The guest
authenticates OS/kernel, image/allocation, Node and pnpm executables,
Playwright/TypeScript SDK implementations, the actually launched browser,
Python/Frida executable/dependency hashes, collector/observer bytes and cgroup
allocation. Provisioning after image creation is authenticated separately from
the image ID. An environment JSON supplied as preparation metadata is not a
live invocation. Missing, mismatched, unsupported or tampered bindings cannot
pass collection or server evaluation.

`chromium-native-lifetime-v1` is opt-in, supported only for Linux ARM64
revision 1228 `headless_shell` `149.0.7827.0`, binary SHA-256
`b6f53f7e40c3ad6727cb3a12536026dcd93281e5965923752c8130ed53e5e8c4`,
build ID `afcd146a627911fb30269f995d093903636ed886`, ELF64-LE-AArch64,
Python `3.11.2` and Frida `17.21.0` with the frozen runtime hashes and
versioned hook/agent/host schema. An unsupported host, including macOS for this
native observer, is unavailable/nonzero/inconclusive when requested; it is
not a fallback native PASS.

Transport schema v2 retains an append-only memfd journal for each
PID/starttime/exec epoch. The host acquires and verifies its descriptor before
acknowledging hooks readiness or gated resume. The 500000 fixed-width records
never wrap: the native writer publishes each payload with AArch64 release
ordering, and the host reads markers with acquire ordering. Attempted/committed
counts, sequence markers, drops, native callback and invocation counts, ownership
and the original binary header/records remain in hashed raw evidence. Missing
ownership, an interrupted publication/callback, overflow or an incomplete call
cannot become complete by recomputing hashes.

Retired images are read from the retained mapping, without RPC to a destroyed
script. A live interval must cover the original cutoff; an earlier retired
interval requires authenticated detach plus a birth-bound normal status.
The early browser lifecycle observer may retain a separate zombie `/proc` status
witness; it never replaces a missing pidfd status or treats a signal to a zombie
as its cause.
When that witness is unavailable, only the authenticated owned browser/zygote
parent's actual `waitpid`/`wait4` normal return can supply an independent raw
reap status. Its pre-call kernel PID/starttime/parent, original stat, return PID,
status and observer sequence are retained. A NULL wait
status destination remains NULL; a separate birth-bound zombie `stat` exit-code
field captured before the actual reap may supply status, without rewriting
either the wait result or pidfd status. Raw SIGTERM 15 is admitted for an
earlier retirement only with its own complete pre-cutoff Chromium normal
termination caller/return chain and successful live-target send. It stays 15;
missing pidfd status stays missing. This proof does not borrow or backdate
`graceful-close` and is separate from the existing post-close shutdown proof.
Successful gated exec retains distinct old/new histories and
requires successor readiness before resume; failed exec cannot close the old
epoch. Unknown roles/status, crashes and unproved transitions stay inconclusive.
Neither the production COOP first navigation nor the capture boundary changes.
Nonempty retirement is also checked in a separately labeled two-document
correctness fixture, never a preliminary navigation in a measured cohort.
Journal mappings, native writer/callback accounting and lifecycle observation
costs remain included. Correctness evidence is not a paired performance verdict.

The common production observer drains/stops request hooks at the original cutoff
but retains child gating, Frida sessions/agents and pidfd exit subscriptions
through natural owned-process exit. Release does not change a resuming exec
child's gate; final close cleans up any remaining sessions. Live-agent detach/unload does
not precede BrowserServer close. An eternalized inert script prevents live-agent
unload if failed/aborted preparation forces bounded observer-child termination.
Resident memory/runtime and post-drain shutdown IPC costs are not subtracted.
Main exit/error/disconnect and available descendant wait statuses remain raw
evidence; known abnormal exits are rejected before NetLog parsing. Reaped statuses
stay missing, not zero; Python exit 0 or main exit 0 does not prove every
descendant exited normally. For post-close shutdown, raw status 15 is classified as intentional only when
the authenticated Chromium normal-shutdown caller, live owned target PID/start
identity, successful SIGTERM send, explicit-close ordering and normal main exit
all agree. Zombie targets, failed sends, missing callers and unknown causes are
not admitted; status 15 and missing statuses are never rewritten to zero.

Retain `provenance.json`, each `environment-<invocation>.json`, profile configs,
receipts, production/warmup raw traces, native artifacts, socket observations
and `server-verdict.json` together. Runner and profile receipts bind the same
actual environment identity; socket samples retain the runner binding and
passive headroom alongside their separate loopback semantics. Production raw
traces retain passive generator/ambient CPU headroom without changing the
original browser cutoff, throughput, post-throughput `ps` CPU/RSS sampling
or lifecycle. Buffered body-size/concurrency evidence remains a separate
experiment, not a seventh server metric.

For FA-V3 final-runtime `after`, preserve the before environment identity but
freeze the after configuration identity separately: `pairPhase` changes the
full config hash. Do not use a before config hash as an after alias. Historical
same-config replay retains the original two-before-ID comparison:

```sh
node src/run-server-only.mjs \
  --config ../../../.omo/verification/issue-3885/server-environment-config.json \
  --output-dir "$(pwd)/results/$(git rev-parse HEAD)/after" \
  --isolated-container <running-container> \
  --environment-identity <before-identitySha256> \
  --environment-config-identity <frozen-after-configSha256>
```

Comparison excludes invocation IDs, PIDs, absolute product/tool locators and
product HEAD changes, while retaining them in provenance. Tool/collector
content, resource allocation and frozen configuration remain comparable
identities. Historical replay calls `evaluateServerEvidence`; FA-V3 acceptance
calls `evaluateAcceptedServerEvidence` with mandatory same-execution native evidence
before filtering the observed-range evaluator to the six server metrics.
Do not pair a historical macOS observation with a Linux gain or relabel the
historical Linux FAIL/inconclusive results. Fresh before/after recollection
on the same final canonical integrated collector is still required; an environment probe
is not performance acceptance.
Product/source/build provenance stays stable and separate from authenticated
top-level invocation bindings. Both runner and measurement child select
`entrypoints: ["run-server-only.mjs"]` through the common capture API. The child
receives that selection and the parent binding over its finite invocation
transport, authenticates it and compares the actual 17-source environment
identity before driver work. The shared capture/replay/live checks cover the
14 common sources, including `fa-v2.mjs` and `server-cpu.mjs`, plus
`run-server-only.mjs`, `server-measurement.mjs` and `socket-shell.mjs`.
FA-V3 adds method/kind/purpose/phase/config/CPU/same-execution native authentication to strict provenance.
The isolated host launcher forwards SIGINT/SIGTERM through an invocation-owned
Linux Python subreaper, requires complete descendant reaping and rechecks the
host allocation in `finally`. This additional Python requirement belongs only
to explicit isolated Linux mode, not the ordinary disabled path.

The earlier common-environment four-warmup probe retained a truncated NetLog
and incomplete coverage after browser closure. Its cause remains unresolved;
a later DEBUG zero-warmup small-fixture pass does not establish warmup
stability. Keep such failures nonzero/inconclusive, without JSON repair,
sleep/poll flushing or reducing the frozen acceptance warmups.
An independent source-pinned reproduction later observed main-browser SIGSEGV
after Frida detach and before `server.close`; its actual network-service writer
closed without a JSON footer. Delayed flushing does not explain that reproduction.
Resident-agent diagnostic interventions completed their bounded rows, but are
not a production fix or stability proof. A separate zygote crash also occurred
with complete JSON and main exit 0, so neither proves safe descendant teardown.
The original historical capture lacked browser exit evidence; do not assign
the reproduced cause retroactively or reuse diagnostic results as acceptance.
The subsequent common production correction adopts the resident teardown boundary
and authenticated shutdown observation together. Bounded fixture/replay success
on new source does not erase historical failures or substitute for full paired
performance acceptance, long-lived stability or independent reviewer PASS.

[`baseline.json`](./baseline.json) fixes prospective numeric absolute budgets and
per-competitor relative bands for all 22 mandatory metrics on four named profiles:
desktop and emulated tablet-class CPU/network, each with native/default caching and
a matched-cache-policy run. Historical replay requires five independent runs per framework/profile,
two warmups per run, alternating target order, median of per-run percentiles, and a
15% across-run spread bound. A sample more than three median absolute deviations
and 15% of the median from center is inconclusive, not silently discarded. The
historical replay zero-`errorRate` rule remains unchanged; active FA-V3 requires
zero for Fluo and applies the peer classification above. Higher throughput is
better; other budgets are upper bounds. Do not
relax a budget without a separate explicit reviewed baseline change.

The initial discovery is recorded as `measured-fail` in `baseline.json`. Its
`fluoObservations` and `competitorObservations` contain the measured per-profile
medians for all 22 metrics; `null` denotes an unavailable observation, not zero.
A numeric median from noisy or outlying samples is descriptive, **not** a passing
check. Per-check reasons remain in the ignored local
`results/local-3883-auth-recheck/verdict.json`, indexed by the
[run manifest](./evidence/3883-baseline.json). The budget numbers are
**targets set before optimization**; the separate observations are measured.
Missing data, absent traces, failed correctness, insufficient repetitions, and
noisy runs cannot pass the historical evaluator. FA-V2 applies the observed-range
decision policy above, with spread/MAD retained as diagnostics.
The approved interaction marker belongs to the rendered destination rather than
the pending route location. Document replacement and response-body capture errors
mark the run inconclusive; failed browser requests remain in `errorRate` alongside
throughput failures. Failed correctness subprocesses retain their receipts and
still produce a combined verdict when the raw traces are complete. Owned process
groups emit `BENCH_PROCESS_REAPED` only after a liveness probe, escalating to
SIGKILL if SIGTERM leaves descendants alive.
Development cold start and React/CSS/server edit-to-visible are distinct timed
experiments; they must not be synthesized from production timings. Record native
cache controls separately and never set identity-dependent data to `public`.

Fluo development runs the existing canonical `fluo dev --runner fluo` integration,
not a production build/watch adapter. The fixture follows the shipped CLI template:
Vite middleware and its gateway WebSocket, refresh preamble before hydration,
current SSR destination loads, and the existing graph supervisor. The original
production entry and manifest keys, hashed split destinations and `/assets/`
serving remain independent of development. CSS observes visible HMR; the final
React stimulus uses the source-bound HMR alternative above, while the unchanged
before product uses its document reload path. The server stimulus waits for app-generation
readiness, then requests a fresh document to observe its changed HTTP data.
The edit-to-visible interval still starts before the source edit and ends at the
same visible text/computed-style assertion.
For document reloads, completion observes that marker in the newly committed
main-frame document without waiting for unrelated resources to finish loading.
Required generation readiness and relaunch readiness remain inside their
recorded intervals. The same collector applies to every peer and the baseline.
This observation correction also requires
identical-method baseline remeasurement; it does not relax budgets or turn
historical fail/inconclusive results into a performance PASS.

Optional `dev.<framework>.readiness` authenticates HMR before source edits.
The collector subscribes to CDP before navigation and requires the exact socket
origin/path, successful upgrade and structured readiness message. Installed Vite
8.0.3/8.2.2/8.3.1 uses the `vite-hmr` subprotocol and `{"type":"connected"}`;
Next 16.3.6 App Router with `--webpack` uses `/_next/hmr?id=...` (no subprotocol)
and a `type: "sync"` message with a compilation hash and no errors.
Arbitrary sockets, console text and socket-open events cannot satisfy readiness.
The event wait is bounded, cleans up listeners, and adds no sleep or polling.
HTTP-only fixtures without this optional field still require no WebSocket.

All initial HMR waiting is included in `devColdReadyMs` and each subsequent
edit experiment's recorded restart readiness. An edit-specific document
navigation authenticates its new connection too; its navigation/readiness time
is added to that experiment's ready step, before the unchanged edit interval.
Relaunch edits include readiness in their edit interval and retain the restart
observation. Raw timings retain the socket identity, exact message, CDP timestamp
and elapsed observation time. HMR connection is not hydration or module
registration completion. All four representative dev peers additionally opt into
`dev.<framework>.reactReadiness: { "timeoutMs": 60000 }`, using the same
`react-initial-completion-v1` observer before initial and edit-route navigation.
The entire React completion wait is included in cold-ready or the edit-navigation
ready step, never hidden before the React edit timer. Raw `reactReadiness` evidence
records renderer versions/bundle types, load, commit/passive events and completion.
The synthetic hook supplies the renderer registry required by Fast Refresh;
installed hooks retain their identity and callbacks. Omitting `reactReadiness`
or setting it to `false` preserves HTTP-only/no-React fixtures. Production keeps
its existing 10-second observer deadline and completion contract.
Recollect the baseline with this same readiness method before comparing edit
latencies. Budgets, counts, peer commands and production capture remain frozen.

The focused real-dev check requires installed linked packages and Chromium:

```sh
node --test tooling/benchmarks/react-app-comparison/tests/fluo-dev.test.mjs
```

It subscribes to browser mutations and app readiness before edits, restores the
stimulus sources after shutdown, checks fresh SSR, and verifies child exit and
public-port release. This is a correctness check, not a performance gate.

The mandatory metrics are cold/warm TTFB, shell arrival, LCP, hydration/main-thread
work, interaction-to-pending and approved-view p50/p95, transferred and compressed
JS/CSS, request count, throughput, error rate, CPU, RSS, dev cold ready, and
React/CSS/server edit-to-visible. Capture RSC and hydrated-model differences,
client work/bytes, server process CPU/RSS, generator saturation and contention,
environment and asset/request inventories. An emulation profile does not establish
results for an untested physical device.

The first four-profile discovery completed on the recorded dirty
`f71be378fc824d6b093a25881ea1f994826c6910` worktree with source SHA-256
`ba68a55a6c04d0d75b640c13373a39b33318d0a892be69437ea935ce1e3e8312`.
Subsequent lint-only changes moved the React provider's child to the canonical
`createElement` argument and used template literals for trace newlines.
The candidate source hash is
`2d52ddcbdfe8699308ea0f1b20f15112b95e2b7e5e0cc09f4658bdc10c391884`;
its build and browser smoke passed, but these discovery traces are **not** a
performance receipt for the later committed head.
The performance verdict is **fail**: Fluo tablet-native CSS edit median
`1504.67 ms` exceeded its unchanged `1500 ms` budget, and 22 relative-band
checks failed. There are also 42 noisy, 64 outlying, and 157 missing-metric
checks; none was changed to pass. Fluo desktop-native compressed JavaScript
was `66,373` bytes against a `170,000` byte budget, a pass for that metric only.
The manifest fingerprints 112 production, 112 development, and 80 combined
raw traces, plus every config, receipt, and verdict file. The bulk `results/`
directory is deliberately gitignored: a checkout of this commit contains the
manifest, **not** the underlying raw files. Keep or transfer the complete local
run directory to reproduce the observation. From this suite directory, verify
each manifest `sha256OfSortedShasumLines` with:

```sh
find results/local-3883-auth-recheck/traces -type f -name '*.json' -print0 |
  xargs -0 shasum -a 256 | LC_ALL=C sort | shasum -a 256
```

Substitute `dev-traces` or `combined-traces` for the other directories;
individual root-file SHA-256 hashes are listed under `receipts`. The committed
manifest is an integrity index and provenance pointer, not a substitute for
the ignored raw files or a claim that a GitHub artifact was uploaded.
The desktop browser viewport is 1440 × 900; the emulated tablet viewport is
820 × 1180 with 4× CPU slowdown and 1.6 Mbps downlink. The viewport and
network settings appear in each raw trace, not only in a profile label.
`shellArrivalMs` uses browser first-contentful-paint, and
`hydrationMainThreadMs` is the initial-navigation CDP `Performance.TaskDuration`
in milliseconds; it includes work outside hydration and is not an RSC byte count.
The shared `react-initial-completion-v1` boundary replaces load-only cold sampling.
Before entry navigation, the collector installs a React DevTools observer (forwarding
an existing hook) and CDP request observers. It requires document load and an actual
root with `isDehydrated=false` and an element, no pending root lanes, and no fallback
or dehydrated Suspense in the committed Fiber tree. A commit with the frozen passive
mask `10256` must pass `onPostCommitFiberRoot`; a subsequent commit with no passive
work can complete directly. This observes synchronous passive effects and their
scheduled React updates, not just the first root commit. Existing
`data-benchmark-hydrated` leaf-effect markers must also be true. Cold-owned document,
script and stylesheet request identities must settle successfully before cold CPU,
asset/request inventory sampling and the warm trigger. This is not a DOM-presence,
sleep or network-idle heuristic.

Support is limited to the exact checked renderers `19.2.8` and Next's bundled
`19.3.0-canary-cbb046ab-20260731` and `19.3.0-canary-278794d7-20261002`.
For the latter, Next `16.4.5`'s installed production and development client
renderers were checked against the preceding bundle for HostRoot hydration,
lanes, Suspense, and commit/passive hooks. The Next production webpack browser
test checks the actual committed renderer and its production registration
(`bundleType: 0`), not the declared `react-dom` version. Timeout, absent
observer, unsupported renderer or failed initial resource
throws, producing a nonzero/inconclusive run rather than load-only fallback.
This does not guarantee completion of arbitrary asynchronous effect work,
future roots, or background prefetch. Next's native RSC prefetch is unchanged;
pending/aborted RSC remains separately recorded and can still make the run
inconclusive or fail its error budget. `timings.initialBoundary` retains renderer
versions, commit/post-passive states, load/completion/sample/warm timestamps, raw CDP
metrics/paint entries, initial requests and pending-at-warm identities; request
records retain loader/request IDs, initiators, settlement phase, timestamps and
cancellation. Existing raw-trace authentication remains mandatory.

Historical load-only data sampled a different initial-work window and could start
warm navigation while cold-owned modules were unfinished; retained Linux evidence
includes canceled cold scripts. Preserve all prior fail/inconclusive results.
Recollect unchanged-runtime before and final-runtime after with the **same corrected
collector** before comparing them. All 22 metric names/scopes, budgets, five runs,
two warmups, alternating order, uncertainty rules and peer defaults remain unchanged.
Four-app readiness smoke establishes correctness, not a performance PASS.
The framework-neutral `chromium-netlog-cancellation-v1` observer starts a
separately owned Chromium capture for each production measurement, before any
page action. The context/cache/emulation settings and workload remain unchanged.
It records complete native NetLog `Everything` and the original CDP network/frame
ledger in a unique `native-terminal-*` directory inside the raw trace directory.
The final capture uses CDP `Performance.Timestamp` on Chromium's monotonic clock;
browser teardown flushes the NetLog once. Teardown terminals at or after that
cutoff cannot become measured outcomes.

A pending CDP identity gains a native cancellation outcome only with exact
URL/method and the same truncated millisecond network request tick, a unique mapping in
both directions, one `URL_REQUEST` source identity including `start_time`,
`REQUEST_ALIVE BEGIN`, reciprocal native HTTP stream controller (or allocated
job) bindings, `CANCELLED`,
and `REQUEST_ALIVE END` in source/time order before capture. A unique retained
`requestWillBeSentExtraInfo.connectTiming.requestTime` supplies the native clock;
renderer dispatch may precede it across a millisecond boundary. Duplicate,
invalid or contradictory ExtraInfo remains inconclusive. Without ExtraInfo,
the exact renderer tick is used; no nearest-time window is introduced. Other clock
precision, ambiguous/redirected sources, missing bindings or terminals remain
inconclusive. Original CDP pending snapshots stay in `cdpObservation` and the
append-only ledger; native event indices, source identities, times, contained
raw paths and SHA-256 hashes accompany the separate `nativeTerminal`.
This is not a synthesized `Network.loadingFailed` or a success/error-code guess.
Actual native cancellation counts as failure under the existing `errorRate`.
The capture's original CDP pending IDs remain separately available.

Passive logging adds disk, CPU and memory overhead, and per-measurement browser
launch/close adds untimed setup/cleanup work. Record the exact browser version
and this method in every cohort. Recollect both baseline and final with this
same method; do not retrofit historical evidence or infer producer closure.
NetLogs can contain headers and payload bytes; retain the complete scoped raw
files as local evidence. Raw-trace authentication checks containment, complete
JSON and both native/CDP digests before accepting a receipt. Browser teardown
and native parsing occur after the unchanged throughput and post-workload
CPU/RSS sampling; the earlier browser-request cutoff still excludes all
later native terminals.
The `transferred*Bytes` asset budgets use decoded CDP `Network.dataReceived`
byte counts; `compressed*Bytes` uses encoded bytes from the same network events
(the body, excluding headers). The raw transfer total comes from
`Network.loadingFinished`. A completed response without decoded-byte events is
inconclusive, not a fabricated zero-byte body. Genuine `Network.loadingFailed`
requests remain in `errorRate`; an uncompleted speculative prefetch at the
capture boundary is recorded separately as pending and makes the run
inconclusive without counting as a completed success or failure.
Raw entries also record content encoding and cache-dependent request counts.
These are loaded asset costs; a cache hit must not be reported as a fresh wire transfer.
Separate `text/x-component` response bytes are recorded as
`rscResponseWireBytes` in the raw artifact, apart from JavaScript assets and
CDP main-thread work. Next.js may also inline RSC data in the initial HTML;
zero separate RSC bytes does **not** mean zero RSC payload or total page cost.
The `requestCount` and JS/CSS budgets cover the initial public listing only,
matching the PR smoke. All subsequent navigation and throughput requests remain
in the raw request inventory and `fullJourneyRequestCount` trace field.
Fluo serves its benchmark static assets with gzip when the browser advertises
it; an uncompressed Fluo response cannot be compared to a gzip-compressed peer
under the `compressed*Bytes` budgets. The browser trace records each response's
`contentEncoding` and `cacheControl`; `matched-cache` disables browser cache
reuse for every application through CDP, while `native` retains each host's
default policy. It does not rewrite response cache headers or force one
compression codec: the measured hosts may deliver gzip, Brotli, or identity
bytes. Relative encoded-byte bands compare **delivered wire cost under each
host's recorded encoding**, not equal-codec compression ratios. Neither mode
makes session responses public-cacheable.
Historical CPU/RSS are post-workload `ps` snapshots of the actual server PID.
FA-V2 replaces displayed CPU with authenticated unrounded lifetime ticks and
retains RSS; neither is request-interval CPU. The trace records generator PID, CPU, and RSS alongside the
server sample; inspect competing processes and generator headroom before
interpreting throughput or inferring capacity.

`config/representative.json` drives separate development runs against each
framework's dev command. The Fluo fixture uses `src/fluo-dev.mjs` to launch the
canonical `fluo dev --runner fluo` Vite middleware lifecycle. React and CSS
edits use browser-visible updates; server edits wait for application-generation
readiness and reload the document to observe the changed marker. These are
measurements of the seeded fixture through canonical Fluo development, not a
production-build restart proxy or proof of peer development parity. The three
peer fixtures run their own development commands. TanStack's route loader edit
in `src/routes/index.tsx` is measured by restarting its development server
and opening the changed page: its Vite client update is not a reliable
server-edit visibility signal. The recorded server-edit time includes that
restart instead of claiming automatic HMR. Next.js CSS and server edits also
restart and reopen the fixture because their updates did not reliably become
visible in the browser. These restart paths do not measure native CSS/server HMR;
the raw timing records `method: dev-server-relaunch`. Each React, CSS, and server edit starts a
fresh development server and browser so earlier edits cannot contaminate
later measurements. Every experiment edits a real source file, subscribes
to the relevant browser-visible change before the edit, and restores the
original bytes afterward. Cold-ready
includes the first usable HTTP page. Production servers are stopped before
development edits to prevent build output from contaminating production
samples. Raw production and development traces remain separate and a combined
trace names both sources. An unavailable edit is inconclusive, not zero.

## Ownership

Fluo's HTTP dispatcher retains route/DTO/guard/status/cookie/response ownership.
The benchmark does not invent a second public matcher, action router or RPC path.
The HTTP/DI suites retain their local-only policy. #3884/#3885 own measured
optimizations; #3876/#3877 own dev performance changes; #3879 owns final full
user-journey acceptance. This suite's incomplete fixtures must never be presented
as product completion evidence.
