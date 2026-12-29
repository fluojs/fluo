# 리로드와 watch 상세

[전체 주제](./README.ko.md) · [English](./reload-and-watch.md) · [패키지 README](../README.ko.md)

이 가이드는 패키지 관련 문서의 reload 계약을 보완합니다.

## 리로드 직렬화와 지연된 오류

`ConfigReloadManager.reload()`는 리로드 작업을 직렬화합니다. 현재 리로드가 listener 알림을 수행하는 동안 다른 리로드가 요청되면 후속 리로드는 큐에 들어가 활성 알림이 끝난 뒤 적용됩니다. 활성 알림이 실패하면 직전 snapshot을 복구하고 큐에 있던 리로드는 폐기합니다. 동일한 직렬화와 rollback 계약은 `ConfigReloadManager.create(...).reload()`에도 적용되며, watch로 시작된 알림 중 큐에 들어간 manual reload도 이 계약을 따릅니다.

직접 호출한 reload 또는 bootstrap은 해당 작업 자체가 실패하면 오류를 던집니다. 성공한 동기 호출 중 큐에 들어간 작업이 실패하면, 해당 호출이 반환된 뒤 `onReloadError`와 `subscribeError`로 오류를 알립니다. 큐에 들어간 수동 reload는 `manual`, 지연된 bootstrap 갱신은 `watch` 사유를 사용합니다. 이 실패는 앞선 커밋을 되돌리지 않습니다. 지연된 bootstrap 갱신이 실패하면 watcher를 닫아 bootstrap을 다시 시도할 수 있게 합니다.

## Watch 시작과 파일 변경

`ConfigModule.forRoot({ watch: true, ... })`에서는 bootstrap 전에도 watcher 없이 수동 `reload()`를 호출할 수 있습니다. Application bootstrap 시점에 최신 파일을 읽고, 주입된 `ConfigService`를 그 기준에 맞춘 뒤 감시를 한 번만 시작합니다. `ConfigReloadManager.create({ watch: true, ... })`는 감시를 즉시 시작합니다. 두 경우 모두 목록에 있는 파일의 상위 디렉터리마다 한 번만 감시하므로 파일 생성이나 atomic replacement도 reload를 일으킬 수 있습니다. Watch 이벤트는 순서대로 읽은 파일 바이트를 마지막으로 반영된 스냅샷의 입력 바이트와 비교합니다. 수동 reload 이후에도 같은 기준으로 중복을 건너뛰며, reload가 실패하면 스냅샷과 비교 기준을 모두 유지합니다. Watch 처리 중 발생한 실패는 `onReloadError`로 받을 수 있으며, 큐에 들어간 수동 작업의 실패 사유는 `manual`입니다.
