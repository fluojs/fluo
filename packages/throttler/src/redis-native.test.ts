import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

import { REDIS_CLIENT, RedisModule } from '@fluojs/redis';
import { type ApplicationContext, defineModule, FluoFactory } from '@fluojs/runtime';
import type { Redis } from 'ioredis';
import { expect, it } from 'vitest';
import { REDIS_NATIVE_FIXTURE_BUDGET_MS, startRedisFixture } from '../../../tooling/testing/redis-native-fixture.mjs';
import { RedisThrottlerStore } from './redis-store.js';

it(
  'RedisThrottlerStore shares server time despite app clock skew and starts at one after native expiry',
  async () => {
    const fixture = await startRedisFixture({
      containerName: `fluo-throttler-native-${randomUUID()}`,
      execFile: promisify(execFile),
      spawn,
    });
    const apps: ApplicationContext[] = [];
    let subscriber: Redis | undefined;
    let onMessage: ((channel: string, key: string) => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const key = `throttle:${randomUUID()}`;
    try {
      for (let index = 0; index < 2; index += 1) {
        class App {}
        defineModule(App, {
          imports: [RedisModule.forRoot({ host: '127.0.0.1', port: fixture.port, commandTimeout: 5_000 })],
        });
        apps.push(await FluoFactory.createApplicationContext(App));
      }
      const [firstApp, secondApp] = apps;
      if (!firstApp || !secondApp) throw new Error('Both clients must bootstrap.');
      const first = await firstApp.get<Redis>(REDIS_CLIENT);
      const second = await secondApp.get<Redis>(REDIS_CLIENT);
      expect(await first.call('CLIENT', 'ID')).not.toBe(await second.call('CLIENT', 'ID'));
      await second.call('CONFIG', 'SET', 'notify-keyspace-events', 'Ex');
      subscriber = second.duplicate();
      const expired = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), 8_000);
        onMessage = (_channel, expiredKey) => {
          if (expiredKey === key) resolve(true);
        };
        subscriber?.on('message', onMessage);
      });
      await subscriber.subscribe('__keyevent@0__:expired');
      const serverNow = async () => {
        const time = await second.call('TIME');
        if (!Array.isArray(time) || time.length !== 2) throw new Error('Expected Redis TIME tuple.');
        return Number(time[0]) * 1_000 + Math.floor(Number(time[1]) / 1_000);
      };
      const before = await serverNow();

      const initial = await new RedisThrottlerStore(first).consume(key, { now: 1, ttlSeconds: 2 });
      const next = await new RedisThrottlerStore(second).consume(key, { now: 9_000_000_000_000, ttlSeconds: 2 });

      const after = await serverNow();
      expect(initial.count).toBe(1);
      expect(next.count).toBe(2);
      expect(next.resetAt).toBe(initial.resetAt);
      expect(initial.resetAt).toBeGreaterThanOrEqual(before + 2_000);
      expect(initial.resetAt).toBeLessThanOrEqual(after + 2_000);
      expect(JSON.parse((await second.get(key)) ?? 'null')).toEqual({ count: 2, resetAt: initial.resetAt });
      const ttl = await second.pttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(2_000);
      expect(await expired).toBe(true);
      await expect(second.get(key)).resolves.toBeNull();
      const fresh = await new RedisThrottlerStore(first).consume(key, { now: 1, ttlSeconds: 2 });
      expect(fresh.count).toBe(1);
      expect(fresh.resetAt).toBeGreaterThan(initial.resetAt);
    } finally {
      clearTimeout(timer);
      try {
        if (subscriber) {
          if (onMessage) subscriber.removeListener('message', onMessage);
          await subscriber.quit();
        }
      } finally {
        try {
          await Promise.all(apps.map((app) => app.close()));
        } finally {
          await fixture.cleanup();
        }
      }
    }
  },
  REDIS_NATIVE_FIXTURE_BUDGET_MS * 2 + 15_000,
);
