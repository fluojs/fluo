import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Constructor, Token } from '@fluojs/core';
import { ensureMetadataSymbol, getModuleMetadata } from '@fluojs/core/internal';
import { Container, type Provider } from '@fluojs/di';
import { NotificationsModule, NotificationsService, type NotificationLifecycleEvent } from '@fluojs/notifications';
import type { Queue } from '@fluojs/queue';

interface MockQueueJob {
  attemptsMade: number;
  data: Record<string, unknown>;
  id?: string;
  opts: {
    attempts?: number;
    backoff?: { delay?: number; type?: 'fixed' | 'exponential' };
  };
}

type FailedListener = (job: MockQueueJob | undefined, error: Error) => void;

const transportState = vi.hoisted(() => ({
  closeCalls: 0,
  messageSequence: 0,
  sent: [] as NormalizedEmailMessage[],
  verifyCalls: 0,
}));

const bullmqState = vi.hoisted(() => {
  const queues = new Map<string, { jobs: MockQueueJob[]; name: string }>();
  const workers = new Map<
    string,
    {
      active: Set<Promise<void>>;
      closed: boolean;
      failedListeners: FailedListener[];
      processor: (job: MockQueueJob) => Promise<unknown>;
    }
  >();
  let sequence = 0;

  async function dispatch(name: string, job: MockQueueJob): Promise<void> {
    const worker = workers.get(name);

    if (!worker || worker.closed) {
      return;
    }

    const run = (async () => {
      try {
        await worker.processor(job);
      } catch (error) {
        for (const listener of worker.failedListeners) {
          listener(job, error instanceof Error ? error : new Error('job failed'));
        }
      }
    })();

    worker.active.add(run);

    try {
      await run;
    } finally {
      worker.active.delete(run);
    }
  }

  return {
    clear() {
      queues.clear();
      workers.clear();
      sequence = 0;
    },
    createQueue(name: string) {
      const queue = { jobs: [] as MockQueueJob[], name };
      queues.set(name, queue);
      return queue;
    },
    createWorker(name: string, processor: (job: MockQueueJob) => Promise<unknown>) {
      const worker = {
        active: new Set<Promise<void>>(),
        closed: false,
        failedListeners: [] as FailedListener[],
        processor,
      };

      workers.set(name, worker);
      return worker;
    },
    nextId() {
      sequence += 1;
      return String(sequence);
    },
    queues,
    async dispatch(name: string, job: MockQueueJob) {
      await dispatch(name, job);
    },
  };
});

vi.mock('bullmq', () => ({
  Queue: class MockBullQueue {
    private readonly queue;

    constructor(private readonly name: string) {
      this.queue = bullmqState.createQueue(name);
    }

    async waitUntilReady(): Promise<void> {}

    async add(
      _jobName: string,
      data: Record<string, unknown>,
      opts: MockQueueJob['opts'] = {},
    ): Promise<{ id: string }> {
      const job: MockQueueJob = {
        attemptsMade: 0,
        data,
        id: bullmqState.nextId(),
        opts,
      };

      this.queue.jobs.push(job);
      await bullmqState.dispatch(this.name, job);

      return { id: job.id ?? '' };
    }

    async close(): Promise<void> {
      return undefined;
    }
  },
  Worker: class MockBullWorker {
    private readonly worker;

    constructor(name: string, processor: (job: MockQueueJob) => Promise<unknown>) {
      this.worker = bullmqState.createWorker(name, processor);
    }

    async waitUntilReady(): Promise<void> {}

    on(event: string, listener: FailedListener): this {
      if (event === 'failed') {
        this.worker.failedListeners.push(listener);
      }

      return this;
    }

    async close(): Promise<void> {
      this.worker.closed = true;
      await Promise.allSettled(Array.from(this.worker.active));
    }
  },
}));

import { EmailChannel } from './channel.js';
import { DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS } from './constants.js';
import {
  EmailNotificationQueueJob,
  EmailNotificationsQueueWorker,
  createEmailNotificationsQueueAdapter,
} from './queue.js';
import { EmailModule } from './module.js';
import { EmailService } from './service.js';
import { EMAIL_OPTIONS } from './tokens.js';
import { EmailConfigurationError, EmailLifecycleError, EmailMessageValidationError } from './errors.js';
import type { EmailTransport, EmailTransportFactory, NormalizedEmailMessage } from './types.js';

class PartialDeliveryTransport implements EmailTransport {
  async send(): Promise<{ accepted: string[]; messageId: string; pending: string[]; rejected: string[] }> {
    return {
      accepted: ['accepted@example.com'],
      messageId: 'partial-1',
      pending: ['pending@example.com'],
      rejected: ['rejected@example.com'],
    };
  }
}

class ZeroAcceptedTransport implements EmailTransport {
  async send(): Promise<{ accepted: []; messageId: string; pending: []; rejected: [] }> {
    return {
      accepted: [],
      messageId: 'zero-accepted-1',
      pending: [],
      rejected: [],
    };
  }
}

class RecordingTransport implements EmailTransport {
  constructor(private readonly messagePrefix: string) {}

  async close(): Promise<void> {
    transportState.closeCalls += 1;
  }

  async send(
    message: NormalizedEmailMessage,
  ): Promise<{ accepted: string[]; messageId: string; pending: []; rejected: []; response: string }> {
    transportState.messageSequence += 1;
    transportState.sent.push(message);

    return {
      accepted: message.to.map((entry) => entry.address),
      messageId: `${this.messagePrefix}-${transportState.messageSequence}`,
      pending: [],
      rejected: [],
      response: 'accepted',
    };
  }

  async verify(): Promise<void> {
    transportState.verifyCalls += 1;
  }
}

class PassiveTransport implements EmailTransport {
  readonly sent: string[] = [];

  async send(
    message: NormalizedEmailMessage,
  ): Promise<{ accepted: string[]; messageId: string; pending: []; rejected: [] }> {
    const recipient = message.to[0]?.address ?? '';
    this.sent.push(recipient);

    return {
      accepted: [...this.sent],
      messageId: 'provider-1',
      pending: [],
      rejected: [],
    };
  }
}

class FailingLifecycleTransport implements EmailTransport {
  closeCalls = 0;

  constructor(private readonly failurePoint: 'verify' | 'close') {}

  async close(): Promise<void> {
    this.closeCalls += 1;

    if (this.failurePoint === 'close') {
      throw new Error('provider close failed');
    }
  }

  async send(): Promise<{ accepted: string[]; messageId: string; pending: []; rejected: [] }> {
    return {
      accepted: ['user@example.com'],
      messageId: 'lifecycle-1',
      pending: [],
      rejected: [],
    };
  }

  async verify(): Promise<void> {
    if (this.failurePoint === 'verify') {
      throw new Error('provider verify failed');
    }
  }
}

class SelectiveFailureEmailTransport implements EmailTransport {
  readonly sent: string[] = [];

  async send(
    message: NormalizedEmailMessage,
  ): Promise<{ accepted: string[]; messageId: string; pending: []; rejected: [] }> {
    const subject = message.subject ?? '';
    this.sent.push(subject);

    if (subject.includes('fail')) {
      throw new Error(`provider rejected ${subject}`);
    }

    return {
      accepted: message.to.map((entry) => entry.address),
      messageId: `selective-${this.sent.length}`,
      pending: [],
      rejected: [],
    };
  }
}

