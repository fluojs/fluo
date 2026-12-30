import { type Constructor, getModuleMetadata, Inject, type Token } from '@fluojs/core';
import { Container, type Provider } from '@fluojs/di';
import { NotificationsModule, NotificationsService } from '@fluojs/notifications';
import { defineModule, FluoFactory } from '@fluojs/runtime';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DiscordChannel } from './channel.js';
import { DiscordConfigurationError, DiscordMessageValidationError, DiscordTransportError } from './errors.js';
import { DiscordModule } from './module.js';
import { DiscordService } from './service.js';
import { DISCORD_CHANNEL } from './tokens.js';
import type {
  DiscordFetchLike,
  DiscordSendOptions,
  DiscordTransport,
  DiscordTransportFactory,
  NormalizedDiscordMessage,
} from './types.js';
import { createDiscordWebhookTransport } from './webhook.js';

const transportState = vi.hoisted(() => ({
  closeCalls: 0,
  sent: [] as NormalizedDiscordMessage[],
  sequence: 0,
  verifyCalls: 0,
}));

class RecordingTransport implements DiscordTransport {
  constructor(private readonly responsePrefix: string) {}

  async close(): Promise<void> {
    transportState.closeCalls += 1;
  }

  async send(message: NormalizedDiscordMessage) {
    transportState.sequence += 1;
    transportState.sent.push(message);

    return {
      channelId: 'channel-1',
      guildId: 'guild-1',
      messageId: `${this.responsePrefix}-${transportState.sequence}`,
      ok: true,
      response: JSON.stringify({ id: `${this.responsePrefix}-${transportState.sequence}` }),
      statusCode: 200,
      threadId: message.threadId,
      warnings: [],
    };
  }

  async verify(): Promise<void> {
    transportState.verifyCalls += 1;
  }
}

class PassiveTransport implements DiscordTransport {
  closeCalls = 0;
  readonly sent: string[] = [];
  verifyCalls = 0;

  async close(): Promise<void> {
    this.closeCalls += 1;
  }

  async send(message: NormalizedDiscordMessage) {
    this.sent.push(message.content ?? '');

    return {
      messageId: 'passive-1',
      ok: true,
      response: 'ok',
      statusCode: 200,
      threadId: message.threadId,
      warnings: [],
    };
  }

  async verify(): Promise<void> {
    this.verifyCalls += 1;
  }
}

class DeferredCloseTransport extends PassiveTransport {
  private resolveClose: (() => void) | undefined;

  readonly closeStarted = new Promise<void>((resolve) => {
    this.resolveClose = resolve;
  });

  async close(): Promise<void> {
    this.closeCalls += 1;
    await this.closeStarted;
  }

  finishClose(): void {
    this.resolveClose?.();
  }
}

class FailingCloseTransport extends PassiveTransport {
  constructor(private readonly closeFailure: Error) {
    super();
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
    throw this.closeFailure;
  }
}

class UnsuccessfulTransport implements DiscordTransport {
  async send() {
    return {
      ok: false,
      response: 'denied',
      statusCode: 200,
      warnings: [],
    };
  }
}

class SelectiveFailureDiscordTransport implements DiscordTransport {
  readonly sent: string[] = [];

  async send(message: NormalizedDiscordMessage) {
    const content = message.content ?? '';
    this.sent.push(content);

    if (content.includes('fail')) {
      throw new Error(`provider rejected ${content}`);
    }

    return {
      messageId: `selective-${this.sent.length}`,
      ok: true,
      response: 'ok',
      statusCode: 200,
      threadId: message.threadId,
      warnings: [],
    };
  }
}

class DeferredFirstSendDiscordTransport implements DiscordTransport {
  private resolveFirstSend = (): void => {
    throw new Error('First send resolver was not initialized.');
  };

  private resolveFirstSendStarted = (): void => {
    throw new Error('First send start resolver was not initialized.');
  };

  private readonly firstSend = new Promise<void>((resolve) => {
    this.resolveFirstSend = resolve;
  });

  readonly firstSendStarted = new Promise<void>((resolve) => {
    this.resolveFirstSendStarted = resolve;
  });

  readonly sent: string[] = [];

  releaseFirstSend(): void {
    this.resolveFirstSend();
  }

  async send(message: NormalizedDiscordMessage) {
    this.sent.push(message.content ?? '');

    if (this.sent.length === 1) {
      this.resolveFirstSendStarted();
      await this.firstSend;
    }

    return {
      messageId: `deferred-${this.sent.length}`,
      ok: true,
      response: 'ok',
      statusCode: 200,
      threadId: message.threadId,
      warnings: [],
    };
  }
}

class AbortAfterFirstDiscordTransport implements DiscordTransport {
  readonly sent: string[] = [];

  constructor(private readonly controller: AbortController) {}

  async send(message: NormalizedDiscordMessage, _options?: DiscordSendOptions) {
    const content = message.content ?? '';
    this.sent.push(content);
    this.controller.abort();

    return {
      messageId: `abort-after-first-${this.sent.length}`,
      ok: true,
      response: 'ok',
      statusCode: 200,
      threadId: message.threadId,
      warnings: [],
    };
  }
}

function createRecordingTransportFactory(
  overrides: Partial<Pick<DiscordTransportFactory, 'kind' | 'ownsResources'>> & { responsePrefix?: string } = {},
): DiscordTransportFactory {
  return {
    create: async () => new RecordingTransport(overrides.responsePrefix ?? 'message'),
    kind: overrides.kind ?? 'recording-transport',
    ownsResources: overrides.ownsResources ?? true,
  };
}

function moduleProviders(moduleType: Constructor): Provider[] {
  const metadata = getModuleMetadata(moduleType);

  if (!metadata || !Array.isArray(metadata.providers)) {
    throw new Error('DiscordModule did not register providers metadata.');
  }

  return metadata.providers as Provider[];
}

