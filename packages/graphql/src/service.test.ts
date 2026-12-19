import { afterEach, describe, expect, it, vi } from 'vitest';
import { GraphQLObjectType, GraphQLSchema, GraphQLString } from 'graphql';

import type { HttpApplicationAdapter } from '@fluojs/http';
import type { ApplicationLogger, CompiledModule } from '@fluojs/runtime';
import { Container } from '@fluojs/di';

import { GraphqlLifecycleService } from './service.js';
import type { GraphqlModuleOptions } from './types.js';

function createService(
  options: GraphqlModuleOptions,
  LifecycleService = GraphqlLifecycleService,
): GraphqlLifecycleService {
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

  return new LifecycleService(
    new Container(),
    [] as CompiledModule[],
    logger,
    adapter,
    options,
  );
}

function createPortableSchema(): GraphQLSchema {
  return new GraphQLSchema({
    query: new GraphQLObjectType({
      fields: {
        ping: {
          resolve: () => 'pong',
          type: GraphQLString,
        },
      },
      name: 'Query',
    }),
  });
}

function resolveGraphiqlEnabled(service: GraphqlLifecycleService): boolean {
  const resolver = Reflect.get(service, 'resolveGraphiqlEnabled');

  if (typeof resolver !== 'function') {
    throw new Error('Expected resolveGraphiqlEnabled method to exist.');
  }

  return Reflect.apply(resolver, service, []) as boolean;
}

function resolveIntrospectionEnabled(service: GraphqlLifecycleService): boolean {
  const resolver = Reflect.get(service, 'resolveIntrospectionEnabled');

  if (typeof resolver !== 'function') {
    throw new Error('Expected resolveIntrospectionEnabled method to exist.');
  }

  return Reflect.apply(resolver, service, []) as boolean;
}

function resolveWebSocketLimits(service: GraphqlLifecycleService): {
  maxConnections: number;
  maxOperationsPerConnection: number;
  maxPayloadBytes: number;
} | undefined {
  const resolver = Reflect.get(service, 'resolveWebSocketLimits');

  if (typeof resolver !== 'function') {
    throw new Error('Expected resolveWebSocketLimits method to exist.');
  }

  return Reflect.apply(resolver, service, []) as {
    maxConnections: number;
    maxOperationsPerConnection: number;
    maxPayloadBytes: number;
  } | undefined;
}

