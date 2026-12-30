import {
  Controller,
  createByteRangeResponse,
  type ContentNegotiationOptions,
  Get,
  Head,
  HttpCode,
  Post,
  Produces,
  Query,
  type ConditionalRequestOptions,
  type RequestContext,
  Route,
  SseResponse,
} from '@fluojs/http';
import { defineModule, type ModuleType } from '@fluojs/runtime';
import { assertWebHttpErrorRepresentationAbortPortability } from './error-representation-abort-portability.js';
import {
  assertWebHttpErrorRepresentationPortability,
  type WebHttpErrorRepresentationBootstrapOptions,
} from './error-representation-portability.js';
import { assertPortableResponseCookies, createResponseCookiePortabilityModule } from './response-cookie-portability.js';

export type { WebHttpErrorRepresentationBootstrapOptions } from './error-representation-portability.js';

type WebRuntimePortabilityAppLike = {
  close(): Promise<void>;
  dispatch(request: Request): Promise<Response>;
};

/**
 * Describes the web runtime http adapter portability harness options contract.
 */
export interface WebRuntimeHttpAdapterPortabilityHarnessOptions<
  TBootstrapOptions extends object,
  TApp extends WebRuntimePortabilityAppLike = WebRuntimePortabilityAppLike,
> {
  bootstrap: (rootModule: ModuleType, options: TBootstrapOptions) => Promise<TApp>;
  /** Adapts the shared error-representation fixture fields to this runtime's bootstrap options. */
  createErrorRepresentationBootstrapOptions?: (
    options: WebHttpErrorRepresentationBootstrapOptions,
  ) => TBootstrapOptions;
  /** Adapts shared conditional-request policy options to one web runtime bootstrap API. */
  createConditionalRequestBootstrapOptions?: (options: {
    readonly conditionalRequest: ConditionalRequestOptions;
    readonly contentNegotiation: ContentNegotiationOptions;
    readonly cors: false;
  }) => TBootstrapOptions;
  name: string;
}

function decodeUtf8(input: Uint8Array | undefined): string {
  return new TextDecoder().decode(input ?? new Uint8Array());
}

async function runWithCleanup(
  app: WebRuntimePortabilityAppLike,
  adapterName: string,
  assertion: () => Promise<void>,
): Promise<void> {
  let hasAssertionError = false;
  let assertionError: unknown;

  try {
    await assertion();
  } catch (error) {
    hasAssertionError = true;
    assertionError = error;
  }

  try {
    await app.close();
  } catch (cleanupError) {
    if (hasAssertionError) {
      throw new AggregateError(
        [assertionError, cleanupError],
        `${adapterName} adapter portability assertion failed and app.close() also failed during harness cleanup.`,
      );
    }

    throw new AggregateError(
      [cleanupError],
      `${adapterName} adapter app.close() failed during portability harness cleanup.`,
    );
  }

  if (hasAssertionError) {
    throw assertionError;
  }
}

/**
 * Represents the web runtime http adapter portability harness.
 */
export class WebRuntimeHttpAdapterPortabilityHarness<
  TBootstrapOptions extends object,
  TApp extends WebRuntimePortabilityAppLike = WebRuntimePortabilityAppLike,
