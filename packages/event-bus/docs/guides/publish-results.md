# Publishing with Results

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./publish-results.ko.md)

Publication uses one application-facing `EventBusService.publish(event, options?): Promise<EventPublishResult>` execution path. Callers may ignore the returned result for best-effort notification or inspect it to evaluate reaction outcomes.

The single publication method uses the same module registration, effective singleton handler discovery, and per-recipient payload cloning, and returns `Promise<EventPublishResult>`. The lifecycle implementation remains internal; applications inject `EventBusService`. First-party orchestrators like CQRS coordinate shutdown deadlines through the narrow `@fluojs/event-bus/integration` subpath.

| Inputs and defaults | Contract |
| --- | --- |
| `event` | An instance of an event class. Payload validation and excluding sensitive information belong to the application. |
| `waitForHandlers` | Selected from the call options, then module `publish` defaults; the final default is `true`. |
| `timeoutMs` | Selected in the same order; omitted means no bound. Positive finite values are floored to integer milliseconds; non-positive or non-finite values disable the bound. Ignored with `waitForHandlers: false`. |
| `signal` | An optional per-call `AbortSignal`. An already-aborted signal skips work that has not started. |

| Result `status` | Meaning |
| --- | --- |
| `settled` | `outcomes` contains observations of the selected local handlers and outbound transport channels. It does not mean every reaction succeeded. |
| `no-recipients` | There are neither matching local handlers nor a configured transport; `outcomes` is an empty array. |
| `rejected` | The lifecycle state refusing publication is returned as `reason: 'stopping' \| 'stopped' \| 'failed'`. |
| `background` | Work was scheduled with `waitForHandlers: false`; `completion: Promise<EventPublishSettlement>` observes the actual work results. |

`EventPublishSettlement` is either `settled` or `no-recipients`. Each `EventDeliveryOutcome` contains a `target` and one of the following statuses, without payloads, handler return values, or raw errors.

| Outcome `status` | Additional fields |
| --- | --- |
| `succeeded` | None |
| `failed` | `reason: 'handler' \| 'transport' \| 'not-callable'` |
| `timed-out` | `timeoutMs` |
| `cancelled` | `started`: `false` when skipped before starting, `true` when the wait was cancelled after starting |

The result array is not in completion order. It lists matching effective local handlers in discovery order first, followed by outbound channels in channel order. A handler target has `kind: 'handler'`, a zero-based `index` scoped to this publication, `moduleName`, `targetName`, and `methodName`. That index is not a persistent ID. A transport target has `kind: 'transport'` and `channel`. Channels follow the event's concrete-to-base class lineage, then matching descriptor channels, retaining only the first occurrence of each channel. Array order does not guarantee serialized execution.

A transport `succeeded` outcome means only that the adapter successfully published to that channel. It reports neither the presence nor processing results of remote handlers or subscribers, and implies no durability. An adapter success with zero subscribers remains a transport success; it does not become `no-recipients`.

Awaited `timed-out`/`cancelled` outcomes are caller observations only. Started work can continue and remains tracked by shutdown drain. Background completion ignores timeout and post-start cancellation and waits for actual work to settle, so it can remain pending after bounded shutdown and be lost on process exit. Skipping work for a pre-start abort also applies in the background. The bus adds no persistence, retry, or remote acknowledgement.

Discovery and payload preparation errors still reject the promise. There is no separate aggregate-reject API: the caller examines `status` and every outcome to choose a reaction-failure policy. The following is a **scoped consumer function** using an injected service in an application that has already registered `EventBusModule.forRoot()` and the required handlers. It treats the publication as successful only when at least one required reaction exists and all selected attempts succeeded.

```typescript
import { EventBusService } from '@fluojs/event-bus';

async function requireReactions(eventBus: EventBusService, event: object): Promise<void> {
  const result = await eventBus.publish(event, { waitForHandlers: true });
  if (
    result.status !== 'settled' ||
    result.outcomes.length === 0 ||
    !result.outcomes.every(outcome => outcome.status === 'succeeded')
  ) {
    throw new Error('Required event reactions did not succeed.');
  }
}
```

Even this policy cannot prove that a missing required handler was configured. Verify required local handler registration in application tests, and design a separate acknowledgement contract if remote processing completion is required. The [two consumer examples in the messaging guide](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/guides/messaging-workflows.mdx) contrast legacy best-effort `publish` for last-used bookkeeping after successful authentication, carrying only a token record ID, with explicit checks for result-required reactions.

Handler/transport failure logs reported by `publish` retain the existing safe target/status messages but do not pass the raw handler/outbound transport error argument to the logger. This matches the result contract that excludes raw errors and handler return values. Logs written directly by application handlers or adapters remain the application's responsibility; this is not a global sanitization policy for inbound delivery logs.
