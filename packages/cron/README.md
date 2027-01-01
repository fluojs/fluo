# @fluojs/cron

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>
<!-- fluo:cron-nestjs-migration: timezone-mapping -->
<!-- fluo:cron-nestjs-migration: wait-for-completion -->
<!-- fluo:cron-nestjs-migration: unsupported-options -->
<!-- fluo:cron-nestjs-migration: absolute-time -->
<!-- fluo:cron-nestjs-migration: named-interval-timeout -->
<!-- fluo:cron-nestjs-migration: async-configuration -->
<!-- fluo:cron-nestjs-migration: global-visibility -->
<!-- fluo:cron-nestjs-migration: category-switches -->
| Migration proposition | Governed fluo rule |
| --- | --- |
| `timezone-mapping` | `timeZone` maps to `timezone`; `CronTaskOptions.timezone` is a string. |
| `wait-for-completion` | `protect: true` prevents overlapping Croner invocations, and `CronLifecycleService` rejects a tick while its task is running. |
| `unsupported-options` | NestJS scheduler options other than the documented fluo options are unsupported. |
| `absolute-time` | `@Cron` accepts a cron-expression string only; `Date` and `DateTime` overloads are unsupported. |
| `named-interval-timeout` | `@Interval(ms, options)` and `@Timeout(ms, options)` accept milliseconds and optional named task options. |
| `async-configuration` | `CronModule.forRoot(...)` is synchronous; resolve async configuration before calling it. |
| `global-visibility` | `CronModule.forRoot(...)` is local by default; pass `global: true` explicitly when needed. |
| `category-switches` | `cronJobs`, `intervals`, and `timeouts` category switches are unsupported. |

Decorator-based scheduling for fluo applications with lifecycle-managed startup/shutdown and optional Redis distributed locking.

<a id="when-to-use"></a>

## Overview

- When you need to run periodic background tasks (e.g., database cleanup, report generation).
- When you want to schedule tasks using standard Cron expressions.
- When running in a multi-instance environment and you need to ensure a task runs only on one instance at a time (Distributed Locking).
- When you need simple one-off delayed tasks (Timeout) or fixed-rate intervals.

## Installation

```bash
npm install @fluojs/cron
```

`@fluojs/cron` owns `croner` as a runtime dependency, so consumers do not need to install the scheduler engine directly.

`@fluojs/redis` is needed only when Redis distributed locking is enabled. Non-distributed scheduling paths do not load the Redis integration during package import, module registration, bootstrap, or status snapshot creation.

## Node.js Compatibility

The upcoming `@fluojs/cron` 4 supports Node.js `^24.11.0 || ^26.0.0` but omits `engines.node` because local scheduling uses shared runtime contracts and host timers. Distributed mode retains its Redis client's runtime requirements. A host must keep scheduled work alive: this is not a Cloudflare scheduled-event adapter, and request-scoped Worker lifetime does not guarantee background timers will run.

### Migration to 3

The upgrade from `@fluojs/cron` 2 to 3 dropped Node.js 20 and 22. The published 3.0.0 manifest declared `engines.node` as `>=24.0.0 <27`, including Node.js 25.

### Migration to 4

Cron 4 drops Node.js 24.0–24.10 and 25. Before installation, move development, CI and deployment images to stable 24.x from 24.11.0 or stable 26.x. Upgrade Runtime and Cron together.

Dynamic registry task identity now comes exclusively from the first `name` argument: remove `options.name` from `addCron`, `addInterval`, and `addTimeout` calls. Use `distributed: { enabled: true }` to enable Redis locking and omit `distributed` to keep it disabled; boolean `distributed: true` and `distributed: false` are no longer accepted. Integration code that reads decorator metadata must use `getSchedulingTaskMetadata(...)`, `getSchedulingTaskMetadataEntries(...)`, and `schedulingMetadataSymbol`; cron-only metadata aliases and metadata writers are no longer public. `normalizeCronModuleOptions(...)` and `NormalizedCronModuleOptions` are runtime internals, not application configuration APIs.

### Scheduling contract migration

