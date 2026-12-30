import { Controller, Get, type RequestContext } from '@fluojs/http';
import { defineModule, FluoFactory } from '@fluojs/runtime';
import { expect, it } from 'vitest';
import { type CloudflareWorkerExecutionContext, CloudflareWorkerHttpApplicationAdapter } from './adapter.js';

it('preserves each Worker context through overlapping controller requests', async () => {
  const signals = new EventTarget();
  const release = new Promise<void>((resolve) => {
    signals.addEventListener('release', () => resolve(), { once: true });
  });
  const entered = new Set<string>();
  const observed = new Map<string, RequestContext['request']['cloudflare']>();
  const lifecycles: Promise<unknown>[] = [];
  const requests = ['/context/first', '/context/second'].map((path) => {
    const executionContext: CloudflareWorkerExecutionContext = {
      waitUntil(pending) {
        lifecycles.push(pending);
      },
    };

    return { env: { path }, executionContext, path, request: new Request(`https://worker.test${path}`) };
  });

  @Controller('/context')
  class ContextController {
    @Get('/:id')
    async getContext(_input: undefined, { request }: RequestContext) {
      entered.add(request.path);
      if (entered.size === requests.length) {
        signals.dispatchEvent(new Event('both-entered'));
      }

      await release;
      observed.set(request.path, request.cloudflare);
      return { id: request.params.id };
    }
  }

  class AppModule {}
  defineModule(AppModule, { controllers: [ContextController] });
  const adapter = CloudflareWorkerHttpApplicationAdapter.create();
  const app = await FluoFactory.create(AppModule, { adapter });
  const responses: Promise<{ status: number; body: unknown }>[] = [];
  let entryTimeout: ReturnType<typeof setTimeout> | undefined;

  try {
    await app.listen();
    const bothEntered = new Promise<void>((resolve, reject) => {
      entryTimeout = setTimeout(() => reject(new Error('Both Worker controllers must enter before release.')), 2_000);
      signals.addEventListener('both-entered', () => resolve(), { once: true });
    });
    for (const { env, executionContext, request } of requests) {
      responses.push(
        adapter.fetch(request, env, executionContext).then(async (response) => ({
          status: response.status,
          body: await response.json(),
        })),
      );
    }

    const responseResults = Promise.all(responses);
    await Promise.race([
      bothEntered,
      responseResults.then(() => {
        throw new Error('Worker responses completed before both controllers entered.');
      }),
    ]);
    signals.dispatchEvent(new Event('release'));
    expect(await responseResults).toEqual([
      { status: 200, body: { id: 'first' } },
      { status: 200, body: { id: 'second' } },
    ]);
    for (const { env, executionContext, path } of requests) {
      expect(observed.get(path)?.env, `${path} env`).toBe(env);
      expect(observed.get(path)?.executionContext, `${path} executionContext`).toBe(executionContext);
    }
    expect(lifecycles).toHaveLength(2);
    await Promise.all(lifecycles);
  } finally {
    clearTimeout(entryTimeout);
    signals.dispatchEvent(new Event('release'));
    try {
      await Promise.allSettled(responses);
      await Promise.allSettled(lifecycles);
    } finally {
      await app.close();
    }
  }
});
