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
        () => {
          outcomes.push('closed');
        },
        (error: unknown) => {
          outcomes.push(error);
        },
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
      fetch = adapter.fetch(
        new Request('https://worker.test/slow'),
        {},
        createExecutionContext((promise) => {
          lifecycles.push(promise);
        }),
      );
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

      const fetch = adapter.fetch(
        new Request('https://worker.test/early'),
        {},
        createExecutionContext((promise) => {
          registered.resolve(promise);
          void promise.then(() => {
            lifecycleSettled = true;
          });
        }),
      );
      try {
        await responseSent.promise;
        const response = await fetch;
        await expect(response.text()).resolves.toBe('data: {"ok":true}\n\n');
        const close = adapter.close().then(() => {
          closeSettled = true;
        });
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
      /import \{\s*createFetchStyleHttpAdapterRealtimeCapability,?\s*\} from '@fluojs\/http\/internal';/s,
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

    expect(() => installRealtimeBinding(adapter, replacementBinding)).toThrow(WEBSOCKET_RECONFIGURATION_MESSAGE);
    expect(() => installRealtimeBinding(adapter, undefined)).toThrow(WEBSOCKET_RECONFIGURATION_MESSAGE);
    expect(() => installRealtimeBinding(adapter, initialBinding)).not.toThrow();
  });

  it.each(['text/event-stream', 'text/event-stream; charset=utf-8', 'TeXt/EVeNt-StReAm \t; charset=utf-8'])(
    'fetch: %s SSE -> preserves response and cancel reason while draining',
    async (contentType) => {
      const adapter = CloudflareWorkerHttpApplicationAdapter.create();
      const dispatcherCompleted = createDeferred<void>();
      const waitUntilPromises: Array<Promise<unknown>> = [];
      const payload = new TextEncoder().encode('data: {"ok":true}\n\n');
      let cancelReason: unknown;
      let closeSettled = false;
      const streamingResponse = new Response(
        new ReadableStream<Uint8Array>({
          cancel(reason) {
            cancelReason = reason;
          },
          start(controller) {
            controller.enqueue(payload);
          },
        }),
        {
          headers: { 'content-type': contentType, 'x-stream-id': 'worker-sse' },
          status: 202,
          statusText: 'Accepted',
        },
      );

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
        createExecutionContext((promise) => {
          waitUntilPromises.push(promise);
        }),
      );
      const closePromise = adapter.close().then(() => {
        closeSettled = true;
      });

      if (!response.body) {
        throw new Error('Expected an SSE response body.');
      }

      const reader = response.body.getReader();
      try {
        expect(response).not.toBe(streamingResponse);
        expect(response.status).toBe(202);
        expect(response.statusText).toBe('Accepted');
        expect(response.headers.get('content-type')).toBe(contentType);
        expect(response.headers.get('x-stream-id')).toBe('worker-sse');
        await expect(reader.read()).resolves.toEqual({ done: false, value: payload });
        expect(closeSettled).toBe(false);

        await reader.cancel('client-disconnected');
        expect(closeSettled).toBe(false);
        expect(cancelReason).toBe('client-disconnected');
      } finally {
        dispatcherCompleted.resolve();
        await reader.cancel();
        reader.releaseLock();
        await waitUntilPromises[0];
        await closePromise;
      }
      expect(closeSettled).toBe(true);
    },
  );

  it.each([
    { bodyless: false, contentType: 'application/json; profile="text/event-stream"' },
    { bodyless: false, contentType: 'text/event-streamish' },
    { bodyless: false, contentType: undefined },
    { bodyless: true, contentType: 'text/event-stream' },
  ])(
    'fetch: non-SSE ($contentType, bodyless=$bodyless) -> drains without touching the original body',
    async ({ bodyless, contentType }) => {
      const adapter = CloudflareWorkerHttpApplicationAdapter.create();
      const waitUntil = vi.fn<CloudflareWorkerExecutionContext['waitUntil']>();
      const payload = '{"ok":true}';
      const body = bodyless
        ? null
        : new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(payload));
              controller.close();
            },
          });
      const original = new Response(body, {
        headers: contentType === undefined ? undefined : { 'content-type': contentType },
        status: bodyless ? 204 : 200,
      });
      vi.spyOn(runtimeWeb, 'startWebRequestDispatch').mockReturnValue({
        completion: Promise.resolve(),
        response: Promise.resolve(original),
      });
      await adapter.listen({ async dispatch() {} });

      const response = await adapter.fetch(new Request('https://worker.test/non-sse'), {}, { waitUntil });
      try {
        expect(response).toBe(original);
        expect(body?.locked ?? false).toBe(false);
        expect(waitUntil).toHaveBeenCalledTimes(1);
        await waitUntil.mock.calls[0]?.[0];
        await adapter.close();
        await expect(response.text()).resolves.toBe(bodyless ? '' : payload);
      } finally {
        if (!response.bodyUsed) {
          await response.body?.cancel();
        }
        await adapter.close();
      }
    },
  );

  it('fetch: SSE body locked by another reader -> fails acquisition without canceling or unlocking it', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const streamingResponse = new Response(body, {
      headers: { 'content-type': 'text/event-stream' },
    });
    const reader = body.getReader();
    const waitUntil = vi.fn<CloudflareWorkerExecutionContext['waitUntil']>();
    vi.spyOn(runtimeWeb, 'startWebRequestDispatch').mockReturnValue({
      completion: Promise.resolve(),
      response: Promise.resolve(streamingResponse),
    });
    await adapter.listen({ async dispatch() {} });

    try {
      await expect(
        adapter.fetch(new Request('https://worker.test/sse-reader-failure'), {}, { waitUntil }),
      ).rejects.toBeInstanceOf(TypeError);
      expect(body.locked).toBe(true);
      expect(cancel).not.toHaveBeenCalled();
      expect(waitUntil).toHaveBeenCalledTimes(1);
      await waitUntil.mock.calls[0]?.[0];
      await adapter.close();
    } finally {
      await reader.cancel();
      reader.releaseLock();
      await adapter.close();
    }
  });

  it('fetch: SSE wrapper stream construction fails -> cancels the real producer without releasing a separate dispatch', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const failure = new Error('tracked stream construction failed');
    const producerClosed = vi.fn();
    const finishProducer = createDeferred<void>();
    const finishOtherDispatch = createDeferred<void>();
    const sseWaitUntil = vi.fn<CloudflareWorkerExecutionContext['waitUntil']>();
    let otherLifecycleSettled = false;
    let originalBody: ReadableStream<Uint8Array> | undefined;
    await adapter.listen({
      async dispatch(request, response) {
        if (request.path === '/other') {
          response.setHeader('Content-Type', 'text/plain');
          response.stream?.close();
          await finishOtherDispatch.promise;
          return;
        }

        const stream = response.stream;
        if (!stream?.onClose) {
          throw new Error('Expected a Web response stream with close notification.');
        }
        stream.onClose(() => {
          producerClosed();
          finishProducer.resolve();
        });
        response.setHeader('Content-Type', 'text/event-stream');
        stream.write('data: active\n\n');
        if (!(response.raw instanceof Response) || !response.raw.body) {
          throw new Error('Expected the native SSE response body.');
        }
        const body = response.raw.body;
        originalBody = body;
        const getReader = body.getReader.bind(body);
        vi.spyOn(body, 'getReader').mockImplementationOnce(() => {
          const reader = getReader();
          const NativeReadableStream = ReadableStream;
          vi.stubGlobal(
            'ReadableStream',
            new Proxy(NativeReadableStream, {
              construct() {
                vi.stubGlobal('ReadableStream', NativeReadableStream);
                throw failure;
              },
            }),
          );
          return reader;
        });
        await finishProducer.promise;
        stream.close();
      },
    });
    const other = await adapter.fetch(
      new Request('https://worker.test/other'),
      {},
      createExecutionContext((promise) => {
        void promise.then(() => {
          otherLifecycleSettled = true;
        });
      }),
    );

    try {
      const close = vi.fn();
      await expect(
        adapter.fetch(new Request('https://worker.test/sse-stream-failure'), {}, { waitUntil: sseWaitUntil }),
      ).rejects.toBe(failure);
      const closing = adapter.close().then(close);
      expect(producerClosed).toHaveBeenCalledTimes(1);
      expect(originalBody?.locked).toBe(false);
      expect(sseWaitUntil).toHaveBeenCalledTimes(1);
      await sseWaitUntil.mock.calls[0]?.[0];

      await expect(adapter.listen({ async dispatch() {} })).rejects.toThrow(/still draining/);
      expect(otherLifecycleSettled).toBe(false);
      expect(close).not.toHaveBeenCalled();
      finishOtherDispatch.resolve();
      await closing;
      expect(otherLifecycleSettled).toBe(true);
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      finishProducer.resolve();
      finishOtherDispatch.resolve();
      await other.text();
      await adapter.close();
    }
  });

  it('fetch: tracked SSE Response construction fails -> unlocks and drains before the producer cancel rejects', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const failure = new Error('tracked Response construction failed');
    const cancellation = createDeferred<void>();
    const cancel = vi.fn(() => cancellation.promise);
    const body = new ReadableStream<Uint8Array>({ cancel });
    const original = new Response(body, {
      headers: { 'content-type': 'text/event-stream' },
    });
    const waitUntil = vi.fn<CloudflareWorkerExecutionContext['waitUntil']>();
    vi.spyOn(runtimeWeb, 'startWebRequestDispatch').mockReturnValue({
      completion: Promise.resolve(),
      response: Promise.resolve(original),
    });
    vi.stubGlobal(
      'Response',
      new Proxy(Response, {
        construct(target, args, newTarget) {
          if (args[1] === original) {
            throw failure;
          }
          return Reflect.construct(target, args, newTarget);
        },
      }),
    );
    await adapter.listen({ async dispatch() {} });

    try {
      await expect(
        adapter.fetch(new Request('https://worker.test/sse-response-failure'), {}, { waitUntil }),
      ).rejects.toBe(failure);
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(body.locked).toBe(false);
      expect(waitUntil).toHaveBeenCalledTimes(1);
      await waitUntil.mock.calls[0]?.[0];
      await adapter.close();
    } finally {
      if (cancel.mock.calls.length > 0) {
        cancellation.reject(new Error('producer cancellation failed'));
      }
      await adapter.close();
    }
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
      createExecutionContext((promise) => {
        waitUntilPromises.push(promise);
      }),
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
