import { Module } from '@fluojs/core';
import { Controller, type Converter, Get, type Middleware, type RequestContext } from '@fluojs/http';
import { FluoFactory } from '@fluojs/runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { withCleanup } from '../../../tooling/testing/with-cleanup.js';
import { Test } from './module.js';

@Controller('/principal')
class PrincipalController {
  @Get('/')
  read(_: undefined, context: RequestContext) {
    return context.principal;
  }
}

@Module({ controllers: [PrincipalController] })
class AppModule {}

describe('Test.createApp', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('forwards bootstrap options and runs request-context middleware before caller middleware in order', async () => {
    const create = vi.spyOn(FluoFactory, 'create');
    const converter: Converter = {
      convert(value) {
        return value;
      },
    };
    const observations: unknown[] = [];
    const first: Middleware = {
      async handle(context, next) {
        observations.push(['first', context.requestContext.principal]);
        await next();
      },
    };
    const second: Middleware = {
      async handle(context, next) {
        observations.push(['second', context.requestContext.principal]);
        await next();
      },
    };
    const principal = { subject: 'user-1', roles: ['admin'], claims: { tenant: 'test' } };
    const app = await Test.createApp({
      rootModule: AppModule,
      converters: [converter],
      diagnostics: { timing: true },
      middleware: [first, second],
    });
    const runtimeApp = await create.mock.results[0].value;
    const close = vi.spyOn(runtimeApp, 'close');

    await withCleanup(async (defer) => {
      defer(() => app.close());

      expect(create).toHaveBeenCalledTimes(1);
      const [rootModule, options] = create.mock.calls[0];
      expect(rootModule).toBe(AppModule);
      expect(options?.converters).toHaveLength(1);
      expect(options?.converters?.[0]).toBe(converter);
      expect(options?.diagnostics).toEqual({ timing: true });
      expect(options?.middleware).toHaveLength(3);
      expect(options?.middleware?.[1]).toBe(first);
      expect(options?.middleware?.[2]).toBe(second);

      const response = await app.request('GET', '/principal').principal(principal).send();

      expect(response.status).toBe(200);
      expect(response.body).toEqual(principal);
      expect(observations).toEqual([
        ['first', principal],
        ['second', principal],
      ]);
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('preserves operation failure identity with cleanup failure=%s', async (cleanupFails) => {
    const create = vi.spyOn(FluoFactory, 'create');
    const app = await Test.createApp({ rootModule: AppModule });
    const runtimeApp = await create.mock.results[0].value;
    const originalClose = runtimeApp.close.bind(runtimeApp);
    const close = vi.spyOn(runtimeApp, 'close');
    const operationFailure = new Error('operation failed');
    const cleanupFailure = new Error('cleanup failed');
    if (cleanupFails) {
      close.mockImplementation(async () => {
        await originalClose();
        throw cleanupFailure;
      });
    }

    const outcome = withCleanup(async (defer) => {
      defer(() => app.close());
      throw operationFailure;
    });
    if (cleanupFails) {
      await expect(outcome).rejects.toBeInstanceOf(AggregateError);
      await expect(outcome).rejects.toMatchObject({ errors: [operationFailure, cleanupFailure] });
      try {
        await outcome;
      } catch (error) {
        expect((error as AggregateError).errors[0]).toBe(operationFailure);
        expect((error as AggregateError).errors[1]).toBe(cleanupFailure);
      }
    } else {
      await expect(outcome).rejects.toBe(operationFailure);
    }
    expect(close).toHaveBeenCalledTimes(1);
  });
});
