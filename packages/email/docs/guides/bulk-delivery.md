# Queue-backed bulk delivery

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./bulk-delivery.ko.md)

When `@fluojs/notifications` should offload bulk email delivery to the background, import `QueueModule`, inject the `Queue` facade with `getQueueToken()`, call `createEmailNotificationsQueueAdapter(queue)`, and register `EmailNotificationsQueueWorker` as an application provider. The root `EmailModule` does not register the worker automatically, so applications that never import `@fluojs/email/queue` do not need `@fluojs/queue` at runtime.

Before using this example, make sure `QueueModule.forRoot()` can access an unnamed default Redis client at bootstrap and that the Redis server is reachable. If your app already has an unnamed default `RedisModule.forRoot(...)` registration, reuse it. If that registration is scoped and not visible to Queue, for example with `global: false`, make the same registration accessible through module `imports` and `exports`. Follow the [Queue Quick Start](../../../queue/README.md#quick-start) to add an unnamed default registration only if the app has none.

```typescript
import { Module } from '@fluojs/core';
import {
  EmailModule,
  EMAIL_CHANNEL,
} from '@fluojs/email';
import { createEmailNotificationsQueueAdapter, EmailNotificationsQueueWorker } from '@fluojs/email/queue';
import { NotificationsModule } from '@fluojs/notifications';
import { getQueueToken, QueueModule } from '@fluojs/queue';

@Module({
  imports: [
    QueueModule.forRoot(),
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        kind: 'bulk-email-api',
        create: () => bulkEmailTransport,
        ownsResources: false,
      },
    }),
    NotificationsModule.forRootAsync({
      inject: [EMAIL_CHANNEL, getQueueToken()],
      useFactory: (channel, queue) => ({
        channels: [channel],
        queue: {
          adapter: createEmailNotificationsQueueAdapter(queue),
          bulkThreshold: 25,
        },
      }),
    }),
  ],
  providers: [EmailNotificationsQueueWorker],
})
export class AppModule {}
```

The built-in queue worker contract uses these defaults:

- `attempts: 3`
- `backoff: { type: 'exponential', delayMs: 1000 }`
- `concurrency: 5`
- `rateLimiter: { max: 50, duration: 1000 }`
- `jobName: 'fluo.email.notification'`

These defaults are exported from `@fluojs/email/queue` as `DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS` so callers can document or mirror them when they build custom queue adapters/workers.

Behavioral contract notes:

- Queue support is opt-in. The root `@fluojs/email` entrypoint and `EmailModule` do not import `@fluojs/queue`, register `EmailNotificationsQueueWorker`, or require queue peer installation.
- `EmailNotificationsQueueWorker` is exported from `@fluojs/email/queue` and must be registered by applications that enable queue-backed delivery.
- The built-in adapter preserves each deterministic `NotificationsQueueJob.id` in the queued email payload and passes it to Queue as `deduplicationKey`; Queue maps it to a BullMQ-safe job id so BullMQ can deduplicate repeated notification dispatch attempts.
- Its notification bulk adapter delegates to Queue's atomic `enqueueMany(...)` seam rather than issuing parallel single-job enqueues, retaining each notification ID as its corresponding entry's `deduplicationKey`.
- Single and bulk enqueue store only the actual `Uint8Array` view of binary attachments in a JSON representation; the worker restores a `Uint8Array` with the same length and bytes before transport handoff. Empty binary attachments, string content, filenames, content types, and attachment order are preserved without mutating caller input. Public attachment input remains `string | Uint8Array`, with no caller pre-encoding required. Existing string-attachment jobs and jobs without attachments continue to work.
- Both producers honor the original JSON projections and encode only selected native attachment content, without restoring omitted fields. Projection errors and invalid shapes are not repaired; opaque metadata and template data retain ordinary JSON behavior. Native `Uint8Array` recognition works across realms. The private wire format remains `{ bytes: number[] }`. See the [queue attachment detail guide](https://github.com/fluojs/fluo/blob/main/packages/email/docs/queue-attachments.md) for projection, encoding and legacy stored-job details.
- Before deploying, stop existing producers and check for stored legacy binary jobs and decide how to handle them. Operators must recover and re-enqueue those jobs from the original attachments or otherwise resolve them. This fix does not automatically restore binary payloads previously stored as plain objects or migrate the stored queue.
- The worker rejects unsupported legacy numeric-key content and malformed wire payloads with `EmailMessageValidationError` before any transport call. Internal wire content must contain only a `bytes` array of integer values from 0 to 255; `{ bytes: [] }` remains a valid empty attachment. Native `Uint8Array` content takes precedence over any user-defined `bytes` property. Direct `worker.handle({ notification, queuedAt })` calls remain supported without requiring a JSON method on the public job type. When no wire bytes need decoding, the worker passes the original notification and its native/string attachment objects to the channel unchanged, preserving inherited getters.
- Before transport handoff, the worker requires the queued notification channel to exactly match the configured `EmailChannel.channel`. A mismatch fails with `EmailMessageValidationError`, so non-email work cannot reach the email transport.
- The worker reuses `EmailChannel` delivery semantics, so a queued job fails when the underlying transport reports zero accepted recipients or any `pending`/`rejected` recipients. This lets `@fluojs/queue` retry and dead-letter incomplete deliveries instead of acknowledging them as successful jobs.
