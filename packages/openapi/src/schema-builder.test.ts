import {
  Controller,
  createHandlerMapping,
  FromBody,
  FromCookie,
  FromHeader,
  FromPath,
  FromQuery,
  Get,
  HttpCode,
  Optional,
  Post,
  Produces,
  RequestDto,
} from '@fluojs/http';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayNotEmpty,
  DefaultValidator,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from '@fluojs/validation';
import { IntersectionType } from '@fluojs/validation/mapped-types';
import { describe, expect, it } from 'vitest';

import {
  ApiBearerAuth,
  ApiBody,
  ApiCookie,
  ApiExcludeEndpoint,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTag,
} from './decorators.js';
import { type OpenApiDocument, OpenApiDocumentBuilder, type OpenApiSchemaObject } from './schema-builder.js';

const buildOpenApiDocument = OpenApiDocumentBuilder.build.bind(OpenApiDocumentBuilder);

// Evaluate the JSON Schema keywords used by the composition fixtures, including
// object closure at each allOf branch rather than merging branch properties.
function acceptsSchema(document: OpenApiDocument, schema: OpenApiSchemaObject, value: unknown): boolean {
  for (const keyword of Object.keys(schema)) {
    if (
      ![
        '$ref',
        'type',
        'allOf',
        'properties',
        'required',
        'additionalProperties',
        'items',
        'minLength',
        'minimum',
        'maximum',
      ].includes(keyword)
    ) {
      throw new Error(`Unsupported fixture schema keyword: ${keyword}`);
    }
  }
  if (schema.$ref) {
    const target = document.components?.schemas?.[schema.$ref.slice('#/components/schemas/'.length)];
    if (!target) {
      throw new Error(`Unresolved schema reference: ${schema.$ref}`);
    }
    if (!acceptsSchema(document, target, value)) {
      return false;
    }
  }
  if (schema.allOf?.some((branch) => !acceptsSchema(document, branch, value))) {
    return false;
  }
  if (schema.type === 'object' && (typeof value !== 'object' || value === null || Array.isArray(value))) {
    return false;
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const properties = schema.properties ?? {};
    if (schema.required?.some((name) => !Object.hasOwn(value, name))) {
      return false;
    }
    for (const [name, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, name)) {
        if (!acceptsSchema(document, properties[name], item)) {
          return false;
        }
      } else if (schema.additionalProperties === false) {
        return false;
      }
    }
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value) || value.some((item) => !acceptsSchema(document, schema.items ?? {}, item))) {
      return false;
    }
  } else if (schema.type === 'string') {
    if (typeof value !== 'string' || (schema.minLength !== undefined && value.length < schema.minLength)) {
      return false;
    }
  } else if (schema.type === 'number' || schema.type === 'integer') {
    if (
      typeof value !== 'number' ||
      (schema.type === 'integer' && !Number.isInteger(value)) ||
      (schema.minimum !== undefined && value < schema.minimum) ||
      (schema.maximum !== undefined && value > schema.maximum)
    ) {
      return false;
    }
  } else if (schema.type !== undefined && schema.type !== 'object') {
    throw new Error(`Unsupported fixture schema type: ${String(schema.type)}`);
  }
  return true;
}

