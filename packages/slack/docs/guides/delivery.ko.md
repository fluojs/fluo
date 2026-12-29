# `SlackService`를 이용한 standalone 전달

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./delivery.md)

notifications foundation을 거치지 않고 직접 Slack 전달을 하고 싶다면 `SlackService`를 사용합니다.

```typescript
SlackModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config) => ({
    defaultChannel: config.slack.defaultChannel,
    transport: createSlackWebhookTransport({
      fetch: config.runtime.fetch,
      webhookUrl: config.slack.webhookUrl,
    }),
  }),
});
```

Behavioral contract 메모:

- `SlackService.send(...)`는 전달 전에 `defaultChannel`을 해석하며, transport가 `ok: false`를 반환해도 정규화된 부정 영수증을 그대로 반환합니다.
- `SlackService.sendMany(...)`는 메시지를 순차적으로 보내며, `ok: false` 영수증을 `SlackTransportError`로 처리합니다. 기본 모드는 다음 메시지를 보내지 않고 reject합니다. `continueOnError: true`는 일반 provider 실패만 원래 메시지와 함께 `failures`에 한 번씩 수집하고 계속 보내며, 성공 영수증만 입력 순서대로 `results`에 포함합니다. 검증 오류와 수명주기 오류는 항상 즉시 batch를 reject합니다.
- `SlackService.send(...)`, `SlackService.sendMany(...)`, `SlackService.sendNotification(...)`은 provider handoff 전에 이미 abort된 signal을 존중합니다. 배치는 마지막 항목을 포함하여 각 전달이 끝난 직후에도 signal을 확인합니다. Abort된 signal 또는 transport의 `AbortError`는 `continueOnError`보다 우선하여 batch를 reject하며, 같은 signal은 notification channel을 거쳐 transport 호출까지 전달됩니다.
- 서비스는 모듈 bootstrap 시 transport를 초기화하고, factory가 소유한 리소스만 애플리케이션 shutdown 시 닫습니다.
- 직접 전달과 notifications 기반 전달은 lifecycle이 `ready`일 때만 허용됩니다. `onModuleInit()`이 끝나기 전, 초기화 실패 뒤, 또는 shutdown 중 호출하면 transport를 lazy 생성하거나 재사용하지 않고 `SlackLifecycleError`로 실패합니다.
- shutdown은 새 전달을 거부하고, 진행 중인 factory 소유 transport 생성과 `verify()` 호출을 포함하는 공유 bootstrap initialization promise가 settle되기를 기다린 뒤 활성 전달을 drain하고, 소유한 transport를 닫고 완료됩니다.
- factory 소유 transport cleanup은 bootstrap 실패 cleanup과 application shutdown 사이에서 직렬화되므로, 두 경로가 경합해도 같은 owned transport는 최대 한 번만 닫힙니다.
- `SlackService.createPlatformStatusSnapshot()`은 호출자가 내부 옵션에 접근하지 않아도 lifecycle, readiness, transport 소유권을 보고합니다. `failed` 상태에서는 초기화 실패와 shutdown 실패 모두 readiness를 `not-ready`로 보고하며, 중립적인 사유 `Slack transport failed.`를 사용합니다.
- 이 패키지는 절대로 `process.env`를 직접 읽지 않습니다. 모든 설정은 명시적인 옵션 또는 DI를 통해 들어와야 합니다.

## `verifyOnModuleInit`을 이용한 bootstrap 검증

선택한 transport가 bootstrap 중 자신의 readiness를 검증할 수 있다면 `SlackModuleOptions.verifyOnModuleInit?: boolean`을 `true`로 설정합니다. `SlackService.onModuleInit()`은 항상 설정된 transport를 먼저 해석하며, `verifyOnModuleInit`이 켜져 있고 해석된 transport가 optional `verify()` 메서드를 노출할 때에만 `transport.verify()`를 기다린 뒤 Slack provider를 ready로 표시합니다. `verify`를 구현하지 않는 transport도 유효하며, 이 경우 검증 단계만 건너뜁니다.

```typescript
import { Module } from '@fluojs/core';
import {
  SlackModule,
  type SlackTemplateRenderer,
  type SlackTransport,
} from '@fluojs/slack';

const renderer: SlackTemplateRenderer = {
  render({ template, payload, subject }) {
    if (template === 'deploy.finished') {
      return {
        blocks: [
          {
            text: { text: `*${String(payload.version)}* is live`, type: 'mrkdwn' },
            type: 'section',
          },
        ],
        text: subject,
      };
    }

    return { text: subject };
  },
};

const slackApiTransport: SlackTransport = {
  async verify() {
    await slackApi.authTest();
  },
  async send(message, { signal }) {
    const receipt = await slackApi.postMessage(message, { signal });

    return {
      channel: receipt.channel,
      messageTs: receipt.ts,
      ok: receipt.ok,
    };
  },
};

@Module({
  imports: [
    SlackModule.forRoot({
      defaultChannel: '#ops',
      renderer,
      transport: slackApiTransport,
      verifyOnModuleInit: true,
    }),
  ],
})
export class AppModule {}
```

Behavioral contract 메모:

- `verifyOnModuleInit`은 선택 사항이며 기본값은 `false`입니다.
- 검증은 capability 기반입니다. `verify()`를 노출하는 transport만 호출하므로 webhook-only 또는 애플리케이션이 소유한 transport가 no-op verifier를 추가할 필요는 없습니다.
- Bootstrap initialization과 verification은 shutdown과 하나의 promise를 공유하므로, factory 소유 transport는 진행 중인 `verify()`가 settle될 때까지 열린 상태를 유지하고 이후 최대 한 번만 닫힙니다.
- `transport.verify()`가 reject되면 bootstrap은 초기화 실패를 감싼 `SlackLifecycleError`로 실패하고, service lifecycle은 `failed`로 이동하며, readiness/status snapshot은 provider를 not ready로 보고하고, 이미 해석된 factory 소유 transport는 오류를 다시 던지기 전에 닫습니다. 그 cleanup이 진행 중일 때 shutdown이 시작되면 두 호출자는 같은 close 작업을 기다립니다.
- `SlackService.createPlatformStatusSnapshot()`은 bootstrap 검증 요청 여부를 health/readiness tooling이 확인할 수 있도록 `verifiedOnModuleInit`을 포함합니다.
