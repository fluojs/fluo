import { describe, expect, it, vi } from 'vitest';

import type {
  PlatformComponent,
  PlatformDiagnosticIssue,
  PlatformHealthReport,
  PlatformReadinessReport,
  PlatformSnapshot,
  PlatformState,
  PlatformValidationResult,
} from '@fluojs/runtime';

import { PlatformConformanceHarness } from './platform-conformance.js';

class TestPlatformComponent implements PlatformComponent {
  private currentState: PlatformState;
  private readonly sideEffects: { validateCalls: number };

  constructor(
    readonly id: string,
    readonly kind: string,
    options: {
      diagnostics?: PlatformDiagnosticIssue[];
      mutateOnValidate?: boolean;
      nonIdempotentStart?: boolean;
      snapshotDetails?: Record<string, unknown>;
      state?: PlatformState;
    } = {},
  ) {
    this.currentState = options.state ?? 'created';
    this.diagnostics = options.diagnostics ?? [];
    this.mutateOnValidate = options.mutateOnValidate ?? false;
    this.nonIdempotentStart = options.nonIdempotentStart ?? false;
    this.snapshotDetails = options.snapshotDetails ?? { queueDepth: 3 };
    this.sideEffects = { validateCalls: 0 };
  }

  private readonly diagnostics: PlatformDiagnosticIssue[];
  private readonly mutateOnValidate: boolean;
  private readonly nonIdempotentStart: boolean;
  private readonly snapshotDetails: Record<string, unknown>;

  readSideEffects(): { validateCalls: number } {
    return { ...this.sideEffects };
  }

  async health(): Promise<PlatformHealthReport> {
    return { status: this.currentState === 'failed' ? 'unhealthy' : 'healthy' };
  }

  async ready(): Promise<PlatformReadinessReport> {
    if (this.currentState === 'failed') {
      return { critical: true, reason: 'failed', status: 'not-ready' };
    }

    if (this.currentState === 'degraded') {
      return { critical: true, reason: 'degraded', status: 'degraded' };
    }

    return { critical: true, status: 'ready' };
  }

  snapshot(): PlatformSnapshot {
    return {
      dependencies: [],
      details: this.snapshotDetails,
      health: this.currentState === 'failed' ? { reason: 'failed', status: 'unhealthy' } : { status: 'healthy' },
      id: this.id,
      kind: this.kind,
      ownership: {
        externallyManaged: false,
        ownsResources: true,
      },
      readiness:
        this.currentState === 'failed'
          ? { critical: true, reason: 'failed', status: 'not-ready' }
          : this.currentState === 'degraded'
            ? { critical: true, reason: 'degraded', status: 'degraded' }
            : { critical: true, status: 'ready' },
      state: this.currentState,
      telemetry: {
        namespace: `fluo.${this.kind}`,
        tags: {},
      },
    };
  }

  async start(): Promise<void> {
    if (this.nonIdempotentStart && this.currentState === 'ready') {
      this.currentState = 'degraded';
      return;
    }

    this.currentState = 'ready';
  }

  state(): PlatformState {
    return this.currentState;
  }

  async stop(): Promise<void> {
    this.currentState = 'stopped';
  }

  async validate(): Promise<PlatformValidationResult> {
    this.sideEffects.validateCalls += 1;

    if (this.mutateOnValidate) {
      this.currentState = 'validated';
    }

    return {
      issues: this.diagnostics,
      ok: this.diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length === 0,
    };
  }
}

