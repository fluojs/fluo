# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

- `BunHttpApplicationAdapter.create(options)`: Bun 어댑터를 위한 권장 팩토리입니다.
- `createBunFetchHandler(options)`: 커스텀 `Bun.serve()` 설정을 위한 네이티브 `fetch(request)` 핸들러를 생성합니다.
- `createBunFileSystemAssetSource({ root, precompressed? })`: `createStaticAssetsMiddleware(...)`에서 쓰는 Bun 지원 filesystem `StaticAssetSource`입니다. `BunFileSystemAssetSourceOptions` 및 `BunFileSystemAssetPrecompression`이 option을 설명합니다.

어댑터는 realtime 패키지가 사용하는 타입 지정 Bun 통합 seam도 함께 내보냅니다.

- `BunHttpApplicationAdapter`: `Bun.serve()`를 기반으로 동작하는 `HttpApplicationAdapter` 구현체이며 `getRealtimeCapability()`는 fetch-style capability version 1을 보존하면서 optional `bindingInstallation`을 포함합니다.
- `createBunShutdownSignalRegistration(signals?)`: Factory에 전달하는 Bun signal callback입니다. 종료 실패는 log와 `process.exitCode`로 보고하며 최종 process 종료는 host가 소유합니다.
- `BunAdapterOptions`: `BunHttpApplicationAdapter.create()`가 받는 host, port, TLS, raw-body, multipart, shutdown 옵션입니다.
- `BunWebSocketBinding`과 `BunWebSocketUpgradeHost`: 일반 HTTP dispatch 전에 `@fluojs/websockets/bun`이 사용하는 platform-owned binding 계약입니다. Binding은 upgrade 가능한 host만 받으며 adapter가 소유하는 Bun server lifecycle이나 raw fetch handler는 받지 않습니다.
- `BunServeOptions`, `BunServerLike`, `BunWebSocketHandler`, `BunServerWebSocket`, `BunWebSocketMessage`, `BunShutdownSignal`, `BunTlsOptions`, `CreateBunFetchHandlerOptions`: 저수준 Bun host, websocket, signal, TLS, fetch-handler integration type입니다.
