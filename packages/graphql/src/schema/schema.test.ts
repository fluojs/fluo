import { Container } from '@fluojs/di';
import {
  buildSchema,
  GraphQLBoolean,
  GraphQLError,
  GraphQLFloat,
  GraphQLID,
  GraphQLInt,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLSchema,
  GraphQLString,
  GraphQLUnionType,
  graphql,
} from 'graphql';
import { describe, expect, it, vi } from 'vitest';
import type { ResolverDescriptor } from '../types.js';
import { listOf } from '../types.js';
import { createCodeFirstSchema } from './schema.js';

const deps = {
  GraphQLBoolean,
  GraphQLError,
  GraphQLFloat,
  GraphQLID,
  GraphQLInt,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLSchema,
  GraphQLString,
  GraphQLUnionType,
  buildSchema,
  createGraphQLError: (message: string, options: { extensions?: Record<string, unknown> }) =>
    new GraphQLError(message, options),
};

const fakeContainer = {} as unknown as Container;

function makeDescriptor(
  targetName: string,
  fieldName: string,
  options?: {
    argTypes?: ResolverDescriptor['handlers'][number]['argTypes'];
    argFields?: ResolverDescriptor['handlers'][number]['argFields'];
    nullable?: boolean;
    outputType?: ResolverDescriptor['handlers'][number]['outputType'];
    type?: ResolverDescriptor['handlers'][number]['type'];
  },
): ResolverDescriptor {
  return {
    handlers: [
      {
        argFields: options?.argFields ?? [],
        argTypes: options?.argTypes,
        fieldName,
        methodKey: 'resolve',
        methodName: 'resolve',
        nullable: options?.nullable,
        outputType: options?.outputType,
        parameterBindings: [],
        type: options?.type ?? 'query',
      },
    ],
    moduleName: 'TestModule',
    scope: 'singleton',
    targetName,
    token: Symbol(targetName),
    typeName: 'Query',
  };
}

describe('createCodeFirstSchema – duplicate fieldName detection', () => {
  it('throws when two resolvers register the same query fieldName', () => {
    const descriptors: ResolverDescriptor[] = [makeDescriptor('QueryA', 'user'), makeDescriptor('QueryB', 'user')];

    expect(() => createCodeFirstSchema(deps, fakeContainer, descriptors)).toThrow(
      /field "user" on query type is registered more than once/,
    );
  });

  it('throws when two resolvers register the same mutation fieldName', () => {
    const descriptors: ResolverDescriptor[] = [
      {
        ...makeDescriptor('MutationA', 'createUser'),
        handlers: [
          {
            argFields: [],
            fieldName: 'createUser',
            methodKey: 'exec',
            methodName: 'exec',
            parameterBindings: [],
            type: 'mutation',
          },
        ],
      },
      {
        ...makeDescriptor('MutationB', 'createUser'),
        handlers: [
          {
            argFields: [],
            fieldName: 'createUser',
            methodKey: 'exec',
            methodName: 'exec',
            parameterBindings: [],
            type: 'mutation',
          },
        ],
      },
    ];

    expect(() => createCodeFirstSchema(deps, fakeContainer, descriptors)).toThrow(
      /field "createUser" on mutation type is registered more than once/,
    );
  });

  it('allows distinct fieldNames across multiple resolvers', () => {
    const descriptors: ResolverDescriptor[] = [makeDescriptor('QueryA', 'user'), makeDescriptor('QueryB', 'post')];

    expect(() => createCodeFirstSchema(deps, fakeContainer, descriptors)).not.toThrow();
  });
});

