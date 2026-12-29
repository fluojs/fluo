# 이름 있는 클라이언트 · 수동 모듈 구성

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./registration.md)

## 이름 있는 클라이언트

추가 client는 비어 있지 않은 `name`으로 등록하고 `DrizzleDatabase` class token 대신 package-owned token을 주입합니다.

```ts
const ANALYTICS_DRIZZLE = getDrizzleHandleProviderToken('analytics');

DrizzleModule.forRoot({ database: primaryDatabase });
DrizzleModule.forRoot({ database: analyticsDatabase, name: 'analytics' });

@Inject(ANALYTICS_DRIZZLE)
class AnalyticsService {
  constructor(private readonly analytics: DrizzleDatabase<AnalyticsDatabase>) {}

  @Transaction((self: AnalyticsService) => self.analytics)
  async rebuild() {}
}
```

`getDrizzleDatabaseToken`, `getDrizzleDisposeToken`, `getDrizzleOptionsToken`,
`getDrizzleHandleProviderToken`은 trim된 이름마다 서로 다른 안정적인 identity를 반환합니다. 이름 있는 client는
non-global이며 ALS transaction context, shutdown drain, disposal, status를 독립적으로 소유합니다. consumer는 일치하는
이름 있는 token을 export하는 module을 import해야 하며, 이름이 runtime container를 분리하지는 않습니다. `name`을 생략하면
기존 default token과 `DrizzleDatabase` class token은 유지됩니다. module-owned facade는 두 핸들이 지원하는 직접 Drizzle 호출을
`DrizzleDatabase.current()`로 전달하며, request-wide transaction에는 명시적
`DrizzleDatabase.requestTransaction(...)` boundary가 필요합니다.

애플리케이션 container당 이름을 생략한 `DrizzleModule.forRoot(...)` 또는 `forRootAsync(...)`는 하나만 등록하세요.
이름을 생략한 등록이 둘이면 sync/async 조합을 포함해 async options factory나 lifecycle wrapper를
실행하기 전에 bootstrap이 실패합니다. 추가 client마다 서로 다른 `name`을 지정하고 해당 이름의 token을
주입하세요. 명시적인 `name: 'default'`는 이름 없는 등록과 별개의 이름 있는 client입니다. 기존에 이름을
생략한 등록을 여러 개 조합했다면 업그레이드 전에 default 하나만 남기고 나머지에 이름을 붙이세요.
그러면 종료 시 각 등록이 자체 `dispose(database)` hook을 소유합니다.

## 수동 모듈 구성

`DrizzleModule.forRoot(...)` / `forRootAsync(...)`를 사용해 Drizzle을 등록합니다. 커스텀 `defineModule(...)` 안에서 Drizzle 지원을 조합해야 할 때도 동일한 모듈 entrypoint를 import해서 사용하세요.

```ts
import { defineModule } from '@fluojs/runtime';
import { DrizzleModule } from '@fluojs/drizzle';

const database = {
  transaction: async <T>(callback: (tx: typeof database) => Promise<T>) => callback(database),
};

class ManualDrizzleModule {}

defineModule(ManualDrizzleModule, {
  imports: [DrizzleModule.forRoot({ database })],
});
```
