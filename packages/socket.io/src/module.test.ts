import * as FixtureRuntime from '@fluojs/runtime';
import * as FixtureNodePlatform from '@fluojs/platform-nodejs';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server as NodeHttpServer,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';

import { Inject, Scope } from '@fluojs/core';
import { getModuleMetadata } from '@fluojs/core/internal';
import type { Container } from '@fluojs/di';
import {
  createNoopHttpApplicationAdapter,
  createServerBackedHttpAdapterRealtimeCapability,
  type HttpApplicationAdapter,
} from '@fluojs/http';
import { ExpressHttpApplicationAdapter } from '@fluojs/platform-express';
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';
import { type Application, type ApplicationLogger, FluoFactory, defineModule, type ModuleType } from '@fluojs/runtime';

import {
  OnConnect,
  OnDisconnect,
  OnMessage,
  WebSocketGateway,
  type WebSocketGatewayDescriptor,
  type WebSocketGatewayHandlerDescriptor,
} from '@fluojs/websockets';
import type { Namespace, Socket, Server as SocketIoServer } from 'socket.io';
import { type Socket as ClientSocket, io as createRawClient } from 'socket.io-client';
import { describe, expect, it, vi } from 'vitest';

import { SocketIoLifecycleService } from './adapter.js';
import * as publicApi from './index.js';
import { SocketIoModule } from './module.js';
import { SOCKETIO_ROOM_SERVICE, SOCKETIO_SERVER } from './tokens.js';
import type { SocketIoHandshakeRequest, SocketIoModuleOptions, SocketIoRoomService } from './types.js';

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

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

function stripAnsi(value: string): string {
  const ansiEscapePattern = `${String.fromCharCode(27)}\\[[\\d;]*m`;

  return value.replace(new RegExp(ansiEscapePattern, 'g'), '');
}

function getBoundPort(server: { address(): AddressInfo | string | null }): number {
  const address = server.address();

  if (!address || typeof address === 'string') {
    throw new Error('Failed to resolve a bound test port.');
  }

  return address.port;
}

function isAddressableServer(value: unknown): value is { address(): AddressInfo | string | null } {
  return typeof value === 'object' && value !== null && 'address' in value && typeof value.address === 'function';
}

function getBoundPortFromAdapter(adapter: HttpApplicationAdapter): number {
  const server = adapter.getServer?.();

  if (!isAddressableServer(server)) {
    throw new Error('Failed to resolve a bound test port from the HTTP adapter.');
  }

  return getBoundPort(server);
}

function expectDefined<T>(value: T | undefined, message: string): T {
  if (value === undefined) {
    throw new Error(message);
  }

  return value;
}

async function readRequestBody(request: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }

  if (chunks.length === 0) {
    return undefined;
  }

  return Buffer.concat(chunks).toString('utf8');
}

async function toWebRequest(request: IncomingMessage, port: number): Promise<Request> {
  const body = await readRequestBody(request);
  const headers = new Headers();

  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item);
      }
      continue;
    }

    headers.set(name, value);
  }

  return new Request(new URL(request.url ?? '/', `http://127.0.0.1:${String(port)}`), {
    body,
    headers,
    method: request.method,
  });
}

async function writeWebResponse(response: Response, target: ServerResponse): Promise<void> {
  target.statusCode = response.status;

  response.headers.forEach((value, name) => {
    target.setHeader(name, value);
  });

  target.end(Buffer.from(await response.arrayBuffer()));
}

interface BunRealtimeBinding {
  fetch(
    request: Request,
    server: TestBunServer,
  ): Response | Promise<Response> | undefined | Promise<Response | undefined>;
  idleTimeout?: number;
  maxRequestBodySize?: number;
  websocket?: unknown;
}

function isBunRealtimeBinding(value: unknown): value is BunRealtimeBinding {
  return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'fetch') === 'function';
}

class TestBunServer {
  readonly hostname = '127.0.0.1';
  readonly url: URL;

  constructor(
    private readonly server: NodeHttpServer,
    readonly port: number,
  ) {
    this.url = new URL(`http://127.0.0.1:${String(port)}`);
  }

  stop(): void {
    void this.server.close();
  }

  upgrade(): boolean {
    return false;
  }
}

class TestBunSocketIoAdapter implements HttpApplicationAdapter {
  private binding: BunRealtimeBinding | undefined;
  private bunServer: TestBunServer | undefined;
  private server: NodeHttpServer | undefined;

  constructor(private readonly port: number) {}

  getServer(): NodeHttpServer | undefined {
    return this.server;
  }

  setRealtimeBinding(binding: BunRealtimeBinding | undefined): void {
    if (this.server) {
      throw new Error('Test Bun Socket.IO binding must be configured before listen().');
    }

    this.binding = binding;
  }

  getRealtimeCapability() {
    return {
      contract: 'raw-websocket-expansion' as const,
      kind: 'fetch-style' as const,
      mode: 'request-upgrade' as const,
      reason:
        'Bun exposes Bun.serve() + server.upgrade() request-upgrade hosting. Use @fluojs/socket.io for the official Bun engine binding.',
      bindingInstallation: {
        install: (binding: unknown | undefined) => {
          if (binding !== undefined && !isBunRealtimeBinding(binding)) {
            throw new TypeError('Expected a Bun realtime binding.');
          }
          this.setRealtimeBinding(binding);
        },
        version: 1 as const,
      },
      support: 'supported' as const,
      version: 1 as const,
    };
  }

  async listen(): Promise<void> {
    const server = createHttpServer(async (request, response) => {
      const bunServer = this.bunServer;

      if (!bunServer || !this.binding) {
        response.statusCode = 500;
        response.end('Socket.IO Bun binding was not configured before listen().');
        return;
      }

      const handled = await this.binding.fetch(await toWebRequest(request, this.port), bunServer);

      if (handled === undefined) {
        response.statusCode = 404;
        response.end();
        return;
      }

      await writeWebResponse(handled, response);
    });

    this.server = server;

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        server.off('error', onError);
        this.bunServer = new TestBunServer(server, getBoundPort(server));
        resolve();
      };

      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(this.port, '127.0.0.1');
    });
  }

  async close(): Promise<void> {
    const server = this.server;

    this.server = undefined;
    this.bunServer = undefined;
    this.binding = undefined;

    if (!server) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });
  }
}

function onceConnected(socket: ClientSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
}

function onceConnectError(socket: ClientSocket): Promise<Error & { data?: unknown }> {
  return new Promise((resolve) => {
    socket.once('connect_error', (error: Error & { data?: unknown }) => resolve(error));
  });
}

function onceEvent<T>(socket: ClientSocket, event: string): Promise<T> {
  return new Promise((resolve) => {
    socket.once(event, (payload: T) => resolve(payload));
  });
}

function onceDisconnected(socket: ClientSocket): Promise<string> {
  return new Promise((resolve) => {
    socket.once('disconnect', (reason: string) => resolve(reason));
  });
}

const createClient: typeof createRawClient = ((uri: unknown, opts?: unknown) => {
  if (typeof uri === 'string') {
    return createRawClient(uri, { forceNew: true, ...(opts as object | undefined) });
  }

  return createRawClient({ forceNew: true, ...(uri as object | undefined) });
}) as typeof createRawClient;

interface SupportedSocketIoAdapterScenario {
  createAdapter: (options: { port: number; shutdownTimeoutMs?: number }) => HttpApplicationAdapter;
  name: string;
}

const supportedSocketIoAdapterScenarios: readonly SupportedSocketIoAdapterScenario[] = [
  {
    createAdapter: ({ port, shutdownTimeoutMs }) => NodeHttpApplicationAdapter.create({ port, shutdownTimeoutMs }),
    name: 'platform-nodejs',
  },
  {
    createAdapter: ({ port, shutdownTimeoutMs }) => FastifyHttpApplicationAdapter.create({ port, shutdownTimeoutMs }),
    name: 'platform-fastify',
  },
  {
    createAdapter: ({ port, shutdownTimeoutMs }) => ExpressHttpApplicationAdapter.create({ port, shutdownTimeoutMs }),
    name: 'platform-express',
  },
];

async function createSocketIoAdapterFirstApplication(
  rootModule: ModuleType,
  scenario: SupportedSocketIoAdapterScenario,
  options: { port: number; shutdownTimeoutMs?: number },
): Promise<{ app: Application; adapter: HttpApplicationAdapter }> {
  const adapter = scenario.createAdapter(options);

  return {
    adapter,
    app: await FluoFactory.create(rootModule, {
      adapter,
    }),
  };
}

async function createNodejsSocketIoApplication(
  rootModule: ModuleType,
): Promise<{ app: Application; adapter: HttpApplicationAdapter }> {
  const adapter = NodeHttpApplicationAdapter.create({ port: 0 });

  return {
    adapter,
    app: await FluoFactory.create(rootModule, { adapter }),
  };
}