describe('createCodeFirstSchema – root object output foundation', () => {
  it('supports named object output types for query/mutation/subscription fields', () => {
    const payloadType = new GraphQLObjectType({
      fields: {
        status: { type: GraphQLString },
        value: { type: GraphQLInt },
      },
      name: 'RootOperationPayload',
    });

    const schema = createCodeFirstSchema(deps, fakeContainer, [
      makeDescriptor('QueryResolver', 'summary', { outputType: payloadType, type: 'query' }),
      makeDescriptor('MutationResolver', 'updateSummary', { outputType: payloadType, type: 'mutation' }),
      makeDescriptor('SubscriptionResolver', 'summaryStream', { outputType: payloadType, type: 'subscription' }),
    ]);

    const queryOutput = schema.getQueryType()?.getFields().summary?.type;
    const mutationOutput = schema.getMutationType()?.getFields().updateSummary?.type;
    const subscriptionOutput = schema.getSubscriptionType()?.getFields().summaryStream?.type;

    expect('name' in (queryOutput ?? {}) ? (queryOutput as { name: string }).name : undefined).toBe(
      'RootOperationPayload',
    );
    expect('name' in (mutationOutput ?? {}) ? (mutationOutput as { name: string }).name : undefined).toBe(
      'RootOperationPayload',
    );
    expect('name' in (subscriptionOutput ?? {}) ? (subscriptionOutput as { name: string }).name : undefined).toBe(
      'RootOperationPayload',
    );
  });

  it('supports list arg types and list outputs for root operations', () => {
    const payloadType = new GraphQLObjectType({
      fields: {
        status: { type: GraphQLString },
      },
      name: 'ListPayload',
    });

    const schema = createCodeFirstSchema(deps, fakeContainer, [
      makeDescriptor('QueryResolver', 'tags', {
        argFields: [{ argName: 'values', fieldName: 'values' }],
        argTypes: {
          values: listOf('string'),
        },
        outputType: listOf('string'),
        type: 'query',
      }),
      makeDescriptor('MutationResolver', 'updateItems', {
        outputType: listOf(payloadType),
        type: 'mutation',
      }),
      makeDescriptor('SubscriptionResolver', 'itemStream', {
        outputType: listOf(payloadType),
        type: 'subscription',
      }),
    ]);

    const valuesArgType = schema.getQueryType()?.getFields().tags?.args[0]?.type;
    const queryOutput = schema.getQueryType()?.getFields().tags?.type;
    const mutationOutput = schema.getMutationType()?.getFields().updateItems?.type;
    const subscriptionOutput = schema.getSubscriptionType()?.getFields().itemStream?.type;

    expect(valuesArgType instanceof GraphQLList).toBe(true);
    expect(valuesArgType?.toString()).toBe('[String]');

    expect(queryOutput instanceof GraphQLList).toBe(true);
    expect(queryOutput?.toString()).toBe('[String]');

    expect(mutationOutput instanceof GraphQLList).toBe(true);
    expect(mutationOutput?.toString()).toBe('[ListPayload]');

    expect(subscriptionOutput instanceof GraphQLList).toBe(true);
    expect(subscriptionOutput?.toString()).toBe('[ListPayload]');
  });

  it('supports union outputs for query/mutation/subscription and list wrappers', () => {
    const successType = new GraphQLObjectType({
      fields: {
        status: { type: GraphQLString },
        value: { type: GraphQLString },
      },
      name: 'UnionSuccessPayload',
    });
    const errorType = new GraphQLObjectType({
      fields: {
        code: { type: GraphQLString },
        message: { type: GraphQLString },
      },
      name: 'UnionErrorPayload',
    });
    const unionPayloadType = new GraphQLUnionType({
      name: 'RootOperationUnionPayload',
      resolveType: (value) => {
        const candidate = value as { __typename?: string };
        return candidate.__typename;
      },
      types: [successType, errorType],
    });

    const schema = createCodeFirstSchema(deps, fakeContainer, [
      makeDescriptor('QueryResolver', 'result', { outputType: unionPayloadType, type: 'query' }),
      makeDescriptor('MutationResolver', 'updateResult', { outputType: unionPayloadType, type: 'mutation' }),
      makeDescriptor('SubscriptionResolver', 'resultStream', {
        outputType: listOf(unionPayloadType),
        type: 'subscription',
      }),
    ]);

    const queryOutput = schema.getQueryType()?.getFields().result?.type;
    const mutationOutput = schema.getMutationType()?.getFields().updateResult?.type;
    const subscriptionOutput = schema.getSubscriptionType()?.getFields().resultStream?.type;

    expect(queryOutput instanceof GraphQLUnionType).toBe(true);
    expect(queryOutput?.toString()).toBe('RootOperationUnionPayload');

    expect(mutationOutput instanceof GraphQLUnionType).toBe(true);
    expect(mutationOutput?.toString()).toBe('RootOperationUnionPayload');

    expect(subscriptionOutput instanceof GraphQLList).toBe(true);
    expect(subscriptionOutput?.toString()).toBe('[RootOperationUnionPayload]');
  });
});

