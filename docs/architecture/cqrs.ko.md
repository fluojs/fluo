# CQRS 계약

- Local 및 inbound transport listener 실패는 log되고 격리되며, 다른 matching listener는 계속 실행됩니다. Local listener 실패만으로 `publish(...)`를 reject하지 않으며, inbound callback completion은 격리된 listener 실패를 외부로 드러내지 않습니다. Publisher completion은 모든 listener가 성공했음을 증명하지 않습니다. Timeout, cancellation, transport publication, bootstrap 및 그 밖의 publisher 실패는 이 listener-failure 계약의 범위 밖에 있습니다. 해당 실패는 각각 별도로 문서화된 동작을 유지합니다.

<p><a href="./cqrs.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

이 문서는 `@fluojs/cqrs`와 `@fluojs/event-bus`가 현재 구현하는 CQRS 계약을 정의합니다.

## 메시지 분리 규칙

| 메시지 유형 | 디스패치 표면 | 해석 모델 | 현재 계약 |
| --- | --- | --- | --- |
| Command | `CommandBusLifecycleService.execute(...)` | 하나의 Command 타입에 하나의 singleton 핸들러 | Command는 생성자 식별자로 해석됩니다. 핸들러가 없으면 `CommandHandlerNotFoundException`이 발생합니다. 같은 Command에 대한 singleton 핸들러가 둘 이상이면 탐색 단계에서 `DuplicateCommandHandlerError`가 발생합니다. |
| Query | `QueryBusLifecycleService.execute(...)` | 하나의 Query 타입에 하나의 singleton 핸들러 | Query는 생성자 식별자로 해석됩니다. 핸들러가 없으면 `QueryHandlerNotFoundException`이 발생합니다. 같은 Query에 대한 singleton 핸들러가 둘 이상이면 탐색 단계에서 `DuplicateQueryHandlerError`가 발생합니다. |
| Event | `CqrsEventBusService.publish(...)` | 하나의 Event 타입에 0개 이상의 singleton 핸들러 | Event 핸들러는 게시된 이벤트 타입에 대해 `instanceof`로 매칭됩니다. Fan-out identity는 singleton provider token이므로 같은 decorated class를 사용하는 서로 다른 token도 discovery 순서대로 각각 호출됩니다. 로컬 핸들러가 먼저 실행되고, 그다음 saga 디스패치가 수행되며, 마지막으로 `@fluojs/event-bus`를 통한 위임 게시가 수행됩니다. |
| Saga 트리거 | `@Saga(Event)` 또는 `@Saga([EventA, EventB])` | 하나의 singleton provider token에 하나 이상의 이벤트 타입 | Saga 메타데이터는 singleton 프로바이더에 부착되어 부트스트랩 시 탐색됩니다. 하나의 saga는 여러 이벤트 생성자를 수신할 수 있고, 같은 decorated class를 사용하는 서로 다른 token은 별도 route로 유지됩니다. |

## 핸들러 등록 규칙

