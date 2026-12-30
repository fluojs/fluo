import { Container } from '@fluojs/di';
import {
  type AccessLogEvent,
  assertRequestContext,
  Controller,
  createAccessLogObserver,
  createCorrelationMiddleware,
  createDispatcher,
  createHandlerMapping,
  createSecurityHeadersMiddleware,
  type FrameworkRequest,
  type FrameworkResponse,
  Get,
  SseResponse,
} from '@fluojs/http';
import { describe, expect, it } from 'vitest';

import type { RequestResponseFactory } from './adapters/request-response-factory.js';

import {
  createWebFrameworkRequest,
  createWebRequestResponseFactory,
  dispatchWebRequest,
  parseMultipart,
  parseMultipartStream,
  startWebRequestDispatch,
} from './web.js';

function waitForSettlement<T>(promise: Promise<T>, timeoutMs = 1_000): Promise<T> {
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`Timed out waiting for test settlement after ${String(timeoutMs)}ms.`));
    }, timeoutMs);
  });

  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
    }
  });
}

describe('dispatchWebRequest', () => {
  it('materializes reserved multipart field names as own request body data', async () => {
    const form = new FormData();
    form.append('__proto__', 'first');
    form.append('constructor', '');
    form.append('toString', '홍길동');
    form.append('__proto__', 'second');
    const raw = new Request('https://runtime.test/uploads', { body: form, method: 'POST' });
    const factory = createWebRequestResponseFactory();

    const request = await factory.createRequest(raw, raw.signal);
    await factory.materializeRequest?.(request);

    expect(Object.keys(request.body as object)).toEqual(['__proto__', 'constructor', 'toString']);
    for (const [name, value] of [
      ['__proto__', ['first', 'second']],
      ['constructor', ''],
      ['toString', '홍길동'],
    ] as const) {
      expect(Object.hasOwn(request.body as object, name)).toBe(true);
      expect(Object.getOwnPropertyDescriptor(request.body, name)).toMatchObject({
        enumerable: true,
        value,
      });
    }
    expect(request.rawBody).toBeUndefined();
  });

  it('keeps metadata and lazy query snapshots independent when the same raw Request is wrapped again', async () => {
    const factory = createWebRequestResponseFactory();
    const raw = new Request(
      'https://runtime.test/items/a%2Fb?tag=one&tag=two&empty=&flag&plus=hello+world&bad=%E0%A4%A',
      {
        headers: { 'x-snapshot': 'first', cookie: 'session=first' },
      },
    );
    const first = await factory.createRequest(raw, raw.signal);
    raw.headers.set('x-snapshot', 'second');
    raw.headers.set('cookie', 'session=second');
    first.path = '/rewritten';
    first.method = 'POST';
    // Deliberate JavaScript writes must take effect before the second wrapper can prove isolation.
    expect(Reflect.set(first.params, 'id', 'changed')).toBe(true);
    expect(Reflect.set(first.query, 'tag', 'changed')).toBe(true);
    expect(first.params.id).toBe('changed');
    expect(first.query.tag).toBe('changed');

    const second = await factory.createRequest(raw, raw.signal);

    expect(first.headers['x-snapshot']).toBe('first');
    expect(first.cookies.session).toBe('first');
    expect(second.headers['x-snapshot']).toBe('second');
    expect(second.cookies.session).toBe('second');
    expect(second.method).toBe('GET');
    expect(second.path).toBe('/items/a%2Fb');
    expect(second.params).toEqual({});
    expect(second.query).toEqual({
      tag: ['one', 'two'],
      empty: '',
      flag: '',
      plus: 'hello world',
      bad: '\uFFFD%A',
    });
  });

  it('applies initial security headers while preserving the native JSON response body', async () => {
    @Controller('/header-cost')
    class HeaderCostController {
      @Get('/')
      get() {
        return { ok: true };
      }
    }

    const factory = createWebRequestResponseFactory();
    const request = new Request('https://runtime.test/header-cost');
    const frameworkRequest = await factory.createRequest(request, request.signal);
    const frameworkResponse = factory.createResponse(request.signal, request);
    const dispatcher = createDispatcher({
      appMiddleware: [createSecurityHeadersMiddleware()],
      handlerMapping: createHandlerMapping([{ controllerToken: HeaderCostController }]),
      rootContainer: new Container().register(HeaderCostController),
    });

    await dispatcher.dispatch(frameworkRequest, frameworkResponse);

    const response = frameworkResponse.toResponse();
    expect(response.headers.get('content-security-policy')).toBe("default-src 'self'");
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-type')).toContain('application/json');
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it('keeps first own enumerable header casing through direct mutations and map replacement', async () => {
    const factory = createWebRequestResponseFactory();
    const request = new Request('https://runtime.test/header-mutations');
    const response = factory.createResponse(request.signal, request);
    response.setHeader('X-Custom', 'first');
    response.headers['x-custom'] = 'second';
    response.setHeader('X-CUSTOM', ['replacement', 'array']);
    expect(response.headers['X-Custom']).toEqual(['replacement', 'array']);
    expect(response.headers['x-custom']).toBe('second');

    delete response.headers['X-Custom'];
    response.setHeader('X-Custom', 'after-delete');
    expect(response.headers['x-custom']).toBe('after-delete');
    expect(Object.hasOwn(response.headers, 'X-Custom')).toBe(false);

    const replacement: Record<string, string | string[]> = { 'x-CuStOm': 'new-map' };
    Object.setPrototypeOf(replacement, { 'X-Inherited': 'prototype' });
    Object.defineProperty(replacement, 'X-Hidden', { value: 'hidden', writable: true });
    response.headers = replacement;
    response.setHeader('X-CUSTOM', 'replaced-map');
    response.setHeader('x-inherited', 'own');
    response.setHeader('x-hidden', 'enumerable');
    response.setHeader('Set-Cookie', 'one=1; Path=/');
    response.setHeader('set-cookie', ['two=2; Path=/', 'three=3; Path=/']);
    response.setHeader('Vary', ['Accept', 'Origin']);
    response.setHeader('content-TYPE', 'application/custom');
    await response.send('body');

    expect(replacement['x-CuStOm']).toBe('replaced-map');
    expect(replacement['X-Inherited']).toBe('prototype');
    expect(replacement['x-inherited']).toBe('own');
    expect(replacement['X-Hidden']).toBe('hidden');
    expect(replacement['x-hidden']).toBe('enumerable');
    const nativeResponse = response.toResponse();
    expect(nativeResponse.headers.get('x-custom')).toBe('replaced-map');
    expect(nativeResponse.headers.get('x-inherited')).toBe('own');
    expect(nativeResponse.headers.get('x-hidden')).toBe('enumerable');
    expect(nativeResponse.headers.getSetCookie()).toEqual(['one=1; Path=/', 'two=2; Path=/', 'three=3; Path=/']);
    expect(nativeResponse.headers.get('vary')).toBe('Accept, Origin');
    expect(nativeResponse.headers.get('content-type')).toBe('application/custom');
    expect(response.toResponse()).toBe(nativeResponse);
    await expect(nativeResponse.text()).resolves.toBe('body');
  });

  it('uses a replaced header map after internal writes without an earlier read', async () => {
    const factory = createWebRequestResponseFactory();
    const request = new Request('https://runtime.test/header-replacement');
    const response = factory.createResponse(request.signal, request);
    response.setHeader('X-Original', 'initial');
    response.headers = { 'x-ORIGINAL': 'replacement' };

    response.setHeader('X-Original', 'updated');
    await response.send('body');

    expect(response.headers['x-ORIGINAL']).toBe('updated');
    expect(Object.hasOwn(response.headers, 'X-Original')).toBe(false);
    expect(response.toResponse().headers.get('x-original')).toBe('updated');
  });

  it('keeps header reads and nested map updates working after freezing the response object', () => {
    const factory = createWebRequestResponseFactory();
    const request = new Request('https://runtime.test/frozen-response');
    const response = factory.createResponse(request.signal, request);
    response.setHeader('X-Frozen', 'initial');
    Object.freeze(response);

    expect(response.headers['X-Frozen']).toBe('initial');
    response.setHeader('x-frozen', 'updated');

    expect(response.headers['X-Frozen']).toBe('updated');
  });

  it('shares header exposure state through a transparent response proxy', () => {
    const factory = createWebRequestResponseFactory();
    const request = new Request('https://runtime.test/proxied-response');
    const original = factory.createResponse(request.signal, request);
    const response = new Proxy(original, {});
    response.setHeader('X-Proxy', 'initial');
    const headers = response.headers;
    delete headers['X-Proxy'];
    headers['x-proxy'] = 'external';

    response.setHeader('X-PROXY', 'updated');

    expect(original.headers).toBe(headers);
    expect(headers['x-proxy']).toBe('updated');
    expect(Object.hasOwn(headers, 'X-PROXY')).toBe(false);
  });

  it.each([204, 205, 304])('keeps Web header overrides on body-forbidden status %i', async (status) => {
    const factory = createWebRequestResponseFactory();
    const request = new Request('https://runtime.test/body-forbidden');
    const response = factory.createResponse(request.signal, request);
    response.setHeader('X-Frame-Options', 'SAMEORIGIN');
    response.headers['X-Frame-Options'] = 'DENY';
    response.setHeader('x-frame-options', 'custom');
    response.setStatus(status);

    await response.send({ ignored: true });

    const nativeResponse = response.toResponse();
    expect(response.headers['X-Frame-Options']).toBe('custom');
    expect(nativeResponse.headers.get('x-frame-options')).toBe('custom');
    expect(nativeResponse.status).toBe(status);
    expect(nativeResponse.body).toBeNull();
    expect(response.committed).toBe(true);
  });

  it('delivers opted-in multipart parts to dispatch without pre-buffering', async () => {
    const boundary = 'fluo-web-streaming-route';
    const request = new Request('https://runtime.test/uploads', {
      body: `--${boundary}\r\ncontent-disposition: form-data; name="title"\r\n\r\nAda\r\n--${boundary}--\r\n`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      method: 'POST',
    });
    const response = await dispatchWebRequest({
      dispatcher: {
        async dispatch(frameworkRequest: FrameworkRequest, frameworkResponse: FrameworkResponse) {
          expect(request.bodyUsed).toBe(false);
          const parts = frameworkRequest.body as AsyncIterable<{
            kind: string;
            name: string;
            value?: string;
          }>;
          const first = await parts[Symbol.asyncIterator]().next();

          expect(first).toMatchObject({
            done: false,
            value: { kind: 'field', name: 'title', value: 'Ada' },
          });
          await frameworkResponse.send({ streamed: true });
        },
      },
      multipart: { strategy: 'stream' },
      request,
    });

    await expect(response.json()).resolves.toEqual({ streamed: true });
  });

  it('logs the final default status for a manual Web response', async () => {
    // Given
    const records: AccessLogEvent[] = [];

    @Controller('/web-access-log')
    class WebAccessLogController {
      @Get('/')
      async sendManually() {
        await assertRequestContext().response.send({ committed: true });
      }
    }

    const dispatcher = createDispatcher({
      appMiddleware: [createCorrelationMiddleware()],
      handlerMapping: createHandlerMapping([{ controllerToken: WebAccessLogController }]),
      observers: [
        createAccessLogObserver({
          sink: {
            emit(record) {
              records.push(record);
            },
          },
        }),
      ],
      rootContainer: new Container().register(WebAccessLogController),
    });

    // When
    const response = await dispatchWebRequest({
      dispatcher,
      request: new Request('https://runtime.test/web-access-log', {
        headers: { 'x-correlation-id': 'web-correlation-42' },
      }),
    });

    // Then
    expect(response.status).toBe(200);
    expect(records).toContainEqual(
      expect.objectContaining({
        event: 'http.access.finish',
        outcome: 'success',
        requestId: 'web-correlation-42',
        status: 200,
      }),
    );
  });

  it('supports custom response factories without responseReady', async () => {
    type LegacyWebFrameworkResponse = FrameworkResponse & {
      toResponse(): Response;
    };

    const baseFactory = createWebRequestResponseFactory();
    const factory: RequestResponseFactory<Request, AbortSignal | undefined, LegacyWebFrameworkResponse> = {
      createRequest: baseFactory.createRequest,
      createRequestSignal: baseFactory.createRequestSignal,
      createResponse(rawResponse, rawRequest) {
        const response = baseFactory.createResponse(rawResponse, rawRequest);

        return {
          get committed() {
            return response.committed;
          },
          set committed(value) {
            response.committed = value;
          },
          get headers() {
            return response.headers;
          },
          redirect: response.redirect.bind(response),
          send: response.send.bind(response),
          setHeader: response.setHeader.bind(response),
          setStatus: response.setStatus.bind(response),
          toResponse: response.toResponse.bind(response),
        };
      },
      resolveRequestId: baseFactory.resolveRequestId,
      writeErrorResponse(_error, response) {
        return Promise.resolve(response.send(undefined));
      },
    };

    const dispatch = startWebRequestDispatch({
      dispatcher: {
        async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
          await response.send({ compatible: true });
        },
      },
      factory,
      request: new Request('https://runtime.test/legacy-factory'),
    });

    const response = await dispatch.response;

    await expect(response.json()).resolves.toEqual({ compatible: true });
    await expect(dispatch.completion).resolves.toBeUndefined();
  });

  it('exposes Early Hints as unsupported on Web response facades', async () => {
    const response = await dispatchWebRequest({
      dispatcher: {
        async dispatch(_request: FrameworkRequest, frameworkResponse: FrameworkResponse) {
          expect(frameworkResponse.earlyHints).toBeUndefined();
          await frameworkResponse.send({ ok: true });
        },
      },
      request: new Request('https://runtime.test/early-hints'),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it('serializes simple JSON responses while preserving non-JSON response semantics', async () => {
    const responseFor = (path: string) =>
      dispatchWebRequest({
        dispatcher: {
          async dispatch(_request: FrameworkRequest, frameworkResponse: FrameworkResponse) {
            switch (path) {
              case '/object':
                await frameworkResponse.send({ ok: true });
                return;
              case '/array':
                await frameworkResponse.send([{ ok: true }]);
                return;
              case '/string':
                await frameworkResponse.send('plain');
                return;
              case '/bytes':
                await frameworkResponse.send(Uint8Array.from([65, 66]));
                return;
              case '/buffer':
                await frameworkResponse.send(Uint8Array.from([67, 68]).buffer);
                return;
              case '/headers':
                frameworkResponse.setStatus(202);
                frameworkResponse.setHeader('x-contract', 'preserved');
                await frameworkResponse.send({ ok: true });
                return;
              case '/redirect':
                frameworkResponse.redirect(302, '/next');
                return;
              default:
                throw new Error(`Unhandled path ${path}`);
            }
          },
        },
        request: new Request(`https://runtime.test${path}`),
      });

    const objectResponse = await responseFor('/object');
    const arrayResponse = await responseFor('/array');
    const stringResponse = await responseFor('/string');
    const bytesResponse = await responseFor('/bytes');
    const bufferResponse = await responseFor('/buffer');
    const headerResponse = await responseFor('/headers');
    const redirectResponse = await responseFor('/redirect');

    expect(objectResponse.headers.get('content-type')).toContain('application/json');
    await expect(objectResponse.json()).resolves.toEqual({ ok: true });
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
    expect(redirectResponse.headers.get('location')).toBe('/next');
  });

  it('translates Web Request semantics into the framework request contract', async () => {
    const response = await dispatchWebRequest({
      dispatcher: {
        async dispatch(request: FrameworkRequest, frameworkResponse: FrameworkResponse) {
          expect(request.method).toBe('POST');
          expect(request.path).toBe('/hooks/stripe');
          expect(request.url).toBe('/hooks/stripe?tag=one&tag=two');
          expect(request.query).toEqual({ tag: ['one', 'two'] });
          expect(request.cookies).toEqual({ bad: '%E0%A4%A', session: 'abc 123' });
          expect(request.body).toEqual({ provider: 'stripe' });
          expect(Buffer.from(request.rawBody ?? new Uint8Array()).toString('utf8')).toBe('{"provider":"stripe"}');

          frameworkResponse.setStatus(202);
          frameworkResponse.setHeader('x-runtime', 'web');
        },
      },
      rawBody: true,
      request: new Request('https://runtime.test/hooks/stripe?tag=one&tag=two', {
        body: JSON.stringify({ provider: 'stripe' }),
        headers: {
          cookie: 'session=abc%20123; bad=%E0%A4%A',
          'content-type': 'application/json',
          'x-request-id': 'req-web-1',
        },
        method: 'POST',
      }),
    });

    expect(response.status).toBe(202);
    expect(response.headers.get('x-runtime')).toBe('web');
    expect(await response.text()).toBe('');
  });

  it('preserves query decoding semantics for repeated, empty, and plus-separated values', async () => {
    const response = await dispatchWebRequest({
      dispatcher: {
        async dispatch(request: FrameworkRequest, frameworkResponse: FrameworkResponse) {
          expect(request.query).toEqual({
            empty: '',
            encoded: 'hello world',
            flag: '',
            plain: 'ok',
            tag: ['one', 'two'],
          });
          await frameworkResponse.send({ ok: true });
        },
      },
      request: new Request('https://runtime.test/query?tag=one&tag=two&empty=&flag&encoded=hello+world&plain=ok'),
    });

    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it('matches URLSearchParams semantics for malformed percent-encoded query values', async () => {
    const response = await dispatchWebRequest({
      dispatcher: {
        async dispatch(request: FrameworkRequest, frameworkResponse: FrameworkResponse) {
          expect(request.query).toEqual({
            bad: '�%A',
            ok: 'hello world',
          });
          await frameworkResponse.send({ ok: true });
        },
      },
      request: new Request('https://runtime.test/query?bad=%E0%A4%A&ok=hello+world'),
    });

    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it('serializes framework errors into a Web Response', async () => {
    const response = await dispatchWebRequest({
      dispatcher: {
        async dispatch() {
          throw new Error('boom');
        },
      },
      request: new Request('https://runtime.test/errors', {
        headers: {
          'x-request-id': 'req-web-2',
        },
      }),
    });

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Internal server error.',
        requestId: 'req-web-2',
        status: 500,
      },
    });
  });

  it('supports SSE streaming over a native Web Response', async () => {
    const response = await dispatchWebRequest({
      dispatcher: {
        async dispatch(request: FrameworkRequest, frameworkResponse: FrameworkResponse) {
          const stream = new SseResponse({
            container: {} as never,
            metadata: {},
            request,
            requestId: 'req-web-3',
            response: frameworkResponse,
          });

          stream.comment('connected');
          stream.send({ ready: true }, { event: 'ready', id: 'evt-1' });
          stream.close();
        },
      },
      request: new Request('https://runtime.test/events', {
        headers: {
          accept: 'text/event-stream',
        },
      }),
    });

    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(body).toContain('event: ready');
    expect(body).toContain('data: {"ready":true}');
  });

  it('returns an open native SSE Response before dispatch lifecycle completion and closes on cancellation', async () => {
    let resolveSse: (sse: SseResponse) => void = () => undefined;
    const sseCreated = new Promise<SseResponse>((resolve) => {
      resolveSse = resolve;
    });
    let resolveDispatchFinished: () => void = () => undefined;
    const dispatchFinished = new Promise<void>((resolve) => {
      resolveDispatchFinished = resolve;
    });

    const response = await waitForSettlement(
      dispatchWebRequest({
        dispatcher: {
          async dispatch(request: FrameworkRequest, frameworkResponse: FrameworkResponse) {
            const sse = new SseResponse({
              container: {} as never,
              metadata: {},
              request,
              requestId: 'req-web-open-sse',
              response: frameworkResponse,
            });

            sse.send('connected', { event: 'ready' });
            resolveSse(sse);
            await sse.completion;
            resolveDispatchFinished();
          },
        },
        request: new Request('https://runtime.test/open-events', {
          headers: {
            accept: 'text/event-stream',
          },
        }),
      }),
    );
    const sse = await sseCreated;

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    if (!response.body) {
      throw new Error('Expected a native SSE response body.');
    }

    const reader = response.body.getReader();
    await expect(reader.read()).resolves.toMatchObject({
      done: false,
      value: new TextEncoder().encode('event: ready\ndata: connected\n\n'),
    });
    await reader.cancel('client-disconnected');
    await waitForSettlement(dispatchFinished);

    expect(sse.send('ignored-after-cancel')).toBe(false);
  });

  it('rejects oversized streaming request bodies before reading unlimited bytes', async () => {
    let producedChunks = 0;

    const response = await dispatchWebRequest({
      dispatcher: {
        async dispatch() {
          throw new Error('should not dispatch oversized request');
        },
      },
      maxBodySize: 1_000_000,
      request: new Request('https://runtime.test/upload', {
        body: new ReadableStream<Uint8Array>({
          pull(controller) {
            producedChunks += 1;

            if (producedChunks === 1) {
              controller.enqueue(new Uint8Array(600_000));
              return;
            }

            if (producedChunks === 2) {
              controller.enqueue(new Uint8Array(600_000));
              return;
            }

            controller.close();
          },
        }),
        duplex: 'half',
        headers: {
          'content-type': 'text/plain',
        },
        method: 'POST',
      } as RequestInit & { duplex: 'half' }),
    });

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        message: 'Request body exceeds the size limit.',
        status: 413,
      },
    });
    expect(producedChunks).toBeLessThanOrEqual(3);
  });

  it('uses maxBodySize as the Web multipart total-size fallback', async () => {
    const boundary = 'fluo-boundary';
    const body = `--${boundary}\r\ncontent-disposition: form-data; name="name"\r\n\r\nAda Lovelace\r\n--${boundary}--\r\n`;

    const response = await dispatchWebRequest({
      dispatcher: {
        async dispatch() {
          throw new Error('should not dispatch oversized multipart request');
        },
      },
      maxBodySize: 10,
      request: new Request('https://runtime.test/upload', {
        body,
        headers: {
          'content-length': String(Buffer.byteLength(body)),
          'content-type': `multipart/form-data; boundary=${boundary}`,
          'x-request-id': 'req-web-multipart-fallback',
        },
        method: 'POST',
      }),
    });

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        message: 'Multipart body exceeds the maximum size of 10 bytes.',
        requestId: 'req-web-multipart-fallback',
        status: 413,
      },
    });
  });

  it('reuses an injected web factory without sharing request-specific state', async () => {
    const factory = createWebRequestResponseFactory({ rawBody: true });
    const seenBodies: unknown[] = [];
    const seenRawBodies: string[] = [];

    const dispatch = (name: string) =>
      dispatchWebRequest({
        dispatcher: {
          async dispatch(request: FrameworkRequest, frameworkResponse: FrameworkResponse) {
            seenBodies.push(request.body);
            seenRawBodies.push(Buffer.from(request.rawBody ?? new Uint8Array()).toString('utf8'));
            await frameworkResponse.send({ name });
          },
        },
        factory,
        request: new Request('https://runtime.test/reused-factory', {
          body: JSON.stringify({ name }),
          headers: {
            'content-type': 'application/json',
          },
          method: 'POST',
        }),
      });

    const firstResponse = await dispatch('first');
    const secondResponse = await dispatch('second');

    await expect(firstResponse.json()).resolves.toEqual({ name: 'first' });
    await expect(secondResponse.json()).resolves.toEqual({ name: 'second' });
    expect(seenBodies).toEqual([{ name: 'first' }, { name: 'second' }]);
    expect(seenRawBodies).toEqual(['{"name":"first"}', '{"name":"second"}']);
  });

  it('lets an injected web factory own parsing options over dispatch options', async () => {
    const factory = createWebRequestResponseFactory({ rawBody: true });
    let rawBody: Uint8Array | undefined;

    await dispatchWebRequest({
      dispatcher: {
        async dispatch(request: FrameworkRequest, frameworkResponse: FrameworkResponse) {
          rawBody = request.rawBody;
          await frameworkResponse.send({ ok: true });
        },
      },
      factory,
      rawBody: false,
      request: new Request('https://runtime.test/factory-options', {
        body: JSON.stringify({ ok: true }),
        headers: {
          'content-type': 'application/json',
        },
        method: 'POST',
      }),
    });

    expect(Buffer.from(rawBody ?? new Uint8Array()).toString('utf8')).toBe('{"ok":true}');
  });

  it('keeps the original Web request body readable after dispatch materializes JSON bodies', async () => {
    const request = new Request('https://runtime.test/raw-observability', {
      body: JSON.stringify({ ok: true }),
      headers: {
        'content-type': 'application/json',
      },
      method: 'POST',
    });
    let rawBodyUsedDuringDispatch: boolean | undefined;

    const response = await dispatchWebRequest({
      dispatcher: {
        async dispatch(frameworkRequest, frameworkResponse) {
          rawBodyUsedDuringDispatch = (frameworkRequest.raw as Request).bodyUsed;
          await frameworkResponse.send({ ok: frameworkRequest.body });
        },
      },
      request,
    });

    expect(rawBodyUsedDuringDispatch).toBe(false);
    expect(request.bodyUsed).toBe(false);
    await expect(request.json()).resolves.toEqual({ ok: true });
    expect(request.bodyUsed).toBe(true);
    await expect(response.json()).resolves.toEqual({ ok: { ok: true } });
  });
});

