import * as FixtureRuntime from '@fluojs/runtime';
import * as FixtureExpressPlatform from '@fluojs/platform-express';
import * as FixtureNodePlatform from '@fluojs/platform-nodejs';
import * as FixtureFastifyPlatform from '@fluojs/platform-fastify';
import type { IncomingMessage } from 'node:http';
import { type AddressInfo, createConnection } from 'node:net';
import type { Duplex } from 'node:stream';
import { Inject, Scope } from '@fluojs/core';
import { getModuleMetadata } from '@fluojs/core/internal';
import { Container } from '@fluojs/di';
import {
  Controller,
  createNoopHttpApplicationAdapter,
  createServerBackedHttpAdapterRealtimeCapability,
  Get,
  type HttpApplicationAdapter,
  UnauthorizedException,
} from '@fluojs/http';

import { type ApplicationLogger, FluoFactory, defineModule } from '@fluojs/runtime';
import { HTTP_APPLICATION_ADAPTER } from '@fluojs/runtime/internal';
import { NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';
import { describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';

import { OnConnect, OnDisconnect, OnMessage, WebSocketGateway } from './decorators.js';
import * as publicApi from './index.js';
import {
  defineWebSocketGatewayMetadata,
  getWebSocketGatewayMetadata,
  getWebSocketHandlerMetadataEntries,
} from './metadata.js';
import { NodeWebSocketModule as WebSocketModule } from './node/node-module.js';
import { NodeWebSocketGatewayLifecycleServiceImplementation } from './node/node-service.js';
import { NodeWebSocketGatewayLifecycleService } from './node/node-service-token.js';
import type { WebSocketModuleOptions } from './node/node-types.js';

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

function getBoundPort(server: unknown): number {
  if (!server || typeof (server as { address?: unknown }).address !== 'function') {
    throw new Error('Failed to resolve a bound test server.');
  }

  const address = (server as { address(): AddressInfo | string | null }).address();

  if (!address || typeof address === 'string') {
    throw new Error('Failed to resolve a bound test port.');
  }

  // The clients below connect to the IPv4 loopback, not an IPv6 wildcard.
  expect(address.family).toBe('IPv4');
  return address.port;
}

function onceOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
}

async function getApplicationPort(app: { container: { resolve<T>(token: unknown): Promise<T> } }): Promise<number> {
  const adapter = await app.container.resolve<HttpApplicationAdapter>(HTTP_APPLICATION_ADAPTER);

  return getBoundPort(adapter.getServer?.());
}

function getOwnedGatewayPort(service: NodeWebSocketGatewayLifecycleServiceImplementation): number {
  const registrations = Reflect.get(service, 'ownedUpgradeServers') as Array<{ port: number }>;
  const port = registrations[0]?.port;

  if (typeof port !== 'number') {
    throw new Error('Failed to resolve an owned websocket listener port.');
  }

  return port;
}

function onceMessage(socket: WebSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    socket.once('message', (data: unknown) => {
      if (typeof data === 'string') {
        resolve(data);
        return;
      }

      if (data instanceof ArrayBuffer) {
        resolve(Buffer.from(data).toString('utf8'));
        return;
      }

      if (ArrayBuffer.isView(data)) {
        resolve(Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8'));
        return;
      }

      resolve(String(data));
    });
    socket.once('error', reject);
  });
}

function onceClosed(socket: WebSocket): Promise<void> {
  return new Promise((resolve) => {
    socket.once('close', () => resolve());
  });
}

async function closeWebSocket(socket: WebSocket): Promise<void> {
  if (socket.readyState === WebSocket.CLOSED) {
    return;
  }

  const closed = onceClosed(socket);

  if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
    socket.close();
  }

  await closed;
}

async function closeWebSocketFixture(app: { close(): Promise<void> }, socket: WebSocket | undefined): Promise<void> {
  try {
    if (socket) await closeWebSocket(socket);
  } finally {
    await app.close();
  }
}

function createUpgradeRequest(path: string): string {
  return (
    'GET ' +
    path +
    ' HTTP/1.1\r\n' +
    'Host: 127.0.0.1\r\n' +
    'Connection: Upgrade\r\n' +
    'Upgrade: websocket\r\n' +
    'Sec-WebSocket-Version: 13\r\n' +
    'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
    '\r\n'
  );
}

async function readUpgradeResponse(port: number, request: string): Promise<string> {
  const socket = createConnection({ host: '127.0.0.1', port });

  try {
    return await new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let settled = false;

      const settle = (callback: () => void) => {
        if (settled) {
          return;
        }

        settled = true;
        callback();
      };

      socket.once('connect', () => {
        socket.write(request);
      });
      socket.on('data', (chunk) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      socket.once('close', (hadError) => {
        if (hadError) {
          return;
        }

        settle(() => resolve(Buffer.concat(chunks).toString('utf8')));
      });
      socket.once('error', (error) => {
        settle(() => reject(error));
      });
    });
  } finally {
    socket.destroy();
  }
}

function onceCloseDetails(socket: WebSocket): Promise<{ code: number; reason: Buffer }> {
  return new Promise((resolve) => {
    socket.once('close', (code: number, reason: Buffer) => resolve({ code, reason }));
  });
}

type ServerBackedGatewayScenario = {
  bootstrap:
    | typeof createNodeTestApplication
    | typeof createFastifyTestApplication
    | typeof createExpressTestApplication;
  name: string;
};

const serverBackedGatewayScenarios: readonly ServerBackedGatewayScenario[] = [
  {
    bootstrap: createNodeTestApplication,
    name: 'platform-nodejs',
  },
  {
    bootstrap: createFastifyTestApplication,
    name: 'platform-fastify',
  },
  {
    bootstrap: createExpressTestApplication,
    name: 'platform-express',
  },
];

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

function observeShutdownEntry(service: object): Promise<void> {
  if (!('onModuleDestroy' in service) || typeof service.onModuleDestroy !== 'function') {
    throw new Error('Expected websocket lifecycle service to expose onModuleDestroy().');
  }
  const lifecycleService = service as { onModuleDestroy(): Promise<void> };
  const entered = createDeferred<void>();
  const shutdown = lifecycleService.onModuleDestroy.bind(lifecycleService);
  vi.spyOn(lifecycleService, 'onModuleDestroy').mockImplementation(async () => {
    const shutdownPromise = shutdown();
    entered.resolve();
    await shutdownPromise;
  });
  return entered.promise;
}

function createTestLifecycleService(
  options: WebSocketModuleOptions = {},
  loggerEvents: string[] = [],
): NodeWebSocketGatewayLifecycleServiceImplementation {
  const adapter: HttpApplicationAdapter = {
    async close() {},
    getRealtimeCapability() {
      return createServerBackedHttpAdapterRealtimeCapability({
        off() {
          return this;
        },
        on() {
          return this;
        },
      });
    },
    async listen() {},
  };

  return new NodeWebSocketGatewayLifecycleServiceImplementation(
    new Container(),
    [],
    createLogger(loggerEvents),
    adapter,
    options,
  );
}

type MockSocketListeners = {
  close?: (code: number, reason: Buffer) => void;
  error?: (error: Error) => void;
  message?: (data: unknown) => void;
  pong?: () => void;
};

function createMockSocket(): {
  emitClose: (code?: number, reason?: Buffer) => void;
  emitError: (error: Error) => void;
  emitPong: () => void;
  ping: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  socket: WebSocket;
  terminate: ReturnType<typeof vi.fn>;
} {
  const listeners: MockSocketListeners = {};
  const ping = vi.fn();
  const send = vi.fn();
  const close = vi.fn();
  const terminate = vi.fn();

  const socketObject = {
    on(event: 'close' | 'error' | 'message' | 'pong', listener: (...args: unknown[]) => void) {
      if (event === 'close') {
        listeners.close = listener as (code: number, reason: Buffer) => void;
      } else if (event === 'error') {
        listeners.error = listener as (error: Error) => void;
      } else if (event === 'message') {
        listeners.message = listener as (data: unknown) => void;
      } else {
        listeners.pong = listener as () => void;
      }

      return this;
    },
    close,
    ping,
    readyState: WebSocket.OPEN,
    send,
    bufferedAmount: 0,
    terminate,
  } as unknown as WebSocket;

  return {
    emitClose(code = 1000, reason = Buffer.alloc(0)) {
      listeners.close?.(code, reason);
    },
    emitError(error: Error) {
      listeners.error?.(error);
    },
    emitPong() {
      listeners.pong?.();
    },
    ping,
    send,
    socket: socketObject,
    terminate,
  };
}

function createTrackedSocketState(
  socketId: string,
  lifecycle: { connect?: Promise<void>; disconnect?: Promise<void> } = {},
) {
  return {
    bufferedDisconnect: undefined,
    bufferedMessages: [],
    bufferedMessagesStartIndex: 0,
    cleanupScheduled: false,
    connectLifecyclePromise: lifecycle.connect ?? Promise.resolve(),
    connectLifecycleSettled: false,
    disconnectLifecyclePromise: lifecycle.disconnect ?? Promise.resolve(),
    disconnectLifecycleSettled: false,
    enqueuedMessageCount: 0,
    handlerQueue: Promise.resolve(),
    handlersReady: true,
    processingMessageQueue: false,
    queuedMessages: [],
    queuedMessagesStartIndex: 0,
    resolveConnectLifecycle() {},
    resolveDisconnectLifecycle() {},
    resolved: [],
    socketId,
  };
}