describe('GraphqlLifecycleService graphiql defaults', () => {
  afterEach(() => {
    vi.doUnmock('node:module');
    vi.doUnmock('./node/graphql-websocket-transport.js');
    vi.resetModules();
  });

  it('bootstraps portable HTTP and SSE without registering the Node WebSocket transport', async () => {
    const actual = await vi.importActual<typeof import('node:module')>('node:module');
    const createRequire = vi.fn(actual.createRequire);
    const transportImport = vi.fn(() => {
      throw new Error('portable GraphQL HTTP/SSE bootstrap must not import the WebSocket transport.');
    });
    vi.resetModules();
    vi.doMock('node:module', () => ({
      ...actual,
      createRequire,
    }));
    vi.doMock('./node/graphql-websocket-transport.js', transportImport);
    const { GraphqlLifecycleService: FreshService } = await import('./service.js');

    const service = createService({
      schema: createPortableSchema(),
    }, FreshService);
    try {
      // The lifecycle module itself owns createRequire; the transport must remain unimported.
      expect(createRequire).toHaveBeenCalledTimes(1);
      await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
      expect(transportImport).not.toHaveBeenCalled();
    } finally {
      await service.onApplicationShutdown();
    }
  });

  it.each([
    { limits: undefined, expected: { maxConnections: 100, maxOperationsPerConnection: 25, maxPayloadBytes: 65_536 } },
    { limits: { maxConnections: 5, maxOperationsPerConnection: 2, maxPayloadBytes: 4096 }, expected: { maxConnections: 5, maxOperationsPerConnection: 2, maxPayloadBytes: 4096 } },
    { limits: false as const, expected: undefined },
  ])('passes WebSocket limits $limits to transport registration', async ({ limits, expected }) => {
    const dispose = vi.fn(async () => undefined);
    const createTransport = vi.fn(async (_options: unknown) => ({ dispose }));
    vi.doMock('./node/graphql-websocket-transport.js', () => ({
      createNodeGraphqlWebSocketTransport: createTransport,
    }));
    const service = createService({
      schema: createPortableSchema(),
      subscriptions: { websocket: { enabled: true, limits } },
    });
    try {
      await service.onApplicationBootstrap();
      expect(createTransport).toHaveBeenCalledTimes(1);
      expect(createTransport.mock.calls[0]?.[0]).toHaveProperty('limits', expected);
    } finally {
      await service.onApplicationShutdown();
    }
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'omitted', options: {}, graphiql: false, introspection: false },
    { name: 'development', options: {}, nodeEnv: 'development', graphiql: false, introspection: false },
    { name: 'explicit false', options: { graphiql: false }, graphiql: false, introspection: false },
    { name: 'explicit true', options: { graphiql: true }, graphiql: true, introspection: true },
    { name: 'explicit introspection true', options: { introspection: true }, graphiql: false, introspection: true },
    { name: 'explicit introspection false', options: { graphiql: true, introspection: false }, graphiql: true, introspection: false },
  ])('applies $name GraphiQL and introspection options to the bootstrapped Yoga operations', async (scenario) => {
    const previousNodeEnv = process.env.NODE_ENV;
    const service = createService({ ...scenario.options, schema: createPortableSchema() });
    try {
      if ('nodeEnv' in scenario) {
        process.env.NODE_ENV = scenario.nodeEnv;
      }
      await service.onApplicationBootstrap();
      // Use the real Yoga instance created by bootstrap, not the private option resolver.
      const yoga = Reflect.get(service, 'yoga') as { fetch(request: Request): Promise<Response> };
      const page = await yoga.fetch(new Request('http://localhost/graphql', {
        headers: { accept: 'text/html' },
      }));
      await page.text();
      expect(page.headers.get('content-type')?.includes('text/html') ?? false).toBe(scenario.graphiql);
      const response = await yoga.fetch(new Request('http://localhost/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: '{ __schema { queryType { name } } }' }),
      }));
      const result = await response.json();
      if (scenario.introspection) {
        expect(result).toEqual({ data: { __schema: { queryType: { name: 'Query' } } } });
      } else {
        expect(result).toHaveProperty('errors');
        expect(result.errors[0].message).toContain('introspection');
      }
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
      await service.onApplicationShutdown();
    }
  });

  it('defaults to false when graphiql option is not set', () => {
    const service = createService({});

    expect(resolveGraphiqlEnabled(service)).toBe(false);
  });

  it('defaults to false regardless of NODE_ENV', () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';

    try {
      const service = createService({});

      expect(resolveGraphiqlEnabled(service)).toBe(false);
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
    }
  });

  it('respects explicit graphiql overrides', () => {
    const disabled = createService({ graphiql: false });
    const enabled = createService({ graphiql: true });

    expect(resolveGraphiqlEnabled(disabled)).toBe(false);
    expect(resolveGraphiqlEnabled(enabled)).toBe(true);
  });

  it('keeps introspection disabled by default', () => {
    const service = createService({});

    expect(resolveIntrospectionEnabled(service)).toBe(false);
  });

  it('enables introspection when graphiql is explicitly enabled', () => {
    const service = createService({ graphiql: true });

    expect(resolveIntrospectionEnabled(service)).toBe(true);
  });

  it('respects explicit introspection overrides', () => {
    const disabled = createService({ graphiql: true, introspection: false });
    const enabled = createService({ introspection: true });

    expect(resolveIntrospectionEnabled(disabled)).toBe(false);
    expect(resolveIntrospectionEnabled(enabled)).toBe(true);
  });

  it('uses conservative defaults for websocket limits when websocket transport is enabled', () => {
    const service = createService({
      subscriptions: {
        websocket: {
          enabled: true,
        },
      },
    });

    expect(resolveWebSocketLimits(service)).toEqual({
      maxConnections: 100,
      maxOperationsPerConnection: 25,
      maxPayloadBytes: 64 * 1024,
    });
  });

  it('respects explicit websocket limit overrides', () => {
    const service = createService({
      subscriptions: {
        websocket: {
          enabled: true,
          limits: {
            maxConnections: 5,
            maxOperationsPerConnection: 2,
            maxPayloadBytes: 4096,
          },
        },
      },
    });

    expect(resolveWebSocketLimits(service)).toEqual({
      maxConnections: 5,
      maxOperationsPerConnection: 2,
      maxPayloadBytes: 4096,
    });
  });

  it('allows opting out of websocket hardening budgets', () => {
    const service = createService({
      subscriptions: {
        websocket: {
          enabled: true,
          limits: false,
        },
      },
    });

    expect(resolveWebSocketLimits(service)).toBeUndefined();
  });
});
