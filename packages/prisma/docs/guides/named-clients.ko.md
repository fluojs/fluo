# 여러 클라이언트를 위한 이름 있는 등록

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./named-clients.md)

한 애플리케이션에는 이름 없는 기본 등록을 최대 하나만 두세요. 여러 feature에서 같은 클라이언트를 사용한다면 `forRoot(...)`나 `forRootAsync(...)`를 반복 호출하지 말고, 한 번 반환받은 등록 모듈을 공유하세요. 추가 클라이언트에는 앞뒤 공백을 제거한 뒤에도 고유한 최상위 `name`을 부여하고, 같은 이름으로 `getPrismaServiceToken(name)`, `getPrismaClientToken(name)`, `getPrismaOptionsToken(name)`을 호출해 필요한 토큰을 주입하세요. `forRootAsync(...)`의 `name`은 factory 반환값이 아니라 등록 옵션에 둡니다. 이름은 대소문자를 구분하며, 이름이 `'default'`인 등록은 이름 없는 기본 등록과 별개입니다.

하나의 앱에서 도달 가능한 별개 등록의 식별자가 같으면 `FluoFactory.create(...)`와 `FluoFactory.createApplicationContext(...)` 모두 Prisma의 `useFactory`, `$connect()` 또는 `$disconnect()`를 호출하기 전에 실패합니다. 앱 코드가 이미 생성한 정적 클라이언트 객체의 생성까지 취소하지는 않습니다. 독립적으로 부팅한 앱들은 같은 이름이나 같은 async 등록 모듈을 재사용할 수 있습니다. 범용 `duplicateProviderPolicy`의 의미는 바뀌지 않으며, `warn`이나 `ignore`도 Prisma 등록 충돌을 허용하지 않습니다. 업그레이드 전 [Prisma 등록 마이그레이션](../../../../docs/getting-started/migrate-prisma-registration.ko.md#중복-등록-정리)을 참고하세요.

이름 있는 클라이언트를 사용할 때는 `@Transaction()`에 해당 서비스로 접근할 수 있는 accessor를 전달하세요. 기본 `@Transaction()` 해석은 Prisma service/facade 형태의 속성만 선택합니다. 다른 persistence 통합의 transaction-like 객체는 무시되므로 모호한 host에서는 명시적 accessor를 사용해야 합니다.

```typescript
import { Inject } from '@fluojs/core';
import { PrismaModule, PrismaService, getPrismaServiceToken, Transaction, type PrismaServiceFacade } from '@fluojs/prisma';

const usersPrismaModule = PrismaModule.forRoot({ name: 'users', client: usersPrisma });
const analyticsPrismaModule = PrismaModule.forRoot({ name: 'analytics', client: analyticsPrisma });

@Inject(getPrismaServiceToken('users'), getPrismaServiceToken('analytics'))
export class MultiDatabaseService {
  constructor(
    private readonly users: PrismaServiceFacade<typeof usersPrisma>,
    private readonly analytics: PrismaServiceFacade<typeof analyticsPrisma>,
  ) {}

  @Transaction((self) => self.users)
  async updateAndLog(userId: string, data: any) {
    const user = await this.users.user.update({ where: { id: userId }, data });
    // 이 호출은 'analytics'가 별도로 트랜잭션을 열지 않는 한 'users' 트랜잭션 밖에 있습니다.
    await this.analytics.report.create({ data: { event: 'update', userId } });
    return user;
  }
}
```

명시적 accessor가 `null` 또는 `undefined`를 반환하면 데코레이터가 적용된 메서드는 어떤 트랜잭션 러너나 메서드 본문도 시작하기 전에 거부됩니다. 이 데코레이터는 자동 탐색으로 폴백하지 않으며, 비어 있는 accessor 반환값을 다른 등록된 Prisma 서비스로 대체하지 않습니다.
