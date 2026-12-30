import { readFileSync } from 'node:fs';
import {
  All,
  Controller,
  createAccessLogObserver,
  createCorrelationMiddleware,
  createDispatcher,
  createHandlerMapping,
  type FrameworkRequest,
  type FrameworkRequestFile,
  type FrameworkResponse,
  Get,
  Header,
  HttpCode,
  type Middleware,
  type MiddlewareContext,
  type Next,
  Post,
  Query,
  Redirect,
  type RequestContext,
  Route,
  SseResponse,
  Version,
  VersioningType,
} from '@fluojs/http';
import { defineModule, type ModuleType } from '@fluojs/runtime';
import { FetchStyleWebSocketConformanceHarness } from '@fluojs/testing/fetch-style-websocket-conformance';
import { WebRuntimeHttpAdapterPortabilityHarness } from '@fluojs/testing/web-runtime-adapter-portability';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BunHttpApplicationAdapter,
  type BunServeOptions,
  type BunServerLike,
  type BunServerWebSocket,
  type BunWebSocketBinding,
  createBunFetchHandler,
} from './adapter.js';
import { createBunShutdownSignalRegistration } from './shutdown.js';
import {
  type BunTestApplicationOptions,
  createBunTestApplication,
  startBunTestApplication,
} from './test-support/application.js';

type MockBunServer = BunServerLike & {
  fetch(request: Request): Promise<Response | undefined>;
  stop: ReturnType<typeof vi.fn<(closeActiveConnections?: boolean) => Promise<void>>>;
  upgrade: ReturnType<typeof vi.fn<(request: Request, options?: { data?: unknown; headers?: HeadersInit }) => boolean>>;
};

type MockBun = {
  lastOptions?: BunServeOptions;
  lastServer?: MockBunServer;
  serve: ReturnType<typeof vi.fn<(options: BunServeOptions) => MockBunServer>>;
  version: string;
};

const originalBun = (globalThis as typeof globalThis & { Bun?: MockBun }).Bun;

afterEach(() => {
  if (originalBun === undefined) {
    delete (globalThis as typeof globalThis & { Bun?: MockBun }).Bun;
  } else {
    (globalThis as typeof globalThis & { Bun?: MockBun }).Bun = originalBun;
  }

  vi.restoreAllMocks();
});

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

function captureError(operation: () => unknown): Error {
  try {
    operation();
  } catch (error: unknown) {
    if (error instanceof Error) {
      return error;
    }

    throw new TypeError('Expected the operation to throw an Error.');
  }

  throw new TypeError('Expected the operation to throw.');
}

function installRealtimeBinding(adapter: BunHttpApplicationAdapter, binding: BunWebSocketBinding | undefined): void {
  const capability = adapter.getRealtimeCapability();
  capability.bindingInstallation?.install(binding);
}

async function captureRejectedError(operation: Promise<unknown>): Promise<Error> {
  try {
    await operation;
  } catch (error: unknown) {
    if (error instanceof Error) {
      return error;
    }

    throw new TypeError('Expected the operation to reject with an Error.');
  }

  throw new TypeError('Expected the operation to reject.');
}

async function waitForSettlement<T>(promise: Promise<T>, timeoutMs = 1_000): Promise<T> {
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`Timed out waiting for test settlement after ${String(timeoutMs)}ms.`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
    }
  }
}

function installMockBun(options: { version?: string } = {}): MockBun {
  const mockBun = {} as MockBun;
  mockBun.version = options.version ?? '1.2.3';

  mockBun.serve = vi.fn((options: BunServeOptions) => {
    const protocol = options.tls ? 'https' : 'http';
    const hostname = options.hostname ?? 'localhost';
    const port = options.port ?? 3000;
    let server!: MockBunServer;

    server = {
      fetch: async (request: Request): Promise<Response | undefined> => {
        const routed = await dispatchMockBunNativeRoute(options, request, server);

        if (routed.matched) {
          return routed.response;
        }

        return await options.fetch(request, server);
      },
      hostname,
      port,
      stop: vi.fn<(closeActiveConnections?: boolean) => Promise<void>>(async () => undefined),
      upgrade: vi.fn((_request: Request, upgradeOptions?: { data?: unknown; headers?: HeadersInit }) => {
        const websocket = options.websocket;

        if (!websocket) {
          return false;
        }

        const socket = createMockServerWebSocket(upgradeOptions?.data);
        void Promise.resolve(websocket.open?.(socket));
        return true;
      }),
      url: new URL(`${protocol}://${hostname}:${String(port)}`),
    };

    mockBun.lastOptions = options;
    mockBun.lastServer = server;
    return server;
  });

  (globalThis as typeof globalThis & { Bun?: MockBun }).Bun = mockBun;
  return mockBun;
}

function createMockServerWebSocket(data: unknown): BunServerWebSocket<unknown> {
  const subscriptions = new Set<string>();

  return {
    close() {},
    cork(callback: (socket: BunServerWebSocket<unknown>) => void) {
      callback(this);
    },
    data,
    isSubscribed(topic: string) {
      return subscriptions.has(topic);
    },
    publish() {},
    readyState: 1,
    remoteAddress: '127.0.0.1',
    send() {
      return 1;
    },
    subscribe(topic: string) {
      subscriptions.add(topic);
    },
    get subscriptions() {
      return [...subscriptions];
    },
    unsubscribe(topic: string) {
      subscriptions.delete(topic);
    },
  };
}

function createMockDispatcherRoute(
  path: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'HEAD' = 'GET',
) {
  return {
    controllerToken: class TestController {},
    metadata: {
      controllerPath: '',
      effectivePath: path,
      moduleMiddleware: [],
      pathParams: path
        .split('/')
        .filter((segment) => segment.startsWith(':'))
        .map((segment) => segment.slice(1)),
    },
    methodName: 'handle',
    route: {
      method,
      path,
    },
  };
}

