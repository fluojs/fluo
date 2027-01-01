# @fluojs/event-bus

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

In-process event publishing and subscription for fluo. It features decorator-based handler discovery and support for external transport adapters like Redis Pub/Sub for cross-process communication.

<a id="when-to-use"></a>

## Overview

- When you need to decouple components by communicating via events instead of direct service calls.
- When multiple parts of the system need to react to a single action (e.g., sending an email and updating a dashboard when a user registers).
- When you need a simple in-memory event bus with optional support for distributed systems.

## Installation

```bash
npm install @fluojs/event-bus

# Include the optional peer when using @fluojs/event-bus/redis
npm install @fluojs/event-bus ioredis
```

`@fluojs/event-bus` supports Node.js `^24.11.0 || ^26.0.0` but omits `engines.node` for its in-process, runtime-neutral root. Optional Redis transports retain their client and host requirements; installation metadata does not certify those integrations on Workers.

## Quick Start

Combine the two event/handler/module fragments in the same app. If split into files, import `UserSignedUpEvent` and `NotificationService` in the second file. Retain application startup and decorator configuration from [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md).

### 1. Define an Event and Handler

Create an event class and a public instance handler method decorated with `@OnEvent`. Private and static methods are not supported.

```typescript
import { OnEvent } from '@fluojs/event-bus';

export class UserSignedUpEvent {
  constructor(public readonly email: string) {}
}

export class NotificationService {
  @OnEvent(UserSignedUpEvent)
  async notify(event: UserSignedUpEvent) {
    console.log(`Sending welcome email to: ${event.email}`);
  }
}
```

### 2. Register and Publish

Import `EventBusModule` and inject `EventBusService` to publish events.

Use `EventBusModule.forRoot(...)` to wire the in-process event bus. Event-bus providers are global by default (`global: true`), so `EventBusService` is visible to modules that import the root graph. Pass `EventBusModule.forRoot({ global: false })` when you need module-local visibility instead.

```typescript
import { Module, Inject } from '@fluojs/core';
import { EventBusModule, EventBusService } from '@fluojs/event-bus';

@Inject(EventBusService)
export class UserService {
  constructor(private readonly eventBus: EventBusService) {}

  async signUp(email: string) {
    // Logic to save user...
    await this.eventBus.publish(new UserSignedUpEvent(email));
  }
}

@Module({
  imports: [EventBusModule.forRoot()],
  providers: [NotificationService, UserService],
})
export class AppModule {}
```

`EventPublishOptions` bounds both matching local handler work and optional transport publication. `publish(event, options?)` supports `signal`, `timeoutMs`, and `waitForHandlers`. `waitForHandlers` defaults to `true`; awaited local handlers and awaited transport publishes share the same timeout and cancellation bounds. When those bounds settle the caller-facing publish promise before the underlying handler or transport work finishes, shutdown still tracks that underlying awaited work until it settles or the shutdown drain bound expires. When `waitForHandlers` is set to `false`, publishing returns immediately and skips timeout bounds, while the handler and transport work continue in the background and remain part of shutdown drain tracking. During shutdown, the event bus drains in-flight awaited and background publish work plus inbound transport handler work before closing the transport, ignores new publish calls after the lifecycle has started stopping, and ignores inbound transport callbacks that arrive after shutdown begins. The drain reaches quiescence by rechecking the live work set after each settled snapshot under one absolute deadline, so handler or transport work registered by an already-active publish cannot be skipped before transport close. Shutdown drain is bounded by `EventBusModule.forRoot({ shutdown: { drainTimeoutMs } })`, which defaults to 5000ms; if active dispatch work is still stuck after the bound, the bus records a degraded status diagnostic, logs a warning, and continues transport cleanup instead of hanging application close indefinitely.

Handler failure isolation is narrower than publish completion. Matching local listener failures are logged and isolated, while other matching listeners continue. A local listener failure alone does not reject `publish(...)`. Inbound transport listeners follow the same isolation rule, so inbound callback completion does not surface isolated listener failures. Publisher completion does not prove that every listener succeeded. Timeout, cancellation, transport publication, bootstrap, and other publisher failures are outside this listener-failure contract. Those failures retain their own separately documented behavior.

