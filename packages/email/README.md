# @fluojs/email

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

See [Email delivery and transport ownership](../../docs/guides/email-delivery.md) to choose a transport and determine who closes it.

Transport-agnostic email delivery core for fluo. It provides a Nest-like module API, an injectable `EmailService` for standalone usage, and a first-party channel/queue adapter pair for `@fluojs/notifications` integration without hard-coding any runtime-specific transport.

Applications using the retired Deno adapter should migrate their application host with the [Deno migration guide](../../docs/getting-started/migrate-from-deno.md). Check the [transport runtime requirements](./docs/reference/api.md) when choosing the replacement host.

<a id="when-to-use"></a>

## Overview

- When you want one package that can send email directly and also plug into `@fluojs/notifications`.
- When transport choice must stay explicit and portable across Node, Bun, and Cloudflare-compatible application boundaries. Existing Deno compositions are deprecated migration paths, not new deployment choices. Follow the [Deno migration guide](../../docs/getting-started/migrate-from-deno.md).
- When email transport resources must participate in application bootstrap/shutdown without the core package assuming a specific runtime.
- When bulk notification delivery should enqueue email work through `@fluojs/queue` instead of blocking request paths.

## Installation

On Node.js, the [supported range](../../docs/reference/node-support.md) is `^24.11.0 || ^26.0.0`. There is no package-wide `engines.node` installation gate.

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

## Core APIs

`EmailModule.forRoot` · `EmailModule.forRootAsync` · `EmailService.sendMany` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Registration is global by default. Use `global: false` to limit visibility to importing modules.

## Compatible service copies

`EmailService` and `EmailChannel` support compatible-copy class injection; email channel tokens remain isolated.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="registration-scope-and-async-factories"></a>[Registration scope and async factories](./docs/guides/registration.md)
- <a id="nestjs-mailer-migration"></a>[NestJS mailer migration](./docs/guides/nestjs-migration.md)
- <a id="node-only-smtp-with-fluojsemailnode"></a>[Node-only SMTP with `@fluojs/email/node`](./docs/guides/smtp.md)
- <a id="standalone-delivery-with-emailservice"></a>[Standalone delivery with `EmailService`](./docs/guides/delivery.md)
- <a id="integration-with-fluojsnotifications"></a>[Integration with `@fluojs/notifications`](./docs/guides/notifications.md)
- <a id="template-renderer-setup"></a>[Template renderer setup](./docs/guides/templates.md)
- <a id="queue-backed-bulk-delivery"></a>[Queue-backed bulk delivery](./docs/guides/bulk-delivery.md)
- <a id="intentional-limitations"></a>[Intentional limitations](./docs/reference/limitations.md)
- <a id="public-api-overview"></a><a id="core"></a><a id="contracts-and-helpers"></a><a id="integration-subpaths"></a><a id="status-and-errors"></a><a id="node-only-subpath"></a><a id="runtime-specific-and-integration-subpaths"></a>[Public API](./docs/reference/api.md)
- [Queue attachments](./docs/queue-attachments.md)

## Related Packages

- `@fluojs/notifications`: Shared orchestration layer that consumes `EMAIL_CHANNEL`.
- `@fluojs/queue`: Recommended when bulk email delivery should run in the background.
- `@fluojs/config`: Recommended for resolving transport credentials and sender defaults without direct environment access.
- `nodemailer` and `@types/nodemailer`: The Node-only SMTP implementation and declarations consumed by `@fluojs/email/node`.

<a id="example-sources"></a>

## Examples

- `packages/email/src/module.test.ts`: Module registration, option normalization, async wiring, lifecycle, and queue-backed notifications examples.
- `packages/email/src/public-surface.test.ts`: Public export and TypeScript contract verification.
- `packages/email/src/node/node.test.ts`: Node-only Nodemailer adapter mapping and lifecycle examples.
- `packages/email/src/status.test.ts`: Health/readiness contract examples.
