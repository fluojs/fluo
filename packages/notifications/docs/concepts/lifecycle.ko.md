# 이벤트 발행자를 통한 라이프사이클 발행

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./lifecycle.md)

foundation 패키지를 `@fluojs/event-bus` 구현에 직접 결합하지 않고도 caller-visible 라이프사이클 이벤트를 발행할 수 있습니다. Event publisher 역시 애플리케이션 소유이며, foundation 패키지는 concrete event bus를 create/import/close/drain하지 않습니다.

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

발행되는 이벤트 이름:

- `notification.dispatch.requested`
- `notification.dispatch.queued`
- `notification.dispatch.delivered`
- `notification.dispatch.failed`

`events.publisher`가 구성되어 있으면 `publishLifecycleEvents: false`를 설정하지 않는 한 lifecycle event publication은 기본으로 켜집니다. 서비스는 비어 있지 않은 `dispatchMany(...)` batch 전체를 첫 lifecycle publication 전에 admission 시점에 snapshot하고, 단건 `dispatch(...)` envelope도 channel resolution, queue job, generated identity, provider delivery에 사용하기 위해 admission 시점에 snapshot한 뒤, 별도의 immutable lifecycle event snapshot을 발행합니다. Lifecycle snapshot은 native mutable built-in을 노출하지 않습니다. `ArrayBuffer`는 byte length와 bytes를 저장하고 `ArrayBufferView` 값은 byte offset과 view kind도 보존합니다. `Map`과 `Set`은 순서가 보존된 entry/value data가 되고, `Date`는 epoch milliseconds(유효하지 않은 날짜는 `null`), `URL`은 `href`, `URLSearchParams`는 query string, `RegExp`는 source, flags, `lastIndex`를 저장합니다. Publisher는 lifecycle event를 observation-only로 다뤄야 하며 mutation으로 delivery에 영향을 주어서는 안 됩니다. 채널 delivery가 `externalId`를 생략하면 시간이나 난수에 의존하지 않는 deterministic fallback delivery id가 부여되어 dispatch result가 호출자에게 안정적으로 유지됩니다. 생성된 fallback id는 queue job id와 동일한 locale-independent key ordering 및 64-bit runtime-neutral digest를 사용하며, caller가 제공한 `notification.id`는 계속 authoritative합니다. 생성 값은 현재 envelope shape를 위한 key이지, 문서화된 full-payload hash 계약이 아닙니다. release를 넘어 durable identity가 필요하면 `notification.id`를 설정하세요. 채널 해석 실패는 `NotificationChannelNotFoundError`를 던지기 전에 `requested` 이후 `failed` 이벤트를 발행하며, 이는 영구적인 구성 오류로 취급해야 합니다. Queue enqueue와 provider delivery 실패도 `failed` 이벤트를 발행하지만, retry 여부는 underlying adapter/provider error를 기준으로 분류해야 합니다. 성공 경로 lifecycle event의 publication failure는 이미 전달된 알림을 애플리케이션 실패로 바꾸지 않도록 best-effort로 유지됩니다. `notification.dispatch.failed` publication failure는 원래 dispatch error와 publisher error를 모두 포함하는 `AggregateError`로 호출자에게 드러나므로 failed-event 보장이 조용히 약해지지 않습니다.

접수 스냅샷은 lifecycle event 발행 여부와 무관하게 생성됩니다. 데이터 프로퍼티만 가진 일반 객체(`null` prototype 포함)와 배열을 지원하며, 중첩된 `Date`, `URL`, `URLSearchParams`, `RegExp`, `ArrayBuffer`, `ArrayBuffer` 기반 view, `Map`, `Set`도 지원합니다. JSON 전용 입력으로 제한하지 않습니다. 일반 객체나 배열의 자체 getter/setter, 지원하지 않는 중첩 클래스 인스턴스 또는 객체 prototype은 접수 단계에서 `TypeError`를 유발할 수 있습니다. 따라서 `NotificationPayload`의 정적 타입 `Record<string, unknown>`을 만족하더라도 스냅샷 가능성이 보장되지는 않습니다.

단건 접수에 실패하면 `dispatch()`가 반환한 Promise가 `TypeError`로 거부됩니다. `requested`와 `failed`를 포함한 lifecycle publication, `channel.send`, queue handoff는 시작되지 않습니다. 이는 전송 실패가 아니므로 호출자가 Promise 거부를 직접 처리해야 합니다.

`dispatchMany()`는 비어 있지 않은 전체 입력의 스냅샷을 첫 publication이나 전송 전에 생성합니다. 뒤쪽 항목 하나가 접수에 실패해도 `continueOnError: true`와 무관하게 호출 전체가 `TypeError`로 거부됩니다. 앞쪽 정상 항목도 발행·전송·enqueue되지 않으며, `failures`를 포함한 배치 결과도 반환되지 않습니다. 호출자는 배치 호출 자체의 거부를 처리해야 합니다. `continueOnError`의 항목별 실패 수집은 접수 이후의 직접 전송과 순차 queue fallback 시도에 한정됩니다.

`notification.dispatch.requested` 발행이 거부된 뒤 전달이나 queue handoff도 실패하면 호출자는 원래 dispatch error가 첫 항목인 `AggregateError`를 받습니다. 그 뒤에는 입력 순서대로 requested 발행 거부 사유가, 마지막에는 failed-event 발행 거부 사유가 들어갑니다. 거부 사유는 `Promise.reject()`의 `undefined`를 포함해 원래 값 그대로 보존하며, 성공한 requested 발행은 오류 항목을 추가하지 않습니다. 전달이나 queue handoff가 성공하면 requested 또는 성공 이벤트 발행이 거부되어도 `failed`를 발행하지 않고 delivered/queued 결과를 반환합니다. Sequential queue fallback은 이미 수락된 job을 유지하고 requested 발행 거부 사유를 해당 실패 job에만 연결합니다.

`dispatch()`와 `dispatchMany()`는 첫 비동기 대기 전에 호출의 `queue`, `publishLifecycleEvents`, `signal` 참조를 접수 시 고정하며, `dispatchMany()`는 batch 전체의 `continueOnError`도 고정합니다. 같은 options 객체를 다음 호출에 재사용하며 필드를 재할당해도 이미 접수한 호출의 전달 경로, lifecycle 발행, 실패 수집 정책은 바뀌지 않습니다. `signal`은 복제하거나 `aborted` 값을 저장하지 않고 원래 `AbortSignal` 참조를 유지하므로 이후 `abort()`는 인계 전 검사와 queue adapter 및 channel에 그대로 전파됩니다. 호출별 lifecycle 설정은 모듈 기본값보다 우선하며, 옵션 없는 후속 호출은 모듈 기본값을 사용합니다.

## Lifecycle 내장 표현

Lifecycle 관찰에는 native mutable built-in 대신 불변 데이터 표현을 사용합니다. `NotificationSnapshotArrayBuffer`, `NotificationSnapshotArrayBufferView`, `NotificationSnapshotDate`, `NotificationSnapshotMap<TKey, TValue>`, `NotificationSnapshotRegExp`, `NotificationSnapshotSet<TValue>`, `NotificationSnapshotUrl`, `NotificationSnapshotUrlSearchParams`가 해당 값을 정의합니다. 각 표현의 필드와 provider delivery snapshot의 차이는 [lifecycle snapshot 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/notifications/docs/lifecycle-snapshots.ko.md)를 참고하세요.