describe('@fluojs/websockets', () => {
  it('keeps lifecycle DI tokens internal to module wiring', () => {
    expect(publicApi).not.toHaveProperty('WEBSOCKET_GATEWAY_SERVICE');
    expect(publicApi).not.toHaveProperty('WEBSOCKET_SERVICE');
    expect(publicApi).not.toHaveProperty('WEBSOCKET_OPTIONS');
  });

  it('wires the existing Node lifecycle token through the Node module', () => {
    const options: WebSocketModuleOptions = {
      shutdown: { timeoutMs: 1234 },
    };
    const providers = getModuleMetadata(WebSocketModule.forRoot(options))?.providers ?? [];
    const optionsProvider = providers.find(
      (provider: unknown) => typeof provider === 'object' && provider !== null && 'useValue' in provider,
    );
    const lifecycleProvider = providers.find(
      (provider: unknown) =>
        typeof provider === 'object' &&
        provider !== null &&
        'provide' in provider &&
        provider.provide === NodeWebSocketGatewayLifecycleService,
    );

    expect(lifecycleProvider).toBeDefined();
    expect(lifecycleProvider).toHaveProperty('useClass', NodeWebSocketGatewayLifecycleServiceImplementation);
    expect(optionsProvider).toBeDefined();
    expect(optionsProvider).toHaveProperty('useValue', options);
  });

  it('creates isolated module metadata for separate forRoot invocations', () => {
    const firstModule = WebSocketModule.forRoot({ shutdown: { timeoutMs: 1111 } });
    const secondModule = WebSocketModule.forRoot({ shutdown: { timeoutMs: 2222 } });
    const firstProviders = getModuleMetadata(firstModule)?.providers;
    const secondProviders = getModuleMetadata(secondModule)?.providers;
    const firstOptionsProvider = firstProviders?.find(
      (provider: unknown) => typeof provider === 'object' && provider !== null && 'useValue' in provider,
    ) as { useValue?: WebSocketModuleOptions } | undefined;
    const secondOptionsProvider = secondProviders?.find(
      (provider: unknown) => typeof provider === 'object' && provider !== null && 'useValue' in provider,
    ) as { useValue?: WebSocketModuleOptions } | undefined;

    expect(firstModule).not.toBe(secondModule);
    expect(firstOptionsProvider?.useValue).toEqual({ shutdown: { timeoutMs: 1111 } });
    expect(secondOptionsProvider?.useValue).toEqual({ shutdown: { timeoutMs: 2222 } });
  });

  it('writes gateway and handler metadata with standard decorators', () => {
    @WebSocketGateway({ path: '/chat', serverBacked: { port: 4100 } })
    class ChatGateway {
      @OnConnect()
      onConnect() {}

      @OnMessage('ping')
      onPing() {}

      @OnDisconnect()
      onDisconnect() {}
    }

    expect(getWebSocketGatewayMetadata(ChatGateway)).toEqual({
      path: '/chat',
      serverBacked: { port: 4100 },
    });
    expect(getWebSocketHandlerMetadataEntries(ChatGateway.prototype)).toEqual([
      { metadata: { event: undefined, type: 'connect' }, propertyKey: 'onConnect' },
      { metadata: { event: 'ping', type: 'message' }, propertyKey: 'onPing' },
      { metadata: { event: undefined, type: 'disconnect' }, propertyKey: 'onDisconnect' },
    ]);
  });

  it('shares explicit gateway and handler metadata across compatible module copies', async () => {
    // Given: a gateway and handler explicitly marked by one evaluated package copy.
    const metadataA = await import('./metadata.js');
    class CompatibleGateway {
      onMessage(): void {}
    }
    metadataA.defineWebSocketGatewayMetadata(CompatibleGateway, {
      path: '/compatible',
      serverBacked: { port: 4200 },
    });
    metadataA.defineWebSocketHandlerMetadata(CompatibleGateway.prototype, 'onMessage', {
      event: 'ping',
      type: 'message',
    });

    // When: a separately evaluated compatible package copy discovers the gateway.
    vi.resetModules();
    const metadataB = await import('./metadata.js');

    // Then: explicit metadata remains discoverable as defensive snapshots, including enumeration.
    expect(metadataB.getWebSocketGatewayMetadata(CompatibleGateway)).toEqual({
      path: '/compatible',
      serverBacked: { port: 4200 },
    });
    expect(metadataB.getWebSocketHandlerMetadataEntries(CompatibleGateway.prototype)).toEqual([
      {
        metadata: { event: 'ping', type: 'message' },
        propertyKey: 'onMessage',
      },
    ]);
  });

  it('rejects private and static methods for message handlers', () => {
    const decorator = OnMessage('ping');

    expect(() => {
      decorator(() => undefined, {
        metadata: {},
        name: 'secret',
        private: true,
      } as ClassMethodDecoratorContext);
    }).toThrow('@OnMessage() cannot be used on private methods.');

    expect(() => {
      decorator(() => undefined, {
        metadata: {},
        name: 'staticMessage',
        private: false,
        static: true,
      } as ClassMethodDecoratorContext);
    }).toThrow('@OnMessage() cannot be used on static methods.');
  });

  it('warns and skips non-singleton gateways', async () => {
    const loggerEvents: string[] = [];

    @Scope('request')
    @WebSocketGateway({ path: '/request-gateway' })
    class RequestGateway {
      @OnMessage('ping')
      handlePing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [RequestGateway],
    });

    const app = await FluoFactory.create(AppModule, {
      logger: createLogger(loggerEvents),
    });

    expect(
      loggerEvents.some((event) =>
        event.includes(
          'warn:WebSocketGatewayLifecycleService:RequestGateway in module AppModule declares @WebSocketGateway() but is registered with request scope.',
        ),
      ),
    ).toBe(true);

    await app.close();
  });

  it('deduplicates duplicate gateway class registration across tokens', async () => {
    const ALIAS_TOKEN = Symbol('alias-token');

    class GatewayState {
      connects = 0;
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/dedupe' })
    class DedupeGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      handleConnect() {
        this.state.connects += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [GatewayState, DedupeGateway, { provide: ALIAS_TOKEN, useClass: DedupeGateway }],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    const state = await app.container.resolve(GatewayState);

    await app.listen();
    const port = await getApplicationPort(app);

    const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/dedupe`);
    await onceOpen(socket);
    socket.close();
    await onceClosed(socket);

    expect(state.connects).toBe(1);

    await app.close();
  });

  it('fails fast when the HTTP adapter does not expose a realtime capability seam', async () => {
    @WebSocketGateway({ path: '/chat' })
    class ChatGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [ChatGateway],
    });

    await expect(
      FluoFactory.create(AppModule, {
        adapter: {
          async close() {},
          async listen() {},
        },
      }),
    ).rejects.toThrow('WebSocket gateway bootstrap requires an HTTP adapter with getRealtimeCapability()');
  });

  it('fails fast when the selected adapter reports unsupported realtime behavior', async () => {
    @WebSocketGateway({ path: '/chat' })
    class ChatGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [ChatGateway],
    });

    await expect(
      FluoFactory.create(AppModule, {
        adapter: createNoopHttpApplicationAdapter(),
      }),
    ).rejects.toThrow('WebSocket gateway bootstrap requires a server-backed realtime capability');
  });

  it('exposes a server-backed realtime capability through the runtime adapter token', async () => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    const adapter = await app.container.resolve<HttpApplicationAdapter>(HTTP_APPLICATION_ADAPTER);

    expect(typeof adapter.getRealtimeCapability).toBe('function');
    expect(adapter.getRealtimeCapability?.()).toEqual({
      kind: 'server-backed',
      server: expect.anything(),
    });

    await app.close();
  });

  it('boots a real Node app, connects websocket client, handles message, and disconnects', async () => {
    const disconnected = createDeferred<void>();
    class GatewayState {
      connectCount = 0;
      disconnectCount = 0;
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/chat' })
    class ChatGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      onConnect() {
        this.state.connectCount += 1;
      }

      @OnMessage('ping')
      onPing(payload: unknown, socket: WebSocket) {
        this.state.messages.push(payload);
        socket.send(JSON.stringify({ event: 'pong', data: payload }));
      }

      @OnDisconnect()
      onDisconnect() {
        this.state.disconnectCount += 1;
        disconnected.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [GatewayState, ChatGateway],
    });

    const adapter = NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });
    const state = await app.container.resolve(GatewayState);

    try {
      await app.listen();
      const port = getBoundPort((adapter as { getServer(): unknown }).getServer());

      const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/chat`);
      try {
        await onceOpen(socket);
        socket.send(JSON.stringify({ event: 'ping', data: { value: 'hello' } }));

        const incoming = await onceMessage(socket);
        expect(JSON.parse(incoming)).toEqual({ event: 'pong', data: { value: 'hello' } });

        await closeWebSocket(socket);

        await disconnected.promise;
        expect(state.disconnectCount).toBe(1);

        expect(state.connectCount).toBe(1);
        expect(state.messages).toEqual([{ value: 'hello' }]);
      } finally {
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close();
        }
      }
    } finally {
      await app.close();
    }
  });

  it('awaits raw Node handler return promises before ignoring returned values', async () => {
    const firstStarted = createDeferred<void>();
    const handlerGate = createDeferred<void>();
    const secondHandled = createDeferred<void>();

    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/ignored-return' })
    class ReturnOnlyGateway {
      constructor(private readonly state: GatewayState) {}

      @OnMessage('first')
      async onFirst(payload: unknown) {
        firstStarted.resolve();
        await handlerGate.promise;
        this.state.messages.push(payload);
        return { event: 'pong', data: payload };
      }

      @OnMessage('second')
      onSecond(payload: unknown) {
        this.state.messages.push(payload);
        secondHandled.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [GatewayState, ReturnOnlyGateway],
    });

    const adapter = NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });
    const state = await app.container.resolve(GatewayState);

    try {
      await app.listen();
      const port = getBoundPort((adapter as { getServer(): unknown }).getServer());

      const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/ignored-return`);
      const receivedMessages: unknown[] = [];
      const recordMessage = (message: unknown) => receivedMessages.push(message);
      socket.on('message', recordMessage);
      try {
        await onceOpen(socket);
        socket.send(JSON.stringify({ event: 'first', data: { value: 'ignored' } }));
        socket.send(JSON.stringify({ event: 'second', data: { value: 'after' } }));

        await firstStarted.promise;
        expect(state.messages).toEqual([]);

        handlerGate.resolve();
        await secondHandled.promise;
        const closed = onceClosed(socket);
        socket.close();
        await closed;

        expect(state.messages).toEqual([{ value: 'ignored' }, { value: 'after' }]);
        expect(receivedMessages).toEqual([]);
      } finally {
        socket.off('message', recordMessage);
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close();
        }
      }
    } finally {
      await app.close();
    }
  });

  it('boots a Fastify app, connects websocket client, handles message, and disconnects', async () => {
    const disconnected = createDeferred<void>();
    class GatewayState {
      connectCount = 0;
      disconnectCount = 0;
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/chat' })
    class ChatGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      onConnect() {
        this.state.connectCount += 1;
      }

      @OnMessage('ping')
      onPing(payload: unknown, socket: WebSocket) {
        this.state.messages.push(payload);
        socket.send(JSON.stringify({ event: 'pong', data: payload }));
      }

      @OnDisconnect()
      onDisconnect() {
        this.state.disconnectCount += 1;
        disconnected.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [GatewayState, ChatGateway],
    });

    const app = await createFastifyTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    const state = await app.container.resolve(GatewayState);

    try {
      await app.listen();
      const port = await getApplicationPort(app);

      const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/chat`);
      try {
        await onceOpen(socket);
        socket.send(JSON.stringify({ event: 'ping', data: { value: 'hello' } }));

        const incoming = await onceMessage(socket);
        expect(JSON.parse(incoming)).toEqual({ event: 'pong', data: { value: 'hello' } });

        await closeWebSocket(socket);

        await disconnected.promise;
        expect(state.disconnectCount).toBe(1);

        expect(state.connectCount).toBe(1);
        expect(state.messages).toEqual([{ value: 'hello' }]);
      } finally {
        await closeWebSocket(socket);
      }
    } finally {
      await app.close();
    }
  });

  it('boots an Express app, connects websocket client, handles message, and disconnects', async () => {
    const disconnected = createDeferred<void>();
    class GatewayState {
      connectCount = 0;
      disconnectCount = 0;
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/chat' })
    class ChatGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      onConnect() {
        this.state.connectCount += 1;
      }

      @OnMessage('ping')
      onPing(payload: unknown, socket: WebSocket) {
        this.state.messages.push(payload);
        socket.send(JSON.stringify({ event: 'pong', data: payload }));
      }

      @OnDisconnect()
      onDisconnect() {
        this.state.disconnectCount += 1;
        disconnected.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [GatewayState, ChatGateway],
    });

    const app = await createExpressTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    const state = await app.container.resolve(GatewayState);

    try {
      await app.listen();
      const port = await getApplicationPort(app);

      const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/chat`);
      try {
        await onceOpen(socket);
        socket.send(JSON.stringify({ event: 'ping', data: { value: 'hello' } }));

        const incoming = await onceMessage(socket);
        expect(JSON.parse(incoming)).toEqual({ event: 'pong', data: { value: 'hello' } });

        await closeWebSocket(socket);

        await disconnected.promise;
        expect(state.disconnectCount).toBe(1);

        expect(state.connectCount).toBe(1);
        expect(state.messages).toEqual([{ value: 'hello' }]);
      } finally {
        await closeWebSocket(socket);
      }
    } finally {
      await app.close();
    }
  });

  for (const scenario of serverBackedGatewayScenarios) {
    it(`boots ${scenario.name} with a dedicated serverBacked websocket listener`, async () => {
      const disconnected = createDeferred<void>();
      class GatewayState {
        connectCount = 0;
        disconnectCount = 0;
        messages: unknown[] = [];
      }

      @Controller('/health')
      class HealthController {
        @Get('/')
        health() {
          return { ok: true };
        }
      }

      @Inject(GatewayState)
      class ChatGateway {
        constructor(private readonly state: GatewayState) {}

        @OnConnect()
        onConnect() {
          this.state.connectCount += 1;
        }

        @OnMessage('ping')
        onPing(payload: unknown, socket: WebSocket) {
          this.state.messages.push(payload);
          socket.send(JSON.stringify({ event: 'pong', data: payload }));
        }

        @OnDisconnect()
        onDisconnect() {
          this.state.disconnectCount += 1;
          disconnected.resolve();
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        controllers: [HealthController],
        imports: [WebSocketModule.forRoot()],
        providers: [GatewayState, ChatGateway],
      });

      defineWebSocketGatewayMetadata(ChatGateway, {
        path: '/chat',
        serverBacked: { port: 0 },
      });

      const app = await scenario.bootstrap(AppModule, {
        cors: false,
        port: 0,
      });
      const state = await app.container.resolve(GatewayState);
      const service = (await app.container.resolve(
        NodeWebSocketGatewayLifecycleService,
      )) as unknown as NodeWebSocketGatewayLifecycleServiceImplementation;

      try {
        await app.listen();
        const appPort = await getApplicationPort(app);
        const websocketPort = getOwnedGatewayPort(service);

        const socket = new WebSocket(`ws://127.0.0.1:${String(websocketPort)}/chat`);
        try {
          await onceOpen(socket);
          socket.send(JSON.stringify({ event: 'ping', data: { value: scenario.name } }));

          const incoming = await onceMessage(socket);
          expect(JSON.parse(incoming)).toEqual({ event: 'pong', data: { value: scenario.name } });

          await closeWebSocket(socket);

          await disconnected.promise;
          expect(state.disconnectCount).toBe(1);

          const healthResponse = await fetch(`http://127.0.0.1:${String(appPort)}/health`);
          expect(healthResponse.status).toBe(200);
          await expect(healthResponse.json()).resolves.toEqual({ ok: true });

          const mainPortResponse = await fetch(`http://127.0.0.1:${String(appPort)}/chat`);
          expect(mainPortResponse.status).toBe(404);

          expect(state.connectCount).toBe(1);
          expect(state.messages).toEqual([{ value: scenario.name }]);
        } finally {
          await closeWebSocket(socket);
        }
      } finally {
        await app.close();
      }

      expect(Reflect.get(state, 'disconnectCount') as number).toBe(1);
    });
  }

  it('buffers messages and disconnects that arrive before async onConnect completes', async () => {
    const connected = createDeferred<void>();
    const disconnected = createDeferred<void>();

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
        disconnected.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [GatewayState, AsyncGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    let socket: WebSocket | undefined;
    try {
      const state = await app.container.resolve(GatewayState);
      await app.listen();
      const port = await getApplicationPort(app);

      // Connect, send a message, then close — all before onConnect resolves.
      socket = new WebSocket(`ws://127.0.0.1:${String(port)}/async-connect`);
      await onceOpen(socket);
      socket.send(JSON.stringify({ event: 'ping', data: 'early' }));
      await closeWebSocket(socket);

      connected.resolve();
      await disconnected.promise;
      expect(state.messages).toEqual(['early']);
      expect(state.disconnects).toBe(1);
    } finally {
      connected.resolve();
      await closeWebSocketFixture(app, socket);
    }
  });

  it.each([
    ['true', (): true => true, undefined],
    ['undefined', (): undefined => undefined, undefined],
    ['no return value', (): void => {}, undefined],
    ['false', (): false => false, { body: 'WebSocket upgrade rejected.', status: 403 }],
  ] as const)('maps a Node guard %s outcome to the documented upgrade decision', async (_outcome, guard, expected) => {
    const service = createTestLifecycleService({ upgrade: { guard } });
    const resolveUpgradeRejection = Reflect.get(service, 'resolveUpgradeRejection') as (
      request: IncomingMessage,
      path: string,
    ) => Promise<{ body?: string; status: number } | undefined>;

    const rejection = await resolveUpgradeRejection.call(service, { headers: {} } as IncomingMessage, '/guard-outcome');

    expect(rejection).toEqual(expected);
  });

  it('rejects anonymous websocket upgrades before the handshake completes', async () => {
    @WebSocketGateway({ path: '/guarded' })
    class GuardedGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        WebSocketModule.forRoot({
          upgrade: {
            guard(request) {
              const authorization = request.headers.authorization;

              return authorization === 'Bearer node' ? true : { body: 'Authentication required.', status: 401 };
            },
          },
        }),
      ],
      providers: [GuardedGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });

    try {
      await app.listen();
      const port = await getApplicationPort(app);

      const response = await readUpgradeResponse(port, createUpgradeRequest('/guarded'));

      expect(response).toContain('HTTP/1.1 401 Unauthorized');
      expect(response).toContain('Authentication required.');
    } finally {
      await app.close();
    }
  });

  it('maps thrown Node guard exceptions to rejected websocket upgrades', async () => {
    @WebSocketGateway({ path: '/thrown-guard' })
    class GuardedGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        WebSocketModule.forRoot({
          upgrade: {
            guard() {
              throw new UnauthorizedException('Authentication required.');
            },
          },
        }),
      ],
      providers: [GuardedGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });

    try {
      await app.listen();
      const port = await getApplicationPort(app);

      const response = await readUpgradeResponse(port, createUpgradeRequest('/thrown-guard'));

      expect(response).toContain('HTTP/1.1 401 Unauthorized');
      expect(response).toContain('Authentication required.');
    } finally {
      await app.close();
    }
  });

  it('rejects websocket upgrades that exceed the configured connection limit', async () => {
    @WebSocketGateway({ path: '/limited' })
    class LimitedGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        WebSocketModule.forRoot({
          limits: {
            maxConnections: 1,
          },
        }),
      ],
      providers: [LimitedGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });

    let firstSocket: WebSocket | undefined;
    try {
      await app.listen();
      const port = await getApplicationPort(app);

      firstSocket = new WebSocket(`ws://127.0.0.1:${String(port)}/limited`);
      await onceOpen(firstSocket);

      const response = await readUpgradeResponse(port, createUpgradeRequest('/limited'));
      expect(response).toContain('HTTP/1.1 429 Too Many Requests');
    } finally {
      await closeWebSocketFixture(app, firstSocket);
    }
  });

  it.each([
    { failure: 'a test assertion', expected: 'controlled assertion after handshake' },
    { failure: 'socket cleanup', expected: 'controlled socket cleanup failure' },
  ])('releases an acquired websocket and listener when $failure fails', async ({ failure, expected }) => {
    @WebSocketGateway({ path: '/cleanup' })
    class CleanupGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [CleanupGateway],
    });

    const app = await createNodeTestApplication(AppModule, { cors: false, port: 0 });
    let socket: WebSocket | undefined;
    let port: number | undefined;
    let closed: Promise<void> | undefined;
    const appClose = vi.spyOn(app, 'close');
    try {
      await expect(async () => {
        try {
          await app.listen();
          port = await getApplicationPort(app);
          socket = new WebSocket(`ws://127.0.0.1:${String(port)}/cleanup`);
          await onceOpen(socket);
          closed = onceClosed(socket);
          if (failure === 'socket cleanup') {
            const close = socket.close.bind(socket);
            vi.spyOn(socket, 'close').mockImplementationOnce(() => {
              close();
              throw new Error(expected);
            });
            return;
          }
          expect(socket.readyState, 'controlled assertion after handshake').toBe(WebSocket.CLOSED);
        } finally {
          await closeWebSocketFixture(app, socket);
        }
      }).rejects.toThrow(expected);

      expect(appClose).toHaveBeenCalledTimes(1);
      await closed;
      expect(socket?.readyState).toBe(WebSocket.CLOSED);
      expect(port).toBeDefined();
      const rebound = await createNodeTestApplication(AppModule, { cors: false, port });
      try {
        await rebound.listen();
        expect(await getApplicationPort(rebound)).toBe(port);
      } finally {
        await rebound.close();
      }
    } finally {
      // Also release the resources if the fixture cleanup itself regresses.
      try {
        if (socket) await closeWebSocket(socket);
      } finally {
        await app.close();
      }
    }
  });

  it('reserves upgrade slots while an async Node guard is still pending', async () => {
    const guardStarted = createDeferred<void>();
    const gate = createDeferred<void>();
    const service = createTestLifecycleService({
      limits: {
        maxConnections: 1,
      },
      upgrade: {
        async guard() {
          guardStarted.resolve();
          await gate.promise;
          return true;
        },
      },
    });
    const resolveUpgradeRejection = Reflect.get(service, 'resolveUpgradeRejection') as (
      request: IncomingMessage,
      path: string,
    ) => Promise<{ body?: string; status: number } | undefined>;

    const firstPromise = resolveUpgradeRejection.call(service, { headers: {} } as IncomingMessage, '/limited-race');
    await guardStarted.promise;

    const secondResult = await resolveUpgradeRejection.call(
      service,
      { headers: {} } as IncomingMessage,
      '/limited-race',
    );

    expect(secondResult).toEqual({ body: 'WebSocket connection limit exceeded.', status: 429 });

    gate.resolve();

    await expect(firstPromise).resolves.toBeUndefined();
  });

  it('closes websocket connections when inbound payloads exceed the configured limit', async () => {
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
        WebSocketModule.forRoot({
          limits: {
            maxPayloadBytes: 8,
          },
        }),
      ],
      providers: [GatewayState, PayloadGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    const state = await app.container.resolve(GatewayState);

    try {
      await app.listen();
      const port = await getApplicationPort(app);

      const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/payload-limit`);
      try {
        await onceOpen(socket);
        const closed = onceCloseDetails(socket);

        socket.send('hello world');

        const { code } = await closed;

        expect(code).toBe(1009);
        expect(state.messages).toEqual([]);
      } finally {
        await closeWebSocket(socket);
      }
    } finally {
      await app.close();
    }
  });

  it('closes websocket connections when binary payloads exceed the configured limit', async () => {
    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/binary-limit' })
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
        WebSocketModule.forRoot({
          limits: {
            maxPayloadBytes: 4,
          },
        }),
      ],
      providers: [GatewayState, PayloadGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    const state = await app.container.resolve(GatewayState);

    try {
      await app.listen();
      const port = await getApplicationPort(app);

      const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/binary-limit`);
      try {
        await onceOpen(socket);
        const closed = onceCloseDetails(socket);

        socket.send(new Uint8Array([1, 2, 3, 4, 5]));

        const { code } = await closed;

        expect(code).toBe(1009);
        expect(state.messages).toEqual([]);
      } finally {
        await closeWebSocket(socket);
      }
    } finally {
      await app.close();
    }
  });

  it('receives binary payloads under the configured limit', async () => {
    const handled = createDeferred<void>();
    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/binary-ok' })
    class PayloadGateway {
      constructor(private readonly state: GatewayState) {}

      @OnMessage()
      onMessage(payload: unknown) {
        this.state.messages.push(payload);
        handled.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        WebSocketModule.forRoot({
          limits: {
            maxPayloadBytes: 10,
          },
        }),
      ],
      providers: [GatewayState, PayloadGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    const state = await app.container.resolve(GatewayState);

    try {
      await app.listen();
      const port = await getApplicationPort(app);

      const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/binary-ok`);
      try {
        await onceOpen(socket);

        socket.send(new Uint8Array([1, 2, 3, 4]));

        await handled.promise;
        expect(state.messages).toEqual(['\x01\x02\x03\x04']);
      } finally {
        await closeWebSocket(socket);
      }
    } finally {
      await app.close();
    }
  });

  it('receives Node Buffer binary event envelopes through the root module', async () => {
    const handled = createDeferred<void>();
    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/buffer-event-ok' })
    class BufferPayloadGateway {
      constructor(private readonly state: GatewayState) {}

      @OnMessage('ping')
      onPing(payload: unknown) {
        this.state.messages.push(payload);
        handled.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [GatewayState, BufferPayloadGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    const state = await app.container.resolve(GatewayState);

    try {
      await app.listen();
      const port = await getApplicationPort(app);

      const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/buffer-event-ok`);
      try {
        await onceOpen(socket);

        socket.send(Buffer.from(JSON.stringify({ event: 'ping', data: { value: 'buffer-root' } })));

        await handled.promise;
        expect(state.messages).toEqual([{ value: 'buffer-root' }]);
      } finally {
        await closeWebSocket(socket);
      }
    } finally {
      await app.close();
    }
  });

  it('receives plain text payloads under the configured limit', async () => {
    const handled = createDeferred<void>();
    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/text-ok' })
    class PayloadGateway {
      constructor(private readonly state: GatewayState) {}

      @OnMessage()
      onMessage(payload: unknown) {
        this.state.messages.push(payload);
        handled.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        WebSocketModule.forRoot({
          limits: {
            maxPayloadBytes: 10,
          },
        }),
      ],
      providers: [GatewayState, PayloadGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    let socket: WebSocket | undefined;
    try {
      const state = await app.container.resolve(GatewayState);
      await app.listen();
      const port = await getApplicationPort(app);

      socket = new WebSocket(`ws://127.0.0.1:${String(port)}/text-ok`);
      await onceOpen(socket);
      socket.send('hello');

      await handled.promise;
      expect(state.messages).toEqual(['hello']);
    } finally {
      await closeWebSocketFixture(app, socket);
    }
  });

  it('caps pre-ready buffered websocket messages with drop-oldest policy', async () => {
    const messagesHandled = createDeferred<void>();
    const connected = createDeferred<void>();

    class GatewayState {
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/buffer-cap' })
    class BufferedGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      async onConnect() {
        await connected.promise;
      }

      @OnMessage('ping')
      onPing(payload: unknown) {
        this.state.messages.push(payload);
        if (this.state.messages.length === 2) messagesHandled.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        WebSocketModule.forRoot({
          buffer: {
            maxPendingMessagesPerSocket: 2,
            overflowPolicy: 'drop-oldest',
          },
        }),
      ],
      providers: [GatewayState, BufferedGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    let socket: WebSocket | undefined;
    try {
      const state = await app.container.resolve(GatewayState);
      await app.listen();
      const port = await getApplicationPort(app);

      socket = new WebSocket(`ws://127.0.0.1:${String(port)}/buffer-cap`);
      await onceOpen(socket);
      socket.send(JSON.stringify({ event: 'ping', data: 'a' }));
      socket.send(JSON.stringify({ event: 'ping', data: 'b' }));
      socket.send(JSON.stringify({ event: 'ping', data: 'c' }));
      await closeWebSocket(socket);

      connected.resolve();
      await messagesHandled.promise;
      expect(state.messages).toEqual(['b', 'c']);
    } finally {
      connected.resolve();
      await closeWebSocketFixture(app, socket);
    }
  });

  it('delivers messages and disconnects that arrive after async onConnect completes', async () => {
    const connected = createDeferred<void>();
    const connectedHandled = createDeferred<void>();
    const messageHandled = createDeferred<void>();
    const disconnected = createDeferred<void>();

    class GatewayState {
      disconnects = 0;
      messages: unknown[] = [];
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/async-connect-then-message' })
    class AsyncGateway2 {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      async onConnect() {
        await connected.promise;
        connectedHandled.resolve();
      }

      @OnMessage('ping')
      onPing(payload: unknown) {
        this.state.messages.push(payload);
        messageHandled.resolve();
      }

      @OnDisconnect()
      onDisconnect() {
        this.state.disconnects += 1;
        disconnected.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [GatewayState, AsyncGateway2],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    let socket: WebSocket | undefined;
    try {
      const state = await app.container.resolve(GatewayState);
      await app.listen();
      const port = await getApplicationPort(app);

      socket = new WebSocket(`ws://127.0.0.1:${String(port)}/async-connect-then-message`);
      await onceOpen(socket);

      // Resolve onConnect first, then send message and disconnect.
      connected.resolve();
      await connectedHandled.promise;

      socket.send(JSON.stringify({ event: 'ping', data: 'hello' }));
      await messageHandled.promise;
      expect(state.messages).toEqual(['hello']);
      await closeWebSocket(socket);
      await disconnected.promise;
      expect(state.disconnects).toBe(1);
    } finally {
      connected.resolve();
      await closeWebSocketFixture(app, socket);
    }
  });

  it('runs same-socket gateway handlers in deterministic registration order', async () => {
    const firstStarted = createDeferred<void>();
    const firstRelease = createDeferred<void>();
    const ordered = createDeferred<void>();
    class SharedState {
      steps: string[] = [];
    }

    @Inject(SharedState)
    @WebSocketGateway({ path: '/ordered' })
    class FirstGateway {
      constructor(private readonly state: SharedState) {}

      @OnConnect()
      async onConnect() {
        firstStarted.resolve();
        await firstRelease.promise;
        this.state.steps.push('first');
      }
    }

    @Inject(SharedState)
    @WebSocketGateway({ path: '/ordered' })
    class SecondGateway {
      constructor(private readonly state: SharedState) {}

      @OnConnect()
      onConnect() {
        this.state.steps.push(`second-after-${this.state.steps.join('|') || 'none'}`);
        ordered.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [SharedState, FirstGateway, SecondGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });
    const state = await app.container.resolve(SharedState);

    await app.listen();
    const port = await getApplicationPort(app);

    const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/ordered`);
    await onceOpen(socket);
    await firstStarted.promise;
    firstRelease.resolve();
    await ordered.promise;
    await closeWebSocket(socket);

    expect(state.steps).toEqual(['first', 'second-after-first']);

    await app.close();
  });

  it('clears heartbeat pending markers when pong is received', async () => {
    const service = createTestLifecycleService();
    const { emitPong, socket } = createMockSocket();
    const bindConnectionHandlers = Reflect.get(service, 'bindConnectionHandlers') as (
      descriptors: unknown[],
      socket: WebSocket,
      request: IncomingMessage,
    ) => Promise<void>;

    await bindConnectionHandlers.call(service, [], socket, {} as IncomingMessage);

    const socketRegistry = Reflect.get(service, 'socketRegistry') as Map<string, WebSocket>;
    const socketId = Array.from(socketRegistry.keys())[0];

    if (!socketId) {
      throw new Error('Expected socket to be registered for heartbeat tracking.');
    }

    const pingPending = Reflect.get(service, 'pingPending') as Set<string>;
    const pingSentAt = Reflect.get(service, 'pingSentAt') as Map<string, number>;
    pingPending.add(socketId);
    pingSentAt.set(socketId, Date.now());

    emitPong();

    expect(pingPending.has(socketId)).toBe(false);
    expect(pingSentAt.has(socketId)).toBe(false);

    const shutdown = Reflect.get(service, 'shutdown') as () => Promise<void>;
    await shutdown.call(service);
  });

  it('starts heartbeat by default when not explicitly disabled', () => {
    const service = createTestLifecycleService();
    const startHeartbeatSpy = vi.fn();

    Reflect.set(service, 'startHeartbeat', startHeartbeatSpy);

    const startHeartbeatIfEnabled = Reflect.get(service, 'startHeartbeatIfEnabled') as () => void;
    startHeartbeatIfEnabled.call(service);

    expect(startHeartbeatSpy).toHaveBeenCalledWith(30_000, 30_000);
  });

  it('resolves the documented connection, payload, and shutdown defaults', () => {
    const service = createTestLifecycleService();
    const resolveMaxConnectionCount = Reflect.get(service, 'resolveMaxConnectionCount') as () => number;
    const resolveMaxPayloadBytes = Reflect.get(service, 'resolveMaxPayloadBytes') as () => number;
    const resolveShutdownTimeoutMs = Reflect.get(service, 'resolveShutdownTimeoutMs') as () => number;

    expect(resolveMaxConnectionCount.call(service)).toBe(1_000);
    expect(resolveMaxPayloadBytes.call(service)).toBe(1_048_576);
    expect(resolveShutdownTimeoutMs.call(service)).toBe(5_000);
  });

  it('keeps the documented default of 256 pending messages per socket', () => {
    const service = createTestLifecycleService();
    const { socket } = createMockSocket();
    const state = createTrackedSocketState('socket-default-buffer');
    const bufferIncomingMessage = Reflect.get(service, 'bufferIncomingMessage') as (
      state: ReturnType<typeof createTrackedSocketState>,
      socket: WebSocket,
      data: Buffer,
    ) => void;

    for (let index = 0; index <= 256; index += 1) {
      bufferIncomingMessage.call(service, state, socket, Buffer.from(`message-${String(index)}`));
    }

    const retainedMessages = (state.bufferedMessages as Buffer[]).slice(state.bufferedMessagesStartIndex);

    expect(retainedMessages).toHaveLength(256);
    expect(retainedMessages[0]?.toString('utf8')).toBe('message-1');
    expect(retainedMessages.at(-1)?.toString('utf8')).toBe('message-256');
  });

  it('drops Node room broadcasts above the documented default 1 MiB backpressure limit', () => {
    const service = createTestLifecycleService();
    const atLimit = createMockSocket();
    const aboveLimit = createMockSocket();
    const socketRegistry = Reflect.get(service, 'socketRegistry') as Map<string, WebSocket>;
    (atLimit.socket as unknown as { bufferedAmount: number }).bufferedAmount = 1_048_576;
    (aboveLimit.socket as unknown as { bufferedAmount: number }).bufferedAmount = 1_048_577;
    socketRegistry.set('socket-at-limit', atLimit.socket);
    socketRegistry.set('socket-above-limit', aboveLimit.socket);
    service.joinRoom('socket-at-limit', 'room-default-backpressure');
    service.joinRoom('socket-above-limit', 'room-default-backpressure');

    service.broadcastToRoom('room-default-backpressure', 'order.updated', { orderId: 'ord_default' });

    expect(atLimit.send).toHaveBeenCalledWith(
      JSON.stringify({ data: { orderId: 'ord_default' }, event: 'order.updated' }),
    );
    expect(aboveLimit.send).not.toHaveBeenCalled();
    expect(aboveLimit.terminate).not.toHaveBeenCalled();
  });

  it('caps ready-state message queue and drops newest queued messages when saturated', async () => {
    const service = createTestLifecycleService({
      buffer: {
        maxPendingMessagesPerSocket: 1,
        overflowPolicy: 'drop-newest',
      },
    });
    const { socket } = createMockSocket();
    const enqueueMessageDispatch = Reflect.get(service, 'enqueueMessageDispatch') as (
      state: {
        enqueuedMessageCount: number;
        handlerQueue: Promise<void>;
        processingMessageQueue: boolean;
        queuedMessages: unknown[];
        resolved: Array<{ descriptor: unknown; instance: unknown }>;
        socketId: string;
      },
      socket: WebSocket,
      request: IncomingMessage,
      data: unknown,
    ) => void;
    const gate = createDeferred<void>();
    const handledPayloads: unknown[] = [];

    Reflect.set(
      service,
      'handleMessage',
      async (_resolved: unknown, _socket: WebSocket, _request: IncomingMessage, data: unknown) => {
        handledPayloads.push(data);
        await gate.promise;
      },
    );

    const state = {
      enqueuedMessageCount: 0,
      handlerQueue: Promise.resolve(),
      processingMessageQueue: false,
      queuedMessages: [] as unknown[],
      resolved: [],
      socketId: 'socket-ready-1',
    };

    enqueueMessageDispatch.call(service, state, socket, {} as IncomingMessage, 'first');
    enqueueMessageDispatch.call(service, state, socket, {} as IncomingMessage, 'second');
    enqueueMessageDispatch.call(service, state, socket, {} as IncomingMessage, 'third');

    gate.resolve();
    await state.handlerQueue;

    expect(handledPayloads).toEqual(['first', 'second']);
    expect(state.enqueuedMessageCount).toBe(0);
  });

  it('caps ready-state message queue and drops the oldest queued message when configured', async () => {
    const service = createTestLifecycleService({
      buffer: {
        maxPendingMessagesPerSocket: 1,
        overflowPolicy: 'drop-oldest',
      },
    });
    const { socket } = createMockSocket();
    const enqueueMessageDispatch = Reflect.get(service, 'enqueueMessageDispatch') as (
      state: {
        enqueuedMessageCount: number;
        handlerQueue: Promise<void>;
        processingMessageQueue: boolean;
        queuedMessages: unknown[];
        resolved: Array<{ descriptor: unknown; instance: unknown }>;
        socketId: string;
      },
      socket: WebSocket,
      request: IncomingMessage,
      data: unknown,
    ) => void;
    const gate = createDeferred<void>();
    const handledPayloads: unknown[] = [];

    Reflect.set(
      service,
      'handleMessage',
      async (_resolved: unknown, _socket: WebSocket, _request: IncomingMessage, data: unknown) => {
        handledPayloads.push(data);

        if (data === 'first') {
          await gate.promise;
        }
      },
    );

    const state = {
      enqueuedMessageCount: 0,
      handlerQueue: Promise.resolve(),
      processingMessageQueue: false,
      queuedMessages: [] as unknown[],
      resolved: [],
      socketId: 'socket-ready-drop-oldest',
    };

    enqueueMessageDispatch.call(service, state, socket, {} as IncomingMessage, 'first');
    enqueueMessageDispatch.call(service, state, socket, {} as IncomingMessage, 'second');
    enqueueMessageDispatch.call(service, state, socket, {} as IncomingMessage, 'third');

    gate.resolve();
    await state.handlerQueue;

    expect(handledPayloads).toEqual(['first', 'third']);
    expect(state.enqueuedMessageCount).toBe(0);
  });

  it('defers socket state cleanup when ready-state queue overflow terminates a socket', async () => {
    const service = createTestLifecycleService({
      buffer: {
        maxPendingMessagesPerSocket: 1,
        overflowPolicy: 'close',
      },
    });
    const { socket, terminate } = createMockSocket();
    const disconnectRelease = createDeferred<void>();
    const messageRelease = createDeferred<void>();
    const state = createTrackedSocketState('socket-ready-close', {
      disconnect: disconnectRelease.promise,
    });
    const socketRegistry = Reflect.get(service, 'socketRegistry') as Map<string, WebSocket>;
    const socketStates = Reflect.get(service, 'socketStates') as Map<string, unknown>;
    const cleanupCompleted = createDeferred<void>();
    const deleteSocketState = socketStates.delete.bind(socketStates);
    vi.spyOn(socketStates, 'delete').mockImplementation((socketId) => {
      const deleted = deleteSocketState(socketId);
      cleanupCompleted.resolve();
      return deleted;
    });
    const enqueueMessageDispatch = Reflect.get(service, 'enqueueMessageDispatch') as (
      state: ReturnType<typeof createTrackedSocketState>,
      socket: WebSocket,
      request: IncomingMessage,
      data: unknown,
    ) => void;

    Reflect.set(service, 'handleMessage', async () => {
      await messageRelease.promise;
    });
    socketRegistry.set(state.socketId, socket);
    socketStates.set(state.socketId, state);

    enqueueMessageDispatch.call(service, state, socket, {} as IncomingMessage, 'first');
    enqueueMessageDispatch.call(service, state, socket, {} as IncomingMessage, 'second');
    enqueueMessageDispatch.call(service, state, socket, {} as IncomingMessage, 'third');

    expect(terminate).toHaveBeenCalledTimes(1);
    expect(socketRegistry.has(state.socketId)).toBe(false);
    expect(socketStates.has(state.socketId)).toBe(true);

    disconnectRelease.resolve();
    await cleanupCompleted.promise;

    expect(socketStates.has(state.socketId)).toBe(false);

    messageRelease.resolve();
    await state.handlerQueue;
  });

  it('terminates sockets when pong timeout is missed and clears heartbeat state', async () => {
    vi.useFakeTimers();

    try {
      const service = createTestLifecycleService();
      const { ping, socket, terminate } = createMockSocket();
      const disconnectRelease = createDeferred<void>();
      const state = createTrackedSocketState('socket-1', { disconnect: disconnectRelease.promise });
      const socketRegistry = Reflect.get(service, 'socketRegistry') as Map<string, WebSocket>;
      const socketStates = Reflect.get(service, 'socketStates') as Map<string, unknown>;
      const cleanupCompleted = createDeferred<void>();
      const deleteSocketState = socketStates.delete.bind(socketStates);
      vi.spyOn(socketStates, 'delete').mockImplementation((socketId) => {
        const deleted = deleteSocketState(socketId);
        cleanupCompleted.resolve();
        return deleted;
      });
      socketRegistry.set('socket-1', socket);
      socketStates.set('socket-1', state);

      const startHeartbeat = Reflect.get(service, 'startHeartbeat') as (intervalMs: number, timeoutMs: number) => void;
      startHeartbeat.call(service, 100, 150);

      await vi.advanceTimersByTimeAsync(100);
      expect(ping).toHaveBeenCalledTimes(1);

      const pingPending = Reflect.get(service, 'pingPending') as Set<string>;
      const pingSentAt = Reflect.get(service, 'pingSentAt') as Map<string, number>;
      expect(pingPending.has('socket-1')).toBe(true);
      expect(pingSentAt.has('socket-1')).toBe(true);

      await vi.advanceTimersByTimeAsync(200);

      expect(terminate).toHaveBeenCalledTimes(1);
      expect(socketRegistry.has('socket-1')).toBe(false);
      expect(socketStates.has('socket-1')).toBe(true);
      expect(pingPending.has('socket-1')).toBe(false);
      expect(pingSentAt.has('socket-1')).toBe(false);

      disconnectRelease.resolve();
      await cleanupCompleted.promise;

      expect(socketStates.has('socket-1')).toBe(false);

      const shutdown = Reflect.get(service, 'shutdown') as () => Promise<void>;
      await shutdown.call(service);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops room broadcasts when socket bufferedAmount exceeds backpressure threshold', () => {
    const service = createTestLifecycleService({
      backpressure: {
        maxBufferedAmountBytes: 1,
        policy: 'drop',
      },
    });
    const { send, socket, terminate } = createMockSocket();
    (socket as unknown as { bufferedAmount: number }).bufferedAmount = 4;

    const socketRegistry = Reflect.get(service, 'socketRegistry') as Map<string, WebSocket>;
    const roomSockets = Reflect.get(service, 'roomSockets') as Map<string, Set<string>>;
    socketRegistry.set('socket-1', socket);
    roomSockets.set('room-1', new Set(['socket-1']));

    service.broadcastToRoom('room-1', 'event', { value: 'payload' });

    expect(send).not.toHaveBeenCalled();
    expect(terminate).not.toHaveBeenCalled();
  });

  it('joins, leaves, broadcasts, and reads normal room membership', () => {
    const service = createTestLifecycleService();
    const first = createMockSocket();
    const second = createMockSocket();
    const socketRegistry = Reflect.get(service, 'socketRegistry') as Map<string, WebSocket>;

    socketRegistry.set('socket-1', first.socket);
    socketRegistry.set('socket-2', second.socket);

    service.joinRoom('socket-1', 'room-a');
    service.joinRoom('socket-2', 'room-a');
    service.joinRoom('socket-2', 'room-b');

    expect(Array.from(service.getRooms('socket-1'))).toEqual(['room-a']);
    expect(Array.from(service.getRooms('socket-2')).sort()).toEqual(['room-a', 'room-b']);

    service.broadcastToRoom('room-a', 'order.updated', { orderId: 'ord_1' });

    expect(first.send).toHaveBeenCalledWith(JSON.stringify({ data: { orderId: 'ord_1' }, event: 'order.updated' }));
    expect(second.send).toHaveBeenCalledWith(JSON.stringify({ data: { orderId: 'ord_1' }, event: 'order.updated' }));

    service.leaveRoom('socket-2', 'room-a');
    service.broadcastToRoom('room-a', 'order.updated', { orderId: 'ord_2' });

    expect(first.send).toHaveBeenCalledTimes(2);
    expect(second.send).toHaveBeenCalledTimes(1);
    expect(Array.from(service.getRooms('socket-2'))).toEqual(['room-b']);
  });

  it('removes stale room membership and rejects joins for inactive sockets', () => {
    const service = createTestLifecycleService();
    const first = createMockSocket();
    const second = createMockSocket();
    const socketRegistry = Reflect.get(service, 'socketRegistry') as Map<string, WebSocket>;
    const unregisterSocket = Reflect.get(service, 'unregisterSocket') as (socketId: string) => void;
    const closed = createMockSocket();
    (closed.socket as unknown as { readyState: number }).readyState = WebSocket.CLOSED;

    socketRegistry.set('socket-1', first.socket);
    socketRegistry.set('socket-2', second.socket);
    socketRegistry.set('socket-closed', closed.socket);
    service.joinRoom('socket-unknown', 'room-stale');
    service.joinRoom('socket-1', 'room-a');
    service.joinRoom('socket-2', 'room-a');

    unregisterSocket.call(service, 'socket-1');
    service.joinRoom('socket-1', 'room-stale');
    service.joinRoom('socket-closed', 'room-stale');
    service.broadcastToRoom('room-a', 'order.updated', { orderId: 'ord_3' });

    expect(first.send).not.toHaveBeenCalled();
    expect(second.send).toHaveBeenCalledWith(JSON.stringify({ data: { orderId: 'ord_3' }, event: 'order.updated' }));
    expect(Array.from(service.getRooms('socket-unknown'))).toEqual([]);
    expect(Array.from(service.getRooms('socket-1'))).toEqual([]);
    expect(Array.from(service.getRooms('socket-closed'))).toEqual([]);
  });

  it('terminates sockets on backpressure when policy is close', async () => {
    const service = createTestLifecycleService({
      backpressure: {
        maxBufferedAmountBytes: 1,
        policy: 'close',
      },
    });
    const { send, socket, terminate } = createMockSocket();
    const disconnectRelease = createDeferred<void>();
    const state = createTrackedSocketState('socket-1', { disconnect: disconnectRelease.promise });
    (socket as unknown as { bufferedAmount: number }).bufferedAmount = 4;

    const socketRegistry = Reflect.get(service, 'socketRegistry') as Map<string, WebSocket>;
    const socketStates = Reflect.get(service, 'socketStates') as Map<string, unknown>;
    const cleanupCompleted = createDeferred<void>();
    const deleteSocketState = socketStates.delete.bind(socketStates);
    vi.spyOn(socketStates, 'delete').mockImplementation((socketId) => {
      const deleted = deleteSocketState(socketId);
      cleanupCompleted.resolve();
      return deleted;
    });
    const roomSockets = Reflect.get(service, 'roomSockets') as Map<string, Set<string>>;
    socketRegistry.set('socket-1', socket);
    socketStates.set('socket-1', state);
    roomSockets.set('room-1', new Set(['socket-1']));

    service.broadcastToRoom('room-1', 'event', { value: 'payload' });

    expect(send).not.toHaveBeenCalled();
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(socketRegistry.has('socket-1')).toBe(false);
    expect(socketStates.has('socket-1')).toBe(true);

    disconnectRelease.resolve();
    await cleanupCompleted.promise;

    expect(socketStates.has('socket-1')).toBe(false);
  });

  it('returns room snapshots so external mutation cannot corrupt internal room indexes', () => {
    const service = createTestLifecycleService();
    const { socket } = createMockSocket();
    const socketRegistry = Reflect.get(service, 'socketRegistry') as Map<string, WebSocket>;
    socketRegistry.set('socket-1', socket);

    service.joinRoom('socket-1', 'room-a');
    service.joinRoom('socket-1', 'room-b');

    const snapshot = service.getRooms('socket-1') as Set<string>;
    snapshot.delete('room-a');
    snapshot.add('room-c');

    const nextSnapshot = service.getRooms('socket-1');

    expect(Array.from(nextSnapshot).sort()).toEqual(['room-a', 'room-b']);
  });

  it('does not start heartbeat timers when heartbeat is explicitly disabled', () => {
    const service = createTestLifecycleService({
      heartbeat: {
        enabled: false,
      },
    });
    const startHeartbeatIfEnabled = Reflect.get(service, 'startHeartbeatIfEnabled') as () => void;

    startHeartbeatIfEnabled.call(service);

    expect(Reflect.get(service, 'heartbeatTimer')).toBeUndefined();
  });

  it('logs and continues shutdown when websocket server close exceeds timeout', async () => {
    vi.useFakeTimers();

    try {
      const loggerEvents: string[] = [];
      const service = createTestLifecycleService({ shutdown: { timeoutMs: 25 } }, loggerEvents);
      const hangingServer = {
        clients: new Set<WebSocket>(),
        close(_callback?: (error?: Error) => void) {},
      };

      Reflect.set(service, 'attachments', [
        {
          descriptors: [],
          path: '/hang',
          server: hangingServer,
        },
      ]);

      const shutdown = Reflect.get(service, 'shutdown') as () => Promise<void>;
      const shutdownPromise = shutdown.call(service);

      await vi.advanceTimersByTimeAsync(25);
      await shutdownPromise;

      expect(
        loggerEvents.some((event) =>
          event.includes(
            'error:WebSocketGatewayLifecycleService:Failed to close websocket server for path /hang within 25ms.',
          ),
        ),
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('delegates unmatched websocket upgrade requests to later listeners', async () => {
    @WebSocketGateway({ path: '/chat' })
    class ChatGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [ChatGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });

    try {
      await app.listen();
      const port = await getApplicationPort(app);

      const adapter = await app.container.resolve<HttpApplicationAdapter>(HTTP_APPLICATION_ADAPTER);
      const server = adapter.getServer?.() as {
        on(event: 'upgrade', listener: (request: IncomingMessage, socket: Duplex) => void): void;
      };
      const delegated = createDeferred<void>();

      server.on('upgrade', (request, socket) => {
        if (request.url === '/missing') {
          delegated.resolve();
          socket.write('HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
          socket.end();
        }
      });

      const response = await readUpgradeResponse(port, createUpgradeRequest('/missing'));

      await delegated.promise;
      expect(response).toContain('HTTP/1.1 426 Upgrade Required');
    } finally {
      await app.close();
    }
  });

  it('rejects unmatched websocket upgrade requests with 404 when no later listener handles them', async () => {
    @WebSocketGateway({ path: '/chat' })
    class ChatGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [ChatGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });

    try {
      await app.listen();
      const port = await getApplicationPort(app);

      const response = await readUpgradeResponse(port, createUpgradeRequest('/missing'));

      expect(response).toContain('HTTP/1.1 404 Not Found');
    } finally {
      await app.close();
    }
  });

  it('rejects malformed websocket upgrade URLs without crashing the server', async () => {
    @WebSocketGateway({ path: '/chat' })
    class ChatGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [ChatGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
    });

    let followup: WebSocket | undefined;
    try {
      await app.listen();
      const port = await getApplicationPort(app);

      const malformedResponse = await readUpgradeResponse(port, createUpgradeRequest('http://%zz'));
      expect(malformedResponse).toContain('HTTP/1.1 400 Bad Request');

      followup = new WebSocket(`ws://127.0.0.1:${String(port)}/chat`);
      await onceOpen(followup);
    } finally {
      await closeWebSocketFixture(app, followup);
    }
  });

  it('closes active websocket clients during application shutdown', async () => {
    const connected = createDeferred<void>();

    @WebSocketGateway({ path: '/shutdown' })
    class ShutdownGateway {
      @OnConnect()
      onConnect() {
        connected.resolve();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot()],
      providers: [ShutdownGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
      shutdownTimeoutMs: 200,
    });
    const service = (await app.container.resolve(
      NodeWebSocketGatewayLifecycleService,
    )) as unknown as NodeWebSocketGatewayLifecycleServiceImplementation;

    await app.listen();
    const port = await getApplicationPort(app);

    const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/shutdown`);
    await onceOpen(socket);
    await connected.promise;

    const closed = onceClosed(socket);
    await app.close();
    await closed;

    expect(socket.readyState).toBe(WebSocket.CLOSED);
    expect(Reflect.get(service, 'attachments') as unknown[]).toHaveLength(0);
    expect(Reflect.get(service, 'ownedUpgradeServers') as unknown[]).toHaveLength(0);
    expect((Reflect.get(service, 'socketRegistry') as Map<string, WebSocket>).size).toBe(0);
    expect((Reflect.get(service, 'pingPending') as Set<string>).size).toBe(0);
    expect(Reflect.get(service, 'heartbeatTimer') as ReturnType<typeof setInterval> | undefined).toBeUndefined();
  });

  it('rejects in-flight Node upgrades once shutdown begins during an async guard', async () => {
    const guardGate = createDeferred<void>();
    const guardStarted = createDeferred<void>();

    @WebSocketGateway({ path: '/shutdown-guard-race' })
    class GuardedGateway {
      @OnMessage('ping')
      onPing() {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        WebSocketModule.forRoot({
          upgrade: {
            async guard() {
              guardStarted.resolve();
              await guardGate.promise;
              return true;
            },
          },
        }),
      ],
      providers: [GuardedGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
      shutdownTimeoutMs: 200,
    });

    await app.listen();
    const port = await getApplicationPort(app);
    const service = (await app.container.resolve(
      NodeWebSocketGatewayLifecycleService,
    )) as unknown as NodeWebSocketGatewayLifecycleServiceImplementation;

    const responsePromise = readUpgradeResponse(port, createUpgradeRequest('/shutdown-guard-race'));
    await guardStarted.promise;
    expect(Reflect.get(service, 'pendingUpgradeReservations')).toBe(1);

    const closePromise = service.onApplicationShutdown();
    guardGate.resolve();

    const response = await responsePromise;

    expect(response).toContain('HTTP/1.1 503 Service Unavailable');
    expect(response).toContain('WebSocket server is shutting down.');

    await closePromise;
    await app.close();
  });

  it('waits for asynchronous Node disconnect cleanup before finishing shutdown', async () => {
    const connected = createDeferred<void>();
    const disconnectStarted = createDeferred<void>();
    const disconnectGate = createDeferred<void>();

    class GatewayState {
      disconnectCount = 0;
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/shutdown-async-disconnect' })
    class ShutdownGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      onConnect() {
        connected.resolve();
      }

      @OnDisconnect()
      async onDisconnect() {
        disconnectStarted.resolve();
        await disconnectGate.promise;
        this.state.disconnectCount += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot({ shutdown: { timeoutMs: 200 } })],
      providers: [GatewayState, ShutdownGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
      shutdownTimeoutMs: 200,
    });
    const state = await app.container.resolve<GatewayState>(GatewayState);

    await app.listen();
    const port = await getApplicationPort(app);

    const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/shutdown-async-disconnect`);
    await onceOpen(socket);
    await connected.promise;

    const shutdownEntered = observeShutdownEntry(await app.container.resolve(NodeWebSocketGatewayLifecycleService));
    let closed = false;
    const closePromise = app.close().then(() => {
      closed = true;
    });
    await shutdownEntered;
    await disconnectStarted.promise;

    expect(closed).toBe(false);
    expect(state.disconnectCount).toBe(0);

    disconnectGate.resolve();
    await closePromise;

    expect(closed).toBe(true);
    expect(state.disconnectCount).toBe(1);
  });

  it('bounds unresolved Node disconnect cleanup during shutdown and logs the timeout', async () => {
    vi.useFakeTimers();

    try {
      const loggerEvents: string[] = [];
      const service = createTestLifecycleService({ shutdown: { timeoutMs: 25 } }, loggerEvents);
      const { socket } = createMockSocket();
      const state = createTrackedSocketState('socket-timeout', {
        disconnect: new Promise<void>(() => {}),
      });
      const socketStates = Reflect.get(service, 'socketStates') as Map<
        string,
        ReturnType<typeof createTrackedSocketState>
      >;
      const closeGatewayAttachments = Reflect.get(service, 'closeGatewayAttachments') as (
        attachments: ReadonlyArray<{
          descriptors: readonly unknown[];
          path: string;
          server: {
            clients: Set<WebSocket>;
            close(callback?: (error?: Error) => void): void;
          };
        }>,
        shutdownTimeoutMs: number,
      ) => Promise<void>;

      socketStates.set(state.socketId, state);

      const closePromise = closeGatewayAttachments.call(
        service,
        [
          {
            descriptors: [],
            path: '/disconnect-timeout',
            server: {
              clients: new Set([socket]),
              close(callback?: (error?: Error) => void) {
                callback?.();
              },
            },
          },
        ],
        25,
      );

      await vi.advanceTimersByTimeAsync(25);
      await closePromise;

      expect(
        loggerEvents.some((event) =>
          event.includes(
            'error:WebSocketGatewayLifecycleService:Failed to close Node websocket connections within 25ms.',
          ),
        ),
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for in-flight Node connect handlers to replay buffered disconnects during shutdown', async () => {
    const connectStarted = createDeferred<void>();
    const connectGate = createDeferred<void>();

    class GatewayState {
      connectCount = 0;
      disconnectCount = 0;
    }

    @Inject(GatewayState)
    @WebSocketGateway({ path: '/shutdown-connect-in-flight' })
    class ShutdownGateway {
      constructor(private readonly state: GatewayState) {}

      @OnConnect()
      async onConnect() {
        connectStarted.resolve();
        await connectGate.promise;
        this.state.connectCount += 1;
      }

      @OnDisconnect()
      onDisconnect() {
        this.state.disconnectCount += 1;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [WebSocketModule.forRoot({ shutdown: { timeoutMs: 200 } })],
      providers: [GatewayState, ShutdownGateway],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
      shutdownTimeoutMs: 200,
    });
    const state = await app.container.resolve<GatewayState>(GatewayState);

    await app.listen();
    const port = await getApplicationPort(app);

    const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/shutdown-connect-in-flight`);
    await onceOpen(socket);
    await connectStarted.promise;

    const shutdownEntered = observeShutdownEntry(await app.container.resolve(NodeWebSocketGatewayLifecycleService));
    let closed = false;
    const closePromise = app.close().then(() => {
      closed = true;
    });
    await shutdownEntered;

    expect(closed).toBe(false);
    expect(state.connectCount).toBe(0);
    expect(state.disconnectCount).toBe(0);

    connectGate.resolve();
    await closePromise;

    expect(closed).toBe(true);
    expect(state.connectCount).toBe(1);
    expect(state.disconnectCount).toBe(1);
  });

  it('attaches a socket error listener so websocket error events do not escape', () => {
    const loggerEvents: string[] = [];
    const service = createTestLifecycleService({}, loggerEvents);
    const { emitError, socket } = createMockSocket();
    const state = Reflect.get(service, 'createConnectionHandlerState').call(service) as { socketId: string };

    Reflect.get(service, 'socketRegistry').set(state.socketId, socket);
    Reflect.get(service, 'attachConnectionListeners').call(service, state, socket, {} as IncomingMessage);

    expect(() => emitError(new Error('socket exploded'))).not.toThrow();
    expect(
      loggerEvents.some((event) =>
        event.includes(
          'error:WebSocketGatewayLifecycleService:WebSocket gateway socket emitted an error.:socket exploded',
        ),
      ),
    ).toBe(true);
  });
});

// Test-local setup uses only public APIs and remains outside shipped artifacts.
type ExpressTestApplicationOptions = Omit<FixtureRuntime.CreateApplicationOptions, 'adapter'> &
  FixtureExpressPlatform.ExpressAdapterOptions & {
    shutdownSignals?: false | readonly FixtureNodePlatform.NodeShutdownSignal[];
  };

function createExpressTestApplication(
  rootModule: FixtureRuntime.ModuleType,
  options: ExpressTestApplicationOptions = {},
) {
  return FixtureRuntime.FluoFactory.create(rootModule, {
    ...options,
    adapter: FixtureExpressPlatform.ExpressHttpApplicationAdapter.create({
      ...options,
      host: options.host ?? '127.0.0.1',
    }),
    logger: options.logger ?? FixtureNodePlatform.createConsoleApplicationLogger(),
  });
}

type FastifyTestApplicationOptions = Omit<FixtureRuntime.CreateApplicationOptions, 'adapter'> &
  FixtureFastifyPlatform.FastifyAdapterOptions & {
    shutdownSignals?: false | readonly FixtureNodePlatform.NodeShutdownSignal[];
  };

function createFastifyTestApplication(
  rootModule: FixtureRuntime.ModuleType,
  options: FastifyTestApplicationOptions = {},
) {
  return FixtureRuntime.FluoFactory.create(rootModule, {
    ...options,
    adapter: FixtureFastifyPlatform.FastifyHttpApplicationAdapter.create({
      ...options,
      host: options.host ?? '127.0.0.1',
    }),
    logger: options.logger ?? FixtureNodePlatform.createConsoleApplicationLogger(),
  });
}

type NodeTestApplicationOptions = Omit<FixtureRuntime.CreateApplicationOptions, 'adapter'> &
  FixtureNodePlatform.NodeHttpAdapterOptions & {
    shutdownSignals?: false | readonly FixtureNodePlatform.NodeShutdownSignal[];
  };

function createNodeTestApplication(rootModule: FixtureRuntime.ModuleType, options: NodeTestApplicationOptions = {}) {
  return FixtureRuntime.FluoFactory.create(rootModule, {
    ...options,
    adapter: FixtureNodePlatform.NodeHttpApplicationAdapter.create({
      ...options,
      host: options.host ?? '127.0.0.1',
    }),
    logger: options.logger ?? FixtureNodePlatform.createConsoleApplicationLogger(),
  });
}
