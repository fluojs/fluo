// @vitest-environment happy-dom

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import type { Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type {
  BootstrapTimingDiagnostics as RootBootstrapTimingDiagnostics,
  BootstrapTimingPhase as RootBootstrapTimingPhase,
  PlatformCheckResult as RootPlatformCheckResult,
  PlatformHealthReport as RootPlatformHealthReport,
  PlatformHealthStatus as RootPlatformHealthStatus,
  PlatformReadinessReport as RootPlatformReadinessReport,
  PlatformSnapshot as RootPlatformSnapshot,
  PlatformState as RootPlatformState,
} from './index.js';
import { bootstrapStudioApp } from './app/bootstrap.js';
import {
  applyFilters,
  isStudioLiveEvent,
  type PlatformShellSnapshot,
  parseStudioLiveEvent,
  parseStudioPayload,
  renderMermaid,
} from './contracts.js';
import {
  initialStudioState,
  selectLiveDiagnostics,
  selectLiveRequests,
  selectSelectedRequest,
  selectSelectedStaticComponent,
} from './entities/studio/model.js';
import { studioReducer } from './features/live-connection/model/reducer.js';
import * as studio from './index.js';
import {
  inspectComponentConnections,
  renderDiagnosticDocsUrl,
  renderDiagnostics,
  renderGraphSvg,
} from './shared/lib/viewer-rendering.js';
import { RequestFlowPanel } from './widgets/request-flow/ui/RequestFlowPanel.js';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packageCommandTimeoutMs = 120_000;
const packageCommandKillSignal: NodeJS.Signals = 'SIGTERM';
let viewerRoot: Root | undefined;

afterEach(() => {
  viewerRoot?.unmount();
  viewerRoot = undefined;
  delete (window as typeof window & { __FLUO_STUDIO__?: unknown }).__FLUO_STUDIO__;
  vi.unstubAllGlobals();
});

function runPackageCommand(args: string[]): void {
  const result = spawnSync('pnpm', ['exec', ...args], {
    cwd: packageDir,
    encoding: 'utf8',
    killSignal: packageCommandKillSignal,
    timeout: packageCommandTimeoutMs,
  });

  expect(result.status, [result.stdout, result.stderr].filter(Boolean).join('\n')).toBe(0);
}

function runIsolatedBuild(outputDirectory: string): void {
  runPackageCommand(['vite', 'build', '--outDir', outputDirectory, '--emptyOutDir']);
  runPackageCommand([
    'babel',
    'src/contracts.ts',
    'src/index.ts',
    'src/viewer-server.ts',
    'src/viewer-cli.ts',
    '--extensions',
    '.ts',
    '--out-dir',
    outputDirectory,
    '--config-file',
    '../../tooling/babel/babel.config.cjs',
  ]);
  runPackageCommand(['tsc', '-p', 'tsconfig.build.json', '--outDir', outputDirectory]);
}

const snapshotFixture: PlatformShellSnapshot = {
  components: [
    {
      dependencies: [],
      details: {
        host: 'localhost',
      },
      health: {
        status: 'healthy',
      },
      id: 'redis.default',
      kind: 'redis',
      ownership: {
        externallyManaged: false,
        ownsResources: true,
      },
      readiness: {
        critical: true,
        status: 'ready',
      },
      state: 'ready',
      telemetry: {
        namespace: 'fluo.redis',
        tags: {
          env: 'test',
        },
      },
    },
    {
      dependencies: ['redis.default'],
      details: {
        workers: 2,
      },
      health: {
        reason: 'Redis reconnect backoff active',
        status: 'degraded',
      },
      id: 'queue.default',
      kind: 'queue',
      ownership: {
        externallyManaged: false,
        ownsResources: true,
      },
      readiness: {
        critical: false,
        reason: 'Queue running in degraded mode',
        status: 'degraded',
      },
      state: 'degraded',
      telemetry: {
        namespace: 'fluo.queue',
        tags: {
          env: 'test',
        },
      },
    },
  ],
  diagnostics: [
    {
      code: 'QUEUE_DEPENDENCY_NOT_READY',
      componentId: 'queue.default',
      dependsOn: ['redis.default'],
      fixHint: 'Verify Redis connectivity and queue configuration.',
      message: 'Queue startup requires a ready Redis component.',
      severity: 'warning',
    },
  ],
  generatedAt: '2026-04-02T00:00:00.000Z',
  health: {
    status: 'degraded',
  },
  readiness: {
    critical: true,
    status: 'degraded',
  },
};

function loadStudioViewer(): Root {
  vi.resetModules();
  document.body.innerHTML = '<div id="app"></div>';

  viewerRoot = bootstrapStudioApp();
  return viewerRoot;
}

function loadViewerFile(content: string, filename: string): void {
  const fileInput = document.querySelector<HTMLInputElement>('#file-input');
  expect(fileInput).not.toBeNull();

  Object.defineProperty(fileInput, 'files', {
    configurable: true,
    value: [new File([content], filename, { type: 'application/json' })],
  });
  fileInput?.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Studio live contracts', () => {
  const liveSnapshot: studio.StudioLiveSnapshot = {
    appId: 'app-test',
    diagnostics: [
      {
        code: 'BOOTSTRAP_DEGRADED',
        message: 'A bootstrap phase exceeded the expected local dev threshold.',
        severity: 'warning',
        targetId: 'module:AppModule',
      },
    ],
    generatedAt: '2026-05-28T00:00:00.000Z',
    graph: {
      edges: [
        {
          from: 'module:AppModule',
          id: 'owns_controller:module:AppModule->controller:AppModule:HealthController',
          kind: 'owns_controller',
          to: 'controller:AppModule:HealthController',
        },
      ],
      nodes: [
        {
          id: 'module:AppModule',
          kind: 'module',
          label: 'AppModule',
          status: 'active',
        },
        {
          id: 'controller:AppModule:HealthController',
          kind: 'controller',
          label: 'HealthController',
          metadata: { module: 'AppModule' },
        },
      ],
    },
    requests: [
      {
        controller: 'HealthController',
        durationMs: 1.25,
        handler: 'getHealth',
        method: 'GET',
        path: '/health',
        requestId: 'req-1',
        routeId: 'GET /health HealthController getHealth',
        startedAt: '2026-05-28T00:00:01.000Z',
        status: 'succeeded',
        statusCode: 200,
        url: '/health',
      },
    ],
    routes: [
      {
        controller: 'HealthController',
        graphNodeId: 'runtime-route-node:health',
        handler: 'getHealth',
        id: 'GET /health HealthController getHealth',
        kind: 'react-page',
        method: 'GET',
        module: 'AppModule',
        params: [],
        path: '/health',
      },
    ],
    timing: {
      phases: [{ durationMs: 1.25, name: 'bootstrap_module' }],
      totalMs: 1.25,
      version: 1,
    },
    version: 1,
  };

  const snapshotEvent = {
    emittedAt: '2026-05-28T00:00:02.000Z',
    epoch: 'epoch-1',
    eventId: 'epoch-1:1',
    payload: liveSnapshot,
    sequence: 1,
    source: {
      appId: 'app-test',
      runtime: 'node',
    },
    type: 'snapshot',
    version: 1,
  } satisfies studio.StudioLiveEvent;

  const requestTraces = Array.from({ length: 81 }, (_, index): studio.StudioRequestTrace => {
    const requestId = `req-${index + 1}`;
    return {
      method: 'GET',
      path: `/${requestId}`,
      requestId,
      startedAt: '2026-05-28T00:00:03.000Z',
      status: 'started',
      url: `/${requestId}`,
    };
  });

  const requestAction = (
    payload: studio.StudioRequestTrace,
    sequence: number,
    epoch: string = snapshotEvent.epoch,
  ) => ({
    event: studio.validateStudioLiveEvent({
      ...snapshotEvent,
      emittedAt: payload.finishedAt ?? payload.startedAt,
      epoch,
      eventId: `${epoch}:${sequence}`,
      payload,
      sequence,
      type: 'request',
    }),
    type: 'live-event' as const,
  });

  function observeRequests(requests: studio.StudioRequestTrace[]) {
    const state = studioReducer(initialStudioState, {
      event: studio.validateStudioLiveEvent({ ...snapshotEvent, payload: { ...liveSnapshot, requests: [] } }),
      type: 'live-event',
    });
    return requests.reduce(
      (current, request, index) => studioReducer(current, requestAction(request, index + 2)),
      state,
    );
  }

  it('parses runtime-connected Studio event envelopes', () => {
    const event = snapshotEvent;

    const parsed = parseStudioLiveEvent(JSON.stringify(event));

    expectTypeOf(parsed).toEqualTypeOf<studio.StudioParsedLiveEvent>();
    expect(parsed).toEqual(event);
    expect(isStudioLiveEvent(event)).toBe(true);
    expect(studio.parseStudioLiveEvent(JSON.stringify(event))).toEqual(event);
  });

  it('shows and selects the newest of 81 live requests, then updates matching rows in place', () => {
    let state = studioReducer(initialStudioState, {
      event: studio.validateStudioLiveEvent({ ...snapshotEvent, payload: { ...liveSnapshot, requests: [] } }),
      type: 'live-event',
    });
    const receiveRequest = (payload: studio.StudioRequestTrace, sequence: number) => {
      state = studioReducer(state, requestAction(payload, sequence));
    };
    requestTraces.forEach((trace, index) => receiveRequest(trace, index + 2));

    const retained = requestTraces.slice(1).reverse();
    expect(selectLiveRequests(state).map((request) => request.requestId)).toEqual(
      retained.map((request) => request.requestId),
    );
    expect(selectSelectedRequest(state)).toMatchObject({ requestId: 'req-81' });

    const panel = document.createElement('div');
    panel.innerHTML = renderToStaticMarkup(createElement(RequestFlowPanel, { dispatch: () => {}, state }));
    const rows = panel.querySelectorAll('.request-timeline button');
    expect(rows).toHaveLength(80);
    expect(rows[0]?.querySelector('strong')?.textContent).toBe('/req-81');
    expect(rows[79]?.querySelector('strong')?.textContent).toBe('/req-2');
    expect(panel.querySelector('.request-detail h3')?.textContent).toBe('GET /req-81');

    const completed: studio.StudioRequestTrace = { ...requestTraces[1], status: 'succeeded', statusCode: 200 };
    const failed: studio.StudioRequestTrace = { ...requestTraces[2], status: 'failed', statusCode: 500 };
    receiveRequest(completed, 83);
    expect(selectSelectedRequest(state)).toEqual(completed);
    receiveRequest(failed, 84);
    expect(selectSelectedRequest(state)).toEqual(failed);
    expect(selectLiveRequests(state)).toEqual([...retained.slice(0, -2), failed, completed]);
  });

  it.each([
    '2026-05-28T00:00:03.000+00:00',
    '2026-05-28T09:00:03+09:00',
    '2026-05-28T00:00:03.000z',
    '2026-05-28t00:00:03.000z',
    '2026-05-28t09:00:03+09:00',
  ])(
    'merges a completion at the same instant (%s) without moving the snapshot row or losing route details',
    (startedAt) => {
      const matched = { ...requestTraces[2], handler: 'existing', routeId: 'old-route', status: 'matched' } as const;
      const state = studioReducer(initialStudioState, {
        event: studio.validateStudioLiveEvent({
          ...snapshotEvent,
          payload: { ...liveSnapshot, requests: [requestTraces[1], matched] },
        }),
        type: 'live-event',
      });
      const completion = { ...requestTraces[2], startedAt, status: 'succeeded', statusCode: 200 } as const;
      const after = studioReducer(state, requestAction(completion, 2));
      expect(selectLiveRequests(after)).toEqual([requestTraces[1], { ...matched, ...completion }]);
      expect(selectSelectedRequest(after)).toEqual({ ...matched, ...completion });
      expect(after.requestRetention.snapshotRequestCount).toBe(2);
    },
  );

  it.each([
    ['2026-05-28T00:00:03.000Z', '2026-05-28T00:00:03.001+00:00'],
    ['2026-05-28T00:00:03.0001Z', '2026-05-28T00:00:03.0002Z'],
    ['2026-05-28T00:00:03.0001Z', '2026-05-28t00:00:03.0002z'],
    ['not-a-time', 'another-time'],
    ['2026-02-30T00:00:00Z', '2026-03-02T00:00:00Z'],
    ['2026-02-30T00:00:00Z', '2026-02-30t00:00:00z'],
  ])('keeps distinct starts %s and %s separate for a reused ID', (original, startedAt) => {
    const old = { ...requestTraces[0], handler: 'previous', startedAt: original };
    const state = observeRequests([old, requestTraces[1]]);
    const next = { ...requestTraces[0], startedAt, status: 'succeeded' } as const;
    const after = studioReducer(state, requestAction(next, 4));
    expect(selectLiveRequests(after)).toEqual([next, requestTraces[1]]);
    expect(selectSelectedRequest(after)).toEqual(next);
    const late = studioReducer(after, requestAction({ ...old, status: 'failed' }, 5));
    expect(selectSelectedRequest(late)).toEqual(next);
  });

  describe.each(['visible', 'in-flight', 'retired'] as const)('with a %s predecessor', (phase) => {
    const variants = [
      { path: '/third', url: '/third' },
      { path: '/different' },
      { method: 'POST' },
      { url: '/another' },
    ];
    it.each(variants)('distinguishes same-millisecond reuse by %j and ignores the old replay', (changes) => {
      const first = { ...requestTraces[6], path: '/first', url: '/first' };
      const old = {
        ...first,
        handler: 'previous',
        routeId: 'old-route',
        status: phase === 'in-flight' ? 'started' : 'succeeded',
      } satisfies studio.StudioRequestTrace;
      const second = {
        ...old,
        path: '/second',
        startedAt: '2026-05-28T00:00:04.000Z',
        status: 'succeeded',
        url: '/second',
      } as const;
      const state = observeRequests(phase === 'visible' ? [old, requestTraces[1]] : [old, second, requestTraces[1]]);
      const next = { ...first, ...changes };
      const started = studioReducer(state, requestAction(next, 5));
      expect(selectSelectedRequest(started)).toEqual(next);
      expect(selectLiveRequests(started)).toEqual([next, requestTraces[1]]);

      const matched = { ...next, handler: 'current', routeId: 'new-route', status: 'matched' } as const;
      const routed = studioReducer(started, requestAction(matched, 6));
      const completed = { ...next, status: 'succeeded', statusCode: 200 } as const;
      const finished = studioReducer(routed, requestAction(completed, 7));
      expect(selectSelectedRequest(finished)).toEqual({ ...matched, ...completed });

      const chosen = studioReducer(finished, { requestId: 'req-2', type: 'select-request' });
      const replay = studioReducer(chosen, requestAction(first, 8));
      expect(selectLiveRequests(replay)).toEqual(selectLiveRequests(finished));
      expect(selectSelectedRequest(replay)).toEqual(requestTraces[1]);
      const failure = requestAction({ ...first, startedAt: first.startedAt.toLowerCase(), status: 'failed' }, 9);
      const late = studioReducer(replay, failure);
      expect(selectLiveRequests(late)).toEqual(selectLiveRequests(finished));
      expect(selectSelectedRequest(late)).toEqual(requestTraces[1]);
      expect(late.events.at(-1)).toEqual(failure.event);
    });
  });

  it.each(['started', 'finished'] as const)(
    'recognizes an evicted %s request even if the completion uses an equivalent UTC offset',
    (status) => {
      const state = observeRequests([{ ...requestTraces[0], status }, ...requestTraces.slice(1)]);
      const completion = {
        ...requestTraces[0],
        startedAt: '2026-05-28T00:00:03.000+00:00',
        status: 'succeeded',
      } as const;
      const action = requestAction(completion, 83);
      const after = studioReducer(state, action);
      expect(selectLiveRequests(after).map((row) => row.requestId)).toEqual(
        selectLiveRequests(state).map((row) => row.requestId),
      );
      expect(selectSelectedRequest(after)).toEqual(requestTraces[80]);
      expect(after.events.at(-1)).toEqual(action.event);
      expect(after.requestRetention.evictedInFlight.size).toBe(0);
      expect(after.requestRetention.retiredEvictions.size).toBe(1);
    },
  );

  it('keeps the last 80 snapshot requests in their supplied order', () => {
    const state = studioReducer(initialStudioState, {
      event: studio.validateStudioLiveEvent({
        ...snapshotEvent,
        payload: { ...liveSnapshot, requests: requestTraces },
      }),
      type: 'live-event',
    });

    expect(selectLiveRequests(state)).toEqual(requestTraces.slice(1));
    expect(state.requestRetention.snapshotRequestCount).toBe(80);
    const after = studioReducer(state, requestAction({ ...requestTraces[0], status: 'failed' }, 2));
    expect(selectLiveRequests(after)).toEqual(requestTraces.slice(1));
    expect(after.selectedRequestId).toBeUndefined();
  });

  it('evicts the oldest snapshot requests across successive live arrivals without reordering survivors', () => {
    const snapshotRequests = requestTraces.slice(0, 80).map((request, index) => ({
      ...request,
      startedAt: new Date(Date.UTC(2026, 4, 27, 23, 58, index)).toISOString(),
    }));
    const snapshotState = studioReducer(initialStudioState, {
      event: studio.validateStudioLiveEvent({
        ...snapshotEvent,
        payload: { ...liveSnapshot, requests: snapshotRequests },
      }),
      type: 'live-event',
    });
    expect(selectLiveRequests(snapshotState)).toEqual(snapshotRequests);

    const firstArrival = requestTraces[80];
    const firstState = studioReducer(snapshotState, requestAction(firstArrival, 2));
    expect(selectLiveRequests(firstState)).toEqual([firstArrival, ...snapshotRequests.slice(1)]);
    expect(selectSelectedRequest(firstState)).toEqual(firstArrival);

    const secondArrival = { ...firstArrival, path: '/req-82', requestId: 'req-82', url: '/req-82' };
    const secondState = studioReducer(firstState, requestAction(secondArrival, 3));
    expect(selectLiveRequests(secondState)).toEqual([secondArrival, firstArrival, ...snapshotRequests.slice(2)]);
    expect(selectSelectedRequest(secondState)).toEqual(secondArrival);
  });

  it.each(['tied', 'reversed'] as const)(
    'evicts snapshots in supplied order with %s first two start times, then evicts the live tail',
    (order) => {
      const snapshotRequests = requestTraces.slice(0, 80).map((request, index) => ({
        ...request,
        startedAt: new Date(Date.UTC(2026, 4, 27, 23, 58, index)).toISOString(),
      }));
      snapshotRequests[0].startedAt = order === 'tied' ? snapshotRequests[1].startedAt : '2026-05-27T23:58:01.500Z';
      let state = studioReducer(initialStudioState, {
        event: studio.validateStudioLiveEvent({
          ...snapshotEvent,
          payload: { ...liveSnapshot, requests: snapshotRequests },
        }),
        type: 'live-event',
      });
      expect(selectLiveRequests(state)).toEqual(snapshotRequests);
      const arrivals = requestTraces.map((request, index) => {
        const requestId = `req-${index + 81}`;
        return { ...request, path: `/${requestId}`, requestId, url: `/${requestId}` };
      });
      for (const [index, arrival] of arrivals.entries()) {
        state = studioReducer(state, requestAction(arrival, index + 2));
        const survivors = snapshotRequests.slice(index + 1);
        const live = arrivals
          .slice(0, index + 1)
          .slice(-80)
          .reverse();
        expect(selectLiveRequests(state)).toEqual([...live, ...survivors]);
        expect(state.requestRetention.snapshotRequestCount).toBe(survivors.length);
        expect(state.selectedRequestId).toBe(arrival.requestId);
        expect(selectSelectedRequest(state)).toEqual(arrival);
        if (index === 0) {
          state = studioReducer(state, { requestId: 'req-2', type: 'select-request' });
          expect(selectSelectedRequest(state)).toEqual(snapshotRequests[1]);
        }
      }
    },
  );

  it.each([81, 82])('keeps req-%i and evicts by live observation order after a clock rollback', (count) => {
    const starts = Array.from({ length: count }, (_, index): studio.StudioRequestTrace => {
      const requestId = `req-${index + 1}`;
      return {
        ...requestTraces[0],
        path: `/${requestId}`,
        requestId,
        startedAt: new Date(Date.UTC(2026, 4, 28, 0, index < 80 ? 4 : 1, index)).toISOString(),
        url: `/${requestId}`,
      };
    });
    const state = observeRequests(starts);
    expect(selectLiveRequests(state).map((request) => request.requestId)).toEqual(
      starts
        .slice(-80)
        .reverse()
        .map((request) => request.requestId),
    );
    expect(selectSelectedRequest(state)).toEqual(starts.at(-1));
  });

  it('shows a first-seen completion tied at the retention cutoff but not the completion of the evicted ID', () => {
    const state = observeRequests(requestTraces.slice(0, 80));
    const completed = {
      finishedAt: '2026-05-28T00:00:05.000Z',
      status: 'succeeded',
      statusCode: 200,
    } as const;
    const firstSeen = { ...requestTraces[80], ...completed };
    const after = studioReducer(state, requestAction(firstSeen, 82));
    const retained = [firstSeen, ...requestTraces.slice(1, 80).reverse()];
    expect(selectLiveRequests(after).map((request) => request.requestId)).toEqual(
      retained.map((request) => request.requestId),
    );
    expect(selectSelectedRequest(after)).toEqual(firstSeen);

    const chosen = studioReducer(after, { requestId: 'req-40', type: 'select-request' });
    const late = studioReducer(chosen, requestAction({ ...requestTraces[0], ...completed }, 83));
    expect(selectLiveRequests(late)).toEqual(retained);
    expect(late.selectedRequestId).toBe('req-40');
    expect(selectSelectedRequest(late)?.requestId).toBe('req-40');
  });

  it.each([81, 161, 321])('keeps the last 80 of %i requests through an ordered reconnect replay', (count) => {
    const starts = Array.from({ length: count + 1 }, (_, index) => {
      const requestId = `req-${index + 1}`;
      return {
        ...requestTraces[0],
        path: `/${requestId}`,
        requestId,
        startedAt: new Date(Date.UTC(2026, 4, 28, 0, 0, index + 1)).toISOString(),
        url: `/${requestId}`,
      };
    });
    const completed = starts.map((trace) => ({ ...trace, status: 'succeeded' as const }));
    const stream = [starts[0]];
    for (let index = 1; index < count; index++) {
      stream.push(starts[index], completed[index]);
    }
    stream.push(completed[0]);
    const before = observeRequests(stream);
    const retained = completed.slice(count - 80, count).reverse();
    expect(selectLiveRequests(before)).toEqual(retained);
    expect(selectSelectedRequest(before)).toEqual(retained[0]);

    const reconnecting = studioReducer(before, {
      connection: { message: 'Reconnecting', status: 'reconnecting' },
      type: 'connection',
    });
    const connected = studioReducer(reconnecting, {
      connection: { message: 'Connected', status: 'connected' },
      type: 'connection',
    });
    // The original EventSource URL still has after=1, even after the last completion.
    const replayed = stream.reduce(
      (state, trace, index) => studioReducer(state, requestAction(trace, index + 2)),
      connected,
    );
    expect(selectLiveRequests(replayed).map((row) => row.requestId)).toEqual(retained.map((row) => row.requestId));
    expect(selectLiveRequests(replayed)).toEqual(retained);
    expect(selectSelectedRequest(replayed)).toEqual(retained[0]);
    expect(replayed.requestRetention).toEqual(before.requestRetention);
    expect(replayed.events).toHaveLength(120);

    const next = studioReducer(replayed, requestAction(starts[count], stream.length + 2));
    expect(selectLiveRequests(next)).toEqual([starts[count], ...retained.slice(0, -1)]);
    expect(selectSelectedRequest(next)).toEqual(starts[count]);
  });

  it.each([
    [40, 1],
    [1, 81],
    [79, 161],
    [80, 161],
  ])('restores %i streamed diagnostics on snapshot replay without replaying %i requests', (count, requestCount) => {
    const diagnostic = (index: number) => ({
      code: `diag-${index}`,
      message: `d${index}`,
      severity: 'warning' as const,
    });
    const snapshot = { ...liveSnapshot, diagnostics: [diagnostic(0)], requests: [] };
    const requests = Array.from({ length: requestCount }, (_, index) => {
      const requestId = `req-${index + 1}`;
      return { ...requestTraces[0], requestId, path: `/${requestId}`, url: `/${requestId}` };
    });
    let state = initialStudioState;
    const receive = (
      sequence: number,
      type: studio.StudioLiveEvent['type'],
      payload: studio.StudioLiveEvent['payload'],
    ) => {
      state = studioReducer(state, {
        event: studio.validateStudioLiveEvent({
          ...snapshotEvent,
          eventId: `${snapshotEvent.epoch}:${sequence}`,
          payload,
          sequence,
          type,
        }),
        type: 'live-event',
      });
    };
    const deliver = () => {
      receive(2, 'snapshot', snapshot);
      for (let i = 1; i <= count; i++) {
        receive(i + 2, 'diagnostic', diagnostic(i));
      }
      requests.forEach((request, index) => receive(count + 3 + index, 'request', request));
    };
    receive(1, 'heartbeat', { uptimeMs: 1 });
    deliver();
    const diagnostics = Array.from({ length: count + 1 }, (_, index) => diagnostic(count - index)).slice(0, 80);
    expect(selectLiveDiagnostics(state)).toEqual(diagnostics);
    const retained = requests.slice(-80).reverse();
    const selected = retained[retained.length - 1];
    state = studioReducer(state, { requestId: selected.requestId, type: 'select-request' });
    const before = state.requestRetention;

    deliver();
    expect(selectLiveDiagnostics(state)).toEqual(diagnostics);
    expect(selectLiveRequests(state)).toEqual(retained);
    expect(selectSelectedRequest(state)).toEqual(selected);
    expect(state.requestRetention).toEqual(before);

    const next = count + requestCount + 3;
    receive(next, 'heartbeat', { uptimeMs: 2 });
    receive(next + 1, 'diagnostic', diagnostic(count + 1));
    expect(selectLiveDiagnostics(state)).toEqual([diagnostic(count + 1), ...diagnostics.slice(0, 79)]);
    expect(selectSelectedRequest(state)).toEqual(selected);
    const completion = { ...retained[0], status: 'succeeded' } as const;
    receive(next + 2, 'request', completion);
    expect(selectSelectedRequest(state)).toEqual(completion);
    expect(selectLiveRequests(state)).toEqual([completion, ...retained.slice(1)]);
  });

  it('applies all non-request snapshot fields on replay and replaces requests only on a fresh snapshot', () => {
    const original = { event: studio.validateStudioLiveEvent(snapshotEvent), type: 'live-event' } as const;
    const newer = { ...liveSnapshot, diagnostics: [], graph: { edges: [], nodes: [] }, requests: [], routes: [] };
    const update = (sequence: number) => ({
      event: studio.validateStudioLiveEvent({
        ...snapshotEvent,
        eventId: `${snapshotEvent.epoch}:${sequence}`,
        payload: { ...newer, timing: undefined },
        sequence,
      }),
      type: 'live-event' as const,
    });
    const first = studioReducer(initialStudioState, original);
    const second = studioReducer(first, update(2));
    const live = studioReducer(second, requestAction(requestTraces[1], 3));
    const replayed = studioReducer(live, original);
    expect(replayed.liveSnapshot).toEqual({ ...liveSnapshot, requests: [requestTraces[1]] });
    expect(selectSelectedRequest(replayed)).toEqual(requestTraces[1]);
    const again = studioReducer(replayed, update(2));
    expect(again.liveSnapshot).toEqual(live.liveSnapshot);
    expect(again.requestRetention).toEqual(live.requestRetention);
    const fresh = studioReducer(again, update(4));
    expect(fresh.liveSnapshot).toEqual(second.liveSnapshot);
    expect(selectSelectedRequest(fresh)).toBeUndefined();
  });

  it('preserves manual selection on repeated deliveries but applies a higher sequence to the same row', () => {
    const first = requestTraces[0];
    const second = requestTraces[1];
    const matched = { ...first, handler: 'handle', status: 'matched' } as const;
    const before = observeRequests([first, second, matched]);
    const chosen = studioReducer(before, { requestId: second.requestId, type: 'select-request' });
    const repeated = studioReducer(chosen, requestAction(matched, 4));
    expect(selectSelectedRequest(repeated)).toEqual(second);
    const older = studioReducer(repeated, requestAction(first, 2));
    expect(selectLiveRequests(older)).toEqual([second, matched]);
    expect(selectSelectedRequest(older)).toEqual(second);
    expect(older.events.at(-1)).toEqual(requestAction(first, 2).event);
    const fresh = studioReducer(older, requestAction(matched, 5));
    expect(selectSelectedRequest(fresh)).toEqual(matched);
    const completed = { ...first, status: 'succeeded' } as const;
    const after = studioReducer(fresh, requestAction(completed, 6));
    expect(selectLiveRequests(after)).toEqual([second, { ...matched, ...completed }]);
    expect(selectSelectedRequest(after)).toEqual({ ...matched, ...completed });
  });

  it('distinguishes a replayed snapshot from a fresh snapshot and resets delivery order on a new session', () => {
    const snapshot = (sequence: number, epoch = snapshotEvent.epoch) => ({
      event: studio.validateStudioLiveEvent({
        ...snapshotEvent,
        epoch,
        eventId: `${epoch}:${sequence}`,
        payload: { ...liveSnapshot, requests: [requestTraces[0]] },
        sequence,
      }),
      type: 'live-event' as const,
    });
    const initial = studioReducer(initialStudioState, snapshot(1));
    const live = studioReducer(initial, requestAction(requestTraces[1], 2));
    const replayed = studioReducer(live, snapshot(1));
    expect(selectLiveRequests(replayed)).toEqual([requestTraces[1], requestTraces[0]]);
    expect(selectSelectedRequest(replayed)).toEqual(requestTraces[1]);
    const fresh = studioReducer(replayed, snapshot(3));
    expect(selectLiveRequests(fresh)).toEqual([requestTraces[0]]);
    expect(selectLiveRequests(studioReducer(fresh, requestAction(requestTraces[1], 2)))).toEqual([requestTraces[0]]);

    const failed = studioReducer(live, { message: 'Failed to read file.', type: 'file-error' });
    const loaded = studioReducer(live, {
      message: 'Loaded static report.',
      parsed: parseStudioPayload(JSON.stringify(snapshotFixture)),
      type: 'static-payload',
    });
    for (const session of [
      studioReducer(failed, snapshot(1)),
      studioReducer(loaded, snapshot(1)),
      studioReducer(live, snapshot(1, 'epoch-2')),
    ]) {
      expect(selectLiveRequests(session)).toEqual([requestTraces[0]]);
      const next = studioReducer(session, requestAction(requestTraces[2], 2, session.epoch));
      expect(selectSelectedRequest(next)).toEqual(requestTraces[2]);
    }
  });

  it('does not count a request delivered before the first snapshot as applied to the window', () => {
    const action = requestAction(requestTraces[1], 2);
    const early = studioReducer(initialStudioState, action);
    expect(selectLiveRequests(early)).toEqual([]);
    const ready = studioReducer(early, {
      event: studio.validateStudioLiveEvent({ ...snapshotEvent, payload: { ...liveSnapshot, requests: [] } }),
      type: 'live-event',
    });
    const after = studioReducer(ready, action);
    expect(selectLiveRequests(after)).toEqual([requestTraces[1]]);
    expect(selectSelectedRequest(after)).toEqual(requestTraces[1]);
  });

  it('keeps the request replay boundary separate from non-request events and their limits', () => {
    let state = observeRequests(requestTraces);
    for (let sequence = 83; sequence <= 205; sequence++) {
      state = studioReducer(state, {
        event: studio.validateStudioLiveEvent({
          ...snapshotEvent,
          eventId: `${snapshotEvent.epoch}:${sequence}`,
          payload: { code: `notice-${sequence}`, message: 'Notice', severity: 'warning' },
          sequence,
          type: 'diagnostic',
        }),
        type: 'live-event',
      });
    }
    const replayed = studioReducer(state, requestAction(requestTraces[1], 3));
    expect(selectSelectedRequest(replayed)).toEqual(requestTraces[80]);
    expect(replayed.events).toHaveLength(120);
    expect(replayed.liveSnapshot?.diagnostics).toHaveLength(80);
    expect(replayed.liveSnapshot?.diagnostics[0].code).toBe('notice-205');
    const fresh = studioReducer(replayed, requestAction({ ...requestTraces[1], status: 'failed' }, 206));
    expect(selectSelectedRequest(fresh)).toMatchObject({ requestId: 'req-2', status: 'failed' });
  });

  it.each(['same epoch', 'new epoch', 'static file'] as const)(
    'scopes eviction evidence across a fresh snapshot after %s',
    (boundary) => {
      const filled = observeRequests(requestTraces);
      const prior =
        boundary === 'static file'
          ? studioReducer(filled, {
              message: 'Loaded static report.',
              parsed: parseStudioPayload(JSON.stringify(snapshotFixture)),
              type: 'static-payload',
            })
          : filled;
      const epoch = boundary === 'new epoch' ? 'epoch-2' : snapshotEvent.epoch;
      const fresh = studioReducer(prior, {
        event: studio.validateStudioLiveEvent({
          ...snapshotEvent,
          epoch,
          eventId: `${epoch}:83`,
          payload: { ...liveSnapshot, requests: [] },
          sequence: 83,
        }),
        type: 'live-event',
      });
      const completed = { ...requestTraces[0], status: 'succeeded' } as const;
      const after = studioReducer(fresh, requestAction(completed, 84, epoch));
      expect(selectLiveRequests(after)).toEqual(boundary === 'same epoch' ? [] : [completed]);
      expect(selectSelectedRequest(after)).toEqual(boundary === 'same epoch' ? undefined : completed);
    },
  );

  it.each([80, 0])('distinguishes a reused request ID from its evicted trace with %i visible rows', (rowCount) => {
    const filled = observeRequests(requestTraces);
    const reload = (requests: studio.StudioRequestTrace[], sequence: number) => ({
      event: studio.validateStudioLiveEvent({
        ...snapshotEvent,
        eventId: `${snapshotEvent.epoch}:${sequence}`,
        payload: { ...liveSnapshot, requests },
        sequence,
      }),
      type: 'live-event' as const,
    });
    const before = rowCount === 0 ? studioReducer(filled, reload([], 83)) : filled;
    const original = requestTraces[0];
    const late = { ...original, finishedAt: '2026-05-28T00:00:08.000Z', status: 'failed', statusCode: 500 } as const;
    const ignored = studioReducer(before, requestAction(late, 84));
    expect(selectLiveRequests(ignored)).toEqual(selectLiveRequests(before));
    expect(ignored.selectedRequestId).toBe(before.selectedRequestId);

    const reused = { ...original, path: '/second', startedAt: '2026-05-28T00:00:02.500Z', url: '/second' };
    const visible = studioReducer(ignored, requestAction(reused, 85));
    expect(selectSelectedRequest(visible)).toEqual(reused);
    expect(selectLiveRequests(visible)).toEqual([reused, ...selectLiveRequests(before).slice(0, 79)]);

    const other = { ...original, path: '/req-82', requestId: 'req-82', url: '/req-82' };
    const otherSelected = studioReducer(visible, requestAction(other, 86));
    const stillSelected = studioReducer(otherSelected, requestAction(late, 87));
    expect(selectLiveRequests(stillSelected)).toEqual(selectLiveRequests(otherSelected));
    expect(stillSelected.selectedRequestId).toBe(other.requestId);

    const completed = {
      ...reused,
      finishedAt: '2026-05-28T00:00:09.000Z',
      status: 'succeeded',
      statusCode: 200,
    } as const;
    const after = studioReducer(stillSelected, requestAction(completed, 88));
    expect(selectLiveRequests(after)).toEqual([other, completed, ...selectLiveRequests(otherSelected).slice(2)]);
    expect(selectSelectedRequest(after)).toEqual(completed);

    const refreshed = studioReducer(after, reload(selectLiveRequests(after), 89));
    const afterReplay = studioReducer(refreshed, requestAction(late, 90));
    expect(selectLiveRequests(afterReplay)).toEqual(selectLiveRequests(after));
    expect(selectSelectedRequest(afterReplay)).toEqual(completed);
  });

  it.each([
    { count: 161, equalStartTimes: false, status: 'succeeded' },
    { count: 161, equalStartTimes: true, status: 'failed' },
    { count: 321, equalStartTimes: true, status: 'succeeded' },
    { count: 321, equalStartTimes: false, status: 'failed' },
  ] as const)(
    'keeps rows, selection and event history on a delayed $status after $count starts (equal start times: $equalStartTimes)',
    ({ count, equalStartTimes, status }) => {
      const starts = Array.from({ length: count }, (_, index) => {
        const requestId = `req-${index + 1}`;
        return {
          ...requestTraces[0],
          path: `/${requestId}`,
          requestId,
          startedAt: equalStartTimes
            ? requestTraces[0].startedAt
            : new Date(Date.UTC(2026, 4, 28, 0, 0, 3 + index)).toISOString(),
          url: `/${requestId}`,
        };
      });
      const selected = starts[count - 17];
      const chosen = studioReducer(observeRequests(starts), { requestId: selected.requestId, type: 'select-request' });
      const retained = starts.slice(-80).reverse();
      const applyDelayed = (state: typeof chosen, action: ReturnType<typeof requestAction>) => {
        const after = studioReducer(state, action);
        expect(selectLiveRequests(after)).toEqual(retained);
        expect(after.selectedRequestId).toBe(selected.requestId);
        expect(selectSelectedRequest(after)).toEqual(selected);
        expect(after.events).toEqual([...state.events.slice(-119), action.event]);
        return after;
      };
      expect(selectLiveRequests(chosen)).toEqual(retained);
      expect(chosen.events).toHaveLength(120);

      const terminal = {
        ...starts[0],
        finishedAt: '2026-05-28T00:10:00.000Z',
        status,
        statusCode: status === 'failed' ? 500 : 200,
      };
      const completed = applyDelayed(chosen, requestAction(terminal, count + 3));
      const duplicate = applyDelayed(completed, requestAction(terminal, count + 4));
      applyDelayed(duplicate, requestAction({ ...starts[0], status: 'matched' }, count + 5));
      const matched = applyDelayed(chosen, requestAction({ ...starts[0], status: 'matched' }, count + 2));
      applyDelayed(matched, requestAction(terminal, count + 3));
    },
  );

  it('retires a completed eviction and remembers only the latest 80 retired identities', () => {
    const settled = requestTraces.map((request) => ({ ...request, status: 'finished' as const }));
    const filled = observeRequests([requestTraces[0], ...settled.slice(1)]);
    const retired = studioReducer(filled, requestAction(settled[0], 83));
    expect(selectLiveRequests(retired)).toEqual(settled.slice(1).reverse());
    expect(selectSelectedRequest(retired)).toEqual(settled[80]);

    const more = settled.slice(1).map((request, index) => ({
      ...request,
      requestId: `req-${index + 82}`,
    }));
    const churned = more.reduce(
      (state, request, index) => studioReducer(state, requestAction(request, index + 84)),
      retired,
    );
    const recent = studioReducer(churned, requestAction(settled[1], 164));
    expect(selectLiveRequests(recent)).toEqual([...more].reverse());
    expect(selectSelectedRequest(recent)).toEqual(more.at(-1));

    const forgotten = settled[0];
    const after = studioReducer(recent, requestAction(forgotten, 165));
    expect(selectLiveRequests(after)).toEqual([forgotten, ...more.slice(1).reverse()]);
    expect(selectSelectedRequest(after)).toEqual(forgotten);
  });

  it('keeps delayed finishes out of the live rows after trimming an oversized request snapshot', () => {
    const snapshotRequests = [
      ...requestTraces,
      ...requestTraces.slice(1).map((request, index) => ({ ...request, requestId: `req-${index + 82}` })),
    ];
    const state = studioReducer(initialStudioState, {
      event: studio.validateStudioLiveEvent({
        ...snapshotEvent,
        payload: { ...liveSnapshot, requests: snapshotRequests },
      }),
      type: 'live-event',
    });
    const action = requestAction({ ...requestTraces[0], status: 'finished' }, 2);
    const after = studioReducer(state, action);
    expect(selectLiveRequests(after)).toEqual(snapshotRequests.slice(-80));
    expect(after.selectedRequestId).toBeUndefined();
    expect(after.events).toEqual([...state.events, action.event]);
  });

  it.each(['live', 'snapshot'] as const)(
    'replaces a still-visible %s request when its ID starts again at capacity',
    (origin) => {
      const initial = requestTraces.slice(0, 80).map((request, index) => ({
        ...request,
        startedAt: new Date(Date.UTC(2026, 4, 28, 0, 0, 3 + index)).toISOString(),
      }));
      const previous = {
        ...initial[39],
        controller: 'OldController',
        handler: 'oldHandler',
        status: 'matched',
      } as const;
      initial[39] = previous;
      const state =
        origin === 'live'
          ? observeRequests(initial)
          : studioReducer(initialStudioState, {
              event: studio.validateStudioLiveEvent({
                ...snapshotEvent,
                payload: { ...liveSnapshot, requests: initial },
              }),
              type: 'live-event',
            });
      const newStart = {
        ...requestTraces[39],
        path: '/second',
        startedAt: '2026-05-28T00:00:02.500Z',
        url: '/second',
      };
      const replaced = studioReducer(state, requestAction(newStart, 82));
      const others = selectLiveRequests(state).filter((request) => request.requestId !== newStart.requestId);
      expect(selectLiveRequests(replaced)).toEqual([newStart, ...others]);
      expect(selectSelectedRequest(replaced)).toEqual(newStart);
      expect(replaced.requestRetention.snapshotRequestCount).toBe(origin === 'snapshot' ? 79 : 0);

      const latest = requestTraces[80];
      const filled = studioReducer(replaced, requestAction(latest, 83));
      const survivors = others.filter((request) => request.requestId !== 'req-1');
      expect(selectLiveRequests(filled)).toEqual([latest, newStart, ...survivors]);
      expect(filled.requestRetention.snapshotRequestCount).toBe(origin === 'snapshot' ? 78 : 0);

      const oldFailure = { ...previous, status: 'failed', statusCode: 500 } as const;
      const ignored = studioReducer(filled, requestAction(oldFailure, 84));
      expect(selectLiveRequests(ignored)).toEqual([latest, newStart, ...survivors]);
      expect(selectSelectedRequest(ignored)).toEqual(latest);
      expect(ignored.events.at(-1)?.payload).toEqual(oldFailure);

      const newCompletion = { ...newStart, status: 'succeeded', statusCode: 200 } as const;
      const completed = studioReducer(ignored, requestAction(newCompletion, 85));
      expect(selectLiveRequests(completed)).toEqual([latest, newCompletion, ...survivors]);
      expect(selectSelectedRequest(completed)).toEqual(newCompletion);

      const afterExpiry = studioReducer(completed, requestAction(oldFailure, 1_083));
      expect(afterExpiry.requestRetention.evictedInFlight.size).toBe(0);
      expect(selectLiveRequests(afterExpiry)).toEqual(selectLiveRequests(completed));
      expect(selectSelectedRequest(afterExpiry)).toEqual(newCompletion);
    },
  );

  it.each(['live', 'snapshot'] as const)(
    'bounds in-flight eviction evidence from %s traffic and ages it within the same epoch',
    (origin) => {
      const starts = Array.from({ length: 2_000 }, (_, index) => ({
        ...requestTraces[0],
        requestId: `req-${index + 1}`,
        startedAt: new Date(Date.UTC(2026, 4, 28, 0, 0, 3 + index)).toISOString(),
      }));
      const state =
        origin === 'live'
          ? observeRequests(starts)
          : studioReducer(initialStudioState, {
              event: studio.validateStudioLiveEvent({
                ...snapshotEvent,
                payload: { ...liveSnapshot, requests: starts },
              }),
              type: 'live-event',
            });
      expect(state.requestRetention.evictedInFlight.size).toBe(1_000);
      const retained = origin === 'live' ? starts.slice(-80).reverse() : starts.slice(-80);
      expect(selectLiveRequests(state)).toEqual(retained);

      const sequence = origin === 'live' ? starts.length + 1 : snapshotEvent.sequence;
      const recent = studioReducer(state, requestAction({ ...starts[1919], status: 'succeeded' }, sequence + 1));
      expect(selectLiveRequests(recent)).toEqual(retained);
      expect(recent.requestRetention.retiredEvictions.size).toBe(1);
      expect(recent.requestRetention.evictedInFlight.size).toBe(998 + (origin === 'snapshot' ? 1 : 0));

      const expired = studioReducer(recent, {
        event: studio.validateStudioLiveEvent({
          ...snapshotEvent,
          eventId: `${snapshotEvent.epoch}:${sequence + 1_000}`,
          payload: { uptimeMs: 12_000 },
          sequence: sequence + 1_000,
          type: 'heartbeat',
        }),
        type: 'live-event',
      });
      expect(expired.requestRetention.evictedInFlight.size).toBe(0);
      const late = requestAction({ ...starts[0], status: 'failed' }, sequence + 1_001);
      const ignored = studioReducer(expired, late);
      expect(selectLiveRequests(ignored)).toEqual(retained);
      expect(ignored.selectedRequestId).toBe(expired.selectedRequestId);
      expect(ignored.events.at(-1)).toEqual(late.event);

      const tied = { ...starts[1920], requestId: 'first-completion', status: 'succeeded' } as const;
      const accepted = studioReducer(ignored, requestAction(tied, sequence + 1_002));
      expect(selectLiveRequests(accepted)[0]).toEqual(tied);
      expect(selectSelectedRequest(accepted)).toEqual(tied);

      const rollback = { ...starts[0], requestId: 'rollback-start' };
      const after = studioReducer(accepted, requestAction(rollback, sequence + 1_003));
      expect(selectLiveRequests(after)).toHaveLength(80);
      expect(selectSelectedRequest(after)).toEqual(rollback);
    },
  );

  it.each([
    { firstStatus: 'matched', rollback: false },
    { firstStatus: 'succeeded', rollback: false },
    { firstStatus: 'matched', rollback: true },
    { firstStatus: 'succeeded', rollback: true },
  ] as const)(
    'replaces a visible reused ID first observed as $firstStatus without a start (clock rollback: $rollback)',
    ({ firstStatus, rollback }) => {
      const previous = {
        ...requestTraces[0],
        controller: 'OldController',
        handler: 'oldHandler',
        path: '/first',
        status: 'finished',
        statusCode: 200,
        url: '/first',
      } as const;
      const others = rollback ? [requestTraces[1]] : [];
      const state = observeRequests([previous, ...others]);
      const newTrace = {
        ...requestTraces[0],
        path: '/second',
        startedAt: rollback ? '2026-05-28T00:00:02.500Z' : '2026-05-28T00:00:04.000Z',
        url: '/second',
      };
      const completed = {
        ...newTrace,
        finishedAt: '2026-05-28T00:00:07.000Z',
        status: 'succeeded',
        statusCode: 201,
      } as const;
      const firstSeen = firstStatus === 'matched' ? { ...newTrace, status: 'matched' as const } : completed;
      const received = studioReducer(state, requestAction(firstSeen, 4));
      expect(selectLiveRequests(received)).toEqual([firstSeen, ...others]);
      expect(selectSelectedRequest(received)).toEqual(firstSeen);

      const oldFailure = { ...previous, status: 'failed', statusCode: 500 } as const;
      const late = requestAction(oldFailure, 5);
      const ignored = studioReducer(received, late);
      expect(selectLiveRequests(ignored)).toEqual([firstSeen, ...others]);
      expect(selectSelectedRequest(ignored)).toEqual(firstSeen);
      expect(ignored.events.at(-1)).toEqual(late.event);

      const after = studioReducer(ignored, requestAction(completed, 6));
      expect(selectLiveRequests(after)).toEqual([completed, ...others]);
      expect(selectSelectedRequest(after)).toEqual(completed);
    },
  );

  it('selects a first-seen completion for a visible ID after 1,000 unrelated heartbeats and clock rollback', () => {
    let state = observeRequests(requestTraces);
    for (let sequence = 83; sequence <= 1_082; sequence++) {
      state = studioReducer(state, {
        event: studio.validateStudioLiveEvent({
          ...snapshotEvent,
          eventId: `${snapshotEvent.epoch}:${sequence}`,
          payload: { uptimeMs: sequence },
          sequence,
          type: 'heartbeat',
        }),
        type: 'live-event',
      });
    }
    const completion = {
      ...requestTraces[39],
      path: '/new',
      startedAt: '2026-05-28T00:00:00.000Z',
      status: 'succeeded',
      url: '/new',
    } as const;
    const after = studioReducer(state, requestAction(completion, 1_083));
    expect(selectSelectedRequest(after)).toEqual(completion);
    expect(selectLiveRequests(after)).toEqual([
      completion,
      ...requestTraces
        .slice(1)
        .reverse()
        .filter((row) => row.requestId !== 'req-40'),
    ]);
    expect(after.events).toHaveLength(120);
  });

  it.each(['req-40', 'req-1'] as const)(
    'distinguishes a delayed completion from first-seen reuse of req-40 after the eviction of %s expires',
    (displacedId) => {
      const past = { ...requestTraces[39], path: '/past', startedAt: '2026-05-28T00:00:00.000Z', url: '/past' };
      const current = {
        ...requestTraces[39],
        path: '/current',
        startedAt: '2026-05-28T00:01:41.000Z',
        url: '/current',
      };
      const initial = requestTraces.slice(0, 80);
      const state = observeRequests([
        ...initial,
        { ...past, requestId: displacedId },
        { ...current, requestId: displacedId },
      ]);
      const expired = studioReducer(state, {
        event: studio.validateStudioLiveEvent({
          ...snapshotEvent,
          eventId: `${snapshotEvent.epoch}:1083`,
          payload: { uptimeMs: 10_000 },
          sequence: 1_083,
          type: 'heartbeat',
        }),
        type: 'live-event',
      });
      expect(expired.requestRetention.evictedInFlight.size).toBe(0);
      const chosen = studioReducer(expired, { requestId: 'req-2', type: 'select-request' });
      const completion = { ...past, startedAt: '2026-05-28T00:00:00.000+00:00', status: 'succeeded' } as const;
      const action = requestAction(completion, 1_084);
      const after = studioReducer(chosen, action);
      expect(after.events.at(-1)).toEqual(action.event);
      expect(selectLiveRequests(after)).toHaveLength(80);
      if (displacedId === 'req-40') {
        expect(selectLiveRequests(after)).toEqual(selectLiveRequests(chosen));
        expect(selectSelectedRequest(after)).toEqual(initial[1]);
      } else {
        expect(selectSelectedRequest(after)).toEqual(completion);
        expect(selectLiveRequests(after)).toEqual([
          completion,
          ...selectLiveRequests(chosen).filter((row) => row.requestId !== 'req-40'),
        ]);
      }

      const unseen = { ...completion, startedAt: '2026-05-27T23:59:59.000Z', path: '/new', url: '/new' };
      const reused = studioReducer(chosen, requestAction(unseen, 1_084));
      expect(selectSelectedRequest(reused)).toEqual(unseen);
    },
  );

  it('bounds retired predecessors of a visible ID when a snapshot overflows the in-flight history', () => {
    const predecessors = Array.from({ length: 1_081 }, (_, index) => ({
      ...requestTraces[39],
      startedAt: new Date(Date.UTC(2026, 4, 27, 0, 0, index)).toISOString(),
    }));
    const visible = requestTraces.slice(0, 80);
    const state = studioReducer(initialStudioState, {
      event: studio.validateStudioLiveEvent({
        ...snapshotEvent,
        payload: { ...liveSnapshot, requests: [...predecessors, ...visible] },
      }),
      type: 'live-event',
    });
    expect(state.requestRetention.evictedInFlight.size).toBe(1_000);
    expect(state.requestRetention.retiredEvictions.size).toBe(80);
    const late = studioReducer(state, requestAction({ ...predecessors[80], status: 'failed' }, 2));
    expect(selectLiveRequests(late)).toEqual(visible);
    expect(late.selectedRequestId).toBeUndefined();
  });

  it('preserves a reused row at capacity when its strictly older update is beyond in-flight evidence', () => {
    const original = { ...requestTraces[0], startedAt: '2026-05-28T00:00:02.500Z' };
    const state = observeRequests([original, ...requestTraces.slice(1, 80)]);
    const reused = { ...original, path: '/second', startedAt: '2026-05-28T00:00:04.000Z', url: '/second' };
    const visible = studioReducer(state, requestAction(reused, 82));
    const late = requestAction({ ...original, status: 'failed', statusCode: 500 }, 1_082);
    const ignored = studioReducer(visible, late);
    expect(ignored.requestRetention.evictedInFlight.size).toBe(0);
    expect(selectLiveRequests(ignored)).toEqual(selectLiveRequests(visible));
    expect(selectSelectedRequest(ignored)).toEqual(reused);
    expect(ignored.events.at(-1)).toEqual(late.event);
  });

  it.each([
    { equalStartTimes: false, status: 'succeeded' },
    { equalStartTimes: false, status: 'failed' },
    { equalStartTimes: true, status: 'succeeded' },
    { equalStartTimes: true, status: 'failed' },
  ] as const)(
    'keeps the retained rows and explicit selection on a late $status (equal start times: $equalStartTimes)',
    ({ equalStartTimes, status }) => {
      const starts = equalStartTimes
        ? requestTraces
        : requestTraces.map((request, index) => ({
            ...request,
            startedAt: new Date(Date.UTC(2026, 4, 28, 0, 0, 3 + index)).toISOString(),
          }));
      const filled = observeRequests(starts);
      const chosen = studioReducer(filled, { requestId: 'req-40', type: 'select-request' });
      const retainedIds = starts
        .slice(1)
        .reverse()
        .map((request) => request.requestId);
      expect(selectLiveRequests(chosen).map((request) => request.requestId)).toEqual(retainedIds);
      expect(selectSelectedRequest(chosen)?.requestId).toBe('req-40');

      const late = {
        ...starts[0],
        finishedAt: '2026-05-28T00:02:00.000Z',
        status,
        statusCode: status === 'failed' ? 500 : 200,
      };
      const after = studioReducer(chosen, requestAction(late, 83));
      expect(selectLiveRequests(after).map((request) => request.requestId)).toEqual(retainedIds);
      expect(after.selectedRequestId).toBe('req-40');
      expect(selectSelectedRequest(after)?.requestId).toBe('req-40');
      expect(after.events.at(-1)).toMatchObject({ payload: late, type: 'request' });
    },
  );

  it.each([0, 80])('shows a newer request first observed on completion with %i snapshot rows', (count) => {
    const snapshotRequests = requestTraces.slice(0, count);
    const state = studioReducer(initialStudioState, {
      event: studio.validateStudioLiveEvent({
        ...snapshotEvent,
        payload: { ...liveSnapshot, requests: snapshotRequests },
      }),
      type: 'live-event',
    });
    const firstSeen: studio.StudioRequestTrace = {
      ...requestTraces[80],
      finishedAt: '2026-05-28T00:00:05.000Z',
      startedAt: '2026-05-28T00:00:04.000Z',
      status: 'succeeded',
      statusCode: 200,
    };
    const after = studioReducer(state, requestAction(firstSeen, 2));
    const survivors = snapshotRequests.slice(-79);
    expect(selectLiveRequests(after)).toEqual([firstSeen, ...survivors]);
    expect(after.requestRetention.snapshotRequestCount).toBe(survivors.length);
    expect(after.selectedRequestId).toBe(firstSeen.requestId);
    expect(selectSelectedRequest(after)).toEqual(firstSeen);
  });

  it('preserves arbitrary string route kinds in live events', () => {
    const parsed = parseStudioLiveEvent(
      JSON.stringify({
        emittedAt: '2026-05-28T00:00:02.000Z',
        epoch: 'epoch-1',
        eventId: 'epoch-1:custom-route-kind',
        payload: {
          ...liveSnapshot,
          routes: [{ ...liveSnapshot.routes[0], kind: 'custom-page' }],
        },
        sequence: 1,
        source: { appId: 'app-test', runtime: 'node' },
        type: 'snapshot',
        version: 1,
      }),
    );

    if (parsed.type !== 'snapshot') {
      throw new Error('Expected a snapshot event.');
    }

    expect(parsed.payload.routes[0]?.kind).toBe('custom-page');
  });

  it('defaults only omitted live route kinds and rejects non-string values', () => {
    const createEvent = (route: object) =>
      JSON.stringify({
        emittedAt: '2026-05-28T00:00:02.000Z',
        epoch: 'epoch-1',
        eventId: 'epoch-1:route-kind-validation',
        payload: {
          ...liveSnapshot,
          routes: [route],
        },
        sequence: 1,
        source: { appId: 'app-test', runtime: 'node' },
        type: 'snapshot',
        version: 1,
      });
    const { graphNodeId: _graphNodeId, kind: _kind, ...legacyRoute } = liveSnapshot.routes[0] ?? {};

    const parsedLegacyEvent = parseStudioLiveEvent(createEvent(legacyRoute));

    if (parsedLegacyEvent.type !== 'snapshot') {
      throw new Error('Expected a snapshot event.');
    }

    expect(parsedLegacyEvent.payload.routes[0]).toMatchObject({
      graphNodeId: 'route:GET__health_HealthController_getHealth',
      kind: 'http',
    });
    expect(() => parseStudioLiveEvent(createEvent({ ...legacyRoute, kind: 42 }))).toThrow(
      'Invalid Studio live route descriptor kind payload.',
    );
  });

  it('rejects malformed runtime-connected Studio events before UI state consumes them', () => {
    expect(() =>
      parseStudioLiveEvent(
        JSON.stringify({
          emittedAt: '2026-05-28T00:00:02.000Z',
          epoch: 'epoch-1',
          eventId: 'epoch-1:1',
          payload: {
            ...liveSnapshot,
            graph: {
              ...liveSnapshot.graph,
              nodes: [{ id: 'bad-node', kind: 'unknown', label: 'Bad' }],
            },
          },
          sequence: 1,
          source: { appId: 'app-test', runtime: 'node' },
          type: 'snapshot',
          version: 1,
        }),
      ),
    ).toThrow('Invalid Studio live graph node payload.');
  });

  const unknownPhaseTiming = {
    phases: [{ durationMs: 1.25, name: 'unknown_bootstrap_phase' }],
    totalMs: 1.25,
    version: 1,
  };
  const unknownPhaseEventBase = {
    emittedAt: '2026-05-28T00:00:02.000Z',
    epoch: 'epoch-1',
    eventId: 'epoch-1:unknown-phase',
    sequence: 3,
    source: { appId: 'app-test', runtime: 'node' as const },
    version: 1,
  };
  const unknownPhaseSnapshotEvent = {
    ...unknownPhaseEventBase,
    payload: { ...liveSnapshot, timing: unknownPhaseTiming },
    type: 'snapshot' as const,
  };
  const unknownPhaseTimingEvent = {
    ...unknownPhaseEventBase,
    eventId: 'epoch-1:unknown-phase-timing',
    payload: unknownPhaseTiming,
    type: 'timing' as const,
  };

  it('rejects unknown BootstrapTimingPhase names in static timing payloads', () => {
    expect(() => parseStudioPayload(JSON.stringify(unknownPhaseTiming))).toThrow(
      'Invalid phase entry in bootstrap timing payload.',
    );
  });

  it('rejects unknown BootstrapTimingPhase names in live snapshot events', () => {
    expect(() => parseStudioLiveEvent(JSON.stringify(unknownPhaseSnapshotEvent))).toThrow(
      'Invalid phase entry in bootstrap timing payload.',
    );
  });

  it('rejects unknown BootstrapTimingPhase names in timing events', () => {
    expect(() => parseStudioLiveEvent(JSON.stringify(unknownPhaseTimingEvent))).toThrow(
      'Invalid phase entry in bootstrap timing payload.',
    );
  });

  it('returns false for unknown BootstrapTimingPhase names in Studio live event guards', () => {
    expect(isStudioLiveEvent(unknownPhaseSnapshotEvent)).toBe(false);
    expect(isStudioLiveEvent(unknownPhaseTimingEvent)).toBe(false);
  });

  it('rejects request events with body-like fields before UI state consumes them', () => {
    const event = {
      emittedAt: '2026-05-28T00:00:02.000Z',
      epoch: 'epoch-1',
      eventId: 'epoch-1:2',
      payload: {
        body: '{"password":"secret"}',
        controller: 'HealthController',
        durationMs: 1.25,
        handler: 'getHealth',
        method: 'POST',
        path: '/login',
        requestId: 'req-privacy',
        routeId: 'POST /login AuthController login',
        startedAt: '2026-05-28T00:00:01.000Z',
        status: 'failed',
        statusCode: 401,
        url: '/login',
      },
      sequence: 2,
      source: {
        appId: 'app-test',
        runtime: 'node',
      },
      type: 'request',
      version: 1,
    };

    expect(isStudioLiveEvent(event)).toBe(false);
    expect(() => parseStudioLiveEvent(JSON.stringify(event))).toThrow(
      'Studio live request traces must not include request or response body payload fields.',
    );
  });

  it('renders runtime-connected live snapshot events through the React/FSD shell', async () => {
    class FakeEventSource {
      static instances: FakeEventSource[] = [];
      onerror: ((event: Event) => void) | null = null;
      onopen: ((event: Event) => void) | null = null;
      private readonly listeners = new Map<string, Set<EventListener>>();

      constructor(readonly url: string) {
        FakeEventSource.instances.push(this);
      }

      addEventListener(type: string, listener: EventListener): void {
        const listeners = this.listeners.get(type) ?? new Set<EventListener>();
        listeners.add(listener);
        this.listeners.set(type, listeners);
      }

      close(): void {}

      emit(type: string, event: studio.StudioLiveEvent): void {
        for (const listener of this.listeners.get(type) ?? []) {
          listener(new MessageEvent(type, { data: JSON.stringify(event) }));
        }
      }

      removeEventListener(type: string, listener: EventListener): void {
        this.listeners.get(type)?.delete(listener);
      }
    }

    vi.resetModules();
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        json: async () => ({ events: [], sequence: 7 }),
        ok: true,
        status: 200,
      })),
    );
    (window as typeof window & { __FLUO_STUDIO__?: { eventsUrl: string; stateUrl: string } }).__FLUO_STUDIO__ = {
      eventsUrl: '/api/events?token=test-token',
      stateUrl: '/api/state?token=test-token',
    };
    document.body.innerHTML = '<div id="app"></div>';
    const root = bootstrapStudioApp();

    try {
      await vi.waitFor(() => {
        expect(FakeEventSource.instances).toHaveLength(1);
      });
      const source = FakeEventSource.instances[0];
      expect(source?.url).toBe('/api/events?token=test-token&after=7');
      source?.onopen?.(new Event('open'));
      source?.emit('snapshot', {
        emittedAt: '2026-05-28T00:00:02.000Z',
        epoch: 'epoch-1',
        eventId: 'epoch-1:1',
        payload: liveSnapshot,
        sequence: 1,
        source: {
          appId: 'app-test',
          runtime: 'node',
        },
        type: 'snapshot',
        version: 1,
      });

      await vi.waitFor(() => {
        expect(document.body.textContent).toContain('Runtime-connected live devtool');
        expect(document.body.textContent).toContain('HealthController');
        expect(document.body.textContent).toContain('GET /health');
        expect(document.body.textContent).toContain('Live bootstrap timing');
        expect(document.body.textContent).toContain('BOOTSTRAP_DEGRADED');
      });
    } finally {
      root.unmount();
      delete (window as typeof window & { __FLUO_STUDIO__?: unknown }).__FLUO_STUDIO__;
      vi.unstubAllGlobals();
    }
  });

  it.each([false, true])(
    'unmounts the packaged viewer and cleans up live sidecar listeners (controlled failure: %s)',
    async (fail) => {
      class FakeEventSource {
        static instances: FakeEventSource[] = [];
        closed = false;
        closeCount = 0;
        onerror: ((event: Event) => void) | null = null;
        onopen: ((event: Event) => void) | null = null;
        private readonly listeners = new Map<string, Set<EventListener>>();

        constructor(readonly url: string) {
          FakeEventSource.instances.push(this);
        }

        addEventListener(type: string, listener: EventListener): void {
          const listeners = this.listeners.get(type) ?? new Set<EventListener>();
          listeners.add(listener);
          this.listeners.set(type, listeners);
        }

        close(): void {
          this.closed = true;
          this.closeCount += 1;
        }

        listenerCount(type: string): number {
          return this.listeners.get(type)?.size ?? 0;
        }

        removeEventListener(type: string, listener: EventListener): void {
          this.listeners.get(type)?.delete(listener);
        }
      }

      vi.resetModules();
      vi.stubGlobal('EventSource', FakeEventSource);
      (window as typeof window & { __FLUO_STUDIO__?: { eventsUrl: string } }).__FLUO_STUDIO__ = {
        eventsUrl: '/api/events?token=test-token',
      };
      document.body.innerHTML = '<div id="app"></div>';

      const setInterval = vi.spyOn(window, 'setInterval');
      const clearInterval = vi.spyOn(window, 'clearInterval');
      const failure = new Error('controlled viewer assertion failure');
      let staleTimer: number | undefined;
      let unmountCalls = () => 0;
      let restoreUnmount = () => {};
      const exercise = async () => {
        const root = bootstrapStudioApp();
        try {
          const unmount = vi.spyOn(root, 'unmount');
          unmountCalls = () => unmount.mock.calls.length;
          restoreUnmount = () => {
            unmount.mockRestore();
          };
          await vi.waitFor(() => {
            expect(FakeEventSource.instances).toHaveLength(1);
          });
          const source = FakeEventSource.instances[0];
          expect(source?.listenerCount('message')).toBe(1);
          expect(source?.listenerCount('snapshot')).toBe(1);
          const timerIndex = setInterval.mock.calls.findIndex(([, delay]) => delay === 5_000);
          expect(timerIndex).toBeGreaterThanOrEqual(0);
          staleTimer = setInterval.mock.results[timerIndex]?.value;
          expect(staleTimer).toBeDefined();
          if (fail) throw failure;
        } finally {
          root.unmount();
        }
      };
      try {
        if (fail) {
          await expect(exercise()).rejects.toBe(failure);
        } else {
          await exercise();
        }
        const source = FakeEventSource.instances[0];
        expect(unmountCalls()).toBe(1);
        expect(source?.closed).toBe(true);
        expect(source?.closeCount).toBe(1);
        expect(source?.listenerCount('message')).toBe(0);
        expect(source?.listenerCount('snapshot')).toBe(0);
        expect(clearInterval).toHaveBeenCalledWith(staleTimer);
        expect(document.querySelector('#app')?.childNodes).toHaveLength(0);
      } finally {
        restoreUnmount();
        clearInterval.mockRestore();
        setInterval.mockRestore();
      }
    },
  );
});

