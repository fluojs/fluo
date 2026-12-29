# Read Projections

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./projections.ko.md)

<a id="common-patterns"></a>

Read projections keep query-shaped data separate from the write model. Publish a domain event after the write succeeds, update the projection from an `@EventHandler(...)`, and serve that denormalized view from a `@QueryHandler(...)`.

```typescript
import { Inject } from '@fluojs/core';
import {
  EventHandler,
  IEvent,
  IEventHandler,
  IQuery,
  IQueryHandler,
  QueryHandler,
} from '@fluojs/cqrs';

interface OrderSummaryView {
  id: string;
  customerId: string;
  status: 'placed';
}

class OrderPlacedEvent implements IEvent {
  constructor(
    public readonly orderId: string,
    public readonly customerId: string,
  ) {}
}

class GetOrderSummaryQuery implements IQuery<OrderSummaryView | undefined> {
  constructor(public readonly orderId: string) {}
}

@Inject(OrderSummaryProjectionStore)
@EventHandler(OrderPlacedEvent)
class OrderSummaryProjectionHandler implements IEventHandler<OrderPlacedEvent> {
  constructor(private readonly store: OrderSummaryProjectionStore) {}

  async handle(event: OrderPlacedEvent): Promise<void> {
    await this.store.upsert({
      id: event.orderId,
      customerId: event.customerId,
      status: 'placed',
    });
  }
}

@Inject(OrderSummaryProjectionStore)
@QueryHandler(GetOrderSummaryQuery)
class GetOrderSummaryHandler
  implements IQueryHandler<GetOrderSummaryQuery, OrderSummaryView | undefined>
{
  constructor(private readonly store: OrderSummaryProjectionStore) {}

  async execute(query: GetOrderSummaryQuery): Promise<OrderSummaryView | undefined> {
    return this.store.findById(query.orderId);
  }
}
```

Register the projection handler, query handler, and projection store as singleton providers in the same application module that imports `CqrsModule.forRoot(...)`. CQRS handler discovery inspects provider registrations only; HTTP controllers stay on the request boundary and are ignored even when a controller class accidentally carries a CQRS handler decorator. `CqrsModule.forRoot(...)` exports the buses globally by default, and `CqrsModule.forRoot({ global: false })` keeps those bus providers and the delegated `@fluojs/event-bus` providers visible only through modules that import the CQRS module unless `eventBus.global` is explicitly overridden. `CqrsEventBusService.publish(new OrderPlacedEvent(...))` runs matching `@EventHandler(...)` providers before sagas and delegated `@fluojs/event-bus` publication, so the read model observes the write-side fact through the documented CQRS event pipeline. Fan-out identity follows the singleton provider token: registering one decorated handler class under two distinct tokens intentionally invokes both registrations, while repeated discovery of the same token and event route is deduplicated. Keep projection handlers idempotent because event replay, retries, or external transports can deliver the same business fact more than once.
