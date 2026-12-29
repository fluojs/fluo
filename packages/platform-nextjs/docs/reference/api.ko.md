# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="public-api"></a>

| 공개 import 소유자 | Export와 역할 |
| --- | --- |
| `@fluojs/platform-nextjs` | `NextHttpApplicationAdapter.create(options)`는 독립된 미연결 adapter를 생성합니다. `NextAdapterOptions`, `NextAdapterLoader`, `InvalidNextAdapterOptionError`도 root 소유입니다. |
| `@fluojs/platform-nextjs` | `defineNextApplication(options)`와 `NextApplicationOptions<T>`는 명시적인 key의 process-local application Promise를 소유합니다. |
| `@fluojs/platform-nextjs/app-router` | `createNextAppRouterHandler(loadAdapter)`, `NextAppRouteHandler`, `NextAppRouterMethodHandlers`: Web Request를 받는 lazy callback과 Next가 요구하는 일곱 method export입니다. |
| `@fluojs/platform-nextjs/pages-router` | `createNextPagesRouterHandler(loadAdapter)`, `NextPagesRouterConfig`: Node stream bridge와 필수 static `bodyParser: false` 타입입니다. |
| `@fluojs/platform-nextjs/next-config` | `withFluoNextBackend(config, options?)`, `FluoNextBackendOptions`: Turbopack compiler 설정과 opt-in scope/path 보존입니다. |
| `@fluojs/platform-nextjs/decorators-loader` | Config helper가 사용하는 packaged compiler loader입니다. |

Adapter는 `HttpApplicationAdapter` class identity, public constructor와 상속,
instance `fetch(request)`, `listen(dispatcher)`, `close()`,
`getRealtimeCapability()`를 유지합니다. 생성이 dispatcher 연결이나 socket
생성을 의미하지 않으며, instance 실행 상태를 static으로 공유하지 않습니다.
Host callback과 compiler helper는 별도의 기능이므로 생성 class로 감싸지 않습니다.
