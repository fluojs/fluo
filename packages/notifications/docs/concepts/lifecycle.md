# Lifecycle publication through an event publisher

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./lifecycle.ko.md)

Publish caller-visible lifecycle events without coupling the foundation package to `@fluojs/event-bus` directly. The event publisher is also application-owned; the foundation package does not create, import, close, or drain a concrete event bus.

```typescript
NotificationsModule.forRoot({
  channels: [emailChannel],
  events: {
    publishLifecycleEvents: true,
    publisher: {
      async publish(event) {
        await eventBus.publish(event);
      },
    },
  },
});
```

Published event names:

- `notification.dispatch.requested`
- `notification.dispatch.queued`
- `notification.dispatch.delivered`
- `notification.dispatch.failed`

If `events.publisher` is configured, lifecycle event publication defaults to on unless `publishLifecycleEvents: false` is set. The service snapshots every non-empty `dispatchMany(...)` batch at admission before its first lifecycle publication, and snapshots a single `dispatch(...)` envelope at admission for channel resolution, queue jobs, generated identity, and provider delivery. It then publishes a separate immutable lifecycle event snapshot. Lifecycle snapshots never expose native mutable built-ins: `ArrayBuffer` stores byte length and bytes, while `ArrayBufferView` values additionally preserve byte offset and view kind; `Map` and `Set` become ordered entry/value data, `Date` stores epoch milliseconds (`null` for an invalid date), `URL` stores `href`, `URLSearchParams` stores its query string, and `RegExp` stores source, flags, and `lastIndex`. Publishers must treat lifecycle events as observation-only and must not mutate them to influence delivery. Channel deliveries that omit `externalId` receive a deterministic fallback delivery id so dispatch results remain stable for callers without relying on time or random data. Generated fallback ids use the same locale-independent key ordering and 64-bit runtime-neutral digest as queue job ids, while caller-provided `notification.id` remains authoritative. They are keys for the current envelope shape, not a documented full-payload hash contract; set `notification.id` when callers need durable identity across releases. Channel resolution failures publish `requested` and then `failed` events before throwing `NotificationChannelNotFoundError`; treat those failures as permanent configuration errors. Queue enqueue and provider delivery failures also publish `failed` events, but callers should classify their retry behavior from the underlying adapter/provider error. Publication failures for success-path lifecycle events remain best-effort so a delivered notification is not converted into an application failure. Publication failures for `notification.dispatch.failed` are caller-visible as `AggregateError` values that include both the original dispatch error and the publisher error so failed-event guarantees are not silently weakened.

Admission snapshots are created whether or not lifecycle publication is enabled. Plain objects (including null-prototype objects) and arrays with only data properties are supported, as are nested `Date`, `URL`, `URLSearchParams`, `RegExp`, `ArrayBuffer`, `ArrayBuffer`-backed views, `Map`, and `Set` values. Inputs are not limited to JSON data. Own getters/setters on plain objects or arrays, unsupported nested class instances, or unsupported object prototypes can cause a `TypeError` at admission. Satisfying the static `NotificationPayload` type, `Record<string, unknown>`, therefore does not guarantee snapshot support.

If single-notification admission fails, the Promise returned by `dispatch()` rejects with `TypeError`. No lifecycle publication (including `requested` and `failed`), `channel.send`, or queue handoff starts. This is not a delivery failure; callers must handle the Promise rejection directly.

`dispatchMany()` snapshots the entire non-empty input before the first publication or delivery. An admission failure in even a later item rejects the entire call with `TypeError`, regardless of `continueOnError: true`. Earlier valid items are not published, sent, or enqueued, and no batch result containing `failures` is returned. Callers must handle rejection of the batch call itself. Per-item failure collection through `continueOnError` is limited to direct delivery and sequential queue fallback attempts after admission.

When `notification.dispatch.requested` publication rejects and delivery or queue handoff later fails, the caller receives an `AggregateError` with the original dispatch error first, followed by the requested publication rejection reasons in input order, then any failed-event publication rejection reasons. Rejection reasons retain their original values, including `undefined` from `Promise.reject()`. Successful requested publications add no error entry. A successful delivery or queue handoff still returns its delivered/queued result without publishing `failed`, even if requested or success-event publication rejects. Sequential queue fallback preserves accepted jobs and associates requested publication rejections only with the corresponding failed jobs.

`dispatch()` and `dispatchMany()` capture the call's `queue`, `publishLifecycleEvents`, and `signal` reference at admission before the first asynchronous wait; `dispatchMany()` also captures `continueOnError` for the entire batch. Reassigning fields while reusing the same options object for another call does not change an admitted call's delivery route, lifecycle publication, or failure collection policy. The service retains the original `AbortSignal` reference without cloning it or storing its `aborted` value, so a later `abort()` still reaches pre-handoff checks, queue adapters, and channels. Per-call lifecycle settings take precedence over module defaults, and subsequent calls without options use the module defaults.

## Lifecycle built-in representations

Lifecycle observation uses immutable data representations rather than native mutable built-ins. `NotificationSnapshotArrayBuffer`, `NotificationSnapshotArrayBufferView`, `NotificationSnapshotDate`, `NotificationSnapshotMap<TKey, TValue>`, `NotificationSnapshotRegExp`, `NotificationSnapshotSet<TValue>`, `NotificationSnapshotUrl`, and `NotificationSnapshotUrlSearchParams` describe those values. See the [lifecycle snapshot detail guide](https://github.com/fluojs/fluo/blob/main/packages/notifications/docs/lifecycle-snapshots.md) for each representation's fields and the distinction from provider delivery snapshots.
