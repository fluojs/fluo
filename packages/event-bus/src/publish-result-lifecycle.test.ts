import { Inject } from '@fluojs/core';
import { Container } from '@fluojs/di';
import { FluoFactory, type CompiledModule, defineModule } from '@fluojs/runtime';
import { describe, expect, it, vi } from 'vitest';

import { EventBusModule, EventBusService, OnEvent } from './index.js';
import { EventBusLifecycleService } from './service.js';

class LifecycleEvent {}

function createDeferred() {
  let resolve = () => {};
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe('result-aware event lifecycle', () => {
  it.each([true, false])(
    'preserves payload preparation rejection and releases drain tracking with waitForHandlers=%s',
    async (waitForHandlers) => {
      // Given
      const failure = new Error('payload preparation failed');
      const event = new LifecycleEvent();
      Object.defineProperty(event, 'payload', {
        enumerable: true,
        get() {
          throw failure;
        },
      });
      const close = vi.fn(async () => {});
      class AppModule {}
      defineModule(AppModule, {
        imports: [
          EventBusModule.forRoot({
            transport: { async publish() {}, async subscribe() {}, close },
          }),
        ],
      });
      const app = await FluoFactory.create(AppModule);
      try {
        const bus = await app.container.resolve(EventBusService);

        // When / Then
        await expect(bus.publish(event, { waitForHandlers })).rejects.toBe(failure);
        await app.close();
        expect(close).toHaveBeenCalledOnce();
        expect(bus.createPlatformStatusSnapshot().details.shutdownDrainTimeouts).toBe(0);
      } finally {
        await app.close();
      }
    },
  );

  it('preserves inbound payload rejection and releases drain tracking before transport cleanup', async () => {
    // Given
    const failure = new Error('inbound preparation failed');
    const payload = Object.defineProperty({}, 'payload', {
      enumerable: true,
      get() {
        throw failure;
      },
    });
    let incoming: ((payload: unknown) => Promise<void>) | undefined;
    const close = vi.fn(async () => {});
    class Handler {
      @OnEvent(LifecycleEvent)
      handle() {}
    }
    class AppModule {}
    defineModule(AppModule, {
      imports: [
        EventBusModule.forRoot({
          transport: {
            async publish() {},
            async subscribe(_channel, handler) {
              incoming = handler;
            },
            close,
          },
        }),
      ],
      providers: [Handler],
    });
    const app = await FluoFactory.create(AppModule);
    try {
      if (!incoming) throw new Error('Expected an inbound subscription');
      const bus = await app.container.resolve(EventBusService);

      // When / Then
      await expect(incoming(payload)).rejects.toBe(failure);
      await app.close();
      expect(close).toHaveBeenCalledOnce();
      expect(bus.createPlatformStatusSnapshot().details.shutdownDrainTimeouts).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('refuses publication after failed bootstrap while retaining the bootstrap rejection', async () => {
    // Given
    @Inject(Symbol('missing'))
    class BrokenHandler {
      @OnEvent(LifecycleEvent)
      handle() {}
    }
    const container = new Container();
    container.register(BrokenHandler);
    class AppModule {}
    const compiled = {
      accessibleTokens: new Set(),
      definition: { providers: [BrokenHandler] },
      exportedTokens: new Set(),
      importedExportedTokens: new Set(),
      providerTokens: new Set(),
      type: AppModule,
    } satisfies CompiledModule;
    const logger = { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() };
    const bus = new EventBusLifecycleService(container, [compiled], logger, {});
    try {
      // When / Then
      await expect(bus.onApplicationBootstrap()).rejects.toThrow();
      expect(await bus.publish(new LifecycleEvent())).toEqual({ status: 'rejected', reason: 'failed' });
      expect(bus.createPlatformStatusSnapshot().details.lifecycleState).toBe('failed');
    } finally {
      await bus.onApplicationShutdown();
      await container.dispose();
    }
  });

  it('drains admitted background work even when shutdown starts before discovery continuation', async () => {
    // Given
    const started = createDeferred();
    const release = createDeferred();
    const events: string[] = [];
    class Handler {
      @OnEvent(LifecycleEvent)
      async handle() {
        started.resolve();
        await release.promise;
        events.push('handler:done');
      }
    }
    class AppModule {}
    defineModule(AppModule, {
      imports: [
        EventBusModule.forRoot({
          transport: {
            async publish() {},
            async subscribe() {},
            async close() {
              events.push('transport:close');
            },
          },
        }),
      ],
      providers: [Handler],
    });
    const app = await FluoFactory.create(AppModule);
    try {
      const bus = await app.container.resolve(EventBusService);
      const lifecycle = await app.container.resolve(EventBusLifecycleService);

      // When
      const publication = bus.publish(new LifecycleEvent(), { waitForHandlers: false });
      const shutdown = lifecycle.onApplicationShutdown();
      await started.promise;
      const receipt = await publication;

      // Then
      expect(events).toEqual([]);
      expect(await bus.publish(new LifecycleEvent())).toEqual({ status: 'rejected', reason: 'stopping' });
      release.resolve();
      if (receipt.status !== 'background') throw new Error('Expected completion receipt');
      expect(await receipt.completion).toMatchObject({
        status: 'settled',
        outcomes: [{ status: 'succeeded' }, { status: 'succeeded' }],
      });
      await shutdown;
      expect(events).toEqual(['handler:done', 'transport:close']);
    } finally {
      release.resolve();
      await app.close();
    }
  });

  it('observes background handler and synchronous transport failure without rejecting or skipping siblings', async () => {
    // Given
    const release = createDeferred();
    const started = createDeferred();
    const logger = { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() };
    class Handler {
      @OnEvent(LifecycleEvent)
      async handle() {
        started.resolve();
        await release.promise;
        throw new Error('secret');
      }
    }
    class AppModule {}
    defineModule(AppModule, {
      imports: [
        EventBusModule.forRoot({
          publish: { waitForHandlers: false },
          transport: {
            publish() {
              throw new Error('secret');
            },
            async subscribe() {},
            async close() {},
          },
        }),
      ],
      providers: [Handler],
    });
    const app = await FluoFactory.create(AppModule, { logger });
    try {
      const bus = await app.container.resolve(EventBusService);

      // When
      const pending = bus.publish(new LifecycleEvent());
      await started.promise;
      const receipt = await pending;
      release.resolve();

      // Then
      if (receipt.status !== 'background') throw new Error('Expected completion receipt');
      expect(await receipt.completion).toMatchObject({
        status: 'settled',
        outcomes: [
          { status: 'failed', reason: 'handler' },
          { status: 'failed', reason: 'transport' },
        ],
      });
      expect(logger.error).toHaveBeenCalledTimes(2);
      expect(logger.error.mock.calls.every((call) => call[1] === undefined)).toBe(true);
      expect(bus.createPlatformStatusSnapshot().details.transportPublishFailures).toBe(1);
    } finally {
      release.resolve();
      await app.close();
    }
  });
});
