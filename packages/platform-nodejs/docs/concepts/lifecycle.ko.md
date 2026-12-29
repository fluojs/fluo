# 동작 계약 · Conformance 커버리지

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./lifecycle.md)

## 동작 계약

- `NodeHttpApplicationAdapter.create(options)`는 Node 내장 `http` 또는 `https` 서버 primitive 위에서 fluo를 직접 실행하는 adapter-first 진입점입니다.
- 직접 호출한 `adapter.listen(dispatcher)`의 startup이 진행 중이면 겹치는 호출은 첫 dispatcher를 유지하며 같은 startup 결과에 합류합니다. 이미 리스닝 중이면 같은 dispatcher나 다른 dispatcher로 재호출해도 기존 dispatcher, server, event listener를 변경하거나 native listen/retry를 시작하기 전에 거절합니다. Close 진행 중에는 재호출을 거절하며, close가 실패해 server가 계속 리스닝 중이면 기존 dispatcher를 유지하고 close 완료 후에도 재호출을 거절합니다. `adapter.close()`가 성공적으로 완료된 뒤에는 같은 adapter에서 새 dispatcher로 명시적으로 재시작할 수 있습니다. 이는 종료가 시작된 뒤 `app.listen()`을 거절하는 terminal Application lifecycle을 바꾸지 않습니다.
- `http`는 plain HTTP server 생성용 Node `node:http` `ServerOptions`를 받고, `https`는 기존 TLS 생성 option을 유지합니다. 호출자는 두 field 중 하나만 제공해야 합니다.
- `maxBodySize`는 0 이상의 정수 바이트 수만 받으며, raw Node 요청 바이트가 아직 스트리밍되는 동안 강제되고, adapter options에서 `multipart.maxTotalSize`를 명시적으로 제공하지 않으면 멀티파트 전체 크기 한도의 기본값이 됩니다.
- Raw Node adapter는 대소문자가 섞인 JSON 및 multipart `content-type` 값을 normalize하고, request body가 `maxBodySize`를 넘으면 `413`을 반환하며, `x-request-id`와 `x-correlation-id` fallback을 request context와 error response에 전파하고, `getServer()` / `getRealtimeCapability()`를 통해 server-backed realtime capability를 노출합니다.
- 지원되는 Node logger, shutdown, filesystem, raw adapter helper는 package root에 있고 저수준 request/response/compression plumbing은 `@fluojs/platform-nodejs/internal`에 있습니다.

## Conformance 커버리지

`packages/platform-nodejs/src/adapter-create.test.ts`, `packages/platform-nodejs/src/published-declaration-surface.test.ts`, `packages/platform-nodejs/src/index.test.ts`, `packages/platform-nodejs/src/lifecycle.test.ts`, `packages/platform-nodejs/src/lifecycle.integration.test.ts`는 문서화된 Node.js 계약을 위한 package-local regression target입니다. Adapter portability suite는 공유 `HttpAdapterPortabilityHarness.create(...)` 검사를 실행하여 malformed cookie 보존, JSON/text raw-body capture, byte-exact raw-body capture, 단일 byte-range status/header/body semantic, multipart raw-body 제외, multipart 전체 크기 기본값, SSE framing, response stream drain settlement, host 및 HTTPS startup logging, shutdown signal listener cleanup을 검증합니다.

이 패키지는 `HttpApplicationAdapter`를 노출하며 `platform.components`에 등록되는 runtime-managed `PlatformComponent`가 아닙니다. 따라서 generic `PlatformConformanceHarness.create(...)` component lifecycle 검사는 이 패키지의 지원 계약 범위에 포함되지 않고, `HttpAdapterPortabilityHarness.create(...)`가 적용되는 공유 harness입니다.

같은 regression target들은 package-specific public surface, canonical static creation, adapter-first startup, plain HTTP 생성 option과 HTTPS conflict boundary, lifecycle option validation, 실제로 관찰되는 listen retry, active-request bounded drain, 정상 및 실패 signal-driven shutdown, `process.env.PORT` isolation, zero/default `maxBodySize` boundary, idle keep-alive shutdown, 대소문자가 섞인 JSON 및 multipart content-type parsing, `x-correlation-id` request ID fallback, server-backed realtime capability 노출도 함께 다룹니다. Startup behavior를 바꿀 때는 README 예제 포인터를 [예제의 테스트 파일](../../README.ko.md#예제)과 맞춰 유지하세요.
