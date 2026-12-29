# 결과가 필요한 발행

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./publish-results.md)

발행은 애플리케이션에서 `EventBusService.publish(event, options?): Promise<EventPublishResult>`라는 하나의 실행 경로를 사용합니다. best-effort 알림에서는 반환 결과를 무시할 수 있고, 반응 결과를 평가할 때는 반환값을 검사할 수 있습니다. 같은 모듈 등록, effective singleton handler discovery, 수신자별 payload 복제를 사용합니다. 애플리케이션은 `EventBusService`를 주입하며 lifecycle 구현은 내부에 있습니다.

| 입력과 기본값 | 계약 |
| --- | --- |
| `event` | 이벤트 클래스의 인스턴스. Payload 검증과 민감 정보 제외는 애플리케이션 책임입니다. |
| `waitForHandlers` | 호출 옵션, 모듈 `publish` 기본값 순으로 선택하며 최종 기본값은 `true`입니다. |
| `timeoutMs` | 같은 순서로 선택하며 생략 시 제한이 없습니다. 양의 유한 값을 정수 밀리초로 내림하고, 0 이하 또는 유한하지 않은 값은 제한을 비활성화합니다. `waitForHandlers: false`에서는 무시합니다. |
| `signal` | 호출별 선택적 `AbortSignal`. 이미 abort되었다면 아직 시작하지 않은 작업을 건너뜁니다. |

| 결과 `status` | 의미 |
| --- | --- |
| `settled` | `outcomes`에 선택된 로컬 핸들러와 outbound transport channel 관측값이 있습니다. 모든 반응의 성공을 뜻하지 않습니다. |
| `no-recipients` | 일치하는 로컬 핸들러도 구성된 transport도 없으며 `outcomes`는 빈 배열입니다. |
| `rejected` | 발행을 수락하지 않은 lifecycle 상태가 `reason: 'stopping' \| 'stopped' \| 'failed'`로 반환됩니다. |
| `background` | `waitForHandlers: false`로 예약했으며 `completion: Promise<EventPublishSettlement>`로 실제 작업 결과를 관찰합니다. |

`EventPublishSettlement`는 `settled` 또는 `no-recipients`입니다. 각 `EventDeliveryOutcome`은 `target`과 다음 상태 중 하나만 포함하며 payload, handler 반환값, raw error를 담지 않습니다.

| Outcome `status` | 추가 필드 |
| --- | --- |
| `succeeded` | 없음 |
| `failed` | `reason: 'handler' \| 'transport' \| 'not-callable'` |
| `timed-out` | `timeoutMs` |
| `cancelled` | `started`: 시작 전 건너뜀은 `false`, 시작 후 대기 취소는 `true` |

결과 배열은 완료 순서가 아닙니다. 일치하는 effective 로컬 핸들러를 discovery 순서로 먼저 나열하고, outbound channel을 channel 순서로 이어 붙입니다. 핸들러 target은 `kind: 'handler'`, 해당 발행 안에서만 유효한 0부터 시작하는 `index`, `moduleName`, `targetName`, `methodName`을 가집니다. 이 index는 영속 ID가 아닙니다. Transport target은 `kind: 'transport'`, `channel`을 가집니다. Channel은 이벤트의 구체 클래스에서 base class로 이어지는 순서 뒤에 matching descriptor의 channel을 더하고 중복은 처음 등장한 위치만 유지합니다. 배열 순서는 실행 직렬화를 보장하지 않습니다.

Transport `succeeded`는 adapter의 해당 channel 발행 성공만 뜻합니다. 원격 핸들러나 subscriber의 존재·처리 결과·내구성을 보고하지 않습니다. Subscriber가 0이어도 adapter가 성공하면 transport 성공이며 `no-recipients`로 바뀌지 않습니다.

Awaited `timed-out`/`cancelled`는 호출자의 관측 결과일 뿐입니다. 시작된 작업은 계속 실행될 수 있고 shutdown drain 추적에 남습니다. Background completion은 timeout과 시작 후 cancellation을 무시하고 실제 작업이 settle될 때까지 기다리므로 bounded shutdown 뒤에도 pending일 수 있고 process exit 시 사라질 수 있습니다. 시작 전 abort에 의한 건너뜀은 background에서도 적용됩니다. 버스는 저장, 재시도, 원격 acknowledgement를 추가하지 않습니다.

Discovery와 payload preparation 오류는 여전히 promise를 reject합니다. 별도의 aggregate-reject API는 없으며 호출자가 `status`와 모든 outcome을 검사해 반응 실패 정책을 결정합니다. 아래는 이미 `EventBusModule.forRoot()`와 필요한 핸들러를 등록한 애플리케이션에서 주입받은 서비스를 사용하는 **범위가 한정된 소비자 함수**입니다. 필수 반응이 하나 이상 있고 모두 성공했을 때만 성공으로 취급합니다.

```typescript
import { EventBusService } from '@fluojs/event-bus';

async function requireReactions(eventBus: EventBusService, event: object): Promise<void> {
  const result = await eventBus.publish(event, { waitForHandlers: true });
  if (
    result.status !== 'settled' ||
    result.outcomes.length === 0 ||
    !result.outcomes.every(outcome => outcome.status === 'succeeded')
  ) {
    throw new Error('Required event reactions did not succeed.');
  }
}
```

이 정책도 구성되지 않은 필수 핸들러의 존재를 증명하지는 못합니다. 필요한 로컬 핸들러의 등록을 애플리케이션 테스트로 검증하고, 원격 처리 완료가 필요하면 별도 acknowledgement 계약을 설계하세요. [메시징 가이드의 두 소비자 예제(영문)](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/guides/messaging-workflows.mdx)는 인증이 이미 성공한 뒤 token record ID만 담는 last-used bookkeeping에는 기존 best-effort `publish`를, 결과가 필요한 반응에는 명시적 검사를 사용하는 차이를 보여 줍니다.

`publish`가 보고하는 handler/transport 실패 로그는 안전한 target/status 메시지만 유지하며 raw handler/transport error 인자를 logger에 전달하지 않습니다. 이는 raw error와 handler 반환값을 제외한 결과 계약과 같습니다. 핸들러나 adapter가 직접 쓰는 애플리케이션 로그는 애플리케이션 책임이며, 기존 `publish`와 inbound delivery의 로그까지 정제하는 전역 정책이 아닙니다.
