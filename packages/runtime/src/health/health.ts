import type { Constructor } from '@fluojs/core';
import { Controller, forRoutes, Get, type Middleware } from '@fluojs/http/portable';

import { defineModule } from '../bootstrap.js';
import { normalizeProbeTimeout, runProbeWithTimeout } from '../probe-timeout.js';
import type { ModuleType } from '../types.js';

/**
 * Describes the health status contract.
 */
export interface HealthStatus {
  status: 'ok' | 'unavailable';
}

/**
 * Describes the health check response contract.
 */
export interface HealthCheckResponse {
  body: unknown;
  statusCode?: number;
}

/**
 * Describes the readiness status contract.
 */
export interface ReadinessStatus {
  status: 'ready' | 'starting' | 'unavailable';
}

/**
 * Describes the health module options contract.
 */
export interface HealthModuleOptions {
  /** Per-readiness-callback budget, default 5000 ms. Positive finite values are
   * floored to at least 1 ms; other inputs use the default. Timeout returns 503
   * unavailable without cancelling the callback; ordinary errors still propagate.
   */
  readinessCheckTimeoutMs?: number;
  /** Class-based middleware applied only to the generated `/health` and `/ready` endpoints. */
  endpointMiddleware?: readonly Constructor<Middleware>[];
  healthCheck?: (
    ctx: import('@fluojs/http/portable').RequestContext,
  ) => HealthStatus | HealthCheckResponse | Promise<HealthStatus | HealthCheckResponse>;
  path?: string;
}

/**
 * Defines the readiness check type.
 */
export type ReadinessCheck = (ctx: import('@fluojs/http/portable').RequestContext) => boolean | Promise<boolean>;

/** Runtime-owned health module class returned by `HealthModule.forRoot(...)`. */
export interface RuntimeHealthModule extends ModuleType {
  readonly name: string;
  /** Register an additional readiness predicate for the module-owned `/ready` route. */
  addReadinessCheck(fn: ReadinessCheck): void;
  /** Mark the module-owned `/ready` route as ready after bootstrap completes. */
  markReady(): void;
  /** Mark the module-owned `/ready` route as starting before or during shutdown. */
  markStarting(): void;
}

/**
 * Runtime health module facade for application module imports.
 */
export class HealthModule {
  /**
   * Creates a runtime-owned `/health` and `/ready` module.
   *
   * @param options Runtime health endpoint options.
   * @returns A module class that can be imported into an application module.
   */
  static forRoot(options: HealthModuleOptions = {}): RuntimeHealthModule {
    const basePath = options.path ?? '';
    const readinessChecks: ReadinessCheck[] = [];
    const readinessCheckTimeoutMs = normalizeProbeTimeout(options.readinessCheckTimeoutMs);
    let ready = false;

    const resolveHealthResponse = async (
      ctx: import('@fluojs/http/portable').RequestContext,
    ): Promise<HealthStatus | HealthCheckResponse> => {
      if (!options.healthCheck) {
        return { status: 'ok' };
      }

      return options.healthCheck(ctx);
    };

    const isHealthCheckResponse = (value: HealthStatus | HealthCheckResponse): value is HealthCheckResponse =>
      typeof value === 'object' && value !== null && 'body' in value;

    @Controller(basePath)
    class HealthController {
      @Get('/health')
      async health(_input: undefined, ctx: import('@fluojs/http/portable').RequestContext): Promise<unknown> {
        const result = await resolveHealthResponse(ctx);

        if (isHealthCheckResponse(result)) {
          if (result.statusCode !== undefined) {
            ctx.response.setStatus(result.statusCode);
          }

          return result.body;
        }

        return result;
      }

      @Get('/ready')
      async ready(_input: undefined, ctx: import('@fluojs/http/portable').RequestContext): Promise<ReadinessStatus> {
        if (!ready) {
          ctx.response.setStatus(503);
          return { status: 'starting' };
        }

        for (const check of readinessChecks) {
          const result = await runProbeWithTimeout(() => check(ctx), readinessCheckTimeoutMs);

          if (result.timedOut || !result.value) {
            ctx.response.setStatus(503);
            return { status: 'unavailable' };
          }
        }

        return { status: 'ready' };
      }
    }

    class RuntimeHealthModuleImplementation {
      static addReadinessCheck(fn: ReadinessCheck): void {
        readinessChecks.push(fn);
      }

      static markReady(): void {
        ready = true;
      }

      static markStarting(): void {
        ready = false;
      }
    }

    Object.defineProperty(RuntimeHealthModuleImplementation, 'name', {
      value: 'HealthModule',
    });

    defineModule(RuntimeHealthModuleImplementation, {
      controllers: [HealthController],
      middleware: (options.endpointMiddleware ?? []).map((middlewareClass) =>
        forRoutes(middlewareClass, `${basePath}/health`, `${basePath}/ready`),
      ),
    });

    return RuntimeHealthModuleImplementation;
  }
}
