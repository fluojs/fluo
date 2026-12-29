# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

### 핵심

- `EmailModule.forRoot(options)` / `EmailModule.forRootAsync(options)`
- `EmailService`
- `EmailService.sendMany(messages, options)`
- `EmailService.sendNotification(notification, options)`
- `EmailService.createPlatformStatusSnapshot()`
- `EmailChannel`
- `EMAIL_CHANNEL`

### 계약과 헬퍼

- `EmailAddress` / `EmailAddressLike`: `EmailService`가 정규화하기 전에 허용하는 구조화 또는 축약 recipient 값입니다.
- `EmailAttachment`: `EmailMessage.attachments`에서 허용되고 설정된 transport로 전달되는 file attachment payload입니다. `filename`, `content`, 선택적 `contentType` 필드를 포함합니다.
- `EmailModuleOptions` / `EmailAsyncModuleOptions`: sender 기본값, renderer, lifecycle 검증, transport factory wiring, 최상위 `global` visibility control, async `inject` + `useFactory` 형태를 포함하는 동기/비동기 모듈 등록 계약입니다.
- `EmailMessage`
- `EmailNotificationDispatchRequest` / `EmailNotificationPayload`: `EmailChannel`이 소비하는 notification channel payload 계약입니다.
- `EmailSendOptions` / `EmailSendManyOptions`: abort signal과 batch failure 수집 같은 per-send 제어 옵션입니다.
- `EmailSendResult` / `EmailSendBatchResult` / `EmailSendFailure`: accepted, pending, rejected, failed message를 보존하는 직접/배치 전달 결과 계약입니다.
- `EmailTransportReceipt`: `EmailSendResult`에 보존되는 transport-level provider receipt입니다.
- `EmailTransport`
- `EmailTransportContext`
- `EmailTransportFactory`
- `EmailTemplateRenderInput`
- `EmailTemplateRenderer`
- `EmailTemplateRenderResult`
- `NormalizedEmailAddressList` / `NormalizedEmailMessage`: typed integration과 테스트를 위해 노출되는 내부 정규화 message shape입니다.

### 통합 서브패스

- `@fluojs/email/queue`: `createEmailNotificationsQueueAdapter(queue)`, `EmailNotificationQueueJob`, `EmailNotificationsQueueWorker`, `DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS`

### 상태 및 에러

- `createEmailPlatformStatusSnapshot(...)`
- `EmailLifecycleState`
- `EmailPlatformStatusSnapshot`
- `EmailStatusAdapterInput`
- `EmailConfigurationError`
- `EmailLifecycleError`: lifecycle로 차단된 전달, transport 초기화 또는 검증, 소유 리소스 shutdown 실패에서 발생합니다. 애플리케이션 teardown과 전송이 경합할 수 있다면 이 에러를 catch하세요.
- `EmailMessageValidationError`

### Node 전용 서브패스

- `NodemailerEmailTransport.create(...)`
- `NodemailerEmailTransport.createFactory(...)`
- `NodemailerEmailTransport`
- `NodemailerTransporter`
- `NodemailerEmailTransportOptions`
- `NodemailerEmailTransportFactoryOptions`

## 런타임 전용 및 통합 서브패스

| 런타임 | 서브패스 | export |
| --- | --- | --- |
| Node.js | `@fluojs/email/node` | `NodemailerEmailTransport.create(...)`, `NodemailerEmailTransport.createFactory(...)`, `NodemailerEmailTransport`, `NodemailerTransporter`, `NodemailerEmailTransportOptions`, `NodemailerEmailTransportFactoryOptions` |

| 관심사 | 서브패스 | export |
| --- | --- | --- |
| queue 기반 notifications 통합 | `@fluojs/email/queue` | `createEmailNotificationsQueueAdapter(queue)`, `EmailNotificationQueueJob`, `EmailNotificationsQueueWorker`, `DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS` |
