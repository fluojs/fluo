# Migrating from NestJS Queue Workers

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./nestjs-migration.ko.md)

Consumers moving from NestJS queue integrations must replace metadata-driven processor discovery with fluo's explicit module and worker contract. This is a source migration, not a compatibility mode:

1. Register the backing Redis client with `RedisModule.forRoot(...)`, then import `QueueModule.forRoot(...)` from the module graph that owns the queue. Do not copy NestJS async-module shapes or expect Queue to read environment configuration implicitly.
2. Replace `@Processor(...)`, `@Process(...)`, or other NestJS/Bull provider metadata with the TC39 standard class decorator `@QueueWorker(JobClass, options?)`. Each worker must expose a callable `handle(job)` method.
3. Add the decorated worker class to `@Module({ providers: [...] })` as a singleton. Queue scans compiled provider/controller registrations; it does not scan `@Injectable()` metadata, emitted constructor types, or arbitrary imported classes. Declare constructor dependencies explicitly with `@Inject(...)`.

**One worker owns each job class and effective `jobName`.** Queue rejects duplicate singleton registrations during bootstrap before creating BullMQ resources, regardless of provider discovery order. Give each migrated NestJS `@Process(...)` handler its own job class and `jobName`, or consolidate multiple handlers behind one worker's `handle(job)`.

4. Keep the worker reachable from the queue registration. The default global `QueueModule.forRoot()` can discover singleton workers across the compiled application graph. With `global: false`, discovery is limited to modules that can reach that specific registration through their authored imports/exports, and the matching Redis provider must be reachable from the same module tree.
5. Convert producers as well as processors. Replace `@InjectQueue('name')` plus `queue.add('job', payload)` with `@Inject(getQueueToken(scope?))`, a `Queue` facade dependency, and `queue.enqueue(new JobClass(...))`. Queue has no name-and-payload producer signature, and a plain payload object has `Object` as its constructor, so it cannot identify a registered JobClass worker.
6. Remove worker-owned start/stop hooks that duplicate Queue lifecycle ownership. Queue creates resources during application bootstrap, starts BullMQ processors only after the application bootstrap-ready handoff, rejects new enqueue calls after shutdown starts, and gives graceful close plus any required force-close their own `workerShutdownTimeoutMs` budgets.

### Producer migration: Bull/BullMQ to Queue

In NestJS Bull or BullMQ, the producer selects both the queue and the named job:

```typescript
// Before: NestJS Bull/BullMQ
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';

export class OrdersProducer {
  constructor(@InjectQueue('orders') private readonly queue: Queue) {}

  async placeOrder(orderId: string) {
    await this.queue.add('process-order', { orderId });
  }
}
```

In fluo, declare and register `ProcessOrderJob` with `@QueueWorker(ProcessOrderJob, { jobName: 'process-order' })`, then enqueue an instance of that exact exported class. The worker registration selects the BullMQ queue and named job; the producer does not supply either string:

```typescript
// After: fluo
import { Inject } from '@fluojs/core';
import { getQueueToken, type Queue } from '@fluojs/queue';

@Inject(getQueueToken())
export class OrdersProducer {
  constructor(private readonly queue: Queue) {}

  async placeOrder(orderId: string) {
    await this.queue.enqueue(new ProcessOrderJob(orderId));
  }
}
```

`ProcessOrderJob` must be the same constructor reference passed to `@QueueWorker`, not a copied declaration or a plain `{ orderId }` object. The latter type-checks because `enqueue<TJob extends object>` accepts objects, but it is rejected at runtime as `No @QueueWorker() registered for job type Object.`.

Before cutover, account for the persistence identity mismatch. NestJS Bull/BullMQ can persist multiple named job values under one `queueName`. fluo instead uses the worker's `jobName` as both the BullMQ queue name and the named job when it creates one queue/worker pair for each job type. Setting `jobName` alone therefore cannot preserve a legacy topology in which multiple named jobs share one `queueName`, and `@fluojs/queue` does not interpret NestJS decorator metadata or transform an existing serialized payload.

Choose an application-owned persisted-job cutover: drain the legacy queue with the old workers before switching producers; transform and re-enqueue compatible payloads into fluo's per-job queues; or use separate queue names for fluo while legacy workers drain old work. In every path, verify the payload class shape, retry/backoff settings, and shutdown budget, then deploy producers and singleton `@QueueWorker(JobClass)` providers through the same `QueueModule.forRoot(...)` graph. For `global: false`, preserve worker and Redis reachability, and remember that processing starts only after the bootstrap-ready handoff and each graceful or forced worker close phase is bounded by `workerShutdownTimeoutMs`.
