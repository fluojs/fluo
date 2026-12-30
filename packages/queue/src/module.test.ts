import { Inject, Scope } from '@fluojs/core';
import { defineControllerMetadata } from '@fluojs/core/internal';
import { getRedisClientToken, REDIS_CLIENT, RedisModule } from '@fluojs/redis';
import { type ApplicationLogger, defineModule, FluoFactory } from '@fluojs/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTimeout } from './helpers.js';

interface MockQueueConnection {
  closeCalls: number;
  connection: MockRedisConnection;
  name: string;
}

interface MockQueueState {
  addBulkCalls: number;
  addCalls: number;
  closeCalls: number;
  jobs: MockQueueJob[];
  name: string;
}

interface MockQueueJob {
  attemptsMade: number;
  data: Record<string, unknown>;
  id?: string;
  opts: {
    attempts?: number;
    backoff?: { delay?: number; type?: 'fixed' | 'exponential' };
    jobId?: string;
  };
}

interface MockWorkerState {
  active: Set<Promise<void>>;
  closeCalls: number;
  closed: boolean;
  failedListeners: FailedListener[];
  failures: number;
  name: string;
  processor: (job: MockQueueJob) => Promise<unknown>;
  running: boolean;
  workerOpts: { autorun?: boolean; concurrency?: number; limiter?: { duration: number; max: number } };
}

interface MockRedisConnection {
  connect: () => Promise<void>;
  disconnect: () => void;
  id: string;
  maxRetriesPerRequest?: number | null;
  quit: () => Promise<'OK'>;
  status: string;
}

interface MockRedisDuplicateOptions {
  maxRetriesPerRequest?: number | null;
}

type FailedListener = (job: MockQueueJob | undefined, error: Error) => void;

const bullmqState = vi.hoisted(() => {
  const queues = new Map<string, MockQueueState>();
  const workers = new Map<string, MockWorkerState>();

  let sequence = 0;
  const failQueueCreation = new Set<string>();
  const failWorkerCreation = new Set<string>();
  const failWorkerRun = new Set<string>();
  const forceCloseHangs = new Set<string>();
  const queueCloseHangs = new Set<string>();
  const queueCloseStarted = new Set<string>();
  const pendingQueueCloses = new Map<string, () => void>();
  const pendingForceCloses = new Map<string, () => void>();
  const deferredWorkerRunRejections = new Map<string, (error: Error) => void>();
  const pendingWorkerRunRejections = new Set<string>();

  function attemptsFor(job: MockQueueJob): number {
    if (typeof job.opts.attempts === 'number' && Number.isFinite(job.opts.attempts) && job.opts.attempts > 0) {
      return Math.trunc(job.opts.attempts);
    }

    return 1;
  }

  async function dispatch(name: string, job: MockQueueJob): Promise<void> {
    const worker = workers.get(name);

    if (!worker || worker.closed || !worker.running) {
      return;
    }

    const run = (async () => {
      while (true) {
        try {
          await worker.processor(job);
          return;
        } catch (error) {
          worker.failures += 1;
          job.attemptsMade += 1;

          if (job.attemptsMade < attemptsFor(job)) {
            continue;
          }

          const failure = error instanceof Error ? error : new Error('job failed');

          for (const listener of worker.failedListeners) {
            listener(job, failure);
          }

          return;
        }
      }
    })();

    worker.active.add(run);

    try {
      await run;
    } finally {
      worker.active.delete(run);
    }
  }

  return {
    clear() {
      queues.clear();
      workers.clear();
      failQueueCreation.clear();
      failWorkerCreation.clear();
      failWorkerRun.clear();
      forceCloseHangs.clear();
      queueCloseHangs.clear();
      queueCloseStarted.clear();
      for (const resolve of pendingQueueCloses.values()) {
        resolve();
      }
      pendingQueueCloses.clear();
      for (const resolve of pendingForceCloses.values()) {
        resolve();
      }
      pendingForceCloses.clear();
      for (const reject of deferredWorkerRunRejections.values()) {
        reject(new Error('bullmq mock cleared'));
      }
      deferredWorkerRunRejections.clear();
      pendingWorkerRunRejections.clear();
      sequence = 0;
    },
    createQueue(name: string) {
      const queue: MockQueueState = { addBulkCalls: 0, addCalls: 0, closeCalls: 0, jobs: [], name };
      queues.set(name, queue);
      return queue;
    },
    createWorker(
      name: string,
      processor: (job: MockQueueJob) => Promise<unknown>,
      workerOpts: { autorun?: boolean; concurrency?: number; limiter?: { duration: number; max: number } },
    ) {
      const worker = {
        active: new Set<Promise<void>>(),
        closeCalls: 0,
        closed: false,
        failedListeners: [] as FailedListener[],
        failures: 0,
        name,
        processor,
        running: workerOpts.autorun !== false,
        workerOpts,
      };

      workers.set(name, worker);
      return worker;
    },
    describeQueues(): MockQueueConnection[] {
      return Array.from(queues.values()).map((queue) => ({
        closeCalls: queue.closeCalls,
        connection: {
          connect: async () => undefined,
          disconnect: () => undefined,
          id: '',
          quit: async () => 'OK',
          status: 'ready',
        },
        name: queue.name,
      }));
    },
    nextId() {
      sequence += 1;
      return String(sequence);
    },
    failQueueCreation,
    failWorkerCreation,
    failWorkerRun,
    forceCloseHangs,
    queueCloseHangs,
    pendingWorkerRunRejections,
    captureDeferredWorkerRunRejection(name: string, reject: (error: Error) => void): void {
      deferredWorkerRunRejections.set(name, reject);
    },
    rejectWorkerRun(name: string, error: Error): void {
      const reject = deferredWorkerRunRejections.get(name);

      if (!reject) {
        throw new Error(`No deferred BullMQ Worker.run() rejection is pending for ${name}.`);
      }

      deferredWorkerRunRejections.delete(name);
      reject(error);
    },
    releaseForceClose(name: string): void {
      forceCloseHangs.delete(name);
      pendingForceCloses.get(name)?.();
      pendingForceCloses.delete(name);
    },
    releaseQueueClose(name: string): void {
      queueCloseHangs.delete(name);
      pendingQueueCloses.get(name)?.();
      pendingQueueCloses.delete(name);
    },
    queues,
    workers,
    async dispatch(name: string, job: MockQueueJob) {
      await dispatch(name, job);
    },
    runWorker(worker: MockWorkerState): Promise<void> {
      worker.running = true;
      const queue = queues.get(worker.name);

      if (!queue) {
        return Promise.resolve();
      }

      return Promise.all(queue.jobs.map((job) => dispatch(worker.name, job))).then(() => undefined);
    },
    waitForForceClose(name: string): Promise<void> {
      if (!forceCloseHangs.has(name)) {
        return Promise.resolve();
      }

      return new Promise<void>((resolve) => {
        pendingForceCloses.set(name, resolve);
      });
    },
    waitForQueueClose(name: string): Promise<void> {
      if (queueCloseStarted.has(name)) {
        return Promise.resolve();
      }

      return new Promise<void>((resolve) => {
        pendingQueueCloses.set(name, resolve);
      });
    },
    async closeQueue(name: string): Promise<void> {
      queueCloseStarted.add(name);
      pendingQueueCloses.get(name)?.();
      pendingQueueCloses.delete(name);

      if (!queueCloseHangs.has(name)) {
        return;
      }

      await new Promise<void>((resolve) => {
        pendingQueueCloses.set(name, resolve);
      });
    },
  };
});

vi.mock('bullmq', () => ({
  Queue: class MockBullQueue {
    private readonly queue;

    constructor(
      private readonly name: string,
      _options: { connection: MockRedisConnection },
    ) {
      if (bullmqState.failQueueCreation.has(name)) {
        throw new Error(`queue construct fail:${name}`);
      }

      this.queue = bullmqState.createQueue(name);
    }

    async waitUntilReady(): Promise<void> {}

    async add(
      _jobName: string,
      data: Record<string, unknown>,
      opts: MockQueueJob['opts'] = {},
    ): Promise<{ id: string }> {
      this.queue.addCalls += 1;

      if (opts.jobId !== undefined && `${parseInt(opts.jobId, 10)}` === opts.jobId) {
        throw new Error('Custom Id cannot be integers');
      }

      if (opts.jobId?.includes(':')) {
        throw new Error('Custom Id cannot contain :');
      }

      const existing = opts.jobId === undefined ? undefined : this.queue.jobs.find((job) => job.id === opts.jobId);

      if (existing?.id) {
        return { id: existing.id };
      }

      const job: MockQueueJob = {
        attemptsMade: 0,
        data,
        id: opts.jobId ?? bullmqState.nextId(),
        opts,
      };

      this.queue.jobs.push(job);
      await bullmqState.dispatch(this.name, job);

      return { id: job.id ?? '' };
    }

    async addBulk(
      jobs: readonly {
        readonly data: Record<string, unknown>;
        readonly name: string;
        readonly opts: MockQueueJob['opts'];
      }[],
    ): Promise<readonly { id: string }[]> {
      this.queue.addBulkCalls += 1;

      for (const { opts } of jobs) {
        if (opts.jobId !== undefined && `${parseInt(opts.jobId, 10)}` === opts.jobId) {
          throw new Error('Custom Id cannot be integers');
        }

        if (opts.jobId?.includes(':')) {
          throw new Error('Custom Id cannot contain :');
        }
      }

      const stagedJobs: MockQueueJob[] = [];
      const results: Array<{ id: string }> = [];

      for (const { data, opts } of jobs) {
        const existing =
          opts.jobId === undefined
            ? undefined
            : [...this.queue.jobs, ...stagedJobs].find((job) => job.id === opts.jobId);

        if (existing?.id) {
          results.push({ id: existing.id });
          continue;
        }

        const job: MockQueueJob = {
          attemptsMade: 0,
          data,
          id: opts.jobId ?? bullmqState.nextId(),
          opts,
        };

        stagedJobs.push(job);
        results.push({ id: job.id ?? '' });
      }

      this.queue.jobs.push(...stagedJobs);
      await Promise.all(stagedJobs.map((job) => bullmqState.dispatch(this.name, job)));

      return results;
    }

    async close(): Promise<void> {
      this.queue.closeCalls += 1;
      await bullmqState.closeQueue(this.name);
    }
  },
  Worker: class MockBullWorker {
    private readonly worker;

    constructor(
      name: string,
      processor: (job: MockQueueJob) => Promise<unknown>,
      options: {
        concurrency?: number;
        connection: MockRedisConnection;
        limiter?: { duration: number; max: number };
        autorun?: boolean;
      },
    ) {
      if (bullmqState.failWorkerCreation.has(name)) {
        throw new Error(`worker construct fail:${name}`);
      }

      if (options.connection.maxRetriesPerRequest !== null) {
        throw new Error('BullMQ Worker requires Redis connections with maxRetriesPerRequest set to null.');
      }

      this.worker = bullmqState.createWorker(name, processor, options);
    }

    on(event: string, listener: FailedListener): this {
      if (event === 'failed') {
        this.worker.failedListeners.push(listener);
      }

      return this;
    }

    async close(force = false): Promise<void> {
      if (this.worker.closed) {
        return;
      }

      this.worker.closeCalls += 1;

      if (force) {
        await bullmqState.waitForForceClose(this.worker.name);
      } else {
        await Promise.allSettled(Array.from(this.worker.active));
      }

      this.worker.closed = true;
    }

    run(): Promise<void> {
      if (bullmqState.failWorkerRun.has(this.worker.name)) {
        throw new Error(`worker run fail:${this.worker.name}`);
      }

      if (bullmqState.pendingWorkerRunRejections.has(this.worker.name)) {
        return new Promise<void>((_resolve, reject) => {
          bullmqState.captureDeferredWorkerRunRejection(this.worker.name, reject);
        });
      }

      return bullmqState.runWorker(this.worker);
    }

    async waitUntilReady(): Promise<void> {}
  },
}));

