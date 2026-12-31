import { startNodeTestApplication } from './test-support/application.js';
import { createServer } from 'node:net';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { Controller, type Dispatcher, Get, Post, type RequestContext } from '@fluojs/http';
import { defineModule, FluoFactory } from '@fluojs/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createNodeShutdownSignalRegistration, NodeHttpApplicationAdapter } from './index.js';

function createDeferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolvePromise: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });

  return {
    promise,
    resolve() {
      resolvePromise?.();
    },
  };
}

describe('@fluojs/platform-nodejs lifecycle boundaries', () => {
  describe('adapter timers', () => {
    const maxDelay = 2_147_483_647;

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'hrtime'] });
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    function startRetry(retryDelayMs: number) {
      const adapter = NodeHttpApplicationAdapter.create({ port: 0, retryDelayMs, retryLimit: 1 });
      const server = adapter.getServer();
      const listen = vi.spyOn(server, 'listen').mockReturnValue(server);
      vi.spyOn(server, 'close').mockImplementation((callback) => {
        callback?.();
        return server;
      });
      const startup = adapter.listen({ async dispatch() {} });
      listen.mockClear();
      server.emit('error', Object.assign(new Error('occupied'), { code: 'EADDRINUSE' }));
      return { adapter, listen, server, startup };
    }

    async function startDrain(shutdownTimeoutMs: number) {
      const adapter = NodeHttpApplicationAdapter.create({ port: 0, shutdownTimeoutMs });
      const server = adapter.getServer();
      vi.spyOn(server, 'listening', 'get').mockReturnValue(true);
      const close = vi.spyOn(server, 'close').mockReturnValue(server);
      const forceClose = vi.spyOn(server, 'closeAllConnections');
      const closing = adapter.close();
      await nextTurn();
      const finish = close.mock.calls[0]?.[0];
      if (!finish) throw new Error('Expected the adapter to start draining the server.');
      return { closing, finish, forceClose };
    }

    describe.each([0, maxDelay, maxDelay + 1, 2 * maxDelay + 7])('delay %s ms', (delay) => {
      it('retries listen once at expiry, not synchronously or at a segment boundary', async () => {
        const { listen, server, startup } = startRetry(delay);
        if (delay > 0) vi.advanceTimersByTime(delay - 1);
        expect(listen).not.toHaveBeenCalled();
        vi.advanceTimersByTime(delay === 0 ? 0 : 1);
        expect(listen).toHaveBeenCalledOnce();
        server.emit('listening');
        await startup;
        expect(vi.getTimerCount()).toBe(0);
      });

      it('force-closes once only when the full drain window expires', async () => {
        const { closing, finish, forceClose } = await startDrain(delay);
        if (delay > 0) vi.advanceTimersByTime(delay - 1);
        expect(forceClose).not.toHaveBeenCalled();
        vi.advanceTimersByTime(delay === 0 ? 0 : 1);
        expect(forceClose).toHaveBeenCalledOnce();
        finish();
        await closing;
        expect(vi.getTimerCount()).toBe(0);
      });
    });

    it.each([
      [1_000, 4_000],
      [1_000.5, 4_000],
      [5_000, 0],
      [5_001, 0],
    ])('keeps retry and drain deadlines when the first segment runs %s ms late', async (lateMs, remainingMs) => {
      const delay = maxDelay + 5_000;
      const { listen, server, startup } = startRetry(delay);
      const { closing, finish, forceClose } = await startDrain(delay);

      // Time passes while the event loop is blocked, before either timer gets to run.
      const now = process.hrtime.bigint;
      vi.spyOn(process.hrtime, 'bigint').mockImplementation(() => now() + BigInt(lateMs * 1_000_000));
      vi.advanceTimersByTime(maxDelay);
      if (remainingMs > 0) {
        vi.advanceTimersByTime(remainingMs - 1);
        expect(listen).not.toHaveBeenCalled();
        expect(forceClose).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
      }

      expect({ retries: listen.mock.calls.length, forced: forceClose.mock.calls.length }).toEqual({
        retries: 1,
        forced: 1,
      });
      vi.advanceTimersByTime(5_000);
      expect(listen).toHaveBeenCalledOnce();
      expect(forceClose).toHaveBeenCalledOnce();
      server.emit('listening');
      finish();
      await Promise.all([startup, closing]);
      expect(vi.getTimerCount()).toBe(0);
    });

    describe.each([
      [maxDelay + 1, 1],
      [maxDelay + 1, maxDelay],
      [Number.MAX_VALUE, maxDelay],
    ])('delay %s ms, early settlement at %s ms', (delay, elapsed) => {
      it('cancels the pending retry when the adapter closes', async () => {
        const { adapter, listen, startup } = startRetry(delay);
        vi.advanceTimersByTime(elapsed);
        expect(listen).not.toHaveBeenCalled();
        const cancelled = expect(startup).rejects.toThrow('cancelled during shutdown');
        await adapter.close();
        await cancelled;
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(maxDelay);
        expect(listen).not.toHaveBeenCalled();
      });

      it.each(['success', 'failure'])('clears the force-close timer on drain %s', async (result) => {
        const { closing, finish, forceClose } = await startDrain(delay);
        vi.advanceTimersByTime(elapsed);
        const error = new Error('close failed');
        if (result === 'failure') {
          finish(error);
          await expect(closing).rejects.toBe(error);
        } else {
          finish();
          await closing;
        }
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(maxDelay);
        expect(forceClose).not.toHaveBeenCalled();
      });
    });
  });

  it('observes an address-in-use failure before a listen retry succeeds', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => {
      blocker.listen(0, '127.0.0.1', resolve);
    });
    const address = blocker.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind a retry test port.');
    }

    const dispatcher: Dispatcher = {
      async dispatch() {},
    };
    const adapter = NodeHttpApplicationAdapter.create({
      host: '127.0.0.1',
      port: address.port,
      retryDelayMs: 50,
      retryLimit: 5,
    });
    const retryObserved = new Promise<void>((resolve, reject) => {
      adapter.getServer().once('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EADDRINUSE') {
          reject(error);
          return;
        }

        resolve();
      });
    });

    try {
      const listenPromise = adapter.listen(dispatcher);
      await retryObserved;
      await new Promise<void>((resolve, reject) => {
        blocker.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });

      await expect(listenPromise).resolves.toBeUndefined();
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

  it('ignores process.env.PORT at the platform package boundary', async () => {
    const previousPort = process.env.PORT;
    process.env.PORT = '4321';

    try {
      const adapter = NodeHttpApplicationAdapter.create();

      expect(adapter.getListenTarget().url).toBe('http://localhost:3000');
      await adapter.close();
    } finally {
      if (previousPort === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = previousPort;
      }
    }
  });

  it('allows an empty body and rejects the first byte when maxBodySize is zero', async () => {
    @Controller('/zero-body')
    class ZeroBodyController {
      @Post('/')
      readBody(_input: undefined, context: RequestContext) {
        return { body: context.request.body ?? null };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [ZeroBodyController] });

    const adapter = NodeHttpApplicationAdapter.create({ maxBodySize: 0, port: 0 });
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const baseUrl = adapter.getListenTarget().url;
      const emptyResponse = await fetch(`${baseUrl}/zero-body`, { method: 'POST' });
      const oneByteResponse = await fetch(`${baseUrl}/zero-body`, {
        body: 'x',
        headers: { 'content-type': 'text/plain' },
        method: 'POST',
      });

      expect(emptyResponse.status).toBe(201);
      await expect(emptyResponse.json()).resolves.toEqual({ body: null });
      expect(oneByteResponse.status).toBe(413);
      await expect(oneByteResponse.json()).resolves.toMatchObject({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          status: 413,
        },
      });
    } finally {
      await app.close();
    }
  });

  it('force-closes an active request when the bounded drain window expires', async () => {
    const requestStarted = createDeferred();
    const releaseRequest = createDeferred();

    @Controller('/drain')
    class DrainController {
      @Get('/')
      async drain() {
        requestStarted.resolve();
        await releaseRequest.promise;
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [DrainController] });

    const adapter = NodeHttpApplicationAdapter.create({ port: 0, shutdownTimeoutMs: 25 });
    const server = adapter.getServer();
    const closeAllConnections = vi.spyOn(server, 'closeAllConnections');
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const responseOutcome = fetch(`${adapter.getListenTarget().url}/drain`).then(
        (response) => ({ kind: 'response' as const, response }),
        (error: unknown) => ({ error, kind: 'error' as const }),
      );
      await requestStarted.promise;

      await expect(app.close()).resolves.toBeUndefined();

      expect(closeAllConnections).toHaveBeenCalledTimes(1);
      const outcome = await responseOutcome;
      expect(outcome.kind).toBe('error');
      if (outcome.kind !== 'error') {
        throw new Error(`Expected the active request to be aborted, received HTTP ${String(outcome.response.status)}.`);
      }
      expect(outcome.error).toBeInstanceOf(Error);
    } finally {
      releaseRequest.resolve();
      closeAllConnections.mockRestore();
      await app.close();
    }
  });

  it.each(['rejection', 'timeout'] as const)('contains throwing SIGTERM diagnostics on close %s', async (outcome) => {
    class AppModule {}
    defineModule(AppModule, {});

    const failure = new Error('close failed');
    const gate = createDeferred();
    const close = vi.fn(async () => {});
    if (outcome === 'rejection') {
      close.mockRejectedValueOnce(failure);
    } else {
      close.mockReturnValueOnce(gate.promise);
    }
    const error = vi.fn(() => {
      throw new Error('diagnostics failed');
    });
    const app = await FluoFactory.create(AppModule, {
      adapter: { close, async listen() {} },
      forceExitTimeoutMs: 25,
      logger: { debug() {}, error, log() {}, warn() {} },
      shutdownRegistration: createNodeShutdownSignalRegistration(['SIGTERM']),
    });
    const originalExitCode = process.exitCode;
    const listenersBefore = process.listeners('SIGTERM');
    const unhandled = vi.fn();

    try {
      await app.listen();
      const listener = process.listeners('SIGTERM').find((candidate) => !listenersBefore.includes(candidate));
      if (!listener) throw new Error('Expected a SIGTERM listener.');

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      process.on('unhandledRejection', unhandled);
      process.exitCode = 0;
      listener('SIGTERM');
      await nextTurn();
      expect(close).toHaveBeenCalledWith('SIGTERM');
      if (outcome === 'timeout') {
        expect(process.exitCode).toBe(0);
        expect(() => vi.advanceTimersByTime(25)).not.toThrow();
        expect(process.exitCode).toBe(1);
        gate.resolve();
        await nextTurn();
        expect(app.state).toBe('closed');
        expect(error).toHaveBeenCalledWith(
          'Shutdown timeout exceeded after 25ms; leaving process termination to the host.',
          undefined,
          'FluoFactory',
        );
      } else {
        expect(error).toHaveBeenCalledWith('Failed to shut down the application cleanly.', failure, 'FluoFactory');
      }
      expect(process.exitCode).toBe(1);
      expect(unhandled).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      expect(process.listeners('SIGTERM')).toEqual(listenersBefore);
    } finally {
      gate.resolve();
      try {
        await app.close();
        await nextTurn();
      } finally {
        process.off('unhandledRejection', unhandled);
        vi.useRealTimers();
        process.exitCode = originalExitCode;
      }
    }
  });

  it('closes normally when the registered shutdown signal handler runs', async () => {
    class AppModule {}
    defineModule(AppModule, {});

    const originalExitCode = process.exitCode;
    const signal = 'SIGTERM' as const;
    const listenersBefore = new Set(process.listeners(signal));
    const app = await startNodeTestApplication(AppModule, {
      port: 0,
      shutdownSignals: [signal],
    });
    const registeredListener = process.listeners(signal).find((listener) => !listenersBefore.has(listener));
    const closeCompleted = createDeferred();
    const originalClose = app.close.bind(app);
    const close = vi.spyOn(app, 'close').mockImplementation(async (receivedSignal?: string) => {
      await originalClose(receivedSignal);
      closeCompleted.resolve();
    });

    try {
      if (!registeredListener) {
        throw new Error('Expected runNodejsApplication() to register a SIGTERM listener.');
      }

      registeredListener(signal);
      await closeCompleted.promise;
      await new Promise<void>((resolve) => setImmediate(resolve));

      expect(close).toHaveBeenCalledWith(signal);
      expect(app.state).toBe('closed');
      expect(process.exitCode).toBe(0);
      expect(process.listeners(signal)).not.toContain(registeredListener);
    } finally {
      close.mockRestore();
      process.exitCode = originalExitCode;
      await app.close();
    }
  });
});
