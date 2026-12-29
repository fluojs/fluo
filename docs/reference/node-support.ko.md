# Node.js Support

<p><strong><kbd>한국어</kbd></strong> <a href="./node-support.md"><kbd>English</kbd></a></p>

## Support matrix

Node floor는 역할별로 분류됩니다. Node 실행 환경을 요구하는 공개 패키지 10개([`@fluojs/platform-fastify`](../../packages/platform-fastify/README.ko.md) 포함)는 `engines.node: ">=24.0.0 <27"`을 유지합니다. Babel 8 compiler tooling package인 [`@fluojs/cli`](../../packages/cli/README.ko.md), [`@fluojs/vite`](../../packages/vite/README.ko.md), [`@fluojs/platform-nextjs`](../../packages/platform-nextjs/README.ko.md)와 private root workspace, examples, 생성 Node toolchain 프로젝트는 `engines.node: ">=24.11.0 <27"`으로 올립니다. Babel 8은 upstream에서 Node `^22.18.0 || >=24.11.0`을 요구하고 fluo는 Node 22를 계속 제외하기 때문입니다. 컴파일하지 않는 package에 대해 exact Node `24.0.0`은 여전히 지원되는 runtime floor입니다. Node 24 LTS 채택은 lifecycle 및 지원 정책 결정이며 dependency나 새 runtime API가 Node 24를 요구한다는 주장이 아닙니다. 다음 major release부터 Node 20과 Node 22는 지원하지 않습니다.

| Runtime | CI verification | Release role |
| --- | --- | --- |
| Exact Node `24.0.0` | Runtime-only floor lane: 지원되는 compiler Node에서 빌드한 artifact로 실제 public runtime entry import와 HTTP listener, dispatch, config, shutdown 동작을 수행; Babel 8 로딩과 24.0.0 설치 없음 | 최소 지원 runtime floor이며 release runtime은 아님 |
| Exact Node `24.11.0` | PR: 독립 frozen install/fresh build와 영향받는 package test, 관련 4종 starter smoke 및 조건부 Node 회귀; full PR: 모든 package; extended: 전체 검증과 browser journey | Babel 8의 최소 compiler toolchain floor |
| Locked Node `24.x` | 선택된 primary PR 검증, 관련 docs와 생성 starter dev/production browser matrix; full PR과 extended는 모든 primary 검사 유지 | Canonical 개발 검증 및 Changesets release runtime |
| Locked Node `26.x` | PR: 독립 frozen install/fresh build와 영향받는 package test, 관련 4종 starter smoke; full PR: 모든 package; extended: 전체 검증과 browser journey | Forward verification 전용이며 publish에 사용하지 않음 |
| Bun, Cloudflare Workers | 기존의 독립 adapter/native-runtime lane | Runtime-native 배포 계약 |

`tooling/ci/local-verification-manifest.json`의 공통 catalog는 17개 task 정의를 유지합니다. 정의 수와 profile별 실행 task 수는 다릅니다. `tooling/ci/local-verification.mjs`가 계획을 고정하고 `tooling/ci/verification-runner.mjs`가 실행하며, `.github/workflows/node-verification.yml`은 호출마다 task 하나를 실행합니다. `.github/workflows/ci.yml`의 job 수에는 `plan`, `host`, 필수 `Verify` 집계가 포함됩니다.

| Plan | Manifest definitions | Execution tasks | Expanded jobs | Secondary compatibility |
| --- | --- | --- | --- | --- |
| Full PR (`profile=pr`, `mode=full`) | 17 | 25 | 28 | Runtime마다 package 4개 shard + starter smoke 1개 task |
| Extended (`profile=extended`, `mode=full`) | 17 | 17 | 20 | Runtime마다 전체 검증을 수행하는 composite task 1개 |
| Scoped PR (`profile=pr`, `mode=scoped`) | 17 | 선택에 따라 다름 | 선택에 따라 다름 | 선택한 runtime마다 composite task 하나, 범위가 넓으면 package shard 하나 추가 |

