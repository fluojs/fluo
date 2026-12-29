# Distributed Retries

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./retries.ko.md)

Workers can be configured with a maximum number of attempts and backoff strategies to handle transient failures automatically.

```typescript
@QueueWorker(MyJob, {
  attempts: 5,
  backoff: { type: 'exponential', delayMs: 1000 }
})
```

## Dead-Letter Handling

When a worker exhausts its retry attempts, Queue appends a separate dead-letter record to Redis (`fluo:queue:dead-letter:<jobName>`) for manual inspection or recovery. Queue does not move the BullMQ job itself into that list.

`QueueModule.forRoot()` keeps the most recent `1_000` dead-letter entries per job by default. Set `defaultDeadLetterMaxEntries: false` to opt out, or provide a smaller positive number when operators need a tighter retention budget.

Use `Queue.inspectDeadLetters(jobName, { limit })` on the injected producer facade to inspect records without reading Queue's Redis keys directly:

```typescript
const inspection = await queue.inspectDeadLetters('ProcessOrderJob', { limit: 25 });

for (const record of inspection.records) {
  console.log(record.jobId, record.failedAt, record.errorMessage);
}
```

Inspection is read-only and returns valid records in newest-first order. It reads Redis without lifecycle-gating the operation, so inspection does not start workers and remains usable while Queue is `idle` or after worker startup reaches `failed`, as long as the backing Redis client is reachable. Queue does not own the shared Redis client; after `RedisModule` shuts that client down, inspection propagates the backing Redis operation error instead of promising post-shutdown availability. The limit defaults to `100` stored entries and is capped at `1_000`; invalid limits fall back to the default. Malformed stored values are omitted and counted in `malformedRecordCount` for the inspected window, and `payload` remains `unknown` so application code must narrow its own job data. Inspection does not delete, replay, or mutate jobs or dead-letter records.
