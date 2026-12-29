# Cache Invalidation After Commit

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./after-commit.ko.md)

`PrismaService.afterCommit(...)` registers work on an open native transaction owned by the same wrapper. This application function assumes an existing Prisma `User` model (`id`, `name`), a registered `PrismaService<PrismaClient>`, and `CacheService` from a registered `CacheModule`.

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

`requireAfterCommit: true` checks native commit observation capability before the user callback and rejects with `AfterCommitCapabilityError` when it is unavailable. Omitting it or passing `false` preserves existing `strictTransactions` defaults and fail-open fallback, but hooks cannot be registered in a fallback without a native transaction. In service code, keep the canonical explicit target and place the requirement last: `@Transaction((self) => self.prisma, undefined, { requireAfterCommit: true })`.

Hooks run sequentially in FIFO order only after successful outer native commit and scope closure, outside the ended ALS context. They do not run on rollback, failed commit, or discarded callback attempts. Nested boundaries share the queue, so a caught nested exception without a savepoint follows the final outer commit/rollback outcome. Root reads in hooks do not use the old transaction handle, and new transactions own fresh queues. Registration outside a scope, in a closed scope, or late during drain is rejected. Shutdown drains hooks before disconnecting.

If a hook fails, all remaining hooks still run before `AfterCommitError` is thrown. The database is already committed: do not retry the original write. The following error-handling fragment calls the function above; `report` and cache recovery policy are application-owned.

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

`results` contains every fulfilled and rejected outcome in registration order; `errors` contains all failure reasons. Hook failures do not trigger native transaction retry or rollback. Commits from external raw-client transactions, other wrappers, or other connections are not observed. Redis itself is unsupported, and calling Redis from a DB hook does not create DB+Redis atomicity. This covers successful in-process owner invocations, not crash/network exactly-once or a durable outbox. Follow the [Transaction Context Contract](../../../../docs/architecture/transactions.md#after-commit-work) for the complete ordering and limitations.