describe('createWebFrameworkRequest', () => {
  it('cancels stream parsing through the supplied framework abort signal', async () => {
    const abort = new AbortController();
    let resolveCancelled!: () => void;
    const cancelled = new Promise<void>((resolve) => {
      resolveCancelled = resolve;
    });
    const request = new Request('https://runtime.test/abort', {
      body: new ReadableStream<Uint8Array>({
        cancel() {
          resolveCancelled();
        },
      }),
      duplex: 'half',
      headers: {
        'content-type': 'multipart/form-data; boundary=fluo-web-abort',
      },
      method: 'POST',
    } as RequestInit & { duplex: 'half' });
    const factory = createWebRequestResponseFactory({
      multipart: { strategy: 'stream' },
    });
    const frameworkRequest = await factory.createRequest(request, abort.signal);

    await factory.materializeRequest?.(frameworkRequest);
    const iterator = (frameworkRequest.body as AsyncIterable<unknown>)[Symbol.asyncIterator]();
    const pendingPart = iterator.next();
    const reason = new Error('framework request cancelled');

    abort.abort(reason);

    await expect(pendingPart).rejects.toBe(reason);
    await cancelled;
  });

  it('captures headers at creation, then materializes and memoizes the cloned object lazily', async () => {
    const request = new Request('https://runtime.test/headers', {
      headers: {
        'x-runtime': 'before',
      },
    });

    const frameworkRequest = await createWebFrameworkRequest(request, new AbortController().signal);

    request.headers.set('x-runtime', 'after');
    const firstHeaders = frameworkRequest.headers;
    request.headers.set('x-runtime', 'ignored');
    const secondHeaders = frameworkRequest.headers;

    expect(firstHeaders['x-runtime']).toBe('before');
    expect(secondHeaders).toBe(firstHeaders);
    expect(secondHeaders['x-runtime']).toBe('before');
  });

  it('creates the request shell before materializing body and rawBody while keeping the raw request readable', async () => {
    let pulls = 0;
    const request = new Request('https://runtime.test/body?tag=one', {
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          controller.enqueue(new TextEncoder().encode('{"ok":true}'));
          controller.close();
        },
      }),
      duplex: 'half',
      headers: {
        'content-type': 'application/json',
      },
      method: 'POST',
    } as RequestInit & { duplex: 'half' });
    const originalClone = request.clone.bind(request);
    let cloneCalls = 0;

    Object.defineProperty(request, 'clone', {
      value: () => {
        cloneCalls += 1;
        return originalClone();
      },
    });

    const factory = createWebRequestResponseFactory({ rawBody: true });
    const frameworkRequest = await factory.createRequest(request, new AbortController().signal);

    expect(cloneCalls).toBe(0);
    expect(frameworkRequest.path).toBe('/body');
    expect(frameworkRequest.query).toEqual({ tag: 'one' });
    expect(request.bodyUsed).toBe(false);

    await factory.materializeRequest?.(frameworkRequest);
    await factory.materializeRequest?.(frameworkRequest);

    expect(cloneCalls).toBe(1);
    expect(pulls).toBe(1);
    expect(frameworkRequest.body).toEqual({ ok: true });
    expect(Buffer.from(frameworkRequest.rawBody ?? new Uint8Array()).toString('utf8')).toBe('{"ok":true}');
    expect(request.bodyUsed).toBe(false);
    await expect(request.json()).resolves.toEqual({ ok: true });
  });

  it('skips clone-based body materialization for bodyless requests', async () => {
    const request = new Request('https://runtime.test/empty?tag=one');
    const originalClone = request.clone.bind(request);
    let cloneCalls = 0;

    Object.defineProperty(request, 'clone', {
      value: () => {
        cloneCalls += 1;
        return originalClone();
      },
    });

    const factory = createWebRequestResponseFactory();
    const frameworkRequest = await factory.createRequest(request, new AbortController().signal);

    await factory.materializeRequest?.(frameworkRequest);
    await factory.materializeRequest?.(frameworkRequest);

    expect(cloneCalls).toBe(0);
    expect(frameworkRequest.body).toBeUndefined();
  });

  it('uses creation-time metadata when materializing deferred multipart bodies', async () => {
    const formData = new FormData();
    formData.set('title', 'before');
    const request = new Request('https://runtime.test/upload?tag=one', {
      body: formData,
      method: 'POST',
    });
    const factory = createWebRequestResponseFactory();
    const frameworkRequest = await factory.createRequest(request, new AbortController().signal);

    request.headers.set('content-type', 'text/plain');
    request.headers.set('x-runtime', 'after');

    await factory.materializeRequest?.(frameworkRequest);

    expect(frameworkRequest.body).toEqual({ title: 'before' });
    expect(frameworkRequest.headers['content-type']).toContain('multipart/form-data');
    expect(frameworkRequest.headers['x-runtime']).toBeUndefined();
  });

  it('materializes deferred multipart bodies via a clone so the raw request stays readable', async () => {
    const formData = new FormData();
    formData.set('title', 'before');
    const request = new Request('https://runtime.test/upload', {
      body: formData,
      method: 'POST',
    });
    const originalClone = request.clone.bind(request);
    let cloneCalls = 0;

    Object.defineProperty(request, 'clone', {
      value: () => {
        cloneCalls += 1;
        return originalClone();
      },
    });

    const factory = createWebRequestResponseFactory();
    const frameworkRequest = await factory.createRequest(request, new AbortController().signal);

    await factory.materializeRequest?.(frameworkRequest);

    expect(cloneCalls).toBe(1);
    expect(frameworkRequest.body).toEqual({ title: 'before' });
    expect(request.bodyUsed).toBe(false);

    const rawFormData = await request.formData();

    expect(rawFormData.get('title')).toBe('before');
  });
});

