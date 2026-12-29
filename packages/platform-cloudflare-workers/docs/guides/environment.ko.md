# Env-aware lazy host

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./environment.md)

첫 번째 Worker `env`로 root module 또는 bootstrap option을 선택해야 하면 같은
`CloudflareWorkerApplicationHost.create` 메서드의 `{ fromEnv }` overload를
사용하세요. 이 factory는 configuration을 반환할 때까지 module registration 전에
실행되며, 해당 host의 모든 generation이 반환된 configuration을 재사용합니다.

```typescript
import { CloudflareWorkerApplicationHost } from '@fluojs/platform-cloudflare-workers';
import { createAppModule } from './app.module';

interface WorkerEnv {
  API_PREFIX: string;
  DB: D1Database;
}

const worker = CloudflareWorkerApplicationHost.create<WorkerEnv>({
  fromEnv: (env) => ({
    rootModule: createAppModule({ database: env.DB }),
    options: {
      globalPrefix: env.API_PREFIX,
    },
  }),
});

export default {
  fetch: worker.fetch,
};
```

같은 이유로 `worker.ready(env)`도 명시적 `env`를 요구합니다. Factory가 처음으로
configuration을 반환한 environment가 bootstrap configuration을 결정합니다. 이후
request environment는 `request.cloudflare.env`에 계속 연결되지만 이를 재구성하지는
않습니다. 성공한 `worker.close()`는 현재 application generation만 해제합니다. 이후
`ready(env)` 또는 `fetch(...)`는 factory를 다시 호출하지 않고 보존된
module과 option에서 새 application을 생성합니다. Bootstrap
configuration을 첫 Worker request 전에 이미 사용할 수 있으면
`CloudflareWorkerApplicationHost.create(AppModule, options)`를 사용하세요.

fixed-module host의 request-bound `env` 경로에서는 fetch-time binding으로
`ConfigModule.forRoot(...)` 또는 singleton bootstrap provider를 구성할 수 없습니다.
Request별 binding을 읽고 검증한 뒤 좁혀서 application-shaped 값으로 provider
method에 전달하세요. 첫 environment가 module registration 전에 application을
구성해야 할 때만 `{ fromEnv }` overload를 선택하세요.

Factory 자체가 throw하면 configuration을 cache하지 않으므로 이후 호출에서 다른
environment로 다시 시도할 수 있습니다. Factory가 반환한 configuration은
application 생성이나 `app.listen()`이 실패해도 host에 유지됩니다. 서로 다른 host
instance는 configuration과 generation을 공유하지 않습니다.
