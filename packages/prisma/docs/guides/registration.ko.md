# 비동기 설정과 격리

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./registration.md)

주입된 설정이나 다른 비동기 소스에서 Prisma 클라이언트를 만들어야 할 때는 `PrismaModule.forRootAsync(...)`를 사용하세요. 비동기 factory는 애플리케이션 컨테이너마다 한 번 resolve되며, 테스트나 여러 앱을 띄우는 프로세스에서 같은 모듈 정의를 재사용하더라도 별도 bootstrap 사이에서 공유되지 않습니다.

```typescript
import { PrismaClient } from '@prisma/client';
import { PrismaModule } from '@fluojs/prisma';

PrismaModule.forRootAsync({
  inject: [DatabaseConfig],
  useFactory: (config: DatabaseConfig) => ({
    client: new PrismaClient({ datasources: { db: { url: config.url } } }),
    strictTransactions: true,
  }),
});
```

하나의 컴파일된 애플리케이션 안에서는 하위 provider가 동일하게 resolve된 `PrismaService`, ALS 트랜잭션 컨텍스트, 라이프사이클 관리 대상 클라이언트를 공유합니다. 서로 다른 애플리케이션 컨테이너는 독립된 factory 결과를 받으므로 `$connect` / `$disconnect` 소유권과 요청 트랜잭션 상태가 격리됩니다.

native 트랜잭션 경계에는 호스트가 제공하는 `AsyncLocalStorage`가 필요합니다. `PrismaService`는 `globalThis.AsyncLocalStorage`를 먼저 확인하고, 없으면 Node.js의 `process.getBuiltinModule('node:async_hooks')`를 사용합니다. 두 경로 모두 사용할 수 없거나 내장 모듈 조회에 실패하면 `createPlatformStatusSnapshot().details.transactionContext`에 `unavailable`로 보고됩니다. interactive transaction을 지원하는 클라이언트에서는 동기 stack fallback으로 async boundary 사이의 `current()`를 잃는 대신, Prisma 트랜잭션을 열기 전에 `transaction()`과 `requestTransaction()`이 예외를 던집니다. native runner가 없으면 `shouldRollback`과 `requireAfterCommit`을 요구하지 않는 비엄격 직접 실행 경로는 계속 사용할 수 있으며, 초기화 후 컨텍스트가 `unavailable`이어도 readiness는 `ready`입니다.

## 수동 모듈 조합

`PrismaModule.forRoot(...)` / `forRootAsync(...)`를 사용해 Prisma를 등록합니다. 커스텀 `defineModule(...)` 등록 안에서 Prisma 지원을 조합해야 할 때도 동일한 모듈 entrypoint를 import해서 사용하세요.

```typescript
import { defineModule } from '@fluojs/runtime';
import { PrismaModule } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

class ManualPrismaModule {}

defineModule(ManualPrismaModule, {
  imports: [PrismaModule.forRoot({ client: prisma })],
});
```
