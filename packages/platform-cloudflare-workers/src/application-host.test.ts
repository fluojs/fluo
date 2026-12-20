import { Controller, type FrameworkRequest, Get } from '@fluojs/http';
import { defineModule } from '@fluojs/runtime';
import { describe, expect, expectTypeOf, it } from 'vitest';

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
      const response = await host.fetch(
        new Request('https://worker.test/health'),
        {},
        createExecutionContext(),
      );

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
});