| 규칙 | 현재 계약 | 소스 기준 |
| --- | --- | --- |
| 모듈 진입점 | 애플리케이션은 `CqrsModule.forRoot(...)`로 CQRS를 등록합니다. 이 모듈은 기본적으로 global이며 lifecycle service를 export합니다. Bus provider visibility를 module-local로 유지하려면 `global: false`를 전달합니다. Low-level provider assembly는 모듈 구현 내부에 유지됩니다. | `packages/cqrs/src/module.ts` |
| 데코레이터 메타데이터 | `@CommandHandler(...)`, `@QueryHandler(...)`, `@EventHandler(...)`, `@Saga(...)`는 표준 데코레이터 메타데이터를 대상 클래스에 저장합니다. | `packages/cqrs/src/decorators.ts`, `packages/cqrs/src/metadata.ts` |
| 핸들러 등록 | 각 decorated handler와 saga를 업무 module `providers`에 한 번 등록하면 탐색이 해당 등록에서 동일한 handler metadata를 읽습니다. | `packages/cqrs/src/module.ts` |
| 탐색 후보 경계 | CQRS discovery는 provider registration만 스캔합니다. Module controller는 HTTP/request boundary class이며 CQRS handler decorator를 가지고 있어도 무시됩니다. | `packages/cqrs/src/discovery.ts` |
| singleton 전용 탐색 | Command 핸들러, Query 핸들러, Event 핸들러, saga는 프로바이더 스코프가 `singleton`일 때만 등록됩니다. singleton이 아닌 후보는 logger 경고와 함께 건너뜁니다. | `packages/cqrs/src/buses/command-bus.ts`, `packages/cqrs/src/buses/query-bus.ts`, `packages/cqrs/src/buses/event-bus.ts`, `packages/cqrs/src/buses/saga-bus.ts` |
| 핸들러 형태 | Command/Query 핸들러는 `execute(...)`를 구현해야 합니다. Event 핸들러와 saga는 `handle(...)`을 구현해야 합니다. 이를 위반하면 디스패치 시 `InvariantError`가 발생합니다. | `packages/cqrs/src/buses/command-bus.ts`, `packages/cqrs/src/buses/query-bus.ts`, `packages/cqrs/src/buses/event-bus.ts`, `packages/cqrs/src/buses/saga-bus.ts` |
| 중복 등록 | 중복 singleton Command/Query 핸들러는 해당 bus가 point-to-point이므로 discovery error입니다. Event handler와 saga registration은 같은 provider token과 event route만 deduplicate하며, 같은 decorated class를 사용해도 서로 다른 token은 유지됩니다. | `packages/cqrs/src/buses/command-bus.ts`, `packages/cqrs/src/buses/query-bus.ts`, `packages/cqrs/src/buses/event-handler-discovery.ts`, `packages/cqrs/src/buses/saga-discovery.ts`, `packages/cqrs/src/errors.ts` |
| saga 이벤트 목록 | `@Saga()`는 최소 하나의 이벤트 생성자를 요구하며, 클래스가 아닌 이벤트 값은 거부합니다. 하나의 데코레이터 호출 안에서 중복된 이벤트 생성자는 제거됩니다. | `packages/cqrs/src/decorators.ts` |

## 버스 및 라이프사이클 경계