class DelayedLifecycleTransport implements EmailTransport {
  closeCalls = 0;
  sendCalls = 0;
  verifyCalls = 0;

  constructor(
    private readonly verifyDelay: Promise<void> | undefined = undefined,
    private readonly sendDelay: Promise<void> | undefined = undefined,
    private readonly onSendStarted: (() => void) | undefined = undefined,
  ) {}

  async close(): Promise<void> {
    this.closeCalls += 1;
  }

  async send(): Promise<{ accepted: string[]; messageId: string; pending: []; rejected: [] }> {
    this.sendCalls += 1;
    this.onSendStarted?.();
    await this.sendDelay;

    return {
      accepted: ['user@example.com'],
      messageId: 'delayed-1',
      pending: [],
      rejected: [],
    };
  }

  async verify(): Promise<void> {
    this.verifyCalls += 1;
    await this.verifyDelay;
  }
}

function createRecordingTransportFactory(
  overrides: Partial<Pick<EmailTransportFactory, 'kind' | 'ownsResources'>> & { messagePrefix?: string } = {},
): EmailTransportFactory {
  return {
    create: async () => new RecordingTransport(overrides.messagePrefix ?? 'message'),
    kind: overrides.kind ?? 'recording-transport',
    ownsResources: overrides.ownsResources ?? true,
  };
}

function moduleProviders(moduleType: Constructor): Provider[] {
  const metadata = getModuleMetadata(moduleType);

  if (!metadata || !Array.isArray(metadata.providers)) {
    throw new Error('EmailModule did not register providers metadata.');
  }

  return metadata.providers as Provider[];
}

