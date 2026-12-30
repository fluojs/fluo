import type { Server, Socket } from 'node:net';

import type {
  MicroserviceTransport,
  MicroserviceTransportLogger,
  TransportHandler,
  TransportPacket,
} from '../types.js';
import { logTransportEventHandlerFailure } from './event-handler-logger.js';

interface WireResponse {
  error?: string;
  payload?: unknown;
  requestId: string;
}

/** Options for configuring the TCP microservice transport. */
export interface TcpMicroserviceTransportOptions {
  /** Host interface used for listening and outbound loopback connections. */
  host?: string;
  /** Maximum newline-delimited frame size accepted by the transport. */
  maxFrameBytes?: number;
  /** TCP port to bind. Use `0` to request an ephemeral listener port. */
  port: number;
  /** Request timeout for outbound request-response sends. */
  requestTimeoutMs?: number;
}

const DEFAULT_MAX_FRAME_BYTES = 1_048_576;

// allow: SIZE_OK — TCP framing and lifecycle form one transport state machine; splitting it is outside this focused fix.
/**
 * Lightweight TCP transport for request-response messages and fire-and-forget events.
 *
 * This adapter uses newline-delimited JSON frames over raw sockets and is intended for
 * simple first-party microservice setups where both sides can share the same framing contract.
 */
export class TcpMicroserviceTransport implements MicroserviceTransport {
  /** Indicates that TCP owns the listener server and active socket resources it closes. */
  readonly ownsResources = true;

  private boundPort: number | undefined;
  private closing = false;
  private closePromise: Promise<void> | undefined;
  private handler: TransportHandler | undefined;
  private listenPromise: Promise<void> | undefined;
  private server: Server | undefined;

  /**
   * Creates a TCP transport from its explicit listener configuration.
   *
   * @param options TCP listener and request configuration.
   * @returns A configured TCP transport.
   */
  static create(options: TcpMicroserviceTransportOptions): TcpMicroserviceTransport {
    return new TcpMicroserviceTransport(options);
  }
  private serverPromise: Promise<Server> | undefined;
  private readonly sockets = new Set<Socket>();
  private readonly host: string;
  private readonly maxFrameBytes: number;
  private readonly requestTimeoutMs: number;
  private logger: MicroserviceTransportLogger | undefined;

  /**
   * Creates a TCP transport bound to one host/port pair.
   *
   * @param options TCP host, port, and request-timeout settings.
   */
  constructor(private readonly options: TcpMicroserviceTransportOptions) {
    this.host = options.host ?? '127.0.0.1';
    this.maxFrameBytes = options.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 3_000;
  }

  setLogger(logger: MicroserviceTransportLogger): void {
    this.logger = logger;
  }

  /**
   * Starts the TCP server and registers the runtime packet handler.
   *
   * @param handler Runtime callback invoked for inbound event and message packets.
   * @returns A promise that resolves once the TCP server is listening.
   */
  async listen(handler: TransportHandler): Promise<void> {
    if (this.closing) {
      throw new Error('TcpMicroserviceTransport is closing. Wait for close() to complete before listen().');
    }

    this.handler = handler;

    if (this.listenPromise) {
      await this.listenPromise;
      return;
    }

    this.listenPromise = this.startListening();

    try {
      await this.listenPromise;
    } finally {
      this.listenPromise = undefined;
    }
  }

