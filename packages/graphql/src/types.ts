import type {
  ForwardRefToken,
  InjectionToken,
  MaybePromise,
  MetadataPropertyKey,
  OptionalInjectToken,
  Token,
} from '@fluojs/core';
import type { Container } from '@fluojs/di';
import type { FrameworkRequest, Principal } from '@fluojs/http';
import type { GraphQLObjectType, GraphQLSchema, GraphQLUnionType } from 'graphql';

/**
 * GraphQL context key that stores the per-operation DI container.
 *
 * Resolvers can use this symbol indirectly through framework helpers when they
 * need request-scoped provider resolution inside one GraphQL operation.
 */
export const GRAPHQL_OPERATION_CONTAINER = Symbol.for('fluo.graphql.operation.container');

/**
 * GraphQL context key that stores the per-operation DataLoader cache.
 *
 * `OperationScopedDataLoader.create(...)` and related helpers use this cache so singleton
 * resolvers still get loader isolation per GraphQL operation.
 */
export const GRAPHQL_REQUEST_SCOPED_LOADER_CACHE = Symbol.for('fluo.graphql.request_scoped_loader_cache');

/**
 * Minimal request information exposed to GraphQL context factories.
 */
export interface GraphqlRequestContext {
  request: FrameworkRequest;
  connectionParams?: Record<string, unknown>;
  principal?: Principal;
  socket?: unknown;
}

/**
 * Mutable GraphQL execution context shared across resolvers for one operation.
 *
 * @remarks
 * This context always includes the underlying Fluo request and may carry the
 * operation DI container, request-scoped DataLoader cache, subscription socket,
 * and user-defined values returned from `GraphqlModule.forRoot({ context })`.
 */
export interface GraphQLContext {
  request: FrameworkRequest;
  connectionParams?: Record<string, unknown>;
  principal?: Principal;
  [GRAPHQL_OPERATION_CONTAINER]?: Container;
  [GRAPHQL_REQUEST_SCOPED_LOADER_CACHE]?: Map<string | symbol, unknown>;
  [key: string]: unknown;
  socket?: unknown;
}

/**
 * Budget settings applied to the optional GraphQL websocket transport.
 */
export interface GraphqlWebSocketLimitsOptions {
  /**
   * Maximum number of concurrently connected websocket clients.
   *
   * Set to `false` through `subscriptions.websocket.limits = false` to opt out of
   * the built-in connection budget entirely.
   */
  maxConnections?: number;
  /**
   * Maximum websocket frame payload size accepted from one client, in bytes.
   */
  maxPayloadBytes?: number;
  /**
   * Maximum number of active GraphQL operations allowed on one websocket connection.
   */
  maxOperationsPerConnection?: number;
}

/**
 * WebSocket-specific subscription settings for `GraphqlModule`.
 */
export interface GraphqlWebSocketSubscriptionsOptions {
  connectionInitWaitTimeoutMs?: number;
  enabled?: boolean;
  keepAliveMs?: number;
  /**
   * Configures built-in websocket hardening budgets for connection count,
   * payload size, and concurrent operations.
   *
   * Pass `false` to disable these websocket-specific guardrails and preserve
   * legacy unbounded transport behavior.
   */
  limits?: GraphqlWebSocketLimitsOptions | false;
}

/**
 * Subscription transport settings for the GraphQL runtime.
 */
export interface GraphqlSubscriptionsOptions {
  websocket?: GraphqlWebSocketSubscriptionsOptions;
}

/**
 * Per-request validation budgets enforced before GraphQL execution begins.
 */
export interface GraphqlRequestLimitsOptions {
  maxComplexity?: number;
  maxCost?: number;
  maxDepth?: number;
}

/**
 * Resolver-level metadata captured by `@Resolver(...)`.
 */
export interface ResolverMetadata {
  typeName: string;
}

/**
 * Supported GraphQL root-operation and object-field handler categories.
 */
export type ResolverHandlerType = 'query' | 'mutation' | 'subscription' | 'field';

/**
 * Explicit source kinds that can be bound to object field-resolver parameters.
 */
export type FieldResolverParameterKind = 'parent' | 'context' | 'input';

/**
 * Describes one positional parameter binding for an object field resolver.
 */
export interface FieldResolverParameterBindingMetadata {
  index: number;
  kind: FieldResolverParameterKind;
}

/**
 * Scalar names supported by the code-first schema helpers.
 */
export type GraphqlScalarTypeName = 'string' | 'int' | 'float' | 'boolean' | 'id';

/**
 * Wrapper used by `listOf(...)` to describe GraphQL list output or argument types.
 */
export interface GraphqlListTypeRef<TType> {
  kind: 'list';
  ofType: TType;
}

/**
 * Wrap a scalar or root output type reference as a GraphQL list type.
 *
 * @typeParam TType Item type carried by the list wrapper.
 * @param ofType Scalar or object type reference for each list entry.
 * @returns A lightweight marker object understood by the GraphQL schema builder.
 *
 * @example
 * ```ts
 * @Query({ outputType: listOf('string') })
 * listTags() {
 *   return ['framework', 'typescript'];
 * }
 * ```
 */
