# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Core
- `QueueModule`: Main entry point for queue registration.
- `QueueModule.forRoot(options)`: Registers queue support for an application module.
- `Queue`: Narrow public producer facade injected with `getQueueToken(scope?)`; it supports `enqueue(...)`, `enqueueMany(...)`, and read-only `inspectDeadLetters(...)`.
- `QueueLifecycleService`: Integration and diagnostics service for lifecycle/status snapshots; producers use the narrow `Queue` facade instead.
- `@QueueWorker(JobClass, options?)`: Decorator to mark a class as a job handler.
- `QUEUE`: Compatibility injection token for the queue facade.
- `getQueueToken(scope?)`: Queue facade token helper. Omitting `scope` returns the default `QUEUE` token; a non-empty scope returns that scoped registration's facade token.
- `getQueueLifecycleServiceToken(scope?)`: Lifecycle service token helper for scoped queue registrations.
- `createQueuePlatformStatusSnapshot(...)`: Status snapshot helper for lifecycle/readiness diagnostics.


### Types
- `Queue`: Application facade with `enqueue(job, options?)`, atomic `enqueueMany(entries)`, and read-only `inspectDeadLetters(jobName, options?)` for application code and the `QUEUE` token.
- `QueueEnqueueOptions`: Optional producer controls, including a caller-owned `deduplicationKey` that Queue maps to a BullMQ-safe job id for idempotent enqueue attempts.
- `QueueEnqueueManyEntry`: One ordered batch entry containing a job and its optional `QueueEnqueueOptions`.
- `QueueDeadLetterInspectionOptions`: Bounded dead-letter inspection settings (`limit`).
- `QueueDeadLetterInspectionResult`: Newest-first valid records plus `malformedRecordCount` for the inspected window.
- `QueueDeadLetterRecord`: Typed dead-letter metadata with an `unknown` application payload.
- `QueueJobType`: Constructor type used to identify and rehydrate a job payload class.
- `QueueModuleOptions`: Global queue settings (`global`, `clientName`, `ownershipNamespace`, `ownershipEnforcement`, default attempts, `defaultBackoff`, concurrency, rate limiting, dead-letter retention).
- `QueueOwnershipEnforcement`: Cross-scope ownership collision action (`'warn'` or `'reject'`).
- `QueueWorkerOptions`: Per-job settings (attempts, backoff, concurrency, jobName, rate limiting).
- `QueueBackoffType`: Supported retry backoff strategy names (`fixed`, `exponential`).
- `QueueBackoffOptions`: Retry backoff settings (`type`, `delayMs`).
- `QueueRateLimiterOptions`: Worker-level distributed rate limiter settings (`max`, `duration`).
- `QueueLifecycleState`: Lifecycle states reported by Queue status adapters (`idle`, `starting`, `started`, `stopping`, `stopped`, `failed`).
- `QueueStatusAdapterInput`: Normalized queue metrics and worker-start diagnostics passed to `createQueuePlatformStatusSnapshot(...)`.
- `QueuePlatformStatusSnapshot`: Queue-specific readiness, health, ownership, and detail snapshot returned by the status helper and `QueueLifecycleService.createPlatformStatusSnapshot()`.

`QueueModuleOptions` also includes lifecycle and dead-letter retention controls such as `workerShutdownTimeoutMs` and `defaultDeadLetterMaxEntries`.

`QueueModuleOptions` lifecycle/status controls:

- `global`: whether the queue module registration is global. Defaults to `true`; set `false` when queue providers should stay scoped to the importing module graph.
- `scope`: unique non-empty queue registration scope. Required when multiple non-global queue registrations exist in one app.
- `ownershipNamespace`: stable application-supplied identity for the Redis database and BullMQ prefix. Registrations for one BullMQ backend must use the same non-empty value, independent of `clientName`.
- `ownershipEnforcement`: cross-scope ownership action. It defaults to `'warn'` in 2.x; set `'reject'` to fail a matching `(ownershipNamespace, jobName)` collision before BullMQ resources are created.
- `workerShutdownTimeoutMs`: maximum time allotted to each BullMQ worker close phase: graceful close first, then force-close if graceful close fails or times out. Defaults to `30_000`.
- `defaultDeadLetterMaxEntries`: maximum retained dead-letter records per job, or `false` to disable trimming. Defaults to `1_000`.

`QueueLifecycleService.createPlatformStatusSnapshot()` uses the same public snapshot contract as `createQueuePlatformStatusSnapshot(...)`. It reports readiness as `ready` only after Queue reaches `started` and every discovered BullMQ worker processor has started. While those conditions remain true, pending dead-letter writes keep readiness `ready` but degrade health until the pending count returns to zero. `started` resources with pending processors report degraded readiness, `starting` reports degraded readiness, `stopping` reports not-ready/degraded, `stopped` reports not-ready/unhealthy, and worker-start failures report not-ready/unhealthy with `workerStartFailures` and `lastWorkerStartFailure` details. Snapshot details include the Redis dependency id, lifecycle state, ready/discovered worker counts, pending dead-letter writes, the `5_000ms` dead-letter drain timeout, and `workerShutdownTimeoutMs`.

Only singleton `@QueueWorker()` providers/controllers are registered. Request/transient workers are skipped during discovery.

### Atomic producer batches

`Queue.enqueueMany(entries)` accepts ordered `QueueEnqueueManyEntry` values. Each entry supplies one job instance and optional per-entry `QueueEnqueueOptions`, including `deduplicationKey`.

Every entry must resolve to a registered worker on the same single BullMQ queue. Queue validates the full batch before it calls BullMQ, so a missing worker or a job that resolves to another queue rejects without persisting any entry. A valid batch is persisted with one atomic BullMQ `addBulk(...)` call, and its returned job IDs stay aligned with the input order.

Each entry preserves its own `deduplicationKey` when Queue maps it to the backing BullMQ job ID. Existing `enqueue(job, options?)` behavior is unchanged and remains the compatible single-job producer API.
