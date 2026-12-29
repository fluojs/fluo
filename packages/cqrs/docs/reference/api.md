# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Modules & Providers
- `CqrsModule.forRoot(options)`: Main entry point. Registers buses and starts provider-only discovery. Bus providers are global by default; pass `global: false` for module-local visibility.
- Register each handler or saga once as a singleton provider in its business module. Module options configure only `global`, delegated `eventBus`, and `shutdown` behavior.
- `CommandBusLifecycleService`: Primary service for executing commands.
- `QueryBusLifecycleService`: Primary service for executing queries.
- `CqrsEventBusService`: Primary service for publishing events. Its `Promise<void>` `publish(...)` delegates to and awaits `EventBusService.publish(...)`; CQRS shutdown coordination uses only the narrow `@fluojs/event-bus/integration` coordinator, not an Event Bus public alias.

### Decorators
- `@CommandHandler(Command)`: Associates a class with a Command.
- `@QueryHandler(Query)`: Associates a class with a Query.
- `@EventHandler(Event)`: Associates a class with an Event.
- `@Saga(Event | Event[])`: Marks a class as a Saga listener.

### Interfaces
- `ICommand`, `IQuery<T>`, `IEvent`: Marker interfaces for messages.
- `ICommandHandler<C, R>`, `IQueryHandler<Q, R>`, `IEventHandler<E>`, `ISaga<E>`: Handler contracts.
- `CqrsDispatchContext`: Opaque optional context value to pass through nested CQRS dispatch from handlers and sagas. It exposes no public fields; provider assembly remains behind `CqrsModule.forRoot(...)` rather than a public `createCqrsProviders(...)` helper.

### Errors
- `CommandHandlerNotFoundException`, `QueryHandlerNotFoundException`: Raised when a bus has no matching handler.
- `DuplicateCommandHandlerError`, `DuplicateQueryHandlerError`: Raised when different singleton providers claim the same command or query type.
- `SagaExecutionError`: Wraps unexpected non-Fluo saga failures.
- `SagaTopologyError`: Raised when saga orchestration detects an active provider-token/event-route cycle or an over-deep in-process saga graph.

### Status
- `CqrsEventBusService.createPlatformStatusSnapshot()`: Populates all discovery and lifecycle summaries from live bus state. Snapshot details never expose handler descriptors, provider tokens, or saga topology; command and query summaries do not change the existing event/saga readiness or health semantics.

#### Status snapshot fields

Every CQRS snapshot has `readiness`, `health`, `ownership`, and `details`. `ownership` always reports `externallyManaged: false` and `ownsResources: false`: CQRS observes its own in-process lifecycle and does not claim a caller-owned external resource.

`details` reports delegated `dependencies` (`['event-bus.default']`), discovery counts (`commandHandlersDiscovered`, `queryHandlersDiscovered`, `eventHandlersDiscovered`, `sagasDiscovered`; zero after shutdown), lifecycle states (`commandLifecycleState`, `queryLifecycleState`, `lifecycleState`, `sagaLifecycleState`), active `inFlightSagaExecutions`, and bounded drain diagnostics (`shutdownDrainTimeoutMs`, `shutdownDrainTimeouts`, `sagaShutdownDrainTimeouts`). Omitted command/query adapter states fall back to `lifecycleState`. See the existing [Status Snapshot Contract](https://github.com/fluojs/fluo/blob/main/docs/architecture/cqrs.md#status-snapshot-contract) for field-by-field detail.

The lifecycle states are `created`, `discovering`, `ready`, `stopping`, `stopped`, and `failed`. Readiness evaluates event and saga state in this order: both `ready` reports `ready`; otherwise any `discovering` reports `degraded`; otherwise any `stopping` reports `not-ready`; otherwise any `stopped` or `failed` reports `not-ready`; every remaining combination, including `created`, reports `not-ready`. Health evaluates in this order: any nonzero drain-timeout counter reports `degraded`; otherwise any `stopped` or `failed` reports `unhealthy`; otherwise any `discovering` or `stopping` reports `degraded`; every remaining combination reports `healthy`. Command and query lifecycle fields remain diagnostic only and do not alter these event/saga readiness or health rules.

### Compatible duplicate copies

Compatible same-realm `@fluojs/cqrs` copies retain opaque dispatch provenance for the exact context object. The context remains frozen and fieldless to application handlers; independent buses, applications, and registries do not share dispatch state.
