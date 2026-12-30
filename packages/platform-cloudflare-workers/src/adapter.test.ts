import { readFileSync } from 'node:fs';

import {
  Controller,
  type FrameworkRequest,
  type FrameworkResponse,
  Get,
  Post,
  type RequestContext,
} from '@fluojs/http';
import { defineModule, FluoFactory } from '@fluojs/runtime';
import * as runtimeWeb from '@fluojs/runtime/web';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
  CloudflareWorkerApplicationHost,
  type CloudflareWorkerExecutionContext,
  CloudflareWorkerHttpApplicationAdapter,
  type CloudflareWorkerWebSocket,
  type CloudflareWorkerWebSocketBinding,
  type CloudflareWorkerWebSocketPair,
} from './adapter.js';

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

type DocumentedRealtimeCapability = {
  readonly bindingInstallationVersion: number;
  readonly contract: string;
  readonly kind: string;
  readonly mode: string;
  readonly support: string;
  readonly version: number;
};

type DocumentedWorkerCloseOwnership = {
  readonly inFetchManagement: string;
  readonly outOfBand: string;
  readonly restart: string;
};

type DocumentedWorkerLifecycleContract = {
  readonly closeOwnership: DocumentedWorkerCloseOwnership;
  readonly realtimeCapability: DocumentedRealtimeCapability;
};

const REALTIME_CAPABILITY_DOCUMENTATION_ANCHOR = '<!-- fluo-contract: realtime-capability -->';
const lifecycleDocs = ['docs/concepts/lifecycle.md', 'docs/concepts/lifecycle.ko.md'] as const;

function isDocumentedRealtimeCapability(value: unknown): value is DocumentedRealtimeCapability {
  if (value === null || typeof value !== 'object') {
    return false;
  }

  return (
    typeof Reflect.get(value, 'bindingInstallationVersion') === 'number' &&
    typeof Reflect.get(value, 'contract') === 'string' &&
    typeof Reflect.get(value, 'kind') === 'string' &&
    typeof Reflect.get(value, 'mode') === 'string' &&
    typeof Reflect.get(value, 'support') === 'string' &&
    typeof Reflect.get(value, 'version') === 'number'
  );
}

function isDocumentedWorkerCloseOwnership(value: unknown): value is DocumentedWorkerCloseOwnership {
  if (value === null || typeof value !== 'object') {
    return false;
  }

  return (
    typeof Reflect.get(value, 'inFetchManagement') === 'string' &&
    typeof Reflect.get(value, 'outOfBand') === 'string' &&
    typeof Reflect.get(value, 'restart') === 'string'
  );
}

function readDocumentedWorkerLifecycleContract(readme: string, locale: string): DocumentedWorkerLifecycleContract {
  const anchorOffset = readme.indexOf(REALTIME_CAPABILITY_DOCUMENTATION_ANCHOR);

  if (anchorOffset === -1) {
    throw new Error(
      `${locale} is missing the ${REALTIME_CAPABILITY_DOCUMENTATION_ANCHOR} documentation contract anchor.`,
    );
  }

  const payloadStart = readme.indexOf('```json\n', anchorOffset);
  const payloadEnd = payloadStart === -1 ? -1 : readme.indexOf('\n```', payloadStart);

  if (payloadStart === -1 || payloadEnd === -1) {
    throw new Error(`${locale} realtime capability documentation contract must contain a JSON code block.`);
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(readme.slice(payloadStart + '```json\n'.length, payloadEnd));
  } catch {
    throw new Error(`${locale} realtime capability documentation contract must contain valid JSON.`);
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !('closeOwnership' in parsed) ||
    !('realtimeCapability' in parsed) ||
    !isDocumentedWorkerCloseOwnership(parsed.closeOwnership) ||
    !isDocumentedRealtimeCapability(parsed.realtimeCapability)
  ) {
    throw new Error(`${locale} realtime capability documentation contract has an invalid shape.`);
  }

  return {
    closeOwnership: parsed.closeOwnership,
    realtimeCapability: parsed.realtimeCapability,
  };
}

function runtimeWorkerLifecycleContract(): DocumentedWorkerLifecycleContract {
  const capability = CloudflareWorkerHttpApplicationAdapter.create().getRealtimeCapability();
  if (!capability.bindingInstallation) {
    throw new Error('Expected the Cloudflare Workers adapter to expose websocket binding installation.');
  }
  return {
    closeOwnership: {
      inFetchManagement: 'wait-until',
      outOfBand: 'await',
      restart: 'restartable',
    },
    realtimeCapability: {
      bindingInstallationVersion: capability.bindingInstallation.version,
      contract: capability.contract,
      kind: capability.kind,
      mode: capability.mode,
      support: capability.support,
      version: capability.version,
    },
  };
}

function createMockWorkerWebSocket(): CloudflareWorkerWebSocket {
  const listeners = {
    close: [] as Array<(event: Event) => void>,
    error: [] as Array<(event: Event) => void>,
    message: [] as Array<(event: MessageEvent<string>) => void>,
  };
  let readyState = 1;

  return {
    accept() {},
    addEventListener(type: 'close' | 'error' | 'message', listener: EventListenerOrEventListenerObject | null) {
      if (!listener) {
        return;
      }

      const callback: (event: Event) => void =
        typeof listener === 'function'
          ? (event: Event) => listener(event)
          : (event: Event) => listener.handleEvent(event);

      if (type === 'close') {
        listeners.close.push(callback);
        return;
      }

      if (type === 'error') {
        listeners.error.push(callback);
        return;
      }

      listeners.message.push(callback as (event: MessageEvent<string>) => void);
    },
    close(code?: number, reason?: string) {
      readyState = 3;
      const event = new Event('close') as Event & { code: number; reason: string };
      Object.defineProperties(event, {
        code: { value: code ?? 1000 },
        reason: { value: reason ?? '' },
      });

      for (const listener of listeners.close) {
        listener(event);
      }
    },
    get readyState() {
      return readyState;
    },
    removeEventListener() {},
    send() {},
  };
}

