# Scheduling and overlap

[한국어](./scheduling.ko.md)

## Migrating NestJS cron options

Use a five- or six-field expression. `waitForCompletion` has no direct fluo option: an overlapping tick is skipped rather than queued. Use an application-owned queue when every occurrence must be processed.

<!-- fluo:cron-nestjs-migration: timezone-mapping -->
<!-- fluo:cron-nestjs-migration: wait-for-completion -->
<!-- fluo:cron-nestjs-migration: unsupported-options -->
<!-- fluo:cron-nestjs-migration: absolute-time -->
<!-- fluo:cron-nestjs-migration: named-interval-timeout -->
<!-- fluo:cron-nestjs-migration: async-configuration -->
<!-- fluo:cron-nestjs-migration: global-visibility -->
<!-- fluo:cron-nestjs-migration: category-switches -->

| Rule | Contract |
| --- | --- |
| `timezone-mapping` | `timeZone` maps to `timezone`; `CronTaskOptions.timezone` is a string. |
| `wait-for-completion` | `protect: true` prevents overlapping Croner invocations, and `CronLifecycleService` rejects a tick while its task is running. |
| `unsupported-options` | NestJS scheduler options other than the documented fluo options are unsupported. |
| `absolute-time` | `@Cron` accepts a cron-expression string only; `Date` and `DateTime` overloads are unsupported. |
| `named-interval-timeout` | `@Interval(ms, options)` and `@Timeout(ms, options)` accept milliseconds and optional named task options. |
| `async-configuration` | `CronModule.forRoot(...)` is synchronous; resolve async configuration before calling it. |
| `global-visibility` | `CronModule.forRoot(...)` is local by default; pass `global: true` explicitly when needed. |
| `category-switches` | `cronJobs`, `intervals`, and `timeouts` category switches are unsupported. |

## Distributed locking

The Redis peer is needed for the distributed-lock path, not for local scheduling. A distributed lock has a per-acquisition lease token. A dynamic reschedule keeps the provisional replacement tick-gated until the prior handle stops; do not treat an uncommitted handle as active.

## Migrating queue workers

`@fluojs/queue` declares Node.js `^24.11.0 || ^26.0.0`. `QueueModule.forRoot` does not read NestJS processor metadata. Register a reachable singleton provider decorated with `@QueueWorker(JobClass)`; use `global: false` for a local module scope. Redis must be reachable for bootstrap-ready workers. Bound shutdown with `workerShutdownTimeoutMs`.

Before a BullMQ cutover, compare `queueName`, `jobName`, named job payload and retry metadata. If persisted jobs are not compatible, drain them or re-enqueue transformed jobs on a separate queue. A DI scope is not a distinct Redis backend.
