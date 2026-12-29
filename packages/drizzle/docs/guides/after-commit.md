# Cache Invalidation After Commit

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./after-commit.ko.md)

`DrizzleDatabase.afterCommit(...)` registers work on an open native transaction owned by the same wrapper. This application function assumes an existing `users` table (`id`, `name`) in `./schema`, a registered Node PostgreSQL Drizzle handle, and `CacheService` from a registered `CacheModule`.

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

`requireAfterCommit: true` checks native commit observation capability before the user callback and rejects with `AfterCommitCapabilityError` when it is unavailable. Omitting it or passing `false` preserves existing `strictTransactions: false` and fail-open fallback, but hook registration is rejected in a fallback without a native transaction. The canonical decorator keeps the explicit target first and the requirement last: `@Transaction((self) => self.db, undefined, { requireAfterCommit: true })` or `@Transaction((self) => self.db, nativeOptions, { requireAfterCommit: true })`.

After successful outer native commit and scope closure, hooks run sequentially in FIFO order outside the ended ALS context. Nested boundaries share the queue without a separate savepoint, so a caught nested exception follows the final outer outcome. Hooks from rollback, failed commit, and discarded callback attempts do not run. Root reads in hooks do not receive the ended handle; new transactions own fresh queues. Registration outside a scope, in a closed scope, or late during drain is rejected. Shutdown waits for hooks before calling `dispose(database)`.

All remaining hooks run after a hook failure, then `AfterCommitError` is thrown. `committed` is `true`, `results` contains every fulfilled and rejected FIFO outcome, and inherited `errors` contains all failure reasons. Distinguish it with `error instanceof AfterCommitError` and do not repeat the already-committed DB write. Cache-only recovery and reconciliation are application policy; Fluo does not retry or roll back the native transaction because of a hook error.

Once the native runner has entered commit, confirmed commit success takes precedence over late request cancellation if the `requestTransaction(...)` boundary has registered hooks or its owner requires `requireAfterCommit: true` (including a requirement set by a nested call). The boundary still waits for all hooks to drain and reports hook failures as `AfterCommitError` rather than replacing them with the late abort. If all hooks succeed, it returns the original callback result.

Commits from external raw-client transactions, other wrappers, or other connections are not observed. Redis has no supported Fluo-owned commit tracking, and calling Redis from a hook provides no DB+Redis atomicity. This covers successful in-process owner invocations, not a durable outbox or crash/network exactly-once. Follow the [Transaction Context Contract](../../../../docs/architecture/transactions.md#after-commit-work) for the full contract.
