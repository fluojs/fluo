import type { Provider } from '@fluojs/di';
import {
  createRedisPlatformStatusSnapshot,
  getRedisClientToken,
  getRedisComponentId,
  type RedisStatusAdapterInput,
} from '@fluojs/redis';

import type { HealthIndicator, HealthIndicatorResult } from '../types.js';
import {
  createDownResult,
  createUpResult,
  resolveIndicatorKey,
  resolveIndicatorTimeoutMs,
  throwHealthCheckError,
  waitForIndicatorProbeSettlement,
  withIndicatorTimeout,
} from './utils.js';

interface RedisClientLike {
  ping?: () => Promise<unknown>;
  status?: RedisStatusAdapterInput['status'];
}

/**
 * Options for probing Redis connectivity.
 *
 * `client` may be a raw `ioredis`-compatible handle resolved from `@fluojs/redis`.
 * When that handle exposes a Redis `status`, Terminus maps the lifecycle state into
 * health/readiness metadata before issuing `PING`, so shutdown or disconnected clients
 * fail readiness even if a raw ping callback would still be callable.
 */
export interface RedisHealthIndicatorOptions {
  /** Raw Redis client to probe. Its `status` is used for lifecycle-aware readiness when available. */
  client?: RedisClientLike;
  /** Named Redis registration to resolve when using `createRedisHealthIndicatorProvider(...)`. */
  clientName?: string;
  /** Indicator result key override. Defaults to the key passed to `check(...)`, then `redis`. */
  key?: string;
  /** Custom ping callback for manual probes or tests. Lifecycle state is only mapped when `client.status` is available. */
  ping?: () => Promise<unknown> | unknown;
  /** Whether this indicator participates in `/ready`. Defaults to `true`. */
  readiness?: boolean;
  /** Maximum time to wait for the ping operation. Defaults to `2_000` ms. */
  timeoutMs?: number;
}

const DEFAULT_REDIS_TIMEOUT_MS = 2_000;

async function runRedisPing(options: RedisHealthIndicatorOptions): Promise<void> {
  if (options.ping) {
    await options.ping();
    return;
  }

  const client = options.client;

  if (!client || typeof client.ping !== 'function') {
    throw new Error('Redis indicator requires a client with ping() or a ping callback.');
  }

  await client.ping();
}

function createRedisLifecycleDownResult(
  indicatorKey: string,
  options: RedisHealthIndicatorOptions,
): HealthIndicatorResult | undefined {
  const status = options.client?.status;

  if (!status) {
    return undefined;
  }

  const snapshot = createRedisPlatformStatusSnapshot({
    componentId: getRedisComponentId(options.clientName),
    status,
  });

  if (snapshot.health.status === 'healthy' && snapshot.readiness.status === 'ready') {
    return undefined;
  }

  const message =
    snapshot.readiness.reason ??
    snapshot.health.reason ??
    `Redis lifecycle reported health=${snapshot.health.status} readiness=${snapshot.readiness.status}.`;

  return createDownResult(indicatorKey, message, {
    details: snapshot.details,
    healthStatus: snapshot.health.status,
    readinessStatus: snapshot.readiness.status,
  });
}

function createRedisLifecycleUpDetails(options: RedisHealthIndicatorOptions): Record<string, unknown> {
  const status = options.client?.status;

  if (!status) {
    return {};
  }

  const snapshot = createRedisPlatformStatusSnapshot({
    componentId: getRedisComponentId(options.clientName),
    status,
  });

  return {
    details: snapshot.details,
    healthStatus: snapshot.health.status,
    readinessStatus: snapshot.readiness.status,
  };
}

/**
 * Create a provider that resolves a Redis client from DI and wraps it as an indicator.
 *
 * The provider resolves `getRedisClientToken(options.clientName)`, preserving the
 * default-vs-named client lifecycle boundary from `@fluojs/redis` while keeping the
 * Redis-specific peer dependency isolated to `@fluojs/terminus/redis`.
 *
 * The Redis client token is a required dependency of the indicator, so it must be visible in
 * the Terminus module scope. Pass the owning module through `TerminusModule.forRoot({ imports })`;
 * a missing registration fails at bootstrap rather than degrading `/health` and `/ready` afterwards.
 *
 * @param options Optional named-client hint, timeout, key override, or custom ping callback.
 * @returns A factory provider that exposes `RedisHealthIndicator` from the DI container.
 */
export function createRedisHealthIndicatorProvider(
  options: Omit<RedisHealthIndicatorOptions, 'client'> = {},
): Provider {
  const indicatorProviderToken = Symbol('fluo.terminus.redis-health-indicator');

  return {
    inject: [getRedisClientToken(options.clientName)],
    provide: indicatorProviderToken,
    useFactory: (client: unknown) => RedisHealthIndicator.create({ ...options, client: client as RedisClientLike }),
  };
}

/** Health indicator that maps Redis lifecycle status and checks reachability with a ping-like operation. */
export class RedisHealthIndicator implements HealthIndicator {
  readonly key: string | undefined;
  readonly readiness: boolean | undefined;
  private pendingProbeSettlement: Promise<void> | undefined;

  /**
   * Create a Redis health indicator.
   *
   * @param options Optional Redis client, named-client hint, ping callback, timeout, and key override.
   * @returns A health indicator that checks Redis lifecycle status before `PING` when client state is available.
   */
  static create(options: RedisHealthIndicatorOptions = {}): RedisHealthIndicator {
    return new RedisHealthIndicator(options);
  }

  constructor(private readonly options: RedisHealthIndicatorOptions = {}) {
    this.key = options.key;
    this.readiness = options.readiness;
  }

  async check(key: string): Promise<HealthIndicatorResult> {
    const indicatorKey = resolveIndicatorKey('redis', this.options.key ?? key);

    try {
      const timeoutMs = resolveIndicatorTimeoutMs(this.options.timeoutMs, DEFAULT_REDIS_TIMEOUT_MS, indicatorKey);
      const lifecycleDownResult = createRedisLifecycleDownResult(indicatorKey, this.options);

      if (lifecycleDownResult) {
        throwHealthCheckError('Redis health check failed.', lifecycleDownResult);
      }

      const probe = runRedisPing(this.options);
      this.pendingProbeSettlement = waitForIndicatorProbeSettlement(probe);
      await withIndicatorTimeout(probe, timeoutMs, indicatorKey);
      return createUpResult(indicatorKey, createRedisLifecycleUpDetails(this.options));
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'HealthCheckError') {
        throw error;
      }

      throwHealthCheckError(
        'Redis health check failed.',
        createDownResult(indicatorKey, error instanceof Error ? error.message : 'Redis health check failed.'),
      );
    }
  }

  getPendingHealthCheckSettlement(): Promise<void> | undefined {
    return this.pendingProbeSettlement;
  }
}
