import { Controller, createHandlerMapping, Post } from '@fluojs/http';
import { ArrayMaxSize, Max, Min, MinLength } from '@fluojs/validation';
import { describe, expect, it } from 'vitest';

import { ApiBody, ApiQuery, ApiResponse } from './decorators.js';
import { OpenApiDocumentBuilder } from './schema-builder.js';

describe('OpenAPI 3.1 exclusive bounds', () => {
  it('preserves finite numeric exclusive bounds through decorator content and responses', () => {
    @Controller('/bounds')
    class BoundsController {
      @ApiQuery('cursor', { schema: { exclusiveMinimum: 0, type: 'integer' } })
      @ApiBody({
        content: {
          'application/json': {
            schema: { properties: { ratio: { exclusiveMaximum: 1, type: 'number' } }, type: 'object' },
          },
        },
      })
      @ApiResponse({
        schema: { properties: { score: { exclusiveMinimum: -1, type: 'number' } }, type: 'object' },
        status: 200,
      })
      @Post('/')
      create() {}
    }

    const document = OpenApiDocumentBuilder.build({
      defaultErrorResponsesPolicy: 'omit',
      descriptors: createHandlerMapping([{ controllerToken: BoundsController }]).descriptors,
      title: 'Bounds API',
      version: '1.0.0',
    });

    expect(document.paths['/bounds']?.post?.parameters?.[0]?.schema).toEqual({ exclusiveMinimum: 0, type: 'integer' });
    expect(document.paths['/bounds']?.post?.requestBody?.content['application/json']?.schema).toEqual({
      properties: { ratio: { exclusiveMaximum: 1, type: 'number' } },
      type: 'object',
    });
    expect(document.paths['/bounds']?.post?.responses['200']?.content?.['application/json']?.schema).toEqual({
      properties: { score: { exclusiveMinimum: -1, type: 'number' } },
      type: 'object',
    });
  });

  it.each([NaN, Infinity, -Infinity])('rejects a non-finite inclusive bound (%s) after transform', (value) => {
    expect(() =>
      OpenApiDocumentBuilder.build({
        documentTransform: (document) => ({
          ...document,
          components: { schemas: { Invalid: { items: { minimum: value, type: 'number' }, type: 'array' } } },
        }),
        title: 'Bounds API',
        version: '1',
      }),
    ).toThrowError(/minimum must be a finite number/);
  });

  it.each([NaN, Infinity, -Infinity])('rejects non-finite generated numeric bounds (%s)', (value) => {
    class InvalidDto {
      @Min(value)
      @Min(0)
      @Max(0)
      score = 0;
    }

    expect(() =>
      OpenApiDocumentBuilder.build({
        extraModels: [InvalidDto],
        title: 'Invalid DTO',
        version: '1',
      }),
    ).toThrowError(/minimum must be a finite number/);
  });

  it.each([NaN, Infinity, -Infinity, -1, 1.5])('rejects unrepresentable generated length bounds (%s)', (value) => {
    class InvalidDto {
      @MinLength(value)
      @MinLength(2)
      text = '';
    }

    expect(() =>
      OpenApiDocumentBuilder.build({
        extraModels: [InvalidDto],
        title: 'Invalid DTO',
        version: '1',
      }),
    ).toThrowError(/minLength must be a non-negative integer/);
  });

  it.each([NaN, Infinity, -Infinity, -1, 1.5])('rejects unrepresentable generated array size bounds (%s)', (value) => {
    class InvalidDto {
      @ArrayMaxSize(value)
      @ArrayMaxSize(2)
      items = [];
    }

    expect(() =>
      OpenApiDocumentBuilder.build({
        extraModels: [InvalidDto],
        title: 'Invalid DTO',
        version: '1',
      }),
    ).toThrowError(/maxItems must be a non-negative integer/);
  });

  it.each([NaN, Infinity, -Infinity])('rejects invalid request and response boundaries (%s)', (value) => {
    @Controller('/invalid-request')
    class RequestController {
      @ApiBody({ content: { 'application/json': { schema: { maximum: value, type: 'number' } } } })
      @Post('/')
      create() {}
    }

    @Controller('/invalid-response')
    class ResponseController {
      @ApiResponse({ status: 200, schema: { exclusiveMaximum: value, type: 'number' } })
      @Post('/')
      create() {}
    }

    expect(() =>
      OpenApiDocumentBuilder.build({
        sources: [{ controllerToken: RequestController }],
        title: 'Invalid Request',
        version: '1',
      }),
    ).toThrowError(/requestBody.*maximum must be a finite number/);
    expect(() =>
      OpenApiDocumentBuilder.build({
        sources: [{ controllerToken: ResponseController }],
        title: 'Invalid Response',
        version: '1',
      }),
    ).toThrowError(/responses.*exclusiveMaximum must be a finite number/);
  });

  it('rejects boolean exclusive bounds injected by an untyped transform', () => {
    expect(() =>
      OpenApiDocumentBuilder.build({
        defaultErrorResponsesPolicy: 'omit',
        documentTransform: (document) =>
          ({
            ...document,
            components: { schemas: { Legacy: { exclusiveMinimum: true, type: 'number' } } },
          }) as unknown as typeof document,
        title: 'Legacy Bounds API',
        version: '1.0.0',
      }),
    ).toThrowError(/boolean exclusiveMinimum/i);
  });
});
