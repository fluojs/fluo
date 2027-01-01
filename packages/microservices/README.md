# @fluojs/microservices

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Transport-driven microservices for fluo. Build scalable, message-driven architectures with deep DI integration and support for multiple transport protocols including TCP, Redis, NATS, Kafka, RabbitMQ, MQTT, and gRPC.

<a id="when-to-use"></a>

## Overview

- When building a **Distributed System** where services communicate via messages or events.
- When you need a **Unified Programming Model** across different transport protocols (TCP, NATS, Kafka, etc.).
- When you require **Request-Response** or **Event-Driven** patterns between isolated services.
- When integrating with specialized protocols like **gRPC** (including streaming support).

## Installation

```bash
pnpm add @fluojs/microservices
```

Optional transport-specific dependencies:

- Package-managed optional peers loaded by `@fluojs/microservices`: `@grpc/grpc-js`, `@grpc/proto-loader`, `ioredis`, `mqtt`
- Caller-owned broker clients passed explicitly to transports: `nats`, `kafkajs`, `amqplib`

The gRPC transport requires `@grpc/grpc-js@^1.14.5` and `@grpc/proto-loader@^0.8.0`. Consumers using `@grpc/grpc-js@1.14.4` or an older release must upgrade the peer and refresh their lockfile before adopting this major `@fluojs/microservices` release. This security floor excludes the vulnerable gRPC releases; the peer remains optional for applications that do not use gRPC. A refreshed install must resolve the proto-loader chain to `protobufjs@7.6.5` or newer so its patched UTF-8 helper is included; the fluo transport API is unchanged.

## Requirements

`@fluojs/microservices` supports Node.js `^24.11.0 || ^26.0.0`. Node versions below 24.11.0, Node 25, prereleases and Node 27+ are excluded.

The package omits `engines.node` because importing the root does not load transport implementations or broker drivers. This does not guarantee that every transport works on other runtimes. `@fluojs/microservices/tcp` requires `node:net` to listen or open a socket. For other transports, check the runtime requirements of the selected driver or caller-provided client.

## Quick Start

This example declares the handler, module, and TCP listener. Also install the directly imported `@fluojs/core` and `@fluojs/runtime` and apply standard decorator configuration from [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md). This TCP example does not require an external broker.

Define a message handler and bootstrap the microservice using the TCP transport.

```typescript
import { Module } from '@fluojs/core';
import { FluoFactory } from '@fluojs/runtime';
import { MicroservicesModule, MessagePattern } from '@fluojs/microservices';
import { TcpMicroserviceTransport } from '@fluojs/microservices/tcp';

class MathHandler {
  @MessagePattern('math.sum')
  sum(data: { a: number; b: number }) {
    return data.a + data.b;
  }
}

@Module({
  imports: [
    MicroservicesModule.forRoot({
      transport: TcpMicroserviceTransport.create({ port: 4000 })
    })
  ],
  providers: [MathHandler]
})
class AppModule { }

const microservice = await FluoFactory.createMicroservice(AppModule);
await microservice.listen();
```

`fluo new` treats NATS, Kafka, and RabbitMQ as explicit caller-owned bootstrap contracts rather than hidden built-ins. The generated starters wire `nats` + `JSONCodec()`, `kafkajs` producer/consumer collaborators, and `amqplib` publisher/consumer collaborators in `src/app.ts`, while still making the external broker dependency visible through `.env` and the generated README. Those packages are not loaded from `@fluojs/microservices` itself and therefore are not declared as package peers here.

## Core APIs

`MicroservicesModule.forRoot` · `MessagePattern` · `EventPattern` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Transport support varies. Redis Pub/Sub is event-only and does not support request–response.

## Compatible service copies

`MicroserviceLifecycleService` supports compatible-copy class injection. Transport instances and options remain local registrations.

Redis Pub/Sub implements the common transport shape so it can be registered uniformly, but its `send()` method intentionally throws. Use [the package chooser](../../docs/reference/package-chooser.md#build-a-microservice-starter) for generated starter availability.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="custom-module-registration"></a>[Custom module registration](./docs/guides/registration.md)
- <a id="core-capabilities"></a><a id="multi-transport-support"></a><a id="transport-capability-matrix"></a><a id="pattern-based-routing"></a><a id="handler-discovery-and-decorator-model"></a><a id="advanced-grpc-streaming"></a><a id="request-scoped-di"></a><a id="completion-and-ownership-boundaries"></a><a id="delivery-safety-defaults"></a>[Transport capabilities and delivery guarantees](./docs/reference/transports.md)
- <a id="public-api-overview"></a><a id="root-barrel-fluojsmicroservices"></a><a id="transport-subpaths"></a><a id="programmatic-runtime"></a><a id="type-exports"></a><a id="behavioral-contracts"></a><a id="supported-transport-subpaths"></a>[Public API](./docs/reference/api.md)

## Related Packages

- `@fluojs/core`: Core DI and module system.
- `@fluojs/core/internal`: First-party package-integration seam used by this package for decorator metadata and clone helpers; it is not an application-facing import surface.
- `@fluojs/runtime`: Microservice bootstrap and factory.
- `@fluojs/di`: Underlying dependency injection engine.

<a id="example-sources"></a>

## Examples

- `packages/microservices/src/module.test.ts`: Integration tests for all transports.
- `packages/microservices/src/public-api.test.ts`: Root-barrel export coverage, including top-level visibility and module registration overrides.
- `packages/microservices/src/public-surface.test.ts`: Root-barrel snapshot coverage for the documented public surface.
- `packages/microservices/src/public-subpaths.test.ts`: Export-map coverage for documented transport subpaths.
- Runnable starter examples are generated with `fluo new --shape microservice --transport <transport> --runtime node --platform none` for the supported TCP, Redis Streams, NATS, Kafka, RabbitMQ, MQTT, and gRPC transport variants.