Scoped PR에서 선택한 패키지 테스트 파일이 500개 이상이면 세 런타임 각각에서 동일한 패키지 필터로 Vitest를 두 샤드로 나눠 실행합니다. 첫 작업은 선택한 별도 명령과 조건부 smoke 검사를 모두 유지합니다. 두 번째 작업은 런타임별 준비 단계만 반복한 뒤 나머지 절반을 검사합니다. Primary 두 작업은 검증된 빌드를 사용하며 보조 런타임은 작업마다 독립적으로 빌드합니다. 로컬과 CI 모두 두 샤드의 결과가 필요합니다.

Full PR에서만 `compatibility-floor`와 `compatibility-next` 정의를 각각 `compatibility-floor-1`–`compatibility-floor-4`와 `compatibility-floor-smoke`, `compatibility-next-1`–`compatibility-next-4`와 `compatibility-next-smoke`로 확장합니다. 각 task는 해당 보조 Node에서 독립 `pnpm install --frozen-lockfile`과 fresh `pnpm build`를 실행합니다. Package task는 `--shard=i/4 --maxWorkers=1`로 실행하고 JSON/default reporter 및 `/evidence/<task-id>-vitest.json`을 남깁니다. Smoke task는 runtime마다 기존 locked 4종 starter smoke를 한 번 실행합니다. 보조 runtime 전체로는 독립 install/build 10회이며 primary build 산출물로 보조 compiler 검증을 대체하지 않습니다. Scoped PR은 영향 package와 조건부 starter smoke를 같은 composite task에서 검증하며 extended는 보조 runtime마다 전체 typecheck, lint, `test:verify`, full starter matrix를 한 번씩 유지합니다. Build, compatibility, 나머지 검증 task의 workflow partition은 서로소이며 모든 planned task를 포함해야 합니다.

Full primary package test는 4개 shard, tooling은 2개 shard를 유지합니다. 선택된 apps/examples와 직접 Node 회귀는 `tooling-1`에 남고, matching suite가 없는 apps 명령은 명시적인 not-applicable로 기록합니다. Browser 설치와 전체 `capture tooling`은 primary build에 의존하는 `react-product`가 유일하게 소유하며 tooling domain receipt의 필수 producer도 `react-product`입니다. `tooling-1` 성공은 누락된 제품 receipt를 대신하지 않습니다. Scoped PR도 기존 React/example 선택 조건이 참일 때만 제품 task를 한 번 선택합니다. Capture 내부 build/browser/fault/복구 순서와 정상 배포 복원은 유지하고 `starters`의 별도 `capture starters`도 유지합니다. Primary build는 선택 package artifact와 필요한 경우 runtime-floor bundle을 제공합니다. Exact Node `24.0.0`은 workspace dependency 설치와 Babel 로딩 없이 bundle을 실행합니다.

`.agents/` 또는 `tooling/` 아래 JavaScript·TypeScript 스크립트를 변경하는 full PR은 기존 `compatibility-floor-smoke`에서 `pnpm test:node`도 정확히 한 번 실행합니다. 고정된 `compat24` Node `24.11.0`에서 해당 task의 독립 frozen install과 fresh build 뒤에 실행하며 script/package 혼합 입력도 중복 실행하지 않습니다. Scoped PR의 `tooling-1`이 `selection.toolingPaths`에서 `node --test`를 선택하면 기존 `compatibility-floor` composite task에서도 같은 경로를 실행하고 선택된 package test와 조건부 starter smoke를 유지합니다. 무관한 email leaf와 일반 문서만 바뀐 경우 floor Node 실행을 추가하지 않습니다. Node `26.x`에는 Node suite를 추가하지 않으며 extended 보조 검증은 이미 `test:verify`에 포함된 suite를 중복 실행하지 않습니다.

Full PR은 새 job·install·build 없이 기존 floor smoke에 Node suite 실행 시간만 추가합니다. Scoped plan은 floor task가 아직 선택되지 않은 경우에만 기존 composite task와 독립 install/build 비용을 추가하며, 이미 선택된 경우 그 bootstrap을 재사용합니다. 완료된 최종 head 실행에서 실제 GitHub 경과 시간과 합산 job 경과 시간을 기록해야 합니다. 계획만으로 비용 절감이나 15분 예산 충족을 입증할 수 없습니다.

