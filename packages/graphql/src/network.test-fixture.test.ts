import { describe, expect, it } from 'vitest';

import { closeGraphqlTestApplications, drainNetworkResources } from './network.test-fixture.js';

describe('GraphQL network test fixture cleanup', () => {
  it('releases earlier owners after partial setup and retains every cleanup failure exactly once', async () => {
    const listenerFailure = new Error('listener close failed');
    const clientFailure = new Error('client close failed');
    const released: string[] = [];
    const resources = [
      () => { released.push('listener'); throw listenerFailure; },
      async () => { released.push('transport'); },
      async () => { released.push('first client'); throw clientFailure; },
    ];

    await expect(drainNetworkResources(resources)).rejects.toSatisfy((error: unknown) =>
      error instanceof AggregateError && error.errors.length === 2 &&
      error.errors[0] === clientFailure && error.errors[1] === listenerFailure);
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
