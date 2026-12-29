# Service Transaction Boundary (@Transaction)

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./transactions.ko.md)

<a id="common-patterns"></a>

Use an explicit target accessor for normal service transaction boundaries. The canonical Prisma form is `@Transaction((self) => self.prisma, nativeOptions?, boundary?)`: the first argument selects the registered wrapper, the second is forwarded only as Prisma-native transaction options, and the final argument is Fluo boundary policy. This prevents a service with multiple persistence handles from selecting the wrong client. `@Transaction()` remains a legacy single-target compatibility form; migrate it to an accessor before adding another client or ORM.

```typescript
import { Inject } from '@fluojs/core';
import { PrismaService, Transaction } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';
import { UserRepository } from './user.repository';

@Inject(PrismaService, UserRepository)
export class UserService {
  constructor(
    private readonly prisma: PrismaService<PrismaClient>,
    private readonly repo: UserRepository,
  ) {}

  @Transaction((self) => self.prisma)
  async onboardUser(dto: CreateUserDto) {
    const user = await this.repo.create(dto);
    await this.repo.initProfile(user.id);
    return user;
  }
}
```

Calls to `@Transaction((self) => self.prisma)` methods are reentrant. If a decorated method calls another decorated method, they share the same underlying Prisma transaction.
