# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Root barrel (`@fluojs/microservices`)

- `MicroservicesModule.forRoot(...)`: The only module registration path; configures a transport, top-level `global`, and optional `module: { providers, additionalExports }` customization.
- `MessagePattern`, `EventPattern`, `ServerStreamPattern`, `ClientStreamPattern`, `BidiStreamPattern`: routing and streaming decorators.
- `MicroserviceLifecycleService`: lifecycle and startup ownership class token.
- `MICROSERVICE`: canonical injected `Microservice` facade for application business calls.
- `createMicroservicePlatformStatusSnapshot`, `ServerStreamWriter`: status and TypeScript contract helpers.

### Transport subpaths

Import each transport and its options from its dedicated subpath: `/tcp`, `/redis`, `/redis-streams`, `/nats`, `/kafka`, `/rabbitmq`, `/mqtt`, or `/grpc`. Use `TransportClass.create(options)` in application recipes; the public constructor remains available for existing instance-oriented integrations.

### Programmatic runtime

`MicroserviceLifecycleService` owns lifecycle startup and shutdown. Inject `MICROSERVICE` for `send()`, `emit()`, `serverStream()`, `clientStream()`, and `bidiStream()` business calls; it resolves to a programmatic `Microservice` facade rather than the raw transport instance.

### Type exports

The root barrel exports `Microservice`, `MicroserviceLifecycleState`, `MicroserviceHandlerCounts`, `MicroserviceModuleOptions`, `MicroserviceModuleRegistrationOptions`, `MicroservicePlatformStatusSnapshot`, `MicroserviceStatusAdapterInput`, `MicroserviceTransport`, `MicroserviceTransportCapabilities`, `Pattern`, and `ServerStreamWriter`. Transport option types such as `GrpcMicroserviceTransportOptions`, `KafkaMicroserviceTransportOptions`, `MqttMicroserviceTransportOptions`, `NatsMicroserviceTransportOptions`, `RabbitMqMicroserviceTransportOptions`, `RedisPubSubMicroserviceTransportOptions`, `RedisStreamsMicroserviceTransportOptions`, `RedisStreamClientLike`, and `TcpMicroserviceTransportOptions` are imported from their dedicated transport subpaths.

### Behavioral contracts

Payloads are cloned before dispatch, concurrent `listen()` calls are deduped, request-scoped providers are disposed after success and failure, event fan-out shares one scope per event dispatch, and duplicate message matches fail deterministically.

### Supported transport subpaths

- `@fluojs/microservices/tcp`
- `@fluojs/microservices/redis` (Redis Pub/Sub transport)
- `@fluojs/microservices/redis-streams`
- `@fluojs/microservices/nats`
- `@fluojs/microservices/kafka`
- `@fluojs/microservices/rabbitmq`
- `@fluojs/microservices/grpc`
- `@fluojs/microservices/mqtt`

`RedisStreamsMicroserviceTransport`, `RedisStreamsMicroserviceTransportOptions`, and `RedisStreamClientLike` are imported from the dedicated `@fluojs/microservices/redis-streams` subpath.
