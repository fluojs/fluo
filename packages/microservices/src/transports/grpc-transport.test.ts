import { describe, expect, it, vi } from 'vitest';

import type { ServerStreamWriter } from '../types.js';
import { GrpcMicroserviceTransport } from './grpc-transport.js';

interface FakeServerCredentials {
  readonly __type: 'ServerCredentials';
  readonly insecure?: boolean;
}

interface FakeChannelCredentials {
  readonly __type: 'ChannelCredentials';
  readonly insecure?: boolean;
}

function createFakeServerCredentials(insecure = true): FakeServerCredentials {
  return { __type: 'ServerCredentials', insecure };
}

function createFakeChannelCredentials(insecure = true): FakeChannelCredentials {
  return { __type: 'ChannelCredentials', insecure };
}

function isFakeServerCredentials(value: unknown): value is FakeServerCredentials {
  return typeof value === 'object' && value !== null && (value as FakeServerCredentials).__type === 'ServerCredentials';
}

function isFakeChannelCredentials(value: unknown): value is FakeChannelCredentials {
  return (
    typeof value === 'object' && value !== null && (value as FakeChannelCredentials).__type === 'ChannelCredentials'
  );
}

class FakeGrpcMetadata {
  private readonly values = new Map<string, unknown[]>();

  set(key: string, value: string): void {
    this.values.set(key.toLowerCase(), [value]);
  }

  get(key: string): unknown {
    return this.values.get(key.toLowerCase()) ?? [];
  }
}

interface FakeGrpcMethodDefinition {
  readonly requestStream?: boolean;
  readonly responseStream?: boolean;
}

type UnaryImplementation = (
  call: { metadata?: FakeGrpcMetadata; request: unknown },
  callback: (error: { code?: number; message?: string } | null, payload?: unknown) => void,
) => void;

type ServerStreamImplementation = (call: {
  metadata?: FakeGrpcMetadata;
  request: unknown;
  write(data: unknown): boolean;
  end(): void;
  destroy(err?: Error): void;
}) => void;

type ClientStreamImplementation = (
  call: FakeReadableStream & { metadata?: FakeGrpcMetadata },
  callback: (error: { code?: number; message?: string } | null, payload?: unknown) => void,
) => void;

type BidiStreamImplementation = (call: FakeBidiHalf & { metadata?: FakeGrpcMetadata }) => void;

type ServiceImplementation =
  | UnaryImplementation
  | ServerStreamImplementation
  | ClientStreamImplementation
  | BidiStreamImplementation;

class FakeGrpcServer {
  bindCount = 0;
  forceShutdownCount = 0;
  readonly services = new Map<string, Record<string, ServiceImplementation>>();
  bindError: Error | undefined;
  shutdownError: Error | undefined;
  shutdownCount = 0;

  constructor(private readonly runtime: FakeGrpcRuntime) {}

  addService(definition: Record<string, FakeGrpcMethodDefinition>, implementation: Record<string, unknown>): void {
    const methods = new Map<string, ServiceImplementation>();

    for (const [methodName] of Object.entries(definition)) {
      const candidate = implementation[methodName];

      if (typeof candidate === 'function') {
        methods.set(methodName, candidate as ServiceImplementation);
      }
    }

    const key = Object.keys(definition).sort().join(',');
    this.services.set(key, Object.fromEntries(methods));
  }

  bindAsync(address: string, credentials: unknown, callback: (error: Error | null, port: number) => void): void {
    this.bindCount += 1;

    if (!isFakeServerCredentials(credentials)) {
      callback(new Error('creds must be a ServerCredentials object'), 0);
      return;
    }

    if (this.bindError) {
      callback(this.bindError, 0);
      return;
    }

    this.runtime.bind(address, this);
    callback(null, 0);
  }

  start(): void {
    return;
  }

  tryShutdown: ((callback: (error?: Error) => void) => void) | undefined = (callback) => {
    this.shutdownCount += 1;
    if (this.runtime.shutdownGate) {
      void this.runtime.shutdownGate.then(() => callback(this.shutdownError));
      return;
    }

    callback(this.shutdownError);
  };

  forceShutdown(): void {
    this.forceShutdownCount += 1;
  }

  resolveImplementation(
    serviceDefinition: Record<string, FakeGrpcMethodDefinition>,
    methodName: string,
  ): ServiceImplementation | undefined {
    const key = Object.keys(serviceDefinition).sort().join(',');
    return this.services.get(key)?.[methodName];
  }
}

class FakeReadableStream {
  private readonly listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  private readonly pendingEvents: Array<{ event: string; args: unknown[] }> = [];
  private cancelled = false;

  on(event: string, listener: (...args: unknown[]) => void): this {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);

    // Replay any buffered events for this event type
    const remaining: Array<{ event: string; args: unknown[] }> = [];

    for (const pending of this.pendingEvents) {
      if (pending.event === event) {
        listener(...pending.args);
      } else {
        remaining.push(pending);
      }
    }

    this.pendingEvents.length = 0;
    this.pendingEvents.push(...remaining);

    return this;
  }

  emit(event: string, ...args: unknown[]): void {
    if (this.cancelled) {
      return;
    }

    const eventListeners = this.listeners.get(event) ?? [];

    if (eventListeners.length === 0) {
      this.pendingEvents.push({ event, args });
      return;
    }

    for (const listener of eventListeners) {
      listener(...args);
    }
  }

  cancel(): void {
    this.cancelled = true;
    this.emit('error', new Error('cancelled'));
  }
}

function createBidiStreamPair(): { clientStream: FakeBidiHalf; serverStream: FakeBidiHalf } {
  const clientStream = new FakeBidiHalf();
  const serverStream = new FakeBidiHalf(true);
  clientStream.setPeer(serverStream);
  serverStream.setPeer(clientStream);
  return { clientStream, serverStream };
}

class FakeBidiHalf extends FakeReadableStream {
  private writeEnded = false;
  readonly written: unknown[] = [];
  private peer: FakeBidiHalf | undefined;
  cancelCount = 0;
  destroyCount = 0;

  constructor(private readonly serverSide = false) {
    super();
  }

  override emit(event: string, ...args: unknown[]): void {
    super.emit(event, ...args);
    if (this.serverSide && event === 'error') {
      this.peer?.emit('error', ...args);
    }
  }

  setPeer(peer: FakeBidiHalf): void {
    this.peer = peer;
  }

  // Real grpc-js ClientDuplexStream.cancel() aborts the RPC in both directions:
  // the peer reader errors instead of observing a clean EOF, and the local stream errors too.
  override cancel(): void {
    this.cancelCount += 1;
    this.writeEnded = true;
    this.peer?.emit('error', new Error('Cancelled on client'));
    super.cancel();
  }

  write(data: unknown): boolean {
    if (!this.writeEnded) {
      this.written.push(data);
      this.peer?.emit('data', data);
    }

    return true;
  }

