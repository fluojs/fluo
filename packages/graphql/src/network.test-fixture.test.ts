import { describe, expect, it } from 'vitest';

import { closeGraphqlTestApplications, drainNetworkResources, withSseCleanup } from './network.test-fixture.js';

describe('GraphQL network test fixture cleanup', () => {
  it('keeps the operation error ahead of reader cancellation and application close failures', async () => {
    const primary = new Error('missing SSE frame');
    const cancel = new Error('reader cancellation failed');
    const close = new Error('app close failed');
    const controller = new AbortController();

    const stream = new ReadableStream<Uint8Array>({
      cancel: async () => {
        throw cancel;
      },
    });
    const app = {
      close: async () => {
        throw close;
      },
    };
    await expect(
      withSseCleanup(app, controller, async (acquire) => {
        acquire(stream.getReader());
        throw primary;
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof AggregateError &&
        error.errors.length === 3 &&
        error.errors[0] === primary &&
        error.errors[1] === cancel &&
        error.errors[2] === close,
    );
    expect(controller.signal.aborted).toBe(true);
    expect(stream.locked).toBe(false);
  });

  it('releases earlier owners after partial setup and retains every cleanup failure exactly once', async () => {
    const listenerFailure = new Error('listener close failed');
    const clientFailure = new Error('client close failed');
    const released: string[] = [];
    const resources = [
      () => {
        released.push('listener');
        throw listenerFailure;
      },
      async () => {
        released.push('transport');
      },
      async () => {
        released.push('first client');
        throw clientFailure;
      },
    ];

    await expect(drainNetworkResources(resources)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof AggregateError &&
        error.errors.length === 2 &&
        error.errors[0] === clientFailure &&
        error.errors[1] === listenerFailure,
    );
    await drainNetworkResources(resources);
    expect(released).toEqual(['first client', 'transport', 'listener']);
  });

  it('closes every owner and retains only failed owners for a deterministic retry', async () => {
    const failingOwner = {
      async close(): Promise<void> {
        throw new Error('close failed');
      },
    };
    let successfulCloseCount = 0;
    const successfulOwner = {
      async close(): Promise<void> {
        successfulCloseCount += 1;
      },
    };
    const owners = new Map<number, typeof failingOwner | typeof successfulOwner>([
      [1, failingOwner],
      [2, successfulOwner],
    ]);

    await expect(closeGraphqlTestApplications(owners)).rejects.toThrow(AggregateError);

    expect(successfulCloseCount).toBe(1);
    expect(owners.get(1)).toBe(failingOwner);
    expect(owners.has(2)).toBe(false);
  });
});
