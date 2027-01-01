# @fluojs/runtime

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

모듈 그래프를 컴파일하고 DI와 HTTP를 실행 가능한 애플리케이션 셸로 연결하는 어셈블리 레이어입니다.

Request-transaction abort forwarding 및 active-work helper의 소유자는
[`@fluojs/persistence`](../persistence/README.ko.md)이며 이 root에서 직접 재노출합니다.
기존 import, listener cleanup, reason identity와 settlement 동작은 호환됩니다.
Eager Node 또는 ORM 의존성을 추가하지 않으며 runtime shutdown orchestration은
여기에 남습니다. [선택적 import 마이그레이션](../../docs/getting-started/migrate-persistence-contracts.ko.md)을 참고하세요.

Coordinated Node 24 릴리스를 준비한다면 패키지 업그레이드 전에 [소비자 마이그레이션 가이드](../../docs/getting-started/migrate-node24.ko.md)를 따르세요.

<a id="사용-시점"></a>

## 개요

다음과 같은 경우에 이 패키지를 사용합니다:
- **fluo 애플리케이션 부트스트랩**: 모듈을 실행 중인 HTTP 서버나 마이크로서비스로 변환할 때.
- **DI 및 라이프사이클 오케스트레이션**: 모듈 그래프 컴파일, 프로바이더 연결 및 애플리케이션 훅(`onModuleInit`, `onApplicationBootstrap`)을 관리할 때.
- **독립형 컨텍스트 생성**: HTTP 서버는 필요 없지만 DI가 필요한 CLI task, script 또는 worker를 실행할 때.
- **진단 및 검사**: CLI 내보내기를 위한 기계 읽기 가능한 플랫폼 snapshot, compiled route catalog, diagnostic issue를 생산하되, 그래프 보기와 Mermaid 표현은 Studio에 맡길 때.

## 설치

Node.js에서 [지원하는 범위](../../docs/reference/node-support.ko.md)는 `^24.11.0 || ^26.0.0`입니다. 패키지 전체에 `engines.node` 설치 제한을 두지 않습니다.

공유 state, health/readiness, ownership, snapshot, issue, graph/trace/live/timing 선언은 [`@fluojs/diagnostics`](../diagnostics/README.ko.md)가 소유합니다. 기존 runtime root의 Platform*/BootstrapTiming*/RuntimeDiagnostics*와 `@fluojs/runtime/devtools` producer type import는 유지됩니다. Runtime producer route는 graphNodeId/kind/params를 계속 요구하며, optional wire route와 구분합니다. PlatformShell orchestration, 실제 자원 및 lifecycle은 runtime에 남습니다. [선택적 import 마이그레이션](../../docs/getting-started/migrate-diagnostics.ko.md)을 참조하세요.

```bash
npm install @fluojs/runtime
```

배포된 package는 의도적으로 package-wide `engines.node`를 선언하지 않습니다. Root, `./web`, runtime-neutral internal seam에는 eager Node builtin import가 없으며 Node, Bun, Deno, Cloudflare Workers 및 다른 Web 표준 host가 공유합니다. Node listener, filesystem, logger, compression, process-signal 책임은 검증된 Node engine 범위를 선언하는 `@fluojs/platform-nodejs`에 있습니다. Deno 전용 integration은 deprecated 이전 경로이며 새 host 선택지가 아닙니다. [Deno 이전 가이드](../../docs/getting-started/migrate-from-deno.ko.md)를 따르세요.

## 퀵 스타트

최소 HTTP 예제는 controller, module과 listener를 모두 선언합니다. 예제에서 직접 import하는 `@fluojs/core`, `@fluojs/http`, `@fluojs/platform-nodejs`도 설치하고 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)의 standard decorator 설정을 적용하세요.

### 최소 HTTP 애플리케이션

`FluoFactory`는 애플리케이션 생성을 위한 주요 진입점입니다.

```typescript
import { Module } from '@fluojs/core';
import { Controller, Get } from '@fluojs/http';
import { FluoFactory } from '@fluojs/runtime';
import { NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';

@Controller('/')
class AppController {
  @Get()
  index() {
    return { hello: 'world' };
  }
}

@Module({
  controllers: [AppController],
})
class AppModule { }

// 애플리케이션 생성 및 시작
const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ port: 3000 }),
});

await app.listen();
```

위 `@Get()`은 빈 상대 경로를 사용하므로 GET `/`을 제공합니다. `@Controller('cats')`라면
prefix를 무시하지 않고 `/cats`를 제공합니다. 빈 `@Module()`도 provider를 임의로 만들지
않고 bootstrap하고 close할 수 있습니다.

