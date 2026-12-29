# `@fluojs/notifications`와의 통합

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./notifications.md)

`SLACK_CHANNEL`을 `NotificationsModule.forRootAsync(...)`에 주입하여, Slack 전용 payload 필드와 recipient-to-channel 해석 규칙이 모두 `@fluojs/slack` 안에만 남도록 구성합니다.

```typescript
import { Module } from '@fluojs/core';
import { NotificationsModule } from '@fluojs/notifications';
import {
  SLACK_CHANNEL,
  SlackModule,
  createSlackWebhookTransport,
} from '@fluojs/slack';

@Module({
  imports: [
    SlackModule.forRoot({
      transport: createSlackWebhookTransport({
        fetch: globalThis.fetch.bind(globalThis),
        webhookUrl: 'https://hooks.slack.com/services/T000/B000/XXXX',
      }),
    }),
    NotificationsModule.forRootAsync({
      inject: [SLACK_CHANNEL],
      useFactory: (channel) => ({
        channels: [channel],
      }),
    }),
  ],
})
export class AppModule {}
```

지원하는 notification payload 필드:

- `text`, `blocks`, `attachments`
- `threadTs`, `replyBroadcast`
- `username`, `iconEmoji`, `iconUrl`
- `mrkdwn`, `unfurlLinks`, `unfurlMedia`, `metadata`

Behavioral contract 메모:

- 하나의 notification dispatch는 `recipients`의 단일 항목으로 정확히 하나의 Slack 대상지에 매핑됩니다.
- `recipients`가 없으면 `SlackService.sendNotification(...)`는 `defaultChannel`로 폴백합니다.
- notification metadata는 전달 전에 payload metadata, dispatch metadata, subject/template marker를 합쳐 구성됩니다.
- 여러 Slack 대상지로 fan-out이 필요하다면 하나의 multi-recipient dispatch 대신 `sendMany(...)`를 사용해야 합니다.

## Template rendering과 merge precedence

Notification template을 공유 `@fluojs/notifications` envelope에서 Slack 전용 text, blocks, attachments로 변환해야 한다면 `SlackTemplateRenderer`를 제공합니다. `SlackService.sendNotification(...)`은 `notification.template`과 `SlackModuleOptions.renderer`가 모두 있을 때에만 `renderer.render(input)`을 호출합니다. Render input에는 `template`, `payload`, optional `subject`, optional `locale`, optional dispatch `metadata`가 들어갑니다. 호출자가 abort signal을 넘기면 `sendNotification(...)`은 동일한 signal을 optional render-input `signal`로 렌더러에 전달해 렌더러가 진행 중 취소에 협력할 수 있게 합니다. 렌더링 도중 signal이 abort되면 전달은 transport 호출 없이 `AbortError`로 거부됩니다.

```typescript
import type { SlackTemplateRenderer } from '@fluojs/slack';

const renderer: SlackTemplateRenderer = {
  async render(input) {
    return {
      blocks: [
        {
          text: {
            text: `*${String(input.payload.releaseId)}* deployed for ${input.locale ?? 'default'}`,
            type: 'mrkdwn',
          },
          type: 'section',
        },
      ],
      text: input.subject,
    };
  },
};

await notifications.dispatch({
  channel: 'slack',
  locale: 'en',
  metadata: { source: 'ci' },
  payload: {
    metadata: { releaseId: 'rel-42' },
    text: 'Deploy rel-42 finished.',
  },
  recipients: ['#ops'],
  subject: 'Deploy finished',
  template: 'deploy.finished',
});
```

Merge precedence는 결정적입니다.

- `payload.attachments`, `payload.blocks`가 정의되어 있으면 rendered `attachments`, `blocks`보다 우선합니다. 비공백 `payload.text`는 rendered `text`보다 우선합니다.
- Text는 비공백 `payload.text`에서 비공백 rendered `text`, 그리고 비공백 `notification.subject` 순서로 fallback합니다. 빈 문자열 또는 공백 전용 text 값은 미지정으로 취급합니다.
- Metadata는 payload metadata, dispatch metadata, subject marker, template marker 순서로 merge됩니다. 중복 키는 뒤쪽 값이 이기므로, 최종 메시지는 존재하는 dispatch `subject`와 `template` marker를 기록합니다.
- `template`이 없거나 renderer가 등록되지 않았다면 template rendering은 실행되지 않습니다. 이 경우 notification은 payload와 subject만으로 Slack 메시지로 변환됩니다.