`SchedulingTaskDescriptor` fields are now `readonly`, matching the frozen snapshots returned by `get` and `getAll`. Code that directly constructs or edits a descriptor must create a mutable copy (`const local = { ...descriptor }; local.ms = 5_000`) for local calculations, or use registry methods such as `updateIntervalMs`, `updateCronExpression`, `enable`, and `disable` to change scheduling state. Editing a copy does not update the registry. `getAll()` still returns a fresh mutable array: sorting, pushing, and splicing that array remain supported.

`@Cron`, `addCron`, and `updateCronExpression` accept expressions only. Previously incidental acceptance of ISO absolute-time strings is removed, and bypassing types with a `Date` is rejected too. Keep absolute scheduling in application-owned code rather than substituting a startup-relative timeout. Supported Croner expression syntax (five/six fields, nicknames, names, ranges, steps, and extensions) remains available. Positive integer millisecond delays remain supported, including values above `2_147_483_647`: fluo splits long waits into cancellable host timer segments without shortening the requested delay.

## Quick Start

This scheduling provider/module registration fragment belongs in an existing application graph. Bootstrap through [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) to start tasks through the lifecycle.

Register the `CronModule` and use decorators to schedule your methods.

Use `CronModule.forRoot(...)` to register scheduling for an application module.
Cron expressions may use either five fields (`minute hour day month weekday`) or six fields (`second minute hour day month weekday`). The built-in `CronExpression` presets use six-field expressions when sub-minute precision is needed. Cron tasks start only after application bootstrap, dynamically registered cron tasks start when added to a started registry, and fluo forwards `timezone` plus no-overlap protection to the scheduler so one task instance does not overlap itself.

Scheduling decorators apply to public instance methods only. Do not migrate NestJS private scheduled methods, static helpers, or method names that are hidden behind legacy decorator metadata assumptions as-is; expose a public provider/controller method and keep any private implementation details behind that method. Explicit decorator `name` values must be non-empty strings, matching the dynamic registry validation contract.

```typescript
import { Module } from '@fluojs/core';
import { CronModule, Cron, CronExpression, Interval, Timeout } from '@fluojs/cron';

class BillingService {
  @Cron(CronExpression.EVERY_MINUTE, { name: 'billing.reconcile' })
  async reconcilePendingInvoices() {
    console.log('Reconciling invoices...');
  }

  @Interval(15_000) // 15 seconds
  async pollStatus() {
    console.log('Polling status...');
  }

  @Timeout(5_000) // 5 seconds after startup
  async initialSync() {
    console.log('Running initial sync...');
  }
}

@Module({
  imports: [CronModule.forRoot()],
  providers: [BillingService],
})
class AppModule {}
```

## Core APIs

`CronModule.forRoot` · `CronExpression` · `SCHEDULING_REGISTRY` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Registration is local unless `global: true` is set.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="migrating-nestjs-cron-options"></a>[Migrating NestJS Cron Options](./docs/guides/nestjs-migration.md)
- <a id="distributed-locking"></a>[Distributed Locking](./docs/guides/locking.md)
- <a id="dynamic-scheduling"></a>[Dynamic Scheduling](./docs/guides/scheduling.md)
- <a id="public-api-overview"></a><a id="modules"></a><a id="decorators"></a><a id="constants--tokens"></a>[Public API](./docs/reference/api.md)
- <a id="bounded-shutdown"></a>[Bounded Shutdown](./docs/concepts/shutdown.md)

## Related Packages

- `@fluojs/redis`: Required for distributed locking functionality.
- `@fluojs/core`: Required for DI and Module management.
- `croner`: The underlying scheduling engine.

<a id="example-sources"></a>

## Examples

- `packages/cron/src/module.test.ts`: Comprehensive tests for decorators and module lifecycle.
- `packages/cron/src/service.ts`: Runtime scheduling, registry, and shutdown behavior.
- `packages/cron/src/status.test.ts`: Status snapshot behavior.
- `packages/cron/src/distributed-lock-manager.ts`: Redis distributed lock behavior.