describe('parseStudioPayload', () => {
  it('publishes contract helpers from the root package entrypoint', () => {
    expect(studio.parseStudioPayload).toBeTypeOf('function');
    expect(studio.applyFilters).toBeTypeOf('function');
    expect(studio.renderMermaid).toBeTypeOf('function');
  });

  it('publishes snapshot contract types from the root package entrypoint', () => {
    const snapshot: studio.PlatformShellSnapshot = snapshotFixture;
    const issue: studio.PlatformDiagnosticIssue = snapshotFixture.diagnostics[0];

    expect(snapshot.components).toHaveLength(2);
    expect(issue.code).toBe('QUEUE_DEPENDENCY_NOT_READY');
  });

  it('publishes every former contracts-only migration type from the root entrypoint', () => {
    expectTypeOf<RootBootstrapTimingDiagnostics>().toEqualTypeOf<studio.BootstrapTimingDiagnostics>();
    expectTypeOf<RootBootstrapTimingPhase>().toEqualTypeOf<studio.BootstrapTimingPhase>();
    expectTypeOf<RootPlatformCheckResult>().toEqualTypeOf<studio.PlatformCheckResult>();
    expectTypeOf<RootPlatformHealthReport>().toEqualTypeOf<studio.PlatformHealthReport>();
    expectTypeOf<RootPlatformHealthStatus>().toEqualTypeOf<studio.PlatformHealthStatus>();
    expectTypeOf<RootPlatformReadinessReport>().toEqualTypeOf<studio.PlatformReadinessReport>();
    expectTypeOf<RootPlatformSnapshot>().toEqualTypeOf<studio.PlatformSnapshot>();
    expectTypeOf<RootPlatformState>().toEqualTypeOf<studio.PlatformState>();
  });

  it('keeps Studio diagnostics contracts independent from the runtime package', () => {
    const packageManifest = JSON.parse(readFileSync(resolve(packageDir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      fluo?: {
        declarationBuildDevDependencies?: readonly string[];
      };
    };
    const runtimeCoupledSources = [
      'src/contracts.ts',
      'src/entities/studio/model.ts',
      'src/shared/lib/viewer-rendering.ts',
      'src/widgets/static-report/ui/StaticReportPanel.tsx',
      'src/widgets/timing/ui/TimingPanel.tsx',
    ].filter((sourcePath) => readFileSync(resolve(packageDir, sourcePath), 'utf8').includes('@fluojs/runtime'));

    expect(packageManifest.dependencies?.['@fluojs/runtime']).toBeUndefined();
    expect(packageManifest.devDependencies?.['@fluojs/runtime']).toBeUndefined();
    expect(packageManifest.fluo?.declarationBuildDevDependencies).toBeUndefined();
    expect(runtimeCoupledSources).toEqual([]);
  });

  it('gives runtime live bridge types a diagnostics portability seam', () => {
    const runtimeManifest = JSON.parse(readFileSync(resolve(packageDir, '../runtime/package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const runtimeLiveContracts = readFileSync(resolve(packageDir, '../runtime/src/devtools/contracts.ts'), 'utf8');

    expect(runtimeManifest.dependencies?.['@fluojs/studio']).toBeUndefined();
    expect(runtimeManifest.devDependencies?.['@fluojs/studio']).toBe('workspace:^');
    expect(runtimeLiveContracts).toContain("from '@fluojs/diagnostics';");
    expect(runtimeLiveContracts).not.toContain("from '@fluojs/studio';");
    expect(runtimeLiveContracts).not.toContain('export interface StudioRouteDescriptor');
    expect(runtimeLiveContracts).not.toContain('export type StudioLiveEvent =');
    expect(runtimeLiveContracts).not.toContain('StudioProducer');
  });

  it('keeps legacy route descriptor construction source-compatible at the root entrypoint', () => {
    const route: studio.StudioRouteDescriptor = {
      controller: 'LegacyController',
      handler: 'list',
      id: 'GET /legacy LegacyController list',
      method: 'GET',
      path: '/legacy',
    };

    expect(route.path).toBe('/legacy');
  });

  it('publishes the static inspection snapshot type from the root package entrypoint', () => {
    const snapshot: studio.StudioInspectionSnapshot = snapshotFixture;

    expect(snapshot.generatedAt).toBe(snapshotFixture.generatedAt);
  });

  it('parses platform snapshot payload', () => {
    const rawJson = JSON.stringify(snapshotFixture);
    const parsed = parseStudioPayload(rawJson);
    expect(parsed.payload.snapshot?.components[0]?.id).toBe('redis.default');
    expect(parsed.payload.snapshot?.diagnostics[0]?.code).toBe('QUEUE_DEPENDENCY_NOT_READY');
    expect(parsed.rawJson).toBe(rawJson);
  });

  it('validates compiled route diagnostics in static inspect snapshots', () => {
    const parsed = parseStudioPayload(
      JSON.stringify({
        ...snapshotFixture,
        routes: [
          {
            controller: 'ProductRouter',
            graphNodeId: 'runtime-route-node:product',
            handler: 'show',
            id: 'GET /products/:productId ProductRouter show',
            kind: 'react-page',
            method: 'GET',
            params: ['productId'],
            path: '/products/:productId',
          },
        ],
      }),
    );

    expect(parsed.payload.snapshot?.routes).toEqual([
      {
        controller: 'ProductRouter',
        graphNodeId: 'runtime-route-node:product',
        handler: 'show',
        id: 'GET /products/:productId ProductRouter show',
        kind: 'react-page',
        method: 'GET',
        params: ['productId'],
        path: '/products/:productId',
      },
    ]);
    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          ...snapshotFixture,
          routes: [{ controller: 'Broken', handler: 'show', id: 'broken', method: 'GET', params: [42], path: '/' }],
        }),
      ),
    ).toThrow('Invalid Studio live route descriptor params payload.');
  });

  it('preserves arbitrary string route kinds in static inspect snapshots', () => {
    const parsed = parseStudioPayload(
      JSON.stringify({
        ...snapshotFixture,
        routes: [
          {
            controller: 'ProductRouter',
            handler: 'show',
            id: 'GET /products/:productId ProductRouter show',
            kind: 'unknown',
            method: 'GET',
            params: ['productId'],
            path: '/products/:productId',
          },
        ],
      }),
    );

    expect(parsed.payload.snapshot?.routes?.[0]?.kind).toBe('unknown');
  });

  it('rejects non-string route kinds in static inspect snapshots', () => {
    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          ...snapshotFixture,
          routes: [
            {
              controller: 'ProductRouter',
              handler: 'show',
              id: 'GET /products/:productId ProductRouter show',
              kind: 42,
              method: 'GET',
              params: ['productId'],
              path: '/products/:productId',
            },
          ],
        }),
      ),
    ).toThrow('Invalid Studio live route descriptor kind payload.');
  });

  it('defaults omitted route kinds to http in legacy static inspect snapshots', () => {
    const parsed = parseStudioPayload(
      JSON.stringify({
        ...snapshotFixture,
        routes: [
          {
            controller: 'LegacyController',
            handler: 'show',
            id: 'GET /legacy LegacyController show',
            method: 'GET',
            path: '/legacy',
          },
        ],
      }),
    );

    expectTypeOf(parsed.payload).toEqualTypeOf<studio.StudioParsedPayload>();
    expect(parsed.payload.snapshot?.routes?.[0]?.kind).toBe('http');
    expect(parsed.payload.snapshot?.routes?.[0]?.params).toEqual([]);
  });

  it('rejects arbitrary JSON objects that are not Studio inspect artifacts', () => {
    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          components: 'not-a-component-list',
          generatedAt: '2026-04-02T00:00:00.000Z',
          random: true,
        }),
      ),
    ).toThrow('Invalid platform snapshot payload.');
  });

  it('rejects malformed snapshot component and diagnostics payloads', () => {
    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          ...snapshotFixture,
          components: [
            {
              ...snapshotFixture.components[0],
              dependencies: ['redis.default', 42],
            },
          ],
        }),
      ),
    ).toThrow('Invalid component shape in platform snapshot payload.');

    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          ...snapshotFixture,
          diagnostics: [
            {
              ...snapshotFixture.diagnostics[0],
              dependsOn: ['redis.default', { id: 'queue.default' }],
            },
          ],
        }),
      ),
    ).toThrow('Invalid optional diagnostics issue fields in platform snapshot payload.');
  });

  it('parses envelope with snapshot and timing', () => {
    const parsed = parseStudioPayload(
      JSON.stringify({
        snapshot: snapshotFixture,
        timing: {
          phases: [{ durationMs: 1.23, name: 'bootstrap_module' }],
          totalMs: 1.23,
          version: 1,
        },
      }),
    );
    expect(parsed.payload.snapshot?.components).toHaveLength(2);
    expect(parsed.payload.timing?.phases).toHaveLength(1);
  });

  it('parses standalone timing diagnostics without requiring a snapshot', () => {
    const parsed = parseStudioPayload(
      JSON.stringify({
        phases: [{ durationMs: 1.23, name: 'bootstrap_module' }],
        totalMs: 1.23,
        version: 1,
      }),
    );

    expect(parsed.payload.snapshot).toBeUndefined();
    expect(parsed.payload.timing).toEqual({
      phases: [{ durationMs: 1.23, name: 'bootstrap_module' }],
      totalMs: 1.23,
      version: 1,
    });
  });

  it('rejects unsupported and malformed timing diagnostics before rendering', () => {
    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          phases: [{ durationMs: 1.23, name: 'bootstrap_module' }],
          totalMs: 1.23,
          version: 2,
        }),
      ),
    ).toThrow('Unsupported bootstrap timing version. Expected version: 1.');

    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          phases: [{ durationMs: 'slow', name: 'bootstrap_module' }],
          totalMs: 1.23,
          version: 1,
        }),
      ),
    ).toThrow('Invalid phase entry in bootstrap timing payload.');

    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          snapshot: snapshotFixture,
          timing: {
            phases: [],
            totalMs: '1.23',
            version: 1,
          },
        }),
      ),
    ).toThrow('Invalid bootstrap timing payload.');
  });

  it('rejects explicitly present malformed static timing values before rendering', () => {
    for (const timing of [null, false, 'slow', []]) {
      expect(() =>
        parseStudioPayload(
          JSON.stringify({
            snapshot: snapshotFixture,
            timing,
          }),
        ),
      ).toThrow('Invalid bootstrap timing payload.');
    }
  });

  it('preserves inspect report artifacts with summary, snapshot, and timing', () => {
    const parsed = parseStudioPayload(
      JSON.stringify({
        generatedAt: snapshotFixture.generatedAt,
        snapshot: snapshotFixture,
        summary: {
          componentCount: 2,
          diagnosticCount: 1,
          errorCount: 0,
          healthStatus: 'degraded',
          readinessStatus: 'degraded',
          timingTotalMs: 4.56,
          warningCount: 1,
        },
        timing: {
          phases: [{ durationMs: 4.56, name: 'bootstrap_module' }],
          totalMs: 4.56,
          version: 1,
        },
        version: 1,
      }),
    );

    expect(parsed.payload.report).toEqual({
      generatedAt: snapshotFixture.generatedAt,
      snapshot: snapshotFixture,
      summary: {
        componentCount: 2,
        diagnosticCount: 1,
        errorCount: 0,
        healthStatus: 'degraded',
        readinessStatus: 'degraded',
        timingTotalMs: 4.56,
        warningCount: 1,
      },
      timing: {
        phases: [{ durationMs: 4.56, name: 'bootstrap_module' }],
        totalMs: 4.56,
        version: 1,
      },
      version: 1,
    });
    expect(parsed.payload.snapshot).toBe(parsed.payload.report?.snapshot);
    expect(parsed.payload.timing).toBe(parsed.payload.report?.timing);
  });

  it('rejects malformed inspect report summaries before automation consumes them', () => {
    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          generatedAt: snapshotFixture.generatedAt,
          snapshot: snapshotFixture,
          summary: {
            componentCount: 2,
            diagnosticCount: 1,
            errorCount: 0,
            healthStatus: 'degraded',
            readinessStatus: 'degraded',
            warningCount: 1,
          },
          timing: {
            phases: [{ durationMs: 4.56, name: 'bootstrap_module' }],
            totalMs: 4.56,
            version: 1,
          },
          version: 1,
        }),
      ),
    ).toThrow('Invalid inspect report summary payload.');
  });

  it('rejects inspect report summaries that disagree with snapshot and timing payloads', () => {
    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          generatedAt: snapshotFixture.generatedAt,
          snapshot: snapshotFixture,
          summary: {
            componentCount: 1,
            diagnosticCount: 1,
            errorCount: 0,
            healthStatus: 'degraded',
            readinessStatus: 'degraded',
            timingTotalMs: 4.56,
            warningCount: 1,
          },
          timing: {
            phases: [{ durationMs: 4.56, name: 'bootstrap_module' }],
            totalMs: 4.56,
            version: 1,
          },
          version: 1,
        }),
      ),
    ).toThrow('Inspect report summary does not match snapshot and timing payload data.');

    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          generatedAt: snapshotFixture.generatedAt,
          snapshot: snapshotFixture,
          summary: {
            componentCount: 2,
            diagnosticCount: 1,
            errorCount: 0,
            healthStatus: 'degraded',
            readinessStatus: 'degraded',
            timingTotalMs: 1,
            warningCount: 1,
          },
          timing: {
            phases: [{ durationMs: 4.56, name: 'bootstrap_module' }],
            totalMs: 4.56,
            version: 1,
          },
          version: 1,
        }),
      ),
    ).toThrow('Inspect report summary does not match snapshot and timing payload data.');
  });

  it('rejects inspect report artifacts missing the required summary', () => {
    expect(() =>
      parseStudioPayload(
        JSON.stringify({
          generatedAt: snapshotFixture.generatedAt,
          snapshot: snapshotFixture,
          timing: {
            phases: [{ durationMs: 4.56, name: 'bootstrap_module' }],
            totalMs: 4.56,
            version: 1,
          },
          version: 1,
        }),
      ),
    ).toThrow('Invalid inspect report artifact payload.');
  });

  it('keeps the Studio release contract aligned across manifest and README docs', () => {
    const packageManifest = JSON.parse(readFileSync(resolve(packageDir, 'package.json'), 'utf8')) as {
      name: string;
      private?: boolean;
      main?: string;
      types?: string;
      bin?: Record<string, string>;
      exports?: Record<string, unknown>;
      publishConfig?: { access?: string };
    };
    const readme = readFileSync(resolve(packageDir, 'README.md'), 'utf8');
    const readmeKo = readFileSync(resolve(packageDir, 'README.ko.md'), 'utf8');
    const reports = readFileSync(resolve(packageDir, 'docs/guides/reports.md'), 'utf8');
    const reportsKo = readFileSync(resolve(packageDir, 'docs/guides/reports.ko.md'), 'utf8');
    const releaseGovernance = readFileSync(resolve(packageDir, '../../docs/contracts/release-governance.md'), 'utf8');

    expect(packageManifest.name).toBe('@fluojs/studio');
    expect(packageManifest.private).toBe(false);
    expect(packageManifest.main).toBe('./dist/index.js');
    expect(packageManifest.types).toBe('./dist/index.d.ts');
    expect(packageManifest.publishConfig?.access).toBe('public');
    expect(packageManifest.bin).toEqual({ 'fluo-studio-viewer': './dist/viewer-cli.js' });
    expect(packageManifest.exports).toEqual({
      '.': {
        types: './dist/index.d.ts',
        import: './dist/index.js',
      },
      './viewer': './dist/index.html',
    });
    expect(releaseGovernance).toContain('- `@fluojs/studio`');
    expect(readme).toContain('pnpm add @fluojs/studio');
    expect(readme).toContain('@fluojs/studio/viewer');
    expect(readme).toContain('`fluo-studio-viewer` is the public launch path');
    expect(readme).toContain('only the integration asset-resolution contract');
    expect(readme).toContain('report artifacts');
    expect(reports).toContain('node -p "require.resolve(\'@fluojs/studio/viewer\')"');
    expect(readme).toContain('pnpm --dir packages/studio dev');
    expect(reports).toContain('preserve focus');
    expect(readme).toContain('intended public publish surface');
    expect(readme).toContain('body-like payload fields');
    expect(readme).toContain('`body`, `headers`, `payload`, `rawBody`, `requestBody`, and `responseBody`');
    expect(readmeKo).toContain('pnpm add @fluojs/studio');
    expect(readmeKo).toContain('@fluojs/studio/viewer');
    expect(readmeKo).toContain('`fluo-studio-viewer`가 공개 실행 경로');
    expect(readmeKo).toContain('통합용 asset-resolution 계약으로만');
    expect(readmeKo).toContain('report artifact');
    expect(reportsKo).toContain('node -p "require.resolve(\'@fluojs/studio/viewer\')"');
    expect(readmeKo).toContain('pnpm --dir packages/studio dev');
    expect(reportsKo).toContain('focus를 유지');
    expect(readmeKo).toContain('공개 배포 패키지');
    expect(readmeKo).toContain('body-like payload field');
    expect(readmeKo).toContain('`body`, `headers`, `payload`, `rawBody`, `requestBody`, `responseBody`');
  });

  it('keeps viewer filter controls focused across search, readiness, and severity rerenders', async () => {
    loadStudioViewer();
    loadViewerFile(JSON.stringify(snapshotFixture), 'snapshot.json');

    await vi.waitFor(() => {
      expect(document.querySelector('#graph-host')?.textContent).toContain('redis.default');
    });

    const searchInput = document.querySelector<HTMLInputElement>('#search');
    expect(searchInput).not.toBeNull();
    if (!searchInput) {
      throw new Error('Expected the Studio search input to be rendered.');
    }
    searchInput.value = 'redis.default';
    searchInput.focus();
    searchInput.setSelectionRange(2, 7);
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));

    const restoredSearchInput = document.querySelector<HTMLInputElement>('#search');
    expect(document.activeElement).toBe(restoredSearchInput);
    expect(restoredSearchInput?.value).toBe('redis.default');
    expect(restoredSearchInput?.selectionStart).toBe(2);
    expect(restoredSearchInput?.selectionEnd).toBe(7);

    const readinessInput = document.querySelector<HTMLInputElement>('#readiness-ready');
    expect(readinessInput).not.toBeNull();
    if (!readinessInput) {
      throw new Error('Expected the Studio readiness filter to be rendered.');
    }
    readinessInput.focus();
    readinessInput.checked = true;
    readinessInput.dispatchEvent(new Event('change', { bubbles: true }));

    const restoredReadinessInput = document.querySelector<HTMLInputElement>('#readiness-ready');
    expect(document.activeElement).toBe(restoredReadinessInput);
    expect(restoredReadinessInput?.checked).toBe(true);

    const severityInput = document.querySelector<HTMLInputElement>('#severity-warning');
    expect(severityInput).not.toBeNull();
    if (!severityInput) {
      throw new Error('Expected the Studio severity filter to be rendered.');
    }
    severityInput.focus();
    severityInput.checked = true;
    severityInput.dispatchEvent(new Event('change', { bubbles: true }));

    const restoredSeverityInput = document.querySelector<HTMLInputElement>('#severity-warning');
    expect(document.activeElement).toBe(restoredSeverityInput);
    expect(restoredSeverityInput?.checked).toBe(true);
  });

  it('loads a dropped Studio JSON file into graph, summary, and diagnostics views', async () => {
    loadStudioViewer();

    const dropZone = document.querySelector<HTMLElement>('#drop-zone');
    expect(dropZone).not.toBeNull();

    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      configurable: true,
      value: {
        files: [new File([JSON.stringify(snapshotFixture)], 'snapshot.json', { type: 'application/json' })],
      },
    });

    dropZone?.dispatchEvent(dropEvent);

    await vi.waitFor(() => {
      expect(document.querySelector('#graph-host')?.textContent).toContain('redis.default');
    });

    expect(document.querySelector('#drop-zone')?.textContent).toContain('Diagnostics file loaded successfully.');
    expect(document.body.textContent).toContain('Snapshot-derived report summary');
    expect(document.body.textContent).toContain('report components: 2');
    expect(document.body.textContent).toContain('report diagnostics: 1');
    expect(document.body.textContent).toContain('report errors: 0');
    expect(document.body.textContent).toContain('report warnings: 1');
    expect(document.body.textContent).toContain('report health: degraded');
    expect(document.body.textContent).toContain('report readiness: degraded');
    expect(document.body.textContent).toContain('report timing: unavailable');
    expect(document.body.textContent).toContain('QUEUE_DEPENDENCY_NOT_READY');
  });

  it('supports keyboard graph node selection without mouse interaction', async () => {
    loadStudioViewer();
    loadViewerFile(JSON.stringify(snapshotFixture), 'snapshot.json');

    await vi.waitFor(() => {
      expect(document.querySelector('#graph-host')?.textContent).toContain('queue.default');
    });

    const queueNode = document.querySelector<SVGCircleElement>('[data-component="queue.default"]');
    expect(queueNode).not.toBeNull();
    queueNode?.focus();
    queueNode?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));

    await vi.waitFor(() => {
      expect(document.querySelector('.connection-hero')?.textContent).toContain('queue.default');
    });

    const restoredQueueNode = document.querySelector<SVGCircleElement>('[data-component="queue.default"]');
    expect(restoredQueueNode?.classList.contains('module-selected')).toBe(true);
  });

  it('loads snapshot-plus-timing artifacts into static graph and timing views', async () => {
    loadStudioViewer();
    loadViewerFile(
      JSON.stringify({
        snapshot: snapshotFixture,
        timing: {
          phases: [{ durationMs: 3.21, name: 'bootstrap_module' }],
          totalMs: 3.21,
          version: 1,
        },
      }),
      'snapshot-with-timing.json',
    );

    await vi.waitFor(() => {
      expect(document.querySelector('#graph-host')?.textContent).toContain('redis.default');
    });

    expect(document.body.textContent).toContain('Snapshot-derived report summary');
    expect(document.body.textContent).toContain('report components: 2');
    expect(document.body.textContent).toContain('report diagnostics: 1');
    expect(document.body.textContent).toContain('report errors: 0');
    expect(document.body.textContent).toContain('report warnings: 1');
    expect(document.body.textContent).toContain('report health: degraded');
    expect(document.body.textContent).toContain('report readiness: degraded');
    expect(document.body.textContent).toContain('report timing: 3.210ms');
    expect(document.body.textContent).toContain('Static/report timing');
    expect(document.body.textContent).toContain('bootstrap_module');
  });

  it('loads report artifacts into static graph, summary, diagnostics, and timing views', async () => {
    loadStudioViewer();
    loadViewerFile(
      JSON.stringify({
        generatedAt: snapshotFixture.generatedAt,
        snapshot: snapshotFixture,
        summary: {
          componentCount: 2,
          diagnosticCount: 1,
          errorCount: 0,
          healthStatus: 'degraded',
          readinessStatus: 'degraded',
          timingTotalMs: 4.56,
          warningCount: 1,
        },
        timing: {
          phases: [{ durationMs: 4.56, name: 'bootstrap_module' }],
          totalMs: 4.56,
          version: 1,
        },
        version: 1,
      }),
      'inspect-report.json',
    );

    await vi.waitFor(() => {
      expect(document.querySelector('#graph-host')?.textContent).toContain('queue.default');
    });

    expect(document.body.textContent).toContain('QUEUE_DEPENDENCY_NOT_READY');
    expect(document.body.textContent).toContain('Canonical report summary');
    expect(document.body.textContent).toContain('report components: 2');
    expect(document.body.textContent).toContain('report diagnostics: 1');
    expect(document.body.textContent).toContain('report errors: 0');
    expect(document.body.textContent).toContain('report warnings: 1');
    expect(document.body.textContent).toContain('report health: degraded');
    expect(document.body.textContent).toContain('report readiness: degraded');
    expect(document.body.textContent).toContain('report timing: 4.560ms');
    expect(document.body.textContent).toContain('Static/report timing');
    expect(document.body.textContent).toContain('4.560ms');
  });

  it('loads standalone timing diagnostics without requiring a static graph', async () => {
    loadStudioViewer();
    loadViewerFile(
      JSON.stringify({
        phases: [{ durationMs: 1.23, name: 'bootstrap_module' }],
        totalMs: 1.23,
        version: 1,
      }),
      'timing.json',
    );

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('Diagnostics file loaded successfully.');
    });

    expect(document.querySelector('#graph-host')?.textContent).toContain('No platform components loaded.');
    expect(document.body.textContent).toContain('Static/report timing');
    expect(document.body.textContent).toContain('1.230ms');
  });

  it('build emits isolated published helper and file-first viewer entrypoints', () => {
    const outputDirectory = mkdtempSync(join(tmpdir(), 'fluo-studio-dist-'));

    try {
      runIsolatedBuild(outputDirectory);

      const html = readFileSync(resolve(outputDirectory, 'index.html'), 'utf8');

      expect(existsSync(resolve(outputDirectory, 'index.html')), 'viewer HTML entrypoint is missing').toBe(true);
      expect(existsSync(resolve(outputDirectory, 'index.js')), 'root helper barrel output is missing').toBe(true);
      expect(existsSync(resolve(outputDirectory, 'contracts.js')), 'contracts helper output is missing').toBe(true);
      expect(html).toContain('src="./assets/');
      expect(html).toContain('href="./assets/');
      expect(html).not.toContain('src="/assets/');
      expect(html).not.toContain('href="/assets/');

      const consumerRoot = resolve(outputDirectory, 'consumer');
      const packageInstallRoot = resolve(consumerRoot, 'node_modules/@fluojs/studio');
      mkdirSync(resolve(packageInstallRoot, 'dist'), { recursive: true });
      writeFileSync(resolve(consumerRoot, 'package.json'), '{"type":"module"}\n');
      writeFileSync(
        resolve(packageInstallRoot, 'package.json'),
        JSON.stringify({
          exports: {
            '.': { import: './dist/index.js', types: './dist/index.d.ts' },
            './viewer': './dist/index.html',
          },
          name: '@fluojs/studio',
          type: 'module',
        }),
      );
      cpSync(resolve(outputDirectory, 'index.js'), resolve(packageInstallRoot, 'dist/index.js'));
      cpSync(resolve(outputDirectory, 'contracts.js'), resolve(packageInstallRoot, 'dist/contracts.js'));
      cpSync(resolve(outputDirectory, 'index.html'), resolve(packageInstallRoot, 'dist/index.html'));
      cpSync(resolve(outputDirectory, 'index.d.ts'), resolve(packageInstallRoot, 'dist/index.d.ts'));
      cpSync(resolve(outputDirectory, 'contracts.d.ts'), resolve(packageInstallRoot, 'dist/contracts.d.ts'));
      const diagnosticsInstallRoot = resolve(consumerRoot, 'node_modules/@fluojs/diagnostics');
      mkdirSync(diagnosticsInstallRoot, { recursive: true });
      cpSync(resolve(packageDir, '../diagnostics/package.json'), resolve(diagnosticsInstallRoot, 'package.json'));
      cpSync(resolve(packageDir, '../diagnostics/dist'), resolve(diagnosticsInstallRoot, 'dist'), { recursive: true });

      const packagedViewerResolve = spawnSync(
        process.execPath,
        [
          '--eval',
          "const resolved = require.resolve('@fluojs/studio/viewer'); if (!resolved.endsWith('/node_modules/@fluojs/studio/dist/index.html')) { console.error(resolved); process.exit(1); }",
        ],
        { cwd: consumerRoot, encoding: 'utf8' },
      );
      expect(
        packagedViewerResolve.status,
        [packagedViewerResolve.stdout, packagedViewerResolve.stderr].filter(Boolean).join('\n'),
      ).toBe(0);

      const directSubpathImport = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '--eval',
          "import { parseStudioPayload, renderMermaid } from '@fluojs/studio'; if (typeof parseStudioPayload !== 'function' || typeof renderMermaid !== 'function') process.exit(1);",
        ],
        { cwd: consumerRoot, encoding: 'utf8' },
      );
      expect(
        directSubpathImport.status,
        [directSubpathImport.stdout, directSubpathImport.stderr].filter(Boolean).join('\n'),
      ).toBe(0);

      writeFileSync(
        resolve(consumerRoot, 'consumer.ts'),
        `
        import { parseStudioPayload, type StudioRouteDescriptor } from '@fluojs/studio';
        import type { StudioNormalizedRouteDescriptor } from '@fluojs/diagnostics';
        const wire: StudioRouteDescriptor = {
          controller: 'Legacy', handler: 'list', id: 'GET /legacy', method: 'GET', path: '/legacy',
        };
        const parsed = parseStudioPayload(JSON.stringify({
          generatedAt: '', components: [], diagnostics: [],
          health: { status: 'healthy' }, readiness: { status: 'ready', critical: false },
          routes: [wire],
        }));
        const route: StudioNormalizedRouteDescriptor | undefined = parsed.payload.snapshot?.routes?.[0];
        const params: string[] | undefined = route?.params;
      `,
      );
      const isolatedDeclarations = spawnSync(
        process.execPath,
        [
          resolve(packageDir, '../../node_modules/typescript/bin/tsc'),
          '--strict',
          '--noEmit',
          '--module',
          'ESNext',
          '--moduleResolution',
          'Bundler',
          '--target',
          'ES2022',
          'consumer.ts',
        ],
        { cwd: consumerRoot, encoding: 'utf8', timeout: packageCommandTimeoutMs },
      );
      expect(
        isolatedDeclarations.status,
        [isolatedDeclarations.stdout, isolatedDeclarations.stderr].filter(Boolean).join('\n'),
      ).toBe(0);

      const removedContractsSubpath = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '--eval',
          "import('@fluojs/studio/contracts').then(() => process.exit(1), () => process.exit(0));",
        ],
        { cwd: consumerRoot, encoding: 'utf8' },
      );
      expect(
        removedContractsSubpath.status,
        [removedContractsSubpath.stdout, removedContractsSubpath.stderr].filter(Boolean).join('\n'),
      ).toBe(0);
    } finally {
      rmSync(outputDirectory, { force: true, recursive: true });
    }
  }, 300_000);
});

