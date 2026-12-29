# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Core

- `SlackModule.forRoot(options)` / `SlackModule.forRootAsync(options)`
- `SlackModuleOptions`
- `SlackAsyncModuleOptions`
- `SlackService`
- `SlackService.send(message, options)`
- `SlackService.sendMany(messages, options)`
- `SlackService.sendNotification(notification, options)`
- `SlackService.createPlatformStatusSnapshot()`
- `SlackChannel`
- `SLACK_CHANNEL`

### Service and result contracts

- `SlackSendOptions`
- `SlackSendManyOptions`
- `SlackSendResult`
- `SlackSendBatchResult`
- `SlackSendFailure`

### Contracts and helpers

- `SlackMessage`
- `NormalizedSlackMessage`
- `SlackNotificationPayload`
- `SlackNotificationDispatchRequest`
- `SlackBlock`
- `SlackAttachment`
- `SlackTransport`
- `SlackTransportFactory`
- `SlackTransportContext`
- `SlackTransportReceipt`
- `SlackFetchLike`
- `SlackFetchResponse`
- `SlackWebhookTransportOptions`
- `createSlackWebhookTransport(options)`
- `SlackTemplateRenderer`
- `SlackTemplateRenderInput`
- `SlackTemplateRenderResult`

### Status and errors

- `createSlackPlatformStatusSnapshot(...)`
- `SlackPlatformStatusSnapshot`
- `SlackLifecycleState`
- `SlackStatusAdapterInput`
- `SlackConfigurationError`
- `SlackLifecycleError`: thrown by lifecycle-gated delivery before readiness, after initialization failure, or during shutdown, plus transport factory, verification, and owned-resource cleanup failures. Catch this error when sends can race with bootstrap or application teardown.
- `SlackMessageValidationError`: thrown when a direct message has no Slack-visible `text`, `blocks`, or `attachments`, or when one notification dispatch resolves multiple Slack recipients and should be split with `sendMany(...)`.
- `SlackTransportError`
