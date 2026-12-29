# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Core
- `EventBusModule.forRoot({ global?, publish?, shutdown?, transport? })`: Main entry point for event bus registration. `global` defaults to `true`; set `global: false` to keep event-bus providers visible only through the module that imports the event-bus module.
- `EventBusService`: Primary application service for publishing in-process events with `EventPublishResult` and creating platform status snapshots.
- `@OnEvent(EventClass)`: Decorator to mark a public instance method as an event handler.
- `createEventBusPlatformStatusSnapshot(...)`: Status snapshot helper used by diagnostics and health surfaces.

### Interfaces
- `EventBusTransport`: Contract for implementing external transport adapters.
- `EventPublishOptions`, `EventBusModuleOptions`, `EventType`: Type-only contracts for publishing options, defaults, transports, and stable event keys.
- `EventDeliveryTarget`, `EventDeliveryStatus`, `EventDeliveryOutcome`, `EventPublishSettlement`, `EventPublishResult`: Type-only root exports describing publication outcomes, refusal, and background receipts.
- `EventBusLifecycleState`, `EventBusStatusAdapterInput`, `EventBusPlatformStatusSnapshot`: Status snapshot contracts.

Transport bootstrap subscribes once per unique event channel. `eventKey` controls the transport channel name when present. If a later transport subscription fails during bootstrap, the event bus closes the transport to roll back any channels that were already opened before rethrowing the subscription error. Inbound transport messages that arrive after shutdown starts are ignored before local handler dispatch.