선택된 `react-product`는 기존 post-build task matrix에서 먼저 내보내며 나머지 task의 상대 순서와 고정된 plan 순서는 유지합니다. 이는 matrix 생성 순서의 우선 배치이며 GitHub의 실제 시작 시각을 보장하지 않습니다. 속도 개선 여부는 새로운 CI 실측 전까지 미확인입니다.

이 정책은 기존의 세 버전 전체 PR matrix를 전체 primary profile과 두 compatibility profile로 대체합니다. Package engine 지원 범위는 바꾸지 않지만 보조 버전의 PR 검증 범위는 좁아집니다. 위의 조건부 floor Node 회귀를 제외한 보조 버전의 전체 typecheck, lint, tooling, apps/examples, browser 검증은 `.github/workflows/extended-verification.yml`과 `.github/workflows/release.yml`의 exact-source 선행 검증으로 이동합니다. 이전 정기 실행의 성공은 publishing commit의 extended 검증을 대신하지 않습니다.

`tooling/ci/environment.lock.json`은 공통 Debian Linux/arm64 검증 환경의 정확한 버전과 다운로드 checksum을 고정합니다. 기본 Node 24 patch는 `node.primary`로 결정합니다. pnpm 10 patch를 갱신할 때는 루트 `package.json`의 `packageManager`(`pnpm@<major.minor.patch>`)와 lock의 pnpm 버전, tarball URL, checksum을 하나의 리뷰 대상 변경으로 함께 갱신하세요. CI 계획 단계와 로컬 호스트는 이미지 조회·재사용·빌드 전에 이 값들이 일치하는지 검증하며, 현재 작업 디렉터리와 무관하게 workspace 루트의 manifest를 사용합니다. 선언이 없거나 형식이 잘못됐거나 서로 다르면 실패합니다.

Docker build context에는 workspace manifest가 들어가지 않습니다. 이미지 installer와 checkout 없이 실행하는 probe는 lock을 직접 사용합니다. Installer는 기본 PATH의 Node를 고정된 버전별 설치 디렉터리에 연결하고, probe는 PATH가 설치된 Node와 pnpm 실행 파일을 가리키며 실제 버전도 일치하는지 검사합니다. Compatibility task는 계속 각자의 Node runtime을 사용합니다. 별도 벤치마크 및 배포 도구 정책은 변경되지 않습니다.

정기 실행은 lock을 자동 변경하지 않고 사용 가능한 Node 24/26 버전을 보고합니다. 생성 starter의 PR 검증은 `tooling/cli/verification-locks/`의 리뷰된 snapshot 4개를 사용합니다. 외부 resolution은 고정하고, 현재 소스의 internal tarball integrity는 dependency graph가 snapshot과 일치할 때만 다시 연결합니다. Graph가 바뀌면 재생성 안내와 함께 실패합니다. 실제 fresh 설치 결과를 `tooling/cli/starter-lockfile.mjs`의 `captureStarterSnapshot`과 고정된 Bun YAML parser로 수집하고 dependency 변경을 리뷰한 뒤 locked matrix를 실행하세요. 독립 sandbox 명령은 기본 fresh resolution을 유지하며 extended profile도 별도의 fresh-resolution starter matrix를 실행합니다.

CI에서는 `plan`이 끝난 뒤 `host`가 빌드 및 호환성 검사와 병렬로 실제 Docker runner fixture를 실행합니다. 로컬 명령은 작업을 분배하기 전에 이 검사를 실행합니다. 두 경로 모두 테스트 container 안에서 Docker fixture를 재귀 실행하지 않고 source 격리, artifact 복원, 실패 증거를 검증합니다. Daemon을 사용할 수 없으면 이 gate를 skip하지 않고 실패합니다.

Task는 pnpm의 integrity 검증을 거친 package store를 재사용하지만 checkout과 `node_modules` 배치는 분리합니다. Workspace build output은 검증된 build archive로만 task 경계를 넘습니다. 재실행 job은 attempt별 task 증거를 저장한 뒤 canonical artifact alias를 갱신하므로 이전 실패 log와 browser trace도 보존합니다.