import { QueueWorker } from './decorators.js';
import { getQueueWorkerMetadata } from './metadata.js';
import { QueueModule } from './module.js';
import { QueueLifecycleService } from './service.js';
import { getQueueLifecycleServiceToken, getQueueToken, QUEUE } from './tokens.js';
import type { Queue } from './types.js';

class MockRedisClient {
  private duplicateSequence = 0;
  private readonly duplicateCloseObservers: (() => void)[] = [];
  private readonly duplicateQuitObservers = new Map<string, () => void>();
  private readonly pendingDuplicateQuits = new Map<string, () => void>();
  failConnectOnDuplicate: number | undefined;
  hangQuitOnDuplicate: number | undefined;

  readonly deadLetters = new Map<string, string[]>();
  readonly disconnectCalls: string[] = [];
  readonly duplicateDisconnectCalls: string[] = [];
  readonly duplicateOptions: MockRedisDuplicateOptions[] = [];
  readonly duplicateQuitCalls: string[] = [];
  readonly duplicates: MockRedisConnection[] = [];
  readonly quitCalls: string[] = [];

  disconnect(): void {
    this.disconnectCalls.push('shared');
  }

  /**
   * Resolves on the transition that closes the last queue-owned duplicate.
   * Queue-owned connections are the final resource that startup-failure
   * rollback releases, so subscribing before the failure is triggered turns
   * rollback completion into an observed signal instead of a timed wait.
   */
  whenAllDuplicatesClosed(): Promise<void> {
    if (this.allDuplicatesClosed()) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.duplicateCloseObservers.push(resolve);
    });
  }

  releaseDuplicateQuit(id: string): void {
    this.pendingDuplicateQuits.get(id)?.();
    this.pendingDuplicateQuits.delete(id);
  }

  waitForDuplicateQuit(id: string): Promise<void> {
    if (this.duplicateQuitCalls.includes(id)) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.duplicateQuitObservers.set(id, resolve);
    });
  }

  private allDuplicatesClosed(): boolean {
    return this.duplicates.length > 0 && this.duplicates.every((connection) => connection.status === 'end');
  }

  private notifyDuplicateClosed(): void {
    if (!this.allDuplicatesClosed()) {
      return;
    }

    for (const resolve of this.duplicateCloseObservers.splice(0)) {
      resolve();
    }
  }

  duplicate(options: MockRedisDuplicateOptions = {}): MockRedisConnection {
    this.duplicateSequence += 1;
    const id = `dup-${this.duplicateSequence}`;
    const duplicateIndex = this.duplicateSequence;
    this.duplicateOptions.push(options);
    const connection: MockRedisConnection = {
      connect: async () => {
        if (this.failConnectOnDuplicate === duplicateIndex) {
          throw new Error(`connect fail:${id}`);
        }

        connection.status = 'ready';
      },
      disconnect: () => {
        this.duplicateDisconnectCalls.push(id);
        connection.status = 'end';
        this.notifyDuplicateClosed();
      },
      id,
      maxRetriesPerRequest: Object.hasOwn(options, 'maxRetriesPerRequest') ? options.maxRetriesPerRequest : 20,
      quit: async () => {
        this.duplicateQuitCalls.push(id);
        this.duplicateQuitObservers.get(id)?.();
        this.duplicateQuitObservers.delete(id);

        if (this.hangQuitOnDuplicate === duplicateIndex) {
          await new Promise<void>((resolve) => {
            this.pendingDuplicateQuits.set(id, resolve);
          });
        }

        connection.status = 'end';
        this.notifyDuplicateClosed();
        return 'OK';
      },
      status: 'wait',
    };

    this.duplicates.push(connection);

    return connection;
  }

  async rpush(key: string, value: string): Promise<number> {
    const entries = this.deadLetters.get(key) ?? [];
    entries.push(value);
    this.deadLetters.set(key, entries);
    return entries.length;
  }

  async ltrim(key: string, start: number, stop: number): Promise<'OK'> {
    const entries = this.deadLetters.get(key) ?? [];

    const resolveIndex = (index: number): number => {
      if (index < 0) {
        return Math.max(entries.length + index, 0);
      }

      return Math.min(index, entries.length - 1);
    };

    if (entries.length === 0) {
      this.deadLetters.set(key, []);
      return 'OK';
    }

    const startIndex = resolveIndex(start);
    const stopIndex = resolveIndex(stop);

    if (startIndex > stopIndex) {
      this.deadLetters.set(key, []);
      return 'OK';
    }

    this.deadLetters.set(key, entries.slice(startIndex, stopIndex + 1));
    return 'OK';
  }

  async lrange(key: string, start: number, stop: number): Promise<string[]> {
    const entries = this.deadLetters.get(key) ?? [];
    const startIndex = start < 0 ? Math.max(entries.length + start, 0) : start;
    const stopIndex = stop < 0 ? entries.length + stop : stop;

    return entries.slice(startIndex, stopIndex + 1);
  }

  async quit(): Promise<'OK'> {
    this.quitCalls.push('shared');
    return 'OK';
  }
}

function createLogger(events: string[]): ApplicationLogger {
  return {
    debug(message: string, context?: string) {
      events.push(`debug:${context ?? 'none'}:${message}`);
    },
    error(message: string, error?: unknown, context?: string) {
      events.push(`error:${context ?? 'none'}:${message}:${error instanceof Error ? error.message : 'none'}`);
    },
    log(message: string, context?: string) {
      events.push(`log:${context ?? 'none'}:${message}`);
    },
    warn(message: string, context?: string) {
      events.push(`warn:${context ?? 'none'}:${message}`);
    },
  };
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

function snapshotDetailNumber(service: QueueLifecycleService, key: string): number {
  const value = service.createPlatformStatusSnapshot().details[key];

  return typeof value === 'number' ? value : 0;
}

async function waitForQueueWorkers(service: QueueLifecycleService): Promise<void> {
  const expectedReady = snapshotDetailNumber(service, 'workersDiscovered');

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const snapshot = service.createPlatformStatusSnapshot();
    const workersReady = snapshotDetailNumber(service, 'workersReady');
    const workerStartFailures = snapshotDetailNumber(service, 'workerStartFailures');

    if (snapshot.details.lifecycleState === 'started' && workersReady === expectedReady && workerStartFailures === 0) {
      return;
    }

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }

  throw new Error('Queue workers did not reach started readiness.');
}

async function waitForApplicationQueueWorkers(app: {
  container: { resolve<T>(token: unknown): Promise<T> };
}): Promise<void> {
  await waitForQueueWorkers(await app.container.resolve(QueueLifecycleService));
}

async function waitForFailedQueueRollback(service: QueueLifecycleService): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const snapshot = service.createPlatformStatusSnapshot();
    const queuesReady = snapshotDetailNumber(service, 'queuesReady');

    if (snapshot.details.lifecycleState === 'failed' && queuesReady === 0) {
      return;
    }

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }

  throw new Error('Queue startup failure did not roll back initialized resources.');
}

async function waitForRedisDuplicatesClosed(redis: MockRedisClient): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (redis.duplicates.length > 0 && redis.duplicates.every((connection) => connection.status === 'end')) {
      return;
    }

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }

  throw new Error('Queue-owned Redis duplicates did not close.');
}

