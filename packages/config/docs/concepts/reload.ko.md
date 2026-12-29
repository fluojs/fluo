# 런타임 접근과 리로드 비용 모델

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./reload.md)

`ConfigService.get('a.b.c')`는 dot-path 세그먼트를 순서대로 탐색하므로 조회 비용은 path 깊이에 비례합니다. `get()`, `getOrThrow()`, `snapshot()`이 객체 형태의 값을 반환할 때는 분리된 clone을 반환합니다. 따라서 clone 비용은 반환되는 subtree 크기에 비례하며, 호출자 mutation은 활성 config snapshot에 영향을 주지 않습니다.

`ConfigReloadManager.reload()`는 리로드 작업을 직렬화합니다. 현재 리로드가 listener 알림을 수행하는 동안 다른 리로드가 요청되면 후속 리로드는 큐에 들어가 활성 알림이 끝난 뒤 적용됩니다. 활성 알림이 실패하면 직전 snapshot을 복구하고 큐에 있던 리로드는 폐기합니다. 동일한 직렬화와 rollback 계약은 `ConfigReloadManager.create(...).reload()`에도 적용되며, watch로 시작된 알림 중 큐에 들어간 manual reload도 이 계약을 따릅니다.

직접 호출한 reload 또는 bootstrap은 해당 작업 자체가 실패하면 오류를 던집니다. 성공한 동기 호출 이후 큐에 들어간 작업의 실패는 앞선 커밋을 되돌리지 않고 `onReloadError`와 `subscribeError`로 알립니다.

Module registration과 standalone reloader 생성은 `schema`로 전달한 nested Standard Schema validator object를 포함해 caller-owned options를 저장하기 전에 snapshot으로 분리합니다. 이 캡처는 provider resolution이나 application bootstrap보다 앞선 `ConfigModule.forRoot(...)`, `ConfigReloadManager.create(...)` 호출 시점에 동기적으로 일어납니다. Config dictionary, `processEnv`, Standard Schema descriptor는 분리하고, `parse`, `onReloadError`, schema validator 같은 callable value는 해당 호출에서 캡처한 reference를 유지합니다. 이후 option object나 snapshot으로 분리된 nested object를 변경해도 bootstrap, manual reload, watch reload 입력은 바뀌지 않습니다.

`ConfigModule.forRoot({ watch: true, ... })`에서는 bootstrap 전에도 watcher 없이 수동 `reload()`를 호출할 수 있습니다. Standalone `ConfigReloadManager.create({ watch: true, ... })`는 감시를 즉시 시작합니다. Reload가 실패하면 마지막으로 commit된 스냅샷과 watch 비교 기준을 모두 유지합니다. 지연된 오류 사유, watcher 시작 및 파일 변경 처리는 [리로드와 watch 상세](https://github.com/fluojs/fluo/blob/main/packages/config/docs/reload-and-watch.ko.md)를 참고하세요.

`ConfigModule`이 유일한 module registration 경로입니다. 공개 `CONFIG_RELOADER` token은 호환되는 중복 package 사본 사이에서 안정적인 same-realm identity 하나를 사용하므로 한 사본에서 load된 consumer가 다른 사본이 등록한 application-owned reloader를 resolve할 수 있습니다. Manual reload와 subscription을 위한 공유 `CONFIG_RELOADER` 계약을 항상 export하며, `watch: true`일 때만 Node watcher를 만들고 module shutdown 중에 닫습니다. `ConfigReloadManager`의 종료는 최종 상태입니다. `close()` 또는 `onModuleDestroy()` 이후에는 대체 reloader나 watcher를 다시 생성하지 않고, `reload()`, `subscribe()`, `subscribeError()`는 `InvariantError`를 던지며, `current()`는 마지막으로 commit된 스냅샷을 계속 반환합니다. `ConfigReloadModule`을 import하지 말고 동일한 `ConfigModule.forRoot(...)` registration에서 `CONFIG_RELOADER`를 주입하세요.
