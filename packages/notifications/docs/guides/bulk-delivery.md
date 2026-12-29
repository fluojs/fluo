# Queue-backed bulk delivery

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./bulk-delivery.ko.md)

<a id="common-patterns"></a>

Use the optional queue seam when many notifications should be deferred to background workers. The queue adapter is an application-owned integration; `@fluojs/notifications` only calls the abstract adapter contract.

```typescript
NotificationsModule.forRoot({
  channels: [emailChannel],
  queue: {
    adapter: {
      async enqueue(job, context) {
        return queue.enqueue(job);
      },
      async enqueueMany(jobs, context) {
        return Promise.all(jobs.map((job) => queue.enqueue(job)));
      },
    },
    bulkThreshold: 50,
  },
});
```

Behavioral contract notes:

- `bulkThreshold` defaults to `10` when omitted. Explicit values must be finite positive integers; invalid values cause module options resolution to throw `NotificationsConfigurationError` before notification service providers can be constructed.
- Bulk queue delegation starts when the notification count reaches `bulkThreshold`, and `dispatchMany(..., { queue: true })` explicitly forces queue-backed delivery even when the batch is below that threshold.
- `dispatch()` stays direct by default even when a queue adapter is configured. Use `dispatch(..., { queue: true })` to opt one single notification into queue-backed delivery.
- Use `dispatch(..., { queue: false })` to force direct delivery even when a queue adapter exists.
- Queue-backed delivery is opt-in for single dispatch and threshold-driven for `dispatchMany(...)` unless the caller explicitly passes `{ queue: true }`.
- `NotificationsQueueContext` is the optional second argument of `enqueue(...)` and `enqueueMany(...)`. It carries the exact caller-owned `AbortSignal` from dispatch; existing one-argument adapters remain valid.
- Before every queue handoff, the service checks the signal and then passes that same live signal to the adapter. A pre-aborted queued dispatch emits `requested` then `failed` when lifecycle events are enabled, but never calls `enqueue(...)` or `enqueueMany(...)`. A signal that aborts after an adapter accepts a job cannot revoke that accepted queue job.
- Queue adapters own queue-specific cancellation policy and must remove any abort listeners when their enqueue operation settles. If an adapter rejects because the signal aborts, native bulk dispatch rejects and publishes `failed` for every requested job; sequential fallback never hands subsequent jobs to the queue. With `continueOnError: true`, earlier accepted jobs remain in `results` and aborted current/remaining jobs appear in `failures`.
- Queue adapters must resolve every `enqueue()` result and every `enqueueMany()` result entry with a non-empty string identifier. Native `enqueueMany()` must return a dense array whose own data-property entries exactly match the admitted job count; accessor-backed entries, sparse arrays, and length drift are rejected. The service rejects malformed values with `NotificationQueueResultIntegrityError`; it never fabricates a queued delivery id from the notification envelope.
- Queue jobs preserve caller-provided `notification.id` as the authoritative idempotency key. Otherwise, they derive a deterministic fallback `id` from a runtime-neutral serialization that orders object keys by locale-independent code-unit order and uses a wider 64-bit digest. Queue adapters should pass this value to backing queues that support deduplication. The generated fallback key is deterministic for equivalent supported inputs, including cyclic opaque payloads, but it is not a durable cross-release identity contract; set `notification.id` when callers need stable identity across application or package upgrades.
- `dispatchMany(..., { continueOnError: true })` collects failures instead of throwing on the first failed direct delivery or sequential queue fallback enqueue.
- When queue enqueue fails, the service emits deterministic `notification.dispatch.failed` lifecycle events before rethrowing the enqueue error to the caller. Queued bulk dispatch also publishes a terminal `queued` or `failed` event for every notification that already emitted `requested`, including queue-missing, channel-resolution, and provider/adapter failure paths.
- If `enqueueMany(...)` is unavailable, bulk queue delivery falls back to enqueueing each job individually in input order. With `continueOnError: true`, successful enqueues remain visible in `results` while failed enqueues are returned in `failures`; without it, the first enqueue failure is rethrown after the remaining requested fallback jobs receive `failed` lifecycle events.
- The foundation package does not assume or import a concrete queue implementation, create queue clients/workers, or close/drain application-owned queue resources.
