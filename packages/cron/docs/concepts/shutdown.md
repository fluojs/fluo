# Bounded Shutdown

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./shutdown.ko.md)

`CronModule` drains active task executions during application shutdown with a bounded timeout so one hung task cannot block process termination forever.

Shutdown closes tick admission before scheduled handles are stopped, so callbacks that were already queued cannot start task bodies or acquire distributed leases after draining begins. By default the shutdown drain waits up to `10_000ms`. If that timeout expires, the scheduler logs a warning and continues shutdown without waiting for the hung task to settle. The same `shutdown.timeoutMs` boundary also applies to Redis owned-lock release I/O during shutdown, so a stuck Redis release cannot block process termination indefinitely. A task's post-run `finally` release and any immediate stopped-state retry use only the time remaining on the deadline established when shutdown starts, which expires after `shutdown.timeoutMs`; a task that settles after that deadline does not open a new release window. When distributed locking is enabled, locks held by still-running tasks are not eagerly released on timeout; they remain owned by that task until it settles normally, or until Redis expires the lock after the process exits. fluo calls `unref()` on lock renewal timers so they continue renewing while other work keeps the Node.js event loop active without retaining the process by themselves, and it clears them when the task settles. If release I/O itself times out, fluo preserves local owned-lock visibility/status and does not clear ownership until Redis confirms release or reports that another owner holds the key. This prevents another node from starting the same job while the original task is still running.

```typescript
@Module({
  imports: [
    CronModule.forRoot({
      shutdown: {
        timeoutMs: 5_000,
      },
    }),
  ],
})
class AppModule {}
```

Only singleton providers/controllers are scheduled. Request-scoped and transient scheduled classes are skipped with a warning.

Discovery follows the container's effective class registrations after duplicate-provider policy is applied. Losing declarations cannot add schedules or override the winner's scope or injection. Each eligible singleton multi-provider contribution runs its own instance; non-class and request/transient siblings keep their DI contribution positions without being resolved for scheduling. Distinct Symbol methods retain their actual method identities even when their descriptions match.

Task hooks run in order: `beforeRun` → body → `onSuccess` or `onError` → `afterRun`. A thrown or rejected reason is passed unchanged to `onError`, including `0`, `false`, `''`, `null`, and `undefined`. Distributed renewal continues through asynchronous success/error and after hooks, and stops after execution settles, before token-safe release.
