import { FluoError, Inject, Scope as ScopeDecorator, setFluoErrorContract } from '@fluojs/core';
import { Container } from '@fluojs/di';
import { IsNumber, IsString, MinLength, ValidateNested } from '@fluojs/validation';
import { IntersectionType, OmitType, PartialType, PickType } from '@fluojs/validation/mapped-types';
import { describe, expect, it, vi } from 'vitest';
import { RequestAbortedError } from '../errors.js';
import { NotAcceptableException } from '../exceptions.js';
import type {
  CallHandler,
  FrameworkRequest,
  FrameworkResponse,
  FrameworkResponseStream,
  GuardContext,
  InterceptorContext,
  Middleware,
  MiddlewareContext,
  Next,
  RequestContext,
  RequestObservationContext,
} from '../index.js';
import {
  type assertRequestContext,
  Controller,
  Convert,
  createCorrelationMiddleware,
  createDispatcher,
  createHandlerMapping,
  FromBody,
  FromPath,
  FromQuery,
  formatFastPathStats,
  Get,
  getCurrentRequestContext,
  getDispatcherFastPathStats,
  Head,
  Header,
  HttpCode,
  Optional,
  Options,
  Post,
  Produces,
  Redirect,
  RequestDto,
  Sse,
  SseResponse,
  UseGuards,
  UseInterceptors,
} from '../index.js';
import { DefaultBinder } from '../adapters/binding.js';
import { registerFrameworkResponseWriter } from '../internal.js';
import { forRoutes, runMiddlewareChain } from '../middleware/middleware.js';
import { attachFrameworkRequestNativeRouteHandoff } from './native-route-handoff.js';

