# 과거 PR 검증 비용 기준선

<p><a href="./test-suite-ci-cost-baseline.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

[#4401](https://github.com/fluojs/fluo/issues/4401)의 측정으로, [#4527](https://github.com/fluojs/fluo/issues/4527)에서 재사용한다. 관측일은 2026-12-05 UTC, 표본 기간은 2026-12-02부터 2026-12-05까지 UTC 기준이다. 과거 관측 기록이며 검증 계약, 릴리스 게이트 또는 성능 목표가 아니다.

## 표본과 출처

최근 PR CI 실행 100건에서 목적 표본을 선정했다. 12월 2일의 짧은 runtime 성공 실행 두 건, 첫 attempt가 실패하고 부분 rerun에 성공한 full 실행 한 건, 조회 당시 가장 최근 완료된 full 성공 실행 한 건이다. 목적은 작업 목록 대비 및 재시도 비용 관찰이지 전체 실패율 추정이 아니다. `action_required`, 미완료 실행, 다른 실패 및 새 head 실행을 비롯한 나머지 실행은 비교에서 제외한다. 새 head는 rerun attempt가 아니다. Docs-only는 별도 분류이며 이 표본에는 측정 사례가 없다. static-only 증거를 scoped runtime 검증으로 집계하지 않는다. Extended는 별도 집단으로 조회 당시 가장 최근 성공 완료된 scheduled 실행(12월 4일, n=1)을 선정하고, 12월 5일 진행 중 실행 및 다른 scheduled/manual 실행은 제외한다.

Run API의 `pull_requests` 목록은 비어 있어 head branch를 대체 출처 식별자로 사용한다. 실행 링크는 이벤트를 식별하고 `head_sha`는 과거 plan job 로그의 checkout(`HEAD is now at`) 및 다운로드한 frozen plan의 전체 `identity.headSha`와 일치하며 merge-ref commit으로 가정하지 않는다. 표본에서 별도의 검증 SHA는 관측되지 않았다. 현재 detector를 재실행하지 않고 과거 frozen plan과 attempt별 job 목록으로 작업 범위를 분류한다. 아래 `ci-plan` artifact ID들은 관측 당시 존재하고 만료되지 않았다. Run 단위 목록이므로 attempt별 artifact 귀속 증거는 아니며 F1 build 및 두 static history artifact가 별도로 동일한 plan digest에 결합되어 있다.

| 집단 / 키 | 출처와 실행 | Source SHA | Attempt / 결과 | `ci-plan` ID | 작업 수(plan과 Verify 제외) |
| --- | --- | --- | --- | --- | --- |
| Scoped S1 | `issue-4250` [46827860489](https://github.com/fluojs/fluo/actions/runs/46827860489) | `a6aa00c65f4a494b0ec9a64f82682fa4eda252fd` | 1 success | 15579090420 | 5 |
| Scoped S2 | `issue-4252` [46801458836](https://github.com/fluojs/fluo/actions/runs/46801458836) | `94a52e5cef11692aa9ebd29a71511a3c946db46b` | 1 success | 15565414453 | 5 |
| Full F1 | `issue-4331` [47475623227](https://github.com/fluojs/fluo/actions/runs/47475623227) | `bf17894e95fe702e270e7b1e2760bc0aeca86f9e` | 1 failure, 2 success | 15914157012 | 25 |
| Full F2 | `issue-4503` [47509528730](https://github.com/fluojs/fluo/actions/runs/47509528730) | `d28ee2f05c1d2c2365bdbfb20bae66aac9b44f30` | 1 success | 15928585311 | 25 |
| Extended E1 | scheduled [47267119492](https://github.com/fluojs/fluo/actions/runs/47267119492) | `b326adfb26c1b4445da3179b72a30dffa1d8acab` | 1 success | 15809239534 | 17 |

| 키 | Frozen profile / mode | 변경 파일 수(`identity.changedFiles`) | `semanticDigest` |
| --- | --- | ---: | --- |
| S1 | pr / scoped | 8 | `e328b5526f11bc02e279a10e248480f50d79efcd1caa3e3597cdc1538885994c` |
| S2 | pr / scoped | 11 | `76d66469c09f8e2be713312d007dc309844473b89f9484bdcf0f82c86af15d03` |
| F1 | pr / full | 312 | `149e2360836b0220b6d41e13395d22fbedc2c6b54778ac00d5d18ce2dfcb45bf` |
| F2 | pr / full | 4 | `5f393483e5db008564775cc64deaaeecf8d91071c1e522866d2001ba97ccad0c` |
| E1 | extended / full | 0 | `329c6f1d49693d50d423338a718a39b242b1d6c6b450d26ba578d06387e136c7` |

다섯 plan이 모두 `forceFull: false`를 보고한다. F2의 변경 4개는 더 큰 scoped 변경과 달리 full 검증을 선택하므로 파일 수는 비용 대리 지표가 아니다.

Scoped 작업 목록은 build, packages-1, static, compatibility 두 대상이다. Full은 build, verification 14개와 compatibility 10개다. Extended는 PR compatibility 10개 대신 두 개의 unsharded 대상을 사용한다. 12월 2일 로그에는 `has_docs`와 독립 문서 preview 업로드가 있으며 12월 5일에는 해당 구조가 없다. 과거 source 환경 lock은 Node 24.21.0 primary, 24.11.0 compatibility floor, 26.10.0 next, 24.0.0 runtime floor 및 pnpm 10.4.1로 일치한다. 작업 수는 관측한 목록의 크기이며 파일이나 테스트 케이스 개수가 아니다.

## 방법과 결과

모든 시간 단위는 초이며 UTC 기준이다. PR 경과 시간은 run 생성부터 마지막 job 완료까지(큐 및 job 간 간격 포함)다. Attempt는 `run_started_at`부터 새로 실행한 마지막 job 완료까지이며 여기서는 최초 시작과 생성이 같다. Runner 합은 병렬 및 실패 실행을 포함한 `completed_at - started_at`의 job별 합이며 청구 시간이 아니다. Skipped job은 제외하고 cancelled job은 유효한 timestamp가 있을 때 포함하며, 그 외에는 0이 아닌 미상으로 별도 기록한다. 포함한 attempt에는 skipped, cancelled, timestamp 누락 job이 없다. 의존 임계 경로는 큐 간격을 제외한 `plan + max(build + max(verification tasks), max(compatibility tasks)) + Verify`로 추정한다. 이는 실행 시간 추정이며 경과 시간 관측치나 달성 가능한 절감량 예측이 아니다.

| 키 / attempt | 날짜 | 시작 | 마지막 완료 | 경과 | 경로 추정 | Runner 합 |
| --- | --- | --- | --- | ---: | ---: | ---: |
| S1/1 | 2026-12-02 | 06:50:56 | 06:59:03 | 487 | 467 | 846 |
| S2/1 | 2026-12-02 | 03:17:22 | 03:25:16 | 474 | 454 | 827 |
| F1/1 | 2026-12-05 | 03:52:39 | 04:09:38 | 1019 | 958 | 8257 |
| F1/2 | 2026-12-05 | 04:10:24 | 04:22:50 | 746 | 736 | 736 |
| F2/1 | 2026-12-05 | 10:28:18 | 10:49:12 | 1254 | 1131 | 9033 |
| E1/1 | 2026-12-04 | 04:30:54 | 05:10:33 | 2379 | 2366 | 9447 |

Scoped 최초 attempt 평균 경과 / runner 초: 480.5 / 836.5(n=2). Full 최초 attempt 평균: 1136.5 / 8645(n=2), 통제된 속도 향상 비교는 아니다. Extended는 별도 집계(n=1)한다. F1 최초 attempt는 static과 Verify가 실패했으며 다른 job은 성공했다. Attempt 2는 새 ID의 job 27개를 반환하지만 25개는 attempt 1과 이름, 시작 및 종료 timestamp가 동일하고 두 번째 attempt 시작 이전이다. 새로 실행한 static(722초)과 Verify(14초)만 집계한다. 재사용 job은 새 실행이 아니다. F1 생성부터 최종 성공까지 경과 시간은 1811초, runner 합 8993초, 추가 경과 792초, 추가 runner 736초다. 관측된 rerun 빈도는 PR run ID 1/4(full 1/2, scoped 0/2)이며 총 PR attempt는 5개다. 의도적으로 재시도를 포함한 표본이므로 일반적인 빈도 또는 반복 실패 원인을 확정할 수 없다.

## Job 관측치

각 셀은 `job ID / 지속 시간(초)`이다. Attempt 1의 job은 F1 static 및 Verify를 제외하고 모두 성공했다. 대시는 없는 작업이며 PASS가 아니다. E1 job 이름에는 `extended /` 접두사가 붙는다. 표에서 reusable workflow 이름 반복은 생략했다.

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

F1 attempt 2: static 145539364253(04:10:30–04:22:32, success), Verify 145542930735(04:22:36–04:22:50, success).

## 비용 분류와 후보

Step 경계는 복합 실행 단계와 overhead를 구분할 수 있게 한다. 단위는 초다.

| Step / job | S1 | S2 | F1/1 | F2 | E1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Plan restore + load image | 63 | 60 | 72 | 61 | 59 |
| Plan host Docker fixtures | 54 | 55 | 61 | 54 | 55 |
| Build restore + load image | 66 | 59 | 59 | 61 | 60 |
| Build shared Linux task | 64 | 47 | 70 | 73 | 72 |
| Static acquire primary build | 1 | 1 | 2 | 1 | 1 |
| Static shared Linux task | 74 | 78 | 367 | 612 | 567 |
| React product shared Linux task | — | — | 549 | 736 | 758 |
| Floor compatibility(full PR은 smoke) shared Linux task | 55 | 52 | 640 | 704 | 2120 |

Shared Linux step에는 의존성 설치, 환경 probe, build/test/static 명령과 결과 처리가 혼재한다. React-product 명령 시간 조회에서 job 로그에 일치하는 줄은 없었지만 보존된 attempt별 task JSON에는 명령 timestamp가 있다. 아래는 제한된 command-level 표본으로 `finishedAt - startedAt`을 밀리초 정밀도의 초 단위로 측정했다. 각 행은 `ci-history-{task}-{attempt}` artifact ID를 식별하고 그 `planDigest`는 위 frozen plan과 일치한다. 누락 명령의 시간을 0으로 간주하지 않는다.

| 키 / task | History artifact ID | `pnpm install --frozen-lockfile` | Build 명령 | 기타 선택 명령 시간 |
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

`test:node`, sandbox matrix 및 product acceptance capture는 복합 명령으로 순수 assertion 실행 시간이 아니며 내부 build/setup/test 세부 비용은 여기서 측정하지 않았다. Static에는 테스트가 아닌 typecheck, lint, governance, changeset 및 docs 명령도 명시적으로 있다. Scoped Vitest 두 명령은 `pnpm vitest run --project packages packages/i18n/ --maxWorkers=1`이며 filtered build는 plan의 `pnpm -r ... --if-present run build`다. 기타 build 측정은 `pnpm build`다. Typegen은 `node tooling/ci/prepare-react-typegen.mjs`, browser install은 `pnpm --filter @fluojs/example-react-vite-ssr exec playwright install chromium firefox webkit`, capture는 `node tooling/ci/react-product-acceptance.mjs capture tooling /evidence/react-product/tooling`이다. F1 static은 설치가 아닌 `test:node`에서 실패했고(attempt 1 로그에 실패 테스트 1개), attempt 2에서 나머지 static 검사를 완료했다. 이는 관측된 명령 실패와 복구이며 확정된 근본 원인 또는 반복되는 flake는 아니다.

Cache 복원 시간을 의존성 설치로, static 검사를 테스트로, host integration을 제품 테스트로 대체하지 않는다. 큐 대기와 artifact 획득은 별개다. 예를 들어 F2 react-product는 primary build 완료 110초 후 시작한다. Job overhead에는 checkout, setup, image/cache 및 증거 전송이 포함되며 명령 시간과 해당 step 사이 미측정 잔여를 모두 환경 probe로 분류할 수 없다. 기타 job의 명령 세분화 및 extended compatibility 내부는 이 표본에서 미측정이다.

아래 순위는 조사 후보이며 최적화 승인 사항이 아니다.

1. React product는 F1과 F2 모두 일반 full task 중 마지막으로 종료되며 runner 시간은 641/828초다. Capture는 489.267/665.339초인 반면 browser install은 30.848/33.163초다. 피드백 지연 관련성의 신뢰도는 높으며 절감량 제안 전 capture 내부 단계부터 조사한다. 제품 브라우저, hydration, native forms 검증을 보호한다.
2. Compatibility floor smoke는 두 full 실행에서 719/788초이며 `test:node`가 474.578/517.252초다. Static도 `test:node`를 실행한다(성공한 full attempt에서 507.717/483.229초). 반복 명령 비용의 신뢰도는 높지만 runtime 간 검증 중복 또는 줄일 수 있는 작업의 증거는 아니다. 명령 구성별 비용을 조사하면서 independent runtime builds, package 및 starter 검증, runtime floor를 보호하며 extended 수치를 PR 추정치로 사용하지 않는다.
3. 이미지 복원 및 로딩은 표본의 build 및 plan에서 모두 관측되며 해당 job 경계당 59–72초다. Overhead 신뢰도는 높으나 실제 절감량과 cache 유효성 영향은 미상이다. 불변 검증 환경 및 host fixture 검사를 보호한다.
4. Static 재시도 비용은 명확하지만(실패 454초 및 rerun 722초) 반복 여부는 확인되지 않았다. 최적화 전 `test:node` 실패를 조사하고 governance, docs 및 aggregate 증명을 보호한다.

이 기준선만으로 workflow, shard, concurrency, caching, discovery, coverage 또는 required-gate 변경을 정당화할 수 없다. #4527에서는 동일한 작업 목록과 attempt별 측정을 반복해 같은 profile끼리 비교하고 runner 및 경과 시간을 모두 보존할 수 있다.

## 재현

인증된 읽기 전용 GitHub Actions REST GET을 `repos/fluojs/fluo/` 아래에서 사용한다. `actions/workflows/ci.yml/runs?event=pull_request&per_page=100`, `actions/workflows/extended-verification.yml/runs?per_page=5`, `actions/runs/{id}`, `actions/runs/{id}/attempts/{attempt}`, `actions/runs/{id}/attempts/{attempt}/jobs?per_page=100`, `actions/jobs/{job_id}/logs`, `actions/runs/{id}/artifacts?per_page=100`을 조회한다. 필요시 pagination을 따른다. 현재 detector 출력 대신 `git show <source-sha>:.github/workflows/ci.yml`과 `git show <source-sha>:tooling/ci/environment.lock.json`을 검토한다.

Attempt마다 job 이름, 결과, 시작/종료 UTC timestamp 및 checkout과 task freeze plan job 로그를 대조한다. 위 공식대로 지속 시간을 합산하며, 복사된 job은 ID만이 아니라 attempt 시작 이전의 동일한 이름 및 시간 구간으로 식별한다(F1 ID 교집합은 비어 있다). 보존 증거는 `ci-history-*-<attempt>` artifact를 찾아 `actions/artifacts/{artifact_id}/zip`으로 다운로드하고 `<task>.json` 및 `commands[].startedAt`, `finishedAt`, `exitCode`, `planDigest`(task 단위), `headSha`, `treeSha`를 검사한다. Task `planDigest`와 `plan.json`의 `semanticDigest`를 대응시킨다. 이전 attempt의 단독 증거로 덮어쓴 최신 `ci-result-*` 또는 `ci-plan`을 사용하지 않는다. 만료되었거나 접근할 수 없는 증거는 0이 아닌 미확인이다. 위 scalar job 및 선택 명령 관측치는 retention 이후에도 남지만 더 세부적인 내부 비용 분류와 일반화는 제한된다.
