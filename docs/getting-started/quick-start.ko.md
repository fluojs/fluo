# Setup Command Reference

<p><a href="./quick-start.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

## Prerequisites

이 문서는 CLI 설정 명령 레퍼런스입니다. 첫 앱을 순서대로 만들려면 [FluoBlog 튜토리얼](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/tutorial/create-app.mdx)을 이용하세요.

- 호스트 시스템에 Node.js `^24.11.0 || ^26.0.0`이 필요합니다. 개발에는 `26.10.0`을 선택하세요. `engines.node`는 런타임을 선택하지 않습니다.
- 호스트 시스템에 `pnpm`이 있어야 합니다.
- 전역 패키지 설치 또는 `pnpm dlx` 실행 권한이 있는 셸 세션이 필요합니다.
- 기본 생성 경로는 Node.js runtime, HTTP transport, Fastify platform입니다.

이 문서는 `generated-app` 경로입니다. 명령은 registry 의존성을 사용하는 별도의 생성 프로젝트에서 실행합니다. 저장소 예제는 workspace 의존성과 자체 script를 사용하므로 FluoBlog checkpoint 명령을 이 스타터에 적용하거나 checkpoint의 `app.ts` 전체를 복사하지 않습니다.

## Installation

fluo CLI는 프로젝트 스캐폴딩과 컴포넌트 생성을 위한 명령 진입점입니다.

전역 설치:

```bash
pnpm add -g @fluojs/cli
```

예상 출력 패턴:

```text
Packages: +1
dependencies:
+ @fluojs/cli <version>
Done in <time>
```

설치 없이 실행하는 경로:

```bash
pnpm dlx @fluojs/cli new my-fluo-app
```

## Project Creation

기본 애플리케이션 스타터:

```bash
fluo new my-fluo-app --package-manager pnpm
cd my-fluo-app
```

완료 출력 패턴:

```text
Done.
Next steps:
  cd ./my-fluo-app
  pnpm dev  # runs fluo dev
```

`Done.`과 `Next steps` 블록은 성공한 모든 스캐폴드에 공통입니다. Non-interactive 출력에서는 dependency를 설치할 때 이 블록 전에 `Installing dependencies with pnpm...`과 package manager 출력이 나타나고, `--no-install`을 사용하면 `Skipping dependency installation.`이 나타납니다. Interactive terminal에서는 wizard가 이러한 non-interactive stdout line 대신 status UI(`Dependencies installed` 또는 `Dependency installation skipped`)로 같은 상태를 알린 뒤 공통 완료 블록을 출력합니다. 이 literal 예제는 pnpm을 명시합니다. `--package-manager pnpm`을 생략하면 선택된 manager에 따라 다음 단계 명령과 lockfile이 달라집니다.

대표적인 명시적 스타터:

```bash
fluo new my-app --shape application --transport http --runtime node --platform fastify
fluo new my-express-app --shape application --transport http --runtime node --platform express
fluo new my-node-app --shape application --transport http --runtime node --platform nodejs
fluo new my-bun-app --shape application --transport http --runtime bun --platform bun
fluo new my-worker-app --shape application --transport http --runtime cloudflare-workers --platform cloudflare-workers
fluo new my-microservice --shape microservice --transport tcp --runtime node --platform none
fluo new my-redis-streams-service --shape microservice --transport redis-streams --runtime node --platform none
fluo new my-nats-service --shape microservice --transport nats --runtime node --platform none
fluo new my-kafka-service --shape microservice --transport kafka --runtime node --platform none
fluo new my-rabbitmq-service --shape microservice --transport rabbitmq --runtime node --platform none
fluo new my-mqtt-service --shape microservice --transport mqtt --runtime node --platform none
fluo new my-grpc-service --shape microservice --transport grpc --runtime node --platform none
fluo new my-mixed-app --shape mixed --transport tcp --runtime node --platform fastify
```

기본 애플리케이션 스타터가 생성하는 아티팩트:

