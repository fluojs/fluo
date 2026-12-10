/// <reference lib="es2024.promise" />

import { describe, expect, it } from 'vitest';

import { NextHttpApplicationAdapter } from './index.js';
import { createLazyNextAdapterResolver } from './lazy-adapter.js';

describe('lazy adapter resolver', () => {
  it('starts synchronously and shares one promise through reentry, pending and completed calls', async () => {
    const adapter = NextHttpApplicationAdapter.create();
    const bootstrap = Promise.withResolvers<NextHttpApplicationAdapter>();
    let loads = 0;
    let reentrant: Promise<NextHttpApplicationAdapter> | undefined;
    const resolveAdapter = createLazyNextAdapterResolver(() => {
      loads += 1;
      if (loads === 1) reentrant = resolveAdapter();
      return bootstrap.promise;
    });
    expect(loads).toBe(0);

    const first = resolveAdapter();
    const synchronousLoads = loads;
    const pending = resolveAdapter();
    bootstrap.resolve(adapter);
    const results = await Promise.all([first, reentrant, pending]);

    expect(synchronousLoads).toBe(1);
    expect(reentrant).toBe(first);
    expect(pending).toBe(first);
    expect(results).toEqual([adapter, adapter, adapter]);
    expect(resolveAdapter()).toBe(first);
    expect(loads).toBe(1);
  });

  it.each(['synchronous', 'asynchronous'])(
    'preserves the same promise and %s failure after loader reentry without retrying',
    async (mode) => {
      const failure = new Error('bootstrap failed after reentry');
      let loads = 0;
      let reentrant: Promise<NextHttpApplicationAdapter> | undefined;
      const resolveAdapter = createLazyNextAdapterResolver(() => {
        loads += 1;
        if (loads === 1) reentrant = resolveAdapter();
        if (mode === 'synchronous') throw failure;
        return Promise.reject(failure);
      });

      const first = resolveAdapter();
      const pending = resolveAdapter();
      const outcomes = await Promise.allSettled([first, reentrant, pending]);
      const completed = resolveAdapter();
      const later = await Promise.allSettled([completed]);

      expect(outcomes).toEqual([
        { status: 'rejected', reason: failure },
        { status: 'rejected', reason: failure },
        { status: 'rejected', reason: failure },
      ]);
      for (const outcome of [...outcomes, ...later]) {
        if (outcome.status !== 'rejected') throw new Error('Expected bootstrap rejection');
        expect(outcome.reason).toBe(failure);
      }
      expect(reentrant).toBe(first);
      expect(pending).toBe(first);
      expect(completed).toBe(first);
      expect(loads).toBe(1);
    },
  );
});
