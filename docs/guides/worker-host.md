# Cloudflare Worker request bindings

[한국어](./worker-host.ko.md)

Request-bound `env` cannot supply `ConfigModule.forRoot(...)` or singleton bootstrap providers. Narrow individual bindings before passing application-shaped values to a service. In this example the repository gets a database handle for the current request, rather than retaining a binding from a previous request:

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

For WebSockets register the runtime module before listening:

```ts
import { Module } from '@fluojs/core';
import { WebSocketGateway } from '@fluojs/websockets';
import { CloudflareWorkersWebSocketModule } from '@fluojs/websockets/cloudflare-workers';

@WebSocketGateway({ path: '/ws' })
class Gateway {}
@Module({ imports: [CloudflareWorkersWebSocketModule.forRoot()], providers: [Gateway] })
export class RealtimeModule {}
```

The host does not invoke `worker.close()` for an exported fetch handler. `ctx.waitUntil()` can extend the lifetime of cleanup, not manufacture a shutdown callback. Wait for the underlying drain after a timeout; successful host close is restartable.