describe('applyFilters', () => {
  it('filters by readiness and severity', () => {
    const filtered = applyFilters(snapshotFixture, {
      query: '',
      readinessStatuses: ['degraded'],
      severities: ['warning'],
    });

    expect(filtered.components.map((component: { id: string }) => component.id)).toEqual(['queue.default']);
    expect(filtered.diagnostics.map((issue: { code: string }) => issue.code)).toEqual(['QUEUE_DEPENDENCY_NOT_READY']);
  });

  it('applies query filters across component ids, kinds, and dependencies', () => {
    const filtered = applyFilters(snapshotFixture, {
      query: ' REDIS.DEFAULT ',
      readinessStatuses: [],
      severities: [],
    });

    expect(filtered.components.map((component: { id: string }) => component.id)).toEqual([
      'redis.default',
      'queue.default',
    ]);
    expect(filtered.diagnostics.map((issue: { code: string }) => issue.code)).toEqual(['QUEUE_DEPENDENCY_NOT_READY']);
  });

  it('preserves deep input state and returns distinct snapshot collections', () => {
    const source = structuredClone(snapshotFixture);
    const original = structuredClone(source);

    const filtered = applyFilters(source, {
      query: 'redis.default',
      readinessStatuses: [],
      severities: [],
    });

    expect(source).toEqual(original);
    expect(filtered).not.toBe(source);
    expect(filtered.components).not.toBe(source.components);
    expect(filtered.diagnostics).not.toBe(source.diagnostics);
  });

  it('applies query filters across diagnostic metadata and blockers', () => {
    const filteredByHint = applyFilters(snapshotFixture, {
      query: 'connectivity',
      readinessStatuses: [],
      severities: [],
    });
    const filteredByBlocker = applyFilters(snapshotFixture, {
      query: 'redis.default',
      readinessStatuses: [],
      severities: ['warning'],
    });

    expect(filteredByHint.components).toEqual([]);
    expect(filteredByHint.diagnostics.map((issue: { code: string }) => issue.code)).toEqual([
      'QUEUE_DEPENDENCY_NOT_READY',
    ]);
    expect(filteredByBlocker.diagnostics.map((issue: { componentId: string }) => issue.componentId)).toEqual([
      'queue.default',
    ]);
  });

  it('renders filtered Mermaid graphs deterministically after snapshot serialization', () => {
    const snapshotWithHiddenInternalDependency: PlatformShellSnapshot = {
      ...snapshotFixture,
      components: [
        snapshotFixture.components[0],
        snapshotFixture.components[1],
        {
          ...snapshotFixture.components[0],
          dependencies: ['queue.default', 'aws.lambda.orders'],
          id: 'api.gateway',
          kind: 'http',
          readiness: {
            critical: true,
            status: 'ready',
          },
        },
      ],
    };

    const filtered = applyFilters(snapshotWithHiddenInternalDependency, {
      query: '',
      readinessStatuses: ['ready'],
      severities: [],
    });
    const mermaid = renderMermaid(filtered);
    const serializedMermaid = renderMermaid(JSON.parse(JSON.stringify(filtered)) as PlatformShellSnapshot);
    const graphSvg = renderGraphSvg(filtered, 'api.gateway', snapshotWithHiddenInternalDependency.components);
    const summary = inspectComponentConnections(
      filtered,
      'api.gateway',
      snapshotWithHiddenInternalDependency.components,
    );

    expect(filtered.components.map((component: { id: string }) => component.id)).toEqual([
      'redis.default',
      'api.gateway',
    ]);
    expect(mermaid).toBe(serializedMermaid);
    expect(mermaid).toContain('["queue.default"]');
    expect(mermaid).toMatch(/C\d+ --> EXT_queue_default_/);
    expect(mermaid).toContain('aws.lambda.orders');
    expect(graphSvg).not.toContain('component-external">\n   <text x="');
    expect(graphSvg).not.toContain('>queue.default</text>');
    expect(graphSvg).toContain('aws.lambda.orders');
    expect(summary?.outgoing.map((component) => component.id)).toEqual(['queue.default']);
    expect(summary?.externalDependencies).toEqual(['aws.lambda.orders']);
  });

  it('keeps selected hidden internal components available to the static inspector', () => {
    const snapshotWithHiddenInternalDependency: PlatformShellSnapshot = {
      ...snapshotFixture,
      components: [
        snapshotFixture.components[0],
        snapshotFixture.components[1],
        {
          ...snapshotFixture.components[0],
          dependencies: ['queue.default'],
          id: 'api.gateway',
          kind: 'http',
          readiness: {
            critical: true,
            status: 'ready',
          },
        },
      ],
    };
    const filtered = applyFilters(snapshotWithHiddenInternalDependency, {
      query: '',
      readinessStatuses: ['ready'],
      severities: [],
    });

    const selected = selectSelectedStaticComponent({
      ...initialStudioState,
      staticReport: {
        filteredSnapshot: filtered,
        payload: { snapshot: snapshotWithHiddenInternalDependency },
        selectedComponentId: 'queue.default',
      },
    });

    expect(filtered.components.map((component: { id: string }) => component.id)).toEqual([
      'redis.default',
      'api.gateway',
    ]);
    expect(selected?.id).toBe('queue.default');
  });

  it('returns empty component and diagnostic lists when filters match nothing', () => {
    const filtered = applyFilters(snapshotFixture, {
      query: 'missing-component',
      readinessStatuses: ['ready'],
      severities: ['error'],
    });

    expect(filtered.components).toEqual([]);
    expect(filtered.diagnostics).toEqual([]);
    expect(filtered.readiness).toBe(snapshotFixture.readiness);
  });
});

