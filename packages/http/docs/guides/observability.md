# Request observers

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./observability.ko.md)

`onRequestSuccess` runs only after the matched handler and all module-level and application-level middleware have settled, including work after `await next()`. If middleware throws after `next()` returns, observers receive `onRequestError` without a preceding success notification. `onRequestFinish` still runs after either outcome.

## Access logging

`createAccessLogObserver(...)` turns the request-observer lifecycle into application-owned structured records. It emits a start record, an error record for each dispatch error, and exactly one terminal finish record with a monotonic duration, optional request ID, method, path, matched route, status, and outcome (`success`, `handled_error`, `unhandled_error`, `not_found`, or `aborted`). Native route dispatch falls back to this complete lifecycle when observers are configured.

The sink is deliberately consumer-owned: route `AccessLogEvent` values to the structured logger, telemetry pipeline, or retention policy that owns your operational data. No headers are emitted unless they are allowlisted. `authorization`, `cookie`, `set-cookie`, `proxy-authorization`, and `x-api-key` remain redacted even when allowlisted; add organization-specific names with `redact`.

```ts
import { createAccessLogObserver } from '@fluojs/http';

const accessLogObserver = createAccessLogObserver({
  clientIdentity: {},
  headers: {
    allow: ['user-agent', 'set-cookie'],
    redact: ['x-tenant-token'],
  },
  sink: {
    emit(event) {
      structuredLog.write(event);
    },
  },
});
```

Omit `clientIdentity` when no client address is needed. `clientIdentity: {}` explicitly opts into the adapter's direct transport peer and ignores forwarding fields. Use `clientIdentity: { trustProxy: ['10.0.0.0/8'] }` only when a trusted proxy boundary should supply forwarded identity.

Request IDs are optional. An observer alone does not create one, so observer-only records can omit `requestId`. When `createCorrelationMiddleware()` is installed, the dispatcher adopts an incoming `x-request-id` or legacy `x-correlation-id`, or generates an ID before the access-log start record.
