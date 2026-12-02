# Microservice 진입과 transport 소유권

[English](./microservice-ingress.md)

핸들러 클래스는 HTTP `controllers`에만 두지 말고 `providers`에 등록하세요(예: `providers: [OrderHandler]`). `@MessagePattern`과 `@EventPattern`은 TC39 public instance 메서드에 적용합니다. `reflect-metadata`, `experimentalDecorators`, `emitDecoratorMetadata`는 등록을 대신하지 않습니다.

facade는 루트에서, transport는 전용 subpath에서 가져옵니다.

```ts
import { MICROSERVICE, MicroservicesModule } from '@fluojs/microservices';
import { RabbitMqMicroserviceTransport } from '@fluojs/microservices/rabbitmq';
import { KafkaMicroserviceTransport } from '@fluojs/microservices/kafka';
import { NatsMicroserviceTransport } from '@fluojs/microservices/nats';
```

`await microservice.send(...)`는 응답을 기다리지만 `await microservice.emit(...)`는 소비자의 처리 완료가 아닌 생산자 측 인계만 기다립니다. `await microservice.close()`는 프레임워크 자원을 닫지만 caller-owned 클라이언트는 닫지 않습니다. malformed NATS 요청 및 `respond()` 예외는 transport logger로 보고하며 caller-owned NATS client를 닫지 않습니다.

TCP 수신 프레임 기본 상한은 1 MiB입니다. `port: 0`에서는 운영체제가 할당한 포트를 사용합니다. UTF-8 multibyte 문자가 byte 경계에서 잘려도 값을 보존합니다. `close()`가 시작되면 진입은 terminal 상태입니다. 진행 중인 `listen()`이 있어도 `send()`와 `emit()`은 transport handoff 전에 거부됩니다. `serverStream()`, `clientStream()`, `bidiStream()`에도 적용됩니다.

gRPC에서는 reader iteration 시작 전에 종료 이벤트가 올 수 있습니다. iterator의 early return에서도 `AbortSignal`의 abort listener는 한 번만 해제합니다. [스트리밍 결과](./grpc-streaming.ko.md)를 참고하세요.
