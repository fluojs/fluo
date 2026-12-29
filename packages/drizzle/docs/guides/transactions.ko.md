# 서비스 트랜잭션 경계 (@Transaction)

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./transactions.md)

<a id="주요-패턴"></a>

Canonical 서비스 경계는 `@Transaction((self) => self.db, nativeOptions?, boundary?)`로 Drizzle wrapper를 명시적으로 선택합니다. Host property 탐색에 의존하지 않으면서 데코레이터가 적용된 메서드 내부의 모든 repository 호출이 같은 Drizzle transaction을 공유합니다.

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
    // facade 타입은 루트와 트랜잭션 핸들 양쪽에서 지원하는 Drizzle 호출을 노출합니다.
    // @Transaction() 내부에서 호출되면 자동으로 활성 트랜잭션에 참여합니다.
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

Accessor로 target을 지정한 `@Transaction(...)` 메서드 호출은 재진입(reentrant)이 가능합니다. 데코레이터가 적용된 메서드가 다른 데코레이터 적용 메서드를 호출하더라도 하나의 동일한 Drizzle 트랜잭션 안에서 실행됩니다.

무인자와 options-only 호출은 기존 단일 target용 legacy 호환 동작으로만 host-object heuristic을 유지합니다. 순서는 `this.db`, 직접 property, 중첩 `.db` property, decorated instance입니다. 이는 일반 recipe가 아닙니다. 다른 database나 ORM을 추가하기 전에 명시적 accessor로 마이그레이션하여 property 순서가 잘못된 owner를 선택하지 않게 하세요.
