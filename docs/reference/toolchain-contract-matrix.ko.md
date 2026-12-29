# toolchain contract matrix

<p><strong><kbd>한국어</kbd></strong> <a href="./toolchain-contract-matrix.md"><kbd>English</kbd></a></p>

> **Deno: 제거됨.** `@fluojs/platform-deno`, `@fluojs/websockets/deno`, CLI Deno 대상을 활성 워크스페이스에서 제거했습니다([#3938](https://github.com/fluojs/fluo/issues/3938)). 공개된 `@fluojs/platform-deno` 18개 버전 전체(최종 `2.0.2`)가 deprecated입니다(2026-11-03 관측). 아래 Deno 자료는 아카이브 기록이며 유지보수되는 API가 아닙니다. [Deno 이전 가이드](../getting-started/migrate-from-deno.ko.md)를 따르세요.

기존 프로젝트의 다음 릴리스 준비는 [coordinated Node 24 migration](../getting-started/migrate-node24.ko.md)을 따르세요. Vite 8.2.2/Vitest 4.1.11 peer, Rolldown config, test-file Babel ignore 제거를 함께 다루며 CLI 업그레이드가 기존 config를 재작성한다고 가정하지 않습니다.

## 생성 앱 기준선

| 항목 | 계약 | 버전 / 비고 |
| --- | --- | --- |
| **TypeScript** | `v6.0+` | `strict: true`, `experimentalDecorators: false`, `module: esnext`, 생성 config는 deprecated `baseUrl` aliasing을 피함 |
| **Babel** | `v8.0+` | 루트 워크스페이스는 `@babel/core` `^8.0.6`, `@babel/cli` `^8.0.6`, `{ version: '2023-11' }` 구성을 쓰는 `@babel/plugin-proposal-decorators` `^8.0.2`, `@babel/preset-typescript` `^8.0.1`을 고정하고, 배포되는 Next adapter와 Babel을 사용하는 두 example도 같은 Babel 8 라인을 선언합니다. 제거된 `allowDeclareFields` 옵션은 전달하지 않으며 declaration-only field를 포함한 decorated field는 보존됩니다. Babel 8은 `.tsx` 파일에 JSX 파싱을 더 이상 암시적으로 활성화하지 않으므로 내장 `@fluojs/vite` transform은 `.tsx` 모듈에 대해 이를 복원합니다. 서드파티의 transitive Babel 7 의존성은 8으로 강제하지 않습니다. |
| **Vite** | `v8.2+` | 루트 워크스페이스는 Vite `^8.2.2`를 선언하고 정확히 8.2.2로 override합니다. 생성된 non-Deno 프로젝트도 `^8.2.2`를 선언하며 ESM config는 `build.rolldownOptions`를 사용합니다. `fluoDecoratorsPlugin()`이 Rolldown/Oxc보다 먼저 Babel로 애플리케이션 데코레이터를 변환하며 direct Oxc/esbuild decorator processing은 지원하지 않습니다. |
| **@fluojs/vite** | `v1.0+`; Node.js `>=24.11.0 <27` | 생성된 non-Deno Vite config 파일은 `@fluojs/vite`에서 `fluoDecoratorsPlugin()`을 import하며 React SSR starter는 server-build boundary에 이를 적용합니다. 이 플러그인은 Vite 애플리케이션 파일 데코레이터 변환을 소유하고, 배포된 Vite `>=6.2.0` peer 범위를 유지하며, eligible transform이 실행될 때까지 Babel peer loading을 lazy하게 유지하고, 실행 가능한 workspace Vite 8.2.2 coverage로 field-decorator metadata를 검증합니다. |
| **Vitest** | `v4.1+` | 루트, package-local workspace, 생성된 non-Deno toolchain은 `vitest` `^4.1.11`을 선언합니다. 생성 프로젝트는 `@vitest/coverage-v8` `^4.1.11`, `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })`, `@fluojs/core/metadata-preload`를 함께 사용합니다. |
| **Node.js** | Runtime package: `>=24.0.0 <27`; Babel 8 compiler tooling, private 워크스페이스, examples, 생성 프로젝트: `>=24.11.0 <27` | 고정된 primary `24.x`에서 전체 PR 검증과 docs를 한 번 실행합니다. Exact `24.11.0`과 고정된 `26.x`는 PR에서 각각 fresh install/build, 모든 package test와 4종 starter smoke를 실행하며, 전체 static/tooling/apps/examples/browser 검증은 정기 실행 및 정확한 release source의 publish 전 extended profile에서 수행합니다. Exact `24.0.0`은 workspace 설치와 Babel 없이 실행하는 필수 runtime-only 검증을 유지합니다. 로컬과 원격은 Linux/arm64 환경 및 task catalog를 공유합니다. Node 26은 publish하지 않으며 공통 및 다중 런타임 package는 분류에 따라 Node 설치 제약을 생략합니다. [지원 및 마이그레이션](./node-support.ko.md)을 참조하세요. |

## CLI 및 스캐폴딩 계약

| 목표 | 명령어 | 출력 계약 |
| --- | --- | --- |
| **프로젝트 생성 (기본 HTTP)** | `fluo new my-app` | 호환 기준선 스타터인 단일 패키지(single-package) Node.js + Fastify HTTP 앱을 생성합니다. |
| **프로젝트 생성 (명시적 HTTP)** | `fluo new my-app --shape application --transport http --runtime node --platform fastify` | 기본 HTTP 스타터와 동일한 생성 결과로 해석됩니다. |
| **프로젝트 생성 (React SSR + Vite)** | `fluo new my-app --starter react-vite-ssr` | 명시적인 client/server entry, `src/main.ts`의 Vite manifest loading, `src/app.ts`의 데코레이터 선언, `.tsx` 모듈의 JSX 렌더링, application-owned page rendering, direct JSX, hydration, real anchor, full-document navigation, 집중된 Vitest/Playwright check를 포함하는 고정 Node.js + Fastify HTTP React starter를 생성합니다. RSC, Server Functions, file routing, client route table, prefetch, data cache는 제외됩니다. |
| **프로젝트 생성 (microservice)** | `fluo new my-service --shape microservice --transport tcp --runtime node --platform none` | 실행 가능한 단일 패키지 TCP 마이크로서비스(microservice) 스타터를 생성합니다. `--transport redis-streams`, `--transport nats`, `--transport kafka`, `--transport rabbitmq`, `--transport mqtt`, `--transport grpc`는 전송별 dependency/env/proto 구성을 갖춘 다른 shipped starter 변형을 생성합니다. `@fluojs/redis` 같은 더 넓은 패키지는 추가 `fluo new --transport` 값이 아니라 스캐폴딩 이후에 붙이는 통합 선택지로 남습니다. |
| **프로젝트 생성 (mixed)** | `fluo new my-app --shape mixed --transport tcp --runtime node --platform fastify` | Fastify HTTP 앱 하나와 연결된(attached) TCP 마이크로서비스 하나를 함께 생성하는 혼합 단일 패키지 스타터를 생성합니다. |
| **대화형 위저드 (Interactive wizard)** | TTY에서 `fluo new` 실행 | non-interactive flag 경로와 같은 `standard` 또는 `react-vite-ssr` named starter를 선택합니다. Standard 분기는 shape-first schema를 이어가고 React 분기는 tooling, package manager, install, git 선택 전에 Node.js + Fastify HTTP를 고정합니다. |
| **CLI self-update prompt** | interactive TTY에서 `fluo <command>` 실행 | 캐시된 npm `latest` dist-tag로 `@fluojs/cli` 버전을 확인합니다. 새 버전이 있으면 현재 global install을 소유한 것으로 보이는 package-manager 명령(`npm install -g`, `pnpm add -g`, `bun add -g`, `yarn global add`, npm fallback 포함) 실행 여부를 먼저 묻고, 승인된 경우 같은 argv로 업데이트된 `fluo` 바이너리를 다시 실행합니다. `fluo new`와 `fluo create`는 스캐폴딩 전에 fresh cache를 우회해 첫 프로젝트 생성이 새로 배포된 CLI 동작을 더 빨리 반영하게 하며, 다른 non-help 명령은 일반 cache TTL을 유지합니다. CI, non-TTY, npm-script, `FLUO_NO_UPDATE_CHECK=1`, `--no-update-check`, 순수 help/version 경로, registry 실패에서는 prompt를 건너뜁니다. |
| **개발 watch restart** | 생성된 애플리케이션 프로젝트에서 `fluo dev` 실행 | Node 스타터는 기본적으로 fluo가 소유한 restart runner를 사용합니다. 이 runner는 filesystem burst를 debounce하고, restart 전에 content hash를 비교하며, noisy output/cache/editor 경로를 무시하고, 앱 로그 전용 출력·색상 보존·restart clear/header 동작을 일관되게 유지합니다. Primary 또는 fallback watcher에서 terminal error가 발생하거나, 필수 source target이 watcher 등록 전에 없거나 읽을 수 없게 되는 경우, fallback 획득이 전부 실패하는 경우, sibling watcher가 성공한 뒤 일부 필수 watcher 획득이 실패하는 경우, runtime에서 새 directory를 발견한 뒤 필수 watcher 획득이 실패하는 경우, 또는 traversal이 source coverage를 하나도 확보하지 못하는 경우에는 모든 watcher를 닫고, pending restart 작업을 비우며, signal handler를 제거하고, 기존 제한 시간 안에 앱 child를 종료한 뒤 exit code `1`로 종료합니다. 이 동작은 true HMR이 아니라 restart-on-watch입니다. Node 디버깅에는 `fluo dev --raw-watch` 또는 `FLUO_DEV_RAW_WATCH=1`로 runtime-native `node --watch` 명령을 복원할 수 있습니다. Bun/Deno/Workers는 `fluo dev` 추상성을 유지하되 runtime-owned watch/reload 동작(`bun --watch src/main.ts`, `deno run --watch --allow-env --allow-net --allow-read=.env src/main.ts`, `wrangler dev --show-interactive-dev-session=false`)을 기본값으로 사용합니다. Deno는 generated `AppModule`이 `Deno.env.toObject()`로 application-owned value를 snapshot하므로 broad env access를 유지합니다. fluo 소유 restart runner가 필요하면 `fluo dev --runner fluo` 또는 `FLUO_DEV_RUNNER=fluo`를 사용합니다. |
| **HTTP starter testing layout** | 생성된 non-Deno HTTP 애플리케이션 starter | 빠른 unit test는 `src/greeting/` 아래에 생성하고, slice/module graph test는 `src/greeting/greeting.slice.test.ts`에 두며, app dispatch test는 `src/app.test.ts`, 기본 e2e 스타일 suite는 `Test.createApp({ rootModule })`와 `app.request(...).send()`를 사용하는 `test/app.e2e.test.ts`에 생성합니다. 생성된 Vitest config는 `src/**/*.test.ts`와 `test/**/*.test.ts`를 모두 포함하고, 지원되는 script는 `test`, `test:watch`, `test:cov`, `test:e2e`를 포함합니다. 기존 `src/app.e2e.test.ts` 사용자는 request helper를 바꾸지 않고 해당 test를 `test/app.e2e.test.ts`로 이동할 수 있습니다. |
| **React starter verification** | 생성된 `react-vite-ssr` project | 설치된 CLI의 직접 `fluo dev`와 생성된 `dev` script는 동일한 restart lifecycle을 사용합니다. Vite가 SSR entry를 변환하고 development server에서 browser module/stylesheet를 제공하므로 production `dist`나 manifest가 필요하지 않습니다. Sandbox는 production build 전에 cold request, asset, browser hydration과 interaction, server/client 수정 반영, 종료를 검증합니다. `typecheck`, `test`, `build`, `start`는 별도 production lifecycle을 검증하며 `test:browser`는 build된 server에서 streamed HTML, manifest asset, warning-free hydration, real-anchor navigation, full-document `router.push(...)` navigation을 검증합니다. |
| **React page type generation** | `fluo typegen <module-path> --output <path>` | Runtime log를 suppress한 short-lived generation child에서 selected module을 bootstrap하고 child exit를 기다린 뒤 authoritative compiled `HandlerDescriptor`를 `createReactPageCatalog(...)`로 project하고 versioned artifact를 atomically publish합니다. `CREATE`, `UPDATE`, `UNCHANGED`를 보고하며 identical output은 다시 쓰지 않습니다. |
| **React page type check** | `fluo typegen <module-path> --output <path> --check` | Target write 없이 같은 bootstrap과 generation을 수행합니다. Exact current byte는 `UNCHANGED`/`0`, missing, stale, malformed, unsupported-version target은 각각 전용 diagnostic과 exit code를 사용합니다. |
| **React page type watch** | `fluo typegen <module-path> --output <path> --watch` | Bootstrap 전에 module directory 밖의 compiler-graph source/type-only/config input까지 watch합니다. Dependency를 갱신하고 100 ms burst를 coalesce하며 generation을 serialize합니다. Output/temp를 무시하고 invalidated publication을 거부하며 실패 시 last-valid output을 유지하고 shutdown에서 owned work/watcher/signal을 정리합니다. |
| **React consumer testing loop** | Vitest + `Test.createApp(...)` + TypeScript compile fixture + Playwright | Render-policy unit, direct page/missing-renderer request dispatch, typed route id/param 및 stale generation, aligned/mismatched hydration, production asset, JavaScript-disabled native form fallback을 검증합니다. 기존 fixture가 real package seam을 compose하므로 React-specific testing helper는 제공하지 않습니다. |
| **비-Node production lifecycle** | 생성된 Bun, Cloudflare Workers package script | Bun 생성 프로젝트는 `dev: fluo dev`를 유지한 뒤 `bun build ./src/main.ts --outdir ./dist --target bun`으로 빌드하고 `bun dist/main.js`로 시작합니다. Cloudflare Workers 생성 프로젝트는 `dev: fluo dev`를 유지하고, `wrangler deploy --dry-run`으로 빌드 검증하며, `preview: wrangler dev --remote --show-interactive-dev-session=false`, `deploy: wrangler deploy`를 노출하고, Wrangler native publish flow를 사용하도록 의도적으로 `start`를 생략합니다. |
| **리소스 생성** | `fluo g <type>` | 일관된 명명 접미사 (`.service.ts`, `.controller.ts`) 산출. Request DTO는 `fluo g req users CreateUser`처럼 명시적 feature 디렉터리를 대상으로 지정할 수 있습니다. `fluo g module User --with-slice-test`는 `src/users/user.slice.test.ts`를 생성하고, `fluo g resource User --with-slice-test`는 resource-level provider override coverage를 `src/users/user.slice.test.ts`에 생성하며, `fluo g e2e users`는 `Test.createApp({ rootModule })` 기반 `test/users.e2e.test.ts`를 생성합니다. |
| **진단 (JSON)** | `fluo inspect <module-path> --format json` 또는 `--json` | 런타임이 생산한 graph, readiness, health, diagnostics, compiled route inspection data를 stdout에 정확히 하나의 JSON document로 내보냅니다. 런타임 diagnostics는 stderr에 씁니다. `--format json`은 명시적으로 `--json`과 동등하며 다른 `--format` 값은 CLI boundary에서 거부합니다. Route entry는 effective path/version과 parameter name을 포함하며 React page는 `kind: 'react-page'`, 일반 handler는 `kind: 'http'`를 사용합니다. 출력 모드를 고르지 않으면 JSON이 기본 출력 모드입니다. `--timing`은 명시적인 JSON option 유무와 관계없이 snapshot 옆에 bootstrap timing diagnostics를 포함할 수 있습니다. |
| **진단 (timing)** | `fluo inspect <module-path> --timing --output artifacts/inspect-with-timing.json` | 기본 JSON snapshot과 bootstrap timing diagnostics를 `{ snapshot, timing }` artifact로 씁니다. `--output`이 없으면 같은 JSON envelope를 stdout에 씁니다. |
| **진단 report** | `fluo inspect <module-path> --report --output artifacts/inspect-report.json` | 안정적인 요약, 런타임이 생산한 snapshot, diagnostics, bootstrap timing을 포함하는 CI/support triage JSON report를 씁니다. `--output <path>`는 명시적 artifact 경로이며 inspection이 애플리케이션 write를 소유하게 만들지 않습니다. |
| **진단 (Mermaid)** | `fluo inspect <module-path> --mermaid` | snapshot-to-Mermaid 렌더링을 선택적 `@fluojs/studio` 계약에 위임합니다. CLI는 Studio renderer를 로드하고 Mermaid text를 stdout 또는 `--output <path>`에 쓰며, 그래프 렌더링 의미론을 소유하지 않습니다. |

## React typegen artifact 및 process contract

Artifact version 2는 같은 lifecycle을 query wire alias, module props, form saved-data
contract로 확장합니다. `--tsconfig <path>`는 실제 compiler input을, `--options <export>`는
module namespace의 실제 공유 bootstrap options를 선택합니다. Generation은 application을
생성·종료하지만 listen하지 않습니다. Type-only source, extended configuration,
compiler option/version이 freshness에 포함되며 generated output은 자기 fingerprint에서
제외합니다. 일반 typecheck/build는 기존 `--check`를 먼저 실행해 missing/stale/malformed/
unsupported output을 조용한 재생성 없이 거부해야 합니다. Wire/JSON/version 지원 범위와
consumer 검증은 [end-to-end 타입 계약](../contracts/react-end-to-end-types.ko.md)이 소유하며
이 matrix의 존재나 focused test 통과만으로 입증되지 않습니다.

Generated source는 현재 `@fluojs/react/typegen` artifact version으로 시작하고 completion marker로 끝납니다.
Check mode는 missing target을 parsing 전에 분류하고 exact byte를 unchanged, incomplete current artifact를
malformed, 다른 recognized version을 unsupported, byte가 다른 complete current artifact를 stale로 분류합니다.
Check mode와 failed generation은 target을 쓰지 않습니다.

Default write, check, watch generation은 application과 tooling namespace를 하나의 short-lived child에서
함께 import하고, child exit를 기다리며, 완료 전에 parent의 IPC/error/exit listener를 제거합니다. 따라서
반복 watch 실행에서 loader와 native module graph lifetime이 bounded합니다. 명시적인 programmatic
`loadReactTypegenModules` override는 compatibility 예외입니다. Generation은 caller process에 남고
TypeScript 및 native input에 caller가 제공한 namespace를 사용합니다.

| mode/result | stdout | stderr | exit code | target mutation |
| --- | --- | --- | ---: | --- |
| write `CREATE` / `UPDATE` / `UNCHANGED` | `<ACTION> <absolute-output-path>` | 없음 | `0` | Atomic create/update; unchanged는 write를 생략합니다. |
| check `UNCHANGED` | `UNCHANGED <absolute-output-path>` | 없음 | `0` | 없음. |
| check `MISSING` | 없음 | `MISSING <path>: <guidance>` | `2` | 없음. |
| check `STALE` | 없음 | `STALE <path>: <guidance>` | `3` | 없음. |
| check `MALFORMED` | 없음 | `MALFORMED <path>: <guidance>` | `4` | 없음. |
| check `UNSUPPORTED_VERSION` | 없음 | `UNSUPPORTED_VERSION <path>: <version guidance>` | `5` | 없음. |
| command/setup/bootstrap/filesystem failure | 없음 | failure message | `1` | Partial artifact를 publish하지 않습니다. |
| watch ready/regeneration | initial action과 startup-buffered action, `WATCHING <module-directory>`, 이후 action | recoverable `ERROR <output>: <message>` | signal shutdown은 `0`, watcher/command failure는 `1` | Watcher는 startup generation 전에 활성화되고 buffered rerun 뒤 readiness를 보고합니다. Complete atomic generation만 publish하며 failed generation은 마지막 valid file을 보존합니다. |

현재 version의 check target은 complete body를 canonical generator grammar로 재현할 수 있어야 하며 그렇지
않으면 `MALFORMED`입니다. 이전 catalog 때문에 차이가 나는 complete generated artifact는 `STALE`입니다.
Watch generation은 source scanner나 별도 route discovery path를 추가하지 않고 현재 native `.js`와 `.mjs`
dependency graph를 평가합니다.

## inspect artifact output contract

[런타임 소스 범위](../../tooling/governance/fixtures/source-ranges/runtime.txt)는 검증 대상 export map, 부트스트랩, Node 리스너 발췌를 명시합니다. digest는 지정된 들여쓰기 조정 후의 정확한 발췌에 적용됩니다.

<!-- studio-static-live-contract: static=inspect-successful-bootstrap-no-compiled-di-graph; live=node-compiled-di-graph -->
<!-- fluo-studio-report-bootstrap-failure-contract: begin -->
`fluo inspect`는 앱 부트스트랩이 성공해야 정적 report를 생성합니다. 실패하면 stderr에서 오류를 확인하세요. stdout이나 지정한 출력 파일에 부분 컴파일 DI graph를 제공하지 않습니다. Node의 live inspector는 별도 인터페이스입니다.
<!-- fluo-studio-report-bootstrap-failure-contract: end -->

`fluo inspect`는 한 번에 하나의 주요 artifact 출력 모드만 지원합니다. 가능한 모드는 `--json`, `--mermaid`, `--report`입니다. `--timing`은 JSON 출력에 bootstrap timing diagnostics를 덧붙이며, 명시적인 출력 모드를 고르지 않으면 JSON을 기본값으로 사용합니다. `--output <path>`는 선택된 payload를 요청한 경로에 쓰고, 필요한 parent directory를 생성하며, 해당 payload의 terminal 출력을 생략합니다. `--output`이 없으면 선택된 payload를 stdout에 쓰므로 CI artifact용 shell redirection도 계속 유효합니다.

| 모드 | payload | artifact 계약 |
| --- | --- | --- |
| `--json` | 런타임 platform shell과 authoritative compiled HTTP descriptor로 조합한 `RuntimeInspectionSnapshot` JSON. | Studio, script, support triage가 사용할 수 있는 안정적인 machine-readable snapshot입니다. `routes[]`에는 route identity와 parameter name만 포함되고 request value, body, cookie, header, query value는 제외됩니다. `--timing`을 함께 쓰면 payload는 `{ snapshot, timing }`이 되며, `timing`은 versioned bootstrap timing diagnostics입니다. |
| `--timing` | `{ snapshot, timing }` JSON envelope. | 기본 snapshot 계약을 보존하면서 bootstrap 작업을 profiling하기 위한 timing augmentation입니다. `--timing --output <path>`는 snapshot-plus-timing envelope를 요청한 artifact 경로에 씁니다. |
| `--mermaid` | 런타임 snapshot에서 `@fluojs/studio`가 렌더링한 Mermaid graph text. | 검사 대상 프로젝트나 CLI 패키지에서 `@fluojs/studio`를 resolve할 수 있어야 합니다. Non-interactive 실행에서 Studio가 없으면 설치 안내와 함께 빠르게 실패합니다. |
| `--report` | `summary`, route-aware `snapshot`, `timing`, `generatedAt`을 포함한 versioned JSON report. | `artifacts/inspect-report.json` 같은 CI/support artifact에 쓰기 위한 형식입니다. Summary에는 component, diagnostic, warning, error total과 readiness status, health status, total timing milliseconds가 포함됩니다. |

`--timing`은 JSON/report workflow 옆에 bootstrap timing diagnostics를 기록합니다. Mermaid rendering은 timing artifact 형식이 아니라 Studio가 소유한 snapshot rendering 계약이므로 `--mermaid`와 함께 사용할 수 없습니다.
모든 artifact mode에서 bootstrap diagnostics는 stderr로 보냅니다. Mermaid mode의 stdout에는 graph만 포함되며, `--output <path>`는 terminal payload 출력 없이 graph를 artifact에 씁니다.

## 명명 규칙 (CLI 출력)

| 타입 | 접미사 | 예시 |
| --- | --- | --- |
| **Controller** | `.controller.ts` | `users.controller.ts` |
| **Service** | `.service.ts` | `users.service.ts` |
| **Repository** | `.repo.ts` | `users.repo.ts` |
| **DTO (입력)** | `.request.dto.ts` | `fluo g req users CreateUser`가 생성하는 `users/create-user.request.dto.ts` |
| **DTO (출력)** | `.response.dto.ts` | `user.response.dto.ts` |
| **Slice test** | `.slice.test.ts` | `fluo g module User --with-slice-test` 또는 `fluo g resource User --with-slice-test`가 생성하는 `users/user.slice.test.ts` |
| **E2E test** | `.e2e.test.ts` | `test/users.e2e.test.ts` |

## 빌드 구성

| 단계 | 도구 | 계약 |
| --- | --- | --- |
| **변환** | Babel | `@babel/plugin-proposal-decorators`와 `{ version: '2023-11' }` 구성으로 Stage 3 데코레이터 변환을 적용합니다. |
| **Vite 앱 변환** | `@fluojs/vite` | 생성된 `vite.config.ts`는 `fluoDecoratorsPlugin()`을 애플리케이션 `.ts` 파일에 적용하고, 테스트/declaration/dependency/non-TypeScript 파일을 건너뛰며, `@babel/plugin-proposal-decorators`와 `@babel/preset-typescript`를 실행하고, 누락된 Babel peer를 transform hook에서 진단합니다. 따라서 React SSR + Vite starter는 데코레이터 선언을 `src/app.ts`에 두고 JSX는 `.tsx` 모듈에 유지합니다. `@fluojs/vite`를 import하거나 plugin을 생성해도 `@babel/core`를 로드하지 않습니다. Workspace Vite 8.2.2/Rolldown integration gate는 pre-stage 순서를 검증하고 bundle된 field-decorator metadata 결과를 실행합니다. |
| **번들링** | Vite | 선택한 런타임 대상에 맞게 생성된 애플리케이션을 번들링합니다. |
| **Next.js 앱 변환 및 번들링** | [`@fluojs/platform-nextjs/next-config`](../../packages/platform-nextjs/docs/guides/decorators.ko.md#decorator-compiler-연결) + Turbopack | Node.js `>=24.11.0 <27`에서 실행하는 기존 Next.js 16.x application (peer `>=16.0.0 <17`)의 `withFluoNextBackend()`는 packaged `decorators-loader`를 server-side application `*.ts` rule에 추가하고 browser와 dependency 파일은 제외합니다. 기존 config와 rule을 보존하고 Babel decorators `{ version: '2023-11' }`와 TypeScript preset을 실행한 뒤 JavaScript를 Turbopack에 반환합니다. Decorated 선언은 `.tsx`가 아니라 `.ts`에 둡니다. 이 packaged integration은 Turbopack만 지원하며 webpack과 Next.js Edge Runtime은 지원하지 않습니다. Vite plugin이나 CLI starter가 아닙니다. |
| **검증** | `@fluojs/vite` + Vitest | 생성된 `vitest.config.ts`는 `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })`와 `@fluojs/core/metadata-preload`를 적용하므로 test/spec와 application 모듈이 canonical decorator transform을 공유하고 declaration과 dependency는 계속 제외합니다. |
| **제약** | 대체 도구 | direct `esbuild` decorator handling 같은 대체 체인은 문서화된 지원 계약 밖에 있습니다. |

## 관련 참조

Next compiler의 opt-in `include`/`exclude`와 `preserveModulePaths` 계약은
[Next.js Decorator compiler 연결](../../packages/platform-nextjs/docs/guides/decorators.ko.md#decorator-compiler-연결)가
소유합니다. 기존 기본값을 유지하며 버전별 `type` 옵션을 강제하지 않습니다.
[실제 fixture](../../packages/platform-nextjs/e2e/README.ko.md)는 server DTO와
client store SSR을 함께 dev/build/start로 검증합니다.

- [package-surface.ko.md](./package-surface.ko.md)