describe('buildOpenApiDocument', () => {
  it('projects constraint-only fields and combines enum with integer bounds', () => {
    class BoundsDto {
      @Min(-5)
      @Min(-2)
      @Max(0)
      numeric = 0;

      @Length(0, 8)
      @MaxLength(4)
      text = '';

      @ArrayMinSize(0)
      @ArrayMaxSize(2)
      list = [];

      @ArrayNotEmpty()
      nonempty = [];

      @IsInt()
      @Min(0)
      @IsIn([0, 1])
      count = 0;
    }

    const document = buildOpenApiDocument({ extraModels: [BoundsDto], title: 'Bounds', version: '1' });
    expect(document.components?.schemas?.BoundsDto?.properties).toEqual({
      numeric: { type: 'number', minimum: -2, maximum: 0 },
      text: { type: 'string', minLength: 0, maxLength: 4 },
      list: { type: 'array', items: {}, minItems: 0, maxItems: 2 },
      nonempty: { type: 'array', items: {}, minItems: 1 },
      count: { type: 'integer', enum: [0, 1], minimum: 0 },
    });
  });

  it('preserves null and mixed JSON primitive enum values', () => {
    class EnumDto {
      @IsIn([null])
      @IsString()
      nothing = null;

      @IsEnum([null, 'yes', 0, false])
      mixed: unknown = null;

      @IsArray()
      @IsIn([null], { each: true })
      items = [];

      @IsArray()
      @IsEnum([null, 'yes', 0, false], { each: true })
      mixedItems = [];
    }

    const document = buildOpenApiDocument({ extraModels: [EnumDto], title: 'Enum', version: '1' });
    expect(document.components?.schemas?.EnumDto?.properties).toEqual({
      nothing: { type: 'null', enum: [null] },
      mixed: { enum: [null, 'yes', 0, false] },
      items: { type: 'array', items: { type: 'null', enum: [null] } },
      mixedItems: { type: 'array', items: { enum: [null, 'yes', 0, false] } },
    });
  });

  it('intersects nullable item enums with each rules that reject null at runtime', async () => {
    class ScoresDto {
      @IsArray()
      @Min(0, { each: true })
      @IsIn([0, 1, null], { each: true })
      scores = [];
    }
    class NamesDto {
      @IsArray()
      @IsString({ each: true })
      @IsIn([null], { each: true })
      names = [];
    }

    const validator = new DefaultValidator();
    await expect(validator.validate({ scores: [0, 1] }, ScoresDto)).resolves.toBeUndefined();
    await expect(validator.validate({ scores: [null] }, ScoresDto)).rejects.toMatchObject({
      issues: [expect.objectContaining({ code: 'MIN' })],
    });
    await expect(validator.validate({ names: [null] }, NamesDto)).rejects.toMatchObject({
      issues: [expect.objectContaining({ code: 'INVALID_STRING' })],
    });

    const document = buildOpenApiDocument({
      extraModels: [ScoresDto, NamesDto],
      title: 'Constrained items',
      version: '1',
    });
    expect(document.components?.schemas?.ScoresDto?.properties?.scores?.items).toEqual({
      type: 'number',
      minimum: 0,
      enum: [0, 1],
    });
    expect(document.components?.schemas?.NamesDto?.properties?.names?.items).toEqual({ not: {} });
  });

  it('projects repeated item constraints independently from outer array size', () => {
    class ItemsDto {
      @IsArray()
      @IsBoolean({ each: true })
      flags = [];

      @ArrayMinSize(1)
      @IsInt({ each: true })
      @Min(-3, { each: true })
      @Min(0, { each: true })
      @Max(4, { each: true })
      numbers = [];

      @IsArray()
      @Length(0, 8, { each: true })
      @MaxLength(3, { each: true })
      texts = [];

      @IsArray()
      @Min(0, { each: true })
      @IsIn([0, 1, null], { each: true })
      enumNumbers = [];
    }

    const document = buildOpenApiDocument({ extraModels: [ItemsDto], title: 'Items', version: '1' });
    expect(document.components?.schemas?.ItemsDto?.properties).toEqual({
      flags: { type: 'array', items: { type: 'boolean' } },
      numbers: { type: 'array', minItems: 1, items: { type: 'integer', minimum: 0, maximum: 4 } },
      texts: { type: 'array', items: { type: 'string', minLength: 0, maxLength: 3 } },
      enumNumbers: { type: 'array', items: { type: 'number', minimum: 0, enum: [0, 1] } },
    });
  });

  it('shares projection between body source keys, parameters and explicitly referenced DTOs', () => {
    class ProjectionDto {
      @FromBody('wire_count')
      @Min(-1)
      @Max(0)
      count = 0;

      @FromQuery('names')
      @ArrayMinSize(1)
      @MinLength(2, { each: true })
      names: string[] = [];
    }

    @Controller('/projection')
    class ProjectionController {
      @RequestDto(ProjectionDto)
      @ApiResponse({ status: 200, type: ProjectionDto })
      @Post('/')
      create() {}
    }

    const document = buildOpenApiDocument({
      sources: [{ controllerToken: ProjectionController }],
      extraModels: [ProjectionDto],
      title: 'Projection',
      version: '1',
    });
    const operation = document.paths['/projection']?.post;
    const numeric = { minimum: -1, maximum: 0, type: 'number' };
    const names = { type: 'array', minItems: 1, items: { type: 'string', minLength: 2 } };
    expect(operation?.requestBody?.content['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/ProjectionDtoRequestBody',
    });
    expect(document.components?.schemas?.ProjectionDtoRequestBody?.properties).toEqual({ wire_count: numeric });
    expect(document.components?.schemas?.ProjectionDtoRequestBody?.required).toEqual(['wire_count']);
    expect(operation?.parameters).toEqual([{ name: 'names', in: 'query', required: true, schema: names }]);
    expect(operation?.responses['200']?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/ProjectionDto',
    });
    expect(document.components?.schemas?.ProjectionDto?.properties).toEqual({ count: numeric, names });
  });

  it('includes file validation failures without requiring a source on every error detail', () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload() {}
    }

    const document = buildOpenApiDocument({
      descriptors: createHandlerMapping([{ controllerToken: UploadController }]).descriptors,
      title: 'Upload API',
      version: '1.0.0',
    });

    const detail = document.components?.schemas?.ErrorResponse?.properties?.error?.properties?.details?.items;
    expect(detail?.properties?.source).toEqual({
      type: 'string',
      enum: ['path', 'query', 'header', 'cookie', 'body', 'files'],
    });
    expect(detail?.required).toEqual(['code', 'message']);
  });

  it.each([
    { source: 'query', bind: FromQuery },
    { source: 'header', bind: FromHeader },
    { source: 'path', bind: FromPath },
    { source: 'cookie', bind: FromCookie },
  ] as const)('projects nested $source parameters without creating model components', ({ source, bind }) => {
    class NamedChild {
      @IsString()
      name = '';
    }

    class RankedChild {
      @IsInt()
      rank = 1;
    }

    class Parameters {
      @bind('single_alias')
      @Optional()
      @IsOptional()
      @ValidateNested(() => NamedChild)
      single?: NamedChild;

      @bind('validation_only_optional_alias')
      @IsOptional()
      @ValidateNested(() => NamedChild)
      validationOnlyOptional?: NamedChild;

      @bind('duplicate_alias')
      @Optional()
      @ValidateNested(() => NamedChild)
      @ValidateNested(() => NamedChild)
      duplicate?: NamedChild;

      @bind('composed_alias')
      @ValidateNested(() => NamedChild)
      @ValidateNested(() => RankedChild)
      composed = {};

      @bind('reversed_alias')
      @ValidateNested(() => RankedChild)
      @ValidateNested(() => NamedChild)
      reversed = {};

      @bind('each_single_alias')
      @ValidateNested(() => NamedChild, { each: true })
      @ArrayMinSize(2)
      @ArrayMaxSize(5)
      eachSingle = [];

      @bind('each_duplicate_alias')
      @ValidateNested(() => NamedChild, { each: true })
      @ValidateNested(() => NamedChild, { each: true })
      eachDuplicate = [];

      @bind('each_composed_alias')
      @ValidateNested(() => NamedChild, { each: true })
      @ValidateNested(() => RankedChild, { each: true })
      @ArrayMinSize(2)
      @ArrayMaxSize(5)
      eachComposed = [];

      @bind('each_reversed_alias')
      @ValidateNested(() => RankedChild, { each: true })
      @ValidateNested(() => NamedChild, { each: true })
      eachReversed = [];

      @bind('mixed_alias')
      @ValidateNested(() => NamedChild)
      @ValidateNested(() => RankedChild, { each: true })
      mixed = [];

      @bind('mixed_reversed_alias')
      @ValidateNested(() => RankedChild, { each: true })
      @ValidateNested(() => NamedChild)
      mixedReversed = [];

      @bind('plain_array_alias')
      @IsArray()
      plainArray = [];
    }

    class OtherParameters {
      @bind('composed_alias')
      @ValidateNested(() => RankedChild)
      composed = {};

      @bind('each_composed_alias')
      @ValidateNested(() => RankedChild, { each: true })
      eachComposed = [];
    }

    class SingleParameters {
      @bind('composed_alias')
      @ValidateNested(() => NamedChild)
      composed = {};

      @bind('each_composed_alias')
      @ValidateNested(() => NamedChild, { each: true })
      eachComposed = [];
    }

    class IntersectionParameters extends IntersectionType(SingleParameters, OtherParameters) {}

    @Controller('/nested-parameters')
    class ParametersController {
      @Get('/')
      @RequestDto(Parameters)
      read() {}

      @Get('/intersection')
      @RequestDto(IntersectionParameters)
      intersection() {}
    }

    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      sources: [{ controllerToken: ParametersController }],
      title: 'Nested Parameters API',
      version: '1.0.0',
    });

    const scalar = { type: 'string' };
    const array = source === 'path' || source === 'cookie' ? scalar : { items: scalar, type: 'array' };
    const boundedArray = source === 'path' || source === 'cookie' ? scalar : { ...array, minItems: 2, maxItems: 5 };
    expect(document.paths['/nested-parameters']?.get?.parameters).toEqual([
      { in: source, name: 'single_alias', required: source === 'path', schema: scalar },
      { in: source, name: 'validation_only_optional_alias', required: true, schema: scalar },
      { in: source, name: 'duplicate_alias', required: source === 'path', schema: scalar },
      { in: source, name: 'composed_alias', required: true, schema: scalar },
      { in: source, name: 'reversed_alias', required: true, schema: scalar },
      { in: source, name: 'each_single_alias', required: true, schema: boundedArray },
      { in: source, name: 'each_duplicate_alias', required: true, schema: array },
      { in: source, name: 'each_composed_alias', required: true, schema: boundedArray },
      { in: source, name: 'each_reversed_alias', required: true, schema: array },
      { in: source, name: 'mixed_alias', required: true, schema: array },
      { in: source, name: 'mixed_reversed_alias', required: true, schema: array },
      {
        in: source,
        name: 'plain_array_alias',
        required: true,
        schema: source === 'path' || source === 'cookie' ? scalar : { items: {}, type: 'array' },
      },
    ]);
    expect(document.paths['/nested-parameters/intersection']?.get?.parameters).toEqual([
      { in: source, name: 'composed_alias', required: true, schema: scalar },
      { in: source, name: 'each_composed_alias', required: true, schema: array },
    ]);
    expect(document.components?.schemas).toBeUndefined();
  });

  it.each(['body', 'response', 'extraModels'] as const)(
    'keeps nested models referenced by %s when also used by non-body parameters',
    (usage) => {
      class NamedChild {
        @IsString()
        name = '';
      }

      class RankedChild {
        @IsInt()
        rank = 1;
      }

      class SharedModel {
        @FromBody()
        @ValidateNested(() => NamedChild)
        @ValidateNested(() => RankedChild)
        child = {};
      }

      class Parameters {
        @FromQuery('filter')
        @ValidateNested(() => SharedModel)
        filter = {};

        @FromHeader('x-filters')
        @ValidateNested(() => NamedChild, { each: true })
        @ValidateNested(() => RankedChild, { each: true })
        filters = [];
      }

      @Controller('/shared-models')
      class SharedController {
        @Get('/')
        @RequestDto(Parameters)
        read() {}
      }

      @Controller('/model')
      class ModelController {
        @Post('/')
        @RequestDto(SharedModel)
        body() {}
      }

      @Controller('/model')
      class ResponseController {
        @Get('/')
        @ApiResponse({ status: 200, type: SharedModel })
        response() {}
      }

      const document = buildOpenApiDocument({
        defaultErrorResponsesPolicy: 'omit',
        sources: [
          { controllerToken: SharedController },
          ...(usage === 'body' ? [{ controllerToken: ModelController }] : []),
          ...(usage === 'response' ? [{ controllerToken: ResponseController }] : []),
        ],
        extraModels: usage === 'extraModels' ? [SharedModel] : undefined,
        title: 'Shared Models API',
        version: '1.0.0',
      });

      expect(document.paths['/shared-models']?.get?.parameters).toEqual([
        { in: 'query', name: 'filter', required: true, schema: { type: 'string' } },
        { in: 'header', name: 'x-filters', required: true, schema: { items: { type: 'string' }, type: 'array' } },
      ]);
      expect(Object.keys(document.components?.schemas ?? {}).sort()).toEqual([
        'NamedChild',
        'NamedChildNestedTarget',
        'RankedChild',
        'RankedChildNestedTarget',
        'SharedModel',
      ]);
      const model = document.components?.schemas?.SharedModel;
      expect(model).toBeDefined();
      if (!model) {
        throw new Error('Expected shared model');
      }
      expect(acceptsSchema(document, model, { child: { name: 'fluo', rank: 1 } })).toBe(true);
      expect(acceptsSchema(document, model, { child: { name: 'fluo', rank: 1, extra: true } })).toBe(false);
      if (usage === 'body') {
        expect(document.paths['/model']?.post?.requestBody?.content['application/json'].schema).toEqual({
          $ref: '#/components/schemas/SharedModel',
        });
      } else if (usage === 'response') {
        expect(document.paths['/model']?.get?.responses['200'].content?.['application/json'].schema).toEqual({
          $ref: '#/components/schemas/SharedModel',
        });
      }
      function checkReferences(value: unknown): void {
        if (typeof value !== 'object' || value === null) {
          return;
        }
        for (const [key, item] of Object.entries(value)) {
          if (key === '$ref' && typeof item === 'string') {
            expect(document.components?.schemas?.[item.slice('#/components/schemas/'.length)], item).toBeDefined();
          } else {
            checkReferences(item);
          }
        }
      }
      checkReferences(JSON.parse(JSON.stringify(document)));
    },
  );

  it('preserves primitive constraints, explicit parameter composition overrides and final transforms', () => {
    class Child {
      @IsString()
      name = '';
    }

    class Parameters {
      @FromQuery()
      @IsIn(['active', 'pending'])
      state = '';

      @FromHeader('x-email')
      @IsString()
      @IsEmail()
      @MinLength(3)
      email = '';

      @FromQuery()
      @IsInt()
      @Min(1)
      @Max(5)
      count = 1;

      @FromPath('id')
      @ValidateNested(() => Child)
      id = {};

      @FromQuery('filter')
      @ValidateNested(() => Child)
      filter = {};

      @FromHeader('x-filter')
      @ValidateNested(() => Child)
      header = {};

      @FromCookie('filter')
      @ValidateNested(() => Child)
      cookie = {};
    }

    const allOf: OpenApiSchemaObject = { allOf: [{ type: 'string' }, { minLength: 2 }] };
    const oneOf: OpenApiSchemaObject = { oneOf: [{ const: 'a' }, { const: 'b' }] };
    const anyOf: OpenApiSchemaObject = { anyOf: [{ type: 'string' }, { type: 'null' }] };

    @Controller('/overrides')
    class OverridesController {
      @Get('/:id')
      @RequestDto(Parameters)
      @ApiParam('id', { description: 'Path override', required: false, schema: allOf })
      @ApiQuery('filter', { description: 'Query override', required: false, schema: oneOf })
      @ApiHeader('x-filter', { description: 'Header override', required: false, schema: anyOf })
      @ApiCookie('filter', {
        description: 'Cookie override',
        required: false,
        schema: { enum: ['session'], type: 'string' },
      })
      read() {}
    }

    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      sources: [{ controllerToken: OverridesController }],
      title: 'Overrides API',
      version: '1.0.0',
      documentTransform: (generated) => {
        const parameter = generated.paths['/overrides/{id}']?.get?.parameters?.find(
          (item) => item.name === 'filter' && item.in === 'query',
        );
        if (parameter) {
          parameter.schema = { ...parameter.schema, description: 'Transformed schema' };
        }
        return generated;
      },
    });

    expect(document.paths['/overrides/{id}']?.get?.parameters).toEqual([
      { in: 'query', name: 'state', required: true, schema: { enum: ['active', 'pending'], type: 'string' } },
      { in: 'header', name: 'x-email', required: true, schema: { format: 'email', minLength: 3, type: 'string' } },
      { in: 'query', name: 'count', required: true, schema: { minimum: 1, maximum: 5, type: 'integer' } },
      { in: 'path', name: 'id', required: true, description: 'Path override', schema: allOf },
      {
        in: 'query',
        name: 'filter',
        required: false,
        description: 'Query override',
        schema: { ...oneOf, description: 'Transformed schema' },
      },
      { in: 'header', name: 'x-filter', required: false, description: 'Header override', schema: anyOf },
      {
        in: 'cookie',
        name: 'filter',
        required: false,
        description: 'Cookie override',
        schema: { enum: ['session'], type: 'string' },
      },
    ]);
    expect(document.components?.schemas).toBeUndefined();
  });

  it.each([false, true])(
    'separates identical property names when only transport requiredness differs: %s',
    (reverse) => {
      class SharedDto {
        @FromBody()
        @IsOptional()
        @IsString()
        value = 'default';
      }
      @Controller('/shared-required')
      class SharedController {
        @Post('/')
        @RequestDto(SharedDto)
        create() {}

        @Get('/')
        @ApiResponse({ status: 200, type: SharedDto })
        read() {}
      }
      const descriptors = createHandlerMapping([{ controllerToken: SharedController }]).descriptors;
      for (const extraModels of [undefined, [SharedDto]]) {
        const document = buildOpenApiDocument({
          defaultErrorResponsesPolicy: 'omit',
          descriptors: reverse ? [...descriptors].reverse() : descriptors,
          extraModels,
          title: 'Shared API',
          version: '1',
        });

        expect(document.paths['/shared-required']?.post?.requestBody?.content['application/json'].schema).toEqual({
          $ref: '#/components/schemas/SharedDtoRequestBody',
        });
        expect(document.paths['/shared-required']?.get?.responses['200'].content?.['application/json'].schema).toEqual({
          $ref: '#/components/schemas/SharedDto',
        });
        expect(document.components?.schemas?.SharedDtoRequestBody).toEqual({
          additionalProperties: false,
          properties: { value: { type: 'string' } },
          required: ['value'],
          type: 'object',
        });
        expect(document.components?.schemas?.SharedDto).toEqual({
          additionalProperties: false,
          properties: { value: { type: 'string' } },
          type: 'object',
        });
      }
    },
  );

  it.each([false, true])(
    'projects transport requiredness independently of validation and model registration: %s',
    (extra) => {
      class TransportDto {
        @FromBody()
        @IsOptional()
        @IsString()
        value = 'default';

        @FromBody()
        unvalidated = 'default';

        @FromBody()
        @Optional()
        @IsString()
        optional = 'default';
      }

      class MixedDto extends TransportDto {
        @FromQuery('q')
        @IsOptional()
        query = '';

        @FromHeader('x-required')
        @IsOptional()
        header = '';

        @FromCookie('session')
        @IsOptional()
        cookie = '';

        @FromPath('id')
        @Optional()
        path = '';

        @FromQuery('optional')
        @Optional()
        optionalQuery = '';

        @IsString()
        validationOnly = '';
      }

      @Controller('/transport')
      class TransportController {
        @RequestDto(TransportDto)
        @ApiResponse({ status: 200, type: TransportDto })
        @Post('/')
        create() {}

        @RequestDto(MixedDto)
        @Post('/:id')
        mixed() {}
      }

      const document = buildOpenApiDocument({
        defaultErrorResponsesPolicy: 'omit',
        extraModels: extra ? [TransportDto] : undefined,
        sources: [{ controllerToken: TransportController }],
        title: 'Transport API',
        version: '1',
      });

      const request = document.paths['/transport']?.post?.requestBody;
      expect(request?.required).toBe(true);
      expect(request?.content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/TransportDtoRequestBody',
      });
      expect(document.components?.schemas?.TransportDtoRequestBody?.required).toEqual(['value', 'unvalidated']);
      expect(document.components?.schemas?.TransportDto?.required).toEqual([
        'unvalidated',
        'query',
        'header',
        'cookie',
      ]);
      const mixed = document.paths['/transport/{id}']?.post;
      expect(mixed?.parameters?.map(({ name, required }) => [name, required])).toEqual([
        ['q', true],
        ['x-required', true],
        ['session', true],
        ['id', true],
        ['optional', false],
      ]);
      expect(document.components?.schemas?.MixedDtoRequestBody?.properties).toEqual({
        value: { type: 'string' },
        unvalidated: {},
        optional: { type: 'string' },
      });
      expect(document.components?.schemas?.MixedDtoRequestBody?.required).toEqual(['value', 'unvalidated']);
    },
  );

  it.each([false, true])(
    'keeps recursive request aliases isolated across descriptor and extra-model order: %s',
    (reverse) => {
      const secret = Symbol('secret');
      class ChildDto {
        @FromBody('external_name')
        @IsString()
        name = '';

        @FromBody('secret_key')
        @IsString()
        [secret] = '';

        @IsString()
        validationOnly = '';

        @FromBody('next_child')
        @IsOptional()
        @ValidateNested(() => ChildDto)
        next?: ChildDto;
      }
      class ParentDto {
        @FromBody()
        @ValidateNested(() => ChildDto)
        child = {};

        @FromBody()
        @ValidateNested(() => ChildDto, { each: true })
        children = [];
      }
      const CollisionDto = class ChildDtoRequest {
        @IsString()
        own = '';
      };
      @Controller('/aliases')
      class AliasesController {
        @RequestDto(ParentDto)
        @Post('/')
        create() {}

        @ApiResponse({ status: 200, type: ParentDto })
        @Get('/')
        read() {}
      }
      const descriptors = createHandlerMapping([{ controllerToken: AliasesController }]).descriptors;
      const document = buildOpenApiDocument({
        defaultErrorResponsesPolicy: 'omit',
        descriptors: reverse ? [...descriptors].reverse() : descriptors,
        extraModels: reverse ? [CollisionDto, ParentDto] : [ParentDto, CollisionDto],
        title: 'Aliases API',
        version: '1',
      });

      const request = document.paths['/aliases']?.post?.requestBody?.content['application/json'].schema;
      const response = document.paths['/aliases']?.get?.responses['200'].content?.['application/json'].schema;
      if (!request || !response) throw new Error('Expected request and response');
      const external = { external_name: 'fluo', secret_key: 's', validationOnly: 'v' };
      const internal = { name: 'fluo', [String(secret)]: 's', validationOnly: 'v' };
      expect(
        acceptsSchema(document, request, { child: { ...external, next_child: external }, children: [external] }),
      ).toBe(true);
      expect(acceptsSchema(document, request, { child: internal, children: [internal] })).toBe(false);
      expect(acceptsSchema(document, response, { child: { ...internal, next: internal }, children: [internal] })).toBe(
        true,
      );
      expect(acceptsSchema(document, response, { child: external, children: [external] })).toBe(false);
      expect(
        acceptsSchema(document, request, { child: { external_name: 'fluo', secret_key: 's' }, children: [] }),
      ).toBe(false);
      expect(document.components?.schemas?.ParentDto?.properties?.child).toEqual({
        $ref: '#/components/schemas/ChildDto',
      });
      expect(JSON.stringify(document)).toContain('ChildDtoRequest_2');
      JSON.parse(JSON.stringify(document), (key, value: unknown) => {
        if (key === '$ref' && typeof value === 'string') {
          expect(document.components?.schemas?.[value.slice('#/components/schemas/'.length)], value).toBeDefined();
        }
        return value;
      });
    },
  );

  it('projects nested target unions using external names while preserving model closure and required policy', () => {
    class NamedDto {
      @FromBody('external_name')
      @IsString()
      name = '';
    }
    class RankedDto {
      @FromBody('external_rank')
      @IsNumber()
      rank = 1;
    }
    class CombinedDto {
      @FromBody()
      @ValidateNested(() => NamedDto)
      @ValidateNested(() => RankedDto)
      child = {};

      @FromBody()
      @ValidateNested(() => NamedDto, { each: true })
      @ValidateNested(() => RankedDto, { each: true })
      children = [];
    }
    @Controller('/alias-union')
    class UnionController {
      @Post('/')
      @RequestDto(CombinedDto)
      @ApiResponse({ status: 200, type: CombinedDto })
      create() {}
    }
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      sources: [{ controllerToken: UnionController }],
      extraModels: [NamedDto, RankedDto],
      title: 'Union API',
      version: '1',
    });

    const operation = document.paths['/alias-union']?.post;
    const request = operation?.requestBody?.content['application/json'].schema;
    const response = operation?.responses['200'].content?.['application/json'].schema;
    if (!request || !response) throw new Error('Expected union schemas');
    const external = { external_name: 'fluo', external_rank: 1 };
    expect(acceptsSchema(document, request, { child: external, children: [external] })).toBe(true);
    for (const child of [
      { external_name: 'fluo' },
      { ...external, extra: true },
      { ...external, external_rank: 'one' },
    ]) {
      expect(acceptsSchema(document, request, { child, children: [external] })).toBe(false);
    }
    expect(
      acceptsSchema(document, response, { child: { name: 'fluo', rank: 1 }, children: [{ name: 'fluo', rank: 1 }] }),
    ).toBe(true);
    expect(acceptsSchema(document, document.components?.schemas?.NamedDto ?? {}, { name: 'fluo', rank: 1 })).toBe(
      false,
    );
  });

  it('generates required path parameters from route templates without DTO bindings', () => {
    @Controller('/accounts/:accountId/resources')
    class ResourcesController {
      @Get('/:resourceId')
      get() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: ResourcesController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Route Parameters API',
      version: '1.0.0',
    });

    expect(document.paths['/accounts/{accountId}/resources/{resourceId}']?.get?.parameters).toEqual([
      {
        in: 'path',
        name: 'accountId',
        required: true,
        schema: { type: 'string' },
      },
      {
        in: 'path',
        name: 'resourceId',
        required: true,
        schema: { type: 'string' },
      },
    ]);
  });

  it('keeps nested request-body schemas stable', () => {
    class AuthorDto {
      @IsString()
      name = '';
    }

    class CreatePostRequest {
      @FromBody('title')
      @IsString()
      @MinLength(3)
      title = '';

      @FromBody('author')
      @ValidateNested(() => AuthorDto)
      author = new AuthorDto();

      @FromBody('tags')
      @Optional()
      @IsOptional()
      @IsArray()
      @IsString({ each: true })
      tags: string[] = [];
    }

    @Controller('/posts')
    class PostsController {
      @RequestDto(CreatePostRequest)
      @Post('/')
      create() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: PostsController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Snapshot API',
      version: '1.0.0',
    });

    expect(document.components?.schemas).toMatchInlineSnapshot(`
      {
        "AuthorDto": {
          "additionalProperties": false,
          "properties": {
            "name": {
              "type": "string",
            },
          },
          "required": [
            "name",
          ],
          "type": "object",
        },
        "CreatePostRequest": {
          "additionalProperties": false,
          "properties": {
            "author": {
              "$ref": "#/components/schemas/AuthorDto",
            },
            "tags": {
              "items": {
                "type": "string",
              },
              "type": "array",
            },
            "title": {
              "minLength": 3,
              "type": "string",
            },
          },
          "required": [
            "title",
            "author",
          ],
          "type": "object",
        },
      }
    `);

    expect(document.paths['/posts']?.post?.requestBody).toMatchInlineSnapshot(`
      {
        "content": {
          "application/json": {
            "schema": {
              "$ref": "#/components/schemas/CreatePostRequest",
            },
          },
        },
        "required": true,
      }
    `);
  });

  it('uses body source keys only for request components, including symbol fields', () => {
    const secret = Symbol('secret');

    class ArticleDto {
      @FromBody('post_title')
      @IsString()
      title = '';

      @FromBody('secret_token')
      @IsString()
      [secret] = '';

      @FromBody()
      @Optional()
      @IsOptional()
      @IsString()
      category?: string;
    }

    @Controller('/articles')
    class ArticlesController {
      @RequestDto(ArticleDto)
      @ApiResponse({ status: 200, type: ArticleDto })
      @Post('/')
      create() {
        return { title: 'Example' };
      }
    }

    for (const extraModels of [undefined, [ArticleDto]]) {
      const document = buildOpenApiDocument({
        defaultErrorResponsesPolicy: 'omit',
        descriptors: createHandlerMapping([{ controllerToken: ArticlesController }]).descriptors,
        extraModels,
        title: 'Articles API',
        version: '1.0.0',
      });

      expect(document.paths['/articles']?.post?.requestBody?.content['application/json']?.schema).toEqual({
        $ref: '#/components/schemas/ArticleDtoRequestBody',
      });
      expect(document.components?.schemas?.ArticleDtoRequestBody).toEqual({
        additionalProperties: false,
        properties: {
          post_title: { type: 'string' },
          secret_token: { type: 'string' },
          category: { type: 'string' },
        },
        required: ['post_title', 'secret_token'],
        type: 'object',
      });
      expect(document.paths['/articles']?.post?.responses['200']?.content?.['application/json']?.schema).toEqual({
        $ref: '#/components/schemas/ArticleDto',
      });
      expect(document.components?.schemas?.ArticleDto).toEqual({
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          [String(secret)]: { type: 'string' },
          category: { type: 'string' },
        },
        required: ['title', String(secret)],
        type: 'object',
      });
    }
  });

  it.each([
    { body: { description: 'Create an article' }, description: 'Create an article', required: true },
    { body: { required: false }, description: undefined, required: false },
  ])('augments inferred body content with ApiBody metadata: $body', ({ body, description, required }) => {
    class ArticleDto {
      @FromBody('post_title')
      @IsString()
      title = '';
    }

    @Controller('/articles')
    class ArticlesController {
      @ApiBody(body)
      @RequestDto(ArticleDto)
      @Post('/')
      create() {}
    }

    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors: createHandlerMapping([{ controllerToken: ArticlesController }]).descriptors,
      title: 'Articles API',
      version: '1.0.0',
    });

    expect(document.paths['/articles']?.post?.requestBody).toEqual({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ArticleDtoRequestBody' } } },
      ...(description !== undefined && { description }),
      required,
    });
  });

  it('uses explicit ApiBody content instead of inferred content and omits metadata-only bodies without DTOs', () => {
    class ArticleDto {
      @FromBody('post_title')
      @IsString()
      title = '';
    }

    @Controller('/articles')
    class ArticlesController {
      @ApiBody({ content: { 'text/plain': { schema: { type: 'string' } } }, required: false })
      @RequestDto(ArticleDto)
      @Post('/')
      create() {}

      @ApiBody({ description: 'No inferred content', required: false })
      @Post('/empty')
      empty() {}
    }

    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors: createHandlerMapping([{ controllerToken: ArticlesController }]).descriptors,
      title: 'Articles API',
      version: '1.0.0',
    });

    expect(document.paths['/articles']?.post?.requestBody).toEqual({
      content: { 'text/plain': { schema: { type: 'string' } } },
      required: false,
    });
    expect(document.paths['/articles/empty']?.post?.requestBody).toBeUndefined();
  });

  it('emits only accepted numeric enum values with a numeric type', () => {
    enum NumericStatus {
      __proto__ = 0,
      Published,
    }

    class UpdatePostRequest {
      @FromBody('status')
      @IsEnum(NumericStatus)
      status = 0;
    }

    @Controller('/posts')
    class PostsController {
      @RequestDto(UpdatePostRequest)
      @Post('/status')
      update() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: PostsController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Enum API',
      version: '1.0.0',
    });

    expect(document.components?.schemas?.UpdatePostRequest).toEqual({
      additionalProperties: false,
      properties: {
        status: {
          enum: [0, 1],
          type: 'number',
        },
      },
      required: ['status'],
      type: 'object',
    });
  });

  it('supports endpoint exclusion, operation deprecation, generic security schemes, and extra model registration', () => {
    class ExtraModel {
      @IsString()
      name = '';
    }

    @Controller('/admin')
    class AdminController {
      @ApiOperation({ deprecated: true, summary: 'Visible endpoint' })
      @ApiSecurity('apiKeyAuth')
      @Get('/visible')
      visible() {
        return { ok: true };
      }

      @ApiExcludeEndpoint()
      @Get('/internal')
      internal() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: AdminController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      extraModels: [ExtraModel],
      securitySchemes: {
        apiKeyAuth: {
          in: 'header',
          name: 'x-api-key',
          type: 'apiKey',
        },
        oauth2Auth: {
          flows: {
            clientCredentials: {
              scopes: {
                'read:admin': 'Read admin data',
              },
              tokenUrl: 'https://example.com/oauth/token',
            },
          },
          type: 'oauth2',
        },
      },
      title: 'Admin API',
      version: '1.0.0',
    });

    expect(document.paths['/admin/visible']?.get?.deprecated).toBe(true);
    expect(document.paths['/admin/visible']?.get?.security).toEqual([{ apiKeyAuth: [] }]);
    expect(document.paths['/admin/internal']).toBeUndefined();
    expect(document.components?.schemas?.ExtraModel).toEqual({
      additionalProperties: false,
      properties: {
        name: {
          type: 'string',
        },
      },
      required: ['name'],
      type: 'object',
    });
    expect(document.components?.securitySchemes).toEqual({
      apiKeyAuth: {
        in: 'header',
        name: 'x-api-key',
        type: 'apiKey',
      },
      oauth2Auth: {
        flows: {
          clientCredentials: {
            scopes: {
              'read:admin': 'Read admin data',
            },
            tokenUrl: 'https://example.com/oauth/token',
          },
        },
        type: 'oauth2',
      },
    });
  });

  it('keeps ApiBearerAuth compatibility while merging configured security schemes', () => {
    @Controller('/secure')
    class SecureController {
      @ApiBearerAuth()
      @Get('/')
      getSecure() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: SecureController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      securitySchemes: {
        apiKeyAuth: {
          in: 'header',
          name: 'x-api-key',
          type: 'apiKey',
        },
      },
      title: 'Secure API',
      version: '1.0.0',
    });

    expect(document.paths['/secure']?.get?.security).toEqual([{ bearerAuth: [] }]);
    expect(document.components?.securitySchemes).toEqual({
      apiKeyAuth: {
        in: 'header',
        name: 'x-api-key',
        type: 'apiKey',
      },
      bearerAuth: {
        bearerFormat: 'JWT',
        scheme: 'bearer',
        type: 'http',
      },
    });
  });

  it('emits declared produces media types for schema responses', () => {
    class ExportResponse {
      @IsString()
      value = '';
    }

    @Controller('/exports')
    class ExportController {
      @Produces('application/json', 'application/problem+json')
      @ApiResponse({ description: 'Exported payload', status: 200, type: ExportResponse })
      @Get('/')
      list() {
        return { value: 'ok' };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: ExportController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Export API',
      version: '1.0.0',
    });

    expect(document.paths['/exports']?.get?.responses['200']).toEqual({
      content: {
        'application/json': {
          schema: {
            $ref: '#/components/schemas/ExportResponse',
          },
        },
        'application/problem+json': {
          schema: {
            $ref: '#/components/schemas/ExportResponse',
          },
        },
      },
      description: 'Exported payload',
    });
  });

  it('aligns implicit response statuses with HTTP route defaults', () => {
    @Controller('/implicit-status')
    class ImplicitStatusController {
      @Post('/')
      create() {
        return { created: true };
      }

      @Get('/')
      list() {
        return [];
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: ImplicitStatusController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Implicit Status API',
      version: '1.0.0',
    });

    expect(document.paths['/implicit-status']?.post?.responses).toEqual({
      '201': { description: 'OK' },
    });
    expect(document.paths['/implicit-status']?.get?.responses).toEqual({
      '200': { description: 'OK' },
    });
  });

  it('keeps explicit ApiResponse statuses ahead of HTTP route defaults', () => {
    @Controller('/explicit-status')
    class ExplicitStatusController {
      @ApiResponse({ description: 'Accepted for async processing', status: 202 })
      @Post('/')
      create() {
        return { accepted: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: ExplicitStatusController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Explicit Status API',
      version: '1.0.0',
    });

    expect(document.paths['/explicit-status']?.post?.responses).toEqual({
      '202': { description: 'Accepted for async processing' },
    });
  });

  it('reflects explicit HttpCode overrides in response statuses', () => {
    @Controller('/http-code-status')
    class HttpCodeStatusController {
      @HttpCode(204)
      @Post('/')
      create() {
        return undefined;
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: HttpCodeStatusController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'HTTP Code Status API',
      version: '1.0.0',
    });

    expect(document.paths['/http-code-status']?.post?.responses).toEqual({
      '204': { description: 'OK' },
    });
  });

  it('uses controller names as default tags when @ApiTag is absent', () => {
    @Controller('/untagged')
    class UntaggedController {
      @Get('/')
      getUntagged() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: UntaggedController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Default Tags API',
      version: '1.0.0',
    });

    expect(document.paths['/untagged']?.get?.tags).toEqual(['UntaggedController']);
    expect(document.paths['/untagged']?.get?.operationId).toBe('UntaggedController_getUntagged_get_untagged');
  });

  it('merges stacked same-scheme ApiSecurity scopes into a cumulative requirement', () => {
    @Controller('/reports')
    class ReportsController {
      @ApiSecurity('oauth2Auth', ['reports:read'])
      @ApiSecurity('oauth2Auth', ['reports:write', 'reports:read'])
      @ApiSecurity('apiKeyAuth')
      @Get('/')
      list() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: ReportsController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      securitySchemes: {
        apiKeyAuth: {
          in: 'header',
          name: 'x-api-key',
          type: 'apiKey',
        },
        oauth2Auth: {
          flows: {
            clientCredentials: {
              scopes: {
                'reports:read': 'Read reports',
                'reports:write': 'Write reports',
              },
              tokenUrl: 'https://example.com/oauth/token',
            },
          },
          type: 'oauth2',
        },
      },
      title: 'Reports API',
      version: '1.0.0',
    });

    expect(document.paths['/reports']?.get?.security).toEqual([
      { apiKeyAuth: [] },
      { oauth2Auth: ['reports:write', 'reports:read'] },
    ]);
  });

  it('detaches configured security schemes from generated document output', () => {
    @Controller('/security-snapshot')
    class SecuritySnapshotController {
      @ApiSecurity('apiKeyAuth')
      @Get('/')
      list() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: SecuritySnapshotController }]).descriptors;
    const securitySchemes = {
      apiKeyAuth: {
        in: 'header' as const,
        name: 'x-api-key',
        type: 'apiKey' as const,
      },
    };
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      securitySchemes,
      title: 'Security Snapshot API',
      version: '1.0.0',
    });

    securitySchemes.apiKeyAuth.name = 'mutated-api-key';

    expect(document.components?.securitySchemes?.apiKeyAuth).toEqual({
      in: 'header',
      name: 'x-api-key',
      type: 'apiKey',
    });
  });

  it('applies documentTransform when provided and keeps defaults when absent', () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: HealthController }]).descriptors;
    const withoutTransform = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Health API',
      version: '1.0.0',
    });
    const withTransform = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      documentTransform: (document) => ({
        ...document,
        info: {
          ...document.info,
          title: `${document.info.title} (Transformed)`,
        },
      }),
      title: 'Health API',
      version: '1.0.0',
    });

    expect(withoutTransform.info.title).toBe('Health API');
    expect(withTransform.info.title).toBe('Health API (Transformed)');
    expect(withTransform.paths).toEqual(withoutTransform.paths);
  });

  it('dedupes duplicate path and method descriptors with later descriptor precedence', () => {
    @Controller('/dedupe')
    class SourceController {
      @ApiOperation({ summary: 'source operation' })
      @Get('/')
      read() {
        return { source: true };
      }
    }

    @Controller('/dedupe')
    class ExplicitController {
      @ApiOperation({ summary: 'explicit operation' })
      @Get('/')
      read() {
        return { explicit: true };
      }
    }

    const sourceDescriptors = createHandlerMapping([{ controllerToken: SourceController }]).descriptors;
    const explicitDescriptors = createHandlerMapping([{ controllerToken: ExplicitController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors: [...sourceDescriptors, ...explicitDescriptors],
      title: 'Dedupe API',
      version: '1.0.0',
    });

    expect(document.paths['/dedupe']?.get?.summary).toBe('explicit operation');
    expect(document.paths['/dedupe']?.get?.operationId).toBe('ExplicitController_read_get_dedupe');
  });

  it('keeps operationIds unique when normalized operation names collide', () => {
    @ApiTag('Reports')
    @Controller('/reports-export')
    class ReportsExportController {
      @Get('/')
      list() {
        return [];
      }
    }

    @ApiTag('Reports')
    @Controller('/reports_export')
    class ReportsUnderscoreController {
      @Get('/')
      list() {
        return [];
      }
    }

    const descriptors = createHandlerMapping([
      { controllerToken: ReportsExportController },
      { controllerToken: ReportsUnderscoreController },
    ]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Operation ID API',
      version: '1.0.0',
    });

    expect(document.paths['/reports-export']?.get?.operationId).toBe('Reports_list_get_reports_export');
    expect(document.paths['/reports_export']?.get?.operationId).toBe('Reports_list_get_reports_export_2');
  });

  it('preserves explicit multipart request-body content', () => {
    @Controller('/uploads')
    class UploadsController {
      @ApiBody({
        content: {
          'multipart/form-data': {
            schema: {
              properties: {
                file: { format: 'binary', type: 'string' },
              },
              required: ['file'],
              type: 'object',
            },
          },
        },
        required: true,
      })
      @Post('/')
      upload() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: UploadsController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Multipart API',
      version: '1.0.0',
    });

    expect(document.paths['/uploads']?.post?.requestBody).toEqual({
      content: {
        'multipart/form-data': {
          schema: {
            properties: {
              file: { format: 'binary', type: 'string' },
            },
            required: ['file'],
            type: 'object',
          },
        },
      },
      required: true,
    });
  });

  it('emits explicit composition schemas from response and request decorators', () => {
    @Controller('/composition')
    class CompositionController {
      @ApiResponse({
        description: 'Composed response',
        schema: {
          allOf: [
            {
              properties: {
                id: { type: 'string' },
              },
              type: 'object',
            },
            {
              properties: {
                role: { enum: ['admin', 'user'], type: 'string' },
              },
              required: ['role'],
              type: 'object',
            },
          ],
          discriminator: {
            propertyName: 'role',
          },
        },
        status: 200,
      })
      @Get('/response')
      response() {
        return { id: '1', role: 'admin' };
      }

      @ApiBody({
        content: {
          'application/json': {
            schema: {
              oneOf: [
                {
                  properties: {
                    name: { type: 'string' },
                  },
                  required: ['name'],
                  type: 'object',
                },
                {
                  properties: {
                    email: { format: 'email', type: 'string' },
                  },
                  required: ['email'],
                  type: 'object',
                },
              ],
            },
          },
        },
      })
      @Post('/request')
      request() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: CompositionController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Composition API',
      version: '1.0.0',
    });

    expect(document.paths['/composition/response']?.get?.responses['200']).toEqual({
      content: {
        'application/json': {
          schema: {
            allOf: [
              {
                properties: {
                  id: { type: 'string' },
                },
                type: 'object',
              },
              {
                properties: {
                  role: { enum: ['admin', 'user'], type: 'string' },
                },
                required: ['role'],
                type: 'object',
              },
            ],
            discriminator: {
              propertyName: 'role',
            },
          },
        },
      },
      description: 'Composed response',
    });

    expect(document.paths['/composition/request']?.post?.requestBody).toEqual({
      content: {
        'application/json': {
          schema: {
            oneOf: [
              {
                properties: {
                  name: { type: 'string' },
                },
                required: ['name'],
                type: 'object',
              },
              {
                properties: {
                  email: { format: 'email', type: 'string' },
                },
                required: ['email'],
                type: 'object',
              },
            ],
          },
        },
      },
    });
  });

  it('preserves explicit OpenAPI schema keywords from request and response decorators', () => {
    @Controller('/schema-surface')
    class SchemaSurfaceController {
      @ApiResponse({
        status: 200,
        description: 'Schema keyword response',
        schema: {
          additionalProperties: {
            type: 'string',
          },
          deprecated: true,
          examples: [{ mode: 'preview' }],
          pattern: '^[a-z]+$',
          properties: {
            id: { readOnly: true, type: 'string' },
            mode: { default: 'preview', enum: ['preview', 'live'], type: 'string' },
          },
          required: ['id'],
          type: 'object',
        },
      })
      @Get('/response')
      response() {
        return { id: 'schema-1', mode: 'preview' };
      }

      @ApiBody({
        content: {
          'application/json': {
            schema: {
              properties: {
                tags: {
                  items: { type: 'string' },
                  maxItems: 5,
                  minItems: 1,
                  type: 'array',
                  uniqueItems: true,
                },
                title: {
                  minLength: 1,
                  type: ['string', 'null'],
                  writeOnly: true,
                },
              },
              type: 'object',
            },
          },
        },
      })
      @Post('/request')
      request() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: SchemaSurfaceController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Schema Surface API',
      version: '1.0.0',
    });

    expect(document.paths['/schema-surface/response']?.get?.responses['200']).toEqual({
      content: {
        'application/json': {
          schema: {
            additionalProperties: {
              type: 'string',
            },
            deprecated: true,
            examples: [{ mode: 'preview' }],
            pattern: '^[a-z]+$',
            properties: {
              id: { readOnly: true, type: 'string' },
              mode: { default: 'preview', enum: ['preview', 'live'], type: 'string' },
            },
            required: ['id'],
            type: 'object',
          },
        },
      },
      description: 'Schema keyword response',
    });
    expect(document.paths['/schema-surface/request']?.post?.requestBody).toEqual({
      content: {
        'application/json': {
          schema: {
            properties: {
              tags: {
                items: { type: 'string' },
                maxItems: 5,
                minItems: 1,
                type: 'array',
                uniqueItems: true,
              },
              title: {
                minLength: 1,
                type: ['string', 'null'],
                writeOnly: true,
              },
            },
            type: 'object',
          },
        },
      },
    });
  });

  it('projects combined validation constraints independently of decorator order', () => {
    class ChildDto {
      @FromBody('name')
      @IsString()
      name = '';
    }

    enum State {
      Archived = 'archived',
      Draft = 'draft',
      Published = 'published',
    }

    class ValidationProjectionDto {
      @FromBody('title')
      @IsString()
      @MinLength(3)
      @MaxLength(6)
      @Length(4, 5)
      title = '';

      @FromBody('tags')
      @IsArray()
      @IsString({ each: true })
      @ArrayMaxSize(8)
      @ArrayMinSize(2)
      @ArrayMaxSize(5)
      @ArrayMinSize(4)
      tags: string[] = [];

      @FromBody('state')
      @IsEnum(State)
      @IsIn([State.Draft, State.Published])
      state = State.Draft;

      @FromBody('score')
      @IsNumber()
      @Min(0)
      @Min(10)
      @Max(100)
      @Max(80)
      score = 10;

      @FromBody('children')
      @ValidateNested(() => ChildDto, { each: true })
      @ValidateNested(() => ChildDto)
      children: ChildDto[] = [];
    }

    @Controller('/validation-projection')
    class ValidationProjectionController {
      @RequestDto(ValidationProjectionDto)
      @Post('/')
      create() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: ValidationProjectionController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Validation Projection API',
      version: '1.0.0',
    });

    expect(document.components?.schemas?.ValidationProjectionDto).toEqual({
      additionalProperties: false,
      properties: {
        children: {
          items: { $ref: '#/components/schemas/ChildDto' },
          type: 'array',
        },
        score: {
          maximum: 80,
          minimum: 10,
          type: 'number',
        },
        state: {
          enum: ['draft', 'published'],
          type: 'string',
        },
        tags: {
          items: { type: 'string' },
          maxItems: 5,
          minItems: 4,
          type: 'array',
        },
        title: {
          maxLength: 5,
          minLength: 4,
          type: 'string',
        },
      },
      required: ['title', 'tags', 'state', 'score', 'children'],
      type: 'object',
    });
  });

  it('folds repeated numeric Min and Max rules independently of decorator order', () => {
    class NumericBoundsDto {
      @FromBody('quantity')
      @IsInt()
      @Min(5)
      @Min(10)
      @Min(2)
      quantity = 10;

      @FromBody('discount')
      @IsNumber()
      @Max(100)
      @Max(50)
      @Max(80)
      discount = 50;
    }

    class ReorderedNumericBoundsDto {
      @FromBody('quantity')
      @IsInt()
      @Min(2)
      @Min(10)
      @Min(5)
      quantity = 10;

      @FromBody('discount')
      @IsNumber()
      @Max(80)
      @Max(50)
      @Max(100)
      discount = 50;
    }

    @Controller('/numeric-bounds')
    class NumericBoundsController {
      @RequestDto(NumericBoundsDto)
      @Post('/standard')
      standard() {
        return { ok: true };
      }

      @RequestDto(ReorderedNumericBoundsDto)
      @Post('/reordered')
      reordered() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: NumericBoundsController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Numeric Bounds API',
      version: '1.0.0',
    });

    const expectedProperties = {
      discount: {
        maximum: 50,
        type: 'number',
      },
      quantity: {
        minimum: 10,
        type: 'integer',
      },
    };

    expect(document.components?.schemas?.NumericBoundsDto).toEqual({
      additionalProperties: false,
      properties: expectedProperties,
      required: ['quantity', 'discount'],
      type: 'object',
    });

    expect(document.components?.schemas?.ReorderedNumericBoundsDto).toEqual({
      additionalProperties: false,
      properties: expectedProperties,
      required: ['quantity', 'discount'],
      type: 'object',
    });
  });

  it('dedupes and deterministically orders enum values across decorator and input order, then emits impossible schemas for disjoint constraints', () => {
    enum Status {
      Active = 'active',
      Inactive = 'inactive',
      Pending = 'pending',
    }

    class DuplicateAndReorderedDto {
      @FromBody('statusIsEnumFirst')
      @IsEnum(Status)
      @IsIn([Status.Pending, Status.Active, Status.Active])
      statusIsEnumFirst = Status.Active;

      @FromBody('statusIsInFirst')
      @IsIn([Status.Pending, Status.Active, Status.Active])
      @IsEnum(Status)
      statusIsInFirst = Status.Active;

      @FromBody('standaloneDuplicate')
      @IsIn(['apple', 'apple', 'banana'])
      standaloneDuplicate = 'apple';
    }

    class MixedTypeOrderingDto {
      @FromBody('reversedValuesFirst')
      @IsIn([2, '2', 1, '1', 1, '1'])
      @IsIn(['1', 1, '2', 2, '1'])
      reversedValuesFirst: number | string = 1;

      @FromBody('reversedDecoratorsFirst')
      @IsIn(['1', 1, '2', 2, '1'])
      @IsIn([2, '2', 1, '1', 1, '1'])
      reversedDecoratorsFirst: number | string = 1;
    }

    class DisjointDto {
      @FromBody('disjointEnum')
      @IsEnum(Status)
      @IsIn(['unknown', 'other'])
      disjointEnum = 'unknown';

      @FromBody('disjointIsIn')
      @IsIn(['a', 'b'])
      @IsIn(['c', 'd'])
      disjointIsIn = 'a';

      @FromBody('disjointEach')
      @IsArray()
      @IsEnum(Status, { each: true })
      @IsIn(['unknown'], { each: true })
      disjointEach: string[] = [];
    }

    @Controller('/enum-handling')
    class EnumHandlingController {
      @RequestDto(DuplicateAndReorderedDto)
      @Post('/dedupe-reorder')
      dedupeReorder() {
        return { ok: true };
      }

      @RequestDto(MixedTypeOrderingDto)
      @Post('/mixed-type-order')
      mixedTypeOrder() {
        return { ok: true };
      }

      @RequestDto(DisjointDto)
      @Post('/disjoint')
      disjoint() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: EnumHandlingController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      title: 'Enum Handling API',
      version: '1.0.0',
    });

    expect(document.components?.schemas?.DuplicateAndReorderedDto).toEqual({
      additionalProperties: false,
      properties: {
        standaloneDuplicate: {
          enum: ['apple', 'banana'],
          type: 'string',
        },
        statusIsEnumFirst: {
          enum: ['active', 'pending'],
          type: 'string',
        },
        statusIsInFirst: {
          enum: ['active', 'pending'],
          type: 'string',
        },
      },
      required: ['statusIsEnumFirst', 'statusIsInFirst', 'standaloneDuplicate'],
      type: 'object',
    });

    expect(document.components?.schemas?.MixedTypeOrderingDto).toEqual({
      additionalProperties: false,
      properties: {
        reversedDecoratorsFirst: {
          enum: [1, '1', 2, '2'],
        },
        reversedValuesFirst: {
          enum: [1, '1', 2, '2'],
        },
      },
      required: ['reversedValuesFirst', 'reversedDecoratorsFirst'],
      type: 'object',
    });

    expect(document.components?.schemas?.DisjointDto).toEqual({
      additionalProperties: false,
      properties: {
        disjointEach: {
          items: { not: {} },
          type: 'array',
        },
        disjointEnum: {
          not: {},
        },
        disjointIsIn: {
          not: {},
        },
      },
      required: ['disjointEnum', 'disjointIsIn', 'disjointEach'],
      type: 'object',
    });
  });

  it('preserves every distinct ValidateNested target, composing collisions with allOf and deduplicating identical targets', () => {
    class NamedChildDto {
      @FromBody('name')
      @IsString()
      @MinLength(3)
      name = '';
    }

    class RankedChildDto {
      @FromBody('rank')
      @IsNumber()
      @Min(1)
      rank = 0;
    }

    class NamedParentDto {
      @FromBody('child')
      @ValidateNested(() => NamedChildDto)
      child = new NamedChildDto();
    }

    class RankedParentDto {
      @FromBody('child')
      @ValidateNested(() => RankedChildDto)
      child = new RankedChildDto();
    }

    class CombinedParentDto extends IntersectionType(NamedParentDto, RankedParentDto) {}

    class ReorderedNestedDto {
      @FromBody('child')
      @ValidateNested(() => RankedChildDto)
      @ValidateNested(() => NamedChildDto)
      child = new NamedChildDto();
    }

    class DedupedNestedDto {
      @FromBody('child')
      @ValidateNested(() => NamedChildDto)
      @ValidateNested(() => NamedChildDto)
      child = new NamedChildDto();
    }

    class MultiEachNestedDto {
      @FromBody('items')
      @ValidateNested(() => NamedChildDto, { each: true })
      @ValidateNested(() => RankedChildDto, { each: true })
      items = [];
    }

    class MixedNestedDto {
      @FromBody('items')
      @ValidateNested(() => NamedChildDto)
      @ValidateNested(() => RankedChildDto, { each: true })
      items = [];
    }

    @Controller('/nested-composition')
    class NestedCompositionController {
      @RequestDto(NamedChildDto)
      @ApiResponse({ status: 200, type: NamedChildDto })
      @Post('/named')
      named() {
        return { name: 'fluo' };
      }

      @RequestDto(RankedChildDto)
      @Post('/ranked')
      ranked() {
        return { rank: 1 };
      }

      @RequestDto(CombinedParentDto)
      @Post('/intersection')
      intersection() {
        return { ok: true };
      }

      @RequestDto(ReorderedNestedDto)
      @Post('/reordered')
      reordered() {
        return { ok: true };
      }

      @RequestDto(DedupedNestedDto)
      @Post('/deduped')
      deduped() {
        return { ok: true };
      }

      @RequestDto(MultiEachNestedDto)
      @Post('/multi-each')
      multiEach() {
        return { ok: true };
      }

      @RequestDto(MixedNestedDto)
      @Post('/mixed')
      mixed() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: NestedCompositionController }]).descriptors;
    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      descriptors,
      extraModels: [RankedChildDto],
      title: 'Nested Composition API',
      version: '1.0.0',
    });

    const expectedAllOfChild = {
      additionalProperties: false,
      allOf: [
        { $ref: '#/components/schemas/NamedChildDtoNestedTarget' },
        { $ref: '#/components/schemas/RankedChildDtoNestedTarget' },
      ],
      properties: { name: {}, rank: {} },
    };

    // IntersectionType collision must compose allOf and keep both schemas
    expect(document.components?.schemas?.CombinedParentDto).toEqual({
      additionalProperties: false,
      properties: {
        child: expectedAllOfChild,
      },
      required: ['child'],
      type: 'object',
    });

    // Reordered decorators must produce identical deterministic allOf
    expect(document.components?.schemas?.ReorderedNestedDto).toEqual({
      additionalProperties: false,
      properties: {
        child: expectedAllOfChild,
      },
      required: ['child'],
      type: 'object',
    });

    // Identical targets must dedupe without allOf wrapper
    expect(document.components?.schemas?.DedupedNestedDto).toEqual({
      additionalProperties: false,
      properties: {
        child: { $ref: '#/components/schemas/NamedChildDto' },
      },
      required: ['child'],
      type: 'object',
    });

    // Multiple { each: true } targets compose into items.allOf
    expect(document.components?.schemas?.MultiEachNestedDto).toEqual({
      additionalProperties: false,
      properties: {
        items: {
          items: expectedAllOfChild,
          type: 'array',
        },
      },
      required: ['items'],
      type: 'object',
    });

    // Scalar and each coexistence gives precedence to each-array
    expect(document.components?.schemas?.MixedNestedDto).toEqual({
      additionalProperties: false,
      properties: {
        items: {
          items: { $ref: '#/components/schemas/RankedChildDto' },
          type: 'array',
        },
      },
      required: ['items'],
      type: 'object',
    });

    // Both component schemas must exist
    expect(document.components?.schemas?.NamedChildDto).toBeDefined();
    expect(document.components?.schemas?.RankedChildDto).toBeDefined();

    for (const path of ['/intersection', '/reordered']) {
      const schema =
        document.paths[`/nested-composition${path}`]?.post?.requestBody?.content['application/json'].schema;
      expect(schema).toBeDefined();
      if (!schema) {
        throw new Error('Expected inferred request body');
      }
      expect(acceptsSchema(document, schema, { child: { name: 'fluo', rank: 1 } })).toBe(true);
      for (const child of [
        { name: 1, rank: 1 },
        { name: 'ab', rank: 1 },
        { name: 'fluo', rank: 'one' },
        { name: 'fluo', rank: 0 },
        { name: 1, rank: 'one' },
        { name: 'fluo' },
        { rank: 1 },
        { name: 'fluo', rank: 1, extra: true },
      ]) {
        expect(acceptsSchema(document, schema, { child }), JSON.stringify(child)).toBe(false);
      }
    }

    const eachSchema =
      document.paths['/nested-composition/multi-each']?.post?.requestBody?.content['application/json'].schema;
    if (!eachSchema) {
      throw new Error('Expected collection request body');
    }
    expect(acceptsSchema(document, eachSchema, { items: [{ name: 'fluo', rank: 1 }] })).toBe(true);
    for (const item of [
      { name: 1, rank: 1 },
      { name: 'fluo', rank: 0 },
      { name: 'fluo', rank: 1, extra: true },
    ]) {
      expect(acceptsSchema(document, eachSchema, { items: [item] })).toBe(false);
    }
    for (const [name, valid, extra] of [
      ['NamedChildDto', { name: 'fluo' }, { name: 'fluo', rank: 1 }],
      ['RankedChildDto', { rank: 1 }, { name: 'fluo', rank: 1 }],
    ] as const) {
      const standalone = document.components?.schemas?.[name];
      if (!standalone) {
        throw new Error(`Expected standalone schema: ${name}`);
      }
      expect(standalone.additionalProperties).toBe(false);
      expect(acceptsSchema(document, standalone, valid)).toBe(true);
      expect(acceptsSchema(document, standalone, extra)).toBe(false);
    }
    expect(
      document.paths['/nested-composition/named']?.post?.responses['200'].content?.['application/json'].schema,
    ).toEqual({ $ref: '#/components/schemas/NamedChildDto' });
  });

  it('preserves both constraints and requiredness for overlapping nested target properties', () => {
    class LowerBoundDto {
      @IsNumber()
      @Min(1)
      score = 1;
    }

    class UpperBoundDto {
      @IsNumber()
      @Max(5)
      score = 5;
    }

    class ScoredRequest {
      @FromBody()
      @ValidateNested(() => LowerBoundDto)
      @ValidateNested(() => UpperBoundDto)
      child = {};
    }

    @Controller('/scores')
    class ScoresController {
      @Post('/')
      @RequestDto(ScoredRequest)
      create() {}
    }

    const document = buildOpenApiDocument({
      defaultErrorResponsesPolicy: 'omit',
      sources: [{ controllerToken: ScoresController }],
      title: 'Scores API',
      version: '1.0.0',
    });

    const schema = document.paths['/scores']?.post?.requestBody?.content['application/json'].schema;
    if (!schema) {
      throw new Error('Expected scored request body');
    }
    expect(acceptsSchema(document, schema, { child: { score: 3 } })).toBe(true);
    for (const child of [{ score: 0 }, { score: 6 }, { score: 'three' }, {}, { score: 3, extra: true }]) {
      expect(acceptsSchema(document, schema, { child })).toBe(false);
    }
  });

  it.each([false, true])(
    'keeps recursive nested composition isolated with reversed extra-model registration: %s',
    (reverse) => {
      class NamedChildDto {
        @IsString()
        name = '';

        @IsOptional()
        @ValidateNested(() => NamedChildDto)
        @ValidateNested(() => RankedChildDto)
        next?: unknown;
      }

      class RankedChildDto {
        @IsNumber()
        @Min(1)
        rank = 1;
      }

      // This real DTO name also competes with the generated composition variant.
      const SameNameDto = class NamedChildDtoNestedTarget {
        @IsString()
        own = '';
      };

      class RecursiveRequest {
        @FromBody('nested_child')
        @ValidateNested(() => NamedChildDto)
        @ValidateNested(() => RankedChildDto)
        child = {};

        @FromBody()
        @ValidateNested(() => NamedChildDto)
        standalone = {};
      }

      @Controller('/recursive')
      class RecursiveController {
        @Post('/')
        @RequestDto(RecursiveRequest)
        @ApiResponse({ status: 200, type: RecursiveRequest })
        create() {}
      }

      const models = [NamedChildDto, RankedChildDto, SameNameDto];
      const document = buildOpenApiDocument({
        defaultErrorResponsesPolicy: 'omit',
        extraModels: reverse ? [...models].reverse() : models,
        sources: [{ controllerToken: RecursiveController }],
        title: 'Recursive API',
        version: '1.0.0',
      });

      const request = document.paths['/recursive']?.post?.requestBody?.content['application/json'].schema;
      const response = document.paths['/recursive']?.post?.responses['200'].content?.['application/json'].schema;
      if (!request || !response) {
        throw new Error('Expected request and response schemas');
      }
      const child = { name: 'fluo', rank: 1, next: { name: 'leaf', rank: 2 } };
      expect(acceptsSchema(document, request, { nested_child: child, standalone: { name: 'fluo' } })).toBe(true);
      expect(acceptsSchema(document, response, { child, standalone: { name: 'fluo' } })).toBe(true);
      expect(acceptsSchema(document, request, { child, standalone: { name: 'fluo' } })).toBe(false);
      expect(acceptsSchema(document, response, { nested_child: child, standalone: { name: 'fluo' } })).toBe(false);
      for (const next of [
        { name: 'leaf' },
        { name: 1, rank: 2 },
        { name: 'leaf', rank: 0 },
        { name: 'leaf', rank: 2, extra: true },
      ]) {
        expect(
          acceptsSchema(document, request, { nested_child: { ...child, next }, standalone: { name: 'fluo' } }),
        ).toBe(false);
      }
      expect(acceptsSchema(document, request, { nested_child: child, standalone: { name: 'fluo', rank: 1 } })).toBe(
        false,
      );

      // Serializing the real document must terminate and every emitted ref must resolve.
      const serialized: unknown = JSON.parse(JSON.stringify(document));
      function checkReferences(value: unknown): void {
        if (typeof value !== 'object' || value === null) {
          return;
        }
        for (const [key, item] of Object.entries(value)) {
          if (key === '$ref' && typeof item === 'string') {
            expect(document.components?.schemas?.[item.slice('#/components/schemas/'.length)], item).toBeDefined();
          } else {
            checkReferences(item);
          }
        }
      }
      checkReferences(serialized);
    },
  );
});
