# Historical PR verification cost baseline

<p><strong><kbd>English</kbd></strong> <a href="./test-suite-ci-cost-baseline.ko.md"><kbd>한국어</kbd></a></p>

Measurement for [#4401](https://github.com/fluojs/fluo/issues/4401), for reuse in [#4527](https://github.com/fluojs/fluo/issues/4527). Observed 2026-12-05 UTC; sampling window 2026-12-02 through 2026-12-05 UTC. This is a historical observation, not a verification contract, release gate or performance target.

## Sample and provenance

Purposive sample from the latest 100 PR CI runs: two short successful runtime runs on December 2, one full run with a failed first attempt and successful partial rerun, and the latest completed successful full run when queried. Selection is to contrast task inventories and observe retry cost, not estimate repository-wide failure rates. Exclude other runs from this comparison, including `action_required`, incomplete runs, other failures and new-head runs; a new head is not a rerun attempt. Docs-only runs are a separate category, with no measured example in this sample; static-only evidence must not be counted as scoped runtime verification. Extended is a separate cohort: the latest completed successful scheduled run when queried (December 4; n=1), excluding the in-progress December 5 run and other scheduled/manual runs.

The run API returned empty `pull_requests` lists, so use head branch as the equivalent source identifier. Run links identify the event; `head_sha` matches the historical plan job checkout (`HEAD is now at`) and full `identity.headSha` in the downloaded frozen plans, not an assumed merge-ref commit. No different verified SHA was observed in these samples. Inventory is classified by the frozen historical plans and attempt-specific job lists, not by rerunning the current detector. The listed `ci-plan` artifact IDs were present and nonexpired at observation. The listing is run-level, not proof of attempt-specific artifact ownership; the F1 build and both static history artifacts independently bind the same plan digest.

| Cohort / key | Source and run | Source SHA | Attempt / conclusion | `ci-plan` ID | Tasks (excluding plan and Verify) |
| --- | --- | --- | --- | --- | --- |
| Scoped S1 | `issue-4250` [46827860489](https://github.com/fluojs/fluo/actions/runs/46827860489) | `a6aa00c65f4a494b0ec9a64f82682fa4eda252fd` | 1 success | 15579090420 | 5 |
| Scoped S2 | `issue-4252` [46801458836](https://github.com/fluojs/fluo/actions/runs/46801458836) | `94a52e5cef11692aa9ebd29a71511a3c946db46b` | 1 success | 15565414453 | 5 |
| Full F1 | `issue-4331` [47475623227](https://github.com/fluojs/fluo/actions/runs/47475623227) | `bf17894e95fe702e270e7b1e2760bc0aeca86f9e` | 1 failure, 2 success | 15914157012 | 25 |
| Full F2 | `issue-4503` [47509528730](https://github.com/fluojs/fluo/actions/runs/47509528730) | `d28ee2f05c1d2c2365bdbfb20bae66aac9b44f30` | 1 success | 15928585311 | 25 |
| Extended E1 | scheduled [47267119492](https://github.com/fluojs/fluo/actions/runs/47267119492) | `b326adfb26c1b4445da3179b72a30dffa1d8acab` | 1 success | 15809239534 | 17 |

| Key | Frozen profile / mode | Changed files (`identity.changedFiles`) | `semanticDigest` |
| --- | --- | ---: | --- |
| S1 | pr / scoped | 8 | `e328b5526f11bc02e279a10e248480f50d79efcd1caa3e3597cdc1538885994c` |
| S2 | pr / scoped | 11 | `76d66469c09f8e2be713312d007dc309844473b89f9484bdcf0f82c86af15d03` |
| F1 | pr / full | 312 | `149e2360836b0220b6d41e13395d22fbedc2c6b54778ac00d5d18ce2dfcb45bf` |
| F2 | pr / full | 4 | `5f393483e5db008564775cc64deaaeecf8d91071c1e522866d2001ba97ccad0c` |
| E1 | extended / full | 0 | `329c6f1d49693d50d423338a718a39b242b1d6c6b450d26ba578d06387e136c7` |

All five plans report `forceFull: false`. F2's four changes select full verification, unlike the larger scoped changes; file count is not a cost proxy.

The scoped inventory has build, packages-1, static and two compatibility targets; the full inventory has build, 14 verification tasks and 10 compatibility tasks. Extended uses two unsharded compatibility targets instead of ten PR tasks. The December 2 logs include `has_docs` and upload a standalone documentation preview; December 5 no longer uses that topology. Historical source environment locks agree on Node 24.21.0 primary, 24.11.0 compatibility floor, 26.10.0 next, 24.0.0 runtime floor and pnpm 10.4.1. The task counts are the measured inventory sizes, not counts of files or test cases.

## Method and results

All durations are seconds, UTC. PR wall time is run creation to last job completion (including queue and inter-job gaps). An attempt uses its `run_started_at` to last newly executed job completion; initial start equals creation here. Sum runner time as the sum of `completed_at - started_at` of jobs, including parallel and failed execution, not billed minutes. Exclude skipped jobs; include cancelled jobs with valid timestamps, otherwise report unknown separately, never zero. No skipped, cancelled or missing-time jobs in the included attempts. Estimate dependency critical path as `plan + max(build + max(verification tasks), max(compatibility tasks)) + Verify`, excluding queue gaps. This is an execution-time estimate, not the measured wall time or a prediction of achievable savings.

| Key / attempt | Date | Start | Last completion | Wall | Path estimate | Runner sum |
| --- | --- | --- | --- | ---: | ---: | ---: |
| S1/1 | 2026-12-02 | 06:50:56 | 06:59:03 | 487 | 467 | 846 |
| S2/1 | 2026-12-02 | 03:17:22 | 03:25:16 | 474 | 454 | 827 |
| F1/1 | 2026-12-05 | 03:52:39 | 04:09:38 | 1019 | 958 | 8257 |
| F1/2 | 2026-12-05 | 04:10:24 | 04:22:50 | 746 | 736 | 736 |
| F2/1 | 2026-12-05 | 10:28:18 | 10:49:12 | 1254 | 1131 | 9033 |
| E1/1 | 2026-12-04 | 04:30:54 | 05:10:33 | 2379 | 2366 | 9447 |

Scoped first-attempt mean wall / runner seconds: 480.5 / 836.5 (n=2). Full first-attempt mean: 1136.5 / 8645 (n=2), not a controlled speedup comparison. Extended stays separate (n=1). F1 first attempt failed static and Verify; all other jobs succeeded. Attempt 2 lists 27 jobs with new IDs but 25 have the same name, start and end timestamps as attempt 1, before the second attempt started. Count only new static (722 s) and Verify (14 s). Reused jobs are not new execution. F1 total wall from creation through final success 1811 s, total runner 8993 s, extra wall 792 s and runner 736 s. Observed rerun frequency is 1/4 PR run identities (full 1/2; scoped 0/2), with 5 PR attempts total. This intentionally retry-enriched sample cannot establish typical frequency or recurrent failure causes.

## Job observations

Cells are `job ID / duration seconds`; all attempt 1 jobs succeeded except F1 static and Verify. Dashes are absent tasks, not passing results. E1 job names have the `extended /` prefix. Names in the table omit the reusable-workflow job-name repetition.

| Job | S1 | S2 | F1 | F2 | E1 |
| --- | --- | --- | --- | --- | --- |
| Resolve verification plan | 143277305914 / 138 | 143188657957 / 134 | 145534250327 / 153 | 145641395451 / 132 | 144820373023 / 133 |
| build | 143278353859 / 148 | 143189621032 / 126 | 145534972809 / 150 | 145642016649 / 156 | 144821301304 / 152 |
| compatibility-floor | 143278354023 / 135 | 143189621261 / 128 | — | — | 144821301287 / 2215 |
| compatibility-next | 143278354022 / 132 | 143189621296 / 134 | — | — | 144821301225 / 2183 |
| compatibility-floor-1 | — | — | 145534973079 / 316 | 145642016806 / 307 | — |
| compatibility-floor-2 | — | — | 145534973035 / 308 | 145642016731 / 342 | — |
| compatibility-floor-3 | — | — | 145534973023 / 319 | 145642016696 / 448 | — |
| compatibility-floor-4 | — | — | 145534973150 / 467 | 145642016753 / 443 | — |
| compatibility-floor-smoke | — | — | 145534973048 / 719 | 145642016765 / 788 | — |
| compatibility-next-1 | — | — | 145534973077 / 301 | 145642016758 / 344 | — |
| compatibility-next-2 | — | — | 145534972977 / 216 | 145642016786 / 281 | — |
| compatibility-next-3 | — | — | 145534973050 / 476 | 145642016800 / 480 | — |
| compatibility-next-4 | — | — | 145534973061 / 415 | 145642016759 / 458 | — |
| compatibility-next-smoke | — | — | 145534973067 / 194 | 145642016790 / 276 | — |
| packages-1 | 143279486748 / 112 | 143190533046 / 111 | 145535683146 / 249 | 145642746120 / 259 | 144822396889 / 257 |
| packages-2 | — | — | 145535683169 / 283 | 145642746179 / 275 | 144822397168 / 237 |
| packages-3 | — | — | 145535683238 / 426 | 145642746170 / 428 | 144822397124 / 422 |
| packages-4 | — | — | 145535683206 / 406 | 145642746126 / 370 | 144822397223 / 386 |
| tooling-1 | — | — | 145535683066 / 341 | 145642746176 / 304 | 144822396958 / 337 |
| tooling-2 | — | — | 145535683187 / 309 | 145642746098 / 309 | 144822397122 / 315 |
| static | 143279486772 / 160 | 143190533018 / 174 | 145535683070 / 454 | 145642746203 / 693 | 144822396970 / 654 |
| react-product | — | — | 145535683240 / 641 | 145642746152 / 828 | 144822396982 / 837 |
| starters | — | — | 145535683226 / 525 | 145642746103 / 520 | 144822397137 / 699 |
| studio | — | — | 145535683194 / 123 | 145642746213 / 120 | 144822397222 / 122 |
| runtime-floor | — | — | 145535683193 / 92 | 145642746247 / 90 | 144822396994 / 101 |
| native-bun | — | — | 145535683286 / 108 | 145642746295 / 129 | 144822396979 / 109 |
| native-web | — | — | 145535683115 / 114 | 145642746208 / 102 | 144822397031 / 126 |
| packed | — | — | 145535683190 / 138 | 145642746227 / 136 | 144822397109 / 144 |
| Verify | 143280685070 / 21 | 143191704588 / 20 | 145539044000 / 14 | 145646868205 / 15 | 144836075323 / 18 |

F1 attempt 2: static 145539364253 (04:10:30–04:22:32, success); Verify 145542930735 (04:22:36–04:22:50, success).

## Cost attribution and candidates

Step boundaries support separating overhead from the composite execution step. In seconds:

| Step / job | S1 | S2 | F1/1 | F2 | E1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Plan restore + load image | 63 | 60 | 72 | 61 | 59 |
| Plan host Docker fixtures | 54 | 55 | 61 | 54 | 55 |
| Build restore + load image | 66 | 59 | 59 | 61 | 60 |
| Build shared Linux task | 64 | 47 | 70 | 73 | 72 |
| Static acquire primary build | 1 | 1 | 2 | 1 | 1 |
| Static shared Linux task | 74 | 78 | 367 | 612 | 567 |
| React product shared Linux task | — | — | 549 | 736 | 758 |
| Floor compatibility (smoke on full PR) shared Linux task | 55 | 52 | 640 | 704 | 2120 |

The shared Linux step mixes dependency installation, environment probes, build/test/static commands and result handling. The job log query for the react-product command timings returned no matching lines, but retained attempt-specific task JSON does contain command timestamps. The following is a deliberately limited command-level subset, measured as `finishedAt - startedAt` in seconds to millisecond precision. Each row identifies the `ci-history-{task}-{attempt}` artifact ID; its `planDigest` matches the corresponding frozen plan above. No missing command is assumed to take zero time.

| Key / task | History artifact ID | `pnpm install --frozen-lockfile` | Build command | Other selected command durations |
| --- | --- | ---: | ---: | --- |
| S1/1 build | 15579635787 | 9.884 | 33.200 (filtered) | — |
| S2/1 build | 15566183365 | 9.088 | 25.578 (filtered) | — |
| S1/1 packages-1 | 15579197507 | 6.520 | — | i18n Vitest 7.623 |
| S2/1 packages-1 | 15567695019 | 7.178 | — | i18n Vitest 8.972 |
| F1/1 build | 15913638691 | 6.159 | 51.681 | runtime bundle 0.513; self-test 0.195 |
| F2/1 build | 15928545859 | 7.450 | 53.137 | runtime bundle 0.524; self-test 0.198 |
| E1/1 build | 15809748360 | 7.494 | 51.981 | runtime bundle 0.507; self-test 0.192 |
| F1/1 static | 15913488910 | 5.002 | — | typegen 10.847; `test:node` 338.546 (exit 1) |
| F1/2 static | 15914676726 | 7.293 | — | typegen 18.250; `test:node` 507.717; typecheck 81.722; lint 3.279; governance 7.594; changeset 0.079; docs 1.412 |
| F2/1 static | 15928278660 | 6.797 | — | typegen 16.297; `test:node` 483.229; typecheck 77.875; lint 3.217; governance 5.902; changeset 0.074; docs 1.358 |
| F1/1 floor smoke | 15914018971 | 7.444 | 48.446 | sandbox matrix 97.738; `test:node` 474.578 |
| F2/1 floor smoke | 15928647678 | 7.192 | 50.825 | sandbox matrix 109.683; `test:node` 517.252 |
| F1/1 react-product | 15913349948 | 4.919 | — | typegen 10.904; browser install 30.848; product acceptance capture 489.267 |
| F2/1 react-product | 15929401050 | 7.632 | — | typegen 18.241; browser install 33.163; product acceptance capture 665.339 |

`test:node`, sandbox matrix and product acceptance capture are composite commands, not pure assertion execution; internal build/setup/test subdivisions are not measured here. Static also contains explicitly non-test typecheck, lint, governance, changeset and docs commands. The two scoped Vitest commands are `pnpm vitest run --project packages packages/i18n/ --maxWorkers=1`; filtered build is the plan's `pnpm -r ... --if-present run build`. Other build measurements are `pnpm build`. Typegen is `node tooling/ci/prepare-react-typegen.mjs`, browser install is `pnpm --filter @fluojs/example-react-vite-ssr exec playwright install chromium firefox webkit`, and capture is `node tooling/ci/react-product-acceptance.mjs capture tooling /evidence/react-product/tooling`. F1 static failed in `test:node` (the attempt-1 log reports one failed test), not in installation; attempt 2 then completed the remaining static checks. This is an observed command failure and recovery, not an established root cause or recurrent flake.

Do not substitute cache-restore duration for dependency installation, static checks for tests or host integration for product tests. Queueing and artifact acquisition remain distinct; for example F2 react-product starts 110 s after primary build completion. Job overhead includes checkout, setup, image/cache and evidence transport; the unmeasured residual between command durations and the enclosing step cannot be assigned wholly to environment probing. Other jobs' command subdivisions and extended compatibility internals are unmeasured in this subset.

Rank investigation candidates, not authorized optimizations:

1. React product is the latest ordinary full task on both F1 and F2, costing 641/828 s runner time; capture accounts for 489.267/665.339 s, versus browser installation 30.848/33.163 s. High confidence in latency relevance; investigate the capture's internal phases before proposing savings. Preserve product browser, hydration and native forms coverage.
2. Compatibility floor smoke costs 719/788 s on both full runs, including `test:node` at 474.578/517.252 s. Static also runs `test:node` (507.717/483.229 s on successful full attempts). High confidence in recurring command cost, not evidence of redundant cross-runtime coverage or reducible work. Investigate the command's component costs while preserving independent runtime builds, package and starter coverage, and runtime floors; extended measurements are not PR estimates.
3. Image restoration/loading is visible in every sampled build and plan, with 59–72 s per observed job boundary. High confidence in overhead, unknown achievable savings and cache validity impact. Preserve immutable verified environment and host fixture checks.
4. Static retry cost is concrete (454 s failed plus 722 s rerun) but recurrence is unestablished. Investigate the `test:node` failure before optimizing; preserve governance, docs and aggregate proof.

No concrete workflow, shard, concurrency, caching, discovery, coverage or required-gate change is justified by this baseline alone. #4527 can repeat the same inventory and attempt-specific measurements and compare like profiles, retaining both runner and wall time.

## Reproduction

Use authenticated read-only GitHub Actions REST GETs under `repos/fluojs/fluo/`: `actions/workflows/ci.yml/runs?event=pull_request&per_page=100`, `actions/workflows/extended-verification.yml/runs?per_page=5`, `actions/runs/{id}`, `actions/runs/{id}/attempts/{attempt}`, `actions/runs/{id}/attempts/{attempt}/jobs?per_page=100`, `actions/jobs/{job_id}/logs`, and `actions/runs/{id}/artifacts?per_page=100`. Follow pagination if needed. Review `git show <source-sha>:.github/workflows/ci.yml` and `git show <source-sha>:tooling/ci/environment.lock.json`, not contemporary detector output.

For each attempt reconcile job names, conclusions, start/end UTC timestamps, and the checkout and task-freeze plan job log. Sum durations as above; identify copied jobs by matching name and time interval before the attempt start, not by job ID alone (F1 ID intersection is empty). For retained evidence, locate `ci-history-*-<attempt>` artifacts and download via `actions/artifacts/{artifact_id}/zip`; inspect `<task>.json` and `commands[].startedAt`, `finishedAt`, `exitCode`, `planDigest` (task-level), `headSha` and `treeSha`. Match the task `planDigest` to `plan.json`'s `semanticDigest`. Do not use overwritten latest `ci-result-*` or `ci-plan` as sole evidence for a prior attempt. Expired or inaccessible evidence is unavailable, not zero. The scalar job and selected command observations above survive retention; finer internal attribution and generalization remain limited.
