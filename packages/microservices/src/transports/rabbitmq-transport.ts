import type { MicroserviceTransport, MicroserviceTransportLogger, TransportHandler } from '../types.js';
import { logTransportEventHandlerFailure } from './event-handler-logger.js';

interface RabbitMqConsumerLike {
  consume(queue: string, handler: (message: string) => Promise<void> | void): Promise<void>;
  cancel(queue: string): Promise<void>;
}

interface RabbitMqPublisherLike {
  publish(queue: string, message: string): Promise<void>;
}

interface RabbitMqTransportMessage {
  readonly error?: string;
  readonly kind: 'event' | 'message' | 'response';
  readonly pattern: string;
  readonly payload?: unknown;
  readonly replyTo?: string;
  readonly requestId?: string;
}

/** Options for configuring the RabbitMQ microservice transport. */
export interface RabbitMqMicroserviceTransportOptions {
  consumer: RabbitMqConsumerLike;
  eventQueue?: string;
  messageQueue?: string;
  publisher: RabbitMqPublisherLike;
  requestTimeoutMs?: number;
  responseQueue?: string;
}

/**
 * RabbitMQ transport for queue-backed request-response and event delivery.
 *
 * The adapter uses dedicated event, message, and response queues so applications can keep
 * a queue-oriented topology while still consuming the generic Fluo transport API.
 */
export class RabbitMqMicroserviceTransport implements MicroserviceTransport {
  /**
   * Creates a RabbitMQ transport from caller-owned publisher and consumer collaborators.
   *
   * @param options RabbitMQ collaborators and queue configuration.
   * @returns A configured RabbitMQ transport.
   */
  static create(options: RabbitMqMicroserviceTransportOptions): RabbitMqMicroserviceTransport {
    return new RabbitMqMicroserviceTransport(options);
  }

