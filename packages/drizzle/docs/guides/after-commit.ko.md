# 커밋 후 캐시 무효화

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./after-commit.md)

`DrizzleDatabase.afterCommit(...)`은 같은 wrapper의 열린 native transaction에 작업을 등록합니다. 다음은 기존 `./schema`의 `users` 테이블(`id`, `name`), 등록된 Node PostgreSQL Drizzle handle과 `CacheModule`의 `CacheService`를 사용하는 애플리케이션 함수입니다.

```ts
import type { CacheService } from '@fluojs/cache-manager';
import { DrizzleDatabase } from '@fluojs/drizzle';
import { eq } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/node-postgres';
import { users } from './schema';

async function renameUser(
  db: DrizzleDatabase<ReturnType<typeof drizzle>>,
  cache: CacheService,
  id: string,
  name: string,
) {
  return db.transaction(async () => {
    await db.current().update(users).set({ name }).where(eq(users.id, id));
    db.afterCommit(async () => {
      await cache.del(`user:${id}`);
    });
  }, undefined, { requireAfterCommit: true });
}
```

`requireAfterCommit: true`는 사용자 callback 전에 native commit 관찰 capability를 검사하고 없으면 `AfterCommitCapabilityError`로 거부합니다. 생략 또는 `false`는 기존 `strictTransactions: false`와 fail-open fallback을 바꾸지 않지만, native transaction 없는 fallback에서 hook 등록은 거부됩니다. Canonical decorator는 명시적 target을 첫째, 요구를 마지막에 둡니다. `@Transaction((self) => self.db, undefined, { requireAfterCommit: true })` 또는 `@Transaction((self) => self.db, nativeOptions, { requireAfterCommit: true })`입니다.

성공한 outer native commit과 scope 종료 뒤, 종료된 ALS 밖에서 hook을 FIFO 순서로 하나씩 await합니다. 중첩 경계는 queue를 공유하며 별도 savepoint가 없으므로 잡힌 중첩 예외는 최종 outer 결과를 따릅니다. rollback·실패한 commit·폐기된 callback attempt의 hook은 실행하지 않습니다. hook의 root read는 종료된 handle을 받지 않고 새 transaction은 새 queue를 소유합니다. scope 밖·닫힌 scope·drain 중의 늦은 등록은 거부되며 shutdown은 hook까지 기다린 뒤 `dispose(database)`를 호출합니다.

Hook 실패 후에도 나머지를 모두 실행하고 `AfterCommitError`를 던집니다. `committed`는 `true`, `results`는 성공과 실패 전체의 FIFO 결과, 상속한 `errors`는 모든 실패 이유입니다. `error instanceof AfterCommitError`로 구분하고 이미 commit된 DB write를 재실행하지 마세요. 캐시만 복구할지 재조정할지는 애플리케이션 정책이며 Fluo는 hook 오류로 native transaction을 재시도하거나 rollback하지 않습니다.

네이티브 runner가 commit에 진입한 뒤에는 `requestTransaction(...)` 경계에 hook이 등록되었거나 소유 경계에 `requireAfterCommit: true`가 설정된 경우(중첩 호출이 설정한 경우 포함) 늦은 요청 취소보다 확인된 commit 성공이 우선합니다. 이 경우에도 모든 hook의 drain을 기다리며, hook 실패는 늦은 abort로 대체하지 않고 `AfterCommitError`로 보고합니다. hook이 모두 성공하면 원래 callback 결과를 반환합니다.

Raw-client 외부 transaction·다른 wrapper·connection의 commit은 관찰하지 않습니다. Redis에는 지원되는 Fluo-owned commit tracking이 없으며 hook에서 Redis를 호출해도 DB+Redis 원자성은 없습니다. in-process 성공 owner invocation만 다루고 durable outbox·crash/network exactly-once는 보장하지 않습니다. 전체 계약은 [트랜잭션 문맥 계약](../../../../docs/architecture/transactions.ko.md#커밋-후-작업)을 따릅니다.
