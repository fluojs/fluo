# Producer Dispatch Contract

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./dispatch.ko.md)

`enqueue(job)` dispatches by the job's exact constructor. Queue looks up `job.constructor` in the workers discovered from `@QueueWorker(JobClass, options?)` and rejects the call with `No @QueueWorker() registered for job type <name>.` when that exact constructor is not registered.

Pass an optional `deduplicationKey` as the second `enqueue` argument when one caller-owned identity must survive uncertain delivery or repeated dispatch. Queue deterministically maps it to a BullMQ-safe backing job id, so callers do not inherit BullMQ's colon or numeric-only custom-id restrictions and BullMQ can deduplicate repeated enqueue attempts for the same worker queue.

```typescript
await queue.enqueue(new ProcessOrderJob(id), { deduplicationKey: `order:${id}` });
```

Pass an instance of the registered job class, not a plain payload object:

```typescript
// Correct: the instance's constructor is the registered ProcessOrderJob class.
await queue.enqueue(new ProcessOrderJob(id));

// Rejected at runtime: a plain object literal has `Object` as its constructor,
// so it cannot identify any registered JobClass worker.
await queue.enqueue({ orderId: id });

// Also rejected: a structurally identical class that was never registered.
await queue.enqueue(new UnregisteredOrderJob(id));
```

Because `enqueue<TJob extends object>(job: TJob)` accepts any object, a plain payload satisfies TypeScript and fails only at runtime. Constructor identity — not payload shape, field names, or a job-name string — selects the worker, so a copied class definition or a re-declared job class in another module is a different constructor and is not registered.

Queue accepts job objects, including class instances such as `new ProcessOrderJob(id)`. Before enqueueing, Queue JSON-serializes the job and requires the serialized payload to be a non-null, non-array JSON object. On the worker side, Queue rehydrates the registered job prototype over that serialized object. Serialization runs after the constructor lookup succeeds, so a serializable plain object is still rejected before any payload validation.

Treat low-level provider assembly as an internal implementation detail: low-level provider helpers are not part of the documented root-barrel contract.