describe('Web multipart consumption boundary', () => {
  it('rejects buffered and streaming double consumption through the public Web adapter surface', async () => {
    const createRequest = () => {
      const form = new FormData();
      form.set('title', 'portable');
      return new Request('https://runtime.test/upload', {
        body: form,
        method: 'POST',
      });
    };
    const streamingFirst = createRequest();
    const streamingParts = parseMultipartStream(streamingFirst);

    await expect(streamingParts.next()).resolves.toMatchObject({
      done: false,
      value: {
        kind: 'field',
        name: 'title',
        value: 'portable',
      },
    });
    await expect(parseMultipart(streamingFirst)).rejects.toThrow('Multipart request body has already been consumed.');

    const bufferedFirst = createRequest();

    await expect(parseMultipart(bufferedFirst)).resolves.toMatchObject({
      fields: { title: 'portable' },
    });
    expect(() => parseMultipartStream(bufferedFirst)).toThrow('Multipart request body has already been consumed.');
  });

  it('marks the public raw request consumed after framework buffered materialization', async () => {
    // Given
    const form = new FormData();
    form.set('title', 'portable');
    const request = new Request('https://runtime.test/upload', {
      body: form,
      method: 'POST',
    });
    const factory = createWebRequestResponseFactory();
    const frameworkRequest = await factory.createRequest(request, new AbortController().signal);

    // When
    await factory.materializeRequest?.(frameworkRequest);

    // Then
    if (!(frameworkRequest.raw instanceof Request)) {
      throw new TypeError('Expected the Web framework raw request.');
    }

    expect(() => parseMultipartStream(frameworkRequest.raw as Request)).toThrow(
      'Multipart request body has already been consumed.',
    );
  });
});

