# Email delivery and transport ownership

[한국어](./email-delivery.ko.md)

## Choose the transport at bootstrap

<!-- fluo-email-nestjs-learning-path: registration=injected-factory;transport-ownership=explicit;delivery=direct-and-template -->

Use `EmailModule.forRootAsync({ inject, useFactory })` when the transport depends on application providers. Register those dependencies first. This is not NestJS dynamic-module discovery. The application owns portable transports; the email module owns a Node transport it constructs through its factory. An existing Nodemailer transporter remains caller-owned.

Use `EmailService.send(...)` for an already rendered message. Use `sendNotification(...)` for template-backed delivery. An explicit notification subject takes precedence over a rendered subject, payload text and HTML take precedence over their rendered counterparts, and an explicit destination takes precedence over notification recipients. Registration does not validate delivery to a live SMTP server.

## Batch notifications

Pass application-owned `NotificationChannel` instances in `channels` to `NotificationsModule.forRoot(...)` or resolve them with `forRootAsync`; there is no automatic provider discovery. Set `global: false` for module-local visibility. `dispatchMany(...)` returns a `NotificationDispatchBatchResult`; event sinks receive separate immutable event snapshots. A queue operation without a configured queue fails with `NotificationQueueNotConfiguredError`. Use `NotificationsService.createPlatformStatusSnapshot()` or `createNotificationsPlatformStatusSnapshot(...)` to inspect queue and event-bus integration status, not as proof of message delivery.

See the [Email README](../../packages/email/README.md) for setup. Guides: [registration](../../packages/email/docs/guides/registration.md) · [renderer examples](../../packages/email/docs/guides/templates.md).
