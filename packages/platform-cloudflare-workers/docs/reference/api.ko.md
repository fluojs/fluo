# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

- `CloudflareWorkerHttpApplicationAdapter.create(options)`: concrete Worker HTTP adapter를 생성합니다.
- `CloudflareWorkerApplicationHost.create(AppModule, options)`: lazy fixed-module Worker host를 생성합니다.
- `CloudflareWorkerApplicationHost.create({ fromEnv })`: 첫 명시적 Worker environment에서 env-aware lazy Worker host를 생성합니다.
- `CloudflareWorkerApplicationGeneration<Env>`: `app`, concrete `adapter`, extractable `fetch`, `close(...)`를 갖는 host `ready(...)` 결과입니다.
- Option 및 type: `CloudflareWorkerAdapterOptions`, `CloudflareWorkerApplicationHostOptions`, `CloudflareWorkerHostConfiguration`, `CloudflareWorkerHostFactory<Env>`, `CloudflareWorkerExecutionContext`, `CloudflareWorkerRequestContext`, `CloudflareWorkerWebSocketBinding`, `CloudflareWorkerWebSocket`, `CloudflareWorkerWebSocketMessage`, `CloudflareWorkerWebSocketPair`, `CloudflareWorkerWebSocketPairFactory`, `CloudflareWorkerWebSocketUpgradeHost`, `CloudflareWorkerWebSocketUpgradeResult`.
