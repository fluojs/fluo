# @fluojs/event-bus

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo를 위한 인프로세스(In-process) 이벤트 발행 및 구독 패키지입니다. 데코레이터 기반의 핸들러 탐색 기능을 제공하며, Redis Pub/Sub과 같은 외부 트랜스포트 어댑터를 통해 프로세스 간 통신을 지원합니다.

<a id="사용-시점"></a>

## 개요

- 직접적인 서비스 호출 대신 이벤트를 통해 컴포넌트 간의 결합도를 낮추고 싶을 때.
- 하나의 동작에 대해 시스템의 여러 부분에서 반응해야 할 때 (예: 사용자 가입 시 환영 이메일 발송과 대시보드 업데이트를 동시에 수행).
- 분산 환경 지원이 선택적으로 필요한 간단한 인메모리 이벤트 버스가 필요할 때.

## 설치

```bash
npm install @fluojs/event-bus

# @fluojs/event-bus/redis 사용 시 optional peer도 함께 설치
npm install @fluojs/event-bus ioredis
```

`@fluojs/event-bus`의 Node.js 지원 범위는 `^24.11.0 || ^26.0.0`이며, in-process runtime-neutral root를 위해 `engines.node`를 생략합니다. 선택적 Redis transport는 client와 host의 요구사항을 유지하며 설치 metadata가 해당 통합의 Workers 지원을 보장하지는 않습니다.

## 빠른 시작

아래 두 블록은 같은 앱에서 조합하는 event/handler/module fragment입니다. 파일을 나누면 두 번째 파일에서 `UserSignedUpEvent`와 `NotificationService`를 import하세요. 앱 bootstrap과 decorator 설정은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 유지합니다.

### 1. 이벤트 및 핸들러 정의

이벤트 클래스를 정의하고, 핸들러 메서드에 `@OnEvent` 데코레이터를 사용합니다.

```typescript
import { OnEvent } from '@fluojs/event-bus';

export class UserSignedUpEvent {
  constructor(public readonly email: string) {}
}

export class NotificationService {
  @OnEvent(UserSignedUpEvent)
  async notify(event: UserSignedUpEvent) {
    console.log(`환영 이메일 전송 대상: ${event.email}`);
  }
}
```

### 2. 모듈 등록 및 이벤트 발행

`EventBusModule`을 등록하고 `EventBusService`를 주입받아 이벤트를 발행합니다.

인프로세스 이벤트 버스 등록은 `EventBusModule.forRoot(...)`로 구성합니다. Event-bus provider는 기본적으로 global(`global: true`)이므로 root graph를 import하는 모듈에서 `EventBusService`를 사용할 수 있습니다. 모듈-local visibility가 필요하면 `EventBusModule.forRoot({ global: false })`를 전달하세요.

```typescript
import { Module, Inject } from '@fluojs/core';
import { EventBusModule, EventBusService } from '@fluojs/event-bus';

@Inject(EventBusService)
export class UserService {
  constructor(private readonly eventBus: EventBusService) {}

  async signUp(email: string) {
    // 사용자 저장 로직...
    await this.eventBus.publish(new UserSignedUpEvent(email));
  }
}

@Module({
  imports: [EventBusModule.forRoot()],
  providers: [NotificationService, UserService],
})
export class AppModule {}
```

`EventPublishOptions`는 일치하는 로컬 핸들러 작업과 선택적 트랜스포트 발행을 모두 제한합니다. `publish(event, options?)`는 `signal`, `timeoutMs`, `waitForHandlers`를 지원합니다. `waitForHandlers`의 기본값은 `true`이며, 기다리는 로컬 핸들러와 기다리는 트랜스포트 publish는 동일한 timeout 및 cancellation bound를 공유합니다. 이러한 bound가 실제 handler 또는 transport 작업이 끝나기 전에 호출자에게 반환되는 publish promise를 settle하더라도, shutdown은 해당 underlying awaited work가 settle되거나 shutdown drain bound가 만료될 때까지 계속 추적합니다. `waitForHandlers`를 `false`로 설정하면 publish가 즉시 반환되고 timeout bound를 적용하지 않지만, handler와 transport 작업은 background에서 계속 실행되며 shutdown drain 추적 대상에 남습니다. Shutdown 중에는 이벤트 버스가 진행 중인 awaited/background publish 및 inbound transport handler 작업을 drain한 뒤 트랜스포트를 닫고, lifecycle이 stopping에 진입한 뒤의 새 publish 호출과 shutdown 시작 뒤 도착한 inbound transport callback은 무시합니다. Drain은 하나의 absolute deadline 아래에서 settle된 snapshot마다 live work set을 다시 확인해 quiescence에 도달하므로, 이미 active인 publish가 늦게 등록한 handler 또는 transport 작업을 transport close 전에 건너뛰지 않습니다. Shutdown drain은 기본값이 5000ms인 `EventBusModule.forRoot({ shutdown: { drainTimeoutMs } })`로 제한됩니다. 활성 dispatch 작업이 이 bound 이후에도 멈춰 있으면 bus는 degraded status diagnostic을 기록하고 경고를 남긴 뒤, 애플리케이션 close를 무기한 hang시키지 않고 transport cleanup을 계속합니다.

Handler failure isolation은 publish completion보다 좁은 계약입니다. 일치하는 local listener 실패는 log되고 격리되며, 다른 matching listener는 계속 실행됩니다. Local listener 실패만으로 `publish(...)`를 reject하지 않습니다. Inbound transport listener에는 같은 isolation 규칙이 적용되므로 inbound callback completion은 격리된 listener 실패를 외부로 드러내지 않습니다. Publisher completion은 모든 listener가 성공했음을 증명하지 않습니다. Timeout, cancellation, transport publication, bootstrap 및 그 밖의 publisher 실패는 이 listener-failure 계약의 범위 밖에 있습니다. 해당 실패는 각각 별도로 문서화된 동작을 유지합니다.