> {
  /** Creates a web-runtime HTTP adapter portability harness with the provided options. */
  static create<
    TBootstrapOptions extends object,
    TApp extends WebRuntimePortabilityAppLike = WebRuntimePortabilityAppLike,
  >(
    options: WebRuntimeHttpAdapterPortabilityHarnessOptions<TBootstrapOptions, TApp>,
  ): WebRuntimeHttpAdapterPortabilityHarness<TBootstrapOptions, TApp> {
    return new WebRuntimeHttpAdapterPortabilityHarness(options);
  }

  constructor(private readonly options: WebRuntimeHttpAdapterPortabilityHarnessOptions<TBootstrapOptions, TApp>) {}

  /** Verifies JSON, HTML, HEAD, 406, and committed error-response portability. */
  async assertSupportsHttpErrorRepresentations(): Promise<void> {
    const createBootstrapOptions = this.options.createErrorRepresentationBootstrapOptions;
    if (createBootstrapOptions === undefined) {
      throw new Error(
        `${this.options.name} adapter portability harness requires createErrorRepresentationBootstrapOptions.`,
      );
    }

    await assertWebHttpErrorRepresentationPortability({
      bootstrap: this.options.bootstrap,
      createBootstrapOptions,
      name: this.options.name,
    });
  }

  /** Verifies request abort propagation without an HTML or JSON fallback commit. */
  async assertDoesNotCommitAbortedHttpErrorRepresentations(): Promise<void> {
    const createBootstrapOptions = this.options.createErrorRepresentationBootstrapOptions;
    if (createBootstrapOptions === undefined) {
      throw new Error(
        `${this.options.name} adapter portability harness requires createErrorRepresentationBootstrapOptions.`,
      );
    }

    await assertWebHttpErrorRepresentationAbortPortability({
      bootstrap: this.options.bootstrap,
      createBootstrapOptions,
      name: this.options.name,
    });
  }

  /** Verifies ordered, non-folded portable response cookies through Web Response headers. */
  async assertSupportsPortableResponseCookies(): Promise<void> {
    const app = await this.options.bootstrap(createResponseCookiePortabilityModule(), {
      cors: false,
    } as TBootstrapOptions);

    await runWithCleanup(app, this.options.name, async () => {
      assertPortableResponseCookies(
        await app.dispatch(new Request('https://runtime.test/response-cookies')),
        this.options.name,
      );
    });
  }

  /** Verifies 304/412 metadata and body suppression through fetch-style adapters. */
  async assertSupportsConditionalRequests(): Promise<void> {
    const createBootstrapOptions = this.options.createConditionalRequestBootstrapOptions;
    if (createBootstrapOptions === undefined) {
      throw new Error(
        `${this.options.name} adapter portability harness requires createConditionalRequestBootstrapOptions.`,
      );
    }

    @Controller('/validators')
    class ValidatorsController {
      @Produces('application/json')
      @Get('/resource')
      getResource() {
        return { id: 'resource' };
      }

      @Produces('application/json')
      @Head('/resource')
      headResource() {
        return { id: 'resource' };
      }

      @Post('/resource')
      updateResource() {
        return { id: 'resource' };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [ValidatorsController] });

    const app = await this.options.bootstrap(
      AppModule,
      createBootstrapOptions({
        conditionalRequest: {
          resolve() {
            return {
              exists: true,
              validators: {
                etag: { opaqueValue: 'resource-v1', strength: 'strong' },
                lastModified: new Date('2026-01-01T00:00:00.750Z'),
              },
            };
          },
        },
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
        cors: false,
      }),
    );

    await runWithCleanup(app, this.options.name, async () => {
      const [notModified, preconditionFailed, head] = await Promise.all([
        app.dispatch(
          new Request('https://runtime.test/validators/resource', {
            headers: { 'if-none-match': '"resource-v1"' },
          }),
        ),
        app.dispatch(
          new Request('https://runtime.test/validators/resource', {
            headers: { 'if-match': '"different-resource"' },
            method: 'POST',
          }),
        ),
        app.dispatch(
          new Request('https://runtime.test/validators/resource', {
            headers: { 'if-none-match': '"resource-v1"' },
            method: 'HEAD',
          }),
        ),
      ]);

      if (
        notModified.status !== 304 ||
        preconditionFailed.status !== 412 ||
        (await notModified.text()) !== '' ||
        (await preconditionFailed.text()) !== '' ||
        (await head.text()) !== '' ||
        notModified.headers.get('etag') !== '"resource-v1"' ||
        notModified.headers.get('last-modified') !== 'Thu, 01 Jan 2026 00:00:00 GMT' ||
        notModified.headers.get('vary') !== 'Accept' ||
        preconditionFailed.headers.get('etag') !== '"resource-v1"' ||
        preconditionFailed.headers.get('last-modified') !== 'Thu, 01 Jan 2026 00:00:00 GMT' ||
        head.status !== 304 ||
        head.headers.get('etag') !== '"resource-v1"' ||
        head.headers.get('last-modified') !== 'Thu, 01 Jan 2026 00:00:00 GMT' ||
        head.headers.get('vary') !== 'Accept'
      ) {
        throw new Error(`${this.options.name} adapter changed conditional request response semantics.`);
      }
    });
  }

  /**
   * Verifies GET-only, effective-200 byte ranges through fetch dispatch.
   *
   * @returns A promise that resolves when range, status, and full HEAD framing assertions pass.
   */
  async assertSupportsSingleByteRanges(): Promise<void> {
    const createBootstrapOptions = this.options.createConditionalRequestBootstrapOptions;
    if (createBootstrapOptions === undefined) {
      throw new Error(
        `${this.options.name} adapter portability harness requires createConditionalRequestBootstrapOptions.`,
      );
    }

    @Controller('/assets')
    class AssetController {
      @Produces('application/octet-stream')
      @Get('/logo')
      getLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }

      @Produces('application/octet-stream')
      @Head('/logo')
      headLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }

      @Produces('application/octet-stream')
      @Post('/logo')
      postLogo() {
        return Uint8Array.from([0, 1, 2, 3, 4, 5]);
      }

      @Get('/writer')
      writerLogo() {
        return createByteRangeResponse(this.getLogo());
      }

      @Head('/stream')
      headStream() {
        return createByteRangeResponse(
          () => {
            throw new Error('HEAD must not open a byte stream.');
          },
          { size: 6 },
        );
      }

      @HttpCode(403)
      @Get('/denied')
      deniedLogo() {
        return createByteRangeResponse(this.getLogo());
      }

      @Produces('application/octet-stream')
      @Get('/handler-status')
      handlerStatusLogo(_input: undefined, context: RequestContext) {
        context.response.setStatus(403);
        return this.getLogo();
      }

      @Produces('application/octet-stream')
      @Get('/buffer')
      bufferLogo() {
        return createLogoArrayBuffer();
      }

      @Produces('application/octet-stream')
      @HttpCode(403)
      @Get('/buffer-denied')
      deniedBufferLogo() {
        return createLogoArrayBuffer();
      }

      @Get('/stream')
      streamLogo() {
        return createByteRangeResponse(() => createChunkedLogoStream(), { size: 6 });
      }

      @HttpCode(403)
      @Get('/stream-denied')
      deniedStreamLogo() {
        return createByteRangeResponse(() => createChunkedLogoStream(), { size: 6 });
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [AssetController] });

    const app = await this.options.bootstrap(
      AppModule,
      createBootstrapOptions({
        conditionalRequest: {
          resolve() {
            return {
              exists: true,
              validators: {
                etag: { opaqueValue: 'asset-v1', strength: 'strong' },
                lastModified: new Date('2026-01-01T00:00:00.750Z'),
              },
            };
          },
        },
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
                  throw new Error('Expected byte-range formatter to receive a Uint8Array.');
                }

                return body;
              },
              mediaType: 'application/octet-stream',
            },
          ],
        },
        cors: false,
      }),
    );

    await runWithCleanup(app, this.options.name, async () => {
      const [
        bounded,
        suffix,
        openEnded,
        malformed,
        multiple,
        unsatisfiable,
        head,
        post,
        matchingEtag,
        nonmatchingEtag,
        matchingDate,
        nonmatchingDate,
      ] = await Promise.all([
        app.dispatch(new Request('https://runtime.test/assets/logo', { headers: { range: 'bytes=2-4' } })),
        app.dispatch(new Request('https://runtime.test/assets/logo', { headers: { range: 'bytes=-2' } })),
        app.dispatch(new Request('https://runtime.test/assets/logo', { headers: { range: 'bytes=3-' } })),
        app.dispatch(new Request('https://runtime.test/assets/logo', { headers: { range: 'items=2-4' } })),
        app.dispatch(new Request('https://runtime.test/assets/logo', { headers: { range: 'bytes=0-1,3-4' } })),
        app.dispatch(new Request('https://runtime.test/assets/logo', { headers: { range: 'bytes=9-' } })),
        app.dispatch(
          new Request('https://runtime.test/assets/logo', {
            headers: { range: 'bytes=2-4' },
            method: 'HEAD',
          }),
        ),
        app.dispatch(
          new Request('https://runtime.test/assets/logo', {
            headers: { range: 'bytes=2-4' },
            method: 'POST',
          }),
        ),
        app.dispatch(
          new Request('https://runtime.test/assets/logo', {
            headers: { 'if-range': '"asset-v1"', range: 'bytes=2-4' },
          }),
        ),
        app.dispatch(
          new Request('https://runtime.test/assets/logo', {
            headers: { 'if-range': '"different-asset"', range: 'bytes=2-4' },
          }),
        ),
        app.dispatch(
          new Request('https://runtime.test/assets/logo', {
            headers: { 'if-range': 'Thu, 01 Jan 2026 00:00:00 GMT', range: 'bytes=2-4' },
          }),
        ),
        app.dispatch(
          new Request('https://runtime.test/assets/logo', {
            headers: { 'if-range': 'Wed, 31 Dec 2025 23:59:59 GMT', range: 'bytes=2-4' },
          }),
        ),
      ]);
      const [
        boundedBytes,
        suffixBytes,
        openEndedBytes,
        malformedBytes,
        multipleBytes,
        unsatisfiableBody,
        headBody,
        postBytes,
        matchingEtagBytes,
        nonmatchingEtagBytes,
        matchingDateBytes,
        nonmatchingDateBytes,
      ] = await Promise.all([
        bounded.bytes(),
        suffix.bytes(),
        openEnded.bytes(),
        malformed.bytes(),
        multiple.bytes(),
        unsatisfiable.text(),
        head.text(),
        post.bytes(),
        matchingEtag.bytes(),
        nonmatchingEtag.bytes(),
        matchingDate.bytes(),
        nonmatchingDate.bytes(),
      ]);

      if (
        bounded.status !== 206 ||
        suffix.status !== 206 ||
        openEnded.status !== 206 ||
        malformed.status !== 200 ||
        multiple.status !== 200 ||
        unsatisfiable.status !== 416 ||
        head.status !== 200 ||
        post.status !== 201 ||
        matchingEtag.status !== 206 ||
        nonmatchingEtag.status !== 200 ||
        matchingDate.status !== 206 ||
        nonmatchingDate.status !== 200 ||
        bounded.headers.get('accept-ranges') !== 'bytes' ||
        bounded.headers.get('content-range') !== 'bytes 2-4/6' ||
        bounded.headers.get('content-length') !== '3' ||
        suffix.headers.get('content-range') !== 'bytes 4-5/6' ||
        openEnded.headers.get('content-range') !== 'bytes 3-5/6' ||
        openEnded.headers.get('content-length') !== '3' ||
        unsatisfiable.headers.get('accept-ranges') !== 'bytes' ||
        unsatisfiable.headers.get('content-range') !== 'bytes */6' ||
        unsatisfiable.headers.get('content-length') !== '0' ||
        unsatisfiableBody !== '' ||
        head.headers.get('content-range') !== null ||
        head.headers.get('content-length') !== '6' ||
        headBody !== '' ||
        matchingEtag.headers.get('content-range') !== 'bytes 2-4/6' ||
        matchingEtag.headers.get('etag') !== '"asset-v1"' ||
        matchingDate.headers.get('content-range') !== 'bytes 2-4/6' ||
        matchingDate.headers.get('last-modified') !== 'Thu, 01 Jan 2026 00:00:00 GMT' ||
        !sameBytes(boundedBytes, Uint8Array.from([2, 3, 4])) ||
        !sameBytes(suffixBytes, Uint8Array.from([4, 5])) ||
        !sameBytes(openEndedBytes, Uint8Array.from([3, 4, 5])) ||
        !sameBytes(malformedBytes, Uint8Array.from([0, 1, 2, 3, 4, 5])) ||
        !sameBytes(multipleBytes, Uint8Array.from([0, 1, 2, 3, 4, 5])) ||
        !sameBytes(postBytes, Uint8Array.from([0, 1, 2, 3, 4, 5])) ||
        !sameBytes(matchingEtagBytes, Uint8Array.from([2, 3, 4])) ||
        !sameBytes(nonmatchingEtagBytes, Uint8Array.from([0, 1, 2, 3, 4, 5])) ||
        !sameBytes(matchingDateBytes, Uint8Array.from([2, 3, 4])) ||
        !sameBytes(nonmatchingDateBytes, Uint8Array.from([0, 1, 2, 3, 4, 5]))
      ) {
        throw new Error(`${this.options.name} adapter changed single byte-range or If-Range response semantics.`);
      }

      for (const range of ['bytes=2-4', 'bytes=9-', 'items=2-4', 'bytes=0-999999999999999999999']) {
        for (const path of ['logo', 'stream']) {
          const response = await app.dispatch(
            new Request(`https://runtime.test/assets/${path}`, {
              method: 'HEAD',
              headers: { range },
            }),
          );
          if (
            response.status !== 200 ||
            response.headers.get('content-length') !== '6' ||
            response.headers.has('content-range') ||
            (await response.text()) !== ''
          ) {
            throw new Error(`${this.options.name} adapter changed full HEAD framing for ${range}.`);
          }
        }
      }
      for (const path of [
        'logo',
        'writer',
        'buffer',
        'stream',
        'denied',
        'handler-status',
        'buffer-denied',
        'stream-denied',
      ]) {
        for (const range of [
          'bytes=2-4',
          'bytes=0-999999999999999999999',
          'bytes=-999999999999999999999',
          'bytes=9-',
        ]) {
          const response = await app.dispatch(
            new Request(`https://runtime.test/assets/${path}`, { headers: { range } }),
          );
          const denied = path === 'denied' || path === 'handler-status' || path.endsWith('-denied');
          const unsatisfiable = !denied && range === 'bytes=9-';
          const bounded = !denied && range === 'bytes=2-4';
          const expectedBody = unsatisfiable
            ? new Uint8Array()
            : bounded
              ? Uint8Array.from([2, 3, 4])
              : Uint8Array.from([0, 1, 2, 3, 4, 5]);
          const expectedRange = denied ? null : unsatisfiable ? 'bytes */6' : bounded ? 'bytes 2-4/6' : 'bytes 0-5/6';
          const body = await response.bytes();
          if (
            response.status !== (denied ? 403 : unsatisfiable ? 416 : 206) ||
            response.headers.get('content-range') !== expectedRange ||
            response.headers.get('content-length') !== String(expectedBody.byteLength) ||
            !sameBytes(body, expectedBody)
          ) {
            throw new Error(
              `${this.options.name} adapter changed effective status or range semantics for ${path} with ${range}.`,
            );
          }
        }
      }
    });
  }

  async assertPreservesQueryArraysAndDecoding(): Promise<void> {
    @Controller('/query')
    class QueryController {
      @Get('/')
      readQuery(_input: undefined, context: RequestContext) {
        return context.request.query;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [QueryController],
    });

    const app = await this.options.bootstrap(AppModule, {
      cors: false,
    } as TBootstrapOptions);

    await runWithCleanup(app, this.options.name, async () => {
      const response = await app.dispatch(
        new Request('https://runtime.test/query?tag=one&tag=two&encoded=hello+world&flag&bad=%E0%A4%A'),
      );

      if (response.status !== 200) {
        throw new Error(`${this.options.name} adapter changed query response status semantics.`);
      }

      const body = await response.json();
      if (
        typeof body !== 'object' ||
        body === null ||
        (body as Record<string, unknown>).bad !== '�%A' ||
        (body as Record<string, unknown>).encoded !== 'hello world' ||
        !Array.isArray((body as Record<string, unknown>).tag) ||
        JSON.stringify((body as Record<string, unknown>).tag) !== JSON.stringify(['one', 'two'])
      ) {
        throw new Error(`${this.options.name} adapter changed query decoding semantics.`);
      }
    });
  }

  /** Verifies `QUERY` and extension-method execution through the runtime's fetch dispatch seam. */
  async assertSupportsCustomHttpRouteMethods(): Promise<void> {
    @Controller('/custom-methods')
    class CustomMethodController {
      @Query('/query')
      query(_input: undefined, context: RequestContext) {
        return { body: context.request.body, method: context.request.method };
      }

      @Route('PURGE', '/purge')
      purge(_input: undefined, context: RequestContext) {
        return { body: context.request.body, method: context.request.method };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [CustomMethodController],
    });

    const app = await this.options.bootstrap(AppModule, {
      cors: false,
    } as TBootstrapOptions);

    await runWithCleanup(app, this.options.name, async () => {
      for (const method of ['QUERY', 'PURGE']) {
        const response = await app.dispatch(
          new Request(`https://runtime.test/custom-methods/${method.toLowerCase()}`, {
            body: JSON.stringify({ value: method.toLowerCase() }),
            headers: { 'content-type': 'application/json' },
            method,
          }),
        );

        if (response.status !== 200) {
          throw new Error(
            `${this.options.name} adapter changed ${method} response status semantics: received ${String(response.status)}.`,
          );
        }

        const body = await response.json();
        if (
          JSON.stringify(body) !==
          JSON.stringify({
            body: { value: method.toLowerCase() },
            method,
          })
        ) {
          throw new Error(`${this.options.name} adapter changed ${method} method or body semantics.`);
        }
      }
    });
  }

  async assertPreservesMalformedCookieValues(): Promise<void> {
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

    const app = await this.options.bootstrap(AppModule, {
      cors: false,
    } as TBootstrapOptions);

    await runWithCleanup(app, this.options.name, async () => {
      const response = await app.dispatch(
        new Request('https://runtime.test/cookies', {
          headers: {
            cookie: 'good=hello%20world; bad=%E0%A4%A',
          },
        }),
      );

      if (response.status !== 200) {
        throw new Error(
          `${this.options.name} adapter changed malformed-cookie handling: expected 200 but received ${String(response.status)}.`,
        );
      }

      const body = await response.json();
      if (
        typeof body !== 'object' ||
        body === null ||
        !('bad' in body) ||
        !('good' in body) ||
        (body as Record<string, unknown>).bad !== '%E0%A4%A' ||
        (body as Record<string, unknown>).good !== 'hello world' ||
        Object.keys(body as Record<string, unknown>).length !== 2
      ) {
        throw new Error(`${this.options.name} adapter changed malformed-cookie normalization.`);
      }
    });
  }

  async assertPreservesRawBodyForJsonAndText(): Promise<void> {
    @Controller('/webhooks')
    class WebhookController {
      @Post('/json')
      handleJson(_input: undefined, context: RequestContext) {
        return {
          parsed: context.request.body,
          raw: decodeUtf8(context.request.rawBody),
        };
      }

      @Post('/text')
      handleText(_input: undefined, context: RequestContext) {
        return {
          parsed: context.request.body,
          raw: decodeUtf8(context.request.rawBody),
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [WebhookController],
    });

    const app = await this.options.bootstrap(AppModule, {
      cors: false,
      rawBody: true,
    } as TBootstrapOptions);

    await runWithCleanup(app, this.options.name, async () => {
      const [jsonResponse, textResponse] = await Promise.all([
        app.dispatch(
          new Request('https://runtime.test/webhooks/json', {
            body: JSON.stringify({ provider: 'stripe' }),
            headers: { 'content-type': 'application/json' },
            method: 'POST',
          }),
        ),
        app.dispatch(
          new Request('https://runtime.test/webhooks/text', {
            body: 'ping=1',
            headers: { 'content-type': 'text/plain; charset=utf-8' },
            method: 'POST',
          }),
        ),
      ]);

      if (jsonResponse.status !== 201 || textResponse.status !== 201) {
        throw new Error(`${this.options.name} adapter changed rawBody response status semantics.`);
      }

      const [jsonBody, textBody] = await Promise.all([jsonResponse.json(), textResponse.json()]);

      if (
        JSON.stringify(jsonBody) !==
        JSON.stringify({
          parsed: { provider: 'stripe' },
          raw: '{"provider":"stripe"}',
        })
      ) {
        throw new Error(`${this.options.name} adapter changed JSON rawBody semantics.`);
      }

      if (JSON.stringify(textBody) !== JSON.stringify({ parsed: 'ping=1', raw: 'ping=1' })) {
        throw new Error(`${this.options.name} adapter changed text rawBody semantics.`);
      }
    });
  }

  /**
   * Asserts that byte-sensitive request bodies preserve their exact raw bytes.
   */
  async assertPreservesExactRawBodyBytesForByteSensitivePayloads(): Promise<void> {
    @Controller('/webhooks')
    class WebhookController {
      @Post('/bytes')
      handleBytes(_input: undefined, context: RequestContext) {
        return {
          rawBytes: Array.from(context.request.rawBody ?? new Uint8Array()),
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [WebhookController],
    });

    const app = await this.options.bootstrap(AppModule, {
      cors: false,
      rawBody: true,
    } as TBootstrapOptions);

    await runWithCleanup(app, this.options.name, async () => {
      const payload = Uint8Array.from([0xe9, 0x41]);
      const response = await app.dispatch(
        new Request('https://runtime.test/webhooks/bytes', {
          body: payload,
          headers: { 'content-type': 'application/octet-stream' },
          method: 'POST',
        }),
      );

      if (response.status !== 201) {
        throw new Error(`${this.options.name} adapter changed byte-sensitive rawBody response status semantics.`);
      }

      const body = await response.json();
      if (JSON.stringify(body) !== JSON.stringify({ rawBytes: Array.from(payload) })) {
        throw new Error(`${this.options.name} adapter changed exact-byte rawBody semantics.`);
      }
    });
  }

  async assertExcludesRawBodyForMultipart(): Promise<void> {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload(_input: undefined, context: RequestContext) {
        return {
          body: context.request.body,
          fileCount: context.request.files?.length ?? 0,
          hasRawBody: context.request.rawBody !== undefined,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UploadController],
    });

    const app = await this.options.bootstrap(AppModule, {
      cors: false,
      rawBody: true,
    } as TBootstrapOptions);

    await runWithCleanup(app, this.options.name, async () => {
      const form = new FormData();
      form.set('name', 'Ada');
      form.set('payload', new Blob(['hello'], { type: 'text/plain' }), 'payload.txt');

      const response = await app.dispatch(
        new Request('https://runtime.test/uploads', {
          body: form,
          method: 'POST',
        }),
      );

      if (response.status !== 201) {
        throw new Error(`${this.options.name} adapter changed multipart response status semantics.`);
      }

      const body = await response.json();
      if (
        JSON.stringify(body) !==
        JSON.stringify({
          body: { name: 'Ada' },
          fileCount: 1,
          hasRawBody: false,
        })
      ) {
        throw new Error(`${this.options.name} adapter changed multipart rawBody semantics.`);
      }
    });
  }

  async assertSupportsSseStreaming(): Promise<void> {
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
    defineModule(AppModule, {
      controllers: [EventsController],
    });

    const app = await this.options.bootstrap(AppModule, {
      cors: false,
    } as TBootstrapOptions);

    await runWithCleanup(app, this.options.name, async () => {
      const response = await app.dispatch(
        new Request('https://runtime.test/events', {
          headers: { accept: 'text/event-stream' },
        }),
      );
      const body = await response.text();

      if (response.status !== 200) {
        throw new Error(`${this.options.name} adapter changed SSE response status semantics.`);
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('text/event-stream')) {
        throw new Error(`${this.options.name} adapter does not expose text/event-stream content-type.`);
      }

      if (!body.includes('event: ready') || !body.includes('data: {"ready":true}')) {
        throw new Error(`${this.options.name} adapter changed SSE body framing.`);
      }
    });
  }
}

function createLogoArrayBuffer(): ArrayBuffer {
  const buffer = new ArrayBuffer(6);
  new Uint8Array(buffer).set([0, 1, 2, 3, 4, 5]);
  return buffer;
}

function createChunkedLogoStream(): ReadableStream<Uint8Array> {
  const chunks = [Uint8Array.from([0, 1]), Uint8Array.from([2, 3, 4]), Uint8Array.from([5])];
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks.shift();
      if (chunk === undefined) {
        controller.close();
        return;
      }

      controller.enqueue(chunk);
    },
  });
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.byteLength === right.byteLength && left.every((value, index) => value === right[index]);
}
