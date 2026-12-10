import { readFileSync } from 'node:fs';

import type { FrameworkRequest, FrameworkResponse } from '@fluojs/http';
import * as runtimeWeb from '@fluojs/runtime/web';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type CloudflareWorkerExecutionContext,
  CloudflareWorkerHttpApplicationAdapter,
  type CloudflareWorkerWebSocket,
  type CloudflareWorkerWebSocketBinding,
  type CloudflareWorkerWebSocketPair,
} from './adapter.js';

const WEBSOCKET_RECONFIGURATION_MESSAGE =
  'Cloudflare Workers websocket binding must be configured before listen() starts accepting Worker requests.';

function installRealtimeBinding(
  adapter: CloudflareWorkerHttpApplicationAdapter,
  binding: CloudflareWorkerWebSocketBinding | undefined,
): void {
  adapter.getRealtimeCapability().bindingInstallation?.install(binding);
}

function createExecutionContext(
  waitUntil: (promise: Promise<unknown>) => void = () => undefined,
): CloudflareWorkerExecutionContext {
  return { waitUntil };
}

function createMockWorkerWebSocket(): CloudflareWorkerWebSocket {
  const eventTarget = new EventTarget();
  let readyState = 1;

  return {
    accept() {},
    addEventListener(
      type: 'close' | 'error' | 'message',
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) {
      eventTarget.addEventListener(type, listener, options);
    },
    close() {
      readyState = 3;
      eventTarget.dispatchEvent(new Event('close'));
    },
    get readyState() {
      return readyState;
    },
    removeEventListener(
      type: 'close' | 'error' | 'message',
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ) {
      eventTarget.removeEventListener(type, listener, options);
    },
    send() {},
  };
}