describe('createCodeFirstSchema – union type resolution', () => {
  const namedType = new GraphQLObjectType({
    fields: { label: { type: GraphQLString } },
    name: 'NamedUnionMember',
  });
  const typedType = new GraphQLObjectType({
    fields: { code: { type: GraphQLString } },
    isTypeOf: (value) => value?.kind === 'typed',
    name: 'TypedUnionMember',
  });

  async function executeResult(value: unknown, resolveType?: GraphQLUnionType['resolveType']) {
    const outputType = new GraphQLUnionType({
      name: 'UnionResult',
      resolveType,
      types: [namedType, typedType],
    });
    const descriptor = makeDescriptor('ResultResolver', 'result', { outputType });
    const container = new Container().register({ provide: descriptor.token, useValue: { resolve: () => value } });
    try {
      const schema = createCodeFirstSchema(deps, container, [descriptor]);
      return await graphql({
        schema,
        source: '{ result { __typename ... on NamedUnionMember { label } ... on TypedUnionMember { code } } }',
      });
    } finally {
      await container.dispose();
    }
  }

  it.each([
    [
      '__typename',
      { __typename: 'NamedUnionMember', label: 'named' },
      { __typename: 'NamedUnionMember', label: 'named' },
    ],
    ['isTypeOf', { kind: 'typed', code: 'typed' }, { __typename: 'TypedUnionMember', code: 'typed' }],
  ])('uses the default union resolver with %s', async (_hint, value, result) => {
    await expect(executeResult(value)).resolves.toEqual({ data: { result } });
  });

  it('prefers an explicit async resolveType over conflicting default hints', async () => {
    const value = { __typename: 'TypedUnionMember', kind: 'typed', code: 'default', label: 'explicit' };
    const resolveType = vi.fn(async () => 'NamedUnionMember');

    await expect(executeResult(value, resolveType)).resolves.toEqual({
      data: { result: { __typename: 'NamedUnionMember', label: 'explicit' } },
    });
    expect(resolveType).toHaveBeenCalledExactlyOnceWith(
      value,
      undefined,
      expect.objectContaining({ fieldName: 'result' }),
      expect.objectContaining({ name: 'UnionResult' }),
    );
  });

  it('returns a GraphQL field error if no union member matches', async () => {
    await expect(executeResult({ label: 'unclassified' })).resolves.toMatchObject({
      data: { result: null },
      errors: [
        {
          message: expect.stringContaining('Abstract type "UnionResult" must resolve to an Object type'),
          path: ['result'],
        },
      ],
    });
  });
});

describe('createCodeFirstSchema – root return nullability', () => {
  const objectType = new GraphQLObjectType({
    fields: { value: { type: GraphQLString } },
    name: 'RequiredRootObject',
  });
  const unionType = new GraphQLUnionType({
    name: 'RequiredRootUnion',
    types: [
      objectType,
      new GraphQLObjectType({
        fields: { value: { type: GraphQLString } },
        name: 'OtherRootObject',
      }),
    ],
  });

  it.each([
    ['query', 'getQueryType'],
    ['mutation', 'getMutationType'],
    ['subscription', 'getSubscriptionType'],
  ] as const)(
    'preserves nullable defaults and wraps required %s roots without changing list items',
    (operation, getRoot) => {
      const schema = createCodeFirstSchema(deps, fakeContainer, [
        makeDescriptor('DefaultResolver', 'defaultString', { type: operation }),
        makeDescriptor('NullableResolver', 'nullableString', { nullable: true, type: operation }),
        makeDescriptor('RequiredResolver', 'requiredString', { nullable: false, type: operation }),
        makeDescriptor('ObjectResolver', 'requiredObject', {
          nullable: false,
          outputType: objectType,
          type: operation,
        }),
        makeDescriptor('UnionResolver', 'requiredUnion', { nullable: false, outputType: unionType, type: operation }),
        makeDescriptor('ListResolver', 'requiredList', {
          nullable: false,
          outputType: listOf(objectType),
          type: operation,
        }),
        makeDescriptor('NullableListResolver', 'nullableList', {
          nullable: true,
          outputType: listOf('string'),
          type: operation,
        }),
      ]);
      const fields = schema[getRoot]()?.getFields();

      expect(fields?.defaultString?.type.toString()).toBe('String');
      expect(fields?.nullableString?.type.toString()).toBe('String');
      expect(fields?.requiredString?.type.toString()).toBe('String!');
      expect(fields?.requiredObject?.type.toString()).toBe('RequiredRootObject!');
      expect(fields?.requiredUnion?.type.toString()).toBe('RequiredRootUnion!');
      expect(fields?.requiredList?.type.toString()).toBe('[RequiredRootObject]!');
      expect(fields?.nullableList?.type.toString()).toBe('[String]');
    },
  );
});
