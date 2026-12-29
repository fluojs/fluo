# Service Transaction Boundary (@Transaction)

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./transactions.ko.md)

<a id="common-patterns"></a>

The canonical service boundary selects its Drizzle wrapper explicitly with `@Transaction((self) => self.db, nativeOptions?, boundary?)`. It ensures that all repository calls made within the decorated method share the same Drizzle transaction without depending on host-property discovery.

```ts
import { Inject } from '@fluojs/core';
import { Transaction, DrizzleDatabase, type DrizzleDatabaseFacade } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { users, profiles } from './schema';

type AppDatabase = ReturnType<typeof drizzle>;

@Inject(DrizzleDatabase)
export class UserRepository {
  constructor(private readonly db: DrizzleDatabaseFacade<AppDatabase>) {}

  async create(data: any) {
    // The facade type exposes Drizzle calls supported by both the root and transaction handles.
    // When called inside @Transaction(), they automatically participate in the ambient transaction.
    const [user] = await this.db.insert(users).values(data).returning();

    if (!user) {
      throw new Error('User insert did not return a row.');
    }

    return user;
  }

  async initProfile(userId: string) {
    return this.db.insert(profiles).values({ userId });
  }
}

@Inject(DrizzleDatabase, UserRepository)
export class UserService {
  constructor(
    private readonly db: DrizzleDatabase<AppDatabase>,
    private readonly repo: UserRepository,
  ) {}

  @Transaction((self) => self.db)
  async onboardUser(dto: any) {
    const user = await this.repo.create(dto);
    await this.repo.initProfile(user.id);
    return user;
  }
}
```

Calls to accessor-targeted `@Transaction(...)` methods are reentrant. If a decorated method calls another decorated method, they share the same underlying Drizzle transaction.

No-argument and options-only calls retain the previous host-object heuristic only for legacy single-target compatibility: `this.db`, direct properties, nested `.db` properties, then the decorated instance. This is not the normal recipe. Migrate to an explicit accessor before adding another database or ORM so property order cannot select the wrong owner.