describe('@fluojs/queue', () => {
  beforeEach(() => {
    bullmqState.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes queue worker metadata from @QueueWorker() using standard decorators', () => {
    class WelcomeJob {
      constructor(public readonly userId: string) {}
    }

    @QueueWorker(WelcomeJob, { attempts: 3, concurrency: 5, jobName: 'welcome-job' })
    class WelcomeWorker {
      async handle(_job: WelcomeJob): Promise<void> {}
    }

    expect(getQueueWorkerMetadata(WelcomeWorker)).toEqual({
      jobType: WelcomeJob,
      options: {
        attempts: 3,
        concurrency: 5,
        jobName: 'welcome-job',
      },
    });
  });

  it('resolves QueueLifecycleService directly and keeps QUEUE as a compatibility alias', async () => {
    const redis = new MockRedisClient();

    class RedisTestModule {}
    defineModule(RedisTestModule, {
      exports: [REDIS_CLIENT],
      global: true,
      providers: [
        {
          provide: REDIS_CLIENT,
          useValue: redis,
        },
      ],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisTestModule, QueueModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule);
    const queueByClass = await app.container.resolve(QueueLifecycleService);
    const queueByHelperToken = await app.container.resolve<QueueLifecycleService>(getQueueLifecycleServiceToken());
    const queueByToken = await app.container.resolve<Queue>(QUEUE);

    expect(queueByClass).toBeInstanceOf(QueueLifecycleService);
    expect(queueByHelperToken).toBe(queueByClass);
    expect(typeof queueByToken.enqueue).toBe('function');

    await app.close();
  });

  it('discovers queue workers across imported modules and rehydrates job prototypes before handle(job)', async () => {
    class SendWelcomeEmailJob {
      constructor(public readonly userId: string) {}

      subject(): string {
        return `welcome:${this.userId}`;
      }
    }

    class WorkerStore {
      isPrototypeRehydrated = false;
      subject = '';
    }

    @Inject(WorkerStore)
    @QueueWorker(SendWelcomeEmailJob)
    class SendWelcomeEmailWorker {
      constructor(private readonly store: WorkerStore) {}

      async handle(job: SendWelcomeEmailJob): Promise<void> {
        this.store.isPrototypeRehydrated = job instanceof SendWelcomeEmailJob;
        this.store.subject = job.subject();
      }
    }

    @Inject(QUEUE)
    class UserService {
      constructor(private readonly queue: Queue) {}

      async register(userId: string): Promise<string> {
        return this.queue.enqueue(new SendWelcomeEmailJob(userId));
      }
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      providers: [WorkerStore, SendWelcomeEmailWorker],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [FeatureModule, QueueModule.forRoot()],
      providers: [UserService],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    try {
      const userService = await app.container.resolve(UserService);
      const workerStore = await app.container.resolve(WorkerStore);
      await waitForApplicationQueueWorkers(app);

      const jobId = await userService.register('user-1');

      expect(jobId).toBe('1');
      expect(workerStore.isPrototypeRehydrated).toBe(true);
      expect(workerStore.subject).toBe('welcome:user-1');
    } finally {
      await app.close();
    }
  });

  it('enqueues ordered batches through BullMQ addBulk with per-job deduplication keys', async () => {
    // Given
    class SendReceiptJob {
      constructor(public readonly receiptId: string) {}
    }

    @QueueWorker(SendReceiptJob)
    class SendReceiptWorker {
      async handle(_job: SendReceiptJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [SendReceiptWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    try {
      const queue = await app.container.resolve<Queue>(QUEUE);

      // When
      const result = await queue.enqueueMany([
        { job: new SendReceiptJob('receipt-first'), options: { deduplicationKey: 'notification:email:first' } },
        { job: new SendReceiptJob('receipt-second'), options: { deduplicationKey: 'notification:email:second' } },
      ]);

      // Then
      const bullQueue = bullmqState.queues.get('SendReceiptJob');
      expect(result).toEqual(bullQueue?.jobs.map((job) => job.id));
      expect(bullQueue).toMatchObject({
        addBulkCalls: 1,
        addCalls: 0,
        jobs: [
          { data: { receiptId: 'receipt-first' }, opts: { jobId: expect.stringMatching(/^fluo-/) } },
          { data: { receiptId: 'receipt-second' }, opts: { jobId: expect.stringMatching(/^fluo-/) } },
        ],
      });
    } finally {
      await app.close();
    }
  });

  it('rejects an invalid later batch job before persisting earlier jobs', async () => {
    // Given
    class SendReceiptJob {
      constructor(public readonly receiptId: string) {}
    }

    class UnregisteredJob {
      constructor(public readonly receiptId: string) {}
    }

    @QueueWorker(SendReceiptJob)
    class SendReceiptWorker {
      async handle(_job: SendReceiptJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [SendReceiptWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    try {
      const queue = await app.container.resolve<Queue>(QUEUE);

      // When / Then
      await expect(
        queue.enqueueMany([
          { job: new SendReceiptJob('receipt-first') },
          { job: new UnregisteredJob('receipt-invalid') },
        ]),
      ).rejects.toThrow('No @QueueWorker() registered for job type UnregisteredJob.');
      expect(bullmqState.queues.get('SendReceiptJob')).toMatchObject({
        addBulkCalls: 0,
        addCalls: 0,
        jobs: [],
      });
    } finally {
      await app.close();
    }
  });

  it('rejects valid batch jobs targeting distinct queues before calling addBulk or persisting either job', async () => {
    // Given
    class FirstReceiptJob {
      constructor(public readonly receiptId: string) {}
    }

    class SecondReceiptJob {
      constructor(public readonly receiptId: string) {}
    }

    @QueueWorker(FirstReceiptJob, { jobName: 'first-receipt-job' })
    class FirstReceiptWorker {
      async handle(_job: FirstReceiptJob): Promise<void> {}
    }

    @QueueWorker(SecondReceiptJob, { jobName: 'second-receipt-job' })
    class SecondReceiptWorker {
      async handle(_job: SecondReceiptJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [FirstReceiptWorker, SecondReceiptWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    try {
      const queue = await app.container.resolve<Queue>(QUEUE);

      // When / Then
      await expect(
        queue.enqueueMany([
          { job: new FirstReceiptJob('receipt-first') },
          { job: new SecondReceiptJob('receipt-second') },
        ]),
      ).rejects.toThrow('Queue batch jobs must target one registered worker queue.');
      expect(bullmqState.queues.get('first-receipt-job')).toMatchObject({
        addBulkCalls: 0,
        jobs: [],
      });
      expect(bullmqState.queues.get('second-receipt-job')).toMatchObject({
        addBulkCalls: 0,
        jobs: [],
      });
    } finally {
      await app.close();
    }
  });

  it('maps a colon-bearing deduplication key to a stable BullMQ-safe job id', async () => {
    // Given
    class SendReceiptJob {
      constructor(public readonly receiptId: string) {}
    }

    @QueueWorker(SendReceiptJob)
    class SendReceiptWorker {
      async handle(_job: SendReceiptJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [SendReceiptWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    try {
      const queue = await app.container.resolve<Queue>(QUEUE);
      const deduplicationKey = 'notification:email:payment-received';
      const expectedJobId = 'fluo-fe7e6f032c190d2e815ccd9f0afb2da5dc02548f90254460b1a00706a081818b';
      await waitForApplicationQueueWorkers(app);

      // When
      const result = await Promise.all([
        queue.enqueue(new SendReceiptJob('receipt-1'), { deduplicationKey }),
        queue.enqueue(new SendReceiptJob('receipt-1'), { deduplicationKey }),
      ]);

      // Then
      expect(result).toEqual([expectedJobId, expectedJobId]);
      expect(bullmqState.queues.get('SendReceiptJob')?.jobs).toHaveLength(1);
      expect(bullmqState.queues.get('SendReceiptJob')?.jobs).toMatchObject([{ opts: { jobId: expectedJobId } }]);
    } finally {
      await app.close();
    }
  });

  it('maps a numeric-only deduplication key to a stable BullMQ-safe job id', async () => {
    // Given
    class SendReceiptJob {
      constructor(public readonly receiptId: string) {}
    }

    @QueueWorker(SendReceiptJob)
    class SendReceiptWorker {
      async handle(_job: SendReceiptJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [SendReceiptWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    try {
      const queue = await app.container.resolve<Queue>(QUEUE);
      const deduplicationKey = '3167';
      const expectedJobId = 'fluo-dcd0ea5b0fea71aa19678a266ac3620df54c68aef9e329a31f969a3862ba9168';
      await waitForApplicationQueueWorkers(app);

      // When
      const result = await Promise.all([
        queue.enqueue(new SendReceiptJob('receipt-1'), { deduplicationKey }),
        queue.enqueue(new SendReceiptJob('receipt-1'), { deduplicationKey }),
      ]);

      // Then
      expect(result).toEqual([expectedJobId, expectedJobId]);
      expect(bullmqState.queues.get('SendReceiptJob')?.jobs).toHaveLength(1);
      expect(bullmqState.queues.get('SendReceiptJob')?.jobs).toMatchObject([{ opts: { jobId: expectedJobId } }]);
    } finally {
      await app.close();
    }
  });

  it('resolves a named Redis client when clientName is configured', async () => {
    const NAMED_REDIS_CLIENT = getRedisClientToken('jobs');

    class NamedJob {
      constructor(public readonly userId: string) {}
    }

    class WorkerStore {
      handled: string[] = [];
    }

    class WorkerStoreModule {}
    defineModule(WorkerStoreModule, {
      exports: [WorkerStore],
      providers: [WorkerStore],
    });

    @Inject(WorkerStore)
    @QueueWorker(NamedJob)
    class NamedWorker {
      constructor(private readonly store: WorkerStore) {}

      async handle(job: NamedJob): Promise<void> {
        this.store.handled.push(job.userId);
      }
    }

    @Inject(QUEUE)
    class UserService {
      constructor(private readonly queue: Queue) {}

      async enqueue(userId: string): Promise<string> {
        return this.queue.enqueue(new NamedJob(userId));
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot({ clientName: 'jobs' })],
      providers: [NamedWorker, UserService, WorkerStore],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: NAMED_REDIS_CLIENT, useValue: redis }],
    });
    const userService = await app.container.resolve(UserService);
    const workerStore = await app.container.resolve(WorkerStore);
    await waitForApplicationQueueWorkers(app);

    await expect(userService.enqueue('user-9')).resolves.toBe('1');
    expect(workerStore.handled).toEqual(['user-9']);

    await app.close();
  });

  it('duplicates Redis with the BullMQ worker retry constraint without taking shared client ownership', async () => {
    class BullMqStartupJob {
      constructor(public readonly value: string) {}
    }

    class WorkerStore {
      handled: string[] = [];
    }

    @Inject(WorkerStore)
    @QueueWorker(BullMqStartupJob)
    class BullMqStartupWorker {
      constructor(private readonly store: WorkerStore) {}

      async handle(job: BullMqStartupJob): Promise<void> {
        this.store.handled.push(job.value);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [BullMqStartupWorker, WorkerStore],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);
    const service = await app.container.resolve(QueueLifecycleService);
    const workerStore = await app.container.resolve(WorkerStore);
    await waitForApplicationQueueWorkers(app);

    await expect(queue.enqueue(new BullMqStartupJob('ready'))).resolves.toBe('1');
    expect(workerStore.handled).toEqual(['ready']);
    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        dependencies: ['redis.default'],
        queuesReady: 1,
        workersDiscovered: 1,
        workersReady: 1,
      },
      ownership: {
        externallyManaged: false,
        ownsResources: true,
      },
    });
    expect(redis.duplicateOptions).toEqual([{ maxRetriesPerRequest: null }, { maxRetriesPerRequest: null }]);
    expect(redis.duplicates.every((connection) => connection.maxRetriesPerRequest === null)).toBe(true);

    await app.close();

    expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
    expect(redis.quitCalls).toEqual([]);
    expect(redis.disconnectCalls).toEqual([]);
  });

  it('bounds a never-settling Queue close and continues Queue-owned Redis cleanup', async () => {
    const loggerEvents: string[] = [];

    class HangingQueueCloseJob {}

    @QueueWorker(HangingQueueCloseJob)
    class HangingQueueCloseWorker {
      async handle(_job: HangingQueueCloseJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot({ workerShutdownTimeoutMs: 10 })],
      providers: [HangingQueueCloseWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const queueCloseStarted = withTimeout(
      bullmqState.waitForQueueClose('HangingQueueCloseJob'),
      10,
      () => new Error('Queue close did not begin before shutdown timeout.'),
    );

    bullmqState.queueCloseHangs.add('HangingQueueCloseJob');
    vi.useFakeTimers();
    const closing = app.close();
    let closed = false;
    void closing.then(() => {
      closed = true;
    });

    try {
      await queueCloseStarted;

      expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(false);

      await vi.advanceTimersByTimeAsync(10);

      expect(closed).toBe(true);
      expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
      expect(loggerEvents).toContain(
        'error:QueueLifecycleService:Failed to close queue within shutdown timeout.:queue shutdown timed out',
      );
    } finally {
      bullmqState.releaseQueueClose('HangingQueueCloseJob');
      await closing;
    }
  });

  it('bounds a never-settling Queue-owned Redis quit and force-disconnects it', async () => {
    const loggerEvents: string[] = [];

    class HangingRedisQuitJob {}

    @QueueWorker(HangingRedisQuitJob)
    class HangingRedisQuitWorker {
      async handle(_job: HangingRedisQuitJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot({ workerShutdownTimeoutMs: 10 })],
      providers: [HangingRedisQuitWorker],
    });

    const redis = new MockRedisClient();
    redis.hangQuitOnDuplicate = 1;
    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const duplicateQuitStarted = withTimeout(
      redis.waitForDuplicateQuit('dup-1'),
      10,
      () => new Error('Queue-owned Redis quit did not begin before shutdown timeout.'),
    );

    vi.useFakeTimers();
    const closing = app.close();
    let closed = false;
    void closing.then(() => {
      closed = true;
    });

    try {
      await duplicateQuitStarted;

      expect(redis.duplicates[1]?.status).not.toBe('end');

      await vi.advanceTimersByTimeAsync(10);

      expect(closed).toBe(true);
      expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
      expect(redis.duplicateQuitCalls).toEqual(['dup-1', 'dup-2']);
      expect(redis.duplicateDisconnectCalls).toEqual(['dup-1']);
      expect(redis.disconnectCalls).toEqual([]);
      expect(loggerEvents).toContain(
        'error:QueueLifecycleService:Failed to close queue-owned Redis connection within shutdown timeout.:queue-owned Redis connection shutdown timed out',
      );
    } finally {
      redis.releaseDuplicateQuit('dup-1');
      await closing;
    }
  });

  it('rejects duplicate default scoped queue registrations with a deterministic error', async () => {
    class FirstQueueFeatureModule {}
    defineModule(FirstQueueFeatureModule, {
      imports: [QueueModule.forRoot({ global: false })],
    });

    class SecondQueueFeatureModule {}
    defineModule(SecondQueueFeatureModule, {
      imports: [QueueModule.forRoot({ global: false })],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [FirstQueueFeatureModule, SecondQueueFeatureModule],
    });

    const redis = new MockRedisClient();

    await expect(
      FluoFactory.create(AppModule, {
        providers: [{ provide: REDIS_CLIENT, useValue: redis }],
      }),
    ).rejects.toThrow(
      'Duplicate @fluojs/queue scope "default" registered. Provide a unique QueueModule.forRoot({ scope }) value for each scoped queue registration.',
    );
  });

  it('allows one scoped registration module to be re-imported through multiple feature modules', async () => {
    const registration = QueueModule.forRoot({ global: false, scope: 'jobs' });
    class FirstQueueFeatureModule {}
    defineModule(FirstQueueFeatureModule, { imports: [registration] });
    class SecondQueueFeatureModule {}
    defineModule(SecondQueueFeatureModule, { imports: [registration] });
    class AppModule {}
    defineModule(AppModule, { imports: [FirstQueueFeatureModule, SecondQueueFeatureModule] });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: new MockRedisClient() }],
    });

    await expect(app.container.resolve(getQueueToken('jobs'))).resolves.toBeDefined();
    await app.close();
  });

  it('rejects mixed-copy duplicate scoped queue registrations before creating workers', async () => {
    const moduleUrl = new URL('./module.ts', import.meta.url);
    const firstCopy = await import(`${moduleUrl.href}?module-copy=first`);
    const secondCopy = await import(`${moduleUrl.href}?module-copy=second`);
    class FirstQueueFeatureModule {}
    defineModule(FirstQueueFeatureModule, {
      imports: [firstCopy.QueueModule.forRoot({ global: false, scope: 'jobs' })],
    });
    class SecondQueueFeatureModule {}
    defineModule(SecondQueueFeatureModule, {
      imports: [secondCopy.QueueModule.forRoot({ global: false, scope: 'jobs' })],
    });
    class AppModule {}
    defineModule(AppModule, {
      imports: [FirstQueueFeatureModule, SecondQueueFeatureModule],
    });

    const redis = new MockRedisClient();

    await expect(
      FluoFactory.create(AppModule, {
        providers: [{ provide: REDIS_CLIENT, useValue: redis }],
      }),
    ).rejects.toThrow('Duplicate @fluojs/queue scope "jobs" registered.');
    expect(bullmqState.workers.size).toBe(0);
  });

  it('rejects duplicate explicit scoped queue registrations with a deterministic error', async () => {
    class FirstQueueFeatureModule {}
    defineModule(FirstQueueFeatureModule, {
      imports: [QueueModule.forRoot({ global: false, scope: 'jobs' })],
    });

    class SecondQueueFeatureModule {}
    defineModule(SecondQueueFeatureModule, {
      imports: [QueueModule.forRoot({ global: false, scope: 'jobs' })],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [FirstQueueFeatureModule, SecondQueueFeatureModule],
    });

    const redis = new MockRedisClient();

    await expect(
      FluoFactory.create(AppModule, {
        providers: [{ provide: REDIS_CLIENT, useValue: redis }],
      }),
    ).rejects.toThrow(
      'Duplicate @fluojs/queue scope "jobs" registered. Provide a unique QueueModule.forRoot({ scope }) value for each scoped queue registration.',
    );
  });

  it('ignores unrelated application values that structurally resemble queue registration metadata', async () => {
    class LookalikeModuleType {}

    const LOOKALIKE_TOKEN = Symbol('app.lookalike-queue-context');

    class LookalikeContextModule {}
    defineModule(LookalikeContextModule, {
      providers: [
        {
          provide: LOOKALIKE_TOKEN,
          useValue: {
            moduleType: LookalikeModuleType,
            options: {},
            registrationTokens: [],
            scope: 'jobs',
          },
        },
      ],
    });

    class QueueFeatureModule {}
    defineModule(QueueFeatureModule, {
      imports: [QueueModule.forRoot({ global: false, scope: 'jobs' })],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [LookalikeContextModule, QueueFeatureModule],
    });

    const redis = new MockRedisClient();

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    await expect(app.container.resolve(getQueueToken('jobs'))).resolves.toBeDefined();

    await app.close();
  });

  it('keeps distinct explicit queue scopes isolated through public scoped token helpers', async () => {
    class FirstScopedJob {
      constructor(public readonly id: string) {}
    }

    class SecondScopedJob {
      constructor(public readonly id: string) {}
    }

    class WorkerStore {
      handled: string[] = [];
    }

    class ScopedWorkerStoreModule {}
    defineModule(ScopedWorkerStoreModule, {
      exports: [WorkerStore],
      providers: [WorkerStore],
    });

    @Inject(WorkerStore)
    @QueueWorker(FirstScopedJob)
    class FirstScopedWorker {
      constructor(private readonly store: WorkerStore) {}

      async handle(job: FirstScopedJob): Promise<void> {
        this.store.handled.push(`first:${job.id}`);
      }
    }

    @Inject(WorkerStore)
    @QueueWorker(SecondScopedJob)
    class SecondScopedWorker {
      constructor(private readonly store: WorkerStore) {}

      async handle(job: SecondScopedJob): Promise<void> {
        this.store.handled.push(`second:${job.id}`);
      }
    }

    @Inject(getQueueToken('first'))
    class FirstScopedUserService {
      constructor(private readonly queue: Queue) {}

      async enqueue(id: string): Promise<string> {
        return this.queue.enqueue(new FirstScopedJob(id));
      }
    }

    @Inject(getQueueToken('second'))
    class SecondScopedUserService {
      constructor(private readonly queue: Queue) {}

      async enqueue(id: string): Promise<string> {
        return this.queue.enqueue(new SecondScopedJob(id));
      }
    }

    class FirstQueueFeatureModule {}
    defineModule(FirstQueueFeatureModule, {
      imports: [QueueModule.forRoot({ global: false, scope: 'first' }), ScopedWorkerStoreModule],
      providers: [FirstScopedWorker, FirstScopedUserService],
    });

    class SecondQueueFeatureModule {}
    defineModule(SecondQueueFeatureModule, {
      imports: [QueueModule.forRoot({ global: false, scope: 'second' }), ScopedWorkerStoreModule],
      providers: [SecondScopedWorker, SecondScopedUserService],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [FirstQueueFeatureModule, SecondQueueFeatureModule, ScopedWorkerStoreModule],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    try {
      const firstQueue = await app.container.resolve<Queue>(getQueueToken('first'));
      const firstService = await app.container.resolve<QueueLifecycleService>(getQueueLifecycleServiceToken('first'));
      const secondQueue = await app.container.resolve<Queue>(getQueueToken('second'));
      const secondService = await app.container.resolve<QueueLifecycleService>(getQueueLifecycleServiceToken('second'));
      const firstUserService = await app.container.resolve(FirstScopedUserService);
      const secondUserService = await app.container.resolve(SecondScopedUserService);
      const workerStore = await app.container.resolve(WorkerStore);
      await waitForQueueWorkers(firstService);
      await waitForQueueWorkers(secondService);

      await expect(firstQueue.enqueue(new FirstScopedJob('1'))).resolves.toBe('1');
      await expect(firstQueue.enqueue(new SecondScopedJob('2'))).rejects.toThrow(
        'No @QueueWorker() registered for job type SecondScopedJob.',
      );
      await expect(secondQueue.enqueue(new SecondScopedJob('3'))).resolves.toBe('2');
      await expect(secondQueue.enqueue(new FirstScopedJob('4'))).rejects.toThrow(
        'No @QueueWorker() registered for job type FirstScopedJob.',
      );
      await expect(firstUserService.enqueue('5')).resolves.toBe('3');
      await expect(secondUserService.enqueue('6')).resolves.toBe('4');
      expect(workerStore.handled).toEqual(['first:1', 'second:3', 'first:5', 'second:6']);
      expect(firstService.createPlatformStatusSnapshot().details).toMatchObject({
        queuesReady: 1,
        workersDiscovered: 1,
        workersReady: 1,
      });
      expect(secondService.createPlatformStatusSnapshot().details).toMatchObject({
        queuesReady: 1,
        workersDiscovered: 1,
        workersReady: 1,
      });
    } finally {
      await app.close();
    }
  });

  it('rejects blank explicit queue scopes during module registration', () => {
    expect(() => QueueModule.forRoot({ global: false, scope: '   ' })).toThrow(
      'Queue scope must be a non-empty string when provided.',
    );
    expect(() => getQueueToken('')).toThrow('Queue scope must be a non-empty string when provided.');
    expect(() => getQueueLifecycleServiceToken('  ')).toThrow('Queue scope must be a non-empty string when provided.');
  });

  it('rejects blank ownership namespaces during module registration', () => {
    expect(() => QueueModule.forRoot({ ownershipNamespace: '   ' })).toThrow(
      'Queue ownership namespace must be a non-empty string when provided.',
    );
  });

  it('resolves a named Redis client through sibling Redis and Queue module imports', async () => {
    class ScopedRedisJob {
      constructor(public readonly id: string) {}
    }

    class ScopedRedisWorkerStore {
      handled: string[] = [];
    }

    @Inject(ScopedRedisWorkerStore)
    @QueueWorker(ScopedRedisJob)
    class ScopedRedisWorker {
      constructor(private readonly store: ScopedRedisWorkerStore) {}

      async handle(job: ScopedRedisJob): Promise<void> {
        this.store.handled.push(job.id);
      }
    }

    @Inject(getQueueToken('jobs'))
    class ScopedRedisUserService {
      constructor(private readonly queue: Queue) {}

      async enqueue(id: string): Promise<string> {
        return this.queue.enqueue(new ScopedRedisJob(id));
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        RedisModule.forRoot({ name: 'jobs' }),
        QueueModule.forRoot({ clientName: 'jobs', global: false, scope: 'jobs' }),
      ],
      providers: [ScopedRedisWorker, ScopedRedisUserService, ScopedRedisWorkerStore],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: getRedisClientToken('jobs'), useValue: redis }],
    });

    try {
      const service = await app.container.resolve(ScopedRedisUserService);
      const queueLifecycle = await app.container.resolve<QueueLifecycleService>(getQueueLifecycleServiceToken('jobs'));
      const store = await app.container.resolve(ScopedRedisWorkerStore);
      await waitForQueueWorkers(queueLifecycle);

      await expect(service.enqueue('named-1')).resolves.toBe('1');
      expect(store.handled).toEqual(['named-1']);
    } finally {
      await app.close();
    }
  });

  it('does not resolve hidden Redis providers outside the queue module graph', async () => {
    class HiddenRedisJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(HiddenRedisJob)
    class HiddenRedisWorker {
      async handle(_job: HiddenRedisJob): Promise<void> {}
    }

    const hiddenRedisToken = getRedisClientToken('hidden');

    class HiddenRedisModule {}
    defineModule(HiddenRedisModule, {
      providers: [{ provide: hiddenRedisToken, useValue: new MockRedisClient() }],
    });

    class QueueFeatureModule {}
    defineModule(QueueFeatureModule, {
      imports: [QueueModule.forRoot({ clientName: 'hidden', global: false, scope: 'hidden-redis' })],
      providers: [HiddenRedisWorker],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [HiddenRedisModule, QueueFeatureModule],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow(
      '@fluojs/queue cannot access Redis client token Symbol(fluo.redis.client:hidden) from queue scope "hidden-redis". Import and export the matching RedisModule.forRoot(...) registration through the same module graph.',
    );
  });

  it('restricts non-global queue worker discovery to modules that can see the queue provider', async () => {
    class VisibleJob {
      constructor(public readonly id: string) {}
    }

    class HiddenJob {
      constructor(public readonly id: string) {}
    }

    class WorkerStore {
      handled: string[] = [];
    }

    @Inject(WorkerStore)
    @QueueWorker(VisibleJob)
    class VisibleWorker {
      constructor(private readonly store: WorkerStore) {}

      async handle(job: VisibleJob): Promise<void> {
        this.store.handled.push(`visible:${job.id}`);
      }
    }

    @QueueWorker(HiddenJob)
    class HiddenWorker {
      async handle(_job: HiddenJob): Promise<void> {}
    }

    class VisibleModule {}
    defineModule(VisibleModule, {
      imports: [QueueModule.forRoot({ global: false })],
      providers: [VisibleWorker, WorkerStore],
    });

    class HiddenModule {}
    defineModule(HiddenModule, {
      providers: [HiddenWorker],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [VisibleModule, HiddenModule],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);
    const service = await app.container.resolve(QueueLifecycleService);
    const workerStore = await app.container.resolve(WorkerStore);
    await waitForApplicationQueueWorkers(app);

    await expect(queue.enqueue(new VisibleJob('1'))).resolves.toBe('1');
    await expect(queue.enqueue(new HiddenJob('2'))).rejects.toThrow(
      'No @QueueWorker() registered for job type HiddenJob.',
    );
    expect(workerStore.handled).toEqual(['visible:1']);
    expect(service.createPlatformStatusSnapshot().details).toMatchObject({
      queuesReady: 1,
      workersDiscovered: 1,
      workersReady: 1,
    });
    expect(bullmqState.workers.has('HiddenJob')).toBe(false);

    await app.close();
  });

  it('warns and skips @QueueWorker() classes registered with non-singleton scopes', async () => {
    const loggerEvents: string[] = [];

    class ScopedJob {
      constructor(public readonly id: string) {}
    }

    @Scope('transient')
    @QueueWorker(ScopedJob)
    class TransientWorker {
      async handle(_job: ScopedJob): Promise<void> {}
    }

    @Scope('request')
    @QueueWorker(ScopedJob, { jobName: 'request-worker' })
    class RequestControllerWorker {
      async handle(_job: ScopedJob): Promise<void> {}
    }

    defineControllerMetadata(RequestControllerWorker, { basePath: '/queue-scope-test' });

    class AppModule {}
    defineModule(AppModule, {
      controllers: [RequestControllerWorker],
      imports: [QueueModule.forRoot()],
      providers: [TransientWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);

    await expect(queue.enqueue(new ScopedJob('x'))).rejects.toThrow(
      'No @QueueWorker() registered for job type ScopedJob.',
    );
    expect(
      loggerEvents.some((event) =>
        event.includes(
          'warn:QueueLifecycleService:TransientWorker in module AppModule declares @QueueWorker() but is registered with transient scope.',
        ),
      ),
    ).toBe(true);
    expect(
      loggerEvents.some((event) =>
        event.includes(
          'warn:QueueLifecycleService:RequestControllerWorker in module AppModule declares @QueueWorker() but is registered with request scope.',
        ),
      ),
    ).toBe(true);

    await app.close();
  });

  it('rejects duplicate job class workers before BullMQ resource creation regardless of provider order', async () => {
    class DuplicateJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(DuplicateJob)
    class FirstDuplicateWorker {
      async handle(_job: DuplicateJob): Promise<void> {}
    }

    @QueueWorker(DuplicateJob)
    class SecondDuplicateWorker {
      async handle(_job: DuplicateJob): Promise<void> {}
    }

    for (const providers of [
      [FirstDuplicateWorker, SecondDuplicateWorker],
      [SecondDuplicateWorker, FirstDuplicateWorker],
    ]) {
      class AppModule {}
      defineModule(AppModule, {
        imports: [QueueModule.forRoot()],
        providers,
      });

      const redis = new MockRedisClient();

      await expect(
        FluoFactory.create(AppModule, {
          providers: [{ provide: REDIS_CLIENT, useValue: redis }],
        }),
      ).rejects.toThrow('Duplicate @QueueWorker() registration for job type DuplicateJob.');
      expect(bullmqState.queues).toHaveLength(0);
      expect(bullmqState.workers).toHaveLength(0);
      expect(redis.duplicates).toHaveLength(0);
    }
  });

  it('rejects duplicate job names before BullMQ resource creation regardless of provider order', async () => {
    class FirstNamedJob {
      constructor(public readonly id: string) {}
    }

    class SecondNamedJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(FirstNamedJob, { jobName: 'shared-job' })
    class FirstNamedWorker {
      async handle(_job: FirstNamedJob): Promise<void> {}
    }

    @QueueWorker(SecondNamedJob, { jobName: 'shared-job' })
    class SecondNamedWorker {
      async handle(_job: SecondNamedJob): Promise<void> {}
    }

    for (const providers of [
      [FirstNamedWorker, SecondNamedWorker],
      [SecondNamedWorker, FirstNamedWorker],
    ]) {
      class AppModule {}
      defineModule(AppModule, {
        imports: [QueueModule.forRoot()],
        providers,
      });

      const redis = new MockRedisClient();

      await expect(
        FluoFactory.create(AppModule, {
          providers: [{ provide: REDIS_CLIENT, useValue: redis }],
        }),
      ).rejects.toThrow('Duplicate queue job name shared-job.');
      expect(bullmqState.queues).toHaveLength(0);
      expect(bullmqState.workers).toHaveLength(0);
      expect(redis.duplicates).toHaveLength(0);
    }
  });

  it('uses decorator attempts/backoff and writes dead-letter records on terminal failure', async () => {
    const loggerEvents: string[] = [];

    class FailingJob {
      constructor(public readonly target: string) {}
    }

    @QueueWorker(FailingJob, {
      attempts: 2,
      backoff: { delayMs: 250, type: 'exponential' },
      jobName: 'failing-job',
    })
    class FailingWorker {
      async handle(_job: FailingJob): Promise<void> {
        throw new Error('failed on purpose');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot({ defaultAttempts: 5, defaultConcurrency: 4 })],
      providers: [FailingWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    try {
      const queue = await app.container.resolve<Queue>(QUEUE);
      await waitForApplicationQueueWorkers(app);

      const jobId = await queue.enqueue(new FailingJob('invoice-1'));

      expect(jobId).toBe('1');
      const queueJobs = bullmqState.queues.get('failing-job')?.jobs ?? [];

      expect(queueJobs).toHaveLength(1);
      expect(queueJobs[0]?.opts.attempts).toBe(2);
      expect(queueJobs[0]?.opts.backoff).toEqual({
        delay: 250,
        type: 'exponential',
      });
      expect(bullmqState.workers.get('failing-job')?.failures).toBe(2);

      const deadLetters = redis.deadLetters.get('fluo:queue:dead-letter:failing-job') ?? [];

      expect(deadLetters).toHaveLength(1);
      expect(JSON.parse(deadLetters[0]!)).toMatchObject({
        attemptsMade: 2,
        errorMessage: 'failed on purpose',
        jobId: '1',
        jobName: 'failing-job',
        payload: { target: 'invoice-1' },
      });
      expect(loggerEvents.some((event) => event.includes('Failed to append dead-letter record'))).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('inspects dead letters through the public queue facade without mutating stored records', async () => {
    // Given
    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
    });

    const redis = new MockRedisClient();
    const key = 'fluo:queue:dead-letter:invoice';
    const storedRecords = [
      '{invalid-json',
      JSON.stringify({
        attemptsMade: 1,
        errorMessage: 'invoice render failed',
        failedAt: '2026-07-10T00:00:00.000Z',
        jobId: 'job-1',
        jobName: 'invoice',
        payload: { invoiceId: 'invoice-1' },
      }),
    ];
    redis.deadLetters.set(key, storedRecords);
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    try {
      const queue = await app.container.resolve<Queue>(QUEUE);

      // When
      const result = await queue.inspectDeadLetters('invoice', { limit: 2 });

      // Then
      expect(result.records.map((record) => record.jobId)).toEqual(['job-1']);
      expect(result.malformedRecordCount).toBe(1);
      expect(redis.deadLetters.get(key)).toEqual(storedRecords);
    } finally {
      await app.close();
    }
  });

  it('keeps dead-letter payload immutable when worker mutates nested payload fields', async () => {
    class MutableFailingJob {
      constructor(public readonly meta: { role: string }) {}
    }

    @QueueWorker(MutableFailingJob, {
      attempts: 1,
      jobName: 'mutable-failing-job',
    })
    class MutableFailingWorker {
      async handle(job: MutableFailingJob): Promise<void> {
        job.meta.role = 'mutated';
        throw new Error('mutated and failed');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [MutableFailingWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);
    await waitForApplicationQueueWorkers(app);

    await queue.enqueue(new MutableFailingJob({ role: 'original' }));

    const deadLetters = redis.deadLetters.get('fluo:queue:dead-letter:mutable-failing-job') ?? [];
    expect(deadLetters).toHaveLength(1);
    expect(JSON.parse(deadLetters[0]!)).toMatchObject({
      payload: {
        meta: {
          role: 'original',
        },
      },
    });

    await app.close();
  });

  it('trims dead-letter lists to the configured module retention budget', async () => {
    class TrimmedDeadLetterJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(TrimmedDeadLetterJob, { attempts: 1, jobName: 'trimmed-dead-letter-job' })
    class TrimmedDeadLetterWorker {
      async handle(_job: TrimmedDeadLetterJob): Promise<void> {
        throw new Error('trim me');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot({ defaultDeadLetterMaxEntries: 2 })],
      providers: [TrimmedDeadLetterWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);
    await waitForApplicationQueueWorkers(app);

    await queue.enqueue(new TrimmedDeadLetterJob('job-1'));
    await queue.enqueue(new TrimmedDeadLetterJob('job-2'));
    await queue.enqueue(new TrimmedDeadLetterJob('job-3'));

    const deadLetters = redis.deadLetters.get('fluo:queue:dead-letter:trimmed-dead-letter-job') ?? [];

    expect(deadLetters).toHaveLength(2);
    expect(deadLetters.map((entry) => JSON.parse(entry).payload.id)).toEqual(['job-2', 'job-3']);

    await app.close();
  });

  it('keeps the public QueueModule.forRoot() dead-letter retention default at 1_000 entries', async () => {
    class DefaultRetentionDeadLetterJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(DefaultRetentionDeadLetterJob, { attempts: 1, jobName: 'default-retention-dead-letter-job' })
    class DefaultRetentionDeadLetterWorker {
      async handle(_job: DefaultRetentionDeadLetterJob): Promise<void> {
        throw new Error('retain by default');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [DefaultRetentionDeadLetterWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    try {
      const queue = await app.container.resolve<Queue>(QUEUE);
      await waitForApplicationQueueWorkers(app);

      for (let index = 1; index <= 1_001; index += 1) {
        await queue.enqueue(new DefaultRetentionDeadLetterJob(`job-${index}`));
      }

      const deadLetters = redis.deadLetters.get('fluo:queue:dead-letter:default-retention-dead-letter-job') ?? [];

      expect(deadLetters).toHaveLength(1_000);
      expect(JSON.parse(deadLetters[0]!).payload.id).toBe('job-2');
      expect(JSON.parse(deadLetters[deadLetters.length - 1]!).payload.id).toBe('job-1001');
    } finally {
      await app.close();
    }
  });

  it('allows opting out of dead-letter trimming with defaultDeadLetterMaxEntries: false', async () => {
    class UnboundedDeadLetterJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(UnboundedDeadLetterJob, { attempts: 1, jobName: 'unbounded-dead-letter-job' })
    class UnboundedDeadLetterWorker {
      async handle(_job: UnboundedDeadLetterJob): Promise<void> {
        throw new Error('keep all dead letters');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot({ defaultDeadLetterMaxEntries: false })],
      providers: [UnboundedDeadLetterWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);
    await waitForApplicationQueueWorkers(app);

    await queue.enqueue(new UnboundedDeadLetterJob('job-1'));
    await queue.enqueue(new UnboundedDeadLetterJob('job-2'));
    await queue.enqueue(new UnboundedDeadLetterJob('job-3'));

    const deadLetters = redis.deadLetters.get('fluo:queue:dead-letter:unbounded-dead-letter-job') ?? [];

    expect(deadLetters).toHaveLength(3);

    await app.close();
  });

  it('defers workers for jobs enqueued during onApplicationBootstrap until bootstrap readiness', async () => {
    class BootstrapJob {
      constructor(public readonly value: string) {}
    }

    class WorkerStore {
      received: string[] = [];
      receivedDuringBootstrap = false;
    }

    const bootstrapState = { running: false };

    @Inject(WorkerStore)
    @QueueWorker(BootstrapJob)
    class BootstrapWorker {
      constructor(private readonly store: WorkerStore) {}

      async handle(job: BootstrapJob): Promise<void> {
        this.store.receivedDuringBootstrap = bootstrapState.running;
        this.store.received.push(job.value);
      }
    }

    @Inject(QUEUE)
    class BootstrapPublisher {
      constructor(private readonly queue: Queue) {}

      async onApplicationBootstrap(): Promise<void> {
        bootstrapState.running = true;
        await this.queue.enqueue(new BootstrapJob('bootstrapped'));
        bootstrapState.running = false;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [WorkerStore, BootstrapWorker, BootstrapPublisher],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    try {
      const workerStore = await app.container.resolve(WorkerStore);

      await waitForApplicationQueueWorkers(app);
      expect(workerStore.received).toEqual(['bootstrapped']);
      expect(workerStore.receivedDuringBootstrap).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('keeps workers stopped while later async onApplicationBootstrap hooks are still pending', async () => {
    class LaterBootstrapJob {
      constructor(public readonly value: string) {}
    }

    class WorkerStore {
      received: string[] = [];
      receivedDuringLaterBootstrap = false;
    }

    const laterBootstrapState = { running: false };

    @Inject(WorkerStore)
    @QueueWorker(LaterBootstrapJob)
    class LaterBootstrapWorker {
      constructor(private readonly store: WorkerStore) {}

      async handle(job: LaterBootstrapJob): Promise<void> {
        this.store.receivedDuringLaterBootstrap = laterBootstrapState.running;
        this.store.received.push(job.value);
      }
    }

    @Inject(QUEUE)
    class BootstrapPublisher {
      constructor(private readonly queue: Queue) {}

      async onApplicationBootstrap(): Promise<void> {
        await this.queue.enqueue(new LaterBootstrapJob('queued-before-later-hook'));
      }
    }

    class LaterAsyncBootstrapHook {
      async onApplicationBootstrap(): Promise<void> {
        laterBootstrapState.running = true;
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
        laterBootstrapState.running = false;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [WorkerStore, LaterBootstrapWorker, BootstrapPublisher, LaterAsyncBootstrapHook],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const workerStore = await app.container.resolve(WorkerStore);

    await waitForApplicationQueueWorkers(app);
    expect(workerStore.received).toEqual(['queued-before-later-hook']);
    expect(workerStore.receivedDuringLaterBootstrap).toBe(false);

    await app.close();
  });

  it('reports workers as not ready until BullMQ processors start after bootstrap readiness', async () => {
    const releaseBootstrapReady = createDeferred<void>();

    class DeferredReadyJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(DeferredReadyJob)
    class DeferredReadyWorker {
      async handle(_job: DeferredReadyJob): Promise<void> {}
    }

    class AppModule {}

    const redis = new MockRedisClient();
    const container = {
      has: (token: unknown) => token === REDIS_CLIENT,
      resolve: async (token: unknown) => {
        if (token === REDIS_CLIENT) {
          return redis;
        }

        return new DeferredReadyWorker();
      },
    };
    const service = new QueueLifecycleService(
      {
        defaultAttempts: 1,
        defaultConcurrency: 1,
        defaultDeadLetterMaxEntries: 1_000,
        global: true,
        ownershipEnforcement: 'warn',
        workerShutdownTimeoutMs: 30_000,
      },
      redis,
      container as never,
      [
        {
          definition: { providers: [DeferredReadyWorker] },
          type: AppModule,
        },
      ] as never,
      createLogger([]),
      { wait: () => releaseBootstrapReady.promise },
    );

    await service.onApplicationBootstrap();

    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        lifecycleState: 'started',
        workerStartFailures: 0,
        workersDiscovered: 1,
        workersReady: 0,
      },
      health: {
        reason: 'Queue workers are waiting for BullMQ processors to start.',
        status: 'degraded',
      },
      readiness: {
        reason: 'Queue workers are waiting for BullMQ processors to start.',
        status: 'degraded',
      },
    });

    releaseBootstrapReady.resolve();
    await waitForQueueWorkers(service);

    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        lifecycleState: 'started',
        workersDiscovered: 1,
        workersReady: 1,
      },
      health: { status: 'healthy' },
      readiness: { status: 'ready' },
    });

    await service.onApplicationShutdown();
  });

  it('marks queue lifecycle failed when BullMQ worker run rejects', async () => {
    const loggerEvents: string[] = [];

    class RunFailureJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(RunFailureJob)
    class RunFailureWorker {
      async handle(_job: RunFailureJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [RunFailureWorker],
    });

    bullmqState.failWorkerRun.add('RunFailureJob');

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const service = await app.container.resolve(QueueLifecycleService);

    await waitForFailedQueueRollback(service);

    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        lastWorkerStartFailure: 'worker run fail:RunFailureJob',
        lifecycleState: 'failed',
        queuesReady: 0,
        workerStartFailures: 1,
        workersDiscovered: 1,
        workersReady: 0,
      },
      health: {
        reason: 'Queue worker startup failed.',
        status: 'unhealthy',
      },
      readiness: {
        reason: 'Queue worker startup failed.',
        status: 'not-ready',
      },
    });
    expect(
      loggerEvents.some((event) =>
        event.includes(
          'error:QueueLifecycleService:Failed to start queue worker RunFailureWorker after application bootstrap.',
        ),
      ),
    ).toBe(true);
    expect(bullmqState.queues.get('RunFailureJob')?.closeCalls).toBe(1);
    expect(bullmqState.workers.get('RunFailureJob')?.closeCalls).toBe(1);
    await waitForRedisDuplicatesClosed(redis);
    expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
    await expect(service.enqueue(new RunFailureJob('after-failure'))).rejects.toThrow(
      'Queue lifecycle state is failed.',
    );

    await app.close();
  });

  it('marks queue lifecycle failed when BullMQ worker run rejects after the call returns', async () => {
    const loggerEvents: string[] = [];

    class AsyncRunFailureJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(AsyncRunFailureJob)
    class AsyncRunFailureWorker {
      async handle(_job: AsyncRunFailureJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [AsyncRunFailureWorker],
    });

    bullmqState.pendingWorkerRunRejections.add('AsyncRunFailureJob');

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const service = await app.container.resolve(QueueLifecycleService);

    // Worker.run() already returned a still-pending Promise and startup
    // completed, so only the post-startup rejection path can fail below.
    expect(bullmqState.workers.get('AsyncRunFailureJob')?.closeCalls).toBe(0);
    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: { lifecycleState: 'started', workerStartFailures: 0, workersReady: 1 },
    });

    // Subscribe to the terminal rollback signal before triggering the
    // rejection so completion is observed, never waited out.
    const rollbackCompleted = redis.whenAllDuplicatesClosed();

    bullmqState.rejectWorkerRun('AsyncRunFailureJob', new Error('worker run rejected:AsyncRunFailureJob'));

    await expect(
      withTimeout(
        rollbackCompleted,
        1_000,
        () => new Error('Queue startup failure did not roll back initialized resources.'),
      ),
    ).resolves.toBeUndefined();

    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        lastWorkerStartFailure: 'worker run rejected:AsyncRunFailureJob',
        lifecycleState: 'failed',
        queuesReady: 0,
        workerStartFailures: 1,
        workersDiscovered: 1,
        workersReady: 0,
      },
      health: {
        reason: 'Queue worker startup failed.',
        status: 'unhealthy',
      },
      readiness: {
        reason: 'Queue worker startup failed.',
        status: 'not-ready',
      },
    });
    expect(
      loggerEvents.some((event) =>
        event.includes(
          'error:QueueLifecycleService:Failed to start queue worker AsyncRunFailureWorker after application bootstrap.:worker run rejected:AsyncRunFailureJob',
        ),
      ),
    ).toBe(true);
    expect(bullmqState.queues.get('AsyncRunFailureJob')?.closeCalls).toBe(1);
    expect(bullmqState.workers.get('AsyncRunFailureJob')?.closeCalls).toBe(1);
    expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
    await expect(service.enqueue(new AsyncRunFailureJob('after-async-failure'))).rejects.toThrow(
      'Queue lifecycle state is failed.',
    );

    await app.close();
  });

  it('does not start later workers after an earlier worker startup failure', async () => {
    const loggerEvents: string[] = [];

    class FirstFailureJob {
      constructor(public readonly id: string) {}
    }

    class LaterStartJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(FirstFailureJob)
    class FirstFailureWorker {
      async handle(_job: FirstFailureJob): Promise<void> {}
    }

    @QueueWorker(LaterStartJob)
    class LaterStartWorker {
      async handle(_job: LaterStartJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [FirstFailureWorker, LaterStartWorker],
    });

    bullmqState.failWorkerRun.add('FirstFailureJob');

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const service = await app.container.resolve(QueueLifecycleService);

    await waitForFailedQueueRollback(service);

    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        lastWorkerStartFailure: 'worker run fail:FirstFailureJob',
        lifecycleState: 'failed',
        queuesReady: 0,
        workerStartFailures: 1,
        workersDiscovered: 2,
        workersReady: 0,
      },
    });
    expect(bullmqState.workers.get('FirstFailureJob')?.running).toBe(false);
    expect(bullmqState.workers.get('LaterStartJob')?.running).toBe(false);
    expect(bullmqState.workers.get('FirstFailureJob')?.closeCalls).toBe(1);
    expect(bullmqState.workers.get('LaterStartJob')?.closeCalls).toBe(1);

    await app.close();
  });

  it('closes owned resources but waits for the admitted dead-letter write before shutdown settles', async () => {
    const deadLetterStarted = createDeferred<void>();
    const releaseDeadLetter = createDeferred<void>();

    class ShutdownFailingJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(ShutdownFailingJob, { attempts: 1, jobName: 'shutdown-failing-job' })
    class ShutdownFailingWorker {
      async handle(_job: ShutdownFailingJob): Promise<void> {
        throw new Error('shutdown failure');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [ShutdownFailingWorker],
    });

    const redis = new MockRedisClient();
    const originalRpush = redis.rpush.bind(redis);
    redis.rpush = async (key: string, value: string): Promise<number> => {
      deadLetterStarted.resolve();
      await releaseDeadLetter.promise;
      return originalRpush(key, value);
    };

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);
    await waitForApplicationQueueWorkers(app);

    const enqueuePromise = queue.enqueue(new ShutdownFailingJob('job-1'));
    let closePromise: Promise<void> | undefined;
    let closeSettled = false;
    try {
      await deadLetterStarted.promise;
      closePromise = app.close();
      void closePromise.then(
        () => {
          closeSettled = true;
        },
        () => {
          closeSettled = true;
        },
      );
      await redis.whenAllDuplicatesClosed();
      // Let the close chain settle if it incorrectly skipped the pending write.
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(closeSettled).toBe(false);
      expect(bullmqState.workers.get('shutdown-failing-job')?.closeCalls).toBe(1);
      expect(bullmqState.queues.get('shutdown-failing-job')?.closeCalls).toBe(1);
      expect(redis.duplicateQuitCalls).toEqual(redis.duplicates.map((connection) => connection.id));
      expect(redis.disconnectCalls).toEqual([]);
      expect(redis.quitCalls).toEqual([]);
    } finally {
      releaseDeadLetter.resolve();
      await Promise.all([enqueuePromise, closePromise ?? app.close()]);
    }

    const deadLetters = redis.deadLetters.get('fluo:queue:dead-letter:shutdown-failing-job') ?? [];
    expect(deadLetters).toHaveLength(1);
    expect(JSON.parse(deadLetters[0])).toMatchObject({
      jobName: 'shutdown-failing-job',
      errorMessage: 'shutdown failure',
      payload: { id: 'job-1' },
    });
    expect(closeSettled).toBe(true);
  });

  it('drains dead-letter writes during worker startup rollback before Redis state is released', async () => {
    vi.useFakeTimers();
    const loggerEvents: string[] = [];
    const releaseBootstrapReady = createDeferred<void>();

    class StartupRollbackDeadLetterJob {
      constructor(public readonly id: string) {}
    }

    class StartupRollbackFailureJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(StartupRollbackDeadLetterJob, { attempts: 1, jobName: 'startup-rollback-dead-letter-job' })
    class StartupRollbackDeadLetterWorker {
      async handle(_job: StartupRollbackDeadLetterJob): Promise<void> {
        throw new Error('startup rollback terminal failure');
      }
    }

    @QueueWorker(StartupRollbackFailureJob, { jobName: 'startup-rollback-failing-start-job' })
    class StartupRollbackFailureWorker {
      async handle(_job: StartupRollbackFailureJob): Promise<void> {}
    }

    class AppModule {}

    const redis = new MockRedisClient();
    redis.rpush = () => new Promise<number>(() => undefined);

    const container = {
      has: (token: unknown) => token === REDIS_CLIENT,
      resolve: async (token: unknown) => {
        if (token === REDIS_CLIENT) {
          return redis;
        }

        if (token === StartupRollbackDeadLetterWorker) {
          return new StartupRollbackDeadLetterWorker();
        }

        return new StartupRollbackFailureWorker();
      },
    };
    const service = new QueueLifecycleService(
      {
        defaultAttempts: 1,
        defaultConcurrency: 1,
        defaultDeadLetterMaxEntries: 1_000,
        global: true,
        ownershipEnforcement: 'warn',
        workerShutdownTimeoutMs: 30_000,
      },
      redis,
      container as never,
      [
        {
          definition: { providers: [StartupRollbackDeadLetterWorker, StartupRollbackFailureWorker] },
          type: AppModule,
        },
      ] as never,
      createLogger(loggerEvents),
      { wait: () => releaseBootstrapReady.promise },
    );

    bullmqState.failWorkerRun.add('startup-rollback-failing-start-job');

    await service.onApplicationBootstrap();
    await service.enqueue(new StartupRollbackDeadLetterJob('job-1'));

    releaseBootstrapReady.resolve();
    await vi.advanceTimersByTimeAsync(0);

    expect(service.createPlatformStatusSnapshot().details).toMatchObject({
      lifecycleState: 'failed',
      pendingDeadLetterWrites: 1,
      queuesReady: 0,
    });

    await vi.advanceTimersByTimeAsync(5_000);
    await vi.advanceTimersByTimeAsync(0);

    expect(
      loggerEvents.filter((event) =>
        event.includes('error:QueueLifecycleService:Dead-letter write did not complete within shutdown timeout.'),
      ),
    ).toHaveLength(1);
    expect(service.createPlatformStatusSnapshot().details).toMatchObject({
      lifecycleState: 'failed',
      pendingDeadLetterWrites: 0,
      queuesReady: 0,
    });
  });

  it('closes Queue-owned Redis duplicates without closing the shared client when duplicate connect fails', async () => {
    // Given
    class DuplicateConnectFailureJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(DuplicateConnectFailureJob)
    class DuplicateConnectFailureWorker {
      async handle(_job: DuplicateConnectFailureJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [DuplicateConnectFailureWorker],
    });

    const redis = new MockRedisClient();
    redis.failConnectOnDuplicate = 2;

    // When
    const bootstrap = FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    // Then
    await expect(bootstrap).rejects.toThrow('connect fail:dup-2');
    expect(redis.duplicates).toHaveLength(2);
    expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
    expect(redis.quitCalls).toEqual([]);
    expect(redis.disconnectCalls).toEqual([]);
  });

  it('rolls back partially initialized workers, queues, and connections when startup fails', async () => {
    class StartupFirstJob {
      constructor(public readonly id: string) {}
    }

    class StartupSecondJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(StartupFirstJob)
    class StartupFirstWorker {
      async handle(_job: StartupFirstJob): Promise<void> {}
    }

    @QueueWorker(StartupSecondJob)
    class StartupSecondWorker {
      async handle(_job: StartupSecondJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [StartupFirstWorker, StartupSecondWorker],
    });

    bullmqState.failWorkerCreation.add('StartupSecondJob');

    const redis = new MockRedisClient();

    await expect(
      FluoFactory.create(AppModule, {
        providers: [{ provide: REDIS_CLIENT, useValue: redis }],
      }),
    ).rejects.toThrow('worker construct fail:StartupSecondJob');

    expect(bullmqState.queues.get('StartupFirstJob')?.closeCalls).toBe(1);
    expect(bullmqState.workers.get('StartupFirstJob')?.closeCalls).toBe(1);
    expect(redis.duplicates.length).toBe(4);
    expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
  });

  it('waits for in-flight startup before closing queue-owned resources during shutdown', async () => {
    const releaseStartup = createDeferred<void>();
    const loggerEvents: string[] = [];

    class SlowStartupJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(SlowStartupJob)
    class SlowStartupWorker {
      async handle(_job: SlowStartupJob): Promise<void> {}
    }

    class AppModule {}

    const redis = new MockRedisClient();
    const originalDuplicate = redis.duplicate.bind(redis);
    let duplicateCount = 0;
    redis.duplicate = (options: MockRedisDuplicateOptions = {}): MockRedisConnection => {
      duplicateCount += 1;
      const connection = originalDuplicate(options);
      const originalConnect = connection.connect;

      connection.connect = async () => {
        if (duplicateCount === 1) {
          await releaseStartup.promise;
        }

        await originalConnect();
      };

      return connection;
    };

    const container = {
      has: (token: unknown) => token === REDIS_CLIENT,
      resolve: async (token: unknown) => {
        if (token === REDIS_CLIENT) {
          return redis;
        }

        return new SlowStartupWorker();
      },
    };
    const service = new QueueLifecycleService(
      {
        defaultAttempts: 1,
        defaultConcurrency: 1,
        defaultDeadLetterMaxEntries: 1_000,
        global: true,
        ownershipEnforcement: 'warn',
        workerShutdownTimeoutMs: 30_000,
      },
      redis,
      container as never,
      [
        {
          definition: { providers: [SlowStartupWorker] },
          type: AppModule,
        },
      ] as never,
      createLogger(loggerEvents),
    );

    const startupPromise = service.onApplicationBootstrap();
    await Promise.resolve();

    const shutdownPromise = service.onApplicationShutdown();
    await Promise.resolve();

    releaseStartup.resolve();

    await startupPromise;
    await shutdownPromise;

    expect(bullmqState.workers.get('SlowStartupJob')?.closeCalls).toBe(1);
    expect(bullmqState.queues.get('SlowStartupJob')?.closeCalls).toBe(1);
    expect(redis.duplicates).toHaveLength(2);
    expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
  });

  it('keeps shutdown terminal when in-flight startup fails during shutdown', async () => {
    const releaseStartup = createDeferred<void>();
    const loggerEvents: string[] = [];

    class FailingStartupOverlapJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(FailingStartupOverlapJob)
    class FailingStartupOverlapWorker {
      async handle(_job: FailingStartupOverlapJob): Promise<void> {}
    }

    class AppModule {}

    const redis = new MockRedisClient();
    const originalDuplicate = redis.duplicate.bind(redis);
    redis.duplicate = (options: MockRedisDuplicateOptions = {}): MockRedisConnection => {
      const connection = originalDuplicate(options);
      const originalConnect = connection.connect;

      connection.connect = async () => {
        await releaseStartup.promise;
        await originalConnect();
      };

      return connection;
    };

    const container = {
      has: (token: unknown) => token === REDIS_CLIENT,
      resolve: async (token: unknown) => {
        if (token === REDIS_CLIENT) {
          return redis;
        }

        return new FailingStartupOverlapWorker();
      },
    };
    const service = new QueueLifecycleService(
      {
        defaultAttempts: 1,
        defaultConcurrency: 1,
        defaultDeadLetterMaxEntries: 1_000,
        global: true,
        ownershipEnforcement: 'warn',
        workerShutdownTimeoutMs: 30_000,
      },
      redis,
      container as never,
      [
        {
          definition: { providers: [FailingStartupOverlapWorker] },
          type: AppModule,
        },
      ] as never,
      createLogger(loggerEvents),
    );

    const startupPromise = service.onApplicationBootstrap();
    await Promise.resolve();

    const shutdownPromise = service.onApplicationShutdown();
    await Promise.resolve();

    releaseStartup.reject(new Error('startup overlap failed'));

    await expect(startupPromise).rejects.toThrow('startup overlap failed');
    await shutdownPromise;

    expect(service.createPlatformStatusSnapshot().details).toMatchObject({ lifecycleState: 'stopped' });
    expect(redis.duplicates).toHaveLength(1);
    expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
    await expect(service.enqueue(new FailingStartupOverlapJob('after-stop'))).rejects.toThrow(
      'Queue lifecycle state is stopped.',
    );
  });

  it('returns deterministic state-aware errors for enqueue after shutdown', async () => {
    class ShutdownStateJob {
      constructor(public readonly value: string) {}
    }

    @QueueWorker(ShutdownStateJob)
    class ShutdownStateWorker {
      async handle(_job: ShutdownStateJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [ShutdownStateWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const queue = await app.container.resolve<Queue>(QUEUE);

    await app.close();

    await expect(queue.enqueue(new ShutdownStateJob('x'))).rejects.toThrow('Queue lifecycle state is stopped.');
  });

  it('times out dead-letter drain writes during shutdown and logs once', async () => {
    vi.useFakeTimers();
    const loggerEvents: string[] = [];

    class TimeoutFailingJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(TimeoutFailingJob, { attempts: 1, jobName: 'timeout-failing-job' })
    class TimeoutFailingWorker {
      async handle(_job: TimeoutFailingJob): Promise<void> {
        throw new Error('timeout failure');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [TimeoutFailingWorker],
    });

    const redis = new MockRedisClient();
    redis.rpush = () => new Promise<number>(() => undefined);

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);
    await vi.advanceTimersByTimeAsync(0);

    await queue.enqueue(new TimeoutFailingJob('job-1'));

    const closePromise = app.close();
    await vi.advanceTimersByTimeAsync(5_000);
    await closePromise;

    expect(
      loggerEvents.filter((event) =>
        event.includes('error:QueueLifecycleService:Dead-letter write did not complete within shutdown timeout.'),
      ),
    ).toHaveLength(1);
  });

  it('bounds worker shutdown when an active processor does not settle', async () => {
    vi.useFakeTimers();
    const loggerEvents: string[] = [];

    class HangingProcessorJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(HangingProcessorJob, { jobName: 'hanging-processor-job' })
    class HangingProcessorWorker {
      async handle(_job: HangingProcessorJob): Promise<void> {
        await new Promise<void>(() => undefined);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot({ workerShutdownTimeoutMs: 25 })],
      providers: [HangingProcessorWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);
    const service = await app.container.resolve(QueueLifecycleService);
    await vi.advanceTimersByTimeAsync(0);

    void queue.enqueue(new HangingProcessorJob('job-1'));
    await Promise.resolve();

    const closePromise = app.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(service.createPlatformStatusSnapshot().details).toMatchObject({ lifecycleState: 'stopping' });
    await expect(queue.enqueue(new HangingProcessorJob('job-while-stopping'))).rejects.toThrow(
      'Queue lifecycle state is stopping.',
    );
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(26);
    await closePromise;

    const worker = bullmqState.workers.get('hanging-processor-job');
    expect(worker?.closeCalls).toBe(2);
    expect(bullmqState.queues.get('hanging-processor-job')?.closeCalls).toBe(1);
    expect(redis.duplicates).toHaveLength(2);
    expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
    expect(redis.quitCalls).toEqual([]);
    expect(redis.disconnectCalls).toEqual([]);
    expect(loggerEvents.some((event) => event.includes('Failed to close queue worker within shutdown timeout.'))).toBe(
      true,
    );
  });

  it('bounds a hanging force-close and continues owned resource cleanup', async () => {
    vi.useFakeTimers();
    const loggerEvents: string[] = [];

    // Given
    class HangingForceCloseJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(HangingForceCloseJob, { jobName: 'hanging-force-close-job' })
    class HangingForceCloseWorker {
      async handle(_job: HangingForceCloseJob): Promise<void> {
        await new Promise<void>(() => undefined);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot({ workerShutdownTimeoutMs: 25 })],
      providers: [HangingForceCloseWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);
    await vi.advanceTimersByTimeAsync(0);

    void queue.enqueue(new HangingForceCloseJob('job-1'));
    await Promise.resolve();
    bullmqState.forceCloseHangs.add('hanging-force-close-job');

    // When
    const closePromise = app.close();

    try {
      await vi.advanceTimersByTimeAsync(25);
      expect(bullmqState.workers.get('hanging-force-close-job')?.closeCalls).toBe(2);
      expect(bullmqState.queues.get('hanging-force-close-job')?.closeCalls).toBe(0);

      await vi.advanceTimersByTimeAsync(25);

      // Then
      expect(bullmqState.queues.get('hanging-force-close-job')?.closeCalls).toBe(1);
      await closePromise;
      expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
      expect(loggerEvents.some((event) => event.includes('Failed to force close queue worker during shutdown.'))).toBe(
        true,
      );
    } finally {
      bullmqState.releaseForceClose('hanging-force-close-job');
      await closePromise;
    }
  });

  it('keeps the public QueueModule.forRoot() worker shutdown timeout default at 30_000ms', async () => {
    vi.useFakeTimers();
    const loggerEvents: string[] = [];

    class DefaultShutdownTimeoutJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(DefaultShutdownTimeoutJob, { jobName: 'default-shutdown-timeout-job' })
    class DefaultShutdownTimeoutWorker {
      async handle(_job: DefaultShutdownTimeoutJob): Promise<void> {
        await new Promise<void>(() => undefined);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [DefaultShutdownTimeoutWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    try {
      const queue = await app.container.resolve<Queue>(QUEUE);
      const service = await app.container.resolve(QueueLifecycleService);
      await vi.advanceTimersByTimeAsync(0);

      void queue.enqueue(new DefaultShutdownTimeoutJob('job-1'));
      await Promise.resolve();

      const closePromise = app.close();
      await vi.advanceTimersByTimeAsync(0);
      expect(service.createPlatformStatusSnapshot().details).toMatchObject({ lifecycleState: 'stopping' });

      const worker = bullmqState.workers.get('default-shutdown-timeout-job');
      expect(worker?.closeCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(29_999);
      expect(worker?.closeCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(1);
      await closePromise;

      expect(worker?.closeCalls).toBe(2);
      expect(
        loggerEvents.some((event) => event.includes('Failed to close queue worker within shutdown timeout.')),
      ).toBe(true);
    } finally {
      const shutdown = app.close();
      await vi.advanceTimersByTimeAsync(30_001);
      await shutdown;
    }
  });

  it('rejects enqueue payloads that do not serialize to JSON objects', async () => {
    class ArrayPayloadJob {
      toJSON(): unknown[] {
        return ['not-object'];
      }
    }

    @QueueWorker(ArrayPayloadJob)
    class ArrayPayloadWorker {
      async handle(_job: ArrayPayloadJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [ArrayPayloadWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);
    await waitForApplicationQueueWorkers(app);

    await expect(queue.enqueue(new ArrayPayloadJob())).rejects.toThrow(
      'Queue payload must be a plain object after JSON serialization.',
    );

    await app.close();
  });

  it('surfaces processor contract errors when worker instances do not implement handle(job)', async () => {
    class MissingHandleJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(MissingHandleJob)
    class MissingHandleWorker {}

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [MissingHandleWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const queue = await app.container.resolve<Queue>(QUEUE);
    await waitForApplicationQueueWorkers(app);

    await expect(queue.enqueue(new MissingHandleJob('job-1'))).resolves.toBe('1');

    const deadLetters = redis.deadLetters.get('fluo:queue:dead-letter:MissingHandleJob') ?? [];
    expect(deadLetters).toHaveLength(1);
    expect(JSON.parse(deadLetters[0]!)).toMatchObject({
      errorMessage: 'Queue worker MissingHandleWorker must implement handle(job).',
      jobName: 'MissingHandleJob',
    });

    await app.close();
  });

  it('rejects Redis clients that cannot create queue-owned BullMQ duplicate connections', async () => {
    class RedisShapeJob {
      constructor(public readonly id: string) {}
    }

    @QueueWorker(RedisShapeJob)
    class RedisShapeWorker {
      async handle(_job: RedisShapeJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [RedisShapeWorker],
    });

    await expect(
      FluoFactory.create(AppModule, {
        providers: [
          {
            provide: REDIS_CLIENT,
            useValue: { lrange: async () => [], ltrim: async () => 'OK', rpush: async () => 1 },
          },
        ],
      }),
    ).rejects.toThrow(
      '@fluojs/queue requires a Redis client with duplicate(), lrange(), rpush(), and ltrim() methods.',
    );
  });

  it('passes rate limiter options from @QueueWorker() to Bull worker configuration', async () => {
    class RateLimitedJob {
      constructor(public readonly value: string) {}
    }

    @QueueWorker(RateLimitedJob, { rateLimiter: { duration: 1_000, max: 10 } })
    class RateLimitedWorker {
      async handle(_job: RateLimitedJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [RateLimitedWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    await app.container.resolve<Queue>(QUEUE);

    const worker = bullmqState.workers.get('RateLimitedJob');
    expect(worker?.workerOpts.limiter).toEqual({
      duration: 1_000,
      max: 10,
    });

    await app.close();
  });

  it('normalizes invalid decorator rate limiter values before creating Bull worker', async () => {
    class InvalidRateLimitedJob {
      constructor(public readonly value: string) {}
    }

    @QueueWorker(InvalidRateLimitedJob, { rateLimiter: { duration: -500, max: 0 } })
    class InvalidRateLimitedWorker {
      async handle(_job: InvalidRateLimitedJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot()],
      providers: [InvalidRateLimitedWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    await app.container.resolve<Queue>(QUEUE);

    const worker = bullmqState.workers.get('InvalidRateLimitedJob');
    expect(worker?.workerOpts.limiter).toEqual({
      duration: 1_000,
      max: 1,
    });

    await app.close();
  });

  it('normalizes invalid module defaultRateLimiter values before creating Bull worker', async () => {
    class DefaultRateLimitedJob {
      constructor(public readonly value: string) {}
    }

    @QueueWorker(DefaultRateLimitedJob)
    class DefaultRateLimitedWorker {
      async handle(_job: DefaultRateLimitedJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [QueueModule.forRoot({ defaultRateLimiter: { duration: Number.NaN, max: -3 } })],
      providers: [DefaultRateLimitedWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    await app.container.resolve<Queue>(QUEUE);

    const worker = bullmqState.workers.get('DefaultRateLimitedJob');
    expect(worker?.workerOpts.limiter).toEqual({
      duration: 1_000,
      max: 1,
    });

    await app.close();
  });

  it('applies module defaults for attempts/concurrency and shuts down idempotently', async () => {
    class DefaultedJob {
      constructor(public readonly value: string) {}
    }

    @QueueWorker(DefaultedJob)
    class DefaultedWorker {
      async handle(_job: DefaultedJob): Promise<void> {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        QueueModule.forRoot({
          defaultAttempts: 4,
          defaultBackoff: { delayMs: 600, type: 'fixed' },
          defaultConcurrency: 3,
        }),
      ],
      providers: [DefaultedWorker],
    });

    const redis = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    try {
      const queue = await app.container.resolve<Queue>(QUEUE);
      await waitForApplicationQueueWorkers(app);

      await queue.enqueue(new DefaultedJob('ok'));

      const worker = bullmqState.workers.get('DefaultedJob');
      const queueJobs = bullmqState.queues.get('DefaultedJob')?.jobs ?? [];

      expect(worker?.workerOpts.concurrency).toBe(3);
      expect(queueJobs[0]?.opts.attempts).toBe(4);
      expect(queueJobs[0]?.opts.backoff).toEqual({
        delay: 600,
        type: 'fixed',
      });

      await app.close();
      await app.close();

      expect(worker?.closeCalls).toBe(1);
      expect(bullmqState.queues.get('DefaultedJob')?.closeCalls).toBe(1);
      expect(redis.duplicates.every((connection) => connection.status === 'end')).toBe(true);
    } finally {
      await app.close();
    }
  });
});