**Migration note:** applications that use `waitForHandlers: false` should now budget for `app.close()` to wait up to `shutdown.drainTimeoutMs` for background handler and transport work before transport cleanup continues. Keep that work bounded or configure a drain budget appropriate for the application.

## Core APIs

`EventBusModule.forRoot` · `EventBusService` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

The in-process bus is global by default. Redis fan-out requires separate configuration.

## Runtime-Specific and Integration Subpaths

| Concern | Subpath | Exports |
| --- | --- | --- |
| Redis Pub/Sub transport | `@fluojs/event-bus/redis` | `RedisEventBusTransport`, `RedisEventBusTransportOptions` |
| First-party integration | `@fluojs/event-bus/integration` | `EVENT_BUS_SHUTDOWN_COORDINATOR`, `EventBusShutdownCoordinator` |

`RedisEventBusTransport` stays on the explicit `@fluojs/event-bus/redis` subpath so the root `@fluojs/event-bus` entrypoint remains focused on module registration, local publishing, decorators, and type-only contracts. Applications using this subpath must install the optional `ioredis` peer and supply dedicated, separate `publishClient` and `subscribeClient` instances. This Redis adapter JSON-decodes inbound Redis messages and drops malformed JSON before handler dispatch; that parsing rule does not apply to arbitrary `EventBusTransport` implementations. During shutdown, the adapter unsubscribes the channels it registered and detaches its message listener, but `close()` does not disconnect the caller-owned clients. If unsubscribe fails, `close()` still detaches the listener while retaining the registered channels so a later `close()` retries the same cleanup. The application or client-owning module must close those clients separately after event-bus teardown.

## Compatible service copies

Public event bus service classes support compatible-copy class injection; event handler discovery and transport state remain local.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="publishing-with-results"></a>[Publishing with Results](./docs/guides/publish-results.md)
- <a id="common-patterns"></a><a id="distributed-fan-out-redis"></a>[Distributed Fan-out (Redis)](./docs/guides/redis.md)
- <a id="versioned-event-keys"></a>[Versioned Event Keys](./docs/guides/event-keys.md)
- <a id="public-api-overview"></a><a id="core"></a><a id="interfaces"></a>[Public API](./docs/reference/api.md)

## Related Packages

- `@fluojs/cqrs`: Built on top of the event bus for more formal architectural patterns.
- `@fluojs/redis`: Provides the clients required for `RedisEventBusTransport`.

<a id="example-sources"></a>

## Examples

- [Executable result-aware publication example](./examples/publish-results.ts): Comparing best-effort consumers with consumers that check results.
- [Results and sanitized failure observation tests](./src/publish-result.test.ts), [timeout/cancellation tests](./src/publish-result-bounds.test.ts), [lifecycle/background completion tests](./src/publish-result-lifecycle.test.ts).
- [Public result types](./src/publish-result.ts), [publication implementation](./src/service.ts), [facade wiring](./src/module.ts).
- `packages/event-bus/src/module.test.ts`: Handler discovery and publish/subscribe tests.
- `packages/event-bus/src/public-surface.test.ts`: Public API contract verification.
- `packages/event-bus/src/status.test.ts`: Status snapshot semantics.
- `packages/event-bus/src/shutdown-late-work.test.ts`: Late handler and transport registration shutdown races.
- `packages/event-bus/src/transports/redis-transport.test.ts`: Redis transport behavior.

Run the owner verification commands for this source evidence from the repository root. These examples target the workspace checkout, not verification of the latest registry release.

```bash
pnpm --dir packages/event-bus test
pnpm --filter '@fluojs/event-bus...' build
```

After building, transform the example with the repository's Babel decorator configuration and run it on a supported Node.js version. Writing inside the Git-ignored `dist/` also allows self-package imports to resolve. The example starts neither an HTTP server nor Redis and prints `authenticated: true`, `projectionReady: false`, succeeded/failed outcomes, and background completion.

```bash
pnpm exec babel packages/event-bus/examples/publish-results.ts --out-file packages/event-bus/dist/publish-results.example.mjs --config-file ./tooling/babel/babel.config.cjs
node packages/event-bus/dist/publish-results.example.mjs
```