호환성 task는 workspace, `dist`, `node_modules`를 공유하지 않습니다. 같은 상대 `dist` 경로의 동시 격리 검증은 각 task가 token을 쓴 뒤 양쪽 ready event를 모두 받아야 release하고, 그 뒤 자기 token만 보이는지 검사합니다. 고정 sleep이나 종료 시각의 우연한 중첩을 격리 증거로 사용하지 않습니다. Immutable image cache는 environment lock, Dockerfile recipe, installer로 key를 정하고, cache hit에서도 각 job의 image restore/load와 runtime probe는 필요합니다. Task 증가에 따른 반복 image 준비·install·build는 없어지는 비용이 아닙니다.

`pnpm verify:local --base-ref <sha>`는 격리된 Linux/arm64 container에서 같은 PR task를
실행하고 exact-head receipt를 기록합니다. `--plan`은 성공 증거 없이 고정 계획만
출력하며 `--profile extended`는 보조 버전의 전체 검증도 실행합니다.
Docker는 arm64 실행, Linux 소유 writable volume, Unix socket 접근, host-network
fixture 연결을 지원해야 합니다. Apple Silicon과 GitHub `ubuntu-24.04-arm`은
native로 실행합니다. Source와 file-watch 검증은 macOS bind mount가 아닌 Linux volume에서
실행합니다. 환경을 사용할 수 없으면 실패하며 native macOS나 Linux/amd64 실행으로 조용히
대체하지 않습니다.

반복 개발 시 PR 검증 예산은 로컬 15분(900초)과 이후 GitHub 15분(900초)이며,
각각 완료된 canonical 실행으로 따로 판정합니다. GitHub 예산 구간은 가장 이른 job의
`started_at`부터 필수 `Verify`의 `completed_at`까지입니다. Run 생성부터 완료까지의
전체 시간도 보존하고 최초 큐 대기와 dependency 해제 후 runner 대기를 따로 보고하되
사용자가 체감하는 전체 시간에서 빼지 않습니다. 고정 환경의 최초 provisioning만
별도 분류합니다. 반복 image restore/load/probe, artifact 전달, 소스 설치, build,
test, 증거 upload와 최종 집계는 반복 실행 예산에 포함됩니다.

병렬화는 대기를 줄이려는 구조이며 속도나 비용 절감을 입증한 결과가 아닙니다.
늘어난 job과 runtime별 반복 build는 합산 runner 경과 시간을 증가시킬 수 있으므로
이를 별도 보고해야 합니다. 합산 job 경과 시간은 CPU 사용량이나 청구 비용이 아닙니다.
Job 수나 `--plan` 성공만으로 예산 충족을 판단하지 않습니다. 예를 들어 실제 최종
판정이 17분(1020초)이면 15분 예산은 FAIL이며, 이전보다 빨라도 충족으로 표시하지
않습니다. 예산 미달은 완료·머지 전에 결과와 별도 owner 결정을 요구합니다.
완료된 canonical local 실행이 없으면 로컬 15분은 NOT MEASURED이며 GitHub 성공이나
host-native 검사로 증명할 수 없습니다. 실측 전 속도 개선 여부는 미확인으로 남깁니다.
준비 산출물은 source와 output inventory를 검증한 경우에만 재사용하며, standalone
준비와 fresh build 자체를 시험하는 테스트는 기존 build를 그대로 실행합니다.

Receipt는 source tree, base/diff, profile, catalog, environment lock, 실제 runtime/browser
버전, 필수 task 결과와 log/artifact digest를 묶습니다. 이전 host-native receipt는 이
Linux profile의 증거가 아닙니다. GitHub 권한, artifact 전달, queueing, 외부 장애는 여전히
원격 증거가 필요합니다. Failure census는 나중 실행이 성공해도 실패한 attempt를 보존합니다.

