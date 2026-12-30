import { describe, expect, it } from 'vitest';

import { HealthCheckError } from './errors.js';
import { assertHealthCheck, runHealthCheck, TerminusHealthService } from './health-check.js';
import { RedisHealthIndicator } from './indicators/redis.js';
import type { HealthIndicator } from './types.js';

type TestHealthIndicatorResult = Awaited<ReturnType<HealthIndicator['check']>>;

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: Deferred<T>['resolve'];
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });

  return { promise, resolve };
}

function unsafeHealthIndicatorResult(result: unknown): TestHealthIndicatorResult {
  return result as TestHealthIndicatorResult;
}

describe('runHealthCheck', () => {
  it('aggregates up and down results into a structured report', async () => {
    const indicators: HealthIndicator[] = [
      {
        key: 'database',
        check: async (key: string) => ({
          [key]: {
            latencyMs: 4,
            status: 'up',
          },
        }),
      },
      {
        key: 'cache',
        check: async (key: string) => ({
          [key]: {
            message: 'timeout',
            status: 'down',
          },
        }),
      },
    ];

    const report = await runHealthCheck(indicators);

    expect(report.status).toBe('error');
    expect(report.info).toEqual({
      database: {
        latencyMs: 4,
        status: 'up',
      },
    });
    expect(report.contributors).toEqual({
      down: ['cache'],
      up: ['database'],
    });
    expect(report.error).toEqual({
      cache: {
        message: 'timeout',
        status: 'down',
      },
    });
    expect(report.details.database?.status).toBe('up');
    expect(report.details.cache?.status).toBe('down');
    expect(typeof report.checkedAt).toBe('string');
  });

  it('converts thrown errors to down results', async () => {
    const indicators: HealthIndicator[] = [
      {
        key: 'redis',
        check: async () => {
          throw new Error('redis unavailable');
        },
      },
    ];

    const report = await runHealthCheck(indicators);

    expect(report.status).toBe('error');
    expect(report.contributors).toEqual({
      down: ['redis'],
      up: [],
    });
    expect(report.error.redis).toEqual({
      message: 'redis unavailable',
      status: 'down',
    });
  });

  it('preserves HealthCheckError causes from failing indicators', async () => {
    const indicators: HealthIndicator[] = [
      {
        key: 'database',
        check: async () => {
          throw new HealthCheckError('database failed', {
            database: {
              latencyMs: 1_500,
              message: 'timeout',
              status: 'down',
            },
          });
        },
      },
    ];

    const report = await runHealthCheck(indicators);

    expect(report.status).toBe('error');
    expect(report.error.database).toEqual({
      latencyMs: 1_500,
      message: 'timeout',
      status: 'down',
    });
  });

  it('normalizes every all-up HealthCheckError cause as down', async () => {
    const report = await runHealthCheck([
      {
        key: 'database',
        check: async () => {
          throw new HealthCheckError('database failed', {
            database: {
              latencyMs: 1_500,
              status: 'up',
            },
            replica: {
              status: 'up',
            },
          });
        },
      },
    ]);

    expect(report.status).toBe('error');
    expect(report.error).toEqual({
      database: {
        latencyMs: 1_500,
        status: 'down',
      },
      replica: {
        status: 'down',
      },
    });
    expect(report.contributors).toEqual({
      down: ['database', 'replica'],
      up: [],
    });
  });

  it('preserves every keyed entry returned by a multi-result indicator', async () => {
    const indicators: HealthIndicator[] = [
      {
        key: 'dependencies',
        check: async () => ({
          database: { latencyMs: 4, status: 'up' },
          redis: { message: 'timeout', status: 'down' },
        }),
      },
    ];

    const report = await runHealthCheck(indicators);

    expect(report.status).toBe('error');
    expect(report.contributors).toEqual({
      down: ['redis'],
      up: ['database'],
    });
    expect(report.info).toEqual({
      database: { latencyMs: 4, status: 'up' },
    });
    expect(report.error).toEqual({
      redis: { message: 'timeout', status: 'down' },
    });
    expect(report.details).toEqual({
      database: { latencyMs: 4, status: 'up' },
      redis: { message: 'timeout', status: 'down' },
    });
  });

  it('keeps malformed entries visible as down diagnostics in mixed indicator results', async () => {
    const indicators: HealthIndicator[] = [
      {
        key: 'dependencies',
        check: async () =>
          unsafeHealthIndicatorResult({
            database: { latencyMs: 4, status: 'up' },
            redis: { message: 'unexpected status', status: 'degraded' },
          }),
      },
    ];

    const report = await runHealthCheck(indicators);

    expect(report.status).toBe('error');
    expect(report.contributors).toEqual({
      down: ['redis'],
      up: ['database'],
    });
    expect(report.details).toEqual({
      database: { latencyMs: 4, status: 'up' },
      redis: {
        message: 'Indicator returned an unsupported status value for result key "redis".',
        status: 'down',
      },
    });
  });

  it('reports non-object and empty indicator results as down diagnostics', async () => {
    const reports = await Promise.all([
      runHealthCheck([
        {
          key: 'nullish',
          check: async () => unsafeHealthIndicatorResult(null),
        },
      ]),
      runHealthCheck([
        {
          key: 'empty',
          check: async () => ({}),
        },
      ]),
    ]);

    expect(reports[0]?.error.nullish).toEqual({
      message: 'Indicator returned a non-object health result.',
      status: 'down',
    });
    expect(reports[1]?.error.empty).toEqual({
      message: 'Indicator returned no health result entries.',
      status: 'down',
    });
  });

  it('reports blank result keys as down diagnostics instead of healthy contributors', async () => {
    const report = await runHealthCheck([
      {
        key: 'dependencies',
        check: async () =>
          unsafeHealthIndicatorResult({
            dependencies: { status: 'up' },
            ' ': { status: 'up' },
          }),
      },
    ]);

    expect(report.details.dependencies).toEqual({ status: 'up' });
    expect(report.details['dependencies-blank-key-error']).toEqual({
      message: 'Indicator returned a blank result key.',
      status: 'down',
    });
    expect(report.contributors).toEqual({
      down: ['dependencies-blank-key-error'],
      up: ['dependencies'],
    });
  });

  it.each([
    { occupied: [], suffix: '' },
    { occupied: [''], suffix: '-2' },
    { occupied: ['', '-2', '-3'], suffix: '-4' },
    { occupied: ['', '-2', '-4'], suffix: '-3' },
    { occupied: ['-2', '-3'], suffix: '' },
  ])(
    'allocates blank and duplicate diagnostics at the first available suffix: $occupied',
    async ({ occupied, suffix }) => {
      const blankBase = 'dependencies-blank-key-error';
      const duplicateBase = 'dependencies-duplicate-key-error';
      const occupiedEntries = Object.fromEntries(
        [blankBase, duplicateBase].flatMap((base) =>
          occupied.map((ending) => [`${base}${ending}`, { status: 'up' as const }]),
        ),
      );
      const indicators: HealthIndicator[] = [
        {
          key: 'dependencies',
          check: async () => ({
            database: { status: 'up' },
            ...occupiedEntries,
            ' ': { status: 'up' },
          }),
        },
        {
          key: 'dependencies',
          check: async () => ({ database: { status: 'down' } }),
        },
      ];

      const report = await runHealthCheck(indicators);

      expect(report.contributors).toEqual({
        down: [`${blankBase}${suffix}`, `${duplicateBase}${suffix}`],
        up: ['database', ...Object.keys(occupiedEntries)],
      });
      expect(report.info).toEqual({ database: { status: 'up' }, ...occupiedEntries });
      expect(Object.keys(report.error)).toEqual([`${blankBase}${suffix}`, `${duplicateBase}${suffix}`]);
      expect(Object.keys(report.details)).toEqual([
        'database',
        ...Object.keys(occupiedEntries),
        `${blankBase}${suffix}`,
        `${duplicateBase}${suffix}`,
      ]);
    },
  );

  it('preserves encounter order when user keys collide with multiple generated blank diagnostics', async () => {
    const indicator: HealthIndicator = {
      key: 'dependencies',
      check: async () => ({
        ' dependencies ': { latencyMs: 4, status: 'up' },
        'dependencies-blank-key-error-2': { status: 'up' },
        ' ': { status: 'up' },
        'dependencies-blank-key-error': { status: 'up' },
        '': { status: 'up' },
        '\t': { status: 'up' },
        'dependencies-blank-key-error-3': { status: 'up' },
        'dependencies-duplicate-key-error': { status: 'up' },
        'dependencies-duplicate-key-error-2': { status: 'up' },
        'dependencies-duplicate-key-error-4': { status: 'up' },
      }),
    };

    const report = await runHealthCheck([indicator]);

    expect(report.contributors).toEqual({
      down: [
        'dependencies-blank-key-error',
        'dependencies-blank-key-error-3',
        'dependencies-blank-key-error-4',
        'dependencies-duplicate-key-error-3',
      ],
      up: [
        ' dependencies ',
        'dependencies-blank-key-error-2',
        'dependencies-duplicate-key-error',
        'dependencies-duplicate-key-error-2',
        'dependencies-duplicate-key-error-4',
      ],
    });
    expect(report.info[' dependencies ']).toEqual({ latencyMs: 4, status: 'up' });
    expect(report.error['dependencies-duplicate-key-error-3']).toEqual({
      message:
        'Indicator produced duplicate result key(s): dependencies-blank-key-error, dependencies-blank-key-error-3.',
      status: 'down',
    });
  });

  it('aggregates in input order when indicators complete in reverse order with diagnostic collisions', async () => {
    const secondCompleted = createDeferred<void>();
    const completionOrder: string[] = [];
    const indicators: HealthIndicator[] = [
      {
        key: 'first',
        check: async () => {
          await secondCompleted.promise;
          completionOrder.push('first');
          return {
            database: { latencyMs: 4, status: 'up' },
            redis: { status: 'up' },
            'second-duplicate-key-error': { status: 'up' },
            'second-duplicate-key-error-2': { status: 'up' },
            'second-duplicate-key-error-4': { status: 'up' },
            'second-blank-key-error': { status: 'up' },
          };
        },
      },
      {
        key: 'second',
        check: async () => {
          completionOrder.push('second');
          secondCompleted.resolve();
          return {
            redis: { status: 'down' },
            database: { status: 'down' },
            ' ': { status: 'up' },
            cache: { status: 'down' },
          };
        },
      },
    ];

    const report = await runHealthCheck(indicators);

    expect(completionOrder).toEqual(['second', 'first']);
    expect(report.contributors).toEqual({
      down: ['cache', 'second-duplicate-key-error-3'],
      up: [
        'database',
        'redis',
        'second-duplicate-key-error',
        'second-duplicate-key-error-2',
        'second-duplicate-key-error-4',
        'second-blank-key-error',
      ],
    });
    expect(report.info.database).toEqual({ latencyMs: 4, status: 'up' });
    expect(report.error['second-duplicate-key-error-3']).toEqual({
      message: 'Indicator produced duplicate result key(s): redis, database, second-blank-key-error.',
      status: 'down',
    });
    expect(Object.keys(report.details)).toEqual([...report.contributors.up, 'cache', 'second-duplicate-key-error-3']);
  }, 5_000);

  it('marks hung indicators as down when an execution timeout is configured', async () => {
    const report = await runHealthCheck(
      [
        {
          key: 'database',
          check: async () => new Promise(() => undefined),
        },
        {
          key: 'memory',
          check: async (key: string) => ({
            [key]: {
              status: 'up',
            },
          }),
        },
      ],
      { indicatorTimeoutMs: 5 },
    );

    expect(report.status).toBe('error');
    expect(report.contributors).toEqual({
      down: ['database'],
      up: ['memory'],
    });
    expect(report.error.database).toEqual({
      message: 'Health indicator timed out after 5ms.',
      status: 'down',
    });
    expect(report.info.memory).toEqual({
      status: 'up',
    });
  });

  it('retains probe ownership after an indicator timeout until the raw probe settles', async () => {
    const probeStarted = createDeferred<void>();
    let starts = 0;
    const releaseProbe = createDeferred<void>();
    const indicator = new RedisHealthIndicator({
      key: 'database',
      ping: async () => {
        starts += 1;

        if (starts > 1) {
          return;
        }

        probeStarted.resolve();
        await releaseProbe.promise;
      },
      timeoutMs: 20,
    });

    const service = new TerminusHealthService([indicator]);
    const timedOutReportPromise = service.check();
    await probeStarted.promise;
    const timedOutReport = await timedOutReportPromise;
    const overlappingReport = await service.check();

    expect(starts).toBe(1);
    expect(timedOutReport.error.database).toEqual({
      message: 'database health indicator timed out after 20ms.',
      status: 'down',
    });
    expect(overlappingReport.error.database).toEqual({
      message:
        'A previous health indicator probe is still running; Terminus will not start an overlapping probe for the same indicator instance.',
      status: 'down',
    });

    releaseProbe.resolve();
    await indicator.getPendingHealthCheckSettlement();
    const recoveredReport = await service.check();

    expect(starts).toBe(2);
    expect(recoveredReport.info.database).toEqual({ status: 'up' });
  });

  it('scopes in-flight serialization to each TerminusHealthService instance', async () => {
    let starts = 0;
    let releaseProbe: (() => void) | undefined;
    const indicator: HealthIndicator = {
      key: 'database',
      check: async (key: string) => {
        starts += 1;

        if (starts > 1) {
          return { [key]: { status: 'up' } };
        }

        return new Promise<TestHealthIndicatorResult>((resolve) => {
          releaseProbe = () => {
            resolve({ [key]: { status: 'up' } });
          };
        });
      },
    };
    const firstService = new TerminusHealthService([indicator], { indicatorTimeoutMs: 5 });
    const secondService = new TerminusHealthService([indicator], { indicatorTimeoutMs: 5 });

    const firstReport = await firstService.check();
    const secondReport = await secondService.check();

    expect(starts).toBe(2);
    expect(firstReport.error.database).toEqual({
      message: 'Health indicator timed out after 5ms.',
      status: 'down',
    });
    expect(secondReport.info.database).toEqual({ status: 'up' });

    releaseProbe?.();
  });

  it('fails deterministically when a later indicator reuses an existing result key', async () => {
    const report = await runHealthCheck([
      {
        key: 'database',
        check: async (key: string) => ({
          [key]: {
            latencyMs: 4,
            status: 'up',
          },
        }),
      },
      {
        key: 'cache',
        check: async () => ({
          database: {
            message: 'stale cache snapshot',
            status: 'down',
          },
        }),
      },
    ]);

    expect(report.status).toBe('error');
    expect(report.details.database).toEqual({
      latencyMs: 4,
      status: 'up',
    });
    expect(report.details['cache-duplicate-key-error']).toEqual({
      message: 'Indicator produced duplicate result key(s): database.',
      status: 'down',
    });
    expect(report.error).toEqual({
      'cache-duplicate-key-error': {
        message: 'Indicator produced duplicate result key(s): database.',
        status: 'down',
      },
    });
    expect(report.contributors).toEqual({
      down: ['cache-duplicate-key-error'],
      up: ['database'],
    });
  });
});

describe('assertHealthCheck', () => {
  it('returns the report for healthy outcomes', async () => {
    const report = await runHealthCheck([
      {
        key: 'memory',
        check: async (key: string) => ({ [key]: { status: 'up' } }),
      },
    ]);

    expect(assertHealthCheck(report)).toBe(report);
  });

  it('throws HealthCheckError for failing outcomes', async () => {
    const report = await runHealthCheck([
      {
        key: 'disk',
        check: async (key: string) => ({ [key]: { message: 'disk low', status: 'down' } }),
      },
    ]);

    try {
      assertHealthCheck(report, 'custom failed message');
      throw new Error('Expected assertHealthCheck to throw HealthCheckError.');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(HealthCheckError);
      expect((error as HealthCheckError).message).toBe('custom failed message');
      expect((error as HealthCheckError).causes).toEqual(report.error);
    }
  });
});