  private closePromise: Promise<void> | undefined;
  private closing = false;
  private handler: TransportHandler | undefined;
  private listening = false;
  private listenPromise: Promise<void> | undefined;
  private logger: MicroserviceTransportLogger | undefined;
  private readonly eventQueue: string;
  private readonly messageQueue: string;
  private readonly pending = new Map<
    string,
    {
      reject: (error: unknown) => void;
      resolve: (value: unknown) => void;
      timeout: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly requestTimeoutMs: number;
  private readonly responseQueue: string;
  private readonly subscribedQueues = new Set<string>();

  private logEventHandlerFailure(error: unknown): void {
    try {
      logTransportEventHandlerFailure(this.logger, 'RabbitMqMicroserviceTransport', error);
    } catch {
      // A failing logger must not mask the event failure the broker still has to observe.
    }
  }

  /**
   * Registers the runtime logger that receives inbound event handler failures.
   *
   * @param logger Logger used to report event handler failures.
   */
  setLogger(logger: MicroserviceTransportLogger): void {
    this.logger = logger;
  }

  /**
   * Creates a RabbitMQ transport with explicit consumer and publisher collaborators.
   *
   * @param options Queue names and timeout settings for request-response traffic.
   */
  constructor(private readonly options: RabbitMqMicroserviceTransportOptions) {
    this.eventQueue = options.eventQueue ?? 'fluo.microservices.events';
    this.messageQueue = options.messageQueue ?? 'fluo.microservices.messages';
    this.responseQueue = options.responseQueue ?? `fluo.microservices.responses.${crypto.randomUUID()}`;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 3_000;
  }

  /**
   * Starts consuming the configured event, message, and response queues.
   *
   * @param handler Runtime callback invoked for inbound event and message packets.
   * @returns A promise that resolves once queue consumers are registered.
   */
  async listen(handler: TransportHandler): Promise<void> {
    if (this.closing) {
      if (this.closePromise) {
        throw new Error('RabbitMqMicroserviceTransport is closing. Wait for close() to complete before listen().');
      }

      if (this.subscribedQueues.size > 0) {
        throw new Error('RabbitMQ consumer cleanup is incomplete. Call close() again before listen().');
      }

      this.closing = false;
    }

    this.handler = handler;

    if (this.listening) {
      return;
    }

    if (this.listenPromise) {
      await this.listenPromise;
      return;
    }

    this.listenPromise = (async () => {
      const queues = new Set([this.eventQueue, this.messageQueue, this.responseQueue]);

      try {
        for (const queue of queues) {
          await this.options.consumer.consume(queue, (message) => this.handleInboundMessage(message));

          this.subscribedQueues.add(queue);
        }
      } catch (error) {
        for (const queue of this.subscribedQueues) {
          await this.options.consumer.cancel(queue).catch(() => undefined);
        }

        this.subscribedQueues.clear();

        throw error;
      }

      this.listening = true;
    })();

    try {
      await this.listenPromise;
    } finally {
      this.listenPromise = undefined;
    }
  }

  /**
   * Sends one request-response message through RabbitMQ.
   *
   * @param pattern Pattern identifying the remote message handler.
   * @param payload Serializable request payload.
   * @param signal Optional abort signal used to cancel the request.
   * @returns The remote handler response payload.
   */
  async send(pattern: string, payload: unknown, signal?: AbortSignal): Promise<unknown> {
    if (this.closing) {
      throw new Error('RabbitMqMicroserviceTransport is closing. Wait for close() to complete before send().');
    }

    if (this.listenPromise) {
      await this.listenPromise;
    }

    if (!this.listening) {
      throw new Error('RabbitMqMicroserviceTransport is not listening. Call listen() before send().');
    }

    const requestId = crypto.randomUUID();
    const message: RabbitMqTransportMessage = {
      kind: 'message',
      pattern,
      payload,
      replyTo: this.responseQueue,
      requestId,
    };

    return await new Promise<unknown>((resolve, reject) => {
      let abortHandler: (() => void) | undefined;
      let settled = false;
      const timeout = setTimeout(() => {
        settle(() => {
          reject(
            new Error(`RabbitMQ request timed out after ${this.requestTimeoutMs}ms waiting for pattern "${pattern}".`),
          );
        });
      }, this.requestTimeoutMs);

      const cleanup = () => {
        clearTimeout(timeout);
        this.pending.delete(requestId);

        if (abortHandler && signal) {
          signal.removeEventListener('abort', abortHandler);
        }
      };

      const settle = (callback: () => void) => {
        if (settled) {
          return;
        }

        settled = true;
        cleanup();
        callback();
      };

      this.pending.set(requestId, {
        reject: (error: unknown) => {
          settle(() => {
            reject(error);
          });
        },
        resolve: (value: unknown) => {
          settle(() => {
            resolve(value);
          });
        },
        timeout,
      });

      if (signal) {
        if (signal.aborted) {
          settle(() => {
            reject(new Error('RabbitMQ request aborted before publish.'));
          });
          return;
        }

        abortHandler = () => {
          settle(() => {
            reject(new Error('RabbitMQ request aborted.'));
          });
        };

        signal.addEventListener('abort', abortHandler, { once: true });
      }

      void Promise.resolve()
        .then(async () => {
          if (settled) {
            return;
          }

          if (signal?.aborted) {
            settle(() => {
              reject(new Error('RabbitMQ request aborted before publish.'));
            });
            return;
          }

          if (this.closing) {
            settle(() => {
              reject(new Error('RabbitMQ microservice transport closed before request dispatch.'));
            });
            return;
          }

          await this.options.publisher.publish(this.messageQueue, JSON.stringify(message));
        })
        .catch((error: unknown) => {
          settle(() => {
            reject(error instanceof Error ? error : new Error('Failed to publish RabbitMQ request.'));
          });
        });
    });
  }

  /**
   * Emits one fire-and-forget event through RabbitMQ.
   *
   * @param pattern Pattern identifying the remote event handler.
   * @param payload Serializable event payload.
   * @returns A promise that resolves once the event is published.
   */
  async emit(pattern: string, payload: unknown): Promise<void> {
    if (this.closing) {
      throw new Error('RabbitMqMicroserviceTransport is closing. Wait for close() to complete before emit().');
    }

    const message: RabbitMqTransportMessage = {
      kind: 'event',
      pattern,
      payload,
    };

    await this.options.publisher.publish(this.eventQueue, JSON.stringify(message));
  }

  /**
   * Cancels queue consumers and rejects any in-flight requests.
   *
   * @returns A promise that resolves once shutdown cleanup completes.
   */
  async close(): Promise<void> {
    if (this.closePromise) {
      await this.closePromise;
      return;
    }

    this.closing = true;
    this.closePromise = (async () => {
      let closeError: unknown;
      let listenError: unknown;

      if (this.listenPromise) {
        try {
          await this.listenPromise;
        } catch (error) {
          listenError = error;
        }
      }

      try {
        for (const queue of [...this.subscribedQueues]) {
          try {
            await this.options.consumer.cancel(queue);
            this.subscribedQueues.delete(queue);
          } catch (error) {
            closeError ??= error;
          }
        }
      } finally {
        this.rejectPendingRequests(new Error('RabbitMQ microservice transport closed before response.'));
        this.listening = false;
        this.handler = undefined;
      }

      if (listenError) {
        throw listenError;
      }

      if (closeError) {
        throw closeError;
      }
    })();

    try {
      await this.closePromise;
    } finally {
      this.closePromise = undefined;
    }
  }

  private async handleInboundMessage(rawMessage: string): Promise<void> {
    let message: RabbitMqTransportMessage;

    try {
      message = JSON.parse(rawMessage) as RabbitMqTransportMessage;
    } catch {
      return;
    }

    if (message.kind === 'response') {
      this.handleResponse(message);
      return;
    }

    if (!this.handler) {
      return;
    }

    if (message.kind === 'event') {
      try {
        await this.handler({
          kind: 'event',
          pattern: message.pattern,
          payload: message.payload,
        });
      } catch (error) {
        this.logEventHandlerFailure(error);
        throw error;
      }

      return;
    }

    if (message.kind === 'message' && message.requestId) {
      await this.handleRequest(message);
    }
  }

  private async handleRequest(message: RabbitMqTransportMessage): Promise<void> {
    if (!this.handler || !message.requestId) {
      return;
    }

    const replyQueue =
      typeof message.replyTo === 'string' && message.replyTo.length > 0 ? message.replyTo : this.responseQueue;

    let payload: unknown;

    try {
      payload = await this.handler({
        kind: 'message',
        pattern: message.pattern,
        payload: message.payload,
        requestId: message.requestId,
      });
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'Unhandled microservice error';

      await this.options.publisher.publish(
        replyQueue,
        JSON.stringify({
          error: errorMessage,
          kind: 'response',
          pattern: message.pattern,
          requestId: message.requestId,
        } satisfies RabbitMqTransportMessage),
      );
      return;
    }

    await this.options.publisher.publish(
      replyQueue,
      JSON.stringify({
        kind: 'response',
        pattern: message.pattern,
        payload,
        requestId: message.requestId,
      } satisfies RabbitMqTransportMessage),
    );
  }

  private handleResponse(message: RabbitMqTransportMessage): void {
    if (!message.requestId) {
      return;
    }

    const pending = this.pending.get(message.requestId);

    if (!pending) {
      return;
    }

    this.pending.delete(message.requestId);

    if (message.error) {
      pending.reject(new Error(message.error));
      return;
    }

    pending.resolve(message.payload);
  }

  private rejectPendingRequests(error: Error): void {
    for (const [requestId, entry] of this.pending) {
      clearTimeout(entry.timeout);
      this.pending.delete(requestId);
      entry.reject(error);
    }
  }
}
