import { Controller, type FrameworkRequest, Get } from '@fluojs/http';
import { defineModule } from '@fluojs/runtime';
import { HTTP_APPLICATION_ADAPTER, RUNTIME_CLEANUP_REGISTRATION } from '@fluojs/runtime/internal';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
  CloudflareWorkerApplicationHost,
  type CloudflareWorkerExecutionContext,
  CloudflareWorkerHttpApplicationAdapter,
} from './adapter.js';

function createExecutionContext(): CloudflareWorkerExecutionContext {
  return {
    waitUntil() {},
  };
}

function createDeferred() {
  let resolve = () => {};
  const promise = new Promise<void>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

async function expectShutdown(response: Response) {
  expect(response.status).toBe(503);
  await expect(response.json()).resolves.toMatchObject({
    error: { code: 'SERVICE_UNAVAILABLE', status: 503 },
  });
}

describe('CloudflareWorkerApplicationHost', () => {
  it('retains the existing public adapter constructor for compatibility', async () => {
    const adapter = new CloudflareWorkerHttpApplicationAdapter();
    expect(adapter).toBeInstanceOf(CloudflareWorkerHttpApplicationAdapter);
    await adapter.close();
  });

  it('keeps a module with a fromEnv static member on the fixed-module path', async () => {
    class AppModule {
      static fromEnv() {
        throw new Error('A module static member is not host configuration.');
      }
    }
    defineModule(AppModule, {});
    const host = CloudflareWorkerApplicationHost.create(AppModule);
    try {
      await expect(host.ready()).resolves.toHaveProperty('adapter');
    } finally {
      await host.close();
    }
  });

  it('creates no-socket Worker generations through the canonical static factories', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const host = CloudflareWorkerApplicationHost.create(AppModule, {
      cors: false,
    });

    try {
      const generation = await host.ready();
      const response = await host.fetch(new Request('https://worker.test/health'), {}, createExecutionContext());

      expect(generation.adapter).toBeInstanceOf(CloudflareWorkerHttpApplicationAdapter);
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
    } finally {
      await host.close();
    }
  });

  it('requires an environment for env-configured host readiness', () => {
    type WorkerEnv = {
      readonly prefix: string;
    };

    class AppModule {}
    defineModule(AppModule, {});

    const host = CloudflareWorkerApplicationHost.create<WorkerEnv>({
      fromEnv: (env) => ({
        options: {
          globalPrefix: env.prefix,
        },
        rootModule: AppModule,
      }),
    });

    expectTypeOf(host.ready).parameter(0).toEqualTypeOf<WorkerEnv>();
  });

  it('shares a pending bootstrap failure with ready, fetch and close callers, then restarts on fetch', async () => {
    const bootstrapEntered = createDeferred();
    const releaseBootstrap = createDeferred();
    const factoryFailure = new Error('environment configuration failed');
    const bootstrapFailure = new Error('bootstrap hook failed');
    const configuredEnvironments: { prefix: string }[] = [];
    const dispatchedContexts: FrameworkRequest['cloudflare'][] = [];
    const shutdownSignals: (string | undefined)[] = [];
    let bootstraps = 0;

    class StartupProbe {
      async onApplicationBootstrap() {
        if (++bootstraps === 1) {
          bootstrapEntered.resolve();
          await releaseBootstrap.promise;
          throw bootstrapFailure;
        }
      }

      onApplicationShutdown(signal?: string) {
        shutdownSignals.push(signal);
      }
    }

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [HealthController], providers: [StartupProbe] });

    const host = CloudflareWorkerApplicationHost.create<{ prefix: string }>({
      fromEnv(env) {
        configuredEnvironments.push(env);
        if (configuredEnvironments.length === 1) {
          throw factoryFailure;
        }

        return {
          rootModule: AppModule,
          options: {
            globalPrefix: env.prefix,
            shutdownRegistration({ dispatcher }) {
              const dispatch = dispatcher.dispatch.bind(dispatcher);
              dispatcher.dispatch = (request, response) => {
                dispatchedContexts.push(request.cloudflare);
                return dispatch(request, response);
              };
            },
          },
        };
      },
    });
    const invalidEnv = { prefix: '/unconfigured' };
    const configuredEnv = { prefix: '/configured' };
    const laterEnv = { prefix: '/request-only' };
    const executionContext = createExecutionContext();
    const fetch = () => host.fetch(new Request('https://worker.test/configured/health'), laterEnv, executionContext);

    await expect(host.ready(invalidEnv)).rejects.toBe(factoryFailure);

    const starter = expect(host.ready(configuredEnv)).rejects.toBe(bootstrapFailure);
    try {
      await bootstrapEntered.promise;
      const waiters = [
        expect(host.ready(laterEnv)).rejects.toBe(bootstrapFailure),
        expect(fetch()).rejects.toBe(bootstrapFailure),
        expect(host.close()).rejects.toBe(bootstrapFailure),
        expect(host.close()).rejects.toBe(bootstrapFailure),
      ];

      releaseBootstrap.resolve();
      await Promise.all([starter, ...waiters]);
      expect(bootstraps).toBe(1);

      const [idleClose] = await Promise.allSettled([host.close()]);
      const response = await fetch();

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
      expect(idleClose).toEqual({ status: 'fulfilled', value: undefined });
      expect(shutdownSignals).toEqual(['bootstrap-failed']);
      expect(bootstraps).toBe(2);
      expect(configuredEnvironments).toEqual([invalidEnv, configuredEnv]);
      expect(dispatchedContexts).toHaveLength(1);
      expect(dispatchedContexts[0]?.env).toBe(laterEnv);
      expect(dispatchedContexts[0]?.executionContext).toBe(executionContext);
    } finally {
      releaseBootstrap.resolve();
      await Promise.allSettled([starter]);
      await host.close().catch((error: unknown) => {
        if (error !== bootstrapFailure) {
          throw error;
        }
      });
    }
  });

  it('blocks fetch and readiness after close fails until explicit retries finish the same application', async () => {
    const shutdownEntered = createDeferred();
    const releaseShutdown = createDeferred();
    const firstFailure = new Error('first shutdown failed');
    const retryFailure = new Error('shutdown retry failed');
    const shutdownSignals: (string | undefined)[] = [];
    let failShutdown = true;
    let bootstraps = 0;
    let disposals = 0;

    class ShutdownProbe {
      onApplicationBootstrap() {
        bootstraps += 1;
      }

      async onApplicationShutdown(signal?: string) {
        shutdownSignals.push(signal);
        if (failShutdown && shutdownSignals.length === 1) {
          shutdownEntered.resolve();
          await releaseShutdown.promise;
          throw firstFailure;
        }
        if (failShutdown && shutdownSignals.length === 2) {
          throw retryFailure;
        }
      }

      onDestroy() {
        disposals += 1;
      }
    }

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [HealthController], providers: [ShutdownProbe] });

    const host = CloudflareWorkerApplicationHost.create(AppModule);
    const fetch = () => host.fetch(new Request('https://worker.test/health'), {}, createExecutionContext());
    const generation = await host.ready();
    let restarted: typeof generation | undefined;

    const expectBlocked = async (error: Error) => {
      const response = await fetch();
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({
        error: { code: 'SERVICE_UNAVAILABLE', message: 'Server is shutting down.', status: 503 },
      });
      await expect(host.ready()).rejects.toBe(error);
      expect(bootstraps).toBe(1);
    };

    const initial = expect(host.close('initial')).rejects.toBe(firstFailure);
    try {
      await shutdownEntered.promise;
      const overlapping = expect(host.close('ignored-initial')).rejects.toBe(firstFailure);
      releaseShutdown.resolve();
      await Promise.all([initial, overlapping]);

      await expectBlocked(firstFailure);
      expect(shutdownSignals).toEqual(['initial']);
      expect(disposals).toBe(1);

      await Promise.all([
        expect(host.close('retry')).rejects.toBe(retryFailure),
        expect(host.close('ignored-retry')).rejects.toBe(retryFailure),
      ]);
      await expectBlocked(retryFailure);
      expect(shutdownSignals).toEqual(['initial', 'retry']);
      expect(disposals).toBe(1);

      await host.close('finish');
      expect(shutdownSignals).toEqual(['initial', 'retry', 'finish']);
      expect(disposals).toBe(1);
      expect(generation.app.state).toBe('closed');

      const response = await fetch();
      restarted = await host.ready();
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
      expect(restarted.app).not.toBe(generation.app);
      expect(bootstraps).toBe(2);
    } finally {
      failShutdown = false;
      releaseShutdown.resolve();
      await Promise.allSettled([initial]);
      await generation.app.close();
      await restarted?.app.close();
    }
  });

  it('closes both ingress paths at generation.close and isolates stale handles from replacement', async () => {
    const requestEntered = createDeferred();
    const requestRelease = createDeferred();
    const firstHookEntered = createDeferred();
    const firstHookRelease = createDeferred();
    const nextBootstrapEntered = createDeferred();
    const nextBootstrapRelease = createDeferred();
    const nextHookEntered = createDeferred();
    const nextHookRelease = createDeferred();
    const signals: Array<string | undefined> = [];
    let bootstraps = 0;
    const upgrade = vi.fn(() => new Response(null, { status: 400 }));
    const dispatched = vi.fn();
    const rejectedContext = { waitUntil: vi.fn() };
    const request = new Request('https://worker.test/configured/traffic');
    const upgradeRequest = new Request(request, { headers: { upgrade: 'websocket' } });

    @Controller('/traffic')
    class TrafficController {
      @Get('/')
      async getTraffic() {
        dispatched();
        if (dispatched.mock.calls.length === 1) {
          requestEntered.resolve();
          await requestRelease.promise;
        }
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [TrafficController],
      providers: [
        {
          provide: 'worker lifecycle probe',
          inject: [HTTP_APPLICATION_ADAPTER],
          useFactory: (adapter: unknown) => {
            if (!(adapter instanceof CloudflareWorkerHttpApplicationAdapter)) {
              throw new Error('Expected the host-owned Workers adapter.');
            }
            return {
              async onApplicationBootstrap() {
                adapter.getRealtimeCapability().bindingInstallation?.install({ fetch: upgrade });
                bootstraps += 1;
                if (bootstraps === 2) {
                  nextBootstrapEntered.resolve();
                  await nextBootstrapRelease.promise;
                }
              },
              async onApplicationShutdown(signal?: string) {
                signals.push(signal);
                if (signals.length === 1) {
                  firstHookEntered.resolve();
                  await firstHookRelease.promise;
                } else {
                  nextHookEntered.resolve();
                  await nextHookRelease.promise;
                }
              },
            };
          },
        },
      ],
    });

    const config = vi.fn((env: { prefix: string }) => ({
      rootModule: AppModule,
      options: { globalPrefix: env.prefix },
    }));
    const host = CloudflareWorkerApplicationHost.create({ fromEnv: config });
    const firstEnv = { prefix: '/configured' };
    const laterEnv = { prefix: '/ignored' };
    const pending: Promise<unknown>[] = [];
    try {
      const first = await host.ready(firstEnv);
      const { fetch: oldFetch, close: oldClose } = first;
      const expectStaleClose = async (signal: string) => {
        const closed = vi.fn();
        pending.push(oldClose(signal).then(closed));
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(closed, signal).toHaveBeenCalledTimes(1);
      };
      const active = host.fetch(request, firstEnv, createExecutionContext());
      pending.push(active);
      await requestEntered.promise;

      const closing = oldClose('first');
      const joinedClose = host.close('ignored');
      pending.push(closing, joinedClose);
      // Start both requests before yielding to the runtime shutdown hook.
      const earlyHostFetch = host.fetch(upgradeRequest, laterEnv, rejectedContext);
      const earlyGenerationFetch = oldFetch(upgradeRequest, laterEnv, rejectedContext);
      await firstHookEntered.promise;

      const returned = vi.fn();
      const nextReady = host.ready(laterEnv).then(returned);
      pending.push(nextReady);
      await expectShutdown(await earlyHostFetch);
      await expectShutdown(await earlyGenerationFetch);
      for (const blocked of [request, upgradeRequest]) {
        await expectShutdown(await host.fetch(blocked, laterEnv, rejectedContext));
        await expectShutdown(await oldFetch(blocked, laterEnv, rejectedContext));
      }
      expect(returned).not.toHaveBeenCalled();
      expect(dispatched).toHaveBeenCalledTimes(1);
      expect(upgrade).not.toHaveBeenCalled();
      expect(rejectedContext.waitUntil).not.toHaveBeenCalled();
      expect(signals).toEqual(['first']);

      firstHookRelease.resolve();
      requestRelease.resolve();
      await expect((await active).json()).resolves.toEqual({ ok: true });
      await Promise.all([closing, joinedClose]);
      await nextBootstrapEntered.promise;
      await expectStaleClose('stale while bootstrapping');
      nextBootstrapRelease.resolve();

      const next = await host.ready(laterEnv);
      await nextReady;
      expect(returned).toHaveBeenCalledWith(next);
      expect(next.app).not.toBe(first.app);
      expect(next.adapter).not.toBe(first.adapter);
      expect(next.fetch).not.toBe(oldFetch);
      await expectStaleClose('stale while active');
      expect(await host.ready(laterEnv)).toBe(next);
      await expectShutdown(await oldFetch(request, laterEnv, rejectedContext));
      await expect((await next.fetch(request, laterEnv, createExecutionContext())).json()).resolves.toEqual({
        ok: true,
      });
      expect(config.mock.calls).toEqual([[firstEnv]]);

      const nextClose = host.close('next');
      pending.push(nextClose);
      const staleClosed = vi.fn();
      pending.push(oldClose('stale while closing').then(staleClosed));
      await nextHookEntered.promise;
      expect(staleClosed).toHaveBeenCalledTimes(1);
      expect(signals).toEqual(['first', 'next']);
      nextHookRelease.resolve();
      await nextClose;
    } finally {
      firstHookRelease.resolve();
      requestRelease.resolve();
      nextBootstrapRelease.resolve();
      nextHookRelease.resolve();
      await Promise.allSettled(pending);
      await host.close();
    }
  });

  it('does not dispatch or return a successful bootstrap that close overtook', async () => {
    const bootstrapEntered = createDeferred();
    const bootstrapRelease = createDeferred();
    const handled = vi.fn();
    const context = { waitUntil: vi.fn() };
    let bootstraps = 0;
    const shutdown = vi.fn();

    class LifecycleProbe {
      async onApplicationBootstrap() {
        bootstraps += 1;
        if (bootstraps === 1) {
          bootstrapEntered.resolve();
          await bootstrapRelease.promise;
        }
      }
      onApplicationShutdown(signal?: string) {
        shutdown(signal);
      }
    }

    @Controller('/traffic')
    class TrafficController {
      @Get('/')
      getTraffic() {
        handled();
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [TrafficController], providers: [LifecycleProbe] });
    const host = CloudflareWorkerApplicationHost.create(AppModule);
    const ready = host.ready();
    const fetch = host.fetch(new Request('https://worker.test/traffic'), {}, context);
    const pending: Promise<unknown>[] = [ready, fetch];
    try {
      await bootstrapEntered.promise;
      const close = host.close('during bootstrap');
      pending.push(close);
      bootstrapRelease.resolve();

      await expectShutdown(await fetch);
      await close;
      const replacement = await ready;
      expect(replacement.app.state).toBe('ready');
      expect(await host.ready()).toBe(replacement);
      expect(bootstraps).toBe(2);
      expect(shutdown.mock.calls).toEqual([['during bootstrap']]);
      expect(handled).not.toHaveBeenCalled();
      expect(context.waitUntil).not.toHaveBeenCalled();
    } finally {
      bootstrapRelease.resolve();
      await Promise.allSettled(pending);
      await host.close();
    }
  });

  it('keeps a failed normal close visible to readiness without issuing a replacement', async () => {
    const entered = createDeferred();
    const release = createDeferred();
    const failure = new Error('shutdown hook failed');
    const bootstrapped = vi.fn();

    class LifecycleProbe {
      onApplicationBootstrap() {
        bootstrapped();
      }
      async onApplicationShutdown() {
        entered.resolve();
        await release.promise;
        throw failure;
      }
    }

    class AppModule {}
    defineModule(AppModule, { providers: [LifecycleProbe] });
    const host = CloudflareWorkerApplicationHost.create(AppModule);
    const generation = await host.ready();
    const closing = host.close().catch((error: unknown) => error);
    try {
      await entered.promise;
      const readiness = host.ready();
      const rejected = expect(readiness).rejects.toBe(failure);
      release.resolve();
      expect(await closing).toBe(failure);
      await rejected;
      await expect(host.ready()).rejects.toBe(failure);
      await expect(generation.close()).rejects.toBe(failure);
      await expectShutdown(await host.fetch(new Request('https://worker.test/'), {}, createExecutionContext()));
      expect(bootstrapped).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve();
      await closing;
    }
  });

  it('retains the draining generation when cleanup and adapter timeout fail together', async () => {
    const entered = createDeferred();
    const release = createDeferred();
    const cleanupError = new Error('cleanup failed once');
    const cleanup = vi.fn().mockRejectedValueOnce(cleanupError).mockResolvedValue(undefined);
    const shutdown = vi.fn();

    @Controller('/slow')
    class SlowController {
      @Get('/')
      async getSlow() {
        entered.resolve();
        await release.promise;
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [SlowController],
      providers: [
        {
          provide: 'cleanup probe',
          inject: [RUNTIME_CLEANUP_REGISTRATION],
          useFactory: (register: unknown) => ({
            onModuleInit() {
              if (typeof register !== 'function') {
                throw new TypeError('Expected a runtime cleanup registration function.');
              }
              register(cleanup);
            },
            onApplicationShutdown(signal?: string) {
              shutdown(signal);
            },
          }),
        },
      ],
    });
    const host = CloudflareWorkerApplicationHost.create(AppModule);
    const first = await host.ready();
    const close = vi.spyOn(first.app, 'close');
    const readySettled = vi.fn();
    const pending: Promise<unknown>[] = [];
    vi.useFakeTimers();
    try {
      const active = host.fetch(new Request('https://worker.test/slow'), {}, createExecutionContext());
      pending.push(active);
      await entered.promise;
      const closing = host.close('initial').catch((error: unknown) => error);
      const settled = vi.fn();
      pending.push(closing.then(settled));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(settled, 'aggregate close at 10000ms').toHaveBeenCalledTimes(1);
      const failure = await closing;
      expect(failure).toBeInstanceOf(AggregateError);
      if (!(failure instanceof AggregateError)) {
        throw new Error('Expected both cleanup and drain errors.');
      }
      expect(failure.errors[0]).toBe(cleanupError);
      expect(failure.errors[1]).toEqual(new Error('Cloudflare Workers adapter shutdown timeout exceeded 10000ms.'));
      const next = host.ready();
      pending.push(next.then(readySettled, readySettled));
      const repeated = vi.fn();
      pending.push(first.close('ignored').then(repeated, repeated));
      await vi.advanceTimersByTimeAsync(0);
      expect(repeated, 'aggregate repeated close before drain').toHaveBeenCalledTimes(1);
      expect(repeated.mock.calls[0]?.[0]).toBe(failure);
      expect(readySettled).not.toHaveBeenCalled();
      expect(cleanup).toHaveBeenCalledTimes(1);
      await expectShutdown(await first.fetch(new Request('https://worker.test/slow'), {}, createExecutionContext()));
      release.resolve();
      expect((await active).status).toBe(200);
      await vi.advanceTimersByTimeAsync(0);
      expect(first.app.state).toBe('closed');
      expect(close.mock.calls).toEqual([['initial'], ['initial']]);
      expect(cleanup).toHaveBeenCalledTimes(2);
      expect(shutdown.mock.calls).toEqual([['initial']]);
      expect(await next).not.toBe(first);
    } finally {
      release.resolve();
      await Promise.allSettled(pending);
      await host.close().catch(() => undefined);
      vi.useRealTimers();
    }
  });

  it.each([false, true])(
    'finishes the same runtime after the drain deadline (recovery fails: %s)',
    async (recoveryFails) => {
      const requestEntered = createDeferred();
      const requestRelease = createDeferred();
      const recoveryRelease = createDeferred();
      const lifecycle: Promise<unknown>[] = [];
      const pending: Promise<unknown>[] = [];
      const results: unknown[] = [];
      const bootstrapped = vi.fn();
      const shutdown = vi.fn();
      const recoveryFailure = new Error('runtime recovery failed');
      const request = new Request('https://worker.test/slow');

      class LifecycleProbe {
        onApplicationBootstrap() {
          bootstrapped();
        }
        onApplicationShutdown(signal?: string) {
          shutdown(signal);
        }
      }

      @Controller('/slow')
      class SlowController {
        @Get('/')
        async getSlow() {
          requestEntered.resolve();
          await requestRelease.promise;
          return { ok: true };
        }
      }

      class AppModule {}
      defineModule(AppModule, { controllers: [SlowController], providers: [LifecycleProbe] });
      const host = CloudflareWorkerApplicationHost.create(AppModule);
      const generation = await host.ready();
      const { fetch: oldFetch } = generation;
      const appClose = vi.spyOn(generation.app, 'close');
      const closeAdapter = generation.adapter.close.bind(generation.adapter);
      const adapterClose = vi.spyOn(generation.adapter, 'close');

      const observeClose = (close: Promise<void>) => {
        const observed = close.then(
          () => {
            results.push(undefined);
          },
          (error: unknown) => {
            results.push(error);
          },
        );
        pending.push(observed);
        return observed;
      };

      vi.useFakeTimers();
      try {
        const active = host.fetch(
          request,
          {},
          {
            waitUntil: (work) => {
              lifecycle.push(work);
            },
          },
        );
        pending.push(active);
        await requestEntered.promise;
        observeClose(host.close('initial signal'));
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(9_999);
        observeClose(generation.close('ignored signal'));
        expect(results).toEqual([]);
        expect(adapterClose).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(1);
        expect(results, `close at 10000ms (recovery fails: ${String(recoveryFails)})`).toHaveLength(2);
        expect(results[0]).toEqual(new Error('Cloudflare Workers adapter shutdown timeout exceeded 10000ms.'));
        expect(results[1]).toBe(results[0]);
        observeClose(generation.close('ignored after timeout'));
        observeClose(host.close('also ignored after timeout'));
        await vi.advanceTimersByTimeAsync(0);
        expect(results, `repeated close before drain (recovery fails: ${String(recoveryFails)})`).toHaveLength(4);
        expect(results[2]).toBe(results[0]);
        expect(results[3]).toBe(results[0]);
        expect(generation.app.state).toBe('ready');

        const readyOutcome = vi.fn();
        const ready = host.ready();
        pending.push(ready.then(readyOutcome, readyOutcome));
        await expectShutdown(await host.fetch(request, {}, createExecutionContext()));
        await expectShutdown(await oldFetch(request, {}, createExecutionContext()));
        expect(readyOutcome).not.toHaveBeenCalled();

        expect(adapterClose).toHaveBeenCalledTimes(1);
        // Hold the runtime's retry open after the original adapter drain finishes.
        adapterClose.mockImplementationOnce(async () => {
          await recoveryRelease.promise;
          if (recoveryFails) {
            throw recoveryFailure;
          }
          await closeAdapter();
        });
        requestRelease.resolve();
        await expect((await active).json()).resolves.toEqual({ ok: true });
        await Promise.all(lifecycle);
        await vi.advanceTimersByTimeAsync(0);
        expect(appClose.mock.calls).toEqual([['initial signal'], ['initial signal']]);
        expect(adapterClose).toHaveBeenCalledTimes(2);
        expect(shutdown.mock.calls).toEqual([['initial signal']]);
        expect(bootstrapped).toHaveBeenCalledTimes(1);
        expect(readyOutcome).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
        await expectShutdown(await host.fetch(request, {}, createExecutionContext()));
        await expectShutdown(await oldFetch(request, {}, createExecutionContext()));

        recoveryRelease.resolve();
        if (recoveryFails) {
          await expect(ready).rejects.toBe(recoveryFailure);
          await expect(host.ready()).rejects.toBe(recoveryFailure);
          await expect(host.close()).rejects.toBe(recoveryFailure);
          await expectShutdown(await host.fetch(request, {}, createExecutionContext()));
          expect(bootstrapped).toHaveBeenCalledTimes(1);
        } else {
          const next = await ready;
          expect(generation.app.state).toBe('closed');
          expect(next.app).not.toBe(generation.app);
          expect(next.adapter).not.toBe(generation.adapter);
          expect((await next.fetch(request, {}, createExecutionContext())).status).toBe(200);
          await expectShutdown(await oldFetch(request, {}, createExecutionContext()));
          expect(bootstrapped).toHaveBeenCalledTimes(2);
        }
      } finally {
        requestRelease.resolve();
        recoveryRelease.resolve();
        await Promise.allSettled(pending);
        await Promise.all(lifecycle);
        await host.close().catch(() => undefined);
        vi.useRealTimers();
      }
    },
  );
});
