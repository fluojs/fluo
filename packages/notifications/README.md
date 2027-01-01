# @fluojs/notifications

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

This shared runtime package omits `engines.node` to avoid imposing a Node installation gate on Bun/Workers consumers. Feature and Node version support remain governed by the [runtime policy](../../docs/reference/node-support.md#portable-package-boundaries).

Node.js support is `^24.11.0 || ^26.0.0`. See [Node.js support and migration](../../docs/reference/node-support.md) before upgrading.

Channel-agnostic notification orchestration for fluo. It freezes the shared contract for notification channels, provides explicit module registration with familiar dynamic-module ergonomics, and exposes optional queue-backed delivery and lifecycle event publication seams.

<a id="when-to-use"></a>

## Overview

- When you want one shared dispatch contract for multiple notification channels without coupling sibling packages to each other.
- When application code should depend on `NotificationsService` instead of provider-specific SDKs or transport details.
- When bulk delivery may need to be offloaded to a queue, but direct in-process dispatch should still remain available.
- When notification lifecycle events (requested, queued, delivered, failed) should be observable through an event publication seam.

## Installation

```bash
npm install @fluojs/notifications
```

## Quick Start

These channel/module/service fragments belong in an existing app. The example `emailChannel` only logs to the console; it does not send mail. Replace it with a real channel and register `WelcomeService` in the application module's `providers`. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for startup and decorator configuration.

### 1. Register the foundation module

Register notifications with `NotificationsModule.forRoot(...)` or `NotificationsModule.forRootAsync(...)` by passing explicit `NotificationChannel` values in `channels`.

```typescript
import { Module } from '@fluojs/core';
import {
  NotificationsModule,
  type NotificationChannel,
} from '@fluojs/notifications';

const emailChannel: NotificationChannel = {
  channel: 'email',
  async send(notification) {
    console.log('sending email', notification.subject, notification.payload);

    return {
      externalId: 'email-123',
      metadata: { provider: 'demo-email' },
    };
  },
};

@Module({
  imports: [
    NotificationsModule.forRoot({
      channels: [emailChannel],
    }),
  ],
})
export class AppModule {}
```

### 2. Inject `NotificationsService`

```typescript
import { Inject } from '@fluojs/core';
import { NotificationsService } from '@fluojs/notifications';

@Inject(NotificationsService)
export class WelcomeService {
  constructor(private readonly notifications: NotificationsService) {}

  async sendWelcomeEmail(userId: string, email: string) {
    await this.notifications.dispatch({
      channel: 'email',
      recipients: [email],
      subject: 'Welcome to fluo',
      payload: {
        template: 'welcome-email',
        userId,
      },
    });
  }
}
```

`NotificationsModule.forRoot(...)` and `NotificationsModule.forRootAsync(...)` export `NotificationsService` as a global provider by default. Set `global: false` when this service should stay visible only to the module that imports the notifications module. Application services should inject `NotificationsService` with fluo's class-level `@Inject(...)` decorator and call `dispatch(...)` or `dispatchMany(...)`.

Migration boundary: channel registration is value-based, not metadata-based. Do not rely on NestJS provider discovery, `@Injectable()` metadata, or `emitDecoratorMetadata` to register channels. Build `NotificationChannel` objects in application code or return them from `NotificationsModule.forRootAsync({ inject, useFactory, global? })`, then pass them through the `channels` option.

## Core APIs

`NotificationsModule.forRoot` · `NotificationsService` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

The service is global by default. Use `global: false` for module-local access.

## Compatible service copies

`NotificationsService` supports compatible-copy class injection; channels and options remain isolated registrations.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="queue-backed-bulk-delivery"></a>[Queue-backed bulk delivery](./docs/guides/bulk-delivery.md)
- <a id="intentional-limitations"></a>[Intentional limitations](./docs/reference/limitations.md)
- <a id="public-api-overview"></a><a id="core"></a><a id="contracts"></a><a id="status-and-errors"></a>[Public API](./docs/reference/api.md)
- <a id="lifecycle-publication-through-an-event-publisher"></a><a id="lifecycle-built-in-representations"></a>[Lifecycle publication through an event publisher](./docs/concepts/lifecycle.md)
- [Lifecycle snapshots](./docs/lifecycle-snapshots.md)

## Related Packages

- `@fluojs/queue`: Recommended when bulk notification delivery should run in the background.
- `@fluojs/event-bus`: Recommended when notification lifecycle events should be published to the wider app.
- `@fluojs/config`: Recommended for passing provider configuration into `forRootAsync()` without direct environment access.

<a id="example-sources"></a>

## Examples

- `packages/notifications/src/module.test.ts`: Module registration, async wiring, queue seam, and tolerant bulk dispatch examples.
- `packages/notifications/src/public-surface.test.ts`: Public contract verification for root exports and TypeScript-only types.
- `packages/notifications/src/status.test.ts`: Health/readiness contract examples.
