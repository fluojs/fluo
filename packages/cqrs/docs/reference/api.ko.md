# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

### 모듈 및 프로바이더
- `CqrsModule.forRoot(options)`: 메인 진입점입니다. 버스를 등록하고 provider-only discovery를 시작합니다. Bus provider는 기본적으로 global이며 module-local visibility가 필요하면 `global: false`를 전달합니다.
- 각 handler와 saga는 업무 module의 singleton provider로 한 번만 등록하세요. Module option은 `global`, 위임 `eventBus`, `shutdown` 동작만 구성합니다.
- `CommandBusLifecycleService`: Command 실행을 위한 기본 서비스입니다.
- `QueryBusLifecycleService`: Query 실행을 위한 기본 서비스입니다.
- `CqrsEventBusService`: Event 발행을 위한 기본 서비스입니다. `Promise<void>` 반환 `publish(...)`는 `EventBusService.publish(...)`에 위임하고 기다리며, CQRS shutdown coordination은 `@fluojs/event-bus/integration`의 좁은 coordinator만 사용하고 Event Bus 공개 alias는 사용하지 않습니다.

### 데코레이터
- `@CommandHandler(Command)`: 클래스를 특정 Command와 연결합니다.
- `@QueryHandler(Query)`: 클래스를 특정 Query와 연결합니다.
- `@EventHandler(Event)`: 클래스를 특정 Event와 연결합니다.
- `@Saga(Event | Event[])`: 클래스를 Saga 리스너로 표시합니다.

### 인터페이스
- `ICommand`, `IQuery<T>`, `IEvent`: 메시지 마커 인터페이스입니다.
- `ICommandHandler<C, R>`, `IQueryHandler<Q, R>`, `IEventHandler<E>`, `ISaga<E>`: 핸들러 계약입니다.
- `CqrsDispatchContext`: handler와 saga에서 nested CQRS dispatch로 그대로 전달하는 opaque optional context 값입니다. 공개 field를 노출하지 않으며, provider assembly는 공개 `createCqrsProviders(...)` helper가 아니라 `CqrsModule.forRoot(...)` facade 뒤에 유지됩니다.

### 오류
- `CommandHandlerNotFoundException`, `QueryHandlerNotFoundException`: bus에 일치하는 handler가 없을 때 발생합니다.
- `DuplicateCommandHandlerError`, `DuplicateQueryHandlerError`: 서로 다른 singleton provider가 같은 command 또는 query type을 claim할 때 발생합니다.
- `SagaExecutionError`: 예상하지 못한 non-Fluo saga 실패를 감쌉니다.
- `SagaTopologyError`: 활성 provider-token/event-route cycle 또는 과도하게 깊은 in-process saga graph를 감지했을 때 발생합니다.

### Status
- `CqrsEventBusService.createPlatformStatusSnapshot()`: live bus state에서 Command와 Query discovery summary를 채웁니다. Snapshot details는 handler descriptor, provider token, saga topology를 절대 노출하지 않으며 Command와 Query summary는 기존 event/saga readiness 또는 health semantics를 바꾸지 않습니다.

#### Status snapshot field

모든 CQRS snapshot은 `readiness`, `health`, `ownership`, `details`를 가집니다. `ownership`은 항상 `externallyManaged: false`, `ownsResources: false`를 보고합니다. CQRS는 자체 in-process lifecycle을 관찰하며 caller-owned external resource를 소유한다고 주장하지 않습니다.

`details`는 위임된 `dependencies` (`['event-bus.default']`), 탐색 수 (`commandHandlersDiscovered`, `queryHandlersDiscovered`, `eventHandlersDiscovered`, `sagasDiscovered`; shutdown 후 `0`), lifecycle state (`commandLifecycleState`, `queryLifecycleState`, `lifecycleState`, `sagaLifecycleState`), 활성 `inFlightSagaExecutions`, bounded drain 진단 (`shutdownDrainTimeoutMs`, `shutdownDrainTimeouts`, `sagaShutdownDrainTimeouts`)을 보고합니다. Command/Query adapter state를 생략하면 `lifecycleState`로 fallback합니다. 필드별 상세 계약은 기존 [Status snapshot 계약](https://github.com/fluojs/fluo/blob/main/docs/architecture/cqrs.ko.md#status-snapshot-계약)을 참고하세요.

유효한 lifecycle state는 `created`, `discovering`, `ready`, `stopping`, `stopped`, `failed`입니다. Readiness는 event와 saga state를 다음 순서로 평가합니다. 둘 다 `ready`이면 `ready`, 그 외에는 하나라도 `discovering`이면 `degraded`, 그 외에는 하나라도 `stopping`이면 `not-ready`, 그 외에는 하나라도 `stopped` 또는 `failed`이면 `not-ready`, `created`를 포함한 나머지 조합은 `not-ready`입니다. Health는 다음 순서로 평가합니다. 0이 아닌 drain-timeout counter가 하나라도 있으면 `degraded`, 그 외에는 하나라도 `stopped` 또는 `failed`이면 `unhealthy`, 그 외에는 하나라도 `discovering` 또는 `stopping`이면 `degraded`, 나머지 조합은 `healthy`입니다. Command와 Query lifecycle field는 diagnostic 전용이며 기존 event/saga readiness 또는 health rule을 바꾸지 않습니다.

### 호환 가능한 중복 사본

호환되는 same-realm `@fluojs/cqrs` 사본은 정확히 같은 context object의 opaque dispatch provenance를 유지합니다. context는 application handler에 계속 frozen fieldless 값으로 전달되며, 별도 bus, application, registry는 dispatch state를 공유하지 않습니다.
