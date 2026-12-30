import {
  type NodeTestApplicationOptions,
  createNodeTestApplication,
  startNodeTestApplication,
} from './test-support/application.js';
import type { NodeShutdownSignal } from './node/internal-node-shutdown.js';
import { readFileSync } from 'node:fs';
import { type ServerOptions as HttpServerOptions, type IncomingHttpHeaders, request as requestHttp } from 'node:http';
import type { ServerOptions as HttpsServerOptions } from 'node:https';
import { type AddressInfo, createServer } from 'node:net';
import { gunzipSync } from 'node:zlib';
import {
  Controller,
  createByteRangeResponse,
  type Dispatcher,
  FromBody,
  Get,
  Post,
  type RequestContext,
  RequestDto,
} from '@fluojs/http';
import { defineModule, FluoFactory, type MultipartOptions } from '@fluojs/runtime';
import { HttpAdapterPortabilityHarness } from '@fluojs/testing/http-adapter-portability';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import * as platformNodejsApi from './index.js';
import * as platformNodejsInternalApi from './internal.js';
import { type NodeHttpAdapterOptions, NodeHttpApplicationAdapter } from './index.js';

type NodeHttpApplicationAdapterConstructorParameters = ConstructorParameters<typeof NodeHttpApplicationAdapter>;

function getBoundPort(server: { address(): AddressInfo | string | null }): number {
  const address = server.address();

  if (!address || typeof address === 'string') {
    throw new Error('Failed to resolve a bound test port.');
  }

  return address.port;
}

function requestRawNodeResponse(
  url: string,
  headers: Record<string, string>,
): Promise<{ readonly body: Buffer; readonly headers: IncomingHttpHeaders; readonly statusCode: number | undefined }> {
  return new Promise((resolve, reject) => {
    const request = requestHttp(url, { headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });
      response.once('end', () => {
        resolve({
          body: Buffer.concat(chunks),
          headers: response.headers,
          statusCode: response.statusCode,
        });
      });
      response.once('error', reject);
    });

    request.once('error', reject);
    request.end();
  });
}

type MultipartRequestWithFiles = RequestContext['request'] & {
  files?: Array<{
    fieldname: string;
    mimetype: string;
    originalname: string;
    size: number;
  }>;
};

type AppWithAdapter = Awaited<ReturnType<typeof createNodeTestApplication>> & {
  adapter?: {
    getListenTarget?: () => { url: string };
  };
};

