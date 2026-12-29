# Integration with `@fluojs/notifications`

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./notifications.ko.md)

Inject `DISCORD_CHANNEL` into `NotificationsModule.forRootAsync(...)` so the Discord package remains the only place that understands Discord-specific payload fields and recipient-to-thread translation.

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

Supported notification payload fields:

- `content`, `embeds`, `components`, `attachments`
- `allowedMentions`, `username`, `avatarUrl`, `tts`
- `threadName`, `flags`, `poll`, `metadata`

Behavioral contract notes:

- `DiscordService.sendNotification(...)` trims leading and trailing whitespace from each entry in `recipients` and drops empty entries. It rejects two or more remaining entries with `DiscordMessageValidationError`. One remaining entry takes precedence over `defaultThreadId`; if none remain, the service uses `defaultThreadId` when configured.
- If neither a recipient nor a default thread is available, a valid message reaches the configured transport with `threadId` unset. The built-in webhook transport does not add a `thread_id` query parameter for that message.
- Notification metadata is merged from payload metadata, dispatch metadata, and template/subject markers. On duplicate keys, dispatch metadata overrides payload metadata, and final `subject` / `template` markers override both. `template` is rendered only when a renderer is configured.
- Template rendering starts only while the service is ready. The render input includes `signal`, so renderers can stop caller-cancelled work before transport delivery.
- If a notification workflow needs fan-out across multiple Discord threads, create one concrete Discord message per thread with `DiscordService.sendMany(...)` or issue separate notification dispatches; a single notification dispatch never expands multi-recipient fan-out implicitly.

## Template rendering with payload overrides

Register a `DiscordTemplateRenderer` when notification templates should produce reusable Discord content, embeds, or components. Keep transport setup in the same module registration and dispatch a `template` key through `@fluojs/notifications`.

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

`DiscordService.sendNotification(...)` calls the renderer only when both `template` and `renderer` are present. The renderer receives `{ template, payload, subject, locale, metadata, signal }`. Explicit `payload.content`, `payload.embeds`, and `payload.components` values take precedence over the corresponding rendered values; when `payload.content` is `undefined`, content falls back to rendered content and then to `subject`. This lets callers override one template result without replacing the renderer or transport configuration.
