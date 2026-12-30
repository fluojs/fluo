import { Container } from '@fluojs/di';
import type { FrameworkRequest, FrameworkResponse, HttpApplicationAdapter } from '@fluojs/http';
import type { ApplicationLogger, CompiledModule } from '@fluojs/runtime';
import { buildSchema } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { createNodeGraphqlWebSocketTransport } from './node/graphql-websocket-transport.js';
import { HttpOperationScopes, WebSocketOperationScopes } from './operation-scope.js';
import { GraphqlLifecycleService } from './service.js';
import type { GraphqlModuleOptions } from './types.js';

function createService(options: GraphqlModuleOptions, runtimeContainer: Container): GraphqlLifecycleService {
  const logger: ApplicationLogger = {
    debug() {},
    error() {},
    log() {},
    warn() {},
  };
  const adapter: HttpApplicationAdapter = {
    async close() {},
    async listen() {},
  };

  return new GraphqlLifecycleService(runtimeContainer, [] as CompiledModule[], logger, adapter, options);
}

function getLifecycleMethod(service: GraphqlLifecycleService, name: string): Function {
  const method = Reflect.get(service, name);

  if (typeof method !== 'function') {
    throw new Error(`Expected ${name} to be a GraphqlLifecycleService method.`);
  }

  return method;
}

