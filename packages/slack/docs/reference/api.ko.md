# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

### 핵심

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

### Service와 result 계약

- `SlackSendOptions`
- `SlackSendManyOptions`
- `SlackSendResult`
- `SlackSendBatchResult`
- `SlackSendFailure`

### 계약과 헬퍼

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

### 상태 및 에러

- `createSlackPlatformStatusSnapshot(...)`
- `SlackPlatformStatusSnapshot`
- `SlackLifecycleState`
- `SlackStatusAdapterInput`
- `SlackConfigurationError`
- `SlackLifecycleError`: readiness 전, 초기화 실패 뒤, 또는 shutdown 중 lifecycle로 차단된 전달과 transport factory, verification, 소유 리소스 cleanup 실패에서 발생합니다. bootstrap 또는 애플리케이션 teardown과 전송이 경합할 수 있다면 이 에러를 catch하세요.
- `SlackMessageValidationError`: 직접 메시지에 Slack에서 보이는 `text`, `blocks`, `attachments`가 없거나, 하나의 notification dispatch가 여러 Slack recipient로 해석되어 `sendMany(...)`로 분리해야 할 때 발생합니다.
- `SlackTransportError`
