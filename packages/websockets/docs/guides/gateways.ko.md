# 경로 공유 게이트웨이

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./gateways.md)

<a id="주요-패턴"></a>
여러 게이트웨이가 동일한 경로를 공유할 수 있으며, 이들의 핸들러는 탐색된 순서대로 실행됩니다.

공개 gateway 및 handler metadata helper는 호환되는 same-realm `@fluojs/websockets` 사본 간에 explicit metadata를 보존합니다. Reader와 discovery는 defensive snapshot을 받고 표준 decorator metadata는 기존 우선순위를 유지합니다. 이 상호 운용성은 서로 다른 realm, process, worker 또는 호환되지 않는 package contract에는 적용되지 않습니다.

```typescript
@WebSocketGateway({ path: '/events' })
class MetricsGateway {
  @OnMessage('metrics')
  handleMetrics(data) { /* ... */ }
}
```

### Server-Backed Node adapter
Server-backed Node adapter(Node.js, Express, Fastify)에서는 전용 listener port를 사용할 수 있습니다. 테스트나 동적 host에서 운영체제가 ephemeral listener port를 원자적으로 할당하게 하려면 `serverBacked.port: 0`을 사용합니다. Fetch-style runtime(`@fluojs/websockets/bun`, `@fluojs/websockets/cloudflare-workers`)은 `serverBacked`를 거부합니다.

```typescript
@WebSocketGateway({
  path: '/chat',
  serverBacked: { port: 3101 }
})
class DedicatedChatGateway {}
```
