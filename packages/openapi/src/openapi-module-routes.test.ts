import {
  Controller,
  createHandlerMapping,
  type FrameworkRequest,
  type FrameworkResponse,
  Get,
  RouteConflictError,
  Version,
} from '@fluojs/http';
import { FluoFactory, defineModule, type ModuleType } from '@fluojs/runtime';
import { describe, expect, it } from 'vitest';

import { OpenApiModule } from './openapi-module.js';

type TestFrameworkResponse = FrameworkResponse & { body?: unknown };

function createRequest(path: string): FrameworkRequest {
  return {
    body: undefined,
    cookies: {},
    headers: {},
    method: 'GET',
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

function resolveSwaggerUiDocumentUrl(response: TestFrameworkResponse, pathname: string): string {
  expect(response.statusCode).toBe(200);
  if (typeof response.body !== 'string') {
    throw new Error('Expected Swagger UI HTML.');
  }
  const script = response.body.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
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

async function captureBootstrapError(imports: readonly ModuleType[]): Promise<unknown> {
  class AppModule {}

  defineModule(AppModule, { imports: [...imports] });

  try {
    const app = await FluoFactory.create(AppModule);
    await app.close();
    return undefined;
  } catch (error: unknown) {
    return error;
  }
}

describe('OpenApiModule routes', () => {
  it('keeps the default JSON and Swagger UI routes unchanged', async () => {
    // Given
    class AppModule {}

    defineModule(AppModule, {
      imports: [
        OpenApiModule.forRoot({
          title: 'Default API',
          ui: true,
          version: '1.0.0',
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const documentResponse = createResponse();
      const uiResponse = createResponse();

      // When
      await app.dispatch(createRequest('/openapi.json'), documentResponse);
      await app.dispatch(createRequest('/docs'), uiResponse);

      // Then
      expect(documentResponse.statusCode).toBe(200);
      expect(documentResponse.body).toMatchObject({
        info: { title: 'Default API', version: '1.0.0' },
      });
      expect(uiResponse.statusCode).toBe(200);
      expect(uiResponse.body).toEqual(expect.stringContaining('/openapi.json'));
      expect(resolveSwaggerUiDocumentUrl(uiResponse, '/docs')).toBe('/openapi.json');
    } finally {
      await app.close();
    }
  });

  it('prefixes only generated operations in the live JSON document', async () => {
    @Controller('/records')
    @Version('2')
    class RecordsController {
      @Get('/')
      list() {
        return [];
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        OpenApiModule.forRoot({
          descriptors: createHandlerMapping([{ controllerToken: RecordsController }]).descriptors,
          documentPath: '/contract.json',
          operationPathPrefix: '//api//',
          title: 'Prefixed API',
          ui: true,
          uiPath: '/reference',
          version: '9.0.0',
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const documentResponse = createResponse();
      const uiResponse = createResponse();

      await app.dispatch(createRequest('/contract.json'), documentResponse);
      await app.dispatch(createRequest('/reference'), uiResponse);

      expect(documentResponse.body).toMatchObject({
        info: { version: '9.0.0' },
        paths: { '/api/v2/records': expect.any(Object) },
      });
      expect(uiResponse.body).toEqual(expect.stringContaining('/contract.json'));
      expect(resolveSwaggerUiDocumentUrl(uiResponse, '/reference')).toBe('/contract.json');
    } finally {
      await app.close();
    }
  });

  it('serves multiple documents and UIs at distinct configured routes', async () => {
    // Given
    const publicOpenApiModule = OpenApiModule.forRoot({
      documentPath: '/openapi/public-$&.json',
      title: 'Public API',
      ui: true,
      uiPath: '/docs/public',
      version: '1.0.0',
    });
    const adminOpenApiModule = OpenApiModule.forRootAsync({
      documentPath: '/openapi/admin.json',
      uiPath: '/docs/admin',
      useFactory: async () => ({
        title: 'Admin API',
        ui: true,
        version: '2.0.0',
      }),
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [publicOpenApiModule, adminOpenApiModule],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const publicDocumentResponse = createResponse();
      const publicUiResponse = createResponse();
      const adminDocumentResponse = createResponse();
      const adminUiResponse = createResponse();

      // When
      await app.dispatch(createRequest('/openapi/public-$&.json'), publicDocumentResponse);
      await app.dispatch(createRequest('/docs/public'), publicUiResponse);
      await app.dispatch(createRequest('/openapi/admin.json'), adminDocumentResponse);
      await app.dispatch(createRequest('/docs/admin'), adminUiResponse);

      // Then
      expect(publicDocumentResponse.body).toMatchObject({
        info: { title: 'Public API', version: '1.0.0' },
      });
      expect(adminDocumentResponse.body).toMatchObject({
        info: { title: 'Admin API', version: '2.0.0' },
      });
      expect(publicUiResponse.body).toEqual(expect.stringContaining('() => "/openapi/public-$\\u0026.json"'));
      expect(publicUiResponse.body).not.toEqual(expect.stringContaining('/openapi/admin.json'));
      expect(adminUiResponse.body).toEqual(expect.stringContaining('/openapi/admin.json'));
      expect(adminUiResponse.body).not.toEqual(expect.stringContaining('/openapi/public-$'));

      for (const { response, uiPath, documentPath, info } of [
        {
          response: publicUiResponse,
          uiPath: '/docs/public',
          documentPath: '/openapi/public-$&.json',
          info: { title: 'Public API', version: '1.0.0' },
        },
        {
          response: adminUiResponse,
          uiPath: '/docs/admin',
          documentPath: '/openapi/admin.json',
          info: { title: 'Admin API', version: '2.0.0' },
        },
      ]) {
        for (const trailingSlash of ['', '/']) {
          const url = resolveSwaggerUiDocumentUrl(response, `${uiPath}${trailingSlash}`);
          expect(url).toBe(documentPath);
          const resolvedDocumentResponse = createResponse();

          await app.dispatch(createRequest(url), resolvedDocumentResponse);

          expect(resolvedDocumentResponse.statusCode).toBe(200);
          expect(resolvedDocumentResponse.body).toMatchObject({ info });
        }
      }
    } finally {
      await app.close();
    }
  });

  it.each(['forRoot', 'forRootAsync'] as const)(
    '%s fixes normalized routes before bootstrap and ignores later path mutations',
    async (registration) => {
      const documentOptions = {
        documentPath: '/factory.json',
        title: 'Fixed Routes API',
        ui: true,
        uiPath: '/factory-docs',
        version: '1.0.0',
      };
      const routes = { documentPath: '//contract//snapshot.json///', uiPath: '//reference//:audience///' };
      const options = { ...documentOptions, ...routes };
      const asyncOptions = { ...routes, useFactory: async () => documentOptions };
      const openApiModule =
        registration === 'forRoot' ? OpenApiModule.forRoot(options) : OpenApiModule.forRootAsync(asyncOptions);
      options.documentPath = '/mutated.json';
      options.uiPath = '/mutated-docs';
      asyncOptions.documentPath = '/mutated.json';
      asyncOptions.uiPath = '/mutated-docs';
      class AppModule {}
      defineModule(AppModule, { imports: [openApiModule] });
      const app = await FluoFactory.create(AppModule);

      try {
        documentOptions.documentPath = '/later.json';
        documentOptions.uiPath = '/later-docs';
        for (const pathname of ['/reference/public', '/reference/admin/']) {
          const response = createResponse();
          await app.dispatch(createRequest(pathname), response);
          const url = resolveSwaggerUiDocumentUrl(response, pathname);

          expect(url).toBe('/contract/snapshot.json');
          const documentResponse = createResponse();
          await app.dispatch(createRequest(url), documentResponse);
          expect(documentResponse.statusCode).toBe(200);
          expect(documentResponse.body).toMatchObject({
            info: { title: 'Fixed Routes API', version: '1.0.0' },
          });
        }
        for (const path of [
          '/factory.json',
          '/factory-docs',
          '/mutated.json',
          '/mutated-docs',
          '/later.json',
          '/later-docs',
        ]) {
          const response = createResponse();
          await app.dispatch(createRequest(path), response);
          expect(response.statusCode).toBe(404);
        }
      } finally {
        await app.close();
      }
    },
  );

  for (const registration of ['forRoot', 'forRootAsync'] as const) {
    for (const uiOptions of [{ ui: false }, {}] as const) {
      const uiState = 'ui' in uiOptions ? 'ui:false' : 'ui omitted';

      it(`reserves the normalized custom UI route against application controllers for ${registration} with ${uiState}`, async () => {
        @Controller('/reference')
        class ReferenceController {
          @Get('/custom')
          getReference() {
            return { ok: true };
          }
        }

        const options = { title: 'Disabled UI API', ...uiOptions, version: '1.0.0' };
        const routes = { documentPath: '/contract.json', uiPath: '//reference//custom/' };
        const openApiModule =
          registration === 'forRoot'
            ? OpenApiModule.forRoot({ ...options, ...routes })
            : OpenApiModule.forRootAsync({ ...routes, useFactory: async () => options });
        class AppModule {}

        defineModule(AppModule, {
          controllers: [ReferenceController],
          imports: [openApiModule],
        });

        const error = await captureBootstrapError([AppModule]);

        expect(error).toBeInstanceOf(RouteConflictError);
        expect(error).toMatchObject({
          message: 'Duplicate route registration detected for GET:/reference/custom:<none>.',
        });
      });

      it(`serves JSON and application routes while the custom UI is disabled for ${registration} with ${uiState}`, async () => {
        @Controller('/health')
        class HealthController {
          @Get('/')
          getHealth() {
            return { ok: true };
          }
        }

        const options = { title: 'Disabled UI API', ...uiOptions, version: '1.0.0' };
        const routes = { documentPath: '/contract.json', uiPath: '//reference//custom/' };
        const openApiModule =
          registration === 'forRoot'
            ? OpenApiModule.forRoot({ ...options, ...routes })
            : OpenApiModule.forRootAsync({ ...routes, useFactory: async () => options });
        class AppModule {}

        defineModule(AppModule, {
          controllers: [HealthController],
          imports: [openApiModule],
        });

        const app = await FluoFactory.create(AppModule);

        try {
          const documentResponse = createResponse();
          const uiResponse = createResponse();
          const healthResponse = createResponse();

          await app.dispatch(createRequest('/reference/custom'), uiResponse);
          await app.dispatch(createRequest('/contract.json'), documentResponse);
          await app.dispatch(createRequest('/health'), healthResponse);

          expect(uiResponse.statusCode).toBe(404);
          expect(uiResponse.body).toMatchObject({
            error: { code: 'NOT_FOUND', message: 'Swagger UI is disabled.', status: 404 },
          });
          expect(documentResponse.statusCode).toBe(200);
          expect(documentResponse.body).toMatchObject({
            info: { title: 'Disabled UI API', version: '1.0.0' },
          });
          expect(healthResponse.statusCode).toBe(200);
          expect(healthResponse.body).toEqual({ ok: true });
        } finally {
          await app.close();
        }
      });
    }
  }

  it('fails bootstrap when one module normalizes its JSON and UI paths to the same route', async () => {
    // Given
    const openApiModule = OpenApiModule.forRoot({
      documentPath: '/reference',
      title: 'Colliding API',
      ui: true,
      uiPath: '//reference/',
      version: '1.0.0',
    });

    // When
    const error = await captureBootstrapError([openApiModule]);

    // Then
    expect(error).toBeInstanceOf(RouteConflictError);
    expect(error).toMatchObject({
      message: 'Duplicate route registration detected for GET:/reference:<none>.',
    });
  });

  it('fails bootstrap when separate module instances normalize to the same GET route', async () => {
    // Given
    const publicOpenApiModule = OpenApiModule.forRoot({
      documentPath: '/openapi/shared.json',
      title: 'Public API',
      uiPath: '/docs/public',
      version: '1.0.0',
    });
    const adminOpenApiModule = OpenApiModule.forRoot({
      documentPath: '//openapi//shared.json/',
      title: 'Admin API',
      uiPath: '/docs/admin',
      version: '1.0.0',
    });

    // When
    const error = await captureBootstrapError([publicOpenApiModule, adminOpenApiModule]);

    // Then
    expect(error).toBeInstanceOf(RouteConflictError);
    expect(error).toMatchObject({
      message: 'Duplicate route registration detected for GET:/openapi/shared.json:<none>.',
    });
  });
});
