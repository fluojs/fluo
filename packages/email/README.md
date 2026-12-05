# @fluojs/email

For the framework-owned [delivery and transport ownership guide](../../docs/guides/email-delivery.md), see the repository Docs.

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Transport-agnostic email delivery core for fluo. It provides a Nest-like module API, an injectable `EmailService` for standalone usage, and a first-party channel/queue adapter pair for `@fluojs/notifications` integration without hard-coding any runtime-specific transport.

Applications using the retired Deno adapter should migrate their application host with the [Deno migration guide](../../docs/getting-started/migrate-from-deno.md). Check the per-transport runtime requirements below when choosing the replacement host.

## Table of Contents

- [Installation](#installation)
- [When to Use](#when-to-use)
- [Quick Start](#quick-start)
- [Common Patterns](#common-patterns)
  - [Registration scope and async factories](#registration-scope-and-async-factories)
  - [NestJS mailer migration](#nestjs-mailer-migration)
  - [Node-only SMTP with `@fluojs/email/node`](#node-only-smtp-with-fluojs-email-node)
  - [Standalone delivery with `EmailService`](#standalone-delivery-with-emailservice)
  - [Integration with `@fluojs/notifications`](#integration-with-fluojs-notifications)
  - [Template renderer setup](#template-renderer-setup)
  - [Queue-backed bulk delivery](#queue-backed-bulk-delivery)
  - [Intentional limitations](#intentional-limitations)
- [Public API Overview](#public-api-overview)
- [Runtime-Specific and Integration Subpaths](#runtime-specific-and-integration-subpaths)
- [Related Packages](#related-packages)
- [Example Sources](#example-sources)

## Installation

```bash
npm install @fluojs/email
```

Install `@fluojs/notifications` and `@fluojs/queue` only when you want the built-in notifications channel and queue worker integration.

```bash
npm install @fluojs/notifications @fluojs/queue
```

Install `nodemailer` only when you use the explicit `@fluojs/email/node` subpath for Node-only SMTP delivery. Nodemailer 10 bundles its declarations; the existing `@types/nodemailer` peer remains optional.

```bash
npm install @fluojs/email nodemailer@^10.0.9
```

Node-specific SMTP delivery is available from the explicit `@fluojs/email/node` subpath. Queue-backed notifications integration is available from `@fluojs/email/queue`, and `@fluojs/queue` is declared as an optional peer for that subpath. The root `@fluojs/email` entrypoint stays transport-agnostic so Bun, Deno, Cloudflare, and custom HTTP transports do not inherit Node-only or queue-specific behavior.

Migration: `@fluojs/email/node` now requires Nodemailer `^10.0.9`; Nodemailer 9.x support from `@fluojs/email` 3.0.3 is removed because it remains affected by the addressed security advisories. Upgrade the peer and refresh your lockfile before adopting this major release. Nodemailer 10 requires Node.js 20 or newer, uses ESM/CommonJS builds, and provides bundled declarations. The fluo `create(...)` / `createFactory(...)` API, explicit SMTP options, receipt fields, and transporter ownership are unchanged. Validate provider-specific SMTP options against Nodemailer 10; existing caller-owned transporters must also use the supported peer. Transport-agnostic root consumers do not need to install Nodemailer.

TypeScript Node consumers need `@types/node` (`npm install -D @types/node`) and must include `"types": ["node"]` in `compilerOptions` when automatic ambient type inclusion is disabled, including TypeScript 6. Keep `strict: true` and `skipLibCheck: false`; Nodemailer 10's bundled declarations do not replace the Node platform declarations.

## When to Use

- When you want one package that can send email directly and also plug into `@fluojs/notifications`.
- When transport choice must stay explicit and portable across Node, Bun, and Cloudflare-compatible application boundaries. Existing Deno compositions are deprecated migration paths, not new deployment choices. Follow the [Deno migration guide](../../docs/getting-started/migrate-from-deno.md).
- When email transport resources must participate in application bootstrap/shutdown without the core package assuming a specific runtime.
- When bulk notification delivery should enqueue email work through `@fluojs/queue` instead of blocking request paths.

## Quick Start

These module/service fragments belong in an existing app. `ExampleTransport` illustrates the result shape but does not send mail. Replace it with a real transport for production and register `WelcomeService` in the application module's `providers`. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for startup and decorator configuration.

### Register the module

```typescript
import { Module } from '@fluojs/core';
import { EmailModule, type EmailTransport } from '@fluojs/email';

class ExampleTransport implements EmailTransport {
  async send(message) {
    return {
      accepted: message.to.map((entry) => entry.address),
      messageId: crypto.randomUUID(),
      pending: [],
      rejected: [],
    };
  }
}

@Module({
  imports: [
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        kind: 'example-http-transport',
        create: async () => new ExampleTransport(),
      },
    }),
  ],
})
export class AppModule {}
```

### Send mail directly

```typescript
import { Inject } from '@fluojs/core';
import { EmailService } from '@fluojs/email';

@Inject(EmailService)
export class WelcomeService {
  constructor(private readonly email: EmailService) {}

  async sendWelcome(address: string) {
    await this.email.send({
      to: [address],
      subject: 'Welcome to fluo',
      text: 'Your account is ready.',
    });
  }
}
```

The root `@fluojs/email` surface is intentionally module-first. Register email delivery through `EmailModule.forRoot(...)` or `EmailModule.forRootAsync(...)`.

## Common Patterns

### Registration scope and async factories

`EmailModule.forRoot(...)` and `EmailModule.forRootAsync(...)` return a global module by default. After one import, the exported `EmailService`, `EmailChannel`, and `EMAIL_CHANNEL` providers are visible to the application module graph. Pass `global: false` only when email providers should stay visible to modules that explicitly import the returned module.

Async registration intentionally uses fluo's explicit factory shape:

```typescript
EmailModule.forRootAsync({
  global: false,
  inject: [ConfigService],
  useFactory: (config) => ({
    defaultFrom: config.mail.from,
    transport: {
      kind: config.mail.transportKind,
      create: () => config.mail.transport,
      ownsResources: false,
    },
  }),
});
```

`global` belongs on the top-level `forRootAsync(...)` options object, not in the factory result. The supported async registration shape is `inject` plus `useFactory`; NestJS dynamic-module forms such as `imports`, `useClass`, and `useExisting` are not part of the `@fluojs/email` contract. Register dependencies in the surrounding application module graph first, then list the tokens the factory needs in `inject`.

### NestJS mailer migration

<!-- fluo-email-nestjs-migration: async=injected-factory->supported;async-negative=imports->unsupported,useClass->unsupported,useExisting->unsupported;ownership=portable->application,node-factory->email-module,nodemailer->caller;delivery=direct->pre-rendered,template->rendered;precedence=notification.subject->rendered.subject,payload.text->rendered.text,payload.html->rendered.html,payload.to->notification.recipients;api=EmailModule.forRootAsync,inject,useFactory,global: false,EmailTransport,NodemailerEmailTransport.createFactory(...),NodemailerEmailTransport.create(...),EmailService.send(...),EmailService.sendNotification(...),payload.templateData -->

For the complete NestJS migration path, start with the [migration map](../../docs/getting-started/migrate-from-nestjs.md#email-transport-ownership-and-delivery-migration). Choose one explicit transport boundary: an application-owned portable `EmailTransport` / `EmailTransportFactory`, the factory-owned Node SMTP transport created by `NodemailerEmailTransport.createFactory(...)`, or `NodemailerEmailTransport.create(...)` around an existing caller-owned Nodemailer transporter (via `NodemailerEmailTransport.create({ transporter })`). The existing-transporter wrapper does not transfer shutdown ownership to `EmailService`.

Replace a pre-rendered `MailerService.sendMail(...)` call with `EmailService.send(...)`; its `EmailMessage` carries delivery fields, not template fields. For template-backed delivery, call `EmailService.sendNotification(...)` with a template key and renderer-specific `payload.templateData`. The renderer runs only when both `template` and a module renderer are present; its output is fallback content, so notification `subject` and payload `text` / `html` remain authoritative.

Do not migrate NestJS `imports`, `useClass`, `useExisting`, `MailerService` compatibility, or implicit transport discovery. Resolve dependencies in the application module graph, then use `EmailModule.forRootAsync({ inject, useFactory, global: false })` when opting into module-local visibility.

### Node-only SMTP with `@fluojs/email/node`

Use the dedicated Node subpath when you want first-party Nodemailer/SMTP delivery without weakening the runtime-portable root package contract.

```typescript
import { Module } from '@fluojs/core';
import { EmailModule } from '@fluojs/email';
import { NodemailerEmailTransport } from '@fluojs/email/node';

@Module({
  imports: [
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: NodemailerEmailTransport.createFactory({
        smtp: {
          auth: {
            pass: 'smtp-password',
            user: 'smtp-user',
          },
          host: 'smtp.example.com',
          port: 587,
          secure: false,
        },
      }),
      verifyOnModuleInit: true,
    }),
  ],
})
export class AppModule {}
```

Behavioral contract notes:

- `NodemailerEmailTransport.createFactory(...)` is Node-only and is exported exclusively from `@fluojs/email/node`.
- The factory owns the Nodemailer transporter it creates, so `EmailService` can verify it on bootstrap and close it during shutdown.
- `NodemailerEmailTransport.create(...)` wraps an existing Nodemailer transporter without transferring resource ownership.
- Nodemailer display-name addresses are forwarded as structured address objects and reject newline characters before provider handoff.
- SMTP credentials still enter through explicit options or DI. Neither the root package nor the Node subpath reads `process.env` directly.

### Standalone delivery with `EmailService`

Use `EmailService` when your application wants direct email delivery without going through the notifications foundation.

```typescript
EmailModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config) => ({
    defaultFrom: config.mail.from,
    transport: {
      kind: config.mail.transportKind,
      create: () => config.mail.transport,
      ownsResources: false,
    },
  }),
});
```

Behavioral contract notes:

- `EmailService.send(...)` resolves `defaultFrom` and `defaultReplyTo` before delivery.
- `EmailService.send(...)` rejects blank `to` recipients before handoff so transports never receive an empty delivery target.
- `EmailService.send(...)` normalizes and validates messages before acquiring a lazy transport, so invalid input does not initialize transport resources.
- `EmailService.send(...)` and `EmailService.sendNotification(...)` honor an already-aborted `AbortSignal` before template rendering or transport handoff.
- `EmailService.send(...)` preserves `accepted`, `pending`, and `rejected` recipients separately so partial provider failures stay caller-visible.
- `EmailService.sendMany(...)` is fail-fast by default; pass `continueOnError: true` to collect failures in a batch result.
- `EmailService.createPlatformStatusSnapshot()` exposes lifecycle, readiness, health, and transport ownership details for diagnostics.
- The service initializes the configured transport during module bootstrap and, when `verifyOnModuleInit: true`, delivery waits until bootstrap verification has completed successfully before transport handoff.
- Rejected `forRootAsync(...)` option factories are not memoized permanently; the next provider resolution can retry configuration lookup.
- Once shutdown starts, `EmailService.send(...)` and `EmailService.sendNotification(...)` fail with `EmailLifecycleError` instead of reusing or lazily creating transports; any in-flight factory-owned transport creation is awaited, active transport `verify()` / `send()` calls are drained, and then owned transports are closed by shutdown. Concurrent and repeated shutdown calls share the same completion promise, so an owned transport is closed at most once.
- Transport `verify()` and `close()` provider errors are preserved as the `cause` of lifecycle failures for diagnostics.
- Module options are trimmed and normalized before provider wiring, including sender defaults, notification channel names, and transport factory ownership.
- `EmailModule.forRoot(...)` and `EmailModule.forRootAsync(...)` are global by default. Use `global: false` to opt into module-local visibility.
- `EmailModule.forRootAsync(...)` supports `inject` plus `useFactory` only; NestJS `imports`, `useClass`, and `useExisting` registration shapes must be resolved at the application module boundary before calling the factory.
- The package never reads `process.env` directly. All configuration must enter through explicit options or DI.

### Integration with `@fluojs/notifications`

Inject `EMAIL_CHANNEL` into `NotificationsModule.forRootAsync(...)` so the email package remains the only place that understands email-specific payload fields and template rendering.

```typescript
import { Module } from '@fluojs/core';
import { EmailModule, EMAIL_CHANNEL } from '@fluojs/email';
import { NotificationsModule } from '@fluojs/notifications';

@Module({
  imports: [
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        kind: 'transactional-http',
        create: () => transactionalTransport,
        ownsResources: false,
      },
    }),
    NotificationsModule.forRootAsync({
      inject: [EMAIL_CHANNEL],
      useFactory: (channel) => ({
        channels: [channel],
      }),
    }),
  ],
})
export class AppModule {}
```

Supported notification payload fields:

- `to`, `cc`, `bcc`, `from`, `replyTo`
- `text`, `html`, `attachments`, `headers`, `metadata`
- `templateData` when a renderer is configured on the module

Behavioral contract notes:

- `EmailChannel` treats zero accepted recipients (`accepted.length === 0`) or any `pending`/`rejected` recipients as a failed notification dispatch instead of reporting the delivery as successful.
- `EmailService.sendNotification(...)` merges rendered template output with payload and notification metadata; payload fields override notification fallbacks.
- Template rendering receives notification `payload`, `metadata`, `locale`, `subject`, and `template`; payload `text`, `html`, and notification `subject` override rendered fallbacks.

### Template renderer setup

Pass an `EmailTemplateRenderer` together with the required transport when registering `EmailModule`. This complete Node.js example uses the first-party SMTP factory; on another runtime, keep the renderer and replace only `transport` with an application-owned `EmailTransport` or `EmailTransportFactory`.

```typescript
import { Module } from '@fluojs/core';
import { EmailModule, type EmailTemplateRenderer } from '@fluojs/email';
import { NodemailerEmailTransport } from '@fluojs/email/node';

const renderer: EmailTemplateRenderer = {
  render({ payload, template }) {
    const name = payload.templateData?.name;
    const displayName = typeof name === 'string' ? name : 'customer';

    return {
      html: '<h1>Welcome</h1>',
      subject: template === 'welcome' ? `Welcome, ${displayName}` : template,
      text: `Hello, ${displayName}`,
    };
  },
};

@Module({
  imports: [
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      renderer,
      transport: NodemailerEmailTransport.createFactory({
        smtp: {
          auth: {
            pass: 'smtp-password',
            user: 'smtp-user',
          },
          host: 'smtp.example.com',
          port: 587,
          secure: false,
        },
      }),
      verifyOnModuleInit: true,
    }),
  ],
})
export class AppModule {}
```

Call `EmailService.sendNotification(...)` with a template key and put renderer-specific values under `payload.templateData`. The same request shape works through `NotificationsService.dispatch(...)` after registering `EMAIL_CHANNEL` as shown above.

```typescript
import { Inject } from '@fluojs/core';
import { EmailService } from '@fluojs/email';

@Inject(EmailService)
export class WelcomeEmailService {
  constructor(private readonly email: EmailService) {}

  async sendRenderedWelcome(address: string, name: string) {
    await this.email.sendNotification({
      channel: 'email',
      recipients: [address],
      template: 'welcome',
      payload: {
        templateData: { name },
      },
    });
  }

  async sendWelcomeWithOverrides(address: string, name: string) {
    await this.email.sendNotification({
      channel: 'email',
      recipients: [address],
      subject: 'Your account is ready',
      template: 'welcome',
      payload: {
        html: '<p>Your account is ready.</p>',
        templateData: { name },
        text: 'Use this exact welcome message.',
      },
    });
  }
}
```

The renderer runs only when both `template` and `renderer` are present. Its `subject`, `text`, and `html` are fallbacks: an explicit notification `subject` overrides the rendered subject, while explicit `payload.text` and `payload.html` override rendered bodies. `payload.to` also overrides the notification `recipients` fallback. `templateData` remains inside the opaque payload and is available to the renderer as `payload.templateData`; the email package does not interpret its keys.

### Queue-backed bulk delivery

When `@fluojs/notifications` should offload bulk email delivery to the background, import `QueueModule`, inject the `Queue` facade with `getQueueToken()`, call `createEmailNotificationsQueueAdapter(queue)`, and register `EmailNotificationsQueueWorker` as an application provider. The root `EmailModule` does not register the worker automatically, so applications that never import `@fluojs/email/queue` do not need `@fluojs/queue` at runtime.

Before using this example, make sure `QueueModule.forRoot()` can access an unnamed default Redis client at bootstrap and that the Redis server is reachable. If your app already has an unnamed default `RedisModule.forRoot(...)` registration, reuse it. If that registration is scoped and not visible to Queue, for example with `global: false`, make the same registration accessible through module `imports` and `exports`. Follow the [Queue Quick Start](../queue/README.md#quick-start) to add an unnamed default registration only if the app has none.

```typescript
import { Module } from '@fluojs/core';
import {
  EmailModule,
  EMAIL_CHANNEL,
} from '@fluojs/email';
import { createEmailNotificationsQueueAdapter, EmailNotificationsQueueWorker } from '@fluojs/email/queue';
import { NotificationsModule } from '@fluojs/notifications';
import { getQueueToken, QueueModule } from '@fluojs/queue';

@Module({
  imports: [
    QueueModule.forRoot(),
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        kind: 'bulk-email-api',
        create: () => bulkEmailTransport,
        ownsResources: false,
      },
    }),
    NotificationsModule.forRootAsync({
      inject: [EMAIL_CHANNEL, getQueueToken()],
      useFactory: (channel, queue) => ({
        channels: [channel],
        queue: {
          adapter: createEmailNotificationsQueueAdapter(queue),
          bulkThreshold: 25,
        },
      }),
    }),
  ],
  providers: [EmailNotificationsQueueWorker],
})
export class AppModule {}
```

The built-in queue worker contract uses these defaults:

- `attempts: 3`
- `backoff: { type: 'exponential', delayMs: 1000 }`
- `concurrency: 5`
- `rateLimiter: { max: 50, duration: 1000 }`
- `jobName: 'fluo.email.notification'`

These defaults are exported from `@fluojs/email/queue` as `DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS` so callers can document or mirror them when they build custom queue adapters/workers.

Behavioral contract notes:

- Queue support is opt-in. The root `@fluojs/email` entrypoint and `EmailModule` do not import `@fluojs/queue`, register `EmailNotificationsQueueWorker`, or require queue peer installation.
- `EmailNotificationsQueueWorker` is exported from `@fluojs/email/queue` and must be registered by applications that enable queue-backed delivery.
- The built-in adapter preserves each deterministic `NotificationsQueueJob.id` in the queued email payload and passes it to Queue as `deduplicationKey`; Queue maps it to a BullMQ-safe job id so BullMQ can deduplicate repeated notification dispatch attempts.
- Its notification bulk adapter delegates to Queue's atomic `enqueueMany(...)` seam rather than issuing parallel single-job enqueues, retaining each notification ID as its corresponding entry's `deduplicationKey`.
- Single and bulk enqueue store only the actual `Uint8Array` view of binary attachments in a JSON representation; the worker restores a `Uint8Array` with the same length and bytes before transport handoff. Empty binary attachments, string content, filenames, content types, and attachment order are preserved without mutating caller input. Public attachment input remains `string | Uint8Array`, with no caller pre-encoding required. Existing string-attachment jobs and jobs without attachments continue to work.
- Both producers follow the original notification, payload, attachment-array, and attachment JSON projections before deciding which selected attachment content needs encoding. They do not scan discarded attachments, and native content selected by a projection is encoded even when the raw input has only string content. Each `toJSON` receives its original receiver and JSON key once per occurrence. Existing string and no-attachment JSON behavior is preserved; opaque metadata and template data remain on their original JSON path.
- Only native content remaining in the selected attachment is encoded. Default native attachments retain their public `filename` and `contentType` values, including getters; a custom projection's omitted fields are not restored from the original input. Native `Uint8Array` recognition works across realms and uses its internal typed-array brand and length, ignoring shadowed `byteLength`/`length`, custom iterators, and spoofed symbol tags. Projections must still produce a deliverable email envelope and supported attachment values; invalid shapes are not repaired, and projection errors propagate. The private wire format remains `{ bytes: number[] }`.
- Before deploying, stop existing producers and check for stored legacy binary jobs and decide how to handle them. Operators must recover and re-enqueue those jobs from the original attachments or otherwise resolve them. This fix does not automatically restore binary payloads previously stored as plain objects or migrate the stored queue.
- The worker rejects unsupported legacy numeric-key content and malformed wire payloads with `EmailMessageValidationError` before any transport call. Internal wire content must contain only a `bytes` array of integer values from 0 to 255; `{ bytes: [] }` remains a valid empty attachment. Native `Uint8Array` content takes precedence over any user-defined `bytes` property. Direct `worker.handle({ notification, queuedAt })` calls remain supported without requiring a JSON method on the public job type. When no wire bytes need decoding, the worker passes the original notification and its native/string attachment objects to the channel unchanged, preserving inherited getters.
- Before transport handoff, the worker requires the queued notification channel to exactly match the configured `EmailChannel.channel`. A mismatch fails with `EmailMessageValidationError`, so non-email work cannot reach the email transport.
- The worker reuses `EmailChannel` delivery semantics, so a queued job fails when the underlying transport reports zero accepted recipients or any `pending`/`rejected` recipients. This lets `@fluojs/queue` retry and dead-letter incomplete deliveries instead of acknowledging them as successful jobs.

### Intentional limitations

The email package intentionally does **not**:

- read transport credentials from `process.env`
- ship a built-in SMTP or Nodemailer transport in the shared root package
- configure `QueueModule` or register queue workers automatically
- leak provider-specific option types into `@fluojs/notifications`

These limitations are part of the package contract so transport selection, template strategy, and queue rollout stay explicit at the application boundary.

## Public API Overview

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

## Related Packages

- `@fluojs/notifications`: Shared orchestration layer that consumes `EMAIL_CHANNEL`.
- `@fluojs/queue`: Recommended when bulk email delivery should run in the background.
- `@fluojs/config`: Recommended for resolving transport credentials and sender defaults without direct environment access.
- `nodemailer` and `@types/nodemailer`: The Node-only SMTP implementation and declarations consumed by `@fluojs/email/node`.

## Example Sources

- `packages/email/src/module.test.ts`: Module registration, option normalization, async wiring, lifecycle, and queue-backed notifications examples.
- `packages/email/src/public-surface.test.ts`: Public export and TypeScript contract verification.
- `packages/email/src/node/node.test.ts`: Node-only Nodemailer adapter mapping and lifecycle examples.
- `packages/email/src/status.test.ts`: Health/readiness contract examples.
## Compatible service copies

`EmailService` and `EmailChannel` support compatible-copy class injection; email channel tokens remain isolated.
