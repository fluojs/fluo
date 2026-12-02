# Redis Pub/Sub connection ownership

[한국어](./redis-pubsub.ko.md)

Closing the transport only unsubscribes the subscriber. When your application creates both raw clients, it must also quit both of them. Attempt every cleanup even if one fails:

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

Alternatively, let `RedisModule` register and own two clients. Explicit injection tokens do not register the consumer; declare its class before listing it in `providers`.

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

For cross-process events install the optional peer: `npm install @fluojs/event-bus ioredis`. The adapter's `close()` unsubscribes its channels; the application must still close both clients.

```ts
import { RedisEventBusTransport } from '@fluojs/event-bus/redis';
import Redis from 'ioredis';

const publishClient = new Redis();
const subscribeClient = new Redis();
export const eventTransport = new RedisEventBusTransport({ publishClient, subscribeClient });
```

`publish(...)` completion is a dispatch completion boundary. Matching local listener failures are logged and isolated, while other matching listeners continue. A local listener failure alone does not reject `publish(...)`. Inbound transport listeners follow the same isolation rule, so inbound callback completion does not surface isolated listener failures. Publisher completion does not prove that every listener succeeded. Timeout, cancellation, transport publication, bootstrap, and other publisher failures are outside this listener-failure contract. Those failures retain their own separately documented behavior.
