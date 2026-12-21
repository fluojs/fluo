import type {
  CallHandler,
  FrameworkResponse,
  InterceptorContext,
  RequestContext,
} from '@fluojs/http';
import { describe, expect, it } from 'vitest';

import { Exclude } from './decorators/exclude.js';
import { SerializerInterceptor } from './serializer-interceptor.js';

function createInterceptorContext(
  response: Partial<FrameworkResponse> = {},
  produces: string[] = [],
): InterceptorContext {
  return {
    handler: {
      controllerToken: class TestController {},
      metadata: {
        controllerPath: '/',
        effectivePath: '/',
        moduleMiddleware: [],
        pathParams: [],
      },
      methodName: 'handle',
      route: { method: 'GET', path: '/', produces },
    },
    requestContext: {
      response: {
        committed: false,
        headers: {},
        redirect() {},
        send() {},
        setHeader() {},
        setStatus() {},
        ...response,
      } as FrameworkResponse,
    } as RequestContext,
  };
}

describe('SerializerInterceptor', () => {
  it('serializes class instance responses with metadata', async () => {
    class UserView {
      id: string;

      @Exclude()
      password: string;

      constructor(id: string, password: string) {
        this.id = id;
        this.password = password;
      }
    }

    const interceptor = new SerializerInterceptor();
    const context = createInterceptorContext();
    const next: CallHandler = {
      async handle() {
        return new UserView('u-1', 'secret');
      },
    };

    await expect(interceptor.intercept(context, next)).resolves.toEqual({ id: 'u-1' });
  });

  it('serializes array responses recursively', async () => {
    class UserView {
      id: string;

      @Exclude()
      password: string;

      constructor(id: string, password: string) {
        this.id = id;
        this.password = password;
      }
    }

    const interceptor = new SerializerInterceptor();
    const context = createInterceptorContext();
    const next: CallHandler = {
      async handle() {
        return [new UserView('u-1', 'secret-1'), new UserView('u-2', 'secret-2')];
      },
    };

    await expect(interceptor.intercept(context, next)).resolves.toEqual([{ id: 'u-1' }, { id: 'u-2' }]);
  });

  it('preserves handler-owned responses once the response is committed', async () => {
    class StreamOwner {
      id = 'stream-1';

      @Exclude()
      internalState = 'owned-by-handler';
    }

    const owner = new StreamOwner();
    const interceptor = new SerializerInterceptor();
    const context = createInterceptorContext();
    const next: CallHandler = {
      async handle() {
        context.requestContext.response.committed = true;
        return owner;
      },
    };

    await expect(interceptor.intercept(context, next)).resolves.toBe(owner);
  });

  it.each(['text/event-stream', 'TEXT/EVENT-STREAM; charset=utf-8'])(
    'preserves an uncommitted native async generator on a %s route without consuming it',
    async (mediaType: string) => {
      let started = false;
      async function* events() {
        started = true;
        yield { data: { id: 'event-1' } };
      }
      const source = events();
      const interceptor = new SerializerInterceptor();
      const context = createInterceptorContext({}, [mediaType]);

      const result = await interceptor.intercept(context, { async handle() { return source; } });

      expect(result).toBe(source);
      expect(started).toBe(false);
      expect(context.requestContext.response.committed).toBe(false);
    },
  );

  it('preserves a managed SSE source with a prototype async iterator without acquiring it', async () => {
    let acquisitions = 0;
    class EventSource {
      #id = 'event-1';

      [Symbol.asyncIterator]() {
        acquisitions += 1;
        const id = this.#id;
        return (async function* () {
          yield { data: { id } };
        })();
      }
    }
    const source = new EventSource();
    const interceptor = new SerializerInterceptor();
    const context = createInterceptorContext({}, ['text/event-stream']);

    const result = await interceptor.intercept(context, { async handle() { return source; } });

    expect(result).toBe(source);
    expect(acquisitions).toBe(0);
  });

  it('serializes a DTO on an SSE route when the result is not an AsyncIterable', async () => {
    class UserView {
      id = 'u-1';

      @Exclude()
      password = 'secret';
    }
    const interceptor = new SerializerInterceptor();
    const context = createInterceptorContext({}, ['text/event-stream']);

    const result = await interceptor.intercept(context, { async handle() { return new UserView(); } });

    expect(result).toEqual({ id: 'u-1' });
  });

  it.each(['application/json', 'text/event-stream+json'])(
    'keeps DTO shaping for an AsyncIterable on a %s route',
    async (mediaType: string) => {
      class UserView {
        id = 'u-1';

        @Exclude()
        password = 'secret';

        async *[Symbol.asyncIterator]() {
          yield this.id;
        }
      }
      const interceptor = new SerializerInterceptor();
      const context = createInterceptorContext({}, [mediaType]);

      const result = await interceptor.intercept(context, { async handle() { return new UserView(); } });

      expect(result).toEqual({ id: 'u-1' });
    },
  );
});
