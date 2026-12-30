import { ensureMetadataSymbol } from '@fluojs/core';
import { Controller, createHandlerMapping, FromBody, Post, RequestDto } from '@fluojs/http';
import { IsNumber, IsString, Min, MinLength, ValidateNested } from '@fluojs/validation';
import { describe, expect, it } from 'vitest';

import { ApiResponse } from './decorators.js';
import { type OpenApiDocument, OpenApiDocumentBuilder, type OpenApiSchemaObject } from './schema-builder.js';

const metadataSymbol = ensureMetadataSymbol();
const classHeaders = [
  ['space', 'class Child '],
  ['newline', 'class\nChild '],
  ['tab', 'class\tChild '],
  ['block comment', 'class/* child */Child '],
  ['line comment', 'class// child\nChild '],
  ['anonymous adjacent brace', 'class'],
] as const;

function resolveSchema(document: OpenApiDocument, schema: OpenApiSchemaObject | undefined): OpenApiSchemaObject {
  expect(schema?.$ref).toMatch(/^#\/components\/schemas\//);
  const target = document.components?.schemas?.[schema?.$ref?.slice('#/components/schemas/'.length) ?? ''];
  if (!target) {
    throw new Error(`Unresolved schema reference: ${schema?.$ref}`);
  }
  return target;
}

describe.each(classHeaders)('OpenAPI nested DTO resolution with %s', (_label, header) => {
  it.each(['direct', 'function', 'arrow'] as const)(
    'build: %s target -> real child constraints in request and model schemas',
    (kind) => {
      class ChildMetadata {
        @FromBody('external_name')
        @IsString()
        @MinLength(2)
        name = '';
      }
      // Runtime source preserves the class keyword boundary instead of compiler-normalized syntax.
      const Target = new Function(`return (${header}{
      constructor() { throw new Error('DTO constructors must not run.'); }
      name = (() => { throw new Error('DTO initializers must not run.'); })();
    });`)() as typeof ChildMetadata;
      Object.defineProperty(Target, metadataSymbol, { value: Reflect.get(ChildMetadata, metadataSymbol) });
      let factoryCalls = 0;
      function classChildFactory() {
        if (new.target) {
          throw new TypeError('Nested factories must be called without new.');
        }
        factoryCalls += 1;
        return Target;
      }
      const dto =
        kind === 'direct'
          ? Target
          : kind === 'function'
            ? classChildFactory
            : () => {
                factoryCalls += 1;
                return Target;
              };
      for (const callable of new Set([Target, dto])) {
        Object.defineProperty(callable, 'toString', {
          value() {
            throw new TypeError('Use intrinsic function source.');
          },
        });
      }
      class ParentDto {
        @FromBody()
        @ValidateNested(dto)
        child?: ChildMetadata;

        @FromBody()
        @ValidateNested(dto, { each: true })
        children?: ChildMetadata[];
      }
      @Controller('/nested')
      class NestedController {
        @Post('/')
        @RequestDto(ParentDto)
        @ApiResponse({ status: 200, type: ParentDto })
        create() {}
      }
      expect(factoryCalls).toBe(0);
      const descriptors = createHandlerMapping([{ controllerToken: NestedController }]).descriptors;

      const document = OpenApiDocumentBuilder.build({
        defaultErrorResponsesPolicy: 'omit',
        descriptors,
        extraModels: [ParentDto],
        title: 'Nested targets',
        version: '1',
      });

      const operation = document.paths['/nested']?.post;
      const request = resolveSchema(document, operation?.requestBody?.content['application/json'].schema);
      const model = resolveSchema(document, operation?.responses['200'].content?.['application/json'].schema);
      for (const [parent, name] of [
        [request, 'external_name'],
        [model, 'name'],
      ] as const) {
        expect(parent.required).toEqual(['child', 'children']);
        expect(parent.properties?.children).toEqual({ items: parent.properties?.child, type: 'array' });
        expect(resolveSchema(document, parent.properties?.child)).toEqual({
          additionalProperties: false,
          properties: { [name]: { minLength: 2, type: 'string' } },
          required: [name],
          type: 'object',
        });
      }
      expect(model).toBe(document.components?.schemas?.ParentDto);
      expect(Object.keys(document.components?.schemas ?? {})).toHaveLength(4);
      expect(document.components?.schemas?.classChildFactory).toBeUndefined();
      if (kind === 'direct') {
        expect(factoryCalls).toBe(0);
      } else {
        expect(factoryCalls).toBeGreaterThan(0);
      }
    },
  );
});

describe('OpenAPI nested target composition', () => {
  it('build: mixed target forms -> deduplicated references and closed standalone schemas', () => {
    class NamedDto {
      @FromBody('external_name')
      @IsString()
      @MinLength(2)
      name = '';
    }
    class RankedDto {
      @FromBody('external_rank')
      @IsNumber()
      @Min(1)
      rank = 0;
    }
    function namedFactory() {
      return NamedDto;
    }
    function rankedFactory() {
      return RankedDto;
    }
    class ParentDto {
      @FromBody()
      @ValidateNested(NamedDto)
      @ValidateNested(namedFactory)
      @ValidateNested(() => NamedDto)
      single = {};

      @FromBody()
      @ValidateNested(NamedDto)
      @ValidateNested(namedFactory)
      @ValidateNested(() => NamedDto)
      @ValidateNested(rankedFactory)
      combined = {};
    }
    @Controller('/composition')
    class CompositionController {
      @Post('/')
      @RequestDto(ParentDto)
      @ApiResponse({ status: 200, type: ParentDto })
      create() {}
    }

    const document = OpenApiDocumentBuilder.build({
      defaultErrorResponsesPolicy: 'omit',
      extraModels: [NamedDto, RankedDto],
      sources: [{ controllerToken: CompositionController }],
      title: 'Composed targets',
      version: '1',
    });

    const operation = document.paths['/composition']?.post;
    const request = resolveSchema(document, operation?.requestBody?.content['application/json'].schema);
    const model = resolveSchema(document, operation?.responses['200'].content?.['application/json'].schema);
    for (const [parent, names] of [
      [request, ['external_name', 'external_rank']],
      [model, ['name', 'rank']],
    ] as const) {
      const single = parent.properties?.single;
      expect(single).toEqual({ $ref: `#/components/schemas/NamedDto${parent === request ? 'Request' : ''}` });
      const combined = parent.properties?.combined;
      expect(combined?.additionalProperties).toBe(false);
      expect(combined?.properties).toEqual({ [names[0]]: {}, [names[1]]: {} });
      expect(combined?.allOf).toEqual(
        names.map((_name, index) => ({
          $ref: `#/components/schemas/${index === 0 ? 'NamedDto' : 'RankedDto'}${parent === request ? 'Request' : ''}NestedTarget`,
        })),
      );
      for (const [index, branch] of (combined?.allOf ?? []).entries()) {
        expect(resolveSchema(document, branch)).toEqual({
          additionalProperties: true,
          properties: {
            [names[index]]: index === 0 ? { minLength: 2, type: 'string' } : { minimum: 1, type: 'number' },
          },
          required: [names[index]],
          type: 'object',
        });
      }
    }
    expect(document.components?.schemas?.NamedDto).toEqual({
      additionalProperties: false,
      properties: { name: { minLength: 2, type: 'string' } },
      required: ['name'],
      type: 'object',
    });
    expect(document.components?.schemas?.RankedDto).toEqual({
      additionalProperties: false,
      properties: { rank: { minimum: 1, type: 'number' } },
      required: ['rank'],
      type: 'object',
    });
    expect(document.components?.schemas?.namedFactory).toBeUndefined();
    expect(document.components?.schemas?.rankedFactory).toBeUndefined();
  });
});