  private async startListening(): Promise<void> {
    const server = await this.ensureServer();

    if (this.closing) {
      throw new Error('TcpMicroserviceTransport is closing. Wait for close() to complete before listen().');
    }

    if (server.listening) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.options.port, this.host, () => {
        server.off('error', reject);
        this.boundPort = this.resolveBoundPort();
        resolve();
      });
    });

    if (this.closing) {
      throw new Error('TcpMicroserviceTransport is closing. Wait for close() to complete before listen().');
    }
  }

  /**
   * Emits one fire-and-forget event over the TCP transport.
   *
   * @param pattern Pattern identifying the remote event handler.
   * @param payload Serializable payload sent to the remote runtime.
   * @returns A promise that resolves after the event frame is written.
   */
  async emit(pattern: string, payload: unknown): Promise<void> {
    this.assertAcceptingOutbound('emit');
    await this.sendWirePacket({ kind: 'event', pattern, payload });
  }

  /**
   * Sends one request-response message over the TCP transport.
   *
   * @param pattern Pattern identifying the remote message handler.
   * @param payload Serializable request payload.
   * @param signal Optional abort signal used to cancel the request.
   * @returns The remote handler response payload.
   */
  async send(pattern: string, payload: unknown, signal?: AbortSignal): Promise<unknown> {
    this.assertAcceptingOutbound('send');
    const requestId = randomRequestId();
    return await this.sendWirePacket({ kind: 'message', pattern, payload, requestId }, signal);
  }

  /**
   * Closes the TCP server and destroys any active sockets.
   *
   * @returns A promise that resolves once the server is fully closed.
   */
  close(): Promise<void> {
    this.closing = true;
    this.closePromise ??= (async () => {
      let listenError: unknown;

      if (this.listenPromise) {
        try {
          await this.listenPromise;
        } catch (error) {
          listenError = error;
        }
      }

      for (const socket of this.sockets) {
        socket.destroy();
      }

      this.sockets.clear();

      if (!this.server?.listening) {
        this.boundPort = undefined;
        if (listenError) {
          throw listenError;
        }

        return;
      }

      await new Promise<void>((resolve, reject) => {
        this.server?.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });

      this.boundPort = undefined;

      if (listenError) {
        throw listenError;
      }
    })();

    return this.closePromise;
  }

  private async handleInboundPacket(socket: Socket, packet: TransportPacket): Promise<void> {
    if (!this.handler) {
      return;
    }

    if (packet.kind === 'event') {
      try {
        await this.handler(packet);
      } catch (error) {
        logTransportEventHandlerFailure(this.logger, 'TcpMicroserviceTransport', error);
      }
      return;
    }

    const requestId = packet.requestId;

    if (!requestId) {
      return;
    }

    try {
      const payload = await this.handler(packet);
      this.writeLine(socket, this.serializeFrame({ payload, requestId } satisfies WireResponse));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unhandled microservice error';

      try {
        this.writeLine(socket, this.serializeFrame({ error: message, requestId } satisfies WireResponse));
      } catch {
        socket.destroy();
      }
    }
  }

  private async sendWirePacket(packet: TransportPacket, signal?: AbortSignal): Promise<unknown> {
    const serializedPacket = this.serializeFrame(packet);
    const { Socket } = await import('node:net');

    return await new Promise<unknown>((resolve, reject) => {
      const socket = new Socket();
      let settled = false;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;

      const cleanup = () => {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }

        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }

        socket.removeAllListeners();
      };

      const settle = (callback: () => void) => {
        if (settled) {
          return;
        }

        settled = true;
        cleanup();
        callback();
      };

      const fail = (error: unknown) => {
        settle(() => {
          socket.destroy();
          reject(error);
        });
      };

      if (signal) {
        if (signal.aborted) {
          fail(new Error('Microservice send aborted before dispatch.'));
          return;
        }

        onAbort = () => {
          fail(new Error('Microservice send aborted.'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }

      timeoutId = setTimeout(() => {
        fail(new Error(`Microservice TCP request timed out after ${String(this.requestTimeoutMs)}ms.`));
      }, this.requestTimeoutMs);

      if (packet.kind === 'event') {
        socket.once('connect', () => {
          try {
            this.writeLine(socket, serializedPacket);
            settle(() => {
              socket.end();
              resolve(undefined);
            });
          } catch (error) {
            fail(error);
          }
        });
      } else {
        this.bindSocketParser<WireResponse>(socket, (value) => {
          const response = value as WireResponse;

          if (response.requestId !== packet.requestId) {
            return;
          }

          if (response.error) {
            fail(new Error(response.error));
            return;
          }

          settle(() => {
            socket.end();
            resolve(response.payload);
          });
        });

        socket.once('connect', () => {
          try {
            this.writeLine(socket, serializedPacket);
          } catch (error) {
            fail(error);
          }
        });
      }

      socket.once('error', fail);
      try {
        this.assertAcceptingOutbound(packet.kind === 'event' ? 'emit' : 'send');
      } catch (error) {
        fail(error);
        return;
      }

      socket.connect(this.resolveConnectPort(), this.host);
    });
  }

  private assertAcceptingOutbound(operation: 'emit' | 'send'): void {
    if (this.closing) {
      throw new Error(`TcpMicroserviceTransport is closing. Wait for close() to complete before ${operation}().`);
    }

    if (!this.server?.listening || typeof this.boundPort !== 'number') {
      throw new Error(`TcpMicroserviceTransport is not listening. Call listen() before ${operation}().`);
    }
  }

  private resolveConnectPort(): number {
    if (typeof this.boundPort === 'number') {
      return this.boundPort;
    }

    return this.options.port;
  }

  private resolveBoundPort(): number {
    const address = this.server?.address();

    if (address && typeof address === 'object') {
      return address.port;
    }

    return this.options.port;
  }

  private async ensureServer(): Promise<Server> {
    if (this.server) {
      return this.server;
    }

    this.serverPromise ??= (async () => {
      const { createServer } = await import('node:net');
      const server = createServer((socket) => {
        this.sockets.add(socket);
        this.bindSocketParser<TransportPacket>(socket, async (packet) => this.handleInboundPacket(socket, packet));
        socket.once('close', () => this.sockets.delete(socket));
      });
      this.server = server;

      return server;
    })();

    try {
      return await this.serverPromise;
    } catch (error) {
      this.serverPromise = undefined;
      throw error;
    }
  }

  private bindSocketParser<TPacket>(socket: Socket, onPacket: (packet: TPacket) => void): void {
    let buffer: Buffer = Buffer.alloc(0);

    socket.on('data', (chunk: Buffer | string) => {
      const chunkBuffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      buffer = buffer.length === 0 ? chunkBuffer : Buffer.concat([buffer, chunkBuffer]);

      let newLineIndex = buffer.indexOf(0x0a);

      while (newLineIndex >= 0) {
        const rawLine = buffer.subarray(0, newLineIndex);
        buffer = buffer.subarray(newLineIndex + 1);

        if (rawLine.length > this.maxFrameBytes) {
          socket.destroy();
          return;
        }

        const line = rawLine.toString('utf8').trim();

        if (line.length > 0) {
          try {
            void Promise.resolve(onPacket(JSON.parse(line) as TPacket)).catch(() => undefined);
          } catch {
            socket.destroy();
            return;
          }
        }

        newLineIndex = buffer.indexOf(0x0a);
      }

      if (buffer.length > this.maxFrameBytes) {
        socket.destroy();
      }
    });
  }

  private writeLine(socket: Socket, line: string): void {
    socket.write(`${line}\n`);
  }

  private serializeFrame(value: unknown): string {
    const line = JSON.stringify(value);

    if (Buffer.byteLength(line, 'utf8') > this.maxFrameBytes) {
      throw new Error(`Microservice TCP frame exceeded ${String(this.maxFrameBytes)} bytes.`);
    }

    return line;
  }
}

function randomRequestId(): string {
  return crypto.randomUUID();
}
