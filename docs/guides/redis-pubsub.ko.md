# Redis Pub/Sub 연결 소유권

[English](./redis-pubsub.md)

Transport를 닫아도 subscriber 구독만 해제되므로 앱이 직접 만든 두 클라이언트는 앱이 닫아야 합니다. 한 정리 작업이 실패해도 나머지를 모두 시도하세요.

```typescript
import Redis from 'ioredis';
import { Module } from '@fluojs/core';
import { MicroservicesModule } from '@fluojs/microservices';
import { RedisPubSubMicroserviceTransport } from '@fluojs/microservices/redis';

const publisher = new Redis();
const subscriber = publisher.duplicate();
export const transport = new RedisPubSubMicroserviceTransport({
  publishClient: publisher, subscribeClient: subscriber,
});
@Module({ imports: [MicroservicesModule.forRoot({ transport })] })
export class NotificationModule {}

export async function closeNotificationTransport(): Promise<void> {
  const shutdownErrors: unknown[] = [];

  for (const shutdown of [
    () => transport.close(),
    () => subscriber.quit(),
    () => publisher.quit(),
  ]) {
    try {
      await shutdown();
    } catch (error) {
      shutdownErrors.push(error);
    }
  }

  if (shutdownErrors.length > 0) {
    throw new AggregateError(shutdownErrors, 'Failed to close Redis notification transport.');
  }
}
```

또는 `RedisModule`이 두 클라이언트를 등록하고 소유하게 할 수 있습니다. 주입 토큰을 지정해도 소비자는 자동 등록되지 않습니다. 클래스를 먼저 선언한 뒤 `providers`에 넣으세요.

```typescript
import { Inject, Module } from '@fluojs/core';
import { getRedisClientToken, RedisModule } from '@fluojs/redis';
import { RedisPubSubMicroserviceTransport } from '@fluojs/microservices/redis';
import type Redis from 'ioredis';

@Inject(getRedisClientToken(), getRedisClientToken('subscriber'))
export class NotificationTransportFactory {
  constructor(private readonly publisher: Redis, private readonly subscriber: Redis) {}
  createTransport() {
    return new RedisPubSubMicroserviceTransport({
      publishClient: this.publisher, subscribeClient: this.subscriber,
    });
  }
}
@Module({
  imports: [
    RedisModule.forRoot({ host: 'localhost', port: 6379 }),
    RedisModule.forRoot({ name: 'subscriber', host: 'localhost', port: 6379 }),
  ],
  providers: [NotificationTransportFactory],
})
export class RedisConnectionsModule {}
```

## Event Bus fan-out

프로세스 간 이벤트를 사용하려면 `npm install @fluojs/event-bus ioredis`로 선택적 peer를 설치하세요. 어댑터의 `close()`는 채널 구독만 해제하며 두 클라이언트를 닫을 책임은 앱에 남습니다.

```ts
import { RedisEventBusTransport } from '@fluojs/event-bus/redis';
import Redis from 'ioredis';

const publishClient = new Redis();
const subscribeClient = new Redis();
export const eventTransport = new RedisEventBusTransport({ publishClient, subscribeClient });
```

`publish(...)` completion은 dispatch 완료 경계입니다. 일치하는 local listener 실패는 log되고 격리되며, 다른 matching listener는 계속 실행됩니다. Local listener 실패만으로 `publish(...)`를 reject하지 않습니다. Inbound transport listener에도 같은 격리 규칙이 적용되므로 inbound callback completion은 격리된 listener 실패를 외부로 드러내지 않습니다. Publisher completion은 모든 listener가 성공했음을 증명하지 않습니다. Timeout, cancellation, transport publication, bootstrap 및 그 밖의 publisher 실패는 이 listener-failure 계약의 범위 밖에 있습니다. 해당 실패는 각각 별도로 문서화된 동작을 유지합니다.
