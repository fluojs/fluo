import { describe, expect, it } from 'vitest';
import { Container } from '@fluojs/di';

import type { FrameworkResponse, Middleware, MiddlewareContext, MiddlewareLike, Next } from '../types.js';
import {
  forRoutes,
  isMiddlewareRouteConfig,
  matchRoutePattern,
  normalizeRoutePattern,
  runMiddlewareChain,
} from './middleware.js';

function createResponse(): FrameworkResponse {
  return {
    committed: false,
    headers: {},
    redirect(_status: number, _location: string) {},
    send(_body: unknown) {},
    setHeader(_name: string, _value: string) {},
    setStatus(_code: number) {},
  };
}

describe('normalizeRoutePattern', () => {
  it.each([
    ['/*', '/*'],
    ['//*', '/*'],
    ['////*', '/*'],
    ['//cats///*', '/cats/*'],
    ['/cats/*', '/cats/*'],
    ['//users///42/', '/users/42'],
    ['///', '/'],
  ])('normalizes %s to stable %s', (pattern, expected) => {
    const normalized = normalizeRoutePattern(pattern);

    expect(normalized).toBe(expected);
    expect(normalizeRoutePattern(normalized)).toBe(expected);
  });
});

describe('matchRoutePattern', () => {
  it.each([
    ['/*', '/', true],
    ['/*', '/users', true],
    ['/*', '/users/42', true],
    ['/*', '///', true],
    ['/*', '//users///42/', true],
    ['////*', '//users///42/', true],
    ['/cats/*', '/cats', true],
    ['/cats/*', '/cats/', true],
    ['/cats/*', '/cats/42/posts', true],
    ['//cats///*', '//cats///42/', true],
    ['/cats/*', '/cat', false],
    ['/cats/*', '/cats-other', false],
    ['//cats///*', '//cats-other///42/', false],
    ['/users/', '//users///', true],
    ['/users', '/users/42', false],
    ['/', '///', true],
    ['/', '/users', false],
  ])('matches %s against %s as %s', (pattern, path, expected) => {
    const matches = matchRoutePattern(pattern, path);

    expect(matches).toBe(expected);
  });
});

describe('isMiddlewareRouteConfig', () => {
  it('returns true for a MiddlewareRouteConfig object', () => {
    class SomeMW {
      async handle() {}
    }
    const config: MiddlewareLike = { middleware: SomeMW, routes: ['/users'] };
    expect(isMiddlewareRouteConfig(config)).toBe(true);
  });

  it('returns false for a plain middleware object (handle method)', () => {
    const mw: MiddlewareLike = { handle: async () => {} } as any;
    expect(isMiddlewareRouteConfig(mw)).toBe(false);
  });

  it('returns false for a string token', () => {
    const token: MiddlewareLike = 'LoggingMiddleware' as any;
    expect(isMiddlewareRouteConfig(token)).toBe(false);
  });

  it('returns false for a constructor/class token', () => {
    class SomeMW {
      async handle() {}
    }
    const token: MiddlewareLike = SomeMW as any;
    expect(isMiddlewareRouteConfig(token)).toBe(false);
  });

  it('returns true for empty routes array', () => {
    class SomeMW {
      async handle() {}
    }
    const config: MiddlewareLike = { middleware: SomeMW, routes: [] };
    expect(isMiddlewareRouteConfig(config)).toBe(true);
  });
});

describe('forRoutes', () => {
  it('creates a config with one route', () => {
    class SomeMW implements Middleware {
      async handle(_context: MiddlewareContext, _next: Next) {}
    }

    expect(forRoutes(SomeMW, '/users')).toEqual({ middleware: SomeMW, routes: ['/users'] });
  });

  it('creates a config with empty routes when omitted', () => {
    class SomeMW implements Middleware {
      async handle(_context: MiddlewareContext, _next: Next) {}
    }

    expect(forRoutes(SomeMW)).toEqual({ middleware: SomeMW, routes: [] });
  });

  it('creates a config with multiple routes', () => {
    class SomeMW implements Middleware {
      async handle(_context: MiddlewareContext, _next: Next) {}
    }

    expect(forRoutes(SomeMW, '/a', '/b')).toEqual({ middleware: SomeMW, routes: ['/a', '/b'] });
  });
});

describe('matchRoute behavior via runMiddlewareChain', () => {
  it.each(['/', '/users', '/users/42', '//users///42/'])(
    'runs root wildcard middleware before terminal for %s',
    async (path) => {
      const events: string[] = [];

      class AuthMiddleware implements Middleware {
        async handle(_context: MiddlewareContext, next: Next) {
          events.push('auth');
          await next();
          events.push('auth:after');
        }
      }

      const container = new Container().register(AuthMiddleware);
      const context = {
        request: { path },
        requestContext: { container },
        response: createResponse(),
      } as unknown as MiddlewareContext;

      await runMiddlewareChain([forRoutes(AuthMiddleware, '/*')], context, async () => {
        events.push('terminal');
      });

      expect(events).toEqual(['auth', 'terminal', 'auth:after']);
    },
  );

  it('normalizes trailing slashes for exact matching', async () => {
    const events: string[] = [];

    class SomeMW implements Middleware {
      async handle(_context: MiddlewareContext, next: Next) {
        events.push('mw');
        await next();
      }
    }

    const container = new Container();
    container.register(SomeMW);

    const context = {
      request: { path: '/users/' },
      requestContext: { container },
      response: createResponse(),
    } as unknown as MiddlewareContext;

    await runMiddlewareChain([forRoutes(SomeMW, '/users')], context, async () => {
      events.push('terminal');
    });

    expect(events).toEqual(['mw', 'terminal']);
  });

  it('matches wildcard routes for nested paths', async () => {
    const events: string[] = [];

    class SomeMW implements Middleware {
      async handle(_context: MiddlewareContext, next: Next) {
        events.push('mw');
        await next();
      }
    }

    const container = new Container();
    container.register(SomeMW);

    const context = {
      request: { path: '/cats/123/posts' },
      requestContext: { container },
      response: createResponse(),
    } as unknown as MiddlewareContext;

    await runMiddlewareChain([forRoutes(SomeMW, '/cats/*')], context, async () => {
      events.push('terminal');
    });

    expect(events).toEqual(['mw', 'terminal']);
  });

  it('skips middleware when route does not match', async () => {
    const events: string[] = [];

    class SomeMW implements Middleware {
      async handle(_context: MiddlewareContext, next: Next) {
        events.push('mw');
        await next();
      }
    }

    const container = new Container();
    container.register(SomeMW);

    const context = {
      request: { path: '/dogs' },
      requestContext: { container },
      response: createResponse(),
    } as unknown as MiddlewareContext;

    await runMiddlewareChain([forRoutes(SomeMW, '/cats/*')], context, async () => {
      events.push('terminal');
    });

    expect(events).toEqual(['terminal']);
  });

  it('runs deep middleware stacks without recursive overflow', async () => {
    const container = new Container();
    const chainLength = 3_000;
    let executed = 0;

    const context = {
      request: { path: '/health' },
      requestContext: { container },
      response: createResponse(),
    } as unknown as MiddlewareContext;

    const definitions: MiddlewareLike[] = Array.from({ length: chainLength }, () => ({
      async handle(_context: MiddlewareContext, next: Next) {
        executed += 1;
        await next();
      },
    }));

    await runMiddlewareChain(definitions, context, async () => {
      executed += 1;
    });

    expect(executed).toBe(chainLength + 1);
  });
});
