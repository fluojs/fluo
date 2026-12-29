# Runtime-Specific Subpaths

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./platforms.ko.md)

The removed Deno binding is no longer a registration option. Replace `DenoWebSocketModule.forRoot(...)` and `DenoWebSocketGatewayLifecycleService` with the corresponding Node or Workers exports below, update the HTTP adapter and native socket/guard projections for the target runtime, and retain shared gateway decorators from the root. See the [Deno migration guide](../../../../docs/getting-started/migrate-from-deno.md).

Use runtime subpaths for registration and runtime projections. The root `@fluojs/websockets` entrypoint is runtime-neutral: import gateway decorators, metadata helpers, descriptors, and shared contracts there. Import `NodeWebSocketModule` and `NodeWebSocketGatewayLifecycleService` from the Node subpath; import Bun or Workers modules and native projections from their respective subpaths and platform packages. The removed root Node registration and lifecycle alias have no compatibility export.

The package manifest declares `engines.node >=24.0.0 <27` for the published package and Node.js runtime subpath, under its package-owned support contract. Upgrade Node 20 and Node 22 hosts to Node.js `>=24.0.0 <27`; Node versions below 24 and Node 27+ are unsupported. Bun and Cloudflare Workers support is exposed through the dedicated fetch-style subpaths listed below; those subpaths keep request/handler types web-standard and use their own lifecycle tokens; the root has no Node.js lifecycle-service alias.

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
