import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

import { REDIS_CLIENT, RedisModule, type RedisService } from '@fluojs/redis';
import { type ApplicationContext, defineModule, FluoFactory } from '@fluojs/runtime';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { REDIS_NATIVE_FIXTURE_BUDGET_MS, startRedisFixture } from '../../../tooling/testing/redis-native-fixture.mjs';
import { CronModule } from './module.js';
import { SCHEDULING_REGISTRY } from './tokens.js';
import type { CronScheduler, SchedulingRegistry } from './types.js';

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
async function observe(promise: Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Native cron execution barrier timed out.')), 5_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
beforeAll(
  async () => {
    fixture = await startRedisFixture({
      containerName: `fluo-cron-native-${randomUUID()}`,
      execFile: promisify(execFile),
      spawn,
    });
  },
  REDIS_NATIVE_FIXTURE_BUDGET_MS * 2 + 5_000,
);
afterAll(async () => {
  await fixture?.cleanup();
}, REDIS_NATIVE_FIXTURE_BUDGET_MS + 5_000);

async function createOwners(prefix: string, apps: ApplicationContext[]) {
  const ticks: Array<() => Promise<void>> = [];
  const scheduler: CronScheduler = (_expression, _options, tick) => {
    ticks.push(tick);
    return { stop() {} };
  };
  for (let index = 0; index < 2; index += 1) {
    class App {}
    defineModule(App, {
      imports: [
        RedisModule.forRoot({ host: '127.0.0.1', port: fixture.port, commandTimeout: 5_000 }),
        CronModule.forRoot({
          distributed: { enabled: true, lockTtlMs: 1_000, keyPrefix: prefix, ownerId: 'same-native-owner' },
          scheduler,
          shutdown: { timeoutMs: 5_000 },
        }),
      ],
    });
    apps.push(await FluoFactory.createApplicationContext(App));
  }
  const [firstApp, secondApp] = apps;
  if (!firstApp || !secondApp) throw new Error('Both cron owners must bootstrap.');
  const [first, second, client, observer] = await Promise.all([
    firstApp.get<SchedulingRegistry>(SCHEDULING_REGISTRY),
    secondApp.get<SchedulingRegistry>(SCHEDULING_REGISTRY),
    firstApp.get<Redis>(REDIS_CLIENT),
    secondApp.get<Redis>(REDIS_CLIENT),
  ]);
  expect(await client.call('CLIENT', 'ID')).not.toBe(await observer.call('CLIENT', 'ID'));
  return { first, second, client, observer, ticks };
}

it.each(['body', 'onSuccess', 'afterRun'] as const)(
  'Cron renews a real lease beyond its initial TTL during pending %s and releases for the competitor',
  async (phase) => {
    const apps: ApplicationContext[] = [];
    const prefix = `cron:${randomUUID()}`;
    const key = `${prefix}:shared`;
    const entered = deferred();
    const finish = deferred();
    let subscriber: Redis | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<void> | undefined;
    try {
      const { first, second, client, observer, ticks } = await createOwners(prefix, apps);
      await observer.call('CONFIG', 'SET', 'notify-keyspace-events', 'Kg');
      subscriber = observer.duplicate();
      let notifications = 0;
      const renewed = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), 8_000);
        subscriber?.on('message', (_channel: string, event: string) => {
          if (event === 'expire' && ++notifications === 4) resolve(true);
        });
      });
      await subscriber.subscribe(`__keyspace@0__:${key}`);
      const hold = async () => {
        entered.resolve();
        await finish.promise;
      };
      first.addCron(
        'shared',
        '* * * * *',
        async () => {
          if (phase === 'body') await hold();
        },
        {
          onSuccess: async () => {
            if (phase === 'onSuccess') await hold();
          },
          afterRun: async () => {
            if (phase === 'afterRun') await hold();
          },
        },
      );
      let competitorRuns = 0;
      second.addCron('shared', '* * * * *', () => {
        competitorRuns += 1;
      });
      const [firstTick, secondTick] = ticks;
      if (!firstTick || !secondTick) throw new Error('Both native task ticks must be registered.');
      const beforeTime = await observer.call('TIME');
      if (!Array.isArray(beforeTime)) throw new Error('Expected Redis TIME.');
      const before = Number(beforeTime[0]) * 1_000 + Number(beforeTime[1]) / 1_000;
      running = firstTick();
      await observe(entered.promise);
      const token = await observer.get(key);
      expect(token).toMatch(/^same-native-owner:/);

      expect(await renewed).toBe(true);

      const afterTime = await observer.call('TIME');
      if (!Array.isArray(afterTime)) throw new Error('Expected Redis TIME.');
      const after = Number(afterTime[0]) * 1_000 + Number(afterTime[1]) / 1_000;
      expect(after - before).toBeGreaterThan(1_000);
      await expect(observer.get(key)).resolves.toBe(token);
      expect(await observer.pttl(key)).toBeGreaterThan(0);
      await secondTick();
      expect(competitorRuns).toBe(0);
      finish.resolve();
      await running;
      await expect(observer.get(key)).resolves.toBeNull();
      await secondTick();
      expect(competitorRuns).toBe(1);
      await expect(client.get(key)).resolves.toBeNull();
    } finally {
      finish.resolve();
      await running;
      clearTimeout(timer);
      await subscriber?.quit();
      await Promise.all(apps.map((app) => app.close()));
    }
  },
  15_000,
);

it('Cron stale release cannot delete a newer native lease even when both acquisitions share ownerId', async () => {
  const apps: ApplicationContext[] = [];
  const prefix = `cron:${randomUUID()}`;
  const key = `${prefix}:shared`;
  const firstEntered = deferred();
  const secondEntered = deferred();
  const firstFinish = deferred();
  const secondFinish = deferred();
  let oldRun: Promise<void> | undefined;
  let newRun: Promise<void> | undefined;
  try {
    const { first, second, observer, ticks } = await createOwners(prefix, apps);
    first.addCron('shared', '* * * * *', async () => {
      firstEntered.resolve();
      await firstFinish.promise;
    });
    second.addCron('shared', '* * * * *', async () => {
      secondEntered.resolve();
      await secondFinish.promise;
    });
    const [firstTick, secondTick] = ticks;
    if (!firstTick || !secondTick) throw new Error('Both ticks must register.');
    oldRun = firstTick();
    await observe(firstEntered.promise);
    const oldToken = await observer.get(key);
    expect(oldToken).toMatch(/^same-native-owner:/);
    await observer.pexpireat(key, 1);
    await expect(observer.get(key)).resolves.toBeNull();
    newRun = secondTick();
    await observe(secondEntered.promise);
    const newToken = await observer.get(key);
    expect(newToken).toMatch(/^same-native-owner:/);
    expect(newToken).not.toBe(oldToken);

    firstFinish.resolve();
    await oldRun;

    await expect(observer.get(key)).resolves.toBe(newToken);
    secondFinish.resolve();
    await newRun;
    await expect(observer.get(key)).resolves.toBeNull();
  } finally {
    firstFinish.resolve();
    secondFinish.resolve();
    await Promise.all([oldRun, newRun]);
    await Promise.all(apps.map((app) => app.close()));
  }
}, 15_000);