Receipt identity는 시작, 각 command boundary, finalization의 clean Git status digest도
묶습니다. Artifact consumer는 exact run/name/SHA/digest provenance를 사용하며,
관측된 intermediary `403`와 좁은 transient `5xx`에만 bounded retry를 적용합니다.
Authentication, 일반 authorization, malformed metadata, expired artifact, digest mismatch는
즉시 실패합니다. Census는 attempt detail과 attempt별 job을 조회하고 엄격한 UTC
`[since, until)` window를 적용하며 pagination/completeness limit을 성공으로 숨기지
않고 기록합니다.

전체 검증의 package build는 같은 workflow run, commit, Node 버전 안에서만 전달합니다. Runtime-floor bundle은 compiler Node에서 exact Node `24.0.0`으로 의도적으로 전달하되 같은 run, commit, artifact identity, digest 검증을 유지합니다. 패키지의 `dist`와 CLI의 생성 dependency metadata를 tar로 보존하여 실행 권한과 symbolic link를 유지하며, 공개 선언 검증 fixture나 package global setup을 우회하지 않습니다. 생성 starter 검증은 테스트 종료를 기다리지 않고 빌드 뒤에 실행합니다. 최신 `24.x`가 기존의 중복 PR 검증을 통합하고 `pnpm verify:docs`를 한 번 실행합니다. Aggregate gate는 필수 job의 failure, cancellation, skip을 성공으로 처리하지 않습니다.

두 native task가 유지되는 모든 runtime별 검증을 보존합니다. `native-bun`은 각자 고정된 버전으로 Bun routing/lifecycle과 Drizzle을 실행합니다. `native-web`은 모든 Bun/Workers portability 사례와 두 native cookie 명령을 실행합니다. Job을 묶어도 floor runtime을 최신 버전으로 대체하지 않습니다. 필수 명령 실패, 증거 누락, 취소, 예상치 못한 skip은 `Verify`를 차단합니다.

기존 primary `packages-1` task는 다음 세 명령도 각각 소유합니다.
`pnpm --filter @fluojs/platform-nextjs test:e2e`,
`node --test packages/email/tests/queue-binary-attachments.node.test.mjs`,
`node --test packages/discord/src/webhook-cancellation.test.ts`.
Full PR과 extended plan은 세 명령 모두 유지하고, scoped plan은 전이 reverse
dependent를 포함해 해당 package가 선택될 때 각 명령을 유지합니다. Task 내부의
frozen install 뒤 provenance로 묶인 primary build archive를 소비합니다.
Next는 public distribution 파일과 packaged loader를 임시 실제 Next
dev/build/start 앱에 staging합니다. Email은 recording transport/queue fixture로
emitted public root와 queue export를 실행하고, Discord는 emitted webhook module을
직접 import합니다. Source Vitest, packed installation, native database 및 provider
delivery 증거와는 각각 구별합니다.

Next는 pnpm의 peer 배치를 포함해 자체 설치 경로에서 React와 React DOM을 찾으므로 두 패키지의 루트 워크스페이스 링크가 필요하지 않습니다. 실제 호스트 검사 후 정리 동작을 확인하려면 `FLUO_E2E_FAIL_OPERATION=1 pnpm --filter @fluojs/platform-nextjs test:e2e`를 실행합니다. `FLUO_E2E_EXPECTED_OPERATION_FAILURE`와 함께 0이 아닌 코드로 종료되어야 합니다. 보고서는 최초 실패와 각 자식 프로세스 종료, 게이트 종료, 임시 앱 삭제를 기록합니다. 정리도 실패하면 원래 작업 오류를 먼저 보존합니다.

`native-web`은 별도 real-workerd cookie 명령과 함께 독립 injected lifecycle 명령인
`node --test tooling/native-runtime/cloudflare-workers-response-cookie-conformance-harness.test.mjs`도
실행합니다. 어느 native 명령도 이 harness를 import하는 것으로 대체하지 않습니다.
선택된 명령마다 순서가 있는 결과와 log digest를 남기며, 누락·실패·stale·변조된
증거는 집계를 차단합니다. Next의 `report.json`과 child command log는 성공과 실패
모두 task diagnostics로 복사합니다. 일반 문서만 변경한 plan에는 이 host/emitted/native
명령이나 build를 추가하지 않습니다. 이 admission은 17개 정의와 기존 task/job
partition을 유지합니다.

