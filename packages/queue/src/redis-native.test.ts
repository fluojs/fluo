import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once, EventEmitter } from 'node:events';
import { promisify } from 'node:util';

import { REDIS_CLIENT, RedisModule, type RedisService } from '@fluojs/redis';
import { type ApplicationContext, defineModule, FluoFactory } from '@fluojs/runtime';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { REDIS_NATIVE_FIXTURE_BUDGET_MS, startRedisFixture } from '../../../tooling/testing/redis-native-fixture.mjs';
import { QueueWorker } from './decorators.js';
import { withTimeout } from './helpers.js';
import { QueueModule } from './module.js';
import { getQueueToken } from './tokens.js';
import type { Queue } from './types.js';

let fixture: Awaited<ReturnType<typeof startRedisFixture>>;
type Redis = ReturnType<RedisService['getRawClient']>;
function deferred() {
  let settle: () => void;
  const promise = new Promise<void>((resolve) => {
    settle = resolve;
  });
  return {
    promise,
    resolve() {
      settle();
    },
  };
}
beforeAll(
  async () => {
    fixture = await startRedisFixture({
      containerName: `fluo-queue-native-${randomUUID()}`,
      execFile: promisify(execFile),
      spawn,
    });
  },
  REDIS_NATIVE_FIXTURE_BUDGET_MS * 2 + 5_000,
);
afterAll(async () => {
  await fixture?.cleanup();
}, REDIS_NATIVE_FIXTURE_BUDGET_MS + 5_000);