## 핵심 API

`FluoFactory.create` · `Application.listen` · `Application.close` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

시작할 때 `onModuleInit()` 이후 `onApplicationBootstrap()`을 실행합니다. 종료할 때는 인스턴스 역순으로 `onModuleDestroy()` 단계 이후 `onApplicationShutdown(signal?)` 단계를 실행합니다.

## 호환되는 프레임워크 서비스 사본

`compileModuleGraph()`는 complete versioned owner capability를 검증한 경우에만 호환 same-realm runtime 사본의 caller-owned `ModuleGraphCompileCache`를 받습니다. cache snapshot은 계속 clone되고, LRU와 size는 해당 cache의 소유로 남으며 disposal은 원래 method를 통해 관찰됩니다.

지정된 서비스 클래스가 호환되는 패키지 사본에서 왔더라도 module export가 가시성을 결정합니다. 이 동작은 export되지 않은 provider를 보이게 만들지 않습니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-패턴"></a><a id="canonical-http-factory"></a>[HTTP 애플리케이션 생성](./docs/guides/http-factory.ko.md)
- <a id="헬스-엔드포인트-미들웨어"></a>[헬스 엔드포인트 미들웨어](./docs/guides/health.ko.md)
- <a id="스트리밍-멀티파트-소비"></a><a id="optional-early-hints-capability"></a><a id="conditional-request-bootstrap"></a><a id="access-log-observer"></a><a id="framework-managed-response와-handler-owned-response"></a>[스트리밍 멀티파트 소비 · Optional Early Hints capability](./docs/guides/http-features.ko.md)
- <a id="http-binder-composition"></a>[HTTP 바인더 구성](./docs/guides/binders.ko.md)
- <a id="애플리케이션-컨텍스트-http-제외"></a>[애플리케이션 컨텍스트 (HTTP 제외)](./docs/guides/context.ko.md)
- <a id="platformshell-lifecycle-overlap-마이그레이션"></a><a id="nestjs-라이프사이클-훅-마이그레이션"></a>[PlatformShell lifecycle overlap 마이그레이션](./docs/guides/lifecycle-migration.ko.md)
- <a id="studio-devtools-bridge"></a>[Studio 개발 도구 연결](./docs/guides/studio.ko.md)
- <a id="전역-예외-필터"></a><a id="content-negotiation"></a><a id="optional-html-error-representations"></a>[전역 예외 필터](./docs/guides/errors.ko.md)
- <a id="모듈-구성"></a>[모듈 구성](./docs/guides/modules.ko.md)
- <a id="node-정적-에셋-source"></a><a id="런타임-전용-진입점"></a><a id="node-전용-패키지-fluojsplatform-nodejs"></a><a id="node-압축-실패-마이그레이션"></a><a id="runtime-cleanup-callback"></a>[Node 정적 에셋 source · 런타임 전용 진입점](./docs/reference/entry-points.ko.md)
- <a id="공개-api-개요"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="bounded-body-parsing"></a>[요청 본문 크기 제한](./docs/reference/body-parser.ko.md)
- <a id="동작-계약"></a>[동작 계약](./docs/concepts/lifecycle.ko.md)

## 관련 패키지

- [@fluojs/core](../core): 핵심 데코레이터 및 메타데이터 시스템.
- [@fluojs/di](../di): 의존성 주입(DI) 컨테이너 구현체.
- [@fluojs/http](../http): HTTP 라우팅, 컨트롤러 및 디스패처.
- [@fluojs/serialization](../serialization): Framework-managed 상태로 아직 commit되지 않은 HTTP handler 결과를 decorator metadata에 따라 shaping합니다.
- [@fluojs/platform-nodejs](../platform-nodejs): 공식 Node.js HTTP 어댑터.
- [@fluojs/studio](../studio): 런타임이 생산한 snapshot과 diagnostic issue를 위한 viewer, filtering, rendering helper.

<a id="예제-소스"></a>

## 예제

- [integration-apps/minimal](../../integration-apps/minimal): 최소한의 부트스트랩 예제.
- [integration-apps/realworld-api](../../integration-apps/realworld-api): 복잡한 모듈 연결이 포함된 전체 애플리케이션 예제.
- [packages/runtime/src/bootstrap.test.ts](./src/bootstrap.test.ts): 부트스트랩 단계별 동작 테스트.
