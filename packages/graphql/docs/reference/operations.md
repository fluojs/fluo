# Operational Guardrails

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./operations.ko.md)

- Schema introspection is disabled by default unless you explicitly enable `graphiql` or set `introspection: true`.
- Request validation budgets are enabled by default with conservative limits for document depth, field complexity, and aggregate query cost.
- `graphiql` defaults to `false`. `introspection` follows `graphiql` unless set explicitly, so production apps stay private by default while local GraphiQL sessions can opt in.
- `limits` accepts request validation budgets or `false`; use `false` only when equivalent controls exist outside fluo.
- Streaming GraphQL responses cancel the upstream fetch body when the downstream response stream closes or errors, so SSE subscription resources are released promptly.
- If downstream streaming fails while upstream cancellation cleanup also fails, the downstream failure remains observable and cancellation cleanup is best-effort.
- Bootstrap failures after GraphQL schema resolution remove only the failed service's cross-realm GraphQL object allowlist before rethrowing. Bootstrap patches the mutable `graphql/jsutils/instanceOf` module owner rather than its read-only ESM namespace, and each owner retains every active application allowlist across external replacement and re-patch.
- Shutdown restores only the package-owned patch for that module object after its final active GraphQL application releases. It leaves other GraphQL module instances and an `instanceOf` implementation replaced by another integration untouched.
- WebSocket subscriptions use separate transport budgets by default: `100` concurrent connections, `64 KiB` maximum payload size, and `25` active operations per connection.
- `subscriptions.websocket.enabled` defaults to `false`; enabling it requires a Node HTTP/S adapter with upgrade support. `connectionInitWaitTimeoutMs` is forwarded to `graphql-ws` for connection initialization, and `keepAliveMs` controls websocket keepalive pings when configured.
- Set `subscriptions.websocket.limits = false` only when you intentionally need unbounded websocket behavior and can enforce equivalent controls elsewhere.
- Pass `limits: false` only when you intentionally need unbounded behavior and can compensate with external controls.

```typescript
GraphqlModule.forRoot({
  graphiql: false,
  introspection: false,
  limits: {
    maxDepth: 8,
    maxComplexity: 120,
    maxCost: 240,
  },
  subscriptions: {
    websocket: {
      enabled: true,
      limits: {
        maxConnections: 100,
        maxPayloadBytes: 64 * 1024,
        maxOperationsPerConnection: 25,
      },
    },
  },
})
```
