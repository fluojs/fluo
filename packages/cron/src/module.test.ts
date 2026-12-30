import { Inject, Scope } from '@fluojs/core';
import { defineControllerMetadata } from '@fluojs/core/internal';
import { getRedisClientToken, REDIS_CLIENT } from '@fluojs/redis';
import { type ApplicationLogger, FluoFactory, defineModule } from '@fluojs/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Cron, Interval, Timeout } from './decorators.js';
import { CronExpression } from './expressions.js';
import { getSchedulingTaskMetadataEntries } from './metadata.js';
import { CronModule, normalizeCronModuleOptions } from './module.js';
import type { CronLifecycleService } from './service.js';
import { SCHEDULING_REGISTRY } from './tokens.js';
import type {
  CronModuleOptions,
  CronScheduledJob,
  CronScheduleOptions,
  CronScheduler,
  SchedulingRegistry,
} from './types.js';

interface Deferred<T> {
  promise: Promise<T>;
  reject: (reason?: unknown) => void;
  resolve: (value: T | PromiseLike<T>) => void;
}

interface ScheduledRecord {
  callback: () => Promise<void>;
  expression: string;
  options: CronScheduleOptions;
  stop: ReturnType<typeof vi.fn>;
  tick: () => Promise<void>;
}

class InMemoryLockRedisClient {
  private readonly locks = new Map<string, string>();
  renewalCalls = 0;

  hasLock(key: string): boolean {
    return this.locks.has(key);
  }

  async set(key: string, value: string, _mode: 'PX', _ttl: number, _existence: 'NX'): Promise<'OK' | null> {
    if (this.locks.has(key)) {
      return null;
    }

    this.locks.set(key, value);
    return 'OK';
  }

  async eval(script: string, _keysLength: number, key: string, owner: string, _ttl?: string): Promise<number> {
    if (this.locks.get(key) !== owner) {
      return 0;
    }

    if (script.includes('PEXPIRE')) {
      this.renewalCalls += 1;
      return 1;
    }

    if (!script.includes('DEL')) {
      return 0;
    }

    this.locks.delete(key);
    return 1;
  }
}

class LockLossOnRenewRedisClient {
  private readonly locks = new Map<string, string>();

  async set(key: string, value: string, _mode: 'PX', _ttl: number, _existence: 'NX'): Promise<'OK' | null> {
    if (this.locks.has(key)) {
      return null;
    }

    this.locks.set(key, value);
    return 'OK';
  }

  async eval(script: string, _keysLength: number, key: string, owner: string, _ttl?: string): Promise<number> {
    if (script.includes('PEXPIRE')) {
      if (this.locks.get(key) !== owner) {
        return 0;
      }

      this.locks.delete(key);
      return 0;
    }

    if (!script.includes('DEL')) {
      return 0;
    }

    if (this.locks.get(key) !== owner) {
      return 0;
    }

    this.locks.delete(key);
    return 1;
  }
}

class RenewalErrorOnRenewRedisClient {
  private readonly locks = new Map<string, string>();

  async set(key: string, value: string, _mode: 'PX', _ttl: number, _existence: 'NX'): Promise<'OK' | null> {
    if (this.locks.has(key)) {
      return null;
    }

    this.locks.set(key, value);
    return 'OK';
  }

  async eval(script: string, _keysLength: number, key: string, owner: string, _ttl?: string): Promise<number> {
    if (script.includes('PEXPIRE')) {
      throw new Error('renew failed');
    }

    if (!script.includes('DEL')) {
      return 0;
    }

    if (this.locks.get(key) !== owner) {
      return 0;
    }

    this.locks.delete(key);
    return 1;
  }
}

class OverlappingRenewalRedisClient {
  private readonly locks = new Map<string, string>();
  readonly firstRenewalStarted = createDeferred<void>();
  renewalCalls = 0;
  releaseCalls = 0;

  constructor(private readonly firstRenewalResult: Deferred<number>) {}

  hasLock(key: string): boolean {
    return this.locks.has(key);
  }

  async set(key: string, value: string, _mode: 'PX', _ttl: number, _existence: 'NX'): Promise<'OK' | null> {
    if (this.locks.has(key)) {
      return null;
    }

    this.locks.set(key, value);
    return 'OK';
  }

  async eval(script: string, _keysLength: number, key: string, owner: string, _ttl?: string): Promise<number> {
    if (script.includes('PEXPIRE')) {
      this.renewalCalls += 1;

      if (this.renewalCalls === 1) {
        this.firstRenewalStarted.resolve();
        return await this.firstRenewalResult.promise;
      }

      return this.locks.get(key) === owner ? 1 : 0;
    }

    if (!script.includes('DEL')) {
      return 0;
    }

    if (!key.includes('__probe')) {
      this.releaseCalls += 1;
    }

    if (this.locks.get(key) !== owner) {
      return 0;
    }

    this.locks.delete(key);
    return 1;
  }
}

class ReleaseErrorOnceRedisClient extends InMemoryLockRedisClient {
  releaseAttempts = 0;

  override async eval(script: string, keysLength: number, key: string, owner: string, ttl?: string): Promise<number> {
    if (script.includes('DEL') && !key.includes('__probe')) {
      this.releaseAttempts += 1;

      if (this.releaseAttempts === 1) {
        throw new Error('release failed once');
      }
    }

    return await super.eval(script, keysLength, key, owner, ttl);
  }
}

class HangingShutdownReleaseRedisClient extends InMemoryLockRedisClient {
  releaseAttempts = 0;
  private readonly hangingRelease = new Promise<number>(() => {});

  override async eval(script: string, keysLength: number, key: string, owner: string, ttl?: string): Promise<number> {
    if (script.includes('DEL') && !key.includes('__probe')) {
      this.releaseAttempts += 1;

      if (this.releaseAttempts === 1) {
        throw new Error('release failed before shutdown');
      }

      return await this.hangingRelease;
    }

    return await super.eval(script, keysLength, key, owner, ttl);
  }
}

class RedisResolutionProbeClient extends InMemoryLockRedisClient {
  setAttempts = 0;

  override async set(key: string, value: string, mode: 'PX', ttl: number, existence: 'NX'): Promise<'OK' | null> {
    this.setAttempts += 1;
    return await super.set(key, value, mode, ttl, existence);
  }
}

class AcquireFailureAfterProbeRedisClient extends InMemoryLockRedisClient {
  lockAcquireAttempts = 0;
  failNextAcquire = true;

  override async set(key: string, value: string, mode: 'PX', ttl: number, existence: 'NX'): Promise<'OK' | null> {
    if (key.includes('__probe')) {
      return await super.set(key, value, mode, ttl, existence);
    }

    this.lockAcquireAttempts += 1;

    if (this.failNextAcquire) {
      this.failNextAcquire = false;
      throw new Error('redis unavailable');
    }

    return await super.set(key, value, mode, ttl, existence);
  }
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

async function settleCronTeardown(): Promise<void> {
  await Promise.resolve();

  if (vi.isFakeTimers()) {
    await vi.runOnlyPendingTimersAsync();
  }

  await Promise.resolve();
}

async function closeApplication(app: { close(): Promise<void> }): Promise<void> {
  await app.close();
  await settleCronTeardown();
}

function createManualScheduler(): { records: ScheduledRecord[]; scheduler: CronScheduler } {
  const records: ScheduledRecord[] = [];
  const scheduler: CronScheduler = (expression, options, callback): CronScheduledJob => {
    let stopped = false;
    const stop = vi.fn(() => {
      stopped = true;
    });
    const record: ScheduledRecord = {
      callback,
      expression,
      options,
      stop,
      tick: async () => {
        if (stopped) {
          return;
        }

        await callback();
      },
    };

    records.push(record);

    return {
      stop,
    };
  };

  return { records, scheduler };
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

describe('@fluojs/cron', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await settleCronTeardown();
    vi.useRealTimers();
  });

  it('writes cron metadata from @Cron() using standard decorators', () => {
    class TaskService {
      @Cron(CronExpression.EVERY_10_SECONDS, { name: 'heartbeat', timezone: 'UTC' })
      heartbeat() {}
    }

    const entries = getSchedulingTaskMetadataEntries(TaskService.prototype);

    expect(entries).toEqual([
      {
        metadata: {
          expression: CronExpression.EVERY_10_SECONDS,
          kind: 'cron',
          options: {
            name: 'heartbeat',
            timezone: 'UTC',
          },
        },
        propertyKey: 'heartbeat',
      },
    ]);
  });

  it('writes interval and timeout metadata using standard decorators', () => {
    class TaskService {
      @Interval(1_000, { name: 'heartbeat-interval' })
      heartbeat() {}

      @Timeout(5_000, { name: 'initial-timeout' })
      startupSync() {}
    }

    const entries = getSchedulingTaskMetadataEntries(TaskService.prototype);

    expect(entries).toEqual([
      {
        metadata: {
          kind: 'interval',
          ms: 1_000,
          options: {
            name: 'heartbeat-interval',
          },
        },
        propertyKey: 'heartbeat',
      },
      {
        metadata: {
          kind: 'timeout',
          ms: 5_000,
          options: {
            name: 'initial-timeout',
          },
        },
        propertyKey: 'startupSync',
      },
    ]);
  });

  it('throws during decoration when @Interval() or @Timeout() receives invalid ms', () => {
    expect(() => {
      class InvalidIntervalTask {
        @Interval(0)
        run() {}
      }

      return InvalidIntervalTask;
    }).toThrow('@Interval(): ms must be a positive integer.');

    expect(() => {
      class InvalidTimeoutTask {
        @Timeout(-1)
        run() {}
      }

      return InvalidTimeoutTask;
    }).toThrow('@Timeout(): ms must be a positive integer.');
  });

  it('rejects private methods for @Interval() and @Timeout()', () => {
    expect(() => {
      class InvalidIntervalTask {
        @Interval(1_000)
        // oxlint-disable-next-line eslint/no-unused-private-class-members -- The private decorator target is the validation fixture under test.
        #run() {}
      }

      return InvalidIntervalTask;
    }).toThrow('@Interval() cannot be used on private methods.');

    expect(() => {
      class InvalidTimeoutTask {
        @Timeout(1_000)
        // oxlint-disable-next-line eslint/no-unused-private-class-members -- The private decorator target is the validation fixture under test.
        #run() {}
      }

      return InvalidTimeoutTask;
    }).toThrow('@Timeout() cannot be used on private methods.');
  });

