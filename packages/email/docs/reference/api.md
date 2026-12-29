# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Core

- `EmailModule.forRoot(options)` / `EmailModule.forRootAsync(options)`
- `EmailService`
- `EmailService.sendMany(messages, options)`
- `EmailService.sendNotification(notification, options)`
- `EmailService.createPlatformStatusSnapshot()`
- `EmailChannel`
- `EMAIL_CHANNEL`

### Contracts and helpers

- `EmailAddress` / `EmailAddressLike`: Structured or shorthand recipient values accepted by `EmailService` before normalization.
- `EmailAttachment`: File attachment payload accepted on `EmailMessage.attachments` and forwarded to the configured transport with `filename`, `content`, and optional `contentType` fields.
- `EmailModuleOptions` / `EmailAsyncModuleOptions`: Synchronous and async module registration contracts, including sender defaults, renderer, lifecycle verification, transport factory wiring, top-level `global` visibility control, and the async `inject` + `useFactory` shape.
- `EmailMessage`
- `EmailNotificationDispatchRequest` / `EmailNotificationPayload`: Notification channel payload contracts consumed by `EmailChannel`.
- `EmailSendOptions` / `EmailSendManyOptions`: Per-send controls such as abort signals and batch failure collection.
- `EmailSendResult` / `EmailSendBatchResult` / `EmailSendFailure`: Direct and batch delivery result contracts that preserve accepted, pending, rejected, and failed messages.
- `EmailTransportReceipt`: Transport-level provider receipt preserved by `EmailSendResult`.
- `EmailTransport`
- `EmailTransportContext`
- `EmailTransportFactory`
- `EmailTemplateRenderInput`
- `EmailTemplateRenderer`
- `EmailTemplateRenderResult`
- `NormalizedEmailAddressList` / `NormalizedEmailMessage`: Internal-normalized message shapes exposed for typed integrations and tests.

### Integration subpaths

- `@fluojs/email/queue`: `createEmailNotificationsQueueAdapter(queue)`, `EmailNotificationQueueJob`, `EmailNotificationsQueueWorker`, `DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS`

### Status and errors

- `createEmailPlatformStatusSnapshot(...)`
- `EmailLifecycleState`
- `EmailPlatformStatusSnapshot`
- `EmailStatusAdapterInput`
- `EmailConfigurationError`
- `EmailLifecycleError`: thrown by lifecycle-gated delivery, transport initialization or verification, and owned-resource shutdown failures. Catch this error when sends can race with application teardown.
- `EmailMessageValidationError`

### Node-only subpath

- `NodemailerEmailTransport.create(...)`
- `NodemailerEmailTransport.createFactory(...)`
- `NodemailerEmailTransport`
- `NodemailerTransporter`
- `NodemailerEmailTransportOptions`
- `NodemailerEmailTransportFactoryOptions`

## Runtime-Specific and Integration Subpaths

| Runtime | Subpath | Exports |
| --- | --- | --- |
| Node.js | `@fluojs/email/node` | `NodemailerEmailTransport.create(...)`, `NodemailerEmailTransport.createFactory(...)`, `NodemailerEmailTransport`, `NodemailerTransporter`, `NodemailerEmailTransportOptions`, `NodemailerEmailTransportFactoryOptions` |

| Concern | Subpath | Exports |
| --- | --- | --- |
| Queue-backed notifications integration | `@fluojs/email/queue` | `createEmailNotificationsQueueAdapter(queue)`, `EmailNotificationQueueJob`, `EmailNotificationsQueueWorker`, `DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS` |
