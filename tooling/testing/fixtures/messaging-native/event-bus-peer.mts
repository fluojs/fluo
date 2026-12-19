import assert from 'node:assert/strict';
import { Module } from '@fluojs/core';
import { EventBusModule, OnEvent } from '@fluojs/event-bus';
import { RedisEventBusTransport } from '@fluojs/event-bus/redis';
import { FluoFactory } from '@fluojs/runtime';
import { redisClient } from './redis-client.mjs';
import { resources } from './support.mjs';

await resources(async defer => {
  const publisher = redisClient(Number(process.env.REDIS_PORT));
  defer('peer publisher', () => publisher.quit());
  const subscriber = redisClient(Number(process.env.REDIS_PORT));
  defer('peer subscriber', () => subscriber.quit());
  await Promise.all([publisher.connect(), subscriber.connect()]);
  const release = Promise.withResolvers<void>();
  const close = Promise.withResolvers<void>();
  class Event {
    static readonly eventKey = process.env.EVENT_CHANNEL;
    constructor(readonly value: string) {}
  }
  class Handler {
    @OnEvent(Event)
    async receive(event: Event) {
      process.send?.({ kind: 'entered', value: event.value });
      await release.promise;
      if (event.value === 'fail') {
        throw new Error('independent subscriber failure');
      }
      process.send?.({ kind: 'finished', value: event.value });
    }
  }
  @Module({
    imports: [EventBusModule.forRoot({ transport: new RedisEventBusTransport({
      publishClient: publisher, subscribeClient: subscriber,
    }) })],
    providers: [Handler],
  })
  class App {}
  const context = await FluoFactory.create(App, { logger: {
    debug() {}, log() {}, warn() {},
    error(_message: unknown, error?: unknown) {
      process.send?.({ kind: 'failed', error: error instanceof Error ? error.message : String(error) });
    },
  } });
  defer('peer context', () => context.close());
  defer('release peer handler', () => release.resolve());
  process.on('message', message => {
    if (message === 'release') {
      release.resolve();
    }
    if (message === 'close') {
      close.resolve();
    }
  });
  process.send?.({ kind: 'ready' });
  await close.promise;
  await context.close();
  assert.equal(await subscriber.ping(), 'PONG');
  process.send?.({ kind: 'closed', borrowed: 'open' });
});
process.disconnect?.();