**마이그레이션 참고:** `waitForHandlers: false`를 사용하는 애플리케이션은 이제 background handler 및 transport 작업을 위해 `app.close()`가 최대 `shutdown.drainTimeoutMs`까지 기다린 뒤 transport cleanup을 계속할 수 있음을 shutdown budget에 반영해야 합니다. 해당 작업을 bounded하게 유지하거나 애플리케이션에 적절한 drain budget을 구성하세요.

## 핵심 API

`EventBusModule.forRoot` · `EventBusService` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

프로세스 내부 버스의 기본 범위는 전역입니다. Redis로 이벤트를 전파하려면 별도 설정이 필요합니다.

## 런타임별 및 통합 서브패스

| 관심사 | 서브패스 | 내보내는 항목 |
| --- | --- | --- |
| Redis Pub/Sub 트랜스포트 | `@fluojs/event-bus/redis` | `RedisEventBusTransport`, `RedisEventBusTransportOptions` |
| First-party 통합 | `@fluojs/event-bus/integration` | `EVENT_BUS_SHUTDOWN_COORDINATOR`, `EventBusShutdownCoordinator` |

`RedisEventBusTransport`는 명시적인 `@fluojs/event-bus/redis` 서브패스에만 유지되어 루트 `@fluojs/event-bus` 진입점이 모듈 등록, 로컬 발행, 데코레이터, 타입 전용 계약에 집중하도록 합니다. 이 서브패스를 사용하는 애플리케이션은 optional `ioredis` peer를 설치하고 transport 전용 `publishClient`와 `subscribeClient`를 서로 다른 instance로 제공해야 합니다. 이 Redis adapter는 inbound Redis message를 JSON decode하고 잘못된 JSON은 handler dispatch 전에 버립니다. 이 parsing 규칙은 임의의 `EventBusTransport` 구현에는 적용되지 않습니다. Shutdown 중 adapter는 자신이 등록한 채널을 unsubscribe하고 message listener를 분리하지만, `close()`는 caller-owned client를 disconnect하지 않습니다. Unsubscribe가 실패하면 `close()`는 listener를 계속 분리하면서 등록된 채널을 유지하므로 이후 `close()`가 동일한 cleanup을 다시 시도합니다. 애플리케이션 또는 client-owning module이 event-bus teardown 후 해당 client를 별도로 닫아야 합니다.

## 호환되는 서비스 사본

공개 event bus 서비스 클래스는 호환 사본 class injection을 지원하며 event handler discovery와 transport state는 로컬 상태를 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="결과가-필요한-발행"></a>[결과가 필요한 발행](./docs/guides/publish-results.ko.md)
- <a id="일반적인-패턴"></a><a id="분산-팬아웃-redis"></a>[분산 팬아웃 (Redis)](./docs/guides/redis.ko.md)
- <a id="버전이-명시된-이벤트-키"></a>[버전이 명시된 이벤트 키](./docs/guides/event-keys.ko.md)
- <a id="공개-api-개요"></a><a id="핵심-구성-요소"></a><a id="인터페이스"></a>[공개 API](./docs/reference/api.ko.md)

## 관련 패키지

- `@fluojs/cqrs`: 더 정형화된 아키텍처 패턴을 위해 이벤트 버스 위에 구축된 패키지입니다.
- `@fluojs/redis`: `RedisEventBusTransport` 사용 시 필요한 클라이언트를 제공합니다.

<a id="예제-소스"></a>

## 예제

- [실행 가능한 결과형 발행 예제](./examples/publish-results.ts): best-effort 소비자와 결과를 검사하는 소비자의 비교.
- [결과와 정제된 실패 관측 테스트](./src/publish-result.test.ts), [timeout/cancellation 테스트](./src/publish-result-bounds.test.ts), [lifecycle/background completion 테스트](./src/publish-result-lifecycle.test.ts).
- [결과형 공개 타입](./src/publish-result.ts), [발행 구현](./src/service.ts), [facade wiring](./src/module.ts).
- `packages/event-bus/src/module.test.ts`: 핸들러 탐색 및 발행/구독 테스트 예제.
- `packages/event-bus/src/public-surface.test.ts`: 공개 API 계약 검증 예제.
- `packages/event-bus/src/status.test.ts`: status snapshot semantic 테스트 예제.
- `packages/event-bus/src/shutdown-late-work.test.ts`: 늦은 handler 및 transport 등록 shutdown race 테스트 예제.
- `packages/event-bus/src/transports/redis-transport.test.ts`: Redis transport 동작 테스트 예제.

위 source evidence의 소유자 검증 명령은 저장소 루트에서 실행합니다. 이 문서의 예제는 workspace checkout을 대상으로 하며 최신 registry release 검증을 뜻하지 않습니다.

```bash
pnpm --dir packages/event-bus test
pnpm --filter '@fluojs/event-bus...' build
```

Build 뒤에는 저장소의 Babel decorator 설정으로 예제를 변환하고 지원되는 Node.js에서 실행할 수 있습니다. Git에서 무시하는 `dist/` 안에 출력하면 패키지 자체 import도 해석됩니다. 예제는 HTTP 서버나 Redis를 열지 않으며 `authenticated: true`, `projectionReady: false`, 성공·실패 outcome과 background completion을 출력합니다.

```bash
pnpm exec babel packages/event-bus/examples/publish-results.ts --out-file packages/event-bus/dist/publish-results.example.mjs --config-file ./tooling/babel/babel.config.cjs
node packages/event-bus/dist/publish-results.example.mjs
```