```text
my-fluo-app/
├── .env
├── .gitignore
├── README.md
├── babel.config.cjs
├── package.json
├── pnpm-lock.yaml # pnpm dependency 설치 후 존재
├── tsconfig.json
├── tsconfig.build.json
├── vite.config.ts
├── vitest.config.ts
├── test/
│   └── app.e2e.test.ts
└── src/
    ├── app.ts
    ├── app.test.ts
    ├── main.ts
    └── greeting/
        ├── greeting.controller.ts
        ├── greeting.controller.test.ts
        ├── greeting.module.ts
        ├── greeting.repo.ts
        ├── greeting.repo.test.ts
        ├── greeting.response.dto.ts
        ├── greeting.service.ts
        ├── greeting.service.test.ts
        └── greeting.slice.test.ts
```

위 트리는 명시된 pnpm dependency 설치가 완료된 기본 Node.js + Fastify 애플리케이션 스타터 기준입니다. 이 설치가 `pnpm-lock.yaml`을 생성하며, `fluo new ... --no-install`을 사용하면 생성 프로젝트에서 `pnpm install`을 실행할 때까지 이 파일이 없습니다. 다른 package manager를 선택하면 설치 시 `pnpm-lock.yaml` 대신 해당 manager의 lockfile이 생성됩니다. `vite.config.ts` artifact는 애플리케이션 파일 decorator transform을 위해 `@fluojs/vite`의 `fluoDecoratorsPlugin()`을 import하고, `vitest.config.ts`는 같은 package의 `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })`를 test/spec module과 그 애플리케이션 import에 사용합니다. decorator가 있는 모든 변환 module은 선언을 평가하기 전에 `@fluojs/core/metadata-preload`를 preload합니다. 다른 shipped starter recipe는 의도적으로 다릅니다. Deno는 Node/Vite/Babel/Vitest 설정 파일을 생성하지 않고 Deno-native `src/app.test.ts`를 유지하며, Cloudflare Workers는 `src/worker.ts`와 `wrangler.jsonc`를 사용하고, gRPC microservice는 `proto/math.proto`를 추가하며, microservice 또는 mixed starter는 HTTP 전용 greeting tree만이 아니라 `src/math/*` transport handler도 생성합니다.

기준 스타터 매트릭스: [fluo new 지원 매트릭스](../reference/fluo-new-support-matrix.ko.md).

기본 `src/main.ts`는 static `FastifyHttpApplicationAdapter.create(...)`로 adapter를 생성하고, Node logger와 shutdown callback을 명시한 `FluoFactory.create(AppModule, ...)`에 전달한 뒤 `app.listen()`을 await합니다. `src/app.ts`의 `ConfigModule.forRoot({ envFilePaths: ['.env'], processEnv: process.env })`, `GreetingModule`, `HealthModule.forRoot()`와 starter 테스트를 유지합니다. 루트 모듈을 교체하는 대신 이 import 목록에 기능을 추가합니다.

Factory 기본값, cleanup, signal, metadata 준비와 config 검증 시점은 [bootstrap recipe](./bootstrap-paths.ko.md)가 소유합니다. 생성 진입점은 `PORT`를 `Number.parseInt(..., 10)`로 파싱하고 결과가 유한하지 않을 때만 `3000`으로 fallback합니다. 생성된 표준 decorator application/test transform을 보존하세요. Custom host에 `ensureMetadataSymbol()`이 필요하면 static import 평가가 끝난 뒤가 아니라 decorated module 평가 전에 준비합니다.

interactive terminal에서 `fluo new` wizard를 실행할 경우, 파일을 쓰기 전에 동일한 유지보수 대상 스타터 매트릭스를 기준으로 선택지가 해석됩니다.

### 대상 디렉터리 선택

기본적으로 `fluo new my-fluo-app`은 `./my-fluo-app`에 파일을 씁니다. 프로젝트 이름과 파일시스템 대상이 달라야 하거나 자동화에서 명시적인 출력 경로가 필요하면 `--target-directory`를 사용하세요:

```bash
fluo new my-fluo-app --target-directory ./apps/api
```

대상 디렉터리는 기본적으로 비어 있거나 존재하지 않아야 합니다. 기존 대상의 충돌하는 생성 파일을 의도적으로 덮어쓰려는 경우에만 `--force`를 추가하세요:

```bash
fluo new my-fluo-app --target-directory ./apps/api --force
```

### Previewing a starter plan

