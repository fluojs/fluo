import * as FixtureRuntime from '@fluojs/runtime';
import * as FixtureExpressPlatform from '@fluojs/platform-express';
import * as FixtureNodePlatform from '@fluojs/platform-nodejs';
import * as FixtureFastifyPlatform from '@fluojs/platform-fastify';
import { appendVaryHeader, Controller, Get, getRequestHeader, type RequestContext } from '@fluojs/http';

import type { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';

import { defineModule, type ModuleType } from '@fluojs/runtime';
import { describe, expect, it, vi } from 'vitest';

import { HttpAdapterPortabilityHarness } from './http-adapter-portability.js';

const TEST_TLS_PRIVATE_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDBbj6DdMPNvDMr
yNUM0dreceSBINfH+VDV750R3X57mdoqebUgjKOXjbjR7JRkloJ4PEgAic+840rq
tyTN/MvmaAQg5OtNwsY7wp3Owaomr0sqw+wHM7NkPYMB0apxcWEBC7IWph1sKGcC
iRxNDBBMEUmhxscatvhfkB/aqlQxLYjDylFcIX0A3NzIW0Rfaydk7/3R0hqkiF5x
k/98U2cEPZn1E890q4IsfQ6mGMNi/fh1jMWiR5RFL9MlIhLEJPCyuW/sQMYSglan
T2sKcABWjIShAc4gn87ncbmSv/6IDgfXtVRD6mehvFz9iHVSbV5sGM/bE4y3pgj2
kQXpbdUnAgMBAAECggEAT8yIc7kPMmgrACw5YLGOxuhbqb3/51r+s1PIC9/B14IQ
VCejxsrejp6EGe6tBZZmOu47kiVIk5d9h7mIsIZTJDnTQjLOtGTfXTYb3nldFdqJ
exoa3JnCr18FFhIGbAinSUQm81sSllVQseYYy9xnOMqFAv27lFTZwKr3yUEtvJ9h
oYqq5/yRNwwR1AT6lfWgSJa5S9cvs9YHK4k2XCnhKTqWkQ3Bh9awKy83142r1FWy
rXk3IUwNaNAgRHSEw/9MGbcM6it+l55XjwzEBP/lI+DdDzhRhKgp3QsM/v26eHRl
CwP0NA4d4i1m2kcT8dvtSTxrnwbylSxhVRDYXrsOMQKBgQDn+f9I9LlQJdGPWRda
0YiyZtQZTGYfG/ZJvHPvhLA37rAfV7MGDqKgn22FJPJHT9vE+wVkUT531VErKKlO
dOv6GIz/C3AolVTOTDKxTZnFkicxy4J7pZYHPRo8mIVGFlsKsPQVPz63UZMUkbR6
0HkgcihnxKKlYFb+az7hNvPZbwKBgQDVdlglrw9jGreXtGplZLapsTmAc+GuL17R
fqY4/aXNul0k6MNlSrm2/cUm/KI8AsHvRn2tvdFJnM1drmzEpTvcFx5a9N2F5HOU
N1smlv31RT5B0XqoHTB7df2+zVeAGGcpDY8n27KI9/zigVdVQR/aR+fR7CFfNhCv
sI8PQUkzyQKBgQDWKHckjEF0m6VuuGoWPvD6+nF+9Ygl2jOyeRdzHUVuLZ5NITK2
OdargOOkEqrVaQVUQgYFSffou3eW54/+TXT5S6cHYjDmVo6XccMu6pw2yKoEj4Pj
0MfD4QYSwR/wx3y/TwPXha7JoLavO6Cp7UKV0K46tk8Na/aEJNBFLO1MYwKBgElV
jfTsTnn6rMYmikLpNcPYieuyY/8GcSnBu/NqWLLz6poKiU5cPK88QaYiNs4tGFlO
u1CcHLGQeBFOIjnwlj8HhjszUoN0N6zc06jPSNIhhsDv6Zal6IkRwSnyu7PbLl2x
NdQ4qv5ZS/y4+LrmU74W4/J/j/t4xITHQG66PB7ZAoGANNL4daB3T46IElDHnCbl
j4hWQezWEMRCf4Ruqy24peC4Y8CXMaGA0oN6auePuTdLmGYa9nDn0J77rMqLIG7+
v8OLobYRGfklwPOBs5puVFTEgihMq7Ejh2r9HhoRiCAZS5hIirS08BgrAskgVw9P
dM+3fSZauOH3r+7JXAvrtMo=
-----END PRIVATE KEY-----`;

const TEST_TLS_CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIICpDCCAYwCCQCAEWnETUdMHDANBgkqhkiG9w0BAQsFADAUMRIwEAYDVQQDDAkx
MjcuMC4wLjEwHhcNMjYwMzE4MDEzNTQ2WhcNMjYwMzE5MDEzNTQ2WjAUMRIwEAYD
VQQDDAkxMjcuMC4wLjEwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDB
bj6DdMPNvDMryNUM0dreceSBINfH+VDV750R3X57mdoqebUgjKOXjbjR7JRkloJ4
PEgAic+840rqtyTN/MvmaAQg5OtNwsY7wp3Owaomr0sqw+wHM7NkPYMB0apxcWEB
C7IWph1sKGcCiRxNDBBMEUmhxscatvhfkB/aqlQxLYjDylFcIX0A3NzIW0Rfaydk
7/3R0hqkiF5xk/98U2cEPZn1E890q4IsfQ6mGMNi/fh1jMWiR5RFL9MlIhLEJPCy
uW/sQMYSglanT2sKcABWjIShAc4gn87ncbmSv/6IDgfXtVRD6mehvFz9iHVSbV5s
GM/bE4y3pgj2kQXpbdUnAgMBAAEwDQYJKoZIhvcNAQELBQADggEBAJhOoDgzUsiV
XE0p5DznahRbv85K05BS6iXfMRnjgHziJyED0h6dD3vpFTnQLW9I7SQeMA21sZPx
MNm+gL8/Jq2G2CGwx0naD9bsTFYboWhBk+SuQVj8f7g8xM7ya2nB8AJg07/n3VD5
NJFlJnyXlpchaxikKeaLWWGJCzPosbqUDdS5Y9S3VkqxM3na4Z+04qLaLQSEEpSi
WZWkDdOMceoMbJC0CpyVtWCW7mKKFOwL/yEtmJ0Uw0aaHwFOEj9+FQUPYjThCcbz
fHFvqyh6pXZV7XKcPxCTNuIw2rpw2WqY5/H+lTmUFmSXieFZAAMRueGH8Y5trCHU
JNCDpGwh8us=
-----END CERTIFICATE-----`;

interface PortabilityAssertions {
  assertSupportsConditionalRequests(): Promise<void>;
  assertDoesNotCommitAbortedHttpErrorRepresentations(): Promise<void>;
  assertDefaultsMultipartTotalLimitToMaxBodySize(): Promise<void>;
  assertExcludesRawBodyForMultipart(): Promise<void>;
  assertPreservesExactRawBodyBytesForByteSensitivePayloads(): Promise<void>;
  assertPreservesMalformedCookieValues(): Promise<void>;
  assertPreservesRawBodyForJsonAndText(): Promise<void>;
  assertRemovesShutdownSignalListenersAfterClose(): Promise<void>;
  assertReportsConfiguredHostInStartupLogs(): Promise<void>;
  assertReportsHttpsStartupUrl(https: { cert: string; key: string }): Promise<void>;
  assertSettlesStreamDrainWaitOnClose(): Promise<void>;
  assertSupportsSingleByteRanges(): Promise<void>;
  assertSupportsHttpErrorRepresentations(): Promise<void>;
  assertSupportsCustomHttpRouteMethods(): Promise<void>;
  assertSupportsPortableResponseCookies(): Promise<void>;
  assertSupportsSseStreaming(): Promise<void>;
}

interface CleanupTrackedApp {
  close(): Promise<void>;
  listen(): Promise<void>;
}

type BootstrapHttpAdapter = (
  rootModule: ModuleType,
  options: { cors: false; port: number },
) => Promise<CleanupTrackedApp>;

function resolveListeningUrl(app: CleanupTrackedApp): string {
  const adapter = Reflect.get(app, 'adapter');

  if (
    typeof adapter !== 'object' ||
    adapter === null ||
    !('getListenTarget' in adapter) ||
    typeof adapter.getListenTarget !== 'function'
  ) {
    throw new Error('Failed to resolve portability helper test listen target.');
  }

  const target = adapter.getListenTarget();

  if (typeof target !== 'object' || target === null || typeof target.url !== 'string' || target.url.length === 0) {
    throw new Error('Failed to resolve portability helper test listener URL.');
  }

  return target.url;
}

function registerHeaderHelperPortabilitySuite(name: string, bootstrap: BootstrapHttpAdapter): void {
  describe(`${name} request header helper portability`, () => {
    it('reads mixed-case request headers and preserves wildcard Vary responses', async () => {
      @Controller('/headers')
      class HeaderController {
        @Get('/')
        read(_input: undefined, context: RequestContext) {
          context.response.setHeader('vary', '*, Accept-Encoding');
          appendVaryHeader(context.response, 'Accept');

          return {
            requestId: getRequestHeader(context.request, 'x-request-id'),
          };
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        controllers: [HeaderController],
      });

      const app = await bootstrap(AppModule, { cors: false, port: 0 });

      try {
        await app.listen();
        const response = await fetch(`${resolveListeningUrl(app)}/headers`, {
          headers: {
            'X-REQUEST-ID': 'req-portability',
          },
        });

        expect(response.status).toBe(200);
        expect(response.headers.get('vary')).toBe('*');
        await expect(response.json()).resolves.toEqual({
          requestId: 'req-portability',
        });
      } finally {
        await app.close();
      }
    });
  });
}

function registerPortabilitySuite(
  name: string,
  harness: PortabilityAssertions,
  options: { exactByteCoverage?: boolean; streamDrainCloseEdge?: boolean } = {},
): void {
  describe(`${name} adapter portability`, () => {
    it('preserves conditional response semantics through the real listener', async () => {
      await harness.assertSupportsConditionalRequests();
    });

    it('executes QUERY and extension methods through the real listener fallback', async () => {
      await harness.assertSupportsCustomHttpRouteMethods();
    });

    it('preserves GET-only effective-200 ranges, oversized clamping, and full HEAD framing', async () => {
      await harness.assertSupportsSingleByteRanges();
    });

    it('supports HTTP-owned JSON and HTML error representations', async () => {
      await harness.assertSupportsHttpErrorRepresentations();
    });

    it('does not commit an error representation after client disconnect', async () => {
      await harness.assertDoesNotCommitAbortedHttpErrorRepresentations();
    });

    it('preserves malformed cookie values', async () => {
      await harness.assertPreservesMalformedCookieValues();
    });

    it('preserves ordered non-folded portable response cookies', async () => {
      await harness.assertSupportsPortableResponseCookies();
    });

    it('preserves raw body for JSON and text requests when enabled', async () => {
      await harness.assertPreservesRawBodyForJsonAndText();
    });

    if (options.exactByteCoverage !== false) {
      it('preserves exact raw body bytes for byte-sensitive payloads', async () => {
        await harness.assertPreservesExactRawBodyBytesForByteSensitivePayloads();
      });
    }

    it('does not preserve rawBody for multipart requests', async () => {
      await harness.assertExcludesRawBodyForMultipart();
    });

    it('defaults multipart.maxTotalSize to maxBodySize', async () => {
      await harness.assertDefaultsMultipartTotalLimitToMaxBodySize();
    });

    it('supports SSE streaming', async () => {
      await harness.assertSupportsSseStreaming();
    });

    if (options.streamDrainCloseEdge === true) {
      it('settles stream drain waits when the stream closes first', async () => {
        await harness.assertSettlesStreamDrainWaitOnClose();
      });
    }

    it('reports the configured host in startup logs', async () => {
      await harness.assertReportsConfiguredHostInStartupLogs();
    });

    it('supports https startup and reports the https listen URL', async () => {
      await harness.assertReportsHttpsStartupUrl({
        cert: TEST_TLS_CERTIFICATE,
        key: TEST_TLS_PRIVATE_KEY,
      });
    });

    it('removes registered shutdown signal listeners after close', async () => {
      await harness.assertRemovesShutdownSignalListenersAfterClose();
    });
  });
}

describe('http adapter portability cleanup reporting', () => {
  it('closes partially bootstrapped apps surfaced by rejected run callbacks', async () => {
    const close = vi.fn(async () => {});
    const app = {
      close,
      async listen() {},
    };
    class RunFailure extends Error {
      constructor(readonly app: CleanupTrackedApp) {
        super('run exploded');
      }
    }
    const runError = new RunFailure(app);
    const harness = HttpAdapterPortabilityHarness.create({
      async bootstrap() {
        throw new Error('bootstrap should not be used');
      },
      name: 'run-cleanup',
      async run() {
        throw runError;
      },
    });

    await expect(harness.assertReportsConfiguredHostInStartupLogs()).rejects.toBe(runError);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('preserves run and cleanup failures when rejected run callback cleanup fails', async () => {
    const closeError = new Error('close exploded');
    const app = {
      async close() {
        throw closeError;
      },
      async listen() {},
    };
    class RunFailure extends Error {
      constructor(readonly app: CleanupTrackedApp) {
        super('run exploded');
      }
    }
    const runError = new RunFailure(app);
    const harness = HttpAdapterPortabilityHarness.create({
      async bootstrap() {
        throw new Error('bootstrap should not be used');
      },
      name: 'run-cleanup-fails',
      async run() {
        throw runError;
      },
    });

    try {
      await harness.assertReportsConfiguredHostInStartupLogs();
      throw new Error('Expected run cleanup failure to be reported.');
    } catch (error) {
      expect(error).toBeInstanceOf(AggregateError);
      if (!(error instanceof AggregateError)) {
        throw error;
      }
      expect(error.message).toContain('run() rejected and app.close() also failed');
      expect(error.errors).toEqual([runError, closeError]);
    }
  });

  it('closes partially bootstrapped apps when listen fails before assertion cleanup registration', async () => {
    const listenError = new Error('listen exploded');
    const close = vi.fn(async () => {});
    const harness = HttpAdapterPortabilityHarness.create({
      async bootstrap() {
        return {
          close,
          async listen() {
            throw listenError;
          },
        };
      },
      name: 'listen-cleanup',
      async run() {
        throw new Error('run should not be used');
      },
    });

    await expect(harness.assertPreservesMalformedCookieValues()).rejects.toBe(listenError);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('preserves listen and cleanup failures when partially bootstrapped app cleanup fails', async () => {
    const listenError = new Error('listen exploded');
    const closeError = new Error('close exploded');
    const harness = HttpAdapterPortabilityHarness.create({
      async bootstrap() {
        return {
          async close() {
            throw closeError;
          },
          async listen() {
            throw listenError;
          },
        };
      },
      name: 'listen-cleanup-fails',
      async run() {
        throw new Error('run should not be used');
      },
    });

    try {
      await harness.assertPreservesMalformedCookieValues();
      throw new Error('Expected listen cleanup failure to be reported.');
    } catch (error) {
      expect(error).toBeInstanceOf(AggregateError);
      if (!(error instanceof AggregateError)) {
        throw error;
      }
      expect(error.message).toContain('portability setup failed and app.close() also failed');
      expect(error.errors).toEqual([listenError, closeError]);
    }
  });

  it('closes the error-representation app when network listen fails', async () => {
    const listenError = new Error('representation listen exploded');
    const close = vi.fn(async () => {});
    const harness = HttpAdapterPortabilityHarness.create({
      async bootstrap() {
        return {
          close,
          async listen() {
            throw listenError;
          },
        };
      },
      createErrorRepresentationBootstrapOptions: (options) => options,
      name: 'representation-listen-cleanup',
      async run() {
        throw new Error('run should not be used');
      },
    });

    await expect(harness.assertSupportsHttpErrorRepresentations()).rejects.toBe(listenError);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('preserves error-representation listen and cleanup failures', async () => {
    const listenError = new Error('representation listen exploded');
    const closeError = new Error('representation close exploded');
    const harness = HttpAdapterPortabilityHarness.create({
      async bootstrap() {
        return {
          async close() {
            throw closeError;
          },
          async listen() {
            throw listenError;
          },
        };
      },
      createErrorRepresentationBootstrapOptions: (options) => options,
      name: 'representation-listen-cleanup-fails',
      async run() {
        throw new Error('run should not be used');
      },
    });

    try {
      await harness.assertSupportsHttpErrorRepresentations();
      throw new Error('Expected representation listen cleanup failure to be reported.');
    } catch (error) {
      expect(error).toBeInstanceOf(AggregateError);
      if (!(error instanceof AggregateError)) {
        throw error;
      }
      expect(error.message).toContain('representation assertion and cleanup both failed');
      expect(error.errors).toEqual([listenError, closeError]);
    }
  });

  it('reports close failures when the assertion path succeeds', async () => {
    const closeError = new Error('close exploded');
    const signal = 'SIGTERM' as const;
    const listener = () => {};
    const harness = HttpAdapterPortabilityHarness.create({
      async bootstrap() {
        throw new Error('bootstrap should not be used');
      },
      name: 'cleanup-only',
      async run() {
        process.on(signal, listener);

        return {
          async close() {
            process.removeListener(signal, listener);
            throw closeError;
          },
          async listen() {},
        };
      },
    });

    try {
      try {
        await harness.assertRemovesShutdownSignalListenersAfterClose();
        throw new Error('Expected cleanup failure to be reported.');
      } catch (error) {
        expect(error).toBeInstanceOf(AggregateError);
        if (!(error instanceof AggregateError)) {
          throw error;
        }
        expect(error.message).toContain('app.close() failed during portability harness cleanup');
        expect(error.errors).toEqual([closeError]);
      }
    } finally {
      process.removeListener(signal, listener);
    }
  });

  it('preserves assertion failures when close also fails', async () => {
    const closeError = new Error('close exploded');
    const harness = HttpAdapterPortabilityHarness.create({
      async bootstrap() {
        throw new Error('bootstrap should not be used');
      },
      name: 'assertion-and-cleanup',
      async run() {
        return {
          async close() {
            throw closeError;
          },
          async listen() {},
        };
      },
    });

    try {
      await harness.assertRemovesShutdownSignalListenersAfterClose();
      throw new Error('Expected aggregate failure to be reported.');
    } catch (error) {
      expect(error).toBeInstanceOf(AggregateError);
      if (!(error instanceof AggregateError)) {
        throw error;
      }
      expect(error.message).toContain('assertion failed and app.close() also failed');
      expect(error.errors).toHaveLength(2);
      expect(error.errors[0]).toBeInstanceOf(Error);
      expect(error.errors[1]).toBe(closeError);
    }
  });
});

registerPortabilitySuite(
  'node',
  HttpAdapterPortabilityHarness.create({
    bootstrap: createNodeTestApplication,
    createConditionalRequestBootstrapOptions: (options): NodeTestApplicationOptions => options,
    createErrorRepresentationBootstrapOptions: (options): NodeTestApplicationOptions => options,
    name: 'node',
    run: startNodeTestApplication,
  }),
  {
    streamDrainCloseEdge: true,
  },
);
registerHeaderHelperPortabilitySuite('node', createNodeTestApplication);

registerPortabilitySuite(
  'nodejs-platform',
  HttpAdapterPortabilityHarness.create({
    bootstrap: createNodeTestApplication,
    createConditionalRequestBootstrapOptions: (options): NodeTestApplicationOptions => options,
    createErrorRepresentationBootstrapOptions: (options): NodeTestApplicationOptions => options,
    name: 'nodejs-platform',
    run: startNodeTestApplication,
  }),
  {
    streamDrainCloseEdge: true,
  },
);
registerHeaderHelperPortabilitySuite('nodejs-platform', createNodeTestApplication);

registerPortabilitySuite(
  'express',
  HttpAdapterPortabilityHarness.create({
    bootstrap: createExpressTestApplication,
    createConditionalRequestBootstrapOptions: (options): ExpressTestApplicationOptions => options,
    createErrorRepresentationBootstrapOptions: (options): ExpressTestApplicationOptions => options,
    name: 'express',
    run: startExpressTestApplication,
  }),
  {
    streamDrainCloseEdge: true,
  },
);
registerHeaderHelperPortabilitySuite('express', createExpressTestApplication);

const fastifyPortabilityHarness = HttpAdapterPortabilityHarness.create({
  bootstrap: createFastifyTestApplication,
  createConditionalRequestBootstrapOptions: (options): FastifyTestApplicationOptions => options,
  createErrorRepresentationBootstrapOptions: (options): FastifyTestApplicationOptions => options,
  exactRawBodyByteContentType: 'application/octet-stream',
  name: 'fastify',
  prepareExactRawBodyByteTest(app) {
    const adapter = Reflect.get(app, 'adapter') as FastifyHttpApplicationAdapter;
    const fastifyApp = Reflect.get(adapter, 'app') as {
      addContentTypeParser: (
        contentType: string,
        options: { parseAs: 'buffer' },
        parser: (request: unknown, body: Buffer, done: (error: Error | null, body: Buffer) => void) => void,
      ) => void;
    };

    fastifyApp.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => {
      done(null, body);
    });
  },
  run: startFastifyTestApplication,
});

registerPortabilitySuite('fastify', fastifyPortabilityHarness, {
  streamDrainCloseEdge: true,
});
registerHeaderHelperPortabilitySuite('fastify', createFastifyTestApplication);

// Test-local setup uses only public APIs and remains outside shipped artifacts.
type ExpressTestApplicationOptions = Omit<FixtureRuntime.CreateApplicationOptions, 'adapter'> &
  FixtureExpressPlatform.ExpressAdapterOptions & {
    shutdownSignals?: false | readonly FixtureNodePlatform.NodeShutdownSignal[];
  };

function createExpressTestApplication(
  rootModule: FixtureRuntime.ModuleType,
  options: ExpressTestApplicationOptions = {},
) {
  return FixtureRuntime.FluoFactory.create(rootModule, {
    ...options,
    adapter: FixtureExpressPlatform.ExpressHttpApplicationAdapter.create(options),
    logger: options.logger ?? FixtureNodePlatform.createConsoleApplicationLogger(),
  });
}

async function startExpressTestApplication(
  rootModule: FixtureRuntime.ModuleType,
  options: ExpressTestApplicationOptions = {},
) {
  const app = await createExpressTestApplication(rootModule, {
    ...options,
    shutdownRegistration:
      options.shutdownSignals === false
        ? undefined
        : FixtureNodePlatform.createNodeShutdownSignalRegistration(options.shutdownSignals),
  });
  await app.listen();
  return app;
}

type FastifyTestApplicationOptions = Omit<FixtureRuntime.CreateApplicationOptions, 'adapter'> &
  FixtureFastifyPlatform.FastifyAdapterOptions & {
    shutdownSignals?: false | readonly FixtureNodePlatform.NodeShutdownSignal[];
  };

function createFastifyTestApplication(
  rootModule: FixtureRuntime.ModuleType,
  options: FastifyTestApplicationOptions = {},
) {
  return FixtureRuntime.FluoFactory.create(rootModule, {
    ...options,
    adapter: FixtureFastifyPlatform.FastifyHttpApplicationAdapter.create(options),
    logger: options.logger ?? FixtureNodePlatform.createConsoleApplicationLogger(),
  });
}

async function startFastifyTestApplication(
  rootModule: FixtureRuntime.ModuleType,
  options: FastifyTestApplicationOptions = {},
) {
  const app = await createFastifyTestApplication(rootModule, {
    ...options,
    shutdownRegistration:
      options.shutdownSignals === false
        ? undefined
        : FixtureNodePlatform.createNodeShutdownSignalRegistration(options.shutdownSignals),
  });
  await app.listen();
  return app;
}

type NodeTestApplicationOptions = Omit<FixtureRuntime.CreateApplicationOptions, 'adapter'> &
  FixtureNodePlatform.NodeHttpAdapterOptions & {
    shutdownSignals?: false | readonly FixtureNodePlatform.NodeShutdownSignal[];
  };

function createNodeTestApplication(rootModule: FixtureRuntime.ModuleType, options: NodeTestApplicationOptions = {}) {
  return FixtureRuntime.FluoFactory.create(rootModule, {
    ...options,
    adapter: FixtureNodePlatform.NodeHttpApplicationAdapter.create(options),
    logger: options.logger ?? FixtureNodePlatform.createConsoleApplicationLogger(),
  });
}

async function startNodeTestApplication(
  rootModule: FixtureRuntime.ModuleType,
  options: NodeTestApplicationOptions = {},
) {
  const app = await createNodeTestApplication(rootModule, {
    ...options,
    shutdownRegistration:
      options.shutdownSignals === false
        ? undefined
        : FixtureNodePlatform.createNodeShutdownSignalRegistration(options.shutdownSignals),
  });
  await app.listen();
  return app;
}
