# Slack and Discord delivery

[한국어](./chat-delivery.ko.md)

Async registration supports `SlackModule.forRootAsync({ inject, useFactory, global? })`. Supply factory dependencies explicitly; NestJS `imports`, `useClass`, and `useExisting` do not resolve them. `global?: boolean` controls visibility, not a multi-client registry; do not substitute `isGlobal`. `verifyOnModuleInit` checks the transport on bootstrap. A `SlackTemplateRenderer` renders a template using the notification payload before delivery.

With Discord, use the public `DiscordModule` facade rather than private `createDiscordProviders(...)`, `DISCORD_OPTIONS` or `NormalizedDiscordModuleOptions`. A provider with an injected `DiscordService` can send a prepared message with `await this.discord.send(message)`. Inspect readiness via `DiscordService.createPlatformStatusSnapshot()`:

```ts
const slackStatus = slackService.createPlatformStatusSnapshot();
if (slackStatus.readiness.status !== 'ready') {
  metrics.increment('notifications.slack.offline');
}
const discordStatus = discordService.createPlatformStatusSnapshot();
if (discordStatus.readiness.status !== 'ready') {
  metrics.increment('notifications.discord.offline');
}
```
