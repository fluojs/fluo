import { setImmediate } from 'node:timers/promises';

import { Container } from '@fluojs/di';
import { describe, expect, it, vi } from 'vitest';

import {
  Controller,
  createByteRangeResponse,
  createDispatcher,
  createHandlerMapping,
  Get,
  Head,
  HttpCode,
  Post,
  Produces,
  Route,
  type RequestContext,
  type FrameworkRequest,
  type FrameworkResponse,
  type FrameworkResponseStream,
} from '../index.js';

type RecordedResponse = FrameworkResponse & {
  readonly sentBodies: unknown[];
};

function createRequest(headers: FrameworkRequest['headers'] = {}, method = 'GET'): FrameworkRequest {
  return {
    body: undefined,
    cookies: {},
    headers,
    method,
    params: {},
    path: '/assets/logo',
    query: {},
    raw: {},
    url: '/assets/logo',
  };
}

function createResponse(): RecordedResponse {
  const sentBodies: unknown[] = [];

  return {
    committed: false,
    headers: {},
    redirect(status, location) {
      this.setStatus(status);
      this.setHeader('Location', location);
      this.committed = true;
    },
    send(body) {
      sentBodies.push(body);
      this.committed = true;
    },
    sentBodies,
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

describe('single byte range response', () => {
  describe.each(['bytes', 'buffer', 'writer', 'stream'] as const)('%s representation', (source) => {
    const bytes = Uint8Array.from([0, 1, 2, 3, 4, 5]);

    function createAssetDispatcher(status?: number, handlerStatus?: number) {
      let factoryCalls = 0;
      const value = () => {
        if (source === 'bytes') {
          return bytes;
        }
        if (source === 'buffer') {
          return bytes.buffer;
        }
        return createByteRangeResponse(
          source === 'writer'
            ? bytes
            : () => {
                factoryCalls += 1;
                return new ReadableStream<Uint8Array>({
                  start(controller) {
                    controller.enqueue(bytes);
                    controller.close();
                  },
                });
              },
          { size: 6 },
        );
      };

      @Controller('/assets')
      class AssetController {
        @Get('/logo')
        @HttpCode(status ?? 200)
        getLogo(_input: unknown, context: RequestContext) {
          if (handlerStatus !== undefined) {
            context.response.setStatus(handlerStatus);
          }
          return value();
        }

        @Get('/handler')
        handlerLogo(_input: unknown, context: RequestContext) {
          context.response.setStatus(handlerStatus ?? 200);
          return value();
        }

        @Head('/logo')
        headLogo() {
          return value();
        }
      }

      return {
        dispatcher: createDispatcher({
          handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
          rootContainer: new Container().register(AssetController),
        }),
        factoryCalls: () => factoryCalls,
      };
    }

    it.each(['bytes=2-4', 'bytes=9-', 'items=2-4', 'bytes=0-999999999999999999999'])(
      'HEAD with %s returns full metadata without opening a stream',
      async (range) => {
        const { dispatcher, factoryCalls } = createAssetDispatcher();
        const response = createStreamingResponse();

        await dispatcher.dispatch(createRequest({ range }, 'HEAD'), response);

        expect(response.statusCode).toBe(200);
        expect(response.headers['Content-Length']).toBe('6');
        expect(response.headers['Content-Range']).toBeUndefined();
        expect(response.sentBodies).toEqual([undefined]);
        expect(response.stream.chunks).toEqual([]);
        expect(factoryCalls()).toBe(0);
      },
    );

    it.each(['bytes=0-999999999999999999999', 'bytes=-999999999999999999999', 'bytes=000-0005'])(
      'GET with %s selects the full six-byte interval',
      async (range) => {
        const { dispatcher } = createAssetDispatcher();
        const response = createStreamingResponse();

        await dispatcher.dispatch(createRequest({ range }), response);

        expect(response.statusCode).toBe(206);
        expect(response.headers['Content-Range']).toBe('bytes 0-5/6');
        expect(response.headers['Content-Length']).toBe('6');
        expect(source === 'stream' ? response.stream.chunks : response.sentBodies).toEqual([bytes]);
      },
    );

    it.each([201, 202, 203, 403])('GET with effective route status %s ignores every range', async (status) => {
      for (const range of ['bytes=2-4', 'bytes=9-']) {
        const { dispatcher } = createAssetDispatcher(status);
        const response = createStreamingResponse();

        await dispatcher.dispatch(createRequest({ range }), response);

        expect(response.statusCode).toBe(status);
        expect(response.headers['Content-Range']).toBeUndefined();
        expect(source === 'stream' ? response.stream.chunks : response.sentBodies).toEqual([bytes]);
      }
    });

    it.each(['bytes=2-4', 'bytes=9-'])('GET with handler status 403 ignores %s', async (range) => {
      const { dispatcher } = createAssetDispatcher(undefined, 403);
      const response = createStreamingResponse();

      await dispatcher.dispatch(
        {
          ...createRequest({ range }),
          path: '/assets/handler',
          url: '/assets/handler',
        },
        response,
      );

      expect(response.statusCode).toBe(403);
      expect(response.headers['Content-Range']).toBeUndefined();
      expect(source === 'stream' ? response.stream.chunks : response.sentBodies).toEqual([bytes]);
    });

    it.each([204, 205, 304])('GET with bodyless status %s never opens a stream', async (status) => {
      const { dispatcher, factoryCalls } = createAssetDispatcher(status);
      const response = createStreamingResponse();

      await dispatcher.dispatch(createRequest({ range: 'bytes=2-4' }), response);

      expect(response.statusCode).toBe(status);
      expect(response.headers['Content-Range']).toBeUndefined();
      expect(response.headers['Content-Length']).toBeUndefined();
      expect(response.sentBodies).toEqual([undefined]);
      expect(factoryCalls()).toBe(0);
    });

    it.each(['bytes=999999999999999999999-', 'bytes=5-4', 'bytes=-0'])(
      'GET with %s remains bodyless and unsatisfiable',
      async (range) => {
        const { dispatcher, factoryCalls } = createAssetDispatcher();
        const response = createStreamingResponse();

        await dispatcher.dispatch(createRequest({ range }), response);

        expect(response.statusCode).toBe(416);
        expect(response.headers['Content-Range']).toBe('bytes */6');
        expect(response.headers['Content-Length']).toBe('0');
        expect(response.sentBodies).toEqual([undefined]);
        expect(factoryCalls()).toBe(0);
      },
    );

    it('GET with route status 200 takes precedence over handler status 403', async () => {
      const { dispatcher } = createAssetDispatcher(200, 403);
      const response = createStreamingResponse();

      await dispatcher.dispatch(createRequest({ range: 'bytes=2-4' }), response);

      expect(response.statusCode).toBe(206);
      expect(response.headers['Content-Range']).toBe('bytes 2-4/6');
    });
  });

  it('writes a satisfiable byte range from a byte representation', async () => {
    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest({ range: 'bytes=2-4' }), response);

    expect(response.statusCode).toBe(206);
    expect(response.headers['Accept-Ranges']).toBe('bytes');
    expect(response.headers['Content-Range']).toBe('bytes 2-4/6');
    expect(response.headers['Content-Length']).toBe('3');
    expect(response.sentBodies).toEqual([Uint8Array.from([2, 3, 4])]);
  });

  it('writes a satisfiable byte range from an ArrayBuffer representation', async () => {
    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]).buffer;
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest({ range: 'bytes=2-4' }), response);

    expect(response.statusCode).toBe(206);
    expect(response.headers['Content-Range']).toBe('bytes 2-4/6');
    expect(response.headers['Content-Length']).toBe('3');
    expect(response.sentBodies).toEqual([Uint8Array.from([2, 3, 4])]);
  });

  it.each([
    ['absent', undefined, 200, undefined, undefined, Uint8Array.from([0, 1, 2, 3, 4, 5])],
    ['malformed', 'items=2-4', 200, undefined, undefined, Uint8Array.from([0, 1, 2, 3, 4, 5])],
    ['multiple', 'bytes=0-1,3-4', 200, undefined, undefined, Uint8Array.from([0, 1, 2, 3, 4, 5])],
    ['suffix', 'bytes=-2', 206, 'bytes 4-5/6', '2', Uint8Array.from([4, 5])],
    ['open-ended', 'bytes=3-', 206, 'bytes 3-5/6', '3', Uint8Array.from([3, 4, 5])],
  ])('handles a %s range deterministically', async (_label, range, status, contentRange, contentLength, body) => {
    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest(range ? { range } : {}), response);

    expect(response.statusCode).toBe(status);
    expect(response.headers['Accept-Ranges']).toBe(contentRange ? 'bytes' : undefined);
    expect(response.headers['Content-Range']).toBe(contentRange);
    expect(response.headers['Content-Length']).toBe(contentLength);
    expect(response.sentBodies).toEqual([body]);
  });

  it('writes a bodyless 416 response for an unsatisfiable range', async () => {
    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest({ range: 'bytes=9-12' }), response);

    expect(response.statusCode).toBe(416);
    expect(response.headers['Accept-Ranges']).toBe('bytes');
    expect(response.headers['Content-Range']).toBe('bytes */6');
    expect(response.headers['Content-Length']).toBe('0');
    expect(response.sentBodies).toEqual([undefined]);
  });

  it('writes 416 before opening an unsatisfiable streamed representation', async () => {
    let factoryCalls = 0;

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(
          () => {
            factoryCalls += 1;
            return new ReadableStream<Uint8Array>();
          },
          { size: 6 },
        );
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest({ range: 'bytes=9-' }), response);

    expect(factoryCalls).toBe(0);
    expect(response.statusCode).toBe(416);
    expect(response.headers['Content-Range']).toBe('bytes */6');
  });

  it.each(['missing', 'throwing'] as const)(
    'observes rejected reader cancellation without blocking a %s stream capability',
    async (capability) => {
      const cancellationFailure = new Error('reader cancellation failed');
      const cancellationLockStates: boolean[] = [];
      const cancel = vi.fn(() =>
        Promise.reject(cancellationFailure).finally(() => {
          cancellationLockStates.push(source.locked);
        }),
      );
      const source = new ReadableStream<Uint8Array>({ cancel });

      @Controller('/assets')
      class AssetController {
        @Get('/logo')
        getLogo() {
          return createByteRangeResponse(source, { size: 6 });
        }
      }

      const dispatcher = createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
        rootContainer: new Container().register(AssetController),
      });
      const response = createResponse();

      Object.defineProperty(response, 'stream', {
        get() {
          if (capability === 'throwing') {
            throw new Error('stream capability failed');
          }

          return undefined;
        },
      });

      await dispatcher.dispatch(createRequest({ range: 'bytes=2-4' }), response);

      expect(cancel).toHaveBeenCalledOnce();
      expect(cancellationLockStates).toEqual([false]);
      expect(source.locked).toBe(false);
      expect(response.statusCode).toBe(500);
      expect(response.headers['Accept-Ranges']).toBeUndefined();
      expect(response.headers['Content-Range']).toBeUndefined();
    },
  );

  it('uses the complete representation when If-Range does not match', async () => {
    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }
    }

    const dispatcher = createDispatcher({
      conditionalRequest: {
        resolve() {
          return {
            exists: true,
            validators: { etag: { opaqueValue: 'logo-v1', strength: 'strong' } },
          };
        },
      },
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest({
        'if-range': '"logo-v2"',
        range: 'bytes=2-4',
      }),
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers.ETag).toBe('"logo-v1"');
    expect(response.headers['Content-Range']).toBeUndefined();
    expect(response.sentBodies).toEqual([Uint8Array.from([0, 1, 2, 3, 4, 5])]);
  });

  it.each([
    ['a matching strong entity tag', { 'if-range': '"logo-v1"', range: 'bytes=2-4' }, 206],
    ['a weak entity tag', { 'if-range': 'W/"logo-v1"', range: 'bytes=2-4' }, 200],
    ['an exactly matching HTTP date', { 'if-range': 'Fri, 02 Jan 2026 00:00:00 GMT', range: 'bytes=2-4' }, 206],
    ['an exactly matching RFC 850 date', { 'if-range': 'Friday, 02-Jan-26 00:00:00 GMT', range: 'bytes=2-4' }, 206],
    ['an exactly matching asctime date', { 'if-range': 'Fri Jan  2 00:00:00 2026', range: 'bytes=2-4' }, 206],
    ['a stale HTTP date', { 'if-range': 'Thu, 01 Jan 2026 00:00:00 GMT', range: 'bytes=2-4' }, 200],
    ['a newer different HTTP date', { 'if-range': 'Sat, 03 Jan 2026 00:00:00 GMT', range: 'bytes=2-4' }, 200],
    ['a one-second-newer HTTP date', { 'if-range': 'Fri, 02 Jan 2026 00:00:01 GMT', range: 'bytes=2-4' }, 200],
    ['a malformed HTTP date', { 'if-range': 'Sat, 03 Jan 2026', range: 'bytes=2-4' }, 200],
    ['an absent', { range: 'bytes=2-4' }, 206],
  ])('applies a range only for %s If-Range validator', async (_label, headers, expectedStatus) => {
    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }
    }

    const dispatcher = createDispatcher({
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
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest(headers), response);

    expect(response.statusCode).toBe(expectedStatus);
    expect(response.sentBodies).toEqual([
      expectedStatus === 206 ? Uint8Array.from([2, 3, 4]) : Uint8Array.from([0, 1, 2, 3, 4, 5]),
    ]);
  });

  describe.each(['bytes', 'buffer', 'writer', 'stream'] as const)(
    '%s representation with an If-Range date',
    (source) => {
      const bytes = Uint8Array.from([0, 1, 2, 3, 4, 5]);

      function createDatedDispatcher() {
        let factoryCalls = 0;
        const value = () => {
          if (source === 'bytes') {
            return bytes;
          }
          if (source === 'buffer') {
            return bytes.slice().buffer;
          }
          return createByteRangeResponse(
            source === 'writer'
              ? bytes
              : () => {
                  factoryCalls += 1;
                  return new ReadableStream<Uint8Array>({
                    start(controller) {
                      controller.enqueue(bytes);
                      controller.close();
                    },
                  });
                },
            { size: 6 },
          );
        };

        @Controller('/assets')
        class AssetController {
          @Get('/logo')
          getLogo() {
            return value();
          }

          @Head('/logo')
          headLogo() {
            return value();
          }
        }

        return {
          dispatcher: createDispatcher({
            conditionalRequest: {
              resolve() {
                return {
                  exists: true,
                  validators: {
                    etag: { opaqueValue: 'logo-v1', strength: 'strong' },
                    lastModified: new Date('2026-01-02T00:00:00.750Z'),
                  },
                };
              },
            },
            handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
            rootContainer: new Container().register(AssetController),
          }),
          factoryCalls: () => factoryCalls,
        };
      }

      function writtenBytes(response: ReturnType<typeof createStreamingResponse>): number[] {
        const chunks =
          source === 'stream' ? response.stream.chunks : (response.sentBodies as (ArrayBuffer | Uint8Array)[]);
        return chunks.flatMap((chunk) => Array.from(new Uint8Array(chunk)));
      }

      it.each([
        ['Sat, 03 Jan 2026 00:00:00 GMT'],
        ['Fri, 02 Jan 2026 00:00:01 GMT'],
        ['Thu, 01 Jan 2026 00:00:00 GMT'],
      ])('GET with non-matching If-Range %s returns the complete representation', async (ifRange) => {
        const { dispatcher } = createDatedDispatcher();
        const response = createStreamingResponse();

        await dispatcher.dispatch(createRequest({ 'if-range': ifRange, range: 'bytes=2-4' }), response);

        expect(response.statusCode).toBe(200);
        expect(response.headers['Content-Range']).toBeUndefined();
        expect(response.headers['Last-Modified']).toBe('Fri, 02 Jan 2026 00:00:00 GMT');
        expect(writtenBytes(response)).toEqual([0, 1, 2, 3, 4, 5]);
      });

      it('GET with an If-Range date equal at second precision returns the partial range', async () => {
        const { dispatcher } = createDatedDispatcher();
        const response = createStreamingResponse();

        await dispatcher.dispatch(
          createRequest({
            'if-range': 'Fri, 02 Jan 2026 00:00:00 GMT',
            range: 'bytes=2-4',
          }),
          response,
        );

        expect(response.statusCode).toBe(206);
        expect(response.headers['Content-Range']).toBe('bytes 2-4/6');
        expect(response.headers['Content-Length']).toBe('3');
        expect(writtenBytes(response)).toEqual([2, 3, 4]);
      });

      it('HEAD with a newer If-Range date keeps full metadata without opening a stream', async () => {
        const { dispatcher, factoryCalls } = createDatedDispatcher();
        const response = createStreamingResponse();

        await dispatcher.dispatch(
          createRequest(
            {
              'if-range': 'Sat, 03 Jan 2026 00:00:00 GMT',
              range: 'bytes=2-4',
            },
            'HEAD',
          ),
          response,
        );

        expect(response.statusCode).toBe(200);
        expect(response.headers['Content-Length']).toBe('6');
        expect(response.headers['Content-Range']).toBeUndefined();
        expect(response.sentBodies).toEqual([undefined]);
        expect(response.stream.chunks).toEqual([]);
        expect(factoryCalls()).toBe(0);
      });

      it('GET with a passing newer If-Unmodified-Since still rejects a newer If-Range date', async () => {
        const { dispatcher } = createDatedDispatcher();
        const response = createStreamingResponse();

        await dispatcher.dispatch(
          createRequest({
            'if-range': 'Sat, 03 Jan 2026 00:00:00 GMT',
            'if-unmodified-since': 'Sat, 03 Jan 2026 00:00:00 GMT',
            range: 'bytes=2-4',
          }),
          response,
        );

        expect(response.statusCode).toBe(200);
        expect(response.headers['Content-Range']).toBeUndefined();
        expect(writtenBytes(response)).toEqual([0, 1, 2, 3, 4, 5]);
      });
    },
  );

  it.each([
    ['Fri, 02 Jan 2026 00:00:00 GMT', 206, [2, 3, 4]],
    ['Sat, 03 Jan 2026 00:00:00 GMT', 200, [0, 1, 2, 3, 4, 5]],
  ] as const)('applies the If-Range date %s through a byte passthrough formatter', async (ifRange, status, body) => {
    @Controller('/assets')
    class AssetController {
      @Produces('application/octet-stream')
      @Get('/logo')
      getLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }
    }

    const dispatcher = createDispatcher({
      conditionalRequest: {
        resolve() {
          return {
            exists: true,
            validators: { lastModified: new Date('2026-01-02T00:00:00Z') },
          };
        },
      },
      contentNegotiation: {
        formatters: [
          {
            format(value) {
              return JSON.stringify(value);
            },
            mediaType: 'application/json',
          },
          {
            format(value) {
              if (!(value instanceof Uint8Array)) {
                throw new Error('Expected the passthrough formatter to receive a Uint8Array.');
              }

              return value;
            },
            mediaType: 'application/octet-stream',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest({ 'if-range': ifRange, range: 'bytes=2-4' }), response);

    expect(response.statusCode).toBe(status);
    expect(response.headers['Content-Range']).toBe(status === 206 ? 'bytes 2-4/6' : undefined);
    expect(response.sentBodies).toEqual([Uint8Array.from(body)]);
  });

  it('runs conditional validation before evaluating a range', async () => {
    let handlerCalls = 0;

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        handlerCalls += 1;
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }
    }

    const dispatcher = createDispatcher({
      conditionalRequest: {
        resolve() {
          return {
            exists: true,
            validators: { etag: { opaqueValue: 'logo-v1', strength: 'strong' } },
          };
        },
      },
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest({
        'if-none-match': '"logo-v1"',
        range: 'bytes=2-4',
      }),
      response,
    );

    expect(response.statusCode).toBe(304);
    expect(response.headers['Content-Range']).toBeUndefined();
    expect(handlerCalls).toBe(0);
  });

  it('ignores Range for unsafe and custom methods across byte response paths', async () => {
    @Controller('/assets')
    class AssetController {
      @Post('/plain')
      postPlainLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }

      @Post('/stream')
      postStreamLogo() {
        return createByteRangeResponse(Uint8Array.from([0, 1, 2, 3, 4, 5]));
      }

      @Route('PURGE', '/stream')
      purgeStreamLogo() {
        return createByteRangeResponse(Uint8Array.from([0, 1, 2, 3, 4, 5]));
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const rangeHeaders = { range: 'bytes=2-4' };
    const plainResponse = createResponse();
    const postResponse = createResponse();
    const purgeResponse = createResponse();

    await dispatcher.dispatch(
      {
        ...createRequest(rangeHeaders, 'POST'),
        path: '/assets/plain',
        url: '/assets/plain',
      },
      plainResponse,
    );
    await dispatcher.dispatch(
      {
        ...createRequest(rangeHeaders, 'POST'),
        path: '/assets/stream',
        url: '/assets/stream',
      },
      postResponse,
    );
    await dispatcher.dispatch(
      {
        ...createRequest(rangeHeaders, 'PURGE'),
        path: '/assets/stream',
        url: '/assets/stream',
      },
      purgeResponse,
    );

    expect(plainResponse.statusCode).toBe(201);
    expect(plainResponse.headers['Content-Range']).toBeUndefined();
    expect(plainResponse.sentBodies).toEqual([Uint8Array.from([0, 1, 2, 3, 4, 5])]);
    expect(postResponse.statusCode).toBe(201);
    expect(postResponse.headers['Content-Range']).toBeUndefined();
    expect(postResponse.headers['Content-Length']).toBe('6');
    expect(postResponse.sentBodies).toEqual([Uint8Array.from([0, 1, 2, 3, 4, 5])]);
    expect(purgeResponse.statusCode).toBe(200);
    expect(purgeResponse.headers['Content-Range']).toBeUndefined();
    expect(purgeResponse.headers['Content-Length']).toBe('6');
    expect(purgeResponse.sentBodies).toEqual([Uint8Array.from([0, 1, 2, 3, 4, 5])]);
  });

  it.each([
    [
      'a throwing stream factory',
      () => {
        throw new Error('stream factory failed');
      },
    ],
    [
      'an invalid stream factory result',
      () => {
        const stream = new ReadableStream<Uint8Array>();
        Object.defineProperty(stream, 'getReader', { value: undefined });
        return stream;
      },
    ],
  ])('writes a clean 500 before range framing for %s', async (_label, source) => {
    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(source, { size: 6 });
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest({ range: 'bytes=2-4' }), response);

    expect(response.statusCode).toBe(500);
    expect(response.headers['Accept-Ranges']).toBeUndefined();
    expect(response.headers['Content-Range']).toBeUndefined();
    expect(response.headers['Content-Length']).toBeUndefined();
  });

  it('writes a clean 500 before range framing when stream writing is unavailable', async () => {
    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(() => new ReadableStream<Uint8Array>(), { size: 6 });
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest({ range: 'bytes=2-4' }), response);

    expect(response.statusCode).toBe(500);
    expect(response.headers['Accept-Ranges']).toBeUndefined();
    expect(response.headers['Content-Range']).toBeUndefined();
    expect(response.headers['Content-Length']).toBeUndefined();
  });

  it('keeps full HEAD metadata without opening the body stream while GET selects a range', async () => {
    let streamPulls = 0;

    function createStream() {
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          streamPulls += 1;

          if (streamPulls % 2 === 1) {
            controller.enqueue(Uint8Array.from([0, 1, 2]));
            return;
          }

          controller.enqueue(Uint8Array.from([3, 4, 5]));
          controller.close();
        },
      });
    }

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(createStream, { size: 6 });
      }

      @Head('/logo')
      headLogo() {
        return createByteRangeResponse(createStream, { size: 6 });
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const getResponse = createStreamingResponse();
    const headResponse = createStreamingResponse();

    await dispatcher.dispatch(createRequest({ range: 'bytes=2-4' }), getResponse);
    const pullsAfterGet = streamPulls;
    await dispatcher.dispatch(
      {
        ...createRequest({ range: 'bytes=2-4' }),
        method: 'HEAD',
      },
      headResponse,
    );

    expect(getResponse.statusCode).toBe(206);
    expect(getResponse.stream.chunks).toEqual([Uint8Array.from([2]), Uint8Array.from([3, 4])]);
    expect(headResponse.statusCode).toBe(200);
    expect(headResponse.headers['Content-Length']).toBe('6');
    expect(headResponse.headers['Content-Range']).toBeUndefined();
    expect(headResponse.sentBodies).toEqual([undefined]);
    expect(headResponse.stream.chunks).toEqual([]);
    expect(streamPulls).toBe(pullsAfterGet);
  });

  it('does not advertise the raw byte length on HEAD when a formatter changes the representation', async () => {
    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return Uint8Array.from([1, 2]);
      }

      @Head('/logo')
      headLogo() {
        return Uint8Array.from([1, 2]);
      }
    }

    const dispatcher = createDispatcher({
      contentNegotiation: {
        formatters: [
          {
            format(body) {
              return JSON.stringify(body);
            },
            mediaType: 'application/json',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const getResponse = createResponse();
    const headResponse = createResponse();

    await dispatcher.dispatch(createRequest({ accept: 'application/json' }), getResponse);
    await dispatcher.dispatch(createRequest({ accept: 'application/json' }, 'HEAD'), headResponse);

    expect(getResponse.sentBodies).toEqual(['{"0":1,"1":2}']);
    expect(headResponse.statusCode).toBe(200);
    expect(headResponse.headers['Content-Type']).toBe(getResponse.headers['Content-Type']);
    expect(headResponse.headers['Content-Length']).toBe(getResponse.headers['Content-Length']);
    expect(headResponse.headers['Content-Length']).not.toBe('2');
    expect(headResponse.sentBodies).toEqual([undefined]);
  });

  it('keeps the full byte Content-Length on HEAD when the selected formatter passes bytes through', async () => {
    @Controller('/assets')
    class AssetController {
      @Produces('application/octet-stream')
      @Head('/logo')
      headLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }
    }

    const dispatcher = createDispatcher({
      contentNegotiation: {
        formatters: [
          {
            format(body) {
              return JSON.stringify(body);
            },
            mediaType: 'application/json',
          },
          {
            format(body) {
              if (!(body instanceof Uint8Array)) {
                throw new Error('Expected the passthrough formatter to receive a Uint8Array.');
              }

              return body;
            },
            mediaType: 'application/octet-stream',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest({ range: 'bytes=2-4' }, 'HEAD'), response);

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('application/octet-stream');
    expect(response.headers['Content-Length']).toBe('6');
    expect(response.headers['Content-Range']).toBeUndefined();
    expect(response.sentBodies).toEqual([undefined]);
  });

  it('does not write a canonical error after incremental range streaming starts', async () => {
    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(
          () =>
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(Uint8Array.from([0, 1, 2]));
              },
            }),
          { size: 6 },
        );
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createStreamingResponse();
    let writeCalls = 0;
    response.stream.write = () => {
      writeCalls += 1;
      throw new Error('stream write failed');
    };

    await dispatcher.dispatch(createRequest({ range: 'bytes=0-2' }), response);

    expect(writeCalls).toBe(1);
    expect(response.committed).toBe(true);
    expect(response.statusCode).toBe(206);
    expect(response.headers['Content-Range']).toBe('bytes 0-2/6');
    expect(response.sentBodies).toEqual([]);
    expect(response.stream.closed).toBe(true);
  });

  it('unlocks the source and sends a 500 before pending cancellation settles after header setup fails', async () => {
    const headerFailure = new Error('range header failed');
    const cancellation = createDeferred<void>();
    const cancel = vi.fn(() => cancellation.promise);
    const source = new ReadableStream<Uint8Array>({ cancel });

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(source, { size: 6 });
      }
    }

    const onError = vi.fn();
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      onError,
      rootContainer: new Container().register(AssetController),
    });
    const response = createStreamingResponse();
    const setHeader = response.setHeader.bind(response);
    response.setHeader = (name, value) => {
      if (name === 'Accept-Ranges') {
        throw headerFailure;
      }

      setHeader(name, value);
    };

    const dispatch = dispatcher.dispatch(createRequest({ range: 'bytes=2-4' }), response);
    try {
      const settled = await Promise.race([dispatch.then(() => true), setImmediate(false)]);

      expect(settled).toBe(true);
      expect(response.statusCode).toBe(500);
      expect(response.sentBodies).toHaveLength(1);
      expect(source.locked).toBe(false);
      expect(cancel).toHaveBeenCalledOnce();
      expect(onError).toHaveBeenCalledOnce();
      expect(onError.mock.calls[0]?.[0]).toBe(headerFailure);
    } finally {
      cancellation.resolve();
      await dispatch;
    }
  });

  it('removes the registered close listener and preserves the listener setup error after commit', async () => {
    const listenerFailure = new Error('error listener registration failed');
    const cancel = vi.fn();
    const source = new ReadableStream<Uint8Array>({ cancel });

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(source, { size: 6 });
      }
    }

    const onError = vi.fn();
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      onError,
      rootContainer: new Container().register(AssetController),
    });
    const response = createStreamingResponse();
    const removeCloseListener = vi.fn(() => {
      throw new Error('close listener removal failed');
    });
    response.stream.onClose = () => removeCloseListener;
    response.stream.onError = () => {
      throw listenerFailure;
    };
    const signal = new AbortController().signal;
    const removeAbortListener = vi.spyOn(signal, 'removeEventListener');

    await dispatcher.dispatch({ ...createRequest({ range: 'bytes=2-4' }), signal }, response);

    expect(removeCloseListener).toHaveBeenCalledOnce();
    expect(removeAbortListener).not.toHaveBeenCalled();
    expect(source.locked).toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]?.[0]).toBe(listenerFailure);
    expect(response.committed).toBe(true);
    expect(response.statusCode).toBe(206);
    expect(response.sentBodies).toEqual([]);
    expect(response.stream.chunks).toEqual([]);
    expect(response.stream.closed).toBe(false);
  });

  it.each(['request signal', 'response close'] as const)(
    'settles despite never-settling stream cancellation when %s aborts the response',
    async (cancellationSurface) => {
      const abortController = new AbortController();
      const cancellationStarted = createDeferred<void>();
      let cancelCalls = 0;

      @Controller('/assets')
      class AssetController {
        @Get('/logo')
        getLogo() {
          return createByteRangeResponse(
            () =>
              new ReadableStream<Uint8Array>({
                cancel() {
                  cancelCalls += 1;
                  cancellationStarted.resolve();
                  return new Promise<void>(() => {});
                },
                start(controller) {
                  controller.enqueue(Uint8Array.from([0, 1, 2]));
                },
              }),
            { size: 6 },
          );
        }
      }

      const dispatcher = createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
        rootContainer: new Container().register(AssetController),
      });
      const response = createStreamingResponse();
      const drain = createBlockedDrain(response);
      const dispatch = dispatcher.dispatch(
        {
          ...createRequest({ range: 'bytes=0-5' }),
          signal: abortController.signal,
        },
        response,
      );

      await drain.started.promise;

      if (cancellationSurface === 'request signal') {
        abortController.abort();
      } else {
        drain.close();
      }

      await cancellationStarted.promise;
      await expect(dispatch).resolves.toBeUndefined();

      expect(cancelCalls).toBe(1);
      expect(response.stream.chunks).toEqual([Uint8Array.from([0, 1, 2])]);
      expect(response.stream.closed).toBe(true);
    },
  );

  it('absorbs source cancellation rejection after request abort', async () => {
    const abortController = new AbortController();
    const cancellationStarted = createDeferred<void>();
    const cancellationFailure = new Error('source cancellation failed');

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(
          () =>
            new ReadableStream<Uint8Array>({
              cancel() {
                cancellationStarted.resolve();
                return Promise.reject(cancellationFailure);
              },
              start(controller) {
                controller.enqueue(Uint8Array.from([0, 1, 2]));
              },
            }),
          { size: 6 },
        );
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createStreamingResponse();
    const drain = createBlockedDrain(response);
    const dispatch = dispatcher.dispatch(
      {
        ...createRequest({ range: 'bytes=0-5' }),
        signal: abortController.signal,
      },
      response,
    );

    await drain.started.promise;
    abortController.abort();
    await cancellationStarted.promise;

    await expect(dispatch).resolves.toBeUndefined();
    expect(response.stream.closed).toBe(true);
  });

  it('cancels a blocked byte stream through isAborted without an AbortSignal', async () => {
    let isAborted = false;
    let cancelCalls = 0;

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(
          () =>
            new ReadableStream<Uint8Array>({
              cancel() {
                cancelCalls += 1;
              },
              start(controller) {
                controller.enqueue(Uint8Array.from([0, 1, 2]));
              },
            }),
          { size: 6 },
        );
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createStreamingResponse();
    const originalWrite = response.stream.write.bind(response.stream);
    response.stream.write = (chunk) => {
      const accepted = originalWrite(chunk);
      isAborted = true;
      return accepted;
    };

    await expect(
      dispatcher.dispatch(
        {
          ...createRequest({ range: 'bytes=0-5' }),
          isAborted: () => isAborted,
        },
        response,
      ),
    ).resolves.toBeUndefined();

    expect(cancelCalls).toBe(1);
    expect(response.stream.chunks).toEqual([Uint8Array.from([0, 1, 2])]);
    expect(response.stream.closed).toBe(true);
  });

  it('cancels a stream when the request aborts after the first range chunk', async () => {
    const abortController = new AbortController();
    let cancelCalls = 0;

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(
          () =>
            new ReadableStream<Uint8Array>({
              cancel() {
                cancelCalls += 1;
              },
              pull(controller) {
                controller.enqueue(Uint8Array.from([0, 1, 2]));
              },
            }),
          { size: 6 },
        );
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createStreamingResponse();
    const originalWrite = response.stream.write.bind(response.stream);
    response.stream.write = (chunk) => {
      const accepted = originalWrite(chunk);
      abortController.abort();
      return accepted;
    };

    await dispatcher.dispatch(
      {
        ...createRequest({ range: 'bytes=0-5' }),
        signal: abortController.signal,
      },
      response,
    );

    expect(response.stream.chunks).toEqual([Uint8Array.from([0, 1, 2])]);
    expect(cancelCalls).toBe(1);
    expect(response.sentBodies).toEqual([]);
  });

  it('settles a completed range response when source cancellation never settles', async () => {
    let cancelCalls = 0;

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(
          () =>
            new ReadableStream<Uint8Array>({
              cancel() {
                cancelCalls += 1;
                return new Promise<void>(() => {});
              },
              start(controller) {
                controller.enqueue(Uint8Array.from([0, 1, 2]));
              },
            }),
          { size: 3 },
        );
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createStreamingResponse();

    await expect(dispatcher.dispatch(createRequest(), response)).resolves.toBeUndefined();

    expect(cancelCalls).toBe(1);
    expect(response.stream.chunks).toEqual([Uint8Array.from([0, 1, 2])]);
    expect(response.stream.closed).toBe(true);
  });

  it('preserves an undefined transport error as a transport failure occurrence', async () => {
    let cancelCalls = 0;
    let errorListener: ((error: unknown) => void) | undefined;

    @Controller('/assets')
    class AssetController {
      @Get('/logo')
      getLogo() {
        return createByteRangeResponse(
          () =>
            new ReadableStream<Uint8Array>({
              cancel() {
                cancelCalls += 1;
                return new Promise<void>(() => {});
              },
              start(controller) {
                controller.enqueue(Uint8Array.of(1));
              },
            }),
          { size: 1 },
        );
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AssetController }]),
      rootContainer: new Container().register(AssetController),
    });
    const response = createStreamingResponse();
    const originalWrite = response.stream.write.bind(response.stream);
    response.stream.onError = (listener) => {
      errorListener = listener;
      return () => {
        errorListener = undefined;
      };
    };
    response.stream.write = (chunk) => {
      const accepted = originalWrite(chunk);
      errorListener?.(undefined);
      return accepted;
    };

    await expect(dispatcher.dispatch(createRequest(), response)).resolves.toBeUndefined();

    expect(cancelCalls).toBe(1);
    expect(response.stream.closed).toBe(false);
  });
});

