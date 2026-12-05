# Cloudflare Worker 요청 바인딩

[English](./worker-host.md)

요청에 속한 `env`로 `ConfigModule.forRoot(...)` 또는 singleton bootstrap provider를 구성할 수 없습니다. 바인딩을 검증하고 좁힌 뒤 application-shaped 값만 서비스에 전달하세요. 아래 repository는 이전 요청에서 받은 바인딩을 보관하지 않고 현재 요청의 DB 핸들을 인자로 받습니다.

```ts
import { Inject, Module } from '@fluojs/core';
import { Controller, Get, type RequestContext } from '@fluojs/http';

interface WorkerEnv { DB: D1Database }
class Catalog {
  list(db: D1Database) { return db.prepare('SELECT id FROM products').all(); }
}
@Module({ providers: [Catalog], exports: [Catalog] })
export class DatabaseModule {}

@Inject(Catalog)
@Controller('/products')
class ProductsController {
  constructor(private readonly catalog: Catalog) {}
  @Get('/')
  list(_input: undefined, context: RequestContext) {
    const env = context.request.cloudflare?.env as Partial<WorkerEnv> | undefined;
    if (!env?.DB) throw new Error('Missing DB binding');
    return this.catalog.list(env.DB);
  }
}
@Module({ imports: [DatabaseModule], controllers: [ProductsController] })
export class WorkerBindingsModule {}
```

WebSocket 런타임 모듈은 listen 전에 등록합니다.

```ts
import { Module } from '@fluojs/core';
import { WebSocketGateway } from '@fluojs/websockets';
import { CloudflareWorkersWebSocketModule } from '@fluojs/websockets/cloudflare-workers';

@WebSocketGateway({ path: '/ws' })
class Gateway {}
@Module({ imports: [CloudflareWorkersWebSocketModule.forRoot()], providers: [Gateway] })
export class RealtimeModule {}
```

host는 exported `fetch` handler에 대해 `worker.close()`를 호출하지 않으며 `ctx.waitUntil()`은 정리 작업 수명을 연장할 뿐 종료 콜백을 만들지 않습니다. 시간 초과 뒤에는 underlying drain을 기다려야 합니다. 성공한 host close는 terminal이 아니라 재시작 가능합니다.
