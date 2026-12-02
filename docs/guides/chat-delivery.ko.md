# Slack과 Discord 알림 전송

[English](./chat-delivery.md)

Async registration은 `SlackModule.forRootAsync({ inject, useFactory, global? })`를 지원합니다. Factory 의존성을 명시적으로 전달하세요. NestJS `imports`, `useClass`, `useExisting`은 이를 해석하지 않습니다. `global?: boolean`은 가시성을 지정할 뿐 multi-client registry를 만들지 않으며 `isGlobal`로 대체할 수 없습니다. `verifyOnModuleInit`은 부트스트랩 때 transport를 검사합니다. `SlackTemplateRenderer`는 전송 전에 알림 payload로 template을 렌더링합니다.

Discord에는 private `createDiscordProviders(...)`, `DISCORD_OPTIONS`, `NormalizedDiscordModuleOptions`가 아닌 공개 `DiscordModule` facade를 사용하세요. `DiscordService`를 주입한 provider는 준비한 메시지를 `await this.discord.send(message)`로 보낼 수 있습니다. 준비 상태는 `DiscordService.createPlatformStatusSnapshot()`으로 확인합니다.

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
