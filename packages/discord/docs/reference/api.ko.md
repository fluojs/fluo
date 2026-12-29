# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

### 핵심

- `DiscordModule.forRoot(options)` / `DiscordModule.forRootAsync(options)`
- `DiscordModuleOptions`
- `DiscordAsyncModuleOptions`
- `DiscordService`
- `DiscordService.send(message, options)`
- `DiscordService.sendMany(messages, options)`
- `DiscordService.sendNotification(notification, options)`
- `DiscordService.createPlatformStatusSnapshot()`
- `DiscordChannel`
- `DISCORD_CHANNEL`

애플리케이션 구성은 `DiscordModule`로, notifications 연동은 `DISCORD_CHANNEL`과 export된 transport 계약으로 조합합니다.

이 패키지는 `createDiscordProviders(...)`, `DISCORD_OPTIONS`, `NormalizedDiscordModuleOptions`를 public root barrel에 의도적으로 노출하지 않습니다. 기존 migration이 NestJS 내부 provider token이나 custom provider seam을 바꾸고 있었다면 private helper를 import하지 말고 `DiscordModule.forRoot(...)` / `forRootAsync(...)`를 감싸는 app-owned module을 구성하세요.

### 계약과 헬퍼

- `DiscordMessage`
- `NormalizedDiscordMessage`
- `DiscordWebhookRetryOptions`
- `DiscordWebhookTransportOptions`
- `DiscordFetchLike`
- `DiscordFetchResponse`
- `DiscordSendResult`
- `DiscordSendOptions`
- `DiscordSendManyOptions`
- `DiscordSendBatchResult`
- `DiscordSendFailure`
- `DiscordNotificationPayload`
- `DiscordNotificationDispatchRequest`
- `DiscordAllowedMentions`
- `DiscordAttachment`
- `DiscordComponent`
- `DiscordEmbed`
- `DiscordPoll`
- `DiscordTransport`
- `DiscordTransportContext`
- `DiscordTransportFactory`
- `DiscordTransportReceipt`
- `DiscordTemplateRenderInput`
- `DiscordTemplateRenderResult`
- `DiscordTemplateRenderer`
- `createDiscordWebhookTransport(options)`

### 상태 및 에러

- `DiscordService.createPlatformStatusSnapshot()`
- `createDiscordPlatformStatusSnapshot(...)`
- `DiscordLifecycleState`
- `DiscordPlatformStatusSnapshot`
- `DiscordStatusAdapterInput`
- `DiscordConfigurationError`
- `DiscordMessageValidationError`
- `DiscordTransportError`