| 표면 | 현재 동작 | 소스 기준 |
| --- | --- | --- |
| Command 버스 | 핸들러를 한 번 탐색하고, 핸들러 인스턴스를 preload한 뒤, 하나의 Command를 하나의 핸들러에 디스패치합니다. 애플리케이션 shutdown이 시작되는 즉시 command bus 자체 shutdown hook이 아직 실행되지 않았더라도 새로운 `execute(...)` 호출을 거부하며, preload된 handler cache는 해당 hook이 실행될 때 정리합니다. | `packages/cqrs/src/buses/command-bus.ts` |
| Query 버스 | 핸들러를 한 번 탐색하고, 핸들러 인스턴스를 preload한 뒤, 하나의 Query를 하나의 핸들러에 디스패치합니다. 애플리케이션 shutdown이 시작되는 즉시 query bus 자체 shutdown hook이 아직 실행되지 않았더라도 새로운 `execute(...)` 호출을 거부하며, preload된 handler cache는 해당 hook이 실행될 때 정리합니다. | `packages/cqrs/src/buses/query-bus.ts` |
| CQRS 이벤트 버스 | `CqrsEventBusService.publish(...): Promise<void>`는 매칭되는 로컬 Event 핸들러에 게시한 뒤 saga lifecycle service로 전달하고, `@fluojs/event-bus`의 `EventBusService.publish(...)`에 위임하여 완료될 때까지 기다립니다. 자체 `Promise<void>` API는 CQRS 표면으로 유지하며 Event Bus 공개 alias는 노출하지 않습니다. `publishAll(...)`은 다음 Event를 발행하기 전에 각 Event의 전체 CQRS pipeline을 기다리므로 입력 순서를 보존합니다. | `packages/cqrs/src/buses/event-bus.ts` |
| Status snapshot | `CqrsEventBusService.createPlatformStatusSnapshot()`은 `details`에 Command, Query, Event handler, saga discovery count와 lifecycle summary를 보고합니다. Handler descriptor, provider token, saga topology는 노출하지 않습니다. Command/Query field는 additive이며 기존 event/saga readiness 또는 health semantics를 바꾸지 않습니다. Shutdown 뒤 count는 0이고 lifecycle state는 `stopped`입니다. | `packages/cqrs/src/status.ts`, `packages/cqrs/src/buses/command-bus.ts`, `packages/cqrs/src/buses/query-bus.ts`, `packages/cqrs/src/buses/event-bus.ts` |
| saga 런타임 | saga token별 실행을 직렬화합니다. 활성 token의 다른 route로 향하는 context-preserving nested publication은 현재 `handle(...)`이 반환된 뒤 실행하는 FIFO continuation이 되므로 nested publication이 deadlock하지 않고 singleton saga instance가 동시에 여러 execution owner를 갖지 않습니다. Node.js async-local API 없이 opaque, frozen fieldless `CqrsDispatchContext`를 nested CQRS 호출로 전달하며, 진단용 런타임 snapshot data를 제공합니다. 신뢰하는 topology와 continuation state는 writable context field로 노출하지 않고 private state로 유지합니다. | `packages/cqrs/src/dispatch-context.ts`, `packages/cqrs/src/buses/saga-topology.ts`, `packages/cqrs/src/buses/saga-bus.ts` |
| 종료 동작 | CQRS 이벤트 버스는 진행 중인 `publish(...)` pipeline과 `publishAll(...)` sequence가 settle될 때까지 기다린 뒤 stopped 상태로 전환합니다. 종료 coordination은 `@fluojs/event-bus/integration`의 좁은 coordinator만 사용하며 Event Bus 공개 alias는 CQRS 표면에 포함하지 않습니다. CQRS가 제공한 `CqrsDispatchContext`를 전달하는 nested `publish(...)`와 `publishAll(...)` 호출은 활성 drain의 일부로 유지되며, shutdown 시작 후 brand-new external publish는 계속 거부됩니다. Command bus와 query bus는 애플리케이션 shutdown 시작 window부터 `execute(...)` 호출을 거부하고, 각 bus의 shutdown hook이 실행될 때 cached handler instance를 정리합니다. saga 런타임도 종료 시 진행 중인 디스패치를 기다린 뒤 descriptor와 캐시된 핸들러 인스턴스를 정리합니다. Shutdown drain은 `CqrsModule.forRoot({ shutdown: { drainTimeoutMs } })`로 제한되며, `shutdown.drainTimeoutMs` 기본값은 `5000ms`입니다. 이 bound를 초과하면 degraded diagnostic을 기록하고 경고를 남긴 뒤 애플리케이션 close를 무기한 hang시키지 않고 계속 진행합니다. | `packages/cqrs/src/buses/command-bus.ts`, `packages/cqrs/src/buses/query-bus.ts`, `packages/cqrs/src/buses/event-bus.ts`, `packages/cqrs/src/buses/saga-bus.ts` |

## Status snapshot 계약

`CqrsEventBusService.createPlatformStatusSnapshot()`은 `readiness`, `health`, `ownership`, `details`를 반환합니다. `ownership`은 항상 `externallyManaged: false`, `ownsResources: false`를 보고합니다. CQRS는 in-process lifecycle을 관찰하며 caller-owned external resource를 소유한다고 주장하지 않습니다.

| `details` field | 계약 |
| --- | --- |
| `dependencies` | 위임된 event-bus dependency를 나타내는 항상 `['event-bus.default']` 값입니다. |
| `commandHandlersDiscovered`, `queryHandlersDiscovered`, `eventHandlersDiscovered`, `sagasDiscovered` | 현재 탐색된 singleton handler 또는 saga의 개수입니다. Live-bus count는 shutdown 후 `0`입니다. |
| `commandLifecycleState`, `queryLifecycleState`, `lifecycleState`, `sagaLifecycleState` | Command, Query, event-pipeline, saga runtime의 lifecycle state입니다. Command/Query adapter input이 없으면 `lifecycleState`로 fallback합니다. |
| `inFlightSagaExecutions` | 현재 runtime이 소유한 saga execution 수입니다. |
| `shutdownDrainTimeoutMs` | 설정된 bounded shutdown-drain window입니다. |
| `shutdownDrainTimeouts`, `sagaShutdownDrainTimeouts` | event pipeline과 saga runtime에서 기록된 bounded drain timeout입니다. |

