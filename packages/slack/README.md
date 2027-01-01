# @fluojs/slack

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Webhook-first, transport-agnostic Slack delivery core for fluo. It provides a Nest-like module API, an injectable `SlackService` for standalone usage, and a first-party `SlackChannel` for `@fluojs/notifications` integration without assuming a Node-only SDK.

<a id="when-to-use"></a>

## Overview

- When you want one package that can send Slack messages directly and also plug into `@fluojs/notifications`.
- When transport choice must stay explicit and portable across Node, Bun, and Cloudflare-compatible application boundaries. Existing Deno compositions are deprecated migration paths, not new deployment choices. Follow the [Deno migration guide](../../docs/getting-started/migrate-from-deno.md).
- When Slack delivery should prefer incoming webhooks while still allowing richer API integrations through a custom transport contract.
- When configuration must enter through DI or explicit options instead of `process.env` reads inside the package.

## Installation

```bash
npm install @fluojs/slack @fluojs/notifications
```

On Node.js, the supported range is `^24.11.0 || ^26.0.0`. The manifest omits `engines.node` because delivery also uses explicit fetch-compatible boundaries on Bun and Cloudflare-compatible hosts; it does not impose a Node installation gate on those consumers. This does not broaden provider or host support beyond the contracts below.

## Quick Start

These module/service fragments belong in an existing app. Replace the example URL with a real Slack incoming webhook and register `DeployNotifier` in the application module's `providers`. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for startup and decorator configuration.

### Register the module

```typescript
import { Module } from '@fluojs/core';
import { SlackModule, createSlackWebhookTransport } from '@fluojs/slack';

@Module({
  imports: [
    SlackModule.forRoot({
      defaultChannel: '#ops',
      transport: createSlackWebhookTransport({
        fetch: globalThis.fetch.bind(globalThis),
        webhookUrl: 'https://hooks.slack.com/services/T000/B000/XXXX',
      }),
    }),
  ],
})
export class AppModule {}
```

### Send Slack messages directly

```typescript
import { Inject } from '@fluojs/core';
import { SlackService } from '@fluojs/slack';

@Inject(SlackService)
export class DeployNotifier {
  constructor(private readonly slack: SlackService) {}

  async announce(version: string) {
    await this.slack.send({
      text: `Deploy ${version} finished successfully.`,
    });
  }
}
```

## Core APIs

`SlackModule.forRoot` · `SlackService` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Registration is global by default. Use `global: false` to restrict visibility.

## Compatible service copies

`SlackService` and `SlackChannel` support compatible-copy class injection.

The public `SLACK_CHANNEL` token uses `Symbol.for('fluo.slack.channel')`, so compatible package copies using the same symbol registry share one DI key. Within the same lookup scope, importing the token from a different copy cannot select a different registered channel. Sharing this key does not mean that separate application containers share channel instances.

`global: false` changes module visibility, not token identity. For multiple Slack clients, compose app-owned modules/providers around distinct `SlackTransport` instances as described in [Module visibility and migration boundaries](./docs/guides/registration.md#module-visibility-and-migration-boundaries). Runtime behavior is unchanged, and no migration is required.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="module-visibility-and-migration-boundaries"></a>[Module visibility and migration boundaries](./docs/guides/registration.md)
- <a id="standalone-delivery-with-slackservice"></a><a id="bootstrap-verification-with-verifyonmoduleinit"></a>[Standalone delivery with `SlackService`](./docs/guides/delivery.md)
- <a id="integration-with-fluojsnotifications"></a><a id="template-rendering-and-merge-precedence"></a>[Integration with `@fluojs/notifications`](./docs/guides/notifications.md)
- <a id="webhook-first-delivery-with-explicit-fetch-injection"></a>[Webhook-first delivery with explicit fetch injection](./docs/guides/webhooks.md)
- <a id="intentional-limitations"></a>[Intentional limitations](./docs/reference/limitations.md)
- <a id="public-api-overview"></a><a id="core"></a><a id="service-and-result-contracts"></a><a id="contracts-and-helpers"></a><a id="status-and-errors"></a>[Public API](./docs/reference/api.md)

## Related Packages

- `@fluojs/notifications`: Shared orchestration layer that consumes `SLACK_CHANNEL`.
- `@fluojs/config`: Recommended for resolving webhook URLs or tokens without direct environment access.
- `@fluojs/event-bus`: Useful when Slack notifications are one side effect among several event-driven workflows.

<a id="example-sources"></a>

## Examples

- `packages/slack/src/module.test.ts`: Module registration, async wiring, webhook transport, and notifications integration examples.
- `packages/slack/src/lifecycle-regression.test.ts`: Bootstrap verification and shutdown ordering regression coverage.
- `packages/slack/src/public-surface.test.ts`: Public export and TypeScript contract verification.
- `packages/slack/src/status.test.ts`: Health/readiness contract examples.