function createWebSocketPairStub() {
  return vi.fn<() => CloudflareWorkerWebSocketPair>(() => ({
    0: createMockWorkerWebSocket(),
    1: createMockWorkerWebSocket(),
  }));
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('@fluojs/platform-cloudflare-workers lifecycle regressions', () => {
  it('close: overlapping calls with a timely request -> both drain successfully and clear the deadline', async () => {
    vi.useFakeTimers();

    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const release = createDeferred<void>();
    const entered = createDeferred<void>();
    const lifecycles: Promise<unknown>[] = [];
    const closes: Promise<void>[] = [];
    const outcomes: unknown[] = [];
    let fetch: Promise<Response> | undefined;
    const observeClose = () => {
      const close = adapter.close().then(
        () => { outcomes.push('closed'); },
        (error: unknown) => { outcomes.push(error); },
      );
      closes.push(close);
      return close;
    };
    try {
      await adapter.listen({
        async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
          entered.resolve();
          await release.promise;
          response.setStatus(200);
          await response.send({ ok: true });
        },
      });
      fetch = adapter.fetch(new Request('https://worker.test/slow'), {}, createExecutionContext(
        (promise) => { lifecycles.push(promise); },
      ));
      await entered.promise;

      observeClose();
      await vi.advanceTimersByTimeAsync(5_000);
      observeClose();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(outcomes).toEqual([]);
      release.resolve();
      const response = await fetch;
      await Promise.all(lifecycles);
      await Promise.all(closes);

      expect(response.status).toBe(200);
      expect(outcomes).toEqual(['closed', 'closed']);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      release.resolve();
      await fetch;
      await Promise.all(lifecycles);
      await Promise.all(closes);
      await adapter.close();
      vi.useRealTimers();
    }
  });

  for (const terminal of ['fulfilled', 'rejected'] as const) {
    it(`fetch: SSE EOF before ${terminal} dispatch -> retains waitUntil and close until dispatch settles`, async () => {
      const adapter = CloudflareWorkerHttpApplicationAdapter.create();
      const release = createDeferred<void>();
      const responseSent = createDeferred<void>();
      const registered = createDeferred<Promise<unknown>>();
      let lifecycleSettled = false;
      let closeSettled = false;
      await adapter.listen({
        async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
          response.setHeader('Content-Type', 'text/event-stream');
          const stream = response.stream;
          if (!stream) {
            throw new Error('Expected the Web response stream.');
          }
          stream.write('data: {"ok":true}\n\n');
          stream.close();
          responseSent.resolve();
          await release.promise;
          if (terminal === 'rejected') {
            throw new Error('dispatch failed after response');
          }
        },
      });

      const fetch = adapter.fetch(new Request('https://worker.test/early'), {}, createExecutionContext(
        (promise) => { registered.resolve(promise); void promise.then(() => { lifecycleSettled = true; }); },
      ));
      try {
        await responseSent.promise;
        const response = await fetch;
        await expect(response.text()).resolves.toBe('data: {"ok":true}\n\n');
        const close = adapter.close().then(() => { closeSettled = true; });
        // This public rejection observes the still-active drain, without polling or a sleep.
        await expect(adapter.listen({ async dispatch() {} })).rejects.toThrow(/still draining/);
        expect(lifecycleSettled).toBe(false);
        expect(closeSettled).toBe(false);
        release.resolve();
        await registered.promise;
        await close;
        expect(lifecycleSettled).toBe(true);
        expect(closeSettled).toBe(true);
      } finally {
        release.resolve();
        const response = await fetch;
        if (!response.bodyUsed) {
          await response.body?.cancel();
        }
        await adapter.close();
      }
    }, 5_000);
  }

  it('keeps public Worker seam declarations on public package barrels while runtime values use internal seams', () => {
    const source = readFileSync(new URL('./adapter.ts', import.meta.url), 'utf8');

    expect(source).toMatch(
      /import \{\s*createFetchStyleHttpAdapterRealtimeCapability,\s*\} from '@fluojs\/http\/internal';/s,
    );
    expect(source).toMatch(
      /import type \{[\s\S]*Dispatcher,[\s\S]*HttpApplicationAdapter,[\s\S]*\} from '@fluojs\/http';/,
    );
    expect(source).not.toMatch(/type Dispatcher,[\s\S]*from '@fluojs\/http\/internal'/);
    expect(source).not.toContain('BootstrapHttpAdapterApplicationOptions');
    expect(source).not.toContain("from '@fluojs/runtime/internal/request-response-factory'");
  });

  it('rejects Worker websocket binding reconfiguration after the listen boundary even after close', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create({
      createWebSocketPair: createWebSocketPairStub(),
    });
    const initialBinding = {
      fetch: vi.fn<CloudflareWorkerWebSocketBinding['fetch']>(async () => new Response(null, { status: 426 })),
    };
    const replacementBinding = {
      fetch: vi.fn<CloudflareWorkerWebSocketBinding['fetch']>(async () => new Response(null, { status: 426 })),
    };

    installRealtimeBinding(adapter, initialBinding);
    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(204);
      },
    });
    await adapter.close();

    expect(() => installRealtimeBinding(adapter, replacementBinding)).toThrow(
      WEBSOCKET_RECONFIGURATION_MESSAGE,
    );
    expect(() => installRealtimeBinding(adapter, undefined)).toThrow(WEBSOCKET_RECONFIGURATION_MESSAGE);
    expect(() => installRealtimeBinding(adapter, initialBinding)).not.toThrow();
  });

  it('releases waitUntil and close drains when an SSE response body is canceled', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const dispatcherCompleted = createDeferred<void>();
    const waitUntilPromises: Array<Promise<unknown>> = [];
    let cancelReason: unknown;
    let closeSettled = false;
    const streamingResponse = new Response(new ReadableStream<Uint8Array>({
      cancel(reason) {
        cancelReason = reason;
      },
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
      },
    }), {
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    });

    vi.spyOn(runtimeWeb, 'startWebRequestDispatch').mockReturnValue({
      completion: dispatcherCompleted.promise,
      response: Promise.resolve(streamingResponse),
    });
    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(200);
      },
    });

    const response = await adapter.fetch(
      new Request('https://worker.test/sse'),
      {},
      createExecutionContext((promise) => { waitUntilPromises.push(promise); }),
    );
    const closePromise = adapter.close().then(() => {
      closeSettled = true;
    });

    if (!response.body) {
      throw new Error('Expected an SSE response body.');
    }

    const reader = response.body.getReader();
    await expect(reader.read()).resolves.toMatchObject({ done: false });
    expect(closeSettled).toBe(false);

    await reader.cancel('client-disconnected');
    await Promise.resolve();

    expect(closeSettled).toBe(false);

    dispatcherCompleted.resolve();
    await waitUntilPromises[0];
    await closePromise;

    expect(cancelReason).toBe('client-disconnected');
    expect(closeSettled).toBe(true);
  });

  it('releases the close drain when SSE reader acquisition fails synchronously', async () => {
    vi.useFakeTimers();

    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const streamingResponse = new Response(new ReadableStream<Uint8Array>(), {
      headers: { 'content-type': 'text/event-stream' },
    });
    const responseBody = streamingResponse.body;

    if (!responseBody) {
      throw new Error('Expected an SSE response body.');
    }

    vi.spyOn(responseBody, 'getReader').mockImplementation(() => {
      throw new Error('reader acquisition failed');
    });
    vi.spyOn(runtimeWeb, 'startWebRequestDispatch').mockReturnValue({
      completion: Promise.resolve(),
      response: Promise.resolve(streamingResponse),
    });
    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(200);
      },
    });

    await expect(adapter.fetch(
      new Request('https://worker.test/sse-reader-failure'),
      {},
      createExecutionContext(),
    )).rejects.toThrow('reader acquisition failed');

    const closeAssertion = expect(adapter.close()).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(10_000);
    await closeAssertion;
  });

  it('releases the close drain when tracked SSE stream construction fails synchronously', async () => {
    vi.useFakeTimers();

    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const streamingResponse = new Response(new ReadableStream<Uint8Array>(), {
      headers: { 'content-type': 'text/event-stream' },
    });

    vi.spyOn(runtimeWeb, 'startWebRequestDispatch').mockReturnValue({
      completion: Promise.resolve(),
      response: Promise.resolve(streamingResponse),
    });
    vi.stubGlobal('ReadableStream', class {
      constructor() {
        throw new Error('tracked stream construction failed');
      }
    });
    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(200);
      },
    });

    await expect(adapter.fetch(
      new Request('https://worker.test/sse-stream-failure'),
      {},
      createExecutionContext(),
    )).rejects.toThrow('tracked stream construction failed');

    const closeAssertion = expect(adapter.close()).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(10_000);
    await closeAssertion;
  });

  it('clears fake shutdown timeout handles when the close drain settles before timeout', async () => {
    vi.useFakeTimers();

    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const deferred = createDeferred<void>();

    try {
      await adapter.listen({
        async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
          await deferred.promise;
          response.setStatus(204);
        },
      });

      const responsePromise = adapter.fetch(new Request('https://worker.test/drain'), {}, createExecutionContext());
      await Promise.resolve();
      const closePromise = adapter.close();

      deferred.resolve();

      await responsePromise;
      await closePromise;

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      deferred.resolve();
      await adapter.close();
      vi.useRealTimers();
    }
  });

  it('keeps waitUntil and close draining until an upgraded server websocket closes', async () => {
    const createWebSocketPair = createWebSocketPairStub();
    const adapter = CloudflareWorkerHttpApplicationAdapter.create({ createWebSocketPair });
    const upgradeDeferred = createDeferred<void>();
    const waitUntilPromises: Array<Promise<unknown>> = [];
    let serverSocket: CloudflareWorkerWebSocket | undefined;
    let closeSettled = false;
    const bindingFetch = vi.fn<CloudflareWorkerWebSocketBinding['fetch']>(async (request, host) => {
      const upgraded = host.upgrade(request);
      serverSocket = upgraded.serverSocket;
      await upgradeDeferred.promise;
      return upgraded.response;
    });

    installRealtimeBinding(adapter, { fetch: bindingFetch });
    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(200);
      },
    });

    const upgradePromise = adapter.fetch(
      new Request('https://worker.test/chat', { headers: { upgrade: 'websocket' } }),
      {},
      createExecutionContext((promise) => { waitUntilPromises.push(promise); }),
    );
    await Promise.resolve();

    const closePromise = adapter.close().then(() => {
      closeSettled = true;
    });
    await Promise.resolve();

    const concurrentUpgrade = await adapter.fetch(
      new Request('https://worker.test/chat', { headers: { upgrade: 'websocket' } }),
      {},
      createExecutionContext(),
    );

    expect(concurrentUpgrade.status).toBe(503);
    expect(closeSettled).toBe(false);
    expect(bindingFetch).toHaveBeenCalledTimes(1);
    expect(createWebSocketPair).toHaveBeenCalledTimes(1);

    upgradeDeferred.resolve();

    await expect(upgradePromise).resolves.toHaveProperty('status', 101);
    let waitUntilSettled = false;
    void waitUntilPromises[0]?.then(() => {
      waitUntilSettled = true;
    });
    await Promise.resolve();

    expect(waitUntilPromises).toHaveLength(1);
    expect(waitUntilSettled).toBe(false);
    expect(closeSettled).toBe(false);

    if (!serverSocket) {
      throw new Error('Expected an upgraded server websocket.');
    }

    serverSocket.close();
    await waitUntilPromises[0];
    await closePromise;
    expect(waitUntilSettled).toBe(true);
    expect(closeSettled).toBe(true);
  });
});
