import { describe, expect, it, vi } from 'vitest';

import { RabbitMqMicroserviceTransport } from './rabbitmq-transport.js';

class InMemoryQueueBus {
  private readonly listeners = new Map<string, Set<(message: string) => Promise<void> | void>>();
  private readonly deliveryIndex = new Map<string, number>();

  async publish(queue: string, message: string): Promise<void> {
    const handlers = this.listeners.get(queue);

    if (!handlers || handlers.size === 0) {
      return;
    }

    const orderedHandlers = [...handlers];
    const nextIndex = this.deliveryIndex.get(queue) ?? 0;
    const handler = orderedHandlers[nextIndex % orderedHandlers.length];

    this.deliveryIndex.set(queue, (nextIndex + 1) % orderedHandlers.length);
    await handler(message);
  }

  async subscribe(queue: string, handler: (message: string) => Promise<void> | void): Promise<void> {
    const handlers = this.listeners.get(queue) ?? new Set<(message: string) => Promise<void> | void>();
    handlers.add(handler);
    this.listeners.set(queue, handlers);
  }

  async unsubscribe(queue: string): Promise<void> {
    this.listeners.delete(queue);
    this.deliveryIndex.delete(queue);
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

describe('RabbitMqMicroserviceTransport', () => {
  it('supports request/reply send() and event dispatch', async () => {
    const bus = new InMemoryQueueBus();
    const events: string[] = [];
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
    });

    await transport.listen(async (packet) => {
      if (packet.kind === 'event') {
        events.push((packet.payload as { value: string }).value);
        return undefined;
      }

      const input = packet.payload as { a: number; b: number };
      return input.a + input.b;
    });

    await expect(transport.send('math.sum', { a: 2, b: 5 })).resolves.toBe(7);
    await transport.emit('audit.event', { value: 'ok' });
    expect(events).toEqual(['ok']);

    await transport.close();
  });

  it('uses instance-scoped default response queues so concurrent instances do not steal replies', async () => {
    const bus = new InMemoryQueueBus();
    const createTransport = () =>
      new RabbitMqMicroserviceTransport({
        consumer: {
          async cancel(queue) {
            await bus.unsubscribe(queue);
          },
          async consume(queue, handler) {
            await bus.subscribe(queue, handler);
          },
        },
        publisher: {
          async publish(queue, message) {
            await bus.publish(queue, message);
          },
        },
        requestTimeoutMs: 200,
      });

    const firstTransport = createTransport();
    const secondTransport = createTransport();
    const firstStarted = createSignal();
    const releaseFirst = createSignal();

    await firstTransport.listen(async (packet) => {
      if (packet.kind !== 'message') {
        return undefined;
      }

      const input = packet.payload as { value: string };
      firstStarted.resolve();
      await releaseFirst.wait();
      return input.value;
    });

    await secondTransport.listen(async (packet) => {
      if (packet.kind !== 'message') {
        return undefined;
      }

      const input = packet.payload as { value: string };
      return input.value;
    });

    const first = firstTransport.send('reply.safe', { value: 'first' });
    await firstStarted.wait();
    await expect(secondTransport.send('reply.safe', { value: 'second' })).resolves.toBe('second');
    releaseFirst.resolve();
    await expect(first).resolves.toBe('first');

    await firstTransport.close();
    await secondTransport.close();
  });

  it('round-trips handler failures to send() caller', async () => {
    const bus = new InMemoryQueueBus();
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
    });

    await transport.listen(async (packet) => {
      if (packet.kind === 'message') {
        throw new Error('rabbit handler failed');
      }

      return undefined;
    });

    await expect(transport.send('math.sum', { a: 1, b: 2 })).rejects.toThrow('rabbit handler failed');

    await transport.close();
  });

  it('rejects pending requests on timeout', async () => {
    const bus = new InMemoryQueueBus();
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
      requestTimeoutMs: 50,
    });

    await transport.listen(async () => {
      await new Promise<void>(() => {});
    });

    await expect(transport.send('slow.pattern', {})).rejects.toThrow(
      /RabbitMQ request timed out after 50ms waiting for pattern "slow.pattern"/,
    );

    await transport.close();
  });

  it('supports concurrent request/reply flows with deterministic correlation', async () => {
    const firstStarted = createSignal();
    const releaseFirst = createSignal();
    const bus = new InMemoryQueueBus();
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
      requestTimeoutMs: 1_000,
    });

    await transport.listen(async (packet) => {
      if (packet.kind !== 'message') {
        return undefined;
      }

      const input = packet.payload as { value: number };
      if (input.value === 1) {
        firstStarted.resolve();
        await releaseFirst.wait();
      }
      return input.value;
    });

    const first = transport.send('math.delayed', { value: 1 });
    await firstStarted.wait();
    const second = transport.send('math.delayed', { value: 2 });

    await expect(second).resolves.toBe(2);
    releaseFirst.resolve();
    await expect(first).resolves.toBe(1);

    await transport.close();
  });

  it('ignores late replies after timeout and keeps later requests healthy', async () => {
    const releaseLateReply = createSignal();
    const lateReplyDelivered = createSignal();
    const bus = new InMemoryQueueBus();
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
          const frame = JSON.parse(message) as { kind: string; pattern: string };
          if (frame.kind === 'response' && frame.pattern === 'slow.once') {
            lateReplyDelivered.resolve();
          }
        },
      },
      requestTimeoutMs: 20,
    });

    await transport.listen(async (packet) => {
      if (packet.kind !== 'message') {
        return undefined;
      }

      if (packet.pattern === 'slow.once') {
        await releaseLateReply.wait();
        return 'late';
      }

      return 'fast';
    });

    await expect(transport.send('slow.once', {})).rejects.toThrow(
      /RabbitMQ request timed out after 20ms waiting for pattern "slow.once"/,
    );
    releaseLateReply.resolve();
    await lateReplyDelivered.wait();
    await expect(transport.send('fast.next', {})).resolves.toBe('fast');

    await transport.close();
  });

  it('rejects all pending requests on shutdown', async () => {
    const bus = new InMemoryQueueBus();
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
      requestTimeoutMs: 5_000,
    });

    await transport.listen(async () => {
      await new Promise<void>(() => {});
    });

    const first = transport.send('never.one', {});
    const second = transport.send('never.two', {});

    await transport.close();

    await expect(Promise.all([first, second])).rejects.toThrow(/RabbitMQ microservice transport closed before/);
  });

  it('leaves caller-owned publisher and connection collaborators open during close()', async () => {
    const bus = new InMemoryQueueBus();
    const closeConnection = vi.fn();
    const closePublisher = vi.fn();
    const consumer = {
      async cancel(queue: string) {
        await bus.unsubscribe(queue);
      },
      closeConnection,
      async consume(queue: string, handler: (message: string) => Promise<void> | void) {
        await bus.subscribe(queue, handler);
      },
    };
    const publisher = {
      close: closePublisher,
      async publish(queue: string, message: string) {
        await bus.publish(queue, message);
      },
    };
    const transport = new RabbitMqMicroserviceTransport({
      consumer,
      publisher,
    });

    await transport.listen(async () => undefined);
    await transport.close();

    expect(closeConnection).not.toHaveBeenCalled();
    expect(closePublisher).not.toHaveBeenCalled();
  });

  it('still rejects pending requests when queue cancellation fails during close', async () => {
    const bus = new InMemoryQueueBus();
    const closeError = new Error('cancel failed');
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
          throw closeError;
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
      requestTimeoutMs: 5_000,
    });

    await transport.listen(async () => {
      await new Promise<void>(() => undefined);
    });

    const pending = transport.send('never.close', {});

    await expect(transport.close()).rejects.toBe(closeError);
    await expect(pending).rejects.toThrow(/RabbitMQ microservice transport closed before/);
  });

  it('retries cleanup only for queues whose cancellation failed', async () => {
    const cancelledQueues: string[] = [];
    const closeError = new Error('message queue cancellation failed');
    let messageQueueCancellationFailed = false;
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          cancelledQueues.push(queue);

          if (queue === 'test.messages' && !messageQueueCancellationFailed) {
            messageQueueCancellationFailed = true;
            throw closeError;
          }
        },
        async consume() {},
      },
      eventQueue: 'test.events',
      messageQueue: 'test.messages',
      publisher: {
        async publish() {},
      },
      responseQueue: 'test.responses',
    });

    await transport.listen(async () => undefined);

    await expect(transport.close()).rejects.toBe(closeError);
    await expect(transport.listen(async () => undefined)).rejects.toThrow(
      'RabbitMQ consumer cleanup is incomplete. Call close() again before listen().',
    );

    await expect(transport.close()).resolves.toBeUndefined();
    expect(cancelledQueues).toEqual(['test.events', 'test.messages', 'test.responses', 'test.messages']);
  });

  it('documents startup/reconnect/shutdown queue lifecycle behavior', async () => {
    const bus = new InMemoryQueueBus();
    const consumedQueues: string[] = [];
    const cancelledQueues: string[] = [];
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          cancelledQueues.push(queue);
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          consumedQueues.push(queue);
          await bus.subscribe(queue, handler);
        },
      },
      eventQueue: 'test.events',
      messageQueue: 'test.messages',
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
      responseQueue: 'test.responses',
    });

    await transport.listen(async (packet) => {
      if (packet.kind === 'message') {
        return 'pong';
      }

      return undefined;
    });

    expect(consumedQueues.sort()).toEqual(['test.events', 'test.messages', 'test.responses']);
    await expect(transport.send('health.ping', {})).resolves.toBe('pong');

    await transport.close();

    expect(cancelledQueues.sort()).toEqual(['test.events', 'test.messages', 'test.responses']);

    await transport.listen(async (packet) => {
      if (packet.kind === 'message') {
        return 'reconnected';
      }

      return undefined;
    });

    await expect(transport.send('health.ping', {})).resolves.toBe('reconnected');
    await transport.close();

    expect(consumedQueues).toHaveLength(6);
    expect(cancelledQueues).toHaveLength(6);
  });

  it('rejects send() before listen()', async () => {
    const bus = new InMemoryQueueBus();
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
    });

    await expect(transport.send('math.sum', { a: 1, b: 2 })).rejects.toThrow(
      'RabbitMqMicroserviceTransport is not listening. Call listen() before send().',
    );
  });

  it('rejects send() after close() starts', async () => {
    const bus = new InMemoryQueueBus();
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
    });

    await transport.listen(async () => 'ok');
    await transport.close();

    await expect(transport.send('after.close', {})).rejects.toThrow(
      'RabbitMqMicroserviceTransport is closing. Wait for close() to complete before send().',
    );
  });

  it('does not publish a request frame when send() is aborted before deferred publish', async () => {
    const bus = new InMemoryQueueBus();
    const published: string[] = [];
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          published.push(message);
          await bus.publish(queue, message);
        },
      },
      requestTimeoutMs: 5_000,
    });

    await transport.listen(async () => 'ok');

    const controller = new AbortController();
    const pending = transport.send('aborted.before.deferred.publish', {}, controller.signal);
    controller.abort();

    await expect(pending).rejects.toThrow('RabbitMQ request aborted.');
    expect(published.filter((message) => (JSON.parse(message) as { kind?: string }).kind === 'message')).toHaveLength(
      0,
    );

    await transport.close();
  });

  it('removes AbortSignal listener when a request resolves', async () => {
    const bus = new InMemoryQueueBus();
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
    });

    await transport.listen(async () => 'ok');

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');

    await expect(transport.send('cleanup.resolve', {}, controller.signal)).resolves.toBe('ok');
    expect(removeEventListenerSpy).toHaveBeenCalledWith('abort', expect.any(Function));

    await transport.close();
  });

  it('does not publish request frames once close() starts', async () => {
    const bus = new InMemoryQueueBus();
    const published: string[] = [];
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          published.push(message);
          await bus.publish(queue, message);
        },
      },
      requestTimeoutMs: 5_000,
    });

    await transport.listen(async () => {
      await new Promise<void>(() => undefined);
    });

    const pending = transport.send('close.race', {});
    await transport.close();

    await expect(pending).rejects.toThrow(/closed before/);
    expect(published.filter((message) => (JSON.parse(message) as { kind?: string }).kind === 'message')).toHaveLength(
      0,
    );
  });

  it('rejects listen() during close() without reopening the shutdown state', async () => {
    const bus = new InMemoryQueueBus();
    let releaseCancel: (() => void) | undefined;
    let resolveCancelStarted: (() => void) | undefined;
    let cancelBlocked = false;
    const cancelStarted = new Promise<void>((resolve) => {
      resolveCancelStarted = resolve;
    });
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          if (!cancelBlocked) {
            cancelBlocked = true;
            resolveCancelStarted?.();
            await new Promise<void>((resolve) => {
              releaseCancel = resolve;
            });
          }

          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
    });

    await transport.listen(async () => 'ok');

    const closing = transport.close();
    await cancelStarted;

    await expect(transport.listen(async () => undefined)).rejects.toThrow(
      'RabbitMqMicroserviceTransport is closing. Wait for close() to complete before listen().',
    );
    await expect(transport.emit('still.closing', {})).rejects.toThrow(
      'RabbitMqMicroserviceTransport is closing. Wait for close() to complete before emit().',
    );

    releaseCancel?.();
    await closing;
  });

  it('rejects emit() after close() starts', async () => {
    const bus = new InMemoryQueueBus();
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
    });

    await transport.listen(async () => undefined);
    await transport.close();

    await expect(transport.emit('after.close', {})).rejects.toThrow(
      'RabbitMqMicroserviceTransport is closing. Wait for close() to complete before emit().',
    );
  });

  it('rejects the broker callback when an event handler fails', async () => {
    const bus = new InMemoryQueueBus();
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        async cancel(queue) {
          await bus.unsubscribe(queue);
        },
        async consume(queue, handler) {
          await bus.subscribe(queue, handler);
        },
      },
      publisher: {
        async publish(queue, message) {
          await bus.publish(queue, message);
        },
      },
    });

    await transport.listen(async (packet) => {
      if (packet.kind === 'event') {
        throw new Error('rabbit event handler failed');
      }

      return undefined;
    });

    await expect(transport.emit('audit.logout', { value: 'bye' })).rejects.toThrow('rabbit event handler failed');

    await transport.close();
  });

  it('rejects the broker callback when response publication fails', async () => {
    let requestCallback: ((message: string) => Promise<void> | void) | undefined;
    let responsePublishAttempts = 0;
    const responsePublishError = new Error('rabbit response publish failed');
    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        cancel: async () => {},
        consume: async (queue, handler) => {
          if (queue === 'fluo.microservices.messages') {
            requestCallback = handler;
          }
        },
      },
      publisher: {
        publish: async (queue) => {
          if (queue === 'test.responses') {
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
      throw new Error('Expected RabbitMQ request callback to be registered.');
    }

    const delivery = requestCallback(
      JSON.stringify({
        kind: 'message',
        pattern: 'audit.logout',
        payload: { value: 'bye' },
        replyTo: 'test.responses',
        requestId: 'request-1',
      }),
    );

    await expect(Promise.resolve(delivery)).rejects.toBe(responsePublishError);
    expect(responsePublishAttempts).toBe(1);

    await transport.close();
  });

  it('cancels already-subscribed queues when a later consume fails during listen()', async () => {
    const subscribed: string[] = [];
    const cancelled: string[] = [];
    let callCount = 0;

    const transport = new RabbitMqMicroserviceTransport({
      consumer: {
        consume: async (queue) => {
          callCount++;

          if (callCount === 2) {
            throw new Error('consume failed on second queue');
          }

          subscribed.push(queue);
        },
        cancel: async (queue) => {
          cancelled.push(queue);
        },
      },
      publisher: {
        publish: async () => {},
      },
    });

    await expect(transport.listen(() => Promise.resolve(undefined))).rejects.toThrow('consume failed on second queue');

    expect(subscribed).toHaveLength(1);
    expect(cancelled).toEqual(subscribed);
  });
});
