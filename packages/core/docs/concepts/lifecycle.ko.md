# @Scope를 이용한 생명주기 제어

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./lifecycle.md)

`@Scope` 데코레이터는 프로바이더 인스턴스의 생존 범위를 결정합니다. fluo는 세 가지 스코프를 지원합니다.

- `singleton` (기본값): 애플리케이션 전체에서 단 하나의 인스턴스를 공유합니다.
- `request`: 각 HTTP 요청마다 새로운 인스턴스를 생성합니다.
- `transient`: 주입될 때마다 매번 새로운 인스턴스를 생성합니다.

```ts
import { Scope } from '@fluojs/core';

@Scope('request')
class TransactionContext {}

@Scope('transient')
class Logger {}
```

## Provider lifecycle hook 계약

`@fluojs/core`가 공개 provider lifecycle 타입 `OnModuleInit`, `OnApplicationBootstrap`, `OnModuleDestroy`, `OnApplicationShutdown`과 네 interface의 `LifecycleHooks` union을 소유합니다. 새 코드에서는 이 타입을 core root에서 import하세요. 다음 fragment는 provider의 종료 hook을 선언합니다.

```ts
import type { OnModuleDestroy } from '@fluojs/core';

class CacheService implements OnModuleDestroy {
  readonly values = new Map<string, string>();

  onModuleDestroy(): void {
    this.values.clear();
  }
}
```

훅은 `MaybePromise<void>` (`void` 또는 `Promise<void>`)를 반환하고, `onApplicationShutdown(signal?: string)`은 생략 가능한 문자열 signal을 받습니다. 실제 hook 실행에는 provider를 runtime module에 등록해야 합니다. `@fluojs/runtime`이 bootstrap과 shutdown을 실행하며 다섯 타입을 직접 재수출하므로 기존 runtime type import는 그대로 호환됩니다. core는 이 계약만 선언하며 runtime 의존성을 추가하거나 훅을 실행하지 않습니다. NestJS `beforeApplicationShutdown`은 지원하지 않습니다. 순서와 실패 처리는 [라이프사이클 및 종료 보장](../../../../docs/architecture/lifecycle-and-shutdown.ko.md)을 따릅니다.