  end(): void {
    if (!this.writeEnded) {
      this.writeEnded = true;
      this.peer?.emit('end');
    }
  }

  // Compatibility fallback for runtimes without call.cancel().
  destroy(err?: Error): void {
    this.destroyCount += 1;

    if (!this.writeEnded) {
      this.writeEnded = true;
    }

    if (err) {
      this.peer?.emit('error', err);
      this.emit('error', err);
      return;
    }

    this.peer?.emit('end');
    this.emit('end');
  }
}

class FakeGrpcRuntime {
  readonly status = {
    CANCELLED: 1,
    DEADLINE_EXCEEDED: 4,
    INTERNAL: 13,
    INVALID_ARGUMENT: 3,
    UNIMPLEMENTED: 12,
  } as const;

  readonly ServerCredentials = {
    createInsecure(): FakeServerCredentials {
      return createFakeServerCredentials(true);
    },
  };

  readonly credentials = {
    createInsecure(): FakeChannelCredentials {
      return createFakeChannelCredentials(true);
    },
  };

  readonly createdServers: FakeGrpcServer[] = [];
  createdServerBindError: Error | undefined;
  readonly Metadata = FakeGrpcMetadata;
  readonly Server: new () => FakeGrpcServer;
  clientCloseCount = 0;
  shutdownGate: Promise<void> | undefined;
  unaryDispatchCount = 0;

  private readonly boundServers = new Map<string, FakeGrpcServer>();

  constructor(private readonly packageDefinition: Record<string, unknown>) {
    this.Server = class extends FakeGrpcServer {
      constructor() {
        super(runtimeRef);
        this.bindError = runtimeRef.createdServerBindError;
        runtimeRef.createdServers.push(this);
      }
    };

    const runtimeRef = this;
  }

  loadPackageDefinition(definition: unknown): unknown {
    void definition;
    return this.packageDefinition;
  }

  makeGenericClientConstructor(serviceDefinition: Record<string, FakeGrpcMethodDefinition>, serviceName: string) {
    const runtime = this;

    return class FakeGrpcClient {
      [methodName: string]: unknown;

      constructor(
        private readonly address: string,
        credentials?: unknown,
      ) {
        if (!isFakeChannelCredentials(credentials)) {
          throw new Error('Channel credentials must be a ChannelCredentials object');
        }

        for (const [methodName, methodDef] of Object.entries(serviceDefinition)) {
          if (methodDef.requestStream && methodDef.responseStream) {
            this[methodName] = (metadata: FakeGrpcMetadata) => {
              const { clientStream, serverStream } = createBidiStreamPair();

              void runtime.dispatchBidiStream(
                this.address,
                serviceDefinition,
                serviceName,
                methodName,
                metadata,
                serverStream,
              );

              return clientStream;
            };
            continue;
          }

          if (methodDef.requestStream) {
            this[methodName] = (
              metadata: FakeGrpcMetadata,
              callback: (error: { code?: number; message?: string } | null, response: unknown) => void,
            ) => {
              const inboundStream = new FakeReadableStream();
              let settled = false;
              const settleOnce = (error: { code?: number; message?: string } | null, response: unknown) => {
                if (settled) {
                  return;
                }

                settled = true;
                callback(error, response);
              };
              const writable = {
                written: [] as unknown[],
                ended: false,
                cancelCount: 0,
                destroyCount: 0,
                write(data: unknown): boolean {
                  this.written.push(data);
                  inboundStream.emit('data', data);
                  return true;
                },
                end(): void {
                  this.ended = true;
                  inboundStream.emit('end');
                },
                // ClientWritableStream.cancel() aborts the RPC: the server-side reader
                // errors instead of seeing a clean EOF, and the unary callback settles CANCELLED.
                cancel(): void {
                  this.cancelCount += 1;
                  this.ended = true;
                  inboundStream.emit('error', new Error('Cancelled on client'));
                  settleOnce({ code: runtime.status.CANCELLED, message: 'Cancelled on client' }, undefined);
                },
                destroy(err?: Error): void {
                  this.destroyCount += 1;
                  this.ended = true;
                  const failure = err ?? new Error('Cancelled on client');
                  inboundStream.emit('error', failure);
                  settleOnce({ code: runtime.status.CANCELLED, message: failure.message }, undefined);
                },
              };

              void runtime.dispatchClientStream(
                this.address,
                serviceDefinition,
                serviceName,
                methodName,
                metadata,
                inboundStream,
                settleOnce,
              );

              return writable;
            };
            continue;
          }

          if (methodDef.responseStream) {
            this[methodName] = (payload: unknown, metadata: FakeGrpcMetadata) => {
              const stream = new FakeReadableStream();

              void runtime.dispatchServerStream(
                this.address,
                serviceDefinition,
                serviceName,
                methodName,
                payload,
                metadata,
                stream,
              );

              return stream;
            };
            continue;
          }

          this[methodName] = (
            payload: unknown,
            metadata: FakeGrpcMetadata,
            options: { deadline?: Date },
            callback: (error: { code?: number; message?: string } | null, response: unknown) => void,
          ) => {
            let cancelled = false;
            let settled = false;

            const settle = (result: () => void) => {
              if (settled) {
                return;
              }

              settled = true;
              result();
            };

            const deadlineMs = options.deadline?.getTime();
            let timer: ReturnType<typeof setTimeout> | undefined;

            if (typeof deadlineMs === 'number') {
              const remaining = deadlineMs - Date.now();

              if (remaining <= 0) {
                settle(() =>
                  callback({ code: runtime.status.DEADLINE_EXCEEDED, message: 'deadline exceeded' }, undefined),
                );
                return {
                  cancel() {
                    return;
                  },
                };
              }

              timer = setTimeout(() => {
                settle(() =>
                  callback({ code: runtime.status.DEADLINE_EXCEEDED, message: 'deadline exceeded' }, undefined),
                );
              }, remaining);
            }

            void runtime.dispatch(
              this.address,
              serviceDefinition,
              serviceName,
              methodName,
              payload,
              metadata,
              (error, response) => {
                if (timer) {
                  clearTimeout(timer);
                }

                if (cancelled) {
                  return;
                }

                settle(() => callback(error, response));
              },
            );

            return {
              cancel() {
                if (timer) {
                  clearTimeout(timer);
                }

                cancelled = true;
                settle(() => callback({ code: runtime.status.CANCELLED, message: 'cancelled' }, undefined));
              },
            };
          };
        }
      }

      close(): void {
        runtime.clientCloseCount += 1;
      }
    };
  }

  bind(address: string, server: FakeGrpcServer): void {
    this.boundServers.set(address, server);
  }