describe('renderMermaid', () => {
  it('renders component nodes and dependency edges', () => {
    const output = renderMermaid(snapshotFixture);
    expect(output).toContain('graph TD');
    expect(output).toContain('queue.default');
    expect(output).toContain('  C2 --> C1');
    expect(output).toContain('degraded');
  });

  it('renders external dependency nodes from snapshot dependencies', () => {
    const output = renderMermaid({
      ...snapshotFixture,
      components: [
        {
          ...snapshotFixture.components[0],
          dependencies: ['aws.sqs.orders'],
          id: 'queue.consumer',
        },
      ],
      diagnostics: [],
    });

    const externalNodeId = output.match(/ {2}(EXT_[A-Za-z0-9_]+)\["aws\.sqs\.orders"\]/)?.[1];

    expect(externalNodeId).toBeDefined();
    expect(output).toContain(`  C1 --> ${externalNodeId}`);
  });

  it('renders an explicit empty graph placeholder for empty snapshots', () => {
    const output = renderMermaid({
      ...snapshotFixture,
      components: [],
      diagnostics: [],
    });

    expect(output).toBe('graph TD\n  EMPTY["No registered platform components"]');
  });

  it('marks not-ready components while escaping Mermaid labels', () => {
    const output = renderMermaid({
      ...snapshotFixture,
      components: [
        {
          ...snapshotFixture.components[0],
          health: {
            status: 'unhealthy',
          },
          id: 'api."gateway"',
          readiness: {
            critical: true,
            status: 'not-ready',
          },
        },
      ],
      diagnostics: [],
      health: {
        status: 'unhealthy',
      },
      readiness: {
        critical: true,
        status: 'not-ready',
      },
    });

    expect(output).toContain('api.\\"gateway\\"');
    expect(output).toContain('readiness: not-ready');
    expect(output).toContain('  class C1 notReady');
    expect(output).toContain('  classDef notReady stroke:#ef4444,stroke-width:2px');
  });

  it('escapes Mermaid label control characters without changing graph edges', () => {
    const output = renderMermaid({
      ...snapshotFixture,
      components: [
        {
          ...snapshotFixture.components[0],
          dependencies: ['cache\\primary'],
          id: 'api\\gateway\nprimary',
          kind: 'http "adapter"',
        },
      ],
      diagnostics: [],
    });

    expect(output).toContain('api\\\\gateway\\nprimary');
    expect(output).toContain('kind: http \\"adapter\\"');
    expect(output).toContain('cache\\\\primary');
    expect(output).not.toContain('api\\gateway\nprimary');
  });

  it('uses distinct external node ids when dependency names sanitize to the same base', () => {
    const output = renderMermaid({
      ...snapshotFixture,
      components: [
        {
          ...snapshotFixture.components[0],
          dependencies: ['cache.one', 'cache-one'],
          id: 'api.gateway',
        },
      ],
      diagnostics: [],
    });

    const dotNodeId = output.match(/ {2}(EXT_[A-Za-z0-9_]+)\["cache\.one"\]/)?.[1];
    const dashNodeId = output.match(/ {2}(EXT_[A-Za-z0-9_]+)\["cache-one"\]/)?.[1];

    expect(dotNodeId).toBeDefined();
    expect(dashNodeId).toBeDefined();
    expect(dotNodeId).not.toBe(dashNodeId);
    expect(output).toContain(`  C1 --> ${dotNodeId}`);
    expect(output).toContain(`  C1 --> ${dashNodeId}`);
  });
});

