# CQRS Contract

- Local and inbound transport listener failures are logged and isolated, while other matching listeners continue. A local listener failure alone does not reject `publish(...)`, and inbound callback completion does not surface isolated listener failures. Publisher completion does not prove that every listener succeeded. Timeout, cancellation, transport publication, bootstrap, and other publisher failures are outside this listener-failure contract. Those failures retain their own separately documented behavior.

<p><strong><kbd>English</kbd></strong> <a href="./cqrs.ko.md"><kbd>한국어</kbd></a></p>

This document defines the current CQRS contract implemented by `@fluojs/cqrs` and `@fluojs/event-bus`.

## Message Separation Rules

| Message type | Dispatch surface | Resolution model | Current contract |
| --- | --- | --- | --- |
| Command | `CommandBusLifecycleService.execute(...)` | One command type to one singleton handler | A command resolves by constructor identity. Missing handlers fail with `CommandHandlerNotFoundException`. Duplicate singleton handlers for the same command fail discovery with `DuplicateCommandHandlerError`. |
| Query | `QueryBusLifecycleService.execute(...)` | One query type to one singleton handler | A query resolves by constructor identity. Missing handlers fail with `QueryHandlerNotFoundException`. Duplicate singleton handlers for the same query fail discovery with `DuplicateQueryHandlerError`. |
| Event | `CqrsEventBusService.publish(...)` | One event type to zero or more singleton handlers | Event handlers are matched with `instanceof` against the published event type. Fan-out identity is the singleton provider token, so distinct tokens using the same decorated class are each invoked in discovery order. Local handlers run first, then saga dispatch, then delegated publication through `@fluojs/event-bus`. |
| Saga trigger | `@Saga(Event)` or `@Saga([EventA, EventB])` | One singleton provider token to one or more event types | Saga metadata is attached to singleton providers and discovered at bootstrap. One saga may listen to multiple event constructors, and distinct tokens using the same decorated class remain distinct routes. |

## Handler Registration Rules

| Rule | Current contract | Source anchor |
| --- | --- | --- |
| Module entrypoint | Applications register CQRS through `CqrsModule.forRoot(...)`. The module is global by default and exports lifecycle services; pass `global: false` to keep bus provider visibility module-local. Low-level provider assembly remains internal to the module implementation. | `packages/cqrs/src/module.ts` |
| Decorator metadata | `@CommandHandler(...)`, `@QueryHandler(...)`, `@EventHandler(...)`, and `@Saga(...)` store standard-decorator metadata on the target class. | `packages/cqrs/src/decorators.ts`, `packages/cqrs/src/metadata.ts` |
| Handler registration | Register each decorated handler or saga once in its business module `providers`; discovery reads the same handler metadata from that registration. | `packages/cqrs/src/module.ts` |
| Discovery candidate boundary | CQRS discovery scans provider registrations only. Module controllers are HTTP/request-boundary classes and are ignored even if they carry CQRS handler decorators. | `packages/cqrs/src/discovery.ts` |
| Singleton-only discovery | Command handlers, query handlers, event handlers, and sagas are registered only when the provider scope is `singleton`. Non-singleton candidates are skipped with a logger warning. | `packages/cqrs/src/buses/command-bus.ts`, `packages/cqrs/src/buses/query-bus.ts`, `packages/cqrs/src/buses/event-bus.ts`, `packages/cqrs/src/buses/saga-bus.ts` |
| Handler shape | Command and query handlers MUST implement `execute(...)`. Event handlers and sagas MUST implement `handle(...)`. Violations fail at dispatch with `InvariantError`. | `packages/cqrs/src/buses/command-bus.ts`, `packages/cqrs/src/buses/query-bus.ts`, `packages/cqrs/src/buses/event-bus.ts`, `packages/cqrs/src/buses/saga-bus.ts` |
| Duplicate registrations | Duplicate singleton command and query handlers are discovery errors because those buses are point-to-point. Event-handler and saga registrations deduplicate only the same provider token and event route; distinct tokens are retained even when they use the same decorated class. | `packages/cqrs/src/buses/command-bus.ts`, `packages/cqrs/src/buses/query-bus.ts`, `packages/cqrs/src/buses/event-handler-discovery.ts`, `packages/cqrs/src/buses/saga-discovery.ts`, `packages/cqrs/src/errors.ts` |
| Saga event list | `@Saga()` requires at least one event constructor and rejects non-class event values. Duplicate event constructors in one decorator call are deduplicated. | `packages/cqrs/src/decorators.ts` |

