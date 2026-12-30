import { cpSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { getModuleMetadata, Inject } from '@fluojs/core';
import { ContainerResolutionError } from '@fluojs/di';
import {
  Controller,
  ForbiddenException,
  type FrameworkRequest,
  type FrameworkResponse,
  Get,
  type MiddlewareContext,
  type Next,
} from '@fluojs/http';
import { FluoFactory, defineModule, PLATFORM_SHELL, type PlatformComponent } from '@fluojs/runtime';
import { Counter, Gauge, Histogram, Registry } from 'prom-client';
import { describe, expect, it, vi } from 'vitest';
import { withCleanup } from '../../../tooling/testing/with-cleanup.js';
import * as metricsIntegration from './integration.js';
import * as metricsPublicApi from './index.js';
import { METRICS_REGISTRY, MetricsModule } from './metrics-module.js';
import { MetricsService } from './metrics-service.js';
import { METER_PROVIDER } from './providers/meter-provider.js';
import { PrometheusMeterProvider } from './providers/prometheus-meter-provider.js';
import { SerializedScrapeQueue } from './serialized-scrape-queue.js';

type TestResponse = FrameworkResponse & { body?: unknown };
type TestPlatformHealthStatus = 'healthy' | 'unhealthy' | 'degraded';
type TestPlatformReadinessStatus = 'ready' | 'not-ready' | 'degraded';
type Deferred<T> = {
  promise: Promise<T>;
  resolve(value: T): void;
};
const perfHooks = createRequire(import.meta.url)('node:perf_hooks');

function createDeferred<T>(): Deferred<T> {
  let resolvePromise: (value: T | PromiseLike<T>) => void = () => {
    throw new Error('Deferred resolution was not initialized.');
  };
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });

  return {
    promise,
    resolve(value: T) {
      resolvePromise(value);
    },
  };
}

function createRequest(path: string, headers: FrameworkRequest['headers'] = {}): FrameworkRequest {
  return {
    body: undefined,
    cookies: {},
    headers,
    method: 'GET',
    params: {},
    path,
    query: {},
    raw: {},
    url: path,
  };
}

function createResponse(): TestResponse {
  return {
    committed: false,
    headers: {},
    redirect(status: number, location: string) {
      this.setStatus(status);
      this.setHeader('location', location);
      this.committed = true;
    },
    send(body: unknown) {
      this.body = body;
      this.committed = true;
    },
    setHeader(name: string, value: string | string[]) {
      const headers = this.headers as Record<string, string | string[]>;
      headers[name] = value;
    },
    setStatus(code: number) {
      this.statusCode = code;
      this.statusSet = true;
    },
    statusCode: undefined,
    statusSet: false,
  };
}

function createPlatformComponent({
  health = 'healthy',
  id,
  kind,
  readiness = 'ready',
}: {
  health?: TestPlatformHealthStatus;
  id: string;
  kind: string;
  readiness?: TestPlatformReadinessStatus;
}): PlatformComponent {
  return {
    async health() {
      return { status: health };
    },
    id,
    kind,
    async ready() {
      return { critical: false, status: readiness };
    },
    snapshot() {
      return {
        dependencies: [],
        details: {},
        health: { status: health },
        id,
        kind,
        ownership: { externallyManaged: false, ownsResources: true },
        readiness: { critical: false, status: readiness },
        state: readiness === 'ready' ? 'ready' : 'starting',
        telemetry: { namespace: kind, tags: {} },
      };
    },
    async start() {},
    state() {
      return readiness === 'ready' ? 'ready' : 'starting';
    },
    async stop() {},
    async validate() {
      return { issues: [], ok: health !== 'unhealthy' };
    },
  };
}

