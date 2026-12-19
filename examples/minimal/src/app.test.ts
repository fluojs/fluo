import { describe, expect, it, vi } from 'vitest';

import { Test } from '@fluojs/testing';

import { withCleanup } from '../../../tooling/testing/with-cleanup.js';
import { AppModule } from './app';
import { HelloService } from './hello.service';
import { HelloController } from './hello.controller';

describe('HelloService', () => {
  it('returns a greeting message', () => {
    const service = new HelloService();
    expect(service.greet('fluo')).toEqual({ message: 'Hello, fluo!' });
  });
});

describe('HelloController', () => {
  it('delegates to HelloService', () => {
    const fakeService = { greet: vi.fn(() => ({ message: 'Hello, World!' })) };
    const controller = new HelloController(fakeService as HelloService);
    expect(controller.greet()).toEqual({ message: 'Hello, World!' });
    expect(fakeService.greet).toHaveBeenCalledTimes(1);
    expect(fakeService.greet).toHaveBeenCalledWith('World');
  });
});

describe('AppModule e2e', () => {
  it('serves all routes through Test.createApp request helpers', async () => {
    const app = await Test.createApp({ rootModule: AppModule });
    await withCleanup(async (defer) => {
      defer(() => app.close());
      await expect(app.request('GET', '/health').send()).resolves.toMatchObject({
        body: { status: 'ok' },
        status: 200,
      });
      await expect(app.request('GET', '/ready').send()).resolves.toMatchObject({
        body: { status: 'ready' },
        status: 200,
      });
      await expect(app.request('GET', '/hello/').send()).resolves.toMatchObject({
        body: { message: 'Hello, World!' },
        status: 200,
      });
    });
  });
});