function createMultipartLimitProbeRequest(url: string): Request {
  const boundary = 'fluo-boundary';
  const body = `--${boundary}\r\ncontent-disposition: form-data; name="name"\r\n\r\nAda Lovelace\r\n--${boundary}--\r\n`;

  return new Request(url, {
    body,
    headers: {
      'content-length': String(Buffer.byteLength(body)),
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
    method: 'POST',
  });
}

async function dispatchMockBunNativeRoute(
  options: BunServeOptions,
  request: Request,
  server: MockBunServer,
): Promise<{ matched: boolean; response?: Response }> {
  const matched = matchMockBunRoute(options.routes, new URL(request.url).pathname, request.method.toUpperCase());

  if (!matched) {
    return { matched: false };
  }

  const routeValue = resolveMockBunRouteValue(matched.value, request.method.toUpperCase());

  if (!routeValue) {
    return { matched: false };
  }

  if (routeValue instanceof Response) {
    return {
      matched: true,
      response: routeValue.clone(),
    };
  }

  Object.defineProperty(request, 'params', {
    configurable: true,
    enumerable: true,
    value: matched.params,
  });

  return {
    matched: true,
    response: await routeValue(request as Request & { params: Record<string, string> }, server),
  };
}

function matchMockBunRoute(
  routes: BunServeOptions['routes'],
  path: string,
  method: string,
): { params: Record<string, string>; value: NonNullable<BunServeOptions['routes']>[string] } | undefined {
  if (!routes) {
    return undefined;
  }

  const entries = Object.entries(routes);

  for (const [pattern, value] of entries) {
    if (pattern === path) {
      return isMockBunRouteMethodSupported(value, method)
        ? { params: {}, value }
        : { params: {}, value: new Response(null, { status: 404 }) };
    }
  }

  for (const [pattern, value] of entries) {
    if (!pattern.includes(':')) {
      continue;
    }

    const params = matchMockBunParamRoute(pattern, path);

    if (params) {
      return isMockBunRouteMethodSupported(value, method)
        ? { params, value }
        : { params, value: new Response(null, { status: 404 }) };
    }
  }

  for (const [pattern, value] of entries) {
    if (pattern === '/*') {
      return { params: {}, value };
    }

    if (pattern.endsWith('/*')) {
      const prefix = pattern.slice(0, -1);

      if (path.startsWith(prefix)) {
        return { params: {}, value };
      }
    }
  }

  return undefined;
}

function matchMockBunParamRoute(pattern: string, path: string): Record<string, string> | undefined {
  const patternSegments = pattern.split('/').filter(Boolean);
  const pathSegments = path.split('/').filter(Boolean);

  if (patternSegments.length !== pathSegments.length) {
    return undefined;
  }

  const params: Record<string, string> = {};

  for (let index = 0; index < patternSegments.length; index += 1) {
    const patternSegment = patternSegments[index];
    const pathSegment = pathSegments[index];

    if (patternSegment.startsWith(':')) {
      params[patternSegment.slice(1)] = decodeURIComponent(pathSegment);
      continue;
    }

    if (patternSegment !== pathSegment) {
      return undefined;
    }
  }

  return params;
}

function resolveMockBunRouteValue(value: NonNullable<BunServeOptions['routes']>[string], method: string) {
  if (value instanceof Response || typeof value === 'function') {
    return value;
  }

  return value[method as keyof typeof value];
}

function isMockBunRouteMethodSupported(value: NonNullable<BunServeOptions['routes']>[string], method: string): boolean {
  if (value instanceof Response || typeof value === 'function') {
    return true;
  }

  return value[method as keyof typeof value] !== undefined;
}

function registerBunWebRuntimePortabilitySuite(): void {
  const bunPortabilityHarness = WebRuntimeHttpAdapterPortabilityHarness.create<BunTestApplicationOptions>({
    async bootstrap(rootModule: ModuleType, options: BunTestApplicationOptions) {
      const mockBun = installMockBun();
      const app = await bootstrapAndListenBunApplication(rootModule, options);

      return {
        async close() {
          await app.close();
        },
        async dispatch(request: Request) {
          return await dispatchMockBunRequest(mockBun, request);
        },
      };
    },
    createConditionalRequestBootstrapOptions: (options) => options,
    createErrorRepresentationBootstrapOptions: (options) => options,
    name: 'Bun',
  });

  describe('Bun web-runtime portability conformance', () => {
    it('preserves ordered independent response cookies through the shared web-runtime harness', async () => {
      await bunPortabilityHarness.assertSupportsPortableResponseCookies();
    });

    it('supports HTTP-owned error representations through the shared web-runtime harness', async () => {
      await bunPortabilityHarness.assertSupportsHttpErrorRepresentations();
    });

    it('does not commit an error representation after request abort', async () => {
      await bunPortabilityHarness.assertDoesNotCommitAbortedHttpErrorRepresentations();
    });

    it('preserves conditional response semantics through the shared web-runtime harness', async () => {
      await bunPortabilityHarness.assertSupportsConditionalRequests();
    });

    it('preserves single byte range semantics through the shared web-runtime harness', async () => {
      await bunPortabilityHarness.assertSupportsSingleByteRanges();
    });

    it('preserves malformed cookie values through the shared web-runtime harness', async () => {
      await bunPortabilityHarness.assertPreservesMalformedCookieValues();
    });

    it('preserves query arrays and malformed query decoding through the shared web-runtime harness', async () => {
      await bunPortabilityHarness.assertPreservesQueryArraysAndDecoding();
    });

    it('preserves raw body for JSON and text requests through the shared web-runtime harness', async () => {
      await bunPortabilityHarness.assertPreservesRawBodyForJsonAndText();
    });

    it('preserves byte-exact rawBody values through the shared web-runtime harness', async () => {
      await bunPortabilityHarness.assertPreservesExactRawBodyBytesForByteSensitivePayloads();
    });

    it('excludes rawBody for multipart requests through the shared web-runtime harness', async () => {
      await bunPortabilityHarness.assertExcludesRawBodyForMultipart();
    });

    it('supports SSE streaming through the shared web-runtime harness', async () => {
      await bunPortabilityHarness.assertSupportsSseStreaming();
    });
  });
}

async function bootstrapAndListenBunApplication(
  rootModule: Parameters<typeof createBunTestApplication>[0],
  options: BunTestApplicationOptions,
) {
  const app = await createBunTestApplication(rootModule, options);

  await app.listen();
  return app;
}

async function dispatchMockBunRequest(mockBun: MockBun, request: Request): Promise<Response> {
  return (await mockBun.lastServer!.fetch(request)) ?? new Response(null, { status: 404 });
}

describe('@fluojs/platform-bun', () => {
  registerBunWebRuntimePortabilitySuite();

  it('rejects invalid explicit numeric adapter options during setup', () => {
    const failures = [
      captureError(() => BunHttpApplicationAdapter.create({ idleTimeout: -1 })),
      captureError(() => BunHttpApplicationAdapter.create({ maxBodySize: 1.5 })),
      captureError(() => BunHttpApplicationAdapter.create({ port: 65_536 })),
      captureError(() =>
        createBunFetchHandler({
          dispatcher: { async dispatch() {} },
          maxBodySize: Number.NaN,
        }),
      ),
    ];

    expect(failures.map((error) => error.message)).toEqual([
      'Invalid idleTimeout value: -1. Expected a non-negative integer.',
      'Invalid maxBodySize value: 1.5. Expected a non-negative integer.',
      'Invalid port value: 65536. Expected an integer between 0 and 65535.',
      'Invalid maxBodySize value: NaN. Expected a non-negative integer.',
    ]);
    expect(failures).toEqual([
      expect.objectContaining({ code: 'BUN_ADAPTER_INVALID_OPTION' }),
      expect.objectContaining({ code: 'BUN_ADAPTER_INVALID_OPTION' }),
      expect.objectContaining({ code: 'BUN_ADAPTER_INVALID_OPTION' }),
      expect.objectContaining({ code: 'BUN_ADAPTER_INVALID_OPTION' }),
    ]);
    expect(failures.every((error) => error.constructor === Error)).toBe(true);
  });

  it('rejects invalid host signal timeout options before registering Bun signal handlers', async () => {
    installMockBun();

    class AppModule {}
    defineModule(AppModule, {});

    const app = await createBunTestApplication(AppModule, { port: 0 });
    try {
      expect(() =>
        createBunShutdownSignalRegistration(false)(app, { debug() {}, error() {}, log() {}, warn() {} }, Number.NaN),
      ).toThrow('Invalid forceExitTimeoutMs value: NaN. Expected a non-negative integer.');
    } finally {
      await app.close();
    }
  });

  it('keeps the Bun adapter runtime import path free of the Node runtime subpath', () => {
    const source = readFileSync(new URL('./adapter.ts', import.meta.url), 'utf8');

    expect(source).not.toContain("from '@fluojs/platform-nodejs'");
  });

  it('uses the transport-neutral application logger by default for terminal Bun startup helpers', async () => {
    installMockBun();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    class AppModule {}
    defineModule(AppModule, {});

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      middleware: [createCorrelationMiddleware()],
      port: 0,
      shutdownSignals: false,
    });

    try {
      expect(log).toHaveBeenCalledWith('[fluo] LOG [FluoFactory] Listening on http://127.0.0.1:0');
      expect(log).not.toHaveBeenCalledWith(expect.stringContaining(`[fluo] ${String(process.pid)} -`));
    } finally {
      await app.close();
    }
  });

  it('translates Bun-style Request semantics into the framework request contract', async () => {
    const fetch = createBunFetchHandler({
      dispatcher: {
        async dispatch(request: FrameworkRequest, response: FrameworkResponse) {
          expect(request.method).toBe('POST');
          expect(request.path).toBe('/hooks/stripe');
          expect(request.url).toBe('/hooks/stripe?tag=one&tag=two');
          expect(request.query).toEqual({ tag: ['one', 'two'] });
          expect(request.cookies).toEqual({ bad: '%E0%A4%A', session: 'abc 123' });
          expect(request.body).toEqual({ provider: 'stripe' });
          expect(Buffer.from(request.rawBody ?? new Uint8Array()).toString('utf8')).toBe('{"provider":"stripe"}');

          response.setStatus(202);
          response.setHeader('x-runtime', 'bun');
        },
      },
      rawBody: true,
    });

    const response = await fetch(
      new Request('https://runtime.test/hooks/stripe?tag=one&tag=two', {
        body: JSON.stringify({ provider: 'stripe' }),
        headers: {
          cookie: 'session=abc%20123; bad=%E0%A4%A',
          'content-type': 'application/json',
        },
        method: 'POST',
      }),
    );

    expect(response.status).toBe(202);
    expect(response.headers.get('x-runtime')).toBe('bun');
    await expect(response.text()).resolves.toBe('');
  });

  it('applies byte ranges through a host-owned Bun fetch handler', async () => {
    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }
    }

    const fetch = createBunFetchHandler({
      dispatcher: createDispatcher({
        conditionalRequest: {
          resolve() {
            return {
              exists: true,
              validators: {
                etag: { opaqueValue: 'logo-v1', strength: 'strong' },
                lastModified: new Date('2026-01-02T00:00:00Z'),
              },
            };
          },
        },
        handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
        rootContainer: {
          createRequestScope() {
            return {
              async dispose() {},
              resolve() {
                return new AssetController();
              },
            };
          },
        } as never,
      }),
    });

    const [bounded, unsatisfiable, etagMatch, etagMismatch, dateMatch, dateMismatch] = await Promise.all([
      fetch(
        new Request('https://runtime.test/assets/logo', {
          headers: { range: 'bytes=2-4' },
        }),
      ),
      fetch(
        new Request('https://runtime.test/assets/logo', {
          headers: { range: 'bytes=9-' },
        }),
      ),
      fetch(
        new Request('https://runtime.test/assets/logo', {
          headers: { 'if-range': '"logo-v1"', range: 'bytes=2-4' },
        }),
      ),
      fetch(
        new Request('https://runtime.test/assets/logo', {
          headers: { 'if-range': '"logo-v2"', range: 'bytes=2-4' },
        }),
      ),
      fetch(
        new Request('https://runtime.test/assets/logo', {
          headers: { 'if-range': 'Fri, 02 Jan 2026 00:00:00 GMT', range: 'bytes=2-4' },
        }),
      ),
      fetch(
        new Request('https://runtime.test/assets/logo', {
          headers: { 'if-range': 'Thu, 01 Jan 2026 00:00:00 GMT', range: 'bytes=2-4' },
        }),
      ),
    ]);

    expect(bounded.status).toBe(206);
    expect(bounded.headers.get('accept-ranges')).toBe('bytes');
    expect(bounded.headers.get('content-range')).toBe('bytes 2-4/6');
    expect(bounded.headers.get('content-length')).toBe('3');
    await expect(bounded.bytes()).resolves.toEqual(Uint8Array.from([2, 3, 4]));
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers.get('content-range')).toBe('bytes */6');
    await expect(unsatisfiable.text()).resolves.toBe('');
    expect(etagMatch.status).toBe(206);
    await expect(etagMatch.bytes()).resolves.toEqual(Uint8Array.from([2, 3, 4]));
    expect(etagMismatch.status).toBe(200);
    await expect(etagMismatch.bytes()).resolves.toEqual(Uint8Array.from([0, 1, 2, 3, 4, 5]));
    expect(dateMatch.status).toBe(206);
    await expect(dateMatch.bytes()).resolves.toEqual(Uint8Array.from([2, 3, 4]));
    expect(dateMismatch.status).toBe(200);
    await expect(dateMismatch.bytes()).resolves.toEqual(Uint8Array.from([0, 1, 2, 3, 4, 5]));
  });

  it('preserves byte-exact rawBody values for byte-sensitive custom fetch handlers', async () => {
    const bytes = Uint8Array.from([0, 10, 13, 195, 40, 255]);
    const fetch = createBunFetchHandler({
      dispatcher: {
        async dispatch(request: FrameworkRequest, response: FrameworkResponse) {
          expect(request.method).toBe('POST');
          expect(request.path).toBe('/hooks/binary');
          expect(Array.from(request.rawBody ?? new Uint8Array())).toEqual([0, 10, 13, 195, 40, 255]);

          response.setStatus(204);
        },
      },
      rawBody: true,
    });

    const response = await fetch(
      new Request('https://runtime.test/hooks/binary', {
        body: bytes,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
        method: 'POST',
      }),
    );

    expect(response.status).toBe(204);
  });

  it('parses multipart files for custom fetch handlers without exposing rawBody', async () => {
    const fetch = createBunFetchHandler({
      dispatcher: {
        async dispatch(request: FrameworkRequest, response: FrameworkResponse) {
          expect(request.body).toEqual({ name: 'Ada' });
          expect(request.rawBody).toBeUndefined();
          expect(
            request.files?.map((file: FrameworkRequestFile) => ({
              fieldname: file.fieldname,
              mimetype: file.mimetype,
              originalname: file.originalname,
              size: file.size,
            })),
          ).toEqual([
            {
              fieldname: 'payload',
              mimetype: 'text/plain',
              originalname: 'payload.txt',
              size: 5,
            },
          ]);

          response.setStatus(204);
        },
      },
      rawBody: true,
    });
    const form = new FormData();
    form.set('name', 'Ada');
    form.set('payload', new Blob(['hello'], { type: 'text/plain' }), 'payload.txt');

    const response = await fetch(
      new Request('https://runtime.test/hooks/upload', {
        body: form,
        method: 'POST',
      }),
    );

    expect(response.status).toBe(204);
  });

  it('forwards multipart stream strategy through the Bun fetch handler', async () => {
    const fetch = createBunFetchHandler({
      dispatcher: {
        async dispatch(request: FrameworkRequest, response: FrameworkResponse) {
          const parts = request.body as AsyncIterable<unknown>;
          const iterator = parts[Symbol.asyncIterator]();
          const first = await iterator.next();

          expect(first).toMatchObject({
            done: false,
            value: { kind: 'field', name: 'title', value: 'Ada' },
          });
          await iterator.return?.();
          response.setStatus(204);
        },
      },
      multipart: { strategy: 'stream' },
    });
    const form = new FormData();
    form.set('title', 'Ada');

    const response = await fetch(
      new Request('https://runtime.test/hooks/stream', {
        body: form,
        method: 'POST',
      }),
    );

    expect(response.status).toBe(204);
  });

  it('forwards multipart stream strategy through managed Bun bootstrap routes', async () => {
    const mockBun = installMockBun();

    @Controller('/streaming-upload')
    class StreamingUploadController {
      @Post('/')
      async upload(_input: undefined, context: RequestContext) {
        const parts = context.request.body as AsyncIterable<unknown>;
        const first = await parts[Symbol.asyncIterator]().next();

        return first.done ? { streamed: false } : first.value;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [StreamingUploadController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      multipart: { strategy: 'stream' },
      port: 4313,
    });

    try {
      const form = new FormData();
      form.set('title', 'Ada');
      const response = await mockBun.lastServer?.fetch(
        new Request('http://127.0.0.1:4313/streaming-upload', {
          body: form,
          method: 'POST',
        }),
      );

      expect(response?.status).toBe(201);
      await expect(response?.json()).resolves.toMatchObject({
        kind: 'field',
        name: 'title',
        value: 'Ada',
      });
    } finally {
      await app.close();
    }
  });

  it('enforces multipart.maxTotalSize for custom fetch handlers', async () => {
    const dispatch = vi.fn(async () => undefined);
    const fetch = createBunFetchHandler({
      dispatcher: { dispatch },
      maxBodySize: 1024,
      multipart: { maxTotalSize: 10 },
    });

    const response = await fetch(createMultipartLimitProbeRequest('https://runtime.test/hooks/upload'));

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        status: 413,
      },
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('enforces multipart.maxTotalSize for managed Bun servers', async () => {
    const mockBun = installMockBun();
    const dispatch = vi.fn(async () => undefined);
    const adapter = new BunHttpApplicationAdapter({
      maxBodySize: 1024,
      multipart: { maxTotalSize: 10 },
    });

    await adapter.listen({ dispatch });

    try {
      const response = await dispatchMockBunRequest(
        mockBun,
        createMultipartLimitProbeRequest('https://runtime.test/hooks/upload'),
      );

      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toMatchObject({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          status: 413,
        },
      });
      expect(dispatch).not.toHaveBeenCalled();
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
        throw new Error('bun response parity error');
      }
    }

    const fetch = createBunFetchHandler({
      dispatcher: createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: ResponsesController }]),
        rootContainer: {
          createRequestScope() {
            return {
              async dispose() {},
              resolve() {
                return new ResponsesController();
              },
            };
          },
        } as never,
      }),
    });
    const responseFor = (path: string) => fetch(new Request(`https://runtime.test${path}`));

    const objectResponse = await responseFor('/responses/object');
    const arrayResponse = await responseFor('/responses/array');
    const stringResponse = await responseFor('/responses/string');
    const bytesResponse = await responseFor('/responses/bytes');
    const bufferResponse = await responseFor('/responses/buffer');
    const headerResponse = await responseFor('/responses/headers');
    const redirectResponse = await responseFor('/responses/redirect');
    const errorResponse = await responseFor('/responses/error');

    expect(objectResponse.status).toBe(200);
    expect(objectResponse.headers.get('content-type')).toContain('application/json');
    await expect(objectResponse.json()).resolves.toEqual({ ok: true });
    expect(arrayResponse.status).toBe(200);
    expect(arrayResponse.headers.get('content-type')).toContain('application/json');
    await expect(arrayResponse.json()).resolves.toEqual([{ ok: true }]);
    expect(stringResponse.headers.get('content-type')).toContain('text/plain');
    await expect(stringResponse.text()).resolves.toBe('plain');
    expect(bytesResponse.headers.get('content-type')).toContain('application/octet-stream');
    await expect(bytesResponse.text()).resolves.toBe('AB');
    expect(bufferResponse.headers.get('content-type')).toContain('application/octet-stream');
    await expect(bufferResponse.text()).resolves.toBe('CD');
    expect(headerResponse.status).toBe(202);
    expect(headerResponse.headers.get('x-contract')).toBe('preserved');
    await expect(headerResponse.json()).resolves.toEqual({ ok: true });
    expect(redirectResponse.status).toBe(302);
    expect(redirectResponse.headers.get('location')).toBe('/responses/object');
    expect(errorResponse.status).toBe(500);
    await expect(errorResponse.json()).resolves.toMatchObject({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        status: 500,
      },
    });
  });

  it('bridges rawBody-preserving app requests through Bun.serve()', async () => {
    const mockBun = installMockBun();

    @Controller('/webhooks')
    class WebhookController {
      @Post('/json')
      handleJson(_input: undefined, context: RequestContext) {
        return {
          parsed: context.request.body,
          raw: Buffer.from(context.request.rawBody ?? new Uint8Array()).toString('utf8'),
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [WebhookController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4310,
      rawBody: true,
    });

    try {
      expect(mockBun.lastOptions?.routes).toMatchObject({
        '/webhooks/json': {
          POST: expect.any(Function),
        },
      });

      const response = await mockBun.lastServer?.fetch(
        new Request('http://127.0.0.1:4310/webhooks/json', {
          body: JSON.stringify({ provider: 'stripe' }),
          headers: { 'content-type': 'application/json' },
          method: 'POST',
        }),
      );

      expect(response?.status).toBe(201);
      await expect(response?.json()).resolves.toEqual({
        parsed: { provider: 'stripe' },
        raw: '{"provider":"stripe"}',
      });
    } finally {
      await app.close();
    }
  });

  it('registers Bun native param routes without changing fluo path-param semantics', async () => {
    const mockBun = installMockBun();

    @Controller('/users')
    class UsersController {
      @Get('/:userId')
      getById(_input: undefined, context: RequestContext) {
        return { userId: context.request.params.userId };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [UsersController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4314,
    });

    try {
      expect(mockBun.lastOptions?.routes).toMatchObject({
        '/users/:userId': {
          GET: expect.any(Function),
        },
      });

      const response = await mockBun.lastServer?.fetch(new Request('http://127.0.0.1:4314/users/a%2Fb'));

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({ userId: 'a%2Fb' });
    } finally {
      await app.close();
    }
  });

  it('installs access observers through Bun bootstrap while native route handoff falls back', async () => {
    // Given
    const mockBun = installMockBun();
    const records: Array<{ readonly event: string; readonly outcome?: string; readonly requestId?: string }> = [];

    @Controller('/native-access-log')
    class NativeAccessLogController {
      @Get('/:id')
      getById(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [NativeAccessLogController] });
    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      observers: [
        createAccessLogObserver({
          sink: {
            emit(record) {
              records.push(record);
            },
          },
        }),
      ],
      port: 4315,
    });

    // When
    try {
      const nativeRoutes = mockBun.lastOptions?.routes;
      const nativeRoute = nativeRoutes?.['/native-access-log/:id'] as
        | {
            GET?: (
              request: Request & { params: { id: string } },
              server: never,
            ) => Response | Promise<Response | undefined> | undefined;
          }
        | undefined;
      expect(nativeRoute).toMatchObject({ GET: expect.any(Function) });
      const nativeRequest = Object.assign(
        new Request('http://127.0.0.1:4315/native-access-log/42', {
          headers: { 'x-correlation-id': 'bun-correlation-42' },
        }),
        { params: { id: '42' } },
      );
      const response = await nativeRoute?.GET?.(nativeRequest, mockBun.lastServer as never);

      // Then
      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({ id: '42' });
      expect(records).toContainEqual(
        expect.objectContaining({
          event: 'http.access.finish',
          outcome: 'success',
          requestId: 'bun-correlation-42',
        }),
      );
    } finally {
      await app.close();
    }
  });

  it('applies byte ranges through Bun native routes', async () => {
    const mockBun = installMockBun();

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [AssetController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4330,
    });

    try {
      expect(mockBun.lastOptions?.routes).toMatchObject({
        '/assets/logo': {
          GET: expect.any(Function),
        },
      });

      const [bounded, unsatisfiable] = await Promise.all([
        mockBun.lastServer?.fetch(
          new Request('http://127.0.0.1:4330/assets/logo', {
            headers: { range: 'bytes=2-4' },
          }),
        ),
        mockBun.lastServer?.fetch(
          new Request('http://127.0.0.1:4330/assets/logo', {
            headers: { range: 'bytes=9-' },
          }),
        ),
      ]);

      expect(bounded?.status).toBe(206);
      expect(bounded?.headers.get('content-range')).toBe('bytes 2-4/6');
      await expect(bounded?.bytes()).resolves.toEqual(Uint8Array.from([2, 3, 4]));
      expect(unsatisfiable?.status).toBe(416);
      expect(unsatisfiable?.headers.get('content-range')).toBe('bytes */6');
      await expect(unsatisfiable?.text()).resolves.toBe('');
    } finally {
      await app.close();
    }
  });

  it('preserves shared dispatcher method-miss semantics for Bun native routes', async () => {
    const mockBun = installMockBun();

    @Controller('/users')
    class UsersController {
      @Get('/:userId')
      getById(_input: undefined, context: RequestContext) {
        return { userId: context.request.params.userId };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [UsersController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4319,
    });

    try {
      expect(mockBun.lastOptions?.routes).toMatchObject({
        '/users/:userId': {
          GET: expect.any(Function),
          POST: expect.any(Function),
        },
      });

      const response = await mockBun.lastServer?.fetch(
        new Request('http://127.0.0.1:4319/users/123', {
          headers: { 'x-request-id': 'req-bun-method-miss' },
          method: 'POST',
        }),
      );

      expect(response?.status).toBe(404);
      await expect(response?.json()).resolves.toMatchObject({
        error: {
          code: 'NOT_FOUND',
          message: 'No handler registered for POST /users/123.',
          requestId: 'req-bun-method-miss',
          status: 404,
        },
      });
    } finally {
      await app.close();
    }
  });

  it('isolates native handoff metadata and query when the same raw Bun Request is reused', async () => {
    const mockBun = installMockBun();

    @Controller('/reuse-native')
    class ReuseController {
      @Get('/:id')
      read(_input: undefined, context: RequestContext) {
        const snapshot = {
          id: context.request.params.id,
          query: structuredClone(context.request.query),
          header: context.request.headers['x-reuse'],
          cookie: context.request.cookies.session,
        };
        // Deliberate JavaScript writes probe alias isolation beyond the readonly public map types.
        expect(Reflect.set(context.request.params, 'id', 'mutated')).toBe(true);
        expect(Reflect.set(context.request.query, 'tag', 'mutated')).toBe(true);
        expect(context.request.params.id).toBe('mutated');
        expect(context.request.query.tag).toBe('mutated');
        context.request.method = 'POST';
        context.request.path = '/mutated';
        return snapshot;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [ReuseController] });
    const app = await startBunTestApplication(AppModule, { hostname: '127.0.0.1', port: 4320 });
    const raw = new Request('http://127.0.0.1:4320/reuse-native/item-7?tag=one&tag=two&plus=hello+world&bad=%E0%A4%A', {
      headers: { 'x-reuse': 'first', cookie: 'session=first' },
    });

    try {
      const first = await mockBun.lastServer?.fetch(raw);
      raw.headers.set('x-reuse', 'second');
      raw.headers.set('cookie', 'session=second');
      const second = await mockBun.lastServer?.fetch(raw);

      expect(first?.status).toBe(200);
      expect(second?.status).toBe(200);
      const query = { tag: ['one', 'two'], plus: 'hello world', bad: '\uFFFD%A' };
      await expect(first?.json()).resolves.toEqual({ id: 'item-7', query, header: 'first', cookie: 'first' });
      await expect(second?.json()).resolves.toEqual({ id: 'item-7', query, header: 'second', cookie: 'second' });
    } finally {
      await app.close();
    }
  });

  it('hands safe Bun native routes to the dispatcher without rematching', async () => {
    const mockBun = installMockBun();

    @Controller('/native')
    class NativeController {
      @Get('/:id')
      getById(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id };
      }
    }

    const baseMapping = createHandlerMapping([{ controllerToken: NativeController }]);
    const dispatcher = createDispatcher({
      handlerMapping: {
        descriptors: baseMapping.descriptors,
        match: vi.fn(() => {
          throw new Error('Bun native handoff should bypass handlerMapping.match');
        }),
      },
      rootContainer: {
        createRequestScope() {
          return {
            async dispose() {},
            resolve() {
              return new NativeController();
            },
          };
        },
      } as never,
    });
    const adapter = BunHttpApplicationAdapter.create({
      hostname: '127.0.0.1',
      port: 4320,
    }) as BunHttpApplicationAdapter;

    await adapter.listen(dispatcher);

    try {
      expect(mockBun.lastOptions?.routes).toMatchObject({
        '/native/:id': {
          GET: expect.any(Function),
        },
      });

      const response = await mockBun.lastServer?.fetch(new Request('http://127.0.0.1:4320/native/123'));

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({ id: '123' });
    } finally {
      await adapter.close();
    }
  });

  it('hands every safe explicit method for the same Bun native path to the dispatcher without rematching', async () => {
    const mockBun = installMockBun();

    @Controller('/native-multi')
    class NativeMultiController {
      @Get('/:id')
      getById(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, method: 'GET' };
      }

      @Post('/:id')
      postById(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, method: 'POST' };
      }
    }

    const baseMapping = createHandlerMapping([{ controllerToken: NativeMultiController }]);
    const dispatcher = createDispatcher({
      handlerMapping: {
        descriptors: baseMapping.descriptors,
        match: vi.fn(() => {
          throw new Error('Bun native handoff should bypass handlerMapping.match for every explicit method');
        }),
      },
      rootContainer: {
        createRequestScope() {
          return {
            async dispose() {},
            resolve() {
              return new NativeMultiController();
            },
          };
        },
      } as never,
    });
    const adapter = BunHttpApplicationAdapter.create({
      hostname: '127.0.0.1',
      port: 4322,
    }) as BunHttpApplicationAdapter;

    await adapter.listen(dispatcher);

    try {
      expect(mockBun.lastOptions?.routes).toMatchObject({
        '/native-multi/:id': {
          GET: expect.any(Function),
          POST: expect.any(Function),
        },
      });

      const [getResponse, postResponse] = await Promise.all([
        mockBun.lastServer?.fetch(new Request('http://127.0.0.1:4322/native-multi/read')),
        mockBun.lastServer?.fetch(
          new Request('http://127.0.0.1:4322/native-multi/write', {
            method: 'POST',
          }),
        ),
      ]);

      expect(getResponse?.status).toBe(200);
      expect(postResponse?.status).toBe(201);
      await expect(getResponse?.json()).resolves.toEqual({ id: 'read', method: 'GET' });
      await expect(postResponse?.json()).resolves.toEqual({ id: 'write', method: 'POST' });
    } finally {
      await adapter.close();
    }
  });

  it('keeps custom methods on Bun fetch fallback without native route registration', async () => {
    const mockBun = installMockBun();

    @Controller('/custom-fallback')
    class CustomFallbackController {
      @Query('/query')
      query(_input: undefined, context: RequestContext) {
        return { method: context.request.method, route: 'query' };
      }

      @Route('PURGE', '/purge')
      purge(_input: undefined, context: RequestContext) {
        return { method: context.request.method, route: 'purge' };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [CustomFallbackController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4328,
    });

    try {
      expect(mockBun.lastOptions?.routes).toBeUndefined();

      const [queryResponse, purgeResponse] = await Promise.all([
        mockBun.lastServer?.fetch(new Request('http://127.0.0.1:4328/custom-fallback/query', { method: 'QUERY' })),
        mockBun.lastServer?.fetch(new Request('http://127.0.0.1:4328/custom-fallback/purge', { method: 'PURGE' })),
      ]);

      expect(queryResponse?.status).toBe(200);
      expect(purgeResponse?.status).toBe(200);
      await expect(queryResponse?.json()).resolves.toEqual({ method: 'QUERY', route: 'query' });
      await expect(purgeResponse?.json()).resolves.toEqual({ method: 'PURGE', route: 'purge' });
    } finally {
      await app.close();
    }
  });

  it('rematches stale Bun native route handoffs after app middleware rewrites the request path', async () => {
    const mockBun = installMockBun();

    @Controller('/native')
    class NativeController {
      @Get('/:id')
      getNative(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'native' };
      }
    }

    @Controller('/rewritten')
    class RewrittenController {
      @Get('/:id')
      getRewritten(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'rewritten' };
      }
    }

    const baseMapping = createHandlerMapping([
      { controllerToken: NativeController },
      { controllerToken: RewrittenController },
    ]);
    const handlerMapping = {
      descriptors: baseMapping.descriptors,
      match: vi.fn(baseMapping.match),
    };
    const dispatcher = createDispatcher({
      appMiddleware: [
        {
          async handle(context: MiddlewareContext, next: Next) {
            context.request.path = '/rewritten/456';
            context.request.url = '/rewritten/456';
            await next();
          },
        } satisfies Middleware,
      ],
      handlerMapping,
      rootContainer: {
        createRequestScope() {
          return {
            async dispose() {},
            resolve(token: unknown) {
              return token === NativeController ? new NativeController() : new RewrittenController();
            },
          };
        },
      } as never,
    });
    const adapter = BunHttpApplicationAdapter.create({
      hostname: '127.0.0.1',
      port: 4326,
    }) as BunHttpApplicationAdapter;

    await adapter.listen(dispatcher);

    try {
      const response = await mockBun.lastServer?.fetch(new Request('http://127.0.0.1:4326/native/123'));

      expect(response?.status).toBe(200);
      expect(handlerMapping.match).toHaveBeenCalledTimes(1);
      await expect(response?.json()).resolves.toEqual({ id: '456', route: 'rewritten' });
    } finally {
      await adapter.close();
    }
  });

  it('rematches stale Bun native route handoffs after app middleware rewrites the request method', async () => {
    const mockBun = installMockBun();

    @Controller('/native-method')
    class NativeMethodController {
      @Get('/:id')
      getNative(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, method: 'GET' };
      }

      @Post('/:id')
      postNative(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, method: 'POST' };
      }
    }

    const baseMapping = createHandlerMapping([{ controllerToken: NativeMethodController }]);
    const handlerMapping = {
      descriptors: baseMapping.descriptors,
      match: vi.fn(baseMapping.match),
    };
    const dispatcher = createDispatcher({
      appMiddleware: [
        {
          async handle(context: MiddlewareContext, next: Next) {
            context.request.method = 'POST';
            await next();
          },
        } satisfies Middleware,
      ],
      handlerMapping,
      rootContainer: {
        createRequestScope() {
          return {
            async dispose() {},
            resolve() {
              return new NativeMethodController();
            },
          };
        },
      } as never,
    });
    const adapter = BunHttpApplicationAdapter.create({
      hostname: '127.0.0.1',
      port: 4327,
    }) as BunHttpApplicationAdapter;

    await adapter.listen(dispatcher);

    try {
      const response = await mockBun.lastServer?.fetch(new Request('http://127.0.0.1:4327/native-method/123'));

      expect(response?.status).toBe(201);
      expect(handlerMapping.match).toHaveBeenCalledTimes(1);
      await expect(response?.json()).resolves.toEqual({ id: '123', method: 'POST' });
    } finally {
      await adapter.close();
    }
  });

  it('falls back to fetch-only dispatch for same-shape parameter routes that would change fluo matching semantics', async () => {
    const mockBun = installMockBun();

    @Controller('/items')
    class FirstController {
      @Get('/:firstId')
      first(_input: undefined, context: RequestContext) {
        return { firstId: context.request.params.firstId, route: 'first' };
      }
    }

    @Controller('/items')
    class SecondController {
      @Get('/:secondId')
      second(_input: undefined, context: RequestContext) {
        return { route: 'second', secondId: context.request.params.secondId };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [FirstController, SecondController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4315,
    });

    try {
      expect(mockBun.lastOptions?.routes).toBeUndefined();

      const response = await mockBun.lastServer?.fetch(new Request('http://127.0.0.1:4315/items/123'));

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({ firstId: '123', route: 'first' });
    } finally {
      await app.close();
    }
  });

  it('keeps ALL handlers on fetch-only dispatch without native route registration', async () => {
    const mockBun = installMockBun();

    @Controller('/catch-all')
    class CatchAllController {
      @All('/:slug')
      handle(_input: undefined, context: RequestContext) {
        return {
          method: context.request.method,
          slug: context.request.params.slug,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [CatchAllController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4316,
    });

    try {
      expect(mockBun.lastOptions?.routes).toBeUndefined();

      const response = await mockBun.lastServer?.fetch(
        new Request('http://127.0.0.1:4316/catch-all/fallback-check', {
          method: 'POST',
        }),
      );

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({
        method: 'POST',
        slug: 'fallback-check',
      });
    } finally {
      await app.close();
    }
  });

  it('keeps version-sensitive Bun routes on fetch-only dispatch', async () => {
    const mockBun = installMockBun();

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

    class AppModule {}
    defineModule(AppModule, { controllers: [VersionedController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4323,
      versioning: {
        header: 'x-api-version',
        type: VersioningType.HEADER,
      },
    });

    try {
      expect(mockBun.lastOptions?.routes).toBeUndefined();

      const [versionedResponse, latestResponse] = await Promise.all([
        mockBun.lastServer?.fetch(
          new Request('http://127.0.0.1:4323/versions', {
            headers: { 'x-api-version': '1' },
          }),
        ),
        mockBun.lastServer?.fetch(new Request('http://127.0.0.1:4323/versions')),
      ]);

      expect(versionedResponse?.status).toBe(200);
      expect(latestResponse?.status).toBe(200);
      await expect(versionedResponse?.json()).resolves.toEqual({ route: 'version', version: '1' });
      await expect(latestResponse?.json()).resolves.toEqual({ route: 'version', version: 'latest' });
    } finally {
      await app.close();
    }
  });

  it('falls back to generic dispatch for normalization-sensitive Bun native requests', async () => {
    const mockBun = installMockBun();

    @Controller('/normalize')
    class NormalizeController {
      @Get('/:itemId')
      getItem(_input: undefined, context: RequestContext) {
        return { itemId: context.request.params.itemId };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [NormalizeController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4324,
    });

    try {
      expect(mockBun.lastOptions?.routes).toMatchObject({
        '/normalize/:itemId': {
          GET: expect.any(Function),
        },
      });

      const response = await mockBun.lastServer?.fetch(new Request('http://127.0.0.1:4324/normalize//abc/'));

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({ itemId: 'abc' });
    } finally {
      await app.close();
    }
  });

  it('keeps OPTIONS CORS preflight on shared middleware for Bun native routes', async () => {
    const mockBun = installMockBun();

    @Controller('/cors')
    class CorsController {
      @Get('/')
      getCors() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [CorsController] });

    const app = await startBunTestApplication(AppModule, {
      cors: 'https://client.test',
      hostname: '127.0.0.1',
      port: 4325,
    });

    try {
      expect(mockBun.lastOptions?.routes).toMatchObject({
        '/cors': {
          GET: expect.any(Function),
          OPTIONS: expect.any(Function),
        },
      });

      const response = await mockBun.lastServer?.fetch(
        new Request('http://127.0.0.1:4325/cors', {
          headers: {
            'access-control-request-method': 'GET',
            origin: 'https://client.test',
          },
          method: 'OPTIONS',
        }),
      );

      expect(response?.status).toBe(204);
      expect(response?.headers.get('access-control-allow-origin')).toBe('https://client.test');
      expect(response?.headers.get('access-control-allow-methods')).toContain('OPTIONS');
    } finally {
      await app.close();
    }
  });

  it('falls back to fetch-only dispatch on Bun versions below 1.2.3', async () => {
    const mockBun = installMockBun({ version: '1.2.2' });

    @Controller('/version-gate')
    class VersionGateController {
      @Get('/:itemId')
      getItem(_input: undefined, context: RequestContext) {
        return { itemId: context.request.params.itemId };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [VersionGateController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4317,
    });

    try {
      expect(mockBun.lastOptions?.routes).toBeUndefined();
      expect(Object.hasOwn(mockBun.lastOptions ?? {}, 'routes')).toBe(false);

      const response = await mockBun.lastServer?.fetch(
        new Request('http://127.0.0.1:4317/version-gate/legacy-runtime'),
      );

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({ itemId: 'legacy-runtime' });
    } finally {
      await app.close();
    }
  });

  it('preserves shared dispatcher error responses for both native-route and fetch-only fallback requests', async () => {
    const mockBun = installMockBun();

    @Controller('/errors')
    class ErrorController {
      @Get('/native')
      nativeRoute() {
        throw new Error('native boom');
      }

      @All('/fallback')
      fallbackRoute() {
        throw new Error('fallback boom');
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [ErrorController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4318,
    });

    try {
      expect(mockBun.lastOptions?.routes).toMatchObject({
        '/errors/native': {
          GET: expect.any(Function),
        },
      });
      expect(mockBun.lastOptions?.routes?.['/errors/fallback']).toBeUndefined();

      const [nativeResponse, fallbackResponse] = await Promise.all([
        mockBun.lastServer?.fetch(
          new Request('http://127.0.0.1:4318/errors/native', {
            headers: { 'x-request-id': 'req-bun-native-error' },
          }),
        ),
        mockBun.lastServer?.fetch(
          new Request('http://127.0.0.1:4318/errors/fallback', {
            headers: { 'x-request-id': 'req-bun-fallback-error' },
            method: 'POST',
          }),
        ),
      ]);

      expect(nativeResponse?.status).toBe(500);
      expect(fallbackResponse?.status).toBe(500);
      await expect(nativeResponse?.json()).resolves.toMatchObject({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error.',
          requestId: 'req-bun-native-error',
          status: 500,
        },
      });
      await expect(fallbackResponse?.json()).resolves.toMatchObject({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error.',
          requestId: 'req-bun-fallback-error',
          status: 500,
        },
      });
    } finally {
      await app.close();
    }
  });

  it('supports SSE streaming through the shared web adapter core', async () => {
    const mockBun = installMockBun();

    @Controller('/events')
    class EventsController {
      @Get('/')
      stream(_input: undefined, context: RequestContext) {
        const stream = new SseResponse(context);

        stream.comment('connected');
        stream.send({ ready: true }, { event: 'ready', id: 'evt-1' });
        stream.close();

        return stream;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [EventsController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4311,
    });

    try {
      const response = await mockBun.lastServer?.fetch(
        new Request('http://127.0.0.1:4311/events', {
          headers: { accept: 'text/event-stream' },
        }),
      );
      const body = await response?.text();

      expect(response?.status).toBe(200);
      expect(response?.headers.get('content-type')).toContain('text/event-stream');
      expect(body).toContain('event: ready');
      expect(body).toContain('data: {"ready":true}');
    } finally {
      await app.close();
    }
  });

  it('keeps close pending after Bun stops until an accepted SSE dispatcher settles', async () => {
    const mockBun = installMockBun();
    const requestAbort = new AbortController();
    const releaseServerStop = createDeferred<void>();
    const serverStopStarted = createDeferred<void>();
    const serverStopped = createDeferred<void>();
    const dispatchGate = createDeferred<void>();
    const streamClosed = createDeferred<void>();
    const order: string[] = [];
    let closeSettled = false;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

    const adapter = new BunHttpApplicationAdapter();
    await adapter.listen({
      async dispatch(request, response) {
        const stream = new SseResponse({
          container: {} as RequestContext['container'],
          metadata: {},
          request,
          response,
        });

        stream.send({ ready: true }, { event: 'ready', id: 'evt-1' });
        await dispatchGate.promise;
        order.push('dispatch-settled');
      },
    });

    try {
      const response = await mockBun.lastServer?.fetch(
        new Request('http://127.0.0.1:4329/events', {
          headers: { accept: 'text/event-stream' },
          signal: requestAbort.signal,
        }),
      );

      if (!response?.body) {
        throw new TypeError('Expected the accepted SSE response body to be available.');
      }

      reader = response.body.getReader();
      const firstFrame = await reader.read();

      if (firstFrame.done) {
        throw new TypeError('Expected the accepted SSE response to emit its first frame.');
      }

      expect(response.status).toBe(200);
      expect(new TextDecoder().decode(firstFrame.value)).toContain('event: ready');

      void reader.closed.then(() => {
        order.push('stream-closed');
        streamClosed.resolve();
      }, streamClosed.reject);

      const server = mockBun.lastServer;

      if (!server) {
        throw new TypeError('Expected the Bun adapter test server to remain available.');
      }

      server.stop.mockImplementation(async () => {
        serverStopStarted.resolve();
        await releaseServerStop.promise;
        order.push('server-stopped');
        serverStopped.resolve();
      });

      const closePromise = adapter.close();
      void closePromise.then(
        () => {
          closeSettled = true;
          order.push('close-settled');
        },
        () => {
          closeSettled = true;
          order.push('close-settled');
        },
      );

      expect(server.stop).toHaveBeenCalledTimes(1);
      await serverStopStarted.promise;
      expect(closeSettled).toBe(false);
      expect(order).toEqual([]);

      releaseServerStop.resolve();
      await waitForSettlement(serverStopped.promise);

      expect(closeSettled).toBe(false);
      expect(adapter.getServer()).toBe(server);
      expect(order).toEqual(['server-stopped']);

      requestAbort.abort(new Error('SSE client disconnected.'));
      await waitForSettlement(streamClosed.promise);

      expect(closeSettled).toBe(false);
      expect(order).toEqual(['server-stopped', 'stream-closed']);

      dispatchGate.resolve();
      await waitForSettlement(closePromise);

      expect(closeSettled).toBe(true);
      expect(order).toEqual(['server-stopped', 'stream-closed', 'dispatch-settled', 'close-settled']);
      expect(adapter.getServer()).toBeUndefined();
    } finally {
      requestAbort.abort(new Error('SSE test cleanup.'));
      releaseServerStop.resolve();
      dispatchGate.resolve();
      await adapter.close();
      reader?.releaseLock();
    }
  });

  it('logs listen target and removes registered shutdown listeners on close', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const mockBun = installMockBun();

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
    const listenersBefore = process.listeners(signal).length;
    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4312,
      shutdownSignals: [signal],
    });

    try {
      const response = await mockBun.lastServer?.fetch(new Request('http://127.0.0.1:4312/health'));

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({ ok: true });
      expect(log.mock.calls.some(([message]) => String(message).includes('Listening on http://127.0.0.1:4312'))).toBe(
        true,
      );
      expect(process.listeners(signal).length).toBe(listenersBefore + 1);
    } finally {
      await app.close();
      log.mockRestore();
    }

    expect(process.listeners(signal).length).toBe(listenersBefore);
  });

  it('forwards TLS options and reports the HTTPS listen target', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const mockBun = installMockBun();
    const tls = { cert: 'test-cert', key: 'test-key' };

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [HealthController] });

    const app = await startBunTestApplication(AppModule, {
      hostname: '127.0.0.1',
      port: 4314,
      tls,
    });

    try {
      expect(mockBun.lastOptions?.tls).toBe(tls);
      expect(mockBun.lastServer?.url?.origin).toBe('https://127.0.0.1:4314');
      expect(log.mock.calls.some(([message]) => String(message).includes('Listening on https://127.0.0.1:4314'))).toBe(
        true,
      );
    } finally {
      await app.close();
      log.mockRestore();
    }
  });

  it('marks shutdown timeout via exitCode without forcing process termination', async () => {
    vi.useFakeTimers();

    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const mockBun = installMockBun();

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [HealthController] });

    const originalExitCode = process.exitCode;
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined as never) as typeof process.exit);
    const app = await startBunTestApplication(AppModule, {
      forceExitTimeoutMs: 25,
      hostname: '127.0.0.1',
      port: 4313,
      shutdownSignals: ['SIGTERM'],
    });

    const originalClose = app.close.bind(app);
    app.close = () => new Promise<void>(() => {});

    try {
      expect(mockBun.lastServer).toBeDefined();

      process.emit('SIGTERM', 'SIGTERM');
      await vi.advanceTimersByTimeAsync(26);

      expect(exitSpy).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
      expect(
        errorLog.mock.calls.some(([message]) =>
          String(message).includes('Shutdown timeout exceeded after 25ms; leaving process termination to the host.'),
        ),
      ).toBe(true);
    } finally {
      app.close = originalClose;
      await app.close();
      exitSpy.mockRestore();
      errorLog.mockRestore();
      process.exitCode = originalExitCode;
      vi.useRealTimers();
    }
  });

  it('logs signal-driven Bun close rejection and leaves process termination to the host', async () => {
    installMockBun();

    class AppModule {}
    defineModule(AppModule, {});

    const originalExitCode = process.exitCode;
    const signal = 'SIGTERM' as const;
    const listenersBefore = process.listeners(signal).length;
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined as never) as typeof process.exit);
    const app = await startBunTestApplication(AppModule, {
      forceExitTimeoutMs: 100,
      hostname: '127.0.0.1',
      port: 4328,
      shutdownSignals: [signal],
    });
    const originalClose = app.close.bind(app);
    app.close = () => Promise.reject(new Error('close rejected from signal'));

    try {
      expect(process.listeners(signal).length).toBe(listenersBefore + 1);

      process.emit(signal, signal);
      await Promise.resolve();
      await Promise.resolve();

      expect(exitSpy).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
      expect(process.listeners(signal).length).toBe(listenersBefore);
      expect(
        errorLog.mock.calls.some(([message]) =>
          String(message).includes('Failed to shut down the application cleanly.'),
        ),
      ).toBe(true);
    } finally {
      app.close = originalClose;
      await app.close();
      exitSpy.mockRestore();
      errorLog.mockRestore();
      process.exitCode = originalExitCode;
    }
  });

  it('uses forceExitTimeoutMs as the signal-driven Bun close drain budget', async () => {
    vi.useFakeTimers();

    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const mockBun = installMockBun();
    const deferred = createDeferred<void>();
    const originalExitCode = process.exitCode;
    const signal = 'SIGTERM' as const;
    const listenersBefore = process.listeners(signal).length;
    let app: Awaited<ReturnType<typeof startBunTestApplication>> | undefined;

    @Controller('/drain')
    class DrainController {
      @Get('/')
      async drain() {
        await deferred.promise;
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [DrainController] });

    try {
      app = await startBunTestApplication(AppModule, {
        forceExitTimeoutMs: 20_000,
        hostname: '127.0.0.1',
        port: 4315,
        shutdownSignals: [signal],
      });

      const responsePromise = mockBun.lastServer!.fetch(new Request('http://127.0.0.1:4315/drain'));
      await Promise.resolve();

      expect(process.listeners(signal).length).toBe(listenersBefore + 1);

      process.emit(signal, signal);
      await vi.advanceTimersByTimeAsync(10_001);

      expect(process.exitCode).toBe(originalExitCode);
      expect(process.listeners(signal).length).toBe(listenersBefore);
      expect(
        errorLog.mock.calls.some(([message]) =>
          String(message).includes('Failed to shut down the application cleanly.'),
        ),
      ).toBe(false);
      expect(
        errorLog.mock.calls.some(([message]) => String(message).includes('Shutdown timeout exceeded after 20000ms')),
      ).toBe(false);

      deferred.resolve();
      const response = await responsePromise;
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();

      expect(response?.status).toBe(200);
      expect(process.exitCode).toBe(0);
    } finally {
      deferred.resolve();

      if (app?.state !== 'closed') {
        await app?.close();
      }

      errorLog.mockRestore();
      process.exitCode = originalExitCode;
      vi.useRealTimers();
    }
  });

  it.each([
    ['true', true],
    ['false', false],
    ['the default undefined value', undefined],
  ])('forwards stopActiveConnections=%s to Bun server shutdown', async (_description, stopActiveConnections) => {
    const mockBun = installMockBun();
    const adapter = new BunHttpApplicationAdapter({ stopActiveConnections });

    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(204);
      },
    });

    const server = mockBun.lastServer;

    if (server === undefined) {
      throw new TypeError('Expected the Bun adapter to create a server.');
    }

    await adapter.close();

    expect(server.stop).toHaveBeenCalledWith(stopActiveConnections);
  });

  it('keeps close pending and server state until Bun termination and request drain settle', async () => {
    const mockBun = installMockBun();
    const adapter = BunHttpApplicationAdapter.create() as BunHttpApplicationAdapter;
    const requestAccepted = createDeferred<void>();
    const requestDrain = createDeferred<void>();
    const serverTermination = createDeferred<void>();
    let closeSettled = false;

    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        requestAccepted.resolve();
        await requestDrain.promise;
        response.setStatus(200);
        await response.send({ ok: true });
      },
    });

    const server = mockBun.lastServer!;
    server.stop.mockReturnValue(serverTermination.promise);
    const responsePromise = server.fetch(new Request('http://127.0.0.1:3000/drain'));
    await requestAccepted.promise;
    const closePromise = adapter.close().then(() => {
      closeSettled = true;
    });

    await Promise.resolve();

    expect(closeSettled).toBe(false);
    expect(server.stop).toHaveBeenCalledTimes(1);

    requestDrain.resolve();

    const response = await responsePromise;
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ ok: true });
    await Promise.resolve();

    expect(closeSettled).toBe(false);
    expect(adapter.getServer()).toBe(server);
    expect(Reflect.get(adapter, 'closeInFlight')).toBeDefined();

    serverTermination.resolve();
    await closePromise;

    expect(closeSettled).toBe(true);
    expect(adapter.getServer()).toBeUndefined();
    expect(Reflect.get(adapter, 'closeInFlight')).toBeUndefined();
  });

  it.each(['throws synchronously', 'rejects asynchronously'])(
    'retains close state until request drain settles when Bun stop %s',
    async (failureMode) => {
      const mockBun = installMockBun();
      const adapter = BunHttpApplicationAdapter.create() as BunHttpApplicationAdapter;
      const requestAccepted = createDeferred<void>();
      const requestDrain = createDeferred<void>();
      const serverTermination = createDeferred<void>();
      const stopError = new Error('Bun server stop failed.');
      const order: string[] = [];
      const binding: BunWebSocketBinding = {
        fetch: vi.fn(() => undefined),
        websocket: {},
      };
      installRealtimeBinding(adapter, binding);

      const dispatcher = {
        async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
          requestAccepted.resolve();
          await requestDrain.promise;
          response.setStatus(200);
          await response.send({ ok: true });
        },
      };
      await adapter.listen(dispatcher);

      const server = mockBun.lastServer!;
      server.stop.mockImplementation(() => {
        if (failureMode === 'throws synchronously') {
          throw stopError;
        }
        return serverTermination.promise;
      });
      const responsePromise = Promise.resolve(server.fetch(new Request('http://127.0.0.1:3000/drain')));
      await waitForSettlement(requestAccepted.promise);
      const closePromise = adapter.close();
      const stopRejected = serverTermination.promise.catch(() => undefined);
      void closePromise.then(
        () => order.push('close-settled'),
        () => order.push('close-settled'),
      );

      try {
        serverTermination.reject(stopError);
        await waitForSettlement(stopRejected);

        expect(server.stop).toHaveBeenCalledTimes(1);
        expect(order).not.toContain('close-settled');
        expect(adapter.getServer()).toBe(server);
        expect(Reflect.get(adapter, 'closeInFlight')).toBeDefined();
        expect(Reflect.get(adapter, 'dispatcher')).toBe(dispatcher);
        expect(Reflect.get(adapter, 'realtimeBinding')).toBe(binding);

        for (const headers of [new Headers(), new Headers({ upgrade: 'websocket' })]) {
          const shutdownResponse = await waitForSettlement(
            Promise.resolve(server.fetch(new Request('http://127.0.0.1:3000/new', { headers }))),
          );
          expect(shutdownResponse?.status).toBe(503);
        }
        expect(binding.fetch).toHaveBeenCalledTimes(1);

        order.push('drain-released');
        requestDrain.resolve();

        const response = await waitForSettlement(responsePromise);
        expect(response?.status).toBe(200);
        await expect(response?.json()).resolves.toEqual({ ok: true });
        await expect(waitForSettlement(closePromise)).rejects.toBe(stopError);

        expect(order).toEqual(['drain-released', 'close-settled']);
        expect(adapter.getServer()).toBeUndefined();
        expect(Reflect.get(adapter, 'closeInFlight')).toBeUndefined();
        expect(Reflect.get(adapter, 'dispatcher')).toBeUndefined();
        expect(Reflect.get(adapter, 'realtimeBinding')).toBeUndefined();
      } finally {
        requestDrain.resolve();
        await waitForSettlement(responsePromise);
        await Promise.allSettled([closePromise, adapter.close()]);
      }
    },
  );

  it('coalesces duplicate close() calls while an active Bun server drains', async () => {
    const mockBun = installMockBun();
    const adapter = new BunHttpApplicationAdapter();
    const deferred = createDeferred<void>();

    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        await deferred.promise;
        response.setStatus(204);
      },
    });
    const responsePromise = dispatchMockBunRequest(mockBun, new Request('http://127.0.0.1:3000/drain'));

    try {
      await Promise.resolve();

      const firstClosePromise = adapter.close();
      const secondClosePromise = adapter.close();
      await Promise.resolve();

      expect(mockBun.lastServer?.stop).toHaveBeenCalledTimes(1);

      deferred.resolve();
      await responsePromise;
      await Promise.all([firstClosePromise, secondClosePromise]);
    } finally {
      deferred.resolve();
      await responsePromise;
      await adapter.close();
    }
  });

  it('rejects overlapping close calls with the same stop error only after accepted dispatch drains', async () => {
    const mockBun = installMockBun();
    const adapter = new BunHttpApplicationAdapter();
    const requestAccepted = createDeferred<void>();
    const dispatchGate = createDeferred<void>();
    const serverTermination = createDeferred<void>();
    const stopError = new Error('Shared Bun stop failure.');
    const settled: number[] = [];

    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        requestAccepted.resolve();
        await dispatchGate.promise;
        response.setStatus(204);
      },
    });
    const server = mockBun.lastServer!;
    server.stop.mockReturnValue(serverTermination.promise);
    const stopRejected = serverTermination.promise.catch(() => undefined);
    const responsePromise = Promise.resolve(server.fetch(new Request('http://127.0.0.1:3000/drain')));
    await waitForSettlement(requestAccepted.promise);

    const closes = [adapter.close(), adapter.close()];
    const failures = closes.map((close, index) =>
      captureRejectedError(close).then((error) => {
        settled.push(index);
        return error;
      }),
    );

    try {
      serverTermination.reject(stopError);
      await waitForSettlement(stopRejected);

      expect(settled).toEqual([]);
      expect(server.stop).toHaveBeenCalledTimes(1);
      expect(adapter.getServer()).toBe(server);

      dispatchGate.resolve();
      expect((await waitForSettlement(responsePromise))?.status).toBe(204);
      const errors = await waitForSettlement(Promise.all(failures));
      expect(errors[0]).toBe(stopError);
      expect(errors[1]).toBe(stopError);
      expect(settled).toEqual([0, 1]);
      expect(server.stop).toHaveBeenCalledTimes(1);
      expect(adapter.getServer()).toBeUndefined();
      expect(Reflect.get(adapter, 'closeInFlight')).toBeUndefined();
      expect(Reflect.get(adapter, 'dispatcher')).toBeUndefined();
      expect(Reflect.get(adapter, 'realtimeBinding')).toBeUndefined();
    } finally {
      dispatchGate.resolve();
      await waitForSettlement(responsePromise);
      await Promise.allSettled([...closes, ...failures, adapter.close()]);
    }
  });

  it('returns shutdown 503 for ordinary HTTP ingress during close', async () => {
    const mockBun = installMockBun();
    const adapter = BunHttpApplicationAdapter.create() as BunHttpApplicationAdapter;
    const deferred = createDeferred<void>();
    const dispatcher = {
      dispatch: vi.fn(async (_request: FrameworkRequest, response: FrameworkResponse) => {
        await deferred.promise;
        response.setStatus(200);
        await response.send({ ok: true });
      }),
    };

    await adapter.listen(dispatcher);

    const responsePromise = mockBun.lastServer!.fetch(new Request('http://127.0.0.1:3000/drain'));
    await Promise.resolve();

    const closePromise = adapter.close();
    const shutdownResponse = await mockBun.lastServer!.fetch(new Request('http://127.0.0.1:3000/new-request'));

    expect(shutdownResponse?.status).toBe(503);
    await expect(shutdownResponse?.json()).resolves.toMatchObject({
      error: {
        code: 'SERVICE_UNAVAILABLE',
        status: 503,
      },
    });
    expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);

    deferred.resolve();

    await expect(responsePromise).resolves.toBeInstanceOf(Response);
    await closePromise;
  });

  it('does not rebind the live dispatcher when listen() is called more than once', async () => {
    const mockBun = installMockBun();
    const adapter = BunHttpApplicationAdapter.create() as BunHttpApplicationAdapter;
    const firstDispatcher = {
      dispatch: vi.fn(async (_request: FrameworkRequest, response: FrameworkResponse) => {
        response.setStatus(200);
        await response.send({ dispatcher: 'first' });
      }),
    };
    const secondDispatcher = {
      dispatch: vi.fn(async (_request: FrameworkRequest, response: FrameworkResponse) => {
        response.setStatus(200);
        await response.send({ dispatcher: 'second' });
      }),
    };

    await adapter.listen(firstDispatcher);
    await adapter.listen(secondDispatcher);

    try {
      const response = await mockBun.lastServer?.fetch(new Request('http://127.0.0.1:3000/dispatcher'));

      expect(mockBun.serve).toHaveBeenCalledTimes(1);
      expect(firstDispatcher.dispatch).toHaveBeenCalledTimes(1);
      expect(secondDispatcher.dispatch).not.toHaveBeenCalled();
      await expect(response?.json()).resolves.toEqual({ dispatcher: 'first' });
    } finally {
      await adapter.close();
    }
  });

  it('rejects realtime binding mutations after listen starts the Bun server', async () => {
    installMockBun();
    const adapter = new BunHttpApplicationAdapter();

    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(204);
      },
    });

    try {
      const realtimeFailure = captureError(() => installRealtimeBinding(adapter, undefined));
      const websocketFailure = captureError(() =>
        installRealtimeBinding(adapter, {
          fetch: async () => undefined,
          websocket: {},
        }),
      );

      expect(realtimeFailure.constructor).toBe(Error);
      expect(websocketFailure.constructor).toBe(Error);
      expect(realtimeFailure).toMatchObject({
        code: 'BUN_ADAPTER_REALTIME_BINDING_LOCKED',
      });
      expect(websocketFailure).toMatchObject({
        code: 'BUN_ADAPTER_REALTIME_BINDING_LOCKED',
      });
      expect(realtimeFailure.message).toBe(
        'Bun websocket binding must be configured before Bun adapter listen() starts the server.',
      );
      expect(websocketFailure.message).toBe(
        'Bun websocket binding must be configured before Bun adapter listen() starts the server.',
      );
    } finally {
      await adapter.close();
    }
  });

  it('clears the shutdown timeout handle after close resolves', async () => {
    vi.useFakeTimers();

    try {
      const mockBun = installMockBun();
      const adapter = BunHttpApplicationAdapter.create() as BunHttpApplicationAdapter;
      const deferred = createDeferred<void>();

      await adapter.listen({
        async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
          await deferred.promise;
          response.setStatus(200);
        },
      });

      const responsePromise = mockBun.lastServer!.fetch(new Request('http://127.0.0.1:3000/timer-cleanup'));
      const closePromise = adapter.close();

      expect(vi.getTimerCount()).toBe(1);

      deferred.resolve();
      await Promise.resolve();
      await responsePromise;
      await closePromise;

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects the caller-facing close timeout while retaining accepted work and adapter state until drain settles', async () => {
    vi.useFakeTimers();

    try {
      const mockBun = installMockBun();
      const adapter = BunHttpApplicationAdapter.create() as BunHttpApplicationAdapter;
      const requestAccepted = createDeferred<void>();
      const deferred = createDeferred<void>();
      const dispatcher = {
        async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
          requestAccepted.resolve();
          await deferred.promise;
          response.setStatus(200);
          await response.send({ ok: true });
        },
      };

      await adapter.listen(dispatcher);

      const server = mockBun.lastServer!;
      const responsePromise = server.fetch(new Request('http://127.0.0.1:3000/timeout-check'));
      await requestAccepted.promise;
      const closeResultPromise = adapter.close();
      void closeResultPromise.catch(() => {});
      const closeFailurePromise = captureRejectedError(closeResultPromise);
      const closeSettlementPromise = Reflect.get(adapter, 'closeInFlight') as Promise<void>;

      await vi.advanceTimersByTimeAsync(10_001);

      const closeFailure = await closeFailurePromise;

      expect(closeFailure.constructor).toBe(Error);
      expect(closeFailure).toMatchObject({
        code: 'BUN_ADAPTER_SHUTDOWN_TIMEOUT',
      });
      expect(closeFailure.message).toBe('Bun adapter shutdown timeout exceeded 10000ms.');
      expect(adapter.getServer()).toBe(server);
      expect(Reflect.get(adapter, 'dispatcher')).toBe(dispatcher);
      expect(Reflect.get(adapter, 'closeInFlight')).toBe(closeSettlementPromise);

      deferred.resolve();
      await responsePromise;
      vi.useRealTimers();
      await waitForSettlement(closeSettlementPromise);

      expect(adapter.getServer()).toBeUndefined();
      expect(Reflect.get(adapter, 'dispatcher')).toBeUndefined();
      expect(Reflect.get(adapter, 'closeInFlight')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns shutdown 503 before websocket binding delegation during close', async () => {
    const mockBun = installMockBun();
    const adapter = new BunHttpApplicationAdapter();
    const deferred = createDeferred<void>();
    const dispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        await deferred.promise;
        response.setStatus(200);
        await response.send({ ok: true });
      },
      describeRoutes: () => [createMockDispatcherRoute('/chat')],
    };
    const bindingFetch = vi.fn<BunWebSocketBinding['fetch']>(async (request, server) => {
      if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
        const upgraded = server.upgrade(request, { data: { path: '/chat' } });
        return upgraded ? undefined : new Response(null, { status: 400 });
      }

      return undefined;
    });

    installRealtimeBinding(adapter, {
      fetch: bindingFetch,
      websocket: {},
    });

    await adapter.listen(dispatcher);

    const responsePromise = mockBun.lastServer!.fetch(new Request('http://127.0.0.1:3000/chat'));
    await Promise.resolve();

    const closePromise = adapter.close();
    const upgradeResponse = await mockBun.lastServer?.fetch(
      new Request('http://127.0.0.1:3000/chat', {
        headers: { upgrade: 'websocket' },
      }),
    );

    expect(upgradeResponse?.status).toBe(503);
    await expect(upgradeResponse?.json()).resolves.toMatchObject({
      error: {
        code: 'SERVICE_UNAVAILABLE',
        status: 503,
      },
    });
    expect(mockBun.lastServer?.upgrade).not.toHaveBeenCalled();
    expect(bindingFetch).toHaveBeenCalledTimes(1);

    deferred.resolve();

    await expect(responsePromise).resolves.toBeInstanceOf(Response);
    await closePromise;
  });

  it('drains accepted requests while an asynchronous realtime binding resolves a response', async () => {
    const mockBun = installMockBun();
    const adapter = new BunHttpApplicationAdapter();
    const bindingStarted = createDeferred<void>();
    const bindingRelease = createDeferred<void>();
    const order: string[] = [];
    let closeSettled = false;

    installRealtimeBinding(adapter, {
      fetch: async () => {
        bindingStarted.resolve();
        await bindingRelease.promise;
        return new Response('handled by realtime binding', { status: 202 });
      },
      websocket: {},
    });

    await adapter.listen({
      dispatch: vi.fn(async () => undefined),
    });

    const responsePromise = mockBun.lastServer?.fetch(new Request('http://127.0.0.1:3000/realtime'));
    await bindingStarted.promise;

    const closePromise = adapter.close();
    void closePromise.then(
      () => {
        closeSettled = true;
        order.push('close-settled');
      },
      () => {
        closeSettled = true;
        order.push('close-settled');
      },
    );

    expect(closeSettled).toBe(false);
    expect(adapter.getServer()).toBe(mockBun.lastServer);
    expect(Reflect.get(adapter, 'closeInFlight')).toBeDefined();

    order.push('binding-released');
    bindingRelease.resolve();

    await expect(responsePromise).resolves.toMatchObject({ status: 202 });
    await waitForSettlement(closePromise);
    expect(closeSettled).toBe(true);
    expect(order).toEqual(['binding-released', 'close-settled']);
  });

  it('drains a rejected realtime binding during close and clears public state', async () => {
    const mockBun = installMockBun();
    const adapter = new BunHttpApplicationAdapter();
    const bindingStarted = createDeferred<void>();
    const bindingRelease = createDeferred<void>();
    const bindingError = new Error('Realtime binding rejected.');
    const order: string[] = [];
    let closePromise: Promise<void> | undefined;
    let closeSettled = false;
    let responsePromise: Promise<Response | undefined> | undefined;

    installRealtimeBinding(adapter, {
      fetch: async () => {
        bindingStarted.resolve();
        await bindingRelease.promise;
        return undefined;
      },
      websocket: {},
    });

    await adapter.listen({
      dispatch: vi.fn(async () => undefined),
    });

    const server = mockBun.lastServer;

    try {
      if (!server) {
        throw new TypeError('Expected the Bun adapter test server to be available after listen().');
      }

      const acceptedResponsePromise = Promise.resolve(server.fetch(new Request('http://127.0.0.1:3000/realtime')));
      responsePromise = acceptedResponsePromise;
      await waitForSettlement(bindingStarted.promise);

      closePromise = adapter.close();
      void closePromise.then(
        () => {
          order.push('close-settled');
        },
        () => {
          order.push('close-rejected');
        },
      );

      order.push('binding-rejected');
      bindingRelease.reject(bindingError);

      await expect(waitForSettlement(acceptedResponsePromise)).rejects.toBe(bindingError);
      await expect(waitForSettlement(closePromise)).resolves.toBeUndefined();
      closeSettled = true;

      expect(order).toEqual(['binding-rejected', 'close-settled']);
      expect(adapter.getServer()).toBeUndefined();
    } finally {
      bindingRelease.reject(bindingError);
      if (closePromise === undefined) {
        await adapter.close();
      } else if (closeSettled) {
        await waitForSettlement(Promise.allSettled([responsePromise ?? Promise.resolve(undefined), closePromise]));
      }
    }
  });

  it('drains an accepted request through a delayed websocket upgrade without HTTP fallback', async () => {
    const mockBun = installMockBun();
    const adapter = new BunHttpApplicationAdapter();
    const bindingStarted = createDeferred<void>();
    const bindingRelease = createDeferred<void>();
    const dispatcher = {
      dispatch: vi.fn(async (_request: FrameworkRequest, response: FrameworkResponse) => {
        response.setStatus(200);
        await response.send({ fallback: 'http' });
      }),
    };
    const order: string[] = [];
    let closeSettled = false;
    let closePromise: Promise<void> | undefined;
    let responsePromise: Promise<Response | undefined> | undefined;

    installRealtimeBinding(adapter, {
      fetch: async (request, server) => {
        bindingStarted.resolve();
        await bindingRelease.promise;
        server.upgrade(request, { data: { path: '/chat' } });
        return undefined;
      },
      websocket: {},
    });

    await adapter.listen(dispatcher);

    const server = mockBun.lastServer;

    try {
      if (!server) {
        throw new TypeError('Expected the Bun adapter test server to be available after listen().');
      }

      const acceptedResponsePromise = Promise.resolve(
        server.fetch(
          new Request('http://127.0.0.1:3000/chat', {
            headers: { upgrade: 'websocket' },
          }),
        ),
      );
      responsePromise = acceptedResponsePromise;
      await waitForSettlement(bindingStarted.promise);

      closePromise = adapter.close();
      void closePromise.then(
        () => {
          closeSettled = true;
          order.push('close-settled');
        },
        () => {
          closeSettled = true;
          order.push('close-settled');
        },
      );

      expect(closeSettled).toBe(false);
      expect(adapter.getServer()).toBe(server);
      expect(Reflect.get(adapter, 'closeInFlight')).toBeDefined();
      expect(server.upgrade).not.toHaveBeenCalled();
      expect(dispatcher.dispatch).not.toHaveBeenCalled();

      order.push('binding-released');
      bindingRelease.resolve();

      await expect(waitForSettlement(acceptedResponsePromise)).resolves.toBeUndefined();
      await waitForSettlement(closePromise);
      expect(closeSettled).toBe(true);
      expect(order).toEqual(['binding-released', 'close-settled']);
      expect(server.upgrade).toHaveBeenCalledTimes(1);
      expect(server.upgrade).toHaveReturnedWith(true);
      expect(dispatcher.dispatch).not.toHaveBeenCalled();
    } finally {
      bindingRelease.resolve();
      await waitForSettlement(
        Promise.allSettled([responsePromise ?? Promise.resolve(undefined), closePromise ?? adapter.close()]),
      );
    }
  });

  it('preserves HTTP fallback when close begins during asynchronous realtime binding work', async () => {
    const mockBun = installMockBun();
    const adapter = new BunHttpApplicationAdapter();
    const bindingStarted = createDeferred<void>();
    const bindingRelease = createDeferred<void>();
    const dispatcher = {
      dispatch: vi.fn(async (_request: FrameworkRequest, response: FrameworkResponse) => {
        response.setStatus(200);
        await response.send({ fallback: 'http' });
      }),
    };
    const order: string[] = [];
    let closeSettled = false;

    installRealtimeBinding(adapter, {
      fetch: async () => {
        bindingStarted.resolve();
        await bindingRelease.promise;
        return undefined;
      },
      websocket: {},
    });

    await adapter.listen(dispatcher);

    const responsePromise = mockBun.lastServer?.fetch(new Request('http://127.0.0.1:3000/fallback'));
    await bindingStarted.promise;

    const closePromise = adapter.close();
    void closePromise.then(
      () => {
        closeSettled = true;
        order.push('close-settled');
      },
      () => {
        closeSettled = true;
        order.push('close-settled');
      },
    );

    expect(closeSettled).toBe(false);
    expect(adapter.getServer()).toBe(mockBun.lastServer);
    expect(Reflect.get(adapter, 'closeInFlight')).toBeDefined();

    order.push('binding-released');
    bindingRelease.resolve();

    await expect(responsePromise).resolves.toBeInstanceOf(Response);
    const response = await responsePromise;
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ fallback: 'http' });
    expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    await waitForSettlement(closePromise);
    expect(closeSettled).toBe(true);
    expect(order).toEqual(['binding-released', 'close-settled']);
  });

  it('falls back to HTTP dispatch when a websocket binding does not upgrade the request', async () => {
    const mockBun = installMockBun();
    const adapter = new BunHttpApplicationAdapter();
    const dispatcher = {
      dispatch: vi.fn(async (_request: FrameworkRequest, response: FrameworkResponse) => {
        response.setStatus(200);
        await response.send({ fallback: 'http' });
      }),
      describeRoutes: () => [createMockDispatcherRoute('/chat')],
    };
    const bindingFetch = vi.fn<BunWebSocketBinding['fetch']>(async () => undefined);

    installRealtimeBinding(adapter, {
      fetch: bindingFetch,
      websocket: {},
    });

    await adapter.listen(dispatcher);

    try {
      const response = await mockBun.lastServer?.fetch(
        new Request('http://127.0.0.1:3000/chat', {
          headers: { upgrade: 'websocket' },
        }),
      );

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({ fallback: 'http' });
      expect(mockBun.lastServer?.upgrade).not.toHaveBeenCalled();
      expect(bindingFetch).toHaveBeenCalledTimes(1);
      expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    } finally {
      await adapter.close();
    }
  });

  it('short-circuits HTTP dispatch when a websocket binding returns a Response', async () => {
    const mockBun = installMockBun();
    const adapter = new BunHttpApplicationAdapter();
    const dispatcher = {
      dispatch: vi.fn(async (_request: FrameworkRequest, response: FrameworkResponse) => {
        response.setStatus(200);
        await response.send({ fallback: 'http' });
      }),
      describeRoutes: () => [createMockDispatcherRoute('/chat')],
    };
    const bindingFetch = vi.fn<BunWebSocketBinding['fetch']>(async (_request, server) => {
      expect(Object.keys(server)).toEqual(['upgrade']);
      return new Response('handled by websocket binding', { status: 418 });
    });

    installRealtimeBinding(adapter, {
      fetch: bindingFetch,
      websocket: {},
    });

    await adapter.listen(dispatcher);

    try {
      const response = await mockBun.lastServer?.fetch(
        new Request('http://127.0.0.1:3000/chat', {
          headers: { upgrade: 'websocket' },
        }),
      );

      expect(response?.status).toBe(418);
      await expect(response?.text()).resolves.toBe('handled by websocket binding');
      expect(mockBun.lastServer?.upgrade).not.toHaveBeenCalled();
      expect(bindingFetch).toHaveBeenCalledTimes(1);
      expect(dispatcher.dispatch).not.toHaveBeenCalled();
    } finally {
      await adapter.close();
    }
  });

  it('throws a clear error when Bun.serve() is unavailable', async () => {
    delete (globalThis as typeof globalThis & { Bun?: MockBun }).Bun;

    const adapter = BunHttpApplicationAdapter.create();

    const failure = await captureRejectedError(Promise.resolve(adapter.listen({ dispatch: async () => undefined })));

    expect(failure.constructor).toBe(Error);
    expect(failure).toMatchObject({
      code: 'BUN_ADAPTER_RUNTIME_UNAVAILABLE',
    });
    expect(failure.message).toBe(
      'Bun adapter requires globalThis.Bun.serve(). Run this package inside Bun or provide a Bun-compatible test double.',
    );
  });

  it('reports supported fetch-style websocket hosting for the official Bun binding seam', () => {
    const harness = FetchStyleWebSocketConformanceHarness.create({
      createAdapter: () => BunHttpApplicationAdapter.create(),
      expectedReason:
        'Bun exposes Bun.serve() + server.upgrade() request-upgrade hosting. Use @fluojs/websockets/bun for the official raw websocket binding.',
      expectedSupport: 'supported',
      expectedVersion: 1,
      name: 'bun',
    });

    expect(() => harness.assertExposesRawWebSocketExpansionContract()).not.toThrow();
  });

  it.each([
    ['a null binding', null],
    ['a binding without fetch', { websocket: {} }],
    ['a binding with a non-function fetch', { fetch: 'not a function', websocket: {} }],
    ['a binding without websocket', { fetch: (): Promise<undefined> => Promise.resolve(undefined) }],
    [
      'a binding with a null websocket',
      { fetch: (): Promise<undefined> => Promise.resolve(undefined), websocket: null },
    ],
  ])('rejects %s through the realtime capability installer', (_description, binding) => {
    const adapter = new BunHttpApplicationAdapter();
    const bindingInstallation = adapter.getRealtimeCapability().bindingInstallation;
    let thrown: unknown;

    if (bindingInstallation === undefined) {
      throw new TypeError('Expected the Bun adapter realtime capability to expose binding installation.');
    }

    try {
      bindingInstallation.install(binding);
    } catch (error: unknown) {
      thrown = error;
    }

    if (!(thrown instanceof Error)) {
      throw new TypeError('Expected realtime binding installation to throw an Error.');
    }

    expect(thrown.constructor).toBe(TypeError);
    expect(thrown).toMatchObject({
      code: 'BUN_ADAPTER_REALTIME_BINDING_INVALID',
    });
    expect(thrown.message).toBe('Bun realtime binding installation requires fetch and websocket host contracts.');
  });

  it('delegates websocket upgrade requests through a configured Bun websocket binding before HTTP dispatch', async () => {
    const mockBun = installMockBun();
    const adapter = new BunHttpApplicationAdapter();
    const dispatcher = {
      dispatch: vi.fn(async (_request: FrameworkRequest, response: FrameworkResponse) => {
        response.setStatus(200);
      }),
      describeRoutes: () => [createMockDispatcherRoute('/chat')],
    };
    const bindingFetch = vi.fn<BunWebSocketBinding['fetch']>(async (request, server) => {
      if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
        const upgraded = server.upgrade(request, { data: { path: '/chat' } });
        return upgraded ? undefined : new Response(null, { status: 400 });
      }

      return undefined;
    });
    const capability = adapter.getRealtimeCapability();

    capability.bindingInstallation?.install({
      fetch: bindingFetch,
      websocket: {},
    });

    await adapter.listen(dispatcher);

    try {
      expect(mockBun.lastOptions?.routes).toMatchObject({
        '/chat': {
          GET: expect.any(Function),
        },
      });

      const upgradeResponse = await mockBun.lastServer?.fetch(
        new Request('http://127.0.0.1:3000/chat', {
          headers: { upgrade: 'websocket' },
        }),
      );
      const httpResponse = await mockBun.lastServer?.fetch(new Request('http://127.0.0.1:3000/chat'));

      expect(mockBun.lastOptions?.websocket).toBeDefined();
      expect(upgradeResponse).toBeUndefined();
      expect(mockBun.lastServer?.upgrade).toHaveBeenCalledTimes(1);
      expect(httpResponse?.status).toBe(200);
      expect(bindingFetch).toHaveBeenCalledTimes(2);
      expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    } finally {
      await adapter.close();
    }
  });
});