export function listOf<TType>(ofType: TType): GraphqlListTypeRef<TType> {
  return {
    kind: 'list',
    ofType,
  };
}

/**
 * Check whether a value is a `listOf(...)` wrapper understood by the schema builder.
 *
 * @param value Unknown value to inspect.
 * @returns `true` when the value is a GraphQL list type wrapper.
 */
export function isGraphqlListTypeRef(value: unknown): value is GraphqlListTypeRef<unknown> {
  if (value === null || typeof value !== 'object') {
    return false;
  }

  const candidate = value as { kind?: unknown; ofType?: unknown };
  return candidate.kind === 'list' && 'ofType' in candidate;
}

/**
 * Supported argument type references for resolver parameters.
 */
export type GraphqlArgType = GraphqlScalarTypeName | GraphqlListTypeRef<GraphqlScalarTypeName>;

/**
 * Named output types allowed at the root query, mutation, and subscription level.
 */
export type GraphqlRootOutputNamedType = GraphqlScalarTypeName | GraphQLObjectType | GraphQLUnionType;

/**
 * Root output type references accepted by resolver metadata.
 */
export type GraphqlRootOutputType = GraphqlRootOutputNamedType | GraphqlListTypeRef<GraphqlRootOutputNamedType>;

/**
 * Operation-level metadata captured from `@Query(...)`, `@Mutation(...)`, and `@Subscription(...)`.
 */
export interface ResolverHandlerMetadata {
  type: ResolverHandlerType;
  fieldName?: string;
  inputClass?: Function;
  argTypes?: Record<string, GraphqlArgType>;
  outputType?: GraphqlRootOutputType;
  nullable?: boolean;
}

/**
 * Describes how one method parameter maps to a named GraphQL argument.
 */
export interface ArgFieldMetadata {
  argName: string;
  fieldName: string;
}

/**
 * Normalized resolver method descriptor used during schema discovery.
 */
export interface ResolverHandlerDescriptor {
  type: ResolverHandlerType;
  methodKey: MetadataPropertyKey;
  methodName: string;
  fieldName: string;
  inputClass?: Function;
  argFields: Array<ArgFieldMetadata & { propertyKey?: symbol }>;
  argTypes?: Record<string, GraphqlArgType>;
  outputType?: GraphqlRootOutputType;
  nullable?: boolean;
  parameterBindings: FieldResolverParameterBindingMetadata[];
}

/**
 * Fully discovered resolver descriptor used by the GraphQL runtime.
 */
export interface ResolverDescriptor {
  typeName: string;
  handlers: ResolverHandlerDescriptor[];
  token: Token;
  targetName: string;
  moduleName: string;
  scope: 'singleton' | 'request' | 'transient';
}

/**
 * Public options for `GraphqlModule.forRoot(...)`.
 *
 * @remarks
 * Keep README examples for end-to-end module wiring. Source hover docs here are
 * meant to clarify how each option shapes the per-request execution pipeline.
 */
export interface GraphqlModuleOptions {
  /**
   * Provide a prebuilt executable `GraphQLSchema` when you want to own schema assembly yourself.
   */
  schema?: GraphQLSchema;
  resolvers?: Function[];
  context?: (ctx: GraphqlRequestContext) => Record<string, unknown>;
  graphiql?: boolean;
  /**
   * Enables schema introspection queries.
   *
   * When omitted, introspection remains disabled unless `graphiql` is explicitly enabled.
   */
  introspection?: boolean;
  /**
   * Configures built-in request budgets for document depth, field complexity, and aggregate query cost.
   *
   * Pass `false` to disable these guardrails and preserve legacy unbounded behavior.
   */
  limits?: GraphqlRequestLimitsOptions | false;
  plugins?: unknown[];
  subscriptions?: GraphqlSubscriptionsOptions;
}

type GraphqlAsyncFactoryDependencies<TTokens extends readonly InjectionToken[]> = {
  -readonly [Index in keyof TTokens]: TTokens[Index] extends OptionalInjectToken<infer TDependency>
    ? TDependency | undefined
    : TTokens[Index] extends ForwardRefToken<infer TDependency>
      ? TDependency
      : TTokens[Index] extends Token<infer TDependency>
        ? TDependency
        : never;
};

/**
 * Configures GraphQL registration through explicitly injected application dependencies.
 *
 * Only `inject` and `useFactory` are supported. NestJS-style `imports`, `useClass`,
 * `useExisting`, and implicit provider discovery are intentionally unavailable.
 *
 * @typeParam TTokens Tuple of injection tokens whose resolved values are passed
 * to `useFactory` in the same order. Optional tokens resolve as `T | undefined`.
 */
export interface GraphqlAsyncModuleOptions<
  TTokens extends readonly InjectionToken[] = readonly InjectionToken[],
> {
  /**
   * Application-graph tokens whose resolved values are passed to `useFactory` in order.
   */
  inject?: TTokens;
  /**
   * Resolves the GraphQL module options from the explicitly injected dependency values.
   */
  useFactory: (
    ...dependencies: GraphqlAsyncFactoryDependencies<TTokens>
  ) => MaybePromise<GraphqlModuleOptions>;
}
