# Query-Sensitive Caching

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./http-caching.ko.md)

Built-in HTTP cache key strategies derive their path segment from the concrete request path (`requestContext.request.path`), not the route template metadata. That means requests such as `/users/1` and `/users/2` always resolve to different cache keys even when they hit the same `@Get('/:id')` handler.

By default, anonymous requests use the concrete request path plus its canonical query string. Authenticated requests append a principal scope when one is available; use `principalScopeResolver` to customize that suffix. Query-aware keys canonicalize both parameter names and repeated values, so `/products?tag=a&tag=b` and `/products?tag=b&tag=a` share one cache entry. Set `httpKeyStrategy: 'route'` only when query values intentionally do not affect the response.

The built-in `route+query` strategy sorts decoded parameter names and each parameter's repeated string values in deterministic UTF-16 code-unit order, independently of process locale or collation settings, before URI-encoding them. Undefined entries are omitted, values are converted to strings, and repeated values retain their multiplicity without mutating input arrays. Case and Unicode normalization forms remain distinct: `é` and `e\u0301` are ordered separately, not normalized or deduplicated.

```typescript
CacheModule.forRoot({
  store: 'memory',
  // Opt in only when query values intentionally do not affect the response.
  httpKeyStrategy: 'route',
})
```

For fully custom keying, pass a function as `httpKeyStrategy` or use `@CacheKey(...)` with either a literal key or a key factory. An empty literal `@CacheKey('')` remains an explicit key; only absent decorator metadata selects the configured `httpKeyStrategy`. These function-based hooks are the supported extension path for request-aware keys; do not subclass `CacheInterceptor` just to replace cache-key generation.

Eviction uses the same key domain: `@CacheEvict('')`, `@CacheEvict([''])`, and synchronous or asynchronous resolvers returning `''` or an array containing `''` target that exact empty key. Mixed arrays preserve both empty and non-empty keys, duplicate targets are deleted once, and an empty array deletes nothing. These targets follow the same [response commit timing](../concepts/ownership.md#deferred-eviction-timing) as other eviction keys.

```typescript
CacheModule.forRoot({
  store: 'memory',
  httpKeyStrategy: (context) => {
    const path = context.requestContext.request.path;
    const query = context.requestContext.request.query;
    const q = String(query.q ?? '').trim().toLowerCase();

    return q ? `${path}?q=${encodeURIComponent(q)}` : path;
  },
})
```

Handler-level keys can stay local to the route when only one endpoint needs custom behavior:

```typescript
@CacheKey((context) => {
  const tenant = context.requestContext.principal?.subject ?? 'anonymous';
  const slug = String(context.requestContext.request.query.slug ?? 'index');

  return `tenant:${tenant}:page:${slug}`;
})
```

The HTTP interceptor caches only successful, uncommitted GET handler results with a value that can be replayed later. It skips `undefined`, `SseResponse` streams, already committed responses, and responses whose status code is outside the `2xx` range, so redirects and error responses are not stored as cache hits.
