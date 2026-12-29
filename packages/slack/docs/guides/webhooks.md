# Webhook-first delivery with explicit fetch injection

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./webhooks.ko.md)

Use `createSlackWebhookTransport(...)` when you want a portable first-party transport that only depends on a fetch-compatible HTTP boundary.

```typescript
const transport = createSlackWebhookTransport({
  fetch: runtime.fetch,
  webhookUrl: slackWebhookUrl,
});

await slack.send({
  blocks: [{ type: 'section', text: { type: 'mrkdwn', text: '*Deploy finished*' } }],
  text: 'Deploy finished',
});
```

For richer API integrations such as `chat.postMessage`, implement the exported `SlackTransport` contract and inject it through `SlackModule.forRoot(...)` or `forRootAsync(...)`.

Behavioral contract notes:

- Passing `fetch` explicitly is the portable path and is recommended for all supported runtimes. For backward compatibility, omitting `fetch` falls back to `globalThis.fetch` when that ambient runtime API exists; runtimes without `globalThis.fetch` fail fast with `SlackConfigurationError`.
- The built-in webhook transport consumes transient `408`, `429`, and `5xx` response bodies before retrying with bounded exponential backoff, then surfaces an error only after retries are exhausted.
- Abort signals are passed to the injected `fetch` boundary, propagate the original error when reading a delivered webhook response body is cancelled, and cancel retry backoff without wrapping `AbortError` values as `SlackTransportError`.
- The request JSON body is serialized once before the first `fetch` call; local serialization failures such as unserializable `metadata` values reject immediately with `SlackTransportError` without contacting the webhook or waiting through backoff.
- Caller-visible `SlackTransportError` messages omit raw upstream response bodies by default.
