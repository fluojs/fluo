import { describe, expect, it, vi } from 'vitest';

import type { HealthCheckError } from '../errors.js';
import { createDrizzleHealthIndicatorProvider, DrizzleHealthIndicator } from './drizzle.js';

describe('DrizzleHealthIndicator', () => {
  it('supports execute-capable drizzle handles', async () => {
    const execute = vi.fn(async (_query: unknown) => undefined);
    const indicator = new DrizzleHealthIndicator({
      database: { execute },
    });

    await expect(indicator.check('drizzle')).resolves.toEqual({
      drizzle: {
        status: 'up',
      },
    });
    expect(execute).toHaveBeenCalledWith('select 1');
  });

  it('rejects invalid timeoutMs before starting the Drizzle probe', async () => {
    const execute = vi.fn(async (_query: unknown) => undefined);
    const indicator = DrizzleHealthIndicator.create({
      database: { execute },
      timeoutMs: Number.POSITIVE_INFINITY,
    });

    await expect(indicator.check('drizzle')).rejects.toMatchObject({
      causes: {
        drizzle: {
          message: 'drizzle health indicator timeoutMs must be a positive finite number.',
          status: 'down',
        },
      },
      message: 'Drizzle health check failed.',
      name: 'HealthCheckError',
    } satisfies Partial<HealthCheckError>);
    expect(execute).not.toHaveBeenCalled();
  });

  it('maps Drizzle lifecycle readiness before pinging', async () => {
    const execute = vi.fn(async (_query: unknown) => undefined);
    const indicator = DrizzleHealthIndicator.create({
      handleProvider: {
        createPlatformStatusSnapshot: () => ({
          details: {
            activeRequestTransactions: 0,
            lifecycleState: 'shutting-down',
          },
          health: {
            reason: 'Drizzle integration is draining request transactions during shutdown.',
            status: 'degraded',
          },
          readiness: {
            reason: 'Drizzle integration is shutting down.',
            status: 'not-ready',
          },
        }),
        current: () => ({ execute }),
      },
    });

    await expect(indicator.check('drizzle')).rejects.toMatchObject({
      causes: {
        drizzle: {
          details: {
            activeRequestTransactions: 0,
            lifecycleState: 'shutting-down',
          },
          healthStatus: 'degraded',
          message: 'Drizzle integration is shutting down.',
          readinessStatus: 'not-ready',
          status: 'down',
        },
      },
      message: 'Drizzle health check failed.',
      name: 'HealthCheckError',
    } satisfies Partial<HealthCheckError>);
    expect(execute).not.toHaveBeenCalled();
  });

  it('includes lifecycle status when lifecycle-aware Drizzle is ready', async () => {
    const execute = vi.fn(async (_query: unknown) => undefined);
    const indicator = DrizzleHealthIndicator.create({
      handleProvider: {
        createPlatformStatusSnapshot: () => ({
          details: {
            activeRequestTransactions: 0,
            lifecycleState: 'ready',
          },
          health: { status: 'healthy' },
          readiness: { status: 'ready' },
        }),
        current: () => ({ execute }),
      },
    });

    await expect(indicator.check('drizzle')).resolves.toEqual({
      drizzle: {
        details: {
          activeRequestTransactions: 0,
          lifecycleState: 'ready',
        },
        healthStatus: 'healthy',
        readinessStatus: 'ready',
        status: 'up',
      },
    });
    expect(execute).toHaveBeenCalledWith('select 1');
  });

  it('provider factory prefers lifecycle-aware Drizzle handles over raw pings', async () => {
    const wrapperExecute = vi.fn(async (_query: unknown) => undefined);
    const rawExecute = vi.fn(async (_query: unknown) => {
      throw new Error('The raw Drizzle handle must not win over the lifecycle wrapper.');
    });
    const provider = createDrizzleHealthIndicatorProvider();

    if (typeof provider === 'function' || !('useFactory' in provider)) {
      throw new Error('Expected Drizzle health indicator provider factory.');
    }

    const indicator = provider.useFactory(
      {
        createPlatformStatusSnapshot: () => ({
          details: { lifecycleState: 'stopped' },
          health: { reason: 'Drizzle integration has been disposed.', status: 'unhealthy' },
          readiness: { reason: 'Drizzle integration is stopped.', status: 'not-ready' },
        }),
        current: () => ({ execute: wrapperExecute }),
      },
      { execute: rawExecute },
    ) as DrizzleHealthIndicator;

    await expect(indicator.check('drizzle')).rejects.toMatchObject({
      causes: {
        drizzle: {
          healthStatus: 'unhealthy',
          message: 'Drizzle integration is stopped.',
          readinessStatus: 'not-ready',
          status: 'down',
        },
      },
      name: 'HealthCheckError',
    } satisfies Partial<HealthCheckError>);
    expect(wrapperExecute).not.toHaveBeenCalled();
    expect(rawExecute).not.toHaveBeenCalled();
  });

  it('probes the lifecycle-aware Drizzle handle before the raw fallback', async () => {
    const wrapperExecute = vi.fn(async (_query: unknown) => undefined);
    const rawExecute = vi.fn(async (_query: unknown) => {
      throw new Error('The raw Drizzle handle must not win over the lifecycle wrapper.');
    });
    const provider = createDrizzleHealthIndicatorProvider();

    if (typeof provider === 'function' || !('useFactory' in provider)) {
      throw new Error('Expected Drizzle health indicator provider factory.');
    }

    const indicator = provider.useFactory(
      {
        createPlatformStatusSnapshot: () => ({
          health: { status: 'healthy' },
          readiness: { status: 'ready' },
        }),
        current: () => ({ execute: wrapperExecute }),
      },
      { execute: rawExecute },
    ) as DrizzleHealthIndicator;

    await expect(indicator.check('drizzle')).resolves.toEqual({
      drizzle: {
        healthStatus: 'healthy',
        readinessStatus: 'ready',
        status: 'up',
      },
    });
    expect(wrapperExecute).toHaveBeenCalledWith('select 1');
    expect(rawExecute).not.toHaveBeenCalled();
  });

  it('provider factory falls back to the raw Drizzle database token when no lifecycle wrapper is registered', async () => {
    const execute = vi.fn(async (_query: unknown) => undefined);
    const provider = createDrizzleHealthIndicatorProvider({ key: 'raw-drizzle' });

    if (typeof provider === 'function' || !('useFactory' in provider)) {
      throw new Error('Expected Drizzle health indicator provider factory.');
    }

    const indicator = provider.useFactory(undefined, { execute }) as DrizzleHealthIndicator;

    await expect(indicator.check('drizzle')).resolves.toEqual({
      'raw-drizzle': {
        status: 'up',
      },
    });
    expect(execute).toHaveBeenCalledWith('select 1');
  });

  it('supports ping callbacks and throws HealthCheckError for unsupported handles', async () => {
    const callbackIndicator = DrizzleHealthIndicator.create({
      ping: vi.fn(async () => undefined),
    });

    await expect(callbackIndicator.check('db')).resolves.toEqual({
      db: {
        status: 'up',
      },
    });

    const unsupported = DrizzleHealthIndicator.create({
      database: {},
    });

    await expect(unsupported.check('drizzle')).rejects.toMatchObject({
      causes: {
        drizzle: {
          message: 'Drizzle indicator requires an execute-capable database handle or a ping callback.',
          status: 'down',
        },
      },
      message: 'Drizzle health check failed.',
      name: 'HealthCheckError',
    } satisfies Partial<HealthCheckError>);
  });
});