type RecordedStream = FrameworkResponseStream & {
  readonly chunks: Uint8Array[];
};

function createDeferred<T>() {
  let reject: (reason?: unknown) => void = () => {};
  let resolve: (value: T | PromiseLike<T>) => void = () => {};
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, reject, resolve };
}

function createStreamingResponse(): RecordedResponse & { readonly stream: RecordedStream } {
  const response = createResponse();
  const chunks: Uint8Array[] = [];
  let closed = false;

  const stream: RecordedStream = {
    get closed() {
      return closed;
    },
    chunks,
    close() {
      closed = true;
    },
    write(chunk) {
      chunks.push(chunk instanceof Uint8Array ? chunk : new TextEncoder().encode(chunk));
      return true;
    },
  };

  return { ...response, stream };
}

function createBlockedDrain(response: RecordedResponse & { readonly stream: RecordedStream }) {
  const started = createDeferred<void>();
  const drain = createDeferred<void>();
  const originalWrite = response.stream.write.bind(response.stream);
  let closeListener: (() => void) | undefined;

  response.stream.onClose = (listener) => {
    closeListener = listener;
    return () => {
      closeListener = undefined;
    };
  };
  response.stream.waitForDrain = () => {
    started.resolve();
    return drain.promise;
  };
  response.stream.write = (chunk) => {
    originalWrite(chunk);
    return false;
  };

  return {
    close() {
      closeListener?.();
    },
    started,
  };
}
