# Messaging native 검증

[English](./README.md) | 한국어

#4557의 수동 검증 경로입니다. 실제 설치된 peer, 독립 연결과 프로세스,
Docker broker, 빌드된 Fluo 공개 진입점을 사용합니다. 일반 fake suite와 기존
TCP 및 Event Bus Redis guide 검증을 보존하며 CI나 lane의 PASS를 대신하지 않습니다.
Native 회귀 검증에서 gRPC runtime 결함 4개를 발견했습니다. 함께 제공하는
`@fluojs/microservices` patch는 문서화된 종료·취소 동작을 복원하며 patch changeset을 포함합니다.

## 준비와 실행

Node.js `^24.11.0 || ^26.0.0`과 실행 가능한 Docker가 필요합니다. 저장소 의존성 설치와
빌드에는 `pnpm@12.31.0`을 사용합니다. 별도 lockfile과 `package.json`의 `pnpm.overrides`를
사용하는 private fixture 설치에만 `pnpm@10.4.1`을 사용합니다. 루트 버전으로 자동 전환하는
기능은 이 설치 명령에서만 끕니다. 이 fixture는 루트 워크스페이스의 의존성 지원 범위를 넓히지 않습니다.

```sh
npm_config_manage_package_manager_versions=false pnpm --package=pnpm@10.4.1 dlx pnpm --dir tooling/testing/fixtures/messaging-native --ignore-workspace install --frozen-lockfile
node tooling/testing/messaging-native.mjs --build
```

`--build`는 관련 package와 prerequisite을 먼저 빌드합니다. 이미 빌드했다면
생략합니다. Runner는 fixture 자체의 strict TypeScript project를 검사하고,
저장소 Babel decorator 설정으로 `.mts`를 `.generated/*.mjs`로 변환합니다.
외부 의존성이 필요한 이 별도 project는 일반 tooling TypeScript project의
`.ts` include에 추가되지 않으며 runner에서 직접 검사합니다.

```sh
node tooling/testing/messaging-native.mjs --case=streams,rabbitmq,kafka
node tooling/testing/messaging-native.mjs --case=grpc
```

`grpc`는 unary 및 각 streaming 성공·실패 사례를 별도 process로 확장합니다.
한 native 오류가 다른 사례 실행을 막지 않습니다. 개별 이름은 `grpc-unary`,
`grpc-server-end`, `grpc-server-error`, `grpc-client-end`, `grpc-client-error`,
`grpc-bidi-end`, `grpc-bidi-error`, `grpc-client-writer-error`,
`grpc-bidi-writer-error`입니다.

`--prepare-only`는 fixture 검사와 변환만 수행합니다. `--prepared`는 준비된
package 및 fixture 출력을 그대로 실행하므로, 임시 dist mutation의 negative
sensitivity를 측정할 때도 사용할 수 있습니다. 준비하지 않은 출력을 자동으로
대체하지 않습니다. 실행 전 다른 build가 같은 dist를 쓰지 않도록 해야 합니다.

## 실제 관측 경계

| 사례 | 실제 peer/resource와 단언 |
| --- | --- |
| `redis` | pinned Redis의 별도 publish/subscribe 연결. `emit`의 payload 수신, `send` 거부, transport 종료 뒤 양쪽 borrowed 연결의 `PING` 성공. |
| `streams` | 실제 Redis group과 독립 command 연결의 `XPENDING`. handler를 잡아 두면 pending, 성공한 실제 `XACK` 뒤에는 없음, 실패한 entry의 정확한 ID만 남음. 실제 request/reply와 error response도 검사. |
| `streams` 청소 | event group 삭제를 한 번 실패시키고도 response stream이 삭제되고 borrowed 연결이 살아 있는지 검사. 실패 group은 fixture owner가 마지막에 정리하며 package의 retry 보장을 가정하지 않음. |
| `event-bus` | `EventBusService.publish` 결과와 별도 Node process의 `@OnEvent` 처리 결과를 분리. remote handler가 gate에서 멈춰도 local transport outcome은 성공. 별도로 remote 성공 완료·격리된 실패를 IPC로 관측. Subscriber 0명일 때도 publication 성공. |
| `nats` | 실제 Core NATS request/reply, remote error, event payload. 실제 subscription 종료와 열린 caller connection을 관측. 한 unsubscribe 실패 뒤 다른 subscription 종료 및 retained subscription의 재종료 검사. |
| `rabbitmq` | 실제 confirm publisher와 manual-ACK consumer. Fluo callback을 기다린 뒤에만 ACK하고 실패하면 NACK/requeue. broker가 표시한 `redelivered`와 성공 retry를 확인. consumer channel을 닫아 숨은 unacked message를 requeue시킨 뒤 독립 `basic.get`으로 queue가 비었는지 확인. |
| `rabbitmq` 청소 | 첫 queue cancellation만 실패시킨 뒤 broker의 consumer count가 `[1, 0, 0]`, 재종료 뒤 `[0, 0, 0]`인지 검사. borrowed channel은 계속 사용 가능. |
| `kafka` | Redpanda Kafka protocol과 실제 KafkaJS producer/consumer/admin. handler pending 및 실패 시 independent admin의 committed offset은 `-1`, application-owned replay 성공 뒤 `1`. 실패 원본과 replay offset도 기록. |
| `mqtt` | 실제 Mosquitto, 별도 MQTT peer, 실제 QoS 1 packet과 request/reply/error. URL-created client의 실제 `end` event와 supplied client의 종료 뒤 publish 성공을 구분. |
| `grpc-*` | 실제 grpc-js HTTP/2 listener, protobuf, decorator discovery와 `MICROSERVICE` facade. unary/event ACK, server/client/bidi EOF 및 remote 오류, writer 원본 오류와 server-side cancellation을 각각 검사. 실제 server를 감싼 observer는 원래 handler를 그대로 호출. |

