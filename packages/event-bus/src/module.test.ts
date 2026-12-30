import { Inject, Scope } from '@fluojs/core';
import { defineControllerMetadata } from '@fluojs/core/internal';
import { Container } from '@fluojs/di';
import { type ApplicationLogger, FluoFactory, type CompiledModule, defineModule } from '@fluojs/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OnEvent } from './decorators.js';
import { getEventHandlerMetadataEntries } from './metadata.js';
import { EventBusModule } from './module.js';
import { EventBusLifecycleService, EventBusService } from './service.js';
import type { EventBusTransport } from './types.js';

function createLogger(events: string[]): ApplicationLogger {
  return {
    debug(message: string, context?: string) {
      events.push(`debug:${context ?? 'none'}:${message}`);
    },
    error(message: string, error?: unknown, context?: string) {
      events.push(`error:${context ?? 'none'}:${message}:${error instanceof Error ? error.message : 'none'}`);
    },
    log(message: string, context?: string) {
      events.push(`log:${context ?? 'none'}:${message}`);
    },
    warn(message: string, context?: string) {
      events.push(`warn:${context ?? 'none'}:${message}`);
    },
  };
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

async function flushAsyncWork(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

async function settleEventBusTeardown(): Promise<void> {
  await flushAsyncWork();

  if (vi.isFakeTimers()) {
    await vi.runOnlyPendingTimersAsync();
  }

  await flushAsyncWork();
}

async function closeApplication(app: { close(): Promise<void> }): Promise<void> {
  await app.close();
  await settleEventBusTeardown();
}

class UserCreatedEvent {
  constructor(public readonly userId: string) {}
}

class UserPromotedEvent extends UserCreatedEvent {
  constructor(
    userId: string,
    public readonly role: string,
  ) {
    super(userId);
  }
}

class PasswordResetEvent {
  constructor(public readonly userId: string) {}
}

describe('@fluojs/event-bus', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await settleEventBusTeardown();
    vi.useRealTimers();
  });

  it('writes event metadata from @OnEvent() using standard decorators', () => {
    class EventHandler {
      @OnEvent(UserCreatedEvent)
      handle(_event: UserCreatedEvent) {}
    }

    const entries = getEventHandlerMetadataEntries(EventHandler.prototype);

    expect(entries).toEqual([
      {
        metadata: {
          eventType: UserCreatedEvent,
        },
        propertyKey: 'handle',
      },
    ]);
  });

  it('rejects private methods annotated with @OnEvent()', () => {
    const decorator = OnEvent(UserCreatedEvent);

    expect(() => {
      decorator(() => undefined, {
        metadata: {},
        name: 'hiddenHandler',
        private: true,
      } as ClassMethodDecoratorContext);
    }).toThrow('@OnEvent() cannot be used on private methods.');
  });

  it('rejects static methods annotated with @OnEvent()', () => {
    const decorator = OnEvent(UserCreatedEvent);

    expect(() => {
      decorator(() => undefined, {
        metadata: {},
        name: 'staticHandler',
        private: false,
        static: true,
      } as ClassMethodDecoratorContext);
    }).toThrow('@OnEvent() cannot be used on static methods.');
  });

  it('dispatches a published event to a single provider handler with a rehydrated event instance', async () => {
    class EventStore {
      received: UserCreatedEvent | undefined;
    }

    @Inject(EventStore)
    class UserCreatedHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(UserCreatedEvent)
      async handle(event: UserCreatedEvent) {
        this.store.received = event;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [EventStore, UserCreatedHandler],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);
    const store = await app.container.resolve(EventStore);
    const event = new UserCreatedEvent('user-1');

    await eventBus.publish(event);

    expect(store.received).toBeInstanceOf(UserCreatedEvent);
    expect(store.received).not.toBe(event);
    expect(store.received?.userId).toBe(event.userId);

    await app.close();
  });

  it('resolves EventBusService directly as the canonical application facade and ensures same path for ignored and observed callers', async () => {
    let handledCount = 0;
    class CounterHandler {
      @OnEvent(UserCreatedEvent)
      handle() {
        handledCount += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [CounterHandler],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);

    expect(eventBus).toBeInstanceOf(EventBusService);
    expect(typeof eventBus.publish).toBe('function');
    expect(typeof eventBus.createPlatformStatusSnapshot).toBe('function');

    // Ignored caller: does not inspect returned result
    await eventBus.publish(new UserCreatedEvent('ignored-1'));
    expect(handledCount).toBe(1);

    // Observed caller: inspects returned result
    const observedResult = await eventBus.publish(new UserCreatedEvent('observed-1'));
    expect(handledCount).toBe(2);
    expect(observedResult).toMatchObject({
      status: 'settled',
      outcomes: [{ target: { kind: 'handler', targetName: 'CounterHandler' }, status: 'succeeded' }],
    });

    await app.close();
  });

  it('dispatches to multiple handlers and isolates handler failures without propagating to publisher', async () => {
    const loggerEvents: string[] = [];

    class EventStore {
      successCalls = 0;
    }

    @Inject(EventStore)
    class SuccessfulHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(UserCreatedEvent)
      handle(_event: UserCreatedEvent) {
        this.store.successCalls += 1;
      }
    }

    class FailingHandler {
      @OnEvent(UserCreatedEvent)
      handle(_event: UserCreatedEvent) {
        throw new Error('handler failed');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [EventStore, SuccessfulHandler, FailingHandler],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });
    const eventBus = await app.container.resolve(EventBusService);
    const store = await app.container.resolve(EventStore);

    const publishResult = await eventBus.publish(new UserCreatedEvent('user-2'));
    expect(publishResult.status).toBe('settled');

    expect(store.successCalls).toBe(1);
    expect(loggerEvents.some((event) => event.includes('Event handler FailingHandler.handle failed.'))).toBe(true);

    await app.close();
  });

  it('isolates payload mutations between local handlers and transport publish', async () => {
    const transport = {
      published: [] as Array<{ channel: string; payload: unknown }>,
      async publish(channel: string, payload: unknown) {
        this.published.push({ channel, payload });
      },
      async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {},
      async close() {},
    } satisfies EventBusTransport & { published: Array<{ channel: string; payload: unknown }> };

    class EventMeta {
      role = 'original';
      get label() {
        return `role:${this.role}`;
      }
    }

    class MutableEvent {
      constructor(public readonly meta: EventMeta) {}
    }

    class EventStore {
      firstSeen = '';
      secondSeen = '';
      received: MutableEvent[] = [];
    }

    @Inject(EventStore)
    class FirstHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(MutableEvent)
      handle(event: MutableEvent) {
        this.store.received.push(event);
        this.store.firstSeen = event.meta.role;
        event.meta.role = 'mutated';
      }
    }

    @Inject(EventStore)
    class SecondHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(MutableEvent)
      handle(event: MutableEvent) {
        this.store.received.push(event);
        this.store.secondSeen = event.meta.role;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot({ transport })],
      providers: [EventStore, FirstHandler, SecondHandler],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);
    const store = await app.container.resolve(EventStore);

    const original = new MutableEvent(new EventMeta());
    await eventBus.publish(original);

    expect(store.firstSeen).toBe('original');
    expect(store.secondSeen).toBe('original');
    expect(store.received).toHaveLength(2);
    expect(store.received[0]).not.toBe(store.received[1]);
    for (const received of store.received) {
      expect(received).toBeInstanceOf(MutableEvent);
      expect(received).not.toBe(original);
      expect(received.meta).toBeInstanceOf(EventMeta);
      expect(received.meta).not.toBe(original.meta);
    }
    expect(original.meta.label).toBe('role:original');
    expect(transport.published).toHaveLength(1);
    const payload = transport.published[0]?.payload as { meta: { role: string } } | undefined;
    expect(payload?.meta.role).toBe('original');

    await app.close();
  });

  it('keeps publish bounded and predictable with mixed success, failure, and hanging handlers', async () => {
    vi.useFakeTimers();
    const loggerEvents: string[] = [];
    const gate = createDeferred<void>();
    const completed = createDeferred<void>();

    class EventStore {
      successCalls = 0;
    }

    @Inject(EventStore)
    class SuccessHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(UserCreatedEvent)
      onUserCreated(_event: UserCreatedEvent) {
        this.store.successCalls += 1;
      }
    }

    class FailingHandler {
      @OnEvent(UserCreatedEvent)
      onUserCreated(_event: UserCreatedEvent) {
        throw new Error('handler failed');
      }
    }

    class HangingHandler {
      @OnEvent(UserCreatedEvent)
      async onUserCreated(_event: UserCreatedEvent) {
        await gate.promise;
        completed.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot({ publish: { timeoutMs: 20 } })],
      providers: [EventStore, SuccessHandler, FailingHandler, HangingHandler],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });
    const eventBus = await app.container.resolve(EventBusService);
    const store = await app.container.resolve(EventStore);

    const publishPromise = eventBus.publish(new UserCreatedEvent('user-2-timeout'));

    await flushAsyncWork();
    await vi.advanceTimersByTimeAsync(20);
    const timeoutResult = await publishPromise;
    expect(timeoutResult.status).toBe('settled');

    expect(store.successCalls).toBe(1);
    expect(loggerEvents.some((event) => event.includes('Event handler FailingHandler.onUserCreated failed.'))).toBe(
      true,
    );
    expect(loggerEvents.some((event) => event.includes('exceeded publish timeout of 20ms.'))).toBe(true);

    gate.resolve();
    await completed.promise;
    await closeApplication(app);
  });

  it('allows a per-call publish timeout to bound local handler work', async () => {
    vi.useFakeTimers();
    const loggerEvents: string[] = [];
    const gate = createDeferred<void>();
    const started = createDeferred<void>();

    class SlowHandler {
      @OnEvent(UserCreatedEvent)
      async onUserCreated(_event: UserCreatedEvent) {
        started.resolve();
        await gate.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [SlowHandler],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });
    const eventBus = await app.container.resolve(EventBusService);

    const publishPromise = eventBus.publish(new UserCreatedEvent('user-per-call-timeout'), { timeoutMs: 12 });

    await started.promise;
    await vi.advanceTimersByTimeAsync(12);
    const timeoutResult = await publishPromise;
    expect(timeoutResult.status).toBe('settled');

    expect(loggerEvents.some((event) => event.includes('exceeded publish timeout of 12ms.'))).toBe(true);

    gate.resolve();
    await closeApplication(app);
  });

  it('drains timed-out local handler work before closing the transport', async () => {
    vi.useFakeTimers();
    const gate = createDeferred<void>();
    const started = createDeferred<void>();
    const transport = {
      closeCalls: 0,
      async publish(_channel: string, _payload: unknown) {},
      async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {},
      async close() {
        this.closeCalls += 1;
      },
    } satisfies EventBusTransport & { closeCalls: number };

    class SlowHandler {
      @OnEvent(UserCreatedEvent)
      async onUserCreated(_event: UserCreatedEvent) {
        started.resolve();
        await gate.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot({ publish: { timeoutMs: 15 }, transport })],
      providers: [SlowHandler],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);
    const publishPromise = eventBus.publish(new UserCreatedEvent('user-local-timeout-drain'));

    await started.promise;
    await vi.advanceTimersByTimeAsync(15);
    const timeoutResult = await publishPromise;
    expect(timeoutResult.status).toBe('settled');

    let closeResolved = false;
    const closePromise = app.close().then(() => {
      closeResolved = true;
    });

    await flushAsyncWork();

    expect(closeResolved).toBe(false);
    expect(transport.closeCalls).toBe(0);

    gate.resolve();
    await closePromise;
    await settleEventBusTeardown();

    expect(closeResolved).toBe(true);
    expect(transport.closeCalls).toBe(1);
  });

  it('drains aborted local handler work before closing the transport', async () => {
    const gate = createDeferred<void>();
    const started = createDeferred<void>();
    const transport = {
      closeCalls: 0,
      async publish(_channel: string, _payload: unknown) {},
      async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {},
      async close() {
        this.closeCalls += 1;
      },
    } satisfies EventBusTransport & { closeCalls: number };

    class SlowHandler {
      @OnEvent(UserCreatedEvent)
      async onUserCreated(_event: UserCreatedEvent) {
        started.resolve();
        await gate.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot({ transport })],
      providers: [SlowHandler],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);
    const controller = new AbortController();
    const publishPromise = eventBus.publish(new UserCreatedEvent('user-local-abort-drain'), {
      signal: controller.signal,
    });

    await started.promise;
    controller.abort();
    const abortResult = await publishPromise;
    expect(abortResult.status).toBe('settled');

    let closeResolved = false;
    const closePromise = app.close().then(() => {
      closeResolved = true;
    });

    await flushAsyncWork();

    expect(closeResolved).toBe(false);
    expect(transport.closeCalls).toBe(0);

    gate.resolve();
    await closePromise;
    await settleEventBusTeardown();

    expect(closeResolved).toBe(true);
    expect(transport.closeCalls).toBe(1);
  });

  it('supports non-blocking publish option without waiting for handler completion', async () => {
    const gate = createDeferred<void>();
    const started = createDeferred<void>();
    const completed = createDeferred<void>();

    class EventStore {
      completedCalls = 0;
      startedCalls = 0;
    }

    @Inject(EventStore)
    class SlowHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(UserCreatedEvent)
      async onUserCreated(_event: UserCreatedEvent) {
        this.store.startedCalls += 1;
        started.resolve();
        await gate.promise;
        this.store.completedCalls += 1;
        completed.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [EventStore, SlowHandler],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);
    const store = await app.container.resolve(EventStore);

    const nonBlockingResult = await eventBus.publish(new UserCreatedEvent('user-non-blocking'), {
      waitForHandlers: false,
    });
    expect(nonBlockingResult.status).toBe('background');

    await started.promise;

    expect(store.startedCalls).toBe(1);
    expect(store.completedCalls).toBe(0);

    gate.resolve();
    await completed.promise;

    expect(store.completedCalls).toBe(1);

    await closeApplication(app);
  });

  it('does not apply timeout bounds when publish is non-blocking', async () => {
    vi.useFakeTimers();
    const loggerEvents: string[] = [];
    const gate = createDeferred<void>();
    const started = createDeferred<void>();
    const completed = createDeferred<void>();

    class EventStore {
      startedCalls = 0;
    }

    @Inject(EventStore)
    class SlowHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(UserCreatedEvent)
      async onUserCreated(_event: UserCreatedEvent) {
        this.store.startedCalls += 1;
        started.resolve();
        await gate.promise;
        completed.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot({ publish: { timeoutMs: 10, waitForHandlers: false } })],
      providers: [EventStore, SlowHandler],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });
    const eventBus = await app.container.resolve(EventBusService);
    const store = await app.container.resolve(EventStore);

    const nonBlockingTimeoutResult = await eventBus.publish(new UserCreatedEvent('user-non-blocking-timeout'));
    expect(nonBlockingTimeoutResult.status).toBe('background');
    await started.promise;
    await vi.advanceTimersByTimeAsync(20);

    expect(store.startedCalls).toBe(1);
    expect(loggerEvents.some((event) => event.includes('exceeded publish timeout'))).toBe(false);

    gate.resolve();
    await completed.promise;
    await closeApplication(app);
  });

  it('supports publish cancellation signal before handler dispatch', async () => {
    const loggerEvents: string[] = [];

    class EventStore {
      calls = 0;
    }

    @Inject(EventStore)
    class Handler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(UserCreatedEvent)
      onUserCreated(_event: UserCreatedEvent) {
        this.store.calls += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [EventStore, Handler],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });
    const eventBus = await app.container.resolve(EventBusService);
    const store = await app.container.resolve(EventStore);
    const controller = new AbortController();

    controller.abort();

    const cancelledResult = await eventBus.publish(new UserCreatedEvent('user-cancelled'), {
      signal: controller.signal,
    });
    expect(cancelledResult.status).toBe('settled');

    expect(store.calls).toBe(0);
    expect(
      loggerEvents.some((event) =>
        event.includes('Event publish was cancelled before dispatching handler Handler.onUserCreated.'),
      ),
    ).toBe(true);

    await app.close();
  });

  it('discovers handlers across imported modules from providers and controllers', async () => {
    class EventStore {
      providerCalls = 0;
      controllerCalls = 0;
    }

    @Inject(EventStore)
    class ImportedProviderHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(UserCreatedEvent)
      onUserCreated(_event: UserCreatedEvent) {
        this.store.providerCalls += 1;
      }
    }

    @Inject(EventStore)
    class ImportedControllerHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(UserCreatedEvent)
      onUserCreated(_event: UserCreatedEvent) {
        this.store.controllerCalls += 1;
      }
    }

    defineControllerMetadata(ImportedControllerHandler, { basePath: '/event-bus-test' });

    class FeatureModule {}
    defineModule(FeatureModule, {
      controllers: [ImportedControllerHandler],
      providers: [EventStore, ImportedProviderHandler],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [FeatureModule, EventBusModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);
    const store = await app.container.resolve(EventStore);

    await eventBus.publish(new UserCreatedEvent('user-3'));

    expect(store.providerCalls).toBe(1);
    expect(store.controllerCalls).toBe(1);

    await app.close();
  });

  it('matches handlers by class inheritance so base handlers receive derived events', async () => {
    class EventStore {
      seenUserId = '';
    }

    @Inject(EventStore)
    class BaseEventHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(UserCreatedEvent)
      onBaseEvent(event: UserCreatedEvent) {
        this.store.seenUserId = event.userId;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [EventStore, BaseEventHandler],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);
    const store = await app.container.resolve(EventStore);

    await eventBus.publish(new UserPromotedEvent('user-4', 'admin'));

    expect(store.seenUserId).toBe('user-4');

    await app.close();
  });

  it('is a no-op when no handlers match the published event', async () => {
    const loggerEvents: string[] = [];

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });
    const eventBus = await app.container.resolve(EventBusService);

    const noRecipientsResult = await eventBus.publish(new PasswordResetEvent('user-5'));
    expect(noRecipientsResult).toEqual({ status: 'no-recipients', outcomes: [] });
    expect(loggerEvents.some((event) => event.includes('error:EventBusLifecycleService'))).toBe(false);

    await app.close();
  });

  it('supports DI injection of EventBusService into providers', async () => {
    class EventStore {
      count = 0;
    }

    @Inject(EventStore)
    class UserCreatedHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(UserCreatedEvent)
      onUserCreated(_event: UserCreatedEvent) {
        this.store.count += 1;
      }
    }

    @Inject(EventBusService)
    class UserPublisher {
      constructor(private readonly eventBus: EventBusService) {}

      async emit(): Promise<void> {
        await this.eventBus.publish(new UserCreatedEvent('user-6'));
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [EventStore, UserCreatedHandler, UserPublisher],
    });

    const app = await FluoFactory.create(AppModule);
    const publisher = await app.container.resolve(UserPublisher);
    const store = await app.container.resolve(EventStore);

    await publisher.emit();

    expect(store.count).toBe(1);

    await app.close();
  });

  it('discovers the effective duplicate handler implementation with its source module', async () => {
    const calls: string[] = [];

    class SharedHandler {}

    class LosingSharedHandler {
      @OnEvent(UserCreatedEvent)
      onUserCreated(event: UserCreatedEvent) {
        calls.push(`losing:${event.userId}`);
      }
    }

    class WinningSharedHandler {
      @OnEvent(UserCreatedEvent)
      onUserCreated(event: UserCreatedEvent) {
        calls.push(`winning:${event.userId}`);
      }
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      providers: [{ provide: SharedHandler, useClass: LosingSharedHandler }],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [FeatureModule, EventBusModule.forRoot()],
      providers: [{ provide: SharedHandler, useClass: WinningSharedHandler }],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);
    const service = await app.container.resolve(EventBusLifecycleService);

    await eventBus.publish(new UserCreatedEvent('user-7'));

    expect(calls).toEqual(['winning:user-7']);
    expect(service['descriptors']).toEqual([
      {
        eventType: UserCreatedEvent,
        methodKey: 'onUserCreated',
        methodName: 'onUserCreated',
        moduleName: 'AppModule',
        targetName: 'WinningSharedHandler',
        token: SharedHandler,
      },
    ]);

    await app.close();
  });

  it('discovers handlers from singleton value providers and class-token factory providers', async () => {
    const VALUE_HANDLER = Symbol('value-handler');
    const calls: string[] = [];

    class ValueProviderHandler {
      @OnEvent(UserCreatedEvent)
      onUserCreated(event: UserCreatedEvent) {
        calls.push(`value:${event.userId}`);
      }
    }

    class FactoryProviderHandler {
      @OnEvent(UserCreatedEvent)
      onUserCreated(event: UserCreatedEvent) {
        calls.push(`factory:${event.userId}`);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [
        { provide: VALUE_HANDLER, useValue: new ValueProviderHandler() },
        { provide: FactoryProviderHandler, useFactory: () => new FactoryProviderHandler() },
      ],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);

    await eventBus.publish(new UserCreatedEvent('user-factory-value'));

    expect(calls).toEqual(['value:user-factory-value', 'factory:user-factory-value']);

    await app.close();
  });

  it('does not resolve unrelated singleton factory providers during handler discovery', async () => {
    const calls: string[] = [];
    let unrelatedFactoryCalls = 0;
    const loggerEvents: string[] = [];
    const container = new Container();
    const UNRELATED_FACTORY = Symbol('unrelated-factory');

    class FactoryProviderHandler {
      @OnEvent(UserCreatedEvent)
      onUserCreated(event: UserCreatedEvent) {
        calls.push(event.userId);
      }
    }

    const eventBusProviders = [
      { provide: FactoryProviderHandler, useFactory: () => new FactoryProviderHandler() },
      {
        provide: UNRELATED_FACTORY,
        useFactory: () => {
          unrelatedFactoryCalls += 1;
          return { ready: true };
        },
      },
    ];

    class AppModule {}
    const compiledModule = {
      accessibleTokens: new Set(),
      definition: { providers: eventBusProviders },
      exportedTokens: new Set(),
      importedExportedTokens: new Set(),
      providerTokens: new Set(),
      type: AppModule,
    } satisfies CompiledModule;

    container.register(...eventBusProviders);
    const service = new EventBusLifecycleService(container, [compiledModule], createLogger(loggerEvents), {});

    await service.onApplicationBootstrap();
    await service.publish(new UserCreatedEvent('user-no-side-effect'));

    expect(calls).toEqual(['user-no-side-effect']);
    expect(unrelatedFactoryCalls).toBe(0);
  });

  it('fails bootstrap when a discovered event handler target cannot be resolved', async () => {
    const loggerEvents: string[] = [];
    const container = new Container();

    @Inject(Symbol('missing-dependency'))
    class BrokenHandler {
      @OnEvent(UserCreatedEvent)
      onUserCreated(_event: UserCreatedEvent) {}
    }

    class AppModule {}
    const compiledModule = {
      accessibleTokens: new Set(),
      definition: { providers: [BrokenHandler] },
      exportedTokens: new Set(),
      importedExportedTokens: new Set(),
      providerTokens: new Set(),
      type: AppModule,
    } satisfies CompiledModule;

    container.register(BrokenHandler);
    const service = new EventBusLifecycleService(container, [compiledModule], createLogger(loggerEvents), {});

    await expect(service.onApplicationBootstrap()).rejects.toThrow();

    expect(
      loggerEvents.some((event) =>
        event.includes('Failed to resolve event handler target BrokenHandler from module AppModule.'),
      ),
    ).toBe(true);
  });

  it('keeps non-singleton factory provider handlers out of event discovery', async () => {
    const loggerEvents: string[] = [];
    const calls: string[] = [];

    class RequestFactoryHandler {
      @OnEvent(UserCreatedEvent)
      onUserCreated(event: UserCreatedEvent) {
        calls.push(event.userId);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [
        {
          provide: RequestFactoryHandler,
          scope: 'request',
          useFactory: () => new RequestFactoryHandler(),
        },
      ],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });
    const eventBus = await app.container.resolve(EventBusService);

    await eventBus.publish(new UserCreatedEvent('user-request-factory'));

    expect(calls).toEqual([]);
    expect(
      loggerEvents.some((event) =>
        event.includes(
          'warn:EventBusLifecycleService:RequestFactoryHandler in module AppModule declares @OnEvent() methods but is registered with request scope.',
        ),
      ),
    ).toBe(true);

    await app.close();
  });

  it('warns and skips handlers declared on non-singleton providers and controllers', async () => {
    const loggerEvents: string[] = [];

    @Scope('request')
    class RequestScopedProvider {
      @OnEvent(UserCreatedEvent)
      onUserCreated(_event: UserCreatedEvent) {}
    }

    @Scope('transient')
    class TransientController {
      @OnEvent(UserCreatedEvent)
      onUserCreated(_event: UserCreatedEvent) {}
    }

    defineControllerMetadata(TransientController, { basePath: '/event-bus-scope' });

    class AppModule {}
    defineModule(AppModule, {
      controllers: [TransientController],
      imports: [EventBusModule.forRoot()],
      providers: [RequestScopedProvider],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });
    const eventBus = await app.container.resolve(EventBusService);

    await eventBus.publish(new UserCreatedEvent('user-8'));

    const scopeWarnings = loggerEvents.filter(
      (event) =>
        event.startsWith('warn:EventBusLifecycleService:') &&
        event.includes('declares @OnEvent() methods but is registered with'),
    );

    expect(scopeWarnings).toEqual([
      'warn:EventBusLifecycleService:RequestScopedProvider in module AppModule declares @OnEvent() methods but is registered with request scope. Event handlers are registered only for singleton providers.',
      'warn:EventBusLifecycleService:TransientController in module AppModule declares @OnEvent() methods but is registered with transient scope. Event handlers are registered only for singleton providers.',
    ]);

    await app.close();
  });

  it('uses normalized class implementations for non-singleton event handler diagnostics', async () => {
    const loggerEvents: string[] = [];
    const calls: string[] = [];
    const symbolHandler = Symbol('symbol-handler');

    @Scope('request')
    class DecoratedSymbolHandler {
      @OnEvent(UserCreatedEvent)
      onUserCreated(event: UserCreatedEvent): void {
        calls.push(`symbol:${event.userId}`);
      }
    }

    @Scope('transient')
    class DecoratedClassToken {
      @OnEvent(UserCreatedEvent)
      onUserCreated(event: UserCreatedEvent): void {
        calls.push(`token:${event.userId}`);
      }
    }

    class UndecoratedImplementation {}

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [
        { provide: symbolHandler, scope: 'request', useClass: DecoratedSymbolHandler },
        { provide: DecoratedClassToken, scope: 'transient', useClass: UndecoratedImplementation },
      ],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });
    const eventBus = await app.container.resolve(EventBusService);

    await eventBus.publish(new UserCreatedEvent('user-normalized-class'));

    const scopeWarnings = loggerEvents.filter(
      (event) =>
        event.startsWith('warn:EventBusLifecycleService:') &&
        event.includes('declares @OnEvent() methods but is registered with'),
    );

    expect(calls).toEqual([]);
    expect(scopeWarnings).toEqual([
      'warn:EventBusLifecycleService:DecoratedSymbolHandler in module AppModule declares @OnEvent() methods but is registered with request scope. Event handlers are registered only for singleton providers.',
    ]);

    await app.close();
  });

  it('warns when publish() is called before onApplicationBootstrap has run', async () => {
    const loggerEvents: string[] = [];
    const logger = createLogger(loggerEvents);
    const container = new Container();
    const service = new EventBusLifecycleService(container, [], logger, {});

    await service.publish(new UserCreatedEvent('user-9'));

    expect(
      loggerEvents.some(
        (e) => e.includes('warn:EventBusLifecycleService') && e.includes('called before onApplicationBootstrap'),
      ),
    ).toBe(true);
  });

  it('makes event-bus providers globally visible by default', async () => {
    @Inject(EventBusService)
    class SiblingPublisher {
      constructor(readonly eventBus: EventBusService) {}
    }

    class EventBusHostModule {}
    defineModule(EventBusHostModule, {
      imports: [EventBusModule.forRoot()],
    });

    class SiblingModule {}
    defineModule(SiblingModule, {
      providers: [SiblingPublisher],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusHostModule, SiblingModule],
    });

    const app = await FluoFactory.create(AppModule);
    const publisher = await app.container.resolve(SiblingPublisher);

    expect(typeof publisher.eventBus.publish).toBe('function');

    await app.close();
  });

  it('keeps event-bus providers module-local when global is false', async () => {
    @Inject(EventBusService)
    class SiblingPublisher {
      constructor(readonly eventBus: EventBusService) {}
    }

    class EventBusHostModule {}
    defineModule(EventBusHostModule, {
      imports: [EventBusModule.forRoot({ global: false })],
    });

    class SiblingModule {}
    defineModule(SiblingModule, {
      providers: [SiblingPublisher],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusHostModule, SiblingModule],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow();
  });

  it('keeps distinct singleton provider identities when the same handler class is registered under two tokens', async () => {
    class EventStore {
      calls = 0;
    }

    const ALIAS_TOKEN = Symbol('AliasToken');

    @Inject(EventStore)
    class MultiTokenHandler {
      constructor(private readonly store: EventStore) {}

      @OnEvent(UserCreatedEvent)
      onUserCreated(_event: UserCreatedEvent) {
        this.store.calls += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [EventStore, MultiTokenHandler, { provide: ALIAS_TOKEN, useClass: MultiTokenHandler }],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);
    const store = await app.container.resolve(EventStore);

    await eventBus.publish(new UserCreatedEvent('user-10'));

    expect(store.calls).toBe(2);

    await app.close();
  });

  it('keeps distinct handlers with colliding class and method names', async () => {
    class EventStore {
      firstCalls = 0;
      secondCalls = 0;
    }

    const FirstCollidingHandler = (() => {
      @Inject(EventStore)
      class CollidingHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(UserCreatedEvent)
        onUserCreated(_event: UserCreatedEvent) {
          this.store.firstCalls += 1;
        }
      }

      return CollidingHandler;
    })();

    const SecondCollidingHandler = (() => {
      @Inject(EventStore)
      class CollidingHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(UserCreatedEvent)
        onUserCreated(_event: UserCreatedEvent) {
          this.store.secondCalls += 1;
        }
      }

      return CollidingHandler;
    })();

    class AppModule {}
    defineModule(AppModule, {
      imports: [EventBusModule.forRoot()],
      providers: [EventStore, FirstCollidingHandler, SecondCollidingHandler],
    });

    const app = await FluoFactory.create(AppModule);
    const eventBus = await app.container.resolve(EventBusService);
    const store = await app.container.resolve(EventStore);

    await eventBus.publish(new UserCreatedEvent('user-11'));

    expect(store.firstCalls).toBe(1);
    expect(store.secondCalls).toBe(1);

    await app.close();
  });

  describe('transport', () => {
    function createMockTransport(): EventBusTransport & {
      published: Array<{ channel: string; payload: unknown }>;
      subscribed: Array<{ channel: string; handler: (payload: unknown) => Promise<void> }>;
      closeCalls: number;
    } {
      const published: Array<{ channel: string; payload: unknown }> = [];
      const subscribed: Array<{ channel: string; handler: (payload: unknown) => Promise<void> }> = [];
      let closeCalls = 0;

      return {
        published,
        subscribed,
        get closeCalls() {
          return closeCalls;
        },
        async publish(channel, payload) {
          published.push({ channel, payload });
        },
        async subscribe(channel, handler) {
          subscribed.push({ channel, handler });
        },
        async close() {
          closeCalls += 1;
        },
      };
    }

    it('fans out to transport.publish() when transport is configured', async () => {
      const transport = createMockTransport();

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
      });

      const app = await FluoFactory.create(AppModule);
      const eventBus = await app.container.resolve(EventBusService);

      await eventBus.publish(new UserCreatedEvent('transport-user-1'));

      expect(transport.published).toHaveLength(1);
      expect(transport.published[0]!.channel).toBe('UserCreatedEvent');
      expect((transport.published[0]!.payload as { userId: string }).userId).toBe('transport-user-1');

      await app.close();
    });

    it('does not block on transport.publish() when waitForHandlers is false', async () => {
      const gate = createDeferred<void>();
      const completed = createDeferred<void>();
      const transport = {
        publishCompleted: false,
        published: [] as Array<{ channel: string; payload: unknown }>,
        async publish(channel: string, payload: unknown) {
          this.published.push({ channel, payload });
          await gate.promise;
          this.publishCompleted = true;
          completed.resolve();
        },
        async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {},
        async close() {},
      } satisfies EventBusTransport & {
        publishCompleted: boolean;
        published: Array<{ channel: string; payload: unknown }>;
      };

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
      });

      const app = await FluoFactory.create(AppModule);
      const eventBus = await app.container.resolve(EventBusService);

      const transportNowaitResult = await eventBus.publish(new UserCreatedEvent('transport-user-nowait'), {
        waitForHandlers: false,
      });
      expect(transportNowaitResult.status).toBe('background');

      expect(transport.published).toHaveLength(1);
      expect(transport.publishCompleted).toBe(false);

      gate.resolve();
      await completed.promise;

      expect(transport.publishCompleted).toBe(true);

      await closeApplication(app);
    });

    it('allows a per-call publish timeout to bound awaited transport publish work', async () => {
      vi.useFakeTimers();
      const loggerEvents: string[] = [];
      const gate = createDeferred<void>();
      const transport = {
        publishStarted: false,
        async publish(_channel: string, _payload: unknown) {
          this.publishStarted = true;
          await gate.promise;
        },
        async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {},
        async close() {},
      } satisfies EventBusTransport & { publishStarted: boolean };

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ publish: { timeoutMs: 120 }, transport })],
      });

      const app = await FluoFactory.create(AppModule, {
        logger: createLogger(loggerEvents),
      });
      const eventBus = await app.container.resolve(EventBusService);

      const publishPromise = eventBus.publish(new UserCreatedEvent('transport-user-per-call-timeout'), {
        timeoutMs: 12,
      });

      await flushAsyncWork();
      expect(transport.publishStarted).toBe(true);

      await vi.advanceTimersByTimeAsync(12);
      const timeoutResult = await publishPromise;
      expect(timeoutResult.status).toBe('settled');

      expect(
        loggerEvents.some((event) =>
          event.includes('EventBusTransport publish to channel "UserCreatedEvent" exceeded publish timeout of 12ms.'),
        ),
      ).toBe(true);
      expect(loggerEvents.some((event) => event.includes('exceeded publish timeout of 120ms.'))).toBe(false);

      gate.resolve();
      await closeApplication(app);
    });

    it('applies timeout bounds to awaited transport publish calls', async () => {
      vi.useFakeTimers();
      const loggerEvents: string[] = [];
      const gate = createDeferred<void>();
      const transport = {
        publishStarted: false,
        async publish(_channel: string, _payload: unknown) {
          this.publishStarted = true;
          await gate.promise;
        },
        async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {},
        async close() {},
      } satisfies EventBusTransport & { publishStarted: boolean };

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ publish: { timeoutMs: 15 }, transport })],
      });

      const app = await FluoFactory.create(AppModule, {
        logger: createLogger(loggerEvents),
      });
      const eventBus = await app.container.resolve(EventBusService);
      const service = await app.container.resolve(EventBusService);

      const publishPromise = eventBus.publish(new UserCreatedEvent('transport-user-timeout'));

      await flushAsyncWork();
      expect(transport.publishStarted).toBe(true);

      await vi.advanceTimersByTimeAsync(15);
      const timeoutResult = await publishPromise;
      expect(timeoutResult.status).toBe('settled');

      expect(
        loggerEvents.some((event) =>
          event.includes('EventBusTransport publish to channel "UserCreatedEvent" exceeded publish timeout of 15ms.'),
        ),
      ).toBe(true);
      expect(service.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          transportPublishFailures: 1,
        },
      });

      gate.resolve();
      await closeApplication(app);
    });

    it('applies abort signal bounds before dispatching transport publish calls', async () => {
      const loggerEvents: string[] = [];
      const transport = {
        publishCalls: 0,
        async publish(_channel: string, _payload: unknown) {
          this.publishCalls += 1;
        },
        async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {},
        async close() {},
      } satisfies EventBusTransport & { publishCalls: number };

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
      });

      const app = await FluoFactory.create(AppModule, {
        logger: createLogger(loggerEvents),
      });
      const eventBus = await app.container.resolve(EventBusService);
      const controller = new AbortController();
      controller.abort();

      const transportAbortResult = await eventBus.publish(new UserCreatedEvent('transport-user-abort'), {
        signal: controller.signal,
      });
      expect(transportAbortResult.status).toBe('settled');

      expect(transport.publishCalls).toBe(0);
      expect(
        loggerEvents.some((event) =>
          event.includes('Event publish was cancelled before publishing transport channel "UserCreatedEvent".'),
        ),
      ).toBe(true);

      await app.close();
    });

    it('drains in-flight awaited transport publish work before closing the transport', async () => {
      const gate = createDeferred<void>();
      const transport = {
        closeCalls: 0,
        publishStarted: false,
        async publish(_channel: string, _payload: unknown) {
          this.publishStarted = true;
          await gate.promise;
        },
        async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {},
        async close() {
          this.closeCalls += 1;
        },
      } satisfies EventBusTransport & { closeCalls: number; publishStarted: boolean };

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
      });

      const app = await FluoFactory.create(AppModule);
      const eventBus = await app.container.resolve(EventBusService);
      const publishPromise = eventBus.publish(new UserCreatedEvent('transport-user-drain'));

      await flushAsyncWork();
      expect(transport.publishStarted).toBe(true);

      let closeResolved = false;
      const closePromise = app.close().then(() => {
        closeResolved = true;
      });

      await flushAsyncWork();

      expect(closeResolved).toBe(false);
      expect(transport.closeCalls).toBe(0);

      gate.resolve();
      await publishPromise;
      await closePromise;
      await settleEventBusTeardown();

      expect(closeResolved).toBe(true);
      expect(transport.closeCalls).toBe(1);
    });

    it('bounds shutdown drain and still closes the transport when publish work is stuck', async () => {
      vi.useFakeTimers();
      const loggerEvents: string[] = [];
      const gate = createDeferred<void>();
      const transport = {
        closeCalls: 0,
        publishStarted: false,
        async publish(_channel: string, _payload: unknown) {
          this.publishStarted = true;
          await gate.promise;
        },
        async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {},
        async close() {
          this.closeCalls += 1;
        },
      } satisfies EventBusTransport & { closeCalls: number; publishStarted: boolean };

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ shutdown: { drainTimeoutMs: 20 }, transport })],
      });

      const app = await FluoFactory.create(AppModule, {
        logger: createLogger(loggerEvents),
      });
      const eventBus = await app.container.resolve(EventBusService);
      const publishPromise = eventBus.publish(new UserCreatedEvent('transport-user-stuck-drain'));

      await flushAsyncWork();
      expect(transport.publishStarted).toBe(true);

      let closeResolved = false;
      const closePromise = app.close().then(() => {
        closeResolved = true;
      });

      await flushAsyncWork();
      expect(closeResolved).toBe(false);

      await vi.advanceTimersByTimeAsync(20);
      await closePromise;

      expect(closeResolved).toBe(true);
      expect(transport.closeCalls).toBe(1);
      expect(loggerEvents.some((event) => event.includes('Event bus shutdown drain exceeded 20ms'))).toBe(true);

      gate.resolve();
      await publishPromise;
      await settleEventBusTeardown();
    });

    it('uses a 5000ms shutdown drain timeout by default', async () => {
      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot()],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(EventBusService);

      expect(service.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          shutdownDrainTimeoutMs: 5000,
        },
      });

      await app.close();
    });

    it('ignores publish calls after shutdown without dispatching handlers or transport work', async () => {
      const loggerEvents: string[] = [];
      const transport = createMockTransport();

      class EventStore {
        calls = 0;
      }

      @Inject(EventStore)
      class Handler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(UserCreatedEvent)
        onUserCreated(_event: UserCreatedEvent) {
          this.store.calls += 1;
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [EventStore, Handler],
      });

      const app = await FluoFactory.create(AppModule, {
        logger: createLogger(loggerEvents),
      });
      const eventBus = await app.container.resolve(EventBusService);
      const store = await app.container.resolve(EventStore);

      await closeApplication(app);
      const stoppedResult = await eventBus.publish(new UserCreatedEvent('transport-user-stopped'));
      expect(stoppedResult).toEqual({ status: 'rejected', reason: 'stopped' });

      expect(store.calls).toBe(0);
      expect(transport.published).toHaveLength(0);
      expect(
        loggerEvents.some((event) =>
          event.includes('EventBus.publish() was ignored because the event bus is stopped.'),
        ),
      ).toBe(true);
    });

    it('subscribes to a channel per discovered local handler event type on bootstrap', async () => {
      const transport = createMockTransport();

      class HandlerA {
        @OnEvent(UserCreatedEvent)
        onUserCreated(_event: UserCreatedEvent) {}
      }

      class HandlerB {
        @OnEvent(UserCreatedEvent)
        onUserCreated(_event: UserCreatedEvent) {}
      }

      class HandlerC {
        @OnEvent(PasswordResetEvent)
        onPasswordReset(_event: PasswordResetEvent) {}
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [HandlerA, HandlerB, HandlerC],
      });

      const app = await FluoFactory.create(AppModule);

      const subscribedChannels = transport.subscribed.map((s) => s.channel).sort();
      expect(subscribedChannels).toEqual(['PasswordResetEvent', 'UserCreatedEvent']);

      await closeApplication(app);
    });

    it('subscribes once when different event types share an explicit eventKey', async () => {
      const transport = createMockTransport();

      class FirstSharedChannelEvent {
        static readonly eventKey = 'shared.audit.v1';

        constructor(public readonly id: string) {}
      }

      class SecondSharedChannelEvent {
        static readonly eventKey = 'shared.audit.v1';

        constructor(public readonly id: string) {}
      }

      class FirstHandler {
        @OnEvent(FirstSharedChannelEvent)
        onFirst(_event: FirstSharedChannelEvent) {}
      }

      class SecondHandler {
        @OnEvent(SecondSharedChannelEvent)
        onSecond(_event: SecondSharedChannelEvent) {}
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [FirstHandler, SecondHandler],
      });

      const app = await FluoFactory.create(AppModule);

      expect(transport.subscribed.map((entry) => entry.channel)).toEqual(['shared.audit.v1']);

      await closeApplication(app);
    });

    it('fails bootstrap when transport subscription wiring fails', async () => {
      const loggerEvents: string[] = [];
      const transport = {
        async publish(_channel: string, _payload: unknown) {},
        async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {
          throw new Error('subscribe failed');
        },
        async close() {},
      } satisfies EventBusTransport;

      class Handler {
        @OnEvent(UserCreatedEvent)
        onUserCreated(_event: UserCreatedEvent) {}
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [Handler],
      });

      await expect(FluoFactory.create(AppModule, { logger: createLogger(loggerEvents) })).rejects.toThrow(
        'subscribe failed',
      );

      expect(
        loggerEvents.some((event) =>
          event.includes('EventBusTransport failed to subscribe to channel "UserCreatedEvent".'),
        ),
      ).toBe(true);
    });

    it('rolls back opened transport subscriptions when later bootstrap wiring fails', async () => {
      const loggerEvents: string[] = [];
      const openedChannels = new Set<string>();
      const subscribedChannels: string[] = [];
      let closeCalls = 0;
      const transport = {
        async publish(_channel: string, _payload: unknown) {},
        async subscribe(channel: string, _handler: (payload: unknown) => Promise<void>) {
          subscribedChannels.push(channel);

          if (subscribedChannels.length === 2) {
            throw new Error('second subscribe failed');
          }

          openedChannels.add(channel);
        },
        async close() {
          closeCalls += 1;
          openedChannels.clear();
        },
      } satisfies EventBusTransport;

      class UserCreatedHandler {
        @OnEvent(UserCreatedEvent)
        onUserCreated(_event: UserCreatedEvent) {}
      }

      class PasswordResetHandler {
        @OnEvent(PasswordResetEvent)
        onPasswordReset(_event: PasswordResetEvent) {}
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [UserCreatedHandler, PasswordResetHandler],
      });

      await expect(FluoFactory.create(AppModule, { logger: createLogger(loggerEvents) })).rejects.toThrow(
        'second subscribe failed',
      );

      expect(subscribedChannels).toHaveLength(2);
      expect(closeCalls).toBe(1);
      expect(openedChannels.size).toBe(0);
      expect(
        loggerEvents.some((event) =>
          event.includes('EventBusTransport failed to subscribe to channel "PasswordResetEvent".'),
        ),
      ).toBe(true);
    });

    it('dispatches incoming transport messages to local handlers', async () => {
      const transport = createMockTransport();

      class EventStore {
        received: UserCreatedEvent | undefined;
      }

      @Inject(EventStore)
      class TransportHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(UserCreatedEvent)
        onUserCreated(event: UserCreatedEvent) {
          this.store.received = event;
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [EventStore, TransportHandler],
      });

      const app = await FluoFactory.create(AppModule);
      const store = await app.container.resolve(EventStore);

      const incomingSubscription = transport.subscribed.find((s) => s.channel === 'UserCreatedEvent');
      expect(incomingSubscription).toBeDefined();

      await incomingSubscription!.handler({ userId: 'transport-user-2' });

      expect(store.received).toBeDefined();
      expect(store.received).toBeInstanceOf(UserCreatedEvent);
      expect(store.received!.userId).toBe('transport-user-2');

      await app.close();
    });

    it('isolates and logs handler failures for incoming transport messages', async () => {
      const transport = createMockTransport();
      const loggerEvents: string[] = [];

      class EventStore {
        successCalls = 0;
      }

      @Inject(EventStore)
      class SuccessfulTransportHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(UserCreatedEvent)
        onUserCreated(_event: UserCreatedEvent) {
          this.store.successCalls += 1;
        }
      }

      class FailingTransportHandler {
        @OnEvent(UserCreatedEvent)
        onUserCreated(_event: UserCreatedEvent) {
          throw new Error('transport handler failed');
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [EventStore, SuccessfulTransportHandler, FailingTransportHandler],
      });

      const app = await FluoFactory.create(AppModule, {
        logger: createLogger(loggerEvents),
      });
      const store = await app.container.resolve(EventStore);

      const incomingSubscription = transport.subscribed.find((entry) => entry.channel === 'UserCreatedEvent');
      expect(incomingSubscription).toBeDefined();

      await expect(incomingSubscription!.handler({ userId: 'transport-user-logged' })).resolves.toBeUndefined();

      expect(store.successCalls).toBe(1);
      expect(loggerEvents).toContain(
        'error:EventBusLifecycleService:Event handler FailingTransportHandler.onUserCreated failed.:transport handler failed',
      );

      await app.close();
    });

    it('keeps inherited handler matching consistent for transport messages', async () => {
      const transport = createMockTransport();

      class EventStore {
        baseCalls = 0;
        derivedCalls = 0;
      }

      @Inject(EventStore)
      class BaseHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(UserCreatedEvent)
        onBase(_event: UserCreatedEvent) {
          this.store.baseCalls += 1;
        }
      }

      @Inject(EventStore)
      class DerivedHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(UserPromotedEvent)
        onDerived(_event: UserPromotedEvent) {
          this.store.derivedCalls += 1;
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [EventStore, BaseHandler, DerivedHandler],
      });

      const app = await FluoFactory.create(AppModule);
      const eventBus = await app.container.resolve(EventBusService);
      const store = await app.container.resolve(EventStore);

      await eventBus.publish(new UserPromotedEvent('transport-user-3', 'admin'));

      const publishedChannels = transport.published.map((entry) => entry.channel).sort();
      expect(publishedChannels).toEqual(['UserCreatedEvent', 'UserPromotedEvent']);

      const baseSubscription = transport.subscribed.find((entry) => entry.channel === 'UserCreatedEvent');
      const derivedSubscription = transport.subscribed.find((entry) => entry.channel === 'UserPromotedEvent');

      expect(baseSubscription).toBeDefined();
      expect(derivedSubscription).toBeDefined();

      await derivedSubscription!.handler({ userId: 'remote-derived', role: 'admin' });
      await baseSubscription!.handler({ userId: 'remote-derived', role: 'admin' });

      expect(store.baseCalls).toBe(2);
      expect(store.derivedCalls).toBe(2);

      await app.close();
    });

    it('publishes inherited transport channels even without matching local handler descriptors', async () => {
      const transport = createMockTransport();

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
      });

      const app = await FluoFactory.create(AppModule);
      const eventBus = await app.container.resolve(EventBusService);

      await eventBus.publish(new UserPromotedEvent('transport-user-no-local-base', 'admin'));

      const publishedChannels = transport.published.map((entry) => entry.channel).sort();
      expect(publishedChannels).toEqual(['UserCreatedEvent', 'UserPromotedEvent']);

      await app.close();
    });

    it('uses explicit static eventKey values for transport channels', async () => {
      const transport = createMockTransport();

      class InventoryAdjustedEvent {
        static readonly eventKey = 'inventory.adjusted.v1';

        constructor(public readonly sku: string) {}
      }

      class EventStore {
        receivedSku = '';
      }

      @Inject(EventStore)
      class InventoryHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(InventoryAdjustedEvent)
        onAdjusted(event: InventoryAdjustedEvent) {
          this.store.receivedSku = event.sku;
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [EventStore, InventoryHandler],
      });

      const app = await FluoFactory.create(AppModule);
      const eventBus = await app.container.resolve(EventBusService);
      const store = await app.container.resolve(EventStore);

      await eventBus.publish(new InventoryAdjustedEvent('sku-1'));

      expect(transport.published).toHaveLength(1);
      expect(transport.published[0]!.channel).toBe('inventory.adjusted.v1');

      const incomingSubscription = transport.subscribed.find((entry) => entry.channel === 'inventory.adjusted.v1');
      expect(incomingSubscription).toBeDefined();

      await incomingSubscription!.handler({ sku: 'sku-2' });

      expect(store.receivedSku).toBe('sku-2');

      await app.close();
    });

    it('does not inherit static eventKey values when publishing subclass transport channels', async () => {
      const transport = createMockTransport();

      class BaseIntegrationEvent {
        static readonly eventKey = 'integration.base.v1';

        constructor(public readonly id: string) {}
      }

      class DetailedIntegrationEvent extends BaseIntegrationEvent {
        constructor(
          id: string,
          public readonly detail: string,
        ) {
          super(id);
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
      });

      const app = await FluoFactory.create(AppModule);
      const eventBus = await app.container.resolve(EventBusService);

      await eventBus.publish(new DetailedIntegrationEvent('event-1', 'expanded'));

      const publishedChannels = transport.published.map((entry) => entry.channel).sort();
      expect(publishedChannels).toEqual(['DetailedIntegrationEvent', 'integration.base.v1']);

      await app.close();
    });

    it('rehydrates incoming shared-channel payloads with each handler event type', async () => {
      const transport = createMockTransport();

      class BaseInventoryEvent {
        static readonly eventKey = 'inventory.shared.v1';

        constructor(public readonly sku: string) {}
      }

      class DetailedInventoryEvent extends BaseInventoryEvent {
        static readonly eventKey = 'inventory.shared.v1';

        constructor(
          sku: string,
          public readonly warehouse: string,
        ) {
          super(sku);
        }
      }

      class EventStore {
        baseEvent: BaseInventoryEvent | undefined;
        detailedEvent: DetailedInventoryEvent | undefined;
      }

      @Inject(EventStore)
      class BaseHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(BaseInventoryEvent)
        onBase(event: BaseInventoryEvent) {
          this.store.baseEvent = event;
        }
      }

      @Inject(EventStore)
      class DetailedHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(DetailedInventoryEvent)
        onDetailed(event: DetailedInventoryEvent) {
          this.store.detailedEvent = event;
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [EventStore, BaseHandler, DetailedHandler],
      });

      const app = await FluoFactory.create(AppModule);
      const store = await app.container.resolve(EventStore);
      const incomingSubscription = transport.subscribed.find((entry) => entry.channel === 'inventory.shared.v1');

      expect(incomingSubscription).toBeDefined();

      await incomingSubscription!.handler({ sku: 'sku-2', warehouse: 'icn' });

      expect(store.baseEvent).toBeInstanceOf(BaseInventoryEvent);
      expect(store.detailedEvent).toBeInstanceOf(DetailedInventoryEvent);
      expect(store.detailedEvent?.warehouse).toBe('icn');

      await app.close();
    });

    it('isolates payload mutations between handlers for incoming transport messages', async () => {
      const transport = createMockTransport();

      class MutableTransportEvent {
        constructor(public readonly meta: { role: string }) {}
      }

      class EventStore {
        firstSeen = '';
        secondSeen = '';
      }

      @Inject(EventStore)
      class FirstHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(MutableTransportEvent)
        handle(event: MutableTransportEvent) {
          this.store.firstSeen = event.meta.role;
          event.meta.role = 'changed';
        }
      }

      @Inject(EventStore)
      class SecondHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(MutableTransportEvent)
        handle(event: MutableTransportEvent) {
          this.store.secondSeen = event.meta.role;
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [EventStore, FirstHandler, SecondHandler],
      });

      const app = await FluoFactory.create(AppModule);
      const store = await app.container.resolve(EventStore);
      const incomingSubscription = transport.subscribed.find((s) => s.channel === 'MutableTransportEvent');

      expect(incomingSubscription).toBeDefined();
      await incomingSubscription!.handler({ meta: { role: 'original' } });

      expect(store.firstSeen).toBe('original');
      expect(store.secondSeen).toBe('original');

      await app.close();
    });

    it('drains in-flight incoming transport handler work before closing the transport', async () => {
      const gate = createDeferred<void>();
      const started = createDeferred<void>();
      const completed = createDeferred<void>();
      const transport = createMockTransport();

      class SlowTransportHandler {
        @OnEvent(UserCreatedEvent)
        async onUserCreated(_event: UserCreatedEvent) {
          started.resolve();
          await gate.promise;
          completed.resolve();
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [SlowTransportHandler],
      });

      const app = await FluoFactory.create(AppModule);
      const incomingSubscription = transport.subscribed.find((entry) => entry.channel === 'UserCreatedEvent');
      expect(incomingSubscription).toBeDefined();

      const incomingPromise = incomingSubscription!.handler({ userId: 'transport-drain-inbound' });
      await started.promise;

      let closeResolved = false;
      const closePromise = app.close().then(() => {
        closeResolved = true;
      });

      await flushAsyncWork();

      expect(closeResolved).toBe(false);
      expect(transport.closeCalls).toBe(0);

      gate.resolve();
      await incomingPromise;
      await completed.promise;
      await closePromise;
      await settleEventBusTeardown();

      expect(closeResolved).toBe(true);
      expect(transport.closeCalls).toBe(1);
    });

    it('ignores incoming transport messages once shutdown starts', async () => {
      const loggerEvents: string[] = [];
      const releaseClose = createDeferred<void>();
      const enteredClose = createDeferred<void>();
      const transport = {
        published: [] as Array<{ channel: string; payload: unknown }>,
        subscribed: [] as Array<{ channel: string; handler: (payload: unknown) => Promise<void> }>,
        async publish(channel: string, payload: unknown) {
          this.published.push({ channel, payload });
        },
        async subscribe(channel: string, handler: (payload: unknown) => Promise<void>) {
          this.subscribed.push({ channel, handler });
        },
        async close() {
          enteredClose.resolve();
          await releaseClose.promise;
        },
      } satisfies EventBusTransport & {
        published: Array<{ channel: string; payload: unknown }>;
        subscribed: Array<{ channel: string; handler: (payload: unknown) => Promise<void> }>;
      };

      class EventStore {
        calls = 0;
      }

      @Inject(EventStore)
      class Handler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(UserCreatedEvent)
        onUserCreated(_event: UserCreatedEvent) {
          this.store.calls += 1;
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
        providers: [EventStore, Handler],
      });

      const app = await FluoFactory.create(AppModule, {
        logger: createLogger(loggerEvents),
      });
      const store = await app.container.resolve(EventStore);
      const incomingSubscription = transport.subscribed.find((entry) => entry.channel === 'UserCreatedEvent');
      expect(incomingSubscription).toBeDefined();

      const closePromise = app.close();
      await enteredClose.promise;
      await incomingSubscription!.handler({ userId: 'ignored-during-shutdown' });

      expect(store.calls).toBe(0);
      expect(
        loggerEvents.some((event) =>
          event.includes(
            'EventBusTransport message on channel "UserCreatedEvent" was ignored because the event bus is stopping.',
          ),
        ),
      ).toBe(true);

      releaseClose.resolve();
      await closePromise;
      await settleEventBusTeardown();
    });

    it('calls transport.close() on application shutdown', async () => {
      const transport = createMockTransport();

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
      });

      const app = await FluoFactory.create(AppModule);

      expect(transport.closeCalls).toBe(0);
      await closeApplication(app);
      expect(transport.closeCalls).toBe(1);
    });

    it('awaits transport.close() before shutdown resolves', async () => {
      const releaseClose = createDeferred<void>();
      const enteredClose = createDeferred<void>();
      let closeStarted = false;
      const transport = {
        async close() {
          closeStarted = true;
          enteredClose.resolve();
          await releaseClose.promise;
        },
        async publish(_channel: string, _payload: unknown) {},
        async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {},
      } satisfies EventBusTransport;

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
      });

      const app = await FluoFactory.create(AppModule);
      let shutdownResolved = false;
      const closePromise = app.close().then(() => {
        shutdownResolved = true;
      });

      await enteredClose.promise;

      expect(closeStarted).toBe(true);
      expect(shutdownResolved).toBe(false);

      releaseClose.resolve();
      await closePromise;
      await settleEventBusTeardown();

      expect(shutdownResolved).toBe(true);
    });

    it('records transport close failures in the lifecycle status snapshot', async () => {
      const loggerEvents: string[] = [];
      const transport = {
        closeCalls: 0,
        async close() {
          this.closeCalls += 1;

          if (this.closeCalls === 1) {
            throw new Error('close failed');
          }
        },
        async publish(_channel: string, _payload: unknown) {},
        async subscribe(_channel: string, _handler: (payload: unknown) => Promise<void>) {},
      } satisfies EventBusTransport & { closeCalls: number };

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot({ transport })],
      });

      const app = await FluoFactory.create(AppModule, {
        logger: createLogger(loggerEvents),
      });
      const service = await app.container.resolve(EventBusService);

      await expect(closeApplication(app)).rejects.toThrow('close failed');

      expect(loggerEvents.some((event) => event.includes('EventBusTransport failed to close.'))).toBe(true);
      expect(service.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          lifecycleState: 'failed',
          transportCloseFailures: 1,
          transportConfigured: true,
        },
        health: {
          status: 'unhealthy',
        },
        readiness: {
          status: 'not-ready',
        },
      });

      await expect(closeApplication(app)).resolves.toBeUndefined();
      expect(transport.closeCalls).toBe(2);
      expect(service.createPlatformStatusSnapshot().details.lifecycleState).toBe('stopped');
    });

    it('does not call transport when no transport is configured (backward compat)', async () => {
      class EventStore {
        calls = 0;
      }

      @Inject(EventStore)
      class LocalHandler {
        constructor(private readonly store: EventStore) {}

        @OnEvent(UserCreatedEvent)
        onUserCreated(_event: UserCreatedEvent) {
          this.store.calls += 1;
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [EventBusModule.forRoot()],
        providers: [EventStore, LocalHandler],
      });

      const app = await FluoFactory.create(AppModule);
      const eventBus = await app.container.resolve(EventBusService);
      const store = await app.container.resolve(EventStore);

      await eventBus.publish(new UserCreatedEvent('local-user'));

      expect(store.calls).toBe(1);

      await app.close();
    });
  });
});