describe('DiscordModule', () => {
  beforeEach(() => {
    transportState.closeCalls = 0;
    transportState.sent.length = 0;
    transportState.sequence = 0;
    transportState.verifyCalls = 0;
  });

  it.each(['success', 'renderer-rejection', 'transport-rejection'] as const)(
    'drains notifications dispatch through the real graph before app.close when delivery ends in %s',
    async (outcome) => {
      const failure = new Error(`${outcome} failure`);
      const events: string[] = [];
      let releaseRendering = (): void => {
        throw new Error('Rendering resolver was not initialized.');
      };
      let releaseDelivery = (): void => {
        throw new Error('Delivery resolver was not initialized.');
      };
      let reportRenderingStarted = (): void => {
        throw new Error('Rendering-start resolver was not initialized.');
      };
      let reportDeliveryStarted = (): void => {
        throw new Error('Delivery-start resolver was not initialized.');
      };
      let reportShutdownStarted = (): void => {
        throw new Error('Shutdown-start resolver was not initialized.');
      };
      const rendering = new Promise<void>((resolve) => {
        releaseRendering = resolve;
      });
      const delivery = new Promise<void>((resolve) => {
        releaseDelivery = resolve;
      });
      const renderingStarted = new Promise<void>((resolve) => {
        reportRenderingStarted = resolve;
      });
      const deliveryStarted = new Promise<void>((resolve) => {
        reportDeliveryStarted = resolve;
      });
      const shutdownStarted = new Promise<void>((resolve) => {
        reportShutdownStarted = resolve;
      });
      const close = vi.fn(async () => {
        expect(events).toEqual(
          outcome === 'renderer-rejection'
            ? ['render-start', 'render-end']
            : ['render-start', 'render-end', 'send-start', 'send-end'],
        );
        events.push('close');
      });
      class AppModule {}
      defineModule(AppModule, {
        imports: [
          DiscordModule.forRoot({
            renderer: {
              async render() {
                events.push('render-start');
                reportRenderingStarted();
                await rendering;
                events.push('render-end');
                if (outcome === 'renderer-rejection') {
                  throw failure;
                }
                return { content: 'Rendered notification' };
              },
            },
            transport: {
              create: async () => ({
                close,
                async send() {
                  events.push('send-start');
                  reportDeliveryStarted();
                  await delivery;
                  events.push('send-end');
                  if (outcome === 'transport-rejection') {
                    throw failure;
                  }
                  return { messageId: 'graph-drained', ok: true };
                },
              }),
            },
          }),
          NotificationsModule.forRootAsync({
            inject: [DISCORD_CHANNEL],
            useFactory: (channel: unknown) => {
              if (!(channel instanceof DiscordChannel)) {
                throw new Error('DiscordChannel was not resolved.');
              }
              return { channels: [channel] };
            },
          }),
        ],
      });
      const app = await FluoFactory.create(AppModule);
      const notifications = await app.container.resolve(NotificationsService);
      const service = await app.container.resolve(DiscordService);
      const originalShutdown = service.onApplicationShutdown.bind(service);
      vi.spyOn(service, 'onApplicationShutdown').mockImplementation(() => {
        const shutdown = originalShutdown();
        reportShutdownStarted();
        return shutdown;
      });
      const dispatch = notifications.dispatch({ channel: 'discord', payload: {}, template: 'deploy.finished' });
      const dispatchResult =
        outcome === 'success'
          ? expect(dispatch).resolves.toMatchObject({ deliveryId: 'graph-drained', status: 'delivered' })
          : expect(dispatch).rejects.toBe(failure);
      let shutdown: Promise<void> | undefined;

      try {
        await renderingStarted;
        shutdown = app.close();
        await shutdownStarted;

        await expect(
          notifications.dispatch({ channel: 'discord', payload: { content: 'too late' } }),
        ).rejects.toBeInstanceOf(DiscordTransportError);
        expect(events).toEqual(['render-start']);
        expect(close).not.toHaveBeenCalled();
        releaseRendering();
        if (outcome !== 'renderer-rejection') {
          await deliveryStarted;
          expect(close).not.toHaveBeenCalled();
          releaseDelivery();
        }

        await dispatchResult;
        await expect(shutdown).resolves.toBeUndefined();
        expect(close).toHaveBeenCalledOnce();
        expect(events.at(-1)).toBe('close');
      } finally {
        releaseRendering();
        releaseDelivery();
        await Promise.allSettled([dispatch, dispatchResult, shutdown]);
        await app.close();
      }
    },
    5_000,
  );

  it('exposes default-global Discord providers across a real module graph for notifications', async () => {
    @Inject(DiscordService)
    class DiscordVisibilityConsumer {
      constructor(readonly discord: DiscordService) {}
    }

    class DiscordOwnerModule {}
    defineModule(DiscordOwnerModule, {
      imports: [
        DiscordModule.forRoot({
          defaultThreadId: 'thread-ops',
          notifications: { channel: 'alerts' },
          transport: createRecordingTransportFactory({ responsePrefix: 'graph' }),
        }),
      ],
    });

    class NotificationsOwnerModule {}
    defineModule(NotificationsOwnerModule, {
      imports: [
        NotificationsModule.forRootAsync({
          inject: [DISCORD_CHANNEL],
          useFactory: (channel: unknown) => ({
            channels: [channel as DiscordChannel],
          }),
        }),
      ],
      providers: [DiscordVisibilityConsumer],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [DiscordOwnerModule, NotificationsOwnerModule],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const consumer = await app.container.resolve(DiscordVisibilityConsumer);
      const notifications = await app.container.resolve(NotificationsService);
      const result = await notifications.dispatch({
        channel: 'alerts',
        payload: { content: 'Global graph delivery' },
        recipients: ['thread-release'],
      });

      expect(consumer.discord).toBeInstanceOf(DiscordService);
      expect(result).toMatchObject({
        channel: 'alerts',
        deliveryId: 'graph-1',
        status: 'delivered',
      });
      expect(transportState.sent[0]).toMatchObject({
        content: 'Global graph delivery',
        threadId: 'thread-release',
      });
    } finally {
      await app.close();
    }
  });

  it('keeps global=false Discord providers local to explicit importers in a real module graph', async () => {
    @Inject(DiscordService)
    class LocalDiscordConsumer {
      constructor(readonly discord: DiscordService) {}
    }

    class LocalDiscordFeatureModule {}
    defineModule(LocalDiscordFeatureModule, {
      imports: [
        DiscordModule.forRoot({
          defaultThreadId: 'thread-local',
          global: false,
          transport: createRecordingTransportFactory({ responsePrefix: 'local-graph' }),
        }),
      ],
      providers: [LocalDiscordConsumer],
    });

    class LocalAppModule {}
    defineModule(LocalAppModule, {
      imports: [LocalDiscordFeatureModule],
    });

    const localApp = await FluoFactory.create(LocalAppModule);

    try {
      const consumer = await localApp.container.resolve(LocalDiscordConsumer);

      expect(consumer.discord).toBeInstanceOf(DiscordService);
      await expect(consumer.discord.send({ content: 'Local graph delivery' })).resolves.toMatchObject({
        threadId: 'thread-local',
      });
    } finally {
      await localApp.close();
    }

    @Inject(DiscordService)
    class HiddenDiscordConsumer {
      constructor(readonly discord: DiscordService) {}
    }

    class HiddenDiscordOwnerModule {}
    defineModule(HiddenDiscordOwnerModule, {
      imports: [
        DiscordModule.forRoot({
          defaultThreadId: 'thread-hidden',
          global: false,
          transport: createRecordingTransportFactory({ responsePrefix: 'hidden-graph' }),
        }),
      ],
    });

    class HiddenConsumerModule {}
    defineModule(HiddenConsumerModule, {
      providers: [HiddenDiscordConsumer],
    });

    class HiddenAppModule {}
    defineModule(HiddenAppModule, {
      imports: [HiddenDiscordOwnerModule, HiddenConsumerModule],
    });

    await expect(FluoFactory.create(HiddenAppModule)).rejects.toThrow(
      /not visible through a global module|DiscordService/,
    );
  });

  it('registers sync providers and delivers Discord messages through an injected transport factory', async () => {
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      defaultThreadId: 'thread-ops',
      transport: createRecordingTransportFactory(),
      verifyOnModuleInit: true,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await service.send({
      content: 'Deploy finished.',
    });

    expect(result).toMatchObject({
      messageId: 'message-1',
      ok: true,
      threadId: 'thread-ops',
    });
    expect(transportState.verifyCalls).toBe(1);
    expect(transportState.sent[0]).toMatchObject({
      content: 'Deploy finished.',
      threadId: 'thread-ops',
    });

    await service.onApplicationShutdown();
    expect(transportState.closeCalls).toBe(1);
  });

  it('skips bootstrap verification when verifyOnModuleInit is true but the transport has no verifier', async () => {
    const sent: NormalizedDiscordMessage[] = [];
    const transport = {
      async send(message: NormalizedDiscordMessage) {
        sent.push(message);

        return {
          messageId: 'no-verify-1',
          ok: true,
          response: 'ok',
          statusCode: 200,
          threadId: message.threadId,
          warnings: [],
        };
      },
    } satisfies DiscordTransport;
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      defaultThreadId: 'thread-no-verify',
      transport,
      verifyOnModuleInit: true,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await service.send({ content: 'Capability-based verification' });

    expect(result).toMatchObject({
      messageId: 'no-verify-1',
      ok: true,
      threadId: 'thread-no-verify',
    });
    expect('verify' in transport).toBe(false);
    expect(sent).toEqual([
      expect.objectContaining({
        content: 'Capability-based verification',
        threadId: 'thread-no-verify',
      }),
    ]);
  });

  it('resolves async options once and exposes the service and channel token', async () => {
    const DISCORD_CONFIG = Symbol('discord-config');
    const factoryCalls: string[] = [];
    const container = new Container();
    const moduleType = DiscordModule.forRootAsync({
      inject: [DISCORD_CONFIG],
      useFactory: async (...deps: unknown[]) => {
        const [threadId] = deps;

        if (typeof threadId !== 'string') {
          throw new Error('default thread id must be a string');
        }

        factoryCalls.push(threadId);

        return {
          defaultThreadId: threadId,
          notifications: { channel: 'alerts' },
          transport: createRecordingTransportFactory({ kind: `factory:${threadId}`, responsePrefix: 'async' }),
        };
      },
    });

    container.register(
      { provide: DISCORD_CONFIG as Token<string>, useValue: 'thread-release' },
      ...moduleProviders(moduleType),
    );

    const service = await container.resolve(DiscordService);
    const channel = await container.resolve(DiscordChannel);
    await service.onModuleInit();

    const result = await service.send({ content: 'Shipped' });

    expect(result.messageId).toBe('async-1');
    expect(result.threadId).toBe('thread-release');
    expect(channel.channel).toBe('alerts');
    expect(factoryCalls).toEqual(['thread-release']);
  });

  it('resolves async options and transport factories independently for each container that reuses one module definition', async () => {
    const DISCORD_CONFIG = Symbol('isolated-discord-config');
    const factoryCalls: string[] = [];
    const transportCreations: string[] = [];
    const moduleType = DiscordModule.forRootAsync({
      inject: [DISCORD_CONFIG],
      useFactory: async (...deps: unknown[]) => {
        const [defaultThreadId] = deps;

        if (typeof defaultThreadId !== 'string') {
          throw new Error('default thread id must be a string');
        }

        factoryCalls.push(defaultThreadId);

        return {
          defaultThreadId,
          transport: {
            create: async () => {
              transportCreations.push(defaultThreadId);
              return new RecordingTransport(defaultThreadId);
            },
            kind: `factory:${defaultThreadId}`,
          },
        };
      },
    });
    const firstContainer = new Container();
    const secondContainer = new Container();

    firstContainer.register(
      { provide: DISCORD_CONFIG as Token<string>, useValue: 'thread-first' },
      ...moduleProviders(moduleType),
    );
    secondContainer.register(
      { provide: DISCORD_CONFIG as Token<string>, useValue: 'thread-second' },
      ...moduleProviders(moduleType),
    );

    const firstService = await firstContainer.resolve(DiscordService);
    const secondService = await secondContainer.resolve(DiscordService);
    await firstService.onModuleInit();
    await secondService.onModuleInit();

    await expect(firstService.send({ content: 'First app' })).resolves.toMatchObject({ threadId: 'thread-first' });
    await expect(secondService.send({ content: 'Second app' })).resolves.toMatchObject({ threadId: 'thread-second' });
    expect(factoryCalls).toEqual(['thread-first', 'thread-second']);
    expect(transportCreations).toEqual(['thread-first', 'thread-second']);
    expect(transportState.sent).toMatchObject([
      { content: 'First app', threadId: 'thread-first' },
      { content: 'Second app', threadId: 'thread-second' },
    ]);
  });

  it('does not reuse rejected async options when a later container resolves one module definition', async () => {
    const DISCORD_CONFIG = Symbol('recoverable-discord-config');
    const configurationFailure = new DiscordConfigurationError('Discord config source is unavailable.');
    const factoryCalls: string[] = [];
    const moduleType = DiscordModule.forRootAsync({
      inject: [DISCORD_CONFIG],
      useFactory: async (...deps: unknown[]) => {
        const [defaultThreadId] = deps;

        if (typeof defaultThreadId !== 'string') {
          throw new Error('default thread id must be a string');
        }

        factoryCalls.push(defaultThreadId);

        if (defaultThreadId === 'thread-broken') {
          throw configurationFailure;
        }

        return {
          defaultThreadId,
          transport: createRecordingTransportFactory({ responsePrefix: 'recovered' }),
        };
      },
    });
    const failingContainer = new Container();
    const recoveredContainer = new Container();

    failingContainer.register(
      { provide: DISCORD_CONFIG as Token<string>, useValue: 'thread-broken' },
      ...moduleProviders(moduleType),
    );
    recoveredContainer.register(
      { provide: DISCORD_CONFIG as Token<string>, useValue: 'thread-recovered' },
      ...moduleProviders(moduleType),
    );

    await expect(failingContainer.resolve(DiscordService)).rejects.toThrowError(configurationFailure);

    const recoveredService = await recoveredContainer.resolve(DiscordService);
    await recoveredService.onModuleInit();

    await expect(recoveredService.send({ content: 'Recovered app' })).resolves.toMatchObject({
      messageId: 'recovered-1',
      threadId: 'thread-recovered',
    });
    expect(factoryCalls).toEqual(['thread-broken', 'thread-recovered']);
  });

  it('wires module-first async Discord and notifications registration through DISCORD_CHANNEL', async () => {
    const DISCORD_CONFIG = Symbol('discord-config');
    const container = new Container();
    const discordModuleType = DiscordModule.forRootAsync({
      inject: [DISCORD_CONFIG],
      useFactory: async (...deps: unknown[]) => {
        const [defaultThreadId] = deps;

        if (typeof defaultThreadId !== 'string') {
          throw new Error('default thread id must be a string');
        }

        return {
          defaultThreadId,
          notifications: { channel: ' alerts ' },
          transport: createRecordingTransportFactory({ responsePrefix: 'integration' }),
        };
      },
    });
    const notificationsModuleType = NotificationsModule.forRootAsync({
      inject: [DISCORD_CHANNEL],
      useFactory: async (...deps: unknown[]) => {
        const [channel] = deps;

        return {
          channels: [channel as DiscordChannel],
        };
      },
    });

    container.register(
      { provide: DISCORD_CONFIG as Token<string>, useValue: ' thread-release ' },
      ...moduleProviders(discordModuleType),
      ...moduleProviders(notificationsModuleType),
    );

    const notifications = await container.resolve(NotificationsService);
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await notifications.dispatch({
      channel: 'alerts',
      metadata: { source: 'ci' },
      payload: {
        content: 'Async integration ready',
        metadata: { correlationId: 'deploy-1' },
      },
    });

    expect(result).toMatchObject({
      channel: 'alerts',
      deliveryId: 'integration-1',
      status: 'delivered',
    });
    expect(transportState.sent[0]).toMatchObject({
      content: 'Async integration ready',
      metadata: {
        correlationId: 'deploy-1',
        source: 'ci',
      },
      threadId: 'thread-release',
    });
  });

  it('renders notification templates and adapts them through DiscordChannel', async () => {
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      renderer: {
        async render(input) {
          return {
            content: `Hello ${String(input.payload.userId)}`,
            embeds: [{ description: `Subject ${String(input.subject)}` }],
          };
        },
      },
      transport: createRecordingTransportFactory({ responsePrefix: 'channel' }),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    const channel = await container.resolve(DiscordChannel);
    await service.onModuleInit();

    const result = await channel.send(
      {
        channel: 'discord',
        payload: { userId: 'user-1' },
        recipients: ['thread-product'],
        subject: 'Welcome',
        template: 'welcome',
      },
      {},
    );

    expect(result.externalId).toBe('channel-1');
    expect(transportState.sent[0]).toMatchObject({
      content: 'Hello user-1',
      threadId: 'thread-product',
    });
    expect(transportState.sent[0]?.embeds).toHaveLength(1);
  });

  it('merges notification metadata with dispatch and subject-template marker precedence', async () => {
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      renderer: {
        async render() {
          return { content: 'Rendered deployment notice' };
        },
      },
      transport: createRecordingTransportFactory({ responsePrefix: 'metadata' }),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await service.sendNotification({
      channel: 'discord',
      metadata: {
        dispatchOnly: 'dispatch',
        shared: 'dispatch',
        subject: 'dispatch-subject',
        template: 'dispatch-template',
      },
      payload: {
        metadata: {
          payloadOnly: 'payload',
          shared: 'payload',
          subject: 'payload-subject',
          template: 'payload-template',
        },
      },
      subject: 'Release subject',
      template: 'release-template',
    });

    expect(result.messageId).toBe('metadata-1');
    expect(transportState.sent[0]?.metadata).toEqual({
      dispatchOnly: 'dispatch',
      payloadOnly: 'payload',
      shared: 'dispatch',
      subject: 'Release subject',
      template: 'release-template',
    });
  });

  it('maps a successful webhook response to a DiscordChannel delivery and externalId', async () => {
    const calls: Array<{ body?: string; input: string; method?: string }> = [];
    const rawResponseBody = '{ "channel_id": "chan-1", "guild_id": "guild-1", "id": "msg-1" }';
    const fetchLike: DiscordFetchLike = async (input, init) => {
      calls.push({ body: init?.body, input, method: init?.method });

      return {
        ok: true,
        status: 200,
        async text() {
          return rawResponseBody;
        },
      };
    };
    const transport = createDiscordWebhookTransport({
      fetch: fetchLike,
      webhookUrl: 'https://discord.com/api/webhooks/123/abc',
    });

    const container = new Container();
    container.register(...moduleProviders(DiscordModule.forRoot({ transport })));
    const service = await container.resolve(DiscordService);
    const channel = await container.resolve(DiscordChannel);
    await service.onModuleInit();

    const result = await channel.send(
      { channel: 'discord', payload: { content: 'Webhook path' }, recipients: ['thread-ops'] },
      {},
    );

    expect(result).toMatchObject({
      externalId: 'msg-1',
      receipt: {
        channelId: 'chan-1',
        guildId: 'guild-1',
        messageId: 'msg-1',
        ok: true,
        response: rawResponseBody,
        statusCode: 200,
        threadId: 'thread-ops',
      },
      status: 'delivered',
    });
    expect(calls).toEqual([
      {
        body: JSON.stringify({ content: 'Webhook path' }),
        input: 'https://discord.com/api/webhooks/123/abc?wait=true&thread_id=thread-ops',
        method: 'POST',
      },
    ]);
  });

  it('rejects a DiscordChannel send cancelled during webhook body reading without delivering or reposting', async () => {
    const controller = new AbortController();
    const reason = new Error('caller cancelled the channel send');
    const fetchLike = vi.fn<DiscordFetchLike>(async (_input, init) => ({
      ok: true,
      status: 200,
      async text() {
        controller.abort(reason);
        init?.signal?.throwIfAborted();
        return '{"id":"msg-1"}';
      },
    }));
    const transport = createDiscordWebhookTransport({
      fetch: fetchLike,
      webhookUrl: 'https://discord.com/api/webhooks/123/abc',
    });
    const container = new Container();
    container.register(...moduleProviders(DiscordModule.forRoot({ transport })));
    const service = await container.resolve(DiscordService);
    const channel = await container.resolve(DiscordChannel);
    await service.onModuleInit();

    await expect(
      channel.send({ channel: 'discord', payload: { content: 'Webhook path' } }, { signal: controller.signal }),
    ).rejects.toBe(reason);
    expect(fetchLike).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ method: 'POST' }));
  });

  it('serializes the documented Discord webhook payload fields through the built-in transport', async () => {
    const calls: Array<{ body?: string; input: string; method?: string }> = [];
    const fetchLike: DiscordFetchLike = async (input, init) => {
      calls.push({ body: init?.body, input, method: init?.method });

      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ id: 'msg-1', thread_id: 'thread-ops' });
        },
      };
    };
    const transport = createDiscordWebhookTransport({
      fetch: fetchLike,
      webhookUrl: 'https://discord.com/api/webhooks/123/abc',
    });

    await transport.send(
      {
        allowedMentions: { parse: ['users'] },
        attachments: [{ id: '0', filename: 'deploy.txt' }],
        avatarUrl: 'https://cdn.example.com/avatar.png',
        components: [{ type: 1 }],
        content: 'Deploy finished',
        embeds: [{ description: 'Build 124 succeeded.' }],
        flags: 4096,
        metadata: { correlationId: 'deploy-1' },
        poll: { question: { text: 'Ship?' } },
        threadId: 'thread-ops',
        threadName: 'Deploy thread',
        tts: true,
        username: 'Deploy Bot',
      },
      {},
    );

    expect(calls).toEqual([
      {
        body: JSON.stringify({
          allowed_mentions: { parse: ['users'] },
          attachments: [{ id: '0', filename: 'deploy.txt' }],
          avatar_url: 'https://cdn.example.com/avatar.png',
          components: [{ type: 1 }],
          content: 'Deploy finished',
          embeds: [{ description: 'Build 124 succeeded.' }],
          flags: 4096,
          poll: { question: { text: 'Ship?' } },
          thread_name: 'Deploy thread',
          tts: true,
          username: 'Deploy Bot',
        }),
        input: 'https://discord.com/api/webhooks/123/abc?wait=true&thread_id=thread-ops',
        method: 'POST',
      },
    ]);
  });

  it('classifies malformed webhook configuration as a configuration error before delivery starts', () => {
    expect(() =>
      createDiscordWebhookTransport({
        fetch: vi.fn<DiscordFetchLike>(),
        webhookUrl: 'not-a-valid-webhook-url',
      }),
    ).toThrowError(new DiscordConfigurationError('Discord webhook transport requires a valid absolute `webhookUrl`.'));
  });

  it('rejects sends before module bootstrap marks the transport ready', async () => {
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      transport: createRecordingTransportFactory(),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);

    await expect(service.send({ content: 'Before bootstrap' })).rejects.toThrowError(
      new DiscordTransportError('Discord transport is not ready for delivery.'),
    );
    expect(transportState.sent).toEqual([]);
  });

  it('rejects sends while module bootstrap is still resolving the transport', async () => {
    const transport = new PassiveTransport();
    let resolveTransport: (transport: DiscordTransport) => void = () => {};
    const transportPromise = new Promise<DiscordTransport>((resolve) => {
      resolveTransport = resolve;
    });
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      transport: {
        create: () => transportPromise,
        kind: 'deferred-startup-factory',
        ownsResources: true,
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    const startup = service.onModuleInit();

    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: { lifecycleState: 'starting' },
      readiness: {
        reason: 'Discord transport is still starting.',
        status: 'degraded',
      },
    });
    await expect(service.send({ content: 'During startup' })).rejects.toThrowError(
      new DiscordTransportError('Discord transport is not ready for delivery.'),
    );
    expect(transport.sent).toEqual([]);

    resolveTransport(transport);
    await startup;
    await service.onApplicationShutdown();

    expect(transport.closeCalls).toBe(1);
    expect(transport.sent).toEqual([]);
  });

  it('accepts poll-only Discord payloads documented by the notifications contract', async () => {
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      transport: createRecordingTransportFactory({ responsePrefix: 'poll' }),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await service.sendNotification({
      channel: 'discord',
      payload: {
        poll: { question: { text: 'Ship?' } },
      },
    });

    expect(result.messageId).toBe('poll-1');
    expect(transportState.sent[0]).toMatchObject({
      poll: { question: { text: 'Ship?' } },
    });
  });

  it('rejects multi-recipient notification fan-out inside one Discord dispatch', async () => {
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      transport: createRecordingTransportFactory(),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    await expect(
      service.sendNotification({
        channel: 'discord',
        payload: { content: 'Fan-out not allowed' },
        recipients: ['thread-eng', 'thread-ops'],
      }),
    ).rejects.toThrowError(
      new DiscordMessageValidationError(
        'Discord notifications accept exactly one target thread per dispatch. Use `sendMany(...)` for fan-out delivery.',
      ),
    );
  });

  it('uses the envelope recipient over the default thread for notification routing', async () => {
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      defaultThreadId: 'thread-default',
      transport: createRecordingTransportFactory({ responsePrefix: 'route' }),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await service.sendNotification({
      channel: 'discord',
      payload: { content: 'Route precedence' },
      recipients: ['thread-recipient'],
    });

    expect(result).toMatchObject({ messageId: 'route-1', threadId: 'thread-recipient' });
    expect(transportState.sent[0]).toMatchObject({
      content: 'Route precedence',
      threadId: 'thread-recipient',
    });
  });

  it('waits for each sendMany delivery to settle before starting the next message', async () => {
    const transport = new DeferredFirstSendDiscordTransport();
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      defaultThreadId: 'thread-ops',
      transport,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const batch = service.sendMany([{ content: 'one' }, { content: 'two' }, { content: 'three' }]);
    await transport.firstSendStarted;

    expect(transport.sent).toEqual(['one']);

    transport.releaseFirstSend();

    const result = await batch;

    expect(result).toMatchObject({ failed: 0, succeeded: 3 });
    expect(result.results.map((entry) => entry.messageId)).toEqual(['deferred-1', 'deferred-2', 'deferred-3']);
    expect(transport.sent).toEqual(['one', 'two', 'three']);
  });

  it('stops sendMany at the first provider error by default', async () => {
    const transport = new SelectiveFailureDiscordTransport();
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      defaultThreadId: 'thread-ops',
      transport,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    await expect(
      service.sendMany([{ content: 'ok-1' }, { content: 'fail-2' }, { content: 'ok-3' }]),
    ).rejects.toThrowError('provider rejected fail-2');
    expect(transport.sent).toEqual(['ok-1', 'fail-2']);
  });

  it('collects sendMany failures when continueOnError is enabled', async () => {
    const transport = new SelectiveFailureDiscordTransport();
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      defaultThreadId: 'thread-ops',
      transport,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await service.sendMany([{ content: 'ok-1' }, { content: 'fail-2' }, { content: 'ok-3' }], {
      continueOnError: true,
    });

    expect(result).toMatchObject({ failed: 1, succeeded: 2 });
    expect(result.failures[0]?.error).toMatchObject({ message: 'provider rejected fail-2' });
    expect(result.results.map((entry) => entry.messageId)).toEqual(['selective-1', 'selective-3']);
    expect(transport.sent).toEqual(['ok-1', 'fail-2', 'ok-3']);
  });

  it.each([undefined, false])(
    'sendMany stops after an unsuccessful receipt when continueOnError is %s',
    async (continueOnError) => {
      const send = vi
        .fn<DiscordTransport['send']>()
        .mockResolvedValueOnce({ ok: false, response: 'private provider details' })
        .mockResolvedValueOnce({ messageId: 'success-2', ok: true });
      const container = new Container();
      const moduleType = DiscordModule.forRoot({ transport: { send } });
      container.register(...moduleProviders(moduleType));
      const service = await container.resolve(DiscordService);
      await service.onModuleInit();

      await expect(
        service.sendMany([{ content: 'Denied' }, { content: 'Later' }], { continueOnError }),
      ).rejects.toThrowError(new DiscordTransportError('Discord transport reported an unsuccessful delivery.'));
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it('sendMany records an unsuccessful receipt and continues when continueOnError is true', async () => {
    const send = vi
      .fn<DiscordTransport['send']>()
      .mockResolvedValueOnce({ ok: false, response: 'private provider details' })
      .mockResolvedValueOnce({ messageId: 'success-2', ok: true });
    const messages = [{ content: 'Denied' }, { content: 'Later' }];
    const container = new Container();
    const moduleType = DiscordModule.forRoot({ transport: { send } });
    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await service.sendMany(messages, { continueOnError: true });

    expect(result).toEqual({
      failed: 1,
      failures: [
        {
          error: expect.any(DiscordTransportError),
          message: messages[0],
        },
      ],
      results: [expect.objectContaining({ messageId: 'success-2', ok: true })],
      succeeded: 1,
    });
    expect(result.failures[0]?.error.message).toBe('Discord transport reported an unsuccessful delivery.');
    expect(send.mock.calls.map(([message]) => message.content)).toEqual(['Denied', 'Later']);
  });

  it('send preserves an unsuccessful transport receipt', async () => {
    const container = new Container();
    const moduleType = DiscordModule.forRoot({ transport: new UnsuccessfulTransport() });
    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await service.send({ content: 'Denied' });

    expect(result).toMatchObject({ ok: false, response: 'denied', statusCode: 200 });
  });

  it('sendMany counts a receipt without ok as a normalized success', async () => {
    const send = vi.fn<DiscordTransport['send']>().mockResolvedValue({ messageId: 'implicit-success' });
    const container = new Container();
    const moduleType = DiscordModule.forRoot({ transport: { send } });
    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await service.sendMany([{ content: 'Delivered' }]);

    expect(result).toEqual({
      failed: 0,
      failures: [],
      results: [expect.objectContaining({ messageId: 'implicit-success', ok: true })],
      succeeded: 1,
    });
  });

  it('propagates sendMany abort signals between sequential Discord deliveries', async () => {
    const controller = new AbortController();
    const transport = new AbortAfterFirstDiscordTransport(controller);
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      defaultThreadId: 'thread-ops',
      transport,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await service.sendMany([{ content: 'ok-1' }, { content: 'aborted-2' }, { content: 'aborted-3' }], {
      continueOnError: true,
      signal: controller.signal,
    });

    expect(result).toMatchObject({ failed: 2, succeeded: 1 });
    expect(result.results[0]?.messageId).toBe('abort-after-first-1');
    expect(result.failures.map((entry) => entry.error)).toEqual([
      expect.objectContaining({ message: 'Discord delivery was aborted.', name: 'AbortError' }),
      expect.objectContaining({ message: 'Discord delivery was aborted.', name: 'AbortError' }),
    ]);
    expect(transport.sent).toEqual(['ok-1']);
  });

  it('surfaces an unsuccessful transport receipt as a notifications channel failure', async () => {
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      transport: new UnsuccessfulTransport(),
    });

    container.register(...moduleProviders(moduleType));
    const channel = await container.resolve(DiscordChannel);
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    await expect(
      channel.send(
        {
          channel: 'discord',
          payload: { content: 'Denied' },
          recipients: ['thread-ops'],
        },
        {},
      ),
    ).rejects.toThrowError(new DiscordTransportError('Discord transport reported an unsuccessful delivery.'));
  });

  it('sanitizes transport-level webhook exception errors after bounded retries', async () => {
    vi.useFakeTimers();

    try {
      const fetchLike = vi.fn<DiscordFetchLike>().mockRejectedValue(new Error('socket reset with secret token'));
      const transport = createDiscordWebhookTransport({
        fetch: fetchLike,
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      });

      const pending = transport.send(
        { attachments: [], components: [], content: 'Retry exception failure', embeds: [], threadId: 'thread-ops' },
        {},
      );
      const expectation = expect(pending).rejects.toThrowError(
        new DiscordTransportError(
          'Discord webhook delivery failed after 3 attempt(s). Upstream response details were omitted from the caller-visible error.',
        ),
      );
      await vi.runAllTimersAsync();

      await expectation;
      expect(fetchLike).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('accepts custom provider-backed transports without bootstrap verification', async () => {
    const transport = new PassiveTransport();
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      defaultThreadId: 'thread-provider',
      transport,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const result = await service.send({ content: 'Provider transport' });

    expect(result.ok).toBe(true);
    expect(result.threadId).toBe('thread-provider');
    expect(transport.sent).toEqual(['Provider transport']);
    expect(transport.verifyCalls).toBe(0);
  });

  it.each(
    (['forRoot', 'forRootAsync'] as const).flatMap((registration) =>
      [
        {},
        { create: false },
        { create: undefined },
        { create: null },
        { create: 'not-a-factory' },
        { create: 42 },
        { create: {} },
      ].map((fields) => ({ fields, registration })),
    ),
  )(
    '$registration preserves direct transport ownership with non-callable create: $fields',
    async ({ fields, registration }) => {
      const transport = Object.assign(new PassiveTransport(), fields, {
        kind: 'misleading-factory',
        ownsResources: true,
      });
      const container = new Container();
      const options = {
        defaultThreadId: 'thread-owned-by-app',
        transport,
        verifyOnModuleInit: true,
      };
      const moduleType =
        registration === 'forRoot'
          ? DiscordModule.forRoot(options)
          : DiscordModule.forRootAsync({ useFactory: async () => options });

      container.register(...moduleProviders(moduleType));
      const service = await container.resolve(DiscordService);

      await service.onModuleInit();
      expect(service.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          lifecycleState: 'ready',
          transportKind: 'custom-instance',
          verifiedOnModuleInit: true,
        },
        ownership: {
          externallyManaged: true,
          ownsResources: false,
        },
        readiness: { critical: true, status: 'ready' },
      });

      await service.send({ content: 'App-owned transport' });
      await service.onApplicationShutdown();

      expect(transport.sent).toEqual(['App-owned transport']);
      expect(transport.closeCalls).toBe(0);
      expect(transport.verifyCalls).toBe(1);
      expect(service.createPlatformStatusSnapshot()).toMatchObject({
        details: { lifecycleState: 'stopped' },
        ownership: {
          externallyManaged: true,
          ownsResources: false,
        },
        readiness: {
          reason: 'Discord transport is shutting down or already stopped.',
          status: 'not-ready',
        },
      });

      await expect(service.send({ content: 'After shutdown' })).rejects.toThrowError(
        new DiscordTransportError('Discord transport is shutting down or already stopped.'),
      );
      expect(transport.sent).toEqual(['App-owned transport']);
    },
  );

  it.each(
    (['forRoot', 'forRootAsync'] as const).flatMap((registration) =>
      [
        { metadata: {}, expectedKind: 'custom-factory', expectedOwnership: true },
        {
          metadata: { kind: ' receiver-factory ', ownsResources: false },
          expectedKind: 'receiver-factory',
          expectedOwnership: false,
        },
        { metadata: { kind: '   ', ownsResources: true }, expectedKind: 'custom-factory', expectedOwnership: true },
      ].map((entry) => ({ ...entry, registration })),
    ),
  )(
    '$registration prefers callable create over send with factory metadata: $metadata',
    async ({ metadata, expectedKind, expectedOwnership, registration }) => {
      const created = new PassiveTransport();
      const create = vi.fn(function (this: { created: DiscordTransport }) {
        return this.created;
      });
      const factory = Object.assign(new PassiveTransport(), { create, created }, metadata);
      const options = { transport: factory };
      const moduleType =
        registration === 'forRoot'
          ? DiscordModule.forRoot(options)
          : DiscordModule.forRootAsync({ useFactory: async () => options });
      const container = new Container();
      container.register(...moduleProviders(moduleType));
      const service = await container.resolve(DiscordService);

      await service.onModuleInit();
      await service.send({ content: 'Factory-created transport' });

      expect(create).toHaveBeenCalledOnce();
      expect(create.mock.contexts).toEqual([factory]);
      expect(factory.sent).toEqual([]);
      expect(created.sent).toEqual(['Factory-created transport']);
      expect(service.createPlatformStatusSnapshot()).toMatchObject({
        details: { lifecycleState: 'ready', transportKind: expectedKind },
        ownership: { externallyManaged: !expectedOwnership, ownsResources: expectedOwnership },
        readiness: { status: 'ready' },
      });

      await service.onApplicationShutdown();

      expect(created.closeCalls).toBe(expectedOwnership ? 1 : 0);
      expect(factory.closeCalls).toBe(0);
      expect(service.createPlatformStatusSnapshot()).toMatchObject({
        details: { lifecycleState: 'stopped' },
        readiness: { status: 'not-ready' },
      });
    },
  );

  it('rejects sends while a concurrent shutdown is still closing the transport', async () => {
    const transport = new DeferredCloseTransport();
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      transport: {
        create: async () => transport,
        kind: 'deferred-close-factory',
        ownsResources: true,
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    const shutdown = service.onApplicationShutdown();

    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: { lifecycleState: 'stopping' },
      readiness: {
        reason: 'Discord transport is shutting down or already stopped.',
        status: 'not-ready',
      },
    });
    await expect(service.send({ content: 'During shutdown' })).rejects.toThrowError(
      new DiscordTransportError('Discord transport is shutting down or already stopped.'),
    );

    transport.finishClose();
    await shutdown;

    expect(transport.closeCalls).toBe(1);
    expect(transport.sent).toEqual([]);
  });

  it('keeps shutdown state when startup resolves after shutdown begins', async () => {
    const transport = new PassiveTransport();
    let resolveTransport: (transport: DiscordTransport) => void = () => {};
    const transportPromise = new Promise<DiscordTransport>((resolve) => {
      resolveTransport = resolve;
    });
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      transport: {
        create: () => transportPromise,
        kind: 'deferred-factory',
        ownsResources: true,
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    const startup = service.onModuleInit();
    const shutdown = service.onApplicationShutdown();

    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: { lifecycleState: 'stopping' },
      readiness: {
        reason: 'Discord transport is shutting down or already stopped.',
        status: 'not-ready',
      },
    });

    resolveTransport(transport);

    await expect(startup).resolves.toBeUndefined();
    await shutdown;

    expect(transport.closeCalls).toBe(1);
    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: { lifecycleState: 'stopped' },
      readiness: {
        reason: 'Discord transport is shutting down or already stopped.',
        status: 'not-ready',
      },
    });
    await expect(service.send({ content: 'After shutdown' })).rejects.toThrowError(
      new DiscordTransportError('Discord transport is shutting down or already stopped.'),
    );
    expect(transport.sent).toEqual([]);
  });

  it('closes a factory-owned transport exactly once across repeated shutdown hooks', async () => {
    const transport = new PassiveTransport();
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      transport: {
        create: async () => transport,
        kind: 'owned-factory',
        ownsResources: true,
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    await Promise.all([service.onApplicationShutdown(), service.onApplicationShutdown()]);
    await service.onApplicationShutdown();

    expect(transport.closeCalls).toBe(1);
    await expect(service.send({ content: 'After shutdown' })).rejects.toThrowError(
      new DiscordTransportError('Discord transport is shutting down or already stopped.'),
    );
    expect(transport.sent).toEqual([]);
  });

  it('preserves the cause when bootstrap verification fails', async () => {
    const cause = new Error('webhook credentials revoked');
    const close = vi.fn(async () => undefined);
    const transport: DiscordTransport = {
      close,
      async send() {
        return { ok: true, warnings: [] };
      },
      async verify() {
        throw cause;
      },
    };
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      transport,
      verifyOnModuleInit: true,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);

    await expect(service.onModuleInit()).rejects.toMatchObject({
      cause,
      message: 'Discord transport failed to initialize.',
    });
    expect(close).not.toHaveBeenCalled();

    await expect(service.send({ content: 'After failed bootstrap' })).rejects.toThrowError(
      new DiscordTransportError('Discord transport failed to initialize.'),
    );

    await service.onApplicationShutdown();
    expect(close).not.toHaveBeenCalled();
  });

  it('reports shutdown cleanup failures separately from failed bootstrap diagnostics', async () => {
    const closeFailure = new Error('webhook close failed');
    const transport = new FailingCloseTransport(closeFailure);
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      transport: {
        create: async () => transport,
        kind: 'failing-close-factory',
        ownsResources: true,
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    await expect(service.onApplicationShutdown()).rejects.toMatchObject({
      cause: closeFailure,
      message: 'Discord transport failed to close cleanly.',
    });
    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        lifecycleFailurePhase: 'shutdown-cleanup',
        lifecycleState: 'failed',
      },
      health: {
        reason: 'Discord transport failed during shutdown cleanup.',
        status: 'unhealthy',
      },
      readiness: {
        reason: 'Discord transport failed during shutdown cleanup.',
        status: 'not-ready',
      },
    });
    await expect(service.send({ content: 'After failed shutdown cleanup' })).rejects.toThrowError(
      new DiscordTransportError('Discord transport failed during shutdown cleanup.'),
    );
    expect(transport.closeCalls).toBe(1);
    expect(transport.sent).toEqual([]);
  });

  it('rejects aborted notification sends before rendering templates', async () => {
    const render = vi.fn().mockResolvedValue({ content: 'Rendered' });
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      renderer: { render },
      transport: createRecordingTransportFactory(),
    });
    const controller = new AbortController();
    controller.abort();

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);

    await expect(
      service.sendNotification(
        {
          channel: 'discord',
          payload: {},
          template: 'welcome',
        },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({
      message: 'Discord delivery was aborted.',
      name: 'AbortError',
    });
    expect(render).not.toHaveBeenCalled();
  });

  it('rechecks cancellation after asynchronous template rendering before invoking a transport that ignores aborted signals', async () => {
    const controller = new AbortController();
    let providerCalls = 0;
    const transport = {
      async send(message: NormalizedDiscordMessage) {
        providerCalls += 1;

        return {
          messageId: 'ignored-abort-1',
          ok: true,
          response: 'ok',
          statusCode: 200,
          threadId: message.threadId,
          warnings: [],
        };
      },
    } satisfies DiscordTransport;
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      renderer: {
        async render() {
          await Promise.resolve();
          controller.abort();

          return { content: 'Rendered after cancellation' };
        },
      },
      transport,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    await service.onModuleInit();

    await expect(
      service.sendNotification(
        {
          channel: 'discord',
          payload: {},
          template: 'welcome',
        },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({
      message: 'Discord delivery was aborted.',
      name: 'AbortError',
    });
    expect(providerCalls).toBe(0);
  });

  it('normalizes blank-only defaultThreadId and notifications channel to documented defaults', async () => {
    const transport = new PassiveTransport();
    const container = new Container();
    const moduleType = DiscordModule.forRoot({
      defaultThreadId: '   ',
      notifications: { channel: ' \t ' },
      transport,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(DiscordService);
    const channel = await container.resolve(DiscordChannel);
    await service.onModuleInit();

    const result = await service.send({ content: 'No default thread' });

    expect(result.threadId).toBeUndefined();
    expect(channel.channel).toBe('discord');
    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        channelName: 'discord',
        defaultThreadConfigured: false,
      },
    });
    expect(transport.sent).toEqual(['No default thread']);
  });

  it('rejects module registration without an explicit transport contract', () => {
    expect(() =>
      DiscordModule.forRoot({
        defaultThreadId: 'thread-ops',
      } as never),
    ).toThrowError(new DiscordConfigurationError('DiscordModule requires an explicit `transport` to be configured.'));
  });
});
