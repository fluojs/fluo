# Normalize HTTP path labels

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./http.ko.md)

<a id="common-patterns"></a>

```ts
MetricsModule.forRoot({
  http: {
    pathLabelMode: 'template',
    unknownPathLabel: 'UNKNOWN',
  },
});
```

`pathLabelMode: 'raw'` is an unsafe opt-in. You must pass `allowUnsafeRawPathLabelMode: true` only when you can prove the path space is bounded.

### Custom path label normalization

```ts
MetricsModule.forRoot({
  http: {
    pathLabelNormalizer: ({ path }) => (path.startsWith('/api/v1') ? '/api/v1/:resource' : path),
  },
});
```

### Configure HTTP duration histogram buckets

```ts
MetricsModule.forRoot({
  http: {
    durationHistogramBuckets: [0.01, 0.05, 0.1, 0.5, 1, 5],
  },
});
```

`durationHistogramBuckets` replaces the built-in HTTP request duration histogram's
`prom-client` defaults. Values are measured in seconds and must fit the latency
range you intend to alert on. Each boundary must be finite and strictly increasing;
invalid configuration is rejected during setup.