  private async dispatch(
    address: string,
    serviceDefinition: Record<string, FakeGrpcMethodDefinition>,
    serviceName: string,
    methodName: string,
    payload: unknown,
    metadata: FakeGrpcMetadata,
    callback: (error: { code?: number; message?: string } | null, response: unknown) => void,
  ): Promise<void> {
    void serviceName;

    this.unaryDispatchCount += 1;

    const server = this.boundServers.get(address);

    if (!server) {
      callback({ code: this.status.UNIMPLEMENTED, message: 'server not listening' }, undefined);
      return;
    }

    const implementation = server.resolveImplementation(serviceDefinition, methodName);

    if (!implementation) {
      callback({ code: this.status.UNIMPLEMENTED, message: 'method not implemented' }, undefined);
      return;
    }

    (implementation as UnaryImplementation)({ request: payload, metadata }, callback);
  }

  private async dispatchServerStream(
    address: string,
    serviceDefinition: Record<string, FakeGrpcMethodDefinition>,
    serviceName: string,
    methodName: string,
    payload: unknown,
    metadata: FakeGrpcMetadata,
    stream: FakeReadableStream,
  ): Promise<void> {
    void serviceName;

    const server = this.boundServers.get(address);

    if (!server) {
      stream.emit('error', new Error('server not listening'));
      return;
    }

    const implementation = server.resolveImplementation(serviceDefinition, methodName);

    if (!implementation) {
      stream.emit('error', new Error('method not implemented'));
      return;
    }

    // Yield to microtask queue so the caller has time to register 'data'/'end' listeners
    // on the FakeReadableStream before events fire, matching real gRPC async behavior.
    await Promise.resolve();

    const call = {
      request: payload,
      metadata,
      write(data: unknown): boolean {
        stream.emit('data', data);
        return true;
      },
      end(): void {
        stream.emit('end');
      },
      destroy(err?: Error): void {
        if (err) {
          stream.emit('error', err);
          return;
        }

        stream.emit('end');
      },
    };

    (implementation as ServerStreamImplementation)(call);
  }

  private async dispatchClientStream(
    address: string,
    serviceDefinition: Record<string, FakeGrpcMethodDefinition>,
    serviceName: string,
    methodName: string,
    metadata: FakeGrpcMetadata,
    inboundStream: FakeReadableStream,
    callback: (error: { code?: number; message?: string } | null, response: unknown) => void,
  ): Promise<void> {
    void serviceName;

    const server = this.boundServers.get(address);

    if (!server) {
      callback({ code: this.status.UNIMPLEMENTED, message: 'server not listening' }, undefined);
      return;
    }

    const implementation = server.resolveImplementation(serviceDefinition, methodName);

    if (!implementation) {
      callback({ code: this.status.UNIMPLEMENTED, message: 'method not implemented' }, undefined);
      return;
    }

    await Promise.resolve();

    const call = Object.assign(inboundStream, { metadata }) as FakeReadableStream & { metadata?: FakeGrpcMetadata };

    (implementation as ClientStreamImplementation)(call, callback);
  }

  private async dispatchBidiStream(
    address: string,
    serviceDefinition: Record<string, FakeGrpcMethodDefinition>,
    serviceName: string,
    methodName: string,
    metadata: FakeGrpcMetadata,
    serverStream: FakeBidiHalf,
  ): Promise<void> {
    void serviceName;

    const server = this.boundServers.get(address);

    if (!server) {
      serverStream.emit('error', new Error('server not listening'));
      return;
    }

    const implementation = server.resolveImplementation(serviceDefinition, methodName);

    if (!implementation) {
      serverStream.emit('error', new Error('method not implemented'));
      return;
    }

    await Promise.resolve();

    const call = Object.assign(serverStream, { metadata }) as FakeBidiHalf & { metadata?: FakeGrpcMetadata };

    (implementation as BidiStreamImplementation)(call);
  }
}

function createGrpcTransport(
  options: {
    channelCredentials?: unknown;
    credentials?: unknown;
    serverCredentials?: unknown;
    useSuppliedServer?: boolean;
  } = {},
): { runtime: FakeGrpcRuntime; server: FakeGrpcServer | undefined; transport: GrpcMicroserviceTransport } {
  const mathService = class FakeMathService {
    static readonly service = {
      Notify: { requestStream: false, responseStream: false },
      StreamAll: { requestStream: true, responseStream: false },
      StreamBidi: { requestStream: true, responseStream: true },
      StreamData: { requestStream: false, responseStream: true },
      Sum: { requestStream: false, responseStream: false },
    } satisfies Record<string, FakeGrpcMethodDefinition>;
  };

  const packageDefinition = {
    fluo: {
      microservices: {
        MathService: mathService,
      },
    },
  };

  const runtime = new FakeGrpcRuntime(packageDefinition);
  const server = options.useSuppliedServer ? new FakeGrpcServer(runtime) : undefined;
  const transport = new GrpcMicroserviceTransport({
    channelCredentials: options.channelCredentials,
    credentials: options.credentials,
    grpc: runtime,
    packageName: 'fluo.microservices',
    protoLoader: {
      loadSync() {
        return {};
      },
    },
    protoPath: '/virtual/microservices.proto',
    requestTimeoutMs: 120,
    server,
    serverCredentials: options.serverCredentials,
    url: '127.0.0.1:50051',
  });

  return { runtime, server, transport };
}

