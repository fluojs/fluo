import { beforeAll, describe, expect, expectTypeOf, it, vi } from 'vitest';

import type { GraphqlAsyncModuleOptions, GraphqlWebSocketLimitsOptions } from './index.js';

let graphqlPublicApi: typeof import('./index.js');

vi.doMock('node:async_hooks', () => {
  throw new Error('Root @fluojs/graphql imports must not load node:async_hooks.');
});
vi.doMock('node:module', () => {
  throw new Error('Root @fluojs/graphql imports must not load node:module before bootstrap.');
});
vi.doMock('graphql-ws', () => {
  throw new Error('Root @fluojs/graphql imports must not load graphql-ws until websocket transport is enabled.');
});
vi.doMock('graphql-ws/lib/use/ws', () => {
  throw new Error('Root @fluojs/graphql imports must not load graphql-ws/ws until websocket transport is enabled.');
});
vi.doMock('ws', () => {
  throw new Error('Root @fluojs/graphql imports must not load ws until websocket transport is enabled.');
});

beforeAll(async () => {
  graphqlPublicApi = await import('./index.js');
});

describe('@fluojs/graphql public API surface', () => {
  it('exports the documented websocket limits configuration type', () => {
    type GivenDocumentedWebSocketLimits = {
      maxConnections?: number;
      maxOperationsPerConnection?: number;
      maxPayloadBytes?: number;
    };

    expectTypeOf<GraphqlWebSocketLimitsOptions>().toEqualTypeOf<GivenDocumentedWebSocketLimits>();
  });

  it('imports and registers GraphqlModule without loading Node module or websocket dependencies', () => {
    expect(graphqlPublicApi.GraphqlModule.forRoot()).toBeTypeOf('function');
  });

  it('keeps documented supported root-barrel exports', () => {
    expect(graphqlPublicApi).toHaveProperty('Arg');
    expect(graphqlPublicApi).toHaveProperty('Query');
    expect(graphqlPublicApi).toHaveProperty('Mutation');
    expect(graphqlPublicApi).toHaveProperty('Subscription');
    expect(graphqlPublicApi).toHaveProperty('Resolver');
    expect(graphqlPublicApi).toHaveProperty('FieldResolver');
    expect(graphqlPublicApi).toHaveProperty('Args');
    expect(graphqlPublicApi).toHaveProperty('Parent');
    expect(graphqlPublicApi).toHaveProperty('Context');
    expect(graphqlPublicApi).toHaveProperty('GraphqlModule');
    expect(graphqlPublicApi).toHaveProperty('OperationScopedDataLoader');
    expect(graphqlPublicApi).toHaveProperty('createDataLoaderMap');
    expect(graphqlPublicApi).toHaveProperty('getRequestScopedDataLoader');
    expect(graphqlPublicApi).toHaveProperty('createRequestScopedDataLoaderFactory');
    expect(graphqlPublicApi).toHaveProperty('listOf');
    expect(graphqlPublicApi).toHaveProperty('isGraphqlListTypeRef');
  });

  it('exports the injected async registration API and options type', () => {
    expect(graphqlPublicApi.GraphqlModule).toHaveProperty('forRoot');
    expect(graphqlPublicApi.GraphqlModule).toHaveProperty('forRootAsync');
    expectTypeOf<GraphqlAsyncModuleOptions['useFactory']>().toBeFunction();
  });

  it('keeps low-level registration helpers out of the documented root barrel', () => {
    expect(graphqlPublicApi).not.toHaveProperty('createGraphqlProviders');
  });

  it('does not expose internal metadata, lifecycle, or descriptor internals', () => {
    expect(graphqlPublicApi).not.toHaveProperty('createGraphqlModule');
    expect(graphqlPublicApi).not.toHaveProperty('createDataLoader');
    expect(graphqlPublicApi).not.toHaveProperty('DataLoader');
    expect(graphqlPublicApi).not.toHaveProperty('GRAPHQL_MODULE_OPTIONS');
    expect(graphqlPublicApi).not.toHaveProperty('GRAPHQL_LIFECYCLE_SERVICE');
    expect(graphqlPublicApi).not.toHaveProperty('defineResolverMetadata');
    expect(graphqlPublicApi).not.toHaveProperty('getResolverMetadata');
    expect(graphqlPublicApi).not.toHaveProperty('defineResolverHandlerMetadata');
    expect(graphqlPublicApi).not.toHaveProperty('getResolverHandlerMetadata');
    expect(graphqlPublicApi).not.toHaveProperty('getResolverHandlerMetadataEntries');
    expect(graphqlPublicApi).not.toHaveProperty('defineArgFieldMetadata');
    expect(graphqlPublicApi).not.toHaveProperty('getArgFieldMetadata');
    expect(graphqlPublicApi).not.toHaveProperty('getArgFieldMetadataEntries');
    expect(graphqlPublicApi).not.toHaveProperty('resolverMetadataSymbol');
    expect(graphqlPublicApi).not.toHaveProperty('handlerMetadataSymbol');
    expect(graphqlPublicApi).not.toHaveProperty('argMetadataSymbol');
    expect(graphqlPublicApi).not.toHaveProperty('GraphqlEndpointController');
    expect(graphqlPublicApi).not.toHaveProperty('GraphqlLifecycleService');
    expect(graphqlPublicApi).not.toHaveProperty('GRAPHQL_OPERATION_CONTAINER');
    expect(graphqlPublicApi).not.toHaveProperty('GRAPHQL_REQUEST_SCOPED_LOADER_CACHE');
    expect(graphqlPublicApi).not.toHaveProperty('ResolverDescriptor');
    expect(graphqlPublicApi).not.toHaveProperty('ResolverHandlerDescriptor');
  });
});