describe('@fluojs/socket.io', () => {
  it('keeps lifecycle and options tokens out of the root public entrypoint', () => {
    expect(publicApi.SOCKETIO_ROOM_SERVICE).toBeDefined();
    expect(publicApi.SOCKETIO_SERVER).toBeDefined();
    expect('createSocketIoProviders' in publicApi).toBe(false);
    expect('SOCKETIO_LIFECYCLE_SERVICE' in publicApi).toBe(false);
    expect('SOCKETIO_OPTIONS' in publicApi).toBe(false);
  });

  it('wires lifecycle dependencies through forRoot metadata internally', async () => {
    const providers = getModuleMetadata(SocketIoModule.forRoot())?.providers ?? [];
    const serverProvider = providers.find(
      (provider: unknown) =>
        typeof provider === 'object' &&
        provider !== null &&
        'provide' in provider &&
        provider.provide === SOCKETIO_SERVER,
    ) as { inject?: unknown[]; useFactory?: (service: unknown) => unknown } | undefined;
    const roomProvider = providers.find(
      (provider: unknown) =>
        typeof provider === 'object' &&
        provider !== null &&
        'provide' in provider &&
        provider.provide === SOCKETIO_ROOM_SERVICE,
    ) as { useExisting?: unknown } | undefined;
    const rawServer = { marker: 'socketio-server' };
    const fakeLifecycleService = {
      getServer() {
        throw new Error('Sync Socket.IO server access should not satisfy the provider factory.');
      },
      async getServerAsync() {
        return rawServer;
      },
    };
    const serverFactory = serverProvider?.useFactory;

    expect(serverProvider?.inject).toEqual([SocketIoLifecycleService]);
    expect(serverFactory).toBeTypeOf('function');
    if (!serverFactory) {
      throw new Error('Expected Socket.IO server provider to define a factory.');
    }
    const resolvedServer = await serverFactory(fakeLifecycleService);

    expect(resolvedServer).toBe(rawServer);
    expect(roomProvider?.useExisting).toBe(SocketIoLifecycleService);
  });

  it('isolates socket.io-client Manager instances across clients sharing an origin URL', () => {
    const origin = 'http://127.0.0.1:4000';
    const pollingClient = createClient(`${origin}/chat`, {
      reconnection: false,
      transports: ['polling'],
    });
    const websocketClient = createClient(origin, {
      reconnection: false,
      transports: ['websocket'],
    });

    try {
      expect(pollingClient.io).not.toBe(websocketClient.io);
      const transports = websocketClient.io.opts.transports ?? [];
      const transportNames = transports.map((transport) =>
        typeof transport === 'function' && 'name' in transport ? transport.name : transport,
      );
      expect(transportNames).toEqual(['WS']);
    } finally {
      pollingClient.close();
      websocketClient.close();
    }
  });

  it('creates isolated module metadata for separate forRoot invocations', () => {
    const firstModule = SocketIoModule.forRoot({ shutdown: { timeoutMs: 1111 } });
    const secondModule = SocketIoModule.forRoot({ shutdown: { timeoutMs: 2222 } });
    const firstProviders = getModuleMetadata(firstModule)?.providers;
    const secondProviders = getModuleMetadata(secondModule)?.providers;
    const firstOptionsProvider = firstProviders?.find(
      (provider: unknown) => typeof provider === 'object' && provider !== null && 'useValue' in provider,
    ) as { useValue?: { shutdown?: { timeoutMs?: number } } } | undefined;
    const secondOptionsProvider = secondProviders?.find(
      (provider: unknown) => typeof provider === 'object' && provider !== null && 'useValue' in provider,
    ) as { useValue?: { shutdown?: { timeoutMs?: number } } } | undefined;

    expect(firstModule).not.toBe(secondModule);
    expect(firstOptionsProvider?.useValue).toEqual({ shutdown: { timeoutMs: 1111 } });
    expect(secondOptionsProvider?.useValue).toEqual({ shutdown: { timeoutMs: 2222 } });
  });

  it('keeps Socket.IO providers module-local when global is false', async () => {
    class SocketIoOwnerModule {}
    defineModule(SocketIoOwnerModule, {
      imports: [SocketIoModule.forRoot({ global: false })],
    });

    @Inject(SOCKETIO_SERVER)
    class RootServerProbe {
      constructor(readonly server: SocketIoServer) {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoOwnerModule],
      providers: [RootServerProbe],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow('not visible through a global module');
  });

  it('injects the Socket.IO server token into singleton providers', async () => {
    @Inject(SOCKETIO_SERVER)
    class ServerProbe {
      constructor(public readonly server: SocketIoServer) {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot()],
      providers: [ServerProbe],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    const probe = await app.container.resolve(ServerProbe);

    expect(probe.server).toBeDefined();

    await app.close();
  });

  it('fails fast when the selected adapter reports unsupported realtime behavior', async () => {
    @WebSocketGateway({ path: '/chat' })
    class ChatGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot()],
      providers: [ChatGateway],
    });

    await expect(
      FluoFactory.create(AppModule, {
        adapter: createNoopHttpApplicationAdapter(),
      }),
    ).rejects.toThrow('Socket.IO bootstrap requires a server-backed realtime capability');
  });

  it('fails fast for unsupported adapters even when only the raw Socket.IO server is registered', async () => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot()],
    });

    await expect(
      FluoFactory.create(AppModule, {
        adapter: createNoopHttpApplicationAdapter(),
      }),
    ).rejects.toThrow('Socket.IO bootstrap requires a server-backed realtime capability');
  });

  it('rejects serverBacked gateway opt-in on the Node Socket.IO path', async () => {
    @WebSocketGateway({ path: '/chat', serverBacked: { port: 4101 } })
    class ChatGateway {
      @OnMessage('ping')
      handlePing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot()],
      providers: [ChatGateway],
    });

    await expect(
      FluoFactory.create(AppModule, {
        adapter: NodeHttpApplicationAdapter.create({ port: 0 }),
      }),
    ).rejects.toThrow('@WebSocketGateway({ serverBacked }) is not supported on @fluojs/socket.io');
  });

  it('rejects serverBacked gateway opt-in on the Bun Socket.IO engine path', async () => {
    const adapter = new TestBunSocketIoAdapter(0);

    @WebSocketGateway({ path: '/chat', serverBacked: { port: 4101 } })
    class ChatGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot()],
      providers: [ChatGateway],
    });

    await expect(
      FluoFactory.create(AppModule, {
        adapter,
      }),
    ).rejects.toThrow('@WebSocketGateway({ serverBacked }) is not supported on @fluojs/socket.io');
  });

  it('boots a Bun-style Socket.IO app through the official Bun engine path', async () => {
    const adapter = new TestBunSocketIoAdapter(0);
    const disconnectHandled = createDeferred<void>();

    class GatewayState {
      connectCount = 0;
      disconnectCount = 0;
      disconnectReason: string | undefined;
      messages: unknown[] = [];
    }

    @Inject(GatewayState, SOCKETIO_ROOM_SERVICE)
    @WebSocketGateway({ path: '/chat' })
    class ChatGateway {
      constructor(
        private readonly state: GatewayState,
        private readonly rooms: SocketIoRoomService,
      ) {}

      @OnConnect()
      onConnect(socket: Socket) {
        this.state.connectCount += 1;
        this.rooms.joinRoom(socket.id, 'room:chat');
      }

      @OnMessage('ping')
      onPing(payload: unknown) {
        this.state.messages.push(payload);
        this.rooms.broadcastToRoom('room:chat', 'room:pong', payload);
      }

      @OnDisconnect()
      onDisconnect(_socket: Socket, reason: string) {
        this.state.disconnectCount += 1;
        this.state.disconnectReason = reason;
        disconnectHandled.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot({ transports: ['polling'] })],
      providers: [GatewayState, ChatGateway],
    });

    const app = await FluoFactory.create(AppModule, {
      adapter,
    });
    const state = await app.container.resolve(GatewayState);

    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);

      socket = createClient(`http://127.0.0.1:${String(port)}/chat`, {
        reconnection: false,
        transports: ['polling'],
      });
      await onceConnected(socket);

      socket.emit('ping', { value: 'hello' });
      const broadcast = await onceEvent<{ value: string }>(socket, 'room:pong');

      expect(broadcast).toEqual({ value: 'hello' });
      expect(state.messages).toEqual([{ value: 'hello' }]);
      expect(state.connectCount).toBe(1);

      const disconnected = onceDisconnected(socket);
      socket.disconnect();

      expect(await disconnected).toBe('io client disconnect');
      await disconnectHandled.promise;
      expect(state.disconnectCount).toBe(1);
      expect(state.disconnectReason).toBe('client namespace disconnect');
    } finally {
      socket?.close();
      await app.close();
    }
  });

  it('configures the Bun realtime binding before listen when only the raw Socket.IO server is used', async () => {
    const adapter = new TestBunSocketIoAdapter(0);

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot({ transports: ['polling'] })],
    });

    const app = await FluoFactory.create(AppModule, {
      adapter,
    });

    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);

      const server = await app.container.resolve<SocketIoServer>(SOCKETIO_SERVER);
      server.on('connection', (connectedSocket: Socket) => {
        connectedSocket.emit('raw:ready', 'ok');
      });

      socket = createClient(`http://127.0.0.1:${String(port)}`, {
        reconnection: false,
        transports: ['polling'],
      });

      expect(await onceEvent<string>(socket, 'raw:ready')).toBe('ok');
    } finally {
      socket?.close();
      await app.close();
    }
  });

  it.each([
    {
      createAdapter: ({ port }: { port: number }) => NodeHttpApplicationAdapter.create({ port }),
      name: 'Node-backed',
    },
    {
      createAdapter: ({ port }: { port: number }) => new TestBunSocketIoAdapter(port),
      name: 'Bun',
    },
  ])(
    'rejects polling on the $name runtime when websocket is the only configured transport',
    async ({ createAdapter }) => {
      class AppModule {}
      defineModule(AppModule, {
        imports: [SocketIoModule.forRoot({ transports: ['websocket'] })],
      });

      const adapter = createAdapter({ port: 0 });
      const app = await FluoFactory.create(AppModule, { adapter });
      let socket: ClientSocket | undefined;

      try {
        await app.listen();
        const port = getBoundPortFromAdapter(adapter);

        const activeSocket = createClient(`http://127.0.0.1:${String(port)}`, {
          reconnection: false,
          transports: ['polling'],
        });
        socket = activeSocket;
        const outcome = await new Promise<'connect-error' | 'connected'>((resolve) => {
          activeSocket.once('connect', () => resolve('connected'));
          activeSocket.once('connect_error', () => resolve('connect-error'));
        });

        expect(outcome).toBe('connect-error');
      } finally {
        socket?.close();
        await app.close();
      }
    },
  );

  it('rejects Bun polling handshakes whose query claims the websocket transport', async () => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot({ transports: ['websocket'] })],
    });

    const adapter = new TestBunSocketIoAdapter(0);
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);
      const response = await fetch(`http://127.0.0.1:${String(port)}/socket.io/?EIO=4&transport=websocket`);

      await response.arrayBuffer();
      expect(response.status).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('passes Node-backed handshake request objects to connection and message guards at runtime', async () => {
    let connectionRequest: SocketIoHandshakeRequest | undefined;
    let handlerRequest: SocketIoHandshakeRequest | undefined;
    let messageRequest: SocketIoHandshakeRequest | undefined;

    @WebSocketGateway({ path: '/node-request-shape' })
    class RequestShapeGateway {
      @OnMessage('ping')
      onPing(
        _payload: unknown,
        _socket: Socket,
        request: SocketIoHandshakeRequest,
        acknowledgement?: (response: string) => void,
      ) {
        handlerRequest = request;
        acknowledgement?.('ok');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        SocketIoModule.forRoot({
          auth: {
            connection({ request }) {
              connectionRequest = request;
              return true;
            },
            message({ request }) {
              messageRequest = request;
              return true;
            },
          },
          transports: ['websocket'],
        }),
      ],
      providers: [RequestShapeGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);

      socket = createClient(`http://127.0.0.1:${String(port)}/node-request-shape`, {
        reconnection: false,
        transports: ['websocket'],
      });
      await onceConnected(socket);

      const acknowledgement = await new Promise<unknown>((resolve) => {
        socket?.emit('ping', 'payload', (response: unknown) => resolve(response));
      });

      expect(acknowledgement).toBe('ok');
      const observedConnectionRequest = expectDefined(
        connectionRequest,
        'Expected connection guard request to be captured.',
      );
      const observedHandlerRequest = expectDefined(handlerRequest, 'Expected handler request to be captured.');
      const observedMessageRequest = expectDefined(messageRequest, 'Expected message guard request to be captured.');

      expect(observedConnectionRequest).not.toBeInstanceOf(Request);
      expect(observedHandlerRequest).not.toBeInstanceOf(Request);
      expect(observedMessageRequest).not.toBeInstanceOf(Request);
      if (
        observedConnectionRequest instanceof Request ||
        observedHandlerRequest instanceof Request ||
        observedMessageRequest instanceof Request
      ) {
        throw new Error('Expected Node-backed guards and handlers to receive Node-like handshake requests.');
      }
      expect(observedConnectionRequest.method).toBe('GET');
      expect(observedConnectionRequest.headers.host).toContain('127.0.0.1');
      expect(observedHandlerRequest).toBe(observedConnectionRequest);
      expect(observedMessageRequest).toBe(observedConnectionRequest);
    } finally {
      socket?.close();
      await app.close();
    }
  });

  it('passes Bun Request handshake objects to connection and message guards at runtime', async () => {
    const adapter = new TestBunSocketIoAdapter(0);
    let connectionRequest: SocketIoHandshakeRequest | undefined;
    let handlerRequest: SocketIoHandshakeRequest | undefined;
    let messageRequest: SocketIoHandshakeRequest | undefined;

    @WebSocketGateway({ path: '/bun-request-shape' })
    class RequestShapeGateway {
      @OnMessage('ping')
      onPing(
        _payload: unknown,
        _socket: Socket,
        request: SocketIoHandshakeRequest,
        acknowledgement?: (response: string) => void,
      ) {
        handlerRequest = request;
        acknowledgement?.('ok');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        SocketIoModule.forRoot({
          auth: {
            connection({ request }) {
              connectionRequest = request;
              return true;
            },
            message({ request }) {
              messageRequest = request;
              return true;
            },
          },
          transports: ['polling'],
        }),
      ],
      providers: [RequestShapeGateway],
    });

    const app = await FluoFactory.create(AppModule, {
      adapter,
    });
    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);

      socket = createClient(`http://127.0.0.1:${String(port)}/bun-request-shape`, {
        reconnection: false,
        transports: ['polling'],
      });
      await onceConnected(socket);

      const acknowledgement = await new Promise<unknown>((resolve) => {
        socket?.emit('ping', 'payload', (response: unknown) => resolve(response));
      });

      expect(acknowledgement).toBe('ok');
      const observedConnectionRequest = expectDefined(
        connectionRequest,
        'Expected connection guard request to be captured.',
      );
      const observedHandlerRequest = expectDefined(handlerRequest, 'Expected handler request to be captured.');
      const observedMessageRequest = expectDefined(messageRequest, 'Expected message guard request to be captured.');

      expect(observedConnectionRequest).toBeInstanceOf(Request);
      expect(observedHandlerRequest).toBeInstanceOf(Request);
      expect(observedMessageRequest).toBeInstanceOf(Request);
      if (
        !(observedConnectionRequest instanceof Request) ||
        !(observedHandlerRequest instanceof Request) ||
        !(observedMessageRequest instanceof Request)
      ) {
        throw new Error('Expected Bun guards and handlers to receive Web-standard Request instances.');
      }
      expect(new URL(observedConnectionRequest.url).pathname).toBe('/socket.io/');
      expect(observedHandlerRequest.url).toBe(observedConnectionRequest.url);
      expect(observedHandlerRequest.headers.get('host')).toBe(observedConnectionRequest.headers.get('host'));
      expect(observedMessageRequest.url).toBe(observedConnectionRequest.url);
      expect(observedMessageRequest.headers.get('host')).toBe(observedConnectionRequest.headers.get('host'));
    } finally {
      socket?.close();
      await app.close();
    }
  });

  it('uses safe CORS, bounded engine defaults, and static namespace cleanup ownership when options are omitted', () => {
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger([]),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({});
        },
      } as never,
      {},
    );

    const serverOptions = Reflect.get(service, 'createServerOptions').call(service) as {
      cleanupEmptyChildNamespaces?: boolean;
      cors?: unknown;
      maxHttpBufferSize?: number;
    };
    const bunOptions = Reflect.get(service, 'createBunEngineOptions').call(service) as {
      cors?: unknown;
      maxHttpBufferSize?: number;
    };

    expect(serverOptions.cors).toEqual({ credentials: false, origin: false });
    expect(serverOptions.cleanupEmptyChildNamespaces).toBe(false);
    expect(serverOptions.maxHttpBufferSize).toBe(1_048_576);
    expect(bunOptions.cors).toEqual({ credentials: false, origin: false });
    expect(bunOptions.maxHttpBufferSize).toBe(1_048_576);
  });

  it('maps Bun HTTP request-body and websocket payload limits from the engine payload bound', () => {
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger([]),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({});
        },
      } as never,
      {
        engine: {
          maxHttpBufferSize: 256,
        },
      },
    );
    const engine = {
      handler() {
        return {
          idleTimeout: 120,
          maxRequestBodySize: 999,
          websocket: {
            close() {},
            maxPayloadLength: 999,
            message() {},
            open() {},
          },
        };
      },
      handleRequest() {
        return new Response();
      },
    };
    const binding = Reflect.get(service, 'createBunSocketIoBinding').call(service, engine) as {
      maxRequestBodySize?: number;
      websocket: { maxPayloadLength?: number };
    };

    expect(binding.maxRequestBodySize).toBe(256);
    expect(binding.websocket.maxPayloadLength).toBe(256);
  });

  it('rejects Bun CORS delegate functions before binding the Bun engine', () => {
    const corsDelegate: NonNullable<SocketIoModuleOptions['cors']> = (
      _request: unknown,
      callback: (error: Error | null, options?: { origin: boolean }) => void,
    ) => {
      callback(null, { origin: true });
    };
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger([]),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({});
        },
      } as never,
      {
        cors: corsDelegate,
      },
    );

    expect(() => Reflect.get(service, 'createBunEngineOptions').call(service)).toThrow(
      'Socket.IO Bun bootstrap does not support CORS delegate functions.',
    );
  });

  it('rejects function and boolean-array Bun CORS origins before binding the Bun engine', () => {
    for (const cors of [
      {
        origin: (_origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) =>
          callback(null, true),
      },
      { origin: ['https://app.example.com', false] },
    ]) {
      const service = new SocketIoLifecycleService(
        {} as never,
        [] as never,
        createLogger([]),
        {
          async close() {},
          getRealtimeCapability() {
            return createServerBackedHttpAdapterRealtimeCapability({});
          },
        } as never,
        { cors },
      );

      expect(() => Reflect.get(service, 'createBunEngineOptions').call(service)).toThrow(
        'Socket.IO Bun bootstrap does not support',
      );
    }
  });

  it('lets io.close clean clients without closing the adapter-owned shared HTTP server', async () => {
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger([]),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({});
        },
      } as never,
      {},
    );
    const calls: string[] = [];
    const sharedHttpServer = {
      close() {
        calls.push('http-close');
      },
      emit() {
        return true;
      },
      listeners() {
        return [];
      },
      on() {
        return this;
      },
      removeAllListeners() {
        return this;
      },
    };
    const io = {
      httpServer: sharedHttpServer,
      close(this: { httpServer?: unknown }, callback: () => void) {
        calls.push(this.httpServer === undefined ? 'client-cleanup' : 'http-server-still-attached');
        callback();
      },
    } as unknown as SocketIoServer;

    await Reflect.get(service, 'closeServerWithTimeout').call(service, io, 100);

    expect(calls).toEqual(['client-cleanup']);
  });

  it('awaits gateway handler return values without treating them as implicit ACK replies', async () => {
    const acknowledgements: unknown[] = [];
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger([]),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({});
        },
      } as never,
      {},
    );
    const gateway = {
      async ping() {
        return { event: 'pong' };
      },
    };

    await Reflect.get(service, 'invokeGatewayMethod').call(
      service,
      gateway,
      { path: '/chat', targetName: 'ReturnValueGateway' },
      { methodKey: 'ping', methodName: 'ping' },
      [undefined, {}, {}, (value: unknown) => acknowledgements.push(value)],
    );

    expect(acknowledgements).toEqual([]);
  });

  it('delivers handler-level acknowledgement callbacks explicitly', async () => {
    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/ack-callback' })
    class AckGateway {
      constructor(private readonly state: GatewayState) {}

      @OnMessage('ping')
      onPing(
        payload: unknown,
        _socket: Socket,
        _request: SocketIoHandshakeRequest,
        acknowledgement?: (response: { event: string; payload: unknown }) => void,
      ) {
        this.state.messages.push(payload);
        acknowledgement?.({ event: 'pong', payload });
        return { ignored: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot({ transports: ['websocket'] })],
      providers: [GatewayState, AckGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    const state = await app.container.resolve<GatewayState>(GatewayState);
    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);
      const activeSocket = createClient(`http://127.0.0.1:${String(port)}/ack-callback`, {
        reconnection: false,
        transports: ['websocket'],
      });
      socket = activeSocket;
      await onceConnected(activeSocket);

      const acknowledgement = await new Promise<unknown>((resolve) => {
        activeSocket.emit('ping', { id: 'ack-1' }, (response: unknown) => resolve(response));
      });

      expect(acknowledgement).toEqual({ event: 'pong', payload: { id: 'ack-1' } });
      expect(state.messages).toEqual([{ id: 'ack-1' }]);
    } finally {
      socket?.close();
      await app.close();
    }
  });

  it('binds Socket.IO bootstrap to the next listener when a Fastify adapter is reused', async () => {
    const adapter = FastifyHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });

    for (const lifecycle of ['first', 'second']) {
      class GatewayState {
        messages: unknown[] = [];
      }

      @Inject(GatewayState)
      @WebSocketGateway({ path: '/reuse' })
      class ReuseGateway {
        constructor(private readonly state: GatewayState) {}

        @OnMessage('ping')
        onPing(
          payload: unknown,
          _socket: Socket,
          _request: SocketIoHandshakeRequest,
          acknowledgement?: (response: unknown) => void,
        ) {
          this.state.messages.push(payload);
          acknowledgement?.({ lifecycle, payload });
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [SocketIoModule.forRoot({ transports: ['websocket'] })],
        providers: [GatewayState, ReuseGateway],
      });

      const app = await FluoFactory.create(AppModule, { adapter });
      let socket: ClientSocket | undefined;

      try {
        const io = await app.container.resolve<SocketIoServer>(SOCKETIO_SERVER);
        const bootstrapServer = io.httpServer;
        const state = await app.container.resolve(GatewayState);
        await app.listen();
        expect(bootstrapServer).toBe(adapter.getServer());

        const activeSocket = createClient(`http://127.0.0.1:${String(getBoundPortFromAdapter(adapter))}/reuse`, {
          reconnection: false,
          transports: ['websocket'],
        });
        socket = activeSocket;
        await onceConnected(activeSocket);
        const acknowledgement = await new Promise<unknown>((resolve) => {
          activeSocket.emit('ping', { lifecycle }, resolve);
        });

        expect(acknowledgement).toEqual({ lifecycle, payload: { lifecycle } });
        expect(state.messages).toEqual([{ lifecycle }]);
      } finally {
        socket?.close();
        await app.close();
      }
    }
  });

  it('rejects incomplete server-like bridge objects before constructing Socket.IO', () => {
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger([]),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({
            close() {},
            on() {
              return this;
            },
          });
        },
      } as never,
      {},
    );

    expect(() => service.getServer()).toThrow(
      'Socket.IO bootstrap requires the selected realtime capability to expose a Node HTTP/S server instance.',
    );
  });

  it('blocks raw server recreation after shutdown starts', async () => {
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger([]),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({});
        },
      } as never,
      {},
    );

    await service.onApplicationShutdown();

    expect(() => service.getServer()).toThrow(
      'Socket.IO server access is unavailable after application shutdown has started.',
    );
  });

  it('forwards configured engine payload bounds into Socket.IO server options', () => {
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger([]),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({});
        },
      } as never,
      {
        engine: {
          maxHttpBufferSize: 64,
        },
      },
    );

    const serverOptions = Reflect.get(service, 'createServerOptions').call(service) as {
      maxHttpBufferSize?: number;
    };

    expect(serverOptions.maxHttpBufferSize).toBe(64);
  });

  it('rejects anonymous namespace connections before gateway handlers execute', async () => {
    const messageHandled = createDeferred<void>();

    class GatewayState {
      connectCount = 0;
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/guarded' })
    class GuardedGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      onConnect() {
        this.state.connectCount += 1;
      }

      @OnMessage('ping')
      onPing(payload: unknown) {
        this.state.messages.push(payload);
        messageHandled.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        SocketIoModule.forRoot({
          auth: {
            connection({ socket }) {
              return socket.handshake.auth.token === 'demo-token'
                ? true
                : { data: { code: 'AUTH_REQUIRED' }, message: 'Authentication required.' };
            },
          },
          transports: ['websocket'],
        }),
      ],
      providers: [GatewayState, GuardedGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    const state = await app.container.resolve<GatewayState>(GatewayState);

    let rejectedSocket: ClientSocket | undefined;
    let allowedSocket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);

      rejectedSocket = createClient(`http://127.0.0.1:${String(port)}/guarded`, {
        reconnection: false,
        transports: ['websocket'],
      });
      const rejectedError = await onceConnectError(rejectedSocket);

      expect(rejectedError.message).toBe('Authentication required.');
      expect(rejectedError.data).toEqual({ code: 'AUTH_REQUIRED' });
      expect(state.connectCount).toBe(0);

      rejectedSocket.close();

      allowedSocket = createClient(`http://127.0.0.1:${String(port)}/guarded`, {
        auth: { token: 'demo-token' },
        reconnection: false,
        transports: ['websocket'],
      });
      await onceConnected(allowedSocket);

      allowedSocket.emit('ping', 'allowed');
      await messageHandled.promise;
      expect(state.messages).toEqual(['allowed']);

      expect(state.connectCount).toBe(1);
    } finally {
      rejectedSocket?.close();
      allowedSocket?.close();
      await app.close();
    }
  });

  it('rejects connection guard false results before gateway handlers execute', async () => {
    class GatewayState {
      connectCount = 0;
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/connection-false' })
    class GuardedGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      onConnect() {
        this.state.connectCount += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        SocketIoModule.forRoot({
          auth: {
            connection() {
              return false;
            },
          },
          transports: ['websocket'],
        }),
      ],
      providers: [GatewayState, GuardedGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    const state = await app.container.resolve<GatewayState>(GatewayState);
    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);

      socket = createClient(`http://127.0.0.1:${String(port)}/connection-false`, {
        reconnection: false,
        transports: ['websocket'],
      });
      const error = await onceConnectError(socket);

      expect(error.message).toBe('Socket.IO connection rejected.');
      expect(error.data).toBeUndefined();
      expect(state.connectCount).toBe(0);
    } finally {
      socket?.close();
      await app.close();
    }
  });

  it('accepts connection and message guards that return undefined', async () => {
    const guardCalls: string[] = [];
    const messageHandled = createDeferred<void>();

    class GatewayState {
      connectCount = 0;
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/guard-undefined' })
    class GuardedGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      onConnect() {
        this.state.connectCount += 1;
      }

      @OnMessage('ping')
      onPing(payload: unknown) {
        this.state.messages.push(payload);
        messageHandled.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        SocketIoModule.forRoot({
          auth: {
            connection() {
              guardCalls.push('connection');
            },
            message({ payload }) {
              guardCalls.push(`message:${String(payload)}`);
            },
          },
          transports: ['websocket'],
        }),
      ],
      providers: [GatewayState, GuardedGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    const state = await app.container.resolve<GatewayState>(GatewayState);
    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);
      const activeSocket = createClient(`http://127.0.0.1:${String(port)}/guard-undefined`, {
        reconnection: false,
        transports: ['websocket'],
      });
      socket = activeSocket;
      await onceConnected(activeSocket);

      activeSocket.emit('ping', 'accepted');
      await messageHandled.promise;
      expect(state.messages).toEqual(['accepted']);

      expect(state.connectCount).toBe(1);
      expect(guardCalls).toEqual(['connection', 'message:accepted']);
    } finally {
      socket?.close();
      await app.close();
    }
  });

  it('rejects guarded message events without invoking handlers or emitting implicit client errors', async () => {
    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/message-guard' })
    class GuardedGateway {
      constructor(private readonly state: GatewayState) {}

      @OnMessage('ping')
      onPing(
        payload: unknown,
        _socket: Socket,
        _request: SocketIoHandshakeRequest,
        acknowledgement?: (response: unknown) => void,
      ) {
        this.state.messages.push(payload);
        acknowledgement?.({ accepted: true });
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        SocketIoModule.forRoot({
          auth: {
            message({ payload }) {
              if (payload === 'false-rejected') {
                return false;
              }

              if (payload === 'disconnect') {
                return { disconnect: true, message: 'Disconnecting event.' };
              }

              return payload === 'allowed' ? true : { data: { code: 'AUTH_REQUIRED' }, message: 'Forbidden event.' };
            },
          },
          transports: ['websocket'],
        }),
      ],
      providers: [GatewayState, GuardedGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    const state = await app.container.resolve<GatewayState>(GatewayState);

    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);

      const activeSocket = createClient(`http://127.0.0.1:${String(port)}/message-guard`, {
        reconnection: false,
        transports: ['websocket'],
      });
      socket = activeSocket;
      await onceConnected(activeSocket);

      const rejectedAck = await new Promise<unknown>((resolve) => {
        activeSocket.emit('ping', 'blocked', (response: unknown) => resolve(response));
      });

      expect(rejectedAck).toEqual({ data: { code: 'AUTH_REQUIRED' }, error: 'Forbidden event.' });
      expect(state.messages).toEqual([]);

      const falseRejectedAck = await new Promise<unknown>((resolve) => {
        activeSocket.emit('ping', 'false-rejected', (response: unknown) => resolve(response));
      });

      expect(falseRejectedAck).toEqual({ data: undefined, error: 'Socket.IO message rejected.' });
      expect(state.messages).toEqual([]);

      const clientErrors: unknown[] = [];
      activeSocket.on('error', (error: unknown) => clientErrors.push(error));

      activeSocket.emit('ping', 'blocked');
      const allowedAck = await new Promise<unknown>((resolve) => {
        activeSocket.emit('ping', 'allowed', (response: unknown) => resolve(response));
      });

      expect(allowedAck).toEqual({ accepted: true });
      expect(state.messages).toEqual(['allowed']);
      expect(clientErrors).toEqual([]);

      const disconnected = new Promise((resolve) => activeSocket.once('disconnect', resolve));
      const disconnectAck = await new Promise<unknown>((resolve) => {
        activeSocket.emit('ping', 'disconnect', (response: unknown) => resolve(response));
      });

      expect(disconnectAck).toEqual({ data: undefined, error: 'Disconnecting event.' });
      await disconnected;
    } finally {
      socket?.close();
      await app.close();
    }
  });

  it('contains async message-guard rejections inside adapter reporting flow', async () => {
    const loggerEvents: string[] = [];
    const errorLogged = createDeferred<void>();
    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };

    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/async-message-guard' })
    class GuardedGateway {
      constructor(private readonly state: GatewayState) {}

      @OnMessage('ping')
      onPing(payload: unknown) {
        this.state.messages.push(payload);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        SocketIoModule.forRoot({
          auth: {
            async message({ payload }) {
              if (payload === 'allowed') {
                return true;
              }

              const error = new Error('Forbidden event.') as Error & { data?: unknown };
              error.data = { code: 'AUTH_REQUIRED' };
              return await Promise.reject(error);
            },
          },
          transports: ['websocket'],
        }),
      ],
      providers: [GatewayState, GuardedGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    let restoreErrorLog: (() => void) | undefined;
    let socket: ClientSocket | undefined;

    try {
      const state = await app.container.resolve<GatewayState>(GatewayState);
      const errorLog = vi.spyOn(console, 'error');
      restoreErrorLog = () => errorLog.mockRestore();
      errorLog.mockImplementation((message: unknown, error?: unknown) => {
        loggerEvents.push(`${String(message)}:${error instanceof Error ? error.message : 'none'}`);
        if (
          stripAnsi(String(message)).includes(
            '[SocketIoLifecycleService] Socket.IO message guard for event ping on socket',
          )
        ) {
          errorLogged.resolve();
        }
      });

      await app.listen();
      const port = getBoundPortFromAdapter(adapter);
      process.on('unhandledRejection', onUnhandledRejection);

      const activeSocket = createClient(`http://127.0.0.1:${String(port)}/async-message-guard`, {
        reconnection: false,
        transports: ['websocket'],
      });
      socket = activeSocket;
      await onceConnected(activeSocket);

      const rejectedAck = await new Promise<unknown>((resolve) => {
        activeSocket.emit('ping', 'blocked', (response: unknown) => resolve(response));
      });

      expect(rejectedAck).toEqual({ data: { code: 'AUTH_REQUIRED' }, error: 'Forbidden event.' });
      expect(state.messages).toEqual([]);
      expect(unhandledRejections).toEqual([]);
      await errorLogged.promise;
      expect(
        loggerEvents.some((event) =>
          stripAnsi(event).includes('[SocketIoLifecycleService] Socket.IO message guard for event ping on socket'),
        ),
      ).toBe(true);
      expect(loggerEvents.some((event) => event.includes('Forbidden event.'))).toBe(true);
    } finally {
      try {
        restoreErrorLog?.();
      } finally {
        try {
          process.off('unhandledRejection', onUnhandledRejection);
        } finally {
          try {
            socket?.close();
          } finally {
            await app.close();
          }
        }
      }
    }
  });

  it('disconnects sockets when inbound payloads exceed the configured engine limit', async () => {
    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/payload-limit' })
    class PayloadGateway {
      constructor(private readonly state: GatewayState) {}

      @OnMessage('ping')
      onPing(payload: unknown) {
        this.state.messages.push(payload);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        SocketIoModule.forRoot({
          engine: {
            maxHttpBufferSize: 32,
          },
          transports: ['websocket'],
        }),
      ],
      providers: [GatewayState, PayloadGateway],
    });

    const adapter = NodeHttpApplicationAdapter.create({ port: 0 });
    const app = await FluoFactory.create(AppModule, { adapter });
    const state = await app.container.resolve<GatewayState>(GatewayState);

    try {
      await app.listen();
      const port = getBoundPort(adapter.getServer());

      const socket = createClient(`http://127.0.0.1:${String(port)}/payload-limit`, {
        reconnection: false,
        transports: ['websocket'],
      });
      try {
        await onceConnected(socket);

        const disconnected = onceDisconnected(socket);
        socket.emit('ping', 'x'.repeat(256));

        expect(['transport close', 'transport error']).toContain(await disconnected);
        expect(state.messages).toEqual([]);
      } finally {
        socket.close();
      }
    } finally {
      await app.close();
    }
  });

  it('disconnects Bun-style sockets when inbound payloads exceed the configured engine limit', async () => {
    const adapter = new TestBunSocketIoAdapter(0);

    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/bun-payload-limit' })
    class PayloadGateway {
      constructor(private readonly state: GatewayState) {}

      @OnMessage('ping')
      onPing(payload: unknown) {
        this.state.messages.push(payload);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        SocketIoModule.forRoot({
          engine: {
            maxHttpBufferSize: 32,
          },
          transports: ['polling'],
        }),
      ],
      providers: [GatewayState, PayloadGateway],
    });

    const app = await FluoFactory.create(AppModule, {
      adapter,
    });
    const state = await app.container.resolve<GatewayState>(GatewayState);

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);

      const socket = createClient(`http://127.0.0.1:${String(port)}/bun-payload-limit`, {
        reconnection: false,
        transports: ['polling'],
      });
      try {
        await onceConnected(socket);

        const disconnected = onceDisconnected(socket);
        socket.emit('ping', 'x'.repeat(256));

        expect(['transport close', 'transport error']).toContain(await disconnected);
        expect(state.messages).toEqual([]);
      } finally {
        socket.close();
      }
    } finally {
      await app.close();
    }
  });

  for (const scenario of supportedSocketIoAdapterScenarios) {
    it(`boots a real ${scenario.name} app and handles connect, message, room broadcast, and disconnect`, async () => {
      const disconnectHandled = createDeferred<void>();

      class GatewayState {
        connectCount = 0;
        disconnectCount = 0;
        disconnectReason: string | undefined;
        lastSocketId: string | undefined;
        messages: unknown[] = [];
      }

      @Inject(GatewayState, SOCKETIO_ROOM_SERVICE)
      @WebSocketGateway({ path: '/chat' })
      class ChatGateway {
        constructor(
          private readonly state: GatewayState,
          private readonly rooms: SocketIoRoomService,
        ) {}

        @OnConnect()
        onConnect(socket: Socket) {
          this.state.connectCount += 1;
          this.state.lastSocketId = socket.id;
          this.rooms.joinRoom(socket.id, 'room:chat');
        }

        @OnMessage('ping')
        onPing(payload: unknown) {
          this.state.messages.push(payload);
          this.rooms.broadcastToRoom('room:chat', 'room:pong', payload);
        }

        @OnDisconnect()
        onDisconnect(_socket: Socket, reason: string) {
          this.state.disconnectCount += 1;
          this.state.disconnectReason = reason;
          disconnectHandled.resolve();
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [SocketIoModule.forRoot({ transports: ['websocket'] })],
        providers: [GatewayState, ChatGateway],
      });

      const { adapter, app } = await createSocketIoAdapterFirstApplication(AppModule, scenario, { port: 0 });
      const state = await app.container.resolve(GatewayState);
      const roomService = await app.container.resolve<SocketIoRoomService>(SOCKETIO_ROOM_SERVICE);

      let socket: ClientSocket | undefined;

      try {
        await app.listen();
        const port = getBoundPortFromAdapter(adapter);

        socket = createClient(`http://127.0.0.1:${String(port)}/chat`, {
          reconnection: false,
          transports: ['websocket'],
        });
        await onceConnected(socket);

        socket.emit('ping', { value: 'hello' });
        const broadcast = await onceEvent<{ value: string }>(socket, 'room:pong');

        expect(broadcast).toEqual({ value: 'hello' });
        expect(state.messages).toEqual([{ value: 'hello' }]);
        expect(state.connectCount).toBe(1);
        const socketId = state.lastSocketId;

        expect(socketId).toBeDefined();
        if (socketId === undefined) {
          throw new Error('Expected Socket.IO gateway to record a connected socket id.');
        }
        expect(roomService.getRooms(socketId)).toEqual(new Set([socketId, 'room:chat']));

        const disconnected = onceDisconnected(socket);
        socket.disconnect();

        expect(await disconnected).toBe('io client disconnect');

        await disconnectHandled.promise;
        expect(state.disconnectCount).toBe(1);
        expect(state.disconnectReason).toBe('client namespace disconnect');
      } finally {
        socket?.close();
        await app.close();
      }
    });
  }

  it('warns and skips non-singleton gateways', async () => {
    const loggerEvents: string[] = [];
    const warnLog = vi.spyOn(console, 'warn').mockImplementation((message: unknown) => {
      loggerEvents.push(String(message));
    });

    @Scope('request')
    @WebSocketGateway({ path: '/request-gateway' })
    class RequestGateway {
      @OnMessage('ping')
      handlePing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot()],
      providers: [RequestGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });

    try {
      expect(
        loggerEvents.some((event) =>
          stripAnsi(event).includes(
            '[SocketIoLifecycleService] RequestGateway in module AppModule declares @WebSocketGateway() but is registered with request scope.',
          ),
        ),
      ).toBe(true);
    } finally {
      warnLog.mockRestore();
      await app.close();
    }
  });

  it('buffers messages and disconnects until async connect handlers complete', async () => {
    const connected = createDeferred<void>();
    const disconnectHandled = createDeferred<void>();

    class GatewayState {
      disconnects = 0;
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/async-connect' })
    class AsyncGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      async onConnect() {
        await connected.promise;
      }

      @OnMessage('ping')
      onPing(payload: unknown) {
        this.state.messages.push(payload);
      }

      @OnDisconnect()
      onDisconnect() {
        this.state.disconnects += 1;
        disconnectHandled.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot({ transports: ['websocket'] })],
      providers: [GatewayState, AsyncGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    const state = await app.container.resolve(GatewayState);

    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);

      socket = createClient(`http://127.0.0.1:${String(port)}/async-connect`, {
        reconnection: false,
        transports: ['websocket'],
      });
      await onceConnected(socket);

      const disconnected = onceDisconnected(socket);
      socket.emit('ping', 'early');
      socket.disconnect();
      await disconnected;

      connected.resolve();
      await disconnectHandled.promise;
      expect(state.messages).toEqual(['early']);
      expect(state.disconnects).toBe(1);
    } finally {
      socket?.close();
      connected.resolve();
      await app.close();
    }
  });

  it('runs message guards for buffered pre-connect events before replaying handlers', async () => {
    const connected = createDeferred<void>();
    const messageHandled = createDeferred<void>();

    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/buffered-message-guard' })
    class BufferedGuardGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      async onConnect() {
        await connected.promise;
      }

      @OnMessage('ping')
      onPing(payload: unknown) {
        this.state.messages.push(payload);
        messageHandled.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        SocketIoModule.forRoot({
          auth: {
            message({ payload }) {
              return payload === 'allowed'
                ? true
                : { data: { code: 'BUFFERED_REJECTED' }, message: 'Buffered event rejected.' };
            },
          },
          transports: ['websocket'],
        }),
      ],
      providers: [GatewayState, BufferedGuardGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    const state = await app.container.resolve(GatewayState);

    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);

      const activeSocket = createClient(`http://127.0.0.1:${String(port)}/buffered-message-guard`, {
        reconnection: false,
        transports: ['websocket'],
      });
      socket = activeSocket;
      await onceConnected(activeSocket);

      const rejectedAck = new Promise<unknown>((resolve) => {
        activeSocket.emit('ping', 'blocked', (response: unknown) => resolve(response));
      });
      activeSocket.emit('ping', 'allowed');

      connected.resolve();
      await messageHandled.promise;
      expect(state.messages).toEqual(['allowed']);

      expect(await rejectedAck).toEqual({ data: { code: 'BUFFERED_REJECTED' }, error: 'Buffered event rejected.' });
    } finally {
      socket?.close();
      connected.resolve();
      await app.close();
    }
  });

  it('drops oldest pre-connect socket.io messages by default once the pending buffer limit is reached', () => {
    const loggerEvents: string[] = [];
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger(loggerEvents),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({});
        },
      } as never,
      {
        buffer: {
          maxPendingMessagesPerSocket: 2,
        },
        transports: ['websocket'],
      },
    );
    const listeners: {
      disconnect?: (reason: string, description: unknown) => void;
      onAny?: (event: string, ...args: unknown[]) => void;
    } = {};
    const socket = {
      id: 'socket-1',
      disconnect: () => undefined,
      on(_event: 'disconnect', listener: (reason: string, description: unknown) => void) {
        listeners.disconnect = listener;
        return this;
      },
      onAny(listener: (event: string, ...args: unknown[]) => void) {
        listeners.onAny = listener;
        return this;
      },
    } as unknown as Socket;
    const state = Reflect.get(service, 'createConnectionHandlerState').call(service) as {
      bufferedMessages: Array<{ event: string; payload: unknown }>;
    };

    Reflect.get(service, 'attachConnectionListeners').call(service, state, [], socket, {} as never);

    listeners.onAny?.('ping', 'one');
    listeners.onAny?.('ping', 'two');
    listeners.onAny?.('ping', 'three');

    expect(state.bufferedMessages.map((message) => message.payload)).toEqual(['two', 'three']);
    expect(loggerEvents.some((event) => event.includes('dropped the oldest pending message'))).toBe(true);
  });

  it('keeps recoverable errored sockets in the registry and logs the error', () => {
    const loggerEvents: string[] = [];
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger(loggerEvents),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({});
        },
      } as never,
      {
        transports: ['websocket'],
      },
    );
    const listeners: {
      disconnect?: (reason: string, description: unknown) => void;
      error?: (error: Error) => void;
      onAny?: (event: string, ...args: unknown[]) => void;
    } = {};
    const socket = {
      id: 'socket-1',
      disconnect: () => undefined,
      on(
        event: 'disconnect' | 'error',
        listener: ((reason: string, description: unknown) => void) | ((error: Error) => void),
      ) {
        if (event === 'disconnect') {
          listeners.disconnect = listener as (reason: string, description: unknown) => void;
        } else {
          listeners.error = listener as (error: Error) => void;
        }
        return this;
      },
      onAny(listener: (event: string, ...args: unknown[]) => void) {
        listeners.onAny = listener;
        return this;
      },
    } as unknown as Socket;
    const state = Reflect.get(service, 'createConnectionHandlerState').call(service);
    const socketRegistry = Reflect.get(service, 'socketRegistry') as Map<string, Socket>;

    socketRegistry.set(socket.id, socket);
    Reflect.get(service, 'attachConnectionListeners').call(service, state, [], socket, {} as never);

    listeners.error?.(new Error('socket exploded'));

    expect(socketRegistry.has(socket.id)).toBe(true);
    expect(loggerEvents).toContain(
      'error:SocketIoLifecycleService:Socket.IO gateway socket emitted an error.:socket exploded',
    );
  });

  it('waits for disconnect handlers to settle before removing the socket from the registry', async () => {
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger([]),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({});
        },
      } as never,
      {
        transports: ['websocket'],
      },
    );
    const entered = createDeferred<void>();
    const release = createDeferred<void>();
    const listeners: {
      disconnect?: (reason: string, description: unknown) => void;
      onAny?: (event: string, ...args: unknown[]) => void;
    } = {};
    const socket = {
      id: 'socket-1',
      disconnect: () => undefined,
      on(_event: 'disconnect', listener: (reason: string, description: unknown) => void) {
        listeners.disconnect = listener;
        return this;
      },
      onAny(listener: (event: string, ...args: unknown[]) => void) {
        listeners.onAny = listener;
        return this;
      },
    } as unknown as Socket;
    const state = Reflect.get(service, 'createConnectionHandlerState').call(service);
    const socketRegistry = Reflect.get(service, 'socketRegistry') as Map<string, Socket>;
    const inFlightGatewayWork = Reflect.get(service, 'inFlightGatewayWork') as Set<Promise<void>>;

    Reflect.set(service, 'handleDisconnect', async () => {
      entered.resolve();
      await release.promise;
    });

    state.handlersReady = true;
    socketRegistry.set(socket.id, socket);
    Reflect.get(service, 'attachConnectionListeners').call(service, state, [], socket, {} as never);

    let timeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Disconnect gateway work did not settle')), 1000);
    });
    let work: Promise<void>[] = [];
    try {
      listeners.disconnect?.('client namespace disconnect', undefined);
      work = [...inFlightGatewayWork];
      expect(work).toHaveLength(1);
      await Promise.race([entered.promise, deadline]);
      expect(socketRegistry.has(socket.id)).toBe(true);

      release.resolve();
      // This is the tracked work, including the registry deletion in finally.
      await Promise.race([Promise.all(work), deadline]);
      expect(socketRegistry.has(socket.id)).toBe(false);
    } finally {
      release.resolve();
      try {
        await Promise.race([Promise.allSettled(work), deadline]);
      } finally {
        clearTimeout(timeout);
        socketRegistry.clear();
      }
    }
  });

  it('honors an explicit namespace path when joining or leaving a registered socket id', () => {
    const service = new SocketIoLifecycleService(
      {} as never,
      [] as never,
      createLogger([]),
      {
        async close() {},
        getRealtimeCapability() {
          return createServerBackedHttpAdapterRealtimeCapability({});
        },
      } as never,
      {
        transports: ['websocket'],
      },
    );
    const chatJoinedRooms: string[] = [];
    const chatLeftRooms: string[] = [];
    const adminJoinedRooms: string[] = [];
    const adminLeftRooms: string[] = [];
    const socket = {
      id: 'socket-1',
      join(room: string) {
        chatJoinedRooms.push(room);
      },
      leave(room: string) {
        chatLeftRooms.push(room);
      },
      nsp: { name: '/chat' },
    } as unknown as Socket;
    const adminNamespace = {
      in(socketId: string) {
        expect(socketId).toBe('socket-1');
        return {
          socketsJoin(room: string) {
            adminJoinedRooms.push(room);
          },
          socketsLeave(room: string) {
            adminLeftRooms.push(room);
          },
        };
      },
      sockets: new Map<string, Socket>(),
    } as unknown as Namespace;
    const chatNamespace = {
      sockets: new Map<string, Socket>([['socket-1', socket]]),
    } as unknown as Namespace;

    Reflect.set(service, 'attachments', [
      { descriptors: [], namespace: chatNamespace, path: '/chat' },
      { descriptors: [], namespace: adminNamespace, path: '/admin' },
    ]);
    (Reflect.get(service, 'socketRegistry') as Map<string, Socket>).set('socket-1', socket);

    service.joinRoom('socket-1', 'shared-room', '/admin');
    service.leaveRoom('socket-1', 'shared-room', '/admin');

    expect(chatJoinedRooms).toEqual([]);
    expect(chatLeftRooms).toEqual([]);
    expect(adminJoinedRooms).toEqual(['shared-room']);
    expect(adminLeftRooms).toEqual(['shared-room']);
  });

  for (const scenario of supportedSocketIoAdapterScenarios) {
    it(`isolates same room names across namespaces on ${scenario.name}`, async () => {
      class GatewayState {
        adminMessages: unknown[] = [];
        chatMessages: unknown[] = [];
      }

      @Inject(GatewayState, SOCKETIO_ROOM_SERVICE)
      @WebSocketGateway({ path: '/chat' })
      class ChatGateway {
        constructor(
          private readonly state: GatewayState,
          private readonly rooms: SocketIoRoomService,
        ) {}

        @OnConnect()
        onConnect(socket: Socket) {
          this.rooms.joinRoom(socket.id, 'shared-room');
        }

        @OnMessage('ping')
        onPing(payload: unknown) {
          this.state.chatMessages.push(payload);
          this.rooms.broadcastToRoom('shared-room', 'chat:broadcast', payload);
        }
      }

      @Inject(GatewayState, SOCKETIO_ROOM_SERVICE)
      @WebSocketGateway({ path: '/admin' })
      class AdminGateway {
        constructor(
          private readonly state: GatewayState,
          private readonly rooms: SocketIoRoomService,
        ) {}

        @OnConnect()
        onConnect(socket: Socket) {
          this.rooms.joinRoom(socket.id, 'shared-room');
        }

        @OnMessage('ping')
        onPing(payload: unknown) {
          this.state.adminMessages.push(payload);
          this.rooms.broadcastToRoom('shared-room', 'admin:broadcast', payload);
        }

        @OnMessage('probe')
        onProbe(
          _payload: unknown,
          _socket: Socket,
          _request: SocketIoHandshakeRequest,
          acknowledgement?: (response: string) => void,
        ) {
          acknowledgement?.('admin-probe-complete');
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [SocketIoModule.forRoot({ transports: ['websocket'] })],
        providers: [GatewayState, ChatGateway, AdminGateway],
      });

      const { adapter, app } = await createSocketIoAdapterFirstApplication(AppModule, scenario, { port: 0 });
      const state = await app.container.resolve(GatewayState);

      let chatSocket: ClientSocket | undefined;
      let adminSocket: ClientSocket | undefined;

      try {
        await app.listen();
        const port = getBoundPortFromAdapter(adapter);

        const activeChatSocket = createClient(`http://127.0.0.1:${String(port)}/chat`, {
          reconnection: false,
          transports: ['websocket'],
        });
        const activeAdminSocket = createClient(`http://127.0.0.1:${String(port)}/admin`, {
          reconnection: false,
          transports: ['websocket'],
        });
        chatSocket = activeChatSocket;
        adminSocket = activeAdminSocket;

        await Promise.all([onceConnected(activeChatSocket), onceConnected(activeAdminSocket)]);

        const chatBroadcast = onceEvent<string>(activeChatSocket, 'chat:broadcast');
        const unexpectedAdminChatBroadcasts: unknown[] = [];
        activeAdminSocket.on('chat:broadcast', (payload: unknown) => {
          unexpectedAdminChatBroadcasts.push(payload);
        });

        activeChatSocket.emit('ping', 'chat-message');

        expect(await chatBroadcast).toBe('chat-message');
        const adminProbe = await new Promise<unknown>((resolve) => {
          activeAdminSocket.emit('probe', 'after-chat-broadcast', (response: unknown) => resolve(response));
        });

        expect(adminProbe).toBe('admin-probe-complete');
        expect(unexpectedAdminChatBroadcasts).toEqual([]);
        expect(state.chatMessages).toEqual(['chat-message']);
        expect(state.adminMessages).toEqual([]);

        const chatDisconnected = onceDisconnected(activeChatSocket);
        const adminDisconnected = onceDisconnected(activeAdminSocket);
        activeChatSocket.disconnect();
        activeAdminSocket.disconnect();
        await Promise.all([chatDisconnected, adminDisconnected]);
      } finally {
        chatSocket?.close();
        adminSocket?.close();
        await app.close();
      }
    });
  }

  it('requires an explicit namespace when room helpers are used outside gateway handler context', async () => {
    @WebSocketGateway({ path: '/' })
    class DefaultGateway {
      @OnConnect()
      onConnect() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot({ transports: ['websocket'] })],
      providers: [DefaultGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    const rooms = await app.container.resolve<SocketIoRoomService>(SOCKETIO_ROOM_SERVICE);

    try {
      await app.listen();

      expect(() => rooms.broadcastToRoom('shared-room', 'chat:broadcast', 'payload')).toThrow(/namespace/i);
      expect(() => rooms.joinRoom('missing-socket', 'shared-room')).toThrow(/namespace/i);
      expect(() => rooms.leaveRoom('missing-socket', 'shared-room')).toThrow(/namespace/i);
      expect(() => rooms.broadcastToRoom('shared-room', 'chat:broadcast', 'payload', '/')).not.toThrow();
    } finally {
      await app.close();
    }
  });

  it('keeps lazy namespace context stable across concurrent first handler invocations', async () => {
    const events: string[] = [];
    const joinedRooms: string[] = [];
    const bothHandlersEntered = createDeferred();
    const releaseHandlers = createDeferred();
    const enteredSocketIds: string[] = [];
    const service = new SocketIoLifecycleService(
      {} as Container,
      [],
      createLogger(events),
      createNoopHttpApplicationAdapter(),
      {},
    );
    const namespace = {
      in(socketId: string) {
        return {
          socketsJoin(room: string) {
            joinedRooms.push(`${socketId}:${room}`);
          },
        };
      },
      sockets: new Map<string, Socket>(),
      to(room: string) {
        return {
          emit(event: string, data: unknown) {
            joinedRooms.push(`${room}:${event}:${String(data)}`);
          },
        };
      },
    } as unknown as Namespace;

    Reflect.set(service, 'attachments', [{ descriptors: [], namespace, path: '/chat' }]);

    class ConcurrentGateway {
      async handle(socketId: string) {
        enteredSocketIds.push(socketId);

        if (enteredSocketIds.length === 2) {
          bothHandlersEntered.resolve();
        }

        await releaseHandlers.promise;
        service.joinRoom(socketId, 'race-room');
      }
    }

    const handler: WebSocketGatewayHandlerDescriptor = {
      methodKey: 'handle',
      methodName: 'handle',
      type: 'message',
    };
    const descriptor: WebSocketGatewayDescriptor = {
      connectHandlers: [],
      disconnectHandlers: [],
      handlers: [handler],
      messageHandlersByEvent: new Map<string, readonly WebSocketGatewayHandlerDescriptor[]>(),
      moduleName: 'TestModule',
      path: '/chat',
      targetName: 'ConcurrentGateway',
      token: ConcurrentGateway,
      wildcardMessageHandlers: [],
    };
    const invokeGatewayMethod = Reflect.get(service, 'invokeGatewayMethod') as (
      instance: unknown,
      descriptor: WebSocketGatewayDescriptor,
      handler: WebSocketGatewayHandlerDescriptor,
      args: unknown[],
    ) => Promise<void>;
    const gateway = new ConcurrentGateway();
    const firstInvocation = invokeGatewayMethod.call(service, gateway, descriptor, handler, ['socket-1']);
    const secondInvocation = invokeGatewayMethod.call(service, gateway, descriptor, handler, ['socket-2']);

    await bothHandlersEntered.promise;

    const namespaceContext = Reflect.get(service, 'namespaceContext');
    expect(namespaceContext).toBeInstanceOf(AsyncLocalStorage);
    await expect(Reflect.get(service, 'namespaceContextPromise')).resolves.toBe(namespaceContext);

    releaseHandlers.resolve();
    await Promise.all([firstInvocation, secondInvocation]);

    expect(joinedRooms).toEqual(['socket-1:race-room', 'socket-2:race-room']);
    expect(events.filter((event) => event.startsWith('error:SocketIoLifecycleService'))).toEqual([]);
  });

  it('waits for a pending connection guard and rejects admission after shutdown starts', async () => {
    const guardStarted = createDeferred<void>();
    const guardRelease = createDeferred<void>();

    class GatewayState {
      connects = 0;
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/guard-shutdown' })
    class GuardShutdownGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      onConnect() {
        this.state.connects += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        SocketIoModule.forRoot({
          auth: {
            async connection() {
              guardStarted.resolve();
              await guardRelease.promise;
              return true;
            },
          },
          transports: ['websocket'],
        }),
      ],
      providers: [GatewayState, GuardShutdownGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    const state = await app.container.resolve(GatewayState);
    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);
      socket = createClient(`http://127.0.0.1:${String(port)}/guard-shutdown`, {
        reconnection: false,
        transports: ['websocket'],
      });
      await guardStarted.promise;

      const close = app.close();

      guardRelease.resolve();
      await close;

      expect(state.connects).toBe(0);
      expect(socket.connected).toBe(false);
    } finally {
      guardRelease.resolve();
      socket?.close();
      await app.close();
    }
  });

  it('preserves one disconnect during shutdown while gateway singleton resolution is pending', async () => {
    const resolutionStarted = createDeferred<void>();
    const resolutionRelease = createDeferred<void>();

    class GatewayState {
      disconnects = 0;
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/resolving-shutdown-disconnect' })
    class ResolvingShutdownGateway {
      constructor(private readonly state: GatewayState) {}

      @OnDisconnect()
      onDisconnect() {
        this.state.disconnects += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot({ transports: ['websocket'] })],
      providers: [GatewayState, ResolvingShutdownGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    const state = await app.container.resolve(GatewayState);
    app.container.override({
      inject: [GatewayState],
      provide: ResolvingShutdownGateway,
      scope: 'singleton',
      useFactory: async (...dependencies: unknown[]) => {
        resolutionStarted.resolve();
        await resolutionRelease.promise;
        return new ResolvingShutdownGateway(dependencies[0] as GatewayState);
      },
    });
    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);
      socket = createClient(`http://127.0.0.1:${String(port)}/resolving-shutdown-disconnect`, {
        reconnection: false,
        transports: ['websocket'],
      });
      await Promise.all([onceConnected(socket), resolutionStarted.promise]);

      const disconnected = onceDisconnected(socket);
      const close = app.close();
      await disconnected;

      expect(state.disconnects).toBe(0);

      resolutionRelease.resolve();
      await close;

      expect(state.disconnects).toBe(1);
    } finally {
      resolutionRelease.resolve();
      socket?.close();
      await app.close();
    }
  });

  it('waits for an asynchronous disconnect handler triggered by application shutdown', async () => {
    const disconnectStarted = createDeferred<void>();
    const disconnectRelease = createDeferred<void>();

    class GatewayState {
      disconnects = 0;
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/async-shutdown-disconnect' })
    class AsyncShutdownGateway {
      constructor(private readonly state: GatewayState) {}

      @OnDisconnect()
      async onDisconnect() {
        disconnectStarted.resolve();
        await disconnectRelease.promise;
        this.state.disconnects += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot({ transports: ['websocket'] })],
      providers: [GatewayState, AsyncShutdownGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    const state = await app.container.resolve(GatewayState);
    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);
      socket = createClient(`http://127.0.0.1:${String(port)}/async-shutdown-disconnect`, {
        reconnection: false,
        transports: ['websocket'],
      });
      await onceConnected(socket);

      let closeSettled = false;
      const close = app.close().then(() => {
        closeSettled = true;
      });
      await disconnectStarted.promise;

      expect(closeSettled).toBe(false);
      expect(state.disconnects).toBe(0);

      disconnectRelease.resolve();
      await close;

      expect(state.disconnects).toBe(1);
    } finally {
      disconnectRelease.resolve();
      socket?.close();
      await app.close();
    }
  });

  for (const scenario of supportedSocketIoAdapterScenarios) {
    it(`closes active socket.io clients during ${scenario.name} application shutdown`, async () => {
      @WebSocketGateway({ path: '/shutdown' })
      class ShutdownGateway {
        @OnConnect()
        onConnect() {}
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [SocketIoModule.forRoot()],
        providers: [ShutdownGateway],
      });

      const { adapter, app } = await createSocketIoAdapterFirstApplication(AppModule, scenario, {
        port: 0,
        shutdownTimeoutMs: 200,
      });

      let socket: ClientSocket | undefined;

      try {
        await app.listen();
        const port = getBoundPortFromAdapter(adapter);

        socket = createClient(`http://127.0.0.1:${String(port)}/shutdown`, {
          reconnection: false,
          transports: ['websocket'],
        });
        await onceConnected(socket);

        const disconnected = onceDisconnected(socket);
        await app.close();

        expect(['server shutting down', 'transport close']).toContain(await disconnected);
      } finally {
        socket?.close();
        await app.close();
      }
    });
  }

  it('keeps namespace room helpers available while shutdown disconnect handlers run', async () => {
    class GatewayState {
      disconnectRooms: Array<ReadonlySet<string>> = [];
      disconnects = 0;
    }

    @Inject(GatewayState, SOCKETIO_ROOM_SERVICE)
    @WebSocketGateway({ path: '/shutdown-room-cleanup' })
    class ShutdownRoomGateway {
      constructor(
        private readonly state: GatewayState,
        private readonly rooms: SocketIoRoomService,
      ) {}

      @OnConnect()
      onConnect(socket: Socket) {
        this.rooms.joinRoom(socket.id, 'room:shutdown');
      }

      @OnDisconnect()
      onDisconnect(socket: Socket) {
        this.state.disconnectRooms.push(this.rooms.getRooms(socket.id));
        this.rooms.leaveRoom(socket.id, 'room:shutdown');
        this.rooms.broadcastToRoom('room:shutdown', 'shutdown:cleanup', 'done');
        this.state.disconnects += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [SocketIoModule.forRoot({ transports: ['websocket'] })],
      providers: [GatewayState, ShutdownRoomGateway],
    });

    const { adapter, app } = await createNodejsSocketIoApplication(AppModule);
    const state = await app.container.resolve(GatewayState);

    let socket: ClientSocket | undefined;

    try {
      await app.listen();
      const port = getBoundPortFromAdapter(adapter);

      socket = createClient(`http://127.0.0.1:${String(port)}/shutdown-room-cleanup`, {
        reconnection: false,
        transports: ['websocket'],
      });
      await onceConnected(socket);

      const disconnected = onceDisconnected(socket);
      await app.close();

      expect(['server shutting down', 'transport close']).toContain(await disconnected);
      expect(state.disconnects).toBe(1);
      expect(state.disconnectRooms).toEqual([expect.any(Set)]);
    } finally {
      socket?.close();
      await app.close();
    }
  });
});

// Test-local setup uses only public APIs and remains outside shipped artifacts.
type NodeTestApplicationOptions = Omit<FixtureRuntime.CreateApplicationOptions, 'adapter'> &
  FixtureNodePlatform.NodeHttpAdapterOptions & {
    shutdownSignals?: false | readonly FixtureNodePlatform.NodeShutdownSignal[];
  };

function createNodeTestApplication(rootModule: FixtureRuntime.ModuleType, options: NodeTestApplicationOptions = {}) {
  return FixtureRuntime.FluoFactory.create(rootModule, {
    ...options,
    adapter: FixtureNodePlatform.NodeHttpApplicationAdapter.create(options),
    logger: options.logger ?? FixtureNodePlatform.createConsoleApplicationLogger(),
  });
}
