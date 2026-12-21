import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { Module } from '@fluojs/core';
import { EventBusModule, EventBusService } from '@fluojs/event-bus';
import { RedisEventBusTransport } from '@fluojs/event-bus/redis';
import { FluoFactory } from '@fluojs/runtime';
import { redisClient } from './redis-client.mjs';
import { observe, resources, within } from './support.mjs';

export async function eventBus() {
  for (const input of ['success', 'fail']) {
    await roundtrip(input);
  }
}

async function roundtrip(input: string) {
  await resources(async defer => {
    const channel = `native-event-${randomUUID()}`;
    const publisher = redisClient(Number(process.env.REDIS_PORT));
    defer('event bus publisher', () => publisher.quit());
    const subscriber = redisClient(Number(process.env.REDIS_PORT));
    defer('event bus subscriber', () => subscriber.quit());
    await Promise.all([publisher.connect(), subscriber.connect()]);
    const signals = new Map(['ready', 'entered', 'finished', 'failed', 'closed'].map(kind =>
      [kind, Promise.withResolvers<Record<string, unknown>>()]));
    const peer = fork(new URL('./event-bus-peer.mjs', import.meta.url), [], {
      env: { ...process.env, EVENT_CHANNEL: channel }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    const exited = once(peer, 'exit');
    defer('independent subscriber process', async () => {
      if (peer.connected) {
        peer.send('release');
        peer.send('close');
      }
      const [code] = await exited;
      assert.equal(code, 0, 'Independent package subscriber must close cleanly');
    });
    peer.on('message', message => {
      if (message && typeof message === 'object' && 'kind' in message && typeof message.kind === 'string') {
        signals.get(message.kind)?.resolve(message);
      }
    });
    const signal = async (kind: string) => {
      const deferred = signals.get(kind);
      assert.ok(deferred);
      return await within(deferred.promise, `independent subscriber ${kind}`);
    };
    await signal('ready');
    class Event {
      static readonly eventKey = channel;
      constructor(readonly value: string) {}
    }
    @Module({ imports: [EventBusModule.forRoot({ transport: new RedisEventBusTransport({
      publishClient: publisher, subscribeClient: subscriber,
    }) })] })
    class App {}
    const context = await FluoFactory.createApplicationContext(App);
    defer('publisher application context', () => context.close());
    const bus = await context.get(EventBusService);
    let finished = false;
    signals.get(input === 'fail' ? 'failed' : 'finished')?.promise.then(() => { finished = true; });

    const result = await bus.publish(new Event(input));
    assert.deepEqual(result, {
      status: 'settled',
      outcomes: [{ status: 'succeeded', target: { kind: 'transport', channel } }],
    });
    assert.equal((await signal('entered')).value, input);
    assert.equal(finished, false, 'Publish success must not wait for independent subscriber completion');
    observe('Event Bus local publish', { result, independentSubscriber: 'held' });
    peer.send('release');
    if (input === 'fail') {
      assert.equal((await signal('failed')).error, 'independent subscriber failure');
    } else {
      assert.equal((await signal('finished')).value, input);
    }
    peer.send('close');
    assert.equal((await signal('closed')).borrowed, 'open');
    observe('Event Bus independent subscriber', { pid: peer.pid, input, outcome: input === 'fail' ? 'isolated failure' : 'completed', borrowedClient: 'open' });

    // Zero remote subscribers still reports successful outbound Redis publication.
    const empty = await bus.publish(new Event('no-subscriber'));
    assert.deepEqual(empty, result);
    observe('Event Bus zero subscribers', empty);
  });
}