집중 검증 명령인 `test:node-floor`는 로컬 확인용으로 유지하며 전체 CI 검증을 대체하지 않습니다. 이 명령은 manifest 분류, 모든 scaffold profile, config env-file/watch 동작, 배포 portable runtime import, Node HTTP listener, adapter portability, 기존 Vite compatibility seam을 검증합니다. 필수 runtime-only lane은 exact Node `24.0.0`에서 실행되므로 CI는 runtime floor 검증을 더 최신인 24.x patch로 대체하지 않습니다.

## PR verification selection

고정 PR plan은 dependencies, devDependencies, peerDependencies,
optionalDependencies를 통해 변경 workspace owner와 전이 reverse dependents를
선택합니다. 선행 build에는 emitted declaration과 package manifest에 없는
native/starter/browser/packed consumer의 명시적인 edge가 포함됩니다.
Packed/starter inventory와 tooling declaration 검사는 무관한 package test를
선택하지 않고도 모든 package build를 요구할 수 있습니다. 선택 example은 공유
`integration-apps/tsconfig.json` typecheck를 유지합니다. Workspace filter가 공유 compiler
계약의 범위를 좁히지는 않습니다. 따라서 planner는 테스트 대상을 늘리지 않고
모든 예제가 직접 또는 간접적으로 의존하는 패키지를 빌드합니다.

일반 문서만 바뀌면 package runtime suite 없이 문서·governance를 실행합니다.
패키지 내부 Markdown은 해당 패키지·companion 테스트를 유지하면서 `verify:docs`도
선택합니다. Executable docs와 enforcement는 일반 문서가 아닙니다. Changeset만 변경하면
release 검사를 요구하며 문서 governance는 선택하지 않습니다. 웹사이트 빌드와 산출물
검증은 별도 `fluo-docs` 저장소가 담당합니다. Owner가 불명확하거나
local graph edge를 해석할 수 없는 경우, manifest 변경, 공통 CI/build/test 입력
변경은 full 검증을 강제합니다. `--full`, `CI_FORCE_FULL_VERIFY=1`,
`ci:full-verify` PR label은 full 검증을 명시적으로 요청하며 canonical plan에
고정됩니다. Extended 검증은 diff와 무관하게 항상 전체 suite를 선택합니다.

Build 복원은 prepared output 재사용 전에 선택 inventory와 plan digest를
인증합니다. Standalone global setup은 기존 build를 유지합니다. Workflow matrix,
artifact 생성·획득과 집계는 같은 plan을 따릅니다. 선택되지 않은 group만 skip할
수 있습니다. 선택 결과의 skip, 누락, 실패, 취소, stale 또는 tampered 증거는
항상 실행되는 `Verify`를 차단합니다. 선택되지 않은 build job이 skip되어도
문서 실행은 가능합니다.

## Portable package boundaries

`engines.node`는 Node 버전에 관한 설치 metadata이며 runtime selector가 아닙니다. npm은 보통 버전 불일치 경고를 내지만 `engine-strict`에서는 전이 의존성을 포함해 설치를 거부할 수 있습니다. Worker 안에서 Node 버전을 검사하거나 패키지를 portable하게 만들지는 않습니다. Bun은 현재 이 필드를 강제하지 않습니다. `node`와 `bun`을 함께 넣어 둘 중 하나라는 의미로 사용하거나 Workers engine 버전을 새로 만들지 마세요. Workers 배포 호환성은 host 설정이 소유합니다.

전체 공개 패키지 46개를 아래와 같이 분류합니다. 표의 패키지 이름에는 `@fluojs/` prefix가 붙습니다.

