# Webhook-first delivery with explicit fetch injection

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./webhooks.ko.md)

Use `createDiscordWebhookTransport(...)` when you want a portable first-party transport that only depends on a fetch-compatible HTTP boundary.

```typescript
const transport = createDiscordWebhookTransport({
  fetch: runtime.fetch,
  webhookUrl: discordWebhookUrl,
});

await discord.send({
  content: 'Deploy finished',
  embeds: [{ description: 'Build 124 succeeded.' }],
});
```

For richer API integrations such as bot-backed REST delivery, implement the exported `DiscordTransport` contract and inject it through `DiscordModule.forRoot(...)` or `forRootAsync(...)`.

## Configurable webhook retry policy

The built-in webhook transport retries transient `408`, `429`, and `5xx` responses and non-cancellation fetch exceptions. Omit `retry` to preserve the default of three total attempts with a 250ms exponential-backoff base delay. Configure one workload-specific policy at transport construction when its latency or tolerance differs:

```typescript
const transport = createDiscordWebhookTransport({
  fetch: runtime.fetch,
  retry: {
    attempts: 5,
    baseDelayMs: 500,
  },
  webhookUrl: config.discordWebhookUrl,
});
```

`attempts` includes the initial request and must be an integer from `1` through `10`. `baseDelayMs` must be an integer from `0` through `60000`; later waits double from that base. The retry policy applies only to this bounded in-process webhook send. When a notification must survive process restarts, require durable scheduling, or need delivery managed independently of request latency, use `@fluojs/notifications` with queue-backed delivery instead of increasing webhook attempts.

Behavioral contract notes:

- Retries use the configured bounded exponential backoff. Permanent upstream responses are not retried. A request payload that cannot be serialized to JSON rejects immediately with a redacted `DiscordTransportError`, before any POST or backoff.
- Retry backoff observes `DiscordSendOptions.signal`; an already-aborted signal rejects immediately instead of waiting for the next backoff timer.
- If reading a response body fails and `DiscordSendOptions.signal` is aborted, the send rejects with `signal.reason` unchanged. If the signal is not aborted and the read fails with an `AbortError`, the send rejects with that error unchanged. Neither case produces a successful receipt, another POST, or backoff. This changes only the caller's result; it does not prove Discord did not accept the message or cancel or delete a message Discord already accepted.
- Readable success bodies are exposed through `DiscordSendResult.response`, with a warning for non-JSON bodies. If a success body is empty or unreadable for a reason unrelated to cancellation, `response` and provider IDs available only from the response are `undefined`, without an empty-body warning. Non-cancellation read failures do not change HTTP status classification. Caller-visible `DiscordTransportError` messages omit raw upstream response bodies by default, including after rate-limit retries fail.
- Malformed or non-absolute `webhookUrl` values are rejected immediately as `DiscordConfigurationError` instead of being retried as delivery failures.
