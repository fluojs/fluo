# Custom Key Generation

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./keys.ko.md)

By default, the throttler resolves client identity from the raw socket `remoteAddress` only. For a deployment behind a trusted reverse proxy that rewrites `Forwarded`, `X-Forwarded-For`, or `X-Real-IP`, configure `trustProxy` as the primary recommendation and restrict it to the proxy addresses your application actually observes. `trustProxyHeaders: true` is broad legacy compatibility only and is not recommended for new deployments. If no trusted socket or proxy identity is available, it throws instead of collapsing unrelated callers into a shared bucket. You can also customize this to use API keys, user IDs, or other identifiers.

Counters are scoped by route identity and client identity. The route portion includes module, controller, method, path, version, and the deterministic source/method position assigned by the HTTP route compiler. Distinct compiled handlers therefore remain isolated even when their display names and emitted source match, while identical artifact layouts produce the same identity across application instances for distributed bucket sharing. When a request is rejected, `ThrottlerGuard` returns `429` and sets `Retry-After`.

```typescript
ThrottlerModule.forRoot({
  ttl: 60,
  limit: 100,
  // Accept forwarding metadata only from this known reverse proxy.
  trustProxy: ['192.0.2.10/32'],
});
```

`trustProxy` is the explicit forwarding boundary for the default client key. It accepts `false`, a trusted-hop count, address/CIDR rules, or a predicate. Untrusted or malformed forwarding data cannot replace the direct transport identity. `trustProxyHeaders: true` preserves broad legacy full-header compatibility only; use `trustProxy` for new deployments.

```typescript
ThrottlerModule.forRoot({
  ttl: 60,
  limit: 100,
  keyGenerator: (context) => {
    const apiKeyHeader = context.request.headers['x-api-key'];
    const apiKey = Array.isArray(apiKeyHeader) ? apiKeyHeader[0] : apiKeyHeader;

    if (!apiKey) {
      throw new Error('Missing API key for throttler tracking.');
    }

    return `api-key:${apiKey}`;
  },
});
```
