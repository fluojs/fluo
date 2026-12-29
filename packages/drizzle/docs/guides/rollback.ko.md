# 반환값으로 롤백 선택

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./rollback.md)

먼저 native rollback 확인 capability를 등록하세요. 아래 완전한 등록 helper가 반환하는 module을 애플리케이션 imports에 넣습니다. `forRootAsync`의 factory 결과도 `rollbackObserver`를 받으며, 직접 생성하는 wrapper/facade의 기존 런타임 옵션에도 같은 필드를 전달할 수 있습니다. 이 옵션은 driver native 옵션이 아닙니다.

```ts
import { createDrizzleRollbackObserver, DrizzleModule } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

export function resultTransactions(databaseUrl: string) {
  const pool = new Pool({ connectionString: databaseUrl });
  const observed = createDrizzleRollbackObserver(pool);
  const database = drizzle(observed.client);
  type NativeTransaction = Parameters<Parameters<typeof database.transaction>[0]>[0];
  type NativeOptions = Parameters<typeof database.transaction>[1];
  return DrizzleModule.forRoot<typeof database, NativeTransaction, NativeOptions>({
    database,
    rollbackObserver: observed.rollbackObserver,
    dispose: () => pool.end(),
  });
}
```

이 구성에서만 아래 `shouldRollback` 예제를 사용합니다. Observer가 없는 기존 wrapper는 평범한 transaction에는 계속 사용할 수 있지만 Result opt-in은 callback 전에 거부됩니다. 다음 capability 타입과 오류도 package root export입니다.

- `createDrizzleRollbackObserver(...)`: 위의 public native observation helper입니다.
- `TransactionRollbackObserver`: `run<T>(callback): Promise<T>`로 owner observation scope를 열고 `beginAttempt(transaction)`으로 native attempt를 연결하는 고급 capability 계약입니다.
- `TransactionRollbackObservation`: `confirmRollback(): true | Promise<true>`는 독립적으로 확인한 rollback 성공만 반환하고 실패/불확실성은 오류로 보고합니다. Sentinel 일치나 no-op 함수로 구현하지 마세요.
- `TransactionRollbackUnconfirmedError`: 양의 native rollback 확인이 없어 정상 Result를 반환할 수 없음을 나타냅니다.

직접 연결된 `Client`에서 `BEGIN`이 거부되면 observer의 관찰 범위가 자동으로 해제되어, 다음 독립 관찰 호출이 같은 client에서 수동 release, `ROLLBACK`, observer 재생성 없이 `BEGIN`과 `COMMIT`을 다시 실행합니다. 첫 `BEGIN`이 아직 진행 중일 때 다른 관찰 범위의 겹친 `BEGIN`은 하부 query 전에 거부되며 그 거절이 진행 중인 소유자의 관찰 범위를 해제하지 않습니다. 거부된 `BEGIN` 자체는 양의 rollback 확인 증거로 인정되지 않습니다.

`shouldRollback`은 callback의 정상 반환값에 대한 동기 opt-in predicate입니다. 다음은 등록된 Node PostgreSQL wrapper를 받는 완전한 소비자 helper입니다. `persist`는 같은 wrapper의 `current()` 또는 facade로 DB 작업을 수행합니다. `Result`는 소비자 정의이며 Fluo는 전역 결과 형태를 도입하지 않습니다.

```ts
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { DrizzleDatabase, TransactionBoundaryOptions } from '@fluojs/drizzle';

type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export function persistWithResult<T>(
  db: DrizzleDatabase<NodePgDatabase>,
  persist: () => Promise<Result<T>>,
): Promise<Result<T>> {
  const boundary: TransactionBoundaryOptions<Result<T>> = {
    shouldRollback: (value) => !value.ok,
  };
  return db.transaction(persist, undefined, boundary);
}
```

Request는 `requestTransaction(fn, signal?, nativeOptions?, boundary?)`를, canonical decorator는 `@Transaction(accessor, nativeOptions?, boundary?)`를 사용합니다. 예를 들어 `@Transaction((self) => self.db, undefined, { shouldRollback: (value: Result<string>) => !value.ok })`처럼 셋째 자리에 predicate를 선언합니다. 무인자와 options-only 호출은 기존 단일 target용 legacy 호환 동작입니다. Fluo policy를 native 옵션과 합치지 않으며 중첩 native 옵션도 계속 거부합니다.

루트 predicate가 `true`이면 native rollback과 필요한 cleanup 성공 뒤 같은 루트 값이 반환됩니다. 중첩 predicate가 `true`이면 중첩 호출은 원래 값을 반환하면서 공유 owner를 sticky rollback-only로 만듭니다. 루트도 자기 결과를 거부하면 그 루트 실패값을 반환하고, 그렇지 않으면 rollback 뒤 `TransactionRollbackOnlyError`가 첫 중첩 실패값을 `readonly result: unknown`으로 보고합니다. 옵션을 생략하면 기존 예외 기반 동작을 유지합니다.

fallback 또는 rollback을 소유할 수 없는 legacy target은 opt-in callback 전에 `TransactionRollbackCapabilityError`로 거부합니다. 두 오류는 `@fluojs/drizzle` root export이며 `instanceof`로 구분합니다. native commit·rollback·cleanup 오류는 domain 값으로 가리지 않습니다. 이미 commit된 hook 실패인 `AfterCommitError`와 별개입니다.

rollback은 owner의 모든 hook을 버립니다. 단순히 잡힌 중첩 예외는 rollback-only를 만들지 않아 최종 commit 시 write와 hook이 유지됩니다. native callback retry는 attempt마다 새 owner를 사용합니다. 외부 raw transaction과 Redis `MULTI/EXEC`는 지원하지 않으며 savepoint·durability 보장을 추가하지 않습니다. 전체 규칙은 [공유 owner 계약](../../../../docs/architecture/transactions.ko.md#반환값-기반-롤백)을 따릅니다.

Result rollback에는 native 증거에 기반한 `rollbackObserver` 등록도 필요합니다. Sentinel이나 local session 상태는 rollback 성공 증거가 아닙니다. Capability가 없으면 callback 전에 거부하고, 확인이 누락되거나 실패하면 native 오류 또는 `TransactionRollbackUnconfirmedError`를 던지며 정상 Result로 바꾸지 않습니다. 구체적인 등록 helper와 지원 범위는 위 공유 계약을 따릅니다.