describe('EmailModule', () => {
  beforeEach(() => {
    bullmqState.clear();
    transportState.closeCalls = 0;
    transportState.messageSequence = 0;
    transportState.sent.length = 0;
    transportState.verifyCalls = 0;
  });

  it('registers sync providers and delivers email through an injected transport factory', async () => {
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: createRecordingTransportFactory(),
      verifyOnModuleInit: true,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);
    await service.onModuleInit();

    const result = await service.send({
      subject: 'Welcome',
      text: 'Hello from Fluo',
      to: ['user@example.com'],
    });

    expect(result).toMatchObject({
      accepted: ['user@example.com'],
      messageId: 'message-1',
    });
    expect(transportState.verifyCalls).toBe(1);
    expect(transportState.sent[0]).toMatchObject({
      from: { address: 'noreply@example.com' },
      subject: 'Welcome',
      text: 'Hello from Fluo',
    });

    await service.onApplicationShutdown();
    expect(transportState.closeCalls).toBe(1);
  });

  it('defaults module visibility to global and lets async registration opt out', () => {
    const syncMetadata = getModuleMetadata(
      EmailModule.forRoot({
        defaultFrom: 'noreply@example.com',
        transport: createRecordingTransportFactory(),
      }),
    );
    const asyncDefaultMetadata = getModuleMetadata(
      EmailModule.forRootAsync({
        inject: [],
        useFactory: () => ({
          defaultFrom: 'async-global@example.com',
          transport: createRecordingTransportFactory({ messagePrefix: 'async-global' }),
        }),
      }),
    );
    const asyncMetadata = getModuleMetadata(
      EmailModule.forRootAsync({
        global: false,
        inject: [],
        useFactory: () => ({
          defaultFrom: 'async@example.com',
          transport: createRecordingTransportFactory({ messagePrefix: 'async' }),
        }),
      }),
    );

    expect(syncMetadata?.global).toBe(true);
    expect(asyncDefaultMetadata?.global).toBe(true);
    expect(asyncMetadata?.global).toBe(false);
  });

  it('normalizes module registration options before exposing service and channel tokens', async () => {
    const options = {
      defaultFrom: ' noreply@example.com ',
      defaultReplyTo: [{ address: ' reply@example.com ', name: 'Support' }],
      notifications: { channel: ' transactional-email ' },
      transport: createRecordingTransportFactory(),
      verifyOnModuleInit: true,
    };
    const container = new Container();

    container.register(...moduleProviders(EmailModule.forRoot(options)));

    const service = await container.resolve(EmailService);
    const channel = await container.resolve(EmailChannel);

    await service.onModuleInit();

    const result = await service.send({
      subject: 'Module registration',
      text: 'module contract',
      to: ['user@example.com'],
    });

    expect(result.messageId).toBe('message-1');
    expect(channel.channel).toBe('transactional-email');
    expect(transportState.verifyCalls).toBe(1);
    expect(transportState.sent[0]).toMatchObject({
      from: { address: 'noreply@example.com' },
      replyTo: [{ address: 'reply@example.com', name: 'Support' }],
      subject: 'Module registration',
      text: 'module contract',
    });

    await service.onApplicationShutdown();
    expect(transportState.closeCalls).toBe(1);
  });

  it('resolves async options once and exposes the service and channel token', async () => {
    const MAIL_HOST = Symbol('mail-host');
    const factoryCalls: string[] = [];
    const container = new Container();
    const moduleType = EmailModule.forRootAsync({
      inject: [MAIL_HOST],
      useFactory: async (...deps: unknown[]) => {
        const [host] = deps;

        if (typeof host !== 'string') {
          throw new Error('mail host must be a string');
        }

        factoryCalls.push(host);

        return {
          defaultFrom: 'async@example.com',
          notifications: { channel: 'mailer' },
          transport: createRecordingTransportFactory({ kind: `factory:${host}`, messagePrefix: 'async' }),
        };
      },
    });

    container.register({ provide: MAIL_HOST as Token<string>, useValue: 'smtp.local' }, ...moduleProviders(moduleType));

    const service = await container.resolve(EmailService);
    const channel = await container.resolve(EmailChannel);

    const result = await service.send({
      subject: 'Async',
      text: 'factory test',
      to: ['async@example.com'],
    });

    expect(result.messageId).toBe('async-1');
    expect(channel.channel).toBe('mailer');
    expect(factoryCalls).toEqual(['smtp.local']);
  });

  it('resolves async options and transport factories independently for each container that reuses one module definition', async () => {
    const MAIL_CREDENTIAL = Symbol('isolated-email-credential');
    const factoryCalls: string[] = [];
    const transportCreations: string[] = [];
    const moduleType = EmailModule.forRootAsync({
      inject: [MAIL_CREDENTIAL],
      useFactory: async (...deps: unknown[]) => {
        const [credential] = deps;

        if (typeof credential !== 'string') {
          throw new Error('email credential must be a string');
        }

        factoryCalls.push(credential);

        return {
          defaultFrom: credential,
          transport: {
            create: async () => {
              transportCreations.push(credential);
              return new RecordingTransport(credential);
            },
            kind: `factory:${credential}`,
          },
        };
      },
    });
    const firstContainer = new Container();
    const secondContainer = new Container();

    firstContainer.register(
      { provide: MAIL_CREDENTIAL as Token<string>, useValue: 'first@example.com' },
      ...moduleProviders(moduleType),
    );
    secondContainer.register(
      { provide: MAIL_CREDENTIAL as Token<string>, useValue: 'second@example.com' },
      ...moduleProviders(moduleType),
    );

    const firstService = await firstContainer.resolve(EmailService);
    const secondService = await secondContainer.resolve(EmailService);

    await expect(
      firstService.send({ subject: 'First', text: 'first', to: ['recipient@example.com'] }),
    ).resolves.toMatchObject({
      messageId: 'first@example.com-1',
    });
    await expect(
      secondService.send({ subject: 'Second', text: 'second', to: ['recipient@example.com'] }),
    ).resolves.toMatchObject({
      messageId: 'second@example.com-2',
    });
    expect(factoryCalls).toEqual(['first@example.com', 'second@example.com']);
    expect(transportCreations).toEqual(['first@example.com', 'second@example.com']);
    expect(transportState.sent).toMatchObject([
      { from: { address: 'first@example.com' }, subject: 'First' },
      { from: { address: 'second@example.com' }, subject: 'Second' },
    ]);
  });

  it('retries async options resolution after a rejected factory attempt', async () => {
    const MAIL_HOST = Symbol('mail-host');
    let attempts = 0;
    const container = new Container();
    const moduleType = EmailModule.forRootAsync({
      inject: [MAIL_HOST],
      useFactory: async () => {
        attempts += 1;

        if (attempts === 1) {
          throw new Error('temporary configuration lookup failed');
        }

        return {
          defaultFrom: 'retry@example.com',
          transport: createRecordingTransportFactory({ messagePrefix: 'retry' }),
        };
      },
    });

    container.register({ provide: MAIL_HOST as Token<string>, useValue: 'smtp.local' }, ...moduleProviders(moduleType));

    await expect(container.resolve(EMAIL_OPTIONS)).rejects.toThrowError('temporary configuration lookup failed');
    const options = await container.resolve(EMAIL_OPTIONS);
    const service = new EmailService(options as never);
    const result = await service.send({ subject: 'Retry', text: 'ok', to: ['user@example.com'] });

    expect(result.messageId).toBe('retry-1');
    expect(attempts).toBe(2);
  });

  it('renders notification templates and adapts them through EmailChannel', async () => {
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      renderer: {
        async render(input) {
          return {
            subject: `Rendered ${input.template}`,
            text: `Hello ${String(input.payload.templateData?.userId)}`,
          };
        },
      },
      transport: createRecordingTransportFactory({ messagePrefix: 'channel' }),
    });

    container.register(...moduleProviders(moduleType));
    const channel = await container.resolve(EmailChannel);

    const result = await channel.send(
      {
        channel: 'email',
        payload: { templateData: { userId: 'user-1' } },
        recipients: ['user@example.com'],
        template: 'welcome',
      },
      {},
    );

    expect(result.externalId).toBe('channel-1');
    expect(transportState.sent[0]).toMatchObject({
      subject: 'Rendered welcome',
      text: 'Hello user-1',
    });
  });

  it('passes the full notification envelope to renderers and lets explicit payload fields override rendered fallbacks', async () => {
    const renderInputs: object[] = [];
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      renderer: {
        async render(input) {
          renderInputs.push(input);

          return {
            html: '<p>rendered html</p>',
            subject: 'Rendered fallback subject',
            text: 'rendered text',
          };
        },
      },
      transport: createRecordingTransportFactory({ messagePrefix: 'renderer' }),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    const result = await service.sendNotification({
      channel: 'email',
      locale: 'ko-KR',
      metadata: { campaign: 'summer' },
      payload: {
        html: '<p>payload html</p>',
        metadata: { source: 'payload' },
        templateData: { name: 'Ada' },
        text: 'payload text',
        to: ['payload-recipient@example.com'],
      },
      recipients: ['fallback-recipient@example.com'],
      subject: 'Payload subject',
      template: 'welcome',
    });

    expect(result.messageId).toBe('renderer-1');
    expect(renderInputs).toEqual([
      {
        locale: 'ko-KR',
        metadata: { campaign: 'summer' },
        payload: {
          html: '<p>payload html</p>',
          metadata: { source: 'payload' },
          templateData: { name: 'Ada' },
          text: 'payload text',
          to: ['payload-recipient@example.com'],
        },
        subject: 'Payload subject',
        template: 'welcome',
      },
    ]);
    expect(transportState.sent[0]).toMatchObject({
      html: '<p>payload html</p>',
      metadata: {
        campaign: 'summer',
        source: 'payload',
        template: 'welcome',
      },
      subject: 'Payload subject',
      text: 'payload text',
      to: [{ address: 'payload-recipient@example.com' }],
    });
  });

  it('lets payload metadata override colliding notification metadata while derived template stays last', async () => {
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      renderer: {
        async render() {
          return {
            subject: 'Rendered subject',
            text: 'rendered text',
          };
        },
      },
      transport: createRecordingTransportFactory({ messagePrefix: 'metadata' }),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await service.sendNotification({
      channel: 'email',
      metadata: {
        campaign: 'notification-campaign',
        notificationOnly: 'notification-value',
        template: 'notification-metadata-template',
      },
      payload: {
        metadata: {
          campaign: 'payload-campaign',
          payloadOnly: 'payload-value',
          template: 'payload-metadata-template',
        },
        text: 'payload text',
      },
      recipients: ['metadata-recipient@example.com'],
      template: 'derived-template',
    });

    expect(transportState.sent[0]).toMatchObject({
      metadata: {
        campaign: 'payload-campaign',
        notificationOnly: 'notification-value',
        payloadOnly: 'payload-value',
        template: 'derived-template',
      },
    });

    await service.sendNotification({
      channel: 'email',
      metadata: {
        campaign: 'notification-campaign',
        template: 'notification-metadata-template',
      },
      payload: {
        metadata: {
          campaign: 'payload-campaign',
          template: 'payload-metadata-template',
        },
        text: 'payload text',
      },
      recipients: ['metadata-recipient@example.com'],
    });

    expect(transportState.sent[1]).toMatchObject({
      metadata: {
        campaign: 'payload-campaign',
        template: 'payload-metadata-template',
      },
    });
  });

  it('uses rendered notification fallbacks when payload fields and notification subject are absent', async () => {
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      renderer: {
        async render() {
          return {
            html: '<p>rendered html</p>',
            subject: 'Rendered subject',
            text: 'rendered text',
          };
        },
      },
      transport: createRecordingTransportFactory({ messagePrefix: 'fallback' }),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await service.sendNotification({
      channel: 'email',
      payload: {},
      recipients: ['fallback-recipient@example.com'],
      template: 'digest',
    });

    expect(transportState.sent[0]).toMatchObject({
      html: '<p>rendered html</p>',
      subject: 'Rendered subject',
      text: 'rendered text',
      to: [{ address: 'fallback-recipient@example.com' }],
    });
  });

  it('forwards notification email fields and lets them override configured sender defaults', async () => {
    const attachment = {
      content: new Uint8Array([1, 2, 3]),
      contentType: 'application/octet-stream',
      filename: 'invoice.bin',
    };
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'default@example.com',
      defaultReplyTo: 'default-reply@example.com',
      transport: createRecordingTransportFactory({ messagePrefix: 'notification-fields' }),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await service.sendNotification({
      channel: 'email',
      payload: {
        attachments: [attachment],
        bcc: ['blind@example.com'],
        cc: [{ address: 'copy@example.com', name: 'Copy' }],
        from: { address: 'payload-from@example.com', name: 'Payload Sender' },
        headers: { 'x-fluo-notification': 'welcome' },
        replyTo: ['payload-reply@example.com'],
        text: 'Payload body',
        to: ['payload-recipient@example.com'],
      },
      recipients: ['fallback-recipient@example.com'],
      subject: 'Payload precedence',
    });

    expect(transportState.sent[0]).toMatchObject({
      attachments: [attachment],
      bcc: [{ address: 'blind@example.com' }],
      cc: [{ address: 'copy@example.com', name: 'Copy' }],
      from: { address: 'payload-from@example.com', name: 'Payload Sender' },
      headers: { 'x-fluo-notification': 'welcome' },
      metadata: {},
      replyTo: [{ address: 'payload-reply@example.com' }],
      subject: 'Payload precedence',
      text: 'Payload body',
      to: [{ address: 'payload-recipient@example.com' }],
    });
  });

  it('preserves accepted, pending, and rejected recipients for direct sends', async () => {
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: new PartialDeliveryTransport(),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await expect(
      service.send({
        subject: 'Direct partial receipt',
        text: 'caller must see every recipient bucket',
        to: ['user@example.com'],
      }),
    ).resolves.toEqual({
      accepted: ['accepted@example.com'],
      messageId: 'partial-1',
      metadata: undefined,
      pending: ['pending@example.com'],
      rejected: ['rejected@example.com'],
      response: undefined,
    });
  });

  it('locks the documented default queue worker options and worker decorator metadata together', () => {
    const standardMetadata = (EmailNotificationsQueueWorker as unknown as Record<symbol, Record<PropertyKey, unknown>>)[
      ensureMetadataSymbol()
    ];
    const workerMetadata = standardMetadata?.[Symbol.for('fluo.queue.standard.worker')];

    expect(DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS).toEqual({
      attempts: 3,
      backoff: { type: 'exponential', delayMs: 1000 },
      concurrency: 5,
      jobName: 'fluo.email.notification',
      rateLimiter: { max: 50, duration: 1000 },
    });
    expect(workerMetadata).toEqual({
      jobType: EmailNotificationQueueJob,
      options: DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS,
    });
  });

  it('provides a notifications queue adapter that enqueues bulk email delivery through QueueModule', async () => {
    const enqueued: object[] = [];
    const fakeQueue: Pick<Queue, 'enqueue' | 'enqueueMany'> = {
      async enqueue(job: object): Promise<string> {
        enqueued.push(job);
        return `queued:${enqueued.length}`;
      },
      async enqueueMany(entries): Promise<readonly string[]> {
        return entries.map((entry) => {
          enqueued.push(entry.job);
          return `queued:${enqueued.length}`;
        });
      },
    };
    const emailContainer = new Container();
    const emailModuleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: new RecordingTransport('queue'),
    });

    emailContainer.register(...moduleProviders(emailModuleType));

    const channel = await emailContainer.resolve(EmailChannel);
    const worker = new EmailNotificationsQueueWorker(channel);

    const notificationsContainer = new Container();
    const notificationsModuleType = NotificationsModule.forRoot({
      channels: [channel],
      queue: {
        adapter: createEmailNotificationsQueueAdapter(fakeQueue as never),
        bulkThreshold: 2,
      },
    });

    notificationsContainer.register(...moduleProviders(notificationsModuleType));
    const notifications = await notificationsContainer.resolve(NotificationsService);
    const result = await notifications.dispatchMany([
      {
        channel: 'email',
        payload: { text: 'digest 1' },
        recipients: ['user-1@example.com'],
        subject: 'Digest 1',
      },
      {
        channel: 'email',
        payload: { text: 'digest 2' },
        recipients: ['user-2@example.com'],
        subject: 'Digest 2',
      },
    ]);

    expect(result.queued).toBe(2);
    expect(enqueued).toHaveLength(2);
    expect(enqueued[0]).toBeInstanceOf(EmailNotificationQueueJob);

    await worker.handle(enqueued[0] as EmailNotificationQueueJob);
    await worker.handle(enqueued[1] as EmailNotificationQueueJob);

    expect(transportState.sent).toHaveLength(2);
  });

  it('preserves Uint8Array email attachment bytes across a deferred notification lifecycle publication', async () => {
    const enqueued: object[] = [];
    const fakeQueue: Pick<Queue, 'enqueue' | 'enqueueMany'> = {
      async enqueue(job: object): Promise<string> {
        enqueued.push(job);

        return `queued:${enqueued.length}`;
      },
      async enqueueMany(entries): Promise<readonly string[]> {
        return entries.map((entry) => {
          enqueued.push(entry.job);
          return `queued:${enqueued.length}`;
        });
      },
    };
    let publishRequested: (() => void) | undefined;
    let continueRequested: (() => void) | undefined;
    const lifecycleEvents: NotificationLifecycleEvent[] = [];
    const requested = new Promise<void>((resolve) => {
      publishRequested = resolve;
    });
    const resumeRequested = new Promise<void>((resolve) => {
      continueRequested = resolve;
    });
    const emailContainer = new Container();
    const emailModuleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: new RecordingTransport('attachment'),
    });

    emailContainer.register(...moduleProviders(emailModuleType));

    const channel = await emailContainer.resolve(EmailChannel);
    const worker = new EmailNotificationsQueueWorker(channel);
    const notificationsContainer = new Container();
    const notificationsModuleType = NotificationsModule.forRoot({
      channels: [channel],
      events: {
        publishLifecycleEvents: true,
        publisher: {
          async publish(event: NotificationLifecycleEvent): Promise<void> {
            lifecycleEvents.push(event);

            if (event.name === 'notification.dispatch.requested') {
              publishRequested?.();
              await resumeRequested;
            }
          },
        },
      },
      queue: {
        adapter: createEmailNotificationsQueueAdapter(fakeQueue as never),
        bulkThreshold: 2,
      },
    });

    notificationsContainer.register(...moduleProviders(notificationsModuleType));

    const notifications = await notificationsContainer.resolve(NotificationsService);
    const attachment = new Uint8Array([1, 2, 3]);
    const dispatch = notifications.dispatchMany([
      {
        channel: 'email',
        payload: {
          attachments: [{ content: attachment, filename: 'report.bin' }],
          text: 'attachment',
        },
        recipients: ['user@example.com'],
        subject: 'Attachment',
      },
      {
        channel: 'email',
        payload: { text: 'second' },
        recipients: ['second@example.com'],
        subject: 'Second',
      },
    ]);

    await requested;
    attachment[0] = 9;
    continueRequested?.();

    await dispatch;
    await worker.handle(enqueued[0] as EmailNotificationQueueJob);

    const deliveredAttachment = transportState.sent[0]?.attachments?.[0]?.content;

    expect(deliveredAttachment).toEqual(new Uint8Array([1, 2, 3]));
    expect(deliveredAttachment).not.toBe(attachment);
    expect(lifecycleEvents[0]).toMatchObject({
      notification: {
        payload: {
          attachments: [
            {
              content: {
                byteLength: 3,
                byteOffset: 0,
                bytes: [1, 2, 3],
                kind: 'ArrayBufferView',
                view: 'Uint8Array',
              },
            },
          ],
        },
      },
    });
  });

  it('keeps the queue worker outside EmailModule providers so queue support stays opt-in', () => {
    const providers = moduleProviders(
      EmailModule.forRoot({
        defaultFrom: 'noreply@example.com',
        transport: new PassiveTransport(),
      }),
    );

    expect(providers).toContain(EmailService);
    expect(providers).toContain(EmailChannel);
    expect(providers).not.toContain(EmailNotificationsQueueWorker);
  });

  it('propagates incomplete delivery failures from queue-backed email notification workers', async () => {
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: new PartialDeliveryTransport(),
    });

    container.register(...moduleProviders(moduleType));
    const channel = await container.resolve(EmailChannel);
    const worker = new EmailNotificationsQueueWorker(channel);

    await expect(
      worker.handle(
        new EmailNotificationQueueJob(
          {
            channel: 'email',
            payload: { text: 'Queued hello' },
            recipients: ['user@example.com'],
            subject: 'Queued subject',
          },
          '2026-04-27T00:00:00.000Z',
        ),
      ),
    ).rejects.toMatchObject({
      message: 'Email transport reported an incomplete delivery (accepted=1, pending=1, rejected=1).',
      name: 'EmailDeliveryError',
    });
  });

  it('fails queued notifications when the transport accepts zero recipients', async () => {
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: new ZeroAcceptedTransport(),
    });

    container.register(...moduleProviders(moduleType));
    const channel = await container.resolve(EmailChannel);
    const worker = new EmailNotificationsQueueWorker(channel);

    await expect(
      worker.handle(
        new EmailNotificationQueueJob(
          {
            channel: 'email',
            payload: { text: 'Queued hello' },
            recipients: ['user@example.com'],
            subject: 'Queued subject',
          },
          '2026-04-27T00:00:00.000Z',
        ),
      ),
    ).rejects.toMatchObject({
      message: 'Email transport reported an incomplete delivery (accepted=0, pending=0, rejected=0).',
      name: 'EmailDeliveryError',
    });
  });

  it('fails direct notification channel sends when the transport accepts zero recipients', async () => {
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: new ZeroAcceptedTransport(),
    });

    container.register(...moduleProviders(moduleType));
    const channel = await container.resolve(EmailChannel);

    await expect(
      channel.send(
        {
          channel: 'email',
          payload: { text: 'Hello' },
          recipients: ['user@example.com'],
          subject: 'Subject',
        },
        {},
      ),
    ).rejects.toMatchObject({
      message: 'Email transport reported an incomplete delivery (accepted=0, pending=0, rejected=0).',
      name: 'EmailDeliveryError',
    });
  });

  it('fails notifications delivery when the transport reports pending or rejected recipients', async () => {
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: new PartialDeliveryTransport(),
    });

    container.register(...moduleProviders(moduleType));
    const channel = await container.resolve(EmailChannel);

    await expect(
      channel.send(
        {
          channel: 'email',
          payload: { text: 'Hello' },
          recipients: ['user@example.com'],
          subject: 'Subject',
        },
        {},
      ),
    ).rejects.toMatchObject({
      message: 'Email transport reported an incomplete delivery (accepted=1, pending=1, rejected=1).',
      name: 'EmailDeliveryError',
    });
  });

  it('rejects blank recipients before lazy transport initialization', async () => {
    const create = vi.fn(async (): Promise<EmailTransport> => new RecordingTransport('invalid-message'));
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: { create },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await expect(
      service.send({
        subject: 'Blank recipient',
        text: 'hello',
        to: ['   '],
      }),
    ).rejects.toThrowError(new EmailMessageValidationError('Email messages require non-empty recipients in `to`.'));
    expect(create).not.toHaveBeenCalled();
    expect(transportState.sent).toHaveLength(0);
  });

  it('aborts direct email delivery before transport handoff', async () => {
    const controller = new AbortController();
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: createRecordingTransportFactory(),
    });

    controller.abort();
    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await expect(
      service.send(
        {
          subject: 'Abort direct',
          text: 'hello',
          to: ['user@example.com'],
        },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(transportState.sent).toHaveLength(0);
  });

  it('delivers sendMany messages sequentially and returns ordered batch results', async () => {
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: createRecordingTransportFactory({ messagePrefix: 'batch' }),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    const result = await service.sendMany([
      { subject: 'One', text: 'first', to: ['one@example.com'] },
      { subject: 'Two', text: 'second', to: ['two@example.com'] },
      { subject: 'Three', text: 'third', to: ['three@example.com'] },
    ]);

    expect(result).toMatchObject({ failed: 0, succeeded: 3 });
    expect(result.results.map((entry) => entry.messageId)).toEqual(['batch-1', 'batch-2', 'batch-3']);
    expect(transportState.sent.map((entry) => entry.to[0]?.address)).toEqual([
      'one@example.com',
      'two@example.com',
      'three@example.com',
    ]);
  });

  it('stops sendMany at the first provider error by default', async () => {
    const transport = new SelectiveFailureEmailTransport();
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await expect(
      service.sendMany([
        { subject: 'ok-1', text: 'first', to: ['one@example.com'] },
        { subject: 'fail-2', text: 'second', to: ['two@example.com'] },
        { subject: 'ok-3', text: 'third', to: ['three@example.com'] },
      ]),
    ).rejects.toThrowError('provider rejected fail-2');
    expect(transport.sent).toEqual(['ok-1', 'fail-2']);
  });

  it('collects sendMany failures when continueOnError is enabled', async () => {
    const transport = new SelectiveFailureEmailTransport();
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    const result = await service.sendMany(
      [
        { subject: 'ok-1', text: 'first', to: ['one@example.com'] },
        { subject: 'fail-2', text: 'second', to: ['two@example.com'] },
        { subject: 'ok-3', text: 'third', to: ['three@example.com'] },
      ],
      { continueOnError: true },
    );

    expect(result).toMatchObject({ failed: 1, succeeded: 2 });
    expect(result.failures[0]?.error).toMatchObject({ message: 'provider rejected fail-2' });
    expect(result.results.map((entry) => entry.messageId)).toEqual(['selective-1', 'selective-3']);
    expect(transport.sent).toEqual(['ok-1', 'fail-2', 'ok-3']);
  });

  it('propagates sendMany abort signals between sequential deliveries', async () => {
    const controller = new AbortController();
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        async send(message: NormalizedEmailMessage) {
          transportState.sent.push(message);
          controller.abort();

          return {
            accepted: message.to.map((entry) => entry.address),
            messageId: 'aborted-batch-1',
            pending: [],
            rejected: [],
          };
        },
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    const result = await service.sendMany(
      [
        { subject: 'first', text: 'first', to: ['one@example.com'] },
        { subject: 'second', text: 'second', to: ['two@example.com'] },
      ],
      { continueOnError: true, signal: controller.signal },
    );

    expect(result).toMatchObject({ failed: 1, succeeded: 1 });
    expect(result.failures[0]?.error).toMatchObject({ name: 'AbortError' });
    expect(transportState.sent.map((entry) => entry.subject)).toEqual(['first']);
  });

  it('aborts notification delivery before template rendering starts', async () => {
    const controller = new AbortController();
    const render = vi.fn(async () => ({ text: 'rendered' }));
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      renderer: { render },
      transport: createRecordingTransportFactory(),
    });

    controller.abort();
    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await expect(
      service.sendNotification(
        {
          channel: 'email',
          payload: {},
          recipients: ['user@example.com'],
          template: 'welcome',
        },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(render).not.toHaveBeenCalled();
    expect(transportState.sent).toHaveLength(0);
  });

  it('aborts notification delivery after template rendering before transport handoff', async () => {
    const controller = new AbortController();
    const render = vi.fn(async () => {
      controller.abort();

      return { text: 'rendered' };
    });
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      renderer: { render },
      transport: createRecordingTransportFactory(),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await expect(
      service.sendNotification(
        {
          channel: 'email',
          payload: {},
          recipients: ['user@example.com'],
          template: 'welcome',
        },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(render).toHaveBeenCalledOnce();
    expect(transportState.sent).toHaveLength(0);
  });

  it('preserves provider errors as lifecycle failure causes', async () => {
    const verifyTransport = new FailingLifecycleTransport('verify');
    const initContainer = new Container();
    const initModule = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        create: async () => verifyTransport,
        ownsResources: true,
      },
      verifyOnModuleInit: true,
    });

    initContainer.register(...moduleProviders(initModule));
    const initService = await initContainer.resolve(EmailService);

    await expect(initService.onModuleInit()).rejects.toMatchObject({
      cause: expect.objectContaining({ message: 'provider verify failed' }),
      message: 'Email transport failed to initialize.',
    });
    expect(verifyTransport.closeCalls).toBe(1);

    await initService.onApplicationShutdown();
    expect(verifyTransport.closeCalls).toBe(1);

    const closeTransport = new FailingLifecycleTransport('close');
    const shutdownContainer = new Container();
    const shutdownModule = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        create: async () => closeTransport,
        ownsResources: true,
      },
    });

    shutdownContainer.register(...moduleProviders(shutdownModule));
    const shutdownService = await shutdownContainer.resolve(EmailService);
    await shutdownService.send({ subject: 'Lifecycle', text: 'hello', to: ['user@example.com'] });

    await expect(shutdownService.onApplicationShutdown()).rejects.toMatchObject({
      cause: expect.objectContaining({ message: 'provider close failed' }),
      message: 'Email transport failed to close cleanly.',
    });
    expect(closeTransport.closeCalls).toBe(1);
  });

  it('closes a factory-owned transport once when verification failure overlaps shutdown', async () => {
    let resolveClose!: () => void;
    let signalCloseStarted!: () => void;
    const closeCompletion = new Promise<void>((resolve) => {
      resolveClose = resolve;
    });
    const closeStarted = new Promise<void>((resolve) => {
      signalCloseStarted = resolve;
    });
    const transport: EmailTransport = {
      close: vi.fn(async () => {
        signalCloseStarted();
        await closeCompletion;
      }),
      async send() {
        return {
          accepted: ['user@example.com'],
          messageId: 'concurrent-cleanup-1',
          pending: [],
          rejected: [],
        };
      },
      async verify() {
        throw new Error('provider verify failed');
      },
    };
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        create: async () => transport,
        ownsResources: true,
      },
      verifyOnModuleInit: true,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);
    const initialization = service.onModuleInit();

    await closeStarted;
    const shutdown = service.onApplicationShutdown();
    resolveClose();

    await expect(initialization).rejects.toMatchObject({
      cause: expect.objectContaining({ message: 'provider verify failed' }),
      message: 'Email transport failed to initialize.',
    });
    await expect(shutdown).resolves.toBeUndefined();
    expect(transport.close).toHaveBeenCalledOnce();
  });

  it('closes each factory-owned transport after a verification retry', async () => {
    const failedTransport = new FailingLifecycleTransport('verify');
    let retryCloseCalls = 0;
    const retryTransport: EmailTransport = {
      async close() {
        retryCloseCalls += 1;
      },
      async send() {
        return {
          accepted: ['user@example.com'],
          messageId: 'retry-cleanup-1',
          pending: [],
          rejected: [],
        };
      },
      async verify() {
        return undefined;
      },
    };
    let createCalls = 0;
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        async create() {
          createCalls += 1;
          return createCalls === 1 ? failedTransport : retryTransport;
        },
        ownsResources: true,
      },
      verifyOnModuleInit: true,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await expect(service.onModuleInit()).rejects.toMatchObject({
      cause: expect.objectContaining({ message: 'provider verify failed' }),
      message: 'Email transport failed to initialize.',
    });
    expect(failedTransport.closeCalls).toBe(1);

    await service.onModuleInit();
    expect(createCalls).toBe(2);

    await service.onApplicationShutdown();
    expect(retryCloseCalls).toBe(1);
  });

  it('leaves caller-owned direct transport instances open during shutdown', async () => {
    const transport = new RecordingTransport('caller-owned-instance');
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await service.send({ subject: 'Caller-owned instance', text: 'hello', to: ['user@example.com'] });
    await service.onApplicationShutdown();

    expect(transportState.closeCalls).toBe(0);
    expect(transportState.sent).toHaveLength(1);
  });

  it('leaves caller-owned factory transports open during shutdown', async () => {
    const transport = new RecordingTransport('caller-owned-factory');
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        create: async () => transport,
        ownsResources: false,
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await service.send({ subject: 'Caller-owned factory', text: 'hello', to: ['user@example.com'] });
    await service.onApplicationShutdown();

    expect(transportState.closeCalls).toBe(0);
    expect(transportState.sent).toHaveLength(1);
  });

  it('shares one shutdown promise and closes owned transports exactly once across repeated calls', async () => {
    const transport = new DelayedLifecycleTransport();
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        create: async () => transport,
        ownsResources: true,
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);
    await service.send({ subject: 'Idempotent shutdown', text: 'hello', to: ['user@example.com'] });

    const firstShutdown = service.onApplicationShutdown();
    const concurrentShutdown = service.onApplicationShutdown();

    expect(concurrentShutdown).toBe(firstShutdown);
    await firstShutdown;

    const repeatedShutdown = service.onApplicationShutdown();
    expect(repeatedShutdown).toBe(firstShutdown);
    await repeatedShutdown;
    expect(transport.closeCalls).toBe(1);
  });

  it('normalizes lazy transport factory rejections and clears rejected state before shutdown', async () => {
    const create = vi.fn(async (): Promise<EmailTransport> => {
      throw new Error('provider create failed');
    });
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        create,
        ownsResources: true,
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);

    await expect(
      service.send({
        subject: 'Lazy failure',
        text: 'hello',
        to: ['user@example.com'],
      }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: 'provider create failed' }),
      message: 'Email transport failed to initialize.',
      name: 'EmailLifecycleError',
    });
    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: { lifecycleState: 'failed' },
      readiness: { status: 'not-ready' },
    });

    await expect(service.onApplicationShutdown()).resolves.toBeUndefined();
    await expect(
      service.sendNotification({
        channel: 'email',
        payload: { text: 'after failed lazy create' },
        recipients: ['user@example.com'],
        subject: 'After lazy failure',
      }),
    ).rejects.toThrowError(
      new EmailLifecycleError('Email delivery cannot start while the service lifecycle is stopped.'),
    );
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('reports pending lazy factory rejection during shutdown as initialization failure', async () => {
    let rejectTransport!: (error: Error) => void;
    const transportCreation = new Promise<EmailTransport>((_resolve, reject) => {
      rejectTransport = reject;
    });
    const create = vi.fn(() => transportCreation);
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        create,
        ownsResources: true,
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);
    const delivery = service.send({ subject: 'Shutdown lazy failure', text: 'hello', to: ['user@example.com'] });
    const shutdown = service.onApplicationShutdown();

    rejectTransport(new Error('provider create failed during shutdown'));

    await expect(delivery).rejects.toMatchObject({
      cause: expect.objectContaining({ message: 'provider create failed during shutdown' }),
      message: 'Email transport failed to initialize.',
      name: 'EmailLifecycleError',
    });
    await expect(shutdown).rejects.toMatchObject({
      cause: expect.objectContaining({ message: 'provider create failed during shutdown' }),
      message: 'Email transport failed to initialize.',
      name: 'EmailLifecycleError',
    });
    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: { lifecycleState: 'failed' },
      readiness: { status: 'not-ready' },
    });

    await expect(service.onModuleInit()).resolves.toBeUndefined();
    await expect(
      service.send({ subject: 'After factory failure', text: 'hello', to: ['user@example.com'] }),
    ).rejects.toBeInstanceOf(EmailLifecycleError);
    await expect(
      service.sendNotification({
        channel: 'email',
        payload: { text: 'hello' },
        recipients: ['user@example.com'],
      }),
    ).rejects.toBeInstanceOf(EmailLifecycleError);
    expect(service.onApplicationShutdown()).toBe(shutdown);
    await expect(service.onApplicationShutdown()).rejects.toMatchObject({
      cause: expect.objectContaining({ message: 'provider create failed during shutdown' }),
      message: 'Email transport failed to initialize.',
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('rejects send with AbortError when ready delivery is aborted at the final preparation boundary', async () => {
    const controller = new AbortController();
    const transport = new DelayedLifecycleTransport();
    const container = new Container();
    container.register(
      ...moduleProviders(
        EmailModule.forRoot({
          defaultFrom: 'noreply@example.com',
          transport,
          verifyOnModuleInit: true,
        }),
      ),
    );
    const service = await container.resolve(EmailService);
    await service.onModuleInit();
    // Queue cancellation at the post-acquisition signal check, before the final readiness await resumes.
    const aborted = vi
      .spyOn(controller.signal, 'aborted', 'get')
      .mockReturnValueOnce(false)
      .mockImplementationOnce(() => {
        queueMicrotask(() => controller.abort());
        return false;
      });

    try {
      await expect(
        service.send({ text: 'hello', to: ['user@example.com'] }, { signal: controller.signal }),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(transport.sendCalls).toBe(0);
    } finally {
      aborted.mockRestore();
      await service.onApplicationShutdown();
    }
  });

  it('rejects send with EmailLifecycleError when shutdown starts at the final ready preparation boundary', async () => {
    const controller = new AbortController();
    const transport = new DelayedLifecycleTransport();
    const container = new Container();
    container.register(
      ...moduleProviders(
        EmailModule.forRoot({
          defaultFrom: 'noreply@example.com',
          transport: { create: async () => transport, ownsResources: true },
          verifyOnModuleInit: true,
        }),
      ),
    );
    const service = await container.resolve(EmailService);
    await service.onModuleInit();
    let shutdown: Promise<void> | undefined;
    const aborted = vi
      .spyOn(controller.signal, 'aborted', 'get')
      .mockReturnValueOnce(false)
      .mockImplementationOnce(() => {
        queueMicrotask(() => {
          shutdown = service.onApplicationShutdown();
        });
        return false;
      });

    try {
      await expect(
        service.send({ text: 'hello', to: ['user@example.com'] }, { signal: controller.signal }),
      ).rejects.toBeInstanceOf(EmailLifecycleError);
      expect(transport.sendCalls).toBe(0);
    } finally {
      aborted.mockRestore();
      await shutdown;
    }
    expect(transport.closeCalls).toBe(1);
  });

  for (const operation of ['send', 'verify'] as const) {
    it.each(['resolve', 'reject', 'throw'] as const)(
      `drains reentrant ${operation} before owned close when the provider will %s`,
      async (completion) => {
        const events: string[] = [];
        const providerError = new Error(`${operation} provider failed`);
        let releaseProvider = () => {};
        let signalStarted = () => {};
        const providerCompletion = new Promise<void>((resolve) => {
          releaseProvider = resolve;
        });
        const providerStarted = new Promise<void>((resolve) => {
          signalStarted = resolve;
        });
        let shutdown: Promise<void> | undefined;
        const provider = () => {
          shutdown = service.onApplicationShutdown();
          signalStarted();
          if (completion === 'throw') {
            events.push('settled');
            throw providerError;
          }
          return providerCompletion.then(() => {
            events.push('settled');
            if (completion === 'reject') {
              throw providerError;
            }
            return { messageId: 'reentrant-4236' };
          });
        };
        const close = vi.fn(() => {
          events.push('close');
        });
        const transport: EmailTransport = {
          close,
          send: operation === 'send' ? provider : async () => ({ messageId: 'unused' }),
          ...(operation === 'verify' ? { verify: () => provider().then(() => undefined) } : {}),
        };
        const container = new Container();
        container.register(
          ...moduleProviders(
            EmailModule.forRoot({
              defaultFrom: 'noreply@example.com',
              transport: { create: async () => transport, ownsResources: true },
              verifyOnModuleInit: operation === 'verify',
            }),
          ),
        );
        const service = await container.resolve(EmailService);

        const outcome =
          operation === 'send' ? service.send({ text: 'hello', to: ['user@example.com'] }) : service.onModuleInit();
        const result = Promise.allSettled([outcome]);
        await providerStarted;
        await expect(service.send({ text: 'late', to: ['user@example.com'] })).rejects.toBeInstanceOf(
          EmailLifecycleError,
        );
        releaseProvider();
        const [settled] = await result;
        await shutdown;

        if (completion === 'resolve') {
          expect(settled.status).toBe('fulfilled');
        } else if (operation === 'verify') {
          expect(settled).toMatchObject({
            status: 'rejected',
            reason: { name: 'EmailLifecycleError', cause: providerError },
          });
        } else {
          expect(settled).toMatchObject({ status: 'rejected', reason: providerError });
        }
        expect(events).toEqual(['settled', 'close']);
        expect(close).toHaveBeenCalledOnce();
        expect(service.onApplicationShutdown()).toBe(shutdown);
        expect(service.createPlatformStatusSnapshot()).toMatchObject({
          details: { lifecycleState: 'stopped' },
        });
      },
    );
  }

  it('blocks shutdown-time delivery from reusing or recreating transports', async () => {
    let resolveTransport!: (transport: DelayedLifecycleTransport) => void;
    const createdTransport = new DelayedLifecycleTransport();
    const create = vi.fn(
      () =>
        new Promise<EmailTransport>((resolve) => {
          resolveTransport = resolve;
        }),
    );
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        create,
        ownsResources: true,
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);
    const sendDuringCreate = service.send({ subject: 'Shutdown race', text: 'hello', to: ['user@example.com'] });
    const shutdown = service.onApplicationShutdown();

    resolveTransport(createdTransport);

    await expect(sendDuringCreate).rejects.toThrowError(
      new EmailLifecycleError('Email delivery cannot start while the service lifecycle is stopping.'),
    );
    await shutdown;
    await expect(
      service.send({ subject: 'After shutdown', text: 'hello', to: ['user@example.com'] }),
    ).rejects.toThrowError(
      new EmailLifecycleError('Email delivery cannot start while the service lifecycle is stopped.'),
    );
    expect(create).toHaveBeenCalledTimes(1);
    expect(createdTransport.closeCalls).toBe(1);
    expect(createdTransport.sendCalls).toBe(0);
  });

  it('drains bootstrap verification before closing owned transports during shutdown', async () => {
    let resolveVerify!: () => void;
    let resolveVerifyStarted!: () => void;
    const verifyDelay = new Promise<void>((resolve) => {
      resolveVerify = resolve;
    });
    const verifyStarted = new Promise<void>((resolve) => {
      resolveVerifyStarted = resolve;
    });
    const createdTransport = new DelayedLifecycleTransport(verifyDelay.then(() => undefined));
    const verify = vi.spyOn(createdTransport, 'verify').mockImplementation(async () => {
      createdTransport.verifyCalls += 1;
      resolveVerifyStarted();
      await verifyDelay;
    });
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        create: async () => createdTransport,
        ownsResources: true,
      },
      verifyOnModuleInit: true,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);
    const bootstrap = service.onModuleInit();
    await verifyStarted;
    const shutdown = service.onApplicationShutdown();
    try {
      await Promise.resolve();
      expect(createdTransport.closeCalls).toBe(0);
    } finally {
      resolveVerify();
      await Promise.allSettled([bootstrap, shutdown]);
    }
    await shutdown;
    await bootstrap;

    expect(service.createPlatformStatusSnapshot()).toMatchObject({
      details: { lifecycleState: 'stopped' },
      readiness: { status: 'not-ready' },
    });
    await expect(
      service.sendNotification({
        channel: 'email',
        payload: {},
        recipients: ['user@example.com'],
        subject: 'After interrupted bootstrap',
      }),
    ).rejects.toThrowError(
      new EmailLifecycleError('Email delivery cannot start while the service lifecycle is stopped.'),
    );
    expect(createdTransport.closeCalls).toBe(1);
    expect(createdTransport.verifyCalls).toBe(1);
    expect(verify).toHaveBeenCalledOnce();
    expect(createdTransport.sendCalls).toBe(0);
  });

  it('drains in-flight sends before closing owned transports during shutdown', async () => {
    let resolveSend!: () => void;
    let resolveSendStarted!: () => void;
    const sendDelay = new Promise<void>((resolve) => {
      resolveSend = resolve;
    });
    const sendStarted = new Promise<void>((resolve) => {
      resolveSendStarted = resolve;
    });
    const createdTransport = new DelayedLifecycleTransport(undefined, sendDelay, resolveSendStarted);
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        create: async () => createdTransport,
        ownsResources: true,
      },
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);
    const delivery = service.send({ subject: 'Drain send', text: 'hello', to: ['user@example.com'] });
    await sendStarted;
    const shutdown = service.onApplicationShutdown();
    try {
      await Promise.resolve();
      expect(createdTransport.sendCalls).toBe(1);
      expect(createdTransport.closeCalls).toBe(0);
    } finally {
      resolveSend();
      await Promise.allSettled([delivery, shutdown]);
    }

    await expect(delivery).resolves.toMatchObject({ messageId: 'delayed-1' });
    await shutdown;
    expect(createdTransport.closeCalls).toBe(1);
  });

  it('waits for bootstrap transport verification before delivery proceeds', async () => {
    let resolveVerify!: () => void;
    let resolveVerifyStarted!: () => void;
    const verifyDelay = new Promise<void>((resolve) => {
      resolveVerify = resolve;
    });
    const verifyStarted = new Promise<void>((resolve) => {
      resolveVerifyStarted = resolve;
    });
    const createdTransport = new DelayedLifecycleTransport();
    const verify = vi.spyOn(createdTransport, 'verify').mockImplementation(async () => {
      createdTransport.verifyCalls += 1;
      resolveVerifyStarted();
      await verifyDelay;
    });
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        create: async () => createdTransport,
        ownsResources: true,
      },
      verifyOnModuleInit: true,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);
    const bootstrap = service.onModuleInit();
    await verifyStarted;

    const delivery = service.send({ subject: 'Readiness', text: 'hello', to: ['user@example.com'] });
    try {
      await Promise.resolve();
      expect(createdTransport.sendCalls).toBe(0);
    } finally {
      resolveVerify();
      await Promise.allSettled([bootstrap, delivery]);
    }

    await bootstrap;
    await expect(delivery).resolves.toMatchObject({ messageId: 'delayed-1' });
    expect(createdTransport.sendCalls).toBe(1);
    expect(verify).toHaveBeenCalledOnce();
  });

  it('checks notification lifecycle before renderer or validation errors after shutdown', async () => {
    const render = vi.fn(async () => ({ text: 'rendered' }));
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      renderer: { render },
      transport: createRecordingTransportFactory(),
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);
    await service.onApplicationShutdown();

    await expect(
      service.sendNotification({
        channel: 'email',
        payload: {},
        recipients: ['user@example.com'],
        template: 'shutdown-template',
      }),
    ).rejects.toThrowError(
      new EmailLifecycleError('Email delivery cannot start while the service lifecycle is stopped.'),
    );
    expect(render).not.toHaveBeenCalled();
    expect(transportState.sent).toHaveLength(0);
  });

  it('accepts custom provider-backed transports without bootstrap verification', async () => {
    const transport = new PassiveTransport();
    const container = new Container();
    const moduleType = EmailModule.forRoot({
      defaultFrom: 'provider@example.com',
      transport,
    });

    container.register(...moduleProviders(moduleType));
    const service = await container.resolve(EmailService);
    const result = await service.send({
      subject: 'Provider transport',
      text: 'hello',
      to: ['provider-user@example.com'],
    });

    expect(result.messageId).toBe('provider-1');
    expect(transport.sent).toEqual(['provider-user@example.com']);
    expect(transportState.verifyCalls).toBe(0);
  });

  it('rejects module registration without an explicit transport contract', () => {
    expect(() =>
      EmailModule.forRoot({
        defaultFrom: 'noreply@example.com',
      } as never),
    ).toThrowError(new EmailConfigurationError('EmailModule requires an explicit `transport` to be configured.'));
  });
});
