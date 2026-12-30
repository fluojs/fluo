import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import {
  createStaticAssetsMiddleware,
  type FrameworkRequest,
  type FrameworkResponse,
  type MiddlewareContext,
  type RequestContext,
  type StaticAsset,
  type StaticAssetSource,
} from './index.js';

type RecordedResponse = FrameworkResponse & {
  readonly sentBodies: unknown[];
};

function createRequest(path: string, headers: FrameworkRequest['headers'] = {}, method = 'GET'): FrameworkRequest {
  return {
    body: undefined,
    cookies: {},
    headers,
    method,
    params: {},
    path,
    query: {},
    raw: {},
    url: path,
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

async function invokeStaticMiddleware(
  middleware: ReturnType<typeof createStaticAssetsMiddleware>,
  request: FrameworkRequest,
): Promise<{ readonly next: ReturnType<typeof vi.fn>; readonly response: RecordedResponse }> {
  const response = createResponse();
  const next = vi.fn(async () => undefined);
  const context: MiddlewareContext = {
    request,
    requestContext: {
      container: {} as RequestContext['container'],
      metadata: {},
      request,
      response,
    },
    response,
  };

  await middleware.handle(context, next);
  return { next, response };
}

describe('static asset middleware', () => {
  it('keeps the portable middleware independent from the Node filesystem source package', () => {
    const source = readFileSync(new URL('./static-assets.ts', import.meta.url), 'utf8');

    expect(source).not.toContain('@fluojs/platform-nodejs');
    expect(source).not.toMatch(/from\s+['"]node:/u);
  });

  it.each([
    '/assets/../secret.txt',
    '/assets/%2e%2e/secret.txt',
    '/assets/%2e%2e%2fsecret.txt',
    '/assets/%2e%2e%5csecret.txt',
    '/assets/%00secret.txt',
  ])('does not resolve traversal or malformed path %s', async (path) => {
    const resolve = vi.fn<StaticAssetSource['resolve']>();
    const middleware = createStaticAssetsMiddleware({
      prefix: '/assets',
      source: { resolve },
    });

    const { next, response } = await invokeStaticMiddleware(middleware, createRequest(path));

    expect(resolve).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
    expect(response.committed).toBe(false);
  });

  it('applies index and dotfile policy before resolving the source', async () => {
    const asset: StaticAsset = {
      contentType: 'application/javascript',
      source: Uint8Array.from([0, 1, 2, 3, 4, 5]),
      size: 6,
      validators: {
        etag: { opaqueValue: 'asset-v1', strength: 'strong' },
        lastModified: new Date('2026-01-01T00:00:00Z'),
      },
    };
    const resolve = vi.fn<StaticAssetSource['resolve']>(async (path) => {
      return path === 'docs/index.js' ? asset : undefined;
    });
    const middleware = createStaticAssetsMiddleware({
      cacheControl: 'public, max-age=300',
      index: ['index.js'],
      prefix: '/assets',
      source: { resolve },
    });

    const indexed = await invokeStaticMiddleware(middleware, createRequest('/assets/docs/'));
    const dotfile = await invokeStaticMiddleware(middleware, createRequest('/assets/.env'));

    expect(resolve.mock.calls.map(([path]) => path)).toEqual(['docs/index.js']);
    expect(indexed.response.statusCode).toBe(200);
    expect(indexed.response.headers['Content-Type']).toBe('application/javascript');
    expect(indexed.response.headers['Cache-Control']).toBe('public, max-age=300');
    expect(indexed.response.sentBodies).toEqual([Uint8Array.from([0, 1, 2, 3, 4, 5])]);
    expect(dotfile.next).toHaveBeenCalledOnce();
  });

  it('orders accepted encodings by quality while retaining the identity fallback', async () => {
    const asset: StaticAsset = {
      contentType: 'application/javascript',
      size: 1,
      source: Uint8Array.of(1),
    };
    const resolve = vi.fn<StaticAssetSource['resolve']>(async (_path, context) => {
      expect(context.acceptedEncodings).toEqual(['br', 'identity', 'gzip']);
      return asset;
    });
    const middleware = createStaticAssetsMiddleware({
      prefix: '/assets',
      source: { resolve },
    });

    const { response } = await invokeStaticMiddleware(
      middleware,
      createRequest('/assets/app.js', {
        'accept-encoding': 'gzip;q=0.5, br, *;q=0.25',
      }),
    );

    expect(response.statusCode).toBe(200);
  });

  it.each([
    ['*;q=1, gzip;q=0', ['br', 'identity']],
    ['identity;q=0, br;q=0.4, gzip;q=0.8', ['gzip', 'br']],
    ['*;q=0', []],
    ['br;q=1.0000, gzip;q=banana', ['identity']],
  ])('applies RFC encoding acceptance for %s', async (acceptEncoding, expected) => {
    const resolve = vi.fn<StaticAssetSource['resolve']>(async (_path, context) => {
      expect(context.acceptedEncodings).toEqual(expected);
      return {
        contentType: 'application/javascript',
        size: 1,
        source: Uint8Array.of(1),
      };
    });
    const middleware = createStaticAssetsMiddleware({
      prefix: '/assets',
      source: { resolve },
    });

    await invokeStaticMiddleware(
      middleware,
      createRequest('/assets/app.js', {
        'accept-encoding': acceptEncoding,
      }),
    );
  });

  it('returns an explicit denial for dotfiles while ignore falls through', async () => {
    const resolve = vi.fn<StaticAssetSource['resolve']>();
    const deny = createStaticAssetsMiddleware({
      dotfiles: 'deny',
      prefix: '/assets',
      source: { resolve },
    });
    const ignore = createStaticAssetsMiddleware({
      dotfiles: 'ignore',
      prefix: '/assets',
      source: { resolve },
    });

    const denied = await invokeStaticMiddleware(deny, createRequest('/assets/.env'));
    const ignored = await invokeStaticMiddleware(ignore, createRequest('/assets/.env'));

    expect(denied.next).not.toHaveBeenCalled();
    expect(denied.response.statusCode).toBe(403);
    expect(denied.response.committed).toBe(true);
    expect(ignored.next).toHaveBeenCalledOnce();
    expect(ignored.response.committed).toBe(false);
  });

  it('denies a configured dotfile index without resolving it', async () => {
    const resolve = vi.fn<StaticAssetSource['resolve']>();
    const middleware = createStaticAssetsMiddleware({
      dotfiles: 'deny',
      index: ['.index.html'],
      prefix: '/assets',
      source: { resolve },
    });

    const { next, response } = await invokeStaticMiddleware(middleware, createRequest('/assets/'));

    expect(next).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(403);
  });

  it('returns 406 when an existing static resource has no acceptable representation', async () => {
    const middleware = createStaticAssetsMiddleware({
      prefix: '/assets',
      source: {
        async resolve() {
          return { notAcceptable: true };
        },
      },
    });

    const { next, response } = await invokeStaticMiddleware(middleware, createRequest('/assets/app.js'));

    expect(next).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(406);
    expect(response.committed).toBe(true);
    expect(response.headers).toMatchObject({
      'Content-Length': '0',
      Vary: 'Accept-Encoding',
    });
  });

  it('disposes a selected representation rejected by unacceptable encoding', async () => {
    const dispose = vi.fn(async () => undefined);
    const middleware = createStaticAssetsMiddleware({
      prefix: '/assets',
      source: {
        async resolve() {
          return {
            contentEncoding: 'br',
            contentType: 'application/javascript',
            dispose,
            size: 1,
            source: Uint8Array.of(1),
          };
        },
      },
    });

    const { response } = await invokeStaticMiddleware(
      middleware,
      createRequest('/assets/app.js', {
        'accept-encoding': 'identity',
      }),
    );

    expect(response.statusCode).toBe(406);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('disposes a selected asset after conditional and bodyless responses', async () => {
    const dispose = vi.fn(async () => undefined);
    const middleware = createStaticAssetsMiddleware({
      prefix: '/assets',
      source: {
        async resolve() {
          return {
            contentType: 'application/javascript',
            dispose,
            size: 1,
            source: Uint8Array.of(1),
            validators: { etag: { opaqueValue: 'asset-v1', strength: 'strong' } },
          };
        },
      },
    });

    await invokeStaticMiddleware(
      middleware,
      createRequest('/assets/app.js', {
        'if-none-match': '"asset-v1"',
      }),
    );

    expect(dispose).toHaveBeenCalledOnce();
  });

  it('shares validators, conditional requests, ranges, and HEAD metadata', async () => {
    const asset: StaticAsset = {
      contentType: 'application/javascript',
      source: Uint8Array.from([0, 1, 2, 3, 4, 5]),
      size: 6,
      validators: {
        etag: { opaqueValue: 'asset-v1', strength: 'strong' },
        lastModified: new Date('2026-01-01T00:00:00Z'),
      },
    };
    let openedStreams = 0;
    const streamAsset: StaticAsset = {
      contentType: 'application/javascript',
      source: () => {
        openedStreams += 1;
        return new ReadableStream<Uint8Array>();
      },
      size: 6,
      validators: { etag: { opaqueValue: 'stream-v1', strength: 'strong' } },
    };
    const middleware = createStaticAssetsMiddleware({
      cacheControl: 'public, max-age=300',
      prefix: '/assets',
      source: {
        async resolve(path) {
          return path === 'stream.js' ? streamAsset : asset;
        },
      },
    });

    const range = await invokeStaticMiddleware(
      middleware,
      createRequest('/assets/app.js', {
        'if-range': '"asset-v1"',
        range: 'bytes=2-4',
      }),
    );
    const notModified = await invokeStaticMiddleware(
      middleware,
      createRequest('/assets/app.js', {
        'if-none-match': '"asset-v1"',
      }),
    );
    const head = await invokeStaticMiddleware(
      middleware,
      createRequest(
        '/assets/stream.js',
        {
          range: 'bytes=2-4',
        },
        'HEAD',
      ),
    );

    expect(range.response.statusCode).toBe(206);
    expect(range.response.headers).toMatchObject({
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=300',
      'Content-Length': '3',
      'Content-Range': 'bytes 2-4/6',
      'Content-Type': 'application/javascript',
      ETag: '"asset-v1"',
      'Last-Modified': 'Thu, 01 Jan 2026 00:00:00 GMT',
    });
    expect(range.response.sentBodies).toEqual([Uint8Array.from([2, 3, 4])]);
    expect(notModified.response.statusCode).toBe(304);
    expect(notModified.response.headers).toMatchObject({
      'Cache-Control': 'public, max-age=300',
      ETag: '"asset-v1"',
      'Last-Modified': 'Thu, 01 Jan 2026 00:00:00 GMT',
    });
    expect(notModified.response.sentBodies).toEqual([undefined]);
    expect(head.response.statusCode).toBe(200);
    expect(head.response.headers).toMatchObject({
      'Content-Length': '6',
      ETag: '"stream-v1"',
    });
    expect(head.response.sentBodies).toEqual([undefined]);
    expect(head.response.headers['Content-Range']).toBeUndefined();
    expect(openedStreams).toBe(0);
  });

  it.each(['bytes=2-4', 'bytes=9-', 'items=2-4', 'bytes=0-999999999999999999999'])(
    'HEAD static asset with %s keeps full framing without opening its source',
    async (range) => {
      let opened = 0;
      let disposed = 0;
      const middleware = createStaticAssetsMiddleware({
        source: {
          resolve() {
            return {
              contentType: 'application/octet-stream',
              size: 6,
              source: () => {
                opened += 1;
                return new ReadableStream<Uint8Array>();
              },
              dispose() {
                disposed += 1;
              },
            };
          },
        },
      });

      const { response } = await invokeStaticMiddleware(middleware, createRequest('/asset', { range }, 'HEAD'));

      expect(response.statusCode).toBe(200);
      expect(response.headers['Content-Length']).toBe('6');
      expect(response.headers['Content-Range']).toBeUndefined();
      expect(response.sentBodies).toEqual([undefined]);
      expect(opened).toBe(0);
      expect(disposed).toBe(1);
    },
  );

  it.each(['bytes=0-999999999999999999999', 'bytes=-999999999999999999999'])(
    'GET static encoded asset with %s clamps to selected bytes',
    async (range) => {
      const bytes = Uint8Array.from([0, 1, 2, 3, 4, 5]);
      const middleware = createStaticAssetsMiddleware({
        source: {
          resolve() {
            return {
              contentEncoding: 'gzip',
              contentType: 'application/javascript',
              size: 6,
              source: bytes,
              validators: { etag: { opaqueValue: 'gzip-v1', strength: 'strong' } },
            };
          },
        },
      });

      const { response } = await invokeStaticMiddleware(
        middleware,
        createRequest('/asset', {
          'accept-encoding': 'gzip',
          range,
        }),
      );

      expect(response.statusCode).toBe(206);
      expect(response.headers['Content-Range']).toBe('bytes 0-5/6');
      expect(response.headers['Content-Length']).toBe('6');
      expect(response.headers['Content-Encoding']).toBe('gzip');
      expect(response.headers.ETag).toBe('"gzip-v1"');
      expect(response.sentBodies).toEqual([bytes]);
    },
  );
});
