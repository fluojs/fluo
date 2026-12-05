# Book 저장소 이전 (#4330)

[English](./book-repository-migration.md)

[현재 시리즈](https://github.com/fluojs/fluo-books/blob/main/book/README.ko.md)는 `fluojs/fluo-books`에서 읽습니다. 이전 위치를 인용할 때는 [고정한 프레임워크 원본](https://github.com/fluojs/fluo/tree/984140aec8e1cab4d6c84da27bc2c8fa75a33d51/book)을 사용하세요. GitHub는 기존 프레임워크 Book URL을 새 저장소로 리디렉션하지 않습니다.

## 루트 원고 제거 (#4331)

제거 후보는 프레임워크 checkout에서 원고 경로 273개를 제거합니다. 유지하는 정확한 경로는 다음 두 언어의 호환성 문서 26개입니다.

| English | Korean |
| --- | --- |
| `ch01-microservices-intro.md` | `ch01-microservices-intro.ko.md` |
| `ch02-tcp.md` | `ch02-tcp.ko.md` |
| `ch03-redis-transport.md` | `ch03-redis-transport.ko.md` |
| `ch04-rabbitmq.md` | `ch04-rabbitmq.ko.md` |
| `ch05-kafka.md` | `ch05-kafka.ko.md` |
| `ch06-nats.md` | `ch06-nats.ko.md` |
| `ch07-mqtt.md` | `ch07-mqtt.ko.md` |
| `ch08-grpc.md` | `ch08-grpc.ko.md` |
| `ch18-graphql.md` | `ch18-graphql.ko.md` |
| `ch21-express-node.md` | `ch21-express-node.ko.md` |
| `ch16-email.md` | `ch16-email.ko.md` |

위 표의 경로는 모두 `book/intermediate/` 아래에 있습니다. 나머지 네 경로는 `book/beginner/` 아래에 있습니다.

| English | Korean |
| --- | --- |
| `ch18-health.md` | `ch18-health.ko.md` |
| `ch19-metrics.md` | `ch19-metrics.ko.md` |

이 경로는 배포된 GraphQL, Microservices, Platform NodeJS README의 참조와 두 소개 장의 `123-transport-capability-chooser`를 보존합니다. 추가된 여섯 문서는 EN/KO 마이그레이션 가이드와 CONTEXT의 보호된 Email 마이그레이션 섹션 및 Terminus와 Observability 참조를 보존합니다. 각 canonical chapter를 가리키는 문서이며 리디렉션이나 전체 원고가 아닙니다. 나머지 기존 프레임워크 `blob/main/book/`, `tree/main/book/` URL(시리즈 허브, manifest, 집필 문서, 권별 목차, 장 및 fragment)은 기존 위치에서 제공을 중단합니다. 학습은 대상 저장소의 해당 경로를, 과거 인용은 고정 원본을 사용하세요.

Root `verify:docs`는 기존 명령 구성인 knowledge, package-guide coverage 및 `book:check`를 유지합니다. Root의 `book:check`와 `book:check:ko`는 모두 EN/KO 호환성 문서 13쌍(26개 경로), 정확한 canonical 장 URL 및 필수 기존 heading과 fragment를 오프라인으로 검사합니다. 실행 가능한 프레임워크 예제와 엄격한 원고 fixture 회귀는 `pnpm docs:examples-check` 및 `pnpm exec vitest run --project tooling tooling/docs/verify-book-series.test.ts --maxWorkers=1`을 별도로 실행해 확인합니다. 실제 원고 집필 검증은 Book 저장소가 담당합니다. 아래 과거 receipt는 기록한 head에만 해당하며 이 제거 후보의 검증 결과가 아닙니다.

CONTEXT의 장 경로 링크 label 및 inline code·경로 이름은 해당 Book 장을 식별하는 표기이며 필수 로컬 프레임워크 input이 아닙니다. 남은 상대 링크는 유지하는 호환성 문서만 가리키며, 나머지 실제 장 링크는 대상 저장소를 사용합니다. 과거 snapshot 인용과 synthetic fixture 경로는 원래 의미를 유지합니다.

| 리비전 | 검증 근거 |
| --- | --- |
| 프레임워크 원본 `984140aec8e1cab4d6c84da27bc2c8fa75a33d51` | 이전 판, 집필 기준, manifest를 포함해 `book/` 아래 299개 추적 경로가 있습니다. |
| 보존 import `b5138c96da1568e0c2634765ea67407da57ef8df` | 대상 `main`에서 도달할 수 있으며 299개 경로·mode·blob이 원본과 일치합니다. |
| [초기 대상 `69ee98e`](https://github.com/fluojs/fluo-books/tree/69ee98e608a515e1e5390c9d01d78dd1599c137f) | coverage와 anchor의 두 결함을 수정하기 전 독립 CI [run 46862730062](https://github.com/fluojs/fluo-books/actions/runs/46862730062)가 성공했습니다. |
| [정정된 대상 main `c52b5196a35f94202964383f4bdbd746520c8e78`](https://github.com/fluojs/fluo-books/tree/c52b5196a35f94202964383f4bdbd746520c8e78) | 초기 대상의 원고 299개 경로는 변경되지 않았습니다. 독립 main CI [run 47080088369](https://github.com/fluojs/fluo-books/actions/runs/47080088369)가 성공했습니다. |

2026년 12월 2일 대상 저장소의 frozen install, `book:check:ko`, `book:check`, `test`, `verify`가 모두 종료 코드 0으로 끝났습니다. 72장(24/28/20), 양 언어의 내부 fragment 1,324개, 테스트 22건을 검증했습니다. 깨져 있던 링크 58개를 수정해 이 실행에서 남은 오류는 없었습니다. 별도 비공개 백업도 원본 blob 299개와 일치했습니다. 이는 72개 완성 앱을 빌드·배포하거나 실제 데이터베이스·브로커·메일·결제 연동을 검증한 결과가 아닙니다.

2026년 12월 3일 [PR #1](https://github.com/fluojs/fluo-books/pull/1)에서 독립 리뷰의 두 blocker를 수정했습니다. Package coverage는 고정 manifest 46개의 inventory를 digest `9107e4019f7b890816e70fbf8c9a4090ef5492b6bb7a27c9da7751df27350cf2`에 바인딩하며, 장의 packages와 framework inventory를 동시에 축소하는 negative regression을 거부합니다. Framework website alias는 MDX 파일 8개의 실제 고정 anchor에 fragment를 대조하고 존재하지 않는 fragment를 negative regression으로 검출합니다. `f1c0b48c5f0703208bf0c0c02723f8c88c988c5c`에서 독립 리뷰와 [PR CI 47078744737](https://github.com/fluojs/fluo-books/actions/runs/47078744737)가 통과했습니다. 해당 head와 정정된 main은 tree `1342c8d1fa4a863e57348c2797bf7eac90019850`가 동일합니다. 정정된 main의 로컬 검증에서 원격 main 일치, import 조상 관계 및 정확한 import tree 299개 항목을 독립적으로 확인했습니다. Frozen install, `book:check:ko`, `book:check`, `test`, `verify` 모두 종료 코드 0이었습니다(Node 24.21.0, pnpm 10.4.1). 두 모드 모두 72장을 검사했고 테스트 25건이 모두 통과했습니다. 양 언어 내부 Markdown fragment는 1,324개로 유지되었으며 오류는 없었습니다. 이는 framework website anchor의 개수가 아닙니다.

FluoBlog의 제품 개발 과정, FluoShop의 결제·재고 실험, Internals의 소스 추적은 Book이 소유합니다. 의도적으로 실패하는 예제와 비교 실험은 학습 자료이지 프레임워크 보장이 아닙니다. 공개 import, 기본값, 실패, lifecycle, 자원 소유권은 기존 프레임워크 Docs 및 위임된 패키지 README가 정의합니다. Root CI는 Book 저장소에 네트워크로 접근하지 않고도 이를 검사할 수 있어야 합니다.

## 참조 목록과 호환성

`node tooling/docs/book-reference-inventory.mjs HEAD`는 전후 Git tree, 각 literal의 경로·행·분류와 추적 원고의 canonical 목적지를 출력합니다. 고정 원본에서 `book/`은 739행에 883회 나타나며 그중 5행에는 `main/book/`도 있습니다. 두 수치는 배타적이지 않습니다. 739행 중 `tooling/` 422행, `docs/` 166행, 과거 `metrics.txt`·`pr.diff` 74행, `packages/` 39행, `examples/` 12행, `apps/` 10행, `.agents/` 8행, 두 루트 README 4행, `book/` 4행입니다.

| 이전 소비자 | 이전 후 소유자 | 결정과 근거 |
| --- | --- | --- |
| 루트·Docs·예제 인덱스와 영문 웹사이트 링크 | 읽기는 `fluojs/fluo-books`, 프레임워크 보장은 Docs | 현재 진입점에서는 해당 언어 또는 장으로 연결합니다. 프레임워크 요약의 이전 판 상세 링크는 보존 트리에서 열립니다. #4331 이후 리디렉션을 전제하지 않습니다. |
| 출하되는 README의 참조 | 해당 패키지가 API를 소유 | 탐색 링크만을 위해 여러 패키지를 릴리스하지 않고 유효한 기존 경로를 유지합니다. Email 마이그레이션 gate는 EN/KO README를 요구하므로 새 framework guide 링크에는 patch Changeset을 포함합니다. |
| 장 직접 읽기, 코드 블록, sentinel, 변경 trigger | 로컬 framework guide·패키지 source·실행 테스트 | JWT는 계속 타입 검증과 provider graph probe를 수행하고 Config는 네 가지 recipe를 변이시킵니다. HTTP 어댑터의 public import와 양 언어 테스트 guide의 `.test`·`.spec` 발견도 검사합니다. Runtime·DI source 범위는 공통 SHA-256 fixture와 대조합니다. |
| Book 구조와 검사 선택 경로 | 앞으로의 집필은 대상 검사, 보존 사본은 root 검사 | manifest, EN/KO, 잘못된 경로 fixture와 CI 전체 검사 선택을 유지합니다. Framework CI는 Book을 다운로드하거나 대상 CI를 framework 테스트로 간주하지 않습니다. |
| Agent 지침, 과거 보고서, 이전 URL | 저장소 workflow 소유자; 과거 기록은 고정 | 교육용 변경은 agent가 대상 저장소에서 확인합니다. 과거 보고서는 고쳐 쓰지 않습니다. 행별 목록은 이전 URL을 상대 경로 및 모의 fixture와 구분합니다. |

이관한 원고에는 독립적인 앱 빌드가 없습니다. 검증에서 test/spec 발견 실습을 실제로 실행하지만 장별 제품 앱을 인증하지는 않습니다. 루트 작성 diff는 대상 SHA가 아니라 실제 root `git rev-parse HEAD`, `git merge-base origin/main HEAD`, `git diff --exit-code <merge-base> HEAD -- book/`로 확인합니다. 구현 때 관찰한 `origin/main`은 `528cb7d312d71435288da085b20172932532ecb0`, 이슈와의 merge-base는 고정 원본이었습니다. 확인한 Book 및 웹사이트 진입점에는 sibling diff가 없었습니다. 전체 로컬 `pnpm verify:local`은 요청되지 않았습니다.

#4326이 `8071311a76571728cc334b8918b21d4598bbc031`로 병합된 뒤, 통합에서는 보존된 299개 경로에 새 변경을 작성하지 않고 sibling의 Book 변경을 유지하며 `apps/docs/` 제거 상태를 보존했습니다. 웹사이트 검증은 이제 `fluojs/fluo-docs`가 소유합니다. 해당 저장소의 [PR #1](https://github.com/fluojs/fluo-docs/pull/1)은 메시징 가이드의 Book 링크 다섯 개(Event Bus, CQRS, Queue, Cron, Notifications)를 정정했으며, 리뷰한 head `c8850b1799000f261a2abb62b1c47eb683af0365`의 [PR CI 47090856035](https://github.com/fluojs/fluo-docs/actions/runs/47090856035)가 통과했습니다. 병합된 main `da4ec46ab617d31b89a063220d7c6aa1b311f2be`의 [독립 main CI 47091404610](https://github.com/fluojs/fluo-docs/actions/runs/47091404610)도 통과했습니다. 커밋 전 로컬 검사에서도 guide test 114개, route 109개, 내부 링크·앵커 1,812개와 렌더링된 Book 링크 다섯 개를 확인했지만, 이 변경 상태의 artifact는 clean main CI receipt가 아닙니다. Framework root `pnpm verify:docs`는 이제 knowledge, package guide coverage 및 Book 검사를 실행하며 웹사이트 빌드와 locale 검사는 독립 소유 범위로 유지됩니다. 배포는 수행하지 않았습니다.

## Root 검증

아래 과거 결과는 대상 저장소 fix-back 이전에 해당합니다.

Node 24.21.0, pnpm 10.4.1에서 `pnpm book:check:ko && pnpm book:check`로 72장을 확인했습니다. 보존된 `book/`의 파일 읽기를 금지한 상태에서도 platform governance가 통과했습니다. `pnpm verify:docs`는 정적 페이지 113개를 빌드했고, 렌더링된 페이지 6개에서 새 저장소로 연결했습니다. 변경된 패키지 테스트 5개 파일에서는 66건이 통과했습니다. `node --test tooling/ci/verification-plan.test.mjs`는 63건이 통과했습니다. 실행형 Markdown은 회귀 shard를 선택하고 일반 문서는 문서 전용 plan을 유지합니다.

첫 read-only release-readiness 실행은 통과가 아닙니다. 하위 프로세스의 npm·pnpm을 고정한 뒤 package·app·tooling 테스트는 통과했으나 전체 CLI sandbox가 요구하는 Chrome channel을 실행하지 못했습니다. 이후 maintainer가 Chrome을 설치했습니다. 2026년 12월 3일 root head `d0f46e37bedfc1c4bf38d5e4dbc2c486b9a5b64e`에서 전체 `pnpm verify:release-readiness && node tooling/release/verify-changeset-release-lane.mjs --lane=stable --base-ref=origin/main` 재실행이 종료 코드 0으로 끝났습니다. 전체 CLI sandbox, read-only release-readiness 및 stable Changesets lane이 통과했습니다. 이전 실패 실행은 실패 기록으로 유지하며, smoke 전용 결과는 전체 검증이 아닙니다.

이 성공 receipt는 기록한 root head에만 적용되며, 이 문서를 정정하는 commit이나 이후 head에는 적용되지 않습니다. 정정된 head의 해당 검사와 root GitHub `Verify`에는 별도의 exact-head 근거가 필요하며, 대상 CI의 성공으로 대체할 수 없습니다. Canonical release workflow의 전체 release-readiness 검증 의무도 유지됩니다.

12월 3일 fix-back에서는 migration receipt 두 파일을 수정한 상태의 root HEAD `fe8796b44a5dcaab3673ea4fb0bc1d9b38e656fb`를 merge-base `984140aec8e1cab4d6c84da27bc2c8fa75a33d51`과 비교했습니다. 작성한 `book/` 변경은 없었으며 299개 경로 모두 존재했습니다. V5–V8, V9b 및 V10은 종료 코드 0이었지만 V9a(`FLUO_CLI_SANDBOX_PROFILE=smoke pnpm verify:release-readiness`)는 package Vitest suite에서 종료 코드 1이었습니다(4건 실패, 8,828건 통과). Smoke 또는 전체 release-readiness 성공이 아닙니다. 비공개 백업 재검증(V3)과 원래 동시 실행 Node suite(V11)는 lead가 확인할 항목이며, 최종 commit root head에는 별도 근거가 필요합니다. 로컬 browser 검사(V9c)는 실행하지 않았으며 planner가 선택한 원격 검사는 실제 결과 확인이 필요합니다.

실패한 실행의 inherited PATH에는 실행 가능한 `npm`이 없었습니다. 개별 assertion 메시지는 보존되지 않았으므로 이는 확인된 환경 차이이지 네 실패의 원인이 확정됐다는 뜻은 아닙니다.

이후 검증된 통합 head는 `660f83cfbfb298e66c0d1a6e16b3f8c96df36386`, 실제 merge-base는 `8071311a76571728cc334b8918b21d4598bbc031`입니다. 해당 head에서 집중 검사 command receipt 13개 모두 종료 코드 0이었습니다.

| 검사 | 명령 및 결과 |
| --- | --- |
| 준비 | `pnpm install --frozen-lockfile`, `pnpm build && pnpm prepare:react-typegen` 통과. |
| V1 | Git merge-base, 작성 Book diff 및 보존 경로 검사: 작성 변경 0건, 299개 경로. |
| V2–V4 | 대상 Git tree/remote main 검사, 비공개 백업 blob 대조(299개 일치, lead 소유), 대상 frozen install, `book:check:ko`, `book:check`, `test`, `verify` 통과. |
| V5 | `pnpm book:check:ko && pnpm book:check` 통과. |
| V6 | `pnpm exec vitest run --project tooling tooling/docs/verify-book-series.test.ts tooling/governance tooling/ci/detect-pr-verification-scope.test.ts --maxWorkers=1`: 104개 파일, 3,483건 통과. |
| V7 | `pnpm verify:platform-consistency-governance && node tooling/governance/package-production-inputs.mjs` 통과. |
| V8 | `pnpm verify:docs` 통과(knowledge, coverage 및 Book 검사이며 이전 root 웹사이트 빌드는 아님). |
| V9a | `FLUO_CLI_SANDBOX_PROFILE=smoke pnpm verify:release-readiness` 통과: package 664개 파일/8,832건, apps 16개 파일/108건, tooling 193개 파일/4,203건 및 HTTP, WebSocket HMR, build, typecheck, test, generator를 포함한 CLI sandbox smoke. |
| V9b | `node tooling/release/verify-changeset-release-lane.mjs --lane=stable --base-ref=origin/main` 통과. |
| V10 | `node --test tooling/ci/verification-plan.test.mjs`: 65건 통과. |

V9a는 Darwin arm64에서 Node 24.21.0, pnpm 10.4.1 및 실행 가능한 npm 11.19.0으로 실행했으며, inherited subprocess PATH 앞에 고정 pnpm bin과 공식 Node bin을 추가했습니다. `CI`와 `NODE_OPTIONS`는 설정되지 않았습니다. Root catalog는 위 apps 테스트를 선택했으며 웹사이트 suite는 선택하지 않았습니다. 독립 웹사이트 검증은 별도로 기록했습니다. Lead 소유의 원래 `pnpm test:node`(V11)도 기본 파일 간 동시 실행으로 통합 head에서 통과했습니다: 총 1,866건, 1,865건 통과, 1건 skip, 실패 0건.

이는 과거 exact-head 결과이며 이를 기록하는 문서 전용 commit 자체의 검증은 아닙니다. 새 head에는 별도로 첨부한 최신 lane 근거 및 exact-head 리뷰가 필요합니다. V9a는 smoke 전용입니다. V9c Chrome interaction/browser HMR 및 full-only `test:browser`는 maintainer 지시에 따라 로컬에서 보류하며, planner가 선택한 PR browser 검사는 실제 결과가 필요하고 canonical release workflow의 전체 `pnpm verify:release-readiness --skip-build` 의무는 유지됩니다. 전체 `pnpm verify:local` 및 새 root PR CI의 성공은 주장하지 않습니다.
