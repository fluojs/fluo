import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { promisify } from 'node:util';

import { type ApplicationContext, defineModule, FluoFactory } from '@fluojs/runtime';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { REDIS_NATIVE_FIXTURE_BUDGET_MS, startRedisFixture } from '../../../tooling/testing/redis-native-fixture.mjs';
import { REDIS_CLIENT, RedisModule } from './index.js';

let fixture: Awaited<ReturnType<typeof startRedisFixture>>;

beforeAll(
  async () => {
    fixture = await startRedisFixture({
      containerName: `fluo-redis-lifecycle-${randomUUID()}`,
      execFile: promisify(execFile),
      spawn,
    });
  },
  REDIS_NATIVE_FIXTURE_BUDGET_MS * 2 + 5_000,
);

afterAll(async () => {
  await fixture?.cleanup();
}, REDIS_NATIVE_FIXTURE_BUDGET_MS + 5_000);

it('Redis registrations acquire independent server connections and close only their own clients', async () => {
  const apps: ApplicationContext[] = [];
  const owned: Redis[] = [];
  let caller: Redis | undefined;
  const events = new AbortController();
  const signal = AbortSignal.any([events.signal, AbortSignal.timeout(10_000)]);
  try {
    for (let index = 0; index < 2; index += 1) {
      class App {}
      defineModule(App, {
        imports: [
          RedisModule.forRoot({
            host: '127.0.0.1',
            port: fixture.port,
            commandTimeout: 5_000,
            lifecycle: { connectTimeoutMs: 5_000, quitTimeoutMs: 5_000 },
          }),
        ],
      });
      apps.push(await FluoFactory.createApplicationContext(App));
    }
    const [first, second] = apps;
    if (!first || !second) throw new Error('Both independent applications must bootstrap.');
    const firstClient = await first.get<Redis>(REDIS_CLIENT);
    const secondClient = await second.get<Redis>(REDIS_CLIENT);
    owned.push(firstClient, secondClient);
    caller = secondClient.duplicate();
    await caller.ping();
    const ids = await Promise.all([firstClient, secondClient, caller].map((client) => client.call('CLIENT', 'ID')));
    expect(new Set(ids).size).toBe(3);
    expect(firstClient.status).toBe('ready');
    expect(secondClient.status).toBe('ready');
    const firstEnded = once(firstClient, 'end', { signal });

    await first.close();
    await expect(firstEnded.then(() => firstClient.status)).resolves.toBe('end');
    await expect(secondClient.ping()).resolves.toBe('PONG');
    await expect(caller.ping()).resolves.toBe('PONG');
    const clients = String(await caller.call('CLIENT', 'LIST'));
    expect(clients.split('\n').some((line) => line.startsWith(`id=${String(ids[0])} `))).toBe(false);
    const secondEnded = once(secondClient, 'end', { signal });
    await second.close();
    await expect(secondEnded.then(() => secondClient.status)).resolves.toBe('end');
    await expect(caller.ping()).resolves.toBe('PONG');
    const callerEnded = once(caller, 'end', { signal });
    await caller.quit();
    await callerEnded;
    expect(caller.status).toBe('end');
  } finally {
    try {
      await Promise.all(apps.map((app) => app.close()));
    } finally {
      await Promise.all(
        owned.map(async (client) => {
          if (client.status !== 'end') {
            const ended = once(client, 'end', { signal: AbortSignal.timeout(5_000) });
            client.disconnect();
            await ended;
          }
        }),
      );
      if (caller && caller.status !== 'end') {
        const ended = once(caller, 'end', { signal: AbortSignal.timeout(5_000) });
        caller.disconnect();
        await ended;
      }
      events.abort();
    }
  }
}, 20_000);
