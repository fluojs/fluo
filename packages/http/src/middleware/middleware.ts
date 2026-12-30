import type { Constructor, Token } from '@fluojs/core';

import { normalizeRoutePath } from '../route-path.js';
import type {
  Middleware,
  MiddlewareContext,
  MiddlewareLike,
  MiddlewareRouteConfig,
  MiddlewareRouteSnapshot,
  MiddlewareSnapshotLike,
  Next,
  RequestContext,
} from '../types.js';

function isMiddleware(value: MiddlewareLike | MiddlewareSnapshotLike): value is Middleware {
  return typeof value === 'object' && value !== null && 'handle' in value;
}

/**
 * Is middleware route config.
 *
 * @param value The value.
 * @returns The is middleware route config result.
 */
export function isMiddlewareRouteConfig(
  value: MiddlewareLike | MiddlewareSnapshotLike,
): value is MiddlewareRouteConfig | MiddlewareRouteSnapshot {
  return typeof value === 'object' && value !== null && 'middleware' in value && 'routes' in value;
}

/**
 * Normalize duplicate and trailing slashes while preserving middleware wildcard prefixes.
 *
 * @param path The path.
 * @returns The canonical pattern, with root wildcards represented as `/*`.
 */
export function normalizeRoutePattern(path: string): string {
  if (path.endsWith('/*')) {
    const prefix = normalizeRoutePattern(path.slice(0, -2));
    return prefix === '/' ? '/*' : `${prefix}/*`;
  }

  return normalizeRoutePath(path);
}

/**
 * Match normalized exact paths or middleware wildcard prefixes at segment boundaries.
 *
 * @param pattern The pattern.
 * @param path The path.
 * @returns Whether the path matches; the root wildcard `/*` matches every normalized path.
 */
export function matchRoutePattern(pattern: string, path: string): boolean {
  const normalizedPath = normalizeRoutePattern(path);
  const normalizedPattern = normalizeRoutePattern(pattern);

  if (normalizedPattern.endsWith('/*')) {
    const prefix = normalizedPattern.slice(0, -2);
    return normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`);
  }

  return normalizedPath === normalizedPattern;
}

/**
 * For routes.
 *
 * @param middlewareClass The middleware class.
 * @param routes The routes.
 * @returns The for routes result.
 */
export function forRoutes<T extends Constructor<Middleware>>(
  middlewareClass: T,
  ...routes: string[]
): MiddlewareRouteConfig {
  return { middleware: middlewareClass, routes };
}

async function resolveMiddleware(
  definition: MiddlewareLike | MiddlewareSnapshotLike,
  requestContext: RequestContext,
): Promise<Middleware> {
  if (isMiddleware(definition)) {
    return definition;
  }

  return requestContext.container.resolve(definition as Token<Middleware>);
}

async function resolveActiveMiddlewareDefinitions(
  definitions: readonly (MiddlewareLike | MiddlewareSnapshotLike)[],
  context: MiddlewareContext,
): Promise<Middleware[]> {
  const requestPath = context.request.path;
  const middlewareChain: Middleware[] = [];

  for (const definition of definitions) {
    if (isMiddlewareRouteConfig(definition)) {
      const matches =
        definition.routes.length === 0 || definition.routes.some((route) => matchRoutePattern(route, requestPath));

      if (!matches) {
        continue;
      }

      const middleware = await context.requestContext.container.resolve(definition.middleware);
      middlewareChain.push(middleware);
      continue;
    }

    middlewareChain.push(await resolveMiddleware(definition, context.requestContext));
  }

  return middlewareChain;
}

function deferNext(next: Next): Next {
  return async () => {
    await Promise.resolve();
    await next();
  };
}

/**
 * Run middleware chain.
 *
 * @param definitions The definitions.
 * @param context The context.
 * @param terminal The terminal.
 * @returns The run middleware chain result.
 */
export async function runMiddlewareChain(
  definitions: readonly (MiddlewareLike | MiddlewareSnapshotLike)[],
  context: MiddlewareContext,
  terminal: Next,
): Promise<void> {
  if (definitions.length === 0) {
    await terminal();
    return;
  }

  const middlewareChain = await resolveActiveMiddlewareDefinitions(definitions, context);

  if (middlewareChain.length === 0) {
    await terminal();
    return;
  }

  const composed = middlewareChain.reduceRight<Next>(
    (next, middleware) =>
      deferNext(async () => {
        await middleware.handle(context, next);
      }),
    deferNext(terminal),
  );

  await composed();
}
