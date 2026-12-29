# 런타임별 서브패스

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./platforms.md)

제거된 Deno binding은 더 이상 registration 선택지가 아닙니다. `DenoWebSocketModule.forRoot(...)`와 `DenoWebSocketGatewayLifecycleService`를 아래 Node 또는 Workers export로 교체하고, HTTP adapter와 native socket/guard projection을 대상 runtime에 맞게 변경하세요. 공통 gateway decorator는 root import를 유지합니다. [Deno 이전 가이드](../../../../docs/getting-started/migrate-from-deno.ko.md)를 참고하세요.

Registration과 runtime projection에는 runtime subpath를 사용하세요. Root `@fluojs/websockets` entrypoint는 runtime-neutral이며 gateway decorator, metadata helper, descriptor, shared contract를 여기서 import합니다. `NodeWebSocketModule`과 `NodeWebSocketGatewayLifecycleService`는 Node subpath에서 import하고 Bun, Workers module과 native projection은 해당 subpath와 platform package에서 import합니다. 제거된 root Node registration과 lifecycle alias에는 compatibility export가 없습니다.

Published package와 Node.js runtime subpath의 package-owned 지원 계약은 manifest의 `engines.node >=24.0.0 <27` 선언입니다. Node 20 및 Node 22 host를 Node.js `>=24.0.0 <27`로 올리세요. Node 24 미만과 Node 27 이상은 지원하지 않습니다. Bun, Cloudflare Workers 지원은 아래 전용 fetch-style subpath를 통해 노출되며, 해당 subpath는 request/handler type을 web-standard로 유지하고 자신의 lifecycle token을 사용합니다. Root에는 Node.js lifecycle-service alias가 없습니다.

Root는 runtime-neutral authoring primitive와 shared contract인 `WebSocketGateway`, `OnConnect`, `OnMessage`, `OnDisconnect`, `defineWebSocketGatewayMetadata`, `getWebSocketGatewayMetadata`, `defineWebSocketHandlerMetadata`, `getWebSocketHandlerMetadata`, `getWebSocketHandlerMetadataEntries`, `webSocketGatewayMetadataSymbol`, `webSocketHandlerMetadataSymbol`을 제공합니다. 각 runtime subpath는 module registration entrypoint, lifecycle token, 진짜 runtime-specific projection만 export합니다. Native host, socket, binding type은 각 platform package가 소유하며 Bun upgrade projection은 `@fluojs/platform-bun`이 소유합니다.

| 런타임 | 서브패스 | 모듈 | Lifecycle service |
| --- | --- | --- | --- |
| Node.js | `@fluojs/websockets/node` | `NodeWebSocketModule` | `NodeWebSocketGatewayLifecycleService` |
| Bun | `@fluojs/websockets/bun` | `BunWebSocketModule` | `BunWebSocketGatewayLifecycleService` |
| Workers | `@fluojs/websockets/cloudflare-workers` | `CloudflareWorkersWebSocketModule` | `CloudflareWorkersWebSocketGatewayLifecycleService` |

```typescript
import { OnMessage, WebSocketGateway } from '@fluojs/websockets';
import { BunWebSocketModule } from '@fluojs/websockets/bun';
```
