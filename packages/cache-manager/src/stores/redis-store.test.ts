import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RedisAtomicClient, RedisAtomicTransaction, RedisCompatibleClient } from '../types.js';
import { RedisStore } from './redis-store.js';

class MockRedisClient implements RedisCompatibleClient {
  readonly deletedKeys: string[][] = [];
  readonly setCalls: Array<{ args: Array<string | number>; key: string; value: string }> = [];
  readonly scanCalls: Array<{ cursor: string; pattern: string }> = [];
  readonly storage = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.storage.get(key) ?? null;
  }

  async set(key: string, value: string, ..._args: Array<string | number>): Promise<'OK'> {
    this.setCalls.push({ args: _args, key, value });
    this.storage.set(key, value);
    return 'OK';
  }

  async del(key: string, ...keys: string[]): Promise<number> {
    const allKeys = [key, ...keys];
    this.deletedKeys.push(allKeys);

    let removed = 0;

    for (const current of allKeys) {
      if (this.storage.delete(current)) {
        removed += 1;
      }
    }

    return removed;
  }

  async scan(cursor: string, ...args: Array<string | number>): Promise<[string, string[]]> {
    const matchIndex = args.indexOf('MATCH');
    const rawPattern = matchIndex >= 0 ? args[matchIndex + 1] : '*';
    const pattern = typeof rawPattern === 'string' ? rawPattern : '*';
    const prefix = pattern.endsWith('*') ? pattern.slice(0, -1) : pattern;
    this.scanCalls.push({ cursor, pattern });

    if (cursor !== '0') {
      return ['0', []];
    }

    const keys = Array.from(this.storage.keys()).filter((key) => key.startsWith(prefix));
    return ['0', keys];
  }
}

class AtomicRedisClient extends MockRedisClient {
  beforeExec?: () => Promise<void>;
  conflicts = 0;
  readonly disconnect = vi.fn();

  duplicate(): RedisAtomicClient {
    return {
      watch: async () => 'OK',
      get: (key) => this.get(key),
      disconnect: this.disconnect,
      multi: () => {
        const writes: Array<() => Promise<unknown>> = [];
        const transaction: RedisAtomicTransaction = {
          set: (key: string, value: string, ...args: Array<string | number>) => {
            writes.push(() => this.set(key, value, ...args));
            return transaction;
          },
          del: (key) => {
            writes.push(() => this.del(key));
            return transaction;
          },
          exec: async () => {
            await this.beforeExec?.();
            if (this.conflicts > 0) {
              this.conflicts -= 1;
              return null;
            }
            const results: Array<[Error | null, unknown]> = [];
            for (const write of writes) results.push([null, await write()]);
            return results;
          },
        };
        return transaction;
      },
    };
  }
}