describe('GrpcMicroserviceTransport', () => {
  it('supports unary request/reply send() and event dispatch via emit()', async () => {
    const { transport } = createGrpcTransport();
    const events: string[] = [];

    await transport.listen(async (packet) => {
      if (packet.kind === 'event') {
        events.push((packet.payload as { value: string }).value);
        return undefined;
      }

      const input = packet.payload as { a: number; b: number };
      return input.a + input.b;
    });

    await expect(transport.send('MathService.Sum', { a: 2, b: 5 })).resolves.toBe(7);
    await expect(transport.emit('MathService.Notify', { value: 'ok' })).resolves.toBeUndefined();
    expect(events).toEqual(['ok']);

    await transport.close();
  });

  it('does not shut down caller-supplied gRPC servers during close()', async () => {
    const { runtime, server, transport } = createGrpcTransport({ useSuppliedServer: true });

    expect(transport.ownsResources).toBe(true);
    expect(transport.resourceOwnership).toEqual({
      outboundClients: 'framework',
      server: 'caller',
    });

    await transport.listen(async () => 'ok');
    await expect(transport.send('MathService.Sum', { a: 1, b: 1 })).resolves.toBe('ok');
    await transport.close();

    expect(server?.shutdownCount).toBe(0);
    expect(runtime.clientCloseCount).toBe(1);
  });

  it('uses tryShutdown() for internally-created gRPC servers during close()', async () => {
    const { runtime, transport } = createGrpcTransport();

    expect(transport.ownsResources).toBe(true);
    expect(transport.resourceOwnership).toEqual({
      outboundClients: 'framework',
      server: 'framework',
    });

    await transport.listen(async () => undefined);
    await transport.close();

    expect(runtime.createdServers).toHaveLength(1);
    expect(runtime.createdServers[0]?.shutdownCount).toBe(1);
    expect(runtime.createdServers[0]?.forceShutdownCount).toBe(0);
  });

  it('falls back to forceShutdown() when internally-created gRPC servers lack tryShutdown()', async () => {
    const { runtime, transport } = createGrpcTransport();

    await transport.listen(async () => undefined);
    const server = runtime.createdServers[0];

    if (!server) {
      throw new Error('Expected internally-created gRPC server.');
    }

    server.tryShutdown = undefined;
    await transport.close();

    expect(server.shutdownCount).toBe(0);
    expect(server.forceShutdownCount).toBe(1);
  });

  it('preserves handler failure messages from unary RPCs', async () => {
    const { transport } = createGrpcTransport();

    await transport.listen(async (packet) => {
      if (packet.kind === 'message') {
        throw new Error('No message handler registered for pattern "MathService.Sum".');
      }

      return undefined;
    });

    await expect(transport.send('MathService.Sum', { a: 1, b: 1 })).rejects.toThrow(
      'No message handler registered for pattern "MathService.Sum".',
    );

    await transport.close();
  });

  it('rejects invalid pattern format for send()', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => undefined);

    await expect(transport.send('invalid-pattern', {})).rejects.toThrow(
      'Invalid gRPC pattern "invalid-pattern". Expected "<Service>.<Method>"',
    );

    await transport.close();
  });

  it('rejects request on timeout with deadline handling', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => {
      await new Promise<void>(() => undefined);
    });

    await expect(transport.send('MathService.Sum', { a: 1, b: 2 })).rejects.toThrow(
      'gRPC request timed out after 120ms waiting for pattern "MathService.Sum".',
    );

    await transport.close();
  });

  it('rejects request when AbortSignal is already aborted', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => 1);

    const controller = new AbortController();
    controller.abort();

    await expect(transport.send('MathService.Sum', { a: 1, b: 2 }, controller.signal)).rejects.toThrow(
      'gRPC request aborted before dispatch.',
    );

    await transport.close();
  });

  it('does not dispatch unary RPCs when AbortSignal fires before deferred dispatch', async () => {
    const { runtime, transport } = createGrpcTransport();
    await transport.listen(async () => 1);

    const controller = new AbortController();
    const pending = transport.send('MathService.Sum', { a: 1, b: 2 }, controller.signal);
    controller.abort();

    await expect(pending).rejects.toThrow('gRPC request aborted.');
    expect(runtime.unaryDispatchCount).toBe(0);

    await transport.close();
  });

  it('rejects in-flight request on AbortSignal cancelation', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => {
      await new Promise<void>(() => undefined);
    });

    const controller = new AbortController();
    const pending = transport.send('MathService.Sum', { a: 1, b: 2 }, controller.signal);

    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();

    await expect(pending).rejects.toThrow('gRPC request aborted.');

    await transport.close();
  });

  it('removes unary AbortSignal listener when the response resolves', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async (packet) => {
      const input = packet.payload as { a: number; b: number };
      return input.a + input.b;
    });

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');

    await expect(transport.send('MathService.Sum', { a: 2, b: 3 }, controller.signal)).resolves.toBe(5);
    expect(removeEventListenerSpy).toHaveBeenCalledWith('abort', expect.any(Function));

    await transport.close();
  });

  it('keeps concurrent unary requests correlated', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async (packet) => {
      if (packet.kind !== 'message') {
        return undefined;
      }

      const input = packet.payload as { delayMs: number; value: number };
      await new Promise((resolve) => setTimeout(resolve, input.delayMs));
      return input.value * 2;
    });

    const [first, second] = await Promise.all([
      transport.send('MathService.Sum', { delayMs: 80, value: 1 }),
      transport.send('MathService.Sum', { delayMs: 10, value: 2 }),
    ]);

    expect(first).toBe(2);
    expect(second).toBe(4);

    await transport.close();
  });

  it('routes event handler failures through the injected logger without rejecting emit()', async () => {
    const { transport } = createGrpcTransport();
    const logger = { error: vi.fn() };

    transport.setLogger(logger);
    await transport.listen(async (packet) => {
      if (packet.kind === 'event') {
        throw new Error('grpc event failed');
      }

      return undefined;
    });

    await expect(transport.emit('MathService.Notify', { value: 'bad' })).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      'Event handler failed.',
      expect.objectContaining({ message: 'grpc event failed' }),
      'GrpcMicroserviceTransport',
    );

    await transport.close();
  });

  it('does not fall back to console.error when no logger is configured', async () => {
    const { transport } = createGrpcTransport();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await transport.listen(async (packet) => {
      if (packet.kind === 'event') {
        throw new Error('grpc event failed without logger');
      }

      return undefined;
    });

    await expect(transport.emit('MathService.Notify', { value: 'bad' })).resolves.toBeUndefined();

    expect(consoleError).not.toHaveBeenCalled();

    await transport.close();
  });

  it('rejects pending requests when close() is called before reply', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => {
      await new Promise<void>(() => undefined);
    });

    const pending = transport.send('MathService.Sum', { a: 1, b: 2 });
    await transport.close();

    await expect(pending).rejects.toThrow('gRPC microservice transport closed before response.');
  });

  it('rejects listen() during close() without reopening the shutdown state', async () => {
    const { runtime, transport } = createGrpcTransport();
    let releaseShutdown: (() => void) | undefined;
    runtime.shutdownGate = new Promise<void>((resolve) => {
      releaseShutdown = resolve;
    });

    await transport.listen(async () => undefined);

    const closing = transport.close();

    await expect(transport.listen(async () => undefined)).rejects.toThrow(
      'GrpcMicroserviceTransport is closing. Wait for close() to complete before listen().',
    );
    await expect(transport.emit('MathService.Notify', { value: 'still-closing' })).rejects.toThrow(
      'GrpcMicroserviceTransport is closing. Wait for close() to complete before emit().',
    );

    releaseShutdown?.();
    await closing;
  });

  it('loads optional peers lazily and reports missing grpc peer clearly', async () => {
    const transport = new GrpcMicroserviceTransport({
      moduleLoader: async () => {
        throw new Error('module not found');
      },
      packageName: 'fluo.microservices',
      protoPath: '/virtual/microservices.proto',
      url: '127.0.0.1:50051',
    });

    await expect(transport.listen(async () => undefined)).rejects.toThrow(
      'Missing optional peer dependency "@grpc/grpc-js" required by GrpcMicroserviceTransport',
    );
  });

  it('does not shut down caller-supplied servers when bindAsync fails during listen()', async () => {
    const mathService = class FakeMathService {
      static readonly service = {
        Sum: { requestStream: false, responseStream: false },
      } satisfies Record<string, FakeGrpcMethodDefinition>;
    };

    const runtime = new FakeGrpcRuntime({
      fluo: {
        microservices: {
          MathService: mathService,
        },
      },
    });
    const server = new FakeGrpcServer(runtime);
    server.bindError = new Error('bind failed');
    const transport = new GrpcMicroserviceTransport({
      grpc: runtime,
      packageName: 'fluo.microservices',
      protoLoader: {
        loadSync() {
          return {};
        },
      },
      protoPath: '/virtual/microservices.proto',
      server,
      url: '127.0.0.1:50051',
    });

    await expect(transport.listen(async () => undefined)).rejects.toThrow('bind failed');
    expect(server.shutdownCount).toBe(0);
  });

  it('shuts down internally-created servers when bindAsync fails during listen()', async () => {
    const { runtime, transport } = createGrpcTransport();
    runtime.createdServerBindError = new Error('bind failed');

    await expect(transport.listen(async () => undefined)).rejects.toThrow('bind failed');

    expect(runtime.createdServers).toHaveLength(1);
    expect(runtime.createdServers[0]?.shutdownCount).toBe(1);
    expect(runtime.createdServers[0]?.forceShutdownCount).toBe(0);
  });

  it('registers server-streaming handlers and streams data to client via serverStream()', async () => {
    const { transport } = createGrpcTransport();

    transport.listenServerStreaming(async (pattern, payload, writer) => {
      const input = payload as { count: number };

      for (let i = 0; i < input.count; i++) {
        writer.write({ index: i, pattern });
      }

      writer.end();
    });

    await transport.listen(async () => undefined);

    const results: unknown[] = [];

    for await (const item of transport.serverStream('MathService.StreamData', { count: 3 })) {
      results.push(item);
    }

    expect(results).toEqual([
      { index: 0, pattern: 'MathService.StreamData' },
      { index: 1, pattern: 'MathService.StreamData' },
      { index: 2, pattern: 'MathService.StreamData' },
    ]);

    await transport.close();
  });

  it('serverStream() rejects invalid pattern format', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => undefined);

    expect(() => transport.serverStream('invalid-pattern', {})).toThrow(
      'Invalid gRPC pattern "invalid-pattern". Expected "<Service>.<Method>"',
    );

    await transport.close();
  });

  it('serverStream() throws when transport is not listening', () => {
    const { transport } = createGrpcTransport();

    expect(() => transport.serverStream('MathService.StreamData', {})).toThrow(
      'GrpcMicroserviceTransport is not listening. Call listen() before serverStream().',
    );
  });

  it('serverStream() throws when transport is closing', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => undefined);

    const closePromise = transport.close();

    expect(() => transport.serverStream('MathService.StreamData', {})).toThrow(
      'GrpcMicroserviceTransport is closing. Wait for close() to complete before serverStream().',
    );

    await closePromise;
  });

  it('serverStream() supports abort via AbortSignal', async () => {
    const { transport } = createGrpcTransport();
    let writerRef: ServerStreamWriter | undefined;

    transport.listenServerStreaming(async (_pattern, _payload, writer) => {
      writerRef = writer;
      writer.write({ index: 0 });
    });

    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const results: unknown[] = [];
    let streamError: Error | undefined;

    const iterable = transport.serverStream('MathService.StreamData', { count: 100 }, controller.signal);
    const iterator = iterable[Symbol.asyncIterator]();

    const firstResult = await iterator.next();

    if (!firstResult.done) {
      results.push(firstResult.value);
    }

    controller.abort();

    try {
      await iterator.next();
    } catch (error) {
      streamError = error as Error;
    }

    expect(results).toEqual([{ index: 0 }]);
    expect(streamError?.message).toBe('gRPC server stream aborted.');

    void writerRef;
    await transport.close();
  });

  it('server-streaming handler end signals completion to async iterator', async () => {
    const { transport } = createGrpcTransport();

    transport.listenServerStreaming(async (_pattern, _payload, writer) => {
      writer.write({ value: 'first' });
      writer.write({ value: 'second' });
      writer.end();
    });

    await transport.listen(async () => undefined);

    const results: unknown[] = [];

    for await (const item of transport.serverStream('MathService.StreamData', {})) {
      results.push(item);
    }

    expect(results).toEqual([{ value: 'first' }, { value: 'second' }]);

    await transport.close();
  });

  it('serverStream() removes AbortSignal listener when the stream ends', async () => {
    const { transport } = createGrpcTransport();

    transport.listenServerStreaming(async (_pattern, _payload, writer) => {
      writer.write({ value: 'done' });
      writer.end();
    });

    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const results: unknown[] = [];

    for await (const item of transport.serverStream('MathService.StreamData', {}, controller.signal)) {
      results.push(item);
    }

    expect(results).toEqual([{ value: 'done' }]);
    expect(removeEventListenerSpy).toHaveBeenCalledWith('abort', expect.any(Function));

    await transport.close();
  });

  it('serverStream() removes AbortSignal listener when the stream ends before reader iteration starts', async () => {
    const { transport } = createGrpcTransport();
    let handlerStarted = false;

    transport.listenServerStreaming(async (_pattern, _payload, writer) => {
      handlerStarted = true;
      writer.end();
    });
    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const addEventListenerSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');

    transport.serverStream('MathService.StreamData', {}, controller.signal);
    await Promise.resolve();
    await Promise.resolve();

    expect(handlerStarted).toBe(true);
    expect(addEventListenerSpy).toHaveBeenCalledTimes(1);
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(1);

    await transport.close();
  });

  it('serverStream() removes its AbortSignal listener once after writer.error()', async () => {
    const { transport } = createGrpcTransport();
    let releaseError: () => void = () => {
      throw new Error('Expected the server-stream error gate to be initialized.');
    };
    const errorGate = new Promise<void>((resolve) => {
      releaseError = resolve;
    });

    transport.listenServerStreaming(async (_pattern, _payload, writer) => {
      await errorGate;
      writer.error(new Error('server-stream cleanup failure'));
    });
    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const addEventListenerSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const iterator = transport.serverStream('MathService.StreamData', {}, controller.signal)[Symbol.asyncIterator]();
    const pendingRead = iterator.next();

    releaseError();

    await expect(pendingRead).rejects.toThrow('server-stream cleanup failure');
    expect(addEventListenerSpy).toHaveBeenCalledTimes(1);
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(1);
    expect(removeEventListenerSpy).toHaveBeenCalledWith('abort', addEventListenerSpy.mock.calls[0]?.[1]);

    await transport.close();
  });

  it('serverStream() removes AbortSignal listener when the stream errors before reader iteration starts', async () => {
    const { transport } = createGrpcTransport();
    let handlerStarted = false;

    transport.listenServerStreaming(async (_pattern, _payload, writer) => {
      handlerStarted = true;
      writer.error(new Error('server-stream pre-reader cleanup failure'));
    });
    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const addEventListenerSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');

    transport.serverStream('MathService.StreamData', {}, controller.signal);
    await Promise.resolve();
    await Promise.resolve();

    expect(handlerStarted).toBe(true);
    expect(addEventListenerSpy).toHaveBeenCalledTimes(1);
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(1);

    await transport.close();
  });

  it('serverStream() removes AbortSignal listener when iterator return() runs before the first read', async () => {
    const { transport } = createGrpcTransport();

    transport.listenServerStreaming(async () => undefined);
    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const iterator = transport.serverStream('MathService.StreamData', {}, controller.signal)[Symbol.asyncIterator]();

    await expect(iterator.return?.()).resolves.toEqual({ value: undefined, done: true });
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(1);

    await transport.close();
  });

  it('serverStream() removes AbortSignal listener when iterator return() cancels the call', async () => {
    const { transport } = createGrpcTransport();

    transport.listenServerStreaming(async (_pattern, _payload, writer) => {
      writer.write({ value: 'first' });
    });

    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const iterator = transport.serverStream('MathService.StreamData', {}, controller.signal)[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({ value: { value: 'first' }, done: false });
    await expect(iterator.return?.()).resolves.toEqual({ value: undefined, done: true });
    expect(removeEventListenerSpy).toHaveBeenCalledWith('abort', expect.any(Function));

    await transport.close();
  });

  it('server-stream handler throw surfaces as an error on the client iterator, not a clean EOF', async () => {
    const { transport } = createGrpcTransport();

    transport.listenServerStreaming(async () => {
      throw new Error('server-stream explosion');
    });

    await transport.listen(async () => undefined);

    const collected: unknown[] = [];
    let caughtError: Error | undefined;

    try {
      for await (const item of transport.serverStream('MathService.StreamData', { count: 1 })) {
        collected.push(item);
      }
    } catch (err) {
      caughtError = err as Error;
    }

    expect(caughtError).toBeDefined();
    expect(caughtError!.message).toContain('server-stream explosion');
    expect(collected).toEqual([]);

    await transport.close();
  });

  it('server-stream writer.error() surfaces as an error on the client iterator', async () => {
    const { transport } = createGrpcTransport();

    transport.listenServerStreaming(async (_pattern, _payload, writer) => {
      writer.write({ value: 'first' });
      writer.error(new Error('server-stream writer failure'));
    });

    await transport.listen(async () => undefined);

    const collected: unknown[] = [];
    let caughtError: Error | undefined;

    try {
      for await (const item of transport.serverStream('MathService.StreamData', {})) {
        collected.push(item);
      }
    } catch (err) {
      caughtError = err as Error;
    }

    expect(caughtError).toBeDefined();
    expect(caughtError!.message).toContain('server-stream writer failure');
    expect(collected).toEqual([{ value: 'first' }]);

    await transport.close();
  });

  it('serverStream() iterator return() cancels the stream', async () => {
    const { transport } = createGrpcTransport();
    let writerRef: ServerStreamWriter | undefined;

    transport.listenServerStreaming(async (_pattern, _payload, writer) => {
      writerRef = writer;
      writer.write({ value: 'first' });
      writer.write({ value: 'second' });
      writer.write({ value: 'third' });
      writer.end();
    });

    await transport.listen(async () => undefined);

    const results: unknown[] = [];

    for await (const item of transport.serverStream('MathService.StreamData', {})) {
      results.push(item);

      if (results.length === 1) {
        break;
      }
    }

    expect(results).toEqual([{ value: 'first' }]);

    void writerRef;
    await transport.close();
  });

  it('registers client-streaming handlers and collects multiple messages into a single response', async () => {
    const { transport } = createGrpcTransport();

    transport.listenClientStreaming(async (pattern, reader) => {
      let sum = 0;

      for await (const item of reader) {
        sum += (item as { value: number }).value;
      }

      return { pattern, total: sum };
    });

    await transport.listen(async () => undefined);

    const { writer, result } = transport.clientStream('MathService.StreamAll');
    writer.write({ value: 10 });
    writer.write({ value: 20 });
    writer.write({ value: 30 });
    writer.end();

    await expect(result).resolves.toEqual({ pattern: 'MathService.StreamAll', total: 60 });

    await transport.close();
  });

  it('clientStream() removes AbortSignal listener when the response resolves', async () => {
    const { transport } = createGrpcTransport();

    transport.listenClientStreaming(async (_pattern, reader) => {
      let sum = 0;

      for await (const item of reader) {
        sum += (item as { value: number }).value;
      }

      return { total: sum };
    });

    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const { writer, result } = transport.clientStream('MathService.StreamAll', controller.signal);

    writer.write({ value: 1 });
    writer.write({ value: 2 });
    writer.end();

    await expect(result).resolves.toEqual({ total: 3 });
    expect(removeEventListenerSpy).toHaveBeenCalledWith('abort', expect.any(Function));

    await transport.close();
  });

  it('clientStream() removes AbortSignal listener exactly once when the response errors', async () => {
    const { transport } = createGrpcTransport();

    transport.listenClientStreaming(async () => {
      throw new Error('client-stream cleanup failure');
    });
    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const { writer, result } = transport.clientStream('MathService.StreamAll', controller.signal);

    writer.end();

    await expect(result).rejects.toThrow('client-stream cleanup failure');
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(1);

    await transport.close();
  });

  it('clientStream() throws when transport is not listening', () => {
    const { transport } = createGrpcTransport();

    expect(() => transport.clientStream('MathService.StreamAll')).toThrow(
      'GrpcMicroserviceTransport is not listening. Call listen() before clientStream().',
    );
  });

  it('clientStream() throws when transport is closing', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => undefined);

    const closePromise = transport.close();

    expect(() => transport.clientStream('MathService.StreamAll')).toThrow(
      'GrpcMicroserviceTransport is closing. Wait for close() to complete before clientStream().',
    );

    await closePromise;
  });

  it('clientStream() rejects invalid pattern format', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => undefined);

    expect(() => transport.clientStream('invalid-pattern')).toThrow(
      'Invalid gRPC pattern "invalid-pattern". Expected "<Service>.<Method>"',
    );

    await transport.close();
  });

  it('clientStream() supports abort via AbortSignal', async () => {
    const { transport } = createGrpcTransport();

    transport.listenClientStreaming(async (_pattern, reader) => {
      let sum = 0;

      for await (const item of reader) {
        sum += (item as { value: number }).value;
      }

      return { total: sum };
    });

    await transport.listen(async () => undefined);

    const controller = new AbortController();
    controller.abort();

    const { result } = transport.clientStream('MathService.StreamAll', controller.signal);

    await expect(result).rejects.toThrow('gRPC client stream aborted before dispatch.');

    await transport.close();
  });

  it('registers bidi-streaming handlers and supports interleaved read/write', async () => {
    const { transport } = createGrpcTransport();

    transport.listenBidiStreaming(async (pattern, reader, writer) => {
      for await (const item of reader) {
        const value = (item as { value: number }).value;
        writer.write({ pattern, doubled: value * 2 });
      }

      writer.end();
    });

    await transport.listen(async () => undefined);

    const { reader, writer } = transport.bidiStream('MathService.StreamBidi');
    writer.write({ value: 1 });
    writer.write({ value: 2 });
    writer.write({ value: 3 });
    writer.end();

    const results: unknown[] = [];

    for await (const item of reader) {
      results.push(item);
    }

    expect(results).toEqual([
      { pattern: 'MathService.StreamBidi', doubled: 2 },
      { pattern: 'MathService.StreamBidi', doubled: 4 },
      { pattern: 'MathService.StreamBidi', doubled: 6 },
    ]);

    await transport.close();
  });

  it('bidiStream() removes AbortSignal listeners when the reader completes', async () => {
    const { transport } = createGrpcTransport();

    transport.listenBidiStreaming(async (_pattern, reader, writer) => {
      for await (const item of reader) {
        writer.write(item);
      }

      writer.end();
    });

    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const { reader, writer } = transport.bidiStream('MathService.StreamBidi', controller.signal);

    writer.write({ value: 1 });
    writer.end();

    const results: unknown[] = [];

    for await (const item of reader) {
      results.push(item);
    }

    expect(results).toEqual([{ value: 1 }]);
    expect(removeEventListenerSpy).toHaveBeenCalledWith('abort', expect.any(Function));

    await transport.close();
  });

  it('bidiStream() removes AbortSignal listeners when the stream ends before reader iteration starts', async () => {
    const { transport } = createGrpcTransport();
    let resolveHandlerCompleted: () => void = () => {
      throw new Error('Expected the bidi handler completion gate to be initialized.');
    };
    const handlerCompleted = new Promise<void>((resolve) => {
      resolveHandlerCompleted = resolve;
    });

    transport.listenBidiStreaming(async (_pattern, reader, writer) => {
      for await (const item of reader) {
        void item;
      }

      writer.end();
      resolveHandlerCompleted();
    });
    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const addEventListenerSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const { writer } = transport.bidiStream('MathService.StreamBidi', controller.signal);

    writer.end();
    await handlerCompleted;

    expect(addEventListenerSpy).toHaveBeenCalledTimes(2);
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(2);

    await transport.close();
  });

  it('bidiStream() removes AbortSignal listeners when the stream errors before reader iteration starts', async () => {
    const { transport } = createGrpcTransport();
    let resolveErrorSent: () => void = () => {
      throw new Error('Expected the bidi error gate to be initialized.');
    };
    const errorSent = new Promise<void>((resolve) => {
      resolveErrorSent = resolve;
    });

    transport.listenBidiStreaming(async (_pattern, _reader, writer) => {
      writer.error(new Error('bidi pre-reader cleanup failure'));
      resolveErrorSent();
    });
    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const addEventListenerSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');

    transport.bidiStream('MathService.StreamBidi', controller.signal);
    await errorSent;

    expect(addEventListenerSpy).toHaveBeenCalledTimes(2);
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(2);

    await transport.close();
  });

  it('bidiStream() removes AbortSignal listeners exactly once when the reader returns early', async () => {
    const { transport } = createGrpcTransport();

    transport.listenBidiStreaming(async () => undefined);
    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const { reader } = transport.bidiStream('MathService.StreamBidi', controller.signal);
    const iterator = reader[Symbol.asyncIterator]();

    await expect(iterator.return?.()).resolves.toEqual({ value: undefined, done: true });
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(2);

    await transport.close();
  });

  it('bidiStream() does not remove AbortSignal listeners twice when return() follows terminal end', async () => {
    const { transport } = createGrpcTransport();

    transport.listenBidiStreaming(async (_pattern, reader, writer) => {
      for await (const item of reader) {
        void item;
      }

      writer.end();
    });
    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const { reader, writer } = transport.bidiStream('MathService.StreamBidi', controller.signal);
    const iterator = reader[Symbol.asyncIterator]();
    const terminalRead = iterator.next();

    writer.end();

    await expect(terminalRead).resolves.toEqual({ value: undefined, done: true });
    await expect(iterator.return?.()).resolves.toEqual({ value: undefined, done: true });
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(2);

    await transport.close();
  });

  it('bidi-stream handler throw surfaces as an error on the client reader, not a clean EOF', async () => {
    const { transport } = createGrpcTransport();

    transport.listenBidiStreaming(async (_pattern, _reader, _writer) => {
      throw new Error('handler explosion');
    });

    await transport.listen(async () => undefined);

    const { reader, writer } = transport.bidiStream('MathService.StreamBidi');
    writer.write({ value: 1 });
    writer.end();

    const collected: unknown[] = [];
    let caughtError: Error | undefined;

    try {
      for await (const item of reader) {
        collected.push(item);
      }
    } catch (err) {
      caughtError = err as Error;
    }

    expect(caughtError).toBeDefined();
    expect(caughtError!.message).toContain('handler explosion');
    expect(collected).toEqual([]);

    await transport.close();
  });

  it('bidiStream() throws when transport is not listening', () => {
    const { transport } = createGrpcTransport();

    expect(() => transport.bidiStream('MathService.StreamBidi')).toThrow(
      'GrpcMicroserviceTransport is not listening. Call listen() before bidiStream().',
    );
  });

  it('bidiStream() throws when transport is closing', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => undefined);

    const closePromise = transport.close();

    expect(() => transport.bidiStream('MathService.StreamBidi')).toThrow(
      'GrpcMicroserviceTransport is closing. Wait for close() to complete before bidiStream().',
    );

    await closePromise;
  });

  it('bidiStream() rejects invalid pattern format', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => undefined);

    expect(() => transport.bidiStream('invalid-pattern')).toThrow(
      'Invalid gRPC pattern "invalid-pattern". Expected "<Service>.<Method>"',
    );

    await transport.close();
  });

  it('clientStream() writer.error() aborts the call instead of completing it as a clean EOF', async () => {
    const { transport } = createGrpcTransport();
    let readerFailure: Error | undefined;
    let collected: unknown[] = [];
    let resolveHandlerSettled: () => void = () => {
      throw new Error('Expected the client-stream handler gate to be initialized.');
    };
    const handlerSettled = new Promise<void>((resolve) => {
      resolveHandlerSettled = resolve;
    });

    transport.listenClientStreaming(async (_pattern, reader) => {
      const items: unknown[] = [];

      try {
        for await (const item of reader) {
          items.push(item);
        }
      } catch (err) {
        readerFailure = err as Error;
      } finally {
        collected = items;
        resolveHandlerSettled();
      }

      return { total: items.length };
    });

    await transport.listen(async () => undefined);

    const { writer, result } = transport.clientStream('MathService.StreamAll');
    writer.write({ value: 1 });
    writer.error(new Error('producer exploded'));

    await expect(result).rejects.toThrow('producer exploded');

    await handlerSettled;

    expect(readerFailure).toBeDefined();
    expect(collected).toEqual([{ value: 1 }]);

    await transport.close();
  });

  it('clientStream() writer.error() rejects the result with the original error even after end()', async () => {
    const { transport } = createGrpcTransport();

    transport.listenClientStreaming(async (_pattern, reader) => {
      try {
        for await (const item of reader) {
          void item;
        }
      } catch {
        // The aborted call surfaces on the server reader; the client-side result is asserted below.
      }

      return { total: 0 };
    });

    await transport.listen(async () => undefined);

    const { writer, result } = transport.clientStream('MathService.StreamAll');
    writer.error(new Error('first failure'));
    writer.error(new Error('second failure'));
    writer.end();

    await expect(result).rejects.toThrow('first failure');

    await transport.close();
  });

  it('clientStream() writer.error() removes its AbortSignal listener exactly once', async () => {
    const { transport } = createGrpcTransport();

    transport.listenClientStreaming(async (_pattern, reader) => {
      try {
        for await (const item of reader) {
          void item;
        }
      } catch {
        // Server-side abort is expected here.
      }

      return { total: 0 };
    });

    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const { writer, result } = transport.clientStream('MathService.StreamAll', controller.signal);

    writer.error(new Error('cleanup failure'));

    await expect(result).rejects.toThrow('cleanup failure');
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(1);

    await transport.close();
  });

  it('bidiStream() writer.error() aborts the call instead of completing it as a clean EOF', async () => {
    const { transport } = createGrpcTransport();
    let serverReaderFailure: Error | undefined;
    let resolveHandlerSettled: () => void = () => {
      throw new Error('Expected the bidi handler gate to be initialized.');
    };
    const handlerSettled = new Promise<void>((resolve) => {
      resolveHandlerSettled = resolve;
    });

    transport.listenBidiStreaming(async (_pattern, reader, _writer) => {
      try {
        for await (const item of reader) {
          void item;
        }
      } catch (err) {
        serverReaderFailure = err as Error;
      } finally {
        resolveHandlerSettled();
      }
    });

    await transport.listen(async () => undefined);

    const { reader, writer } = transport.bidiStream('MathService.StreamBidi');
    writer.write({ value: 1 });
    writer.error(new Error('bidi producer exploded'));

    const collected: unknown[] = [];
    let readerFailure: Error | undefined;

    try {
      for await (const item of reader) {
        collected.push(item);
      }
    } catch (err) {
      readerFailure = err as Error;
    }

    expect(readerFailure).toBeDefined();
    expect(readerFailure!.message).toContain('bidi producer exploded');
    expect(collected).toEqual([]);

    await handlerSettled;

    expect(serverReaderFailure).toBeDefined();

    await transport.close();
  });

  it('bidiStream() writer.error() is idempotent and does not cancel the call twice', async () => {
    const { transport } = createGrpcTransport();

    transport.listenBidiStreaming(async (_pattern, reader) => {
      try {
        for await (const item of reader) {
          void item;
        }
      } catch {
        // Client-side abort is expected here.
      }
    });

    await transport.listen(async () => undefined);

    const { reader, writer } = transport.bidiStream('MathService.StreamBidi');

    writer.error(new Error('first bidi failure'));
    writer.error(new Error('second bidi failure'));
    writer.end();

    let readerFailure: Error | undefined;

    try {
      for await (const item of reader) {
        void item;
      }
    } catch (err) {
      readerFailure = err as Error;
    }

    expect(readerFailure).toBeDefined();
    expect(readerFailure!.message).toContain('first bidi failure');

    await transport.close();
  });

  it('bidiStream() writer.error() removes its AbortSignal listeners exactly once', async () => {
    const { transport } = createGrpcTransport();

    transport.listenBidiStreaming(async (_pattern, reader) => {
      try {
        for await (const item of reader) {
          void item;
        }
      } catch {
        // Client-side abort is expected here.
      }
    });

    await transport.listen(async () => undefined);

    const controller = new AbortController();
    const removeEventListenerSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const { reader, writer } = transport.bidiStream('MathService.StreamBidi', controller.signal);

    writer.error(new Error('bidi cleanup failure'));

    let readerFailure: Error | undefined;

    try {
      for await (const item of reader) {
        void item;
      }
    } catch (err) {
      readerFailure = err as Error;
    }

    expect(readerFailure).toBeDefined();
    expect(removeEventListenerSpy).toHaveBeenCalledTimes(2);

    await transport.close();
  });

  it('binds server with ServerCredentials and outbound client with ChannelCredentials by default', async () => {
    const { transport } = createGrpcTransport();
    await transport.listen(async () => ({ sum: 42 }));
    const result = await transport.send('MathService.Sum', { a: 1, b: 2 });
    expect(result).toEqual({ sum: 42 });
    await transport.close();
  });

  it('fails before bind when ServerCredentials is unavailable instead of using ChannelCredentials', async () => {
    const { runtime, transport } = createGrpcTransport();
    const channelCredentialsFactory = vi.spyOn(runtime.credentials, 'createInsecure');
    Object.defineProperty(runtime, 'ServerCredentials', { value: undefined });

    await expect(transport.listen(async () => undefined)).rejects.toThrow(
      'serverCredentials or grpc.ServerCredentials.createInsecure()',
    );

    expect(channelCredentialsFactory).not.toHaveBeenCalled();
    expect(runtime.createdServers[0]?.bindCount).toBe(0);

    await transport.close();
  });

  it('accepts role-distinct explicit serverCredentials and channelCredentials', async () => {
    const customServerCreds = createFakeServerCredentials(false);
    const customChannelCreds = createFakeChannelCredentials(false);
    const { transport } = createGrpcTransport({
      channelCredentials: customChannelCreds,
      serverCredentials: customServerCreds,
    });
    await transport.listen(async () => ({ sum: 10 }));
    const result = await transport.send('MathService.Sum', { a: 5, b: 5 });
    expect(result).toEqual({ sum: 10 });
    await transport.close();
  });

  it('fails server binding when channel credentials are provided as serverCredentials', async () => {
    const invalidServerCreds = createFakeChannelCredentials();
    const { transport } = createGrpcTransport({
      serverCredentials: invalidServerCreds,
    });
    await expect(transport.listen(async () => undefined)).rejects.toThrow('creds must be a ServerCredentials object');
    await transport.close();
  });

  it('fails outbound client creation when server credentials are provided as channelCredentials', async () => {
    const invalidChannelCreds = createFakeServerCredentials();
    const { transport } = createGrpcTransport({
      channelCredentials: invalidChannelCreds,
    });
    await transport.listen(async () => ({ sum: 7 }));
    await expect(transport.send('MathService.Sum', { a: 3, b: 4 })).rejects.toThrow(
      'Channel credentials must be a ChannelCredentials object',
    );
    await transport.close();
  });

  it('migrates legacy credentials option to server binding without unsafe reuse on outbound clients', async () => {
    const legacyServerCreds = createFakeServerCredentials(false);
    const { transport } = createGrpcTransport({
      credentials: legacyServerCreds,
    });
    await transport.listen(async () => ({ sum: 99 }));
    const result = await transport.send('MathService.Sum', { a: 50, b: 49 });
    expect(result).toEqual({ sum: 99 });
    await transport.close();
  });
});
