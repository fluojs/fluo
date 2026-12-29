# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

| 클래스/헬퍼 | 설명 |
|---|---|
| `ConfigModule` | 설정, `ConfigService`, 공유 `CONFIG_RELOADER` 계약을 등록하는 유일한 모듈 경로이며 `ConfigModule.load(options)`는 standalone validated loader입니다. |
| `ConfigReloadManager` | 주입된 `ConfigService`의 리로드를 조정하며, 서비스 identity는 유지하고 스냅샷만 리로드 경로로 교체합니다. `ConfigReloadManager.create(options)`는 standalone terminal manager를 생성합니다. |
| `CONFIG_RELOADER` | 공유 config reloader 계약을 위한 주입 토큰입니다. |
| `ConfigService` | 설정 값에 타입 안전하게 접근하기 위한 읽기 전용 서비스입니다. 스냅샷 교체는 config reload 경로 내부에만 남습니다. |

이 패키지는 `ConfigModuleOptions`, `ConfigLoadOptions`, `ConfigReloadSubscription`, `ConfigReloadReason` 같은 option/subscription 타입도 export합니다.

`ConfigReloadManager.reload()`는 기존 `ConfigService` 인스턴스를 갱신하므로 소비자는 주입받은 서비스 identity를 유지하면서 새 스냅샷을 관찰합니다. 리로드 listener가 에러를 던지면 매니저는 직전 스냅샷을 복구하고 listener 에러를 다시 던집니다. `ConfigReloadManager.create(...)`도 standalone reloader snapshot에 대해 같은 listener 직렬화, rollback, terminal close 동작을 따릅니다.
