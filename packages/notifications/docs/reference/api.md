# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Core

- `NotificationsModule.forRoot(options)` / `NotificationsModule.forRootAsync(options)`
- `NotificationsService`
- `NotificationsService.createPlatformStatusSnapshot()`

### Contracts

- `NotificationDispatchRequest`
- `NotificationDispatchOptions`
- `NotificationDispatchManyOptions`
- `NotificationDispatchResult`
- `NotificationDispatchBatchResult`
- `NotificationDispatchFailure`
- `NotificationDispatchStatus`
- `NotificationChannel`
- `NotificationChannelContext`
- `NotificationChannelDelivery`
- `NotificationPayload`
- `NotificationSnapshot`
- `NotificationSnapshotDate`
- `NotificationSnapshotMap<TKey, TValue>`
- `NotificationSnapshotRegExp`
- `NotificationSnapshotSet<TValue>`
- `NotificationSnapshotUrl`
- `NotificationSnapshotUrlSearchParams`
- `NotificationSnapshotArrayBuffer`
- `NotificationSnapshotArrayBufferView`
- `NotificationsQueueAdapter`
- `NotificationsQueueContext`
- `NotificationsQueueJob`
- `NotificationsQueueOptions`
- `NotificationsModuleOptions`
- `NotificationsAsyncModuleOptions`
- `NotificationsEventsOptions`
- `NotificationsEventPublisher`
- `NotificationLifecycleEvent`
- `NotificationLifecycleEventName`

### Status and errors

- `createNotificationsPlatformStatusSnapshot(...)`
- `NotificationsOperationMode`
- `NotificationsPlatformStatusSnapshot`
- `NotificationsStatusAdapterInput`
- `NotificationsStatusDetails`
- `NotificationsConfigurationError`
- `NotificationChannelNotFoundError`
- `NotificationQueueNotConfiguredError`
- `NotificationQueueResultIntegrityError`

Status snapshots include `readiness`, `health`, `ownership`, and a `details` object for platform diagnostics.
`operationMode`, `dependencies`, `bulkQueueThreshold`, `queueConfigured`, `eventPublisherConfigured`, and `eventPublicationEnabled` live under `details`; they are not top-level snapshot fields. `eventPublisherConfigured` records publisher wiring, while `eventPublicationEnabled` records whether that publisher emits lifecycle events. When a queue adapter is configured, `details.dependencies` includes `notifications.queue-adapter`; when lifecycle events are enabled through an event publisher, it includes `notifications.event-publisher`. A configured publisher with `publishLifecycleEvents: false` remains visible as configured but does not add an active dependency, event-backed operation mode, or external ownership. Active optional integrations mark `ownership.externallyManaged: true` while the foundation package still reports `ownsResources: false` because it does not create, close, or drain concrete queue or event-bus resources.

<!-- notifications-status-contract: health=eventPublisherConfigured;operationMode=eventPublicationEnabled;dependencies=eventPublicationEnabled;externalOwnership=eventPublicationEnabled;configured-but-disabled-no-channels=degraded -->