describe('platform conformance harness', () => {
  it('passes full checks for a deterministic, sanitized component', async () => {
    const harness = PlatformConformanceHarness.create({
      createComponent: () =>
        new TestPlatformComponent('queue.default', 'queue', {
          diagnostics: [
            {
              code: 'QUEUE_DEPENDENCY_NOT_READY',
              componentId: 'queue.default',
              fixHint: 'Verify Redis dependency readiness before enabling queue startup.',
              message: 'Queue startup requires ready Redis.',
              severity: 'error',
            },
          ],
        }),
      diagnostics: {
        expectedCodes: ['QUEUE_DEPENDENCY_NOT_READY'],
      },
      scenarios: {
        degraded: {
          createComponent: () => new TestPlatformComponent('queue.default', 'queue', { state: 'degraded' }),
          enterState: () => undefined,
          expectedState: 'degraded',
          name: 'degraded',
        },
        failed: {
          createComponent: () => new TestPlatformComponent('queue.default', 'queue', { state: 'failed' }),
          enterState: () => undefined,
          expectedState: 'failed',
          name: 'failed',
        },
      },
    });

    await expect(harness.assertAll()).resolves.toBeUndefined();
  });

  it('fails when validate mutates component state', async () => {
    const harness = PlatformConformanceHarness.create({
      createComponent: () => new TestPlatformComponent('redis.default', 'redis', { mutateOnValidate: true }),
      scenarios: {
        degraded: {
          createComponent: () => new TestPlatformComponent('redis.default', 'redis', { state: 'degraded' }),
          enterState: () => undefined,
          name: 'degraded',
        },
        failed: {
          createComponent: () => new TestPlatformComponent('redis.default', 'redis', { state: 'failed' }),
          enterState: () => undefined,
          name: 'failed',
        },
      },
    });

    await expect(harness.assertValidationHasNoLongLivedSideEffects()).rejects.toThrow(
      'must not transition component state',
    );
  });

  it('cleans up components created for validation, diagnostics, and snapshot assertions', async () => {
    const stop = vi.fn(async () => {});
    class CleanupTrackedComponent extends TestPlatformComponent {
      async stop(): Promise<void> {
        await stop();
        await super.stop();
      }
    }

    const harness = PlatformConformanceHarness.create({
      createComponent: () => new CleanupTrackedComponent('redis.default', 'redis'),
    });

    await expect(harness.assertValidationHasNoLongLivedSideEffects()).resolves.toBeUndefined();
    await expect(harness.assertStableDiagnostics()).resolves.toBeUndefined();
    await expect(harness.assertSnapshotSanitized()).resolves.toBeUndefined();

    expect(stop).toHaveBeenCalledTimes(3);
  });

  it('fails when duplicate start calls are not idempotent', async () => {
    const harness = PlatformConformanceHarness.create({
      createComponent: () => new TestPlatformComponent('cache.default', 'cache', { nonIdempotentStart: true }),
      scenarios: {
        degraded: {
          createComponent: () => new TestPlatformComponent('cache.default', 'cache', { state: 'degraded' }),
          enterState: () => undefined,
          name: 'degraded',
        },
        failed: {
          createComponent: () => new TestPlatformComponent('cache.default', 'cache', { state: 'failed' }),
          enterState: () => undefined,
          name: 'failed',
        },
      },
    });

    await expect(harness.assertStartIsDeterministic()).rejects.toThrow('not idempotent');
  });

  it('reports cleanup failures after successful start determinism checks', async () => {
    class StopFailureComponent extends TestPlatformComponent {
      async stop(): Promise<void> {
        throw new Error('stop exploded');
      }
    }

    const harness = PlatformConformanceHarness.create({
      createComponent: () => new StopFailureComponent('cache.default', 'cache'),
    });

    try {
      await harness.assertStartIsDeterministic();
      throw new Error('Expected cleanup failure to be reported.');
    } catch (error) {
      expect(error).toBeInstanceOf(AggregateError);
      if (!(error instanceof AggregateError)) {
        throw error;
      }
      expect(error.message).toContain('failed during platform conformance cleanup');
      expect(error.errors[0]).toBeInstanceOf(Error);
      expect((error.errors[0] as Error).message).toBe('stop exploded');
    }
  });

  it('preserves snapshot scenario assertions when cleanup also fails', async () => {
    class SnapshotFailureComponent extends TestPlatformComponent {
      snapshot(): PlatformSnapshot {
        throw new Error('snapshot exploded');
      }

      async stop(): Promise<void> {
        throw new Error('stop exploded');
      }
    }

    const harness = PlatformConformanceHarness.create({
      createComponent: () => new TestPlatformComponent('cache.default', 'cache'),
      scenarios: {
        degraded: {
          createComponent: () => new SnapshotFailureComponent('cache.default', 'cache', { state: 'degraded' }),
          enterState: () => undefined,
          name: 'degraded',
        },
        failed: {
          createComponent: () => new TestPlatformComponent('cache.default', 'cache', { state: 'failed' }),
          enterState: () => undefined,
          name: 'failed',
        },
      },
    });

    try {
      await harness.assertSnapshotSafeInDegradedAndFailedStates();
      throw new Error('Expected aggregate cleanup failure to be reported.');
    } catch (error) {
      expect(error).toBeInstanceOf(AggregateError);
      if (!(error instanceof AggregateError)) {
        throw error;
      }
      expect(error.message).toContain('preserving the original conformance assertion failure');
      expect((error.errors[0] as Error).message).toContain('snapshot() must be safe in "degraded" state');
      expect((error.errors[1] as Error).message).toBe('stop exploded');
    }
  });

  it('includes diagnostic messages when fixHint enforcement fails', async () => {
    const harness = PlatformConformanceHarness.create({
      createComponent: () =>
        new TestPlatformComponent('queue.default', 'queue', {
          diagnostics: [
            {
              code: 'QUEUE_DEPENDENCY_NOT_READY',
              componentId: 'queue.default',
              message: 'Queue startup requires ready Redis.',
              severity: 'error',
            },
          ],
        }),
    });

    await expect(harness.assertStableDiagnostics()).rejects.toThrow('Queue startup requires ready Redis.');
  });

  it('fails when snapshot details leak unsanitized credential keys', async () => {
    const harness = PlatformConformanceHarness.create({
      createComponent: () =>
        new TestPlatformComponent('redis.default', 'redis', {
          snapshotDetails: {
            credentials: {
              password: 'top-secret',
            },
          },
        }),
      scenarios: {
        degraded: {
          createComponent: () => new TestPlatformComponent('redis.default', 'redis', { state: 'degraded' }),
          enterState: () => undefined,
          name: 'degraded',
        },
        failed: {
          createComponent: () => new TestPlatformComponent('redis.default', 'redis', { state: 'failed' }),
          enterState: () => undefined,
          name: 'failed',
        },
      },
    });

    await expect(harness.assertSnapshotSanitized()).rejects.toThrow('unsanitized keys');
  });
});
