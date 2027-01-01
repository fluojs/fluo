# @fluojs/microservices

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo용 트랜스포트 기반 마이크로서비스 패키지입니다. TCP, Redis, NATS, Kafka, RabbitMQ, MQTT, gRPC 같은 여러 프로토콜 위에서 동일한 데코레이터 기반 프로그래밍 모델을 제공합니다.

<a id="사용-시점"></a>

## 개요

- 서비스 간 통신을 메시지나 이벤트 중심으로 분리하고 싶을 때
- TCP, NATS, Kafka 같은 여러 트랜스포트 위에서 같은 핸들러 모델을 유지하고 싶을 때
- 요청-응답과 이벤트 fan-out을 같은 프레임워크 규약으로 다루고 싶을 때
- gRPC 스트리밍을 포함한 복수의 마이크로서비스 프로토콜을 fluo DI와 함께 사용하고 싶을 때

## 설치

```bash
pnpm add @fluojs/microservices
```

선택적 트랜스포트 의존성:

- `@fluojs/microservices`가 직접 로드하는 선택적 peer: `@grpc/grpc-js`, `@grpc/proto-loader`, `ioredis`, `mqtt`
- 애플리케이션이 transport에 명시적으로 넘겨야 하는 caller-owned broker client: `nats`, `kafkajs`, `amqplib`

gRPC transport는 `@grpc/grpc-js@^1.14.5`와 `@grpc/proto-loader@^0.8.0`을 요구합니다. `@grpc/grpc-js@1.14.4` 또는 더 오래된 release를 사용하던 consumer는 이 major `@fluojs/microservices` release를 적용하기 전에 peer를 업그레이드하고 lockfile을 갱신해야 합니다. 이 보안 하한은 취약한 gRPC release를 제외하며, gRPC를 사용하지 않는 애플리케이션에서는 여전히 선택적 peer입니다. 갱신된 install은 proto-loader chain을 `protobufjs@7.6.5` 이상으로 resolve해 수정된 UTF-8 helper를 포함해야 합니다. fluo transport API는 그대로입니다.

## 요구 사항

`@fluojs/microservices`의 Node.js 지원 범위는 Node.js `^24.11.0 || ^26.0.0`입니다. Node 24.11.0 미만, Node 25, 사전 릴리스 및 Node 27 이상은 지원하지 않습니다.

루트를 import해도 트랜스포트 구현이나 브로커 드라이버를 불러오지 않으므로 패키지 전체에 `engines.node`를 선언하지 않습니다. 그렇다고 다른 런타임에서 모든 트랜스포트의 동작을 보장하지는 않습니다. `@fluojs/microservices/tcp`가 서버를 시작하거나 소켓을 열려면 `node:net`이 필요합니다. 다른 트랜스포트는 선택한 드라이버나 애플리케이션이 제공하는 클라이언트의 런타임 요구 사항을 확인하세요.

## 빠른 시작

아래는 handler, module과 TCP listener를 선언하는 예제입니다. 직접 import하는 `@fluojs/core`와 `@fluojs/runtime`도 설치하고 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)의 standard decorator 설정을 적용하세요. 이 TCP 예제에는 외부 broker가 필요하지 않습니다.

```ts
import { MessagePattern, MicroservicesModule } from '@fluojs/microservices';
import { TcpMicroserviceTransport } from '@fluojs/microservices/tcp';
import { Module } from '@fluojs/core';
import { FluoFactory } from '@fluojs/runtime';

class MathHandler {
  @MessagePattern('math.sum')
  sum(data: { a: number; b: number }) {
    return data.a + data.b;
  }
}

@Module({
  imports: [
    MicroservicesModule.forRoot({
      transport: TcpMicroserviceTransport.create({ port: 4000 }),
    }),
  ],
  providers: [MathHandler],
})
class AppModule { }

const microservice = await FluoFactory.createMicroservice(AppModule);
await microservice.listen();
```

`fluo new`는 NATS, Kafka, RabbitMQ를 숨겨진 내장 구현이 아니라 caller-owned bootstrap contract로 취급합니다. 생성된 스타터는 `src/app.ts`에서 `nats` + `JSONCodec()`, `kafkajs` producer/consumer collaborator, `amqplib` publisher/consumer collaborator를 직접 연결하고, 외부 broker 의존성은 `.env`와 생성된 README에 그대로 드러냅니다. 이 패키지 자체가 해당 런타임을 직접 로드하지 않으므로 `@fluojs/microservices`의 peer dependency로도 선언하지 않습니다.

## 핵심 API

`MicroservicesModule.forRoot` · `MessagePattern` · `EventPattern` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

전송 방식별로 지원 범위가 다릅니다. Redis Pub/Sub은 이벤트 전용으로 요청·응답을 지원하지 않습니다.

## 호환되는 서비스 사본

`MicroserviceLifecycleService`는 호환 사본 class injection을 지원합니다. Transport instance와 option은 로컬 registration을 유지합니다.

Redis Pub/Sub은 동일한 등록 경로를 사용하기 위해 공통 transport shape를 구현하지만 `send()`는 의도적으로 예외를 던집니다. 생성 가능한 starter는 [package chooser](../../docs/reference/package-chooser.ko.md#마이크로서비스-스타터-만들기)에서 확인하세요.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="공통-패턴"></a><a id="커스텀-모듈-등록"></a>[사용자 지정 모듈 등록](./docs/guides/registration.ko.md)
- <a id="주요-기능"></a><a id="다중-트랜스포트-지원"></a><a id="트랜스포트-기능-매트릭스"></a><a id="패턴-기반-라우팅"></a><a id="핸들러-탐색과-데코레이터-모델"></a><a id="grpc-스트리밍"></a><a id="요청-단위-di-scope"></a><a id="완료-및-소유권-경계"></a><a id="전달-안전-기본값"></a>[전송 방식별 기능과 전달 보장](./docs/reference/transports.ko.md)
- <a id="공개-api-개요"></a><a id="루트-배럴-fluojsmicroservices"></a><a id="transport-subpath"></a><a id="programmatic-runtime"></a><a id="type-export"></a><a id="동작-계약"></a><a id="지원되는-트랜스포트-서브패스"></a>[공개 API](./docs/reference/api.ko.md)

## 관련 패키지

- `@fluojs/core`: 모듈과 DI 메타데이터의 기반 패키지입니다.
- `@fluojs/core/internal`: 이 패키지가 데코레이터 메타데이터와 clone helper를 위해 사용하는 first-party package-integration seam입니다. 애플리케이션-facing import surface가 아닙니다.
- `@fluojs/runtime`: 마이크로서비스 부트스트랩과 팩토리 API를 제공합니다.
- `@fluojs/di`: 핸들러와 provider를 resolve하는 DI 엔진입니다.

<a id="예제-소스"></a>

## 예제

- `packages/microservices/src/module.test.ts`: 모든 트랜스포트 통합 계약을 검증합니다.
- `packages/microservices/src/public-api.test.ts`: top-level visibility와 모듈 등록 override를 포함한 루트 배럴 export 계약을 검증합니다.
- `packages/microservices/src/public-surface.test.ts`: 문서화된 공개 surface를 검증합니다.
- `packages/microservices/src/public-subpaths.test.ts`: 문서화된 트랜스포트 서브패스 export map 계약을 검증합니다.
- 실행 가능한 스타터 예제는 지원되는 TCP, Redis Streams, NATS, Kafka, RabbitMQ, MQTT, gRPC 트랜스포트 변형에 대해 `fluo new --shape microservice --transport <transport> --runtime node --platform none`로 생성합니다.
