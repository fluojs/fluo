import { defineModule, FluoFactory } from '@fluojs/runtime';
import type Redis from 'ioredis';
import { afterEach, expect, it, vi } from 'vitest';

import type { RedisClientFactory } from './index.js';

afterEach(() => {
  vi.doUnmock('ioredis');
  vi.resetModules();
});

it('RedisModule: root import and synchronous registration defer driver loading until bootstrap', async () => {
  const loadDriver = vi.fn(() => ({
    default: class {
      constructor() {
        throw new Error('ioredis construction blocked');
      }
    },
  }));
  vi.doMock('ioredis', loadDriver);
  const { RedisModule } = await import('./index.js');
  class App {}
  defineModule(App, { imports: [RedisModule.forRoot({})] });
  expect(loadDriver).not.toHaveBeenCalled();

  await expect(FluoFactory.createApplicationContext(App)).rejects.toThrow('ioredis construction blocked');

  expect(loadDriver).toHaveBeenCalledOnce();
});

it.each([undefined, 'cache'])(
  'RedisModule: custom factory for %s bypasses the driver and preserves lifecycle ownership',
  async (name) => {
    vi.doMock('ioredis', () => {
      throw new Error('Unexpected default driver load');
    });
    const { RedisModule, getRedisClientToken, getRedisServiceToken } = await import('./index.js');
    const { default: Redis } = await vi.importActual<typeof import('ioredis')>('ioredis');
    const clientFactory = vi.fn<RedisClientFactory>((options) => {
      const client = new Redis(options);
      vi.spyOn(client, 'connect').mockImplementation(async () => {
        client.status = 'ready';
      });
      vi.spyOn(client, 'quit').mockResolvedValue('OK');
      return client;
    });
    class App {}
    defineModule(App, {
      imports: [
        RedisModule.forRoot({ clientFactory, name, sentinelName: 'primary', lifecycle: { quitTimeoutMs: 50 } }),
      ],
    });
    expect(clientFactory).not.toHaveBeenCalled();

    const app = await FluoFactory.createApplicationContext(App);

    let client: Redis;
    try {
      client = await app.get<Redis>(getRedisClientToken(name));
      const facade = await app.get(getRedisServiceToken(name));
      expect(clientFactory).toHaveBeenCalledExactlyOnceWith({ lazyConnect: true, name: 'primary' });
      expect(clientFactory).toHaveReturnedWith(client);
      expect(facade.getRawClient()).toBe(client);
      expect(client.connect).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
    expect(client.quit).toHaveBeenCalledOnce();
  },
);
