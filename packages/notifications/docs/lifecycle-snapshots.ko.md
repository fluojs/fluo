# Lifecycle snapshot

[전체 주제](./README.ko.md) · [관련 항목](./concepts/lifecycle.ko.md#lifecycle-내장-표현) · [English](./lifecycle-snapshots.md)

## 접수와 관찰

서비스는 비어 있지 않은 `dispatchMany(...)` batch 전체를 첫 lifecycle publication 전에 admission 시점에 snapshot하고, 단건 `dispatch(...)` envelope도 channel resolution, queue job, generated identity, provider delivery에 사용하기 위해 admission 시점에 snapshot한 뒤, 별도의 immutable lifecycle event snapshot을 발행합니다. Publisher는 lifecycle event를 observation-only로 다뤄야 하며 mutation으로 delivery에 영향을 주어서는 안 됩니다.

접수 스냅샷은 lifecycle event 발행 여부와 무관하게 생성됩니다. 데이터 프로퍼티만 가진 일반 객체(`null` prototype 포함)와 배열을 지원하며, 중첩된 `Date`, `URL`, `URLSearchParams`, `RegExp`, `ArrayBuffer`, `ArrayBuffer` 기반 view, `Map`, `Set`도 지원합니다. JSON 전용 입력으로 제한하지 않습니다. 일반 객체나 배열의 자체 getter/setter, 지원하지 않는 중첩 클래스 인스턴스 또는 객체 prototype은 접수 단계에서 `TypeError`를 유발할 수 있습니다. 따라서 `NotificationPayload`의 정적 타입 `Record<string, unknown>`을 만족하더라도 스냅샷 가능성이 보장되지는 않습니다.

## 불변 내장 표현

Lifecycle snapshot은 native mutable built-in을 노출하지 않습니다.

| 인터페이스 | 불변 필드 |
| --- | --- |
| `NotificationSnapshotArrayBuffer` | `kind: 'ArrayBuffer'`, `byteLength`, `bytes` |
| `NotificationSnapshotArrayBufferView` | `kind: 'ArrayBufferView'`, `byteOffset`, `byteLength`, `bytes`, `view` |
| `NotificationSnapshotDate` | `kind: 'Date'`, `epochMilliseconds: number \| null` |
| `NotificationSnapshotMap<TKey, TValue>` | `kind: 'Map'`, `entries` |
| `NotificationSnapshotRegExp` | `kind: 'RegExp'`, `source`, `flags`, `lastIndex` |
| `NotificationSnapshotSet<TValue>` | `kind: 'Set'`, `values` |
| `NotificationSnapshotUrl` | `kind: 'URL'`, `href` |
| `NotificationSnapshotUrlSearchParams` | `kind: 'URLSearchParams'`, `query` |

- [Snapshot 구현](../src/snapshots.ts)
- [Lifecycle snapshot regression](../src/lifecycle-snapshots.test.ts)
