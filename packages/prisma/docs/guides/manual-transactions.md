# Manual Transactions and current()

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./manual-transactions.ko.md)

The `PrismaService` provides a `current()` method that returns the active transaction client if inside a transaction scope, or the root client otherwise. Use this as an escape hatch when you need to pass the client to external libraries or perform advanced manual transaction plumbing.

```typescript
import { Inject } from '@fluojs/core';
import { PrismaService } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';

@Inject(PrismaService)
export class AdvancedRepository {
  constructor(private readonly prisma: PrismaService<PrismaClient>) {}

  async customOperation() {
    const tx = this.prisma.current();
    // Use tx for operations that fluo doesn't automatically wrap,
    // or when passing to an external utility that expects a PrismaClient.
    return tx.user.findMany();
  }
}
```

Use `prisma.transaction()` for manual interactive transaction blocks:

```typescript
await this.prisma.transaction(async () => {
  const tx = this.prisma.current();
  const user = await tx.user.create({ data });
  await tx.profile.create({ data: { userId: user.id } });
});
```

When `transaction()` is called while a transaction context is already active, `PrismaService` reuses the active transaction client instead of opening a nested Prisma transaction. Nested calls must not pass native transaction options such as isolation levels; providing native options in an active context is rejected so the package does not silently drop caller intent while reusing the ambient transaction. `requireAfterCommit` in the separate `boundary` is a capability requirement on the current boundary, not a native option.
