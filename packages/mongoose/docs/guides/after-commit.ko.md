# 커밋 후 캐시 무효화

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./after-commit.md)

`MongooseConnection.afterCommit(...)`은 같은 wrapper가 소유하는 열린 native transaction에 작업을 등록합니다. 다음은 `User` 모델이 이미 compile된 애플리케이션 소유 connection과 `CacheModule`의 `CacheService`를 사용하는 함수입니다. 지원되는 array `create` facade가 ambient session을 붙입니다.

```ts
import type { CacheService } from '@fluojs/cache-manager';
import { MongooseConnection, type MongooseModelFacade } from '@fluojs/mongoose';

type UserCreateModel = MongooseModelFacade<Promise<readonly { name: string }[]>>;

async function createUser(conn: MongooseConnection, cache: CacheService, name: string) {
  return conn.transaction(async () => {
    const users = await conn.model<UserCreateModel>('User').create([{ name }]);
    conn.afterCommit(async () => {
      await cache.del('users:list');
    });
    return users;
  }, { requireAfterCommit: true });
}
```

`requireAfterCommit: true`는 사용자 callback 전에 native commit 관찰 capability를 검사하고 없으면 `AfterCommitCapabilityError`로 거부합니다. 기존 `strictTransactions: false`와 직접 실행 fallback은 옵션 생략 또는 `false`일 때 그대로지만, native transaction 없는 fallback에서 hook 등록은 거부됩니다. 서비스는 canonical explicit target인 `@Transaction((self) => self.conn, { requireAfterCommit: true })`를 사용합니다.

Delegated `connection.transaction(...)`이 callback을 재시도하면 attempt마다 별도 queue를 사용하고 최종 성공한 attempt만 drain합니다. 폐기된 attempt, rollback, 실패한 commit의 hook은 실행하지 않습니다. commit만 재시도하고 callback은 다시 실행하지 않는 경우 hook을 재등록하지 않습니다. 같은 attempt의 중첩 경계는 queue를 공유하며 savepoint 없는 중첩 예외를 outer가 잡으면 최종 outer commit/rollback 결과를 따릅니다.

사용자 callback이 settle되면 native commit을 시작하기 전에 등록 scope를 닫습니다. 성공한 outer native commit과 소유 session의 `endSession()` 정리 시도 settlement 뒤, 종료된 ALS 밖에서 hook을 FIFO 순서로 하나씩 await합니다. hook의 `current()`는 root connection이고 `currentSession()`에는 이전 session이 없습니다. lifecycle이 허용하는 새 transaction은 새 queue를 소유합니다. scope 밖·닫힌 scope·drain 중 늦은 등록은 거부됩니다. shutdown은 hook drain까지 기다린 뒤 설정된 `dispose(connection)`을 호출합니다.

Session 정리가 성공했는데 hook이 실패하면, 한 실패로 중단하지 않고 모두 실행한 뒤 `AfterCommitError`를 던집니다. `committed`는 `true`, `results`는 성공과 실패 전체의 FIFO 결과, 상속한 `errors`는 모든 hook 실패 이유입니다. `error instanceof AfterCommitError`로 구분하고 DB write를 다시 실행하지 마세요. Fluo는 hook 실패로 native transaction을 재시도하거나 rollback하지 않으며, 캐시 복구·재조정은 애플리케이션 책임입니다.

수동 session 경로의 hook이 등록되었거나 `requireAfterCommit: true`로 opt-in한 소유 경계(중첩 `requestTransaction`에서 요구한 경우 포함)에서 **commit 성공을 확인한 뒤** `endSession()`이 실패하면 모든 hook을 종료된 ALS 밖에서 그대로 시도하고, drain 후 `AfterCommitCleanupError`로 보고합니다. 이 클래스는 `AfterCommitError`가 아닌 `AggregateError`를 직접 확장하므로 `instanceof AfterCommitError`만으로 잡을 수 없습니다. 별도로 `AfterCommitCleanupError`를 root package에서 import해 구분하세요. `committed`는 `true`, `cause`는 cleanup 실패, `results: readonly PromiseSettledResult<void>[]`는 **hook 결과만** FIFO로 담습니다. `errors`는 cleanup 실패를 첫 항목에, 실패한 hook 이유를 등록 순서대로 뒤에 담습니다. hook이 없어도 opt-in했다면, 또는 등록한 hook이 전부 성공해도 cleanup 실패는 이 오류로 보고되며, cleanup 실패를 `results`의 가상 hook으로 추가하지 않습니다. DB write는 이미 확정되었으므로 이 오류로 native retry·rollback·abort를 실행하지 마세요. Hook도 없고 `requireAfterCommit`도 요구하지 않은 기존 경계는 원래 cleanup 오류 identity와 no-hook request cancellation 계약을 보존합니다.

외부 raw-client transaction·다른 wrapper·connection의 commit은 관찰하지 않습니다. Redis 자체는 Fluo-owned commit tracking이 없어 미지원이며 DB hook의 Redis 호출도 DB+Redis 원자성을 제공하지 않습니다. in-process 성공 owner invocation만 다루고 durable outbox·crash/network exactly-once를 보장하지 않습니다. 전체 계약은 [트랜잭션 문맥 계약](../../../../docs/architecture/transactions.ko.md#커밋-후-작업)을 따릅니다.