## Bus and Lifecycle Boundaries

| Surface | Current behavior | Source anchor |
| --- | --- | --- |
| Command bus | Discovers handlers once, preloads handler instances, then dispatches one command to one handler. As soon as application shutdown starts, new `execute(...)` calls are rejected even if the command bus's own shutdown hook has not run yet; the preloaded handler cache is cleared when that hook runs. | `packages/cqrs/src/buses/command-bus.ts` |
| Query bus | Discovers handlers once, preloads handler instances, then dispatches one query to one handler. As soon as application shutdown starts, new `execute(...)` calls are rejected even if the query bus's own shutdown hook has not run yet; the preloaded handler cache is cleared when that hook runs. | `packages/cqrs/src/buses/query-bus.ts` |
| CQRS event bus | `CqrsEventBusService.publish(...): Promise<void>` publishes to matching local event handlers, then to the saga lifecycle service, then delegates to and awaits `EventBusService.publish(...)` from `@fluojs/event-bus`. Its own `Promise<void>` API remains the CQRS surface; no Event Bus public alias is exposed. `publishAll(...)` awaits each event's full CQRS pipeline before publishing the next event, preserving input order. | `packages/cqrs/src/buses/event-bus.ts` |
| Status snapshot | `CqrsEventBusService.createPlatformStatusSnapshot()` reports command, query, event-handler, and saga discovery counts plus lifecycle summaries in `details`. It exposes no handler descriptors, provider tokens, or saga topology. Command/query fields are additive and do not change the existing event/saga readiness or health semantics; after shutdown their counts are zero and their lifecycle states are `stopped`. | `packages/cqrs/src/status.ts`, `packages/cqrs/src/buses/command-bus.ts`, `packages/cqrs/src/buses/query-bus.ts`, `packages/cqrs/src/buses/event-bus.ts` |
| Saga runtime | Serializes execution per saga token. Context-preserving nested publication to a different route on the active token becomes a FIFO continuation that runs after the current `handle(...)` returns, so nested publication does not deadlock and a singleton saga instance never has concurrent execution owners. It threads an opaque, frozen fieldless `CqrsDispatchContext` through nested CQRS calls without Node.js async-local APIs and reports runtime snapshot data for diagnostics. Trusted topology and continuation state remains private rather than exposed as writable context fields. | `packages/cqrs/src/dispatch-context.ts`, `packages/cqrs/src/buses/saga-topology.ts`, `packages/cqrs/src/buses/saga-bus.ts` |
| Shutdown behavior | The CQRS event bus waits for active `publish(...)` pipelines and `publishAll(...)` sequences to settle before marking itself stopped. Shutdown coordination uses only the narrow `@fluojs/event-bus/integration` coordinator; no Event Bus public alias is part of the CQRS surface. Nested `publish(...)` and `publishAll(...)` calls that pass through a CQRS-provided `CqrsDispatchContext` remain part of the active drain; brand-new external publishes are still rejected after shutdown starts. Command and query buses reject `execute(...)` calls from the application shutdown start window and clear cached handler instances when their own shutdown hooks run. The saga runtime also waits for in-flight dispatches during shutdown before clearing descriptors and cached handler instances. Shutdown drain is bounded by `CqrsModule.forRoot({ shutdown: { drainTimeoutMs } })`; `shutdown.drainTimeoutMs` defaults to `5000ms`, and an exceeded bound records degraded diagnostics, logs a warning, and lets application close continue instead of hanging indefinitely. | `packages/cqrs/src/buses/command-bus.ts`, `packages/cqrs/src/buses/query-bus.ts`, `packages/cqrs/src/buses/event-bus.ts`, `packages/cqrs/src/buses/saga-bus.ts` |

