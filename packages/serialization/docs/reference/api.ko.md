# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

- **데코레이터**: `Expose`, `Exclude`, `Transform`
- **엔진**: `serialize(value)`는 class instance, 배열, plain object, mixed graph를 재귀적으로 순회하며, 직접 transform하지 않은 opaque built-in 및 non-JSON leaf 값은 보존합니다.
- **HTTP 통합**: `SerializerInterceptor`는 아직 commit되지 않은 일반 handler 결과를 직렬화하며, SSE produced metadata가 있는 route의 `AsyncIterable` source는 그대로 전달합니다. Response가 commit된 뒤에는 `next.handle()`에서 받은 값을 그대로 반환하지만, 다른 interceptor는 chain 결과를 계속 변환할 수 있습니다.
- **타입**: `ExposeClassOptions`는 class-level `Expose(...)` option 타입으로 root entrypoint에서 export되며, `TransformFunction`은 `Transform(...)`에 전달하는 callback 타입으로 export됩니다.

`Expose`는 class와 instance field에 적용할 수 있습니다. `Exclude`와 `Transform`은 instance field에 적용합니다. 세 데코레이터 모두 static field에 적용하면 예외 없이 무시합니다. Static 값은 그대로 유지되고 static transform callback은 실행되지 않습니다.
