# Shared Path Gateways

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./gateways.ko.md)

<a id="common-patterns"></a>
Multiple gateways can share the same path; their handlers will execute in discovery order.

The public gateway and handler metadata helpers preserve explicit metadata across compatible same-realm `@fluojs/websockets` copies. Readers and discovery receive defensive snapshots, and standard decorator metadata retains its existing precedence. This interoperability does not cover distinct realms, processes, workers, or incompatible package contracts.

```typescript
@WebSocketGateway({ path: '/events' })
class MetricsGateway {
  @OnMessage('metrics')
  handleMetrics(data) { /* ... */ }
}
```

### Server-Backed Node Adapters
For server-backed Node adapters (Node.js, Express, Fastify), you can opt into a dedicated listener port. Use `serverBacked.port: 0` when tests or dynamic hosts should let the operating system allocate an ephemeral listener port atomically. Fetch-style runtimes (`@fluojs/websockets/bun` and `@fluojs/websockets/cloudflare-workers`) reject `serverBacked`.

```typescript
@WebSocketGateway({
  path: '/chat',
  serverBacked: { port: 3101 }
})
class DedicatedChatGateway {}
```
