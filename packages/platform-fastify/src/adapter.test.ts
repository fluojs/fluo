import {
  type FastifyTestApplicationOptions as BootstrapFastifyApplicationOptions,
  createFastifyTestApplication as bootstrapFastifyApplication,
  startFastifyTestApplication as runFastifyApplication,
} from './test-support/application.js';
import { readFileSync } from 'node:fs';
import { IncomingMessage, request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders, InformationEvent, RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { type AddressInfo, createServer, Server } from 'node:net';
import { Container } from '@fluojs/di';
import {
  All,
  type CallHandler,
  Controller,
  createDispatcher,
  createHandlerMapping,
  type Dispatcher,
  type FrameworkRequest,
  type FrameworkResponse,
  Get,
  type GuardContext,
  Header,
  HttpCode,
  type InterceptorContext,
  type MiddlewareContext,
  Options,
  Post,
  Query,
  Redirect,
  type RequestContext,
  type RequestObservationContext,
  type RequestObserver,
  Route,
  UseGuards,
  UseInterceptors,
  Version,
  VersioningType,
} from '@fluojs/http';
import { createNodeShutdownSignalRegistration } from '@fluojs/platform-nodejs';
import { type Application, defineModule, FluoFactory, HealthModule } from '@fluojs/runtime';
import * as runtimeWeb from '@fluojs/runtime/web';
import { HttpAdapterPortabilityHarness } from '@fluojs/testing/http-adapter-portability';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';

import { FastifyHttpApplicationAdapter, isFastifyMultipartTooLargeError } from './adapter.js';

const createFastifyAdapter = FastifyHttpApplicationAdapter.create;

function createDeferred<T>(): {
  promise: Promise<T>;
  reject: (reason?: unknown) => void;
  resolve: (value: T | PromiseLike<T>) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

async function withinTestDeadline<T>(operation: Promise<T>, description: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out waiting for ${description}.`)), 1_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function openTestRequest(options: RequestOptions) {
  const clientFailure = createDeferred<Error>();
  let disconnecting = false;
  const onError = (error: NodeJS.ErrnoException) => {
    if (!disconnecting || error.code !== 'ECONNRESET') {
      clientFailure.resolve(error);
    }
  };
  const request = httpRequest({ ...options, host: '127.0.0.1' }, (response) => {
    response.on('error', onError);
    response.once('close', () => response.off('error', onError));
    response.resume();
  });
  request.on('error', onError);
  request.once('close', () => request.off('error', onError));

  return {
    request,
    disconnect() {
      disconnecting = true;
      request.destroy();
    },
    waitFor<T>(operation: Promise<T>, description: string) {
      return withinTestDeadline(
        Promise.race([
          operation,
          clientFailure.promise.then((error) => {
            throw error;
          }),
        ]),
        description,
      );
    },
  };
}

function getBoundPort(server: unknown): number {
  if (!server || typeof (server as { address?: unknown }).address !== 'function') {
    throw new Error('Failed to resolve a bound test server.');
  }

  const address = (server as { address(): AddressInfo | string | null }).address();

  if (!address || typeof address === 'string') {
    throw new Error('Failed to resolve a bound test port.');
  }

  return address.port;
}

function getApplicationBoundPort(app: Application): number {
  const adapter = Reflect.get(app, 'adapter');

  if (!(adapter instanceof FastifyHttpApplicationAdapter)) {
    throw new Error('Failed to resolve the Fastify test adapter.');
  }

  return getBoundPort(adapter.getServer());
}

async function listenOnEphemeralPort(app: Application): Promise<number> {
  await app.listen();
  return getApplicationBoundPort(app);
}

async function requestHttps(url: string): Promise<{ body: string; statusCode: number }> {
  return await new Promise((resolve, reject) => {
    const request = httpsRequest(url, { rejectUnauthorized: false }, (response) => {
      const chunks: Buffer[] = [];

      response.on('data', (chunk) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      response.on('end', () => {
        resolve({
          body: Buffer.concat(chunks).toString('utf8'),
          statusCode: response.statusCode ?? 0,
        });
      });
      response.on('error', reject);
    });

    request.on('error', reject);
    request.end();
  });
}

async function requestHttp(options: {
  body?: string;
  headers?: IncomingHttpHeaders;
  method?: string;
  path: string;
  port?: number;
  target?: string;
}): Promise<{
  body: string;
  headers: IncomingHttpHeaders;
  informational: InformationEvent[];
  statusCode: number;
}> {
  return await new Promise((resolve, reject) => {
    const informational: InformationEvent[] = [];
    const target = options.target === undefined ? undefined : new URL(options.target);
    const request = httpRequest(
      {
        headers: options.headers,
        host: target?.hostname ?? '127.0.0.1',
        method: options.method,
        path: options.path,
        port: target?.port ?? options.port,
      },
      (response) => {
        const chunks: Buffer[] = [];

        response.on('data', (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        response.on('end', () => {
          resolve({
            body: Buffer.concat(chunks).toString('utf8'),
            headers: response.headers,
            informational,
            statusCode: response.statusCode ?? 0,
          });
        });
        response.on('error', reject);
      },
    );

    request.on('error', reject);
    request.on('information', (information) => {
      informational.push(information);
    });

    if (options.body) {
      request.write(options.body);
    }

    request.end();
  });
}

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

const fastifyPortabilityHarness = HttpAdapterPortabilityHarness.create<
  BootstrapFastifyApplicationOptions,
  BootstrapFastifyApplicationOptions,
  Application
>({
  bootstrap: bootstrapFastifyApplication,
  createConditionalRequestBootstrapOptions: (options) => options,
  createErrorRepresentationBootstrapOptions: (options) => options,
  name: 'fastify',
  run: runFastifyApplication,
});

interface FastifyReplySerializerHost {
  setReplySerializer(serializer: (payload: unknown, statusCode: number) => string): void;
}

describe('@fluojs/platform-fastify', () => {
  it('snapshots connection metadata on a real loopback request', async () => {
    @Controller('/connection')
    class ConnectionController {
      @Get('/')
      read(_input: undefined, context: RequestContext) {
        return context.request.connection;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [ConnectionController] });

    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const response = await fetch(
        `http://127.0.0.1:${String(getBoundPort((adapter as { getServer(): unknown }).getServer()))}/connection`,
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        protocol: 'http',
        remoteAddress: '127.0.0.1',
      });
    } finally {
      await app.close();
    }
  });

  it('exposes asymmetric native raw request and response objects', async () => {
    let observedFastifyRequest: FastifyRequest | undefined;
    let observedFastifyReply: FastifyReply | undefined;
    let observedRequestContext: RequestContext | undefined;

    @Controller('/raw-objects')
    class RawObjectsController {
      @Get('/')
      read(_input: undefined, context: RequestContext) {
        observedRequestContext = context;
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [RawObjectsController] });

    const adapter = createFastifyAdapter({
      configureFastify(app) {
        app.addHook('onRequest', (request, reply, done) => {
          observedFastifyRequest = request;
          observedFastifyReply = reply;
          done();
        });
      },
      host: '127.0.0.1',
      port: 0,
    });
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const response = await fetch(
        `http://127.0.0.1:${String(getBoundPort((adapter as { getServer(): unknown }).getServer()))}/raw-objects`,
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
      expect(observedFastifyRequest).toBeDefined();
      expect(observedFastifyReply).toBeDefined();
      expect(observedRequestContext).toBeDefined();
      expect(observedRequestContext?.request.raw).toBe(observedFastifyRequest?.raw);
      expect(observedRequestContext?.request.raw).toBeInstanceOf(IncomingMessage);
      expect(observedRequestContext?.response.raw).toBe(observedFastifyReply);
    } finally {
      await app.close();
    }
  });

  it('emits multiple Early Hints before an independent final response on a real listener', async () => {
    @Controller('/early-hints')
    class EarlyHintsController {
      @Get('/')
      async render(_input: undefined, context: RequestContext) {
        const earlyHints = context.response.earlyHints;

        if (!earlyHints) {
          throw new Error('Expected the Fastify response to support Early Hints.');
        }

        await earlyHints.write({
          link: '</styles.css>; rel=preload; as=style',
          'x-early-trace': 'first',
        });
        await earlyHints.write({
          link: '</app.js>; rel=modulepreload',
        });
        context.response.setHeader('link', '</final.css>; rel=stylesheet');

        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [EarlyHintsController] });

    const adapter = createFastifyAdapter({
      host: '127.0.0.1',
      port: 0,
    }) as FastifyHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const response = await requestHttp({
        path: '/early-hints',
        port: getBoundPort(adapter.getServer()),
      });

      expect(
        response.informational.map(({ headers, statusCode }) => ({
          link: headers.link,
          statusCode,
          trace: headers['x-early-trace'],
        })),
      ).toEqual([
        {
          link: '</styles.css>; rel=preload; as=style',
          statusCode: 103,
          trace: 'first',
        },
        {
          link: '</app.js>; rel=modulepreload',
          statusCode: 103,
          trace: undefined,
        },
      ]);
      expect(response.statusCode).toBe(200);
      expect(response.headers.link).toBe('</final.css>; rel=stylesheet');
      expect(JSON.parse(response.body)).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });

  describe('adapter portability', () => {
    it('preserves conditional response semantics through the real listener', async () => {
      await fastifyPortabilityHarness.assertSupportsConditionalRequests();
    });

    it('preserves single byte range semantics through the real listener', async () => {
      await fastifyPortabilityHarness.assertSupportsSingleByteRanges();
    });

    it('supports HTTP-owned JSON and HTML error representations', async () => {
      await fastifyPortabilityHarness.assertSupportsHttpErrorRepresentations();
    });

    it('does not commit an error representation after client disconnect', async () => {
      await fastifyPortabilityHarness.assertDoesNotCommitAbortedHttpErrorRepresentations();
    });

    it('preserves malformed cookie values', async () => {
      await fastifyPortabilityHarness.assertPreservesMalformedCookieValues();
    });

    it('preserves ordered response cookie fields through the real listener', async () => {
      await fastifyPortabilityHarness.assertSupportsPortableResponseCookies();
    });

    it('delivers JSON bodies for custom HTTP methods through the real listener', async () => {
      await fastifyPortabilityHarness.assertSupportsCustomHttpRouteMethods();
    });

    it('preserves raw body for JSON and text requests when enabled', async () => {
      await fastifyPortabilityHarness.assertPreservesRawBodyForJsonAndText();
    });

    it('preserves exact raw body bytes for byte-sensitive payloads', async () => {
      await fastifyPortabilityHarness.assertPreservesExactRawBodyBytesForByteSensitivePayloads();
    });

    it('does not preserve rawBody for multipart requests', async () => {
      await fastifyPortabilityHarness.assertExcludesRawBodyForMultipart();
    });

    it('defaults multipart.maxTotalSize to maxBodySize', async () => {
      await fastifyPortabilityHarness.assertDefaultsMultipartTotalLimitToMaxBodySize();
    });

    it('supports SSE streaming', async () => {
      await fastifyPortabilityHarness.assertSupportsSseStreaming();
    });

    it('settles stream drain waits when the stream closes first', async () => {
      await fastifyPortabilityHarness.assertSettlesStreamDrainWaitOnClose();
    });

    it('reports the configured host in startup logs', async () => {
      await fastifyPortabilityHarness.assertReportsConfiguredHostInStartupLogs();
    });

    it('supports https startup and reports the https listen URL', async () => {
      await fastifyPortabilityHarness.assertReportsHttpsStartupUrl({
        cert: TEST_TLS_CERTIFICATE,
        key: TEST_TLS_PRIVATE_KEY,
      });
    });

    it('removes registered shutdown signal listeners after close', async () => {
      await fastifyPortabilityHarness.assertRemovesShutdownSignalListenersAfterClose();
    });
  });

  it('uses the runtime default port instead of process.env.PORT', async () => {
    const previousPort = process.env.PORT;
    process.env.PORT = '4321';

    try {
      const adapter = createFastifyAdapter() as FastifyHttpApplicationAdapter;

      expect(adapter.getListenTarget().url).toBe('http://localhost:3000');
      await adapter.close();
    } finally {
      if (previousPort === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = previousPort;
      }
    }
  });

  it('does not fail when process.env.PORT is invalid', async () => {
    const previousPort = process.env.PORT;
    process.env.PORT = 'not-a-number';

    try {
      const adapter = createFastifyAdapter() as FastifyHttpApplicationAdapter;

      expect(adapter.getListenTarget().url).toBe('http://localhost:3000');
      await adapter.close();
    } finally {
      if (previousPort === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = previousPort;
      }
    }
  });

  it('rejects invalid explicit numeric adapter options during setup', () => {
    expect(() => createFastifyAdapter({ port: -1 })).toThrow(/PORT/i);
    expect(() => createFastifyAdapter({ maxBodySize: -1 })).toThrow(/maxBodySize/i);
    expect(() => createFastifyAdapter({ retryDelayMs: -1 })).toThrow(/retryDelayMs/i);
    expect(() => createFastifyAdapter({ retryLimit: 1.5 })).toThrow(/retryLimit/i);
    expect(() => createFastifyAdapter({ shutdownTimeoutMs: Number.NaN })).toThrow(/shutdownTimeoutMs/i);
  });

  it('rejects invalid numeric options through the public adapter constructor', () => {
    expect(() => new FastifyHttpApplicationAdapter(-1, undefined, 150, 20, undefined)).toThrow(/PORT/i);
    expect(() => new FastifyHttpApplicationAdapter(3000, undefined, -1, 20, undefined)).toThrow(/retryDelayMs/i);
    expect(() => new FastifyHttpApplicationAdapter(3000, undefined, 150, 1.5, undefined)).toThrow(/retryLimit/i);
    expect(() => new FastifyHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, -1)).toThrow(
      /maxBodySize/i,
    );
    expect(
      () => new FastifyHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, 1024, false, Number.NaN),
    ).toThrow(/shutdownTimeoutMs/i);
  });

  it.each([-1, 65536, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'Fastify creation boundaries reject port %s before other invalid options',
    (port) => {
      const expected = new Error(`Invalid PORT value: ${String(port)}.`);

      expect(() => FastifyHttpApplicationAdapter.create({ port, retryDelayMs: -1, maxBodySize: -1 })).toThrowError(
        expected,
      );
      expect(() => new FastifyHttpApplicationAdapter(port, undefined, -1, 20, undefined)).toThrowError(expected);
    },
  );

  it.each([
    { retryDelayMs: -1, retryLimit: -1, maxBodySize: -1, shutdownTimeoutMs: -1, first: 'retryDelayMs' },
    { retryDelayMs: 0, retryLimit: -1, maxBodySize: -1, shutdownTimeoutMs: -1, first: 'retryLimit' },
    { retryDelayMs: 0, retryLimit: 0, maxBodySize: -1, shutdownTimeoutMs: -1, first: 'maxBodySize' },
    { retryDelayMs: 0, retryLimit: 0, maxBodySize: 0, shutdownTimeoutMs: -1, first: 'shutdownTimeoutMs' },
  ])('Fastify creation boundaries preserve the first failure: $first', ({ first, ...options }) => {
    const expected = new Error(`Invalid ${first} value: -1. Expected a non-negative integer.`);

    expect(() => FastifyHttpApplicationAdapter.create(options)).toThrowError(expected);
    expect(
      () =>
        new FastifyHttpApplicationAdapter(
          3000,
          undefined,
          options.retryDelayMs,
          options.retryLimit,
          undefined,
          undefined,
          options.maxBodySize,
          false,
          options.shutdownTimeoutMs,
        ),
    ).toThrowError(expected);
  });

  it.each([0, 65535])(
    'Fastify create retains port %s with zero limits and an unsafe integer retry limit',
    async (port) => {
      const adapter = FastifyHttpApplicationAdapter.create({
        port,
        maxBodySize: 0,
        retryDelayMs: 0,
        retryLimit: 2 ** 53,
        shutdownTimeoutMs: 0,
      });

      try {
        expect(adapter.getListenTarget().url).toBe(`http://localhost:${String(port)}`);
      } finally {
        await adapter.close();
      }
    },
  );

  it('allows an empty body but rejects non-empty bodies with a zero body limit', async () => {
    @Controller('/zero')
    class ZeroController {
      @Post('/body')
      readBody(_input: undefined, context: RequestContext) {
        return { body: context.request.body ?? null };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [ZeroController] });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      maxBodySize: 0,
      port: 0,
    });

    try {
      const port = await listenOnEphemeralPort(app);
      const emptyResponse = await requestHttp({
        body: '',
        method: 'POST',
        path: '/zero/body',
        port,
      });
      const nonEmptyResponse = await requestHttp({
        body: '{}',
        headers: { 'content-type': 'application/json' },
        method: 'POST',
        path: '/zero/body',
        port,
      });
      const chunkedOneByteResponse = await requestHttp({
        body: 'x',
        headers: { 'content-type': 'text/plain' },
        method: 'POST',
        path: '/zero/body',
        port,
      });

      expect(emptyResponse.statusCode).toBe(201);
      expect(JSON.parse(emptyResponse.body)).toEqual({ body: null });
      expect(nonEmptyResponse.statusCode).toBe(413);
      expect(chunkedOneByteResponse.statusCode).toBe(413);
    } finally {
      await app.close();
    }
  });

  it('times out only the close caller at 0ms while the underlying Fastify close continues', async () => {
    const releaseClose = createDeferred<void>();
    const onClose = vi.fn(async () => {
      await releaseClose.promise;
    });
    let fastify: FastifyInstance | undefined;
    const adapter = createFastifyAdapter({
      configureFastify(app) {
        fastify = app;
        app.addHook('onClose', onClose);
      },
      host: '127.0.0.1',
      port: 0,
      shutdownTimeoutMs: 0,
    });

    let underlyingClose: Promise<unknown> | undefined;
    try {
      await withinTestDeadline(adapter.listen({ async dispatch() {} }), 'Fastify to listen');
      if (!fastify) {
        throw new Error('Expected Fastify to be configured before listen completed.');
      }

      const nativeClose = vi.spyOn(fastify, 'close');
      try {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const callerSettled = vi.fn();
        void adapter.close().then(
          () => callerSettled('resolved'),
          (error: unknown) => callerSettled('rejected', error),
        );
        const result: unknown = nativeClose.mock.results[0]?.value;
        expect(result).toBeInstanceOf(Promise);
        if (result instanceof Promise) {
          underlyingClose = result;
        }
        const underlyingCompleted = vi.fn();
        void underlyingClose?.then(underlyingCompleted, underlyingCompleted);

        // Drain promise reactions without advancing the shutdown timer.
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(callerSettled).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(0);

        expect(callerSettled).toHaveBeenCalledExactlyOnceWith(
          'rejected',
          new Error('Fastify adapter shutdown timeout exceeded 0ms.'),
        );
        expect(nativeClose).toHaveBeenCalledOnce();
        expect(underlyingCompleted).not.toHaveBeenCalled();
      } finally {
        nativeClose.mockRestore();
        vi.useRealTimers();
      }
    } finally {
      releaseClose.resolve();
      await withinTestDeadline(underlyingClose ?? fastify?.close() ?? adapter.close(), 'underlying Fastify close');
    }

    expect(onClose).toHaveBeenCalledOnce();
    expect(fastify.server.listening).toBe(false);
  });

  it('exposes a server-backed realtime capability on the Fastify adapter', async () => {
    const adapter = createFastifyAdapter() as FastifyHttpApplicationAdapter;

    try {
      expect(adapter.getRealtimeCapability()).toEqual({
        kind: 'server-backed',
        server: adapter.getServer(),
      });
    } finally {
      await adapter.close();
    }
  });

  it.each(['getServer', 'getRealtimeCapability', 'listen'] as const)(
    'keeps one next-lifecycle host when %s is called first after close settles',
    async (firstAccess) => {
      const configurationStarted = createDeferred<void>();
      const releaseConfiguration = createDeferred<void>();
      const configuredServers: unknown[] = [];
      const adapter = createFastifyAdapter({
        configureFastify: async (app) => {
          configuredServers.push(app.server);
          if (configuredServers.length === 2) {
            configurationStarted.resolve();
            await releaseConfiguration.promise;
          }
        },
        host: '127.0.0.1',
        port: 0,
      });
      const dispatcher: Dispatcher = {
        async dispatch(_request, response) {
          await response.send({ ok: true });
        },
      };
      const firstServer = adapter.getServer();
      let nextListen: Promise<void> | undefined;

      try {
        expect(adapter.getRealtimeCapability().server).toBe(firstServer);
        expect(configuredServers).toEqual([]);
        await adapter.listen(dispatcher);
        expect(adapter.getServer()).toBe(firstServer);
        await adapter.close();

        let nextServer: unknown;
        switch (firstAccess) {
          case 'getServer':
            nextServer = adapter.getServer();
            break;
          case 'getRealtimeCapability':
            nextServer = adapter.getRealtimeCapability().server;
            break;
          case 'listen':
            nextListen = adapter.listen(dispatcher);
            nextServer = adapter.getServer();
            break;
        }

        expect(nextServer).not.toBe(firstServer);
        expect(adapter.getServer()).toBe(nextServer);
        expect(adapter.getRealtimeCapability().server).toBe(nextServer);
        expect(configuredServers).toEqual([firstServer]);

        nextListen ??= adapter.listen(dispatcher);
        await configurationStarted.promise;
        expect(adapter.getServer()).toBe(nextServer);
        expect(adapter.getRealtimeCapability().server).toBe(nextServer);
        releaseConfiguration.resolve();
        await nextListen;
        await adapter.listen(dispatcher);

        expect(adapter.getServer()).toBe(nextServer);
        expect(adapter.getRealtimeCapability().server).toBe(nextServer);
        expect(configuredServers).toEqual([firstServer, nextServer]);
        const response = await requestHttp({ path: '/', port: getBoundPort(nextServer) });
        expect(response.statusCode).toBe(200);
        expect(JSON.parse(response.body)).toEqual({ ok: true });
      } finally {
        releaseConfiguration.resolve();
        await nextListen;
        await adapter.close();
      }
    },
  );

  it('configures every created Fastify instance once before internal registration', async () => {
    const configuredInstances = new Set<FastifyInstance>();
    const configurationOrder: string[] = [];
    const adapter = createFastifyAdapter({
      configureFastify: async (app) => {
        configuredInstances.add(app);
        configurationOrder.push('configure');
        app.addHook('onRoute', () => {
          configurationOrder.push('internal-route');
        });
        app.addHook('onRequest', (_request, reply, done) => {
          reply.header('x-native-config', 'active');
          done();
        });
      },
      host: '127.0.0.1',
      port: 0,
    }) as FastifyHttpApplicationAdapter;
    const dispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ ok: true });
      },
    };

    try {
      await adapter.listen(dispatcher);
      const firstResponse = await requestHttp({
        method: 'GET',
        path: '/',
        port: getBoundPort(adapter.getServer()),
      });

      expect(firstResponse.headers['x-native-config']).toBe('active');
      expect(JSON.parse(firstResponse.body)).toEqual({ ok: true });
      expect(configuredInstances.size).toBe(1);
      expect(configurationOrder).toEqual(['configure', 'internal-route']);

      await adapter.listen(dispatcher);
      expect(configuredInstances.size).toBe(1);
      expect(configurationOrder).toEqual(['configure', 'internal-route']);

      await adapter.close();
      await adapter.listen(dispatcher);
      const secondResponse = await requestHttp({
        method: 'GET',
        path: '/',
        port: getBoundPort(adapter.getServer()),
      });

      expect(secondResponse.headers['x-native-config']).toBe('active');
      expect(JSON.parse(secondResponse.body)).toEqual({ ok: true });
      expect(configuredInstances.size).toBe(2);
      expect(configurationOrder).toEqual(['configure', 'internal-route', 'configure', 'internal-route']);
    } finally {
      await adapter.close();
    }
  });

  it('propagates configuration failures and retries only after closing the failed instance', async () => {
    let configurationCalls = 0;
    const adapter = createFastifyAdapter({
      configureFastify: async () => {
        configurationCalls += 1;
        throw new Error('Fastify native configuration failed.');
      },
      port: 0,
    }) as FastifyHttpApplicationAdapter;
    const dispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ ok: true });
      },
    };

    try {
      await expect(adapter.listen(dispatcher)).rejects.toThrow('Fastify native configuration failed.');
      await expect(adapter.listen(dispatcher)).rejects.toThrow('Fastify native configuration failed.');
      expect(configurationCalls).toBe(1);
      expect((adapter.getServer() as { listening?: boolean }).listening).toBe(false);

      await adapter.close();
      await expect(adapter.listen(dispatcher)).rejects.toThrow('Fastify native configuration failed.');
      expect(configurationCalls).toBe(2);
    } finally {
      await adapter.close();
    }
  });

  it('closes Fastify resources after configuration failure', async () => {
    const onClose = vi.fn();
    const adapter = createFastifyAdapter({
      configureFastify: async (app) => {
        app.addHook('onClose', onClose);
        throw new Error('Fastify native configuration failed.');
      },
      port: 0,
    }) as FastifyHttpApplicationAdapter;
    const dispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ ok: true });
      },
    };

    try {
      await expect(adapter.listen(dispatcher)).rejects.toThrow('Fastify native configuration failed.');

      await adapter.close();

      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      await adapter.close();
    }
  });

  it('preserves response parity for simple JSON and non-fast-path responses', async () => {
    @Controller('/responses')
    class ResponsesController {
      @Get('/object')
      getObject() {
        return { ok: true };
      }

      @Get('/array')
      getArray() {
        return [{ ok: true }];
      }

      @Get('/string')
      getString() {
        return 'plain';
      }

      @Header('Content-Type', ' text/plain; profile="application/json" ')
      @Get('/string-with-json-profile')
      getStringWithJsonProfile() {
        return 'plain with a JSON profile';
      }

      @Header('Content-Type', ' Application/Json ; charset=utf-8 ')
      @Get('/json-string-with-parameters')
      getJsonStringWithParameters() {
        return 'JSON string';
      }

      @Get('/bytes')
      getBytes() {
        return Uint8Array.from([65, 66]);
      }

      @Get('/buffer')
      getBuffer() {
        return Uint8Array.from([67, 68]).buffer;
      }

      @Header('X-Contract', 'preserved')
      @HttpCode(202)
      @Get('/headers')
      getHeaders() {
        return { ok: true };
      }

      @Redirect('/responses/object', 302)
      @Get('/redirect')
      getRedirect() {
        return { ignored: true };
      }

      @Get('/error')
      getError() {
        throw new Error('fastify response parity error');
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [ResponsesController] });

    const app = await FluoFactory.create(AppModule, {
      adapter: createFastifyAdapter({ host: '127.0.0.1', port: 0 }),
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const objectResponse = await requestHttp({ path: '/responses/object', port });
      const arrayResponse = await requestHttp({ path: '/responses/array', port });
      const stringResponse = await requestHttp({ path: '/responses/string', port });
      const stringWithJsonProfileResponse = await requestHttp({ path: '/responses/string-with-json-profile', port });
      const jsonStringWithParametersResponse = await requestHttp({
        path: '/responses/json-string-with-parameters',
        port,
      });
      const bytesResponse = await requestHttp({ path: '/responses/bytes', port });
      const bufferResponse = await requestHttp({ path: '/responses/buffer', port });
      const headerResponse = await requestHttp({ path: '/responses/headers', port });
      const redirectResponse = await requestHttp({ path: '/responses/redirect', port });
      const errorResponse = await requestHttp({ path: '/responses/error', port });

      expect(objectResponse.statusCode).toBe(200);
      expect(objectResponse.headers['content-type']).toContain('application/json');
      expect(JSON.parse(objectResponse.body)).toEqual({ ok: true });
      expect(arrayResponse.statusCode).toBe(200);
      expect(arrayResponse.headers['content-type']).toContain('application/json');
      expect(JSON.parse(arrayResponse.body)).toEqual([{ ok: true }]);
      expect(stringResponse.headers['content-type']).toContain('text/plain');
      expect(stringResponse.body).toBe('plain');
      expect(stringWithJsonProfileResponse.body).toBe('plain with a JSON profile');
      expect(jsonStringWithParametersResponse.body).toBe(JSON.stringify('JSON string'));
      expect(bytesResponse.headers['content-type']).toContain('application/octet-stream');
      expect(bytesResponse.body).toBe('AB');
      expect(bufferResponse.headers['content-type']).toContain('application/octet-stream');
      expect(bufferResponse.body).toBe('CD');
      expect(headerResponse.statusCode).toBe(202);
      expect(headerResponse.headers['x-contract']).toBe('preserved');
      expect(JSON.parse(headerResponse.body)).toEqual({ ok: true });
      expect(redirectResponse.statusCode).toBe(302);
      expect(redirectResponse.headers.location).toBe('/responses/object');
      expect(errorResponse.statusCode).toBe(500);
      expect(JSON.parse(errorResponse.body)).toMatchObject({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          status: 500,
        },
      });
    } finally {
      await app.close();
    }
  });

  it('returns the standard 500 response when simple JSON serialization fails', async () => {
    @Controller('/circular')
    class CircularController {
      @Get('/')
      getCircular() {
        const body: Record<string, unknown> = {};
        body.self = body;
        return body;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [CircularController] });

    const app = await FluoFactory.create(AppModule, {
      adapter: createFastifyAdapter({ host: '127.0.0.1', port: 0 }),
    });

    try {
      const port = await listenOnEphemeralPort(app);
      const response = await fetch(`http://127.0.0.1:${port}/circular`, {
        headers: { 'x-request-id': 'circular-json' },
        signal: AbortSignal.timeout(2_000),
      });
      const body = await response.text();

      expect(response.status).toBe(500);
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(JSON.parse(body)).toEqual({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error.',
          requestId: 'circular-json',
          status: 500,
        },
      });
    } finally {
      await app.close();
    }
  });

  it('serializes string responses with JSON structured-suffix media types', () => {
    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 }) as FastifyHttpApplicationAdapter;
    const requestResponseFactory = Reflect.get(adapter, 'requestResponseFactory') as {
      createResponse(reply: FastifyReply): FrameworkResponse;
    };
    const headers = new Map<string, string | string[]>();
    const sentPayloads: unknown[] = [];
    const reply = {
      getHeader(name: string) {
        return headers.get(name.toLowerCase());
      },
      hasHeader(name: string) {
        return headers.has(name.toLowerCase());
      },
      header(name: string, value: string | string[]) {
        headers.set(name.toLowerCase(), value);
        return this;
      },
      raw: {},
      send(payload: unknown) {
        sentPayloads.push(payload);
        return this;
      },
      sent: false,
    } as unknown as FastifyReply;
    const response = requestResponseFactory.createResponse(reply);

    response.setHeader('Content-Type', ' Application/Json-Patch+Json ; charset=utf-8 ');
    response.send('JSON Patch string');

    expect(sentPayloads).toEqual([JSON.stringify('JSON Patch string')]);
  });

  it('preserves benchmark-style simple query and JSON body routes on the native request path', async () => {
    @Controller('/')
    class BenchmarkController {
      @Get('/query-one')
      readQuery(_input: undefined, context: RequestContext) {
        return {
          encoded: context.request.query.encoded,
          tag: context.request.query.tag,
        };
      }

      @Post('/body-one')
      readBody(_input: undefined, context: RequestContext) {
        return {
          body: context.request.body,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [BenchmarkController] });

    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, { adapter });

    const port = await listenOnEphemeralPort(app);

    try {
      const server = adapter.getServer();
      if (!(server instanceof Server)) {
        throw new TypeError('Expected a native Fastify test server.');
      }
      expect(server.address()).toMatchObject({ family: 'IPv4' });
      const queryResponse = await requestHttp({
        method: 'GET',
        path: '/query-one?tag=one&tag=two&encoded=hello+world',
        port,
      });

      expect(queryResponse.statusCode).toBe(200);
      expect(JSON.parse(queryResponse.body)).toEqual({
        encoded: 'hello world',
        tag: ['one', 'two'],
      });

      const bodyResponse = await requestHttp({
        body: JSON.stringify({ ok: true, source: 'fastify' }),
        headers: {
          'content-type': 'application/json',
        },
        method: 'POST',
        path: '/body-one',
        port,
      });

      expect(bodyResponse.statusCode).toBe(201);
      expect(JSON.parse(bodyResponse.body)).toEqual({
        body: { ok: true, source: 'fastify' },
      });
    } finally {
      await app.close();
    }
  });

  it.each([
    {
      name: 'retains the original host strings and array order after mutation',
      hostQuery: { encoded: 'host value', tag: ['one', 'two'] },
      search: 'encoded=url+value&tag=url-one&tag=url-two',
      expected: { encoded: 'host value', tag: ['one', 'two'] },
    },
    {
      name: 'default parser leaves missing keys undefined',
      hostQuery: undefined,
      search: 'tag=one&tag=two',
      expected: { query: { tag: ['one', 'two'] }, missingToString: 'undefined' },
    },
    {
      name: '__proto__ string stays an own key',
      hostQuery: { ['__proto__']: 'one' },
      search: 'source=url',
      expected: { ['__proto__']: 'one' },
    },
    {
      name: '__proto__ array order survives mutation',
      hostQuery: { ['__proto__']: ['one', 'two'] },
      search: 'source=url',
      expected: { ['__proto__']: ['one', 'two'] },
    },
    {
      name: 'falls back to the URL for an undefined host value',
      hostQuery: { flag: undefined },
      search: 'flag',
      expected: { flag: '' },
    },
    {
      name: 'falls back before reading the next getter',
      hostQuery: { nested: { unsafe: true } },
      search: 'nested=1',
      expected: { nested: '1' },
      hasLaterGetter: true,
    },
  ])('native Fastify query: $name', async ({ expected, hasLaterGetter, hostQuery, search }) => {
    const query: Record<string, unknown> | undefined = hostQuery;
    const hostTag = query?.tag;
    if (Array.isArray(hostTag)) {
      Object.defineProperty(hostTag, Symbol.iterator, {
        configurable: true,
        value: function* () {
          for (let index = hostTag.length - 1; index >= 0; index--) {
            yield hostTag[index];
          }
        },
      });
    }

    const readLaterValue = vi.fn(() => {
      throw new Error('Query snapshot read past the first unsupported value.');
    });
    if (query && hasLaterGetter) {
      Object.defineProperty(query, 'later', { configurable: true, enumerable: true, get: readLaterValue });
    }

    @Controller('/native-query')
    class NativeQueryController {
      @Get('')
      readQuery(_input: undefined, context: RequestContext) {
        const tag = query?.tag;
        if (query && Array.isArray(tag)) {
          tag.splice(0, 1, 'mutated');
          query.encoded = 'mutated';
        }
        const ownProtoValue = query && Object.getOwnPropertyDescriptor(query, '__proto__')?.value;
        if (Array.isArray(ownProtoValue)) {
          ownProtoValue.splice(0, 1, 'mutated');
        }
        const requestQuery = context.request.query;
        return query ? requestQuery : { query: requestQuery, missingToString: typeof requestQuery.toString };
      }
    }

    const root = new Container().register(NativeQueryController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: NativeQueryController }]),
      rootContainer: root,
    });
    const nativeDispatch = vi.spyOn(dispatcher, 'dispatchNativeRoute');
    const fallbackDispatch = vi.spyOn(dispatcher, 'dispatch');
    const adapter = createFastifyAdapter({
      configureFastify(fastify) {
        if (!query) {
          return;
        }
        fastify.addHook('preHandler', async (request) => {
          request.query = query;
        });
      },
      host: '127.0.0.1',
      port: 0,
    });

    try {
      await adapter.listen(dispatcher);
      const response = await requestHttp({
        path: `/native-query?${search}`,
        port: getBoundPort(adapter.getServer()),
      });

      if (hasLaterGetter) {
        expect(readLaterValue).not.toHaveBeenCalled();
      }
      expect(nativeDispatch).toHaveBeenCalledOnce();
      expect(fallbackDispatch).not.toHaveBeenCalled();
      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      if (Object.hasOwn(expected, '__proto__')) {
        expect(Object.hasOwn(body, '__proto__')).toBe(true);
      }
      expect(body).toEqual(expected);
    } finally {
      await adapter.close();
      await root.dispose();
    }
  });

  it('keeps the simple JSON fast path off Fastify reply serialization overrides', async () => {
    @Controller('/serializer')
    class SerializerController {
      @Get('/object')
      getObject() {
        return { keep: 'generic-json-stringify' };
      }

      @HttpCode(202)
      @Get('/array')
      getArray() {
        return [{ keep: 'generic-json-stringify' }];
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [SerializerController] });

    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 });
    const fastifyApp = Reflect.get(adapter, 'app') as FastifyReplySerializerHost;
    let serializerCalls = 0;

    fastifyApp.setReplySerializer(() => {
      serializerCalls += 1;
      return JSON.stringify({ keep: 'fastify-native-serializer' });
    });

    const app = await FluoFactory.create(AppModule, { adapter });

    const port = await listenOnEphemeralPort(app);

    try {
      const response = await requestHttp({ path: '/serializer/object', port });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('application/json');
      expect(response.body).toBe(JSON.stringify({ keep: 'generic-json-stringify' }));

      const arrayResponse = await requestHttp({ path: '/serializer/array', port });
      expect(arrayResponse.statusCode).toBe(202);
      expect(arrayResponse.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(arrayResponse.body).toBe(JSON.stringify([{ keep: 'generic-json-stringify' }]));
      expect(serializerCalls).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('keeps maxBodySize enforced while capturing raw body bytes', async () => {
    @Controller('/webhooks')
    class WebhookController {
      @Post('/json')
      handleJson() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [WebhookController],
    });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      maxBodySize: 8,
      port: 0,
      rawBody: true,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/webhooks/json`, {
        body: JSON.stringify({ tooLarge: true }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });

      expect(response.status).toBe(413);
    } finally {
      await app.close();
    }
  });

  it('preserves raw body as exact bytes for byte-sensitive payloads when enabled', async () => {
    const adapter = createFastifyAdapter({
      host: '127.0.0.1',
      port: 0,
      rawBody: true,
    }) as FastifyHttpApplicationAdapter;
    const app = Reflect.get(adapter, 'app') as {
      addContentTypeParser: (
        contentType: string,
        options: { parseAs: 'buffer' },
        parser: (request: unknown, body: Buffer, done: (error: Error | null, body: Buffer) => void) => void,
      ) => void;
    };

    app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => {
      done(null, body);
    });

    const dispatcher: Dispatcher = {
      async dispatch(request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(201);
        await response.send({
          rawBytes: Array.from(request.rawBody ?? new Uint8Array()),
        });
      },
    };

    await adapter.listen(dispatcher);

    try {
      const port = getBoundPort(adapter.getServer());
      const bytes = Uint8Array.from([0x00, 0xff, 0x80, 0x41, 0x42]);
      const response = await fetch(`http://127.0.0.1:${String(port)}/webhooks/bytes`, {
        body: bytes,
        headers: { 'content-type': 'application/octet-stream' },
        method: 'POST',
      });

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toEqual({
        rawBytes: Array.from(bytes),
      });
    } finally {
      await adapter.close();
    }
  });

  it('bypasses raw-body capture for multipart requests at the Fastify hook layer', async () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UploadController],
    });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      port: 0,
      rawBody: true,
    });
    const adapter = Reflect.get(app, 'adapter') as FastifyHttpApplicationAdapter;
    const fastifyApp = Reflect.get(adapter, 'app') as {
      addHook: (
        name: 'preHandler',
        hook: (request: { rawBody?: Buffer; headers: Record<string, string | string[] | undefined> }) => void,
      ) => void;
    };
    const observedMultipartRawBodyStates: boolean[] = [];
    const observedMultipartRequest = createDeferred<void>();

    fastifyApp.addHook('preHandler', (request) => {
      observedMultipartRawBodyStates.push(request.rawBody !== undefined);
      observedMultipartRequest.resolve();
    });

    const port = await listenOnEphemeralPort(app);

    const form = new FormData();
    form.set('name', 'Ada');
    form.set('payload', new Blob(['hello'], { type: 'text/plain' }), 'payload.txt');

    const abortController = new AbortController();
    const multipartRequest = fetch(`http://127.0.0.1:${String(port)}/uploads`, {
      body: form,
      method: 'POST',
      signal: abortController.signal,
    });

    try {
      await observedMultipartRequest.promise;

      expect(observedMultipartRawBodyStates).toEqual([false]);
    } finally {
      abortController.abort();
      await multipartRequest.catch(() => undefined);
      await app.close();
    }
  });

  it('treats multipart media types with casing, whitespace, and parameters before raw-body capture', async () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UploadController],
    });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      port: 0,
      rawBody: true,
    });
    const adapter = Reflect.get(app, 'adapter') as FastifyHttpApplicationAdapter;
    const fastifyApp = Reflect.get(adapter, 'app') as {
      addHook: (
        name: 'preHandler',
        hook: (request: { rawBody?: Buffer; headers: Record<string, string | string[] | undefined> }) => void,
      ) => void;
    };
    const observedMultipartRawBodyStates: boolean[] = [];
    const observedMultipartRequest = createDeferred<void>();

    fastifyApp.addHook('preHandler', (request) => {
      observedMultipartRawBodyStates.push(request.rawBody !== undefined);
      observedMultipartRequest.resolve();
    });

    const port = await listenOnEphemeralPort(app);

    const boundary = 'fluo-fastify-case-boundary';
    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="name"',
      '',
      'Ada',
      `--${boundary}--`,
      '',
    ].join('\r\n');

    const abortController = new AbortController();
    const multipartRequest = fetch(`http://127.0.0.1:${String(port)}/uploads`, {
      body,
      headers: {
        'content-length': String(Buffer.byteLength(body)),
        'content-type': `Multipart/Form-Data  ; boundary=${boundary}`,
      },
      method: 'POST',
      signal: abortController.signal,
    });

    try {
      await observedMultipartRequest.promise;

      expect(observedMultipartRawBodyStates).toEqual([false]);
    } finally {
      abortController.abort();
      await multipartRequest.catch(() => undefined);
      await app.close();
    }
  });

  it('captures normal JSON bodies when a parameter merely contains the multipart media type', async () => {
    @Controller('/webhooks')
    class WebhookController {
      @Post('/json')
      readJson(_input: undefined, context: RequestContext) {
        return {
          body: context.request.body,
          rawBody: Buffer.from(context.request.rawBody ?? new Uint8Array()).toString('utf8'),
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [WebhookController],
    });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      port: 0,
      rawBody: true,
    });
    const port = await listenOnEphemeralPort(app);
    const body = JSON.stringify({ event: 'payment.succeeded' });

    try {
      const response = await requestHttp({
        body,
        headers: {
          'content-type': 'application/json; profile="multipart/form-data"',
        },
        method: 'POST',
        path: '/webhooks/json',
        port,
      });

      expect(response.statusCode).toBe(201);
      expect(JSON.parse(response.body)).toEqual({
        body: { event: 'payment.succeeded' },
        rawBody: body,
      });
    } finally {
      await app.close();
    }
  });

  it('registers native Fastify routes while preserving fluo matching, versioning, lifecycle, and fallback semantics', async () => {
    const lifecycle: string[] = [];

    const appMiddleware = {
      async handle(context: MiddlewareContext, next: () => Promise<void>) {
        lifecycle.push(`middleware:before:${context.request.method}`);
        await next();
        lifecycle.push(`middleware:after:${context.request.method}`);
      },
    };

    const guard = {
      canActivate(context: GuardContext) {
        lifecycle.push(`guard:${context.handler.route.path}:${context.requestContext.request.params.id ?? '-'}`);
        return true;
      },
    };

    const interceptor = {
      async intercept(context: InterceptorContext, next: CallHandler) {
        lifecycle.push(`interceptor:before:${context.handler.route.path}`);
        const result = await next.handle();
        lifecycle.push(`interceptor:after:${context.handler.route.path}`);
        return result;
      },
    };

    const observer: RequestObserver = {
      onHandlerMatched(context: RequestObservationContext) {
        lifecycle.push(`observer:matched:${context.handler?.route.method}:${context.handler?.route.path}`);
      },
      onRequestError(_context: RequestObservationContext, error: unknown) {
        lifecycle.push(`observer:error:${error instanceof Error ? error.message : String(error)}`);
      },
      onRequestFinish(context: RequestObservationContext) {
        lifecycle.push(`observer:finish:${context.requestContext.request.method}`);
      },
      onRequestStart(context: RequestObservationContext) {
        lifecycle.push(`observer:start:${context.requestContext.request.method}`);
      },
      onRequestSuccess(_context: RequestObservationContext, value: unknown) {
        lifecycle.push(
          `observer:success:${typeof value === 'object' && value && 'route' in value ? String((value as { route: string }).route) : typeof value}`,
        );
      },
    };

    @Controller('/users')
    class UsersController {
      @Get('/:id')
      @UseGuards(guard)
      @UseInterceptors(interceptor)
      getUser(_input: undefined, context: RequestContext) {
        const queryTag = context.request.query.tag;

        return {
          id: context.request.params.id,
          queryTag,
          route: 'user',
        };
      }
    }

    @Controller('/versions')
    class VersionedController {
      @Get('/')
      @Version('1')
      v1() {
        return { route: 'version', version: '1' };
      }

      @Get('/')
      latest() {
        return { route: 'version', version: 'latest' };
      }
    }

    @Controller('/errors')
    class ErrorsController {
      @Get('/')
      explode() {
        throw new Error('native route boom');
      }
    }

    @Controller('/fallback')
    class FallbackController {
      @All('/')
      handle(_input: undefined, context: RequestContext) {
        return { method: context.request.method, route: 'all' };
      }
    }

    @Controller('/custom-fallback')
    class CustomFallbackController {
      @Query('/query')
      query(_input: undefined, context: RequestContext) {
        return { body: context.request.body, method: context.request.method, route: 'query' };
      }

      @Route('PURGE', '/purge')
      purge(_input: undefined, context: RequestContext) {
        return { method: context.request.method, route: 'purge' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [
        UsersController,
        VersionedController,
        ErrorsController,
        FallbackController,
        CustomFallbackController,
      ],
    });

    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 }) as FastifyHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, {
      adapter,
      middleware: [appMiddleware],
      observers: [observer],
      versioning: {
        header: 'x-api-version',
        type: VersioningType.HEADER,
      },
    });

    await app.listen();
    const target = adapter.getListenTarget().url;

    try {
      const fastifyApp = (
        adapter as unknown as Record<
          'app',
          {
            hasRoute: (options: { method: string; url: string }) => boolean;
            printRoutes: () => string;
          }
        >
      ).app;

      expect(fastifyApp.hasRoute({ method: 'GET', url: '/users/:id' })).toBe(true);
      expect(fastifyApp.hasRoute({ method: 'PATCH', url: '/fallback' })).toBe(false);
      expect(fastifyApp.hasRoute({ method: 'GET', url: '/versions' })).toBe(false);
      expect(fastifyApp.hasRoute({ method: 'QUERY', url: '/custom-fallback/query' })).toBe(false);
      expect(fastifyApp.hasRoute({ method: 'PURGE', url: '/custom-fallback/purge' })).toBe(false);
      expect(fastifyApp.printRoutes()).toContain('*');

      lifecycle.length = 0;
      const userResponse = await requestHttp({
        method: 'GET',
        path: '/users///123/?tag=a&tag=b',
        target,
      });

      expect(userResponse.statusCode).toBe(200);
      expect(JSON.parse(userResponse.body)).toEqual({
        id: '123',
        queryTag: ['a', 'b'],
        route: 'user',
      });
      expect(lifecycle).toContain('observer:matched:GET:/users/:id');
      expect(lifecycle).toContain('guard:/users/:id:123');
      expect(lifecycle).toContain('interceptor:before:/users/:id');
      expect(lifecycle).toContain('interceptor:after:/users/:id');
      expect(lifecycle).toContain('observer:success:user');
      expect(lifecycle.filter((event) => event === 'observer:start:GET')).toHaveLength(1);
      expect(lifecycle.indexOf('observer:start:GET')).toBeLessThan(lifecycle.indexOf('middleware:before:GET'));
      expect(lifecycle.indexOf('middleware:before:GET')).toBeLessThan(
        lifecycle.indexOf('observer:matched:GET:/users/:id'),
      );
      expect(lifecycle.indexOf('observer:matched:GET:/users/:id')).toBeLessThan(
        lifecycle.indexOf('guard:/users/:id:123'),
      );
      expect(lifecycle.indexOf('guard:/users/:id:123')).toBeLessThan(
        lifecycle.indexOf('interceptor:before:/users/:id'),
      );
      expect(lifecycle.indexOf('interceptor:before:/users/:id')).toBeLessThan(
        lifecycle.indexOf('interceptor:after:/users/:id'),
      );
      expect(lifecycle.indexOf('interceptor:after:/users/:id')).toBeLessThan(lifecycle.indexOf('middleware:after:GET'));
      expect(lifecycle.indexOf('middleware:after:GET')).toBeLessThan(lifecycle.indexOf('observer:success:user'));
      expect(lifecycle.indexOf('observer:success:user')).toBeLessThan(lifecycle.indexOf('observer:finish:GET'));

      const versionedResponse = await requestHttp({
        headers: { 'x-api-version': '1' },
        method: 'GET',
        path: '/versions/',
        target,
      });
      expect(versionedResponse.statusCode).toBe(200);
      expect(JSON.parse(versionedResponse.body)).toEqual({ route: 'version', version: '1' });

      const unversionedResponse = await requestHttp({
        method: 'GET',
        path: '/versions',
        target,
      });
      expect(unversionedResponse.statusCode).toBe(200);
      expect(JSON.parse(unversionedResponse.body)).toEqual({ route: 'version', version: 'latest' });

      const allResponse = await requestHttp({
        method: 'PATCH',
        path: '/fallback',
        target,
      });
      expect(allResponse.statusCode).toBe(200);
      expect(JSON.parse(allResponse.body)).toEqual({ method: 'PATCH', route: 'all' });

      const [queryResponse, purgeResponse] = await Promise.all([
        requestHttp({
          body: JSON.stringify({ term: 'fluo' }),
          headers: { 'content-type': 'application/json' },
          method: 'QUERY',
          path: '/custom-fallback/query',
          target,
        }),
        requestHttp({ method: 'PURGE', path: '/custom-fallback/purge', target }),
      ]);
      expect(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))).toMatchObject({
        engines: { node: '^24.11.0 || ^26.0.0' },
      });
      expect(queryResponse.statusCode).toBe(200);
      expect(purgeResponse.statusCode).toBe(200);
      expect(JSON.parse(queryResponse.body)).toEqual({ body: { term: 'fluo' }, method: 'QUERY', route: 'query' });
      expect(JSON.parse(purgeResponse.body)).toEqual({ method: 'PURGE', route: 'purge' });

      lifecycle.length = 0;
      const errorResponse = await requestHttp({
        method: 'GET',
        path: '/errors',
        target,
      });
      expect(errorResponse.statusCode).toBe(500);
      expect(JSON.parse(errorResponse.body)).toEqual({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error.',
          status: 500,
        },
      });
      expect(lifecycle).toContain('observer:error:native route boom');

      const missingResponse = await requestHttp({
        method: 'GET',
        path: '/missing',
        target,
      });
      expect(missingResponse.statusCode).toBe(404);
      expect(JSON.parse(missingResponse.body)).toEqual({
        error: {
          code: 'NOT_FOUND',
          message: 'No handler registered for GET /missing.',
          status: 404,
        },
      });
    } finally {
      await app.close();
    }
  });

  it('falls back to wildcard dispatch for overlapping same-shape param routes without changing fluo route order semantics', async () => {
    @Controller('/matches')
    class MatchesController {
      @Get('/:id')
      firstMatch(_input: undefined, context: RequestContext) {
        return {
          paramName: 'id',
          route: 'first',
          value: context.request.params.id,
        };
      }

      @Get('/:slug')
      secondMatch(_input: undefined, context: RequestContext) {
        return {
          paramName: 'slug',
          route: 'second',
          value: context.request.params.slug,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [MatchesController],
    });

    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 }) as FastifyHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, { adapter });

    const port = await listenOnEphemeralPort(app);

    try {
      const fastifyApp = (
        adapter as unknown as Record<
          'app',
          {
            hasRoute: (options: { method: string; url: string }) => boolean;
          }
        >
      ).app;

      expect(fastifyApp.hasRoute({ method: 'GET', url: '/matches/:id' })).toBe(false);
      expect(fastifyApp.hasRoute({ method: 'GET', url: '/matches/:slug' })).toBe(false);

      const response = await requestHttp({
        method: 'GET',
        path: '/matches/42',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({
        paramName: 'id',
        route: 'first',
        value: '42',
      });
    } finally {
      await app.close();
    }
  });

  it('rejects multipart payloads once the cumulative body size exceeds multipart.maxTotalSize', async () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload(_input: undefined, context: RequestContext) {
        return {
          body: context.request.body,
          fileCount: context.request.files?.length ?? 0,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UploadController],
    });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      multipart: {
        maxFileSize: 1024,
        maxTotalSize: 10,
      },
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const form = new FormData();
      form.set('name', 'Ada');
      form.set('payload', new Blob(['1234567890'], { type: 'text/plain' }), 'payload.txt');

      const response = await fetch(`http://127.0.0.1:${String(port)}/uploads`, {
        body: form,
        method: 'POST',
      });

      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toMatchObject({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
        },
      });
    } finally {
      await app.close();
    }
  });

  it('honors direct createFastifyAdapter multipart options', async () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload(_input: undefined, context: RequestContext) {
        return {
          body: context.request.body,
          fileCount: context.request.files?.length ?? 0,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UploadController],
    });

    const app = await FluoFactory.create(AppModule, {
      adapter: createFastifyAdapter({
        host: '127.0.0.1',
        multipart: {
          maxFileSize: 1024,
          maxTotalSize: 10,
        },
        port: 0,
      }),
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const form = new FormData();
      form.set('name', 'Ada');
      form.set('payload', new Blob(['1234567890'], { type: 'text/plain' }), 'payload.txt');

      const response = await fetch(`http://127.0.0.1:${String(port)}/uploads`, {
        body: form,
        method: 'POST',
      });

      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toMatchObject({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
        },
      });
    } finally {
      await app.close();
    }
  });

  it('routes opted-in multipart parts without pre-buffering through Fastify dispatch', async () => {
    @Controller('/streaming-upload')
    class StreamingUploadController {
      @Post('/')
      async upload(_input: undefined, context: RequestContext) {
        const parts = context.request.body as AsyncIterable<{
          kind: string;
          name: string;
          value?: string;
        }>;
        const first = await parts[Symbol.asyncIterator]().next();

        return first.done
          ? { streamed: false }
          : {
              name: first.value.name,
              streamed: first.value.kind === 'field',
              value: first.value.value,
            };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [StreamingUploadController] });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      multipart: { strategy: 'stream' },
      port: 0,
    });
    const port = await listenOnEphemeralPort(app);

    try {
      const form = new FormData();
      form.set('title', 'Ada');
      const response = await fetch(`http://127.0.0.1:${String(port)}/streaming-upload`, {
        body: form,
        method: 'POST',
      });

      await expect(response.json()).resolves.toEqual({
        name: 'title',
        streamed: true,
        value: 'Ada',
      });
    } finally {
      await app.close();
    }
  });

  it.each(['drain', 'close', 'error'] as const)(
    'settles an open Fastify reply drain wait on %s and removes its listeners',
    async (event) => {
      const replyReady = createDeferred<FrameworkResponse>();
      const finishDispatch = createDeferred<void>();
      const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 });
      let client: ReturnType<typeof openTestRequest> | undefined;

      try {
        await withinTestDeadline(
          adapter.listen({
            async dispatch(_request, response) {
              replyReady.resolve(response);
              await finishDispatch.promise;
            },
          }),
          'Fastify to listen',
        );
        client = openTestRequest({ path: '/events', port: getBoundPort(adapter.getServer()) });
        client.request.end();

        const response = await client.waitFor(replyReady.promise, 'the Fastify reply');
        const stream = response.stream;
        if (!stream?.waitForDrain) {
          throw new Error('Expected the Fastify reply to expose waitForDrain.');
        }
        const raw = (response.raw as FastifyReply).raw;
        const events = ['drain', 'close', 'error'] as const;
        const listenersBefore = events.map((name) => raw.rawListeners(name));
        expect(raw.writableEnded).toBe(false);
        expect(raw.destroyed).toBe(false);

        const settled = vi.fn();
        const wait = stream.waitForDrain().then(
          () => settled('resolved'),
          (error: unknown) => settled('rejected', error),
        );
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(settled).not.toHaveBeenCalled();

        const addedListeners = events.map((name, index) => {
          const added = raw.rawListeners(name).filter((listener) => !listenersBefore[index]?.includes(listener));
          expect(added).toHaveLength(1);
          return added;
        });
        const writeError = new Error('controlled Fastify reply error');
        if (event === 'error') {
          raw.emit(event, writeError);
        } else {
          raw.emit(event);
        }

        await client.waitFor(wait, `the drain wait to settle on ${event}`);
        if (event === 'error') {
          expect(settled).toHaveBeenCalledOnce();
          expect(settled.mock.calls[0]?.[0]).toBe('rejected');
          expect(settled.mock.calls[0]?.[1]).toBe(writeError);
        } else {
          expect(settled).toHaveBeenCalledExactlyOnceWith('resolved');
        }
        for (const [index, name] of events.entries()) {
          expect(raw.rawListeners(name)).not.toContain(addedListeners[index]?.[0]);
        }
      } finally {
        client?.disconnect();
        finishDispatch.resolve();
        await withinTestDeadline(adapter.close(), 'Fastify to close after the drain wait');
      }
    },
  );

  it('cancels the active multipart file stream when the Fastify client disconnects', async () => {
    const fileRead = createDeferred<'fulfilled' | 'rejected'>();
    const finishUpload = createDeferred<void>();
    const parserReady = createDeferred<void>();
    let frameworkSignal: AbortSignal | undefined;
    let parserSignal: AbortSignal | undefined;

    @Controller('/streaming-abort')
    class StreamingAbortController {
      @Post('/')
      async upload(_input: undefined, context: RequestContext) {
        const signal = context.request.signal;
        if (!signal) {
          throw new Error('Expected the Fastify request to expose an abort signal.');
        }
        frameworkSignal = signal;
        const parts = context.request.body as AsyncIterable<{
          kind: string;
          stream?: ReadableStream<Uint8Array>;
        }>;
        const first = await parts[Symbol.asyncIterator]().next();

        if (first.done || first.value.kind !== 'file' || !first.value.stream) {
          throw new Error('Expected an active multipart file part.');
        }

        const reader = first.value.stream.getReader();
        const onAbort = () => {
          void reader.read().then(
            () => fileRead.resolve('fulfilled'),
            () => fileRead.resolve('rejected'),
          );
        };
        signal.addEventListener('abort', onAbort, { once: true });
        try {
          parserReady.resolve();
          await finishUpload.promise;
        } finally {
          signal.removeEventListener('abort', onAbort);
          reader.releaseLock();
        }

        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [StreamingAbortController] });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      multipart: { strategy: 'stream' },
      port: 0,
    });

    try {
      const port = await withinTestDeadline(listenOnEphemeralPort(app), 'Fastify to listen');
      const originalParseMultipartStream = runtimeWeb.parseMultipartStream;
      const parseMultipartStream = vi.spyOn(runtimeWeb, 'parseMultipartStream');
      try {
        parseMultipartStream.mockImplementation((request, options) => {
          if (!(request instanceof Request)) {
            parserSignal = request.signal;
          }
          return originalParseMultipartStream(request, options);
        });
        const client = openTestRequest({
          headers: {
            'content-type': 'multipart/form-data; boundary=fluo-fastify-disconnect',
            'transfer-encoding': 'chunked',
          },
          method: 'POST',
          path: '/streaming-abort',
          port,
        });
        try {
          client.request.write(
            '--fluo-fastify-disconnect\r\ncontent-disposition: form-data; name="file"; filename="file.txt"\r\n\r\n',
          );
          await client.waitFor(parserReady.promise, 'the multipart parser to expose an active file');
          expect(frameworkSignal?.aborted).toBe(false);

          client.disconnect();

          await expect(client.waitFor(fileRead.promise, 'the active multipart file read to settle')).resolves.toBe(
            'rejected',
          );
          expect(parserSignal).toBe(frameworkSignal);
          expect(parserSignal?.aborted).toBe(true);
        } finally {
          client.disconnect();
          finishUpload.resolve();
        }
      } finally {
        parseMultipartStream.mockRestore();
      }
    } finally {
      await withinTestDeadline(app.close(), 'Fastify to close after the multipart request');
    }
  });

  it('defaults multipart.maxTotalSize to maxBodySize when no explicit multipart total is provided', async () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload(_input: undefined, context: RequestContext) {
        return {
          body: context.request.body,
          fileCount: context.request.files?.length ?? 0,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UploadController],
    });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      maxBodySize: 8,
      multipart: {
        maxFileSize: 1024,
      },
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const form = new FormData();
      form.set('name', 'Ada');
      form.set('payload', new Blob(['12345678'], { type: 'text/plain' }), 'payload.txt');

      const response = await fetch(`http://127.0.0.1:${String(port)}/uploads`, {
        body: form,
        method: 'POST',
      });

      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toMatchObject({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
        },
      });
    } finally {
      await app.close();
    }
  });

  it('accepts a cors string and merges framework defaults', async () => {
    @Controller('/ping')
    class PingController {
      @Get('/')
      ping() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [PingController] });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: 'https://my-frontend.com',
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/ping`, {
        headers: { origin: 'https://my-frontend.com' },
      });

      expect(response.headers.get('access-control-allow-origin')).toBe('https://my-frontend.com');
      expect(response.headers.get('access-control-allow-headers')).toContain('Authorization');
      expect(response.headers.get('access-control-expose-headers')).toContain('X-Request-Id');
    } finally {
      await app.close();
    }
  });

  it('does not add CORS headers or preflight handling when cors is false', async () => {
    @Controller('/ping')
    class PingController {
      @Get('/')
      ping() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [PingController] });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const [response, corsPreflight] = await Promise.all([
        fetch(`http://127.0.0.1:${String(port)}/ping`, {
          headers: { origin: 'https://example.com' },
        }),
        fetch(`http://127.0.0.1:${String(port)}/ping`, {
          headers: {
            'access-control-request-method': 'GET',
            origin: 'https://example.com',
          },
          method: 'OPTIONS',
        }),
      ]);

      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      expect(corsPreflight.status).toBe(404);
      expect(corsPreflight.headers.get('access-control-allow-origin')).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('lets explicit fluo OPTIONS routes own fallback dispatch under CORS', async () => {
    @Controller('/cors-owned')
    class CorsOwnedController {
      @Get('/resource')
      getResource() {
        return { ok: true };
      }

      @Options('/resource')
      optionsResource() {
        return { route: 'explicit-options' };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [CorsOwnedController] });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: 'https://example.com',
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/cors-owned/resource`, {
        headers: { origin: 'https://example.com' },
        method: 'OPTIONS',
      });

      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe('https://example.com');
      await expect(response.json()).resolves.toEqual({ route: 'explicit-options' });
    } finally {
      await app.close();
    }
  });

  it('reports the configured host in startup logs', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const stdoutIsTTY = process.stdout.isTTY;
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true });

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const app = await runFastifyApplication(AppModule, {
      cors: false,
      host: '127.0.0.1',
      port: 0,
    });
    const port = getApplicationBoundPort(app);

    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/health`);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
      expect(
        log.mock.calls.some(([message]) => String(message).includes(`Listening on http://127.0.0.1:${String(port)}`)),
      ).toBe(true);
      expect(log.mock.calls.some(([message]) => String(message).includes('\u001b['))).toBe(true);
    } finally {
      await app.close();
      Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: stdoutIsTTY });
      log.mockRestore();
    }
  });

  it('removes registered shutdown signal listeners after close', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const signal = 'SIGTERM' as const;
    const listenersBefore = new Set(process.listeners(signal));
    const app = await runFastifyApplication(AppModule, {
      cors: false,
      port: 0,
      shutdownSignals: [signal],
    });

    const registeredListeners = process.listeners(signal).filter((listener) => !listenersBefore.has(listener));

    try {
      expect(registeredListeners.length).toBeGreaterThan(0);
    } finally {
      await app.close();
    }

    for (const listener of registeredListeners) {
      expect(process.listeners(signal)).not.toContain(listener);
    }
  });

  it('does not leak global-prefix path rewrites to request observers', async () => {
    const observedPaths: string[] = [];

    class PathObserver {
      onRequestFinish(context: { requestContext: { request: FrameworkRequest } }) {
        observedPaths.push(context.requestContext.request.path);
      }
    }

    @Controller('/app')
    class AppController {
      @Get('/info')
      getInfo() {
        return { ok: true, route: 'app-info' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController],
    });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      globalPrefix: '/api',
      observers: [new PathObserver()],
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/api/app/info`);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true, route: 'app-info' });
      expect(observedPaths).toEqual(['/api/app/info']);
    } finally {
      await app.close();
    }
  });

  it('applies a global prefix to runtime-owned paths by default', async () => {
    const healthModule = HealthModule.forRoot();

    @Controller('/app')
    class AppController {
      @Get('/info')
      getInfo() {
        return { ok: true, route: 'app-info' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController],
      imports: [healthModule],
    });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      globalPrefix: '/api',
      host: '127.0.0.1',
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const [prefixedApp, prefixedHealth, health] = await Promise.all([
        fetch(`http://127.0.0.1:${String(port)}/api/app/info`),
        fetch(`http://127.0.0.1:${String(port)}/api/health`),
        fetch(`http://127.0.0.1:${String(port)}/health`),
      ]);

      expect(prefixedApp.status).toBe(200);
      await expect(prefixedApp.json()).resolves.toEqual({ ok: true, route: 'app-info' });
      expect(prefixedHealth.status).toBe(200);
      await expect(prefixedHealth.json()).resolves.toEqual({ status: 'ok' });
      expect(health.status).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('excludes configured paths from the global prefix', async () => {
    const healthModule = HealthModule.forRoot();

    @Controller('/app')
    class AppController {
      @Get('/info')
      getInfo() {
        return { ok: true, route: 'app-info' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController],
      imports: [healthModule],
    });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      globalPrefix: '/api',
      globalPrefixExclude: ['/health'],
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const [prefixedApp, prefixedHealth, health] = await Promise.all([
        fetch(`http://127.0.0.1:${String(port)}/api/app/info`),
        fetch(`http://127.0.0.1:${String(port)}/api/health`),
        fetch(`http://127.0.0.1:${String(port)}/health`),
      ]);

      expect(prefixedApp.status).toBe(200);
      await expect(prefixedApp.json()).resolves.toEqual({ ok: true, route: 'app-info' });
      expect(prefixedHealth.status).toBe(404);
      expect(health.status).toBe(200);
      await expect(health.json()).resolves.toEqual({ status: 'ok' });
    } finally {
      await app.close();
    }
  });

  it('hands safe native Fastify routes to the dispatcher without rematching', async () => {
    @Controller('/native')
    class NativeController {
      @Get('/:id')
      getById(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id };
      }
    }

    const root = new Container().register(NativeController);
    const baseMapping = createHandlerMapping([{ controllerToken: NativeController }]);
    const dispatcher = createDispatcher({
      handlerMapping: {
        descriptors: baseMapping.descriptors,
        match: vi.fn(() => {
          throw new Error('Fastify native handoff should bypass handlerMapping.match');
        }),
      },
      rootContainer: root,
    });
    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 }) as FastifyHttpApplicationAdapter;

    await adapter.listen(dispatcher);
    const port = getBoundPort(adapter.getServer());

    try {
      const response = await requestHttp({
        method: 'GET',
        path: '/native/123',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ id: '123' });
    } finally {
      await adapter.close();
    }
  });

  it('shares one startup promise and preserves the first dispatcher across concurrent listen calls', async () => {
    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 }) as FastifyHttpApplicationAdapter;
    const firstDispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ dispatcher: 'first' });
      },
    };
    const secondDispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ dispatcher: 'second' });
      },
    };

    const firstListen = adapter.listen(firstDispatcher);
    const secondListen = adapter.listen(secondDispatcher);

    try {
      expect(secondListen).toBe(firstListen);
      await firstListen;
      expect((adapter.getServer() as Server).address()).toMatchObject({
        address: '127.0.0.1',
        family: 'IPv4',
      });
      const port = getBoundPort(adapter.getServer());

      const response = await requestHttp({
        method: 'GET',
        path: '/',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ dispatcher: 'first' });
    } finally {
      await Promise.allSettled([firstListen, secondListen]);
      await adapter.close();
    }
  });

  it('keeps the live dispatcher and listener on repeated listen calls after startup', async () => {
    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 }) as FastifyHttpApplicationAdapter;
    const firstDispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ dispatcher: 'first' });
      },
    };
    const secondDispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ dispatcher: 'second' });
      },
    };

    await adapter.listen(firstDispatcher);
    const port = getBoundPort(adapter.getServer());

    try {
      await adapter.listen(secondDispatcher);

      const response = await requestHttp({
        method: 'GET',
        path: '/',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ dispatcher: 'first' });
    } finally {
      await adapter.close();
    }
  });

  it('waits for an in-flight close before resolving listen with a ready listener', async () => {
    const closeStarted = createDeferred<void>();
    const releaseClose = createDeferred<void>();
    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 }) as FastifyHttpApplicationAdapter;
    const app: FastifyInstance = Reflect.get(adapter, 'app');
    app.addHook('preClose', async () => {
      closeStarted.resolve();
      await releaseClose.promise;
    });
    const firstDispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ dispatcher: 'first' });
      },
    };
    const secondDispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ dispatcher: 'second' });
      },
    };

    await adapter.listen(firstDispatcher);
    const closingServer = adapter.getServer();
    const firstResponse = await requestHttp({ method: 'GET', path: '/', port: getBoundPort(adapter.getServer()) });
    const closePromise = adapter.close();
    await closeStarted.promise;
    const relistenPromise = adapter.listen(secondDispatcher);
    let relistenSettled = false;
    const observedRelisten = relistenPromise.finally(() => {
      relistenSettled = true;
    });

    try {
      await Promise.resolve();
      expect(relistenSettled).toBe(false);
      expect(adapter.getServer()).toBe(closingServer);
      expect(adapter.getRealtimeCapability().server).toBe(closingServer);

      releaseClose.resolve();
      await Promise.all([closePromise, observedRelisten]);

      expect(firstResponse.statusCode).toBe(200);
      expect(JSON.parse(firstResponse.body)).toEqual({ dispatcher: 'first' });

      const secondResponse = await requestHttp({ method: 'GET', path: '/', port: getBoundPort(adapter.getServer()) });
      expect(secondResponse.statusCode).toBe(200);
      expect(JSON.parse(secondResponse.body)).toEqual({ dispatcher: 'second' });
    } finally {
      releaseClose.resolve();
      await Promise.allSettled([closePromise, observedRelisten]);
      await adapter.close();
    }
  });

  it('keeps the closing host after a close timeout until underlying shutdown settles', async () => {
    const closeStarted = createDeferred<void>();
    const releaseClose = createDeferred<void>();
    const adapter = createFastifyAdapter({
      configureFastify(app) {
        app.addHook('preClose', async () => {
          closeStarted.resolve();
          await releaseClose.promise;
        });
      },
      host: '127.0.0.1',
      port: 0,
      shutdownTimeoutMs: 20,
    });
    const dispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ ok: true });
      },
    };
    let nextListen: Promise<void> | undefined;

    try {
      await adapter.listen(dispatcher);
      const closingServer = adapter.getServer();
      const closeResult = expect(adapter.close()).rejects.toThrow(/shutdown timeout/i);
      await closeStarted.promise;
      await closeResult;

      expect(adapter.getServer()).toBe(closingServer);
      expect(adapter.getRealtimeCapability().server).toBe(closingServer);
      nextListen = adapter.listen(dispatcher);
      expect(adapter.getServer()).toBe(closingServer);
      expect(adapter.getRealtimeCapability().server).toBe(closingServer);

      releaseClose.resolve();
      await nextListen;
      expect(adapter.getServer()).not.toBe(closingServer);
      expect(adapter.getRealtimeCapability().server).toBe(adapter.getServer());
      const response = await requestHttp({ path: '/', port: getBoundPort(adapter.getServer()) });
      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ ok: true });
    } finally {
      releaseClose.resolve();
      await nextListen;
      await adapter.close();
    }
  });

  it('starts a fresh listen after close cancels a startup that has not finished binding', async () => {
    const firstBindStarted = createDeferred<void>();
    const releaseFirstBind = createDeferred<void>();
    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 }) as FastifyHttpApplicationAdapter;
    const app: FastifyInstance = Reflect.get(adapter, 'app');
    const originalListen = app.listen.bind(app);
    const listenSpy = vi.spyOn(app, 'listen').mockImplementationOnce(async (options) => {
      firstBindStarted.resolve();
      await releaseFirstBind.promise;
      return await originalListen(options);
    });
    const firstDispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ dispatcher: 'first' });
      },
    };
    const secondDispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send({ dispatcher: 'second' });
      },
    };

    const firstListen = adapter.listen(firstDispatcher);
    const firstListenResult = firstListen.then(
      () => 'listened' as const,
      (error: unknown) => error,
    );
    await firstBindStarted.promise;

    const closePromise = adapter.close();
    const secondListen = adapter.listen(secondDispatcher);

    try {
      expect(secondListen).not.toBe(firstListen);

      releaseFirstBind.resolve();
      await closePromise;
      await secondListen;
      const port = getBoundPort(adapter.getServer());

      const firstResult = await firstListenResult;
      expect(firstResult).toBeInstanceOf(Error);
      expect(String(firstResult instanceof Error ? firstResult.message : firstResult)).toContain(
        'startup was cancelled',
      );

      const secondResponse = await requestHttp({ method: 'GET', path: '/', port });
      expect(secondResponse.statusCode).toBe(200);
      expect(JSON.parse(secondResponse.body)).toEqual({ dispatcher: 'second' });
    } finally {
      releaseFirstBind.resolve();
      await Promise.allSettled([firstListenResult, closePromise, secondListen]);
      listenSpy.mockRestore();
      await adapter.close();
    }
  });

  it('refreshes native route descriptors when the adapter is reused after close', async () => {
    @Controller('/reuse')
    class FirstController {
      @Get('/:id')
      getFirst(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'first' };
      }
    }

    @Controller('/reuse')
    class SecondController {
      @Get('/:id')
      getSecond(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'second' };
      }
    }

    const firstRoot = new Container().register(FirstController);
    const firstMapping = createHandlerMapping([{ controllerToken: FirstController }]);
    const firstDispatcher = createDispatcher({
      handlerMapping: firstMapping,
      rootContainer: firstRoot,
    });
    const secondRoot = new Container().register(SecondController);
    const secondMapping = createHandlerMapping([{ controllerToken: SecondController }]);
    const secondDispatcher = createDispatcher({
      handlerMapping: secondMapping,
      rootContainer: secondRoot,
    });
    const adapter = createFastifyAdapter({ host: '127.0.0.1', port: 0 }) as FastifyHttpApplicationAdapter;

    await adapter.listen(firstDispatcher);
    const firstPort = getBoundPort(adapter.getServer());

    try {
      const firstResponse = await requestHttp({
        method: 'GET',
        path: '/reuse/one',
        port: firstPort,
      });

      expect(firstResponse.statusCode).toBe(200);
      expect(JSON.parse(firstResponse.body)).toEqual({ id: 'one', route: 'first' });
    } finally {
      await adapter.close();
    }

    await adapter.listen(secondDispatcher);
    const secondPort = getBoundPort(adapter.getServer());

    try {
      const secondResponse = await requestHttp({
        method: 'GET',
        path: '/reuse/two',
        port: secondPort,
      });

      expect(secondResponse.statusCode).toBe(200);
      expect(JSON.parse(secondResponse.body)).toEqual({ id: 'two', route: 'second' });
    } finally {
      await adapter.close();
    }
  });

  it('rematches a native Fastify handoff when middleware rewrites the framework path', async () => {
    const lifecycle: string[] = [];
    const rewriteMiddleware = {
      async handle(context: MiddlewareContext, next: () => Promise<void>) {
        lifecycle.push(`middleware:${context.request.path}`);

        if (context.request.path === '/rewrite-source/42') {
          context.request.path = '/rewrite-target/42';
          context.request.url = '/rewrite-target/42';
        }

        await next();
      },
    };

    @Controller('/rewrite-source')
    class RewriteSourceController {
      @Get('/:id')
      source(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'source' };
      }
    }

    @Controller('/rewrite-target')
    class RewriteTargetController {
      @Get('/:id')
      target(_input: undefined, context: RequestContext) {
        lifecycle.push(`target:${context.request.params.id}`);
        return { id: context.request.params.id, path: context.request.path, route: 'target' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [RewriteSourceController, RewriteTargetController],
    });

    const app = await FluoFactory.create(AppModule, {
      adapter: createFastifyAdapter({ host: '127.0.0.1', port: 0 }),
      middleware: [rewriteMiddleware],
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const response = await requestHttp({
        method: 'GET',
        path: '/rewrite-source/42',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({
        id: '42',
        path: '/rewrite-target/42',
        route: 'target',
      });
      expect(lifecycle).toEqual(['middleware:/rewrite-source/42', 'target:42']);
    } finally {
      await app.close();
    }
  });

  it('preserves request header passthrough on native and fallback dispatch paths', async () => {
    @Controller('/headers')
    class HeaderController {
      @Get('/native')
      getNative(_input: undefined, context: RequestContext) {
        return {
          requestId: context.request.headers['x-request-id'],
        };
      }

      @All('/fallback')
      getFallback(_input: undefined, context: RequestContext) {
        return {
          requestId: context.request.headers['x-request-id'],
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [HeaderController] });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const [nativeResponse, fallbackResponse] = await Promise.all([
        requestHttp({
          headers: { 'x-request-id': 'native-req' },
          method: 'GET',
          path: '/headers/native',
          port,
        }),
        requestHttp({
          headers: { 'x-request-id': 'fallback-req' },
          method: 'PATCH',
          path: '/headers/fallback',
          port,
        }),
      ]);

      expect(nativeResponse.statusCode).toBe(200);
      expect(JSON.parse(nativeResponse.body)).toEqual({ requestId: 'native-req' });
      expect(fallbackResponse.statusCode).toBe(200);
      expect(JSON.parse(fallbackResponse.body)).toEqual({ requestId: 'fallback-req' });
    } finally {
      await app.close();
    }
  });

  it('uses x-correlation-id as request id fallback on native and fallback dispatch paths', async () => {
    @Controller('/correlation')
    class CorrelationController {
      @Get('/native')
      getNative(_input: undefined, context: RequestContext) {
        return {
          requestId: context.request.requestId,
        };
      }

      @All('/fallback')
      getFallback(_input: undefined, context: RequestContext) {
        return {
          requestId: context.request.requestId,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [CorrelationController] });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const [nativeResponse, fallbackResponse] = await Promise.all([
        requestHttp({
          headers: { 'x-correlation-id': 'native-correlation' },
          method: 'GET',
          path: '/correlation/native',
          port,
        }),
        requestHttp({
          headers: { 'x-correlation-id': 'fallback-correlation' },
          method: 'PATCH',
          path: '/correlation/fallback',
          port,
        }),
      ]);

      expect(nativeResponse.statusCode).toBe(200);
      expect(JSON.parse(nativeResponse.body)).toEqual({ requestId: 'native-correlation' });
      expect(fallbackResponse.statusCode).toBe(200);
      expect(JSON.parse(fallbackResponse.body)).toEqual({ requestId: 'fallback-correlation' });
    } finally {
      await app.close();
    }
  });

  it('snapshots request headers before middleware can mutate raw headers', async () => {
    const mutatingMiddleware = {
      async handle(context: MiddlewareContext, next: () => Promise<void>) {
        const rawRequest = context.request.raw as { headers?: Record<string, string | string[] | undefined> };

        if (rawRequest.headers) {
          rawRequest.headers['x-request-id'] = 'mutated-after-wrapper-create';
        }

        await next();
      },
    };

    @Controller('/snapshot')
    class SnapshotController {
      @Get('/headers')
      getHeaders(_input: undefined, context: RequestContext) {
        return {
          requestId: context.request.headers['x-request-id'],
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [SnapshotController] });

    const app = await FluoFactory.create(AppModule, {
      adapter: createFastifyAdapter({ host: '127.0.0.1', port: 0 }),
      middleware: [mutatingMiddleware],
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const response = await requestHttp({
        headers: { 'x-request-id': 'original-at-wrapper-create' },
        method: 'GET',
        path: '/snapshot/headers',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ requestId: 'original-at-wrapper-create' });
    } finally {
      await app.close();
    }
  });

  it('supports https startup and reports the https listen URL', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    let app: Application | undefined;

    try {
      app = await runFastifyApplication(AppModule, {
        cors: false,
        host: '127.0.0.1',
        https: {
          cert: TEST_TLS_CERTIFICATE,
          key: TEST_TLS_PRIVATE_KEY,
        },
        port: 0,
      });
      const port = getApplicationBoundPort(app);

      const response = await requestHttps(`https://127.0.0.1:${String(port)}/health`);

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ ok: true });
      expect(
        log.mock.calls.some(([message]) => String(message).includes(`Listening on https://127.0.0.1:${String(port)}`)),
      ).toBe(true);
    } finally {
      try {
        if (app) {
          await app.close();
        }
      } finally {
        log.mockRestore();
      }
    }
  });

  it('keeps dispatcher until fastify close settles even when close() times out', async () => {
    const adapter = new FastifyHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, 1024, false, 20);
    const app = {
      close: () => Promise.resolve(),
      server: {
        listening: true,
      },
    };
    const dispatcher = {
      async dispatch() {},
    };
    const deferred = createDeferred<void>();
    let closeCallCount = 0;

    Reflect.set(adapter, 'app', app);
    Reflect.set(adapter, 'dispatcher', dispatcher);
    app.close = () => {
      closeCallCount += 1;
      return deferred.promise;
    };

    await expect(adapter.close()).rejects.toThrow(/shutdown timeout/i);

    expect(closeCallCount).toBe(1);
    expect(Reflect.get(adapter, 'dispatcher')).toBe(dispatcher);

    const closeInFlight = Reflect.get(adapter, 'closeInFlight') as Promise<void>;
    deferred.resolve();
    await closeInFlight;

    expect(Reflect.get(adapter, 'dispatcher')).toBeUndefined();
  });

  it('reuses the same in-flight close promise and stays idempotent after shutdown settles', async () => {
    const adapter = new FastifyHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, 1024, false, 20);
    const deferred = createDeferred<void>();
    let closeCallCount = 0;
    const app = {
      close: () => {
        closeCallCount += 1;
        return deferred.promise;
      },
      server: {
        listening: true,
      },
    };

    Reflect.set(adapter, 'app', app);
    Reflect.set(adapter, 'dispatcher', { async dispatch() {} });

    const firstClose = adapter.close();
    app.server.listening = false;
    const secondClose = adapter.close();

    expect(closeCallCount).toBe(1);
    expect(Reflect.get(adapter, 'dispatcher')).toBeDefined();

    deferred.resolve();
    await Promise.all([firstClose, secondClose]);

    expect(Reflect.get(adapter, 'dispatcher')).toBeUndefined();

    app.server.listening = false;
    await expect(adapter.close()).resolves.toBeUndefined();
    expect(closeCallCount).toBe(1);
  });

  it('fails close() when the fastify server does not stop within the shutdown timeout', async () => {
    const adapter = new FastifyHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, 1024, false, 20);
    const deferred = createDeferred<void>();
    const app = {
      close: () => deferred.promise,
      server: {
        listening: true,
      },
    };

    Reflect.set(adapter, 'app', app);
    Reflect.set(adapter, 'dispatcher', { async dispatch() {} });

    await expect(adapter.close()).rejects.toThrow(/shutdown timeout/i);

    const closeInFlight = Reflect.get(adapter, 'closeInFlight') as Promise<void>;
    deferred.resolve();
    await closeInFlight;
  });

  it('keeps timed-out shutdown attempts on the same in-flight close until fastify settles', async () => {
    const adapter = new FastifyHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, 1024, false, 20);
    const deferred = createDeferred<void>();
    let closeCallCount = 0;
    const app = {
      close: () => {
        closeCallCount += 1;
        return deferred.promise;
      },
      server: {
        listening: true,
      },
    };
    const dispatcher = {
      async dispatch() {},
    };

    Reflect.set(adapter, 'app', app);
    Reflect.set(adapter, 'dispatcher', dispatcher);

    await expect(adapter.close()).rejects.toThrow(/shutdown timeout/i);
    await expect(adapter.close()).rejects.toThrow(/shutdown timeout/i);

    expect(closeCallCount).toBe(1);
    expect(Reflect.get(adapter, 'dispatcher')).toBe(dispatcher);

    const closeInFlight = Reflect.get(adapter, 'closeInFlight') as Promise<void>;
    deferred.resolve();
    await closeInFlight;

    expect(Reflect.get(adapter, 'dispatcher')).toBeUndefined();
  });

  it('runs Fastify onClose hooks when close cancels retrying startup', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen(0, '127.0.0.1', () => {
        blocker.removeListener('error', reject);
        resolve();
      });
    });
    const adapter = new FastifyHttpApplicationAdapter(
      getBoundPort(blocker),
      '127.0.0.1',
      25,
      20,
      undefined,
      undefined,
      1024,
      false,
      500,
    );
    const fastifyApp: FastifyInstance = Reflect.get(adapter, 'app');
    const originalListen = fastifyApp.listen.bind(fastifyApp);
    const retryObserved = createDeferred<void>();
    const onCloseObserved = createDeferred<void>();
    fastifyApp.addHook('onClose', async () => {
      onCloseObserved.resolve();
    });
    const listenSpy = vi.spyOn(fastifyApp, 'listen').mockImplementation(async (options) => {
      try {
        return await originalListen(options);
      } catch (error: unknown) {
        retryObserved.resolve();
        throw error;
      }
    });
    const dispatcher = { async dispatch() {} };
    const listenResult = adapter.listen(dispatcher).then(
      () => 'listened' as const,
      (error: unknown) => error,
    );

    try {
      await retryObserved.promise;
      await expect(adapter.close()).resolves.toBeUndefined();

      const onCloseResult = await Promise.race([
        onCloseObserved.promise.then((): 'closed' => 'closed'),
        new Promise<'timed-out'>((resolve) => {
          setTimeout(() => {
            resolve('timed-out');
          }, 1_000);
        }),
      ]);
      expect(onCloseResult).toBe('closed');

      const result = await listenResult;
      expect(result).toBeInstanceOf(Error);
      expect(String(result instanceof Error ? result.message : result)).toContain('startup was cancelled');
      expect((adapter.getServer() as { listening?: boolean }).listening).toBe(false);
    } finally {
      listenSpy.mockRestore();
      await adapter.close();
      await new Promise<void>((resolve, reject) => {
        blocker.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });
    }
  });

  it('runs Fastify onClose hooks when shutdown races final bind completion', async () => {
    const adapter = new FastifyHttpApplicationAdapter(0, '127.0.0.1', 25, 20, undefined, undefined, 1024, false, 500);
    const fastifyApp: FastifyInstance = Reflect.get(adapter, 'app');
    const originalListen = fastifyApp.listen.bind(fastifyApp);
    const bindCompleted = createDeferred<void>();
    const allowListenToSettle = createDeferred<void>();
    const onCloseObserved = createDeferred<void>();
    fastifyApp.addHook('onClose', async () => {
      onCloseObserved.resolve();
    });
    const listenSpy = vi.spyOn(fastifyApp, 'listen').mockImplementation(async (options) => {
      const url = await originalListen(options);
      bindCompleted.resolve();
      await allowListenToSettle.promise;
      return url;
    });
    const dispatcher = { async dispatch() {} };
    const listenResult = adapter.listen(dispatcher).then(
      () => 'listened' as const,
      (error: unknown) => error,
    );

    try {
      await bindCompleted.promise;

      const abortController = Reflect.get(adapter, 'listenAbortController') as AbortController | undefined;
      if (!abortController) {
        throw new Error('Expected an active Fastify startup abort controller.');
      }

      abortController.signal.addEventListener(
        'abort',
        () => {
          fastifyApp.server.close();
        },
        { once: true },
      );

      const closeResult = adapter.close();
      expect((adapter.getServer() as { listening?: boolean }).listening).toBe(false);

      allowListenToSettle.resolve();
      const onCloseResult = await Promise.race([
        onCloseObserved.promise.then((): 'closed' => 'closed'),
        new Promise<'timed-out'>((resolve) => {
          AbortSignal.timeout(1_000).addEventListener(
            'abort',
            () => {
              resolve('timed-out');
            },
            { once: true },
          );
        }),
      ]);
      expect(onCloseResult).toBe('closed');
      await expect(closeResult).resolves.toBeUndefined();

      const result = await listenResult;
      expect(result).toBeInstanceOf(Error);
      expect(String(result instanceof Error ? result.message : result)).toContain('startup was cancelled');
    } finally {
      allowListenToSettle.resolve();
      listenSpy.mockRestore();
    }
  });

  it('runs Fastify onClose hooks when shutdown races plugin registration failure', async () => {
    const adapter = new FastifyHttpApplicationAdapter(0, '127.0.0.1', 25, 20, undefined, undefined, 1024, false, 500);
    const fastifyApp: FastifyInstance = Reflect.get(adapter, 'app');
    const pluginStarted = createDeferred<void>();
    const allowPluginFailure = createDeferred<void>();
    const onCloseObserved = createDeferred<void>();
    const pluginError = new Error('plugin rejected during startup');
    fastifyApp.addHook('onClose', async () => {
      onCloseObserved.resolve();
    });
    fastifyApp.register(async () => {
      pluginStarted.resolve();
      await allowPluginFailure.promise;
      throw pluginError;
    });
    const listenResult = adapter.listen({ async dispatch() {} }).then(
      () => 'listened' as const,
      (error: unknown) => error,
    );

    try {
      await pluginStarted.promise;

      const closeResult = adapter.close();
      allowPluginFailure.resolve();
      await expect(closeResult).rejects.toBe(pluginError);

      const onCloseResult = await Promise.race([
        onCloseObserved.promise.then((): 'closed' => 'closed'),
        new Promise<'timed-out'>((resolve) => {
          AbortSignal.timeout(1_000).addEventListener(
            'abort',
            () => {
              resolve('timed-out');
            },
            { once: true },
          );
        }),
      ]);
      expect(onCloseResult).toBe('closed');
      await expect(listenResult).resolves.toBe(pluginError);
    } finally {
      allowPluginFailure.resolve();
      await adapter.close();
    }
  });

  it('preserves plugin registration failure when Fastify onClose also fails during shutdown', async () => {
    const adapter = new FastifyHttpApplicationAdapter(0, '127.0.0.1', 25, 20, undefined, undefined, 1024, false, 500);
    const fastifyApp: FastifyInstance = Reflect.get(adapter, 'app');
    const pluginStarted = createDeferred<void>();
    const allowPluginFailure = createDeferred<void>();
    const pluginError = new Error('plugin rejected during startup');
    const closeError = new Error('onClose rejected during shutdown');
    fastifyApp.addHook('onClose', async () => {
      throw closeError;
    });
    fastifyApp.register(async () => {
      pluginStarted.resolve();
      await allowPluginFailure.promise;
      throw pluginError;
    });
    const listenResult = adapter.listen({ async dispatch() {} }).then(
      () => 'listened' as const,
      (error: unknown) => error,
    );

    try {
      await pluginStarted.promise;

      const closeResult = adapter.close();
      allowPluginFailure.resolve();

      await expect(closeResult).rejects.toBe(pluginError);
      expect(Reflect.get(pluginError, 'cause')).toBe(closeError);
      await expect(listenResult).resolves.toBe(pluginError);
    } finally {
      allowPluginFailure.resolve();
      await adapter.close();
    }
  });

  it('keeps a frozen startup error primary when Fastify onClose also fails during shutdown', async () => {
    const adapter = new FastifyHttpApplicationAdapter(0, '127.0.0.1', 25, 20, undefined, undefined, 1024, false, 500);
    const fastifyApp: FastifyInstance = Reflect.get(adapter, 'app');
    const pluginStarted = createDeferred<void>();
    const allowPluginFailure = createDeferred<void>();
    const pluginError = Object.freeze(new Error('frozen plugin rejected during startup'));
    const closeError = new Error('onClose rejected during shutdown');
    fastifyApp.addHook('onClose', async () => {
      throw closeError;
    });
    fastifyApp.register(async () => {
      pluginStarted.resolve();
      await allowPluginFailure.promise;
      throw pluginError;
    });
    const listenResult = adapter.listen({ async dispatch() {} }).then(
      () => 'listened' as const,
      (error: unknown) => error,
    );

    try {
      await pluginStarted.promise;

      const closeResult = adapter.close();
      allowPluginFailure.resolve();

      const closeFailure = await closeResult.then(
        () => undefined,
        (error: unknown) => error,
      );
      if (!(closeFailure instanceof AggregateError)) {
        throw new Error('Expected shutdown to preserve both failures in an AggregateError.');
      }

      expect(closeFailure.errors).toEqual([pluginError, closeError]);
      await expect(listenResult).resolves.toBe(pluginError);
    } finally {
      allowPluginFailure.resolve();
      await adapter.close();
    }
  });

  it('keeps both failures reachable when the startup cause setter discards writes', async () => {
    const adapter = new FastifyHttpApplicationAdapter(0, '127.0.0.1', 25, 20, undefined, undefined, 1024, false, 500);
    const fastifyApp: FastifyInstance = Reflect.get(adapter, 'app');
    const pluginStarted = createDeferred<void>();
    const allowPluginFailure = createDeferred<void>();
    const pluginError = {};
    const closeError = new Error('onClose rejected during shutdown');
    Object.defineProperty(pluginError, 'cause', {
      get: () => undefined,
      set: () => {},
    });
    fastifyApp.addHook('onClose', async () => {
      throw closeError;
    });
    fastifyApp.register(async () => {
      pluginStarted.resolve();
      await allowPluginFailure.promise;
      throw pluginError;
    });
    const listenResult = adapter.listen({ async dispatch() {} }).then(
      () => 'listened' as const,
      (error: unknown) => error,
    );

    try {
      await pluginStarted.promise;

      const closeResult = adapter.close();
      allowPluginFailure.resolve();

      const closeFailure = await closeResult.then(
        () => undefined,
        (error: unknown) => error,
      );
      if (!(closeFailure instanceof AggregateError)) {
        throw new Error('Expected shutdown to preserve both failures in an AggregateError.');
      }

      expect(closeFailure.errors).toEqual([pluginError, closeError]);
      await expect(listenResult).resolves.toBe(pluginError);
    } finally {
      allowPluginFailure.resolve();
      await adapter.close();
    }
  });

  it('keeps both failures reachable when the startup cause getter throws', async () => {
    const adapter = new FastifyHttpApplicationAdapter(0, '127.0.0.1', 25, 20, undefined, undefined, 1024, false, 500);
    const fastifyApp: FastifyInstance = Reflect.get(adapter, 'app');
    const pluginStarted = createDeferred<void>();
    const allowPluginFailure = createDeferred<void>();
    const pluginError = {};
    const causeGetterError = new Error('startup cause getter rejected');
    const closeError = new Error('onClose rejected during shutdown');
    Object.defineProperty(pluginError, 'cause', {
      get: () => {
        throw causeGetterError;
      },
    });
    fastifyApp.addHook('onClose', async () => {
      throw closeError;
    });
    fastifyApp.register(async () => {
      pluginStarted.resolve();
      await allowPluginFailure.promise;
      throw pluginError;
    });
    const listenResult = adapter.listen({ async dispatch() {} }).then(
      () => 'listened' as const,
      (error: unknown) => error,
    );

    try {
      await pluginStarted.promise;

      const closeResult = adapter.close();
      allowPluginFailure.resolve();

      const closeFailure = await closeResult.then(
        () => undefined,
        (error: unknown) => error,
      );
      if (!(closeFailure instanceof AggregateError)) {
        throw new Error('Expected shutdown to preserve both failures in an AggregateError.');
      }

      expect(closeFailure.errors).toEqual([pluginError, closeError]);
      await expect(listenResult).resolves.toBe(pluginError);
    } finally {
      allowPluginFailure.resolve();
      await adapter.close();
    }
  });

  it('preserves a mutable non-Error startup rejection when Fastify onClose also fails during shutdown', async () => {
    const adapter = new FastifyHttpApplicationAdapter(0, '127.0.0.1', 25, 20, undefined, undefined, 1024, false, 500);
    const fastifyApp: FastifyInstance = Reflect.get(adapter, 'app');
    const pluginStarted = createDeferred<void>();
    const allowPluginFailure = createDeferred<void>();
    const pluginError = { message: 'plugin rejected during startup' };
    const closeError = new Error('onClose rejected during shutdown');
    fastifyApp.addHook('onClose', async () => {
      throw closeError;
    });
    fastifyApp.register(async () => {
      pluginStarted.resolve();
      await allowPluginFailure.promise;
      throw pluginError;
    });
    const listenResult = adapter.listen({ async dispatch() {} }).then(
      () => 'listened' as const,
      (error: unknown) => error,
    );

    try {
      await pluginStarted.promise;

      const closeResult = adapter.close();
      allowPluginFailure.resolve();

      await expect(closeResult).rejects.toBe(pluginError);
      expect(Reflect.get(pluginError, 'cause')).toBe(closeError);
      await expect(listenResult).resolves.toBe(pluginError);
    } finally {
      allowPluginFailure.resolve();
      await adapter.close();
    }
  });

  it('clears the fastify shutdown timer once close settles', async () => {
    vi.useFakeTimers();

    try {
      const adapter = new FastifyHttpApplicationAdapter(
        3000,
        undefined,
        150,
        20,
        undefined,
        undefined,
        1024,
        false,
        20,
      );
      const deferred = createDeferred<void>();
      const app = {
        close: () => deferred.promise,
        server: {
          listening: true,
        },
      };

      Reflect.set(adapter, 'app', app);
      Reflect.set(adapter, 'dispatcher', { async dispatch() {} });

      const closePromise = adapter.close();

      expect(vi.getTimerCount()).toBe(1);

      deferred.resolve();
      await closePromise;

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('marks shutdown timeout via exitCode without forcing process termination', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const signal = 'SIGTERM' as const;
    const registerShutdown = createNodeShutdownSignalRegistration([signal]);
    let registeredListeners: ReturnType<typeof process.rawListeners> = [];
    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      forceExitTimeoutMs: 25,
      port: 0,
      shutdownRegistration(...args) {
        const before = new Set(process.rawListeners(signal));
        const unregister = registerShutdown(...args);
        registeredListeners = process.rawListeners(signal).filter((listener) => !before.has(listener));
        return unregister;
      },
    });

    try {
      await withinTestDeadline(app.listen(), 'Fastify to listen and register SIGTERM');
      expect(registeredListeners).toHaveLength(1);
      const [listener] = registeredListeners;
      if (!listener) {
        throw new Error('Expected the Fastify application to register a SIGTERM listener.');
      }

      const originalExitCode = process.exitCode;
      const releaseSignalClose = createDeferred<void>();
      const closeSpy = vi.spyOn(app, 'close');
      try {
        const exitSpy = vi.spyOn(process, 'exit');
        try {
          const errorLog = vi.spyOn(console, 'error');
          try {
            vi.useFakeTimers();
            closeSpy.mockImplementationOnce(() => releaseSignalClose.promise);
            exitSpy.mockImplementation(() => {
              throw new Error('Unexpected process.exit during SIGTERM shutdown.');
            });
            errorLog.mockImplementation(() => undefined);

            // Invoke the real Node once wrapper without broadcasting to unrelated handlers.
            listener.call(process, signal);
            expect(closeSpy).toHaveBeenCalledExactlyOnceWith(signal);
            expect(process.rawListeners(signal)).not.toContain(listener);
            await vi.advanceTimersByTimeAsync(24);
            expect(process.exitCode).toBe(originalExitCode);
            expect(errorLog).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(1);
            expect(exitSpy).not.toHaveBeenCalled();
            expect(process.exitCode).toBe(1);
            expect(
              errorLog.mock.calls.some(([message]) =>
                String(message).includes(
                  'Shutdown timeout exceeded after 25ms; leaving process termination to the host.',
                ),
              ),
            ).toBe(true);
          } finally {
            releaseSignalClose.resolve();
            // Let closeFromSignal finish before restoring process.exitCode and the clock.
            await Promise.resolve();
            errorLog.mockRestore();
          }
        } finally {
          exitSpy.mockRestore();
        }
      } finally {
        try {
          closeSpy.mockRestore();
        } finally {
          process.exitCode = originalExitCode;
          vi.useRealTimers();
        }
      }
    } finally {
      await withinTestDeadline(app.close(), 'Fastify to close after the SIGTERM timeout test');
    }
  });

  it('keeps malformed cookie values instead of failing the request', async () => {
    @Controller('/cookies')
    class CookieController {
      @Get('/')
      readCookies(_input: undefined, context: RequestContext) {
        return context.request.cookies;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [CookieController],
    });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/cookies`, {
        headers: {
          cookie: 'good=hello%20world; bad=%E0%A4%A',
        },
      });

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        bad: '%E0%A4%A',
        good: 'hello world',
      });
    } finally {
      await app.close();
    }
  });

  it('classifies only explicit multipart limit errors as payload-too-large', () => {
    expect(isFastifyMultipartTooLargeError(Object.assign(new Error('File too large'), { statusCode: 413 }))).toBe(true);
    expect(
      isFastifyMultipartTooLargeError(
        Object.assign(new Error('Multipart boundary is invalid'), {
          code: 'FST_INVALID_MULTIPART_CONTENT_TYPE',
          name: 'FastifyError',
          statusCode: 400,
        }),
      ),
    ).toBe(false);
  });

  it('propagates abort signal when the client disconnects', async () => {
    const aborted = createDeferred<void>();
    const abortListenerReady = createDeferred<void>();

    @Controller('/abort')
    class AbortController {
      @Get('/')
      async wait(_input: undefined, context: RequestContext) {
        const signal = context.request.signal;

        if (!signal) {
          throw new Error('Expected the Fastify request to expose an abort signal.');
        }

        await new Promise<void>((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              aborted.resolve();
              resolve();
            },
            { once: true },
          );
          abortListenerReady.resolve();
        });

        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AbortController],
    });

    const app = await bootstrapFastifyApplication(AppModule, {
      cors: false,
      port: 0,
    });

    const port = await listenOnEphemeralPort(app);

    const request = httpRequest({
      host: '127.0.0.1',
      method: 'GET',
      path: '/abort',
      port,
    });
    try {
      request.on('error', () => {});
      request.end();

      await abortListenerReady.promise;
      request.destroy();

      const abortResult = await Promise.race([
        aborted.promise.then(() => 'aborted' as const),
        new Promise<'timed-out'>((resolve) => {
          AbortSignal.timeout(2_000).addEventListener(
            'abort',
            () => {
              resolve('timed-out');
            },
            { once: true },
          );
        }),
      ]);
      expect(abortResult).toBe('aborted');
    } finally {
      request.destroy();
      await app.close();
    }
  });
});
