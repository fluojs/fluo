import { Server as HttpServer } from 'node:http';
import { createServer } from 'node:net';
import type { Dispatcher } from '@fluojs/http';
import { describe, expect, it, vi } from 'vitest';

import * as publicNodeApi from '../index.js';
import * as internalNodeApi from './internal-node.js';

function createTextDispatcher(body: string): Dispatcher {
  return {
    async dispatch(_request, response) {
      await response.send(body);
    },
  };
}

describe('runtime internal node seam', () => {
  it('keeps the public runtime/node path focused on supported node helpers', () => {
    expect(publicNodeApi.NodeHttpApplicationAdapter.create).toBe(internalNodeApi.NodeHttpApplicationAdapter.create);
    expect(publicNodeApi.createNodeShutdownSignalRegistration).toBe(
      internalNodeApi.createNodeShutdownSignalRegistration,
    );
    expect(publicNodeApi).not.toHaveProperty('bootstrapNodeApplication');
    expect(publicNodeApi).not.toHaveProperty('runNodeApplication');
    expect(publicNodeApi).not.toHaveProperty('compressNodeResponse');
    expect(publicNodeApi).not.toHaveProperty('createNodeResponseCompression');
  });

  it('rejects repeated listen without changing the live owner and allows restart after close', async () => {
    const adapter = internalNodeApi.NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });
    const owner = createTextDispatcher('owner');
    const replacement = createTextDispatcher('replacement');
    const server = adapter.getServer();
    await adapter.listen(owner);
    const address = server.address();
    const events = ['request', 'connection', 'error', 'listening', 'close'] as const;
    const listeners = events.map((event) => server.rawListeners(event));
    const nativeListen = vi.spyOn(server, 'listen');

    try {
      for (const dispatcher of [owner, replacement, owner, replacement]) {
        await expect(adapter.listen(dispatcher)).rejects.toBeInstanceOf(Error);
      }

      const response = await fetch(adapter.getListenTarget().url);
      await expect(response.text()).resolves.toBe('owner');
      expect(adapter.getServer()).toBe(server);
      expect(server.address()).toEqual(address);
      expect(server.listening).toBe(true);
      expect(events.map((event) => server.listenerCount(event))).toEqual(listeners.map((bound) => bound.length));
      expect(events.map((event) => server.rawListeners(event))).toEqual(listeners);
      expect(nativeListen).not.toHaveBeenCalled();

      await adapter.close();
      await adapter.listen(replacement);
      const restartedResponse = await fetch(adapter.getListenTarget().url);
      await expect(restartedResponse.text()).resolves.toBe('replacement');
      expect(adapter.getServer()).toBe(server);
    } finally {
      nativeListen.mockRestore();
      await adapter.close();
    }
  });

  it('preserves the admitted dispatcher across overlapping listen and failed close re-entry', async () => {
    // Given: a first dispatcher owns a pending retry while another startup shares it.
    const blocker = createServer();
    await new Promise<void>((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen(0, '127.0.0.1', () => {
        blocker.removeListener('error', reject);
        resolve();
      });
    });
    const address = blocker.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind a dispatcher ownership test port.');
    }

    const adapter = internalNodeApi.NodeHttpApplicationAdapter.create({
      host: '127.0.0.1',
      port: address.port,
      retryDelayMs: 0,
      retryLimit: 20,
    });
    const server = adapter.getServer?.();
    if (!(server instanceof HttpServer)) {
      throw new Error('Expected the Node adapter to expose its HTTP server.');
    }
    const retryObserved = new Promise<void>((resolve, reject) => {
      server.once('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EADDRINUSE') {
          reject(error);
          return;
        }

        resolve();
      });
    });
    const ownerListen = adapter.listen(createTextDispatcher('owner'));

    try {
      await retryObserved;
      const overlappingListen = adapter.listen(createTextDispatcher('overlap'));
      await new Promise<void>((resolve, reject) => {
        blocker.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });
      await Promise.all([ownerListen, overlappingListen]);

      // When: close fails while a third dispatcher attempts rejected re-entry.
      const closeFailure = new Error('forced close failure');
      const close = vi.spyOn(server, 'close').mockImplementationOnce((callback) => {
        callback?.(closeFailure);
        return server;
      });
      try {
        const closeResult = Promise.resolve(adapter.close()).then(
          () => 'closed' as const,
          (error: unknown) => error,
        );
        const reentryResult = Promise.resolve(adapter.listen(createTextDispatcher('closing'))).then(
          () => 'listened' as const,
          (error: unknown) => error,
        );

        expect(await reentryResult).toBeInstanceOf(Error);
        expect(await closeResult).toBe(closeFailure);
      } finally {
        close.mockRestore();
      }

      // When: the failed close has settled but the original server is still live.
      const events = ['request', 'connection', 'error', 'listening', 'close'] as const;
      const listeners = events.map((event) => server.rawListeners(event));
      await expect(adapter.listen(createTextDispatcher('after-failed-close'))).rejects.toBeInstanceOf(Error);
      expect(events.map((event) => server.rawListeners(event))).toEqual(listeners);

      // Then: requests still dispatch through the first admitted owner.
      const response = await fetch(`http://127.0.0.1:${String(address.port)}`);
      await expect(response.text()).resolves.toBe('owner');
    } finally {
      await adapter.close();
      if (blocker.listening) {
        await new Promise<void>((resolve, reject) => {
          blocker.close((error) => {
            if (error) {
              reject(error);
              return;
            }

            resolve();
          });
        });
      }
    }
  });

  it('rejects cancelled listen settlement re-entry until close completes', async () => {
    // Given: a real occupied port and a Node adapter waiting to retry that port.
    const blocker = createServer();
    await new Promise<void>((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen(0, '127.0.0.1', () => {
        blocker.removeListener('error', reject);
        resolve();
      });
    });
    const address = blocker.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind a retry cancellation test port.');
    }

    const adapter = internalNodeApi.NodeHttpApplicationAdapter.create({
      host: '127.0.0.1',
      port: address.port,
      retryDelayMs: 100,
      retryLimit: 20,
    });
    const server = adapter.getServer?.();
    if (!(server instanceof HttpServer)) {
      throw new Error('Expected the Node adapter to expose its HTTP server.');
    }

    const retryObserved = new Promise<void>((resolve, reject) => {
      server.once('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EADDRINUSE') {
          reject(error);
          return;
        }

        resolve();
      });
    });
    let markReentryAttempted: () => void;
    const reentryAttempted = new Promise<void>((resolve) => {
      markReentryAttempted = resolve;
    });
    const listenAttempt = Promise.resolve(adapter.listen({ async dispatch() {} }));
    const listenResult = listenAttempt.then(
      () => 'listened' as const,
      (error: unknown) => error,
    );
    const reenteredListenResult = listenAttempt.then(
      () => 'initial-listened' as const,
      () => {
        markReentryAttempted();
        return Promise.resolve(adapter.listen({ async dispatch() {} })).then(
          () => 'reentered-listened' as const,
          (error: unknown) => error,
        );
      },
    );

    try {
      await retryObserved;
      const overlappingListenResult = Promise.resolve(adapter.listen({ async dispatch() {} })).then(
        () => 'listened' as const,
        (error: unknown) => error,
      );

      // When: shutdown completes while the retry delay still owns the pending startup.
      const closeInFlight = adapter.close();
      await reentryAttempted;
      await expect(closeInFlight).resolves.toBeUndefined();
      await new Promise<void>((resolve, reject) => {
        blocker.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });

      // Then: releasing the port cannot resurrect the closed adapter.
      const result = await listenResult;
      expect(result).toBeInstanceOf(Error);
      await expect(overlappingListenResult).resolves.toBeInstanceOf(Error);
      await expect(reenteredListenResult).resolves.toBeInstanceOf(Error);
      expect(server.listening).toBe(false);

      // Then: an explicit listen after close settlement can bind again.
      await expect(adapter.listen({ async dispatch() {} })).resolves.toBeUndefined();
      expect(server.listening).toBe(true);
    } finally {
      try {
        await adapter.close();
      } finally {
        if (blocker.listening) {
          await new Promise<void>((resolve, reject) => {
            blocker.close((error) => {
              if (error) {
                reject(error);
                return;
              }

              resolve();
            });
          });
        }
      }
    }
  });
});
