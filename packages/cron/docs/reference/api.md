# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Modules
- `CronModule.forRoot(options)`: Configures the scheduler and enables distributed locking if requested.

### Decorators
- `@Cron(expression, options?)`: Schedules a method using a cron expression.
- `@Interval(ms, options?)`: Schedules a method to run at a fixed interval.
- `@Timeout(ms, options?)`: Schedules a method to run once after a delay.

### Constants & Tokens
- `CronExpression`: Enum-like object with common cron patterns, including sub-minute presets such as `EVERY_SECOND`, `EVERY_5_SECONDS`, and `EVERY_30_SECONDS`.
- `SCHEDULING_REGISTRY`: Injection token for the `SchedulingRegistry` service.
- `createCronPlatformStatusSnapshot(...)`: Creates a status snapshot for health/readiness integrations.
- Public scheduling types: `SchedulingTaskKind`, `SchedulingTaskCallback`, `SchedulingTaskOptions`, `CronTaskOptions`, `IntervalTaskOptions`, `TimeoutTaskOptions`, `DynamicCronTaskOptions`, `DynamicIntervalTaskOptions`, `DynamicTimeoutTaskOptions`, `CronTaskMetadata`, `IntervalTaskMetadata`, `TimeoutTaskMetadata`, `SchedulingTaskMetadata`, `CronTaskDescriptor`, `SchedulingTaskDescriptor`, and `SchedulingRegistry`.
- Public module and scheduler types: `CronModuleOptions`, `CronDistributedOptions`, `CronShutdownOptions`, `CronScheduleOptions`, `CronScheduler`, and `CronScheduledJob`.
- Public status types: `CronLifecycleState`, `CronStatusAdapterInput`, and `CronPlatformStatusSnapshot`.
- Metadata integration APIs: `getSchedulingTaskMetadata`, `getSchedulingTaskMetadataEntries`, and `schedulingMetadataSymbol`.
