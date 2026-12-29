# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Core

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

Compose applications through `DiscordModule` and integrate notifications through `DISCORD_CHANNEL` plus the exported transport contracts.

The package intentionally keeps `createDiscordProviders(...)`, `DISCORD_OPTIONS`, and `NormalizedDiscordModuleOptions` out of the public root barrel. If a migration previously customized NestJS internals or provider tokens, wrap `DiscordModule.forRoot(...)` / `forRootAsync(...)` in an app-owned module instead of importing private helpers.

### Contracts and helpers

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

### Status and errors

- `DiscordService.createPlatformStatusSnapshot()`
- `createDiscordPlatformStatusSnapshot(...)`
- `DiscordLifecycleState`
- `DiscordPlatformStatusSnapshot`
- `DiscordStatusAdapterInput`
- `DiscordConfigurationError`
- `DiscordMessageValidationError`
- `DiscordTransportError`
