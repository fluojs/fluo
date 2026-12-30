import { Container } from '@fluojs/di';
import type { CompiledModule } from '@fluojs/runtime';
import { IsBoolean, IsInt, Min, MinLength } from '@fluojs/validation';
import * as graphql from 'graphql';
import { afterAll, describe, expect, it } from 'vitest';

import { Arg, Query, Resolver } from '../decorators.js';
import { discoverResolverDescriptors } from '../discovery.js';
import { createCodeFirstSchema } from '../schema/schema.js';
import type { ResolverHandlerDescriptor } from '../types.js';
import { listOf } from '../types.js';
import { createGraphqlInput, resolveArgScalarType, resolveArgType } from './input-pipeline.js';

class ScalarInput {
  @Arg('count')
  @IsInt()
  count = 0;

  @Arg('enabled')
  @IsBoolean()
  enabled = false;
}

class TextInput {
  @Arg('value')
  @MinLength(3)
  value = '';
}

function createHandlerDescriptor(inputClass: Function): ResolverHandlerDescriptor {
  return {
    argFields: [
      { argName: 'count', fieldName: 'count' },
      { argName: 'enabled', fieldName: 'enabled' },
      { argName: 'value', fieldName: 'value' },
    ],
    fieldName: 'noop',
    inputClass,
    methodKey: 'noop',
    methodName: 'noop',
    parameterBindings: [],
    type: 'query',
  };
}

describe('graphql input pipeline helpers', () => {
  it('infers scalar types from dto metadata', () => {
    const scalarHandler = createHandlerDescriptor(ScalarInput);

    expect(resolveArgScalarType(scalarHandler, 'count')).toBe('int');
    expect(resolveArgScalarType(scalarHandler, 'enabled')).toBe('boolean');
  });

  it('validates dto input before resolver invocation', async () => {
    await expect(
      createGraphqlInput(TextInput, { value: 'ab' }, [{ argName: 'value', fieldName: 'value' }]),
    ).rejects.toThrow('Validation failed.');
  });

  it('resolves explicit list arg types from decorator metadata', () => {
    const handler = createHandlerDescriptor(ScalarInput);
    handler.argTypes = {
      value: listOf('string'),
    };

    expect(resolveArgType(handler, 'value')).toEqual(listOf('string'));
  });

  it.each([
    { argFields: [], mapping: 'implicit' },
    {
      argFields: [
        { argName: 'unsafe', fieldName: '__proto__' },
        { argName: 'value', fieldName: 'value' },
      ],
      mapping: 'explicit',
    },
  ])('skips unsafe keys when materializing DTO input with $mapping mapping', async ({ argFields }) => {
    class UnsafeInput {
      value = 'safe';
    }

    const maliciousArgs = Object.create(null) as Record<string, unknown>;
    maliciousArgs.__proto__ = {
      polluted: true,
    };
    maliciousArgs.unsafe = maliciousArgs.__proto__;
    maliciousArgs.value = 'updated';

    const input = (await createGraphqlInput(UnsafeInput, maliciousArgs, argFields)) as UnsafeInput & {
      polluted?: boolean;
    };

    expect(input.value).toBe('updated');
    expect(Object.getPrototypeOf(input)).toBe(UnsafeInput.prototype);
    expect(input.polluted).toBeUndefined();
  });
});

describe('symbol-keyed GraphQL DTO arguments', () => {
  const countKey = Symbol('count');

  class CountInput {
    @Arg('symbolCount')
    @IsInt()
    @Min(3)
    [countKey] = 9;

    @Arg('stringCount')
    @IsInt()
    @Min(3)
    count = 9;
  }

  @Resolver()
  class CountResolver {
    @Query({ input: CountInput, outputType: 'int' })
    count(input: CountInput): number {
      return input[countKey] + input.count;
    }
  }

  const compiledModule: CompiledModule = {
    accessibleTokens: new Set([CountResolver]),
    definition: { providers: [CountResolver] },
    exportedTokens: new Set(),
    importedExportedTokens: new Set(),
    providerTokens: new Set([CountResolver]),
    type: class CountModule {},
  };
  const container = new Container().register(CountResolver);
  const descriptors = discoverResolverDescriptors([compiledModule], {}, container);
  const argFields = descriptors.flatMap((descriptor) => descriptor.handlers.flatMap((handler) => handler.argFields));

  afterAll(() => container.dispose());

  it('exposes only the explicit names with matching Int argument types', async () => {
    const schema = createCodeFirstSchema(
      {
        ...graphql,
        createGraphQLError: (message, options) => new graphql.GraphQLError(message, options),
      },
      container,
      descriptors,
    );

    const args = schema.getQueryType()?.getFields().count?.args;
    expect(args?.map(({ name, type }) => [name, type])).toEqual([
      ['symbolCount', graphql.GraphQLInt],
      ['stringCount', graphql.GraphQLInt],
    ]);
    await expect(graphql.graphql({ schema, source: '{ count(symbolCount: 5, stringCount: 6) }' })).resolves.toEqual({
      data: { count: 11 },
    });
  });

  it('writes input values to the real DTO keys without creating a stringified symbol property', async () => {
    const input = await createGraphqlInput(CountInput, { stringCount: 6, symbolCount: 5 }, argFields);

    expect(input).toBeInstanceOf(CountInput);
    expect((input as CountInput)[countKey]).toBe(5);
    expect((input as CountInput).count).toBe(6);
    expect(Object.hasOwn(input as CountInput, String(countKey))).toBe(false);
  });

  it.each([
    { args: { stringCount: 6, symbolCount: 2 }, field: String(countKey) },
    { args: { stringCount: 2, symbolCount: 5 }, field: 'count' },
  ])('reports the same minimum error for $field', async ({ args, field }) => {
    await expect(createGraphqlInput(CountInput, args, argFields)).rejects.toMatchObject({
      issues: [expect.objectContaining({ code: 'MIN', field })],
      message: 'Validation failed.',
    });
  });

  it('rejects a symbol field without an explicit GraphQL argument name', () => {
    expect(() => {
      class UnnamedInput {
        @Arg(' ')
        [countKey] = 0;
      }

      return UnnamedInput;
    }).toThrow('@Arg() requires an explicit GraphQL argument name for symbol fields.');
  });
});