파일시스템을 건드리지 않고 해석된 스타터를 확인해야 할 때는 `--dry-run`을 사용하세요:

```bash
fluo new my-fluo-app --dry-run
fluo new my-service --shape microservice --transport tcp --dry-run
fluo new my-mixed-app --shape mixed --dry-run
```

Plan preview 모드는 실제 scaffold와 같은 프로젝트 이름, target directory, shape, runtime, platform, transport, tooling preset, package manager, dependency installation 선택, git initialization 선택을 resolve합니다. 선택된 starter recipe와 runtime/dev dependency 세트를 출력한 뒤 side effect 없이 종료합니다. 파일을 생성하거나, dependency를 설치하거나, git을 초기화하지 않습니다.

## Development Server

기본 Fastify 스타터는 로컬에서 일반 HTTP로 실행합니다. 리스너가 TLS를 담당하려면 어댑터의 [https 옵션](../guides/fastify-tls.ko.md)을 설정하세요.

프로젝트 루트 기준 생성된 프로젝트 시작 명령:

```bash
pnpm dev
```

기본 Node.js + Fastify 스타터는 `fluo dev`, `fluo build`, `fluo start`를 실행하는 lifecycle script를 생성합니다. 이 CLI lifecycle runner들은 스타터의 런타임 명령을 선택하고, 호출자가 이미 설정하지 않은 경우 dev는 `NODE_ENV=development`, build/start는 `NODE_ENV=production`을 기본 설정합니다. Bun, Cloudflare Workers 스타터도 `fluo dev` 추상성을 유지하지만 Node-supervised dev process를 줄이도록 각 런타임의 native watch loop를 기본값으로 사용합니다. fluo가 소유한 restart-on-watch boundary의 debounce/hash reporter 계약이 필요하면 `fluo dev --runner fluo`를 사용하세요. 생성된 production/deployment script는 runtime-native 명령을 사용합니다. Bun은 `bun build`로 빌드하고 `bun dist/main.js`로 시작하며, Workers는 `start` script 대신 Wrangler `preview`/`deploy` script를 노출합니다.

예상 출력 패턴:

```text
Server listening on http://localhost:3000
```

기본 확인 엔드포인트:

```bash
curl http://localhost:3000/health
curl http://localhost:3000/greeting
```

예상 출력:

```text
{"status":"ok"}
{"message":"Hello from fluo","framework":"fluo","project":"my-fluo-app"}
```

## Invariants

- `tsconfig.json`에서 `experimentalDecorators`는 비활성화 상태를 유지합니다.
- `tsconfig.json`에서 `emitDecoratorMetadata`는 비활성화 상태를 유지합니다.
- 기본 생성 Node.js 애플리케이션은 `fluo dev`로 위임되는 `pnpm dev` 중 포트 `3000`에서 리슨하며, 생성된 build/start script도 각각 `fluo build`, `fluo start`로 위임됩니다.
- 생성된 Bun, Cloudflare Workers 애플리케이션은 `fluo dev` 명령 추상성을 유지하면서 runtime-owned watch/reload 동작을 기본값으로 사용하고, fluo 소유 restart-on-watch 계약이 필요하면 `fluo dev --runner fluo`를 제공합니다.
- 생성된 Bun 애플리케이션의 production script는 build 이후 runtime-native 명령을 사용하고, 생성된 Cloudflare Workers 애플리케이션은 `start` 대신 Wrangler `preview`/`deploy` script를 사용합니다. Deno 생성은 제거되었으며 명시적 Deno 요청은 이전 안내와 함께 실패합니다([Deno 이전 가이드](./migrate-from-deno.ko.md) 참고).
- 기본 생성 애플리케이션은 runtime `/health`와 starter-owned `/greeting`을 노출합니다.
- `fluo new` 스타터 변형은 [CLI 스타터 가이드](../../packages/cli/docs/guides/scaffolding.ko.md)와 지원 매트릭스에 문서화된 유지보수 대상 스타터 매트릭스에 맞춰집니다.
- `fluo new --dry-run`은 읽기 전용 preview 경로입니다. 프로젝트 파일 작성, dependency 설치, git 초기화, CLI update 확인 없이 starter plan과 dependency 세트를 해석합니다.
