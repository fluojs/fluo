# Express 리스너 시작하기

[English](./express-listener.md)

기존 Express app을 adapter에 전달할 수 없습니다. `nativeMiddleware`는 adapter 생성 시점에 설정하고, bootstrap 이후 native `use(...)` 호출은 지원하지 않습니다. 이식할 동작은 fluo `Middleware`로 재작성하세요. 어댑터를 바꾸더라도 명시적 DI/module wiring이 필요합니다. `engines.node` 범위는 `^24.11.0 || ^26.0.0`입니다. 실제 바인딩 URL은 `listen()` 이후 `getListenTarget()`으로 확인하세요.

```ts
import { ExpressHttpApplicationAdapter } from '@fluojs/platform-express';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module.js';

const adapter = ExpressHttpApplicationAdapter.create({ port: 0 });
const app = await FluoFactory.create(AppModule, { adapter });
await app.listen();
console.log(adapter.getListenTarget().url);
```