| Installation policy | Packages | Reason |
| --- | --- | --- |
| Package-wide Node engine 생략: 공통 root (23) | `auth`, `cache-manager`, `config`, `core`, `cqrs`, `cron`, `di`, `diagnostics`, `discord`, `email`, `event-bus`, `http`, `i18n`, `notifications`, `openapi`, `persistence`, `react`, `runtime`, `serialization`, `slack`, `terminus`, `throttler`, `validation` | 공통 계약, runtime-neutral 조합 또는 명시적인 host별 기능 경계입니다. 필수 first-party 의존성에도 Node 설치 제약을 두지 않습니다. |
| Package-wide Node engine 생략: native/mixed host (5) | `drizzle`, `platform-bun`, `platform-cloudflare-workers`, `socket.io`, `websockets` | 기존 Bun 또는 Workers 경로에 first-party Node 설치 제약을 부과하지 않습니다. Drizzle은 문서화된 비동기 Bun driver 경로만 지원하고 Socket.IO는 Node/Bun을 지원하며 Workers는 지원하지 않습니다. |
| 기능별 요구 사항만 적용 (5) | `graphql`, `microservices`, `prisma`, `redis`, `testing` | GraphQL은 부트스트랩 때 서버 의존성을 로드하고 WebSocket에는 Node HTTP 업그레이드가 필요합니다. TCP는 사용 시 `node:net`을 로드합니다. Prisma 트랜잭션은 호스트의 비동기 문맥이 필요합니다. Redis는 클라이언트를 생성할 때 기본 드라이버를 로드하며 `ioredis`는 필수 peer입니다. Testing은 mock 하위 경로에만 Vitest가 필요하고 네트워크 검사에는 해당 리스너가 필요합니다. |
| Node 리스너와 도구 `>=24.0.0 <27` (4) | `platform-express`, `platform-fastify`, `platform-nodejs`, `studio` | Express와 Fastify는 Node 어댑터에 의존합니다. 리스너는 Node HTTP와 스트림을 사용하며 Studio 뷰어는 Node HTTP 서버로 파일을 제공합니다. 하한은 검증된 지원 정책이지 해당 API가 처음 도입된 버전이 아닙니다. |
| Node 인증 `>=24.0.0 <27` (3) | `jwt`, `auth-http`, `passport` | JWT는 루트 import 때는 아니지만 실제 연산에 `Buffer`와 `node:crypto`를 사용합니다. HTTP 인증에는 JWT와 Node HTTP 문맥이 필요하고 Passport는 HTTP 인증 전략을 다시 내보냅니다. |
| Node 통합 `>=24.0.0 <27` (3) | `metrics`, `mongoose`, `queue` | Metrics는 Node 프로세스 수집기와 `prom-client`를 로드합니다. Mongoose는 트랜잭션 문맥에 `node:async_hooks`를 사용하고 Queue는 BullMQ와 `node:crypto`를 사용합니다. |
| Node compiler engine `>=24.11.0 <27` (3) | `cli`, `platform-nextjs`, `vite` | Babel을 사용하는 Node tooling입니다. Private root, examples, 생성 개발 toolchain의 기존 engines도 유지합니다. |

새 패키지는 기본적으로 Node 설치 제한을 두지 않습니다. 핵심 기능이나 필수 의존성이 Node를 요구하면 예외로 분류합니다. 33개 패키지가 `engines.node`를 생략하지만 모든 runtime의 호환성을 선언하지는 않습니다. Node 실행 지원 범위는 계속 `>=24.0.0 <27`입니다. 선택적 peer, 외부 의존성, driver, runtime별 subpath의 설치 및 실행 요구사항은 유지됩니다. 재귀 manifest 회귀 검사는 필수 first-party 의존성만 추적하며, 선택적 통합이나 외부 의존성의 runtime 동작을 보장하지 않습니다.

예를 들어 Workers HTTP는 `http` → `auth`, `core`, `di`, `validation`과 `runtime` → `diagnostics`, `persistence`에 의존합니다. 이 공통 경로에 Node 제약이 하나라도 남으면 Workers adapter가 생략해도 strict 설치에 영향을 줍니다. Node 전용 도구는 요구되는 Node 버전에서 별도로 설치할 수 있습니다.