function createResponse(): FrameworkResponse & { body?: unknown } {
  return {
    committed: false,
    headers: {},
    redirect(status, location) {
      this.setStatus(status);
      this.setHeader('Location', location);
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

interface TestSseStream extends FrameworkResponseStream {
  closeCalls: number;
  flushCalls: number;
  writes: Array<string | Uint8Array>;
  emitClose(): void;
}

function createStreamingResponse(): FrameworkResponse & { body?: unknown; stream: TestSseStream } {
  const closeListeners: Array<() => void> = [];
  let closed = false;
  const response = createResponse() as FrameworkResponse & { body?: unknown; stream: TestSseStream };

  response.stream = {
    close() {
      this.closeCalls += 1;
      closed = true;
    },
    closeCalls: 0,
    emitClose() {
      for (const listener of [...closeListeners]) {
        listener();
      }
    },
    flush() {
      this.flushCalls += 1;
    },
    flushCalls: 0,
    get closed() {
      return closed;
    },
    onClose(listener) {
      closeListeners.push(listener);

      return () => {
        const index = closeListeners.indexOf(listener);
        if (index >= 0) {
          closeListeners.splice(index, 1);
        }
      };
    },
    write(chunk) {
      this.writes.push(chunk);
      return true;
    },
    writes: [],
  };

  return response;
}

function createDeferred<T = void>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  let resolvePromise = (_value: T): void => {};
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
}

async function withinSseDeadline<T>(promise: Promise<T>, step: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${step}`)), 1_500);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

function createFastPathResponse(): FrameworkResponse & {
  body?: unknown;
  simpleJsonBody?: Record<string, unknown> | unknown[];
  sendSimpleJson(body: Record<string, unknown> | unknown[]): void;
} {
  return {
    ...createResponse(),
    sendSimpleJson(body) {
      this.simpleJsonBody = body;
      this.committed = true;
    },
  };
}

function createRequest(path: string, method = 'GET', headers: FrameworkRequest['headers'] = {}): FrameworkRequest {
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

class CountingContainer extends Container {
  requestScopeCreateCount = 0;
  requestScopeDisposeCount = 0;

  override createRequestScope(): Container {
    this.requestScopeCreateCount += 1;
    const scope = super.createRequestScope();
    const dispose = scope.dispose.bind(scope);

    scope.dispose = async () => {
      this.requestScopeDisposeCount += 1;
      await dispose();
    };

    return scope;
  }
}

describe('dispatcher runtime', () => {
  it.each(['fast', 'full'] as const)(
    'dispatch: inherited required DTO values on %s path -> returns 400 without calling handler',
    async (executionPath) => {
      const handler = vi.fn();
      class RequiredInput {
        @FromBody('toString')
        bodyValue = '';

        @FromQuery('constructor')
        queryValue = '';
      }

      class AllowGuard {
        canActivate() {
          return true;
        }
      }

      @Controller('/own-source-values')
      class OwnSourceController {
        @UseGuards(...(executionPath === 'full' ? [AllowGuard] : []))
        @Get('/')
        @RequestDto(RequiredInput)
        getValue(input: RequiredInput) {
          handler(input);
          return { ok: true };
        }
      }

      const dispatcher = createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: OwnSourceController }]),
        rootContainer: new Container().register(OwnSourceController, AllowGuard),
      });
      const request = createRequest('/own-source-values');
      request.body = {};
      const response = createResponse();

      await dispatcher.dispatch(request, response);

      expect(getDispatcherFastPathStats(dispatcher)?.routes[0]?.executionPath).toBe(executionPath);
      expect(response.statusCode).toBe(400);
      expect(response.body).toMatchObject({
        error: {
          details: [
            { code: 'MISSING_FIELD', field: 'bodyValue', source: 'body' },
            { code: 'MISSING_FIELD', field: 'queryValue', source: 'query' },
          ],
        },
      });
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it.each(['field', 'global-and-field'] as const)(
    'dispatch: %s converters on the full path -> skip inherited or absent values and convert own values in order',
    async (mode) => {
      const calls: string[] = [];
      const globalConverter = {
        convert(value: unknown) {
          calls.push(`global:${String(value)}`);
          return `${String(value)}:global`;
        },
      };
      const fieldConverter = {
        convert(value: unknown) {
          calls.push(`field:${String(value)}`);
          return `${String(value)}:field`;
        },
      };
      const handler = vi.fn();

      class RequiredInput {
        @Convert(fieldConverter)
        @FromBody('toString')
        bodyValue: unknown = 'initialized';

        @Convert(fieldConverter)
        @FromQuery('constructor')
        queryValue: unknown = 'initialized';
      }

      class OptionalInput {
        @Convert(fieldConverter)
        @FromBody('toString')
        @Optional()
        bodyValue: unknown = 'initialized';

        @Convert(fieldConverter)
        @FromQuery('missing')
        @Optional()
        queryValue: unknown = 'initialized';
      }

      @Controller('/converter-own-values')
      class ConverterOwnValuesController {
        @Post('/required')
        @HttpCode(200)
        @RequestDto(RequiredInput)
        required(input: RequiredInput) {
          handler(input);
          return { bodyValue: input.bodyValue, queryValue: input.queryValue };
        }

        @Post('/optional')
        @HttpCode(200)
        @RequestDto(OptionalInput)
        optional(input: OptionalInput) {
          handler(input);
          return { bodyValue: input.bodyValue, queryValue: input.queryValue };
        }
      }

      const dispatcher = createDispatcher({
        ...(mode === 'global-and-field' ? { binder: new DefaultBinder([globalConverter]) } : {}),
        handlerMapping: createHandlerMapping([{ controllerToken: ConverterOwnValuesController }]),
        rootContainer: new Container().register(ConverterOwnValuesController),
      });
      const dispatchWith = async (path: string, body: unknown, query: Record<string, unknown>) => {
        const request = createRequest(path, 'POST');
        request.body = body;
        request.query = query as FrameworkRequest['query'];
        const response = createResponse();
        await dispatcher.dispatch(request, response);
        return response;
      };

      const missing = await dispatchWith('/converter-own-values/required', {}, {});
      const omitted = await dispatchWith('/converter-own-values/optional', {}, {});

      expect(getDispatcherFastPathStats(dispatcher)?.routes.map((route) => route.executionPath)).toEqual([
        'full',
        'full',
      ]);
      expect(missing.statusCode).toBe(400);
      expect(missing.body).toMatchObject({
        error: {
          details: [
            { code: 'MISSING_FIELD', field: 'bodyValue', source: 'body' },
            { code: 'MISSING_FIELD', field: 'queryValue', source: 'query' },
          ],
        },
      });
      expect(omitted.statusCode).toBe(200);
      expect(omitted.body).toEqual({ bodyValue: 'initialized', queryValue: 'initialized' });
      expect(calls).toEqual([]);
      expect(handler).toHaveBeenCalledTimes(1);

      const present = await dispatchWith('/converter-own-values/required', { toString: 'body' }, { constructor: null });

      expect(present.statusCode).toBe(200);
      if (mode === 'global-and-field') {
        expect(present.body).toEqual({ bodyValue: 'body:global:field', queryValue: 'null:global:field' });
        expect(calls).toEqual(['global:body', 'field:body:global', 'global:null', 'field:null:global']);
      } else {
        expect(present.body).toEqual({ bodyValue: 'body:field', queryValue: 'null:field' });
        expect(calls).toEqual(['field:body', 'field:null']);
      }
    },
  );

  it('keeps a DTO-bound POST acknowledgement private while granting anonymous GET page prefetch', async () => {
    // Given: one HTTP controller owns both the form mutation and its public page.
    const navigationMediaType = 'application/vnd.fluo.react-navigation+json;v=2';
    const formMediaType = 'application/vnd.fluo.form+json;v=1';
    let saves = 0;
    let savedName = '';
    class SaveRequest {
      @FromBody('name')
      @IsString()
      @MinLength(1)
      name = '';
    }
    const representation = (mediaType: string, body: unknown, method?: 'POST') => {
      const result = {};
      registerFrameworkResponseWriter(result, ({ response }) => response.redirect(303, '/form-prefetch'));
      Object.defineProperty(result, Symbol.for('fluo.http.responseRepresentation'), {
        value: { mediaType, method, prefetch: 'public', body: () => body },
      });
      return result;
    };
    @Controller('/form-prefetch')
    class FormPrefetchController {
      @Post('/')
      @HttpCode(200)
      @RequestDto(SaveRequest)
      save(input: SaveRequest) {
        saves += 1;
        savedName = input.name;
        return representation(
          formMediaType,
          {
            version: 1,
            outcome: 'saved',
            destination: '/form-prefetch',
            followUp: 'refresh',
          },
          'POST',
        );
      }

      @Get('/')
      page() {
        return representation(navigationMediaType, {
          version: 2,
          buildId: 'test-build',
          url: '/form-prefetch',
          params: {},
          destination: { module: './page.ts', props: { name: savedName } },
        });
      }
    }
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FormPrefetchController }]),
      rootContainer: new Container().register(FormPrefetchController),
    });
    const post = createRequest('/form-prefetch', 'POST', { accept: formMediaType });
    post.body = { name: 'saved product' };
    const acknowledgement = createResponse();
    const page = createResponse();

    // When: a real DTO-bound mutation is followed by an anonymous public GET.
    await dispatcher.dispatch(post, acknowledgement);
    await dispatcher.dispatch(createRequest('/form-prefetch', 'GET', { accept: navigationMediaType }), page);

    // Then: only GET may grant reuse; the private acknowledgement is not replayed.
    expect(saves).toBe(1);
    expect(acknowledgement.statusCode).toBe(200);
    expect(acknowledgement.body).toEqual({
      version: 1,
      outcome: 'saved',
      destination: '/form-prefetch',
      followUp: 'refresh',
    });
    expect(acknowledgement.headers['X-Fluo-Navigation-Prefetch']).toBeUndefined();
    expect(acknowledgement.headers['Cache-Control']).toBe('private, no-store');
    expect(page.headers['X-Fluo-Navigation-Prefetch']).toBe('public');
    expect(page.headers['Cache-Control']).toBe('public, max-age=15');
    expect(page.body).toMatchObject({ destination: { props: { name: 'saved product' } } });
  });

  it('does not grant navigation-prefetch reuse for a rejected DTO request or a redirect', async () => {
    // Given: a guarded route and a redirect whose responses never become page representations.
    class NavigationRequest {
      @FromQuery('required')
      required = '';
    }

    @Controller('/navigation-prefetch-negative')
    class NavigationPrefetchNegativeController {
      @RequestDto(NavigationRequest)
      @Get('/dto')
      getPage(_input: NavigationRequest) {
        return { version: 1 };
      }

      @Get('/redirect')
      @Redirect('/sign-in', 302)
      redirect() {
        return { version: 1 };
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: NavigationPrefetchNegativeController }]),
      rootContainer: new Container().register(NavigationPrefetchNegativeController),
    });
    const requestHeaders = { accept: 'application/vnd.fluo.react-navigation+json;v=1' };
    const dtoResponse = createResponse();
    const redirectResponse = createResponse();

    // When: the actual dispatcher handles the failed DTO and redirect.
    await dispatcher.dispatch(createRequest('/navigation-prefetch-negative/dto', 'GET', requestHeaders), dtoResponse);
    await dispatcher.dispatch(
      createRequest('/navigation-prefetch-negative/redirect', 'GET', requestHeaders),
      redirectResponse,
    );

    // Then: both keep their HTTP-owned status and never emit the reuse grant.
    expect(dtoResponse.statusCode).toBe(400);
    expect(dtoResponse.headers['X-Fluo-Navigation-Prefetch']).toBeUndefined();
    expect(redirectResponse.statusCode).toBe(302);
    expect(redirectResponse.headers.Location).toBe('/sign-in');
    expect(redirectResponse.headers['X-Fluo-Navigation-Prefetch']).toBeUndefined();
  });

  it('suppresses a compatible RequestAbortedError from a duplicate package copy', async () => {
    const duplicateCopyAbort = new FluoError('duplicate request abort', { code: 'REQUEST_ABORTED' });
    setFluoErrorContract(duplicateCopyAbort, '@fluojs/http');
    const onError = vi.fn();
    const onRequestError = vi.fn();

    @Controller('/duplicate-abort')
    class DuplicateAbortController {
      @Get('/')
      getValue(): never {
        throw duplicateCopyAbort;
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: DuplicateAbortController }]),
      observers: [{ onRequestError }],
      onError,
      rootContainer: new Container().register(DuplicateAbortController),
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/duplicate-abort'), response);

    expect(duplicateCopyAbort).not.toBeInstanceOf(RequestAbortedError);
    expect(onRequestError).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(response.committed).toBe(false);
    expect(response.statusSet).toBe(false);
  });

  it('skips request-scope container creation for singleton-only routes', async () => {
    @Controller('/singleton-only')
    class SingletonOnlyController {
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new CountingContainer().register(SingletonOnlyController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: SingletonOnlyController }]),
      rootContainer: root,
    });

    const firstResponse = createResponse();
    await dispatcher.dispatch(createRequest('/singleton-only', 'GET'), firstResponse);

    const secondResponse = createResponse();
    await dispatcher.dispatch(createRequest('/singleton-only', 'GET'), secondResponse);

    expect(firstResponse.body).toEqual({ ok: true });
    expect(secondResponse.body).toEqual({ ok: true });
    expect(root.requestScopeCreateCount).toBe(0);
    expect(root.requestScopeDisposeCount).toBe(0);
  });

  it('uses fast path for handlers with RequestContext when no request-scoped dependencies exist', async () => {
    @Controller('/context-aware')
    class ContextAwareController {
      @Get('/')
      getValue(_input: undefined, ctx: RequestContext) {
        return { method: ctx.request.method };
      }
    }

    const root = new CountingContainer().register(ContextAwareController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ContextAwareController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/context-aware', 'GET'), response);

    expect(response.body).toEqual({ method: 'GET' });
    expect(root.requestScopeCreateCount).toBe(0);
    expect(root.requestScopeDisposeCount).toBe(0);
  });

  it('uses fast path for simple RequestDto handlers without request-scoped dependencies', async () => {
    class FastPathDtoRequest {
      @FromPath('id')
      id = '';
    }

    @Controller('/fast-path-dto')
    class FastPathDtoController {
      @RequestDto(FastPathDtoRequest)
      @Get('/:id')
      getValue(input: FastPathDtoRequest) {
        return { id: input.id };
      }
    }

    const root = new CountingContainer().register(FastPathDtoController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FastPathDtoController }]),
      rootContainer: root,
    });
    const response = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/fast-path-dto/u-1'), response);

    const stats = getDispatcherFastPathStats(dispatcher);
    expect(stats?.routes[0]?.executionPath).toBe('fast');
    expect(response.simpleJsonBody).toEqual({ id: 'u-1' });
    expect(root.requestScopeCreateCount).toBe(0);
    expect(root.requestScopeDisposeCount).toBe(0);
  });

  it('keeps singleton-only routes on the fast path across repeated dispatches with unrelated request providers', async () => {
    @ScopeDecorator('request')
    class UnusedRequestStore {}

    @Controller('/cached-singleton-only')
    class CachedSingletonOnlyController {
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new CountingContainer().register(UnusedRequestStore, CachedSingletonOnlyController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: CachedSingletonOnlyController }]),
      rootContainer: root,
    });

    const firstResponse = createFastPathResponse();
    await dispatcher.dispatch(createRequest('/cached-singleton-only', 'GET'), firstResponse);

    const secondResponse = createFastPathResponse();
    await dispatcher.dispatch(createRequest('/cached-singleton-only', 'GET'), secondResponse);

    const stats = getDispatcherFastPathStats(dispatcher);
    expect(stats?.routes[0]?.executionPath).toBe('fast');
    expect(firstResponse.simpleJsonBody).toEqual({ ok: true });
    expect(secondResponse.simpleJsonBody).toEqual({ ok: true });
    expect(root.requestScopeCreateCount).toBe(0);
    expect(root.requestScopeDisposeCount).toBe(0);
  });

  it('promotes alias-based request-scoped controller dependencies before dispatch plan reuse', async () => {
    const STORE_ALIAS = Symbol('StoreAlias');
    let created = 0;

    @ScopeDecorator('request')
    class RequestStore {
      readonly id = ++created;
    }

    @Inject(STORE_ALIAS)
    @ScopeDecorator('request')
    @Controller('/alias-request-scope')
    class AliasRequestScopeController {
      constructor(private readonly store: RequestStore) {}

      @Get('/')
      getValue() {
        return { store: this.store.id };
      }
    }

    const root = new CountingContainer().register(
      RequestStore,
      { provide: STORE_ALIAS, useExisting: RequestStore },
      AliasRequestScopeController,
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AliasRequestScopeController }]),
      rootContainer: root,
    });

    const firstResponse = createResponse();
    await dispatcher.dispatch(createRequest('/alias-request-scope', 'GET'), firstResponse);

    const secondResponse = createResponse();
    await dispatcher.dispatch(createRequest('/alias-request-scope', 'GET'), secondResponse);

    expect(firstResponse.body).toEqual({ store: 1 });
    expect(secondResponse.body).toEqual({ store: 2 });
    expect(root.requestScopeCreateCount).toBe(2);
    expect(root.requestScopeDisposeCount).toBe(2);
  });

  it.each(['dispatch', 'native'] as const)(
    'lazily promotes manual RequestContext container access to a request scope during %s dispatch',
    async (mode) => {
      let created = 0;

      @ScopeDecorator('request')
      class RequestStore {
        readonly id = ++created;
      }

      @Controller('/manual-context')
      class ManualContextController {
        @Get('/')
        async getValue() {
          const context = getCurrentRequestContext();

          if (!context) {
            throw new Error('Expected an active request context.');
          }

          const store = await context.container.resolve(RequestStore);

          return { store: store.id };
        }
      }

      const root = new CountingContainer().register(RequestStore, ManualContextController);
      const handlerMapping = createHandlerMapping([{ controllerToken: ManualContextController }]);
      const dispatcher = createDispatcher({
        handlerMapping,
        rootContainer: root,
      });

      const responses = [];
      for (let index = 0; index < 2; index += 1) {
        const request = createRequest('/manual-context', 'GET');
        const response = createResponse();
        if (mode === 'native') {
          const match = handlerMapping.match(request);
          if (!match || !dispatcher.dispatchNativeRoute) {
            throw new Error('Expected native route dispatch support.');
          }
          expect(await dispatcher.dispatchNativeRoute(match, request, response)).toBe(true);
        } else {
          await dispatcher.dispatch(request, response);
        }
        responses.push(response);
      }

      expect(responses[0].body).toEqual({ store: 1 });
      expect(responses[1].body).toEqual({ store: 2 });
      expect(root.requestScopeCreateCount).toBe(2);
      expect(root.requestScopeDisposeCount).toBe(2);
    },
  );

  it.each(['dispatch', 'native'] as const)(
    'does not create a late request scope when captured RequestContext.container is read after %s dispatch',
    async (mode) => {
      let capturedContext: RequestContext | undefined;

      @ScopeDecorator('request')
      class RequestStore {}

      @Controller('/captured-context')
      class CapturedContextController {
        @Get('/')
        getValue() {
          capturedContext = getCurrentRequestContext();
          return { ok: true };
        }
      }

      const root = new CountingContainer().register(RequestStore, CapturedContextController);
      const handlerMapping = createHandlerMapping([{ controllerToken: CapturedContextController }]);
      const dispatcher = createDispatcher({
        handlerMapping,
        rootContainer: root,
      });
      const response = createResponse();
      const request = createRequest('/captured-context', 'GET');

      if (mode === 'native') {
        const match = handlerMapping.match(request);
        if (!match || !dispatcher.dispatchNativeRoute) {
          throw new Error('Expected native route dispatch support.');
        }
        expect(await dispatcher.dispatchNativeRoute(match, request, response)).toBe(true);
      } else {
        await dispatcher.dispatch(request, response);
      }

      expect(response.body).toEqual({ ok: true });
      if (!capturedContext) {
        throw new Error('Expected a captured request context.');
      }
      expect(root.requestScopeCreateCount).toBe(0);

      const lateContainer = capturedContext.container;

      expect(lateContainer).toBe(root);
      expect(root.requestScopeCreateCount).toBe(0);
      expect(root.requestScopeDisposeCount).toBe(0);
      await expect(lateContainer.resolve(RequestStore)).rejects.toThrow('outside request scope');
    },
  );

  it('creates and disposes isolated request scopes for request-scoped controllers', async () => {
    const instanceIds: number[] = [];
    let nextId = 0;

    @ScopeDecorator('request')
    @Controller('/request-controller')
    class RequestController {
      private readonly instanceId = ++nextId;

      @Get('/')
      getValue() {
        instanceIds.push(this.instanceId);
        return { id: this.instanceId };
      }
    }

    const root = new CountingContainer().register(RequestController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: RequestController }]),
      rootContainer: root,
    });

    const firstResponse = createResponse();
    await dispatcher.dispatch(createRequest('/request-controller', 'GET'), firstResponse);

    const secondResponse = createResponse();
    await dispatcher.dispatch(createRequest('/request-controller', 'GET'), secondResponse);

    expect(firstResponse.body).toEqual({ id: 1 });
    expect(secondResponse.body).toEqual({ id: 2 });
    expect(instanceIds).toEqual([1, 2]);
    expect(root.requestScopeCreateCount).toBe(2);
    expect(root.requestScopeDisposeCount).toBe(2);
  });

  it('disposes a request scope exactly once when the handler throws', async () => {
    @ScopeDecorator('request')
    @Controller('/request-controller-error')
    class FailingRequestController {
      @Get('/')
      fail() {
        throw new Error('handler failed');
      }
    }

    const root = new CountingContainer().register(FailingRequestController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FailingRequestController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/request-controller-error', 'GET'), response);

    expect(response.statusCode).toBe(500);
    expect(root.requestScopeCreateCount).toBe(1);
    expect(root.requestScopeDisposeCount).toBe(1);
  });

  it('uses request scope for custom binders before they resolve request-scoped providers', async () => {
    let created = 0;

    @ScopeDecorator('request')
    class RequestStore {
      readonly id = ++created;
    }

    class CustomDto {}

    @Controller('/custom-binder')
    class CustomBinderController {
      @Get('/')
      @RequestDto(CustomDto)
      getValue(input: CustomDto) {
        return input;
      }
    }

    const root = new CountingContainer().register(RequestStore, CustomBinderController);
    const dispatcher = createDispatcher({
      binder: {
        async bind(_dto, context) {
          const store = await context.requestContext.container.resolve(RequestStore);
          return { store: store.id };
        },
      },
      handlerMapping: createHandlerMapping([{ controllerToken: CustomBinderController }]),
      rootContainer: root,
    });

    const firstResponse = createResponse();
    await dispatcher.dispatch(createRequest('/custom-binder', 'GET'), firstResponse);

    const secondResponse = createResponse();
    await dispatcher.dispatch(createRequest('/custom-binder', 'GET'), secondResponse);

    expect(firstResponse.body).toEqual({ store: 1 });
    expect(secondResponse.body).toEqual({ store: 2 });
    expect(root.requestScopeCreateCount).toBe(2);
    expect(root.requestScopeDisposeCount).toBe(2);
  });

  it('uses request scope when DTO converters resolve request-scoped providers', async () => {
    let created = 0;

    @ScopeDecorator('request')
    class RequestStore {
      readonly id = ++created;
    }

    @Inject(RequestStore)
    @ScopeDecorator('request')
    class ScopedConverter {
      constructor(private readonly store: RequestStore) {}

      convert(value: unknown) {
        return `${String(value)}:${this.store.id}`;
      }
    }

    class ScopedDto {
      @Convert(ScopedConverter)
      @FromPath('id')
      id!: string;
    }

    @Controller('/converter-scope')
    class ConverterScopeController {
      @Get('/:id')
      @RequestDto(ScopedDto)
      getValue(input: ScopedDto) {
        return { id: input.id };
      }
    }

    const root = new CountingContainer().register(RequestStore, ScopedConverter, ConverterScopeController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ConverterScopeController }]),
      rootContainer: root,
    });

    const firstResponse = createResponse();
    await dispatcher.dispatch(createRequest('/converter-scope/one', 'GET'), firstResponse);

    const secondResponse = createResponse();
    await dispatcher.dispatch(createRequest('/converter-scope/two', 'GET'), secondResponse);

    expect(firstResponse.body).toEqual({ id: 'one:1' });
    expect(secondResponse.body).toEqual({ id: 'two:2' });
    expect(root.requestScopeCreateCount).toBe(2);
    expect(root.requestScopeDisposeCount).toBe(2);
  });

  it('promotes to request scope only when route-matched middleware is active', async () => {
    const events: string[] = [];
    let created = 0;

    @ScopeDecorator('request')
    class RequestStore {
      readonly id = ++created;
    }

    @Inject(RequestStore)
    @ScopeDecorator('request')
    class ScopedMiddleware implements Middleware {
      constructor(private readonly store: RequestStore) {}

      async handle(context: MiddlewareContext, next: Next) {
        events.push(`middleware:${context.request.path}:${this.store.id}`);
        await next();
      }
    }

    @Controller('/middleware-scope')
    class MiddlewareScopeController {
      @Get('/active')
      getActive() {
        return { ok: 'active' };
      }

      @Get('/inactive')
      getInactive() {
        return { ok: 'inactive' };
      }
    }

    const root = new CountingContainer().register(RequestStore, ScopedMiddleware, MiddlewareScopeController);
    const dispatcher = createDispatcher({
      appMiddleware: [forRoutes(ScopedMiddleware, '/middleware-scope/active')],
      handlerMapping: createHandlerMapping([{ controllerToken: MiddlewareScopeController }]),
      rootContainer: root,
    });

    const inactiveResponse = createResponse();
    await dispatcher.dispatch(createRequest('/middleware-scope/inactive', 'GET'), inactiveResponse);

    const activeResponse = createResponse();
    await dispatcher.dispatch(createRequest('/middleware-scope/active', 'GET'), activeResponse);

    expect(inactiveResponse.body).toEqual({ ok: 'inactive' });
    expect(activeResponse.body).toEqual({ ok: 'active' });
    expect(events).toEqual(['middleware:/middleware-scope/active:1']);
    expect(root.requestScopeCreateCount).toBe(1);
    expect(root.requestScopeDisposeCount).toBe(1);
  });

  it('dispatches root wildcard middleware with an isolated dependency lifecycle for each non-root request', async () => {
    const events: string[] = [];
    let created = 0;

    @ScopeDecorator('request')
    class RequestStore {
      readonly id = ++created;

      onDestroy() {
        events.push(`dispose:${this.id}`);
      }
    }

    @Inject(RequestStore)
    @ScopeDecorator('request')
    class AuthMiddleware implements Middleware {
      constructor(private readonly store: RequestStore) {}

      async handle(context: MiddlewareContext, next: Next) {
        events.push(`middleware:${context.request.path}:${this.store.id}`);
        await next();
        events.push(`after:${this.store.id}`);
      }
    }

    @Controller('/users')
    class UsersController {
      @Get('/:id')
      getUser(_input: undefined, context: RequestContext) {
        events.push(`handler:${context.request.path}`);
        return { id: context.request.params.id };
      }
    }

    const root = new CountingContainer().register(RequestStore, AuthMiddleware, UsersController);
    const dispatcher = createDispatcher({
      appMiddleware: [forRoutes(AuthMiddleware, '/*')],
      handlerMapping: createHandlerMapping([{ controllerToken: UsersController }]),
      rootContainer: root,
    });
    const responses = [createResponse(), createResponse()];

    await dispatcher.dispatch(createRequest('/users/1'), responses[0]);
    await dispatcher.dispatch(createRequest('/users/2'), responses[1]);

    expect(responses.map((response) => response.body)).toEqual([{ id: '1' }, { id: '2' }]);
    expect(events).toEqual([
      'middleware:/users/1:1',
      'handler:/users/1',
      'after:1',
      'dispose:1',
      'middleware:/users/2:2',
      'handler:/users/2',
      'after:2',
      'dispose:2',
    ]);
    expect(root.requestScopeCreateCount).toBe(2);
    expect(root.requestScopeDisposeCount).toBe(2);
  });

  it('uses isolated request scopes for observer callbacks on singleton routes', async () => {
    const events: string[] = [];
    let created = 0;

    @ScopeDecorator('request')
    class RequestStore {
      readonly id = ++created;
    }

    @Inject(RequestStore)
    @ScopeDecorator('request')
    class ScopedObserver {
      constructor(private readonly store: RequestStore) {}

      onRequestFinish() {
        events.push(`finish:${this.store.id}`);
      }

      onRequestStart() {
        events.push(`start:${this.store.id}`);
      }
    }

    @Controller('/observer-scope')
    class ObserverScopeController {
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new CountingContainer().register(RequestStore, ScopedObserver, ObserverScopeController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ObserverScopeController }]),
      observers: [ScopedObserver],
      rootContainer: root,
    });

    const firstResponse = createResponse();
    await dispatcher.dispatch(createRequest('/observer-scope', 'GET'), firstResponse);

    const secondResponse = createResponse();
    await dispatcher.dispatch(createRequest('/observer-scope', 'GET'), secondResponse);

    expect(firstResponse.body).toEqual({ ok: true });
    expect(secondResponse.body).toEqual({ ok: true });
    expect(events).toEqual(['start:1', 'finish:1', 'start:2', 'finish:2']);
    expect(root.requestScopeCreateCount).toBe(2);
    expect(root.requestScopeDisposeCount).toBe(2);
  });

  it('keeps request-scoped middleware, observers, guards, interceptors, converters, and services isolated', async () => {
    const events: string[] = [];
    let nextStoreId = 0;

    @ScopeDecorator('request')
    class RequestStore {
      readonly id = ++nextStoreId;
    }

    @Inject(RequestStore)
    @ScopeDecorator('request')
    class ScopedObserver {
      constructor(private readonly store: RequestStore) {}

      onRequestFinish() {
        events.push(`finish:${this.store.id}`);
      }

      onRequestStart() {
        events.push(`start:${this.store.id}`);
      }
    }

    @Inject(RequestStore)
    @ScopeDecorator('request')
    class ScopedMiddleware implements Middleware {
      constructor(private readonly store: RequestStore) {}

      async handle(_context: MiddlewareContext, next: Next) {
        events.push(`middleware:${this.store.id}`);
        await next();
      }
    }

    @Inject(RequestStore)
    @ScopeDecorator('request')
    class ScopedGuard {
      constructor(private readonly store: RequestStore) {}

      canActivate() {
        events.push(`guard:${this.store.id}`);
        return true;
      }
    }

    @Inject(RequestStore)
    @ScopeDecorator('request')
    class ScopedInterceptor {
      constructor(private readonly store: RequestStore) {}

      async intercept(_context: InterceptorContext, next: CallHandler) {
        events.push(`interceptor-before:${this.store.id}`);
        const value = await next.handle();
        events.push(`interceptor-after:${this.store.id}`);
        return value;
      }
    }

    @Inject(RequestStore)
    @ScopeDecorator('request')
    class ScopedConverter {
      constructor(private readonly store: RequestStore) {}

      convert(value: unknown) {
        events.push(`converter:${this.store.id}`);
        return `${String(value)}:${this.store.id}`;
      }
    }

    class ScopedDto {
      @Convert(ScopedConverter)
      @FromPath('id')
      id!: string;
    }

    @Inject(RequestStore)
    @ScopeDecorator('request')
    @Controller('/request-pipeline')
    @UseGuards(ScopedGuard)
    @UseInterceptors(ScopedInterceptor)
    class RequestPipelineController {
      constructor(private readonly store: RequestStore) {}

      @Get('/:id')
      @RequestDto(ScopedDto)
      getValue(input: ScopedDto) {
        events.push(`handler:${this.store.id}:${input.id}`);
        return { id: input.id, store: this.store.id };
      }
    }

    const root = new CountingContainer().register(
      RequestStore,
      ScopedObserver,
      ScopedMiddleware,
      ScopedGuard,
      ScopedInterceptor,
      ScopedConverter,
      RequestPipelineController,
    );
    const dispatcher = createDispatcher({
      appMiddleware: [ScopedMiddleware],
      handlerMapping: createHandlerMapping([{ controllerToken: RequestPipelineController }]),
      observers: [ScopedObserver],
      rootContainer: root,
    });

    const firstResponse = createResponse();
    await dispatcher.dispatch(createRequest('/request-pipeline/one', 'GET'), firstResponse);

    const secondResponse = createResponse();
    await dispatcher.dispatch(createRequest('/request-pipeline/two', 'GET'), secondResponse);

    expect(firstResponse.body).toEqual({ id: 'one:1', store: 1 });
    expect(secondResponse.body).toEqual({ id: 'two:2', store: 2 });
    expect(events).toEqual([
      'start:1',
      'middleware:1',
      'guard:1',
      'interceptor-before:1',
      'converter:1',
      'handler:1:one:1',
      'interceptor-after:1',
      'finish:1',
      'start:2',
      'middleware:2',
      'guard:2',
      'interceptor-before:2',
      'converter:2',
      'handler:2:two:2',
      'interceptor-after:2',
      'finish:2',
    ]);
    expect(root.requestScopeCreateCount).toBe(2);
    expect(root.requestScopeDisposeCount).toBe(2);
  });

  it('keeps JSON response behavior when no formatters are configured', async () => {
    @Controller('/negotiation')
    class NegotiationController {
      @Get('/default')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/negotiation/default', 'GET', { accept: 'text/plain' }), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(response.headers['Content-Type']).toBeUndefined();
  });

  it('uses the simple JSON fast writer for successful object and array responses', async () => {
    @Controller('/fast-json')
    class FastJsonController {
      @Get('/object')
      getObject() {
        return { ok: true };
      }

      @Get('/array')
      getArray() {
        return [{ ok: true }];
      }
    }

    const root = new Container().register(FastJsonController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FastJsonController }]),
      rootContainer: root,
    });
    const objectResponse = createFastPathResponse();
    const arrayResponse = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/fast-json/object'), objectResponse);
    await dispatcher.dispatch(createRequest('/fast-json/array'), arrayResponse);

    expect(objectResponse.statusCode).toBe(200);
    expect(objectResponse.simpleJsonBody).toEqual({ ok: true });
    expect(objectResponse.body).toBeUndefined();
    expect(arrayResponse.statusCode).toBe(200);
    expect(arrayResponse.simpleJsonBody).toEqual([{ ok: true }]);
    expect(arrayResponse.body).toBeUndefined();
  });

  it('bypasses the simple JSON fast writer body for framework-managed HEAD responses', async () => {
    @Controller('/fast-json-head')
    class FastJsonHeadController {
      @Head('/')
      head() {
        return { ok: true };
      }
    }

    const root = new Container().register(FastJsonHeadController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FastJsonHeadController }]),
      rootContainer: root,
    });
    const response = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/fast-json-head', 'HEAD'), response);

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('application/json; charset=utf-8');
    expect(response.simpleJsonBody).toBeUndefined();
    expect(response.body).toBeUndefined();
    expect(response.committed).toBe(true);
  });

  it('exposes automatic fast-path stats without emitting debug headers by default', async () => {
    @Controller('/fast-path-visibility')
    class FastPathVisibilityController {
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(FastPathVisibilityController);
    const dispatcher = createDispatcher({
      adapter: 'fastify',
      handlerMapping: createHandlerMapping([{ controllerToken: FastPathVisibilityController }]),
      rootContainer: root,
    });
    const response = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/fast-path-visibility'), response);

    const stats = getDispatcherFastPathStats(dispatcher);
    expect(stats?.totalRoutes).toBe(1);
    expect(stats?.fastPathRoutes).toBe(1);
    expect(stats?.fullPathRoutes).toBe(0);
    expect(stats?.routes[0]?.adapter).toBe('fastify');
    expect(stats?.routes[0]?.executionPath).toBe('fast');
    expect(response.headers['X-Fluo-Path']).toBeUndefined();
    expect(response.simpleJsonBody).toEqual({ ok: true });
  });

  it('emits fast-path debug headers when explicitly enabled', async () => {
    @Controller('/fast-path-debug-header')
    class FastPathDebugHeaderController {
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(FastPathDebugHeaderController);
    const dispatcher = createDispatcher({
      fastPathDebugHeaders: true,
      handlerMapping: createHandlerMapping([{ controllerToken: FastPathDebugHeaderController }]),
      rootContainer: root,
    });
    const response = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/fast-path-debug-header'), response);

    expect(response.headers['X-Fluo-Path']).toBe('fast; route=GET:/fast-path-debug-header');
    expect(response.simpleJsonBody).toEqual({ ok: true });
  });

  it('reports conditional request routes as full-path execution in stats and diagnostics', async () => {
    @Controller('/conditional-fast-path-diagnostics')
    class ConditionalFastPathDiagnosticsController {
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(ConditionalFastPathDiagnosticsController);
    const dispatcher = createDispatcher({
      conditionalRequest: {
        resolve() {
          return { exists: false };
        },
      },
      fastPathDebugHeaders: true,
      handlerMapping: createHandlerMapping([{ controllerToken: ConditionalFastPathDiagnosticsController }]),
      rootContainer: root,
    });
    const response = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/conditional-fast-path-diagnostics'), response);

    const stats = getDispatcherFastPathStats(dispatcher);
    expect(stats?.fastPathRoutes).toBe(0);
    expect(stats?.fullPathRoutes).toBe(1);
    expect(stats?.routes[0]?.executionPath).toBe('full');
    expect(stats?.routes[0]?.fallbackReason).toContain('conditional requests');
    expect(response.headers['X-Fluo-Path']).toContain('full; route=GET:/');
    expect(response.headers['X-Fluo-Path']).toContain('conditional requests');
  });

  it('dispatches OPTIONS and HEAD route decorators through the HTTP pipeline', async () => {
    @Controller('/metadata')
    class MetadataController {
      @Options('/')
      options() {
        return { allow: ['GET', 'HEAD', 'OPTIONS'] };
      }

      @Head('/')
      @Header('x-head-contract', 'preserved')
      @HttpCode(202)
      head() {
        return { ok: true };
      }
    }

    const root = new Container().register(MetadataController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: MetadataController }]),
      rootContainer: root,
    });
    const optionsResponse = createResponse();
    const headResponse = createResponse();

    await dispatcher.dispatch(createRequest('/metadata', 'OPTIONS'), optionsResponse);
    await dispatcher.dispatch(createRequest('/metadata', 'HEAD'), headResponse);

    expect(optionsResponse.statusCode).toBe(200);
    expect(optionsResponse.body).toEqual({ allow: ['GET', 'HEAD', 'OPTIONS'] });
    expect(headResponse.statusCode).toBe(202);
    expect(headResponse.headers['x-head-contract']).toBe('preserved');
    expect(headResponse.headers['Content-Type']).toBe('application/json; charset=utf-8');
    expect(headResponse.body).toBeUndefined();
    expect(headResponse.committed).toBe(true);
  });

  it('falls back to full path when route capabilities are not fast-path safe', async () => {
    class VisibilityGuard {
      canActivate() {
        return true;
      }
    }

    @Controller('/full-path-visibility')
    class FullPathVisibilityController {
      @UseGuards(VisibilityGuard)
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(FullPathVisibilityController).register(VisibilityGuard);
    const dispatcher = createDispatcher({
      fastPathDebugHeaders: true,
      handlerMapping: createHandlerMapping([{ controllerToken: FullPathVisibilityController }]),
      rootContainer: root,
    });
    const response = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/full-path-visibility'), response);

    const stats = getDispatcherFastPathStats(dispatcher);
    expect(stats?.totalRoutes).toBe(1);
    expect(stats?.fastPathRoutes).toBe(0);
    expect(stats?.fullPathRoutes).toBe(1);
    expect(stats?.routes[0]?.executionPath).toBe('full');
    expect(stats?.routes[0]?.fallbackReason).toContain('guards');
    expect(response.headers['X-Fluo-Path']).toContain('full; route=GET:/');
    expect(response.headers['X-Fluo-Path']).toContain('guards');
    expect(response.simpleJsonBody).toEqual({ ok: true });
  });

  it('falls back to full path when global interceptors are registered', async () => {
    const events: string[] = [];

    class VisibilityInterceptor {
      async intercept(_context: InterceptorContext, next: { handle(): Promise<unknown> }) {
        events.push('interceptor:before');
        const value = await next.handle();
        events.push('interceptor:after');
        return value;
      }
    }

    @Controller('/global-interceptor-visibility')
    class GlobalInterceptorVisibilityController {
      @Get('/')
      getValue() {
        events.push('handler');
        return { ok: true };
      }
    }

    const root = new Container().register(GlobalInterceptorVisibilityController).register(VisibilityInterceptor);
    const dispatcher = createDispatcher({
      fastPathDebugHeaders: true,
      handlerMapping: createHandlerMapping([{ controllerToken: GlobalInterceptorVisibilityController }]),
      interceptors: [VisibilityInterceptor],
      rootContainer: root,
    });
    const response = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/global-interceptor-visibility'), response);

    const stats = getDispatcherFastPathStats(dispatcher);
    expect(stats?.fastPathRoutes).toBe(0);
    expect(stats?.fullPathRoutes).toBe(1);
    expect(stats?.routes[0]?.executionPath).toBe('full');
    expect(stats?.routes[0]?.fallbackReason).toContain('interceptors');
    expect(response.headers['X-Fluo-Path']).toContain('interceptors');
    expect(response.simpleJsonBody).toEqual({ ok: true });
    expect(events).toEqual(['interceptor:before', 'handler', 'interceptor:after']);
  });

  it('preserves matched route params on the fast path', async () => {
    @Controller('/fast-path-params')
    class FastPathParamsController {
      @Get('/:id')
      getValue() {
        return { id: getCurrentRequestContext()?.request.params.id };
      }
    }

    const root = new Container().register(FastPathParamsController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FastPathParamsController }]),
      rootContainer: root,
    });
    const response = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/fast-path-params/u-1'), response);

    const stats = getDispatcherFastPathStats(dispatcher);
    expect(stats?.routes[0]?.executionPath).toBe('fast');
    expect(response.simpleJsonBody).toEqual({ id: 'u-1' });
  });

  it('allows fast-path handlers to read request context data without forcing full path', async () => {
    @Controller('/fast-path-context')
    class FastPathContextController {
      @Get('/')
      getValue(_input: undefined, context: RequestContext) {
        return {
          encoded: context.request.query['encoded'],
          requestId: context.requestId,
        };
      }
    }

    const root = new Container().register(FastPathContextController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FastPathContextController }]),
      rootContainer: root,
    });
    const response = createFastPathResponse();

    const request = createRequest('/fast-path-context', 'GET', { 'x-request-id': 'req-1' });
    request.query = { encoded: 'hello world' };

    await dispatcher.dispatch(request, response);

    const stats = getDispatcherFastPathStats(dispatcher);
    expect(stats?.routes[0]?.executionPath).toBe('fast');
    expect(response.simpleJsonBody).toEqual({ encoded: 'hello world', requestId: 'req-1' });
  });

  it('uses adapter-snapshotted request ids without materializing headers on the fast path', async () => {
    @Controller('/fast-path-request-id-snapshot')
    class FastPathRequestIdSnapshotController {
      @Get('/')
      getValue(_input: undefined, context: RequestContext) {
        return { requestId: context.requestId };
      }
    }

    const root = new Container().register(FastPathRequestIdSnapshotController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FastPathRequestIdSnapshotController }]),
      rootContainer: root,
    });
    const response = createFastPathResponse();
    const request = createRequest('/fast-path-request-id-snapshot');
    let headerReads = 0;

    request.requestId = 'req-snapshot-1';
    Object.defineProperty(request, 'headers', {
      configurable: true,
      get() {
        headerReads += 1;
        return { 'x-request-id': 'req-header-1' };
      },
    });

    await dispatcher.dispatch(request, response);

    expect(headerReads).toBe(0);
    expect(response.simpleJsonBody).toEqual({ requestId: 'req-snapshot-1' });
  });

  it('keeps adapter extensions on isolated dispatch requests without replacing HTTP fields or the prototype', async () => {
    const extension = { tag: 'adapter-owned' };
    const observed: FrameworkRequest[] = [];
    const initialParams: FrameworkRequest['params'][] = [];
    const readsBeforePipeline: string[][] = [];
    const reads: string[] = [];
    const adapterPrototype = { inheritedExtension: extension };

    @Controller('/extensions')
    class ExtensionsController {
      @Get('/:id')
      getExtension(_input: undefined, { request }: RequestContext) {
        observed.push(request);
        return { id: request.params.id };
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ExtensionsController }]),
      rootContainer: new Container().register(ExtensionsController),
      observers: [
        {
          onRequestStart() {
            readsBeforePipeline.push([...reads]);
          },
        },
      ],
      appMiddleware: [
        {
          async handle({ request }, next) {
            initialParams.push(request.params);
            request.params = { stage: 'middleware' };
            await next();
          },
        },
      ],
    });
    const withExtension = Object.assign(createRequest('/extensions/first'), {
      adapterContext: extension,
      requestId: 'adapter-id',
    });
    Object.setPrototypeOf(withExtension, adapterPrototype);
    Object.defineProperties(withExtension, {
      ['__proto__']: { enumerable: true, value: adapterPrototype },
      constructor: { enumerable: true, value: extension },
      params: { value: Object.freeze({ seed: 'original' }), writable: false },
      headers: {
        get() {
          reads.push('headers');
          return {};
        },
      },
      query: {
        get() {
          reads.push('query');
          return {};
        },
      },
      cookies: {
        get() {
          reads.push('cookies');
          return {};
        },
      },
      signal: {
        enumerable: true,
        get() {
          reads.push('signal');
          return undefined;
        },
      },
    });
    const withoutExtension = createRequest('/extensions/second');
    const firstResponse = createResponse();
    const secondResponse = createResponse();

    await dispatcher.dispatch(withExtension, firstResponse);
    await dispatcher.dispatch(withoutExtension, secondResponse);

    expect(readsBeforePipeline[0]).toEqual([]);
    expect(firstResponse.body).toEqual({ id: 'first' });
    expect(secondResponse.body).toEqual({ id: 'second' });
    const [first, second] = observed;
    if (!first || !second) {
      throw new Error('Expected both requests to reach the controller.');
    }
    expect(first).not.toBe(withExtension);
    expect(second).not.toBe(withoutExtension);
    expect(first).not.toBe(second);
    expect(initialParams[0]).not.toBe(withExtension.params);
    expect(initialParams[1]).not.toBe(withoutExtension.params);
    expect(first.params).toEqual({ id: 'first' });
    expect(second.params).toEqual({ id: 'second' });
    expect(first.params).not.toBe(second.params);
    expect(withExtension.params).toEqual({ seed: 'original' });
    expect(withoutExtension.params).toEqual({});
    expect(Reflect.get(first, 'adapterContext')).toBe(extension);
    expect('adapterContext' in second).toBe(false);
    expect(Object.getPrototypeOf(first)).toBe(Object.prototype);
    expect(Object.hasOwn(first, '__proto__')).toBe(false);
    expect(Object.hasOwn(first, 'constructor')).toBe(false);
    expect('inheritedExtension' in first).toBe(false);
  });

  it('does not commit a fast-path success response after request aborts during handler execution', async () => {
    const controller = new AbortController();

    @Controller('/fast-path-abort')
    class FastPathAbortController {
      @Get('/')
      async getValue() {
        controller.abort();
        return { ok: true };
      }
    }

    const root = new Container().register(FastPathAbortController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FastPathAbortController }]),
      rootContainer: root,
    });
    const request = createRequest('/fast-path-abort');
    request.signal = controller.signal;
    const response = createFastPathResponse();

    await dispatcher.dispatch(request, response);

    const stats = getDispatcherFastPathStats(dispatcher);
    expect(stats?.routes[0]?.executionPath).toBe('fast');
    expect(response.committed).toBe(false);
    expect(response.simpleJsonBody).toBeUndefined();
  });

  it('short-circuits already-aborted signal requests before handler execution', async () => {
    const controller = new AbortController();
    const handler = vi.fn(() => ({ ok: true }));

    controller.abort();

    @Controller('/already-aborted-signal')
    class AlreadyAbortedSignalController {
      @Get('/')
      getValue() {
        return handler();
      }
    }

    const root = new Container().register(AlreadyAbortedSignalController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AlreadyAbortedSignalController }]),
      rootContainer: root,
    });
    const request = createRequest('/already-aborted-signal');
    request.signal = controller.signal;
    const response = createFastPathResponse();

    await dispatcher.dispatch(request, response);

    expect(handler).not.toHaveBeenCalled();
    expect(response.committed).toBe(false);
    expect(response.simpleJsonBody).toBeUndefined();
  });

  it('short-circuits already-aborted probe requests before handler execution', async () => {
    const handler = vi.fn(() => ({ ok: true }));

    @Controller('/already-aborted-probe')
    class AlreadyAbortedProbeController {
      @Get('/')
      getValue() {
        return handler();
      }
    }

    const root = new Container().register(AlreadyAbortedProbeController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AlreadyAbortedProbeController }]),
      rootContainer: root,
    });
    const request = createRequest('/already-aborted-probe');
    request.isAborted = () => true;
    const response = createFastPathResponse();

    await dispatcher.dispatch(request, response);

    expect(handler).not.toHaveBeenCalled();
    expect(response.committed).toBe(false);
    expect(response.simpleJsonBody).toBeUndefined();
  });

  it('preserves adapter abort probes on cloned dispatch requests', async () => {
    let aborted = false;

    @Controller('/abort-probe')
    class AbortProbeController {
      @Get('/')
      getValue() {
        aborted = true;
        return { ok: true };
      }
    }

    const root = new Container().register(AbortProbeController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: AbortProbeController }]),
      rootContainer: root,
    });
    const request = createRequest('/abort-probe');
    request.isAborted = () => aborted;
    const response = createFastPathResponse();

    await dispatcher.dispatch(request, response);

    expect(response.committed).toBe(false);
    expect(response.simpleJsonBody).toBeUndefined();
  });

  it('formats empty fast-path statistics without NaN output', () => {
    const output = formatFastPathStats({
      fastPathRoutes: 0,
      fullPathRoutes: 0,
      routes: [],
      totalRoutes: 0,
    });

    expect(output).toContain('Fast path: 0 (0.0%)');
    expect(output).toContain('Full path: 0 (0.0%)');
    expect(output).not.toContain('NaN');
  });

  it('keeps strings and binary values on the generic success writer', async () => {
    @Controller('/generic-values')
    class GenericValuesController {
      @Get('/string')
      getString() {
        return 'plain';
      }

      @Get('/bytes')
      getBytes() {
        return Uint8Array.from([1, 2, 3]);
      }

      @Get('/buffer')
      getBuffer() {
        return Uint8Array.from([4, 5, 6]).buffer;
      }
    }

    const root = new Container().register(GenericValuesController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: GenericValuesController }]),
      rootContainer: root,
    });
    const stringResponse = createFastPathResponse();
    const bytesResponse = createFastPathResponse();
    const bufferResponse = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/generic-values/string'), stringResponse);
    await dispatcher.dispatch(createRequest('/generic-values/bytes'), bytesResponse);
    await dispatcher.dispatch(createRequest('/generic-values/buffer'), bufferResponse);

    expect(stringResponse.simpleJsonBody).toBeUndefined();
    expect(stringResponse.body).toBe('plain');
    expect(bytesResponse.simpleJsonBody).toBeUndefined();
    expect(bytesResponse.body).toEqual(Uint8Array.from([1, 2, 3]));
    expect(bufferResponse.simpleJsonBody).toBeUndefined();
    expect(bufferResponse.body).toBeInstanceOf(ArrayBuffer);
  });

  it('keeps ArrayBuffer values on the generic writer for range fallbacks', async () => {
    @Controller('/generic-range-fallback')
    class GenericRangeFallbackController {
      @Get('/buffer')
      getBuffer() {
        return Uint8Array.from([4, 5, 6]).buffer;
      }
    }

    const dispatcher = createDispatcher({
      conditionalRequest: {
        resolve() {
          return {
            exists: true,
            validators: { etag: { opaqueValue: 'buffer-v1', strength: 'strong' } },
          };
        },
      },
      handlerMapping: createHandlerMapping([{ controllerToken: GenericRangeFallbackController }]),
      rootContainer: new Container().register(GenericRangeFallbackController),
    });
    const malformedRangeResponse = createFastPathResponse();
    const ifRangeFallbackResponse = createFastPathResponse();

    await dispatcher.dispatch(
      createRequest('/generic-range-fallback/buffer', 'GET', { range: 'items=0-1' }),
      malformedRangeResponse,
    );
    await dispatcher.dispatch(
      createRequest('/generic-range-fallback/buffer', 'GET', {
        'if-range': '"buffer-v2"',
        range: 'bytes=0-1',
      }),
      ifRangeFallbackResponse,
    );

    for (const response of [malformedRangeResponse, ifRangeFallbackResponse]) {
      expect(response.simpleJsonBody).toBeUndefined();
      expect(response.body).toBeInstanceOf(ArrayBuffer);
      expect(response.headers['Accept-Ranges']).toBeUndefined();
      expect(response.headers['Content-Range']).toBeUndefined();
      expect(response.headers['Content-Length']).toBeUndefined();
    }
    expect(ifRangeFallbackResponse.headers.ETag).toBe('"buffer-v1"');
  });

  it('preserves explicit success headers and status on the simple JSON fast path', async () => {
    @Controller('/fast-json-contract')
    class FastJsonContractController {
      @Header('X-Contract', 'preserved')
      @HttpCode(202)
      @Get('/headers')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(FastJsonContractController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FastJsonContractController }]),
      rootContainer: root,
    });
    const response = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/fast-json-contract/headers'), response);

    expect(response.statusCode).toBe(202);
    expect(response.headers['X-Contract']).toBe('preserved');
    expect(response.simpleJsonBody).toEqual({ ok: true });
  });

  it('skips the simple JSON fast path for explicit non-JSON content types', async () => {
    @Controller('/fast-json-contract')
    class FastJsonContractController {
      @Header('Content-Type', 'application/vnd.custom')
      @Get('/custom-type')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(FastJsonContractController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FastJsonContractController }]),
      rootContainer: root,
    });
    const response = createFastPathResponse();

    await dispatcher.dispatch(createRequest('/fast-json-contract/custom-type'), response);

    expect(response.simpleJsonBody).toBeUndefined();
    expect(response.body).toEqual({ ok: true });
  });

  it.each(['abort', 'commit', 'continue'])('rechecks writability after pending canRender: %s', async (action) => {
    const entered = createDeferred();
    const available = createDeferred<boolean>();
    const render = vi.fn(() => '<main>missing</main>');
    const dispatcher = createDispatcher({
      errorRepresentation: {
        html: {
          canRender() {
            entered.resolve();
            return available.promise;
          },
          render,
        },
      },
      handlerMapping: createHandlerMapping([]),
      rootContainer: new Container(),
    });
    const controller = new AbortController();
    const request = createRequest('/missing', 'GET', { accept: 'text/html' });
    request.signal = controller.signal;
    const response = createResponse();
    const send = vi.spyOn(response, 'send');

    const pending = dispatcher.dispatch(request, response);
    await entered.promise;
    if (action === 'abort') controller.abort();
    if (action === 'commit') response.committed = true;
    available.resolve(true);
    await pending;

    if (action === 'continue') {
      expect(render).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledOnce();
      expect(response.statusCode).toBe(404);
      expect(response.body).toBe('<main>missing</main>');
    } else {
      expect(send).not.toHaveBeenCalled();
      expect(render).not.toHaveBeenCalled();
      expect(response.statusCode).toBeUndefined();
      expect(response.committed).toBe(action === 'commit');
    }
  });

  it('selects formatter by Accept header when content negotiation is configured', async () => {
    @Controller('/negotiation')
    class NegotiationController {
      @Produces('application/json', 'text/plain')
      @Get('/formatted')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationController);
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
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/negotiation/formatted', 'GET', { accept: 'text/plain' }), response);

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('text/plain');
    expect(response.body).toBe('plain:{"ok":true}');
  });

  it('selects formatter from mixed-case Accept array headers', async () => {
    @Controller('/negotiation-case')
    class NegotiationCaseController {
      @Produces('application/json', 'text/plain')
      @Get('/formatted')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationCaseController);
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
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationCaseController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest('/negotiation-case/formatted', 'GET', {
        aCcEpT: ['text/plain;q=0.9', 'application/json;q=0.1'],
      }),
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('text/plain');
    expect(response.body).toBe('plain:{"ok":true}');
  });

  it('ignores blank duplicate-case Accept headers before selecting the formatter', async () => {
    @Controller('/negotiation-duplicate-case')
    class NegotiationDuplicateCaseController {
      @Produces('application/json', 'text/plain')
      @Get('/formatted')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationDuplicateCaseController);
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
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationDuplicateCaseController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest('/negotiation-duplicate-case/formatted', 'GET', {
        Accept: '   ',
        aCcEpT: 'text/plain;q=1',
      }),
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('text/plain');
    expect(response.body).toBe('plain:{"ok":true}');
  });

  it('combines all duplicate-case Accept field values in wire order', async () => {
    @Controller('/negotiation-combined')
    class NegotiationCombinedController {
      @Produces('application/json', 'text/plain')
      @Get('/formatted')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationCombinedController);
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
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationCombinedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest('/negotiation-combined/formatted', 'GET', {
        Accept: ['application/json;q=0.8'],
        aCcEpT: ['text/plain;q=0.9'],
      }),
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('text/plain');
    expect(response.body).toBe('plain:{"ok":true}');
  });

  it('uses the configured default formatter for absent and blank Accept headers', async () => {
    @Controller('/negotiation-default-accept')
    class NegotiationDefaultAcceptController {
      @Produces('application/json', 'text/plain')
      @Get('/formatted')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationDefaultAcceptController);
    const dispatcher = createDispatcher({
      contentNegotiation: {
        defaultMediaType: 'text/plain',
        formatters: [
          {
            format(body) {
              return JSON.stringify(body);
            },
            mediaType: 'application/json',
          },
          {
            format(body) {
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationDefaultAcceptController }]),
      rootContainer: root,
    });

    for (const headers of [{}, { Accept: [' ', ''], aCcEpT: '   ' }]) {
      const response = createResponse();

      await dispatcher.dispatch(createRequest('/negotiation-default-accept/formatted', 'GET', headers), response);

      expect(response.statusCode).toBe(200);
      expect(response.headers['Content-Type']).toBe('text/plain');
      expect(response.body).toBe('plain:{"ok":true}');
    }
  });

  it('keeps negotiated formatter headers while suppressing HEAD bodies', async () => {
    @Controller('/negotiation-head')
    class NegotiationHeadController {
      @Produces('text/plain')
      @Head('/formatted')
      head() {
        return { ok: true };
      }

      @Produces('text/plain')
      @Get('/formatted')
      get() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationHeadController);
    const dispatcher = createDispatcher({
      contentNegotiation: {
        formatters: [
          {
            format(body) {
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationHeadController }]),
      rootContainer: root,
    });
    const getResponse = createResponse();
    const headResponse = createResponse();

    await dispatcher.dispatch(
      createRequest('/negotiation-head/formatted', 'GET', { accept: 'text/plain' }),
      getResponse,
    );
    await dispatcher.dispatch(
      createRequest('/negotiation-head/formatted', 'HEAD', { accept: 'text/plain' }),
      headResponse,
    );

    expect(getResponse.body).toBe('plain:{"ok":true}');
    expect(headResponse.statusCode).toBe(200);
    expect(headResponse.headers['Content-Type']).toBe(getResponse.headers['Content-Type']);
    expect(headResponse.body).toBeUndefined();
    expect(headResponse.committed).toBe(true);
  });

  it('preserves the implicit text content type while suppressing framework-managed HEAD bodies', async () => {
    @Controller('/plain-head')
    class PlainHeadController {
      @Head('/')
      head() {
        return 'plain response';
      }
    }

    const root = new Container().register(PlainHeadController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: PlainHeadController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/plain-head', 'HEAD'), response);

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('text/plain; charset=utf-8');
    expect(response.body).toBeUndefined();
    expect(response.committed).toBe(true);
  });

  it('preserves the implicit binary content type while suppressing framework-managed HEAD bodies', async () => {
    @Controller('/binary-head')
    class BinaryHeadController {
      @Head('/')
      head() {
        return new Uint8Array([1, 2, 3]);
      }
    }

    const root = new Container().register(BinaryHeadController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: BinaryHeadController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/binary-head', 'HEAD'), response);

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('application/octet-stream');
    expect(response.body).toBeUndefined();
    expect(response.committed).toBe(true);
  });

  it('returns 406 when Accept does not match available formatters', async () => {
    let handlerCalls = 0;

    @Controller('/negotiation')
    class NegotiationController {
      @Produces('application/json')
      @Get('/json-only')
      getValue() {
        handlerCalls += 1;
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationController);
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
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/negotiation/json-only', 'GET', { accept: 'text/plain' }), response);

    expect(response.statusCode).toBe(406);
    expect(response.body).toEqual({
      error: {
        code: 'NOT_ACCEPTABLE',
        details: undefined,
        message: 'No acceptable response representation found.',
        meta: undefined,
        requestId: undefined,
        status: 406,
      },
    });
    expect(response.headers.Vary).toBe('Accept');
    expect(response.committed).toBe(true);
    expect(handlerCalls).toBe(0);

    const deduplicatedResponse = createResponse();
    deduplicatedResponse.headers.Vary = 'Origin';
    deduplicatedResponse.headers.vary = 'accept';

    await dispatcher.dispatch(
      createRequest('/negotiation/json-only', 'GET', { accept: 'text/plain' }),
      deduplicatedResponse,
    );

    expect(deduplicatedResponse.headers.Vary).toBe('Origin, accept');
    expect(deduplicatedResponse.headers.vary).toBeUndefined();
    expect(handlerCalls).toBe(0);
  });

  it('returns 406 when Accept tokens are all q=0', async () => {
    @Controller('/negotiation')
    class NegotiationController {
      @Produces('application/json', 'text/plain')
      @Get('/q-zero')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationController);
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
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest('/negotiation/q-zero', 'GET', { accept: 'application/json;q=0, text/plain;q=0' }),
      response,
    );

    expect(response.statusCode).toBe(406);
    expect(response.body).toEqual({
      error: {
        code: 'NOT_ACCEPTABLE',
        details: undefined,
        message: 'No acceptable response representation found.',
        meta: undefined,
        requestId: undefined,
        status: 406,
      },
    });
  });

  it('does not leak @Header values onto 406 negotiation error responses', async () => {
    @Controller('/negotiation')
    class NegotiationController {
      @Header('X-Secret', 'sensitive')
      @Produces('application/json')
      @Get('/secret-header')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationController);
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
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/negotiation/secret-header', 'GET', { accept: 'text/plain' }), response);

    expect(response.statusCode).toBe(406);
    expect((response.headers as Record<string, unknown>)['X-Secret']).toBeUndefined();
  });

  it('falls back to default formatter for wildcard Accept header', async () => {
    @Controller('/negotiation')
    class NegotiationController {
      @Produces('application/json', 'text/plain')
      @Get('/wildcard')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationController);
    const dispatcher = createDispatcher({
      contentNegotiation: {
        defaultMediaType: 'text/plain',
        formatters: [
          {
            format(body) {
              return JSON.stringify(body);
            },
            mediaType: 'application/json',
          },
          {
            format(body) {
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/negotiation/wildcard', 'GET', { accept: '*/*' }), response);

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('text/plain');
    expect(response.body).toBe('plain:{"ok":true}');
  });

  it('excludes q=0 representations even when a wildcard accepts alternatives', async () => {
    @Controller('/negotiation-q-zero')
    class NegotiationQZeroController {
      @Produces('application/json', 'text/plain')
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationQZeroController);
    const dispatcher = createDispatcher({
      contentNegotiation: {
        defaultMediaType: 'text/plain',
        formatters: [
          {
            format(body) {
              return JSON.stringify(body);
            },
            mediaType: 'application/json',
          },
          {
            format(body) {
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationQZeroController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest('/negotiation-q-zero', 'GET', { accept: 'text/plain;q=0, */*;q=1' }),
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('application/json');
    expect(response.body).toBe('{"ok":true}');
  });

  it('accepts RFC qvalues with empty fractional parts for selection and exclusion', async () => {
    @Controller('/negotiation-rfc-qvalues')
    class NegotiationRfcQvaluesController {
      @Produces('application/json', 'text/plain')
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationRfcQvaluesController);
    const dispatcher = createDispatcher({
      contentNegotiation: {
        defaultMediaType: 'text/plain',
        formatters: [
          {
            format(body) {
              return JSON.stringify(body);
            },
            mediaType: 'application/json',
          },
          {
            format(body) {
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationRfcQvaluesController }]),
      rootContainer: root,
    });
    const qualityOneResponse = createResponse();
    const qualityZeroResponse = createResponse();

    await dispatcher.dispatch(
      createRequest('/negotiation-rfc-qvalues', 'GET', { accept: 'application/json;q=0.1, text/plain;q=1.' }),
      qualityOneResponse,
    );
    await dispatcher.dispatch(
      createRequest('/negotiation-rfc-qvalues', 'GET', { accept: 'text/plain;q=0., */*;q=1' }),
      qualityZeroResponse,
    );

    expect(qualityOneResponse.headers['Content-Type']).toBe('text/plain');
    expect(qualityOneResponse.body).toBe('plain:{"ok":true}');
    expect(qualityZeroResponse.headers['Content-Type']).toBe('application/json');
    expect(qualityZeroResponse.body).toBe('{"ok":true}');
  });

  it('rejects qvalues outside RFC bounds and precision', async () => {
    @Controller('/negotiation-invalid-qvalues')
    class NegotiationInvalidQvaluesController {
      @Produces('application/json')
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationInvalidQvaluesController);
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
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationInvalidQvaluesController }]),
      rootContainer: root,
    });

    for (const accept of ['application/json;q=1.0000', 'application/json;q=1.001']) {
      const response = createResponse();

      await dispatcher.dispatch(createRequest('/negotiation-invalid-qvalues', 'GET', { accept }), response);

      expect(response.statusCode).toBe(406);
    }
  });

  it('does not add Vary: Accept to unrelated 406 responses', async () => {
    @Controller('/unrelated-not-acceptable')
    class UnrelatedNotAcceptableController {
      @Get('/')
      getValue() {
        throw new NotAcceptableException('Application-defined 406.');
      }
    }

    const root = new Container().register(UnrelatedNotAcceptableController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: UnrelatedNotAcceptableController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/unrelated-not-acceptable'), response);

    expect(response.statusCode).toBe(406);
    expect(response.headers.Vary).toBeUndefined();
    expect(response.committed).toBe(true);
  });

  it('selects structured syntax suffix formatters deterministically', async () => {
    @Controller('/negotiation-suffix')
    class NegotiationSuffixController {
      @Produces('application/problem+json', 'text/plain')
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationSuffixController);
    const dispatcher = createDispatcher({
      contentNegotiation: {
        defaultMediaType: 'text/plain',
        formatters: [
          {
            format(body) {
              return `problem:${JSON.stringify(body)}`;
            },
            mediaType: 'application/problem+json',
          },
          {
            format(body) {
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationSuffixController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/negotiation-suffix', 'GET', { accept: 'application/*+json' }), response);

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('application/problem+json');
    expect(response.body).toBe('problem:{"ok":true}');
  });

  it('returns canonical 406 for malformed Accept quality values', async () => {
    @Controller('/negotiation-malformed')
    class NegotiationMalformedController {
      @Produces('application/json')
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationMalformedController);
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
      handlerMapping: createHandlerMapping([{ controllerToken: NegotiationMalformedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest('/negotiation-malformed', 'GET', { accept: 'application/json;q=2' }),
      response,
    );

    expect(response.statusCode).toBe(406);
    expect(response.body).toEqual({
      error: {
        code: 'NOT_ACCEPTABLE',
        details: undefined,
        message: 'No acceptable response representation found.',
        meta: undefined,
        requestId: undefined,
        status: 406,
      },
    });
  });

  it('adds canonical deduplicated Vary: Accept after native negotiation falls back', async () => {
    @Controller('/negotiation-native-fallback')
    class NegotiationNativeFallbackController {
      @Header('Vary', 'Origin, Accept')
      @Produces('application/json', 'text/plain')
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(NegotiationNativeFallbackController);
    const handlerMapping = createHandlerMapping([{ controllerToken: NegotiationNativeFallbackController }]);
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
              return `plain:${JSON.stringify(body)}`;
            },
            mediaType: 'text/plain',
          },
        ],
      },
      handlerMapping,
      rootContainer: root,
    });
    const request = createRequest('/negotiation-native-fallback', 'GET', { accept: 'text/plain' });
    const nativeMatch = handlerMapping.match(request);

    if (!nativeMatch || !dispatcher.dispatchNativeRoute) {
      throw new Error('Expected native route dispatch support.');
    }

    const response = createResponse();
    const handled = await dispatcher.dispatchNativeRoute(nativeMatch, request, response);

    expect(handled).toBe(false);

    await dispatcher.dispatch(request, response);

    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('text/plain');
    expect(response.headers.Vary).toBe('Origin, Accept');
    expect(response.body).toBe('plain:{"ok":true}');
  });

  describe('runMiddlewareChain with forRoutes filtering', () => {
    it('runs middleware with matching forRoutes path', async () => {
      const events: string[] = [];

      class LogMW implements Middleware {
        async handle(_ctx: MiddlewareContext, next: Next) {
          events.push('log');
          await next();
        }
      }

      const container = new Container();
      container.register(LogMW);
      const requestContext = { container } as any;
      const context = {
        request: createRequest('/cats'),
        requestContext,
        response: createResponse(),
      } as MiddlewareContext;
      const config = forRoutes(LogMW, '/cats');
      await runMiddlewareChain([config], context, async () => {
        events.push('handler');
      });

      expect(events).toEqual(['log', 'handler']);
    });

    it('skips middleware with non-matching forRoutes path', async () => {
      const events: string[] = [];

      class LogMW implements Middleware {
        async handle(_ctx: MiddlewareContext, next: Next) {
          events.push('log');
          await next();
        }
      }

      const container = new Container();
      container.register(LogMW);
      const requestContext = { container } as any;
      const context = {
        request: createRequest('/dogs'),
        requestContext,
        response: createResponse(),
      } as MiddlewareContext;
      const config = forRoutes(LogMW, '/cats');
      await runMiddlewareChain([config], context, async () => {
        events.push('handler');
      });

      expect(events).toEqual(['handler']);
    });

    it('supports wildcard in forRoutes', async () => {
      const events: string[] = [];

      class LogMW implements Middleware {
        async handle(_ctx: MiddlewareContext, next: Next) {
          events.push('log');
          await next();
        }
      }

      const container = new Container();
      container.register(LogMW);
      const requestContext = { container } as any;
      const context = {
        request: createRequest('/cats/123'),
        requestContext,
        response: createResponse(),
      } as MiddlewareContext;
      const config = forRoutes(LogMW, '/cats/*');
      await runMiddlewareChain([config], context, async () => {
        events.push('handler');
      });

      expect(events).toEqual(['log', 'handler']);
    });

    it('preserves middleware order with mixed forRoutes and unfiltered', async () => {
      const events: string[] = [];

      class MwA implements Middleware {
        async handle(_ctx: MiddlewareContext, next: Next) {
          events.push('A');
          await next();
        }
      }

      class MwB implements Middleware {
        async handle(_ctx: MiddlewareContext, next: Next) {
          events.push('B');
          await next();
        }
      }

      class MwC implements Middleware {
        async handle(_ctx: MiddlewareContext, next: Next) {
          events.push('C');
          await next();
        }
      }

      const container = new Container();
      container.register(MwA);
      container.register(MwB);
      container.register(MwC);
      const requestContext = { container } as any;
      const definitions = [MwA, forRoutes(MwB, '/cats'), MwC];

      const catsCtx = {
        request: createRequest('/cats'),
        requestContext,
        response: createResponse(),
      } as MiddlewareContext;
      await runMiddlewareChain(definitions, catsCtx, async () => {
        events.push('handler');
      });
      expect(events).toEqual(['A', 'B', 'C', 'handler']);

      events.length = 0;
      const dogsCtx = {
        request: createRequest('/dogs'),
        requestContext,
        response: createResponse(),
      } as MiddlewareContext;
      await runMiddlewareChain(definitions, dogsCtx, async () => {
        events.push('handler');
      });
      expect(events).toEqual(['A', 'C', 'handler']);
    });

    it('treats empty routes array as match-all', async () => {
      const events: string[] = [];

      class LogMW implements Middleware {
        async handle(_ctx: MiddlewareContext, next: Next) {
          events.push('log');
          await next();
        }
      }

      const container = new Container();
      container.register(LogMW);
      const requestContext = { container } as any;
      const context = {
        request: createRequest('/anything'),
        requestContext,
        response: createResponse(),
      } as MiddlewareContext;
      const config = forRoutes(LogMW);
      await runMiddlewareChain([config], context, async () => {
        events.push('handler');
      });

      expect(events).toEqual(['log', 'handler']);
    });
  });

  it('bypasses the default success writer when a handler returns SseResponse', async () => {
    const writes: string[] = [];

    @Controller('/events')
    class EventsController {
      @Get('/')
      stream(_input: undefined, ctx: ReturnType<typeof assertRequestContext>) {
        const sse = new SseResponse(ctx);
        sse.send({ ok: true }, { event: 'ready', id: 'evt-1' });
        sse.close();
        return sse;
      }
    }

    const root = new Container().register(EventsController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: EventsController }]),
      rootContainer: root,
    });

    const streamState = { closed: false };
    const response: FrameworkResponse & { body?: unknown } = {
      committed: false,
      headers: {},
      stream: {
        close() {
          streamState.closed = true;
        },
        get closed() {
          return streamState.closed;
        },
        write(chunk) {
          if (typeof chunk !== 'string') {
            throw new TypeError('Expected dispatcher SSE test to write string chunks.');
          }

          writes.push(chunk);
          return true;
        },
      },
      redirect(status, location) {
        this.setStatus(status);
        this.setHeader('Location', location);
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

    await dispatcher.dispatch(createRequest('/events', 'GET'), response);

    expect(response.body).toBeUndefined();
    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('text/event-stream; charset=utf-8');
    expect(writes).toEqual(['event: ready\nid: evt-1\ndata: {"ok":true}\n\n']);
  });

  it('streams AsyncIterable values returned from an @Sse handler as SSE frames', async () => {
    @Controller('/managed-events')
    class ManagedEventsController {
      @Sse('/')
      async *stream() {
        yield { data: { ok: true }, event: 'ready', id: 'evt-1', retry: 1000 };
        yield 'plain-message';
      }
    }

    const root = new Container().register(ManagedEventsController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedEventsController }]),
      rootContainer: root,
    });
    const response = createStreamingResponse();

    await dispatcher.dispatch(createRequest('/managed-events', 'GET'), response);

    expect(response.body).toBeUndefined();
    expect(response.statusCode).toBe(200);
    expect(response.headers['Content-Type']).toBe('text/event-stream; charset=utf-8');
    expect(response.stream.writes).toEqual([
      'event: ready\nid: evt-1\nretry: 1000\ndata: {"ok":true}\n\n',
      'data: plain-message\n\n',
    ]);
    expect(response.stream.closeCalls).toBe(1);
  });

  it('stops consuming managed SSE AsyncIterable sources when the request aborts', async () => {
    let cleanupCalled = false;
    const controller = new AbortController();

    @Controller('/managed-abort')
    class ManagedAbortController {
      @Sse('/')
      async *stream() {
        try {
          yield 'first';
          controller.abort(new Error('client disconnected'));
          yield 'after-abort';
        } finally {
          cleanupCalled = true;
        }
      }
    }

    const root = new Container().register(ManagedAbortController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedAbortController }]),
      rootContainer: root,
    });
    const request = createRequest('/managed-abort', 'GET');
    request.signal = controller.signal;
    const response = createStreamingResponse();

    await dispatcher.dispatch(request, response);

    expect(response.stream.writes).toEqual(['data: first\n\n']);
    expect(response.stream.closeCalls).toBe(1);
    expect(cleanupCalled).toBe(true);
  });

  it('stops consuming managed SSE AsyncIterable sources when the response stream closes', async () => {
    let cleanupCalled = false;
    const secondReadStarted = createDeferred();
    const pendingRead = createDeferred<IteratorResult<unknown>>();
    const source: AsyncIterable<unknown> = {
      [Symbol.asyncIterator]() {
        let readCount = 0;

        return {
          next() {
            readCount += 1;

            if (readCount === 1) {
              return Promise.resolve({ done: false, value: 'first' });
            }

            secondReadStarted.resolve();
            return pendingRead.promise;
          },
          return() {
            cleanupCalled = true;
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    };

    @Controller('/managed-disconnect')
    class ManagedDisconnectController {
      @Sse('/')
      stream() {
        return source;
      }
    }

    const root = new Container().register(ManagedDisconnectController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedDisconnectController }]),
      rootContainer: root,
    });
    const response = createStreamingResponse();

    const dispatch = dispatcher.dispatch(createRequest('/managed-disconnect', 'GET'), response);
    try {
      await withinSseDeadline(secondReadStarted.promise, 'second read to start');
      expect(response.stream.writes).toEqual(['data: first\n\n']);
      expect(response.stream.closeCalls).toBe(0);
      response.stream.emitClose();
      await withinSseDeadline(dispatch, 'dispatch to finish while the second read is pending');
    } finally {
      pendingRead.resolve({ done: true, value: undefined });
      await withinSseDeadline(dispatch, 'dispatch to finish after releasing the second read');
    }

    expect(response.stream.writes).toEqual(['data: first\n\n']);
    expect(response.stream.closeCalls).toBe(1);
    expect(cleanupCalled).toBe(true);
  });

  it.each(['abort', 'disconnect'] as const)(
    'awaits native async generator cleanup on %s during a pending read',
    async (termination) => {
      const controller = new AbortController();
      const secondReadStarted = createDeferred();
      const pendingRead = createDeferred();
      const transportClosed = createDeferred();
      let generatorFinallyReached = false;

      async function* source() {
        try {
          yield 'first';
          secondReadStarted.resolve();
          await pendingRead.promise;
          yield 'unreachable';
        } finally {
          generatorFinallyReached = true;
        }
      }

      @Controller('/managed-pending-read')
      class ManagedPendingReadController {
        @Sse('/')
        stream() {
          return source();
        }
      }

      const root = new Container().register(ManagedPendingReadController);
      const dispatcher = createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: ManagedPendingReadController }]),
        rootContainer: root,
      });
      const request = createRequest('/managed-pending-read', 'GET');
      if (termination === 'abort') {
        request.signal = controller.signal;
      }
      const response = createStreamingResponse();
      const framesAtClose: Array<string | Uint8Array> = [];
      const close = response.stream.close.bind(response.stream);
      response.stream.close = () => {
        framesAtClose.push(...response.stream.writes);
        close();
        transportClosed.resolve();
      };
      let dispatchSettled = false;
      const dispatch = dispatcher.dispatch(request, response).finally(() => {
        dispatchSettled = true;
      });
      try {
        await withinSseDeadline(secondReadStarted.promise, 'second read to start');
        if (termination === 'abort') {
          controller.abort(new Error('client disconnected'));
        } else {
          response.stream.emitClose();
        }
        await withinSseDeadline(transportClosed.promise, 'transport to close');
        expect(framesAtClose).toEqual(['data: first\n\n']);
        expect(response.stream.closeCalls).toBe(1);
        expect(dispatchSettled).toBe(false);
        expect(generatorFinallyReached).toBe(false);
      } finally {
        pendingRead.resolve();
        await withinSseDeadline(dispatch, 'dispatch to finish after releasing the second read');
      }

      expect(response.stream.writes).toEqual(['data: first\n\n']);
      expect(response.stream.closeCalls).toBe(1);
      expect(generatorFinallyReached).toBe(true);
    },
  );

  it('finishes managed SSE iterator cleanup before disposing the request scope', async () => {
    const controller = new AbortController();
    const secondReadStarted = createDeferred();
    const cleanupStarted = createDeferred();
    let cleanupFinished = false;
    const cleanupGate = createDeferred();
    const pendingRead = createDeferred<IteratorResult<unknown>>();
    const source: AsyncIterable<unknown> = {
      [Symbol.asyncIterator]() {
        let readCount = 0;

        return {
          next() {
            readCount += 1;

            if (readCount === 1) {
              return Promise.resolve({ done: false, value: 'first' });
            }

            secondReadStarted.resolve();
            return pendingRead.promise;
          },
          async return() {
            cleanupStarted.resolve();
            await cleanupGate.promise;
            cleanupFinished = true;
            return { done: true, value: undefined };
          },
        };
      },
    };

    @ScopeDecorator('request')
    @Controller('/managed-cleanup-order')
    class ManagedCleanupOrderController {
      @Sse('/')
      stream() {
        return source;
      }
    }

    const root = new CountingContainer().register(ManagedCleanupOrderController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedCleanupOrderController }]),
      rootContainer: root,
    });
    const request = createRequest('/managed-cleanup-order', 'GET');
    request.signal = controller.signal;
    const response = createStreamingResponse();

    const dispatch = dispatcher.dispatch(request, response);
    try {
      await withinSseDeadline(secondReadStarted.promise, 'second read to start');
      controller.abort(new Error('client disconnected'));
      await withinSseDeadline(cleanupStarted.promise, 'iterator cleanup to start');

      expect(cleanupFinished).toBe(false);
      expect(root.requestScopeDisposeCount).toBe(0);
    } finally {
      cleanupGate.resolve();
      pendingRead.resolve({ done: true, value: undefined });
      await withinSseDeadline(dispatch, 'dispatch to finish');
    }

    expect(cleanupFinished).toBe(true);
    expect(root.requestScopeDisposeCount).toBe(1);
  });

  it('reports managed SSE iterator cleanup failures without replacing a committed response', async () => {
    const controller = new AbortController();
    const cleanupError = new Error('iterator cleanup failed');
    const logger = { error: vi.fn() };
    const onRequestError = vi.fn();
    const secondReadStarted = createDeferred();
    const pendingRead = createDeferred<IteratorResult<unknown>>();
    const source: AsyncIterable<unknown> = {
      [Symbol.asyncIterator]() {
        let readCount = 0;

        return {
          next() {
            readCount += 1;

            if (readCount === 1) {
              return Promise.resolve({ done: false, value: 'first' });
            }

            secondReadStarted.resolve();
            return pendingRead.promise;
          },
          return() {
            return Promise.reject(cleanupError);
          },
        };
      },
    };

    @Controller('/managed-cleanup-error')
    class ManagedCleanupErrorController {
      @Sse('/')
      stream() {
        return source;
      }
    }

    const root = new Container().register(ManagedCleanupErrorController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedCleanupErrorController }]),
      logger,
      observers: [{ onRequestError }],
      rootContainer: root,
    });
    const request = createRequest('/managed-cleanup-error', 'GET');
    request.signal = controller.signal;
    const response = createStreamingResponse();

    const dispatch = dispatcher.dispatch(request, response);
    try {
      await withinSseDeadline(secondReadStarted.promise, 'second read to start');
      controller.abort(new Error('client disconnected'));
      await withinSseDeadline(dispatch, 'dispatch to finish while the second read is pending');
    } finally {
      pendingRead.resolve({ done: true, value: undefined });
      await withinSseDeadline(dispatch, 'dispatch to finish after releasing the second read');
    }

    expect(onRequestError).toHaveBeenCalledWith(expect.any(Object), cleanupError);
    expect(logger.error).toHaveBeenCalledWith(
      'Managed SSE iterator cleanup threw an error.',
      cleanupError,
      'HttpDispatcher',
    );
    expect(response.body).toBeUndefined();
    expect(response.stream.closeCalls).toBe(1);
  });

  it('waits for drain when managed SSE writes report backpressure', async () => {
    const firstDrainStarted = createDeferred();
    const firstDrain = createDeferred();
    const secondWrite = createDeferred();
    let firstDrainReleased = false;
    function releaseDrain() {
      firstDrainReleased = true;
      firstDrain.resolve();
    }

    const secondReadAfterDrain: boolean[] = [];
    @Controller('/managed-backpressure')
    class ManagedBackpressureController {
      @Sse('/')
      async *stream() {
        yield 'one';
        secondReadAfterDrain.push(firstDrainReleased);
        yield 'two';
      }
    }

    const root = new Container().register(ManagedBackpressureController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedBackpressureController }]),
      rootContainer: root,
    });
    const response = createStreamingResponse();
    const firstFrame = 'data: one\n\n';
    const secondFrame = 'data: two\n\n';
    const secondWriteAfterDrain: boolean[] = [];
    const framesAtClose: Array<string | Uint8Array> = [];
    const write = response.stream.write.bind(response.stream);
    response.stream.write = (frame) => {
      write(frame);
      if (frame === secondFrame) {
        secondWriteAfterDrain.push(firstDrainReleased);
        secondWrite.resolve();
      }
      return frame !== firstFrame;
    };
    response.stream.waitForDrain = () => {
      firstDrainStarted.resolve();
      return firstDrain.promise;
    };
    const close = response.stream.close.bind(response.stream);
    response.stream.close = () => {
      framesAtClose.push(...response.stream.writes);
      close();
    };

    const dispatch = dispatcher.dispatch(createRequest('/managed-backpressure', 'GET'), response);
    try {
      await withinSseDeadline(firstDrainStarted.promise, 'first drain to start');
      expect(response.stream.writes).toEqual([firstFrame]);
      expect(response.stream.closeCalls).toBe(0);
      releaseDrain();
      await withinSseDeadline(secondWrite.promise, 'second SSE frame to be written');
    } finally {
      releaseDrain();
      await withinSseDeadline(dispatch, 'dispatch to finish');
    }

    expect(secondReadAfterDrain).toEqual([true]);
    expect(secondWriteAfterDrain).toEqual([true]);
    expect(response.stream.writes).toEqual([firstFrame, secondFrame]);
    expect(framesAtClose).toEqual([firstFrame, secondFrame]);
    expect(response.stream.closeCalls).toBe(1);
  });

  it('closes managed SSE streams and notifies error observers when sources throw after commit', async () => {
    const events: string[] = [];
    const observer = {
      onRequestError(_context: RequestObservationContext, error: unknown) {
        events.push(`observer:${error instanceof Error ? error.message : 'unknown'}`);
      },
    };

    @Controller('/managed-error')
    class ManagedErrorController {
      @Sse('/')
      async *stream() {
        yield 'first';
        throw new Error('source failed');
      }
    }

    const root = new Container().register(ManagedErrorController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedErrorController }]),
      observers: [observer],
      rootContainer: root,
    });
    const response = createStreamingResponse();
    const close = response.stream.close.bind(response.stream);
    response.stream.close = () => {
      events.push('stream:close');
      close();
    };

    await dispatcher.dispatch(createRequest('/managed-error', 'GET'), response);

    expect(response.stream.writes).toEqual(['data: first\n\n']);
    expect(response.stream.closeCalls).toBe(1);
    expect(events).toEqual(['stream:close', 'observer:source failed']);
    expect(response.body).toBeUndefined();
  });

  it('rejects managed SSE AsyncIterable sources when the adapter exposes no response stream', async () => {
    const events: string[] = [];
    const observer = {
      onRequestError(_context: RequestObservationContext, error: unknown) {
        events.push(`observer:${error instanceof Error ? error.message : 'unknown'}`);
      },
    };

    @Controller('/managed-no-stream')
    class ManagedNoStreamController {
      @Sse('/')
      async *stream() {
        yield 'first';
      }
    }

    const root = new Container().register(ManagedNoStreamController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedNoStreamController }]),
      observers: [observer],
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/managed-no-stream', 'GET'), response);

    expect(response.committed).toBe(true);
    expect(response.statusCode).toBe(500);
    expect(response.body).toEqual({
      error: expect.objectContaining({
        status: 500,
        message: 'Internal server error.',
      }),
    });
    expect(events).toEqual(['observer:Managed SSE requires adapter-provided response.stream support.']);
  });

  it('keeps @Sse handlers on the full path instead of the simple JSON fast path', async () => {
    @Controller('/managed-fast-path')
    class ManagedFastPathController {
      @Sse('/')
      async *stream() {
        yield { ok: true };
      }
    }

    const root = new Container().register(ManagedFastPathController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedFastPathController }]),
      rootContainer: root,
    });
    const response = createStreamingResponse();

    await dispatcher.dispatch(createRequest('/managed-fast-path', 'GET'), response);

    expect(response.stream.writes).toEqual(['data: {"ok":true}\n\n']);
    expect(getDispatcherFastPathStats(dispatcher)?.fastPathRoutes).toBe(0);
    expect(getDispatcherFastPathStats(dispatcher)?.fullPathRoutes).toBe(1);
  });

  it('dispatches a GET route through middleware, guards, interceptors, and controller', async () => {
    const events: string[] = [];

    class AppMiddleware {
      async handle(_context: MiddlewareContext, next: () => Promise<void>) {
        events.push('app:before');
        await next();
        events.push('app:after');
      }
    }

    class ModuleMiddleware {
      async handle(_context: MiddlewareContext, next: () => Promise<void>) {
        events.push('module:before');
        await next();
        events.push('module:after');
      }
    }

    class HealthGuard {
      canActivate() {
        events.push('guard');
      }
    }

    class HealthInterceptor {
      async intercept(_context: InterceptorContext, next: { handle(): Promise<unknown> }) {
        events.push('interceptor:before');
        const result = await next.handle();
        events.push('interceptor:after');
        return result;
      }
    }

    @Controller('/health')
    class HealthController {
      @Get('/:id')
      @UseGuards(HealthGuard)
      @UseInterceptors(HealthInterceptor)
      getHealth(_input: unknown, ctx: ReturnType<typeof assertRequestContext>) {
        events.push('handler');
        return {
          currentRequestId: getCurrentRequestContext()?.requestId,
          id: ctx.request.params.id,
          ok: true,
        };
      }
    }

    const root = new Container().register(
      AppMiddleware,
      ModuleMiddleware,
      HealthGuard,
      HealthInterceptor,
      HealthController,
    );
    const dispatcher = createDispatcher({
      appMiddleware: [AppMiddleware],
      handlerMapping: createHandlerMapping([
        {
          controllerToken: HealthController,
          moduleMiddleware: [ModuleMiddleware],
        },
      ]),
      rootContainer: root,
    });

    const response = createResponse();
    await dispatcher.dispatch(createRequest('/health/123', 'GET', { 'x-request-id': 'req-health-123' }), response);

    expect(response.body).toEqual({
      currentRequestId: 'req-health-123',
      id: '123',
      ok: true,
    });
    expect(events).toEqual([
      'app:before',
      'module:before',
      'guard',
      'interceptor:before',
      'handler',
      'interceptor:after',
      'module:after',
      'app:after',
    ]);
  });

  it('runs global interceptors before route interceptors', async () => {
    const events: string[] = [];

    class GlobalInterceptor {
      async intercept(_context: InterceptorContext, next: { handle(): Promise<unknown> }) {
        events.push('global:before');
        const value = await next.handle();
        events.push('global:after');
        return value;
      }
    }

    class RouteInterceptor {
      async intercept(_context: InterceptorContext, next: { handle(): Promise<unknown> }) {
        events.push('route:before');
        const value = await next.handle();
        events.push('route:after');
        return value;
      }
    }

    @Controller('/interceptor-order')
    class OrderedController {
      @Get('/')
      @UseInterceptors(RouteInterceptor)
      getValue() {
        events.push('handler');
        return { ok: true };
      }
    }

    const root = new Container().register(GlobalInterceptor, RouteInterceptor, OrderedController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: OrderedController }]),
      interceptors: [GlobalInterceptor],
      rootContainer: root,
    });

    const response = createResponse();
    await dispatcher.dispatch(createRequest('/interceptor-order', 'GET'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(events).toEqual(['global:before', 'route:before', 'handler', 'route:after', 'global:after']);
  });

  it('notifies request observers across start, match, success, error, and finish seams', async () => {
    const events: string[] = [];

    class RequestLogger {
      onHandlerMatched(context: RequestObservationContext) {
        events.push(`match:${context.handler?.methodName}`);
      }

      onRequestError(context: RequestObservationContext) {
        events.push(`error:${context.requestContext.requestId ?? 'none'}`);
      }

      onRequestFinish(context: RequestObservationContext) {
        events.push(`finish:${context.requestContext.request.path}`);
      }

      onRequestStart(context: RequestObservationContext) {
        events.push(`start:${context.requestContext.requestId ?? 'none'}`);
      }

      onRequestSuccess(context: RequestObservationContext, value: unknown) {
        events.push(`success:${context.handler?.methodName}:${String((value as { ok?: boolean }).ok)}`);
      }
    }

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }

      @Get('/boom')
      fail() {
        throw new Error('boom');
      }
    }

    const root = new Container().register(RequestLogger, HealthController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: HealthController }]),
      observers: [RequestLogger],
      rootContainer: root,
    });

    const successResponse = createResponse();
    await dispatcher.dispatch(createRequest('/health', 'GET', { 'x-request-id': 'req-observer-1' }), successResponse);

    const errorResponse = createResponse();
    await dispatcher.dispatch(
      createRequest('/health/boom', 'GET', { 'x-request-id': 'req-observer-2' }),
      errorResponse,
    );

    expect(events).toEqual([
      'start:req-observer-1',
      'match:getHealth',
      'success:getHealth:true',
      'finish:/health',
      'start:req-observer-2',
      'match:fail',
      'error:req-observer-2',
      'finish:/health/boom',
    ]);
  });

  it('isolates request start and handler matched observer failures from request execution', async () => {
    const events: string[] = [];

    const observer = {
      onHandlerMatched() {
        events.push('match');
        throw new Error('match observer failed');
      },
      onRequestFinish() {
        events.push('finish');
      },
      onRequestStart() {
        events.push('start');
        throw new Error('start observer failed');
      },
    };

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        events.push('handler');
        return { ok: true };
      }
    }

    const root = new Container().register(HealthController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: HealthController }]),
      observers: [observer],
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/health', 'GET', { 'x-request-id': 'req-observer-isolation' }), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(events).toEqual(['start', 'match', 'handler', 'finish']);
  });

  it('keeps later observers ordered and terminally complete when an earlier observer throws', async () => {
    // Given
    const events: string[] = [];
    const logger = { error: vi.fn() };
    const failingObserver = {
      onHandlerMatched() {
        throw new Error('matched observer failed');
      },
      onRequestError() {
        throw new Error('error observer failed');
      },
      onRequestFinish() {
        throw new Error('finish observer failed');
      },
      onRequestStart() {
        throw new Error('start observer failed');
      },
      onRequestSuccess() {
        throw new Error('success observer failed');
      },
    };
    const terminalObserver = {
      onHandlerMatched() {
        events.push('matched');
      },
      onRequestError() {
        events.push('error');
      },
      onRequestFinish() {
        events.push('finish');
      },
      onRequestStart() {
        events.push('start');
      },
      onRequestSuccess() {
        events.push('success');
      },
    };

    @Controller('/observer-order')
    class ObserverOrderController {
      @Get('/failure')
      fail() {
        throw new Error('handler failed');
      }

      @Get('/success')
      succeed() {
        return { ok: true };
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ObserverOrderController }]),
      logger,
      observers: [failingObserver, terminalObserver],
      rootContainer: new Container().register(ObserverOrderController),
    });

    // When
    await dispatcher.dispatch(createRequest('/observer-order/success', 'GET'), createResponse());
    await dispatcher.dispatch(createRequest('/observer-order/failure', 'GET'), createResponse());

    // Then
    expect(events).toEqual(['start', 'matched', 'success', 'finish', 'start', 'matched', 'error', 'finish']);
    expect(logger.error).toHaveBeenCalledTimes(8);
  });

  it('routes observer and request-scope disposal failures through the dispatcher logger', async () => {
    const logger = {
      error: vi.fn(),
    };
    const observer = {
      onRequestStart() {
        throw new Error('observer seam failed');
      },
    };

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    const root = new Container().register(HealthController);
    const createRequestScope = root.createRequestScope.bind(root);

    vi.spyOn(root, 'createRequestScope').mockImplementation(() => {
      const scope = createRequestScope();
      const dispose = scope.dispose.bind(scope);

      scope.dispose = async () => {
        await dispose();
        throw new Error('scope dispose failed');
      };

      return scope;
    });

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: HealthController }]),
      logger,
      observers: [observer],
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/health', 'GET', { 'x-request-id': 'req-logger-seam' }), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(logger.error).toHaveBeenNthCalledWith(
      1,
      'Request observer threw an unhandled error.',
      expect.objectContaining({ message: 'observer seam failed' }),
      'HttpDispatcher',
    );
    expect(logger.error).toHaveBeenNthCalledWith(
      2,
      'Request-scoped container dispose threw an error.',
      expect.objectContaining({ message: 'scope dispose failed' }),
      'HttpDispatcher',
    );
  });

  it('sets the correlation response header before downstream code commits the response', async () => {
    @Controller('/correlation')
    class CorrelationController {
      @Get('/')
      getValue() {
        return { ok: true };
      }
    }

    const root = new Container().register(CorrelationController);
    const dispatcher = createDispatcher({
      appMiddleware: [createCorrelationMiddleware()],
      handlerMapping: createHandlerMapping([{ controllerToken: CorrelationController }]),
      rootContainer: root,
    });
    const response = createResponse();
    response.setHeader = function setHeader(name, value) {
      if (this.committed) {
        throw new Error(`setHeader after commit: ${name}`);
      }

      this.headers[name] = value;
    };

    await dispatcher.dispatch(createRequest('/correlation', 'GET'), response);

    expect(response.statusCode).toBe(200);
    expect(response.headers['x-request-id']).toEqual(expect.any(String));
  });

  it('passes matched handler metadata to request error observers', async () => {
    const events: string[] = [];

    class RequestLogger {
      onRequestError(context: RequestObservationContext) {
        events.push(`error:${context.handler?.methodName ?? 'none'}`);
      }
    }

    @Controller('/health')
    class HealthController {
      @Get('/boom')
      fail() {
        throw new Error('boom');
      }
    }

    const root = new Container().register(RequestLogger, HealthController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: HealthController }]),
      observers: [RequestLogger],
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest('/health/boom', 'GET', { 'x-request-id': 'req-observer-handler' }),
      response,
    );

    expect(response.statusCode).toBe(500);
    expect(events).toEqual(['error:fail']);
  });

  it('reuses adapter-native route handoff without rematching while preserving params, lifecycle, observers, and response policy', async () => {
    const events: string[] = [];
    const appMiddleware = {
      async handle(context: MiddlewareContext, next: Next) {
        events.push(`middleware:before:${context.request.path}`);
        await next();
        events.push(`middleware:after:${context.request.path}`);
      },
    };
    const guard = {
      canActivate(context: GuardContext) {
        events.push(`guard:${context.requestContext.request.params.id ?? 'missing'}`);
        return true;
      },
    };
    const interceptor = {
      async intercept(context: InterceptorContext, next: CallHandler) {
        events.push(`interceptor:before:${context.handler.route.path}`);
        const result = await next.handle();
        events.push(`interceptor:after:${context.handler.route.path}`);
        return result;
      },
    };
    const observer = {
      onHandlerMatched(context: RequestObservationContext) {
        events.push(`observer:matched:${context.handler?.route.path ?? 'none'}`);
      },
      onRequestFinish(context: RequestObservationContext) {
        events.push(`observer:finish:${context.requestContext.request.params.id ?? 'missing'}`);
      },
      onRequestStart(context: RequestObservationContext) {
        events.push(`observer:start:${context.requestContext.request.path}`);
      },
      onRequestSuccess(_context: RequestObservationContext, value: unknown) {
        events.push(
          `observer:success:${typeof value === 'object' && value && 'id' in value ? String((value as { id: string }).id) : 'none'}`,
        );
      },
    };

    @Controller('/native')
    class NativeController {
      @Get('/:id')
      @Header('X-Native-Handoff', 'enabled')
      @HttpCode(201)
      @UseGuards(guard)
      @UseInterceptors(interceptor)
      getById(_input: undefined, context: RequestContext) {
        events.push(`handler:${context.request.params.id}`);
        return { id: context.request.params.id };
      }
    }

    const root = new Container().register(NativeController);
    const baseMapping = createHandlerMapping([{ controllerToken: NativeController }]);
    const handlerMapping = {
      descriptors: baseMapping.descriptors,
      match: vi.fn(() => {
        throw new Error('native route handoff should bypass handlerMapping.match');
      }),
    };
    const dispatcher = createDispatcher({
      appMiddleware: [appMiddleware],
      handlerMapping,
      observers: [observer],
      rootContainer: root,
    });
    const descriptor = baseMapping.descriptors[0];

    if (!descriptor) {
      throw new Error('Expected one native route descriptor.');
    }

    const request = attachFrameworkRequestNativeRouteHandoff(createRequest('/native/123'), {
      descriptor,
      params: { id: '123' },
    });
    const response = createResponse();

    await dispatcher.dispatch(request, response);

    expect(handlerMapping.match).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(201);
    expect(response.headers['X-Native-Handoff']).toBe('enabled');
    expect(response.body).toEqual({ id: '123' });
    expect(events).toEqual([
      'observer:start:/native/123',
      'middleware:before:/native/123',
      'observer:matched:/native/:id',
      'guard:123',
      'interceptor:before:/native/:id',
      'handler:123',
      'interceptor:after:/native/:id',
      'middleware:after:/native/123',
      'observer:success:123',
      'observer:finish:123',
    ]);
  });

  it('preserves fast-path eligibility on cloned native route descriptors', async () => {
    @Controller('/native-fast')
    class NativeFastController {
      @Get('/:id')
      getById(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id };
      }
    }

    const root = new CountingContainer().register(NativeFastController);
    const baseMapping = createHandlerMapping([{ controllerToken: NativeFastController }]);
    const handlerMapping = {
      descriptors: baseMapping.descriptors,
      match: vi.fn(() => {
        throw new Error('native route handoff should bypass handlerMapping.match');
      }),
    };
    const dispatcher = createDispatcher({
      handlerMapping,
      rootContainer: root,
    });
    const descriptor = dispatcher.describeRoutes?.()[0];

    if (!descriptor) {
      throw new Error('Expected one cloned native route descriptor.');
    }

    const request = attachFrameworkRequestNativeRouteHandoff(createRequest('/native-fast/123'), {
      descriptor,
      params: { id: '123' },
    });
    const response = createResponse();

    await dispatcher.dispatch(request, response);

    expect(handlerMapping.match).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ id: '123' });
    expect(root.requestScopeCreateCount).toBe(0);
  });

  it('emits fast-path debug headers for adapter-native route handoffs when explicitly enabled', async () => {
    @Controller('/native-debug')
    class NativeDebugController {
      @Get('/:id')
      getById(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id };
      }
    }

    const root = new Container().register(NativeDebugController);
    const baseMapping = createHandlerMapping([{ controllerToken: NativeDebugController }]);
    const handlerMapping = {
      descriptors: baseMapping.descriptors,
      match: vi.fn(() => {
        throw new Error('native route handoff should bypass handlerMapping.match');
      }),
    };
    const dispatcher = createDispatcher({
      fastPathDebugHeaders: true,
      handlerMapping,
      rootContainer: root,
    });
    const descriptor = dispatcher.describeRoutes?.()[0];

    if (!descriptor) {
      throw new Error('Expected one cloned native route descriptor.');
    }

    const request = attachFrameworkRequestNativeRouteHandoff(createRequest('/native-debug/123'), {
      descriptor,
      params: { id: '123' },
    });
    const response = createResponse();

    await dispatcher.dispatchNativeRoute?.({ descriptor, params: { id: '123' } }, request, response);

    expect(handlerMapping.match).not.toHaveBeenCalled();
    expect(response.headers['X-Fluo-Path']).toBe('fast; route=GET:/native-debug/:id');
    expect(response.body).toEqual({ id: '123' });
  });

  it('reuses adapter-native route handoff on error paths without rematching', async () => {
    const events: string[] = [];
    const observer = {
      onRequestError(_context: RequestObservationContext, error: unknown) {
        events.push(`error:${error instanceof Error ? error.message : String(error)}`);
      },
      onRequestFinish(context: RequestObservationContext) {
        events.push(`finish:${context.requestContext.request.params.id ?? 'missing'}`);
      },
    };

    @Controller('/native-errors')
    class NativeErrorController {
      @Get('/:id')
      explode(_input: undefined, context: RequestContext) {
        throw new Error(`boom:${context.request.params.id}`);
      }
    }

    const root = new Container().register(NativeErrorController);
    const baseMapping = createHandlerMapping([{ controllerToken: NativeErrorController }]);
    const handlerMapping = {
      descriptors: baseMapping.descriptors,
      match: vi.fn(() => {
        throw new Error('native route handoff should bypass handlerMapping.match');
      }),
    };
    const dispatcher = createDispatcher({
      handlerMapping,
      observers: [observer],
      rootContainer: root,
    });
    const descriptor = baseMapping.descriptors[0];

    if (!descriptor) {
      throw new Error('Expected one native error route descriptor.');
    }

    const request = attachFrameworkRequestNativeRouteHandoff(createRequest('/native-errors/7'), {
      descriptor,
      params: { id: '7' },
    });
    const response = createResponse();

    await dispatcher.dispatch(request, response);

    expect(handlerMapping.match).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(500);
    expect(response.body).toEqual({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        details: undefined,
        message: 'Internal server error.',
        meta: undefined,
        requestId: undefined,
        status: 500,
      },
    });
    expect(events).toEqual(['error:boom:7', 'finish:7']);
  });

  it('rematches when app middleware rewrites a request carrying adapter-native route handoff', async () => {
    @Controller('/native')
    class NativeController {
      @Get('/:id')
      getNative(_input: undefined, context: RequestContext) {
        return { route: 'native', id: context.request.params.id };
      }
    }

    @Controller('/rewritten')
    class RewrittenController {
      @Get('/:id')
      getRewritten(_input: undefined, context: RequestContext) {
        return { route: 'rewritten', id: context.request.params.id };
      }
    }

    const root = new Container().register(NativeController, RewrittenController);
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
          async handle(context, next) {
            context.request.path = '/rewritten/456';
            context.request.url = '/rewritten/456';
            await next();
          },
        },
      ],
      handlerMapping,
      rootContainer: root,
    });
    const nativeDescriptor = baseMapping.descriptors.find(
      (descriptor) => descriptor.controllerToken === NativeController,
    );

    if (!nativeDescriptor) {
      throw new Error('Expected native route descriptor.');
    }

    const request = attachFrameworkRequestNativeRouteHandoff(createRequest('/native/123'), {
      descriptor: nativeDescriptor,
      params: { id: '123' },
    });
    const response = createResponse();

    await dispatcher.dispatch(request, response);

    expect(handlerMapping.match).toHaveBeenCalledTimes(1);
    expect(response.body).toEqual({ route: 'rewritten', id: '456' });
  });

  it('consumes a FrameworkRequest native route handoff after a successful dispatch', async () => {
    @Controller('/native-once')
    class NativeOnceController {
      @Get('/:id')
      getNative(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id };
      }
    }

    const root = new Container().register(NativeOnceController);
    const baseMapping = createHandlerMapping([{ controllerToken: NativeOnceController }]);
    const handlerMapping = {
      descriptors: baseMapping.descriptors,
      match: vi.fn(baseMapping.match.bind(baseMapping)),
    };
    const dispatcher = createDispatcher({ handlerMapping, rootContainer: root });
    const descriptor = baseMapping.descriptors[0];

    if (!descriptor) {
      throw new Error('Expected one native route descriptor.');
    }

    const request = attachFrameworkRequestNativeRouteHandoff(createRequest('/native-once/123'), {
      descriptor,
      params: { id: '123' },
    });

    await dispatcher.dispatch(request, createResponse());
    expect(Reflect.get(request, Symbol.for('fluo.http.nativeRouteHandoff'))).toBeUndefined();
    const secondResponse = createResponse();
    await dispatcher.dispatch(request, secondResponse);

    expect(handlerMapping.match).toHaveBeenCalledTimes(1);
    expect(secondResponse.body).toEqual({ id: '123' });
  });

  it('consumes a FrameworkRequest native route handoff after an error dispatch', async () => {
    @Controller('/native-once-error')
    class NativeOnceErrorController {
      @Get('/:id')
      getNative() {
        throw new Error('native route failure');
      }
    }

    const root = new Container().register(NativeOnceErrorController);
    const baseMapping = createHandlerMapping([{ controllerToken: NativeOnceErrorController }]);
    const handlerMapping = {
      descriptors: baseMapping.descriptors,
      match: vi.fn(baseMapping.match.bind(baseMapping)),
    };
    const dispatcher = createDispatcher({ handlerMapping, rootContainer: root });
    const descriptor = baseMapping.descriptors[0];

    if (!descriptor) {
      throw new Error('Expected one native error route descriptor.');
    }

    const request = attachFrameworkRequestNativeRouteHandoff(createRequest('/native-once-error/123'), {
      descriptor,
      params: { id: '123' },
    });

    await dispatcher.dispatch(request, createResponse());
    expect(Reflect.get(request, Symbol.for('fluo.http.nativeRouteHandoff'))).toBeUndefined();
    await dispatcher.dispatch(request, createResponse());

    expect(handlerMapping.match).toHaveBeenCalledTimes(1);
  });

  it('returns a canonical 403 response when a guard denies the request', async () => {
    class DenyGuard {
      canActivate() {
        return false;
      }
    }

    @Controller('/secure')
    class SecureController {
      @Get('/resource')
      @UseGuards(DenyGuard)
      getSecure() {
        return { ok: true };
      }
    }

    const root = new Container().register(DenyGuard, SecureController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: SecureController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/secure/resource'), response);

    expect(response.statusCode).toBe(403);
    expect(response.body).toEqual({
      error: {
        code: 'FORBIDDEN',
        details: undefined,
        message: 'Access denied.',
        meta: undefined,
        requestId: undefined,
        status: 403,
      },
    });
  });

  it('returns a canonical 404 response when no route matches', async () => {
    @Controller('/known')
    class KnownController {
      @Get('/')
      getKnown() {
        return { ok: true };
      }
    }

    const root = new Container().register(KnownController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: KnownController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/missing', 'GET', { 'x-request-id': 'req-missing-404' }), response);

    expect(response.statusCode).toBe(404);
    expect(response.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        details: undefined,
        message: 'No handler registered for GET /missing.',
        meta: undefined,
        requestId: 'req-missing-404',
        status: 404,
      },
    });
  });

  it('continues handler execution when a guard returns true explicitly', async () => {
    class PassGuard {
      canActivate() {
        return true;
      }
    }

    @Controller('/secure')
    class SecureController {
      @Get('/resource')
      @UseGuards(PassGuard)
      getSecure() {
        return { ok: true };
      }
    }

    const root = new Container().register(PassGuard, SecureController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: SecureController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/secure/resource'), response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });

  it('short-circuits handler execution when a guard commits redirect response', async () => {
    const events: string[] = [];

    class RedirectGuard {
      canActivate({ requestContext }: { requestContext: { response: FrameworkResponse } }) {
        events.push('guard');
        requestContext.response.redirect(302, 'https://accounts.example.com/oauth2/auth');
      }
    }

    @Controller('/secure')
    class SecureController {
      @Get('/login')
      @UseGuards(RedirectGuard)
      getSecure() {
        events.push('handler');
        return { ok: true };
      }
    }

    const root = new Container().register(RedirectGuard, SecureController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: SecureController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/secure/login'), response);

    expect(events).toEqual(['guard']);
    expect(response.statusCode).toBe(302);
    expect(response.headers.Location).toBe('https://accounts.example.com/oauth2/auth');
  });

  it('propagates handler errors through the canonical error response path', async () => {
    class PassGuard {
      canActivate() {}
    }

    class PassInterceptor {
      intercept(_context: InterceptorContext, next: { handle(): Promise<unknown> }) {
        return next.handle();
      }
    }

    @Controller('/errors')
    class ErrorController {
      @Get('/boom')
      @UseGuards(PassGuard)
      @UseInterceptors(PassInterceptor)
      fail() {
        throw new Error('boom');
      }
    }

    const root = new Container().register(PassGuard, PassInterceptor, ErrorController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ErrorController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/errors/boom', 'GET', { 'x-request-id': 'req-boom-1' }), response);

    expect(response.statusCode).toBe(500);
    expect(response.body).toEqual({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        details: undefined,
        message: 'Internal server error.',
        meta: undefined,
        requestId: 'req-boom-1',
        status: 500,
      },
    });
  });

  it('binds a request DTO and returns canonical validation errors for bad input', async () => {
    class CreateUserRequest {
      @FromBody('name')
      @IsString()
      @MinLength(1, { code: 'REQUIRED', message: 'name is required' })
      name = '';
    }

    @Controller('/users')
    class UsersController {
      @RequestDto(CreateUserRequest)
      @HttpCode(201)
      @Post('/')
      createUser(input: CreateUserRequest) {
        return {
          name: input.name,
        };
      }
    }
    const root = new Container().register(UsersController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: UsersController }]),
      rootContainer: root,
    });

    const successResponse = createResponse();
    await dispatcher.dispatch(
      {
        body: { name: 'Ada' },
        cookies: {},
        headers: {},
        method: 'POST',
        params: {},
        path: '/users',
        query: {},
        raw: {},
        url: '/users',
      },
      successResponse,
    );

    expect(successResponse.statusCode).toBe(201);
    expect(successResponse.body).toEqual({ name: 'Ada' });

    const errorResponse = createResponse();
    await dispatcher.dispatch(
      {
        body: { name: '' },
        cookies: {},
        headers: { 'x-request-id': 'req-users-400' },
        method: 'POST',
        params: {},
        path: '/users',
        query: {},
        raw: {},
        url: '/users',
      },
      errorResponse,
    );

    expect(errorResponse.statusCode).toBe(400);
    expect(errorResponse.body).toEqual({
      error: {
        code: 'BAD_REQUEST',
        details: [
          {
            code: 'REQUIRED',
            field: 'name',
            message: 'name is required',
            source: 'body',
          },
        ],
        message: 'Validation failed.',
        meta: undefined,
        requestId: 'req-users-400',
        status: 400,
      },
    });
  });

  it('binds mapped DTO helpers through RequestDto without exposing omitted fields', async () => {
    class CreateUserRequest {
      @FromBody('name')
      @IsString()
      @MinLength(1, { code: 'REQUIRED', message: 'name is required' })
      name = '';

      @FromBody('role')
      @IsString()
      role = 'user';
    }

    class AddressRequest {
      @FromBody('city')
      @IsString()
      city = '';
    }

    const PickedUserRequest = PickType(CreateUserRequest, ['name']);
    const OmittedUserRequest = OmitType(CreateUserRequest, ['role']);
    const CreateUserWithAddressRequest = IntersectionType(CreateUserRequest, AddressRequest);

    @Controller('/mapped')
    class MappedController {
      @RequestDto(PickedUserRequest)
      @Post('/pick')
      pick(input: InstanceType<typeof PickedUserRequest>) {
        return input;
      }

      @RequestDto(OmittedUserRequest)
      @Post('/omit')
      omit(input: InstanceType<typeof OmittedUserRequest>) {
        return input;
      }

      @RequestDto(CreateUserWithAddressRequest)
      @Post('/intersection')
      intersection(input: InstanceType<typeof CreateUserWithAddressRequest>) {
        return input;
      }
    }

    const root = new Container().register(MappedController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: MappedController }]),
      rootContainer: root,
    });

    const pickResponse = createResponse();
    await dispatcher.dispatch(
      {
        body: { name: 'Ada' },
        cookies: {},
        headers: {},
        method: 'POST',
        params: {},
        path: '/mapped/pick',
        query: {},
        raw: {},
        url: '/mapped/pick',
      },
      pickResponse,
    );
    expect(pickResponse.statusCode).toBe(201);
    expect(pickResponse.body).toEqual({ name: 'Ada' });

    const omitResponse = createResponse();
    await dispatcher.dispatch(
      {
        body: { name: 'Ada' },
        cookies: {},
        headers: {},
        method: 'POST',
        params: {},
        path: '/mapped/omit',
        query: {},
        raw: {},
        url: '/mapped/omit',
      },
      omitResponse,
    );
    expect(omitResponse.statusCode).toBe(201);
    expect(omitResponse.body).toEqual({ name: 'Ada' });

    const intersectionResponse = createResponse();
    await dispatcher.dispatch(
      {
        body: { city: 'Seoul', name: 'Ada', role: 'admin' },
        cookies: {},
        headers: {},
        method: 'POST',
        params: {},
        path: '/mapped/intersection',
        query: {},
        raw: {},
        url: '/mapped/intersection',
      },
      intersectionResponse,
    );
    expect(intersectionResponse.statusCode).toBe(201);
    expect(intersectionResponse.body).toEqual({ city: 'Seoul', name: 'Ada', role: 'admin' });

    const pickErrorResponse = createResponse();
    await dispatcher.dispatch(
      {
        body: { name: 'Ada', role: 'admin' },
        cookies: {},
        headers: { 'x-request-id': 'req-mapped-pick-400' },
        method: 'POST',
        params: {},
        path: '/mapped/pick',
        query: {},
        raw: {},
        url: '/mapped/pick',
      },
      pickErrorResponse,
    );

    expect(pickErrorResponse.statusCode).toBe(400);
    expect(pickErrorResponse.body).toEqual({
      error: {
        code: 'BAD_REQUEST',
        details: [
          {
            code: 'UNKNOWN_FIELD',
            field: 'role',
            message: 'Unknown body field role.',
            source: 'body',
          },
        ],
        message: 'Request body contains unsupported fields.',
        meta: undefined,
        requestId: 'req-mapped-pick-400',
        status: 400,
      },
    });
  });

  it('binds PartialType DTOs with optional runtime semantics', async () => {
    class UpdateUserRequest {
      @FromBody('name')
      @IsString()
      @MinLength(2, { code: 'NAME_MIN', message: 'name must be at least 2 chars' })
      name = '';

      @FromBody('email')
      @IsString()
      email = '';
    }

    const PartialUpdateUserRequest = PartialType(UpdateUserRequest);

    @Controller('/partial')
    class PartialController {
      @RequestDto(PartialUpdateUserRequest)
      @Post('/users')
      updateUser(input: InstanceType<typeof PartialUpdateUserRequest>) {
        return input;
      }
    }

    const root = new Container().register(PartialController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: PartialController }]),
      rootContainer: root,
    });

    const emptyResponse = createResponse();
    await dispatcher.dispatch(
      {
        body: {},
        cookies: {},
        headers: {},
        method: 'POST',
        params: {},
        path: '/partial/users',
        query: {},
        raw: {},
        url: '/partial/users',
      },
      emptyResponse,
    );
    expect(emptyResponse.statusCode).toBe(201);
    expect(emptyResponse.body).toEqual({});

    const partialResponse = createResponse();
    await dispatcher.dispatch(
      {
        body: { name: 'Ada' },
        cookies: {},
        headers: {},
        method: 'POST',
        params: {},
        path: '/partial/users',
        query: {},
        raw: {},
        url: '/partial/users',
      },
      partialResponse,
    );
    expect(partialResponse.statusCode).toBe(201);
    expect(partialResponse.body).toEqual({ name: 'Ada' });

    const validationErrorResponse = createResponse();
    await dispatcher.dispatch(
      {
        body: { name: '' },
        cookies: {},
        headers: { 'x-request-id': 'req-partial-400' },
        method: 'POST',
        params: {},
        path: '/partial/users',
        query: {},
        raw: {},
        url: '/partial/users',
      },
      validationErrorResponse,
    );

    expect(validationErrorResponse.statusCode).toBe(400);
    expect(validationErrorResponse.body).toEqual({
      error: {
        code: 'BAD_REQUEST',
        details: [
          {
            code: 'NAME_MIN',
            field: 'name',
            message: 'name must be at least 2 chars',
            source: 'body',
          },
        ],
        message: 'Validation failed.',
        meta: undefined,
        requestId: 'req-partial-400',
        status: 400,
      },
    });
  });

  it('keeps single-element query arrays intact in RequestDto binding', async () => {
    class SearchRequest {
      @FromQuery('tag')
      tags: string[] = [];
    }

    @Controller('/search')
    class SearchController {
      @RequestDto(SearchRequest)
      @Get('/')
      search(input: SearchRequest) {
        return input;
      }
    }

    const root = new Container().register(SearchController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: SearchController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      {
        body: undefined,
        cookies: {},
        headers: {},
        method: 'GET',
        params: {},
        path: '/search',
        query: { tag: ['one'] },
        raw: {},
        url: '/search?tag=one',
      },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ tags: ['one'] });
  });

  it('converts request values before validation in RequestDto flow', async () => {
    class ParseIntConverter {
      convert(value: unknown) {
        return typeof value === 'string' ? Number(value) : value;
      }
    }

    class SearchRequest {
      @FromQuery('id')
      @Convert(ParseIntConverter)
      @IsNumber()
      id = 0;
    }

    @Controller('/convert-before-validate')
    class ConversionController {
      @Get('/')
      @RequestDto(SearchRequest)
      getSearch(input: SearchRequest) {
        return { id: input.id, type: typeof input.id };
      }
    }

    const root = new Container().register(ConversionController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ConversionController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      {
        body: undefined,
        cookies: {},
        headers: {},
        method: 'GET',
        params: {},
        path: '/convert-before-validate',
        query: { id: '42' },
        raw: {},
        url: '/convert-before-validate?id=42',
      },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ id: 42, type: 'number' });
  });

  it('returns nested validation field paths through the canonical error envelope', async () => {
    class AddressDto {
      @MinLength(1, { code: 'REQUIRED_CITY', message: 'city is required' })
      city = '';
    }

    class CreateProfileRequest {
      @FromBody('address')
      @ValidateNested(() => AddressDto)
      address = new AddressDto();
    }

    @Controller('/profiles')
    class ProfilesController {
      @RequestDto(CreateProfileRequest)
      @Post('/')
      createProfile(input: CreateProfileRequest) {
        return input;
      }
    }

    const root = new Container().register(ProfilesController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProfilesController }]),
      rootContainer: root,
    });
    const errorResponse = createResponse();

    await dispatcher.dispatch(
      {
        body: { address: { city: '' } },
        cookies: {},
        headers: { 'x-request-id': 'req-profiles-400' },
        method: 'POST',
        params: {},
        path: '/profiles',
        query: {},
        raw: {},
        url: '/profiles',
      },
      errorResponse,
    );

    expect(errorResponse.statusCode).toBe(400);
    expect(errorResponse.body).toEqual({
      error: {
        code: 'BAD_REQUEST',
        details: [
          {
            code: 'REQUIRED_CITY',
            field: 'address.city',
            message: 'city is required',
            source: 'body',
          },
        ],
        message: 'Validation failed.',
        meta: undefined,
        requestId: 'req-profiles-400',
        status: 400,
      },
    });
  });

  describe('E2E: class middleware with DI and forRoutes', () => {
    it('resolves class middleware dependency from DI and runs on matching route', async () => {
      const events: string[] = [];

      class Logger {
        calls: string[] = [];

        log(message: string) {
          this.calls.push(message);
        }
      }

      class AuditMiddleware implements Middleware {
        constructor(private logger: Logger) {}

        async handle(context: MiddlewareContext, next: Next) {
          this.logger.log(`audit:${context.request.path}`);
          events.push('audit');
          await next();
        }
      }

      const container = new Container();
      container.register(Logger, { inject: [Logger], provide: AuditMiddleware, useClass: AuditMiddleware });
      const requestContext = { container } as any;
      const context = {
        request: createRequest('/cats'),
        requestContext,
        response: createResponse(),
      } as MiddlewareContext;

      await runMiddlewareChain([forRoutes(AuditMiddleware, '/cats')], context, async () => {
        events.push('handler');
      });

      const logger = await container.resolve(Logger);
      expect(events).toEqual(['audit', 'handler']);
      expect(logger.calls).toEqual(['audit:/cats']);
    });

    it('skips class middleware when forRoutes path does not match', async () => {
      const events: string[] = [];

      class Logger {
        calls: string[] = [];

        log(message: string) {
          this.calls.push(message);
        }
      }

      class AuditMiddleware implements Middleware {
        constructor(private logger: Logger) {}

        async handle(context: MiddlewareContext, next: Next) {
          this.logger.log(`audit:${context.request.path}`);
          events.push('audit');
          await next();
        }
      }

      const container = new Container();
      container.register(Logger, { inject: [Logger], provide: AuditMiddleware, useClass: AuditMiddleware });
      const requestContext = { container } as any;
      const context = {
        request: createRequest('/dogs'),
        requestContext,
        response: createResponse(),
      } as MiddlewareContext;

      await runMiddlewareChain([forRoutes(AuditMiddleware, '/cats')], context, async () => {
        events.push('handler');
      });

      const logger = await container.resolve(Logger);
      expect(events).toEqual(['handler']);
      expect(logger.calls).toEqual([]);
    });

    it('runs mixed DI middleware chain in order and skips forRoutes middleware on non-matching route', async () => {
      const events: string[] = [];

      class Logger {
        calls: string[] = [];

        log(message: string) {
          this.calls.push(message);
        }
      }

      class MwA implements Middleware {
        constructor(private logger: Logger) {}

        async handle(context: MiddlewareContext, next: Next) {
          this.logger.log(`A:${context.request.path}`);
          events.push('A');
          await next();
        }
      }

      class MwB implements Middleware {
        constructor(private logger: Logger) {}

        async handle(context: MiddlewareContext, next: Next) {
          this.logger.log(`B:${context.request.path}`);
          events.push('B');
          await next();
        }
      }

      class MwC implements Middleware {
        constructor(private logger: Logger) {}

        async handle(context: MiddlewareContext, next: Next) {
          this.logger.log(`C:${context.request.path}`);
          events.push('C');
          await next();
        }
      }

      const container = new Container();
      container.register(
        Logger,
        { inject: [Logger], provide: MwA, useClass: MwA },
        { inject: [Logger], provide: MwB, useClass: MwB },
        { inject: [Logger], provide: MwC, useClass: MwC },
      );
      const requestContext = { container } as any;
      const definitions = [MwA, forRoutes(MwB, '/cats'), MwC];

      const catsContext = {
        request: createRequest('/cats'),
        requestContext,
        response: createResponse(),
      } as MiddlewareContext;
      await runMiddlewareChain(definitions, catsContext, async () => {
        events.push('handler');
      });

      const logger = await container.resolve(Logger);
      expect(events).toEqual(['A', 'B', 'C', 'handler']);
      expect(logger.calls).toEqual(['A:/cats', 'B:/cats', 'C:/cats']);

      events.length = 0;
      logger.calls.length = 0;

      const dogsContext = {
        request: createRequest('/dogs'),
        requestContext,
        response: createResponse(),
      } as MiddlewareContext;
      await runMiddlewareChain(definitions, dogsContext, async () => {
        events.push('handler');
      });

      expect(events).toEqual(['A', 'C', 'handler']);
      expect(logger.calls).toEqual(['A:/dogs', 'C:/dogs']);
    });
  });

  describe('@Header and @Redirect decorators', () => {
    it('sets response headers declared with @Header', async () => {
      @Controller('/api')
      class ApiController {
        @Get('/data')
        @Header('X-Custom-Header', 'custom-value')
        @Header('Cache-Control', 'no-cache')
        getData() {
          return { ok: true };
        }
      }

      const root = new Container().register(ApiController);
      const dispatcher = createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: ApiController }]),
        rootContainer: root,
      });
      const response = createResponse();

      await dispatcher.dispatch(
        {
          body: {},
          cookies: {},
          headers: {},
          method: 'GET',
          params: {},
          path: '/api/data',
          query: {},
          raw: {},
          url: '/api/data',
        },
        response,
      );

      expect(response.headers['X-Custom-Header']).toBe('custom-value');
      expect(response.headers['Cache-Control']).toBe('no-cache');
      expect(response.body).toEqual({ ok: true });
    });

    it('redirects to the declared URL with @Redirect', async () => {
      @Controller('/api')
      class ApiController {
        @Get('/old')
        @Redirect('/api/new', 301)
        getOld() {
          return {};
        }
      }

      const root = new Container().register(ApiController);
      const dispatcher = createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: ApiController }]),
        rootContainer: root,
      });
      const response = createResponse();

      await dispatcher.dispatch(
        {
          body: {},
          cookies: {},
          headers: {},
          method: 'GET',
          params: {},
          path: '/api/old',
          query: {},
          raw: {},
          url: '/api/old',
        },
        response,
      );

      expect(response.statusCode).toBe(301);
      expect(response.headers['Location']).toBe('/api/new');
      expect(response.committed).toBe(true);
    });

    it('uses 302 as the default redirect status when no statusCode is provided', async () => {
      @Controller('/api')
      class ApiController {
        @Get('/moved')
        @Redirect('/api/new')
        getMoved() {
          return {};
        }
      }

      const root = new Container().register(ApiController);
      const dispatcher = createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: ApiController }]),
        rootContainer: root,
      });
      const response = createResponse();

      await dispatcher.dispatch(
        {
          body: {},
          cookies: {},
          headers: {},
          method: 'GET',
          params: {},
          path: '/api/moved',
          query: {},
          raw: {},
          url: '/api/moved',
        },
        response,
      );

      expect(response.statusCode).toBe(302);
      expect(response.headers['Location']).toBe('/api/new');
    });
  });
});
