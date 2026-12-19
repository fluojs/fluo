import { describe, expect, it } from 'vitest';

import { Transaction } from './transaction.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeMockDrizzleDatabase() {
  return {
    async transaction<T>(fn: () => Promise<T>): Promise<T> {
      return fn();
    },
  };
}

describe('Transaction decorator method semantics', () => {
  it('propagates return value from decorated method', async () => {
    const db = makeMockDrizzleDatabase();

    class UserService {
      db = db;

      @Transaction()
      async getValue(): Promise<number> {
        return 42;
      }
    }

    const svc = new UserService();
    await expect(svc.getValue()).resolves.toBe(42);
  });

  it('propagates synchronous throw from decorated method', async () => {
    const db = makeMockDrizzleDatabase();
    const failure = new Error('boom');

    class UserService {
      db = db;

      @Transaction()
      async failSync(): Promise<never> {
        throw failure;
      }
    }

    const svc = new UserService();
    const rejected = svc.failSync();
    await expect(rejected).rejects.toThrow('boom');
    await expect(rejected).rejects.toBe(failure);
  });

  it('propagates async rejection from decorated method', async () => {
    const db = makeMockDrizzleDatabase();
    const failure = new Error('async-boom');

    class UserService {
      db = db;

      @Transaction()
      async failAsync(): Promise<never> {
        return Promise.reject(failure);
      }
    }

    const svc = new UserService();
    const rejected = svc.failAsync();
    await expect(rejected).rejects.toThrow('async-boom');
    await expect(rejected).rejects.toBe(failure);
  });

  it('preserves this binding inside decorated method', async () => {
    const db = makeMockDrizzleDatabase();

    class UserService {
      db = db;
      label = 'hello';

      @Transaction()
      async getLabel(): Promise<string> {
        return this.label;
      }
    }

    const svc = new UserService();
    await expect(svc.getLabel()).resolves.toBe('hello');
  });
});