describe('Web multipart and media-type classification', () => {
  const boundary = 'fluo-web-syntax';

  function dispatchBody(contentType: string, body: string, seen: unknown[] = []) {
    return dispatchWebRequest({
      dispatcher: {
        async dispatch(request: FrameworkRequest, frameworkResponse: FrameworkResponse) {
          seen.push(request.body);
          await frameworkResponse.send({ ok: true });
        },
      },
      request: new Request('https://runtime.test/upload', {
        body,
        headers: { 'content-type': contentType },
        method: 'POST',
      }),
    });
  }

  it.each([
    {
      body: `--${boundary}\r\ncontent-disposition: form-data; name="title"\r\n\r\nvalue\r\n--${boundary}--\r\n`,
      contentType: 'multipart/form-data',
      label: 'a missing boundary parameter',
    },
    {
      body: `--${boundary}\r\ncontent-disposition form-data; name="title"\r\n\r\nvalue\r\n--${boundary}--\r\n`,
      contentType: `multipart/form-data; boundary=${boundary}`,
      label: 'an invalid part header',
    },
    {
      body: `--${boundary}\r\ncontent-disposition: form-data; name="title"\r\n\r\nunterminated`,
      contentType: `multipart/form-data; boundary=${boundary}`,
      label: 'a missing closing boundary',
    },
  ])('returns 400 for $label', async ({ body, contentType }) => {
    // Given
    const seen: unknown[] = [];

    // When
    const response = await dispatchBody(contentType, body, seen);

    // Then
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'BAD_REQUEST', status: 400 },
    });
    expect(seen).toEqual([]);
  });

  it('returns 400 for a body-less multipart request before dispatch', async () => {
    // Given
    const seen: unknown[] = [];

    // When
    const response = await dispatchWebRequest({
      dispatcher: {
        async dispatch(request: FrameworkRequest, frameworkResponse: FrameworkResponse) {
          seen.push(request.body);
          await frameworkResponse.send({ ok: true });
        },
      },
      request: new Request('https://runtime.test/upload', {
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
        method: 'POST',
      }),
    });

    // Then
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'BAD_REQUEST', status: 400 },
    });
    expect(seen).toEqual([]);
  });

  it('does not treat a parameter-embedded multipart media type as multipart', async () => {
    // Given
    const seen: unknown[] = [];

    // When
    const response = await dispatchBody('text/plain; x=multipart/form-data', 'plain text', seen);

    // Then
    expect(response.status).toBe(200);
    expect(seen).toEqual(['plain text']);
  });

  it('detects multipart from a case-insensitive primary media type', async () => {
    // Given
    const seen: unknown[] = [];
    const body = `--${boundary}\r\ncontent-disposition: form-data; name="title"\r\n\r\nvalue\r\n--${boundary}--\r\n`;

    // When
    const response = await dispatchBody(`MULTIPART/FORM-DATA; boundary=${boundary}`, body, seen);

    // Then
    expect(response.status).toBe(200);
    expect(seen).toEqual([{ title: 'value' }]);
  });

  it('parses JSON only when the primary media type is application/json', async () => {
    // Given
    const seen: unknown[] = [];

    // When
    const embedded = await dispatchBody('text/plain; x=application/json', '{"a":1}', seen);
    const uppercase = await dispatchBody('APPLICATION/JSON; charset=utf-8', '{"a":1}', seen);

    // Then
    expect(embedded.status).toBe(200);
    expect(uppercase.status).toBe(200);
    expect(seen).toEqual(['{"a":1}', { a: 1 }]);
  });
});
