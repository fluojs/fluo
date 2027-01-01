# Runtime-Specific Subpaths

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./platforms.ko.md)

The removed Deno binding is no longer a registration option. Replace `DenoWebSocketModule.forRoot(...)` and `DenoWebSocketGatewayLifecycleService` with the corresponding Node or Workers exports below, update the HTTP adapter and native socket/guard projections for the target runtime, and retain shared gateway decorators from the root. See the [Deno migration guide](../../../../docs/getting-started/migrate-from-deno.md).

Use runtime subpaths for registration and runtime projections. The root `@fluojs/websockets` entrypoint is runtime-neutral: import gateway decorators, metadata helpers, descriptors, and shared contracts there. Import `NodeWebSocketModule` and `NodeWebSocketGatewayLifecycleService` from the Node subpath; import Bun or Workers modules and native projections from their respective subpaths and platform packages. The removed root Node registration and lifecycle alias have no compatibility export.

The Node.js subpath supports `^24.11.0 || ^26.0.0`. Node versions below 24.11.0, Node 25, prereleases and Node 27+ are unsupported. The package omits `engines.node` so Bun and Cloudflare Workers can use the dedicated fetch-style subpaths below. Those subpaths keep request/handler types web-standard and use their own lifecycle tokens; the root has no Node.js lifecycle-service alias.

The root exports the runtime-neutral authoring primitives and shared contracts: `WebSocketGateway`, `OnConnect`, `OnMessage`, `OnDisconnect`, `defineWebSocketGatewayMetadata`, `getWebSocketGatewayMetadata`, `defineWebSocketHandlerMetadata`, `getWebSocketHandlerMetadata`, `getWebSocketHandlerMetadataEntries`, `webSocketGatewayMetadataSymbol`, and `webSocketHandlerMetadataSymbol`. Each runtime subpath exports only its module registration entrypoint, lifecycle token, and genuinely runtime-specific projections. Native host, socket, and binding types remain owned by their platform package; the Bun upgrade projection is owned by `@fluojs/platform-bun`.

| Runtime | Subpath | Module | Lifecycle service |
| --- | --- | --- | --- |
| Node.js | `@fluojs/websockets/node` | `NodeWebSocketModule` | `NodeWebSocketGatewayLifecycleService` |
| Bun | `@fluojs/websockets/bun` | `BunWebSocketModule` | `BunWebSocketGatewayLifecycleService` |
| Workers | `@fluojs/websockets/cloudflare-workers` | `CloudflareWorkersWebSocketModule` | `CloudflareWorkersWebSocketGatewayLifecycleService` |

```typescript
import { OnMessage, WebSocketGateway } from '@fluojs/websockets';
import { BunWebSocketModule } from '@fluojs/websockets/bun';
```