  it('rejects private and static methods for @Cron()', () => {
    expect(() => {
      class InvalidPrivateCronTask {
        @Cron(CronExpression.EVERY_SECOND)
        // oxlint-disable-next-line eslint/no-unused-private-class-members -- The private decorator target is the validation fixture under test.
        #run() {}
      }

      return InvalidPrivateCronTask;
    }).toThrow('@Cron() cannot be used on private methods.');

    expect(() => {
      class InvalidStaticCronTask {
        @Cron(CronExpression.EVERY_SECOND)
        static run() {}
      }

      return InvalidStaticCronTask;
    }).toThrow('@Cron() cannot be used on static methods.');
  });

  it('rejects static methods for @Interval() and @Timeout()', () => {
    expect(() => {
      class InvalidStaticIntervalTask {
        @Interval(1_000)
        static run() {}
      }

      return InvalidStaticIntervalTask;
    }).toThrow('@Interval() cannot be used on static methods.');

    expect(() => {
      class InvalidStaticTimeoutTask {
        @Timeout(1_000)
        static run() {}
      }

      return InvalidStaticTimeoutTask;
    }).toThrow('@Timeout() cannot be used on static methods.');
  });

  it('rejects blank decorator task names during discovery before scheduling', async () => {
    const scheduled = createManualScheduler();

    class BlankCronNameTask {
      @Cron(CronExpression.EVERY_SECOND, { name: '   ' })
      run() {}
    }

    class BlankIntervalNameTask {
      @Interval(1_000, { name: '' })
      run() {}
    }

    class BlankTimeoutNameTask {
      @Timeout(1_000, { name: '\t' })
      run() {}
    }

    class CronAppModule {}
    defineModule(CronAppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [BlankCronNameTask],
    });

    class IntervalAppModule {}
    defineModule(IntervalAppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [BlankIntervalNameTask],
    });