RabbitMQ ACK/requeue와 Kafka commit/replay는 fixture의 caller-owned
collaborator 정책입니다. Fluo의 producer `emit()`가 remote handler 완료를
보장한다는 의미가 아닙니다. Redis Streams의 PEL 단언은 실제 broker 상태이며,
성공 callback을 흉내 내는 fake transport가 아닙니다.

## Receipt와 실패 처리

각 실행은 Git에서 무시하는 `.omo/messaging-native/` 아래에 새 디렉터리를
만들고 마지막에 정확한 경로를 출력합니다. `receipt.json`은 head, dirty 상태,
fixture·compiled output·runtime hash, platform/Node, 명령의 시작·종료·exit code,
loopback endpoint, 사례 결과와 container 청소 결과를 담습니다.
각 명령의 stdout/stderr는 별도 파일로 보존하며 전체 환경 변수는 기록하지 않습니다.
각 사례의 JSON에는 peer/resource별 관측과 owner 청소 결과가 있습니다.

컨테이너 이름과 port는 실행마다 격리됩니다. Redis는 저장소
`environment.lock.json`의 image를 사용하고 다른 image도 digest로 고정합니다.
Runner는 readiness log를 구독한 뒤 시작하며 고정 sleep으로 완료를 추정하지 않습니다.
원래 오류가 있어도 획득한 resource의 나머지 청소를 시도합니다. startup,
readiness, test, cleanup 중 하나라도 실패하면 실행은 nonzero입니다. Broker가
없으면 skip하지 않으며 실패를 PASS로 바꾸지 않습니다.

수정한 runtime은 아래 gRPC 오류 경로 4개를 포함한 native 16개 사례를 모두
통과합니다. 원래 단언, deadline, process exit 검사를 유지합니다. 수정은
writable 종료 전 server error status 전달, outbound RPC 취소, native cancellation에
따른 inbound iteration 종료를 통해 shutdown drain을 완료시킵니다.
회귀가 생기면 전체 실행은 계속 실패하며 expected failure인 사례는 없습니다.

원래 `67d1ca731` runtime에서 재현한 진단은 아래와 같습니다. 최초 red receipt와
전체 stderr는 `.omo/messaging-native/`에 보존하며 새 실행은 별도 receipt를 생성해
기존 증거를 덮어쓰지 않습니다.

| 원래 실패한 사례 | 수정 전 관측 |
| --- | --- |
| `grpc-server-error` | producer 오류가 remote reader에 전달되지 않아 완료 bound 만료. |
| `grpc-bidi-error` | remote writer 오류가 reader를 실패로 종료시키지 않아 완료 bound 만료. |
| `grpc-client-writer-error` | native writable stream에서 처리되지 않은 원본 error가 발생해 process가 nonzero로 종료. |
| `grpc-bidi-writer-error` | local reader에 원본 error는 전달되지만 server-side cancellation이 관측되지 않으며 runtime shutdown drain도 완료하지 못함. |

Fatal native 오류도 `uncaughtExceptionMonitor`로 관측값을 기록하되 예외를
처리하거나 process 실패를 막지 않습니다. 실패 경로의 emergency cleanup은
다른 사례에 영향을 주지 않도록 실제 server를 강제 종료하며, 정상 경로의
graceful shutdown 단언을 대체하지 않습니다.

## 보존 및 negative sensitivity

기존 테스트 파일과 단언은 삭제하지 않습니다. 실제 패키지 dist의 단일 동작을
임시로 변경한 뒤 `--prepared --case=...`로 실행하면 누락된 publication,
ACK/error 전파, EOF 또는 청소를 검출해야 합니다. 실행 receipt의 runtime hash로
mutation을 식별하고 원본 hash로 복원한 뒤 같은 사례의 통과를 남깁니다.
실행 증거는 `.omo/`에 보관하며 mutation을 커밋하지 않습니다.

문서와 fixture는 workspace의 실제 빌드 결과를 소비합니다. registry 최신판이나
packed package의 설치 검증은 아닙니다. broker crash/replication 내구성, NATS
JetStream, MQTT QoS 2/retained replay, Apache Kafka 자체의 cluster 운영,
Redis replacement listener의 UUID event-group recovery는 이 runner가 입증하지
않습니다. supplied gRPC server의 native 종료 경계는
`packages/microservices/src/transports/grpc-transport.native-stream-regression.test.ts`가
별도로 검증하며 기존 fake owner 검증도 보존합니다. Redis cursor·disabled reclaim·fallback 및 request-scoped disposal의
결정적 세부 검증은 기존 suite가 계속 담당합니다.
API signature는 변경하지 않으며 microservices patch가 기존 stream 실패 및 shutdown
계약을 복원합니다.