async function awaitSignal(signal: Promise<void>, description: string): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      signal,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${description}.`)), 1_000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

describe('GraphqlLifecycleService cleanup ownership', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('./node/graphql-websocket-transport.js');
  });

  it('retries a failed disposal after a completed HTTP middleware operation', async () => {
    const runtimeContainer = new Container();
    const operationContainer = runtimeContainer.createRequestScope();
    const dispose = vi
      .spyOn(operationContainer, 'dispose')
      .mockRejectedValueOnce(new Error('first HTTP disposal fails'))
      .mockResolvedValueOnce(undefined);
    vi.spyOn(runtimeContainer, 'createRequestScope').mockReturnValue(operationContainer);
    const service = createService({ schema: buildSchema('type Query { ping: String }') }, runtimeContainer);
    const request: FrameworkRequest = {
      body: { query: '{ ping }' },
      cookies: {},
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      params: {},
      path: '/graphql',
      query: {},
      raw: {},
      url: '/graphql',
    };
    const response: FrameworkResponse = {
      committed: false,
      headers: {},
      redirect: vi.fn(),
      send: vi.fn(),
      setHeader: vi.fn(),
      setStatus: vi.fn(),
    };
    const next = vi.fn(async () => {});
    try {
      await service.onApplicationBootstrap();
      await service.handle(
        {
          request,
          response,
          requestContext: { container: runtimeContainer, metadata: {}, request, response },
        },
        next,
      );
      expect(next).not.toHaveBeenCalled();
      expect(response.setStatus).toHaveBeenCalledWith(200);
      expect(response.send).toHaveBeenCalledTimes(1);
      const [body] = vi.mocked(response.send).mock.calls[0];
      expect(body).toBeInstanceOf(Uint8Array);
      expect(JSON.parse(new TextDecoder().decode(body as Uint8Array))).toEqual({ data: { ping: null } });
      expect(dispose).toHaveBeenCalledTimes(1);
      await expect(service.onApplicationShutdown()).resolves.toBeUndefined();
      expect(dispose).toHaveBeenCalledTimes(2);
    } finally {
      await service.onApplicationShutdown();
    }
  });

  it('disposes the operation when the registered WebSocket callback rejects context creation', async () => {
    const contextError = new Error('custom websocket context fails');
    const runtimeContainer = new Container();
    const operationContainer = runtimeContainer.createRequestScope();
    const dispose = vi.spyOn(operationContainer, 'dispose').mockResolvedValue(undefined);
    vi.spyOn(runtimeContainer, 'createRequestScope').mockReturnValue(operationContainer);
    const register = vi.fn(async (_options: Parameters<typeof createNodeGraphqlWebSocketTransport>[0]) => ({
      dispose: async () => {},
    }));
    vi.doMock('./node/graphql-websocket-transport.js', () => ({ createNodeGraphqlWebSocketTransport: register }));
    const service = createService(
      {
        schema: buildSchema('type Query { ping: String }'),
        subscriptions: { websocket: { enabled: true } },
        context: () => {
          throw contextError;
        },
      },
      runtimeContainer,
    );
    try {
      await service.onApplicationBootstrap();
      expect(register).toHaveBeenCalledTimes(1);
      const [options] = register.mock.calls[0];
      await expect(
        options.onSubscribe({
          operationId: 'context-failure',
          payload: { query: 'subscription { ping }' },
          request: {
            cookies: {},
            headers: {},
            method: 'GET',
            params: {},
            path: '/graphql',
            query: {},
            raw: {},
            url: '/graphql',
          },
          socket: {},
        }),
      ).rejects.toBe(contextError);
      expect(dispose).toHaveBeenCalledOnce();
    } finally {
      await service.onApplicationShutdown();
    }
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('retries failed HTTP operation cleanup during a later shutdown', async () => {
    const runtimeContainer = new Container();
    const operationContainer = runtimeContainer.createRequestScope();
    const dispose = vi
      .spyOn(operationContainer, 'dispose')
      .mockRejectedValueOnce(new Error('first HTTP disposal fails'))
      .mockResolvedValueOnce(undefined);
    vi.spyOn(runtimeContainer, 'createRequestScope').mockReturnValue(operationContainer);
    const service = createService({}, runtimeContainer);
    const request = new Request('http://localhost/graphql');
    const operationScopes = Reflect.get(service, 'httpOperationScopes');

    if (!(operationScopes instanceof HttpOperationScopes)) {
      throw new Error('Expected the HTTP operation scope owner.');
    }

    operationScopes.getOrCreate(request);
    await operationScopes.dispose(request);

    await expect(service.onApplicationShutdown()).resolves.toBeUndefined();
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it('disposes a websocket operation container when custom context creation fails', async () => {
    const contextError = new Error('custom websocket context fails');
    const runtimeContainer = new Container();
    const operationContainer = runtimeContainer.createRequestScope();
    const dispose = vi.spyOn(operationContainer, 'dispose').mockResolvedValue(undefined);
    vi.spyOn(runtimeContainer, 'createRequestScope').mockReturnValue(operationContainer);
    const service = createService(
      {
        context: () => {
          throw contextError;
        },
      },
      runtimeContainer,
    );
    const handleWebSocketSubscribe = getLifecycleMethod(service, 'handleWebSocketSubscribe');
    Reflect.set(service, 'yoga', {});

    await expect(
      Reflect.apply(handleWebSocketSubscribe, service, [
        {
          operationId: 'context-failure',
          payload: { query: 'subscription { ping }' },
          request: {
            cookies: {},
            headers: {},
            method: 'GET',
            params: {},
            path: '/graphql',
            query: {},
            url: '/graphql',
          },
          socket: {},
        },
      ]),
    ).rejects.toBe(contextError);

    expect(dispose).toHaveBeenCalledOnce();
  });

  it('retains a failed websocket transport for shutdown retry and reports the failure', async () => {
    const dispose = vi
      .fn()
      .mockRejectedValueOnce(new Error('first websocket transport disposal fails'))
      .mockResolvedValueOnce(undefined);
    const service = createService({}, new Container());
    Reflect.set(service, 'websocketTransport', { dispose });

    await expect(service.onApplicationShutdown()).rejects.toBeInstanceOf(AggregateError);
    await expect(service.onApplicationShutdown()).resolves.toBeUndefined();

    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it('shares in-flight websocket retry disposal across concurrent socket cleanup', async () => {
    // Given
    const cleanupError = new Error('first websocket disposal fails');
    const runtimeContainer = new Container();
    const operationContainer = runtimeContainer.createRequestScope();
    vi.spyOn(runtimeContainer, 'createRequestScope').mockReturnValue(operationContainer);
    const logger = { debug() {}, error: vi.fn(), log() {}, warn() {} };
    const scopes = new WebSocketOperationScopes(runtimeContainer, logger);
    const socket = {};
    const dispose = vi.spyOn(operationContainer, 'dispose').mockRejectedValueOnce(cleanupError);
    scopes.getOrCreate(socket, 'subscription');
    await expect(scopes.dispose(socket, 'subscription')).resolves.toBe(cleanupError);
    let releaseDisposal: (() => void) | undefined;
    const disposalReleased = new Promise<void>((resolve) => {
      releaseDisposal = resolve;
    });
    const events: string[] = [];
    const disposalStarted = new Promise<void>((resolve) => {
      dispose.mockImplementationOnce(async () => {
        events.push('retry:start');
        resolve();
        await disposalReleased;
        events.push('retry:end');
      });
    });

    // When
    const firstCleanup = scopes.disposeAll(socket);
    const firstSettlement = firstCleanup.then(
      () => {
        events.push('first:complete');
      },
      () => {
        events.push('first:rejected');
      },
    );
    let secondCleanup: Promise<void> | undefined;
    let secondSettlement: Promise<void> | undefined;
    try {
      await awaitSignal(disposalStarted, 'websocket retry disposal to enter');
      secondCleanup = scopes.disposeAll(socket);
      secondSettlement = secondCleanup.then(
        () => {
          events.push('second:complete');
        },
        () => {
          events.push('second:rejected');
        },
      );
      expect(dispose).toHaveBeenCalledTimes(2);
      // Allow independent cleanup continuations to settle before opening the disposal gate.
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect([...events]).toEqual(['retry:start']);
    } finally {
      releaseDisposal?.();
      await Promise.all([firstSettlement, secondSettlement]);
    }
    await expect(firstCleanup).resolves.toBeUndefined();
    await expect(secondCleanup).resolves.toBeUndefined();

    // Then
    expect(events.slice(0, 2)).toEqual(['retry:start', 'retry:end']);
    expect(events.slice(2).sort()).toEqual(['first:complete', 'second:complete']);
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledOnce();
    await scopes.disposeAll(socket);
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it('attempts failed websocket containers once per shutdown pass and retries on later shutdown', async () => {
    // Given
    const cleanupError = new Error('websocket disposal fails');
    const runtimeContainer = new Container();
    const operationContainer = runtimeContainer.createRequestScope();
    vi.spyOn(runtimeContainer, 'createRequestScope').mockReturnValue(operationContainer);
    const dispose = vi
      .spyOn(operationContainer, 'dispose')
      .mockRejectedValueOnce(cleanupError)
      .mockResolvedValueOnce(undefined);
    const service = createService({}, runtimeContainer);
    const scopes = Reflect.get(service, 'websocketOperationScopes');
    if (!(scopes instanceof WebSocketOperationScopes)) {
      throw new Error('Expected the WebSocket operation scope owner.');
    }
    const socket = {};
    scopes.getOrCreate(socket, 'subscription');
    Reflect.set(service, 'websocketTransport', {
      dispose: () => scopes.disposeAll(socket),
    });

    // When
    await expect(service.onApplicationShutdown()).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof AggregateError && error.errors.length === 1 && error.errors[0] === cleanupError,
    );

    // Then
    expect(dispose).toHaveBeenCalledOnce();
    await expect(service.onApplicationShutdown()).resolves.toBeUndefined();
    expect(dispose).toHaveBeenCalledTimes(2);
    await service.onApplicationShutdown();
    expect(dispose).toHaveBeenCalledTimes(2);
  });
});
