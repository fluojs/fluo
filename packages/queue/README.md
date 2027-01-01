# @fluojs/queue

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Redis-backed distributed job processing for fluo. It features decorator-based worker discovery, JSON-safe job serialization, and lifecycle-managed execution.

<a id="when-to-use"></a>

## Overview

- When you need to process long-running or resource-intensive tasks in the background.
- When you want to decouple expensive operations (e.g., sending emails, image processing) from the request-response cycle.
- When you need a distributed queue with retry logic, backoff, and dead-letter handling.

## Installation

```bash
npm install @fluojs/queue @fluojs/redis
```

`@fluojs/queue` requires Node.js `^24.11.0 || ^26.0.0` as its package-owned support contract. Upgrade Queue consumers from Node.js versions below 24.11.0, Node.js 25, prereleases and Node.js 27+ to a supported release before adopting this major version.

`@fluojs/queue` includes BullMQ `^5.81.1`. Refresh the application lockfile when upgrading so BullMQ's patched dependency graph is installed. Queue registration, worker discovery, and persisted-job contracts are unchanged.

## Quick Start

### 1. Define a Job and Worker

Create a job class and a worker class decorated with `@QueueWorker`.

```typescript
import { QueueWorker } from '@fluojs/queue';

export class ProcessOrderJob {
  constructor(public readonly orderId: string) {}
}

@QueueWorker(ProcessOrderJob, { attempts: 3, backoff: { type: 'fixed', delayMs: 5000 } })
export class OrderWorker {
  async handle(job: ProcessOrderJob) {
    console.log(`Processing order: ${job.orderId}`);
    // Your logic here
  }
}
```

### 2. Register and Enqueue

Import `QueueModule` and inject the narrow `Queue` facade with `getQueueToken()` to enqueue jobs.

`QueueModule.forRoot(...)` is the supported root entrypoint for application-level queue registration.

Producers call `enqueue(new JobClass(...))` with a job class instance. There is no `add(name, payload)` producer signature: `enqueue(job)` resolves the target worker from `job.constructor` and the queue/named job comes from that worker's registered `jobName`.

```typescript
import { Module, Inject } from '@fluojs/core';
import { getQueueToken, type Queue, QueueModule } from '@fluojs/queue';
import { RedisModule } from '@fluojs/redis';

@Inject(getQueueToken())
export class OrderService {
  constructor(private readonly queue: Queue) {}

  async placeOrder(id: string) {
    await this.queue.enqueue(new ProcessOrderJob(id));
  }
}

@Module({
  imports: [
    RedisModule.forRoot({ host: 'localhost', port: 6379 }),
    QueueModule.forRoot(),
  ],
  providers: [OrderService, OrderWorker],
})
export class AppModule {}
```

## Core APIs

`QueueModule.forRoot` · `getQueueToken` · `Queue` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

By default, each job retains the most recent 1,000 dead-letter entries. Set `defaultDeadLetterMaxEntries: false` to opt out of the cap.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="migrating-from-nestjs-queue-workers"></a><a id="producer-migration-bullbullmq-to-queue"></a>[Migrating from NestJS Queue Workers](./docs/guides/nestjs-migration.md)
- <a id="common-patterns"></a><a id="named-redis-client"></a><a id="scoped-queue-registrations"></a><a id="bootstrap-and-shutdown-lifecycle"></a>[Named Redis Client](./docs/guides/registration.md)
- <a id="distributed-retries"></a><a id="dead-letter-handling"></a>[Distributed Retries](./docs/guides/retries.md)
- <a id="producer-dispatch-contract"></a>[Producer Dispatch Contract](./docs/reference/dispatch.md)
- <a id="public-api-overview"></a><a id="core"></a><a id="types"></a><a id="atomic-producer-batches"></a>[Public API](./docs/reference/api.md)

## Related Packages

- `@fluojs/redis`: Required as the backing store for job persistence.
- `@fluojs/cron`: For scheduled/recurring background tasks.

<a id="example-sources"></a>

## Examples

- `packages/queue/src/module.test.ts`: Worker discovery and enqueueing tests.
- `packages/queue/src/public-surface.test.ts`: Public API contract verification.
- `packages/queue/src/status.test.ts`: Queue lifecycle status snapshot tests.
