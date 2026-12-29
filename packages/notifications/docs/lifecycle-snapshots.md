# Lifecycle snapshots

[All topics](./README.md) · [Related section](./concepts/lifecycle.md#lifecycle-built-in-representations) · [한국어](./lifecycle-snapshots.ko.md)

## Admission and observation

The service snapshots every non-empty `dispatchMany(...)` batch at admission before its first lifecycle publication, and snapshots a single `dispatch(...)` envelope at admission for channel resolution, queue jobs, generated identity, and provider delivery. It then publishes a separate immutable lifecycle event snapshot. Publishers must treat lifecycle events as observation-only and must not mutate them to influence delivery.

Admission snapshots are created whether or not lifecycle publication is enabled. Plain objects (including null-prototype objects) and arrays with only data properties are supported, as are nested `Date`, `URL`, `URLSearchParams`, `RegExp`, `ArrayBuffer`, `ArrayBuffer`-backed views, `Map`, and `Set` values. Inputs are not limited to JSON data. Own getters/setters on plain objects or arrays, unsupported nested class instances, or unsupported object prototypes can cause a `TypeError` at admission. Satisfying the static `NotificationPayload` type, `Record<string, unknown>`, therefore does not guarantee snapshot support.

## Immutable built-in representations

Lifecycle snapshots never expose native mutable built-ins.

| Interface | Immutable fields |
| --- | --- |
| `NotificationSnapshotArrayBuffer` | `kind: 'ArrayBuffer'`, `byteLength`, `bytes` |
| `NotificationSnapshotArrayBufferView` | `kind: 'ArrayBufferView'`, `byteOffset`, `byteLength`, `bytes`, `view` |
| `NotificationSnapshotDate` | `kind: 'Date'`, `epochMilliseconds: number \| null` |
| `NotificationSnapshotMap<TKey, TValue>` | `kind: 'Map'`, `entries` |
| `NotificationSnapshotRegExp` | `kind: 'RegExp'`, `source`, `flags`, `lastIndex` |
| `NotificationSnapshotSet<TValue>` | `kind: 'Set'`, `values` |
| `NotificationSnapshotUrl` | `kind: 'URL'`, `href` |
| `NotificationSnapshotUrlSearchParams` | `kind: 'URLSearchParams'`, `query` |

- [Snapshot implementation](../src/snapshots.ts)
- [Lifecycle snapshot regression](../src/lifecycle-snapshots.test.ts)