it('Queue distinguishes acknowledgement, retries, terminal persistence, completion, and ordered deduplicated retention', async () => {
  const retryName = `retry-${randomUUID()}`;
  const batchName = `batch-${randomUUID()}`;
  const attempts = Array.from({ length: 3 }, () => ({
    entered: deferred(),
    release: deferred(),
  }));
  const success = { entered: deferred(), release: deferred() };
  const batchRelease = deferred();
  const batchFinished = deferred();
  const batchEntered: number[] = [];
  let attempt = 0;
  class RetryJob {
    constructor(
      readonly fail: boolean,
      readonly value: string,
    ) {}
  }
  class BatchJob {
    constructor(readonly index: number) {}
  }
  @QueueWorker(RetryJob, { attempts: 3, jobName: retryName, concurrency: 1 })
  class RetryWorker {
    async handle(job: RetryJob) {
      expect(job).toBeInstanceOf(RetryJob);
      if (!job.fail) {
        success.entered.resolve();
        await success.release.promise;
        return;
      }
      const current = attempts[attempt++];
      if (!current) throw new Error('Unexpected extra retry.');
      current.entered.resolve();
      await current.release.promise;
      throw new Error(`native failure ${attempt}`);
    }
  }
  @QueueWorker(BatchJob, { attempts: 1, jobName: batchName, concurrency: 1 })
  class BatchWorker {
    async handle(job: BatchJob) {
      batchEntered.push(job.index);
      await batchRelease.promise;
      if (batchEntered.length === 3) batchFinished.resolve();
      throw new Error(`batch failure ${job.index}`);
    }
  }
  class Owner {}
  defineModule(Owner, {
    imports: [RedisModule.forRoot({ host: '127.0.0.1', port: fixture.port, commandTimeout: 5_000 })],
  });
  const owner = await FluoFactory.createApplicationContext(Owner);
  let app: ApplicationContext | undefined;
  let subscriber: Redis | undefined;
  const events = new AbortController();
  const signal = AbortSignal.any([events.signal, AbortSignal.timeout(15_000)]);
  const observed = new EventEmitter();
  try {
    const redis = await owner.get<Redis>(REDIS_CLIENT);
    await redis.call('CONFIG', 'SET', 'notify-keyspace-events', 'Kz');
    subscriber = redis.duplicate();
    const completedKey = `bull:${retryName}:completed`;
    const channel = `__keyspace@0__:${completedKey}`;
    subscriber.on('message', (name: string, event: string) => observed.emit(`${name}:${event}`));
    await subscriber.subscribe(channel);
    class App {}
    defineModule(App, {
      imports: [QueueModule.forRoot({ defaultDeadLetterMaxEntries: 2, workerShutdownTimeoutMs: 5_000 })],
      providers: [RetryWorker, BatchWorker],
    });
    app = await FluoFactory.createApplicationContext(App, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.get<Queue>(getQueueToken());
    const succeeded = once(observed, `${channel}:zadd`, { signal });
    const successfulId = await queue.enqueue(new RetryJob(false, 'success'));
    expect(typeof successfulId).toBe('string');
    await withTimeout(success.entered.promise, 5_000, () => new Error('Successful worker did not enter.'));
    await expect(redis.call('HGET', `bull:${retryName}:${successfulId}`, 'returnvalue')).resolves.toBeNull();
    success.release.resolve();
    await succeeded;
    expect(await redis.call('ZRANGE', completedKey, 0, -1)).toEqual([successfulId]);

    const failedId = await queue.enqueue(new RetryJob(true, 'snapshot'));
    for (let index = 0; index < attempts.length; index += 1) {
      const current = attempts[index];
      if (!current) throw new Error('Missing attempt barrier.');
      await withTimeout(current.entered.promise, 5_000, () => new Error(`Retry ${index + 1} did not enter.`));
      await expect(redis.lrange(`fluo:queue:dead-letter:${retryName}`, 0, -1)).resolves.toEqual([]);
      current.release.resolve();
    }

    const batchIds = await queue.enqueueMany(
      [0, 1, 2].map((index) => ({
        job: new BatchJob(index),
        options: { deduplicationKey: `batch:${index}` },
      })),
    );
    expect(batchIds).toHaveLength(3);
    expect(new Set(batchIds).size).toBe(3);
    const duplicateId = await queue.enqueue(new BatchJob(999), { deduplicationKey: 'batch:0' });
    expect(duplicateId).toBe(batchIds[0]);
    for (const [index, id] of batchIds.entries()) {
      const data = await redis.call('HGET', `bull:${batchName}:${id}`, 'data');
      expect(JSON.parse(String(data))).toEqual({ index });
    }
    batchRelease.resolve();
    await withTimeout(batchFinished.promise, 5_000, () => new Error('Native batch workers did not finish.'));
    await app.close();

    // Shutdown observes worker settlement and drains the real RPUSH/LTRIM handoff.
    const retryRecords: unknown[] = (await redis.lrange(`fluo:queue:dead-letter:${retryName}`, 0, -1)).map((raw) =>
      JSON.parse(raw),
    );
    expect(attempt).toBe(3);
    expect(retryRecords).toEqual([
      expect.objectContaining({
        jobId: failedId,
        jobName: retryName,
        payload: { fail: true, value: 'snapshot' },
        attemptsMade: 3,
        errorMessage: 'native failure 3',
      }),
    ]);
    const storedBatch: unknown[] = (await redis.lrange(`fluo:queue:dead-letter:${batchName}`, 0, -1)).map((raw) =>
      JSON.parse(raw),
    );
    expect(batchEntered).toEqual([0, 1, 2]);
    expect(storedBatch).toEqual(
      batchIds.slice(1).map((jobId, index) =>
        expect.objectContaining({
          jobId,
          payload: { index: index + 1 },
          attemptsMade: 1,
          errorMessage: `batch failure ${index + 1}`,
        }),
      ),
    );
    expect((await queue.inspectDeadLetters(batchName)).records.map((record) => record.jobId)).toEqual(
      batchIds.slice(1).reverse(),
    );
    expect((await queue.inspectDeadLetters(retryName)).records).toHaveLength(1);
    await expect(redis.ping()).resolves.toBe('PONG');
    const live = String(await redis.call('CLIENT', 'LIST'))
      .trim()
      .split('\n');
    expect(live).toHaveLength(2);
  } finally {
    success.release.resolve();
    batchRelease.resolve();
    for (const current of attempts) current.release.resolve();
    await app?.close();
    if (subscriber) {
      const ended = once(subscriber, 'end', { signal });
      await subscriber.quit();
      await ended;
    }
    await owner.close();
    events.abort();
  }
}, 25_000);
