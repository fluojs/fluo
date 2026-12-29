# Named Redis Client

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./registration.ko.md)

<a id="common-patterns"></a>

Leave `clientName` unset to keep using the default `@fluojs/redis` client from your app. If your queues should use a non-default Redis connection, set `clientName` to the name registered with `RedisModule.forRoot({ name, ... })`.

```typescript
QueueModule.forRoot({ clientName: 'jobs' })
```

`@fluojs/queue` resolves that Redis client during application bootstrap, then creates queue-owned duplicate connections for BullMQ. The shared `@fluojs/redis` client remains owned by `RedisModule`; Queue closes only the duplicate BullMQ connections it creates. Those duplicate connections are configured with BullMQ's required `maxRetriesPerRequest: null` worker setting so startup behavior matches BullMQ's runtime constraints.

When `QueueModule.forRoot({ global: false })` is used, each queue registration only discovers workers that are reachable from the same module tree that imported that specific `QueueModule.forRoot(...)` call. Separate scoped queue feature modules stay isolated from one another, and the Redis client provider must be reachable from that same module tree.

### Scoped Queue Registrations

Use an explicit `scope` when an application imports more than one non-global queue registration. Scope names are trimmed, must be non-empty, and must be unique per compiled module graph. Compatible duplicate package copies share default/scoped queue tokens and the registration-context marker, so duplicate default scoped registrations such as two `QueueModule.forRoot({ global: false })` imports, or duplicate explicit scopes such as two `QueueModule.forRoot({ global: false, scope: 'jobs' })` imports, fail deterministically during bootstrap before BullMQ resources start. Ownership remains isolated per application and scope; private per-registration state is not process-global.

A scope isolates DI ownership; it does not namespace the BullMQ queue stored in Redis. `clientName` selects a DI registration and is not a BullMQ backend identity: distinct named clients can point to the same Redis database and BullMQ prefix.

Declare `ownershipNamespace` for every scoped registration that shares a BullMQ backend. This stable application-supplied value identifies the actual Redis database plus BullMQ prefix topology; registrations for the same backend must use the same value, regardless of `clientName`. It is a validation identity only and does not change BullMQ keys or prefixes.

Queue validates each `(ownershipNamespace, jobName)` pair before it creates BullMQ resources. In 2.x, `ownershipEnforcement` defaults to `'warn'`, so an unconfigured or colliding topology logs a diagnostic and preserves startup behavior. Set `ownershipEnforcement: 'reject'` on a registration to reject a collision before resources are created. A registration with an empty namespace is invalid. Use distinct namespaces only for distinct BullMQ backends, or configure distinct `jobName` values for intentional isolation.

```typescript
QueueModule.forRoot({
  clientName: 'orders',
  global: false,
  ownershipNamespace: 'orders-redis-db-0',
  ownershipEnforcement: 'reject',
  scope: 'orders',
})
```

```typescript
import { Inject, Module } from '@fluojs/core';
import { getQueueToken, QueueModule, type Queue } from '@fluojs/queue';

const EMAIL_QUEUE = getQueueToken('email');

@Inject(EMAIL_QUEUE)
export class EmailPublisher {
  constructor(private readonly queue: Queue) {}
}

@Module({
  imports: [QueueModule.forRoot({ global: false, scope: 'email' })],
  providers: [EmailPublisher, EmailWorker],
})
export class EmailQueueModule {}
```

Omit `scope` only when the application has a single default queue registration. Producers inject `getQueueToken()` for that default or `getQueueToken(scope)` for a scoped registration, so each feature module resolves its own narrow `Queue` facade. `QUEUE`, `QueueLifecycleService`, and `getQueueLifecycleServiceToken(scope)` remain integration and compatibility boundaries, not producer recipes.

### Bootstrap and Shutdown Lifecycle

Queue discovers workers and creates queue-owned BullMQ resources during application bootstrap, but BullMQ worker processors are started only after the runtime marks the full application bootstrap/readiness sequence complete. Jobs enqueued by other `onApplicationBootstrap()` hooks can be accepted once the Queue service is initialized, and their processors run after the bootstrap-ready handoff instead of racing ahead of later async bootstrap hooks or application readiness. Queue status reports degraded readiness until those BullMQ processors have actually started; if a processor fails to start, the lifecycle moves to `failed` and status snapshots expose the failure instead of reporting the workers as ready.

Application shutdown marks Queue as `stopping`, rejects new enqueue attempts, closes queue-owned workers/queues/connections, and then attempts to drain pending dead-letter writes. Queue waits at most `5_000ms` for each pending dead-letter write. If that wait times out, Queue logs the timeout, stops counting the write as pending, and continues shutdown without guaranteeing that the record reached Redis. Queue gives the graceful worker close and, when needed, the force-close attempt up to `workerShutdownTimeoutMs` each. If either close phase fails or times out, Queue logs the failure and continues the remaining queue, connection, and dead-letter cleanup, so an unresolved BullMQ force-close cannot block application shutdown indefinitely.