function resolveListeningUrl(app: AppWithAdapter): string {
  const target = app.adapter?.getListenTarget?.();

  if (!target?.url) {
    throw new Error('Failed to resolve the Node.js adapter listener URL after binding port 0.');
  }

  return target.url;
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

const nodejsPortabilityHarness = HttpAdapterPortabilityHarness.create<
  NodeTestApplicationOptions,
  NodeTestApplicationOptions
>({
  bootstrap: createNodeTestApplication,
  createConditionalRequestBootstrapOptions: (options) => options,
  createErrorRepresentationBootstrapOptions: (options) => options,
  name: 'nodejs',
  run: startNodeTestApplication,
});

describe('@fluojs/platform-nodejs', () => {
  it('owns the former runtime Node entrypoints and internal integration seam', () => {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      exports: Record<string, unknown>;
    };

    expect(NodeHttpApplicationAdapter.create).toBeTypeOf('function');
    expect(platformNodejsApi).toHaveProperty('createNodeFileSystemAssetSource');
    expect(platformNodejsApi).toHaveProperty('createNodeShutdownSignalRegistration');
    expect(platformNodejsApi).toHaveProperty('createConsoleApplicationLogger');
    expect(platformNodejsApi).toHaveProperty('NodeHttpApplicationAdapter');
    expect(manifest.exports).toHaveProperty('./internal');
  });

  it('captures connection metadata through a real public Node listener', async () => {
    const adapter = NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });
    let connection: RequestContext['request']['connection'];
    const dispatcher: Dispatcher = {
      async dispatch(request, response) {
        connection = request.connection;
        await response.send({ ok: true });
      },
    };

    try {
      await adapter.listen(dispatcher);
      const response = await fetch(`${adapter.getListenTarget().url}/connection`);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
      expect(connection).toEqual({
        protocol: 'http',
        remoteAddress: '127.0.0.1',
      });
    } finally {
      await adapter.close();
    }
  });

  describe('adapter portability', () => {
    it('executes QUERY and extension methods through the real Node listener', async () => {
      await nodejsPortabilityHarness.assertSupportsCustomHttpRouteMethods();
    });

    it('preserves ordered independent response cookies through the real Node listener', async () => {
      await nodejsPortabilityHarness.assertSupportsPortableResponseCookies();
    });

    it('preserves conditional response semantics through the real Node listener', async () => {
      await nodejsPortabilityHarness.assertSupportsConditionalRequests();
    });

    it('preserves single byte range semantics through the real Node listener', async () => {
      await nodejsPortabilityHarness.assertSupportsSingleByteRanges();
    });

    it('supports HTTP-owned JSON and HTML error representations', async () => {
      await nodejsPortabilityHarness.assertSupportsHttpErrorRepresentations();
    });

    it('does not commit an error representation after client disconnect', async () => {
      await nodejsPortabilityHarness.assertDoesNotCommitAbortedHttpErrorRepresentations();
    });

    it('preserves malformed cookie values', async () => {
      await nodejsPortabilityHarness.assertPreservesMalformedCookieValues();
    });

    it('preserves raw body for JSON and text requests when enabled', async () => {
      await nodejsPortabilityHarness.assertPreservesRawBodyForJsonAndText();
    });

    it('preserves exact raw body bytes for byte-sensitive payloads', async () => {
      await nodejsPortabilityHarness.assertPreservesExactRawBodyBytesForByteSensitivePayloads();
    });

    it('does not preserve rawBody for multipart requests', async () => {
      await nodejsPortabilityHarness.assertExcludesRawBodyForMultipart();
    });

    it('defaults multipart.maxTotalSize to maxBodySize', async () => {
      await nodejsPortabilityHarness.assertDefaultsMultipartTotalLimitToMaxBodySize();
    });

    it('supports SSE streaming', async () => {
      await nodejsPortabilityHarness.assertSupportsSseStreaming();
    });

    it('settles stream drain waits when the stream closes first', async () => {
      await nodejsPortabilityHarness.assertSettlesStreamDrainWaitOnClose();
    });

    it('reports the configured host in startup logs', async () => {
      await nodejsPortabilityHarness.assertReportsConfiguredHostInStartupLogs();
    });

    it('supports https startup and reports the https listen URL', async () => {
      await nodejsPortabilityHarness.assertReportsHttpsStartupUrl({
        cert: TEST_TLS_CERTIFICATE,
        key: TEST_TLS_PRIVATE_KEY,
      });
    });

    it('removes registered shutdown signal listeners after close', async () => {
      await nodejsPortabilityHarness.assertRemovesShutdownSignalListenersAfterClose();
    });
  });

  it('does not expose removed Node startup helpers from either public package seam', () => {
    for (const api of [platformNodejsApi, platformNodejsInternalApi]) {
      expect(api).not.toHaveProperty('bootstrapNodeApplication');
      expect(api).not.toHaveProperty('bootstrapNodejsApplication');
      expect(api).not.toHaveProperty('runNodeApplication');
      expect(api).not.toHaveProperty('runNodejsApplication');
    }
  });

  it('publishes the Node value surface without startup aliases', () => {
    expect(Object.keys(platformNodejsApi).sort()).toEqual([
      'NodeHttpApplicationAdapter',
      'createConsoleApplicationLogger',
      'createJsonApplicationLogger',
      'createNodeFileSystemAssetSource',
      'createNodeShutdownSignalRegistration',
      'defaultNodeShutdownSignals',
      'registerShutdownSignals',
    ]);
  });

  it('keeps static adapter creation concrete and accepts only adapter options', () => {
    expectTypeOf<Parameters<typeof NodeHttpApplicationAdapter.create>[0]>().toEqualTypeOf<
      NodeHttpAdapterOptions | undefined
    >();
    expectTypeOf<NodeShutdownSignal>().toEqualTypeOf<NodeShutdownSignal>();
    expectTypeOf<ReturnType<typeof NodeHttpApplicationAdapter.create>>().toEqualTypeOf<NodeHttpApplicationAdapter>();
  });

  it('preserves the Node adapter constructor parameter order for positional consumers', () => {
    expectTypeOf<NodeHttpApplicationAdapterConstructorParameters[0]>().toEqualTypeOf<number>();
    expectTypeOf<NodeHttpApplicationAdapterConstructorParameters[1]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<NodeHttpApplicationAdapterConstructorParameters[2]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<NodeHttpApplicationAdapterConstructorParameters[3]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<NodeHttpApplicationAdapterConstructorParameters[4]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<NodeHttpApplicationAdapterConstructorParameters[5]>().toEqualTypeOf<HttpsServerOptions | undefined>();
    expectTypeOf<NodeHttpApplicationAdapterConstructorParameters[6]>().toEqualTypeOf<MultipartOptions | undefined>();
    expectTypeOf<NodeHttpApplicationAdapterConstructorParameters[7]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<NodeHttpApplicationAdapterConstructorParameters[8]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<NodeHttpApplicationAdapterConstructorParameters[9]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<NodeHttpApplicationAdapterConstructorParameters[10]>().toEqualTypeOf<HttpServerOptions | undefined>();
  });

  it('preserves positional Node adapter constructor values through their runtime behavior', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => {
      blocker.listen(0, '127.0.0.1', resolve);
    });
    const blockerAddress = blocker.address();
    if (!blockerAddress || typeof blockerAddress === 'string') {
      throw new Error('Failed to bind a positional constructor test port.');
    }

    const retryAdapter = new NodeHttpApplicationAdapter(
      blockerAddress.port,
      '127.0.0.1',
      1,
      2,
      true,
      undefined,
      undefined,
      32,
      false,
      61,
      { maxHeaderSize: 32_768 },
    );
    const retryServerListen = vi.spyOn(retryAdapter.getServer(), 'listen');
    const dispatcher: Dispatcher = {
      async dispatch(_request, response) {
        await response.send('ok');
      },
    };

    try {
      await expect(retryAdapter.listen(dispatcher)).rejects.toMatchObject({ code: 'EADDRINUSE' });
      expect(retryServerListen).toHaveBeenCalledTimes(3);
    } finally {
      retryServerListen.mockRestore();
      await retryAdapter.close();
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

    let observedRawBody: Uint8Array | undefined;
    const adapter = new NodeHttpApplicationAdapter(0, '127.0.0.1', 1, 2, true, undefined, undefined, 32, false, 61, {
      maxHeaderSize: 32_768,
    });

    try {
      await adapter.listen({
        async dispatch(request, response) {
          observedRawBody = request.rawBody;
          await response.send('compressible response'.repeat(64));
        },
      });
      const listeningPort = getBoundPort(adapter.getServer());

      const oversizedResponse = await fetch(`http://127.0.0.1:${String(listeningPort)}`, {
        body: 'x'.repeat(48),
        method: 'POST',
      });
      expect(oversizedResponse.status).toBe(413);

      const response = await fetch(`http://127.0.0.1:${String(listeningPort)}`, {
        body: 'body',
        headers: { 'accept-encoding': 'gzip' },
        method: 'POST',
      });
      expect(response.headers.get('content-encoding')).toBe('gzip');
      expect(observedRawBody).toBeUndefined();
      expect(Reflect.get(adapter.getServer(), 'maxHeaderSize')).toBe(32_768);
    } finally {
      await adapter.close();
    }
  });

  it('keeps low-level compression utilities on the internal platform seam', () => {
    expect(platformNodejsApi).not.toHaveProperty('compressNodeResponse');
    expect(platformNodejsApi).not.toHaveProperty('createNodeResponseCompression');
  });

  it('writes gzip bytes for full responses and identity bytes for ranges over raw Node HTTP', async () => {
    const representation = new TextEncoder().encode('compressible response '.repeat(128));

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(representation, { contentType: 'text/plain' });
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [AssetController] });

    const adapter = NodeHttpApplicationAdapter.create({
      compression: true,
      host: '127.0.0.1',
      port: 0,
    });
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });

    try {
      await app.listen();
      const url = `http://127.0.0.1:${String(getBoundPort(adapter.getServer()))}/assets/logo`;
      const [fullResponse, partialResponse] = await Promise.all([
        requestRawNodeResponse(url, { 'accept-encoding': 'gzip' }),
        requestRawNodeResponse(url, {
          'accept-encoding': 'gzip',
          range: 'bytes=2-4',
        }),
      ]);

      expect(fullResponse.statusCode).toBe(200);
      expect(fullResponse.headers['content-encoding']).toBe('gzip');
      expect(gunzipSync(fullResponse.body)).toEqual(Buffer.from(representation));
      expect(partialResponse.statusCode).toBe(206);
      expect(partialResponse.headers['content-encoding']).toBeUndefined();
      expect(partialResponse.headers['content-length']).toBe('3');
      expect(partialResponse.body).toEqual(Buffer.from(representation.slice(2, 5)));
    } finally {
      await app.close();
    }
  });

  it('supports adapter-first startup on the runtime facade for raw Node', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { status: 'ok' };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [HealthController] });

    const adapter = NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });

    try {
      await app.listen();
      const port = getBoundPort(adapter.getServer());

      const response = await fetch(`http://127.0.0.1:${String(port)}/health`);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ status: 'ok' });
    } finally {
      await app.close();
    }
  });

  it('fails fast when documented Node adapter options are invalid through the platform adapter', () => {
    expect(() => NodeHttpApplicationAdapter.create({ port: -1 })).toThrow('Invalid PORT value: -1.');
    expect(() => NodeHttpApplicationAdapter.create({ maxBodySize: -1 })).toThrow(
      'Invalid maxBodySize value: -1. Expected a non-negative integer number of bytes.',
    );
    expect(() => NodeHttpApplicationAdapter.create({ retryDelayMs: -1 })).toThrow(
      'Invalid retryDelayMs value: -1. Expected a non-negative integer.',
    );
    expect(() => NodeHttpApplicationAdapter.create({ retryLimit: 1.5 })).toThrow(
      'Invalid retryLimit value: 1.5. Expected a non-negative integer.',
    );
    expect(() => NodeHttpApplicationAdapter.create({ shutdownTimeoutMs: -1 })).toThrow(
      'Invalid shutdownTimeoutMs value: -1. Expected a non-negative integer.',
    );
  });

  it.each([-1, 65536, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'Node create rejects port %s before other invalid options',
    (port) => {
      const options = { port, maxBodySize: -1, retryDelayMs: -1, http: {}, https: {} };

      expect(() => NodeHttpApplicationAdapter.create(options)).toThrowError(
        new Error(`Invalid PORT value: ${String(port)}.`),
      );
    },
  );

  it.each([
    {
      options: { maxBodySize: -1, retryDelayMs: -1 },
      message: 'Invalid maxBodySize value: -1. Expected a non-negative integer number of bytes.',
    },
    {
      options: { retryDelayMs: -1, retryLimit: -1 },
      message: 'Invalid retryDelayMs value: -1. Expected a non-negative integer.',
    },
    {
      options: { retryLimit: -1, shutdownTimeoutMs: -1 },
      message: 'Invalid retryLimit value: -1. Expected a non-negative integer.',
    },
    {
      options: { shutdownTimeoutMs: -1 },
      message: 'Invalid shutdownTimeoutMs value: -1. Expected a non-negative integer.',
    },
  ])('Node create preserves the first failure: $message', ({ options, message }) => {
    const conflictingOptions = { ...options, http: {}, https: {} };

    expect(() => NodeHttpApplicationAdapter.create(conflictingOptions)).toThrowError(new Error(message));
  });

  it.each([
    { name: 'retryDelayMs', args: [3000, undefined, null, 20, false, undefined] },
    { name: 'retryLimit', args: [3000, undefined, 150, null, false, undefined] },
    { name: 'shutdownTimeoutMs', args: [3000, undefined, 150, 20, false, undefined, undefined, 1024, false, null] },
  ])('Node creation boundaries reject explicit null $name without applying defaults', ({ name, args }) => {
    const expected = new Error(`Invalid ${name} value: null. Expected a non-negative integer.`);

    expect(() =>
      Reflect.apply(NodeHttpApplicationAdapter.create, NodeHttpApplicationAdapter, [{ [name]: null }]),
    ).toThrowError(expected);
    expect(() => Reflect.construct(NodeHttpApplicationAdapter, args)).toThrowError(expected);
  });

  it('Node direct construction retains its unvalidated port and body limit boundary', async () => {
    const adapter = new NodeHttpApplicationAdapter(-1, undefined, 0, 0, false, undefined, undefined, -1);

    try {
      expect(adapter.getListenTarget().url).toBe('http://localhost:-1');
      expect(adapter.getServer().listening).toBe(false);
    } finally {
      await adapter.close();
    }
  });

  it.each([0, 65535])(
    'Node create retains port %s with zero lifecycle options and an unsafe integer retry limit',
    async (port) => {
      const adapter = NodeHttpApplicationAdapter.create({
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

  it('passes plain HTTP construction options and rejects HTTPS pairing through the platform adapter', async () => {
    const adapter = NodeHttpApplicationAdapter.create({
      http: { maxHeaderSize: 32_768 },
    });

    try {
      expect(Reflect.get(adapter.getServer(), 'maxHeaderSize')).toBe(32_768);
    } finally {
      await adapter.close();
    }

    expect(() =>
      NodeHttpApplicationAdapter.create({
        http: { maxHeaderSize: 32_768 },
        https: {},
      }),
    ).toThrow('Plain HTTP and HTTPS server options cannot be used together.');
  });

  it('rejects listen through the package adapter after retryLimit is exhausted', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => {
      blocker.listen(0, '127.0.0.1', resolve);
    });
    const address = blocker.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind a retry exhaustion test port.');
    }
    const dispatcher: Dispatcher = {
      async dispatch() {},
    };
    const adapter = NodeHttpApplicationAdapter.create({
      host: '127.0.0.1',
      port: address.port,
      retryDelayMs: 0,
      retryLimit: 1,
    });

    try {
      await expect(adapter.listen(dispatcher)).rejects.toMatchObject({ code: 'EADDRINUSE' });
    } finally {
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

  it('closes idle keep-alive connections during package adapter shutdown', async () => {
    const adapter = NodeHttpApplicationAdapter.create({ port: 0 });
    const server = adapter.getServer();
    const closeIdleConnections = vi.spyOn(server, 'closeIdleConnections');
    const dispatcher: Dispatcher = {
      async dispatch() {},
    };

    try {
      await adapter.listen(dispatcher);
      await adapter.close();

      expect(closeIdleConnections).toHaveBeenCalled();
    } finally {
      closeIdleConnections.mockRestore();
      await adapter.close();
    }
  });

  it('removes registered shutdown signal listeners after close through the platform run helper', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [HealthController] });

    const signal = 'SIGTERM' as const;
    const listenersBefore = new Set(process.listeners(signal));
    const app = await startNodeTestApplication(AppModule, {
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

  it('honors NO_COLOR when selecting the internal console logger', async () => {
    const originalNoColor = process.env.NO_COLOR;
    const originalForceColor = process.env.FORCE_COLOR;
    const stdoutIsTtyDescriptor = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    const stdoutHasColorsDescriptor = Object.getOwnPropertyDescriptor(process.stdout, 'hasColors');

    class AppModule {}
    defineModule(AppModule, {});

    process.env.NO_COLOR = '1';
    delete process.env.FORCE_COLOR;
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true });
    Object.defineProperty(process.stdout, 'hasColors', { configurable: true, value: () => false });

    const loggedMessages: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((message: unknown) => {
      loggedMessages.push(String(message));
    });

    try {
      const app = await createNodeTestApplication(AppModule, { port: 0 });
      await app.close();

      const ansiPattern = new RegExp(`${String.fromCharCode(27)}\\[[\\d;]*m`, 'g');
      const normalizedMessages = loggedMessages.map((message) => message.replace(ansiPattern, ''));

      expect(normalizedMessages.some((message) => message.includes('LOG [FluoFactory]'))).toBe(true);
      expect(loggedMessages.every((message) => !message.includes('\u001B['))).toBe(true);
    } finally {
      log.mockRestore();

      if (originalNoColor === undefined) {
        delete process.env.NO_COLOR;
      } else {
        process.env.NO_COLOR = originalNoColor;
      }

      if (originalForceColor === undefined) {
        delete process.env.FORCE_COLOR;
      } else {
        process.env.FORCE_COLOR = originalForceColor;
      }

      if (stdoutIsTtyDescriptor) {
        Object.defineProperty(process.stdout, 'isTTY', stdoutIsTtyDescriptor);
      } else {
        Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: undefined });
      }

      if (stdoutHasColorsDescriptor) {
        Object.defineProperty(process.stdout, 'hasColors', stdoutHasColorsDescriptor);
      } else {
        Object.defineProperty(process.stdout, 'hasColors', { configurable: true, value: undefined });
      }
    }
  });

  it('logs signal-driven shutdown failures and sets exitCode through the platform run helper', async () => {
    const originalExitCode = process.exitCode;
    const signal = 'SIGTERM' as const;
    const listenersBefore = new Set(process.listeners(signal));
    const shutdownFailure = new Error('shutdown failed');
    let failureLogged!: () => void;
    const loggedFailure = new Promise<void>((resolve) => {
      failureLogged = resolve;
    });

    class FailingShutdownHook {
      onModuleDestroy() {
        throw shutdownFailure;
      }
    }

    class AppModule {}
    defineModule(AppModule, { providers: [FailingShutdownHook] });

    const errorLog = vi.spyOn(console, 'error').mockImplementation((message: unknown) => {
      if (String(message).includes('Failed to shut down the application cleanly.')) {
        failureLogged();
      }
    });
    const app = await startNodeTestApplication(AppModule, {
      port: 0,
      shutdownSignals: [signal],
    });

    try {
      const registeredListener = process.listeners(signal).find((listener) => !listenersBefore.has(listener));
      expect(registeredListener).toBeTypeOf('function');

      (registeredListener as () => void)();
      await loggedFailure;

      expect(process.exitCode).toBe(1);
    } finally {
      errorLog.mockRestore();
      process.exitCode = originalExitCode;
      await app.close().catch(() => undefined);
    }
  });

  it('logs signal-driven shutdown timeouts and sets exitCode through the platform run helper', async () => {
    const originalExitCode = process.exitCode;
    const signal = 'SIGTERM' as const;
    const listenersBefore = new Set(process.listeners(signal));
    let releaseShutdown!: () => void;
    let timeoutLogged!: () => void;
    const shutdownGate = new Promise<void>((resolve) => {
      releaseShutdown = resolve;
    });
    const loggedTimeout = new Promise<void>((resolve) => {
      timeoutLogged = resolve;
    });

    class SlowShutdownHook {
      async onModuleDestroy() {
        await shutdownGate;
      }
    }

    class AppModule {}
    defineModule(AppModule, { providers: [SlowShutdownHook] });

    const errorLog = vi.spyOn(console, 'error').mockImplementation((message: unknown) => {
      if (String(message).includes('Shutdown timeout exceeded after 1ms; leaving process termination to the host.')) {
        timeoutLogged();
      }
    });
    const app = await startNodeTestApplication(AppModule, {
      forceExitTimeoutMs: 1,
      port: 0,
      shutdownSignals: [signal],
    });

    try {
      const registeredListener = process.listeners(signal).find((listener) => !listenersBefore.has(listener));
      expect(registeredListener).toBeTypeOf('function');

      (registeredListener as () => void)();
      await loggedTimeout;

      expect(process.exitCode).toBe(1);
    } finally {
      errorLog.mockRestore();
      releaseShutdown();
      process.exitCode = originalExitCode;
      await app.close().catch(() => undefined);
    }
  });

  it('preserves benchmark-style simple query and JSON body routes through the public Node adapter path', async () => {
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

    const adapter = NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });

    try {
      await app.listen();
      const port = getBoundPort(adapter.getServer());

      const queryResponse = await fetch(
        `http://127.0.0.1:${String(port)}/query-one?tag=one&tag=two&encoded=hello+world`,
      );

      expect(queryResponse.status).toBe(200);
      await expect(queryResponse.json()).resolves.toEqual({
        encoded: 'hello world',
        tag: ['one', 'two'],
      });

      const bodyResponse = await fetch(`http://127.0.0.1:${String(port)}/body-one`, {
        body: JSON.stringify({ ok: true, source: 'node' }),
        headers: {
          'content-type': 'application/json',
        },
        method: 'POST',
      });

      expect(bodyResponse.status).toBe(201);
      await expect(bodyResponse.json()).resolves.toEqual({
        body: { ok: true, source: 'node' },
      });
    } finally {
      await app.close();
    }
  });

  it('propagates x-correlation-id as the request id through the public Node adapter path', async () => {
    @Controller('/request-id')
    class RequestIdController {
      @Get('/')
      readRequestId(_input: undefined, context: RequestContext) {
        return { requestId: context.request.requestId };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [RequestIdController] });

    const adapter = NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });

    try {
      await app.listen();
      const port = getBoundPort(adapter.getServer());

      const response = await fetch(`http://127.0.0.1:${String(port)}/request-id`, {
        headers: {
          'x-correlation-id': 'correlation-platform-nodejs',
        },
      });

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        requestId: 'correlation-platform-nodejs',
      });
    } finally {
      await app.close();
    }
  });

  it('prefers x-request-id over x-correlation-id through the public Node adapter path', async () => {
    @Controller('/request-id')
    class RequestIdController {
      @Get('/')
      readRequestId(_input: undefined, context: RequestContext) {
        return { requestId: context.request.requestId };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [RequestIdController] });

    const adapter = NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });

    try {
      await app.listen();
      const port = getBoundPort(adapter.getServer());

      const response = await fetch(`http://127.0.0.1:${String(port)}/request-id`, {
        headers: {
          'x-correlation-id': 'correlation-platform-nodejs',
          'x-request-id': 'request-platform-nodejs',
        },
      });

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        requestId: 'request-platform-nodejs',
      });
    } finally {
      await app.close();
    }
  });

  it('exposes a server-backed realtime capability on the raw Node adapter', async () => {
    const adapter = NodeHttpApplicationAdapter.create();

    try {
      expect(adapter.getRealtimeCapability?.()).toEqual({
        kind: 'server-backed',
        server: adapter.getServer(),
      });
    } finally {
      await adapter.close();
    }
  });

  it('returns 413 when raw Node request bodies exceed maxBodySize', async () => {
    class EchoBody {
      @FromBody()
      value!: string;
    }

    @Controller('/echo')
    class EchoController {
      @Post('/raw')
      raw(_input: undefined, context: RequestContext) {
        return context.request.body;
      }

      @Post('/')
      @RequestDto(EchoBody)
      echo(input: EchoBody) {
        return input.value;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [EchoController] });

    const adapter = NodeHttpApplicationAdapter.create({ host: '127.0.0.1', maxBodySize: 8, port: 0 });
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });

    try {
      await app.listen();
      const port = getBoundPort(adapter.getServer());

      const boundaryResponse = await fetch(`http://127.0.0.1:${String(port)}/echo/raw`, {
        body: '12345678',
        headers: {
          'content-type': 'text/plain',
        },
        method: 'POST',
      });

      expect(boundaryResponse.status).toBe(201);
      await expect(boundaryResponse.text()).resolves.toBe('12345678');

      const response = await fetch(`http://127.0.0.1:${String(port)}/echo`, {
        body: '0123456789',
        headers: {
          'content-type': 'text/plain',
          'x-correlation-id': 'correlation-platform-nodejs-error',
          'x-request-id': 'request-platform-nodejs-error',
        },
        method: 'POST',
      });

      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toMatchObject({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request body exceeds the size limit.',
          requestId: 'request-platform-nodejs-error',
          status: 413,
        },
      });

      const correlationOnlyResponse = await fetch(`http://127.0.0.1:${String(port)}/echo`, {
        body: 'oversized',
        headers: {
          'content-type': 'text/plain',
          'x-correlation-id': 'correlation-platform-nodejs-only-error',
        },
        method: 'POST',
      });

      expect(correlationOnlyResponse.status).toBe(413);
      await expect(correlationOnlyResponse.json()).resolves.toMatchObject({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request body exceeds the size limit.',
          requestId: 'correlation-platform-nodejs-only-error',
          status: 413,
        },
      });
    } finally {
      await app.close();
    }
  });

  it('honors explicit multipart.maxTotalSize overrides through the platform bootstrap helper', async () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload(_input: undefined, ctx: RequestContext) {
        const request = ctx.request as MultipartRequestWithFiles;

        return {
          body: ctx.request.body,
          files:
            request.files?.map((file: NonNullable<MultipartRequestWithFiles['files']>[number]) => ({
              fieldname: file.fieldname,
              originalname: file.originalname,
              size: file.size,
            })) ?? [],
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [UploadController] });

    const app = (await createNodeTestApplication(AppModule, {
      maxBodySize: 8,
      multipart: { maxTotalSize: 1024 },
      port: 0,
    })) as AppWithAdapter;

    try {
      await app.listen();
      const form = new FormData();
      form.append('name', 'Ada');
      form.append('payload', new Blob(['hello multipart'], { type: 'text/plain' }), 'payload.txt');

      const request = new Request(`${resolveListeningUrl(app)}/uploads`, {
        body: form,
        method: 'POST',
      });
      const response = await fetch(request.url, {
        body: await request.arrayBuffer(),
        headers: {
          'content-type': request.headers.get('content-type') ?? '',
        },
        method: request.method,
      });

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toEqual({
        body: { name: 'Ada' },
        files: [
          {
            fieldname: 'payload',
            originalname: 'payload.txt',
            size: 15,
          },
        ],
      });
    } finally {
      await app.close();
    }
  });

  it('uses the documented default 1 MiB body cap through the public Node adapter path', async () => {
    @Controller('/default-body-cap')
    class DefaultBodyCapController {
      @Post('/')
      readBody(_input: undefined, context: RequestContext) {
        return context.request.body;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [DefaultBodyCapController] });

    const adapter = NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });

    try {
      await app.listen();
      const port = getBoundPort(adapter.getServer());
      const oversizedBody = 'x'.repeat(1 * 1024 * 1024 + 1);

      const response = await fetch(`http://127.0.0.1:${String(port)}/default-body-cap`, {
        body: oversizedBody,
        headers: {
          'content-type': 'text/plain',
          'x-request-id': 'request-platform-nodejs-default-cap',
        },
        method: 'POST',
      });

      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toMatchObject({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request body exceeds the size limit.',
          requestId: 'request-platform-nodejs-default-cap',
          status: 413,
        },
      });
    } finally {
      await app.close();
    }
  });

  it('routes opted-in multipart parts without pre-buffering through the public Node adapter', async () => {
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

    const app = (await createNodeTestApplication(AppModule, {
      multipart: { strategy: 'stream' },
      port: 0,
    })) as AppWithAdapter;

    try {
      await app.listen();
      const form = new FormData();
      form.set('title', 'Ada');
      const response = await fetch(`${resolveListeningUrl(app)}/streaming-upload`, {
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

  it('parses mixed-case JSON content-type headers through the public Node adapter request path', async () => {
    class JsonBody {
      @FromBody()
      ok!: boolean;
    }

    @Controller('/echo')
    class EchoController {
      @Post('/json')
      @RequestDto(JsonBody)
      echo(input: JsonBody, ctx: RequestContext) {
        return {
          dto: input,
          requestBody: ctx.request.body,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [EchoController] });

    const adapter = NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });

    try {
      await app.listen();
      const port = getBoundPort(adapter.getServer());

      const response = await fetch(`http://127.0.0.1:${String(port)}/echo/json`, {
        body: JSON.stringify({ ok: true }),
        headers: {
          'content-type': 'Application/Json; Charset=UTF-8',
        },
        method: 'POST',
      });

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toEqual({
        dto: { ok: true },
        requestBody: { ok: true },
      });
    } finally {
      await app.close();
    }
  });

  it('parses mixed-case multipart content-type headers through the public Node adapter request path', async () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload(_input: undefined, ctx: RequestContext) {
        const request = ctx.request as MultipartRequestWithFiles;

        return {
          body: ctx.request.body,
          files:
            request.files?.map((file: NonNullable<MultipartRequestWithFiles['files']>[number]) => ({
              fieldname: file.fieldname,
              mimetype: file.mimetype,
              originalname: file.originalname,
              size: file.size,
            })) ?? [],
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [UploadController] });

    const adapter = NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });

    try {
      await app.listen();
      const port = getBoundPort(adapter.getServer());

      const form = new FormData();
      form.append('name', 'Ada');
      form.append('payload', new Blob(['hello'], { type: 'text/plain' }), 'payload.txt');

      const request = new Request(`http://127.0.0.1:${String(port)}/uploads`, {
        body: form,
        method: 'POST',
      });
      const response = await fetch(request.url, {
        body: await request.arrayBuffer(),
        headers: {
          'content-type':
            request.headers.get('content-type')?.replace('multipart/form-data', 'Multipart/Form-Data') ?? '',
        },
        method: request.method,
      });

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toEqual({
        body: { name: 'Ada' },
        files: [
          {
            fieldname: 'payload',
            mimetype: 'text/plain',
            originalname: 'payload.txt',
            size: 5,
          },
        ],
      });
    } finally {
      await app.close();
    }
  });
});
