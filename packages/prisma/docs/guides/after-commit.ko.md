# 커밋 후 캐시 무효화

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./after-commit.md)

`PrismaService.afterCommit(...)`은 같은 wrapper가 소유하는 열린 native transaction에 작업을 등록합니다. 이 예제는 기존 Prisma `User` 모델(`id`, `name`), 등록된 `PrismaService<PrismaClient>`와 `CacheModule`의 `CacheService`를 사용하는 애플리케이션 함수입니다.

```ts
import type { PrismaClient } from '@prisma/client';
import type { CacheService } from '@fluojs/cache-manager';
import { PrismaService } from '@fluojs/prisma';

async function renameUser(
  prisma: PrismaService<PrismaClient>,
  cache: CacheService,
  id: string,
  name: string,
) {
  return prisma.transaction(async () => {
    const user = await prisma.current().user.update({ where: { id }, data: { name } });
    prisma.afterCommit(async () => {
      await cache.del(`user:${id}`);
    });
    return user;
  }, undefined, { requireAfterCommit: true });
}
```

`requireAfterCommit: true`는 사용자 callback 전에 native commit 관찰 capability를 검사하고 없으면 `AfterCommitCapabilityError`로 거부합니다. 생략하거나 `false`로 두어도 기존 `strictTransactions` 기본값과 fail-open fallback은 바뀌지 않지만, native transaction 없는 fallback에서는 hook을 등록할 수 없습니다. 서비스 코드에서는 canonical explicit target을 유지하고 요구를 마지막에 둡니다. `@Transaction((self) => self.prisma, undefined, { requireAfterCommit: true })`입니다.

Hook은 outer native commit 성공과 scope 종료 뒤, 종료된 ALS 밖에서 FIFO 순서로 하나씩 await됩니다. rollback·실패한 commit·폐기된 callback attempt에서는 실행하지 않습니다. 중첩 경계는 같은 queue를 공유하므로 savepoint 없이 잡힌 중첩 예외는 최종 outer commit/rollback 결과를 따릅니다. hook 안의 root read는 이전 transaction handle을 사용하지 않으며 새 transaction은 새 queue를 소유합니다. scope 밖·닫힌 scope·drain 중 늦은 등록은 거부되고 shutdown은 hook drain 후 disconnect합니다.

하나의 hook이 실패해도 모두 실행한 뒤 `AfterCommitError`를 던집니다. DB는 이미 commit되었으므로 원래 write를 재시도하지 마세요. 다음은 위 함수를 호출하는 오류 처리 조각이며 `report`와 캐시 복구 정책은 애플리케이션이 소유합니다.

```ts
import { AfterCommitError } from '@fluojs/prisma';

try {
  await renameUser(prisma, cache, id, name);
} catch (error) {
  if (error instanceof AfterCommitError) {
    report({ committed: error.committed, results: error.results, errors: error.errors });
  }
  throw error;
}
```

`results`는 성공과 실패 전체를 등록 순서로, `errors`는 모든 실패 이유를 담습니다. DB transaction의 native retry/rollback으로 hook 실패를 처리하지 않습니다. 외부 raw-client transaction·다른 wrapper·다른 connection의 commit은 관찰하지 않습니다. Redis 자체는 지원 대상이 아니며 DB hook의 Redis 호출도 DB+Redis 원자성을 만들지 않습니다. in-process 성공 owner invocation만 다루며 crash/network exactly-once나 durable outbox를 보장하지 않습니다. 전체 순서와 한계는 [트랜잭션 문맥 계약](../../../../docs/architecture/transactions.ko.md#커밋-후-작업)을 따르세요.
