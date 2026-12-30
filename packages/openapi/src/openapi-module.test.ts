import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import * as corePublicApi from '@fluojs/core';
import { IsArray, IsBoolean, IsOptional, IsString, MinLength, ValidateNested } from '@fluojs/validation';
import { IntersectionType, OmitType, PartialType, PickType } from '@fluojs/validation/mapped-types';
import * as httpPublicApi from '@fluojs/http';
import {
  Controller,
  Get,
  Post,
  Produces,
  UseGuards,
  UseInterceptors,
  Version,
  createHandlerMapping,
  type CallHandler,
  type FrameworkRequest,
  type FrameworkResponse,
  type GuardContext,
  type HandlerSource,
  type InterceptorContext,
  type MiddlewareContext,
  type Next,
} from '@fluojs/http';
import { FromBody, FromCookie, FromHeader, FromPath, FromQuery, Optional, RequestDto } from '@fluojs/http';
import { FluoFactory, defineModule } from '@fluojs/runtime';
import { bootstrapHttpAdapterApplication } from '@fluojs/runtime/internal/http-adapter';
import { NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';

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
import * as openApiPublicApi from './index.js';
import { OpenApiModule, type OpenApiModuleOptions } from './openapi-module.js';
import { cloneSnapshotValue } from './snapshot.js';
import { type OpenApiDocument, OpenApiDocumentBuilder } from './schema-builder.js';

type TestFrameworkResponse = FrameworkResponse & { body?: unknown };

type TestCloseable = {
  close(signal?: string): Promise<void>;
};

const teardownCallbacks: Array<() => Promise<void>> = [];
const explicitlyClosedApps = new WeakSet<TestCloseable>();

async function runTeardownCallbacks(): Promise<void> {
  const errors: unknown[] = [];

  while (teardownCallbacks.length > 0) {
    try {
      await teardownCallbacks.pop()?.();
    } catch (error) {
      errors.push(error);
    }
  }

  if (errors.length > 1) {
    throw new AggregateError(errors, 'OpenAPI test teardown failed.');
  }

  if (errors.length === 1) {
    throw errors[0];
  }
}

async function closeRegisteredApp<T extends TestCloseable>(app: T): Promise<void> {
  await app.close();
  explicitlyClosedApps.add(app);
}

function registerAppForCleanup<T extends TestCloseable>(app: T): T {
  teardownCallbacks.push(async () => {
    if (explicitlyClosedApps.has(app)) {
      return;
    }

    await app.close();
    explicitlyClosedApps.add(app);
  });

  return app;
}

function registerResponseForCleanup<T extends Response>(response: T): T {
  teardownCallbacks.push(async () => {
    if (!response.body || response.bodyUsed) {
      return;
    }

    await response.body.cancel();
  });

  return response;
}

async function fetchForTest(...args: Parameters<typeof fetch>): Promise<Response> {
  return registerResponseForCleanup(await fetch(...args));
}

afterEach(runTeardownCallbacks);

function createRequest(method: string, path: string): FrameworkRequest {
  return {
    body: undefined,
    cookies: {},
    headers: {},
    method,
    params: {},
    path,
    query: {},
    raw: {},
    url: path,
  };
}

function createResponse(): TestFrameworkResponse {
  return {
    committed: false,
    headers: {},
    redirect(status, location) {
      this.setStatus(status);
      this.setHeader('location', location);
      this.committed = true;
    },
    send(body) {
      this.body = body;
      this.committed = true;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    setStatus(code) {
      this.statusCode = code;
      this.statusSet = true;
    },
    statusCode: undefined,
    statusSet: false,
  };
}

function readRepoTextFile(pathFromRepoRoot: string): string {
  return readFileSync(new URL(`../../../${pathFromRepoRoot}`, import.meta.url), 'utf8');
}

function extractTypeScriptExamples(markdown: string): string[] {
  return [...markdown.matchAll(/```(?:typescript|ts)\n([\s\S]*?)```/g)].map((match) => match[1] ?? '');
}

function extractNamedImports(source: string, packageName: string): string[] {
  const importPattern = new RegExp(`^import\\s*{([^}]*)}\\s*from\\s*['"]${packageName}['"];?$`, 'gm');
  const imports: string[] = [];

  for (const match of source.matchAll(importPattern)) {
    const importList = match[1] ?? '';

    for (const specifier of importList.split(',')) {
      const importedName = specifier
        .trim()
        .split(/\s+as\s+/u)[0]
        ?.trim();

      if (importedName) {
        imports.push(importedName);
      }
    }
  }

  return imports;
}

function expectExamplesToUsePublicExports(markdownPath: string): void {
  const examples = extractTypeScriptExamples(readRepoTextFile(markdownPath));

  expect(examples.length).toBeGreaterThan(0);

  for (const example of examples) {
    expect(example).not.toContain('ApiProperty');

    for (const exportedName of extractNamedImports(example, '@fluojs/openapi')) {
      expect(openApiPublicApi).toHaveProperty(exportedName);
    }

    for (const exportedName of extractNamedImports(example, '@fluojs/http')) {
      expect(httpPublicApi).toHaveProperty(exportedName);
    }

    for (const exportedName of extractNamedImports(example, '@fluojs/core')) {
      expect(corePublicApi).toHaveProperty(exportedName);
    }
  }
}

function hasAddressMethod(value: unknown): value is { address(): AddressInfo | string | null } {
  return typeof value === 'object' && value !== null && 'address' in value && typeof value.address === 'function';
}

function resolveAssignedPort(adapter: { getServer?: () => unknown }): number {
  const server = adapter.getServer?.();

  if (!hasAddressMethod(server)) {
    throw new Error('Expected the OpenAPI test adapter to expose an addressable server.');
  }

  const address = server.address();

  if (!address || typeof address === 'string') {
    throw new Error('Expected the OpenAPI test adapter to expose an assigned TCP port.');
  }

  return address.port;
}

function resolveSwaggerUiDocumentUrl(html: string, pathname: string): string {
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
  if (!script) {
    throw new Error('Expected the Swagger UI inline script.');
  }
  const urls: string[] = [];
  const window = { location: { pathname } };

  new Function('window', 'SwaggerUIBundle', script)(window, (options: { url: string }) => {
    urls.push(options.url);
  });

  expect(urls).toHaveLength(1);
  expect(window).not.toHaveProperty('ui');
  const url = urls[0];
  if (typeof url !== 'string') {
    throw new Error('Expected SwaggerUIBundle to receive a document URL.');
  }
  return url;
}

describe('OpenApiModule', () => {
  it.each(['forRoot', 'forRootAsync'] as const)(
    '%s serves nested target forms and resolves forward factories only at bootstrap',
    async (registration) => {
      let factoryCalls = 0;
      class ChildDto {
        @FromBody('external_name')
        @IsString()
        @MinLength(2)
        name = '';

        constructor() {
          throw new Error('Schema generation must not construct DTOs.');
        }
      }
      function childFactory() {
        if (new.target) {
          throw new TypeError('Factories must be called without new.');
        }
        factoryCalls += 1;
        return ChildDto;
      }
      function forwardFactory() {
        if (new.target) {
          throw new TypeError('Factories must be called without new.');
        }
        factoryCalls += 1;
        return ForwardChildDto;
      }
      class ParentDto {
        @FromBody()
        @ValidateNested(ChildDto)
        direct?: ChildDto;

        @FromBody()
        @ValidateNested(childFactory)
        lazy?: ChildDto;

        @FromBody()
        @ValidateNested(() => ChildDto)
        arrow?: ChildDto;

        @FromBody()
        @ValidateNested(forwardFactory)
        forward?: ChildDto;
      }
      expect(factoryCalls).toBe(0);
      @Controller('/nested-targets')
      class NestedController {
        @Post('/')
        @RequestDto(ParentDto)
        @ApiResponse({ status: 200, type: ParentDto })
        create() {}
      }
      const options = {
        defaultErrorResponsesPolicy: 'omit' as const,
        extraModels: [ParentDto],
        sources: [{ controllerToken: NestedController }],
        title: 'Nested targets',
        version: '1',
      };
      const openApiModule =
        registration === 'forRoot'
          ? OpenApiModule.forRoot(options)
          : OpenApiModule.forRootAsync({ useFactory: async () => options });
      expect(factoryCalls).toBe(0);
      class ForwardChildDto extends ChildDto {}
      class AppModule {}
      defineModule(AppModule, { controllers: [NestedController], imports: [openApiModule] });
      const app = registerAppForCleanup(await FluoFactory.create(AppModule));
      const response = createResponse();

      await app.dispatch(createRequest('GET', '/openapi.json'), response);

      expect(response.statusCode).toBe(200);
      const document = response.body as OpenApiDocument;
      const schemas = document.components?.schemas;
      expect(document.paths['/nested-targets']?.post?.requestBody?.content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/ParentDtoRequestBody',
      });
      expect(document.paths['/nested-targets']?.post?.responses['200'].content?.['application/json'].schema).toEqual({
        $ref: '#/components/schemas/ParentDto',
      });
      for (const [parent, suffix, name] of [
        ['ParentDtoRequestBody', 'Request', 'external_name'],
        ['ParentDto', '', 'name'],
      ]) {
        expect(schemas?.[parent]?.required).toEqual(['direct', 'lazy', 'arrow', 'forward']);
        expect(schemas?.[parent]?.properties).toEqual({
          direct: { $ref: `#/components/schemas/ChildDto${suffix}` },
          lazy: { $ref: `#/components/schemas/ChildDto${suffix}` },
          arrow: { $ref: `#/components/schemas/ChildDto${suffix}` },
          forward: { $ref: `#/components/schemas/ForwardChildDto${suffix}` },
        });
        for (const child of ['ChildDto', 'ForwardChildDto']) {
          expect(schemas?.[`${child}${suffix}`]).toEqual({
            additionalProperties: false,
            properties: { [name]: { minLength: 2, type: 'string' } },
            required: [name],
            type: 'object',
          });
        }
      }
      expect(Object.keys(schemas ?? {}).sort()).toEqual([
        'ChildDto',
        'ChildDtoRequest',
        'ForwardChildDto',
        'ForwardChildDtoRequest',
        'ParentDto',
        'ParentDtoRequestBody',
      ]);
      expect(factoryCalls).toBeGreaterThan(0);
    },
  );

  for (const registration of ['forRoot', 'forRootAsync'] as const) {
    for (const globalPrefix of [undefined, '/', '/api', '/api/v1', '//api//v1///']) {
      it.each([
        { routes: {}, uiPaths: ['/docs'], documentPath: '/openapi.json' },
        {
          routes: { documentPath: '/spec/custom.json', uiPath: '/reference/custom' },
          uiPaths: ['/reference/custom'],
          documentPath: '/spec/custom.json',
        },
        {
          routes: { documentPath: '/spec/audiences.json', uiPath: '/docs/:audience' },
          uiPaths: ['/docs/public', '/docs/admin'],
          documentPath: '/spec/audiences.json',
        },
        {
          routes: { documentPath: '//spec//normalized.json///', uiPath: '//reference//:audience///' },
          uiPaths: ['/reference/public', '/reference/admin'],
          documentPath: '/spec/normalized.json',
        },
        {
          routes: { documentPath: '//spec//literal-$&.json///', uiPath: '//docs//v1.$|///' },
          uiPaths: ['/docs/v1.$|'],
          documentPath: '/spec/literal-$&.json',
        },
        { routes: { documentPath: '/spec/root.json', uiPath: '/' }, uiPaths: ['/'], documentPath: '/spec/root.json' },
      ])(
        `${registration} links $uiPaths to JSON under globalPrefix "${globalPrefix}"`,
        async ({ routes, uiPaths, documentPath }) => {
          const options = { title: 'Resolved URL API', ui: true, version: '4.4.7' };
          const openApiModule =
            registration === 'forRoot'
              ? OpenApiModule.forRoot({ ...options, ...routes })
              : OpenApiModule.forRootAsync({ ...routes, useFactory: async () => options });
          class AppModule {}
          defineModule(AppModule, { imports: [openApiModule] });
          const adapter = NodeHttpApplicationAdapter.create({ port: 0 });
          const app = registerAppForCleanup(
            await bootstrapHttpAdapterApplication(
              AppModule,
              {
                cors: false,
                globalPrefix,
              },
              adapter,
            ),
          );
          await app.listen();
          const origin = `http://127.0.0.1:${String(resolveAssignedPort(adapter))}`;
          const prefix = globalPrefix ? `/${globalPrefix.split('/').filter(Boolean).join('/')}`.replace(/\/$/, '') : '';

          for (const uiPath of uiPaths) {
            for (const trailingSlash of ['', '/']) {
              const pathname =
                uiPath === '/' ? `${prefix}${trailingSlash}` || '/' : `${prefix}${uiPath}${trailingSlash}`;
              const uiResponse = await fetchForTest(`${origin}${pathname}`);
              const html = await uiResponse.text();
              expect(uiResponse.status).toBe(200);
              expect(uiResponse.headers.get('content-type')).toBe('text/html; charset=utf-8');
              const url = resolveSwaggerUiDocumentUrl(html, pathname);

              expect(url).toBe(`${prefix}${documentPath}`);
              const documentResponse = await fetchForTest(`${origin}${url}`);
              expect(documentResponse.status).toBe(200);
              expect(await documentResponse.json()).toMatchObject({
                info: { title: 'Resolved URL API', version: '4.4.7' },
              });
            }
          }
          if (prefix) {
            const unprefixed = await fetchForTest(`${origin}${documentPath}`);
            expect(unprefixed.status).toBe(404);
            await unprefixed.text();
          }
          await closeRegisteredApp(app);
        },
      );
    }
  }

  it.each(
    (['forRoot', 'forRootAsync'] as const).flatMap((registration) =>
      (['sources', 'descriptors'] as const).flatMap((input) =>
        (['class', 'plain'] as const).flatMap((shape) =>
          (['getter', 'cycle'] as const).map((state) => ({ input, registration, shape, state })),
        ),
      ),
    ),
  )(
    '$registration preserves $shape HTTP execution ownership through $input with $state state',
    async ({ input, registration, shape, state }) => {
      let stateReads = 0;
      const calls: Array<{ hook: string; receiver: unknown }> = [];

      class ExecutionHooks {
        state = { calls: 0, nested: { value: 1 } };

        canActivate(context: GuardContext) {
          calls.push({ hook: 'guard', receiver: this });
          this.state.calls += 1;
          expect(context.handler.route.guards?.[0]).toBe(guard);
          return true;
        }

        async intercept(context: InterceptorContext, next: CallHandler) {
          calls.push({ hook: 'interceptor', receiver: this });
          this.state.calls += 1;
          expect(context.handler.route.interceptors?.[0]).toBe(interceptor);
          return next.handle();
        }

        async handle(_context: MiddlewareContext, next: Next) {
          calls.push({ hook: 'middleware', receiver: this });
          this.state.calls += 1;
          await next();
        }
      }

      const hooks = Array.from({ length: 3 }, () => {
        const instance = new ExecutionHooks();
        const hook =
          shape === 'class'
            ? instance
            : {
                canActivate: instance.canActivate,
                handle: instance.handle,
                intercept: instance.intercept,
                state: instance.state,
              };
        Object.defineProperty(
          hook.state.nested,
          'unrelated',
          state === 'getter'
            ? {
                enumerable: true,
                get() {
                  stateReads += 1;
                  return 'execution-owned';
                },
              }
            : { enumerable: true, value: hook.state },
        );
        return hook;
      });
      const [guard, interceptor, middleware] = hooks as [ExecutionHooks, ExecutionHooks, ExecutionHooks];

      @Controller('/owned')
      class OwnedController {
        @UseGuards(guard)
        @UseInterceptors(interceptor)
        @Get('/')
        read() {
          return { ok: true };
        }
      }

      class OwnedModule {}
      defineModule(OwnedModule, {
        controllers: [OwnedController],
        middleware: [middleware],
      });
      const sources = [{ controllerToken: OwnedController, moduleMiddleware: [middleware] }];
      const mapping = createHandlerMapping(sources);
      const descriptor = mapping.descriptors[0]!;
      const options = {
        ...(input === 'sources' ? { sources } : { descriptors: mapping.descriptors }),
        title: 'Ownership API',
        ui: true,
        version: '1.0.0',
      };
      let openApiModule: ReturnType<typeof OpenApiModule.forRoot> | undefined;
      expect(() => {
        openApiModule =
          registration === 'forRoot'
            ? OpenApiModule.forRoot(options)
            : OpenApiModule.forRootAsync({ useFactory: async () => options });
      }).not.toThrow();
      expect(stateReads).toBe(0);
      expect(calls).toEqual([]);

      class AppModule {}
      defineModule(AppModule, { imports: [OwnedModule, openApiModule!] });
      const creating = FluoFactory.create(AppModule).then(registerAppForCleanup);
      await expect(creating).resolves.toBeDefined();
      const app = await creating;
      expect(stateReads).toBe(0);
      expect(calls).toEqual([]);

      for (let request = 0; request < 2; request += 1) {
        const response = createResponse();
        await app.dispatch(createRequest('GET', '/openapi.json'), response);
        expect(response.statusCode).toBe(200);
        expect((response.body as OpenApiDocument).paths['/owned']?.get).toBeDefined();
      }
      const uiResponse = createResponse();
      await app.dispatch(createRequest('GET', '/docs'), uiResponse);
      expect(uiResponse.statusCode).toBe(200);
      expect(uiResponse.body).toContain('Ownership API');
      expect(stateReads).toBe(0);
      expect(calls).toEqual([]);
      expect(descriptor.route.guards?.[0]).toBe(guard);
      expect(descriptor.route.interceptors?.[0]).toBe(interceptor);
      expect(descriptor.metadata.moduleMiddleware[0]).toBe(middleware);
      expect(sources[0]!.moduleMiddleware[0]).toBe(middleware);
      expect(Object.isFrozen(descriptor)).toBe(true);
      expect(Object.isFrozen(descriptor.route)).toBe(true);
      expect(Object.isFrozen(descriptor.metadata.moduleMiddleware)).toBe(true);

      for (const hook of hooks) {
        expect(Object.isFrozen(hook)).toBe(false);
        expect(Object.isFrozen(hook.state)).toBe(false);
        expect(Object.isFrozen(hook.state.nested)).toBe(false);
        hook.state.nested.value = 2;
      }
      const response = createResponse();
      await app.dispatch(createRequest('GET', '/owned'), response);
      expect(response.statusCode).toBe(200);
      expect(response.body).toEqual({ ok: true });
      expect(calls.map(({ hook }) => hook)).toEqual(['middleware', 'guard', 'interceptor']);
      expect(calls[0]?.receiver).toBe(middleware);
      expect(calls[1]?.receiver).toBe(guard);
      expect(calls[2]?.receiver).toBe(interceptor);
      for (const hook of hooks) {
        expect(hook.state.calls).toBe(1);
        expect(hook.state.nested.value).toBe(2);
      }
      expect(stateReads).toBe(0);
    },
  );

  it.each(['forRoot', 'forRootAsync'] as const)(
    '%s isolates nested document data and independent registrations from execution ownership',
    async (registration) => {
      class OriginalRequest {
        @FromBody('name')
        @IsString()
        name = '';
      }
      class ReplacementRequest {
        @FromBody('replacement')
        @IsString()
        replacement = '';
      }
      class ExtraModel {
        @IsString()
        extra = '';
      }
      @Version('2')
      @Controller('/snapshot-source')
      class SourceController {
        @Get('/')
        read() {
          return 'source';
        }
      }
      @Controller('/snapshot-descriptor')
      class DescriptorController {
        @Post('/')
        read() {
          return 'descriptor';
        }

        @ApiResponse({ description: 'Documented response', status: 206, type: ExtraModel })
        @Post('/response')
        response() {
          return { extra: 'response' };
        }
      }
      const sources = [{ controllerToken: SourceController }];
      const request: corePublicApi.Constructor = OriginalRequest;
      const descriptors = createHandlerMapping([{ controllerToken: DescriptorController }]).descriptors.map(
        (descriptor) => ({
          ...descriptor,
          route: {
            ...descriptor.route,
            produces: ['application/original+json'],
            request,
            successStatus: 202,
          },
        }),
      );
      const flows = {
        authorizationCode: {
          authorizationUrl: 'https://auth.example.test/authorize',
          scopes: { read: 'Original scope' },
          tokenUrl: 'https://auth.example.test/token',
        },
      };
      const extraModels = [ExtraModel];
      const swaggerUiAssets = { cssUrl: '/original.css', jsBundleUrl: '/original.js' };
      const options: OpenApiModuleOptions = {
        defaultErrorResponsesPolicy: 'omit',
        descriptors,
        documentTransform: (document) => ({
          ...document,
          info: { ...document.info, title: `${document.info.title} transformed` },
        }),
        extraModels,
        operationPathPrefix: '/api',
        securitySchemes: {
          bearerAuth: { bearerFormat: 'Custom', scheme: 'bearer', type: 'http' },
          oauth: { flows, type: 'oauth2' },
        },
        sources,
        swaggerUiAssets,
        title: 'Original',
        ui: true,
        version: '1',
      };
      const createApp = async (openApiModule: ReturnType<typeof OpenApiModule.forRoot>) => {
        class AppModule {}
        defineModule(AppModule, { imports: [openApiModule] });
        return registerAppForCleanup(await FluoFactory.create(AppModule));
      };
      const register = () =>
        registration === 'forRoot'
          ? OpenApiModule.forRoot(options)
          : OpenApiModule.forRootAsync({ useFactory: async () => options });
      const firstModule = register();
      const secondModule = register();
      // Async factories snapshot on resolution; static registrations snapshot before bootstrap.
      const asyncApps =
        registration === 'forRootAsync' ? [await createApp(firstModule), await createApp(secondModule)] : undefined;

      sources[0]!.controllerToken = DescriptorController;
      sources.push({ controllerToken: SourceController });
      descriptors[0]!.controllerToken = SourceController;
      descriptors[0]!.methodName = 'changed';
      descriptors[0]!.route.path = '/changed';
      descriptors[0]!.route.produces[0] = 'application/changed+json';
      descriptors[1]!.route.produces[0] = 'application/changed+json';
      descriptors[0]!.route.request = ReplacementRequest;
      descriptors[0]!.route.successStatus = 203;
      descriptors.push(descriptors[0]!);
      flows.authorizationCode.scopes.read = 'Changed scope';
      flows.authorizationCode.tokenUrl = 'https://auth.example.test/changed';
      extraModels.length = 0;
      swaggerUiAssets.cssUrl = '/changed.css';
      swaggerUiAssets.jsBundleUrl = '/changed.js';
      options.operationPathPrefix = '/changed-prefix';
      options.title = 'Changed';
      options.documentTransform = (document) => document;
      options.ui = false;

      const apps = asyncApps ?? [await createApp(firstModule), await createApp(secondModule)];
      for (const app of apps) {
        const response = createResponse();
        await app.dispatch(createRequest('GET', '/openapi.json'), response);
        expect(response.statusCode).toBe(200);
        const document = response.body as OpenApiDocument;
        expect(document.info.title).toBe('Original transformed');
        expect(document.paths['/api/v2/snapshot-source']?.get).toBeDefined();
        expect(document.paths['/api/snapshot-descriptor']?.post).toMatchObject({
          requestBody: {
            content: { 'application/json': { schema: { $ref: '#/components/schemas/OriginalRequest' } } },
          },
          responses: { '202': { description: 'OK' } },
        });
        expect(document.paths['/api/snapshot-descriptor']?.post?.responses).toEqual({
          '202': { description: 'OK' },
        });
        expect(document.paths['/api/snapshot-descriptor/response']?.post?.responses).toEqual({
          '206': {
            content: { 'application/original+json': { schema: { $ref: '#/components/schemas/ExtraModel' } } },
            description: 'Documented response',
          },
        });
        expect(document.components?.schemas?.OriginalRequest).toMatchObject({
          properties: { name: { type: 'string' } },
        });
        expect(document.components?.schemas?.ExtraModel).toBeDefined();
        expect(document.components?.schemas?.ReplacementRequest).toBeUndefined();
        expect(document.components?.schemas?.ErrorResponse).toBeUndefined();
        expect(document.components?.securitySchemes).toEqual({
          bearerAuth: { bearerFormat: 'Custom', scheme: 'bearer', type: 'http' },
          oauth: {
            flows: {
              authorizationCode: {
                authorizationUrl: 'https://auth.example.test/authorize',
                scopes: { read: 'Original scope' },
                tokenUrl: 'https://auth.example.test/token',
              },
            },
            type: 'oauth2',
          },
        });
        const uiResponse = createResponse();
        await app.dispatch(createRequest('GET', '/docs'), uiResponse);
        expect(uiResponse.statusCode).toBe(200);
        expect(uiResponse.body).toContain('/original.css');
        expect(uiResponse.body).toContain('/original.js');
        expect(uiResponse.body).not.toContain('/changed.css');
        document.components!.securitySchemes!.oauth!.flows!.authorizationCode!.scopes.read = 'response mutation';
        document.paths['/api/snapshot-descriptor']!.post!.responses['202']!.description = 'response mutation';
        const nextResponse = createResponse();
        await app.dispatch(createRequest('GET', '/openapi.json'), nextResponse);
        expect((nextResponse.body as OpenApiDocument).components?.securitySchemes?.oauth?.flows).toMatchObject({
          authorizationCode: { scopes: { read: 'Original scope' } },
        });
        expect(
          (nextResponse.body as OpenApiDocument).paths['/api/snapshot-descriptor']?.post?.responses['202'],
        ).toEqual({ description: 'OK' });
      }
    },
  );

  it.each(['forRoot', 'forRootAsync'] as const)(
    '%s documents transport omission and nested aliases at the HTTP surface',
    async (registration) => {
      class ChildDto {
        @FromBody('external_name')
        @IsString()
        name = '';
      }
      class InputDto {
        @FromBody()
        @IsOptional()
        @IsString()
        requiredValue = 'initializer';

        @FromBody()
        @Optional()
        @IsString()
        optionalValue = 'preserved';

        @FromBody()
        @ValidateNested(() => ChildDto)
        child = new ChildDto();
      }
      @Controller('/binding-parity')
      class BindingController {
        @Post('/')
        @RequestDto(InputDto)
        create(input: InputDto) {
          return { value: input.requiredValue, optional: input.optionalValue, child: input.child };
        }
      }
      const options = { sources: [{ controllerToken: BindingController }], title: 'Parity', version: '1' };
      class AppModule {}
      defineModule(AppModule, {
        controllers: [BindingController],
        imports: [
          registration === 'forRoot'
            ? OpenApiModule.forRoot(options)
            : OpenApiModule.forRootAsync({ useFactory: async () => options }),
        ],
      });
      const app = registerAppForCleanup(await FluoFactory.create(AppModule));
      const documentResponse = createResponse();
      await app.dispatch(createRequest('GET', '/openapi.json'), documentResponse);
      const document = documentResponse.body as OpenApiDocument;
      const schemaRef = document.paths['/binding-parity']?.post?.requestBody?.content['application/json'].schema.$ref;
      expect(documentResponse.statusCode).toBe(200);
      expect(document.paths['/binding-parity']?.post?.requestBody?.required).toBe(true);
      expect(document.components?.schemas?.[schemaRef?.split('/').pop() ?? '']?.required).toEqual([
        'requiredValue',
        'child',
      ]);

      const missing = createResponse();
      await app.dispatch(
        { ...createRequest('POST', '/binding-parity'), body: { child: { external_name: 'fluo' } } },
        missing,
      );
      expect(missing.statusCode).toBe(400);
      expect(missing.body).toMatchObject({
        error: {
          details: [expect.objectContaining({ code: 'MISSING_FIELD', field: 'requiredValue', source: 'body' })],
        },
      });
      const accepted = createResponse();
      await app.dispatch(
        {
          ...createRequest('POST', '/binding-parity'),
          body: { requiredValue: 'supplied', child: { external_name: 'fluo' } },
        },
        accepted,
      );
      expect(accepted.statusCode).toBe(201);
      expect(accepted.body).toEqual({ value: 'supplied', optional: 'preserved', child: { external_name: 'fluo' } });
      const childRef = document.components?.schemas?.[schemaRef?.split('/').pop() ?? '']?.properties?.child.$ref;
      expect(document.components?.schemas?.[childRef?.split('/').pop() ?? '']?.properties).toEqual({
        external_name: { type: 'string' },
      });

      const malformed = createResponse();
      await app.dispatch(
        {
          ...createRequest('POST', '/binding-parity'),
          body: { requiredValue: 'supplied', child: { external_name: 42 } },
        },
        malformed,
      );
      expect(malformed.statusCode).toBe(400);
      expect(malformed.body).toMatchObject({
        error: { details: [expect.objectContaining({ field: 'child.name' })] },
      });
    },
  );

  it.each(['forRoot', 'forRootAsync'] as const)(
    '%s serves the offline nested parameter projection at documentPath',
    async (registration) => {
      class NamedChild {
        @IsString()
        name = '';
      }

      class RankedChild {
        @IsString()
        rank = '';
      }

      class Parameters {
        @FromQuery('filter')
        @Optional()
        @IsOptional()
        @ValidateNested(() => NamedChild)
        @ValidateNested(() => RankedChild)
        filter = {};

        @FromQuery('validation-only-filter')
        @IsOptional()
        @ValidateNested(() => NamedChild)
        validationOnlyFilter?: NamedChild;

        @FromHeader('x-filters')
        @ValidateNested(() => NamedChild, { each: true })
        @ValidateNested(() => RankedChild, { each: true })
        filters = [];

        @FromPath('id')
        @Optional()
        @ValidateNested(() => NamedChild)
        @ValidateNested(() => RankedChild)
        id = {};

        @FromCookie('session')
        @ValidateNested(() => NamedChild, { each: true })
        @ValidateNested(() => RankedChild, { each: true })
        session = [];
      }

      @Controller('/nested')
      class NestedController {
        @Get('/:id')
        @RequestDto(Parameters)
        read() {}
      }

      const options = {
        defaultErrorResponsesPolicy: 'omit' as const,
        sources: [{ controllerToken: NestedController }],
        title: 'Nested API',
        version: '1.0.0',
      };
      const offline = OpenApiDocumentBuilder.build(options);
      const openApiModule =
        registration === 'forRoot'
          ? OpenApiModule.forRoot({ ...options, documentPath: '/spec/nested.json' })
          : OpenApiModule.forRootAsync({
              documentPath: '/spec/nested.json',
              useFactory: async () => options,
            });
      class AppModule {}
      defineModule(AppModule, {
        controllers: [NestedController],
        imports: [openApiModule],
      });
      const app = registerAppForCleanup(await FluoFactory.create(AppModule));
      const response = createResponse();

      await app.dispatch(createRequest('GET', '/spec/nested.json'), response);

      expect(response.statusCode).toBe(200);
      const document = response.body as OpenApiDocument;
      expect(document).toEqual(offline);
      expect(document.paths['/nested/{id}']?.get?.parameters).toEqual([
        { in: 'query', name: 'filter', required: false, schema: { type: 'string' } },
        { in: 'query', name: 'validation-only-filter', required: true, schema: { type: 'string' } },
        { in: 'header', name: 'x-filters', required: true, schema: { items: { type: 'string' }, type: 'array' } },
        { in: 'path', name: 'id', required: true, schema: { type: 'string' } },
        { in: 'cookie', name: 'session', required: true, schema: { type: 'string' } },
      ]);
      expect(document.components?.schemas).toBeUndefined();
    },
  );

  it.each(['forRoot', 'forRootAsync'] as const)(
    '%s documents body aliases and accepts only documented keys through strict dispatch',
    async (registration) => {
      class ArticleDto {
        @FromBody('post_title')
        @IsString()
        title = '';
      }

      @Controller('/articles')
      class ArticlesController {
        @ApiBody({ description: 'Article input', required: false })
        @RequestDto(ArticleDto)
        @Post('/')
        create(input: ArticleDto) {
          return { title: input.title };
        }
      }

      const options = {
        sources: [{ controllerToken: ArticlesController }],
        title: 'Articles API',
        version: '1.0.0',
      };
      const openApiModule =
        registration === 'forRoot'
          ? OpenApiModule.forRoot(options)
          : OpenApiModule.forRootAsync({ useFactory: async () => options });

      class AppModule {}

      defineModule(AppModule, {
        controllers: [ArticlesController],
        imports: [openApiModule],
      });

      const app = registerAppForCleanup(await FluoFactory.create(AppModule));
      const documentResponse = createResponse();

      await app.dispatch(createRequest('GET', '/openapi.json'), documentResponse);

      expect(documentResponse.statusCode).toBe(200);
      const document = documentResponse.body as OpenApiDocument;
      const requestBody = document.paths['/articles']?.post?.requestBody;
      expect(requestBody).toEqual({
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ArticleDtoRequestBody' } } },
        description: 'Article input',
        required: false,
      });
      expect(document.components?.schemas?.ArticleDtoRequestBody).toEqual({
        additionalProperties: false,
        properties: { post_title: { type: 'string' } },
        required: ['post_title'],
        type: 'object',
      });

      const accepted = createResponse();
      await app.dispatch(
        {
          ...createRequest('POST', '/articles'),
          body: { post_title: 'Accepted' },
        },
        accepted,
      );
      expect(accepted.statusCode).toBe(201);
      expect(accepted.body).toEqual({ title: 'Accepted' });

      const rejected = createResponse();
      await app.dispatch(
        {
          ...createRequest('POST', '/articles'),
          body: { title: 'Rejected' },
        },
        rejected,
      );
      expect(rejected.statusCode).toBe(400);
      expect(rejected.body).toMatchObject({
        error: {
          code: 'BAD_REQUEST',
          details: [expect.objectContaining({ code: 'UNKNOWN_FIELD', field: 'title', source: 'body' })],
        },
      });
    },
  );

  it('runs every cleanup callback before aggregating teardown failures', async () => {
    // Given
    const firstError = new Error('first close failed');
    const secondError = new Error('second close failed');
    const cleanupOrder: string[] = [];
    let cleanupFinished = false;

    registerResponseForCleanup(
      new Response(
        new ReadableStream({
          cancel() {
            cleanupOrder.push('response');
          },
        }),
      ),
    );
    registerAppForCleanup({
      async close() {
        cleanupOrder.push('second app');
        if (!cleanupFinished) {
          throw secondError;
        }
      },
    });
    registerAppForCleanup({
      async close() {
        cleanupOrder.push('first app');
        throw firstError;
      },
    });

    // When
    let cleanupError: unknown;
    try {
      await runTeardownCallbacks();
    } catch (error) {
      cleanupError = error;
    } finally {
      cleanupFinished = true;
    }

    // Then
    expect(cleanupOrder).toEqual(['first app', 'second app', 'response']);
    expect(cleanupError).toBeInstanceOf(AggregateError);
    expect(cleanupError).toMatchObject({ errors: [firstError, secondError] });
  });

  it('surfaces app cleanup failures unless the app was explicitly closed', async () => {
    const closingError = new Error('close failed');
    let closeCalls = 0;

    registerAppForCleanup({
      async close() {
        throw closingError;
      },
    });

    await expect(runTeardownCallbacks()).rejects.toThrow(closingError);

    const explicitlyClosedApp = registerAppForCleanup({
      async close() {
        closeCalls += 1;
      },
    });

    await closeRegisteredApp(explicitlyClosedApp);
    await runTeardownCallbacks();

    expect(closeCalls).toBe(1);
  });

  it('surfaces response body cleanup failures unless the response was consumed', async () => {
    const cancelError = new Error('cancel failed');
    registerResponseForCleanup(
      new Response(
        new ReadableStream({
          cancel() {
            throw cancelError;
          },
        }),
      ),
    );

    await expect(runTeardownCallbacks()).rejects.toThrow(cancelError);

    const consumedResponse = registerResponseForCleanup(new Response('already consumed'));
    await consumedResponse.text();
    await runTeardownCallbacks();

    expect(consumedResponse.bodyUsed).toBe(true);
  });

  it('serves an augmented OpenAPI 3.1 document with DTO schemas at /openapi.json', async () => {
    class AddressDto {
      @FromBody('city')
      @IsString()
      @MinLength(1)
      city = '';
    }

    class CreateUserRequest {
      @FromBody('name')
      @IsString()
      @MinLength(1)
      name = '';

      @FromBody('nickname')
      @Optional()
      @IsOptional()
      @IsString()
      nickname?: string;

      @FromBody('address')
      @ValidateNested(() => AddressDto)
      address = new AddressDto();
    }

    class UserResponseDto {
      @IsString()
      id = '';

      @IsBoolean()
      created = true;
    }

    @ApiTag('users')
    @Controller('/users')
    class UsersController {
      @ApiOperation({ description: 'Creates a new user in the starter system.', summary: 'Create user' })
      @ApiBearerAuth()
      @ApiResponse({ description: 'Created', status: 201, type: UserResponseDto })
      @Get('/')
      listUsers() {
        return [{ id: '1' }];
      }

      @RequestDto(CreateUserRequest)
      @ApiOperation({ summary: 'Create user' })
      @ApiResponse({ description: 'Created', status: 201, type: UserResponseDto })
      @Post('/')
      createUser() {
        return { id: '2' };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: UsersController }],
      title: 'Test API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [UsersController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        components: expect.objectContaining({
          schemas: expect.objectContaining({
            AddressDto: {
              additionalProperties: false,
              properties: {
                city: {
                  minLength: 1,
                  type: 'string',
                },
              },
              required: ['city'],
              type: 'object',
            },
            CreateUserRequest: {
              additionalProperties: false,
              properties: {
                address: {
                  $ref: '#/components/schemas/AddressDto',
                },
                name: {
                  minLength: 1,
                  type: 'string',
                },
                nickname: {
                  type: 'string',
                },
              },
              required: ['name', 'address'],
              type: 'object',
            },
            UserResponseDto: {
              additionalProperties: false,
              properties: {
                created: {
                  type: 'boolean',
                },
                id: {
                  type: 'string',
                },
              },
              required: ['id', 'created'],
              type: 'object',
            },
          }),
          securitySchemes: {
            bearerAuth: {
              bearerFormat: 'JWT',
              scheme: 'bearer',
              type: 'http',
            },
          },
        }),
        info: {
          title: 'Test API',
          version: '1.0.0',
        },
        openapi: '3.1.0',
        paths: {
          '/users': {
            get: expect.objectContaining({
              responses: expect.objectContaining({
                '201': {
                  content: {
                    'application/json': {
                      schema: {
                        $ref: '#/components/schemas/UserResponseDto',
                      },
                    },
                  },
                  description: 'Created',
                },
              }),
              security: [{ bearerAuth: [] }],
              summary: 'Create user',
              tags: ['users'],
            }),
            post: expect.objectContaining({
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      $ref: '#/components/schemas/CreateUserRequest',
                    },
                  },
                },
                required: true,
              },
              responses: expect.objectContaining({
                '201': {
                  content: {
                    'application/json': {
                      schema: {
                        $ref: '#/components/schemas/UserResponseDto',
                      },
                    },
                  },
                  description: 'Created',
                },
              }),
              summary: 'Create user',
              tags: ['users'],
            }),
          },
        },
      }),
    );
  });

  it('keeps canonical OpenAPI examples aligned with the shipped API surface', async () => {
    expectExamplesToUsePublicExports('docs/architecture/openapi-migration.md');
    expectExamplesToUsePublicExports('docs/architecture/openapi-migration.ko.md');

    class UserListResponse {
      @IsString()
      id = '';
    }

    @ApiTag('Users')
    @Controller('/users')
    class UsersController {
      @ApiOperation({ summary: 'List all users' })
      @ApiResponse({ description: 'Success', status: 200, type: UserListResponse })
      @Produces('application/json')
      @Get('/')
      list() {
        return [{ id: '1' }];
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: UsersController }],
      title: 'My API',
      ui: true,
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [UsersController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toMatchObject({
      info: {
        title: 'My API',
        version: '1.0.0',
      },
      openapi: '3.1.0',
      paths: {
        '/users': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/json': {
                    schema: {
                      $ref: '#/components/schemas/UserListResponse',
                    },
                  },
                },
                description: 'Success',
              },
            },
            summary: 'List all users',
            tags: ['Users'],
          },
        },
      },
    });
  });

  it('serves Swagger UI at /docs when ui is enabled', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: HealthController }]).descriptors;
    const openApiModule = OpenApiModule.forRoot({
      descriptors,
      title: 'Docs API',
      ui: true,
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [HealthController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/docs'), response);

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(response.body).toEqual(expect.stringContaining('https://unpkg.com/swagger-ui-dist@5.32.2/swagger-ui.css'));
    expect(response.body).toEqual(
      expect.stringContaining('https://unpkg.com/swagger-ui-dist@5.32.2/swagger-ui-bundle.js'),
    );
    expect(response.body).not.toEqual(expect.stringContaining('https://unpkg.com/swagger-ui-dist@5/'));
    expect(response.body).toEqual(expect.stringContaining('const specUrl = window.location.pathname.replace('));
    expect(response.body).toEqual(expect.stringContaining('url: specUrl'));
    expect(response.body).toEqual(expect.stringContaining('SwaggerUIBundle'));
    expect(response.body).not.toEqual(expect.stringContaining('window.ui'));
  });

  it('does not serve /docs when ui is disabled', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: HealthController }],
      title: 'Docs Disabled API',
      ui: false,
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [HealthController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/docs'), response);

    expect(response.statusCode).toBe(404);
    expect(response.body).toEqual(
      expect.objectContaining({
        error: expect.objectContaining({
          code: 'NOT_FOUND',
          message: 'Swagger UI is disabled.',
          status: 404,
        }),
      }),
    );
  });

  it('escapes Swagger UI HTML title and asset URLs', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: HealthController }],
      swaggerUiAssets: {
        cssUrl: 'https://cdn.example.test/swagger-ui.css?theme="dark"&mode=<safe>',
        jsBundleUrl: 'https://cdn.example.test/swagger-ui-bundle.js?asset="bundle"&mode=<safe>',
      },
      title: '<Docs & "API">',
      ui: true,
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [HealthController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/docs'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(expect.stringContaining('&lt;Docs &amp; &quot;API&quot;&gt;'));
    expect(response.body).toEqual(
      expect.stringContaining('https://cdn.example.test/swagger-ui.css?theme=&quot;dark&quot;&amp;mode=&lt;safe&gt;'),
    );
    expect(response.body).toEqual(
      expect.stringContaining(
        'https://cdn.example.test/swagger-ui-bundle.js?asset=&quot;bundle&quot;&amp;mode=&lt;safe&gt;',
      ),
    );
    expect(response.body).not.toEqual(expect.stringContaining('<Docs & "API">'));
  });

  it('serves prefix-aware Swagger UI when globalPrefix is configured', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    const descriptors = createHandlerMapping([{ controllerToken: HealthController }]).descriptors;
    const openApiModule = OpenApiModule.forRoot({
      descriptors,
      title: 'Docs API',
      ui: true,
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [HealthController],
      imports: [openApiModule],
    });

    const adapter = NodeHttpApplicationAdapter.create({ port: 0 });
    const app = registerAppForCleanup(
      await bootstrapHttpAdapterApplication(
        AppModule,
        {
          cors: false,
          globalPrefix: '/api',
        },
        adapter,
      ),
    );

    await app.listen();
    const port = resolveAssignedPort(adapter);

    const [docsResponse, docsTrailingSlashResponse, specResponse, unprefixedSpecResponse] = await Promise.all([
      fetchForTest(`http://127.0.0.1:${String(port)}/api/docs`),
      fetchForTest(`http://127.0.0.1:${String(port)}/api/docs/`),
      fetchForTest(`http://127.0.0.1:${String(port)}/api/openapi.json`),
      fetchForTest(`http://127.0.0.1:${String(port)}/openapi.json`),
    ]);
    const docsHtml = await docsResponse.text();
    const docsTrailingHtml = await docsTrailingSlashResponse.text();

    expect(docsResponse.status).toBe(200);
    expect(docsHtml).toContain('https://unpkg.com/swagger-ui-dist@5.32.2/swagger-ui.css');
    expect(docsHtml).toContain('https://unpkg.com/swagger-ui-dist@5.32.2/swagger-ui-bundle.js');
    expect(docsHtml).toContain('const specUrl = window.location.pathname.replace(');
    expect(docsHtml).toContain('url: specUrl');
    expect(docsHtml).not.toContain('window.ui');
    expect(docsTrailingSlashResponse.status).toBe(200);
    expect(docsTrailingHtml).toContain('https://unpkg.com/swagger-ui-dist@5.32.2/swagger-ui.css');
    expect(docsTrailingHtml).toContain('https://unpkg.com/swagger-ui-dist@5.32.2/swagger-ui-bundle.js');
    expect(docsTrailingHtml).toContain('const specUrl = window.location.pathname.replace(');
    expect(docsTrailingHtml).toContain('url: specUrl');
    expect(docsTrailingHtml).not.toContain('window.ui');
    expect(specResponse.status).toBe(200);
    expect(unprefixedSpecResponse.status).toBe(404);
    expect(resolveSwaggerUiDocumentUrl(docsHtml, '/api/docs')).toBe('/api/openapi.json');
    expect(resolveSwaggerUiDocumentUrl(docsTrailingHtml, '/api/docs/')).toBe('/api/openapi.json');
    expect(await specResponse.json()).toMatchObject({ info: { title: 'Docs API', version: '1.0.0' } });
    await unprefixedSpecResponse.text();

    await closeRegisteredApp(app);
  });

  it('documents cookie parameters and optional-only request bodies accurately', async () => {
    class SessionCookieRequest {
      @FromCookie('session')
      @IsString()
      session = '';
    }

    class PatchProfileRequest {
      @FromBody('nickname')
      @Optional()
      @IsOptional()
      @IsString()
      nickname?: string;
    }

    @Controller('/profile')
    class ProfileController {
      @Get('/session')
      @RequestDto(SessionCookieRequest)
      getSession() {
        return { ok: true };
      }

      @Post('/optional')
      @RequestDto(PatchProfileRequest)
      updateProfile() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: ProfileController }],
      title: 'Profile API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [ProfileController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        paths: expect.objectContaining({
          '/profile/session': expect.objectContaining({
            get: expect.objectContaining({
              parameters: [
                {
                  in: 'cookie',
                  name: 'session',
                  required: true,
                  schema: {
                    type: 'string',
                  },
                },
              ],
            }),
          }),
          '/profile/optional': expect.objectContaining({
            post: expect.objectContaining({
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      $ref: '#/components/schemas/PatchProfileRequest',
                    },
                  },
                },
              },
            }),
          }),
        }),
      }),
    );

    expect(
      (response.body as { paths: Record<string, { post?: { requestBody?: { required?: boolean } } }> }).paths[
        '/profile/optional'
      ]?.post?.requestBody?.required,
    ).toBeUndefined();
  });

  it('emits URI-versioned paths and operation ids for versioned handlers', async () => {
    @Version('1')
    @Controller('/users')
    class UsersController {
      @Get('/')
      listUsers() {
        return [{ id: '1' }];
      }

      @Version('2')
      @Post('/')
      createUser() {
        return { id: '2' };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: UsersController }],
      title: 'Versioned API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [UsersController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        paths: {
          '/v1/users': {
            get: expect.objectContaining({
              operationId: 'UsersController_listUsers_get_v1_users',
            }),
          },
          '/v2/users': {
            post: expect.objectContaining({
              operationId: 'UsersController_createUser_post_v2_users',
            }),
          },
        },
      }),
    );
  });

  it('emits preserved request schemas for mapped DTO helpers', async () => {
    class CreateUserRequest {
      @FromBody('name')
      @IsString()
      @MinLength(1)
      name = '';

      @FromBody('email')
      @IsString()
      email = '';
    }

    class AddressRequest {
      @FromBody('city')
      @IsString()
      city = '';
    }

    const PickedUserRequest = PickType(CreateUserRequest, ['name']);
    const OmittedUserRequest = OmitType(CreateUserRequest, ['email']);
    const CreateUserWithAddressRequest = IntersectionType(CreateUserRequest, AddressRequest);

    @Controller('/mapped')
    class MappedController {
      @RequestDto(PickedUserRequest)
      @Post('/pick')
      pick() {
        return { ok: true };
      }

      @RequestDto(OmittedUserRequest)
      @Post('/omit')
      omit() {
        return { ok: true };
      }

      @RequestDto(CreateUserWithAddressRequest)
      @Post('/intersection')
      intersection() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: MappedController }],
      title: 'Mapped Type API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [MappedController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        components: expect.objectContaining({
          schemas: expect.objectContaining({
            CreateUserRequestPickType: {
              additionalProperties: false,
              properties: {
                name: {
                  minLength: 1,
                  type: 'string',
                },
              },
              required: ['name'],
              type: 'object',
            },
            CreateUserRequestOmitType: {
              additionalProperties: false,
              properties: {
                name: {
                  minLength: 1,
                  type: 'string',
                },
              },
              required: ['name'],
              type: 'object',
            },
            CreateUserRequestAddressRequestIntersectionType: {
              additionalProperties: false,
              properties: {
                city: {
                  type: 'string',
                },
                email: {
                  type: 'string',
                },
                name: {
                  minLength: 1,
                  type: 'string',
                },
              },
              required: ['name', 'email', 'city'],
              type: 'object',
            },
          }),
        }),
        paths: expect.objectContaining({
          '/mapped/pick': expect.objectContaining({
            post: expect.objectContaining({
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      $ref: '#/components/schemas/CreateUserRequestPickType',
                    },
                  },
                },
                required: true,
              },
            }),
          }),
          '/mapped/omit': expect.objectContaining({
            post: expect.objectContaining({
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      $ref: '#/components/schemas/CreateUserRequestOmitType',
                    },
                  },
                },
                required: true,
              },
            }),
          }),
          '/mapped/intersection': expect.objectContaining({
            post: expect.objectContaining({
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      $ref: '#/components/schemas/CreateUserRequestAddressRequestIntersectionType',
                    },
                  },
                },
                required: true,
              },
            }),
          }),
        }),
      }),
    );
  });

  it('emits optional request body and parameter semantics for PartialType DTOs', async () => {
    class UpdateUserRequest {
      @FromBody('name')
      @IsString()
      @MinLength(1)
      name = '';

      @FromQuery('role')
      @IsString()
      role = '';
    }

    const PartialUpdateUserRequest = PartialType(UpdateUserRequest);

    @Controller('/partial')
    class PartialController {
      @RequestDto(PartialUpdateUserRequest)
      @Post('/users')
      updateUser() {
        return { ok: true };
      }

      @RequestDto(PartialUpdateUserRequest)
      @Get('/users')
      filterUsers() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: PartialController }],
      title: 'Partial API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [PartialController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        components: expect.objectContaining({
          schemas: expect.objectContaining({
            UpdateUserRequestPartialTypeRequestBody: {
              additionalProperties: false,
              properties: {
                name: {
                  minLength: 1,
                  type: 'string',
                },
              },
              type: 'object',
            },
          }),
        }),
        paths: expect.objectContaining({
          '/partial/users': expect.objectContaining({
            get: expect.objectContaining({
              parameters: [
                {
                  in: 'query',
                  name: 'role',
                  required: false,
                  schema: {
                    type: 'string',
                  },
                },
              ],
            }),
            post: expect.objectContaining({
              parameters: [
                {
                  in: 'query',
                  name: 'role',
                  required: false,
                  schema: {
                    type: 'string',
                  },
                },
              ],
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      $ref: '#/components/schemas/UpdateUserRequestPartialTypeRequestBody',
                    },
                  },
                },
              },
            }),
          }),
        }),
      }),
    );

    expect(
      (response.body as { paths: Record<string, { post?: { requestBody?: { required?: boolean } } }> }).paths[
        '/partial/users'
      ]?.post?.requestBody?.required,
    ).toBeUndefined();
  });

  it('omits requestBody when request DTO has no body-bound fields', async () => {
    class SearchRequest {
      @FromQuery('q')
      @IsString()
      query = '';

      @IsString()
      unboundHint = '';
    }

    @Controller('/implicit')
    class ImplicitController {
      @RequestDto(SearchRequest)
      @Post('/search')
      search() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: ImplicitController }],
      title: 'Implicit DTO API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [ImplicitController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);

    const document = response.body as {
      paths: Record<string, { post?: { parameters?: unknown[]; requestBody?: unknown } }>;
    };

    expect(document.paths['/implicit/search']?.post?.parameters).toEqual([
      {
        in: 'query',
        name: 'q',
        required: true,
        schema: { type: 'string' },
      },
    ]);
    expect(document.paths['/implicit/search']?.post?.requestBody).toBeUndefined();
  });

  it('emits correct response schemas when mapped DTO helpers are used with @ApiResponse', async () => {
    class UserResponseDto {
      @IsString()
      id = '';

      @IsString()
      name = '';

      @IsString()
      email = '';
    }

    const UserSummaryResponse = PickType(UserResponseDto, ['id', 'name']);
    const UserWithoutEmailResponse = OmitType(UserResponseDto, ['email']);
    const PartialUserResponse = PartialType(UserResponseDto);

    @Controller('/users')
    class UsersController {
      @ApiResponse({ description: 'User summary', status: 200, type: UserSummaryResponse })
      @Get('/summary')
      getSummary() {
        return { id: '1', name: 'Alice' };
      }

      @ApiResponse({ description: 'User without email', status: 200, type: UserWithoutEmailResponse })
      @Get('/no-email')
      getWithoutEmail() {
        return { id: '1', name: 'Alice' };
      }

      @ApiResponse({ description: 'Partial user', status: 200, type: PartialUserResponse })
      @Get('/partial')
      getPartial() {
        return { id: '1' };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: UsersController }],
      title: 'Response Mapped Type API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [UsersController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        components: expect.objectContaining({
          schemas: expect.objectContaining({
            UserResponseDtoPickType: {
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
              },
              required: ['id', 'name'],
              type: 'object',
            },
            UserResponseDtoOmitType: {
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
              },
              required: ['id', 'name'],
              type: 'object',
            },
            UserResponseDtoPartialType: {
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                email: { type: 'string' },
              },
              type: 'object',
            },
          }),
        }),
        paths: expect.objectContaining({
          '/users/summary': {
            get: expect.objectContaining({
              responses: expect.objectContaining({
                '200': {
                  content: {
                    'application/json': {
                      schema: { $ref: '#/components/schemas/UserResponseDtoPickType' },
                    },
                  },
                  description: 'User summary',
                },
              }),
            }),
          },
          '/users/no-email': {
            get: expect.objectContaining({
              responses: expect.objectContaining({
                '200': {
                  content: {
                    'application/json': {
                      schema: { $ref: '#/components/schemas/UserResponseDtoOmitType' },
                    },
                  },
                  description: 'User without email',
                },
              }),
            }),
          },
          '/users/partial': {
            get: expect.objectContaining({
              responses: expect.objectContaining({
                '200': {
                  content: {
                    'application/json': {
                      schema: { $ref: '#/components/schemas/UserResponseDtoPartialType' },
                    },
                  },
                  description: 'Partial user',
                },
              }),
            }),
          },
        }),
      }),
    );
  });

  it('does not emit nested parameter refs that runtime binding cannot consume', async () => {
    class FilterDto {
      @IsString()
      term = '';
    }

    class SearchRequest {
      @FromQuery('filter')
      @ValidateNested(() => FilterDto)
      filter = new FilterDto();
    }

    @Controller('/search')
    class SearchController {
      @Get('/')
      @RequestDto(SearchRequest)
      search() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: SearchController }],
      title: 'Search API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [SearchController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        paths: expect.objectContaining({
          '/search': {
            get: expect.objectContaining({
              parameters: [
                {
                  in: 'query',
                  name: 'filter',
                  required: true,
                  schema: {
                    type: 'string',
                  },
                },
              ],
            }),
          },
        }),
      }),
    );

    const document = response.body as {
      components?: { schemas?: Record<string, unknown> };
    };

    expect(document.components?.schemas?.FilterDto).toBeUndefined();
  });

  it('uses source-aware scalar schemas for path and cookie parameters', async () => {
    class SearchRequest {
      @FromPath('id')
      @IsArray()
      id: string[] = [];

      @FromCookie('session')
      @IsArray()
      session: string[] = [];

      @FromQuery('tags')
      @IsArray()
      tags: string[] = [];

      @FromHeader('x-tags')
      @IsArray()
      headerTags: string[] = [];
    }

    @Controller('/search')
    class SearchController {
      @Get('/:id')
      @RequestDto(SearchRequest)
      search() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: SearchController }],
      title: 'Search API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [SearchController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);

    const document = response.body as {
      paths: Record<string, { get?: { parameters?: Array<{ in: string; name: string; schema: { type?: string } }> } }>;
    };

    expect(document.paths['/search/{id}']?.get?.parameters).toEqual(
      expect.arrayContaining([
        {
          in: 'path',
          name: 'id',
          required: true,
          schema: { type: 'string' },
        },
        {
          in: 'cookie',
          name: 'session',
          required: true,
          schema: { type: 'string' },
        },
        {
          in: 'query',
          name: 'tags',
          required: true,
          schema: { items: {}, type: 'array' },
        },
        {
          in: 'header',
          name: 'x-tags',
          required: true,
          schema: { items: {}, type: 'array' },
        },
      ]),
    );
  });

  it('allows explicit request decorators to override inferred request docs', async () => {
    class UpdateUserRequest {
      @FromPath('id')
      @IsString()
      id = '';

      @FromQuery('expand')
      @IsString()
      expand = '';

      @FromHeader('x-request-id')
      @IsString()
      requestId = '';

      @FromCookie('session')
      @IsString()
      session = '';

      @FromBody('name')
      @IsString()
      name = '';
    }

    @Controller('/users')
    class UsersController {
      @Post('/:id')
      @RequestDto(UpdateUserRequest)
      @ApiParam('id', { description: 'Numeric user id', schema: { type: 'integer' } })
      @ApiQuery('expand', {
        description: 'Documented expand override',
        required: false,
        schema: { enum: ['profile'], type: 'string' },
      })
      @ApiHeader('x-request-id', {
        description: 'Documented request id override',
        required: false,
        schema: { pattern: '^req_', type: 'string' },
      })
      @ApiCookie('session', {
        description: 'Documented session override',
        required: false,
        schema: { pattern: '^session_', type: 'string' },
      })
      @ApiBody({
        content: {
          'application/json': {
            schema: {
              properties: {
                displayName: { type: 'string' },
              },
              required: ['displayName'],
              type: 'object',
            },
          },
        },
        description: 'Explicitly documented body',
        required: true,
      })
      updateUser() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: UsersController }],
      title: 'Explicit request docs API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [UsersController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);

    const document = response.body as {
      paths: Record<
        string,
        {
          post?: {
            parameters?: Array<{
              description?: string;
              in: string;
              name: string;
              required?: boolean;
              schema?: unknown;
            }>;
            requestBody?: unknown;
          };
        }
      >;
    };
    const operation = document.paths['/users/{id}']?.post;
    const parameters = operation?.parameters ?? [];

    expect(parameters.filter((parameter) => parameter.in === 'path' && parameter.name === 'id')).toEqual([
      {
        description: 'Numeric user id',
        in: 'path',
        name: 'id',
        required: true,
        schema: { type: 'integer' },
      },
    ]);
    expect(parameters.filter((parameter) => parameter.in === 'query' && parameter.name === 'expand')).toEqual([
      {
        description: 'Documented expand override',
        in: 'query',
        name: 'expand',
        required: false,
        schema: { enum: ['profile'], type: 'string' },
      },
    ]);
    expect(parameters.filter((parameter) => parameter.in === 'header' && parameter.name === 'x-request-id')).toEqual([
      {
        description: 'Documented request id override',
        in: 'header',
        name: 'x-request-id',
        required: false,
        schema: { pattern: '^req_', type: 'string' },
      },
    ]);
    expect(parameters.filter((parameter) => parameter.in === 'cookie' && parameter.name === 'session')).toEqual([
      {
        description: 'Documented session override',
        in: 'cookie',
        name: 'session',
        required: false,
        schema: { pattern: '^session_', type: 'string' },
      },
    ]);
    expect(operation?.requestBody).toEqual({
      content: {
        'application/json': {
          schema: {
            properties: {
              displayName: { type: 'string' },
            },
            required: ['displayName'],
            type: 'object',
          },
        },
      },
      description: 'Explicitly documented body',
      required: true,
    });
  });

  it('adds default error responses when @ApiResponse is absent', async () => {
    @Controller('/errors')
    class ErrorsController {
      @Get('/default')
      defaultHandler() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: ErrorsController }],
      title: 'Errors API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [ErrorsController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        components: expect.objectContaining({
          schemas: expect.objectContaining({
            ErrorResponse: {
              additionalProperties: false,
              properties: {
                error: {
                  additionalProperties: false,
                  properties: {
                    code: { type: 'string' },
                    details: {
                      items: {
                        additionalProperties: false,
                        properties: {
                          code: { type: 'string' },
                          field: { type: 'string' },
                          message: { type: 'string' },
                          source: {
                            enum: ['path', 'query', 'header', 'cookie', 'body', 'files'],
                            type: 'string',
                          },
                        },
                        required: ['code', 'message'],
                        type: 'object',
                      },
                      type: 'array',
                    },
                    message: { type: 'string' },
                    meta: {
                      additionalProperties: true,
                      type: 'object',
                    },
                    requestId: { type: 'string' },
                    status: { type: 'integer' },
                  },
                  required: ['code', 'status', 'message'],
                  type: 'object',
                },
              },
              required: ['error'],
              type: 'object',
            },
          }),
        }),
        paths: expect.objectContaining({
          '/errors/default': {
            get: expect.objectContaining({
              responses: expect.objectContaining({
                '200': { description: 'OK' },
                '400': expect.objectContaining({
                  content: {
                    'application/json': {
                      schema: { $ref: '#/components/schemas/ErrorResponse' },
                    },
                  },
                  description: 'Bad Request',
                }),
                '401': expect.objectContaining({ description: 'Unauthorized' }),
                '403': expect.objectContaining({ description: 'Forbidden' }),
                '404': expect.objectContaining({ description: 'Not Found' }),
                '500': expect.objectContaining({ description: 'Internal Server Error' }),
              }),
            }),
          },
        }),
      }),
    );
  });

  it('omits default error response injection when policy is set to omit', async () => {
    @Controller('/errors')
    class ErrorsController {
      @Get('/default')
      defaultHandler() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      defaultErrorResponsesPolicy: 'omit',
      sources: [{ controllerToken: ErrorsController }],
      title: 'Errors API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [ErrorsController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);

    const document = response.body as {
      components?: { schemas?: Record<string, unknown> };
      paths: Record<string, { get?: { responses?: Record<string, unknown> } }>;
    };

    expect(document.paths['/errors/default']?.get?.responses).toEqual({
      '200': { description: 'OK' },
    });
    expect(document.components?.schemas?.ErrorResponse).toBeUndefined();
  });

  it('preserves explicit @ApiResponse and fills missing default error responses', async () => {
    class CreatedResponse {
      @IsString()
      id = '';
    }

    @Controller('/errors')
    class ErrorsController {
      @ApiResponse({ description: 'Created', status: 201, type: CreatedResponse })
      @ApiResponse({ description: 'Custom bad request', status: 400 })
      @Post('/custom')
      create() {
        return { id: '1' };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: ErrorsController }],
      title: 'Errors API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [ErrorsController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        paths: expect.objectContaining({
          '/errors/custom': {
            post: expect.objectContaining({
              responses: expect.objectContaining({
                '201': {
                  content: {
                    'application/json': {
                      schema: { $ref: '#/components/schemas/CreatedResponse' },
                    },
                  },
                  description: 'Created',
                },
                '400': {
                  description: 'Custom bad request',
                },
                '401': expect.objectContaining({ description: 'Unauthorized' }),
                '403': expect.objectContaining({ description: 'Forbidden' }),
                '404': expect.objectContaining({ description: 'Not Found' }),
                '500': expect.objectContaining({ description: 'Internal Server Error' }),
              }),
            }),
          },
        }),
      }),
    );
  });

  it('avoids component schema key collisions for DTOs with identical constructor names', async () => {
    const makeNamedRequestDto = (name: string) => {
      class GeneratedRequestDto {
        @FromBody('value')
        @IsString()
        value = '';
      }
      Object.defineProperty(GeneratedRequestDto, 'name', { value: name });

      return GeneratedRequestDto;
    };

    const makeNamedResponseDto = (name: string) => {
      class GeneratedResponseDto {
        @IsString()
        id = '';
      }
      Object.defineProperty(GeneratedResponseDto, 'name', { value: name });

      return GeneratedResponseDto;
    };

    const SharedRequestDto = makeNamedRequestDto('SharedDto');
    const SharedResponseDto = makeNamedResponseDto('SharedDto');

    @Controller('/collision')
    class CollisionController {
      @RequestDto(SharedRequestDto)
      @ApiResponse({ description: 'Created', status: 201, type: SharedResponseDto })
      @Post('/create')
      create() {
        return { id: '1' };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: CollisionController }],
      title: 'Collision API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [CollisionController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);

    const document = response.body as {
      components: { schemas: Record<string, unknown> };
      paths: Record<
        string,
        {
          post?: {
            requestBody?: { content?: { 'application/json'?: { schema?: { $ref?: string } } } };
            responses?: Record<string, { content?: { 'application/json'?: { schema?: { $ref?: string } } } }>;
          };
        }
      >;
    };

    const requestSchemaRef =
      document.paths['/collision/create']?.post?.requestBody?.content?.['application/json']?.schema?.$ref;
    const responseSchemaRef =
      document.paths['/collision/create']?.post?.responses?.['201']?.content?.['application/json']?.schema?.$ref;

    expect(requestSchemaRef).toBeDefined();
    expect(responseSchemaRef).toBeDefined();
    expect(requestSchemaRef).not.toBe(responseSchemaRef);

    const requestSchemaName = requestSchemaRef?.replace('#/components/schemas/', '');
    const responseSchemaName = responseSchemaRef?.replace('#/components/schemas/', '');

    expect(requestSchemaName).toBeDefined();
    expect(responseSchemaName).toBeDefined();
    expect(document.components.schemas[requestSchemaName as string]).toBeDefined();
    expect(document.components.schemas[responseSchemaName as string]).toBeDefined();
  });

  it('keeps default ErrorResponse schema reserved when a DTO shares the same name', async () => {
    const makeNamedRequestDto = (name: string) => {
      class GeneratedRequestDto {
        @FromBody('message')
        @IsString()
        message = '';
      }
      Object.defineProperty(GeneratedRequestDto, 'name', { value: name });

      return GeneratedRequestDto;
    };

    const ErrorResponseRequestDto = makeNamedRequestDto('ErrorResponse');

    @Controller('/reserved')
    class ReservedNameController {
      @RequestDto(ErrorResponseRequestDto)
      @Post('/create')
      create() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: ReservedNameController }],
      title: 'Reserved Name API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [ReservedNameController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);

    const document = response.body as {
      components: { schemas: Record<string, { properties?: Record<string, { type?: string }> }> };
      paths: Record<
        string,
        {
          post?: {
            requestBody?: { content?: { 'application/json'?: { schema?: { $ref?: string } } } };
            responses?: Record<string, { content?: { 'application/json'?: { schema?: { $ref?: string } } } }>;
          };
        }
      >;
    };

    const requestSchemaRef =
      document.paths['/reserved/create']?.post?.requestBody?.content?.['application/json']?.schema?.$ref;
    const defaultErrorSchemaRef =
      document.paths['/reserved/create']?.post?.responses?.['400']?.content?.['application/json']?.schema?.$ref;

    expect(requestSchemaRef).toBeDefined();
    expect(defaultErrorSchemaRef).toBe('#/components/schemas/ErrorResponse');
    expect(requestSchemaRef).not.toBe(defaultErrorSchemaRef);

    const requestSchemaName = requestSchemaRef?.replace('#/components/schemas/', '');
    expect(requestSchemaName).toBeDefined();
    expect(requestSchemaName).not.toBe('ErrorResponse');
    expect(document.components.schemas[requestSchemaName as string]?.properties?.message?.type).toBe('string');
  });

  it('resolves injected async options and serves the resulting document', async () => {
    const OPENAPI_TITLE = Symbol('openapi-title');
    const injectedTitles: string[] = [];

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRootAsync({
      inject: [OPENAPI_TITLE],
      useFactory: async (...deps) => {
        const [title] = deps;

        if (typeof title !== 'string') {
          throw new Error('openapi title token must resolve to a string.');
        }

        injectedTitles.push(title);
        await Promise.resolve();

        return {
          sources: [{ controllerToken: HealthController }],
          title,
          version: '2.0.0',
        };
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [HealthController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        providers: [{ provide: OPENAPI_TITLE, useValue: 'Async OpenAPI' }],
      }),
    );
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(injectedTitles).toEqual(['Async OpenAPI']);
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        info: {
          title: 'Async OpenAPI',
          version: '2.0.0',
        },
      }),
    );
  });

  it('forRoot options support custom security schemes, extraModels, and excluded endpoints', async () => {
    class ExtraModel {
      @IsString()
      name = '';
    }

    @Controller('/admin')
    class AdminController {
      @ApiOperation({ deprecated: true, summary: 'Visible' })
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

    const openApiModule = OpenApiModule.forRoot({
      extraModels: [ExtraModel],
      securitySchemes: {
        apiKeyAuth: {
          in: 'header',
          name: 'x-api-key',
          type: 'apiKey',
        },
      },
      sources: [{ controllerToken: AdminController }],
      title: 'Admin API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [AdminController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        components: expect.objectContaining({
          schemas: expect.objectContaining({
            ExtraModel: {
              additionalProperties: false,
              properties: {
                name: {
                  type: 'string',
                },
              },
              required: ['name'],
              type: 'object',
            },
          }),
          securitySchemes: {
            apiKeyAuth: {
              in: 'header',
              name: 'x-api-key',
              type: 'apiKey',
            },
          },
        }),
        paths: {
          '/admin/visible': {
            get: expect.objectContaining({
              deprecated: true,
              security: [{ apiKeyAuth: [] }],
            }),
          },
        },
      }),
    );

    const paths = (response.body as { paths: Record<string, unknown> }).paths;
    expect(paths['/admin/internal']).toBeUndefined();
  });

  it('forRoot composes descriptors and sources when both are provided', async () => {
    @Controller('/from-sources')
    class SourcesController {
      @Get('/')
      getSources() {
        return { from: 'sources' };
      }
    }

    @Controller('/from-descriptors')
    class DescriptorsController {
      @Get('/')
      getDescriptors() {
        return { from: 'descriptors' };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      descriptors: createHandlerMapping([{ controllerToken: DescriptorsController }]).descriptors,
      sources: [{ controllerToken: SourcesController }],
      title: 'Composed API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [SourcesController, DescriptorsController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        paths: expect.objectContaining({
          '/from-sources': expect.objectContaining({
            get: expect.any(Object),
          }),
          '/from-descriptors': expect.objectContaining({
            get: expect.any(Object),
          }),
        }),
      }),
    );
  });

  it('forRoot lets explicit descriptors take precedence over duplicate source operations', async () => {
    @Controller('/duplicate-openapi')
    class SourceController {
      @ApiOperation({ summary: 'source summary' })
      @Get('/')
      read() {
        return { source: true };
      }
    }

    @Controller('/duplicate-openapi')
    class ExplicitController {
      @ApiOperation({ summary: 'explicit summary' })
      @Get('/')
      read() {
        return { explicit: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      descriptors: createHandlerMapping([{ controllerToken: ExplicitController }]).descriptors,
      sources: [{ controllerToken: SourceController }],
      title: 'Duplicate API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [SourceController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        paths: {
          '/duplicate-openapi': {
            get: expect.objectContaining({
              operationId: 'ExplicitController_read_get_duplicate_openapi',
              summary: 'explicit summary',
            }),
          },
        },
      }),
    );
  });

  it('keeps descriptor-only registration bounded to explicit descriptors', async () => {
    @Controller('/documented')
    class DocumentedController {
      @Get('/')
      getDocumented() {
        return { ok: true };
      }
    }

    @Controller('/module-only')
    class ModuleOnlyController {
      @Get('/')
      getModuleOnly() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      descriptors: createHandlerMapping([{ controllerToken: DocumentedController }]).descriptors,
      title: 'Descriptor Boundary API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [DocumentedController, ModuleOnlyController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        paths: expect.objectContaining({
          '/documented': expect.objectContaining({
            get: expect.any(Object),
          }),
        }),
      }),
    );
    expect((response.body as { paths: Record<string, unknown> }).paths['/module-only']).toBeUndefined();
  });

  it('snapshots and freezes forRoot options before bootstrap', async () => {
    class StableExtraModel {
      @IsString()
      name = '';
    }

    class MutatedExtraModel {
      @IsString()
      name = '';
    }

    @Controller('/stable')
    class StableController {
      @ApiSecurity('apiKeyAuth')
      @Get('/')
      getStable() {
        return { ok: true };
      }
    }

    @Controller('/descriptor-stable')
    class DescriptorStableController {
      @Get('/')
      getDescriptorStable() {
        return { ok: true };
      }
    }

    @Controller('/descriptor-mutated')
    class DescriptorMutatedController {
      @Get('/')
      getDescriptorMutated() {
        return { ok: true };
      }
    }

    @Controller('/mutated')
    class MutatedController {
      @Get('/')
      getMutated() {
        return { ok: true };
      }
    }

    const descriptors = cloneSnapshotValue(
      createHandlerMapping([{ controllerToken: DescriptorStableController }]).descriptors,
    ).map((descriptor) => ({
      ...descriptor,
      route: { ...descriptor.route },
    }));
    const extraModels = [StableExtraModel];
    const sources: HandlerSource[] = [{ controllerToken: StableController }];
    const securitySchemes = {
      apiKeyAuth: {
        in: 'header' as const,
        name: 'x-api-key',
        type: 'apiKey' as const,
      },
    };
    const options = {
      descriptors,
      extraModels,
      securitySchemes,
      sources,
      swaggerUiAssets: {
        cssUrl: 'https://assets.example.test/original.css',
        jsBundleUrl: 'https://assets.example.test/original.js',
      },
      title: 'Snapshot API',
      ui: true,
      version: '1.0.0',
    };

    const openApiModule = OpenApiModule.forRoot(options);

    descriptors[0]!.route.path = '/descriptor-mutated';
    descriptors.push(
      ...createHandlerMapping([{ controllerToken: DescriptorMutatedController }]).descriptors.map((descriptor) => ({
        ...descriptor,
        route: { ...descriptor.route },
      })),
    );
    extraModels.push(MutatedExtraModel);
    sources.push({ controllerToken: MutatedController });
    securitySchemes.apiKeyAuth.name = 'mutated-api-key';
    options.swaggerUiAssets.cssUrl = 'https://assets.example.test/mutated.css';
    options.title = 'Mutated API';

    class AppModule {}

    defineModule(AppModule, {
      controllers: [StableController, MutatedController, DescriptorStableController, DescriptorMutatedController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const documentResponse = createResponse();
    const docsResponse = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), documentResponse);
    await app.dispatch(createRequest('GET', '/docs'), docsResponse);

    expect(documentResponse.statusCode).toBe(200);
    expect(documentResponse.body).toEqual(
      expect.objectContaining({
        components: expect.objectContaining({
          schemas: expect.objectContaining({
            StableExtraModel: {
              additionalProperties: false,
              properties: {
                name: {
                  type: 'string',
                },
              },
              required: ['name'],
              type: 'object',
            },
          }),
          securitySchemes: {
            apiKeyAuth: {
              in: 'header',
              name: 'x-api-key',
              type: 'apiKey',
            },
          },
        }),
        info: {
          title: 'Snapshot API',
          version: '1.0.0',
        },
        paths: expect.objectContaining({
          '/stable': expect.objectContaining({
            get: expect.any(Object),
          }),
          '/descriptor-stable': expect.objectContaining({
            get: expect.any(Object),
          }),
        }),
      }),
    );
    const document = documentResponse.body as {
      components?: { schemas?: Record<string, unknown> };
      paths: Record<string, unknown>;
    };
    expect(document.paths['/descriptor-mutated']).toBeUndefined();
    expect(document.paths['/mutated']).toBeUndefined();
    expect(document.components?.schemas?.MutatedExtraModel).toBeUndefined();
    expect(docsResponse.body).toEqual(expect.stringContaining('https://assets.example.test/original.css'));
    expect(docsResponse.body).not.toEqual(expect.stringContaining('https://assets.example.test/mutated.css'));
  });

  it('serves defensive OpenAPI document copies so response mutation cannot alter the singleton document', async () => {
    @Controller('/copy-stable')
    class CopyStableController {
      @Get('/')
      getCopyStable() {
        return { ok: true };
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      controllers: [CopyStableController],
      imports: [
        OpenApiModule.forRoot({
          sources: [{ controllerToken: CopyStableController }],
          title: 'Copy Stable API',
          version: '1.0.0',
        }),
      ],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const firstResponse = createResponse();
    const secondResponse = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), firstResponse);

    const firstDocument = firstResponse.body as {
      info: { title: string };
      paths: Record<string, unknown>;
    };
    firstDocument.info.title = 'Mutated by caller';
    firstDocument.paths['/copy-mutated'] = { get: {} };

    await app.dispatch(createRequest('GET', '/openapi.json'), secondResponse);

    const secondDocument = secondResponse.body as {
      info: { title: string };
      paths: Record<string, unknown>;
    };

    expect(secondDocument.info.title).toBe('Copy Stable API');
    expect(secondDocument.paths['/copy-stable']).toBeDefined();
    expect(secondDocument.paths['/copy-mutated']).toBeUndefined();
  });

  it('snapshots resolved forRootAsync options before serving docs', async () => {
    @Controller('/async-stable')
    class AsyncStableController {
      @Get('/')
      getStable() {
        return { ok: true };
      }
    }

    const resolvedOptions = {
      sources: [{ controllerToken: AsyncStableController }],
      swaggerUiAssets: {
        cssUrl: 'https://assets.example.test/async-original.css',
        jsBundleUrl: 'https://assets.example.test/async-original.js',
      },
      title: 'Async Snapshot API',
      ui: true,
      version: '1.0.0',
    };
    const openApiModule = OpenApiModule.forRootAsync({
      useFactory: async () => resolvedOptions,
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [AsyncStableController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));

    resolvedOptions.title = 'Async Mutated API';
    resolvedOptions.swaggerUiAssets.cssUrl = 'https://assets.example.test/async-mutated.css';

    const documentResponse = createResponse();
    const docsResponse = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), documentResponse);
    await app.dispatch(createRequest('GET', '/docs'), docsResponse);

    expect(documentResponse.statusCode).toBe(200);
    expect(documentResponse.body).toEqual(
      expect.objectContaining({
        info: {
          title: 'Async Snapshot API',
          version: '1.0.0',
        },
        paths: expect.objectContaining({
          '/async-stable': expect.objectContaining({
            get: expect.any(Object),
          }),
        }),
      }),
    );
    expect(docsResponse.statusCode).toBe(200);
    expect(docsResponse.body).toEqual(expect.stringContaining('Async Snapshot API'));
    expect(docsResponse.body).toEqual(expect.stringContaining('https://assets.example.test/async-original.css'));
    expect(docsResponse.body).not.toEqual(expect.stringContaining('Async Mutated API'));
    expect(docsResponse.body).not.toEqual(expect.stringContaining('https://assets.example.test/async-mutated.css'));
  });

  it('forRootAsync applies documentTransform and default error response policy from resolved options', async () => {
    @Controller('/async-policy')
    class AsyncPolicyController {
      @Get('/')
      getPolicy() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRootAsync({
      useFactory: async () => ({
        defaultErrorResponsesPolicy: 'omit',
        documentTransform: (document: OpenApiDocument) => ({
          ...document,
          info: {
            ...document.info,
            title: `${document.info.title} (Async Transformed)`,
          },
        }),
        sources: [{ controllerToken: AsyncPolicyController }],
        title: 'Async Policy API',
        version: '1.0.0',
      }),
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [AsyncPolicyController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);

    const document = response.body as {
      components?: { schemas?: Record<string, unknown> };
      info: { title: string; version: string };
      paths: Record<string, { get?: { responses?: Record<string, unknown> } }>;
    };

    expect(document.info).toEqual({
      title: 'Async Policy API (Async Transformed)',
      version: '1.0.0',
    });
    expect(document.paths['/async-policy']?.get?.responses).toEqual({
      '200': { description: 'OK' },
    });
    expect(document.components?.schemas?.ErrorResponse).toBeUndefined();
  });

  it('README quick start stays executable when sources are provided explicitly', async () => {
    @ApiTag('Users')
    @Controller('/users')
    class UsersController {
      @ApiOperation({ summary: 'List all users' })
      @ApiResponse({ description: 'Success', status: 200 })
      @Get('/')
      list() {
        return [];
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      sources: [{ controllerToken: UsersController }],
      title: 'My API',
      version: '1.0.0',
      ui: true,
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [UsersController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        info: {
          title: 'My API',
          version: '1.0.0',
        },
        paths: expect.objectContaining({
          '/users': expect.objectContaining({
            get: expect.any(Object),
          }),
        }),
      }),
    );
  });

  it('forRootAsync composes descriptors and sources when both are provided', async () => {
    @Controller('/async-sources')
    class AsyncSourcesController {
      @Get('/')
      getSources() {
        return { from: 'sources' };
      }
    }

    @Controller('/async-descriptors')
    class AsyncDescriptorsController {
      @Get('/')
      getDescriptors() {
        return { from: 'descriptors' };
      }
    }

    const openApiModule = OpenApiModule.forRootAsync({
      useFactory: async () => ({
        descriptors: createHandlerMapping([{ controllerToken: AsyncDescriptorsController }]).descriptors,
        sources: [{ controllerToken: AsyncSourcesController }],
        title: 'Async Composed API',
        version: '1.0.0',
      }),
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [AsyncSourcesController, AsyncDescriptorsController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        info: {
          title: 'Async Composed API',
          version: '1.0.0',
        },
        paths: expect.objectContaining({
          '/async-sources': expect.objectContaining({
            get: expect.any(Object),
          }),
          '/async-descriptors': expect.objectContaining({
            get: expect.any(Object),
          }),
        }),
      }),
    );
  });

  it('forRoot options apply documentTransform after document generation', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    const openApiModule = OpenApiModule.forRoot({
      documentTransform: (document) => ({
        ...document,
        info: {
          ...document.info,
          title: `${document.info.title} (Transformed)`,
        },
      }),
      sources: [{ controllerToken: HealthController }],
      title: 'Health API',
      version: '1.0.0',
    });

    class AppModule {}

    defineModule(AppModule, {
      controllers: [HealthController],
      imports: [openApiModule],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const response = createResponse();

    await app.dispatch(createRequest('GET', '/openapi.json'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        info: {
          title: 'Health API (Transformed)',
          version: '1.0.0',
        },
        paths: expect.objectContaining({
          '/health': expect.objectContaining({
            get: expect.any(Object),
          }),
        }),
      }),
    );
  });

  it('propagates async option factory errors during bootstrap', async () => {
    const openApiModule = OpenApiModule.forRootAsync({
      useFactory: async () => {
        throw new Error('openapi async options failed');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [openApiModule],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow('openapi async options failed');
  });
});