describe('viewer rendering helpers', () => {
  it('summarizes selected component connections for the Studio inspector', () => {
    const summary = inspectComponentConnections(snapshotFixture, 'redis.default');

    expect(summary?.component.id).toBe('redis.default');
    expect(summary?.incoming.map((component) => component.id)).toEqual(['queue.default']);
    expect(summary?.outgoing).toEqual([]);
    expect(summary?.externalDependencies).toEqual([]);
    expect(summary?.diagnostics.map((issue) => issue.code)).toEqual(['QUEUE_DEPENDENCY_NOT_READY']);
  });

  it('separates internal and external dependencies for the selected component', () => {
    const summary = inspectComponentConnections(
      {
        ...snapshotFixture,
        components: [
          snapshotFixture.components[0],
          {
            ...snapshotFixture.components[1],
            dependencies: ['redis.default', 'aws.sqs.orders'],
          },
        ],
      },
      'queue.default',
    );

    expect(summary?.outgoing.map((component) => component.id)).toEqual(['redis.default']);
    expect(summary?.externalDependencies).toEqual(['aws.sqs.orders']);
    expect(summary?.incoming).toEqual([]);
  });

  it('renders only http and https diagnostic docsUrl values as links', () => {
    expect(renderDiagnosticDocsUrl('https://fluo.dev/docs/runtime')).toContain('href="https://fluo.dev/docs/runtime"');
    expect(renderDiagnosticDocsUrl('javascript:alert(1)')).toBe(
      '<p><strong>docs:</strong> <span>javascript:alert(1)</span></p>',
    );
    expect(renderDiagnosticDocsUrl('docs/runtime')).toBe('<p><strong>docs:</strong> <span>docs/runtime</span></p>');
  });

  it('escapes diagnostic docsUrl text even when no link is rendered', () => {
    expect(renderDiagnosticDocsUrl('javascript:<script>alert(1)</script>')).toContain(
      'javascript:&lt;script&gt;alert(1)&lt;/script&gt;',
    );
    expect(renderDiagnosticDocsUrl('javascript:<script>alert(1)</script>')).not.toContain('<script>');
  });

  it('uses sanitized docsUrl rendering inside diagnostic cards', () => {
    const html = renderDiagnostics({
      ...snapshotFixture,
      diagnostics: [
        {
          code: 'UNSAFE_DOCS_URL',
          componentId: 'queue.default',
          docsUrl: 'javascript:alert(1)',
          message: 'Invalid docs URL should not be clickable.',
          severity: 'warning',
        },
      ],
    });

    expect(html).toContain('<span>javascript:alert(1)</span>');
    expect(html).not.toContain('href="javascript:alert(1)"');
  });

  it('renders browser graph edges and nodes for external dependencies', () => {
    const html = renderGraphSvg(
      {
        ...snapshotFixture,
        components: [
          {
            ...snapshotFixture.components[0],
            dependencies: ['aws.sqs.orders'],
            id: 'queue.consumer',
          },
        ],
        diagnostics: [],
      },
      undefined,
    );

    expect(html).toContain('aws.sqs.orders');
    expect(html).toContain('component-external');
    expect(html).toContain('class="edge-line"');
  });

  it('highlights selected graph neighborhoods for keyboard-friendly inspection', () => {
    const html = renderGraphSvg(snapshotFixture, 'queue.default');

    expect(html).toContain('edge-selected');
    expect(html).toContain('module-neighbor');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('role="button"');
    expect(html).toContain('aria-label="Inspect queue.default"');
  });
});
