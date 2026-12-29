# Saga 프로세스 매니저

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./sagas.md)

Saga를 사용하면 이벤트를 구독하고 새로운 Command를 트리거하여 복잡한 장기 실행 워크플로우를 구성할 수 있습니다.

```typescript
import { Inject } from '@fluojs/core';
import { Saga, ISaga, IEvent, ICommand, CqrsDispatchContext, CommandBusLifecycleService } from '@fluojs/cqrs';

class UserCreatedEvent implements IEvent {
  constructor(public readonly userId: string) {}
}

class SendWelcomeEmailCommand implements ICommand {
  constructor(public readonly userId: string) {}
}

@Inject(CommandBusLifecycleService)
@Saga(UserCreatedEvent)
class UserSaga implements ISaga<UserCreatedEvent> {
  constructor(private readonly commandBus: CommandBusLifecycleService) {}

  async handle(event: UserCreatedEvent, context?: CqrsDispatchContext): Promise<void> {
    await this.commandBus.execute(new SendWelcomeEmailCommand(event.userId), context);
  }
}
```

Saga 실행은 singleton provider token마다 하나의 활성 `handle(...)` 호출만 유지합니다. Saga가 동일 token이 소유한 다른 event route를 publish하면 CQRS는 이를 token의 전역 FIFO execution chain에 serialized continuation으로 기록하고, 현재 `handle(...)` 호출을 끝낸 뒤 enqueue 순서대로 queued work를 실행합니다. 이 공유 순서는 nested continuation, 외부 publication, awaited delegated `@OnEvent(...)` subscriber에서 발생한 publication에 모두 적용되므로 기본 `waitForHandlers` 재진입이 deadlock하지 않고 이미 token에 enqueue된 work를 추월하지 않습니다. 따라서 nested `publish(...)`는 막힌 token을 기다리지 않고 resolve되며, 바깥 publication은 continuation과 위임 event publication이 settle될 때까지 계속 기다립니다. 이미 활성 상태인 provider-token/event route로 다시 진입하면 여전히 `SagaTopologyError`로 즉시 실패하고, 중첩 hop 수가 32를 넘어도 실패합니다. 의도적인 순환/피드백 루프나 더 긴 chain은 외부 transport, scheduler, 또는 다른 bounded boundary 뒤로 이동해야 합니다.

Saga, command handler, query handler, event handler 안에서 다시 CQRS `execute(...)`, `publish(...)`, `publishAll(...)`를 호출할 때는 optional `CqrsDispatchContext` 인자를 그대로 전달하세요. CQRS는 이 명시적인 runtime-agnostic context로 Node.js async-local API에 의존하지 않고 nested dispatch 전반의 saga topology check를 유지합니다. 이 context는 opaque, frozen fieldless pass-through value이며, 신뢰하는 topology와 shutdown-drain state는 CQRS 내부에 비공개로 유지됩니다. Caller-shaped object와 복사된 값은 신뢰된 runtime state를 운반하지 않으므로 context를 직접 생성, 복제, 검사, mutate하지 마세요.
