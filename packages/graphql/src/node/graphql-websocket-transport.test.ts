import { createServer, type Server } from 'node:http';

import type { HttpApplicationAdapter } from '@fluojs/http';
import { execute, subscribe } from 'graphql';
import { describe, expect, it } from 'vitest';
import { closeSocket, createNetworkResources } from '../network.test-fixture.js';

import { createNodeGraphqlWebSocketTransport } from './graphql-websocket-transport.js';

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, () => {
      server.off('error', reject);
      const address = server.address();

      if (!address || typeof address === 'string') {
        reject(new Error('Expected an HTTP server address.'));
        return;
      }

      resolve(address.port);
    });
  });
}

const { defer, openSocket } = createNetworkResources();

describe('Node GraphQL websocket transport cleanup', () => {
  it('aggregates current disconnect failures once and allows a successful dispose retry', async () => {
    const server = createServer();
    defer(async () => {
      if (!server.listening) return;
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    });
    const adapter: HttpApplicationAdapter = {
      async close() {},
      getServer: () => server,
      async listen() {},
    };
    const disconnectErrors = [new Error('disconnect cleanup one'), new Error('disconnect cleanup two')];
    let observedDisconnects = 0;
    let resolveObservedDisconnects: (() => void) | undefined;
    let rejectDisconnects: ((error: Error) => void) | undefined;
    const disconnectsObserved = new Promise<void>((resolve, reject) => {
      rejectDisconnects = reject;
      resolveObservedDisconnects = resolve;
    });
    const transport = await createNodeGraphqlWebSocketTransport({
      adapter,
      execute,
      onComplete() {},
      onDisconnect: async () => {
        const error = disconnectErrors[observedDisconnects];

        if (!error) {
          return;
        }

        observedDisconnects += 1;

        if (observedDisconnects === 2) {
          resolveObservedDisconnects?.();
        }

        throw error;
      },
      onSubscribe: async () => {
        throw new Error('No subscription is expected in this transport cleanup test.');
      },
      subscribe,
    });
    let disposed = false;
    defer(async () => {
      if (!disposed) await transport.dispose();
    });
    const port = await listen(server);
    const firstSocket = await openSocket(port);
    const secondSocket = await openSocket(port);
    const timeout = setTimeout(() => rejectDisconnects?.(new Error('Expected two disconnects.')), 2_000);
    try {
      await Promise.all([disconnectsObserved, closeSocket(firstSocket), closeSocket(secondSocket)]);
    } finally {
      clearTimeout(timeout);
    }
    await expect(transport.dispose()).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof AggregateError &&
        error.errors.length === 2 &&
        disconnectErrors.every((failure) => error.errors.includes(failure)),
    );
    await expect(transport.dispose()).resolves.toBeUndefined();
    disposed = true;
  });
});