근거: [npm engines 의미](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#engines), [Bun installer의 engine 처리](https://github.com/oven-sh/bun/blob/main/src/install/PackageManager/CommandLineArguments.rs), [Workers Node 호환성](https://developers.cloudflare.com/workers/runtime-apis/nodejs/).

Diagnostics root와 모든 public subpath는 host builtin, runtime 구현, Studio UI 및 import-time resource 없는 데이터 계약/reader입니다. Studio Node `>=24.0.0 <27`, CLI Node `>=24.11.0 <27`은 유지하며 선언 소유권 이전이 consumer 지원을 좁히지 않습니다.

Package-wide Node metadata는 모든 conditional export나 runtime-native adapter에 대한 주장이 아닙니다. 기존 런타임 동작은 [Bun](../../packages/platform-bun/docs/README.ko.md)과 [Workers](../../packages/platform-cloudflare-workers/docs/README.ko.md) 어댑터 문서의 계약을 따릅니다. Config의 in-memory root는 portable하게 유지됩니다. Env-file/기본 `.env` loading과 watch mode는 `>=24.0.0 <27`에서 지원하는 Node 전용 기능입니다. 기존 capability guard는 host가 builtin 경계를 제공하지 못할 때 계속 `CONFIG_RUNTIME_UNAVAILABLE`을 발생시킵니다. Import나 feature 호출에 새 Node version 검사는 없습니다.

생성된 Node HTTP(Fastify, Express, raw Node), mixed, 7개 microservice transport, React SSR + Fastify starter는 compiler toolchain engine range인 `>=24.11.0 <27`을 선언하고 `node24`로 빌드하며 `@types/node@^24.0.0`을 사용하고 Babel 8 의존성과 호환되는 Babel 8 config를 생성합니다. Bun의 engine 및 native build/start 명령은 유지됩니다. Workers의 기존 Node engine은 배포 isolate가 아니라 로컬 CLI/Wrangler tooling을 설명합니다.

## Migration

1. 영향받는 package를 업그레이드하기 전에 Node 20/22 로컬 설치, CI runner, 배포 host를 최신 Node 24 LTS로 교체하세요. 애플리케이션 `engines.node`에는 runtime package의 경우 `>=24.0.0 <27`을, CLI 생성 프로젝트 같은 Babel 8 compiler toolchain host는 `>=24.11.0 <27`을 사용하고, `--ignore-engines`를 migration 대신 사용하지 마세요.
2. Build 및 runtime stage의 `node:20-slim` 같은 container base image를 `node:24-slim`으로 교체하세요. 이미지를 다시 빌드하고 native addon을 포함한 dependency를 새 runtime에서 다시 설치하세요.
3. CLI를 업그레이드해도 기존 생성 Node 프로젝트는 자동 수정되지 않습니다. Vite server build target을 `node20`에서 `node24`로, Node typings를 `@types/node@^24.0.0`으로, Babel dependency를 Babel 8 기준선으로, `engines.node`를 `>=24.11.0 <27`로 변경하고 프로젝트에서 선택한 package manager로 lockfile을 갱신하세요.
4. Node 24에서 애플리케이션 install, build, typecheck, test를 실행하세요. HTTP listener와 microservice startup/shutdown, 해당하는 경우 첫 React page 및 hydration도 확인하세요. 애플리케이션이 이 전체 범위를 광고한다면 exact `24.0.0`과 최신 `26.x` 검증도 유지하세요.
5. 비 Node 배포에서는 native engine metadata와 배포 명령을 유지하고 Node-hosted 개발 tooling만 업그레이드하세요. Portable host에서는 Node env-file/watch 지원을 가정하지 말고 명시적인 in-memory config map을 전달하세요.

다음 coordinated release의 전체 순서(Node → 패키지 → import → config/toolchain)는 [소비자 마이그레이션 가이드](../getting-started/migrate-node24.ko.md)를 따릅니다. Config의 Node 전용 feature 지원을 포함해 stable public package마다 explicit major intent를 선언하며 React는 0.x minor를 유지합니다. Package version과 changelog는 Changesets만 생성하고 실제 출시와 문서 공개는 maintainer가 수행합니다. #3169는 user-run release까지 umbrella로 유지됩니다.