function createWebSocketPairStub() {
  return vi.fn<() => CloudflareWorkerWebSocketPair>(() => ({
    0: createMockWorkerWebSocket(),
    1: createMockWorkerWebSocket(),
  }));
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('@fluojs/platform-cloudflare-workers', () => {
  it('requires an execution context in the concrete adapter fetch contract', () => {
    expectTypeOf<
      Parameters<CloudflareWorkerHttpApplicationAdapter['fetch']>[2]
    >().toEqualTypeOf<CloudflareWorkerExecutionContext>();
  });

  it('rejects invalid explicit numeric adapter options during setup', () => {
    expect(() => CloudflareWorkerHttpApplicationAdapter.create({ maxBodySize: -1 })).toThrow(/maxBodySize/i);
    expect(() => CloudflareWorkerHttpApplicationAdapter.create({ maxBodySize: 1.5 })).toThrow(/maxBodySize/i);
  });

  it('keeps the machine-consumed realtime capability contract synchronized with both lifecycle documents', () => {
    const expectedDocumentationContract = runtimeWorkerLifecycleContract();

    for (const file of lifecycleDocs) {
      const markdown = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
      expect(readDocumentedWorkerLifecycleContract(markdown, file)).toEqual(expectedDocumentationContract);
    }
  });

  it.each(lifecycleDocs)('allows JSON formatting changes in %s while comparing the real capability', (locale) => {
    const original = readFileSync(new URL(`../${locale}`, import.meta.url), 'utf8');
    const contract = readDocumentedWorkerLifecycleContract(original, locale);
    const reformatted = original.replace(/```json\n[\s\S]*?\n```/u, `\`\`\`json\n${JSON.stringify(contract)}\n\`\`\``);
    expect(reformatted).not.toBe(original);

    expect(readDocumentedWorkerLifecycleContract(reformatted, locale)).toEqual(runtimeWorkerLifecycleContract());
  });

  it.each(
    lifecycleDocs.flatMap((locale) =>
      (
        [
          ['realtimeCapability', 'bindingInstallationVersion', 2],
          ['realtimeCapability', 'contract', 'socket-io'],
          ['realtimeCapability', 'kind', 'server-backed'],
          ['realtimeCapability', 'mode', 'server-upgrade'],
          ['realtimeCapability', 'support', 'unsupported'],
          ['realtimeCapability', 'version', 2],
          ['closeOwnership', 'inFetchManagement', 'await'],
          ['closeOwnership', 'outOfBand', 'fire-and-forget'],
          ['closeOwnership', 'restart', 'terminal'],
        ] as const
      ).map(([group, field, value]) => [locale, group, field, value] as const),
    ),
  )('detects independent %s %s.%s drift against the real capability', (locale, _group, field, value) => {
    const original = readFileSync(new URL(`../${locale}`, import.meta.url), 'utf8');
    const pattern = new RegExp(`"${field}"\\s*:\\s*(?:\\d+|"[^"]*")`, 'u');
    const mutated = original.replace(pattern, `"${field}": ${JSON.stringify(value)}`);
    expect(mutated).not.toBe(original);

    expect(readDocumentedWorkerLifecycleContract(mutated, String(locale))).not.toEqual(
      runtimeWorkerLifecycleContract(),
    );
  });

  it('keeps the Worker adapter runtime import path free of the HTTP root barrel', () => {
    const source = readFileSync(new URL('./adapter.ts', import.meta.url), 'utf8');

    expect(source).toContain("from '@fluojs/http/internal'");
    expect(source).toMatch(/import type \{[\s\S]*\} from '@fluojs\/http';/);
    expect(source).not.toMatch(/^import \{(?:\n(?!import ).*)*\n\} from '@fluojs\/http';/m);
  });

  it('keeps Worker bootstrap on the transport-neutral default logger', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    class AppModule {}
    defineModule(AppModule, {});

    const worker = CloudflareWorkerApplicationHost.create(AppModule);

    try {
      await worker.ready();
      expect(log).toHaveBeenCalledWith('[fluo] LOG [FluoFactory] Starting fluo application...');
      expect(log).not.toHaveBeenCalledWith(expect.stringContaining(`[fluo] ${String(process.pid)} -`));
    } finally {
      await worker.close();
    }
  });

  it('delegates Worker fetch handling to the shared web adapter core', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create({ rawBody: true });
    const dispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(204);
      },
    };
    const sharedResponse = new Response(null, { status: 202 });
    const dispatchSpy = vi.spyOn(runtimeWeb, 'startWebRequestDispatch').mockReturnValue({
      completion: Promise.resolve(),
      response: Promise.resolve(sharedResponse),
    });

    await adapter.listen(dispatcher);

    const request = new Request('https://worker.test/hooks/stripe', {
      body: JSON.stringify({ provider: 'stripe' }),
      headers: {
        'content-type': 'application/json',
      },
      method: 'POST',
    });

    const response = await adapter.fetch(request, {}, createExecutionContext());

    expect(response).toBe(sharedResponse);
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        dispatcher,
        factory: expect.objectContaining({
          materializeRequest: expect.any(Function),
        }),
        request,
      }),
    );
  });

  it('exposes a supported fetch-style raw websocket expansion contract for Worker runtimes', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const capability = adapter.getRealtimeCapability();
    const { bindingInstallation, ...contract } = capability;

    expect(contract).toEqual({
      contract: 'raw-websocket-expansion',
      kind: 'fetch-style',
      mode: 'request-upgrade',
      reason:
        'Cloudflare Workers exposes WebSocketPair isolate-local request-upgrade hosting. Use @fluojs/websockets/cloudflare-workers for the official raw websocket binding.',
      support: 'supported',
      version: 1,
    });
    expect(bindingInstallation).toEqual({
      install: expect.any(Function),
      version: 1,
    });
  });

  it('delegates websocket upgrade requests through a configured Worker websocket binding before HTTP dispatch', async () => {
    const createWebSocketPair = createWebSocketPairStub();
    const adapter = CloudflareWorkerHttpApplicationAdapter.create({
      createWebSocketPair,
    });
    const dispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(200);
      },
    };
    const bindingFetch = vi.fn<CloudflareWorkerWebSocketBinding['fetch']>(async (request, host) => {
      const upgraded = host.upgrade(request);

      expect(upgraded.serverSocket).toBeDefined();
      return upgraded.response;
    });

    installRealtimeBinding(adapter, {
      fetch: bindingFetch,
    });

    await adapter.listen(dispatcher);

    const upgradeResponse = await adapter.fetch(
      new Request('https://worker.test/chat', {
        headers: { upgrade: 'websocket' },
      }),
      {},
      createExecutionContext(),
    );
    const httpResponse = await adapter.fetch(new Request('https://worker.test/http'), {}, createExecutionContext());

    expect(upgradeResponse.status).toBe(101);
    expect(bindingFetch).toHaveBeenCalledTimes(1);
    expect(createWebSocketPair).toHaveBeenCalledTimes(1);
    expect(httpResponse.status).toBe(200);
  });

  it('keeps websocket upgrades behind the dispatcher listen boundary', async () => {
    const createWebSocketPair = createWebSocketPairStub();
    const adapter = CloudflareWorkerHttpApplicationAdapter.create({
      createWebSocketPair,
    });
    const bindingFetch = vi.fn<CloudflareWorkerWebSocketBinding['fetch']>(async (request, host) => {
      const upgraded = host.upgrade(request);

      expect(upgraded.serverSocket).toBeDefined();
      return upgraded.response;
    });

    installRealtimeBinding(adapter, {
      fetch: bindingFetch,
    });

    const response = await adapter.fetch(
      new Request('https://worker.test/chat', {
        headers: { upgrade: 'websocket' },
      }),
      {},
      createExecutionContext(),
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        message: 'Internal server error.',
      },
    });
    expect(bindingFetch).not.toHaveBeenCalled();
    expect(createWebSocketPair).not.toHaveBeenCalled();
  });

  it('keeps pre-listen HTTP requests behind the dispatcher lifecycle boundary', async () => {
    let handlerCalls = 0;

    @Controller('/guarded')
    class GuardedController {
      @Get('/')
      getGuarded() {
        handlerCalls += 1;
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [GuardedController],
    });

    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const app = await FluoFactory.create(AppModule, {
      adapter,
    });

    try {
      const response = await adapter.fetch(new Request('https://worker.test/guarded'), {}, createExecutionContext());

      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toMatchObject({
        error: {
          message: 'Internal server error.',
        },
      });
      expect(handlerCalls).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('rejects live Worker websocket binding mutations after listen starts', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create({
      createWebSocketPair: createWebSocketPairStub(),
    });
    const initialBinding = {
      fetch: vi.fn<CloudflareWorkerWebSocketBinding['fetch']>(async () => new Response(null, { status: 426 })),
    };
    const replacementBinding = {
      fetch: vi.fn<CloudflareWorkerWebSocketBinding['fetch']>(async () => new Response(null, { status: 426 })),
    };
    const installation = adapter.getRealtimeCapability().bindingInstallation;

    if (!installation) {
      throw new Error('Expected the Cloudflare Workers adapter to expose websocket binding installation.');
    }

    expect(() => installation.install({})).toThrow(
      'Cloudflare Workers websocket binding installation requires a binding with a fetch(request, host) function.',
    );
    installation.install(initialBinding);
    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(204);
      },
    });

    try {
      expect(() => installation.install(replacementBinding)).toThrow(
        'Cloudflare Workers websocket binding must be configured before listen() starts accepting Worker requests.',
      );
      expect(() => installation.install(undefined)).toThrow(
        'Cloudflare Workers websocket binding must be configured before listen() starts accepting Worker requests.',
      );
      expect(() => installation.install(initialBinding)).not.toThrow();
      expect(() => installRealtimeBinding(adapter, initialBinding)).not.toThrow();
    } finally {
      await adapter.close();
    }
  });

  it('boots a Worker application that reuses shared runtime middleware and Web request handling', async () => {
    @Controller('/webhooks')
    class WebhookController {
      @Post('/stripe')
      handle(_input: undefined, context: RequestContext) {
        return {
          path: context.request.path,
          raw: Buffer.from(context.request.rawBody ?? new Uint8Array()).toString('utf8'),
          userAgent: context.request.headers['user-agent'],
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [WebhookController],
    });

    const worker = CloudflareWorkerApplicationHost.create(AppModule, {
      cors: false,
      globalPrefix: '/api',
      rawBody: true,
    });

    try {
      const response = await worker.fetch(
        new Request('https://worker.test/api/webhooks/stripe', {
          body: JSON.stringify({ provider: 'stripe' }),
          headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest-worker',
          },
          method: 'POST',
        }),
        {},
        createExecutionContext(),
      );

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toEqual({
        path: '/api/webhooks/stripe',
        raw: '{"provider":"stripe"}',
        userAgent: 'vitest-worker',
      });
    } finally {
      await worker.close();
    }
  });

  it('forwards multipart stream strategy through managed Worker bootstrap routes', async () => {
    @Controller('/streaming-upload')
    class StreamingUploadController {
      @Post('/')
      async upload(_input: undefined, context: RequestContext) {
        const parts = context.request.body as AsyncIterable<unknown>;
        const first = await parts[Symbol.asyncIterator]().next();

        return first.done ? { streamed: false } : first.value;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [StreamingUploadController] });

    const worker = CloudflareWorkerApplicationHost.create(AppModule, {
      cors: false,
      multipart: { strategy: 'stream' },
    });

    try {
      const form = new FormData();
      form.set('title', 'Ada');
      const response = await worker.fetch(
        new Request('https://worker.test/streaming-upload', {
          body: form,
          method: 'POST',
        }),
        {},
        createExecutionContext(),
      );

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toMatchObject({
        kind: 'field',
        name: 'title',
        value: 'Ada',
      });
    } finally {
      await worker.close();
    }
  });

  it('registers request lifecycle work with executionContext.waitUntil', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const deferred = createDeferred<Response>();
    const waitUntil = vi.fn((promise: Promise<unknown>) => promise);

    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        const settled = await deferred.promise;
        response.setStatus(settled.status);
        await response.send({ ok: true });
      },
    });

    const fetchPromise = adapter.fetch(new Request('https://worker.test/lifecycle'), {}, { waitUntil });

    expect(waitUntil).toHaveBeenCalledTimes(1);

    deferred.resolve(new Response(null, { status: 200 }));
    await fetchPromise;
  });

  it('passes Worker env and execution context through the framework request boundary', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const env = { API_KEY: 'worker-secret' };
    const executionContext = createExecutionContext();

    await adapter.listen({
      async dispatch(request: FrameworkRequest, response: FrameworkResponse) {
        expect(request.cloudflare?.env).toBe(env);
        expect(request.cloudflare?.executionContext).toBe(executionContext);
        response.setStatus(200);
        await response.send({ ok: true });
      },
    });

    const response = await adapter.fetch(new Request('https://worker.test/env'), env, executionContext);

    expect(response.status).toBe(200);
    await adapter.close();
  });

  it('fetch: overlapping requests -> preserves env, context, body, metadata and abort isolation', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create({ rawBody: true });
    const entered = [createDeferred<FrameworkRequest>(), createDeferred<FrameworkRequest>()];
    const release = [createDeferred<void>(), createDeferred<void>()];
    const environments = [{ key: 'first' }, { key: 'second' }];
    const lifecycles: Array<Promise<unknown>> = [];
    const contexts = environments.map(() => ({
      waitUntil: (promise: Promise<unknown>) => {
        lifecycles.push(promise);
      },
    }));
    const aborts = [new AbortController(), new AbortController()];
    const bodies = ['{"value":"first"}', '{"value":"second"}'];
    await adapter.listen({
      async dispatch(request: FrameworkRequest, response: FrameworkResponse) {
        const index = request.path === '/first' ? 0 : 1;
        entered[index].resolve(request);
        await release[index].promise;
        response.setStatus(201 + index);
        response.setHeader('x-owner', environments[index].key);
        await response.send(request.body);
      },
    });

    const responses = bodies.map((body, index) =>
      adapter.fetch(
        new Request(`https://worker.test/${environments[index].key}?owner=${environments[index].key}`, {
          body,
          method: 'POST',
          signal: aborts[index].signal,
          headers: { 'content-type': 'application/json', 'x-owner': environments[index].key },
        }),
        environments[index],
        contexts[index],
      ),
    );
    try {
      const requests = await Promise.all(entered.map((event) => event.promise));
      for (const [index, request] of requests.entries()) {
        expect(request.cloudflare?.env).toBe(environments[index]);
        expect(request.cloudflare?.executionContext).toBe(contexts[index]);
        expect(request.body).toEqual({ value: environments[index].key });
        expect(new TextDecoder().decode(request.rawBody)).toBe(bodies[index]);
        expect(request.headers['x-owner']).toBe(environments[index].key);
        expect(request.query.owner).toBe(environments[index].key);
      }
      expect(requests[0]).not.toBe(requests[1]);
      expect(requests[0].signal).not.toBe(requests[1].signal);
      const aborted = createDeferred<void>();
      requests[0].signal?.addEventListener('abort', () => aborted.resolve(), { once: true });
      aborts[0].abort();
      await aborted.promise;
      expect(requests[1].signal?.aborted).toBe(false);

      release[1].resolve();
      const second = await responses[1];
      expect(second.status).toBe(202);
      expect(second.headers.get('x-owner')).toBe('second');
      await expect(second.json()).resolves.toEqual({ value: 'second' });
      release[0].resolve();
      await responses[0];
      await Promise.all(lifecycles);
    } finally {
      release.forEach((event) => {
        event.resolve();
      });
      await Promise.allSettled(responses);
      await adapter.close();
    }
  }, 5_000);

  it('keeps waitUntil and close drains open until streaming response bodies finish', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const waitUntilPromises: Array<Promise<unknown>> = [];
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    let closeSettled = false;
    const streamingResponse = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
          controller.enqueue(new Uint8Array([1]));
        },
      }),
      {
        headers: { 'content-type': 'text/event-stream' },
      },
    );
    const dispatchSpy = vi.spyOn(runtimeWeb, 'startWebRequestDispatch').mockReturnValue({
      completion: Promise.resolve(),
      response: Promise.resolve(streamingResponse),
    });

    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(200);
      },
    });

    const response = await adapter.fetch(
      new Request('https://worker.test/stream'),
      {},
      {
        waitUntil: (promise) => {
          waitUntilPromises.push(promise);
        },
      },
    );
    const closePromise = adapter.close().then(() => {
      closeSettled = true;
    });
    let waitUntilSettled = false;
    void waitUntilPromises[0]?.then(() => {
      waitUntilSettled = true;
    });

    await Promise.resolve();

    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(waitUntilPromises).toHaveLength(1);
    expect(waitUntilSettled).toBe(false);
    expect(closeSettled).toBe(false);

    if (!response.body) {
      throw new Error('Expected a streaming response body.');
    }

    const reader = response.body.getReader();

    await expect(reader.read()).resolves.toMatchObject({ done: false });
    expect(closeSettled).toBe(false);

    if (!streamController) {
      throw new Error('Expected the streaming response controller to be initialized.');
    }

    streamController.close();
    await expect(reader.read()).resolves.toMatchObject({ done: true });
    await waitUntilPromises[0];
    await closePromise;

    expect(waitUntilSettled).toBe(true);
    expect(closeSettled).toBe(true);
  });

  it('keeps the dispatcher until an in-flight Worker request settles during close', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const deferred = createDeferred<void>();
    const dispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        await deferred.promise;
        response.setStatus(200);
        await response.send({ ok: true });
      },
    };
    let closeSettled = false;

    await adapter.listen(dispatcher);

    const responsePromise = adapter.fetch(new Request('https://worker.test/drain'), {}, createExecutionContext());
    const closePromise = adapter.close().then(() => {
      closeSettled = true;
    });

    await Promise.resolve();

    expect(closeSettled).toBe(false);
    expect(Reflect.get(adapter, 'dispatcher')).toBe(dispatcher);

    const shutdownResponse = await adapter.fetch(
      new Request('https://worker.test/closing'),
      {},
      createExecutionContext(),
    );

    expect(shutdownResponse.status).toBe(503);
    await expect(shutdownResponse.json()).resolves.toMatchObject({
      error: {
        code: 'SERVICE_UNAVAILABLE',
      },
    });

    deferred.resolve();

    await responsePromise;
    await closePromise;

    expect(closeSettled).toBe(true);
    expect(Reflect.get(adapter, 'dispatcher')).toBeUndefined();

    const closedResponse = await adapter.fetch(new Request('https://worker.test/closed'), {}, createExecutionContext());

    expect(closedResponse.status).toBe(503);
  });

  it('rejects listen while Worker close is still draining and keeps shutdown responses stable', async () => {
    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const deferred = createDeferred<void>();
    const originalDispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        await deferred.promise;
        response.setStatus(200);
        await response.send({ ok: true });
      },
    };
    const replacementDispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(204);
      },
    };

    await adapter.listen(originalDispatcher);

    const inFlightResponse = adapter.fetch(new Request('https://worker.test/drain'), {}, createExecutionContext());

    await Promise.resolve();

    const closePromise = adapter.close();

    await expect(adapter.listen(replacementDispatcher)).rejects.toThrow(
      'Cloudflare Workers adapter cannot listen while shutdown is still draining.',
    );
    expect(Reflect.get(adapter, 'dispatcher')).toBe(originalDispatcher);

    const closingHttpResponse = await adapter.fetch(
      new Request('https://worker.test/closing'),
      {},
      createExecutionContext(),
    );

    expect(closingHttpResponse.status).toBe(503);
    await expect(closingHttpResponse.json()).resolves.toMatchObject({
      error: {
        code: 'SERVICE_UNAVAILABLE',
      },
    });

    deferred.resolve();

    await inFlightResponse;
    await closePromise;

    const closedHttpResponse = await adapter.fetch(
      new Request('https://worker.test/closed'),
      {},
      createExecutionContext(),
    );

    expect(closedHttpResponse.status).toBe(503);
    expect(Reflect.get(adapter, 'dispatcher')).toBeUndefined();

    await adapter.listen(replacementDispatcher);

    const reopenedResponse = await adapter.fetch(
      new Request('https://worker.test/reopened'),
      {},
      createExecutionContext(),
    );

    expect(reopenedResponse.status).toBe(204);
  });

  it('returns shutdown JSON instead of upgrading WebSocket requests after close', async () => {
    const createWebSocketPair = createWebSocketPairStub();
    const adapter = CloudflareWorkerHttpApplicationAdapter.create({
      createWebSocketPair,
    });
    const bindingFetch = vi.fn<CloudflareWorkerWebSocketBinding['fetch']>(async (request, host) => {
      const upgraded = host.upgrade(request);

      expect(upgraded.serverSocket).toBeDefined();
      return upgraded.response;
    });

    installRealtimeBinding(adapter, {
      fetch: bindingFetch,
    });

    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(200);
      },
    });
    await adapter.close();

    const response = await adapter.fetch(
      new Request('https://worker.test/chat', {
        headers: { upgrade: 'websocket' },
      }),
      {},
      createExecutionContext(),
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: 'SERVICE_UNAVAILABLE',
      },
    });
    expect(bindingFetch).not.toHaveBeenCalled();
    expect(createWebSocketPair).not.toHaveBeenCalled();
  });

  it('returns shutdown JSON instead of upgrading WebSocket requests while close is draining', async () => {
    const createWebSocketPair = createWebSocketPairStub();
    const adapter = CloudflareWorkerHttpApplicationAdapter.create({
      createWebSocketPair,
    });
    const deferred = createDeferred<void>();
    const bindingFetch = vi.fn<CloudflareWorkerWebSocketBinding['fetch']>(async (request, host) => {
      const upgraded = host.upgrade(request);

      expect(upgraded.serverSocket).toBeDefined();
      return upgraded.response;
    });

    installRealtimeBinding(adapter, {
      fetch: bindingFetch,
    });

    await adapter.listen({
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        await deferred.promise;
        response.setStatus(200);
        await response.send({ ok: true });
      },
    });

    const inFlightResponse = adapter.fetch(new Request('https://worker.test/drain'), {}, createExecutionContext());

    await Promise.resolve();

    const closePromise = adapter.close();
    const response = await adapter.fetch(
      new Request('https://worker.test/chat', {
        headers: { upgrade: 'websocket' },
      }),
      {},
      createExecutionContext(),
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: 'SERVICE_UNAVAILABLE',
      },
    });
    expect(bindingFetch).not.toHaveBeenCalled();
    expect(createWebSocketPair).not.toHaveBeenCalled();

    deferred.resolve();

    await inFlightResponse;
    await closePromise;
  });

  it('close: repeated calls during drain -> share the original deadline and timeout result', async () => {
    vi.useFakeTimers();

    const adapter = CloudflareWorkerHttpApplicationAdapter.create();
    const release = createDeferred<void>();
    const entered = createDeferred<void>();
    const lifecycles: Promise<unknown>[] = [];
    const closes: Promise<void>[] = [];
    const outcomes: unknown[] = [];
    let inFlightResponse: Promise<Response> | undefined;
    const observeClose = () => {
      const close = adapter.close().then(
        () => {
          outcomes.push(undefined);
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

      inFlightResponse = adapter.fetch(
        new Request('https://worker.test/slow'),
        {},
        createExecutionContext((promise) => {
          lifecycles.push(promise);
        }),
      );
      await entered.promise;

      const firstClose = observeClose();
      await vi.advanceTimersByTimeAsync(5_000);
      observeClose();
      await vi.advanceTimersByTimeAsync(4_999);

      expect(outcomes).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      await firstClose;
      expect(outcomes).toHaveLength(2);
      expect(outcomes[0]).toEqual(new Error('Cloudflare Workers adapter shutdown timeout exceeded 10000ms.'));
      expect(outcomes[1]).toBe(outcomes[0]);

      observeClose();
      await vi.advanceTimersByTimeAsync(0);
      expect(outcomes).toHaveLength(3);
      expect(outcomes[2]).toBe(outcomes[0]);
      await expect(adapter.listen({ async dispatch() {} })).rejects.toThrow(
        'Cloudflare Workers adapter cannot listen while shutdown is still draining.',
      );

      for (const headers of [new Headers(), new Headers({ upgrade: 'websocket' })]) {
        const response = await adapter.fetch(
          new Request('https://worker.test/closing', { headers }),
          {},
          createExecutionContext(),
        );
        expect(response.status).toBe(503);
        await expect(response.json()).resolves.toEqual({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Server is shutting down.',
            status: 503,
          },
        });
      }

      release.resolve();
      const response = await inFlightResponse;
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
      await Promise.all(lifecycles);

      await adapter.listen({
        async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
          response.setStatus(204);
        },
      });
      const reopened = await adapter.fetch(new Request('https://worker.test/reopened'), {}, createExecutionContext());
      expect(reopened.status).toBe(204);
    } finally {
      release.resolve();
      await inFlightResponse;
      await Promise.all(lifecycles);
      await Promise.all(closes);
      await adapter.close();
      vi.useRealTimers();
    }
  });

  it('creates a lazy Worker entrypoint that bootstraps once and reuses the bound dispatcher', async () => {
    let bootstrapCount = 0;

    class StartupProbe {
      onApplicationBootstrap() {
        bootstrapCount += 1;
      }
    }

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
      providers: [StartupProbe],
    });

    const entrypoint = CloudflareWorkerApplicationHost.create(AppModule, {
      cors: false,
    });

    try {
      const [first, second] = await Promise.all([
        entrypoint.fetch(new Request('https://worker.test/health'), {}, createExecutionContext()),
        entrypoint.fetch(new Request('https://worker.test/health'), {}, createExecutionContext()),
      ]);

      expect(bootstrapCount).toBe(1);
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      await expect(first.json()).resolves.toEqual({ ok: true });
      await expect(second.json()).resolves.toEqual({ ok: true });
    } finally {
      await entrypoint.close();
    }
  });

  it('reboots a lazy Worker entrypoint after successful close and reconstructs application singletons', async () => {
    let bootstrapCount = 0;
    let singletonConstructionCount = 0;

    class StartupProbe {
      constructor() {
        singletonConstructionCount += 1;
      }

      onApplicationBootstrap() {
        bootstrapCount += 1;
      }
    }

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
      providers: [StartupProbe],
    });

    const entrypoint = CloudflareWorkerApplicationHost.create(AppModule, {
      cors: false,
    });

    try {
      // Given a bootstrapped lazy entrypoint.
      const firstResponse = await entrypoint.fetch(
        new Request('https://worker.test/health'),
        {},
        createExecutionContext(),
      );

      // When its application closes successfully and the host dispatches another fetch.
      await entrypoint.close();
      const restartedResponse = await entrypoint.fetch(
        new Request('https://worker.test/health'),
        {},
        createExecutionContext(),
      );

      // Then the fetch succeeds through a newly bootstrapped application instance.
      expect(firstResponse.status).toBe(200);
      expect(restartedResponse.status).toBe(200);
      expect(singletonConstructionCount).toBe(2);
      expect(bootstrapCount).toBe(2);
    } finally {
      await entrypoint.close();
    }
  });

  it('reuses the first explicit environment configuration after a successful lazy-entrypoint restart', async () => {
    type WorkerEnv = {
      readonly prefix: string;
    };
    let bootstrapCount = 0;
    const configuredEnvironments: WorkerEnv[] = [];

    class StartupProbe {
      onApplicationBootstrap() {
        bootstrapCount += 1;
      }
    }

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
      providers: [StartupProbe],
    });

    const entrypoint = CloudflareWorkerApplicationHost.create<WorkerEnv>({
      fromEnv: (env) => {
        configuredEnvironments.push(env);

        return {
          options: {
            cors: false,
            globalPrefix: env.prefix,
          },
          rootModule: AppModule,
        };
      },
    });

    expectTypeOf(entrypoint.ready).parameter(0).toEqualTypeOf<WorkerEnv>();

    try {
      const firstEnvironment = { prefix: '/configured' };
      const secondEnvironment = { prefix: '/ignored-for-bootstrap' };

      const firstApplication = await entrypoint.ready(firstEnvironment);
      expect(configuredEnvironments).toEqual([firstEnvironment]);
      expect(bootstrapCount).toBe(1);

      await entrypoint.close();

      const restartedResponse = await entrypoint.fetch(
        new Request('https://worker.test/configured/health'),
        secondEnvironment,
        createExecutionContext(),
      );

      expect(restartedResponse.status).toBe(200);
      await expect(restartedResponse.json()).resolves.toEqual({ ok: true });
      const secondApplication = await entrypoint.ready(secondEnvironment);

      expect(configuredEnvironments).toEqual([firstEnvironment]);
      expect(secondApplication).not.toBe(firstApplication);
      expect(bootstrapCount).toBe(2);
    } finally {
      await entrypoint.close();
    }
  });

  it('retries failed bootstrap with the first explicit environment configuration', async () => {
    type WorkerEnv = {
      readonly prefix: string;
    };
    let bootstrapAttempts = 0;
    const configuredEnvironments: WorkerEnv[] = [];

    class StartupProbe {
      onApplicationBootstrap() {
        bootstrapAttempts += 1;
        if (bootstrapAttempts === 1) {
          throw new Error('first bootstrap failed');
        }
      }
    }

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
      providers: [StartupProbe],
    });

    const entrypoint = CloudflareWorkerApplicationHost.create<WorkerEnv>({
      fromEnv: (env) => {
        configuredEnvironments.push(env);

        return {
          options: {
            cors: false,
            globalPrefix: env.prefix,
          },
          rootModule: AppModule,
        };
      },
    });

    const firstEnvironment = { prefix: '/configured' };
    const secondEnvironment = { prefix: '/ignored-for-bootstrap' };

    try {
      await expect(entrypoint.ready(firstEnvironment)).rejects.toThrow('first bootstrap failed');

      const response = await entrypoint.fetch(
        new Request('https://worker.test/configured/health'),
        secondEnvironment,
        createExecutionContext(),
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
      expect(configuredEnvironments).toEqual([firstEnvironment]);
      expect(bootstrapAttempts).toBe(2);
    } finally {
      await entrypoint.close();
    }
  });

  it('ready: overlapping failed bootstrap -> shares failure then retries retained configuration', async () => {
    const entered = createDeferred<void>();
    const release = createDeferred<void>();
    const configured: Array<{ prefix: string }> = [];
    let attempts = 0;
    const failure = new Error('shared bootstrap failure');
    class StartupProbe {
      async onApplicationBootstrap() {
        attempts += 1;
        if (attempts === 1) {
          entered.resolve();
          await release.promise;
          throw failure;
        }
      }
    }
    class AppModule {}
    defineModule(AppModule, { providers: [StartupProbe] });
    const host = CloudflareWorkerApplicationHost.create<{ prefix: string }>({
      fromEnv: (env) => {
        configured.push(env);
        return { rootModule: AppModule, options: { globalPrefix: env.prefix } };
      },
    });
    const firstEnvironment = { prefix: '/first' };
    const first = host.ready(firstEnvironment);
    const firstFailure = expect(first).rejects.toBe(failure);
    try {
      await entered.promise;
      const second = host.ready({ prefix: '/second' });
      const secondFailure = expect(second).rejects.toBe(failure);

      release.resolve();
      await Promise.all([firstFailure, secondFailure]);

      expect(attempts).toBe(1);
      const generation = await host.ready({ prefix: '/retry' });
      expect(generation.adapter).toBeInstanceOf(CloudflareWorkerHttpApplicationAdapter);
      expect(attempts).toBe(2);
      expect(configured).toEqual([firstEnvironment]);
    } finally {
      release.resolve();
      await Promise.allSettled([first, firstFailure]);
      await host.close();
    }
  }, 5_000);

  it('does not reopen a lazy Worker entrypoint while close is draining the current application', async () => {
    let bootstrapCount = 0;
    const deferred = createDeferred<void>();

    class StartupProbe {
      onApplicationBootstrap() {
        bootstrapCount += 1;
      }
    }

    @Controller('/slow')
    class SlowController {
      @Get('/')
      async getSlow() {
        await deferred.promise;
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [SlowController],
      providers: [StartupProbe],
    });

    const entrypoint = CloudflareWorkerApplicationHost.create(AppModule, {
      cors: false,
    });

    try {
      await entrypoint.ready();

      const firstFetch = entrypoint.fetch(new Request('https://worker.test/slow'), {}, createExecutionContext());

      await Promise.resolve();

      const closePromise = entrypoint.close();
      const secondFetch = await entrypoint.fetch(new Request('https://worker.test/slow'), {}, createExecutionContext());

      expect(secondFetch.status).toBe(503);
      expect(bootstrapCount).toBe(1);

      deferred.resolve();

      const firstResponse = await firstFetch;
      await closePromise;

      expect(firstResponse.status).toBe(200);
      await expect(firstResponse.json()).resolves.toEqual({ ok: true });
      expect(bootstrapCount).toBe(1);
    } finally {
      deferred.resolve();
      await entrypoint.close();
    }
  });

  it('keeps lazy Worker entrypoint shutdown gating until timed-out close eventually settles', async () => {
    vi.useFakeTimers();

    const deferred = createDeferred<void>();
    const entered = createDeferred<void>();
    const lifecycles: Promise<unknown>[] = [];
    const closes: Promise<void>[] = [];
    const outcomes: unknown[] = [];
    let firstFetch: Promise<Response> | undefined;
    let entrypoint: CloudflareWorkerApplicationHost | undefined;

    try {
      let bootstrapCount = 0;

      class StartupProbe {
        onApplicationBootstrap() {
          bootstrapCount += 1;
        }
      }

      @Controller('/slow')
      class SlowController {
        @Get('/')
        async getSlow() {
          entered.resolve();
          await deferred.promise;
          return { ok: true };
        }
      }

      @Controller('/health')
      class HealthController {
        @Get('/')
        getHealth() {
          return { ok: true };
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        controllers: [HealthController, SlowController],
        providers: [StartupProbe],
      });

      entrypoint = CloudflareWorkerApplicationHost.create(AppModule, {
        cors: false,
      });

      await entrypoint.ready();

      firstFetch = entrypoint.fetch(
        new Request('https://worker.test/slow'),
        {},
        createExecutionContext((promise) => {
          lifecycles.push(promise);
        }),
      );
      await entered.promise;

      const host = entrypoint;
      const observeClose = () => {
        const close = host.close().then(
          () => {
            outcomes.push(undefined);
          },
          (error: unknown) => {
            outcomes.push(error);
          },
        );
        closes.push(close);
        return close;
      };
      const firstClose = observeClose();
      // Runtime cleanup reaches the adapter before its drain clock starts.
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(5_000);
      observeClose();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(outcomes).toEqual([]);

      await vi.advanceTimersByTimeAsync(1);
      await firstClose;
      expect(outcomes).toHaveLength(2);
      expect(outcomes[0]).toEqual(new Error('Cloudflare Workers adapter shutdown timeout exceeded 10000ms.'));
      expect(outcomes[1]).toBe(outcomes[0]);

      observeClose();
      await vi.advanceTimersByTimeAsync(0);
      expect(outcomes).toHaveLength(3);
      expect(outcomes[2]).toBe(outcomes[0]);

      for (const headers of [new Headers(), new Headers({ upgrade: 'websocket' })]) {
        const followUpResponse = await entrypoint.fetch(
          new Request('https://worker.test/health', { headers }),
          {},
          createExecutionContext(),
        );
        expect(followUpResponse.status).toBe(503);
        await expect(followUpResponse.json()).resolves.toMatchObject({
          error: { code: 'SERVICE_UNAVAILABLE' },
        });
      }
      expect(bootstrapCount).toBe(1);

      deferred.resolve();

      const firstResponse = await firstFetch;
      expect(firstResponse.status).toBe(200);
      await expect(firstResponse.json()).resolves.toEqual({ ok: true });
      await Promise.all(lifecycles);

      await entrypoint.ready();
      expect(bootstrapCount).toBe(2);

      const recoveredResponse = await entrypoint.fetch(
        new Request('https://worker.test/health'),
        {},
        createExecutionContext(),
      );

      expect(recoveredResponse.status).toBe(200);
      await expect(recoveredResponse.json()).resolves.toEqual({ ok: true });
    } finally {
      deferred.resolve();
      await firstFetch;
      await Promise.all(lifecycles);
      await Promise.all(closes);
      await entrypoint?.close();
      vi.useRealTimers();
    }
  });
});

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}