describe('MetricsModule', () => {
  it('keeps application registration APIs separate from low-level integration exports', () => {
    // Given: the root package namespace that application code imports.

    // When: the public metrics exports are inspected.

    // Then: applications receive the module and service path, not integration-only APIs.
    expect(metricsPublicApi).not.toHaveProperty('HttpMetricsMiddleware');
    expect(metricsPublicApi).not.toHaveProperty('METER_PROVIDER');
    expect(metricsPublicApi).not.toHaveProperty('PrometheusMeterProvider');
    expect(metricsPublicApi).not.toHaveProperty('Registry');
    expect(metricsIntegration).toHaveProperty('HttpMetricsMiddleware');
    expect(metricsIntegration).toHaveProperty('METER_PROVIDER');
    expect(metricsIntegration).toHaveProperty('PrometheusMeterProvider');
    expect(metricsIntegration).toHaveProperty('Registry');
  });

  it('can disable the scrape endpoint explicitly', async () => {
    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      expect(response.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('supports route-scoped endpoint middleware for scrape protection', async () => {
    class MetricsAccessMiddleware {
      async handle(context: MiddlewareContext, next: Next): Promise<void> {
        if (context.request.headers['x-metrics-token'] !== 'secret-token') {
          throw new ForbiddenException('Metrics endpoint requires x-metrics-token.');
        }

        await next();
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          endpointMiddleware: [MetricsAccessMiddleware],
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const forbiddenResponse = createResponse();
      await app.dispatch(createRequest('/metrics'), forbiddenResponse);
      expect(forbiddenResponse.statusCode).toBe(403);

      const metricsResponse = createResponse();
      await app.dispatch(createRequest('/metrics', { 'x-metrics-token': 'secret-token' }), metricsResponse);

      expect(metricsResponse.statusCode).toBe(200);
      expect(String(metricsResponse.body)).toContain('fluo_metrics_registry_mode{mode="isolated"} 1');
    } finally {
      await app.close();
    }
  });

  it('binds endpoint middleware when the scrape endpoint path is empty', async () => {
    class MetricsAccessMiddleware {
      async handle(context: MiddlewareContext, next: Next): Promise<void> {
        if (context.request.headers['x-metrics-token'] !== 'secret-token') {
          throw new ForbiddenException('Metrics endpoint requires x-metrics-token.');
        }

        await next();
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          endpointMiddleware: [MetricsAccessMiddleware],
          path: '',
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const forbiddenResponse = createResponse();
      await app.dispatch(createRequest(''), forbiddenResponse);
      expect(forbiddenResponse.statusCode).toBe(403);

      const metricsResponse = createResponse();
      await app.dispatch(createRequest('', { 'x-metrics-token': 'secret-token' }), metricsResponse);

      expect(metricsResponse.statusCode).toBe(200);
      expect(String(metricsResponse.body)).toContain('fluo_metrics_registry_mode{mode="isolated"} 1');
    } finally {
      await app.close();
    }
  });

  it('records endpoint middleware failures when HTTP instrumentation is enabled', async () => {
    class MetricsAccessMiddleware {
      async handle(context: MiddlewareContext, next: Next): Promise<void> {
        if (context.request.headers['x-metrics-token'] !== 'secret-token') {
          throw new ForbiddenException('Metrics endpoint requires x-metrics-token.');
        }

        await next();
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          endpointMiddleware: [MetricsAccessMiddleware],
          http: true,
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const forbiddenResponse = createResponse();
      await app.dispatch(createRequest('/metrics'), forbiddenResponse);
      expect(forbiddenResponse.statusCode).toBe(403);

      const metricsResponse = createResponse();
      await app.dispatch(createRequest('/metrics', { 'x-metrics-token': 'secret-token' }), metricsResponse);

      const metricsText = String(metricsResponse.body);

      expect(metricsResponse.statusCode).toBe(200);
      expect(metricsText).toContain('http_requests_total{method="GET",path="/metrics",status="403"} 1');
      expect(metricsText).toContain('http_errors_total{method="GET",path="/metrics",status="403"} 1');
      expect(metricsText).toContain('http_request_duration_seconds_count{method="GET",path="/metrics",status="403"} 1');
    } finally {
      await app.close();
    }
  });

  it('keeps endpoint middleware route-scoped while module-level middleware remains unfiltered', () => {
    class EndpointMiddleware {
      async handle(_context: MiddlewareContext, next: Next): Promise<void> {
        await next();
      }
    }

    const moduleMiddleware = {
      async handle(_context: MiddlewareContext, next: Next): Promise<void> {
        await next();
      },
    };

    const metricsRuntimeModule = MetricsModule.forRoot({
      defaultMetrics: false,
      endpointMiddleware: [EndpointMiddleware],
      middleware: [moduleMiddleware],
    });

    const metadata = getModuleMetadata(metricsRuntimeModule);

    expect(metadata?.middleware).toHaveLength(2);
    expect(metadata?.middleware?.[0]).toMatchObject({
      middleware: EndpointMiddleware,
      routes: ['/metrics'],
    });
    expect(metadata?.middleware?.[1]).toBe(moduleMiddleware);
  });

  it('composes endpoint middleware before module-level middleware on the scrape route', async () => {
    const calls: string[] = [];

    class EndpointMiddleware {
      async handle(_context: MiddlewareContext, next: Next): Promise<void> {
        calls.push('endpoint:before');
        await next();
        calls.push('endpoint:after');
      }
    }

    const moduleMiddleware = {
      async handle(_context: MiddlewareContext, next: Next): Promise<void> {
        calls.push('module:before');
        await next();
        calls.push('module:after');
      },
    };

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          endpointMiddleware: [EndpointMiddleware],
          middleware: [moduleMiddleware],
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      expect(response.statusCode).toBe(200);
      expect(calls).toEqual(['endpoint:before', 'module:before', 'module:after', 'endpoint:after']);
    } finally {
      await app.close();
    }
  });

  it('does not bind endpoint middleware when the scrape endpoint is disabled', async () => {
    class DisabledEndpointMiddleware {
      async handle(): Promise<void> {
        throw new ForbiddenException('Disabled metrics endpoint middleware should not run.');
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          endpointMiddleware: [DisabledEndpointMiddleware],
          path: false,
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      expect(response.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('serves Prometheus text with Node/process metrics', async () => {
    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const response = createResponse();

      await app.dispatch(createRequest('/metrics'), response);

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe(Registry.PROMETHEUS_CONTENT_TYPE);
      expect(response.body).toEqual(expect.stringContaining('fluo_metrics_registry_mode{mode="isolated"} 1'));
      expect(response.body).toEqual(
        expect.stringContaining(
          'fluo_component_ready{component_id="runtime.shell",component_kind="runtime",operation="readiness",result="ready",env="unknown",instance="local"} 1',
        ),
      );
      expect(response.body).toEqual(
        expect.stringContaining(
          'fluo_component_health{component_id="runtime.shell",component_kind="runtime",operation="health",result="healthy",env="unknown",instance="local"} 1',
        ),
      );
      expect(response.body).toEqual(expect.stringContaining('process_cpu_seconds_total'));
      expect(response.body).toEqual(expect.stringContaining('nodejs_heap_size_total_bytes'));
    } finally {
      await app.close();
    }
  });

  it('omits Prometheus default collectors when defaultMetrics is false', async () => {
    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      const metricsText = String(response.body);
      expect(response.statusCode).toBe(200);
      expect(metricsText).not.toContain('process_cpu_seconds_total');
      expect(metricsText).not.toContain('nodejs_heap_size_total_bytes');
    } finally {
      await app.close();
    }
  });

  it('does not install HTTP collectors until HTTP instrumentation is opted in', async () => {
    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      const metricsText = String(response.body);
      expect(response.statusCode).toBe(200);
      expect(metricsText).not.toContain('http_requests_total');
      expect(metricsText).not.toContain('http_errors_total');
      expect(metricsText).not.toContain('http_request_duration_seconds');
    } finally {
      await app.close();
    }
  });

  it('keeps default metrics registration once per shared registry', async () => {
    const sharedRegistry = new Registry();

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ path: '/metrics-a' }), MetricsModule.forRoot({ path: '/metrics-b' })],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });

    try {
      const response = createResponse();
      await app.dispatch(createRequest('/metrics-b'), response);

      expect(response.statusCode).toBe(200);
      expect(String(response.body)).toContain('process_cpu_seconds_total');
      expect(String(response.body)).toContain('fluo_metrics_registry_mode{mode="shared"} 1');
    } finally {
      await app.close();
    }
  });

  it('preserves application-owned collectors on a default collector collision so a cleaned registry can retry', async () => {
    const sharedRegistry = new Registry();

    const conflictingCollector = new Counter({
      help: 'Application-owned collector that forces a prom-client collision.',
      name: 'process_cpu_seconds_total',
      registers: [sharedRegistry],
    });
    const unrelatedCollector = new Gauge({
      help: 'Application-owned collector unrelated to the default metric collision.',
      name: 'app_unrelated_metric',
      registers: [sharedRegistry],
    });

    class FailedAppModule {}

    defineModule(FailedAppModule, {
      imports: [MetricsModule.forRoot({ path: false })],
    });

    await expect(
      FluoFactory.create(FailedAppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      }),
    ).rejects.toThrow('A metric with the name process_cpu_seconds_total has already been registered.');

    expect(sharedRegistry.getSingleMetric('process_cpu_seconds_total')).toBe(conflictingCollector);
    expect(sharedRegistry.getSingleMetric('app_unrelated_metric')).toBe(unrelatedCollector);
    expect(sharedRegistry.getSingleMetric('process_cpu_user_seconds_total')).toBeUndefined();
    expect(sharedRegistry.getSingleMetric('process_cpu_system_seconds_total')).toBeUndefined();

    sharedRegistry.removeSingleMetric('process_cpu_seconds_total');

    class CleanAppModule {}

    defineModule(CleanAppModule, {
      imports: [MetricsModule.forRoot({ path: false })],
    });

    const app = await FluoFactory.create(CleanAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });

    try {
      expect(sharedRegistry.getSingleMetric('process_cpu_user_seconds_total')).toBeDefined();
      expect(sharedRegistry.getSingleMetric('process_cpu_system_seconds_total')).toBeDefined();
      expect(sharedRegistry.getSingleMetric('process_cpu_seconds_total')).toBeDefined();
    } finally {
      await app.close();
    }
  });

  it('preflights a late default collector collision before enabling its event-loop monitor', async () => {
    const sharedRegistry = new Registry();
    const eventLoopMonitor = { enable: vi.fn() };
    const monitorEventLoopDelay = vi.spyOn(perfHooks, 'monitorEventLoopDelay').mockReturnValue(eventLoopMonitor);

    new Gauge({
      help: 'Application-owned collector that collides after prom-client enables the event-loop monitor.',
      name: 'nodejs_eventloop_lag_seconds',
      registers: [sharedRegistry],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ path: false })],
    });

    try {
      await expect(
        FluoFactory.create(AppModule, {
          providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
        }),
      ).rejects.toThrow('A metric with the name nodejs_eventloop_lag_seconds has already been registered.');

      expect(monitorEventLoopDelay).not.toHaveBeenCalled();
      expect(eventLoopMonitor.enable).not.toHaveBeenCalled();
    } finally {
      monitorEventLoopDelay.mockRestore();
    }
  });

  it('does not reject an inactive Darwin-only default collector name', async () => {
    const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'darwin' });

    const sharedRegistry = new Registry();
    const applicationCollector = new Gauge({
      help: 'Application metric with an inactive default collector name.',
      name: 'process_open_fds',
      registers: [sharedRegistry],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ path: false })],
    });

    try {
      const app = await FluoFactory.create(AppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      });

      try {
        expect(sharedRegistry.getSingleMetric('process_open_fds')).toBe(applicationCollector);
      } finally {
        await app.close();
      }
    } finally {
      if (platformDescriptor) {
        Object.defineProperty(process, 'platform', platformDescriptor);
      }
    }
  });

  it('does not reject an inactive process handles collector name', async () => {
    const activeHandlesDescriptor = Object.getOwnPropertyDescriptor(process, '_getActiveHandles');
    Reflect.deleteProperty(process, '_getActiveHandles');

    const sharedRegistry = new Registry();
    const applicationCollector = new Gauge({
      help: 'Application metric with an inactive default collector name.',
      name: 'nodejs_active_handles',
      registers: [sharedRegistry],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ path: false })],
    });

    try {
      const app = await FluoFactory.create(AppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      });

      try {
        expect(sharedRegistry.getSingleMetric('nodejs_active_handles')).toBe(applicationCollector);
      } finally {
        await app.close();
      }
    } finally {
      if (activeHandlesDescriptor) {
        Object.defineProperty(process, '_getActiveHandles', activeHandlesDescriptor);
      }
    }
  });

  it('does not reject an inactive process requests collector name', async () => {
    const activeRequestsDescriptor = Object.getOwnPropertyDescriptor(process, '_getActiveRequests');
    Reflect.deleteProperty(process, '_getActiveRequests');

    const sharedRegistry = new Registry();
    const applicationCollector = new Gauge({
      help: 'Application metric with an inactive default collector name.',
      name: 'nodejs_active_requests',
      registers: [sharedRegistry],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ path: false })],
    });

    try {
      const app = await FluoFactory.create(AppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      });

      try {
        expect(sharedRegistry.getSingleMetric('nodejs_active_requests')).toBe(applicationCollector);
      } finally {
        await app.close();
      }
    } finally {
      if (activeRequestsDescriptor) {
        Object.defineProperty(process, '_getActiveRequests', activeRequestsDescriptor);
      }
    }
  });

  it('rejects a Linux-active default collector name', async () => {
    const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'linux' });

    const sharedRegistry = new Registry();
    new Gauge({
      help: 'Application metric with a Linux-active default collector name.',
      name: 'process_open_fds',
      registers: [sharedRegistry],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ path: false })],
    });

    try {
      await expect(
        FluoFactory.create(AppModule, {
          providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
        }),
      ).rejects.toThrow('A metric with the name process_open_fds has already been registered.');
    } finally {
      if (platformDescriptor) {
        Object.defineProperty(process, 'platform', platformDescriptor);
      }
    }
  });

  it('uses explicit platform telemetry labels when provided', async () => {
    class AppModule {}

    defineModule(AppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          platformTelemetry: {
            env: 'production',
            instance: 'api-1',
          },
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      expect(response.statusCode).toBe(200);
      expect(String(response.body)).toContain(
        'fluo_component_ready{component_id="runtime.shell",component_kind="runtime",operation="readiness",result="ready",env="production",instance="api-1"} 1',
      );
      expect(String(response.body)).toContain(
        'fluo_component_health{component_id="runtime.shell",component_kind="runtime",operation="health",result="healthy",env="production",instance="api-1"} 1',
      );
    } finally {
      await app.close();
    }
  });

  it('uses an isolated registry for each forRoot call', async () => {
    class FirstAppModule {}
    class SecondAppModule {}

    defineModule(FirstAppModule, {
      imports: [MetricsModule.forRoot({ path: '/metrics-a' })],
    });
    defineModule(SecondAppModule, {
      imports: [MetricsModule.forRoot({ path: '/metrics-b' })],
    });

    const firstApp = await FluoFactory.create(FirstAppModule);

    try {
      const secondApp = await FluoFactory.create(SecondAppModule);

      try {
        const firstResponse = createResponse();
        const secondResponse = createResponse();

        await firstApp.dispatch(createRequest('/metrics-a'), firstResponse);
        await secondApp.dispatch(createRequest('/metrics-b'), secondResponse);

        expect(firstResponse.statusCode).toBe(200);
        expect(secondResponse.statusCode).toBe(200);
        expect(String(firstResponse.body)).toContain('process_cpu_seconds_total');
        expect(String(secondResponse.body)).toContain('process_cpu_seconds_total');
      } finally {
        await secondApp.close();
      }
    } finally {
      await firstApp.close();
    }
  });

  it('records thrown middleware errors with 500 status labels', async () => {
    let failNextRequest = true;

    const failingMiddleware = {
      async handle(_context: unknown, next: () => Promise<void>): Promise<void> {
        if (failNextRequest) {
          failNextRequest = false;
          throw new Error('metrics route boom');
        }

        await next();
      },
    };

    class AppModule {}
    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, http: true, middleware: [failingMiddleware] })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const errorResponse = createResponse();
      await app.dispatch(createRequest('/metrics'), errorResponse);
      expect(errorResponse.statusCode).toBe(500);

      const metricsResponse = createResponse();
      await app.dispatch(createRequest('/metrics'), metricsResponse);

      const metricsText = String(metricsResponse.body);

      expect(metricsResponse.statusCode).toBe(200);
      expect(metricsText).toContain('http_requests_total{method="GET",path="/metrics",status="500"} 1');
      expect(metricsText).toContain('http_errors_total{method="GET",path="/metrics",status="500"} 1');
    } finally {
      await app.close();
    }
  });

  it('normalizes HTTP metric path labels through module-level http options', async () => {
    class AppModule {}

    defineModule(AppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          http: {
            durationHistogramBuckets: [0.001, 0.002],
          },
          path: '/metrics/:resourceId',
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const firstResponse = createResponse();
      await app.dispatch(createRequest('/metrics/123'), firstResponse);
      expect(firstResponse.statusCode).toBe(200);

      const secondResponse = createResponse();
      await app.dispatch(createRequest('/metrics/456'), secondResponse);

      const metricsText = String(secondResponse.body);

      expect(secondResponse.statusCode).toBe(200);
      expect(metricsText).toContain('http_requests_total{method="GET",path="/metrics/:resourceId",status="200"} 1');
      expect(metricsText).toContain(
        'http_request_duration_seconds_bucket{le="0.001",method="GET",path="/metrics/:resourceId",status="200"}',
      );
    } finally {
      await app.close();
    }
  });

  it('records ordinary application routes when HTTP instrumentation is enabled', async () => {
    @Controller('/orders')
    class OrdersController {
      @Get('/:orderId')
      getOrder(): { id: string } {
        return { id: '123' };
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      controllers: [OrdersController],
      imports: [MetricsModule.forRoot({ defaultMetrics: false, http: true })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const routeResponse = createResponse();
      await app.dispatch(createRequest('/orders/123'), routeResponse);
      expect(routeResponse.statusCode).toBe(200);

      const metricsResponse = createResponse();
      await app.dispatch(createRequest('/metrics'), metricsResponse);

      const metricsText = String(metricsResponse.body);
      expect(metricsResponse.statusCode).toBe(200);
      expect(metricsText).toContain('http_requests_total{method="GET",path="/orders/:orderId",status="200"} 1');
      expect(metricsText).toContain(
        'http_request_duration_seconds_count{method="GET",path="/orders/:orderId",status="200"} 1',
      );
      expect(metricsText).not.toContain('http_errors_total{method="GET",path="/orders/:orderId",status="200"}');
    } finally {
      await app.close();
    }
  });

  it('does not make metrics providers visible to sibling modules', async () => {
    @Inject(MetricsService)
    class SiblingService {
      constructor(readonly metrics: MetricsService) {}
    }

    class SiblingModule {}

    defineModule(SiblingModule, {
      providers: [SiblingService],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, http: true }), SiblingModule],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow('not visible through a global module');
  });

  it('binds prometheus provider by default and for explicit provider option', async () => {
    class AppModule {}

    defineModule(AppModule, {
      imports: [
        MetricsModule.forRoot({ defaultMetrics: false }),
        MetricsModule.forRoot({ defaultMetrics: false, path: '/metrics-explicit', provider: 'prometheus' }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    const meterProvider = await app.container.resolve(METER_PROVIDER);

    expect(meterProvider).toBeInstanceOf(PrometheusMeterProvider);
    expect((meterProvider as PrometheusMeterProvider).type).toBe('prometheus');

    await app.close();
  });

  it('uses equivalent duplicate-name behavior across MetricsService and MeterProvider APIs', async () => {
    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule);

    const metricsService = (await app.container.resolve(MetricsService)) as MetricsService;
    const meterProvider = (await app.container.resolve(METER_PROVIDER)) as PrometheusMeterProvider;

    metricsService.counter({
      help: 'dup check service first',
      name: 'metrics_duplicate_name_contract_total',
    });

    expect(() => {
      meterProvider.createCounter('metrics_duplicate_name_contract_total', 'dup check provider second');
    }).toThrow('A metric with the name metrics_duplicate_name_contract_total has already been registered.');

    await app.close();
  });

  it('registers MetricsService gauges and histograms on the active scrape registry', async () => {
    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const metricsService = (await app.container.resolve(MetricsService)) as MetricsService;
      const gauge = metricsService.gauge({
        help: 'Active worker count',
        labelNames: ['queue'],
        name: 'metrics_active_workers',
      });
      const histogram = metricsService.histogram({
        buckets: [0.1, 1],
        help: 'Worker task duration',
        labelNames: ['queue'],
        name: 'metrics_worker_task_duration_seconds',
      });

      gauge.set({ queue: 'email' }, 3);
      histogram.observe({ queue: 'email' }, 0.5);

      const metricsText = await metricsService.getRegistry().metrics();

      expect(metricsText).toContain('metrics_active_workers{queue="email"} 3');
      expect(metricsText).toContain('metrics_worker_task_duration_seconds_count{queue="email"} 1');
      expect(metricsText).toContain('metrics_worker_task_duration_seconds_sum{queue="email"} 0.5');
    } finally {
      await app.close();
    }
  });

  it('rejects unsupported providers at runtime', () => {
    expect(() => MetricsModule.forRoot({ provider: 'otel' as unknown as 'prometheus' })).toThrow(
      'MetricsModule provider "otel" is not supported. Use provider "prometheus".',
    );
  });

  it('rejects unsafe raw path labels unless explicitly enabled', () => {
    expect(() =>
      MetricsModule.forRoot({
        defaultMetrics: false,
        http: {
          pathLabelMode: 'raw',
        },
      }),
    ).toThrow(
      'HttpMetricsMiddleware pathLabelMode "raw" is disabled by default. Pass allowUnsafeRawPathLabelMode: true only when you have bounded path cardinality.',
    );
  });

  it('uses a shared registry configured by bootstrap providers', async () => {
    const sharedRegistry = new Registry();

    const customCounter = new Counter({
      name: 'app_custom_requests_total',
      help: 'Custom application request counter',
      labelNames: ['endpoint'],
      registers: [sharedRegistry],
    });
    customCounter.inc({ endpoint: '/api' });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });

    try {
      const metricsService = (await app.container.resolve(MetricsService)) as MetricsService;
      const resolvedRegistry = metricsService.getRegistry();

      expect(resolvedRegistry).toBe(sharedRegistry);

      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      expect(response.statusCode).toBe(200);
      expect(String(response.body)).toContain('app_custom_requests_total{endpoint="/api"} 1');
      expect(String(response.body)).toContain('fluo_metrics_registry_mode{mode="shared"} 1');
    } finally {
      await app.close();
    }
  });

  it('accepts a compatible Registry from a separate physical prom-client copy at bootstrap', async () => {
    const fixtureRoot = join(tmpdir(), `fluo-metrics-prom-client-${crypto.randomUUID()}`);
    const fixtureNodeModules = join(fixtureRoot, 'node_modules');
    const localRequire = createRequire(import.meta.url);
    const localPromClientEntry = localRequire.resolve('prom-client');

    mkdirSync(fixtureNodeModules, { recursive: true });
    cpSync(dirname(localPromClientEntry), join(fixtureNodeModules, 'prom-client'), { recursive: true });

    for (const dependency of ['@opentelemetry/api', 'tdigest']) {
      const dependencyRoot = join(dirname(localPromClientEntry), '..', ...dependency.split('/'));
      const fixtureDependencyRoot = join(fixtureNodeModules, ...dependency.split('/'));
      mkdirSync(dirname(fixtureDependencyRoot), { recursive: true });
      symlinkSync(dependencyRoot, fixtureDependencyRoot, 'dir');
    }

    try {
      const physicalPromClient = createRequire(join(fixtureRoot, 'fixture.cjs'))(
        'prom-client',
      ) as typeof import('prom-client');
      const sharedRegistry = new physicalPromClient.Registry();

      expect(physicalPromClient.Registry).not.toBe(Registry);
      expect(sharedRegistry).not.toBeInstanceOf(Registry);

      class AppModule {}

      defineModule(AppModule, {
        imports: [MetricsModule.forRoot({ defaultMetrics: false })],
      });

      const app = await FluoFactory.create(AppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      });

      try {
        const metricsService = (await app.container.resolve(MetricsService)) as MetricsService;
        const counter = metricsService.counter({
          help: 'Collector registered through the MetricsModule service.',
          name: 'physical_registry_bootstrap_total',
        });
        counter.inc();

        expect(metricsService.getRegistry()).toBe(sharedRegistry);

        const response = createResponse();
        await app.dispatch(createRequest('/metrics'), response);

        expect(response.statusCode).toBe(200);
        expect(response.headers['content-type']).toBe(sharedRegistry.contentType);
        expect(String(response.body)).toContain('physical_registry_bootstrap_total 1');
        expect(String(response.body)).toContain('fluo_metrics_registry_mode{mode="shared"} 1');
      } finally {
        await app.close();
      }
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true });
    }
  });

  it('rejects an incomplete Registry shape at bootstrap before mutating it', async () => {
    const mutationMethods = {
      clear: vi.fn(),
      registerMetric: vi.fn(),
      removeSingleMetric: vi.fn(),
      resetMetrics: vi.fn(),
      setDefaultLabels: vi.fn(),
    };
    const incompleteRegistry = {
      contentType: Registry.PROMETHEUS_CONTENT_TYPE,
      getMetricsAsArray: vi.fn(() => []),
      getMetricsAsJSON: vi.fn(async () => []),
      getSingleMetric: vi.fn(),
      getSingleMetricAsString: vi.fn(async () => ''),
      metrics: vi.fn(async () => ''),
      ...mutationMethods,
      // setContentType is intentionally absent.
    };

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    await expect(
      FluoFactory.create(AppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: incompleteRegistry as unknown as Registry }],
      }),
    ).rejects.toThrow('MetricsModule registry provider resolved an invalid Prometheus registry.');

    for (const mutationMethod of Object.values(mutationMethods)) {
      expect(mutationMethod).not.toHaveBeenCalled();
    }
  });

  it('refreshes platform telemetry when the shared registry is scraped directly', async () => {
    const sharedRegistry = new Registry();
    const component = createPlatformComponent({
      health: 'degraded',
      id: 'queue.direct',
      kind: 'queue',
      readiness: 'degraded',
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      platform: { components: [component] },
    });

    try {
      const metricsService = (await app.container.resolve(MetricsService)) as MetricsService;
      const metricsText = await metricsService.getRegistry().metrics();

      expect(metricsText).toContain('fluo_metrics_registry_mode{mode="shared"} 1');
      expect(metricsText).toContain(
        'fluo_component_ready{component_id="queue.direct",component_kind="queue",operation="readiness",result="degraded"',
      );
      expect(metricsText).toContain(
        'fluo_component_health{component_id="queue.direct",component_kind="queue",operation="health",result="degraded"',
      );
    } finally {
      await app.close();
    }
  });

  it('restores a shared registry metrics function after the last telemetry registration closes', async () => {
    const sharedRegistry = new Registry();
    const originalMetrics = sharedRegistry.metrics;

    class FirstAppModule {}
    class SecondAppModule {}

    defineModule(FirstAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });
    defineModule(SecondAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    const firstApp = await FluoFactory.create(FirstAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });

    try {
      const firstWrapper = sharedRegistry.metrics;
      expect(firstWrapper).not.toBe(originalMetrics);

      const secondApp = await FluoFactory.create(SecondAppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      });

      try {
        expect(sharedRegistry.metrics).toBe(firstWrapper);
      } finally {
        await secondApp.close();
      }

      expect(sharedRegistry.metrics).toBe(firstWrapper);
    } finally {
      await firstApp.close();
    }

    expect(sharedRegistry.metrics).toBe(originalMetrics);
  });

  it('refreshes shared registry telemetry from the remaining registration after the latest app closes', async () => {
    const sharedRegistry = new Registry();
    const firstComponent = createPlatformComponent({
      id: 'queue.first',
      kind: 'queue',
    });
    const secondComponent = createPlatformComponent({
      id: 'cache.second',
      kind: 'cache',
    });

    class FirstAppModule {}
    class SecondAppModule {}

    defineModule(FirstAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });
    defineModule(SecondAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    const firstApp = await FluoFactory.create(FirstAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      platform: { components: [firstComponent] },
    });

    try {
      const secondApp = await FluoFactory.create(SecondAppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
        platform: { components: [secondComponent] },
      });

      try {
        expect(await sharedRegistry.metrics()).toContain('component_id="cache.second"');
      } finally {
        await secondApp.close();
      }

      const metricsText = await sharedRegistry.metrics();

      expect(metricsText).toContain('component_id="queue.first"');
      expect(metricsText).not.toContain('component_id="cache.second"');
    } finally {
      await firstApp.close();
    }
  });

  it('selects the remaining latest registration when a queued scrape outlives the removed registration', async () => {
    const sharedRegistry = new Registry();
    const firstProbeStarted = createDeferred<void>();
    const firstProbeReleased = createDeferred<void>();
    let firstProbe = true;
    const firstComponent = createPlatformComponent({
      id: 'queue.first',
      kind: 'queue',
    });
    const secondComponent = createPlatformComponent({
      id: 'cache.second',
      kind: 'cache',
    });
    const originalSecondHealth = secondComponent.health;

    secondComponent.health = async () => {
      if (firstProbe) {
        firstProbe = false;
        firstProbeStarted.resolve();
        await firstProbeReleased.promise;
      }

      return originalSecondHealth();
    };

    class FirstAppModule {}
    class SecondAppModule {}

    defineModule(FirstAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });
    defineModule(SecondAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    const firstApp = await FluoFactory.create(FirstAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      platform: { components: [firstComponent] },
    });

    try {
      const secondApp = await FluoFactory.create(SecondAppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
        platform: { components: [secondComponent] },
      });

      try {
        const activeScrape = sharedRegistry.metrics();
        await firstProbeStarted.promise;

        const queuedScrape = sharedRegistry.metrics();
        await secondApp.close();
        firstProbeReleased.resolve();

        await activeScrape;
        const metricsText = await queuedScrape;

        expect(metricsText).toContain('component_id="queue.first"');
        expect(metricsText).not.toContain('component_id="cache.second"');
      } finally {
        await secondApp.close();
      }
    } finally {
      await firstApp.close();
    }
  });

  it('keeps the real registry renderer inside the serialized queue', async () => {
    const sharedRegistry = new Registry();
    const firstRenderStarted = createDeferred<void>();
    const renderReleased = createDeferred<void>();
    const originalMetrics = sharedRegistry.metrics;
    let firstRender = true;
    let queue: SerializedScrapeQueue | undefined;

    sharedRegistry.metrics = async () => {
      if (firstRender) {
        firstRender = false;
        firstRenderStarted.resolve();
      }

      await renderReleased.promise;
      return originalMetrics.call(sharedRegistry);
    };

    const originalEnqueue = SerializedScrapeQueue.prototype.enqueue;
    const enqueue = vi.spyOn(SerializedScrapeQueue.prototype, 'enqueue');
    enqueue.mockImplementation(function enqueueTask<T>(
      this: SerializedScrapeQueue,
      task: () => Promise<T>,
    ): Promise<T> {
      queue = this;
      return originalEnqueue.bind(this)(task);
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    await withCleanup(async (defer) => {
      defer(() => {
        sharedRegistry.metrics = originalMetrics;
      });
      defer(() => enqueue.mockRestore());
      const app = await FluoFactory.create(AppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      });
      defer(() => app.close());
      const scrapes: Promise<string>[] = [];
      defer(() => Promise.all(scrapes));
      defer(() => renderReleased.resolve());
      const firstScrape = sharedRegistry.metrics();
      scrapes.push(firstScrape);
      await firstRenderStarted.promise;

      const secondScrape = sharedRegistry.metrics();
      scrapes.push(secondScrape);

      expect(queue?.state).toEqual({ isRunning: true, queued: 1 });

      renderReleased.resolve();
      await Promise.all([firstScrape, secondScrape]);
    });
  });

  it('drains queued scrapes before restoration and retains a registration added during teardown', async () => {
    const sharedRegistry = new Registry();
    const firstRenderStarted = createDeferred<void>();
    const renderReleased = createDeferred<void>();
    const drainEntered = createDeferred<void>();
    const registryMetrics = sharedRegistry.metrics;
    const originalDrain = SerializedScrapeQueue.prototype.drain;
    let firstRender = true;

    const originalMetrics = async () => {
      if (firstRender) {
        firstRender = false;
        firstRenderStarted.resolve();
      }

      await renderReleased.promise;
      return registryMetrics.call(sharedRegistry);
    };
    sharedRegistry.metrics = originalMetrics;

    const drain = vi.spyOn(SerializedScrapeQueue.prototype, 'drain');
    drain.mockImplementation(async function drainQueue(
      this: SerializedScrapeQueue,
      finalizer: () => void,
    ): Promise<void> {
      drainEntered.resolve();
      await originalDrain.call(this, finalizer);
    });

    class FirstAppModule {}
    class SecondAppModule {}

    defineModule(FirstAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });
    defineModule(SecondAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    await withCleanup(async (defer) => {
      defer(() => {
        sharedRegistry.metrics = registryMetrics;
      });
      defer(() => drain.mockRestore());
      const firstApp = await FluoFactory.create(FirstAppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      });
      const wrapper = sharedRegistry.metrics;
      let closing: Promise<void> | undefined;
      let closeSecond: (() => Promise<void>) | undefined;
      const scrapes: Promise<string>[] = [];
      defer(() => closing ?? firstApp.close());
      defer(() => closeSecond?.());
      defer(() => Promise.all([...scrapes, closing]));
      defer(() => renderReleased.resolve());
      const activeScrape = sharedRegistry.metrics();
      scrapes.push(activeScrape);
      await firstRenderStarted.promise;
      const queuedScrape = sharedRegistry.metrics();
      scrapes.push(queuedScrape);

      closing = firstApp.close();
      await drainEntered.promise;
      expect(sharedRegistry.metrics).toBe(wrapper);

      const drainingScrape = sharedRegistry.metrics();
      scrapes.push(drainingScrape);
      const secondApp = await FluoFactory.create(SecondAppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      });
      closeSecond = () => secondApp.close();

      renderReleased.resolve();
      await Promise.all([activeScrape, queuedScrape, drainingScrape, closing]);

      expect(sharedRegistry.metrics).toBe(wrapper);
      await sharedRegistry.metrics();
      const close = closeSecond;
      closeSecond = undefined;
      await close();

      expect(sharedRegistry.metrics).toBe(originalMetrics);
    });
  });

  it('drains active and appended scrapes before clearing final shared registry telemetry', async () => {
    const sharedRegistry = new Registry();
    const applicationCounter = new Counter({
      help: 'Application metric that must outlive framework telemetry teardown.',
      name: 'app_lifecycle_requests_total',
      registers: [sharedRegistry],
    });
    applicationCounter.inc();
    const firstRenderStarted = createDeferred<void>();
    const renderReleased = createDeferred<void>();
    const drainEntered = createDeferred<void>();
    const registryMetrics = sharedRegistry.metrics;
    const originalDrain = SerializedScrapeQueue.prototype.drain;
    let firstRender = true;

    const originalMetrics = async () => {
      if (firstRender) {
        firstRender = false;
        firstRenderStarted.resolve();
      }

      await renderReleased.promise;
      return registryMetrics.call(sharedRegistry);
    };
    sharedRegistry.metrics = originalMetrics;

    const drain = vi.spyOn(SerializedScrapeQueue.prototype, 'drain');
    drain.mockImplementation(async function drainQueue(
      this: SerializedScrapeQueue,
      finalizer: () => void,
    ): Promise<void> {
      drainEntered.resolve();
      await originalDrain.call(this, finalizer);
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    await withCleanup(async (defer) => {
      defer(() => {
        sharedRegistry.metrics = registryMetrics;
      });
      defer(() => drain.mockRestore());
      const app = await FluoFactory.create(AppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
        platform: {
          components: [createPlatformComponent({ id: 'cache.draining', kind: 'cache' })],
        },
      });
      const wrapper = sharedRegistry.metrics;
      const cleanupRenderers: Array<Registry['metrics']> = [];
      const frameworkMetricNames = new Set([
        'fluo_component_ready',
        'fluo_component_health',
        'fluo_metrics_registry_mode',
      ]);
      const originalRemoveSingleMetric = sharedRegistry.removeSingleMetric.bind(sharedRegistry);
      const removeSingleMetric = vi
        .spyOn(sharedRegistry, 'removeSingleMetric')
        .mockImplementation((metricName: string) => {
          if (frameworkMetricNames.has(metricName)) {
            cleanupRenderers.push(sharedRegistry.metrics);
          }

          originalRemoveSingleMetric(metricName);
        });

      let closing: Promise<void> | undefined;
      const scrapes: Promise<string>[] = [];
      defer(() => removeSingleMetric.mockRestore());
      defer(() => closing ?? app.close());
      defer(() => Promise.all([...scrapes, closing]));
      defer(() => renderReleased.resolve());
      const activeScrape = sharedRegistry.metrics();
      scrapes.push(activeScrape);
      await firstRenderStarted.promise;
      const queuedScrape = sharedRegistry.metrics();
      scrapes.push(queuedScrape);

      closing = app.close();
      await drainEntered.promise;
      const appendedScrape = sharedRegistry.metrics();
      scrapes.push(appendedScrape);

      expect(sharedRegistry.metrics).toBe(wrapper);
      expect(cleanupRenderers).toHaveLength(0);

      renderReleased.resolve();
      await Promise.all([activeScrape, queuedScrape, appendedScrape, closing]);

      const metricsText = await sharedRegistry.metrics();

      expect(cleanupRenderers).not.toHaveLength(0);
      expect(cleanupRenderers.every((renderer) => renderer === wrapper)).toBe(true);
      expect(sharedRegistry.metrics).toBe(originalMetrics);
      expect(metricsText).toContain('app_lifecycle_requests_total 1');
      expect(sharedRegistry.getSingleMetric('fluo_component_ready')).toBeUndefined();
      expect(sharedRegistry.getSingleMetric('fluo_component_health')).toBeUndefined();
      expect(sharedRegistry.getSingleMetric('fluo_metrics_registry_mode')).toBeUndefined();
      expect(metricsText).not.toContain('fluo_component_ready{');
      expect(metricsText).not.toContain('fluo_component_health{');
      expect(metricsText).not.toContain('fluo_metrics_registry_mode{');
    });
  });

  it('drains telemetry snapshots before stopping platform probe resources', async () => {
    const sharedRegistry = new Registry();
    const probeStarted = createDeferred<void>();
    const probeReleased = createDeferred<void>();
    const drainEntered = createDeferred<void>();
    const originalMetrics = sharedRegistry.metrics;
    const originalDrain = SerializedScrapeQueue.prototype.drain;
    const probeAccesses: string[] = [];
    let resourceAvailable = true;
    let firstHealthProbe = true;
    let stopped = false;

    const component = createPlatformComponent({ id: 'cache.live', kind: 'cache' });
    component.health = async () => {
      if (!resourceAvailable) {
        throw new Error('Health probe accessed a stopped platform resource.');
      }

      probeAccesses.push('health');
      if (firstHealthProbe) {
        firstHealthProbe = false;
        probeStarted.resolve();
        await probeReleased.promise;
      }

      return { status: 'healthy' };
    };
    component.ready = async () => {
      if (!resourceAvailable) {
        throw new Error('Readiness probe accessed a stopped platform resource.');
      }

      probeAccesses.push('readiness');
      return { critical: false, status: 'ready' };
    };
    component.stop = async () => {
      stopped = true;
      resourceAvailable = false;
    };

    const drain = vi.spyOn(SerializedScrapeQueue.prototype, 'drain');
    drain.mockImplementation(async function drainQueue(
      this: SerializedScrapeQueue,
      finalizer: () => void,
    ): Promise<void> {
      drainEntered.resolve();
      await originalDrain.call(this, finalizer);
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      platform: { components: [component] },
    });

    try {
      const activeScrape = sharedRegistry.metrics();
      await probeStarted.promise;

      const queuedScrape = sharedRegistry.metrics();
      const closing = app.close();
      await drainEntered.promise;

      expect(stopped).toBe(false);

      const appendedScrape = sharedRegistry.metrics();
      probeReleased.resolve();

      const [activeMetrics] = await Promise.all([activeScrape, queuedScrape, appendedScrape, closing]);

      expect(activeMetrics).toContain('component_id="cache.live"');
      expect(probeAccesses).toEqual(expect.arrayContaining(['health', 'readiness']));
      expect(stopped).toBe(true);
      expect(sharedRegistry.metrics).toBe(originalMetrics);
      expect(sharedRegistry.getSingleMetric('fluo_component_ready')).toBeUndefined();
      expect(sharedRegistry.getSingleMetric('fluo_component_health')).toBeUndefined();
      expect(sharedRegistry.getSingleMetric('fluo_metrics_registry_mode')).toBeUndefined();
    } finally {
      probeReleased.resolve();
      drain.mockRestore();
      await app.close();
    }
  });

  it('keeps shared telemetry for an active registration and reboots without stale series', async () => {
    const sharedRegistry = new Registry();
    const applicationCounter = new Counter({
      help: 'Application metric that survives framework telemetry lifecycle changes.',
      name: 'app_shared_registry_lifecycle_total',
      registers: [sharedRegistry],
    });
    applicationCounter.inc();

    class FirstAppModule {}
    class SecondAppModule {}
    class RebootedAppModule {}

    defineModule(FirstAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });
    defineModule(SecondAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });
    defineModule(RebootedAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    const firstApp = await FluoFactory.create(FirstAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      platform: {
        components: [createPlatformComponent({ id: 'cache.closed', kind: 'cache' })],
      },
    });

    try {
      const secondApp = await FluoFactory.create(SecondAppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
        platform: {
          components: [createPlatformComponent({ id: 'queue.active', kind: 'queue' })],
        },
      });

      try {
        await sharedRegistry.metrics();
        await firstApp.close();

        const activeMetrics = await sharedRegistry.metrics();

        expect(activeMetrics).toContain('app_shared_registry_lifecycle_total 1');
        expect(activeMetrics).toContain('component_id="queue.active"');
        expect(activeMetrics).not.toContain('component_id="cache.closed"');

        await secondApp.close();

        const clearedMetrics = await sharedRegistry.metrics();

        expect(clearedMetrics).toContain('app_shared_registry_lifecycle_total 1');
        expect(clearedMetrics).not.toContain('fluo_component_ready{');
        expect(clearedMetrics).not.toContain('fluo_component_health{');
        expect(clearedMetrics).not.toContain('fluo_metrics_registry_mode{');

        const rebootedApp = await FluoFactory.create(RebootedAppModule, {
          providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
          platform: {
            components: [createPlatformComponent({ id: 'worker.rebooted', kind: 'worker' })],
          },
        });

        try {
          const rebootedMetrics = await sharedRegistry.metrics();

          expect(rebootedMetrics).toContain('app_shared_registry_lifecycle_total 1');
          expect(rebootedMetrics).toContain('component_id="worker.rebooted"');
          expect(rebootedMetrics).not.toContain('component_id="queue.active"');
        } finally {
          await rebootedApp.close();
        }
      } finally {
        await secondApp.close();
      }
    } finally {
      await firstApp.close();
    }
  });

  it('reuses built-in HTTP metrics when multiple module instances share one registry', async () => {
    const sharedRegistry = new Registry();

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          http: { durationHistogramBuckets: [0.001, 0.002] },
          path: '/metrics-a',
        }),
        MetricsModule.forRoot({
          defaultMetrics: false,
          http: { durationHistogramBuckets: [0.001, 0.002] },
          path: '/metrics-b',
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });

    const firstResponse = createResponse();
    await app.dispatch(createRequest('/metrics-a'), firstResponse);
    expect(firstResponse.statusCode).toBe(200);

    const secondResponse = createResponse();
    await app.dispatch(createRequest('/metrics-b'), secondResponse);
    expect(secondResponse.statusCode).toBe(200);

    const metricsText = await sharedRegistry.metrics();
    expect(metricsText).toContain('http_requests_total{method="GET",path="/metrics-a",status="200"} 1');
    expect(metricsText).toContain('http_requests_total{method="GET",path="/metrics-b",status="200"} 1');
    expect(metricsText).toContain('fluo_metrics_registry_mode{mode="shared"} 1');

    await app.close();
  });

  it('validates framework-owned HTTP collector label schemas before reuse', async () => {
    const sharedRegistry = new Registry();

    class FirstAppModule {}

    defineModule(FirstAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, http: true, path: '/metrics-a' })],
    });

    const firstApp = await FluoFactory.create(FirstAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });
    const requestsCounter = sharedRegistry.getSingleMetric('http_requests_total') as Counter<string> & {
      labelNames: string[];
    };
    requestsCounter.labelNames = ['method'];

    await firstApp.close();

    class SecondAppModule {}

    defineModule(SecondAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, http: true, path: '/metrics-b' })],
    });

    await expect(
      FluoFactory.create(SecondAppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      }),
    ).rejects.toThrow(
      'Metric name "http_requests_total" is already registered with labels [method]. Built-in HTTP metrics require labels [method,path,status].',
    );
  });

  it('validates framework-owned HTTP duration histogram label schemas before reuse', async () => {
    const sharedRegistry = new Registry();

    class FirstAppModule {}

    defineModule(FirstAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, http: true, path: '/metrics-a' })],
    });

    const firstApp = await FluoFactory.create(FirstAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });
    const durationHistogram = sharedRegistry.getSingleMetric('http_request_duration_seconds') as Histogram<string> & {
      labelNames: string[];
    };
    durationHistogram.labelNames = ['method', 'path'];

    await firstApp.close();

    class SecondAppModule {}

    defineModule(SecondAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, http: true, path: '/metrics-b' })],
    });

    await expect(
      FluoFactory.create(SecondAppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      }),
    ).rejects.toThrow(
      'Metric name "http_request_duration_seconds" is already registered with labels [method,path]. Built-in HTTP metrics require labels [method,path,status].',
    );
  });

  it('rejects shared-registry HTTP collector reuse with incompatible path-label configuration', async () => {
    const sharedRegistry = new Registry();

    class FirstAppModule {}

    defineModule(FirstAppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          http: {
            unknownPathLabel: 'FIRST_UNKNOWN',
          },
          path: '/metrics-a',
        }),
      ],
    });

    const firstApp = await FluoFactory.create(FirstAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });
    await firstApp.close();

    class SecondAppModule {}

    defineModule(SecondAppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          http: {
            unknownPathLabel: 'SECOND_UNKNOWN',
          },
          path: '/metrics-b',
        }),
      ],
    });

    await expect(
      FluoFactory.create(SecondAppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      }),
    ).rejects.toThrow(
      'Metric name "http_requests_total" is already registered with framework HTTP collector configuration pathLabelMode="template", pathLabelNormalizer=none, unknownPathLabel="FIRST_UNKNOWN". Built-in HTTP metrics require matching HTTP collector configuration before reuse; received pathLabelMode="template", pathLabelNormalizer=none, unknownPathLabel="SECOND_UNKNOWN".',
    );
  });

  it('rejects shared-registry HTTP collector reuse when only duration buckets differ', async () => {
    const sharedRegistry = new Registry();

    class FirstAppModule {}

    defineModule(FirstAppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          http: { durationHistogramBuckets: [0.001, 0.002] },
          path: '/metrics-a',
        }),
      ],
    });

    const firstApp = await FluoFactory.create(FirstAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });
    await firstApp.close();

    class SecondAppModule {}

    defineModule(SecondAppModule, {
      imports: [
        MetricsModule.forRoot({
          defaultMetrics: false,
          http: { durationHistogramBuckets: [0.002, 0.003] },
          path: '/metrics-b',
        }),
      ],
    });

    await expect(
      FluoFactory.create(SecondAppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      }),
    ).rejects.toThrow(
      'Metric name "http_requests_total" is already registered with framework HTTP collector configuration pathLabelMode="template", pathLabelNormalizer=none, unknownPathLabel="UNKNOWN", durationHistogramBuckets=[0.001,0.002]. Built-in HTTP metrics require matching HTTP collector configuration before reuse; received pathLabelMode="template", pathLabelNormalizer=none, unknownPathLabel="UNKNOWN", durationHistogramBuckets=[0.002,0.003].',
    );
  });

  it('reuses framework-owned platform telemetry gauges when module instances share one registry', async () => {
    const sharedRegistry = new Registry();

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        MetricsModule.forRoot({ defaultMetrics: false, path: '/metrics-a' }),
        MetricsModule.forRoot({ defaultMetrics: false, path: '/metrics-b' }),
      ],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });

    const firstResponse = createResponse();
    await app.dispatch(createRequest('/metrics-a'), firstResponse);
    expect(firstResponse.statusCode).toBe(200);

    const secondResponse = createResponse();
    await app.dispatch(createRequest('/metrics-b'), secondResponse);
    expect(secondResponse.statusCode).toBe(200);

    const metricsText = await sharedRegistry.metrics();
    expect(metricsText).toContain('fluo_metrics_registry_mode{mode="shared"} 1');
    expect(metricsText).toContain('fluo_component_ready{component_id="runtime.shell"');
    expect(metricsText).toContain('fluo_component_health{component_id="runtime.shell"');

    await app.close();
  });

  it('replaces stale platform telemetry series when a shared registry is reused by a later module instance', async () => {
    const sharedRegistry = new Registry();
    const staleComponent = createPlatformComponent({
      id: 'cache.previous',
      kind: 'cache',
    });
    const currentComponent = createPlatformComponent({
      health: 'degraded',
      id: 'queue.current',
      kind: 'queue',
      readiness: 'degraded',
    });

    class FirstAppModule {}

    defineModule(FirstAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const firstApp = await FluoFactory.create(FirstAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      platform: { components: [staleComponent] },
    });

    const firstResponse = createResponse();
    await firstApp.dispatch(createRequest('/metrics'), firstResponse);
    expect(String(firstResponse.body)).toContain('component_id="cache.previous"');

    await firstApp.close();

    class SecondAppModule {}

    defineModule(SecondAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const secondApp = await FluoFactory.create(SecondAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      platform: { components: [currentComponent] },
    });

    try {
      const secondResponse = createResponse();
      await secondApp.dispatch(createRequest('/metrics'), secondResponse);

      const metricsText = String(secondResponse.body);

      expect(secondResponse.statusCode).toBe(200);
      expect(metricsText).not.toContain('component_id="cache.previous"');
      expect(metricsText).toContain(
        'fluo_component_ready{component_id="queue.current",component_kind="queue",operation="readiness",result="degraded"',
      );
      expect(metricsText).toContain(
        'fluo_component_health{component_id="queue.current",component_kind="queue",operation="health",result="degraded"',
      );
    } finally {
      await secondApp.close();
    }
  });

  it('throws when an app predefines a built-in platform telemetry gauge name', async () => {
    const sharedRegistry = new Registry();

    new Gauge({
      help: 'Application-defined platform readiness',
      labelNames: ['component_id'],
      name: 'fluo_component_ready',
      registers: [sharedRegistry],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    await expect(
      FluoFactory.create(AppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      }),
    ).rejects.toThrow(
      'Metric name "fluo_component_ready" is already registered by the application. Built-in platform telemetry requires framework-owned gauges.',
    );
  });

  it('validates framework-owned platform telemetry gauge label schemas before reuse', async () => {
    const sharedRegistry = new Registry();

    class FirstAppModule {}

    defineModule(FirstAppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, path: '/metrics-a' })],
    });

    const firstApp = await FluoFactory.create(FirstAppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });

    try {
      const readinessGauge = sharedRegistry.getSingleMetric('fluo_component_ready') as Gauge<string> & {
        labelNames: string[];
      };
      readinessGauge.labelNames = ['component_id'];

      class SecondAppModule {}

      defineModule(SecondAppModule, {
        imports: [MetricsModule.forRoot({ defaultMetrics: false, path: '/metrics-b' })],
      });

      await expect(
        FluoFactory.create(SecondAppModule, {
          providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
        }),
      ).rejects.toThrow(
        'Metric name "fluo_component_ready" is already registered with labels [component_id]. Built-in platform telemetry requires labels [component_id,component_kind,operation,result,env,instance].',
      );
    } finally {
      await firstApp.close();
    }
  });

  it('exports runtime component readiness and health metrics with shared labels', async () => {
    const component: PlatformComponent = {
      async health() {
        return { status: 'degraded' };
      },
      id: 'cache.default',
      kind: 'cache',
      async ready() {
        return { critical: false, status: 'degraded' };
      },
      snapshot() {
        return {
          dependencies: [],
          details: { mode: 'memory' },
          health: { status: 'degraded' },
          id: 'cache.default',
          kind: 'cache',
          ownership: { externallyManaged: false, ownsResources: true },
          readiness: { critical: false, status: 'degraded' },
          state: 'ready',
          telemetry: { namespace: 'cache', tags: {} },
        };
      },
      async start() {},
      state() {
        return 'ready';
      },
      async stop() {},
      async validate() {
        return { issues: [], ok: true };
      },
    };

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule, {
      platform: { components: [component] },
    });

    try {
      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      const metricsText = String(response.body);
      expect(response.statusCode).toBe(200);
      expect(metricsText).toContain(
        'fluo_component_ready{component_id="cache.default",component_kind="cache",operation="readiness",result="degraded"',
      );
      expect(metricsText).toContain(
        'fluo_component_health{component_id="cache.default",component_kind="cache",operation="health",result="degraded"',
      );
    } finally {
      await app.close();
    }
  });

  it('preserves platform telemetry components whose ids and kinds contain key separators', async () => {
    const firstComponent = createPlatformComponent({
      id: 'cache::default',
      kind: 'redis',
    });
    const secondComponent = createPlatformComponent({
      health: 'degraded',
      id: 'cache',
      kind: 'default::redis',
      readiness: 'degraded',
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule, {
      platform: { components: [firstComponent, secondComponent] },
    });

    try {
      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      const metricsText = String(response.body);
      expect(response.statusCode).toBe(200);
      expect(metricsText).toContain(
        'fluo_component_ready{component_id="cache::default",component_kind="redis",operation="readiness",result="ready"',
      );
      expect(metricsText).toContain(
        'fluo_component_health{component_id="cache::default",component_kind="redis",operation="health",result="healthy"',
      );
      expect(metricsText).toContain(
        'fluo_component_ready{component_id="cache",component_kind="default::redis",operation="readiness",result="degraded"',
      );
      expect(metricsText).toContain(
        'fluo_component_health{component_id="cache",component_kind="default::redis",operation="health",result="degraded"',
      );
    } finally {
      await app.close();
    }
  });

  it('omits platform telemetry when the platform shell token is absent during scrape refresh', async () => {
    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const container = app.container as typeof app.container & { has: (token: unknown) => boolean };
      const originalHas = container.has.bind(container);
      container.has = (token: unknown) =>
        token !== PLATFORM_SHELL && originalHas(token as Parameters<typeof originalHas>[0]);

      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      const metricsText = String(response.body);

      expect(response.statusCode).toBe(200);
      expect(metricsText).toContain('fluo_metrics_registry_mode{mode="isolated"} 1');
      expect(metricsText).not.toContain('fluo_component_ready{');
      expect(metricsText).not.toContain('fluo_component_health{');
    } finally {
      await app.close();
    }
  });

  it('clears stale platform telemetry series when the platform shell becomes unavailable', async () => {
    let platformShellAvailable = true;

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const container = app.container as typeof app.container & { has: (token: unknown) => boolean };
      const originalHas = container.has.bind(container);
      container.has = (token: unknown) => {
        if (token === PLATFORM_SHELL) {
          return platformShellAvailable;
        }

        return originalHas(token as Parameters<typeof originalHas>[0]);
      };

      const initialResponse = createResponse();
      await app.dispatch(createRequest('/metrics'), initialResponse);
      expect(String(initialResponse.body)).toContain('fluo_component_ready{');
      expect(String(initialResponse.body)).toContain('fluo_component_health{');

      platformShellAvailable = false;
      const missingShellResponse = createResponse();
      await app.dispatch(createRequest('/metrics'), missingShellResponse);

      const metricsText = String(missingShellResponse.body);
      expect(missingShellResponse.statusCode).toBe(200);
      expect(metricsText).toContain('fluo_metrics_registry_mode{mode="isolated"} 1');
      expect(metricsText).not.toContain('fluo_component_ready{');
      expect(metricsText).not.toContain('fluo_component_health{');
    } finally {
      await app.close();
    }
  });

  it('surfaces platform shell resolution failures even when diagnostics use a missing-provider hint', async () => {
    const resolutionFailure = new ContainerResolutionError(
      'Structured missing provider context should not be treated as absence when the token is registered.',
      {
        hint: "Ensure the provider is registered in a module's providers array, or that the module exporting it is imported by the consuming module.",
        token: PLATFORM_SHELL,
      },
    );
    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const container = app.container as typeof app.container & { has: (token: unknown) => boolean };
      const originalResolve = app.container.resolve.bind(app.container);
      container.has = (token: unknown) => token === PLATFORM_SHELL;
      app.container.resolve = (async (token: Parameters<typeof originalResolve>[0]) => {
        if (token === PLATFORM_SHELL) {
          throw resolutionFailure;
        }

        return await originalResolve(token);
      }) as typeof app.container.resolve;

      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      expect(response.statusCode).toBe(500);
      expect(response.body).toEqual(
        expect.objectContaining({
          error: expect.objectContaining({
            message: 'Internal server error.',
            status: 500,
          }),
        }),
      );
    } finally {
      await app.close();
    }
  });

  it('serializes overlapping scrapes and removes stale platform status series', async () => {
    let currentReadiness: 'ready' | 'degraded' = 'ready';
    let currentHealth: 'healthy' | 'degraded' = 'healthy';
    let firstProbe = true;
    let startFirstProbe: (() => void) | undefined;
    let releaseFirstProbe: (() => void) | undefined;

    const firstProbeStarted = new Promise<void>((resolve) => {
      startFirstProbe = resolve;
    });
    const firstProbeReleased = new Promise<void>((resolve) => {
      releaseFirstProbe = resolve;
    });

    async function waitForFirstProbeRelease(): Promise<void> {
      if (!firstProbe) {
        return;
      }

      firstProbe = false;
      startFirstProbe?.();
      await firstProbeReleased;
    }

    const component: PlatformComponent = {
      async health() {
        const status = currentHealth;
        await waitForFirstProbeRelease();
        return { status };
      },
      id: 'cache.default',
      kind: 'cache',
      async ready() {
        const status = currentReadiness;
        await waitForFirstProbeRelease();
        return { critical: false, status };
      },
      snapshot() {
        return {
          dependencies: [],
          details: { mode: 'memory' },
          health: { status: currentHealth },
          id: 'cache.default',
          kind: 'cache',
          ownership: { externallyManaged: false, ownsResources: true },
          readiness: { critical: false, status: currentReadiness },
          state: 'ready',
          telemetry: { namespace: 'cache', tags: {} },
        };
      },
      async start() {},
      state() {
        return 'ready';
      },
      async stop() {},
      async validate() {
        return { issues: [], ok: true };
      },
    };

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule, {
      platform: { components: [component] },
    });

    try {
      const firstResponse = createResponse();
      const secondResponse = createResponse();

      const firstDispatch = app.dispatch(createRequest('/metrics'), firstResponse);
      await firstProbeStarted;

      currentReadiness = 'degraded';
      currentHealth = 'degraded';

      const secondDispatch = app.dispatch(createRequest('/metrics'), secondResponse);
      releaseFirstProbe?.();

      await Promise.all([firstDispatch, secondDispatch]);

      const firstMetrics = String(firstResponse.body);
      const secondMetrics = String(secondResponse.body);

      expect(firstResponse.statusCode).toBe(200);
      expect(firstMetrics).toContain(
        'fluo_component_ready{component_id="cache.default",component_kind="cache",operation="readiness",result="ready",env="unknown",instance="local"} 1',
      );
      expect(firstMetrics).toContain(
        'fluo_component_health{component_id="cache.default",component_kind="cache",operation="health",result="healthy",env="unknown",instance="local"} 1',
      );
      expect(firstMetrics).not.toContain('result="degraded"');

      expect(secondResponse.statusCode).toBe(200);
      expect(secondMetrics).toContain(
        'fluo_component_ready{component_id="cache.default",component_kind="cache",operation="readiness",result="degraded",env="unknown",instance="local"} 0',
      );
      expect(secondMetrics).toContain(
        'fluo_component_health{component_id="cache.default",component_kind="cache",operation="health",result="degraded",env="unknown",instance="local"} 0',
      );
      expect(secondMetrics).not.toContain('result="ready"');
      expect(secondMetrics).not.toContain('result="healthy"');
    } finally {
      await app.close();
    }
  });

  it('routes concurrent registry scrapes through SerializedScrapeQueue', async () => {
    const enqueue = vi.spyOn(SerializedScrapeQueue.prototype, 'enqueue');

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const registry = (await app.container.resolve(MetricsService)).getRegistry();
      await Promise.all([registry.metrics(), registry.metrics()]);

      expect(enqueue).toHaveBeenCalledTimes(2);
    } finally {
      enqueue.mockRestore();
      await app.close();
    }
  });

  it('emits both framework and custom metrics from shared registry', async () => {
    const sharedRegistry = new Registry();

    const customGauge = new Counter({
      name: 'app_active_connections',
      help: 'Active connection count',
      registers: [sharedRegistry],
    });
    customGauge.inc(5);

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot()],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });

    try {
      const response = createResponse();
      await app.dispatch(createRequest('/metrics'), response);

      const metricsText = String(response.body);

      expect(response.statusCode).toBe(200);
      expect(metricsText).toMatch(/^app_active_connections 5$/m);
      expect(metricsText).toContain('process_cpu_seconds_total');
    } finally {
      await app.close();
    }
  });

  it('throws on duplicate metric names when using shared registry with MetricsService', async () => {
    const sharedRegistry = new Registry();

    new Counter({
      name: 'shared_duplicate_counter',
      help: 'First registration',
      registers: [sharedRegistry],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });

    const metricsService = (await app.container.resolve(MetricsService)) as MetricsService;

    expect(() => {
      metricsService.counter({
        help: 'Duplicate registration',
        name: 'shared_duplicate_counter',
      });
    }).toThrow('A metric with the name shared_duplicate_counter has already been registered.');

    await app.close();
  });

  it('throws when an app predefines a built-in HTTP counter name', async () => {
    const sharedRegistry = new Registry();

    new Counter({
      help: 'Application-defined HTTP requests',
      name: 'http_requests_total',
      registers: [sharedRegistry],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, http: true })],
    });

    await expect(
      FluoFactory.create(AppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      }),
    ).rejects.toThrow(
      'Metric name "http_requests_total" is already registered by the application. Built-in HTTP metrics require framework-owned collectors.',
    );
  });

  it('throws when an app predefines a built-in HTTP error counter name', async () => {
    const sharedRegistry = new Registry();

    new Counter({
      help: 'Application-defined HTTP errors',
      name: 'http_errors_total',
      registers: [sharedRegistry],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, http: true })],
    });

    await expect(
      FluoFactory.create(AppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      }),
    ).rejects.toThrow(
      'Metric name "http_errors_total" is already registered by the application. Built-in HTTP metrics require framework-owned collectors.',
    );
  });

  it('throws when an app predefines the built-in HTTP duration histogram name', async () => {
    const sharedRegistry = new Registry();

    new Histogram({
      help: 'Application-defined HTTP durations',
      name: 'http_request_duration_seconds',
      registers: [sharedRegistry],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false, http: true })],
    });

    await expect(
      FluoFactory.create(AppModule, {
        providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
      }),
    ).rejects.toThrow(
      'Metric name "http_request_duration_seconds" is already registered by the application. Built-in HTTP metrics require framework-owned collectors.',
    );
  });

  it('creates isolated registry by default when no bootstrap registry is provided', async () => {
    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsModule.forRoot({ defaultMetrics: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const metricsService = (await app.container.resolve(MetricsService)) as MetricsService;
      const registry = metricsService.getRegistry();

      metricsService.counter({
        help: 'Isolated counter',
        name: 'isolated_counter_total',
      });

      const metrics = await registry.metrics();
      expect(metrics).toContain('isolated_counter_total');
    } finally {
      await app.close();
    }
  });

  it('creates a fresh isolated registry for each bootstrap of a reused dynamic metrics module', async () => {
    const MetricsRuntimeModule = MetricsModule.forRoot({ defaultMetrics: false });

    class AppModule {}

    defineModule(AppModule, {
      imports: [MetricsRuntimeModule],
    });

    const firstRegistry = await (async () => {
      const firstApp = await FluoFactory.create(AppModule);

      try {
        const firstMetricsService = (await firstApp.container.resolve(MetricsService)) as MetricsService;
        const registry = firstMetricsService.getRegistry();

        firstMetricsService.counter({
          help: 'Counter scoped to the first bootstrap only',
          name: 'bootstrap_local_counter_total',
        });

        expect(await registry.metrics()).toContain('bootstrap_local_counter_total');
        return registry;
      } finally {
        await firstApp.close();
      }
    })();

    const secondApp = await FluoFactory.create(AppModule);

    try {
      const secondMetricsService = (await secondApp.container.resolve(MetricsService)) as MetricsService;
      const secondRegistry = secondMetricsService.getRegistry();

      expect(secondRegistry).not.toBe(firstRegistry);
      expect(await secondRegistry.metrics()).not.toContain('bootstrap_local_counter_total');
    } finally {
      await secondApp.close();
    }
  });

  it('records one HTTP observation when module instances use the bootstrap registry', async () => {
    const sharedRegistry = new Registry();

    @Controller('/orders')
    class OrdersController {
      @Get('/:orderId')
      getOrder(): { id: string } {
        return { id: '123' };
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      controllers: [OrdersController],
      imports: [
        MetricsModule.forRoot({ defaultMetrics: false, http: true, path: '/metrics-a' }),
        MetricsModule.forRoot({ defaultMetrics: false, http: true, path: '/metrics-b' }),
      ],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: sharedRegistry }],
    });

    try {
      // Given: two HTTP-enabled metrics modules resolve the same bootstrap registry.

      // When: one application request passes through the runtime pipeline.
      const response = createResponse();
      await app.dispatch(createRequest('/orders/123'), response);

      // Then: the shared collector receives one observation rather than one per module instance.
      expect(response.statusCode).toBe(200);
      expect(await sharedRegistry.metrics()).toContain(
        'http_requests_total{method="GET",path="/orders/:orderId",status="200"} 1',
      );
    } finally {
      await app.close();
    }
  });

  it('ignores a private module registry when bootstrap does not provide one', async () => {
    const privateRegistry = new Registry();

    class UnrelatedModule {}

    defineModule(UnrelatedModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: privateRegistry }],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [UnrelatedModule, MetricsModule.forRoot({ defaultMetrics: false, path: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      // Given: an unrelated module privately provides the bootstrap token.

      // When: metrics resolves its registry without a bootstrap-level provider.
      const metricsService = (await app.container.resolve(MetricsService)) as MetricsService;

      // Then: metrics retains isolated bootstrap ownership instead of reading the private provider.
      expect(metricsService.getRegistry()).not.toBe(privateRegistry);
      expect(await metricsService.getRegistry().metrics()).toContain('fluo_metrics_registry_mode{mode="isolated"} 1');
    } finally {
      await app.close();
    }
  });

  it('does not register default collectors twice through compatible package copies', async () => {
    // Given
    const registry = new Registry();
    vi.resetModules();
    const copyA = await import('./metrics-module.js');
    vi.resetModules();
    const copyB = await import('./metrics-module.js');
    const createRegistryA = Reflect.get(copyA.MetricsModule, 'createRegistry') as (
      configuredRegistry: Registry,
      defaultMetrics: boolean,
    ) => Registry;
    const createRegistryB = Reflect.get(copyB.MetricsModule, 'createRegistry') as (
      configuredRegistry: Registry,
      defaultMetrics: boolean,
    ) => Registry;

    // When
    createRegistryA(registry, true);
    const reusedRegistry = createRegistryB(registry, true);

    // Then
    expect(reusedRegistry).toBe(registry);
  });

  it('shares framework gauge, telemetry, and HTTP ownership when an incompatible legacy state is resident', async () => {
    const registry = new Registry();
    const sharedStateSymbol = Symbol.for('fluo.metrics.shared-state');
    const versionedSharedStateSymbol = Symbol.for('fluo.metrics.shared-state.v1');
    const originalSharedState = Object.getOwnPropertyDescriptor(globalThis, sharedStateSymbol);
    const originalVersionedSharedState = Object.getOwnPropertyDescriptor(globalThis, versionedSharedStateSymbol);
    Reflect.defineProperty(globalThis, sharedStateSymbol, {
      configurable: true,
      value: { values: new Map(), version: 0 },
      writable: false,
    });
    vi.resetModules();
    const copyA = await import('./index.js');
    vi.resetModules();
    const copyB = await import('./index.js');

    @Controller('/orders')
    class OrdersController {
      @Get('/:orderId')
      getOrder(): { id: string } {
        return { id: '123' };
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      controllers: [OrdersController],
      imports: [
        copyA.MetricsModule.forRoot({ defaultMetrics: false, http: true, path: '/metrics-a' }),
        copyB.MetricsModule.forRoot({ defaultMetrics: false, http: true, path: '/metrics-b' }),
      ],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: METRICS_REGISTRY, useValue: registry }],
    });

    try {
      const response = createResponse();
      await app.dispatch(createRequest('/orders/123'), response);

      const telemetryResponse = createResponse();
      await app.dispatch(createRequest('/metrics-a'), telemetryResponse);

      expect(response.statusCode).toBe(200);
      expect(telemetryResponse.statusCode).toBe(200);
      const metricsText = await registry.metrics();
      expect(metricsText).toContain('http_requests_total{method="GET",path="/orders/:orderId",status="200"} 1');
      expect(metricsText).toContain('fluo_metrics_registry_mode{mode="shared"} 1');
      expect(metricsText).toContain('fluo_component_ready{component_id="runtime.shell"');
      expect(metricsText).toContain('fluo_component_health{component_id="runtime.shell"');
      expect((await app.container.resolve(copyA.MetricsService)).getRegistry()).toBe(registry);
      expect((await app.container.resolve(copyB.MetricsService)).getRegistry()).toBe(registry);
    } finally {
      await app.close();

      if (originalSharedState) {
        Reflect.defineProperty(globalThis, sharedStateSymbol, originalSharedState);
      } else {
        Reflect.deleteProperty(globalThis, sharedStateSymbol);
      }

      if (originalVersionedSharedState) {
        Reflect.defineProperty(globalThis, versionedSharedStateSymbol, originalVersionedSharedState);
      } else {
        Reflect.deleteProperty(globalThis, versionedSharedStateSymbol);
      }

      vi.resetModules();
    }
  });

  it('shares framework metrics ownership across compatible package copies without globalizing registries', async () => {
    // Given
    const registry = new Registry();
    Reflect.deleteProperty(globalThis, Symbol.for('fluo.metrics.shared-state'));
    vi.resetModules();
    const copyA = await import('./index.js');
    vi.resetModules();
    const copyB = await import('./index.js');

    @Controller('/orders')
    class OrdersController {
      @Get('/:orderId')
      getOrder(): { id: string } {
        return { id: '123' };
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      controllers: [OrdersController],
      imports: [
        copyA.MetricsModule.forRoot({ defaultMetrics: false, http: true, path: '/metrics-a' }),
        copyB.MetricsModule.forRoot({ defaultMetrics: false, http: true, path: '/metrics-b' }),
      ],
    });

    let dispatchError: unknown;
    const app = await FluoFactory.create(AppModule, {
      observers: [
        {
          onRequestError(_context, error) {
            dispatchError = error;
          },
        },
      ],
      providers: [{ provide: METRICS_REGISTRY, useValue: registry }],
    });

    try {
      // When
      const response = createResponse();
      await app.dispatch(createRequest('/orders/123'), response);

      // Then
      expect(dispatchError).toBeUndefined();
      expect(response.statusCode).toBe(200);
      expect(await registry.metrics()).toContain(
        'http_requests_total{method="GET",path="/orders/:orderId",status="200"} 1',
      );
      expect((await app.container.resolve(copyA.MetricsService)).getRegistry()).toBe(registry);
    } finally {
      await app.close();
      Reflect.deleteProperty(globalThis, Symbol.for('fluo.metrics.shared-state'));
      vi.resetModules();
    }
  });
});
