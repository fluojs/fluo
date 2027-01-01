# @fluojs/discord

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Webhook-first, transport-agnostic Discord delivery core for fluo. It provides a Nest-like module API, an injectable `DiscordService` for standalone usage, and a first-party `DiscordChannel` for `@fluojs/notifications` integration without assuming a Node-only Discord SDK.

Migration boundary: the module API is intentionally Nest-like but not a NestJS dynamic-module clone. `DiscordModule` is global by default through `global: options.global ?? true`, `forRootAsync(...)` supports only `inject` plus `useFactory`, and internal provider helpers/tokens stay private so applications compose Discord through the module facade and exported service/channel tokens.

<a id="when-to-use"></a>

## Overview

- When you want one package that can send Discord messages directly and also plug into `@fluojs/notifications`.
- When transport choice must stay explicit and portable across Node, Bun, and Cloudflare-compatible application boundaries. Existing Deno compositions are deprecated migration paths, not new deployment choices. Follow the [Deno migration guide](../../docs/getting-started/migrate-from-deno.md).
- When Discord delivery should prefer incoming webhooks while still allowing richer REST or bot-backed integrations through a custom transport contract.
- When configuration must enter through DI or explicit options instead of `process.env` reads inside the package.

## Installation

```bash
npm install @fluojs/discord @fluojs/notifications
```

On Node.js, the supported range is `^24.11.0 || ^26.0.0`. The manifest omits `engines.node` because delivery also uses explicit fetch-compatible boundaries on Bun and Cloudflare-compatible hosts; it does not impose a Node installation gate on those consumers. This does not broaden provider or host support beyond the contracts below.

## Quick Start

These module/service fragments belong in an existing app. Replace the example URL with a real Discord incoming webhook and register `DeployNotifier` in the application module's `providers`. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for startup and decorator configuration.

### Register the module

```typescript
import { Module } from '@fluojs/core';
import { DiscordModule, createDiscordWebhookTransport } from '@fluojs/discord';

@Module({
  imports: [
    DiscordModule.forRoot({
      defaultThreadId: 'release-thread-id',
      transport: createDiscordWebhookTransport({
        fetch: globalThis.fetch.bind(globalThis),
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      }),
    }),
  ],
})
export class AppModule {}
```

### Send Discord messages directly

```typescript
import { Inject } from '@fluojs/core';
import { DiscordService } from '@fluojs/discord';

@Inject(DiscordService)
export class DeployNotifier {
  constructor(private readonly discord: DiscordService) {}

  async announce(version: string) {
    await this.discord.send({
      content: `Deploy ${version} finished successfully.`,
    });
  }
}
```

## Core APIs

`DiscordModule.forRoot` · `DiscordService` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

The module is global by default. Set `global: false` to restrict visibility.

## Compatible service copies

`DiscordService` and `DiscordChannel` support compatible-copy class injection. Compatible package copies loaded in the same realm share the same public `DISCORD_CHANNEL` injection key. Within the same injection scope, importing the token from a different copy does not select a different Discord client. Sharing the injection key does not mean that `DiscordService` or `DiscordChannel` instances in separate module scopes are the same.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="module-visibility-and-migration-boundaries"></a>[Module visibility and migration boundaries](./docs/guides/registration.md)
- <a id="standalone-delivery-with-discordservice"></a><a id="bootstrap-verification-with-verifyonmoduleinit"></a>[Standalone delivery with `DiscordService`](./docs/guides/delivery.md)
- <a id="integration-with-fluojsnotifications"></a><a id="template-rendering-with-payload-overrides"></a>[Integration with `@fluojs/notifications`](./docs/guides/notifications.md)
- <a id="webhook-first-delivery-with-explicit-fetch-injection"></a><a id="configurable-webhook-retry-policy"></a>[Webhook-first delivery with explicit fetch injection](./docs/guides/webhooks.md)
- <a id="intentional-limitations"></a>[Intentional limitations](./docs/reference/limitations.md)
- <a id="public-api-overview"></a><a id="core"></a><a id="contracts-and-helpers"></a><a id="status-and-errors"></a>[Public API](./docs/reference/api.md)

## Related Packages

- `@fluojs/notifications`: Shared orchestration layer that consumes `DISCORD_CHANNEL`.
- `@fluojs/config`: Recommended for resolving webhook URLs or thread ids without direct environment access.
- `@fluojs/event-bus`: Useful when Discord notifications are one side effect among several event-driven workflows.

<a id="example-sources"></a>

## Examples

- `packages/discord/src/module.test.ts`: Module registration, async wiring, webhook transport, and notifications integration examples.
- `packages/discord/src/public-surface.test.ts`: Public export and TypeScript contract verification.
- `packages/discord/src/status.test.ts`: Health/readiness contract examples.