describe('RedisStore', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the committed Redis JSON representation after normalization', async () => {
    // Given
    const client = new AtomicRedisClient();
    const store = new RedisStore(client, { atomicUpdates: true, keyPrefix: 'cache:' });
    const value = {
      createdAt: new Date('2026-03-24T12:34:56.000Z'),
      nested: { keep: true, omit: undefined },
      values: [undefined, Number.NaN, Number.POSITIVE_INFINITY, -0],
    };
    const expected = {
      createdAt: '2026-03-24T12:34:56.000Z',
      nested: { keep: true },
      values: [null, null, null, 0],
    };

    // When
    const result = await store.atomicUpdate?.update('snapshot', () => ({ action: 'set', value }));

    // Then
    expect(result).toStrictEqual(expected);
    await expect(store.get('snapshot')).resolves.toStrictEqual(expected);
    expect(client.disconnect).toHaveBeenCalledOnce();
  });

  it('returns the serialized Redis snapshot when the reducer object changes during EXEC', async () => {
    // Given
    const client = new AtomicRedisClient();
    const store = new RedisStore(client, { atomicUpdates: true, keyPrefix: 'cache:' });
    const value = { nested: { count: 1 } };
    client.beforeExec = async () => {
      value.nested.count = 2;
    };

    // When
    const result = await store.atomicUpdate?.update('snapshot', () => ({ action: 'set', value }));

    // Then
    expect(result).toEqual({ nested: { count: 1 } });
    if (!result) throw new Error('The set update did not return its committed value.');
    result.nested.count = 3;
    await expect(store.get('snapshot')).resolves.toEqual({ nested: { count: 1 } });
  });

  it('returns only the successful WATCH attempt with one JSON evaluation per attempt', async () => {
    // Given
    const client = new AtomicRedisClient();
    const store = new RedisStore(client, { atomicUpdates: true, keyPrefix: 'cache:' });
    await store.set('snapshot', { attempt: 0, revision: 0 });
    client.conflicts = 1;
    let serializations = 0;
    let reads = 0;
    const attempts: number[] = [];

    // When
    const result = await store.atomicUpdate?.update('snapshot', (_value, { attempt }) => {
      attempts.push(attempt);
      return {
        action: 'set',
        value: {
          toJSON() {
            serializations += 1;
            return {
              attempt,
              get revision() {
                return ++reads;
              },
            };
          },
        },
      };
    });

    // Then
    expect(result).toEqual({ attempt: 2, revision: 2 });
    await expect(store.get('snapshot')).resolves.toEqual({ attempt: 2, revision: 2 });
    expect({ attempts, serializations, reads }).toEqual({ attempts: [1, 2], serializations: 2, reads: 2 });
  });

  it('preserves prior Redis data and the original serialization error when preparation fails', async () => {
    // Given
    const client = new AtomicRedisClient();
    const store = new RedisStore(client, { atomicUpdates: true, keyPrefix: 'cache:' });
    await store.set('snapshot', { count: 1 });
    const failure = new Error('JSON preparation failed.');
    const value = {
      toJSON() {
        throw failure;
      },
    };

    // When
    const update = store.atomicUpdate?.update('snapshot', () => ({ action: 'set', value }));

    // Then
    await expect(update).rejects.toBe(failure);
    await expect(store.get('snapshot')).resolves.toEqual({ count: 1 });
    expect(client.disconnect).toHaveBeenCalledOnce();
  });

  it('writes and reads JSON-coded cache entries', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-24T00:00:00.000Z'));

    const client = new MockRedisClient();
    const store = new RedisStore(client, { keyPrefix: 'cache:' });

    await store.set('users:1', { id: 'u1' }, 30);
    const cached = await store.get<{ id: string }>('users:1');

    expect(cached).toEqual({ id: 'u1' });
  });

  it('returns undefined for malformed payloads without deleting', async () => {
    const client = new MockRedisClient();
    const store = new RedisStore(client, { keyPrefix: 'cache:' });

    client.storage.set('cache:bad', '{"expiresAt": "not-number"}');

    await expect(store.get('bad')).resolves.toBeUndefined();
    expect(client.deletedKeys).not.toContainEqual(['cache:bad']);
  });

  it('uses scoped scan+del reset instead of flush-all behavior', async () => {
    const client = new MockRedisClient();
    const store = new RedisStore(client, { keyPrefix: 'fluo:cache:' });

    client.storage.set('fluo:cache:users:1', '{"expiresAt":999999,"value":1}');
    client.storage.set('fluo:cache:users:2', '{"expiresAt":999999,"value":2}');
    client.storage.set('fluo:cache:orders:1', '{"expiresAt":999999,"value":3}');
    client.storage.set('another-prefix:noop', '{"expiresAt":999999,"value":4}');

    await store.reset();

    expect(client.scanCalls[0]).toEqual({
      cursor: '0',
      pattern: 'fluo:cache:*',
    });
    expect(client.storage.has('fluo:cache:users:1')).toBe(false);
    expect(client.storage.has('fluo:cache:users:2')).toBe(false);
    expect(client.storage.has('fluo:cache:orders:1')).toBe(false);
    expect(client.storage.has('another-prefix:noop')).toBe(true);
  });

  it('preserves non-owned redis keys when keyPrefix is empty', async () => {
    const client = new MockRedisClient();
    const store = new RedisStore(client, { keyPrefix: '' });

    client.storage.set('external:owned-by-app', JSON.stringify({ value: 'keep' }));
    await store.set('cache:owned-by-store', { value: 'remove' });

    await store.reset();

    expect(client.scanCalls).toEqual([]);
    expect(client.storage.has('cache:owned-by-store')).toBe(false);
    expect(client.storage.get('external:owned-by-app')).toBe(JSON.stringify({ value: 'keep' }));
  });

  it('limits empty keyPrefix reset ownership to each recreated RedisStore instance', async () => {
    const client = new MockRedisClient();
    const firstStore = new RedisStore(client, { keyPrefix: '' });

    await firstStore.set('cache:first-instance', { value: 'preserve' });
    client.storage.set('external:owned-by-app', JSON.stringify({ value: 'keep' }));

    const recreatedStore = new RedisStore(client, { keyPrefix: '' });
    await recreatedStore.set('cache:recreated-instance', { value: 'remove' });

    await recreatedStore.reset();

    expect(client.scanCalls).toEqual([]);
    await expect(firstStore.get('cache:first-instance')).resolves.toEqual({ value: 'preserve' });
    await expect(recreatedStore.get('cache:recreated-instance')).resolves.toBeUndefined();
    expect(client.storage.get('external:owned-by-app')).toBe(JSON.stringify({ value: 'keep' }));
  });

  it('deletes an owned empty-string key when keyPrefix is empty', async () => {
    const client = new MockRedisClient();
    const store = new RedisStore(client, { keyPrefix: '' });

    await store.set('', { value: 'remove' });

    await store.reset();

    expect(client.deletedKeys).toContainEqual(['']);
    expect(client.storage.has('')).toBe(false);
  });

  it('stores ttl=0 entries without redis expiry arguments', async () => {
    const client = new MockRedisClient();
    const store = new RedisStore(client, { keyPrefix: 'cache:' });

    await store.set('users:1', { id: 'u1' }, 0);

    expect(client.setCalls[0]).toEqual({
      args: [],
      key: 'cache:users:1',
      value: JSON.stringify({ value: { id: 'u1' } }),
    });
  });

  it('rounds fractional positive TTLs up for Redis expiry while enforcing millisecond freshness', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-24T00:00:00.000Z'));

    const client = new MockRedisClient();
    const store = new RedisStore(client, { keyPrefix: 'cache:' });

    await store.set('short', { fresh: true }, 0.25);

    expect(client.setCalls[0]?.args).toEqual(['EX', 1]);
    expect(JSON.parse(client.setCalls[0]?.value ?? '{}')).toEqual({
      expiresAt: Date.parse('2026-03-24T00:00:00.250Z'),
      value: { fresh: true },
    });
    await expect(store.get('short')).resolves.toEqual({ fresh: true });

    vi.setSystemTime(new Date('2026-03-24T00:00:00.250Z'));

    await expect(store.get('short')).resolves.toBeUndefined();
    expect(client.deletedKeys).not.toContainEqual(['cache:short']);
  });

  it('does not delete a fresh Redis value written while an expired entry is being read', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-24T00:00:00.500Z'));

    class RefreshingRedisClient extends MockRedisClient {
      async get(key: string): Promise<string | null> {
        const raw = await super.get(key);
        this.storage.set(key, JSON.stringify({ value: { fresh: true } }));
        return raw;
      }
    }

    const client = new RefreshingRedisClient();
    const store = new RedisStore(client, { keyPrefix: 'cache:' });
    client.storage.set(
      'cache:short',
      JSON.stringify({
        expiresAt: Date.parse('2026-03-24T00:00:00.250Z'),
        value: { stale: true },
      }),
    );

    await expect(store.get('short')).resolves.toBeUndefined();

    expect(client.deletedKeys).toEqual([]);
    expect(client.storage.get('cache:short')).toBe(JSON.stringify({ value: { fresh: true } }));
  });

  it('round-trips values using JSON serialization semantics', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-24T00:00:00.000Z'));

    const client = new MockRedisClient();
    const store = new RedisStore(client, { keyPrefix: 'cache:' });
    const createdAt = new Date('2026-03-24T12:34:56.000Z');

    await store.set('users:json', {
      createdAt,
      nested: {
        keep: true,
        omit: undefined,
      },
      onHit: () => 'ignored',
    });

    await expect(store.get<{ createdAt: string; nested: { keep: boolean } }>('users:json')).resolves.toEqual({
      createdAt: createdAt.toJSON(),
      nested: { keep: true },
    });
  });

  it('rejects values that JSON cannot serialize', async () => {
    const client = new MockRedisClient();
    const store = new RedisStore(client, { keyPrefix: 'cache:' });

    await expect(store.set('users:bigint', { total: 1n })).rejects.toThrow();
  });
});
