# 스타터 옵션과 출력

CLI에는 Node.js `^24.11.0 || ^26.0.0`을 사용하세요(개발 기본값 `26.10.0`). Bun 스타터는 `fluo dev`와 `fluo test`에만 Node가 필요하며 네이티브 빌드와 시작에는 필요하지 않습니다. Workers도 로컬 CLI와 Wrangler에는 Node를 사용하지만 배포된 isolate에는 사용하지 않습니다.

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./scaffolding.md)

Non-interactive 출력에서는 [빠른 시작의 완료 메시지](../../README.ko.md#빠른-시작) 전에 설치 시 `Installing dependencies with pnpm...`과 package manager 출력이 나타나고, `--no-install` 사용 시 `Skipping dependency installation.`이 나타납니다. Interactive terminal에서는 wizard가 이러한 non-interactive stdout line 대신 status UI(`Dependencies installed` 또는 `Dependency installation skipped`)로 같은 설치 상태를 알린 뒤 공통 완료 블록을 출력합니다. pnpm 설치가 완료되면 `pnpm-lock.yaml`이 생성되며, `--no-install`을 사용하면 생성 프로젝트에서 `pnpm install`을 실행할 때까지 이 파일이 없습니다. `--package-manager pnpm`을 생략하면 CLI가 현재 invocation 또는 workspace signal을 바탕으로 manager를 선택하고 신호가 없으면 pnpm을 사용하므로, 다음 단계 명령과 lockfile도 선택된 manager에 맞게 달라집니다. 다른 manager는 설치 시 `pnpm-lock.yaml` 대신 각자의 lockfile을 생성합니다.

`--package-manager`는 도구를 선택하며 버전은 지정하지 않습니다. pnpm, Bun, Yarn을 선택하면 `fluo new`는 사용자 에이전트의 첫 토큰에 선택한 도구와 정확한 안정 버전이 있을 때만 `packageManager`를 기록합니다. 예를 들어 `pnpm/10.8.2`로 호출하면 `--no-install`을 써도 `"packageManager": "pnpm@10.8.2"`가 생성됩니다. npm을 선택하거나 토큰이 없거나 형식이나 도구가 맞지 않으면 이 필드를 생략합니다. 버전을 채우기 위해 명령을 실행하거나 레지스트리에 접속하지 않습니다. 이 필드를 결정할 때는 프로그램에서 전달한 `userAgent`가 `runCli`의 `env.npm_config_user_agent`보다 우선합니다.

`fluo create`는 `fluo new`의 alias입니다. 버전 확인, 명령 도움말, 진단, first-party package shortcut, upgrade 안내가 필요하면 `fluo version`, `fluo help <command>`, `fluo doctor`/`fluo info`/`fluo analyze`, `fluo add`, `fluo upgrade`를 사용하세요.

생성된 Node.js `dev`, `build`, `start` package script는 각각 `fluo dev`, `fluo build`, `fluo start`로 위임합니다. CLI가 Node 지향 lifecycle 명령을 소유하고 local toolchain binary를 실행할 때 project-local `node_modules/.bin`을 앞에 붙이며, 호출자가 명시하지 않은 경우 `dev`는 `NODE_ENV=development`, `build`/`start`는 `NODE_ENV=production`을 기본값으로 사용합니다. Bun, Workers의 생성된 `dev` script는 같은 `fluo dev` 추상성을 유지하되 Node-supervised dev process를 줄이도록 Bun, Wrangler의 native watch loop를 기본값으로 사용합니다. fluo가 소유한 restart boundary의 debounce/hash reporter 계약이 필요하면 `fluo dev --runner fluo` 또는 `FLUO_DEV_RUNNER=fluo`를 사용하세요. production/deployment script는 runtime-native입니다. Bun은 `bun build ./src/main.ts --outdir ./dist --target bun`과 `bun dist/main.js`를 사용하고, Workers는 `start` 대신 Wrangler `preview`/`deploy` script를 노출합니다. 기본적으로 `fluo dev`와 `fluo start`는 CLI가 process boundary를 소유하는 경로에서 앱 로그만(애플리케이션 stdout/stderr) 표시합니다. Interactive terminal에서 fluo lifecycle status와 `app │` prefix가 붙은 애플리케이션 출력이 필요하면 `--reporter pretty`를 사용하고, 런타임/도구 watcher 원본 출력이 필요하면 `--verbose`(또는 `FLUO_VERBOSE=1`)를 사용하세요.

생성된 starter는 프로젝트를 만든 generator CLI package version을 기준으로 `@fluojs/cli` `devDependency`를 설정합니다. 따라서 `pnpm dev`, `pnpm build`, `pnpm start` 같은 lifecycle script는 오래된 hard-coded range가 아니라 starter를 스캐폴딩한 CLI 동작과 같은 기준을 사용합니다.

`react-vite-ssr`를 포함해 `standard` tooling preset을 사용하는 모든 스타터는 Oxlint `1.100.0`과 Oxfmt `0.45.0`을 프로젝트 로컬 개발 의존성으로 고정합니다. 설치 후 `pnpm lint`와 `pnpm format:check`로 새 프로젝트의 파일을 수정하지 않고 검사할 수 있습니다. `pnpm lint:fix`와 `pnpm format`은 파일에 수정을 적용합니다. npm, Yarn, Bun에서는 각 패키지 매니저의 `run` 명령을 사용하세요. 스크립트는 프로젝트에 설치된 실행 파일을 사용하므로 전역 설치가 필요하지 않습니다.

`--no-lint`는 `oxlint`, `.oxlintrc.json`, `lint`, `lint:fix`를 제외하고, `--no-format`은 `oxfmt`, `.oxfmtrc.json`, `format`, `format:check`를 제외합니다. 두 플래그는 독립적으로 동작하며 함께 사용할 수 있습니다. `--no-install`은 설치만 건너뛰며 선택된 설정과 스크립트는 계속 생성합니다. 두 도구는 `typegen`이 바이트를 관리하는 React 스타터의 `src/generated/react-pages.ts`를 검사 및 수정 대상에서 제외합니다. 기존 프로젝트는 자동으로 변경하지 않습니다.

Published mode에서 나머지 내부 `@fluojs/*` dependency와 dev dependency는 각
패키지의 release manifest에서 얻은 `^<package version>`을 사용합니다. CLI build는
Changesets versioning 이후 이 metadata를 생성하여 `dist`에 포함하므로, unpack한
CLI도 monorepo나 registry 조회 없이 scaffold를 생성합니다. React의 `0.x`를 포함한
버전은 패키지별로 독립적이며 CLI의 major로 통일하지 않습니다.
모든 HTTP, microservice, mixed, React, Bun, Workers starter에 적용됩니다.
내부 local sandbox의 tarball override는 계속 우선합니다.

생성된 standard starter의 `vite.config.ts`는 `@fluojs/vite`에서 `fluoDecoratorsPlugin()`을 import하고, React SSR + Vite starter는 같은 plugin을 `vite.server.config.ts`에 적용합니다. 따라서 decorator transform 업데이트는 각 신규 프로젝트에 inline 복사되는 대신 유지보수되는 Vite 패키지를 통해 전달됩니다.

새 프로젝트는 Vite `^8.2.2`, Vitest `^4.1.11`, `@vitest/coverage-v8` `^4.1.11`을 선언합니다. 생성된 ESM Vite config는 `build.rolldownOptions`를 사용합니다. Rolldown/Oxc가 애플리케이션 코드를 처리하기 전에 `fluoDecoratorsPlugin()`을 통해 Babel이 표준 데코레이터를 변환하고, `vitest.config.ts`는 `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })`와 `@fluojs/core/metadata-preload`를 사용합니다. Direct Oxc/esbuild decorator processing은 지원하지 않습니다. Node starter와 Workers 로컬 도구는 Node.js `^24.11.0 || ^26.0.0`을 선언합니다. CLI는 기존 프로젝트에 [생성 toolchain 기준선](../../../../docs/reference/toolchain-contract-matrix.ko.md)을 자동 적용하지 않습니다.

기존 starter를 업그레이드할 때는 `babel.config.cjs`에서 `ignore: ['src/**/*.test.ts']` 규칙을 제거하세요. 생성된 Babel config는 더 이상 test file을 제외하지 않으므로 testing plugin이 테스트 내부에 선언된 데코레이터도 Vitest 4 실행 전에 변환합니다.

새 프로젝트는 Babel 8 의존성(`@babel/core ^8.0.6`, `@babel/cli ^8.0.6`, `@babel/plugin-proposal-decorators ^8.0.2`, `@babel/preset-typescript ^8.0.1`)을 선언하고 제거된 `allowDeclareFields` 옵션을 전달하지 않는 Babel config를 생성합니다. `2023-11` decorator transform은 application 및 test TypeScript의 decorated field를 계속 처리합니다. 기존 프로젝트의 config는 다시 쓰지 않습니다.

생성된 standard HTTP starter는 TDD-first Vitest 레이아웃을 사용합니다. 빠른 greeting unit test와 `greeting.slice.test.ts`는 `src/greeting/` 아래에 colocate하고, 앱 dispatch test는 `src/app.test.ts`에 유지하며, 기본 e2e 스타일 request-pipeline test는 `Test.createApp({ rootModule })`와 `app.request(...).send()`를 사용해 `test/app.e2e.test.ts`에 둡니다. React starter는 대신 streamed SSR, DOM hydration, production Playwright hydration에 집중한 test를 포함합니다. `test:browser` script는 build된 Fastify server를 시작하며 asset 누락, hydration warning, server-owned route를 우회하는 navigation이 있으면 실패합니다.

생성된 Node.js 애플리케이션 프로젝트에서 `fluo dev`는 기본적으로 fluo가 소유한 restart boundary를 거칩니다. 이 runner는 source와 주요 config 입력을 watch하고, atomic-save event burst를 debounce하며, restart 전에 파일 content hash를 비교하고, spawn하는 각 Node 앱 child process마다 `.env`를 로드하며, `node_modules`, `dist`, `.git`, `.fluo`, coverage, cache 폴더, editor swap file 같은 noisy output/cache 경로를 무시합니다. 파일 내용이 바뀌지 않은 Ctrl+S 저장은 앱을 재시작하지 않아야 합니다. 계획된 restart와 terminal shutdown은 현재 앱 child에 먼저 `SIGTERM`을 보내고, 제한된 grace period 뒤에도 종료되지 않으면 force-kill하므로 비협조적인 child가 restart supervisor를 무기한 멈추게 할 수 없습니다. 계획된 restart가 아닌 terminal 앱 child exit 또는 crash가 발생하면 runner는 watcher를 닫고, pending restart timer와 path를 비우며, `SIGINT`/`SIGTERM` handler를 등록 해제하고, child의 terminal code로 종료합니다. Primary recursive watcher 또는 fallback directory watcher에서 terminal error가 발생하거나 watcher 등록 전에 필수 source target이 없거나 접근할 수 없거나 recursive watch를 사용할 수 없을 때 필수 fallback source watcher를 획득하지 못하면 동일한 cleanup path를 따릅니다. 이는 fallback 획득이 전부 실패하는 경우, sibling watcher를 획득한 뒤 일부가 실패하는 경우, fallback watcher 실행 중 새로 발견된 directory의 획득이 실패하는 경우를 모두 포함하며, runner는 기존 제한 시간 안에 현재 앱 child를 종료하고 child나 sibling watcher를 남겨 두는 대신 exit code `1`로 종료합니다. 이 동작은 full-process restart-on-watch이며 module-level HMR이 아닙니다. Config watch reload는 별도의 in-process config 관심사이고, 향후 HMR 작업은 어떤 모듈을 안전하게 hot-swap할 수 있는지 따로 문서화해야 합니다. 디버깅에 runtime-native Node watcher가 필요하면 `fluo dev --raw-watch` 또는 `FLUO_DEV_RAW_WATCH=1`을 사용하세요. 생성된 Bun/Workers 프로젝트는 기본적으로 watch/reload를 `bun --watch`, `wrangler dev`에 위임합니다. 해당 프로젝트에서 fluo 소유 restart runner로 되돌리려면 `fluo dev --runner fluo` 또는 `FLUO_DEV_RUNNER=fluo`를 사용하고, 그 runner에 추가 ignore 경로가 필요하면 `FLUO_DEV_WATCH_IGNORE=path,pattern`으로 지정하세요.

`fluo new`는 같은 Node 기반 설치/빌드 흐름 위에서 Node.js + Fastify, Express, raw Node.js HTTP 애플리케이션 스타터를 제공합니다.

```bash
fluo new my-app --shape application --transport http --runtime node --platform fastify
fluo new my-express-app --shape application --transport http --runtime node --platform express
fluo new my-node-app --shape application --transport http --runtime node --platform nodejs
```

Raw Node starter는 `NodeHttpApplicationAdapter.create(options)`로 adapter를 만들고 `FluoFactory.create(AppModule, { adapter })` 다음 `app.listen()`을 실행합니다. Host가 `app.close()`와 명시적인 signal 등록/해제를 소유합니다. 기존 run helper의 middleware/logger/signal 기본값에서 이전하려면 [Node adapter 생성 마이그레이션](../../../../docs/getting-started/migrate-node-adapter-create.ko.md)을 따르세요. 기존 프로젝트는 자동 변경하지 않습니다.

애플리케이션 매트릭스에는 런타임별 entrypoint, scripts, dependency 세트를 갖춘 Bun과 Cloudflare Workers 네이티브 스타터도 포함됩니다.

```bash
fluo new my-bun-app --shape application --transport http --runtime bun --platform bun
fluo new my-worker-app --shape application --transport http --runtime cloudflare-workers --platform cloudflare-workers
```

Cloudflare Workers template은 `CloudflareWorkerApplicationHost.create(AppModule)`을
호출하고 `export default { fetch: worker.fetch }`를 내보냅니다. Host가 첫 요청
bootstrap, retry, generation 교체, drain recovery를 소유합니다. 각 generation은
내부에서 adapter를 생성하고 `FluoFactory.create(AppModule, { adapter })` 뒤
no-socket `app.listen()`을 await합니다. 첫 Worker environment가 bootstrap
configuration을 선택해야 한다면 host의 `{ fromEnv }` overload를 사용하세요.

공식 HTTP-first React SSR + Vite application은 named starter flag로 선택합니다.

```bash
fluo new my-react-app --starter react-vite-ssr
```

이 starter는 schema를 Node.js + Fastify HTTP로 고정합니다. `pnpm dev`를 실행하고
`/products/sku-42?preview=true`를 열고 `/search?q=catalog` 링크로 이동한 뒤
`src/page.tsx`나 `src/page-search.tsx`를 편집하세요. Page UI는 더 이상 Vite asset,
document shell, server/client route snapshot wiring을 함께 다루지 않습니다. `src/app.ts`의 두
`@Router(...)` / `@Path(...)` handler가 HTTP 검증 DTO data로
`ReactNavigationPage.create(page, { module, props })`를 반환하므로 기존 HTTP
dispatcher가 계속 authoritative합니다.
Production shell 전달은 host/proxy가 전체 body를 모으지 않고 chunk를 전달해야 합니다.
[Fastify streaming 레시피](../../../platform-fastify/docs/guides/native.ko.md#스트리밍-응답)를 참고하세요.

생성된 공통 셸은 `useRouter().refresh()`로 같은 page에 credential 포함 HTTP 재검증을
명시적으로 실행합니다. 승인 전에는 셸 자원과 history, 이전 page를 유지하고 승인된
page-local state만 reset하며 pending/error/retry control을 표시합니다. 반환되는 typed
결과는 browser paint의 보증이 아닙니다. 이전 생성 앱에서 확정적인 document reload가
필요하면 `window.location.reload()`를 사용하세요.
[refresh migration](../../../../docs/getting-started/migrate-react-refresh.ko.md)을 참고하세요.
이는 개발 중 Fast Refresh와 다르며 mutation 뒤 자동 재검증은 추가하지 않습니다.
Starter의 product page slot은 HTTP가 승인한 상품 이름을 표시합니다. 일반
`@Post('/:sku')` handler는 DTO-bound 이름을 받고 `303`으로 새 문서 `GET`에
redirect하며 JavaScript 없이도 form이 동작합니다. 셸을 교체하지 않고 외부 변경을
확인하려면 해당 HTTP endpoint에서 상품을 변경한 뒤 `Refresh current page`를
클릭하세요. 요청 중에는 이전 값이 남고 승인된 새 이름만 history entry 없이 표시됩니다.

React `dev` script는 이제 직접 실행한 CLI와 동일한 `fluo dev` 경로로 위임합니다.
생성된 production asset controller는 application instance별로 immutable build 파일의
bytes를 재사용하고 동시 읽기를 공유합니다. 실패한 읽기는 보관하지 않으며,
개발 자산은 수정 내용이 반영되도록 다시 읽습니다.
Node restart runner는 기본 50ms trailing-edge debounce로 source 이벤트를 합칩니다.
`FLUO_DEV_RELOAD_DEBOUNCE_MS`의 명시적 override는 유지하며, 내용 hash가 같은
저장은 여전히 application을 재시작하지 않습니다.
개발 gateway는 대상 JavaScript와 CSS 응답에 streaming gzip을 협상하며 원래 내용과
backpressure를 유지합니다. 이미 인코딩된 응답, range, HEAD, `no-transform` 응답은
변환하지 않습니다. 압축 응답은 `Accept-Encoding`에 따라 달라지며 weak ETag를 사용합니다.
의존성 설치 후 어느 경로든 수동 production build 없이 시작합니다. Vite가 SSR entry를
변환하며 안정된 개발 gateway가 공개 HTTP port와 WebSocket을 유지합니다. 각 Fastify
app generation은 임시 private port에서 client module, refresh preamble, CSS를
동일 origin으로 제공합니다. Client-only React component 수정은 Fast Refresh, CSS
수정은 HMR을 사용해 app child를 교체하지 않습니다. 직접 HTTP 요청은 기존 DTO-bound
route를 거친 뒤 최신 SSR page를 로드합니다. React가 호환 가능한 component boundary로
판단할 때만 state를 보존하며, 호환되지 않는 export나 hook 변경은 remount/reload를
일으킬 수 있습니다. Syntax 오류는 Vite overlay와 terminal에 나타나고 같은 session에서
수정하면 회복합니다. Server-only 수정은 이전 app을 닫고 drain한 뒤 gateway 뒤에서
새 handler를 bootstrap하며 browser document와 client resource를 유지합니다.
전환 중 요청에는 503과 `Retry-After: 1`을 응답하고 bootstrap 실패 후에는 수정
저장까지 사용 불가 상태를 유지합니다. Server/client 공유 수정은 혼합 버전을
피하기 위해 readiness 뒤 한 번 reload할 수 있습니다. 감시 대상 `.env`와 Vite
config는 child restart 경계를 유지하며 raw watch 및 다른 runtime mode는 그대로입니다.
Config로 process가 교체되면서 client module 적재가 중단되었다면 새 document 요청으로
다시 시도하세요. 동일 document 유지는 server-only 수정에 적용됩니다.
`build`와 `start`는 별도
production manifest/static asset 경로를 유지하며 dev preamble을 포함하지 않습니다.
기존 생성 앱은 [React dev HMR 이전](../../../../docs/getting-started/migrate-react-dev-hmr.ko.md)을
따라야 합니다. `@fluojs/config`의 watched env snapshot reload는 code restart와 별개입니다.

React의 Node native watch 경로는 macOS/Windows에서 source, `.env`, Vite config만
감시하므로 생성된 `dist`로 다시 빌드하지 않습니다. Linux에서는 Node의
`--watch-path`를 사용할 수 없어 React에서 `--runner native`/`--raw-watch`를
선택해도 fluo restart runner를 사용합니다. macOS/Windows의 raw watch는 계속 native
process restart이며 Fast Refresh가 아닙니다. Bun, Workers의 watch 선택과 다른
starter의 mode는 그대로이고 Fast Refresh 지원 대상은 Node React/Vite 경로입니다.

Generated application wiring은 framework abstraction에 숨지 않고 보이는 상태를 유지합니다.
`src/entry-server.tsx`는 교체 가능한 `ReactPageRenderer`와 `ReactServerEntry` 생성을 소유하고,
`src/react-app.tsx`는 server/client가 하나의 document, 유지되는 shell, page slot 및
`ReactClientRouterProvider`를 공유하게 합니다. `src/entry-client.tsx`는 검증된 초기 build
destination을 로드한 다음 `hydrateRoot(...)`를 호출합니다. `src/main.ts`는
`src/load-manifest.ts`를 사용해 generated Vite manifest를 로드한 뒤 `@fluojs/react/vite`가 이를
parse하도록 전달합니다. Build output 누락, incompatible entry selector, hydration mismatch는 수정할
application file과 다시 실행할 lifecycle command를 정확히 가리킵니다. 생성된 `Link`는 real anchor로
남고 `router.push(...)`는 build-mapped destination에 HTTP 승인 soft navigation을 수행합니다.
미지원 page와 JavaScript 비활성 상태는 native document 이동을 유지합니다. 일반 page를 추가할 때는
page module과 HTTP handler/DTO만 작성하며 client entry, renderer, manifest, router store를
편집하지 않습니다.
생성된 production hydration test는 page를 열기 전에 negotiated GET을 관찰합니다.
Hydration과 실제 control acknowledgment는 initial-data GET을 추가하지 않아야 하고,
search는 HTTP approval 한 번을 요구합니다. 실제 build manifest와 browser asset inventory를
검사하여 첫 상품 page가 search destination을 eager-load하지 않는지도 확인합니다.
이는 correctness coverage이며 hydration 시간이나 navigation percentile 성능 영수증이 아닙니다.
[Client delivery diagnostics](../../../../docs/guides/react-performance-benchmarks.ko.md#client-delivery-diagnostics)를 참고하세요.
Generated shell은 `ReactNavigationExperience`를 opt-in으로 사용합니다. Pending 및 polite
상태 알림은 key가 지정된 page slot 밖에 유지되고 destination render 오류는 local reset을
제공합니다. `@PageMetadata(...)`는 request에서 선택한 title/meta/link descriptor를 SSR과
soft navigation에 전달합니다. 기본 focus/scroll policy는 `onApprovedNavigation`으로
교체할 수 있습니다. Local render reset은 HTTP request를 추가하지 않으며 #3864가 별도로
보존된 transport failure의 retry와 document exit를 소유합니다. 기존 생성 앱은 앱 소유
composition을 갱신해야 opt-in되고 package 설치만으로 low-level provider의 focus/scroll
policy가 바뀌지 않습니다. 기존 생성 앱의 opt-in 방법은
[composition migration guide](../../../../docs/getting-started/migrate-react-starter-composition.ko.md)를
참고하세요. 이 starter는
RSC, Server Functions, file routing, client route table, SPA document swapping, prefetch, data cache를
의도적으로 제외합니다.

Client build는 `src/entry-server.tsx`의 manifest identity를 유지하지만 server-only
code 대신 빈 marker를 emit합니다. 실제 구현은 `dist/server`에만 build하고 browser bundle에는
`src/page*.tsx` importer map의 page component만 포함합니다.

두 page starter만으로 완전한 CRUD/주크박스 제품 경로가 되지는 않습니다. 기존
[Vite 예제](../../../../integration-apps/react-vite-ssr/README.ko.md)는 advanced native form 및
prefetch 정책을 보여 주고 starter는 canonical page authoring 조립을 제공합니다.
Starter는 network/5xx, incompatible-build 및 복구 가능한 매핑된 import 실패에서 셸을 보존하고 지속 셸에서 재시도·일반 문서 이동을 제공합니다.
Low-level provider는 앱이 `failurePolicy`를 제공하지 않으면 document fallback합니다.
[제품 계약](../../../../docs/contracts/react-fullstack-product.ko.md)은 남은 form 최신화,
auth, 배포 및 전체 여정 수용 게이트를 추적합니다.
Production starter는 로드한 Vite 전체 manifest와 동일 origin `/assets/` base에서
v2 `buildId`를 도출해 `ReactModule.forRoot(...)` 및
`ReactClientRouterProvider`에 전달하고 해시 bootstrap, CSS, lazy module,
favicon을 제공합니다. `incompatible-build` 또는 매핑된 `import-failure`에서
승인된 shell을 유지하고 명시적 document update를 제공하며, 없는 module key는
import 실패로 취급하지 않습니다. B server/manifest보다 B asset을 먼저 게시하고
정한 기존 탭 기간 동안 A asset을 유지하세요.
[배포 recipe](../../../../docs/guides/react-production-deployment.ko.md)와
[v1 이주](../../../../docs/getting-started/migrate-react-production-assets.ko.md)를 확인하세요.
Application 소유 production manifest load와 asset/CDN hosting도 명시적으로 유지됩니다.

`fluo new`는 microservice starter path도 제공합니다. `--transport`를 생략하면 TCP가 기본 경로로 사용되며, starter 매트릭스에는 transport별 dependency, env 템플릿, entrypoint를 갖춘 Redis Streams, NATS, Kafka, RabbitMQ, MQTT, gRPC 변형도 포함됩니다.

```bash
fluo new my-microservice --shape microservice --transport tcp --runtime node --platform none
fluo new my-redis-streams-service --shape microservice --transport redis-streams --runtime node --platform none
fluo new my-nats-service --shape microservice --transport nats --runtime node --platform none
fluo new my-kafka-service --shape microservice --transport kafka --runtime node --platform none
fluo new my-rabbitmq-service --shape microservice --transport rabbitmq --runtime node --platform none
fluo new my-mqtt-service --shape microservice --transport mqtt --runtime node --platform none
fluo new my-grpc-service --shape microservice --transport grpc --runtime node --platform none
```

지원되는 `--shape microservice --transport` 스타터 값은 정확히 `tcp`, `redis-streams`, `nats`, `kafka`, `rabbitmq`, `mqtt`, `grpc`입니다. 유지보수되는 Redis 기반 스타터가 필요하면 `redis-streams`를 사용하고, 더 넓은 Redis 통합 패턴이 필요하면 스캐폴딩 후 `@fluojs/redis`를 수동으로 추가하세요.

NATS/Kafka/RabbitMQ 스타터 계약은 외부 broker와 caller-owned client library 의존성을 숨기지 않고 명시적으로 유지합니다. 생성된 프로젝트는 `src/app.ts`에서 `nats` + `JSONCodec()`, `kafkajs` producer/consumer collaborator, `amqplib` publisher/consumer collaborator를 직접 연결하므로, 기본 fluo 패키지가 그 의존성을 감춘 것처럼 가장하지 않는 runnable starter 계약이 됩니다. 해당 broker client는 생성된 transport wrapper가 Fluo lifecycle에서 listen/send/emit을 시작할 때 lazy하게 생성합니다. 따라서 `fluo inspect`, 테스트, static tooling이 `src/app.ts`를 import하는 것만으로는 broker에 연결하거나 lifecycle이 teardown을 소유하기 전에 외부 리소스를 열지 않습니다. 종료 중 delegated transport shutdown이 실패해도 각 wrapper는 소유한 client 종료를 계속 시도합니다. Kafka 연결이 일부만 성공한 경우에는 획득한 client를 disconnect하고, RabbitMQ channel 생성이 실패한 경우에는 획득한 connection을 닫은 뒤 startup error를 다시 던집니다.

starter 매트릭스에는 mixed single-package starter도 포함됩니다. 하나의 Fastify HTTP 앱과 attached TCP microservice를 같은 생성 프로젝트 안에 함께 배치합니다.

```bash
fluo new my-mixed-app --shape mixed --transport tcp --runtime node --platform fastify
```

`fluo new`가 interactive TTY에서 실행되면 wizard는 기존 flags/config 모델을 그대로 사용합니다. 먼저 standard backend와 React SSR + Vite named starter를 제시합니다. Standard 분기는 shape-first 경로(`application` -> runtime + HTTP platform, `microservice` -> transport)를 이어서 묻고, React 분기는 고정된 Node.js + Fastify HTTP 계약을 사용합니다. 두 분기 모두 유지보수되는 tooling preset, package manager, dependency install, git initialization 선택을 이어갑니다. non-interactive 플래그 경로와 프로그래밍 방식의 `runNewCommand(...)` 호출도 동일한 resolved defaults를 사용합니다.

기본적으로 `fluo new my-app`은 `./my-app`에 파일을 씁니다. 프로젝트 이름과 대상 경로가 달라야 하거나 자동화에서 명시적인 디렉터리에 써야 하면 `--target-directory <path>`를 사용하세요:

```bash
fluo new my-app --target-directory ./apps/api
```

Scaffold는 기본적으로 비어 있지 않은 대상에서 충돌하는 파일을 덮어쓰지 않습니다. 내용이 다른 생성 파일을 의도적으로 덮어쓰려는 경우에만 `--force`를 추가하세요:

```bash
fluo new my-app --target-directory ./apps/api --force
```

side effect 없이 완전히 resolved starter를 미리 확인하려면 `--dry-run`을 사용하세요:

```bash
fluo new my-app --shape application --runtime node --platform fastify --dry-run
fluo new my-react-app --starter react-vite-ssr --dry-run
fluo new my-service --shape microservice --transport tcp --dry-run
fluo new my-mixed-app --shape mixed --dry-run
```

plan preview 모드는 실제 scaffold와 같은 named starter, 프로젝트 이름, shape, runtime, platform, transport, tooling preset, package manager, install 선택, git 선택을 resolve합니다. 선택된 starter와 recipe, dependency 세트에 더해 lint와 format에 선택된 정확한 도구 버전, 설정 파일 경로, 스크립트를 출력합니다. 파일 생성, dependency 설치, git 저장소 초기화 없이 종료합니다.

현재 제공되는 스타터 매트릭스(standard Node.js Fastify/Express/raw Node.js HTTP, Node.js + Fastify 기반 React SSR + Vite, Bun, Cloudflare Workers, TCP/Redis Streams/NATS/Kafka/RabbitMQ/MQTT/gRPC microservice, 그리고 mixed)와 남아 있는 더 넓은 어댑터 생태계를 문서 수준에서 구분한 표는 [fluo new 지원 매트릭스](../../../../docs/reference/fluo-new-support-matrix.ko.md)를 확인하세요. `@fluojs/redis` 같은 패키지 수준 통합은 더 넓은 생태계에 남아 있지만, 추가 `fluo new --transport` 스타터 플래그는 아닙니다.

<a id="starter-testing-scripts"></a>

## 스타터 테스트 스크립트

프로젝트에서 선택한 패키지 매니저로 개발 의존성을 설치하세요. 새 스타터는 모두 `test`를 `fluo test`로, `test:watch`를 `fluo test --watch`로 생성합니다. `test:cov`가 있는 스타터에서는 `fluo test --coverage`를 실행합니다. 전용 `test:e2e`와 React의 `test:browser` 스크립트는 각각 Vitest와 Playwright를 계속 직접 실행합니다. 기존 프로젝트의 파일은 다시 작성하지 않습니다.

```bash
pnpm test
pnpm exec fluo test src/greeting -t GreetingService
pnpm exec fluo test --watch
pnpm exec fluo test --coverage
```

`fluo test`는 프로젝트 루트에서 Vitest를 실행하며 기존 설정, metadata preload, TypeScript 데코레이터 변환을 사용합니다. watch를 요청하지 않으면 한 번 실행합니다. Shell을 거치지 않고 인자를 전달하며 Vitest 출력과 종료 상태를 유지합니다. Ctrl+C나 `SIGTERM`은 Vitest에 전달하고 CLI는 Vitest가 종료될 때까지 기다립니다. Fluo는 Vitest를 설치하거나 전역 실행기로 대체하거나 CLI 업데이트를 확인하지 않습니다. 선택 의존성의 설치 여부를 묻는 동작은 Vitest가 계속 관리합니다.

### 프로젝트 로컬 도구

하위 디렉터리에서 `fluo test`, `fluo dev`, `fluo build`, `fluo start`를 실행하면 가장 가까운 `package.json`을 사용합니다. 잘못된 manifest를 만나면 명령을 중단합니다. 테스트 필터 등의 경로는 해당 프로젝트 루트를 기준으로 해석합니다. 설치 도구가 런타임을 결정하지 않습니다. Bun으로 Node 앱을 설치해도 Node 빌드를 실행합니다.

앱 자체의 `dependencies`, `devDependencies`, `optionalDependencies` 중 하나에 `fluo test`용 `vitest`와 Node `fluo build`용 `vite`, `typescript`(`tsc` 제공)를 선언하세요. CLI는 패키지 스크립트나 `PATH`의 동명 명령 대신 패키지의 `bin` 진입점을 Node로 실행합니다. 앱에 직접 설치한 패키지가 우선입니다. Yarn PnP에서는 앱의 직접 의존성 정보를 읽을 수 있도록 프로젝트의 PnP 로더를 활성화한 상태로 실행하세요. React 개발 서버도 같은 패키지 경계에서 Vite 모듈을 찾습니다. 기존 React 앱에 직접 설치된 로컬 Vite 모듈은 선언 없이도 계속 사용할 수 있습니다.

공유 설치를 사용하려면 가장 가까운 상위 워크스페이스에 앱이 속해야 합니다. 중간에 워크스페이스 선언이 없는 `package.json`이 있어도 탐색을 계속합니다. 레지스트리에서 설치해 hoist된 패키지를 사용하려면 해당 앱과 그 패키지를 연결하는 설치 기록이 필요합니다. `*`를 선언한 경우에도 호환되는 버전이나 `package.json` 선언만으로는 부족합니다. 기록이 없으면 CLI는 도구가 설치되지 않았다고 알립니다. 워크스페이스에서 설치 명령을 다시 실행해 기록을 복원하세요.

pnpm으로 설치한 도구를 공유하려면 앱에 기록된 peer 의존성 구성까지 일치해야 합니다. 예를 들어 Vitest 버전이 같아도 서로 다른 Vite 버전에 연결된 두 복사본은 서로 대체할 수 없습니다.

pnpm의 기본 카탈로그(`catalog:`)와 이름이 있는 카탈로그(예: `catalog:mytools`)는 현재 워크스페이스 카탈로그, `node_modules/.pnpm/lock.yaml`에 기록된 앱의 의존성과 카탈로그 항목, 설치된 패키지 버전을 대조합니다. 로컬 설치와 hoist된 설치 모두에 적용됩니다. `file:` 의존성은 앱에 직접 설치된 경우에도 링크 대상이나 설치 도구가 기록한 출처가 선언한 경로와 일치해야 합니다. 이전에 레지스트리에서 설치한 패키지로 파일 의존성을 대체하지 않습니다. 출처를 확인할 수 없으면 다른 복사본을 실행하지 않고 미설치로 처리합니다.

선언이 없다면 워크스페이스 루트뿐 아니라 앱에도 추가하세요. 패키지 또는 진입점이 없거나 설치 버전이 앱의 semver 범위와 다르면 앱 의존성을 다시 설치하세요. Fluo는 기존 앱에 새 스타터의 버전을 강제하지 않습니다. 태그, 파일 참조, 카탈로그는 설치 도구가 해석합니다. 도움말과 lifecycle 미리보기에는 이 도구들이 필요하지 않습니다. `--no-lint`와 `--no-format`은 생성 시 각 도구를 비활성화합니다. 해당 스크립트가 없는 기존 프로젝트는 CLI를 업데이트해도 자동으로 전환되지 않습니다. 테스트와 빌드는 `oxlint`와 `oxfmt`를 검사하지 않습니다.

명령 실행 경계는 `src/commands/project-tools.test.ts`와 `src/commands/test-command.test.ts`에서 검증합니다.
