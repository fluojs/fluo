# Binding the Bun host

[한국어](./bun-host.ko.md)

```ts
import { BunHttpApplicationAdapter, createBunShutdownSignalRegistration } from '@fluojs/platform-bun';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module.js';

const adapter = BunHttpApplicationAdapter.create({ port: 3000 });
const app = await FluoFactory.create(AppModule, {
  adapter,
  shutdownRegistration: createBunShutdownSignalRegistration(),
});
await app.listen();
```

For an HTTP controller, bind DTO fields with `@RequestDto(...)`, `@FromBody(...)`, and `@FromHeader(...)`. Read the explicit `RequestContext` as the second controller argument. Register the Bun WebSocket binding before listening:

```ts
import { Module } from '@fluojs/core';
import { OnConnect, WebSocketGateway } from '@fluojs/websockets';
import { BunWebSocketModule } from '@fluojs/websockets/bun';

@WebSocketGateway({ path: '/ws' })
class Gateway {
  @OnConnect()
  connected() { console.log('connected'); }
}

@Module({ imports: [BunWebSocketModule.forRoot()], providers: [Gateway] })
export class RealtimeModule {}
```
