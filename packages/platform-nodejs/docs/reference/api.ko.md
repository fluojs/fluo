# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

- `NodeHttpApplicationAdapter.create(options)`: raw Node.js HTTP 어댑터를 위한 기본 팩토리입니다.
- `NodeHttpAdapterOptions`: `compression`, `multipart`, `port`, `host`, 상호 배타적인 `http` 또는 `https` 생성 option, `maxBodySize`, retry 설정, raw body 보존, shutdown timeout을 포함하는 `NodeHttpApplicationAdapter.create(...)`의 transport-level 옵션입니다.
- `app.listen()`의 retry는 `retryLimit`/`retryDelayMs`를 따릅니다. Adapter close는 bounded drain 전에 idle keep-alive connection을 닫습니다.
- `NodeShutdownSignal`: Node shutdown callback이 지원하는 `SIGINT`와 `SIGTERM` 타입입니다.
- `NodeHttpApplicationAdapter`: `create(...)`의 구체적인 반환 타입이자 기존 DI class token입니다. `instanceof`, 상속, public positional constructor 및 instance `listen`/`close`는 유지됩니다.
- Node logger, signal registration, filesystem export는 유지됩니다. Bootstrap/run export, 중복 adapter factory, 해당 타입 별칭은 제거되므로 migration guide를 따르세요.
- `@fluojs/platform-nodejs/internal`: `@fluojs/runtime/internal-node`를 대체하는 first-party Node adapter integration seam이며 저수준 compression 및 request/response helper를 포함합니다.
