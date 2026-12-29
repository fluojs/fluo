# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

### 루트 배럴 (`@fluojs/microservices`)

- `MicroservicesModule.forRoot(...)`: 유일한 모듈 등록 경로이며, 트랜스포트, top-level `global`, 선택적인 `module: { providers, additionalExports }` 구성을 설정합니다.
- `MessagePattern`, `EventPattern`, `ServerStreamPattern`, `ClientStreamPattern`, `BidiStreamPattern`: 라우팅/스트리밍 데코레이터입니다.
- `MicroserviceLifecycleService`: lifecycle/startup 소유 class token입니다.
- `MICROSERVICE`: 애플리케이션 업무 호출을 위한 canonical injected `Microservice` facade입니다.
- `createMicroservicePlatformStatusSnapshot`, `ServerStreamWriter`: 상태 스냅샷/TypeScript 계약 헬퍼입니다.

### Transport subpath

각 transport와 option은 전용 subpath `/tcp`, `/redis`, `/redis-streams`, `/nats`, `/kafka`, `/rabbitmq`, `/mqtt`, `/grpc`에서 import하세요. 애플리케이션 recipe에서는 `TransportClass.create(options)`를 사용하며, 기존 instance-oriented integration을 위해 public constructor는 유지됩니다.

### Programmatic runtime

`MicroserviceLifecycleService`는 lifecycle startup/shutdown을 소유합니다. 업무 `send()`, `emit()`, `serverStream()`, `clientStream()`, `bidiStream()` 호출에는 `MICROSERVICE`를 inject하세요. 이 토큰은 raw transport instance가 아니라 programmatic `Microservice` facade로 resolve됩니다.

### Type export

Root barrel은 `Microservice`, `MicroserviceLifecycleState`, `MicroserviceHandlerCounts`, `MicroserviceModuleOptions`, `MicroserviceModuleRegistrationOptions`, `MicroservicePlatformStatusSnapshot`, `MicroserviceStatusAdapterInput`, `MicroserviceTransport`, `MicroserviceTransportCapabilities`, `Pattern`, `ServerStreamWriter`를 export합니다. `GrpcMicroserviceTransportOptions`, `KafkaMicroserviceTransportOptions`, `MqttMicroserviceTransportOptions`, `NatsMicroserviceTransportOptions`, `RabbitMqMicroserviceTransportOptions`, `RedisPubSubMicroserviceTransportOptions`, `RedisStreamsMicroserviceTransportOptions`, `RedisStreamClientLike`, `TcpMicroserviceTransportOptions` 같은 transport option type은 각 transport 전용 서브패스에서 import합니다.

### 동작 계약

Payload는 dispatch 전에 clone되고, 동시 `listen()` 호출은 dedupe되며, request-scoped provider는 성공/실패 후 dispose됩니다. Event fan-out은 event dispatch마다 하나의 scope를 공유하고, duplicate message match는 결정적으로 실패합니다.

### 지원되는 트랜스포트 서브패스

- `@fluojs/microservices/tcp`
- `@fluojs/microservices/redis` (Redis Pub/Sub 트랜스포트)
- `@fluojs/microservices/redis-streams`
- `@fluojs/microservices/nats`
- `@fluojs/microservices/kafka`
- `@fluojs/microservices/rabbitmq`
- `@fluojs/microservices/grpc`
- `@fluojs/microservices/mqtt`

`RedisStreamsMicroserviceTransport`, `RedisStreamsMicroserviceTransportOptions`, `RedisStreamClientLike`는 전용 `@fluojs/microservices/redis-streams` 서브패스에서 import합니다.
