# @fluojs/cqrs

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo 애플리케이션을 위한 CQRS 패키지입니다. 부트스트랩 시점 핸들러 탐색, Command/Query 디스패치, 그리고 `@fluojs/event-bus` 위임 기반 이벤트 발행 기능을 제공합니다.

<a id="사용-시점"></a>

## 개요

- "의도"(Command/Query)와 "실행"(Handler)을 분리하고 싶을 때 사용합니다.
- 쓰기 모델과 읽기 모델의 명확한 분리가 필요한 복잡한 비즈니스 로직을 구현할 때 적합합니다.
- 도메인 이벤트에 의해 트리거되는 다단계 프로세스(Saga)를 오케스트레이션할 때 사용합니다.
- 단일 애플리케이션 내에서 Command, Query, Event를 위한 중앙 집중식 버스가 필요할 때 사용합니다.

## 설치

```bash
npm install @fluojs/cqrs
```

### Node.js 지원

`@fluojs/cqrs`의 Node.js 지원 범위는 `^24.11.0 || ^26.0.0`이며, in-process bus와 명시적인 runtime-neutral dispatch context를 위해 `engines.node`를 생략합니다. Node 지원 버전을 확장하거나 선택적 event transport의 Workers 지원을 보장하지 않습니다.

## 빠른 시작

아래는 Command/Handler/provider 등록 fragment이며 서버 entrypoint는 포함하지 않습니다. 기존 앱의 모듈 그래프에 등록하고 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)의 decorator·시작 설정을 유지하세요.

`CqrsModule`을 등록하고 첫 번째 Command와 Handler를 정의합니다.

`CqrsModule.forRoot(...)`를 사용해 CQRS 버스와 핸들러 탐색을 구성합니다.

```typescript
import { Inject, Module } from '@fluojs/core';
import {
  CqrsModule,
  CommandHandler,
  ICommand,
  ICommandHandler,
  CommandBusLifecycleService,
} from '@fluojs/cqrs';

// 1. Command 정의
class CreateUserCommand implements ICommand {
  constructor(public readonly name: string) {}
}

// 2. Handler 구현
@CommandHandler(CreateUserCommand)
class CreateUserHandler implements ICommandHandler<CreateUserCommand, string> {
  async execute(command: CreateUserCommand): Promise<string> {
    console.log(`사용자 생성 중: ${command.name}`);
    return 'user-id-123';
  }
}

// 3. Command Bus 사용
@Inject(CommandBusLifecycleService)
class UserService {
  constructor(private readonly commandBus: CommandBusLifecycleService) {}

  async create(name: string) {
    return this.commandBus.execute(new CreateUserCommand(name));
  }
}

@Module({
  imports: [CqrsModule.forRoot()],
  providers: [CreateUserHandler, UserService],
})
class AppModule {}
```

## 핵심 API

`CqrsModule.forRoot` · `CqrsEventBusService.publish` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

HTTP 컨트롤러가 아닌 등록된 프로바이더에서 핸들러를 찾습니다. 핸들러는 싱글턴 프로바이더로 등록하세요.

## 호환되는 서비스 사본

공개 CQRS bus lifecycle 클래스는 호환 사본 class injection을 지원하며 event handler와 option token은 기존 소유권과 순서를 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="공통-패턴"></a><a id="read-projection"></a>[읽기 모델 구성](./docs/guides/projections.ko.md)
- <a id="saga-프로세스-매니저"></a>[Saga 프로세스 매니저](./docs/guides/sagas.ko.md)
- <a id="공개-api-개요"></a><a id="모듈-및-프로바이더"></a><a id="데코레이터"></a><a id="인터페이스"></a><a id="오류"></a><a id="status"></a><a id="status-snapshot-field"></a><a id="호환-가능한-중복-사본"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="event-발행-계약"></a>[Event 발행 계약](./docs/concepts/event-publishing.ko.md)

## 관련 패키지

- `@fluojs/event-bus`: `CqrsEventBusService`에서 사용하는 하위 이벤트 분산 패키지입니다.
- `@fluojs/core`: `@Module` 및 `@Inject` 데코레이터를 위해 필요합니다.

<a id="예제-소스"></a>

## 예제

- `packages/cqrs/src/module.test.ts`: 모듈 등록 및 기본 버스 사용 예제.
- `packages/cqrs/src/public-api.test.ts`: 루트 배럴 공개 API 계약 검증 예제.
- `packages/cqrs/src/status.test.ts`: CQRS status snapshot 동작 테스트 예제.
- `packages/cqrs/src/event-clone.test.ts`: 결정적인 event clone과 중첩 value-object 격리 테스트 예제.
