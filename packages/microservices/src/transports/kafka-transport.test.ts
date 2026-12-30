import { describe, expect, it, vi } from 'vitest';

import { KafkaMicroserviceTransport, type KafkaMicroserviceTransportOptions } from './kafka-transport.js';

class InMemoryTopicBus {
  private readonly listeners = new Map<string, Set<(message: string) => Promise<void> | void>>();

  async publish(topic: string, message: string): Promise<void> {
    const handlers = this.listeners.get(topic);

    if (!handlers) {
      return;
    }

    for (const handler of handlers) {
      await handler(message);
    }
  }

  async subscribe(topic: string, handler: (message: string) => Promise<void> | void): Promise<void> {
    const handlers = this.listeners.get(topic) ?? new Set<(message: string) => Promise<void> | void>();
    handlers.add(handler);
    this.listeners.set(topic, handlers);
  }

  async unsubscribe(topic: string): Promise<void> {
    this.listeners.delete(topic);
  }
}

function createSignal() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });

  return {
    resolve,
    async wait(): Promise<void> {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          promise,
          new Promise<never>((_resolve, reject) => {
            timeout = setTimeout(() => reject(new Error('Expected test signal was not received.')), 2_000);
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}

function createTransport(
  bus: InMemoryTopicBus,
  options: Partial<KafkaMicroserviceTransportOptions> = {},
): { published: Array<{ message: string; topic: string }>; transport: KafkaMicroserviceTransport } {
  const published: Array<{ message: string; topic: string }> = [];

  const transport = new KafkaMicroserviceTransport({
    consumer: {
      subscribe: async (topic, handler) => {
        await bus.subscribe(topic, handler);
      },
      unsubscribe: async (topic) => {
        await bus.unsubscribe(topic);
      },
    },
    eventTopic: options.eventTopic,
    messageTopic: options.messageTopic,
    producer: {
      publish: async (topic, message) => {
        published.push({ topic, message });
        await bus.publish(topic, message);
      },
    },
    requestTimeoutMs: options.requestTimeoutMs,
    responseTopic: options.responseTopic,
  });

  return { published, transport };
}

describe('KafkaMicroserviceTransport', () => {
  it('supports request/reply send() and event dispatch', async () => {
    const bus = new InMemoryTopicBus();
    const received: string[] = [];
    const { published, transport } = createTransport(bus, {
      requestTimeoutMs: 1_000,
      responseTopic: 'fluo.microservices.responses.client-a',
    });

    await transport.listen(async (packet) => {
      if (packet.kind === 'event') {
        received.push((packet.payload as { message: string }).message);
        return undefined;
      }

      if (packet.pattern === 'math.sum') {
        const input = packet.payload as { a: number; b: number };
        return input.a + input.b;
      }

      return 'ok';
    });

    await transport.emit('audit.login', { message: 'ok' });
    await expect(transport.send('math.sum', { a: 1, b: 2 })).resolves.toBe(3);

    expect(received).toEqual(['ok']);

    const requestFrame = published
      .map(({ message, topic }) => ({
        payload: JSON.parse(message) as {
          kind?: string;
          replyTopic?: string;
          requestId?: string;
        },
        topic,
      }))
      .find((entry) => entry.payload.kind === 'message');

    expect(requestFrame?.topic).toBe('fluo.microservices.messages');
    expect(requestFrame?.payload.replyTopic).toBe('fluo.microservices.responses.client-a');
    expect(typeof requestFrame?.payload.requestId).toBe('string');

    await transport.close();
  });

  it('round-trips request handler failures back to send() caller', async () => {
    const bus = new InMemoryTopicBus();
    const { transport } = createTransport(bus, {
      requestTimeoutMs: 1_000,
    });

    await transport.listen(async () => {
      throw new Error('kafka handler failed');
    });

    await expect(transport.send('audit.login', { message: 'ok' })).rejects.toThrow('kafka handler failed');

    await transport.close();
  });

  it('rejects send() before listen()', async () => {
    const bus = new InMemoryTopicBus();
    const { transport } = createTransport(bus);

    await expect(transport.send('math.sum', { a: 1, b: 2 })).rejects.toThrow(
      'KafkaMicroserviceTransport is not listening. Call listen() before send().',
    );
  });

  it('rejects pending request on timeout', async () => {
    const bus = new InMemoryTopicBus();
    const { transport } = createTransport(bus, {
      requestTimeoutMs: 30,
    });

    await transport.listen(async (packet) => {
      if (packet.kind === 'message') {
        await new Promise<void>(() => undefined);
      }

      return undefined;
    });

    await expect(transport.send('slow.request', { value: 1 })).rejects.toThrow(
      'Kafka request timed out after 30ms waiting for pattern "slow.request".',
    );

    await transport.close();
  });

  it('rejects send() with AbortSignal before publish', async () => {
    const bus = new InMemoryTopicBus();
    const { transport } = createTransport(bus, {
      requestTimeoutMs: 1_000,
    });

    await transport.listen(async () => undefined);

    const controller = new AbortController();
    controller.abort();

    await expect(transport.send('aborted.before.publish', {}, controller.signal)).rejects.toThrow(
      'Kafka request aborted before publish.',
    );

    await transport.close();
  });

  it('does not publish when AbortSignal fires before deferred dispatch', async () => {
    const bus = new InMemoryTopicBus();
    const { published, transport } = createTransport(bus, {
      requestTimeoutMs: 1_000,
    });

    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const pending = transport.send('aborted.deferred', {}, controller.signal);
    controller.abort();

    await expect(pending).rejects.toThrow('Kafka request aborted.');

    const requestFrames = published.filter(({ message }) => {
      const frame = JSON.parse(message) as { kind?: string };
      return frame.kind === 'message';
    });
    expect(requestFrames).toHaveLength(0);

    await transport.close();
  });

  it('rejects send() with AbortSignal after publish', async () => {
    const handlerStarted = createSignal();
    const releaseHandler = createSignal();
    const bus = new InMemoryTopicBus();
    const { transport } = createTransport(bus, {
      requestTimeoutMs: 5_000,
    });

    await transport.listen(async (packet) => {
      if (packet.kind === 'message') {
        handlerStarted.resolve();
        await releaseHandler.wait();
      }

      return undefined;
    });

    const controller = new AbortController();
    const pending = transport.send('aborted.inflight', {}, controller.signal);
    const aborted = expect(pending).rejects.toThrow('Kafka request aborted.');

    await handlerStarted.wait();
    controller.abort();

    await aborted;
    releaseHandler.resolve();

    await transport.close();
  });

  it('keeps concurrent request/reply flows correlated by requestId', async () => {
    const bus = new InMemoryTopicBus();
    const { transport } = createTransport(bus, {
      requestTimeoutMs: 2_000,
    });

    const firstStarted = createSignal();
    const releaseFirst = createSignal();
    await transport.listen(async (packet) => {
      if (packet.kind === 'event') {
        return undefined;
      }

      const input = packet.payload as { value: number };
      if (input.value === 1) {
        firstStarted.resolve();
        await releaseFirst.wait();
      }
      return input.value * 2;
    });

    const first = transport.send('calc.double', { value: 1 });
    await firstStarted.wait();
    const second = transport.send('calc.double', { value: 2 });

    await expect(second).resolves.toBe(4);
    releaseFirst.resolve();
    await expect(first).resolves.toBe(2);

    await transport.close();
  });

  it('rejects pending requests when close() runs before a reply', async () => {
    const bus = new InMemoryTopicBus();
    const { transport } = createTransport(bus, {
      requestTimeoutMs: 5_000,
    });

    await transport.listen(async (packet) => {
      if (packet.kind === 'message') {
        await new Promise<void>(() => undefined);
      }

      return undefined;
    });

    const pending = transport.send('long.running', { value: 1 });
    await transport.close();

    await expect(pending).rejects.toThrow(/Kafka microservice transport closed before/);
  });

  it('leaves caller-owned producer and consumer collaborators open during close()', async () => {
    const bus = new InMemoryTopicBus();
    const disconnectConsumer = vi.fn();
    const disconnectProducer = vi.fn();
    const consumer = {
      disconnect: disconnectConsumer,
      subscribe: async (topic: string, handler: (message: string) => Promise<void> | void) => {
        await bus.subscribe(topic, handler);
      },
      unsubscribe: async (topic: string) => {
        await bus.unsubscribe(topic);
      },
    };
    const producer = {
      disconnect: disconnectProducer,
      publish: async (topic: string, message: string) => {
        await bus.publish(topic, message);
      },
    };
    const transport = new KafkaMicroserviceTransport({
      consumer,
      producer,
    });

    await transport.listen(async () => undefined);
    await transport.close();

    expect(disconnectConsumer).not.toHaveBeenCalled();
    expect(disconnectProducer).not.toHaveBeenCalled();
  });

  it('still rejects pending requests when unsubscribe fails during close', async () => {
    const bus = new InMemoryTopicBus();
    const closeError = new Error('unsubscribe failed');
    const consumer = {
      subscribe: async (topic: string, handler: (message: string) => Promise<void> | void) => {
        await bus.subscribe(topic, handler);
      },
      unsubscribe: async (topic: string) => {
        await bus.unsubscribe(topic);
        throw closeError;
      },
    };
    const transport = new KafkaMicroserviceTransport({
      consumer,
      producer: {
        publish: async (topic, message) => {
          await bus.publish(topic, message);
        },
      },
      requestTimeoutMs: 5_000,
    });

    await transport.listen(async (packet) => {
      if (packet.kind === 'message') {
        await new Promise<void>(() => undefined);
      }

      return undefined;
    });

    const pending = transport.send('long.running', { value: 1 });

    await expect(transport.close()).rejects.toBe(closeError);
    await expect(pending).rejects.toThrow(/Kafka microservice transport closed before/);
  });

  it('does not publish request frames once close() starts', async () => {
    const bus = new InMemoryTopicBus();
    const { published, transport } = createTransport(bus, {
      requestTimeoutMs: 5_000,
    });

    await transport.listen(async (packet) => {
      if (packet.kind === 'message') {
        await new Promise<void>(() => undefined);
      }

      return undefined;
    });

    const pending = transport.send('close.race', { value: 1 });
    await transport.close();

    await expect(pending).rejects.toThrow(/closed before/);

    const requestFrames = published.filter(({ message }) => {
      const frame = JSON.parse(message) as { kind?: string };
      return frame.kind === 'message';
    });

    expect(requestFrames).toHaveLength(0);
  });

  it('rejects listen() during close() without reopening the shutdown state', async () => {
    const bus = new InMemoryTopicBus();
    let releaseUnsubscribe: (() => void) | undefined;
    const unsubscribeGate = new Promise<void>((resolve) => {
      releaseUnsubscribe = resolve;
    });
    const transport = new KafkaMicroserviceTransport({
      consumer: {
        subscribe: async (topic, handler) => {
          await bus.subscribe(topic, handler);
        },
        unsubscribe: async (topic) => {
          await bus.unsubscribe(topic);
          await unsubscribeGate;
        },
      },
      producer: {
        publish: async (topic, message) => {
          await bus.publish(topic, message);
        },
      },
    });

    await transport.listen(async () => undefined);

    const closing = transport.close();

    await expect(transport.listen(async () => undefined)).rejects.toThrow(
      'KafkaMicroserviceTransport is closing. Wait for close() to complete before listen().',
    );
    await expect(transport.emit('still.closing', {})).rejects.toThrow(
      'KafkaMicroserviceTransport is closing. Wait for close() to complete before emit().',
    );

    releaseUnsubscribe?.();
    await closing;
  });

  it('rejects emit() after close() starts', async () => {
    const bus = new InMemoryTopicBus();
    const { transport } = createTransport(bus);

    await transport.listen(async () => undefined);
    await transport.close();

    await expect(transport.emit('after.close', {})).rejects.toThrow(
      'KafkaMicroserviceTransport is closing. Wait for close() to complete before emit().',
    );
  });

  it('rejects the broker callback when an event handler fails', async () => {
    const bus = new InMemoryTopicBus();
    const { transport } = createTransport(bus, {
      requestTimeoutMs: 1_000,
    });

    await transport.listen(async () => {
      throw new Error('kafka handler failed');
    });

    await expect(transport.emit('audit.login', { message: 'ok' })).rejects.toThrow('kafka handler failed');

    await transport.close();
  });

  it('rejects the broker callback when response publication fails', async () => {
    let requestCallback: ((message: string) => Promise<void> | void) | undefined;
    let responsePublishAttempts = 0;
    const responsePublishError = new Error('kafka response publish failed');
    const transport = new KafkaMicroserviceTransport({
      consumer: {
        subscribe: async (topic, handler) => {
          if (topic === 'fluo.microservices.messages') {
            requestCallback = handler;
          }
        },
        unsubscribe: async () => {},
      },
      producer: {
        publish: async (topic) => {
          if (topic === 'test.responses') {
            responsePublishAttempts++;

            if (responsePublishAttempts === 1) {
              throw responsePublishError;
            }
          }
        },
      },
    });

    await transport.listen(async () => 'ok');

    if (!requestCallback) {
      throw new Error('Expected Kafka request callback to be registered.');
    }

    const delivery = requestCallback(
      JSON.stringify({
        kind: 'message',
        pattern: 'audit.login',
        payload: { message: 'ok' },
        replyTopic: 'test.responses',
        requestId: 'request-1',
      }),
    );

    await expect(Promise.resolve(delivery)).rejects.toBe(responsePublishError);
    expect(responsePublishAttempts).toBe(1);

    await transport.close();
  });

  it('unsubscribes already-subscribed topics when a later subscribe fails during listen()', async () => {
    const subscribed: string[] = [];
    const unsubscribed: string[] = [];
    let callCount = 0;

    const transport = new KafkaMicroserviceTransport({
      consumer: {
        subscribe: async (topic) => {
          callCount++;

          if (callCount === 2) {
            throw new Error('subscribe failed on second topic');
          }

          subscribed.push(topic);
        },
        unsubscribe: async (topic) => {
          unsubscribed.push(topic);
        },
      },
      producer: {
        publish: async () => {},
      },
    });

    await expect(transport.listen(() => Promise.resolve(undefined))).rejects.toThrow(
      'subscribe failed on second topic',
    );

    expect(subscribed).toHaveLength(1);
    expect(unsubscribed).toEqual(subscribed);
  });
});
