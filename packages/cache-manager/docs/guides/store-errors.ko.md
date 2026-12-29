# remember 저장소 오류 정책

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./store-errors.md)

기본 `rememberCacheErrors: 'throw'`는 `remember`의 store 읽기·쓰기 실패와 loader 실패를 원래 오류 그대로 전파합니다. 옵션 생략이나 `undefined`도 `'throw'`입니다. 읽기가 실패하면 loader를 실행하지 않고, 쓰기가 실패하면 한 번 얻은 loader 결과 대신 reject합니다.

캐시 장애만 우회하려면 등록 시 명시적으로 설정하세요.

```typescript
CacheModule.forRoot({
  store: 'memory',
  rememberCacheErrors: 'bypass',
});
```

`'bypass'`에서는 store `get`의 throw/rejection을 miss로 처리하고 loader를 한 번 실행한 뒤 정상 TTL·lifecycle 규칙에 따라 저장을 시도합니다. Store `set`의 throw/rejection은 이미 얻은 loader 값을 반환하며 loader를 다시 실행하지 않습니다. Hit는 loader 없이 캐시 값을 반환합니다. Observer 유무는 결과에 영향을 주지 않습니다.

우회 경계는 설정된 store의 `get`/`set` 호출뿐입니다. Loader의 동기 throw나 Promise rejection은 원래 오류 그대로 전파됩니다. TTL 준비, jitter random callback의 실패나 잘못된 sample, 무효화 정리 실패, lifecycle 실패는 우회하지 않습니다. `get`, `set`, `del`, `reset`, `close`, `update`를 직접 호출할 때의 오류 계약과 HTTP `CacheInterceptor` 동작은 그대로입니다.

하나의 `CacheService`와 현재 reset generation 안에서 같은 key의 정상 miss와 우회한 읽기 실패는 진행 중 loader의 결과 또는 원래 오류를 공유합니다. 다른 key는 독립적이며 실패한 load가 끝나면 이후 호출은 새로 로드할 수 있습니다. 읽기 대기·loader·쓰기와 겹친 `del` 무효화, reset/close 이전의 늦은 저장 억제를 유지합니다. 쓰기가 값을 변경한 뒤 reject해도 같은 generation의 `del`에 필요한 stale write 정리를 수행하며, 이전 generation의 정리가 reset 이후 새 값을 삭제하지 않습니다. Reset/close는 이미 시작된 store 작업을 drain하지만 아직 store에 진입하지 않은 origin loader 완료를 기다린다는 보장은 없습니다. 분산 병합, 재시도, stale 반환을 추가하지 않습니다.

`CacheModuleOptions.rememberCacheErrors`는 `'throw' | 'bypass'`만 받습니다. 다른 untyped 값은 허용값을 안내하는 구성 오류가 됩니다. `forRoot`는 등록 중 동기 검증하고 `forRootAsync`의 동기·비동기 factory는 결과 resolve 시 같은 정규화를 적용합니다.
