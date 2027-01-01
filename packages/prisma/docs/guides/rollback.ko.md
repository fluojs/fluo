# 반환값으로 롤백 선택

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./rollback.md)

Result 롤백과 `afterCommit`은 Node.js `^24.11.0 || ^26.0.0`에서만 지원합니다. `createPrismaRollbackObserver`는 `@prisma/adapter-pg`를 사용하는 Prisma 7 대화형 트랜잭션을 대상으로 합니다. 런타임 이름이나 버전이 아니라 `process.getBuiltinModule('node:async_hooks')`가 `AsyncLocalStorage`를 제공하는지 확인합니다. 조회에 실패하거나 ALS 생성자를 찾지 못하면 전역 ALS로 대체하지 않고 `TransactionRollbackCapabilityError`를 던집니다.

먼저 native rollback 확인 capability를 등록하세요. 아래 완전한 등록 helper가 반환하는 module을 애플리케이션 imports에 넣습니다. `forRootAsync`의 factory 결과도 `rollbackObserver`를 받으며, 직접 생성하는 wrapper/facade의 기존 런타임 옵션에도 같은 필드를 전달할 수 있습니다. 이 옵션은 driver native 옵션이 아닙니다.

```ts
import { createPrismaRollbackObserver, PrismaModule } from '@fluojs/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

export function resultTransactions(databaseUrl: string) {
  const observed = createPrismaRollbackObserver(new PrismaPg({ connectionString: databaseUrl }));
  return PrismaModule.forRoot({
    client: new PrismaClient({ adapter: observed.adapter }),
    rollbackObserver: observed.rollbackObserver,
  });
}
```

이 구성에서만 아래 `shouldRollback` 예제를 사용합니다. Observer가 없는 기존 wrapper는 평범한 transaction에는 계속 사용할 수 있지만 Result opt-in은 callback 전에 거부됩니다.


`shouldRollback`은 callback이 정상 반환한 값을 동기적으로 판정하는 opt-in입니다. 아래는 등록된 `PrismaService<PrismaClient>`를 받는 완전한 소비자 helper입니다. `persist`는 같은 wrapper의 `current()` 또는 facade로 DB 작업을 수행하는 애플리케이션 callback이며, `Result`도 애플리케이션 타입입니다. Fluo가 이 형태를 인식하거나 전역 `Result`를 제공하지 않습니다.

```ts
import type { PrismaClient } from '@prisma/client';
import type { PrismaService, TransactionBoundaryOptions } from '@fluojs/prisma';

type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export function persistWithResult<T>(
  prisma: PrismaService<PrismaClient>,
  persist: () => Promise<Result<T>>,
): Promise<Result<T>> {
  const boundary: TransactionBoundaryOptions<Result<T>> = {
    shouldRollback: (value) => !value.ok,
  };
  return prisma.transaction(persist, undefined, boundary);
}
```

Request 경계는 `requestTransaction(fn, signal?, nativeOptions?, boundary?)`입니다. Canonical decorator 형식은 `@Transaction(accessor, nativeOptions?, boundary?)`이며, 예를 들어 `@Transaction((self) => self.prisma, undefined, { shouldRollback: (value: Result<string>) => !value.ok })`로 선언합니다. Accessor가 wrapper를 선택하고 native 옵션은 둘째, Fluo policy는 마지막입니다. Options-only와 무인자 decorator 호출은 기존 단일 target용 legacy 호환 형식이므로 다른 client나 ORM을 추가하기 전에 마이그레이션하세요.

루트에서 `{ ok: false, error: 'CONFLICT' }`를 반환하면 native rollback과 필요한 cleanup이 성공한 뒤 **동일한 객체**를 받습니다. 옵션 생략 시 값 자체는 rollback을 유발하지 않습니다. 중첩 predicate가 실패를 표시하면 중첩 호출은 원래 값을 반환하지만 공유 owner는 sticky rollback-only가 됩니다. 루트 predicate도 루트 결과를 거부하면 그 루트 값을 반환하고, 그렇지 않으면 rollback 뒤 `TransactionRollbackOnlyError`가 첫 중첩 실패값을 `readonly result: unknown`으로 담아 던져집니다.

`TransactionRollbackCapabilityError`는 fallback이나 rollback을 소유할 수 없는 legacy target에서 callback 실행 전에 발생합니다. 두 오류는 `@fluojs/prisma`의 root export이며 `instanceof`로 구분합니다. native commit·rollback·cleanup 오류는 domain 결과로 바꾸지 않고 전파됩니다. 이미 commit한 뒤의 `AfterCommitError`와 혼동하지 마세요.

rollback은 모든 hook을 폐기합니다. 단순히 잡힌 중첩 예외는 rollback-only를 만들지 않으므로 최종 commit 시 기존 write와 hook을 유지합니다. native callback retry마다 owner를 새로 만들며, 외부 raw transaction과 Redis `MULTI/EXEC`는 지원하지 않습니다. savepoint나 durability 보장을 추가하지 않습니다. 전체 중첩·재시도·실패 규칙은 [공유 owner 계약](../../../../docs/architecture/transactions.ko.md#반환값-기반-롤백)을 따릅니다.

Result rollback에는 native 증거에 기반한 `rollbackObserver` 등록도 필요합니다. Sentinel이나 local session 상태는 rollback 성공 증거가 아닙니다. Capability가 없으면 callback 전에 거부하고, 확인이 누락되거나 실패하면 native 오류 또는 `TransactionRollbackUnconfirmedError`를 던지며 정상 Result로 바꾸지 않습니다. 구체적인 등록 helper와 지원 범위는 위 공유 계약을 따릅니다.
