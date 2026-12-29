# @fluojs/cqrs

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

CQRS primitives for fluo applications with bootstrap-time handler discovery, command/query dispatch, and event publishing delegation through `@fluojs/event-bus`.

<a id="when-to-use"></a>

## Overview

- When you want to decouple the "intent" (Commands/Queries) from the "execution" (Handlers).
- When implementing complex business logic that requires clear separation between write models and read models.
- When orchestrating multi-step processes (Sagas) triggered by domain events.
- When you need a centralized bus for commands, queries, and events within a single application.

## Installation

```bash
npm install @fluojs/cqrs
```

### Node.js Support

`@fluojs/cqrs` retains Node.js `>=24.0.0 <27` support but omits `engines.node` for its in-process buses and explicit runtime-neutral dispatch context. This does not broaden Node version support or certify optional event transports on Workers.

## Quick Start

This Command/Handler/provider registration fragment does not include a server entrypoint. Add it to an existing application module graph and retain the decorator and startup configuration from [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md).

Register the `CqrsModule` and define your first command and handler.

Use `CqrsModule.forRoot(...)` to wire CQRS buses and handler discovery.

```typescript
import { Inject, Module } from '@fluojs/core';
import {
  CqrsModule,
  CommandHandler,
  ICommand,
  ICommandHandler,
  CommandBusLifecycleService,
} from '@fluojs/cqrs';

// 1. Define a Command
class CreateUserCommand implements ICommand {
  constructor(public readonly name: string) {}
}

// 2. Implement the Handler
@CommandHandler(CreateUserCommand)
class CreateUserHandler implements ICommandHandler<CreateUserCommand, string> {
  async execute(command: CreateUserCommand): Promise<string> {
    console.log(`Creating user: ${command.name}`);
    return 'user-id-123';
  }
}

// 3. Use the Command Bus
@Inject(CommandBusLifecycleService)
class UserService {
  constructor(private readonly commandBus: CommandBusLifecycleService) {}

  async create(name: string) {
    return this.commandBus.execute(new CreateUserCommand(name));
  }
}

@Module({
  imports: [CqrsModule.forRoot()],
  providers: [CreateUserHandler, UserService],
})
class AppModule {}
```

## Core APIs

`CqrsModule.forRoot` · `CqrsEventBusService.publish` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Discovery inspects registered providers, not HTTP controllers. Register handlers as singleton providers.

## Compatible service copies

Public CQRS bus lifecycle classes support compatible-copy class injection; event handlers and option tokens retain existing ownership and ordering.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="read-projections"></a>[Read Projections](./docs/guides/projections.md)
- <a id="saga-process-managers"></a>[Saga Process Managers](./docs/guides/sagas.md)
- <a id="public-api-overview"></a><a id="modules--providers"></a><a id="decorators"></a><a id="interfaces"></a><a id="errors"></a><a id="status"></a><a id="status-snapshot-fields"></a><a id="compatible-duplicate-copies"></a>[Public API](./docs/reference/api.md)
- <a id="event-publishing-contracts"></a>[Event Publishing Contracts](./docs/concepts/event-publishing.md)

## Related Packages

- `@fluojs/event-bus`: Underlying event distribution used by `CqrsEventBusService`.
- `@fluojs/core`: Required for `@Module` and `@Inject` decorators.

<a id="example-sources"></a>

## Examples

- `packages/cqrs/src/module.test.ts`: Module registration and basic bus usage.
- `packages/cqrs/src/public-api.test.ts`: Root-barrel public API contract coverage.
- `packages/cqrs/src/status.test.ts`: CQRS status snapshot behavior.
- `packages/cqrs/src/event-clone.test.ts`: Deterministic event clone and nested value-object isolation.
