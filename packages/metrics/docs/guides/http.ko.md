# HTTP path label 정규화

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./http.md)

<a id="공통-패턴"></a>

```ts
MetricsModule.forRoot({
  http: {
    pathLabelMode: 'template',
    unknownPathLabel: 'UNKNOWN',
  },
});
```

`pathLabelMode: 'raw'`는 안전하지 않은 opt-in입니다. 경로 공간이 유한하다는 것을 증명할 수 있을 때만 `allowUnsafeRawPathLabelMode: true`와 함께 사용하세요.

### Custom path label 정규화

```ts
MetricsModule.forRoot({
  http: {
    pathLabelNormalizer: ({ path }) => (path.startsWith('/api/v1') ? '/api/v1/:resource' : path),
  },
});
```

### HTTP duration histogram bucket 구성

```ts
MetricsModule.forRoot({
  http: {
    durationHistogramBuckets: [0.01, 0.05, 0.1, 0.5, 1, 5],
  },
});
```

`durationHistogramBuckets`는 내장 HTTP request duration histogram의
`prom-client` 기본값을 대체합니다. 값의 단위는 초이며, alerting하려는
latency 범위에 맞게 정해야 합니다. 각 경계는 유한하고 엄격히 증가해야 하며,
잘못된 구성은 setup 중 거부됩니다.
