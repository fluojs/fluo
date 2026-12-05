# Microservice ingress and transport ownership

[한국어](./microservice-ingress.ko.md)

Register handler classes as `providers` (for example `providers: [OrderHandler]`), not just as HTTP `controllers`. Apply `@MessagePattern` and `@EventPattern` to TC39 public instance methods; `reflect-metadata`, `experimentalDecorators` and `emitDecoratorMetadata` are not substitutes for registration.

Import the facade from the root and choose the transport from its own subpath:

```ts
import { MICROSERVICE, MicroservicesModule } from '@fluojs/microservices';
import { RabbitMqMicroserviceTransport } from '@fluojs/microservices/rabbitmq';
import { KafkaMicroserviceTransport } from '@fluojs/microservices/kafka';
import { NatsMicroserviceTransport } from '@fluojs/microservices/nats';
```

`await microservice.send(...)` awaits a response; `await microservice.emit(...)` awaits producer-side handoff, not downstream handling. `await microservice.close()` closes framework-owned resources, not caller-owned clients. A malformed NATS request or a throwing `respond()` is reported through the transport logger, not by closing a caller-owned NATS client.

The default TCP inbound frame cap is 1 MiB. With `port: 0`, outbound requests use the OS-assigned port. Framing preserves UTF-8 multibyte characters across byte boundaries. Once `close()` starts, admission is terminal: even if `listen()` was pending, new `send()` and `emit()` calls are rejected before transport handoff. This also applies to `serverStream()`, `clientStream()`, and `bidiStream()`.

For gRPC, terminal events can arrive before reader iteration starts. An `AbortSignal` abort listener must be detached only once, including when an iterator returns early. See [streaming outcomes](./grpc-streaming.md).