## Status Snapshot Contract

`CqrsEventBusService.createPlatformStatusSnapshot()` returns `readiness`, `health`, `ownership`, and `details`. `ownership` always reports `externallyManaged: false` and `ownsResources: false`; CQRS observes its in-process lifecycle and does not claim caller-owned external resources.

| `details` field | Contract |
| --- | --- |
| `dependencies` | Always `['event-bus.default']`, identifying the delegated event-bus dependency. |
| `commandHandlersDiscovered`, `queryHandlersDiscovered`, `eventHandlersDiscovered`, `sagasDiscovered` | Current discovered singleton handler or saga counts. Live-bus counts are `0` after shutdown. |
| `commandLifecycleState`, `queryLifecycleState`, `lifecycleState`, `sagaLifecycleState` | Command, query, event-pipeline, and saga-runtime lifecycle states. Absent command/query adapter inputs fall back to `lifecycleState`. |
| `inFlightSagaExecutions` | Saga executions currently owned by the runtime. |
| `shutdownDrainTimeoutMs` | Configured bounded shutdown-drain window. |
| `shutdownDrainTimeouts`, `sagaShutdownDrainTimeouts` | Recorded bounded drain timeouts for the event pipeline and saga runtime. |

The valid lifecycle states are `created`, `discovering`, `ready`, `stopping`, `stopped`, and `failed`. Readiness evaluates event and saga state in this order: both `ready` reports `ready`; otherwise any `discovering` reports `degraded`; otherwise any `stopping` reports `not-ready`; otherwise any `stopped` or `failed` reports `not-ready`; every remaining combination, including `created`, reports `not-ready`. Health evaluates in this order: any nonzero drain-timeout counter reports `degraded`; otherwise any `stopped` or `failed` reports `unhealthy`; otherwise any `discovering` or `stopping` reports `degraded`; every remaining combination reports `healthy`. Command and query lifecycle details are additive diagnostics and do not change the existing event/saga readiness or health semantics.

## Constraints

- Command and query routing is constructor-based and point-to-point. One message type cannot intentionally resolve to multiple singleton handlers.
- Event handling is in-process by default. `CqrsEventBusService` delegates the final publication step to `@fluojs/event-bus`, but the CQRS package itself does not provide a distributed broker contract.
- Shutdown drain covers CQRS-local handler and saga work plus the delegated publication call, including context-preserving nested `publish(...)` and `publishAll(...)` calls from active handlers or sagas. `CqrsModule.forRoot({ shutdown: { drainTimeoutMs } })` controls that bounded shutdown window, `shutdown.drainTimeoutMs` defaults to `5000ms`, and timeout fallback records degraded diagnostics, emits a warning, and lets application close continue. When `CqrsModule.forRoot({ eventBus: { publish: { waitForHandlers: false } } })` is configured, delegated `@OnEvent(...)` subscribers may still be running after delegated publication resolves, so `publish(...)`, `publishAll(...)`, and CQRS shutdown drain completion do not guarantee subscriber completion in that mode.
- Saga orchestration is guarded against unsafe re-entry. Nested publication to a different event route owned by the active provider token is serialized as a continuation; re-entering an already active provider-token/event route fails with `SagaTopologyError`, and exceeding the nested depth limit of `32` also fails.
- `CqrsDispatchContext` is an opaque, frozen fieldless pass-through value only. Applications should pass it unchanged and must not construct, clone, inspect, or mutate it; CQRS trusts only private state associated with context values it created internally.
- Direct saga dispatch cannot opt into shutdown work. Only the unexported CQRS publish-drain capability can continue saga dispatch that already belongs to an active pipeline.
- Sagas that throw non-Fluo errors are wrapped as `SagaExecutionError`.
- The CQRS package relies on TC39 standard decorators and explicit metadata storage.
