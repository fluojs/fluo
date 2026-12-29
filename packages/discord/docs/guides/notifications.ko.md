# `@fluojs/notifications`와의 통합

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./notifications.md)

`DISCORD_CHANNEL`을 `NotificationsModule.forRootAsync(...)`에 주입하여, Discord 전용 payload 필드와 recipient-to-thread 해석 규칙이 모두 `@fluojs/discord` 안에만 남도록 구성합니다.

```typescript
import { Module } from '@fluojs/core';
import { NotificationsModule } from '@fluojs/notifications';
import {
  DISCORD_CHANNEL,
  DiscordModule,
  createDiscordWebhookTransport,
} from '@fluojs/discord';

@Module({
  imports: [
    DiscordModule.forRoot({
      transport: createDiscordWebhookTransport({
        fetch: globalThis.fetch.bind(globalThis),
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      }),
    }),
    NotificationsModule.forRootAsync({
      inject: [DISCORD_CHANNEL],
      useFactory: (channel) => ({
        channels: [channel],
      }),
    }),
  ],
})
export class AppModule {}
```

지원하는 notification payload 필드:

- `content`, `embeds`, `components`, `attachments`
- `allowedMentions`, `username`, `avatarUrl`, `tts`
- `threadName`, `flags`, `poll`, `metadata`

Behavioral contract 메모:

- `DiscordService.sendNotification(...)`은 `recipients` 각 항목의 앞뒤 공백을 제거하고 빈 항목을 제외합니다. 남은 항목이 둘 이상이면 `DiscordMessageValidationError`로 거부합니다. 하나만 남으면 그 값이 `defaultThreadId`보다 우선하며, 아무것도 남지 않으면 설정된 `defaultThreadId`를 사용합니다.
- 남은 수신자와 기본 thread가 모두 없으면 유효한 메시지는 `threadId`가 지정되지 않은 상태로 설정된 transport에 전달됩니다. 내장 webhook transport는 이 메시지에 `thread_id` 쿼리 파라미터를 새로 추가하지 않습니다.
- notification metadata는 payload metadata, dispatch metadata, template/subject marker를 합쳐 구성됩니다. 중복 key에서는 dispatch metadata가 payload metadata를 덮어쓰고, 최종 `subject` / `template` marker가 둘 모두를 덮어씁니다. `template`은 renderer가 구성된 경우에만 렌더링됩니다.
- Template rendering은 서비스가 ready일 때만 시작합니다. Render input에는 `signal`이 포함되므로 renderer는 transport delivery 전에 caller-cancelled 작업을 중단할 수 있습니다.
- 여러 Discord thread로 fan-out이 필요한 notification workflow라면 thread별 concrete Discord message를 만들어 `DiscordService.sendMany(...)`로 보내거나 별도 notification dispatch를 실행해야 합니다. 하나의 notification dispatch는 multi-recipient fan-out을 암묵적으로 확장하지 않습니다.

## payload override를 사용하는 template rendering

Notification template에서 재사용 가능한 Discord content, embed, component를 생성하려면 `DiscordTemplateRenderer`를 등록합니다. 같은 module registration에 transport를 설정하고 `@fluojs/notifications`를 통해 `template` key를 dispatch하세요.

```typescript
import type { DiscordTemplateRenderer } from '@fluojs/discord';

const renderer: DiscordTemplateRenderer = {
  render(input) {
    return {
      content: `Order ${String(input.payload.orderId)} was received.`,
      embeds: [
        {
          description: input.subject,
          title: 'New order',
        },
      ],
    };
  },
};

DiscordModule.forRoot({
  renderer,
  transport: createDiscordWebhookTransport({
    fetch: runtime.fetch,
    webhookUrl: config.discordWebhookUrl,
  }),
});

await notifications.dispatch({
  channel: 'discord',
  locale: 'en',
  metadata: { source: 'orders' },
  payload: {
    content: 'Order #123 is ready for review.',
    orderId: '123',
  },
  subject: 'New order received',
  template: 'orders.received',
});
```

`DiscordService.sendNotification(...)`은 `template`과 `renderer`가 모두 있을 때만 renderer를 호출합니다. Renderer는 `{ template, payload, subject, locale, metadata, signal }`을 받습니다. 명시적인 `payload.content`, `payload.embeds`, `payload.components` 값은 대응하는 rendered 값보다 우선합니다. `payload.content`가 `undefined`이면 rendered content, `subject` 순서로 fallback합니다. 따라서 renderer나 transport 설정을 교체하지 않고도 호출자가 template 결과의 일부를 override할 수 있습니다.
