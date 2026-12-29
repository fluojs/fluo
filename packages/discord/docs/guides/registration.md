# Module visibility and migration boundaries

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./registration.ko.md)

<a id="common-patterns"></a>

`DiscordModule.forRoot(...)` and `DiscordModule.forRootAsync(...)` return a global module by default. The module exports `DiscordService`, `DiscordChannel`, and `DISCORD_CHANNEL`; pass `global: false` only when migrated code needs those providers to remain visible only to modules that explicitly import the returned module. The option is `global?: boolean`, not NestJS `isGlobal`.

The package-level registration surface is intentionally singleton-oriented. `DISCORD_CHANNEL` identifies the one configured notifications channel; application code injects `DiscordService` for direct provider delivery. Applications that need multiple Discord clients should compose app-owned modules/providers around distinct `DiscordTransport` instances instead of importing private provider helpers.