유효한 lifecycle state는 `created`, `discovering`, `ready`, `stopping`, `stopped`, `failed`입니다. Readiness는 event와 saga state를 다음 순서로 평가합니다. 둘 다 `ready`이면 `ready`, 그 외에는 하나라도 `discovering`이면 `degraded`, 그 외에는 하나라도 `stopping`이면 `not-ready`, 그 외에는 하나라도 `stopped` 또는 `failed`이면 `not-ready`, `created`를 포함한 나머지 조합은 `not-ready`입니다. Health는 다음 순서로 평가합니다. 0이 아닌 drain-timeout counter가 하나라도 있으면 `degraded`, 그 외에는 하나라도 `stopped` 또는 `failed`이면 `unhealthy`, 그 외에는 하나라도 `discovering` 또는 `stopping`이면 `degraded`, 나머지 조합은 `healthy`입니다. Command와 Query lifecycle detail은 additive diagnostic이며 기존 event/saga readiness 또는 health semantic을 바꾸지 않습니다.

## 제약 사항

- Command와 Query 라우팅은 생성자 기반 point-to-point 모델입니다. 하나의 메시지 타입이 의도적으로 여러 singleton 핸들러로 해석될 수 없습니다.
- Event 처리는 기본적으로 in-process입니다. `CqrsEventBusService`는 최종 게시 단계를 `@fluojs/event-bus`에 위임하지만, CQRS 패키지 자체가 분산 브로커 계약을 제공하지는 않습니다.
- Shutdown drain은 CQRS 로컬 handler와 saga 작업, 위임 발행 호출, 그리고 활성 handler나 saga에서 context를 보존해 호출한 nested `publish(...)`와 `publishAll(...)`을 포함합니다. `CqrsModule.forRoot({ shutdown: { drainTimeoutMs } })`가 bounded shutdown window를 제어하며, `shutdown.drainTimeoutMs` 기본값은 `5000ms`입니다. Timeout fallback은 degraded diagnostic을 기록하고 warning log를 남긴 뒤 애플리케이션 close를 계속 진행합니다. `CqrsModule.forRoot({ eventBus: { publish: { waitForHandlers: false } } })`로 설정한 경우 위임된 `@OnEvent(...)` subscriber는 위임 발행이 resolve된 뒤에도 실행 중일 수 있으므로, 이 모드에서 `publish(...)`, `publishAll(...)`, CQRS shutdown drain 완료는 subscriber 완료를 보장하지 않습니다.
- Saga 오케스트레이션은 안전하지 않은 재진입을 방지합니다. 활성 provider token이 소유한 다른 event route로 향하는 nested publication은 continuation으로 직렬화하고, 이미 활성 상태인 provider-token/event route로 다시 진입하면 `SagaTopologyError`가 발생하며, 중첩 깊이 제한 `32`를 초과해도 실패합니다.
- `CqrsDispatchContext`는 opaque, frozen fieldless pass-through value일 뿐입니다. 애플리케이션은 이를 그대로 전달해야 하며 직접 생성, 복제, 검사, mutate하지 않아야 합니다. CQRS는 내부에서 생성한 context value에 연결된 private state만 신뢰합니다.
- Direct saga dispatch는 shutdown 작업으로 opt-in할 수 없습니다. 이미 활성 pipeline에 속한 saga dispatch만 비공개 CQRS publish-drain capability를 통해 계속 실행할 수 있습니다.
- Saga가 FluoError가 아닌 예외를 던지면 `SagaExecutionError`로 래핑됩니다.
- CQRS 패키지는 TC39 표준 데코레이터와 명시적 메타데이터 저장에 의존합니다.
