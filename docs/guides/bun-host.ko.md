# Bun 호스트 연결

[English](./bun-host.md)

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

HTTP controller는 `@RequestDto(...)`, `@FromBody(...)`, `@FromHeader(...)`로 DTO 필드를 바인딩합니다. 명시적 `RequestContext`는 두 번째 인자로 받습니다. Bun WebSocket 바인딩은 listen 전에 등록하세요.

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