    class TimeoutAppModule {}
    defineModule(TimeoutAppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [BlankTimeoutNameTask],
    });

    await expect(FluoFactory.create(CronAppModule)).rejects.toThrow('Scheduling task name must be a non-empty string.');
    await expect(FluoFactory.create(IntervalAppModule)).rejects.toThrow(
      'Scheduling task name must be a non-empty string.',
    );
    await expect(FluoFactory.create(TimeoutAppModule)).rejects.toThrow(
      'Scheduling task name must be a non-empty string.',
    );
    expect(scheduled.records).toHaveLength(0);
  });

  it('discovers cron tasks across imported modules and resolves DI-backed instances', async () => {
    const scheduled = createManualScheduler();

    class TickStore {
      count = 0;
    }

    @Inject(TickStore)
    class FeatureCronService {
      constructor(private readonly store: TickStore) {}

      @Cron(CronExpression.EVERY_SECOND)
      onTick() {
        this.store.count += 1;
      }
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      providers: [TickStore, FeatureCronService],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [FeatureModule, CronModule.forRoot({ scheduler: scheduled.scheduler })],
    });

    const app = await FluoFactory.create(AppModule);
    const store = await app.container.resolve(TickStore);

    expect(scheduled.records).toHaveLength(1);
    expect(scheduled.records[0]?.options.name).toBe('FeatureCronService.onTick');

    await scheduled.records[0]!.tick();

    expect(store.count).toBe(1);

    await closeApplication(app);
  });

  it('isolates task errors so a failing cron task does not block others', async () => {
    const scheduled = createManualScheduler();
    const loggerEvents: string[] = [];

    class TickStore {
      count = 0;
    }

    @Inject(TickStore)
    class SuccessTask {
      constructor(private readonly store: TickStore) {}

      @Cron(CronExpression.EVERY_SECOND, { name: 'success-task' })
      run() {
        this.store.count += 1;
      }
    }

    class FailingTask {
      @Cron(CronExpression.EVERY_SECOND, { name: 'failing-task' })
      run() {
        throw new Error('boom');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [TickStore, SuccessTask, FailingTask],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });
    const store = await app.container.resolve(TickStore);

    const successRecord = scheduled.records.find((record) => record.options.name === 'success-task');
    const failingRecord = scheduled.records.find((record) => record.options.name === 'failing-task');

    expect(successRecord).toBeDefined();
    expect(failingRecord).toBeDefined();

    await failingRecord!.tick();
    await successRecord!.tick();

    expect(store.count).toBe(1);
    expect(loggerEvents.some((event) => event.includes('Cron task failing-task failed.'))).toBe(true);

    await closeApplication(app);
  });

  it('stops all scheduled jobs during application shutdown', async () => {
    const scheduled = createManualScheduler();

    class TaskService {
      @Cron(CronExpression.EVERY_SECOND)
      run() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [TaskService],
    });

    const app = await FluoFactory.create(AppModule);

    expect(scheduled.records).toHaveLength(1);

    await closeApplication(app);

    expect(scheduled.records[0]?.stop).toHaveBeenCalledTimes(1);
  });

  it('retries a retained partial-startup handle when rollback cleanup first fails', async () => {
    const firstStop = vi.fn().mockImplementationOnce(() => {
      throw new Error('startup rollback stop failed');
    });
    let scheduleCount = 0;
    const scheduler: CronScheduler = (_expression, _options, _callback) => {
      scheduleCount += 1;

      if (scheduleCount === 1) {
        return {
          stop: firstStop,
        };
      }

      throw new Error('scheduler boom');
    };

    class PartialScheduleTaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'partial-schedule-1' })
      runOne() {}

      @Cron(CronExpression.EVERY_SECOND, { name: 'partial-schedule-2' })
      runTwo() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler })],
      providers: [PartialScheduleTaskService],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow('scheduler boom');

    expect(firstStop).toHaveBeenCalledTimes(2);
  });

  it('keeps distributed lock clients alive while startup rollback drains active tasks', async () => {
    const redis = new InMemoryLockRedisClient();
    const taskStarted = createDeferred<void>();
    const releaseTask = createDeferred<void>();
    const firstStop = vi.fn();
    let scheduleCount = 0;
    const scheduler: CronScheduler = (_expression, _options, callback) => {
      scheduleCount += 1;

      if (scheduleCount === 1) {
        void callback();
        return {
          stop: firstStop,
        };
      }

      throw new Error('scheduler boom');
    };

    class StartupRollbackTaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'startup-lock-drain' })
      async runLocked() {
        taskStarted.resolve();
        await releaseTask.promise;
      }

      @Cron(CronExpression.EVERY_SECOND, { name: 'startup-lock-fail' })
      runAfterFailure() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-startup-failure',
            lockTtlMs: 60_000,
          },
          scheduler,
        }),
      ],
      providers: [StartupRollbackTaskService],
    });

    const bootstrapResult = FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    }).then(
      () => undefined,
      (error: unknown) => error,
    );

    await taskStarted.promise;
    expect(redis.hasLock('cron-startup-failure:startup-lock-drain')).toBe(true);

    releaseTask.resolve();

    const error = await bootstrapResult;

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('scheduler boom');
    expect(firstStop).toHaveBeenCalledTimes(1);
    expect(redis.hasLock('cron-startup-failure:startup-lock-drain')).toBe(false);
  });

  it('warns when @Cron() is declared on a non-singleton provider and skips scheduling', async () => {
    const scheduled = createManualScheduler();
    const loggerEvents: string[] = [];

    class ReportService {
      @Cron('0 0 2 * * *')
      generateDailyReport() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [
        {
          provide: ReportService,
          scope: 'transient',
          useClass: ReportService,
        },
      ],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });

    expect(scheduled.records).toHaveLength(0);
    expect(
      loggerEvents.some((event) =>
        event.includes(
          'warn:CronLifecycleService:ReportService in module AppModule declares scheduling methods (@Cron/@Interval/@Timeout) but is registered with transient scope.',
        ),
      ),
    ).toBe(true);

    await closeApplication(app);
  });

  it('warns when @Cron() is declared on non-singleton controllers and skips scheduling', async () => {
    const scheduled = createManualScheduler();
    const loggerEvents: string[] = [];

    @Scope('request')
    class RequestScopedReportController {
      @Cron('0 0 2 * * *')
      generateRequestScopedReport() {}
    }

    @Scope('transient')
    class TransientExportController {
      @Cron('0 30 2 * * *')
      generateTransientExport() {}
    }

    defineControllerMetadata(RequestScopedReportController, { basePath: '/reports' });
    defineControllerMetadata(TransientExportController, { basePath: '/exports' });

    class AppModule {}
    defineModule(AppModule, {
      controllers: [RequestScopedReportController, TransientExportController],
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });

    expect(scheduled.records).toHaveLength(0);
    expect(
      loggerEvents.some((event) =>
        event.includes(
          'warn:CronLifecycleService:RequestScopedReportController in module AppModule declares scheduling methods (@Cron/@Interval/@Timeout) but is registered with request scope.',
        ),
      ),
    ).toBe(true);
    expect(
      loggerEvents.some((event) =>
        event.includes(
          'warn:CronLifecycleService:TransientExportController in module AppModule declares scheduling methods (@Cron/@Interval/@Timeout) but is registered with transient scope.',
        ),
      ),
    ).toBe(true);

    await closeApplication(app);
  });

  it('uses distributed Redis locking so only one app executes the same task tick', async () => {
    const firstScheduler = createManualScheduler();
    const secondScheduler = createManualScheduler();
    const redis = new InMemoryLockRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();

    class SharedStore {
      count = 0;
    }

    @Inject(SharedStore)
    class DistributedTaskService {
      constructor(private readonly store: SharedStore) {}

      @Cron(CronExpression.EVERY_SECOND, { name: 'distributed-task' })
      async run() {
        this.store.count += 1;
        started.resolve();
        await release.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-test',
            lockTtlMs: 60_000,
          },
          scheduler: firstScheduler.scheduler,
        }),
      ],
      providers: [SharedStore, DistributedTaskService],
    });

    class SecondAppModule {}
    defineModule(SecondAppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-test',
            lockTtlMs: 60_000,
          },
          scheduler: secondScheduler.scheduler,
        }),
      ],
      providers: [SharedStore, DistributedTaskService],
    });

    const appOne = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const appTwo = await FluoFactory.create(SecondAppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const firstTick = firstScheduler.records[0]!.tick();
    await started.promise;
    await secondScheduler.records[0]!.tick();

    release.resolve();
    await firstTick;

    const firstStore = await appOne.container.resolve(SharedStore);
    const secondStore = await appTwo.container.resolve(SharedStore);

    expect(firstStore.count + secondStore.count).toBe(1);

    await appOne.close();
    await appTwo.close();
  });

  it('reports distributed Redis lock I/O outages as not-ready and unhealthy', async () => {
    const scheduled = createManualScheduler();
    const redis = new AcquireFailureAfterProbeRedisClient();

    class Store {
      runs = 0;
    }

    @Inject(Store)
    class DistributedTaskService {
      constructor(private readonly store: Store) {}

      @Cron(CronExpression.EVERY_SECOND, { name: 'distributed-io-status' })
      run() {
        this.store.runs += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-io-status',
            lockTtlMs: 60_000,
          },
          scheduler: scheduled.scheduler,
        }),
      ],
      providers: [DistributedTaskService, Store],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const registry = await app.container.resolve(SCHEDULING_REGISTRY);
    const statusService = registry as CronLifecycleService;

    expect(statusService.createPlatformStatusSnapshot().readiness.status).toBe('ready');

    await scheduled.records[0]!.tick();

    const snapshot = statusService.createPlatformStatusSnapshot();
    expect(redis.lockAcquireAttempts).toBe(1);
    expect(snapshot.details.redisDependencyResolved).toBe(true);
    expect(snapshot.details.redisLockIoAvailable).toBe(false);
    expect(snapshot.readiness.status).toBe('not-ready');
    expect(snapshot.health.status).toBe('unhealthy');
    expect((await app.container.resolve(Store)).runs).toBe(0);

    const attemptsAfterFailure = redis.lockAcquireAttempts;
    await redis.set('cron-io-status:distributed-io-status', 'other-owner', 'PX', 60_000, 'NX');
    const attemptsAfterSeedingContention = redis.lockAcquireAttempts;
    await scheduled.records[0]!.tick();

    const recoveredSnapshot = statusService.createPlatformStatusSnapshot();
    expect(attemptsAfterFailure).toBe(1);
    expect(redis.lockAcquireAttempts).toBe(attemptsAfterSeedingContention + 1);
    expect(recoveredSnapshot.details.redisLockIoAvailable).toBe(true);
    expect(recoveredSnapshot.readiness.status).toBe('ready');
    expect(recoveredSnapshot.health.status).toBe('healthy');
    expect((await app.container.resolve(Store)).runs).toBe(0);

    await closeApplication(app);
  });

  it('fails bootstrap before scheduling jobs when the configured Redis client is missing', async () => {
    const scheduler = createManualScheduler();

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'distributed-missing-redis' })
      async run() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-missing-redis',
            lockTtlMs: 60_000,
          },
          scheduler: scheduler.scheduler,
        }),
      ],
      providers: [DistributedTaskService],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow(
      'Cron distributed mode requires the configured Redis client to be registered.',
    );
    expect(scheduler.records).toHaveLength(0);
  });

  it('normalizes distributed clientName before Redis lookup and status dependency reporting', async () => {
    const scheduled = createManualScheduler();
    const redis = new InMemoryLockRedisClient();

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'client-name-normalized' })
      run() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            clientName: ' locks ',
            enabled: true,
            keyPrefix: 'cron-client-name-normalized',
            lockTtlMs: 60_000,
          },
          scheduler: scheduled.scheduler,
        }),
      ],
      providers: [DistributedTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: getRedisClientToken('locks'), useValue: redis }],
    });

    try {
      const registry = await app.container.resolve(SCHEDULING_REGISTRY);
      const statusService = registry as CronLifecycleService;
      const snapshot = statusService.createPlatformStatusSnapshot();

      expect(snapshot.details.dependencies).toEqual(['redis.locks']);
      expect(snapshot.details.redisDependencyResolved).toBe(true);
      expect(snapshot.readiness.status).toBe('ready');
      expect(scheduled.records[0]?.options.name).toBe('client-name-normalized');
    } finally {
      await closeApplication(app);
    }
  });

  it('rejects boolean distributed options during module option normalization', () => {
    expect(() =>
      normalizeCronModuleOptions({
        distributed: true as unknown as CronModuleOptions['distributed'],
      }),
    ).toThrow('Cron distributed options must be an object when provided.');

    expect(() =>
      normalizeCronModuleOptions({
        distributed: false as unknown as CronModuleOptions['distributed'],
      }),
    ).toThrow('Cron distributed options must be an object when provided.');
  });

  it('rejects boolean distributed options when configuring CronModule.forRoot', () => {
    expect(() =>
      CronModule.forRoot({
        distributed: true as unknown as CronModuleOptions['distributed'],
      }),
    ).toThrow('Cron distributed options must be an object when provided.');

    expect(() =>
      CronModule.forRoot({
        distributed: false as unknown as CronModuleOptions['distributed'],
      }),
    ).toThrow('Cron distributed options must be an object when provided.');
  });

  it('rejects blank distributed clientName during module option normalization', () => {
    expect(() =>
      normalizeCronModuleOptions({
        distributed: {
          clientName: '   ',
          enabled: true,
        },
      }),
    ).toThrow('Cron distributed clientName must be a non-empty string when provided.');
  });

  it('rejects blank explicit distributed ownerId during module option normalization', () => {
    expect(() =>
      normalizeCronModuleOptions({
        distributed: {
          enabled: true,
          ownerId: '   ',
        },
      }),
    ).toThrow('Cron distributed ownerId must be a non-empty string when provided.');
  });

  it('rejects empty explicit distributed ownerId during module option normalization', () => {
    expect(() =>
      normalizeCronModuleOptions({
        distributed: {
          enabled: true,
          ownerId: '',
        },
      }),
    ).toThrow('Cron distributed ownerId must be a non-empty string when provided.');
  });

  it('rejects non-string explicit distributed ownerId during module option normalization', () => {
    expect(() =>
      normalizeCronModuleOptions({
        distributed: {
          enabled: true,
          ownerId: 123 as unknown as string,
        },
      }),
    ).toThrow('Cron distributed ownerId must be a string when provided.');
  });

  it('trims explicit distributed ownerId during module option normalization', () => {
    const normalized = normalizeCronModuleOptions({
      distributed: {
        enabled: true,
        ownerId: '  node-a-1  ',
      },
    });

    expect(normalized.distributed.ownerId).toBe('node-a-1');
  });

  it('preserves a valid explicit distributed ownerId during module option normalization', () => {
    const normalized = normalizeCronModuleOptions({
      distributed: {
        enabled: true,
        ownerId: 'node-a-1',
      },
    });

    expect(normalized.distributed.ownerId).toBe('node-a-1');
  });

  it('rejects blank explicit distributed ownerId before Redis resolution or probe I/O', async () => {
    const redis = new RedisResolutionProbeClient();

    expect(() => {
      CronModule.forRoot({
        distributed: {
          enabled: true,
          ownerId: '   ',
        },
      });
    }).toThrow('Cron distributed ownerId must be a non-empty string when provided.');
    expect(redis.setAttempts).toBe(0);
  });

  it('fails bootstrap before scheduling jobs when distributed ownerId is blank', async () => {
    const scheduler = createManualScheduler();

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'distributed-blank-owner-id' })
      async run() {}
    }

    class AppModule {}

    expect(() => {
      defineModule(AppModule, {
        imports: [
          CronModule.forRoot({
            distributed: {
              enabled: true,
              keyPrefix: 'cron-blank-owner-id',
              lockTtlMs: 60_000,
              ownerId: '   ',
            },
            scheduler: scheduler.scheduler,
          }),
        ],
        providers: [DistributedTaskService],
      });
    }).toThrow('Cron distributed ownerId must be a non-empty string when provided.');
    expect(scheduler.records).toHaveLength(0);
  });

  it('fails bootstrap before scheduling jobs when the configured Redis client cannot perform lock operations', async () => {
    const scheduler = createManualScheduler();

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'distributed-invalid-redis' })
      async run() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-invalid-redis',
            lockTtlMs: 60_000,
          },
          scheduler: scheduler.scheduler,
        }),
      ],
      providers: [DistributedTaskService],
    });

    await expect(
      FluoFactory.create(AppModule, {
        providers: [{ provide: REDIS_CLIENT, useValue: {} }],
      }),
    ).rejects.toThrow(
      'Cron distributed mode requires the configured Redis client to implement set/eval lock operations.',
    );
    expect(scheduler.records).toHaveLength(0);
  });

  it('uses a named Redis client for distributed locking when clientName is configured', async () => {
    const NAMED_REDIS_CLIENT = getRedisClientToken('locks');
    const scheduler = createManualScheduler();
    const redis = new InMemoryLockRedisClient();

    class Store {
      runs = 0;
    }

    @Inject(Store)
    class DistributedTaskService {
      constructor(private readonly store: Store) {}

      @Cron(CronExpression.EVERY_SECOND, { name: 'named-distributed-task' })
      async run() {
        this.store.runs += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            clientName: 'locks',
            enabled: true,
            keyPrefix: 'named-locks',
            lockTtlMs: 60_000,
          },
          scheduler: scheduler.scheduler,
        }),
      ],
      providers: [DistributedTaskService, Store],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: NAMED_REDIS_CLIENT, useValue: redis }],
    });

    await scheduler.records[0]!.tick();

    expect((await app.container.resolve(Store)).runs).toBe(1);

    await closeApplication(app);
  });

  it('releases owned distributed locks during shutdown so another node can continue', async () => {
    const firstScheduler = createManualScheduler();
    const secondScheduler = createManualScheduler();
    const redis = new InMemoryLockRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();

    class SharedStore {
      count = 0;
    }

    @Inject(SharedStore)
    class DistributedTaskService {
      constructor(private readonly store: SharedStore) {}

      @Cron(CronExpression.EVERY_SECOND, { name: 'distributed-shutdown-release' })
      async run() {
        this.store.count += 1;
        started.resolve();
        await release.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-shutdown-release',
            lockTtlMs: 60_000,
          },
          scheduler: firstScheduler.scheduler,
        }),
      ],
      providers: [SharedStore, DistributedTaskService],
    });

    class SecondAppModule {}
    defineModule(SecondAppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-shutdown-release',
            lockTtlMs: 60_000,
          },
          scheduler: secondScheduler.scheduler,
        }),
      ],
      providers: [SharedStore, DistributedTaskService],
    });

    const appOne = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const appTwo = await FluoFactory.create(SecondAppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const firstTick = firstScheduler.records[0]!.tick();
    await started.promise;

    const closePromise = appOne.close();
    await secondScheduler.records[0]!.tick();

    const firstStoreBeforeRelease = await appOne.container.resolve(SharedStore);
    const secondStoreBeforeRelease = await appTwo.container.resolve(SharedStore);

    expect(firstStoreBeforeRelease.count + secondStoreBeforeRelease.count).toBe(1);

    release.resolve();
    await firstTick;
    await closePromise;
    await secondScheduler.records[0]!.tick();

    const secondStore = await appTwo.container.resolve(SharedStore);

    expect(secondStore.count).toBe(1);

    await appTwo.close();
  });

  it('runs on real scheduler timing with fake timers and stops after close', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-19T00:00:00.500Z'));

    class TickStore {
      count = 0;
    }

    @Inject(TickStore)
    class DefaultSchedulerTaskService {
      constructor(private readonly store: TickStore) {}

      @Cron(CronExpression.EVERY_SECOND, { name: 'default-scheduler-tick' })
      run() {
        this.store.count += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot()],
      providers: [TickStore, DefaultSchedulerTaskService],
    });

    const app = await FluoFactory.create(AppModule);
    const store = await app.container.resolve(TickStore);

    expect(store.count).toBe(0);

    await vi.advanceTimersByTimeAsync(400);
    expect(store.count).toBe(0);

    await vi.advanceTimersByTimeAsync(200);
    expect(store.count).toBe(1);

    await closeApplication(app);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(store.count).toBe(1);
  });

  it('accepts five-field and six-field cron expressions and forwards no-overlap plus timezone options', async () => {
    const scheduled = createManualScheduler();

    class PortableCronService {
      @Cron('*/5 * * * *', { name: 'five-field-cron', timezone: 'UTC' })
      runFiveField() {}

      @Cron('*/10 * * * * *', { name: 'six-field-cron', timezone: 'Asia/Seoul' })
      runSixField() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [PortableCronService],
    });

    const app = await FluoFactory.create(AppModule);

    expect(scheduled.records.map((record) => record.expression)).toEqual(['*/5 * * * *', '*/10 * * * * *']);
    expect(scheduled.records.map((record) => record.options)).toEqual([
      {
        name: 'five-field-cron',
        protect: true,
        timezone: 'UTC',
      },
      {
        name: 'six-field-cron',
        protect: true,
        timezone: 'Asia/Seoul',
      },
    ]);

    await closeApplication(app);
  });

  it('creates platform-neutral distributed owner ids without process-derived prefixes', () => {
    const normalized = normalizeCronModuleOptions();

    expect(normalized.distributed.ownerId).toMatch(/^([0-9a-f-]{36}|cron-[a-z0-9]+-[a-z0-9]+)$/i);
  });

  it('throws during decoration when @Cron() expression is invalid', () => {
    expect(() => {
      class InvalidCronTask {
        @Cron('not-a-cron')
        run() {}
      }

      return InvalidCronTask;
    }).toThrow('@Cron(): invalid cron expression "not-a-cron".');
  });

  it('fails bootstrap when distributed lock TTL is not a safe positive duration', async () => {
    const scheduler = createManualScheduler();

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'distributed-invalid-ttl' })
      async run() {}
    }

    class AppModule {}

    expect(() => {
      defineModule(AppModule, {
        imports: [
          CronModule.forRoot({
            distributed: {
              enabled: true,
              keyPrefix: 'cron-invalid-ttl',
              lockTtlMs: 500,
            },
            scheduler: scheduler.scheduler,
          }),
        ],
        providers: [DistributedTaskService],
      });
    }).toThrow(/lockTtlMs/i);
    expect(scheduler.records).toHaveLength(0);
  });

  it('validates enabled module distributed lock TTL before Redis resolution or probe I/O', async () => {
    const redis = new RedisResolutionProbeClient();

    expect(() => {
      CronModule.forRoot({
        distributed: {
          enabled: true,
          lockTtlMs: 500,
        },
      });
    }).toThrow(/lockTtlMs/i);
    expect(redis.setAttempts).toBe(0);
  });

  it('preserves disabled distributed mode when inactive module and task TTLs are below the minimum', async () => {
    class LocalTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        lockTtlMs: 500,
        name: 'local-task-with-inactive-lock-ttl',
      })
      async run() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: false,
            lockTtlMs: 500,
          },
        }),
      ],
      providers: [LocalTaskService],
    });

    const app = await FluoFactory.create(AppModule);

    await closeApplication(app);
  });

  it('allows an inactive task lock TTL when only module distributed mode is enabled', async () => {
    class LocalTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        distributed: false,
        lockTtlMs: 500,
        name: 'local-task-with-disabled-distributed-lock',
      })
      async run() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            lockTtlMs: 1_000,
          },
        }),
      ],
      providers: [LocalTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: new InMemoryLockRedisClient() }],
    });

    await closeApplication(app);
  });

  it('rejects an active task lock TTL below the distributed minimum', async () => {
    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        distributed: true,
        lockTtlMs: 500,
        name: 'distributed-task-with-invalid-lock-ttl',
      })
      async run() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            lockTtlMs: 1_000,
          },
        }),
      ],
      providers: [DistributedTaskService],
    });

    await expect(
      FluoFactory.create(AppModule, {
        providers: [{ provide: REDIS_CLIENT, useValue: new InMemoryLockRedisClient() }],
      }),
    ).rejects.toThrow(/lockTtlMs/i);
  });

  it('runs lifecycle hooks around successful cron execution', async () => {
    const scheduled = createManualScheduler();
    const events: string[] = [];

    class HookedTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        afterRun: () => {
          events.push('after');
        },
        beforeRun: () => {
          events.push('before');
        },
        name: 'hooked-success-task',
        onSuccess: () => {
          events.push('success');
        },
      })
      run() {
        events.push('run');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [HookedTaskService],
    });

    const app = await FluoFactory.create(AppModule);

    await scheduled.records[0]!.tick();

    expect(events).toEqual(['before', 'run', 'success', 'after']);

    await closeApplication(app);
  });

  it('runs error lifecycle hooks when cron task fails', async () => {
    const scheduled = createManualScheduler();
    const events: string[] = [];

    class HookedFailingTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        afterRun: () => {
          events.push('after');
        },
        beforeRun: () => {
          events.push('before');
        },
        name: 'hooked-failing-task',
        onError: (error) => {
          events.push(`error:${error instanceof Error ? error.message : 'unknown'}`);
        },
      })
      run() {
        events.push('run');
        throw new Error('hook boom');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [HookedFailingTaskService],
    });

    const app = await FluoFactory.create(AppModule);

    await scheduled.records[0]!.tick();

    expect(events).toEqual(['before', 'run', 'error:hook boom', 'after']);

    await closeApplication(app);
  });

  it('releases distributed locks from the finally path when the task body throws', async () => {
    const scheduled = createManualScheduler();
    const redis = new InMemoryLockRedisClient();
    const events: string[] = [];

    class DistributedFailingTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        distributed: true,
        lockTtlMs: 60_000,
        name: 'distributed-throw-release',
        onError: (error) => {
          events.push(`error:${error instanceof Error ? error.message : 'unknown'}`);
        },
      })
      run() {
        events.push('run');
        throw new Error('task body boom');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-throw-release',
            lockTtlMs: 60_000,
          },
          scheduler: scheduled.scheduler,
        }),
      ],
      providers: [DistributedFailingTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const registry = await app.container.resolve(SCHEDULING_REGISTRY);
    const statusService = registry as CronLifecycleService;

    await scheduled.records[0]!.tick();

    expect(events).toEqual(['run', 'error:task body boom']);
    expect(redis.hasLock('cron-throw-release:distributed-throw-release')).toBe(false);
    expect(statusService.createPlatformStatusSnapshot().details.ownedLocks).toBe(0);

    await closeApplication(app);
  });

  it('runs onError and afterRun when beforeRun throws', async () => {
    const scheduled = createManualScheduler();
    const events: string[] = [];

    class BeforeRunFailingTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        afterRun: () => {
          events.push('after');
        },
        beforeRun: () => {
          events.push('before');
          throw new Error('before boom');
        },
        name: 'before-run-failing-task',
        onError: (error) => {
          events.push(`error:${error instanceof Error ? error.message : 'unknown'}`);
        },
        onSuccess: () => {
          events.push('success');
        },
      })
      run() {
        events.push('run');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [BeforeRunFailingTaskService],
    });

    const app = await FluoFactory.create(AppModule);

    await scheduled.records[0]!.tick();

    expect(events).toEqual(['before', 'error:before boom', 'after']);

    await closeApplication(app);
  });

  it('keeps afterRun deterministic when onError throws', async () => {
    const scheduled = createManualScheduler();
    const events: string[] = [];
    const loggerEvents: string[] = [];

    class OnErrorThrowingTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        afterRun: () => {
          events.push('after');
        },
        beforeRun: () => {
          events.push('before');
          throw new Error('before boom');
        },
        name: 'on-error-throwing-task',
        onError: (error) => {
          events.push(`error:${error instanceof Error ? error.message : 'unknown'}`);
          throw new Error('onError boom');
        },
      })
      run() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [OnErrorThrowingTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });

    await expect(scheduled.records[0]!.tick()).resolves.toBeUndefined();

    expect(events).toEqual(['before', 'error:before boom', 'after']);
    expect(loggerEvents.some((event) => event.includes('Cron onError hook on-error-throwing-task failed.'))).toBe(true);

    await closeApplication(app);
  });

  it('treats lock ownership loss during renewal as a failed tick', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-20T00:00:00.000Z'));

    const scheduled = createManualScheduler();
    const redis = new LockLossOnRenewRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();
    const events: string[] = [];

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        afterRun: () => {
          events.push('after');
        },
        distributed: true,
        lockTtlMs: 2_000,
        name: 'lock-loss-task',
        onError: (error) => {
          events.push(`error:${error instanceof Error ? error.message : 'unknown'}`);
        },
        onSuccess: () => {
          events.push('success');
        },
      })
      async run() {
        events.push('run');
        started.resolve();
        await release.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-lock-loss',
            lockTtlMs: 2_000,
          },
          scheduler: scheduled.scheduler,
        }),
      ],
      providers: [DistributedTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const tickPromise = scheduled.records[0]!.tick();
    await started.promise;
    await vi.advanceTimersByTimeAsync(1_000);
    release.resolve();
    await tickPromise;

    expect(events).toEqual(['run', 'error:Distributed cron lock ownership lost for lock-loss-task.', 'after']);

    await closeApplication(app);
  });

  it('treats lock renewal errors as a failed tick', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-20T00:00:00.000Z'));

    const scheduled = createManualScheduler();
    const redis = new RenewalErrorOnRenewRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();
    const events: string[] = [];

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        afterRun: () => {
          events.push('after');
        },
        distributed: true,
        lockTtlMs: 2_000,
        name: 'lock-renew-error-task',
        onError: (error) => {
          events.push(`error:${error instanceof Error ? error.message : 'unknown'}`);
        },
        onSuccess: () => {
          events.push('success');
        },
      })
      async run() {
        events.push('run');
        started.resolve();
        await release.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-lock-renew-error',
            lockTtlMs: 2_000,
          },
          scheduler: scheduled.scheduler,
        }),
      ],
      providers: [DistributedTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const tickPromise = scheduled.records[0]!.tick();
    await started.promise;
    await vi.advanceTimersByTimeAsync(1_000);
    release.resolve();
    await tickPromise;

    expect(events).toEqual(['run', 'error:Distributed cron lock renewal failed for lock-renew-error-task.', 'after']);

    await closeApplication(app);
  });

  it('logs successful distributed lock renewals and releases for operational tracing', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-20T00:00:00.000Z'));

    const scheduled = createManualScheduler();
    const loggerEvents: string[] = [];
    const redis = new InMemoryLockRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        distributed: true,
        lockTtlMs: 2_000,
        name: 'lock-trace-task',
      })
      async run() {
        started.resolve();
        await release.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-lock-trace',
            lockTtlMs: 2_000,
          },
          scheduler: scheduled.scheduler,
        }),
      ],
      providers: [DistributedTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const tickPromise = scheduled.records[0]!.tick();
    await started.promise;
    await vi.advanceTimersByTimeAsync(1_000);
    release.resolve();
    await tickPromise;

    expect(
      loggerEvents.some((event) =>
        event.includes('log:CronLifecycleService:Renewed distributed cron lock for lock-trace-task.'),
      ),
    ).toBe(true);
    expect(
      loggerEvents.some((event) =>
        event.includes('log:CronLifecycleService:Released distributed cron lock for lock-trace-task.'),
      ),
    ).toBe(true);

    await closeApplication(app);
  });

  it('retains distributed lock ownership after a Redis release failure and retries during shutdown', async () => {
    const scheduled = createManualScheduler();
    const loggerEvents: string[] = [];
    const redis = new ReleaseErrorOnceRedisClient();

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        distributed: true,
        lockTtlMs: 60_000,
        name: 'release-retry-task',
      })
      async run() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-release-retry',
            lockTtlMs: 60_000,
          },
          scheduler: scheduled.scheduler,
        }),
      ],
      providers: [DistributedTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const registry = await app.container.resolve(SCHEDULING_REGISTRY);
    const statusService = registry as CronLifecycleService;

    await scheduled.records[0]!.tick();

    expect(statusService.createPlatformStatusSnapshot().details.ownedLocks).toBe(1);
    expect(
      loggerEvents.some((event) => event.includes('Failed to release distributed cron lock for release-retry-task.')),
    ).toBe(true);

    await closeApplication(app);

    expect(redis.releaseAttempts).toBe(2);
    expect(statusService.createPlatformStatusSnapshot().details.ownedLocks).toBe(0);
  });

  it.each([
    [0, ['run', 'error:Distributed cron lock ownership lost for lock-overlap-task.', 'after']],
    [1, ['run', 'success', 'after']],
  ] as const)(
    'awaits in-flight lock renewal result %s before deciding task success',
    async (renewalResult, expectedEvents) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-20T00:00:00.000Z'));

      const scheduled = createManualScheduler();
      const firstRenewalResult = createDeferred<number>();
      const redis = new OverlappingRenewalRedisClient(firstRenewalResult);
      const started = createDeferred<void>();
      const release = createDeferred<void>();
      const lockKey = 'cron-lock-overlap:lock-overlap-task';
      const events: string[] = [];

      class DistributedTaskService {
        @Cron(CronExpression.EVERY_SECOND, {
          afterRun: () => {
            events.push('after');
          },
          distributed: true,
          lockTtlMs: 2_000,
          name: 'lock-overlap-task',
          onError: (error) => {
            events.push(`error:${error instanceof Error ? error.message : 'unknown'}`);
          },
          onSuccess: () => {
            events.push('success');
          },
        })
        async run() {
          events.push('run');
          started.resolve();
          await release.promise;
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [
          CronModule.forRoot({
            distributed: {
              enabled: true,
              keyPrefix: 'cron-lock-overlap',
              lockTtlMs: 2_000,
            },
            scheduler: scheduled.scheduler,
          }),
        ],
        providers: [DistributedTaskService],
      });

      const app = await FluoFactory.create(AppModule, {
        providers: [{ provide: REDIS_CLIENT, useValue: redis }],
      });

      const tickPromise = scheduled.records[0]!.tick();
      let tickSettled = false;
      void tickPromise.then(
        () => {
          tickSettled = true;
        },
        () => {
          tickSettled = true;
        },
      );
      try {
        await started.promise;
        await vi.advanceTimersByTimeAsync(1_000);
        await redis.firstRenewalStarted.promise;
        await vi.advanceTimersByTimeAsync(1_000);
        release.resolve();
        await vi.advanceTimersByTimeAsync(0);

        expect(tickSettled).toBe(false);
        expect(events).toEqual(['run']);
        expect(redis.hasLock(lockKey)).toBe(true);
        expect(redis.renewalCalls).toBe(1);
        expect(redis.releaseCalls).toBe(0);

        firstRenewalResult.resolve(renewalResult);
        await tickPromise;

        expect(events).toEqual(expectedEvents);
        expect(redis.renewalCalls).toBe(2);
        expect(redis.releaseCalls).toBe(1);
        expect(redis.hasLock(lockKey)).toBe(false);
      } finally {
        release.resolve();
        firstRenewalResult.resolve(renewalResult);
        await tickPromise;
        await closeApplication(app);
      }
    },
  );

  it('evaluates due lock renewal even when interval callback has not fired yet', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-20T00:00:00.000Z'));

    const scheduled = createManualScheduler();
    const redis = new LockLossOnRenewRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();
    const events: string[] = [];

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        afterRun: () => {
          events.push('after');
        },
        distributed: true,
        lockTtlMs: 2_000,
        name: 'lock-due-renewal-task',
        onError: (error) => {
          events.push(`error:${error instanceof Error ? error.message : 'unknown'}`);
        },
        onSuccess: () => {
          events.push('success');
        },
      })
      async run() {
        events.push('run');
        started.resolve();
        await release.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-lock-due-renewal',
            lockTtlMs: 2_000,
          },
          scheduler: scheduled.scheduler,
        }),
      ],
      providers: [DistributedTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const tickPromise = scheduled.records[0]!.tick();
    await started.promise;
    vi.setSystemTime(new Date('2026-03-20T00:00:01.000Z'));
    release.resolve();
    await tickPromise;

    expect(events).toEqual(['run', 'error:Distributed cron lock ownership lost for lock-due-renewal-task.', 'after']);

    await closeApplication(app);
  });

  it('renews distributed locks before the minimum supported ttl expires', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-20T00:00:00.000Z'));

    const scheduled = createManualScheduler();
    const redis = new InMemoryLockRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();
    const events: string[] = [];

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, {
        afterRun: () => {
          events.push('after');
        },
        distributed: true,
        lockTtlMs: 1_000,
        name: 'lock-min-ttl-task',
        onError: (error) => {
          events.push(`error:${error instanceof Error ? error.message : 'unknown'}`);
        },
        onSuccess: () => {
          events.push('success');
        },
      })
      async run() {
        events.push('run');
        started.resolve();
        await release.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-lock-min-ttl',
            lockTtlMs: 1_000,
          },
          scheduler: scheduled.scheduler,
        }),
      ],
      providers: [DistributedTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const tickPromise = scheduled.records[0]!.tick();
    await started.promise;
    await vi.advanceTimersByTimeAsync(500);
    release.resolve();
    await tickPromise;

    expect(redis.renewalCalls).toBeGreaterThanOrEqual(1);
    expect(events).toEqual(['run', 'success', 'after']);

    await closeApplication(app);
  });

  it('schedules @Interval() and @Timeout() tasks through lifecycle bootstrap', async () => {
    vi.useFakeTimers();

    class TickStore {
      intervalCount = 0;
      timeoutCount = 0;
    }

    @Inject(TickStore)
    class TaskService {
      constructor(private readonly store: TickStore) {}

      @Interval(100)
      onInterval() {
        this.store.intervalCount += 1;
      }

      @Timeout(250)
      onTimeout() {
        this.store.timeoutCount += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot()],
      providers: [TickStore, TaskService],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const store = await app.container.resolve(TickStore);

      await vi.advanceTimersByTimeAsync(100);
      expect(store.intervalCount).toBe(1);
      expect(store.timeoutCount).toBe(0);

      await vi.advanceTimersByTimeAsync(150);
      expect(store.intervalCount).toBe(2);
      expect(store.timeoutCount).toBe(1);

      await vi.advanceTimersByTimeAsync(1_000);
      expect(store.timeoutCount).toBe(1);
    } finally {
      await closeApplication(app);
    }
  });

  it('fails bootstrap on duplicate task names across cron/interval/timeout decorators', async () => {
    class DuplicateTaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'duplicate-task' })
      cronTask() {}

      @Interval(1_000, { name: 'duplicate-task' })
      intervalTask() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot()],
      providers: [DuplicateTaskService],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow(/Duplicate scheduling task name/i);
  });

  it('exposes scheduling registry runtime controls and rejects updateCronExpression for non-cron tasks', async () => {
    vi.useFakeTimers();

    const scheduled = createManualScheduler();
    const events: string[] = [];

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addCron('dynamic-cron', CronExpression.EVERY_SECOND, () => {
      events.push('cron');
    });

    expect(registry.get('dynamic-cron')?.kind).toBe('cron');
    expect(scheduled.records.some((record) => record.options.name === 'dynamic-cron')).toBe(true);

    registry.updateCronExpression('dynamic-cron', CronExpression.EVERY_5_SECONDS);
    expect(registry.get('dynamic-cron')?.expression).toBe(CronExpression.EVERY_5_SECONDS);

    registry.addInterval('dynamic-interval', 1_000, () => {
      events.push('interval');
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(events).toEqual([]);

    registry.updateIntervalMs('dynamic-interval', 250);
    expect(registry.get('dynamic-interval')?.ms).toBe(250);

    expect(() => registry.updateIntervalMs('dynamic-interval', 0)).toThrow(/ms must be a positive integer/i);
    expect(registry.get('dynamic-interval')?.ms).toBe(250);

    await vi.advanceTimersByTimeAsync(249);
    expect(events).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(events).toEqual(['interval']);

    await vi.advanceTimersByTimeAsync(250);
    expect(events).toEqual(['interval', 'interval']);

    registry.addTimeout('dynamic-timeout', 5_000, () => {
      events.push('timeout');
    });

    expect(
      registry
        .getAll()
        .map((task: { name: string }) => task.name)
        .sort(),
    ).toEqual(['dynamic-cron', 'dynamic-interval', 'dynamic-timeout']);

    expect(() => registry.updateCronExpression('dynamic-interval', CronExpression.EVERY_10_SECONDS)).toThrow(
      /supports only cron tasks/i,
    );
    expect(() => registry.updateIntervalMs('dynamic-cron', 1_000)).toThrow(/supports only interval tasks/i);

    expect(registry.disable('dynamic-cron')).toBe(true);
    expect(registry.get('dynamic-cron')?.enabled).toBe(false);

    expect(registry.enable('dynamic-cron')).toBe(true);
    expect(registry.get('dynamic-cron')?.enabled).toBe(true);

    expect(registry.remove('dynamic-timeout')).toBe(true);
    expect(registry.get('dynamic-timeout')).toBeUndefined();

    await closeApplication(app);
  });

  it('uses the dynamic positional name as the registry and distributed lock identity', async () => {
    const scheduled = createManualScheduler();

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'dynamic-identity',
            lockTtlMs: 60_000,
          },
          scheduler: scheduled.scheduler,
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: new InMemoryLockRedisClient() }],
    });
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    try {
      registry.addCron('positional-identity', CronExpression.EVERY_SECOND, () => {}, {
        name: 'legacy-options-name',
      } as unknown as Parameters<SchedulingRegistry['addCron']>[3]);

      expect(registry.get('positional-identity')).toMatchObject({
        lockKey: 'dynamic-identity:positional-identity',
        name: 'positional-identity',
      });
      expect(registry.get('legacy-options-name')).toBeUndefined();
      expect(scheduled.records.at(-1)?.options.name).toBe('positional-identity');
    } finally {
      await closeApplication(app);
    }
  });

  it('rolls back interval reschedules when the next handle cannot be created', async () => {
    vi.useFakeTimers();

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);
    const events: string[] = [];

    registry.addInterval('dynamic-interval', 1_000, () => {
      events.push('interval');
    });

    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    setIntervalSpy.mockImplementationOnce(() => {
      throw new Error('interval scheduler rejected cadence');
    });

    expect(() => registry.updateIntervalMs('dynamic-interval', 250)).toThrow(/scheduler rejected cadence/i);
    expect(registry.get('dynamic-interval')?.ms).toBe(1_000);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(events).toEqual(['interval']);

    setIntervalSpy.mockRestore();
    await closeApplication(app);
  });

  it('rolls back interval reschedules when the previous handle cannot be stopped', async () => {
    vi.useFakeTimers();

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);
    const events: string[] = [];

    registry.addInterval('dynamic-interval', 1_000, () => {
      events.push('interval');
    });

    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    clearIntervalSpy.mockImplementationOnce(() => {
      throw new Error('previous interval stop failed');
    });

    try {
      expect(() => registry.updateIntervalMs('dynamic-interval', 250)).toThrow('previous interval stop failed');
      expect(registry.get('dynamic-interval')?.ms).toBe(1_000);
      expect(clearIntervalSpy).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(1_000);
      expect(events).toEqual(['interval']);
    } finally {
      clearIntervalSpy.mockRestore();
      await closeApplication(app);
    }
  });

  it('retains a failed interval replacement for shutdown cleanup while it remains token-gated', async () => {
    vi.useFakeTimers();

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);
    const events: string[] = [];

    registry.addInterval('dynamic-interval', 1_000, () => {
      events.push('interval');
    });

    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    clearIntervalSpy
      .mockImplementationOnce(() => {
        throw new Error('previous interval stop failed');
      })
      .mockImplementationOnce(() => {
        throw new Error('replacement interval stop failed');
      });

    try {
      expect(() => registry.updateIntervalMs('dynamic-interval', 250)).toThrow('previous interval stop failed');
      expect(registry.get('dynamic-interval')?.ms).toBe(1_000);
      expect(clearIntervalSpy).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(250);
      expect(events).toEqual([]);

      await vi.advanceTimersByTimeAsync(750);
      expect(events).toEqual(['interval']);

      await closeApplication(app);
      expect(clearIntervalSpy).toHaveBeenCalledTimes(4);

      await vi.advanceTimersByTimeAsync(1_000);
      expect(events).toEqual(['interval']);
    } finally {
      clearIntervalSpy.mockRestore();
    }
  });

  it('stops and resumes dynamic cron execution while cleaning up old scheduler handles', async () => {
    const scheduled = createManualScheduler();
    const events: string[] = [];

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addCron('dynamic-execution-control', CronExpression.EVERY_SECOND, () => {
      events.push('run');
    });

    const firstRecord = scheduled.records[0]!;
    await firstRecord.tick();
    expect(events).toEqual(['run']);

    expect(registry.disable('dynamic-execution-control')).toBe(true);
    expect(firstRecord.stop).toHaveBeenCalledTimes(1);
    await firstRecord.tick();
    expect(events).toEqual(['run']);

    expect(registry.enable('dynamic-execution-control')).toBe(true);
    const secondRecord = scheduled.records[1]!;
    expect(secondRecord.options.name).toBe('dynamic-execution-control');
    await secondRecord.tick();
    expect(events).toEqual(['run', 'run']);

    expect(registry.remove('dynamic-execution-control')).toBe(true);
    expect(secondRecord.stop).toHaveBeenCalledTimes(1);
    await secondRecord.tick();
    expect(events).toEqual(['run', 'run']);
    expect(registry.get('dynamic-execution-control')).toBeUndefined();

    await closeApplication(app);
  });

  it('retries a retained dynamic cron handle on the next removal', async () => {
    const scheduled = createManualScheduler();

    // Given
    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addCron('dynamic-stop-retry', CronExpression.EVERY_SECOND, () => {});

    const record = scheduled.records[0];
    expect(record).toBeDefined();

    if (!record) {
      throw new Error('expected dynamic cron handle to exist');
    }

    record.stop.mockImplementationOnce(() => {
      throw new Error('dynamic cron stop failed');
    });
    expect(registry.remove('dynamic-stop-retry')).toBe(false);

    // When
    const removed = registry.remove('dynamic-stop-retry');

    // Then
    expect(removed).toBe(true);
    expect(record.stop).toHaveBeenCalledTimes(2);
    expect(registry.get('dynamic-stop-retry')).toBeUndefined();

    await closeApplication(app);
  });

  it('reports a scheduler stop failure when disabling while retaining the handle for shutdown retry', async () => {
    const scheduled = createManualScheduler();

    // Given
    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addCron('dynamic-disable-stop-retry', CronExpression.EVERY_SECOND, () => {});

    const record = scheduled.records[0];
    expect(record).toBeDefined();

    if (!record) {
      throw new Error('expected dynamic cron handle to exist');
    }

    record.stop.mockImplementationOnce(() => {
      throw new Error('dynamic cron stop failed');
    });

    // When
    const disabled = registry.disable('dynamic-disable-stop-retry');

    // Then
    expect(disabled).toBe(false);
    expect(registry.get('dynamic-disable-stop-retry')?.enabled).toBe(false);
    expect(record.stop).toHaveBeenCalledTimes(1);

    await closeApplication(app);
    expect(record.stop).toHaveBeenCalledTimes(2);
  });

  it('cleans up dynamic interval and timeout timers when disabled or removed', async () => {
    vi.useFakeTimers();
    const events: string[] = [];

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addInterval('dynamic-interval-cleanup', 100, () => {
      events.push('interval');
    });
    registry.addTimeout('dynamic-timeout-cleanup', 250, () => {
      events.push('timeout');
    });

    await vi.advanceTimersByTimeAsync(100);
    expect(events).toEqual(['interval']);

    expect(registry.disable('dynamic-interval-cleanup')).toBe(true);
    expect(registry.remove('dynamic-timeout-cleanup')).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(events).toEqual(['interval']);

    expect(registry.enable('dynamic-interval-cleanup')).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(events).toEqual(['interval', 'interval']);

    await app.close();
  });

  it('uses positional dynamic task names for registry keys and scheduler metadata', async () => {
    const scheduled = createManualScheduler();

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: false,
            keyPrefix: 'dynamic-option-name',
            lockTtlMs: 1_000,
          },
          scheduler: scheduled.scheduler,
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addCron('dynamic-cron', CronExpression.EVERY_SECOND, () => {}, {
      name: 'named-dynamic-cron',
    } as unknown as Parameters<SchedulingRegistry['addCron']>[3]);
    registry.addInterval('dynamic-interval', 1_000, () => {}, {
      name: 'named-dynamic-interval',
    } as unknown as Parameters<SchedulingRegistry['addInterval']>[3]);
    registry.addTimeout('dynamic-timeout', 5_000, () => {}, { name: 'named-dynamic-timeout' } as unknown as Parameters<
      SchedulingRegistry['addTimeout']
    >[3]);

    expect(registry.get('dynamic-cron')).toMatchObject({
      lockKey: 'dynamic-option-name:dynamic-cron',
      name: 'dynamic-cron',
    });
    expect(registry.get('dynamic-interval')).toMatchObject({
      lockKey: 'dynamic-option-name:dynamic-interval',
      name: 'dynamic-interval',
    });
    expect(registry.get('dynamic-timeout')).toMatchObject({
      lockKey: 'dynamic-option-name:dynamic-timeout',
      name: 'dynamic-timeout',
    });
    expect(registry.get('named-dynamic-cron')).toBeUndefined();
    expect(registry.get('named-dynamic-interval')).toBeUndefined();
    expect(registry.get('named-dynamic-timeout')).toBeUndefined();
    expect(scheduled.records[0]?.options.name).toBe('dynamic-cron');

    await closeApplication(app);
  });

  it('rejects blank required dynamic task names without changing registry or scheduler state', async () => {
    vi.useFakeTimers();
    const scheduled = createManualScheduler();

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addCron('existing-cron', CronExpression.EVERY_SECOND, () => {});
    const registryState = registry.getAll();
    const schedulerState = [...scheduled.records];
    const timerCount = vi.getTimerCount();

    expect(() => registry.addCron('   ', CronExpression.EVERY_SECOND, () => {})).toThrow(/non-empty string/i);
    expect(() => registry.addInterval('   ', 1_000, () => {})).toThrow(/non-empty string/i);
    expect(vi.getTimerCount()).toBe(timerCount);
    expect(() => registry.addTimeout('   ', 1_000, () => {})).toThrow(/non-empty string/i);
    expect(vi.getTimerCount()).toBe(timerCount);

    expect(registry.getAll()).toEqual(registryState);
    expect(scheduled.records).toEqual(schedulerState);
    expect(schedulerState[0]?.stop).not.toHaveBeenCalled();

    await closeApplication(app);
  });

  it('returns immutable scheduling descriptor snapshots from get and getAll', async () => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addInterval('immutable-descriptor', 1_000, () => {});

    const descriptor = registry.get('immutable-descriptor');
    const listedDescriptor = registry.getAll()[0];

    expect(descriptor).toBeDefined();
    expect(listedDescriptor).toBeDefined();

    if (descriptor === undefined || listedDescriptor === undefined) {
      throw new Error('expected descriptor snapshots to exist');
    }

    expect(Object.isFrozen(descriptor)).toBe(true);
    expect(Object.isFrozen(listedDescriptor)).toBe(true);
    expect(() => {
      Object.defineProperty(descriptor, 'name', { value: 'mutated-descriptor' });
    }).toThrow();
    expect(registry.get('immutable-descriptor')?.name).toBe('immutable-descriptor');

    await closeApplication(app);
  });

  it('rolls back dynamic cron registration when the scheduler rejects it', async () => {
    const scheduler: CronScheduler = () => {
      throw new Error('dynamic scheduler boom');
    };

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler })],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    expect(() => registry.addCron('dynamic-failure', CronExpression.EVERY_SECOND, () => {})).toThrow(
      'dynamic scheduler boom',
    );
    expect(registry.get('dynamic-failure')).toBeUndefined();
    expect(registry.getAll()).toHaveLength(0);

    await closeApplication(app);
  });

  it('rolls back cron expression updates when rescheduling fails', async () => {
    const firstStop = vi.fn();
    let firstCallback: (() => Promise<void>) | undefined;
    const scheduler = vi.fn<CronScheduler>((_expression, _options, callback) => {
      if (scheduler.mock.calls.length === 1) {
        firstCallback = callback;
        return { stop: firstStop };
      }

      throw new Error('reschedule failed');
    });
    const events: string[] = [];

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler })],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addCron('dynamic-cron', CronExpression.EVERY_SECOND, () => {
      events.push('previous-schedule-run');
    });

    expect(() => registry.updateCronExpression('dynamic-cron', CronExpression.EVERY_5_SECONDS)).toThrow(
      'reschedule failed',
    );
    expect(registry.get('dynamic-cron')?.expression).toBe(CronExpression.EVERY_SECOND);
    expect(firstStop).not.toHaveBeenCalled();
    expect(firstCallback).toBeDefined();

    if (!firstCallback) {
      throw new Error('expected previous cron callback to remain registered');
    }

    await firstCallback();
    expect(events).toEqual(['previous-schedule-run']);

    await closeApplication(app);
    expect(firstStop).toHaveBeenCalledTimes(1);
  });

  it('retains a failed cron replacement for shutdown cleanup while it remains token-gated', async () => {
    const scheduled = createManualScheduler();
    const events: string[] = [];

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addCron('dynamic-cron', CronExpression.EVERY_SECOND, () => {
      events.push('cron');
    });

    const previousRecord = scheduled.records[0];
    expect(previousRecord).toBeDefined();

    if (!previousRecord) {
      throw new Error('expected previous cron handle to exist');
    }

    previousRecord.stop.mockImplementationOnce(() => {
      const replacementRecord = scheduled.records[1];

      if (!replacementRecord) {
        throw new Error('expected replacement cron handle to exist');
      }

      replacementRecord.stop.mockImplementationOnce(() => {
        throw new Error('replacement cron stop failed');
      });
      throw new Error('previous cron stop failed');
    });

    try {
      expect(() => registry.updateCronExpression('dynamic-cron', CronExpression.EVERY_5_SECONDS)).toThrow(
        'previous cron stop failed',
      );
      expect(registry.get('dynamic-cron')?.expression).toBe(CronExpression.EVERY_SECOND);

      const nextRecord = scheduled.records[1];
      expect(nextRecord).toBeDefined();

      if (!nextRecord) {
        throw new Error('expected replacement cron handle to exist');
      }

      expect(previousRecord.stop).toHaveBeenCalledTimes(1);
      expect(nextRecord.stop).toHaveBeenCalledTimes(1);

      await previousRecord.tick();
      await nextRecord.tick();
      expect(events).toEqual(['cron']);
    } finally {
      await closeApplication(app);
    }

    expect(previousRecord.stop).toHaveBeenCalledTimes(2);
    expect(scheduled.records[1]?.stop).toHaveBeenCalledTimes(2);
  });

  it('prevents overlapping dynamic cron ticks while forwarding no-overlap scheduler protection', async () => {
    const scheduled = createManualScheduler();
    const started = createDeferred<void>();
    const release = createDeferred<void>();
    let runs = 0;

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addCron('dynamic-no-overlap', CronExpression.EVERY_SECOND, async () => {
      runs += 1;
      started.resolve();
      await release.promise;
    });

    expect(scheduled.records[0]?.options.protect).toBe(true);

    const firstTick = scheduled.records[0]!.tick();
    await started.promise;
    await scheduled.records[0]!.tick();

    expect(runs).toBe(1);

    release.resolve();
    await firstTick;
    await scheduled.records[0]!.tick();

    expect(runs).toBe(2);

    await closeApplication(app);
  });

  it('keeps timeout definitions in registry after firing and allows re-enable with full delay', async () => {
    vi.useFakeTimers();

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);
    let count = 0;

    registry.addTimeout('dynamic-once', 500, () => {
      count += 1;
    });

    await vi.advanceTimersByTimeAsync(500);
    expect(count).toBe(1);
    expect(registry.get('dynamic-once')?.enabled).toBe(false);

    expect(registry.enable('dynamic-once')).toBe(true);
    await vi.advanceTimersByTimeAsync(499);
    expect(count).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(count).toBe(2);
    expect(registry.get('dynamic-once')?.enabled).toBe(false);

    await app.close();
  });

  it('cleans up cron, interval, and timeout schedules during shutdown', async () => {
    vi.useFakeTimers();
    const scheduled = createManualScheduler();

    class TickStore {
      intervalCount = 0;
      timeoutCount = 0;
    }

    @Inject(TickStore)
    class TaskService {
      constructor(private readonly store: TickStore) {}

      @Cron(CronExpression.EVERY_SECOND, { name: 'shutdown-cron' })
      cronTask() {}

      @Interval(100)
      intervalTask() {
        this.store.intervalCount += 1;
      }

      @Timeout(1_000)
      timeoutTask() {
        this.store.timeoutCount += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [TickStore, TaskService],
    });

    const app = await FluoFactory.create(AppModule);
    const store = await app.container.resolve(TickStore);

    await vi.advanceTimersByTimeAsync(100);
    expect(store.intervalCount).toBe(1);

    await closeApplication(app);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.intervalCount).toBe(1);
    expect(store.timeoutCount).toBe(0);
    expect(scheduled.records[0]?.stop).toHaveBeenCalledTimes(1);
  });

  it('uses the default 10_000ms timeout when shutdown drains a hung cron task', async () => {
    vi.useFakeTimers();
    const scheduled = createManualScheduler();
    const loggerEvents: string[] = [];
    const started = createDeferred<void>();

    class TaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'default-timeout-hung-cron' })
      async run(): Promise<void> {
        started.resolve();
        await new Promise(() => {});
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot({ scheduler: scheduled.scheduler })],
      providers: [TaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });

    void scheduled.records[0]?.tick();
    await started.promise;

    let closeResolved = false;
    const closePromise = app.close().then(() => {
      closeResolved = true;
    });

    await Promise.resolve();

    await vi.advanceTimersByTimeAsync(9_999);
    expect(closeResolved).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await closePromise;
    await settleCronTeardown();

    expect(closeResolved).toBe(true);
    expect(scheduled.records[0]?.stop).toHaveBeenCalledTimes(1);
    expect(
      loggerEvents.some((event) =>
        event.includes('Cron shutdown timed out after 10000ms with 1 active task(s) still pending.'),
      ),
    ).toBe(true);
  });

  it('bounds shutdown when an active cron task never settles', async () => {
    vi.useFakeTimers();
    const scheduled = createManualScheduler();
    const loggerEvents: string[] = [];
    const started = createDeferred<void>();

    class TaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'hung-shutdown-cron' })
      async run(): Promise<void> {
        started.resolve();
        await new Promise(() => {});
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          scheduler: scheduled.scheduler,
          shutdown: {
            timeoutMs: 50,
          },
        }),
      ],
      providers: [TaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });

    void scheduled.records[0]?.tick();
    await started.promise;

    let closeResolved = false;
    const closePromise = app.close().then(() => {
      closeResolved = true;
    });

    await Promise.resolve();

    await vi.advanceTimersByTimeAsync(49);
    expect(closeResolved).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await closePromise;
    await settleCronTeardown();

    expect(closeResolved).toBe(true);
    expect(scheduled.records[0]?.stop).toHaveBeenCalledTimes(1);
    expect(
      loggerEvents.some((event) =>
        event.includes('Cron shutdown timed out after 50ms with 1 active task(s) still pending.'),
      ),
    ).toBe(true);
  });

  it('retains active distributed locks after a task settles beyond the shutdown deadline', async () => {
    const firstScheduler = createManualScheduler();
    const secondScheduler = createManualScheduler();
    const redis = new InMemoryLockRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();

    class SharedStore {
      count = 0;
    }

    @Inject(SharedStore)
    class DistributedTaskService {
      constructor(private readonly store: SharedStore) {}

      @Cron(CronExpression.EVERY_SECOND, { name: 'distributed-shutdown-timeout' })
      async run() {
        this.store.count += 1;
        started.resolve();
        await release.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-shutdown-timeout',
            lockTtlMs: 60_000,
          },
          scheduler: firstScheduler.scheduler,
          shutdown: {
            timeoutMs: 0,
          },
        }),
      ],
      providers: [SharedStore, DistributedTaskService],
    });

    class SecondAppModule {}
    defineModule(SecondAppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-shutdown-timeout',
            lockTtlMs: 60_000,
          },
          scheduler: secondScheduler.scheduler,
        }),
      ],
      providers: [SharedStore, DistributedTaskService],
    });

    const appOne = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const appTwo = await FluoFactory.create(SecondAppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const firstStore = await appOne.container.resolve(SharedStore);
    const secondStore = await appTwo.container.resolve(SharedStore);

    const firstTick = firstScheduler.records[0]!.tick();
    await started.promise;
    await appOne.close();

    await secondScheduler.records[0]!.tick();

    expect(firstStore.count).toBe(1);
    expect(secondStore.count).toBe(0);

    release.resolve();
    await firstTick;
    await secondScheduler.records[0]!.tick();

    expect(secondStore.count).toBe(0);

    await appTwo.close();
  });

  it('unrefs and eventually clears lock renewal timers across bounded shutdown timeout', async () => {
    const scheduled = createManualScheduler();
    const redis = new InMemoryLockRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'distributed-renewal-timer-timeout' })
      async run() {
        started.resolve();
        await release.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-renewal-timer-timeout',
            lockTtlMs: 60_000,
          },
          scheduler: scheduled.scheduler,
          shutdown: {
            timeoutMs: 0,
          },
        }),
      ],
      providers: [DistributedTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const scheduledTask = scheduled.records[0];

    if (!scheduledTask) {
      throw new Error('Expected the distributed renewal timer task to be scheduled.');
    }

    const tickPromise = scheduledTask.tick();

    try {
      await started.promise;
      await app.close();

      const renewalTimer: unknown = setIntervalSpy.mock.results.at(-1)?.value;

      if (
        typeof renewalTimer !== 'object' ||
        renewalTimer === null ||
        !('hasRef' in renewalTimer) ||
        typeof renewalTimer.hasRef !== 'function'
      ) {
        throw new Error('Expected the Node.js lock renewal timer handle.');
      }

      expect(renewalTimer.hasRef()).toBe(false);

      release.resolve();
      await tickPromise;

      expect(clearIntervalSpy).toHaveBeenCalledWith(renewalTimer);
    } finally {
      release.resolve();
      await tickPromise;
      setIntervalSpy.mockRestore();
      clearIntervalSpy.mockRestore();
    }
  });

  it('does not retry distributed lock release after a timed-out task settles past the shutdown deadline', async () => {
    vi.useFakeTimers();

    const scheduled = createManualScheduler();
    const redis = new ReleaseErrorOnceRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();
    const loggerEvents: string[] = [];

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'distributed-timeout-release-retry' })
      async run() {
        started.resolve();
        await release.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-timeout-release-retry',
            lockTtlMs: 60_000,
          },
          scheduler: scheduled.scheduler,
          shutdown: {
            timeoutMs: 1,
          },
        }),
      ],
      providers: [DistributedTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const registry = await app.container.resolve(SCHEDULING_REGISTRY);
    const statusService = registry as CronLifecycleService;

    const tickPromise = scheduled.records[0]!.tick();

    try {
      await started.promise;
      const closePromise = app.close();
      await vi.advanceTimersByTimeAsync(2);
      await closePromise;
      expect(statusService.createPlatformStatusSnapshot().details.ownedLocks).toBe(1);

      release.resolve();
      await tickPromise;

      expect(redis.releaseAttempts).toBe(0);
      expect(statusService.createPlatformStatusSnapshot().details.ownedLocks).toBe(1);
      expect(
        loggerEvents.some((event) =>
          event.includes('Failed to release distributed cron lock for distributed-timeout-release-retry.'),
        ),
      ).toBe(false);

      await app.close();

      expect(redis.releaseAttempts).toBe(0);
      expect(statusService.createPlatformStatusSnapshot().details.ownedLocks).toBe(1);
    } finally {
      release.resolve();
      await tickPromise;
      await app.close();
    }
  });

  it('bounds shutdown distributed lock release I/O and preserves local ownership on timeout', async () => {
    vi.useFakeTimers();

    const scheduled = createManualScheduler();
    const redis = new HangingShutdownReleaseRedisClient();
    const loggerEvents: string[] = [];

    class DistributedTaskService {
      @Cron(CronExpression.EVERY_SECOND, { name: 'distributed-release-io-timeout' })
      async run() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'cron-release-io-timeout',
            lockTtlMs: 60_000,
          },
          scheduler: scheduled.scheduler,
          shutdown: {
            timeoutMs: 50,
          },
        }),
      ],
      providers: [DistributedTaskService],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const registry = await app.container.resolve(SCHEDULING_REGISTRY);
    const statusService = registry as CronLifecycleService;

    await scheduled.records[0]!.tick();
    expect(statusService.createPlatformStatusSnapshot().details.ownedLocks).toBe(1);

    let closeResolved = false;
    const closePromise = app.close().then(() => {
      closeResolved = true;
    });

    await vi.advanceTimersByTimeAsync(49);
    expect(closeResolved).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(50);
    await closePromise;

    expect(closeResolved).toBe(true);
    expect(redis.releaseAttempts).toBe(2);
    expect(statusService.createPlatformStatusSnapshot().details.ownedLocks).toBe(1);
    expect(
      loggerEvents.some((event) =>
        event.includes(
          'Failed to release distributed cron lock for cron-release-io-timeout:distributed-release-io-timeout.',
        ),
      ),
    ).toBe(true);
  });

  it('retains active dynamic distributed locks after a task settles beyond the shutdown deadline', async () => {
    const firstScheduler = createManualScheduler();
    const secondScheduler = createManualScheduler();
    const redis = new InMemoryLockRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();
    const taskName = 'dynamic-distributed-remove-timeout';

    class Store {
      count = 0;
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'dynamic-remove-shutdown-timeout',
            lockTtlMs: 60_000,
          },
          scheduler: firstScheduler.scheduler,
          shutdown: {
            timeoutMs: 0,
          },
        }),
      ],
      providers: [Store],
    });

    class SecondAppModule {}
    defineModule(SecondAppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'dynamic-remove-shutdown-timeout',
            lockTtlMs: 60_000,
          },
          scheduler: secondScheduler.scheduler,
        }),
      ],
      providers: [Store],
    });

    const appOne = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const appTwo = await FluoFactory.create(SecondAppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const registryOne = await appOne.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);
    const registryTwo = await appTwo.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);
    const storeOne = await appOne.container.resolve(Store);
    const storeTwo = await appTwo.container.resolve(Store);

    registryOne.addCron(
      taskName,
      CronExpression.EVERY_SECOND,
      async () => {
        storeOne.count += 1;
        started.resolve();
        await release.promise;
      },
      { distributed: true },
    );
    registryTwo.addCron(
      taskName,
      CronExpression.EVERY_SECOND,
      () => {
        storeTwo.count += 1;
      },
      { distributed: true },
    );

    const firstTick = firstScheduler.records[0]!.tick();
    await started.promise;
    expect(registryOne.remove(taskName)).toBe(true);
    await appOne.close();

    await secondScheduler.records[0]!.tick();

    expect(storeOne.count).toBe(1);
    expect(storeTwo.count).toBe(0);

    release.resolve();
    await firstTick;
    await secondScheduler.records[0]!.tick();

    expect(storeTwo.count).toBe(0);

    await appTwo.close();
  });

  it('uses distributed lock path for dynamic interval tasks across nodes', async () => {
    vi.useFakeTimers();

    const redis = new InMemoryLockRedisClient();
    const started = createDeferred<void>();
    const release = createDeferred<void>();

    class Store {
      count = 0;
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'dynamic-distributed-interval',
            lockTtlMs: 60_000,
          },
        }),
      ],
      providers: [Store],
    });

    class SecondAppModule {}
    defineModule(SecondAppModule, {
      imports: [
        CronModule.forRoot({
          distributed: {
            enabled: true,
            keyPrefix: 'dynamic-distributed-interval',
            lockTtlMs: 60_000,
          },
        }),
      ],
      providers: [Store],
    });

    const appOne = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });
    const appTwo = await FluoFactory.create(SecondAppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redis }],
    });

    const registryOne = await appOne.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);
    const registryTwo = await appTwo.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);
    const storeOne = await appOne.container.resolve(Store);
    const storeTwo = await appTwo.container.resolve(Store);

    registryOne.addInterval(
      'dynamic-distributed-task',
      100,
      async () => {
        storeOne.count += 1;
        started.resolve();
        await release.promise;
      },
      { distributed: true },
    );
    registryTwo.addInterval(
      'dynamic-distributed-task',
      100,
      () => {
        storeTwo.count += 1;
      },
      { distributed: true },
    );

    await vi.advanceTimersByTimeAsync(100);
    await started.promise;
    await vi.advanceTimersByTimeAsync(100);
    release.resolve();
    await vi.advanceTimersByTimeAsync(1);

    expect(storeOne.count + storeTwo.count).toBe(1);

    await closeApplication(appOne);
    await closeApplication(appTwo);
    const countAfterShutdown = storeOne.count + storeTwo.count;

    await vi.advanceTimersByTimeAsync(1_000);

    expect(storeOne.count + storeTwo.count).toBe(countAfterShutdown);
  });

  it('warns and skips @Interval/@Timeout on non-singleton providers', async () => {
    vi.useFakeTimers();

    const loggerEvents: string[] = [];

    class NonSingletonTaskService {
      @Interval(100)
      onInterval() {}

      @Timeout(100)
      onTimeout() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot()],
      providers: [
        {
          provide: NonSingletonTaskService,
          scope: 'transient',
          useClass: NonSingletonTaskService,
        },
      ],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });

    expect(
      loggerEvents.some((event) =>
        event.includes(
          'warn:CronLifecycleService:NonSingletonTaskService in module AppModule declares scheduling methods (@Cron/@Interval/@Timeout) but is registered with transient scope.',
        ),
      ),
    ).toBe(true);

    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);
    expect(registry.getAll()).toHaveLength(0);

    await app.close();
  });

  it('enforces global duplicate names for dynamic runtime registrations', async () => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [CronModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule);
    const registry = await app.container.resolve<SchedulingRegistry>(SCHEDULING_REGISTRY);

    registry.addCron('global-duplicate', CronExpression.EVERY_SECOND, () => {});

    expect(() => registry.addInterval('global-duplicate', 1_000, () => {})).toThrow(/Duplicate scheduling task name/i);
    expect(() => registry.addTimeout('global-duplicate', 1_000, () => {})).toThrow(/Duplicate scheduling task name/i);

    await app.close();
  });
});
