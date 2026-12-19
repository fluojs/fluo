import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { RedisPubSubMicroserviceTransport } from '@fluojs/microservices/redis';
import { RedisStreamsMicroserviceTransport } from '@fluojs/microservices/redis-streams';
import { application, observe, requestOutcomes, resources, within } from './support.mjs';
import { redisClient, streamsClient } from './redis-client.mjs';
import type { Redis } from 'ioredis';
import { streamsCleanup } from './streams-cleanup.mjs';

export async function pubsub() {
  await resources(async defer => {
    const publisher = redisClient(Number(process.env.REDIS_PORT));
    defer('Redis publisher', () => publisher.quit());
    const subscriber = redisClient(Number(process.env.REDIS_PORT));
    defer('Redis subscriber', () => subscriber.quit());
    await Promise.all([publisher.connect(), subscriber.connect()]);
    const transport = new RedisPubSubMicroserviceTransport({
      publishClient: publisher, subscribeClient: subscriber, namespace: randomUUID(),
    });
    const entered = Promise.withResolvers<unknown>();
    const release = Promise.withResolvers<void>();
    const app = await application(transport, async payload => {
      entered.resolve(payload);
      await release.promise;
    });
    defer('Redis application', () => app.close());
    defer('release Redis event', () => release.resolve());
    await app.listen();

    await app.emit('audit', { value: 19 });
    assert.deepEqual(await within(entered.promise, 'Redis remote event'), { value: 19 });
    await assert.rejects(app.send('sum', {}), /does not support request\/reply/);
    release.resolve();
    await app.close();
    assert.equal(await publisher.ping(), 'PONG');
    assert.equal(await subscriber.ping(), 'PONG');
    observe('Redis Pub/Sub', { event: { value: 19 }, send: 'unsupported', borrowedClients: 'open' });
  });
}

export async function streams() {
  await resources(async defer => {
    const client = redisClient(Number(process.env.REDIS_PORT));
    const readers: Redis[] = [];
    defer('Redis Streams borrowed clients', async () => {
      const results = await Promise.allSettled([...readers, client].map(reader => reader.quit()));
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
      if (errors.length) {
        throw new AggregateError(errors, 'Redis client cleanup');
      }
    });
    await client.connect();
    const namespace = `native:${randomUUID()}`;
    const eventStream = `${namespace}:events`;
    const adapter = streamsClient(client, readers);
    const acked = Promise.withResolvers<void>();
    const fence = Promise.withResolvers<void>();
    let eventAcks = 0;
    const ack = adapter.xack;
    adapter.xack = async (stream, group, id) => {
      await ack(stream, group, id);
      if (stream === eventStream) {
        eventAcks++;
        acked.resolve();
        if (eventAcks === 2) {
          fence.resolve();
        }
      }
    };
    const transport = new RedisStreamsMicroserviceTransport({
      readerClient: adapter, writerClient: adapter, namespace,
      consumerGroup: 'native', pollBlockMs: 20, pendingReclaimIdleMs: 0,
    });
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const failed = Promise.withResolvers<void>();
    const app = await application(transport, async payload => {
      assert.ok(payload && typeof payload === 'object' && 'fail' in payload);
      if (payload.fail) {
        failed.resolve();
        throw new Error('native durable failure');
      }
      entered.resolve();
      await release.promise;
    });
    defer('Streams application', () => app.close());
    defer('release Streams event', () => release.resolve());
    await app.listen();
    await requestOutcomes(app);
    const groups = await client.xinfo('GROUPS', eventStream);
    assert.ok(Array.isArray(groups) && Array.isArray(groups[0]));
    const group = groups[0][1];
    assert.equal(typeof group, 'string');
    if (typeof group !== 'string') {
      throw new Error('Expected event group');
    }

    await app.emit('audit', { fail: false });
    await within(entered.promise, 'held Streams handler');
    const held = await client.xpending(eventStream, group, '-', '+', 10);
    assert.equal(held.length, 1, 'Successful work must remain pending until handler completion');
    release.resolve();
    await within(acked.promise, 'late real XACK');
    assert.deepEqual(await client.xpending(eventStream, group, '-', '+', 10), []);

    await app.emit('audit', { fail: true });
    await within(failed.promise, 'failed Streams handler');
    const failedEntries = await client.xrevrange(eventStream, '+', '-', 'COUNT', 1);
    const failedId = failedEntries[0]?.[0];
    assert.equal(typeof failedId, 'string');
    // A following successful entry is a causal fence after the failed handler path.
    await app.emit('audit', { fail: false });
    await within(fence.promise, 'Streams failure fence');
    const pending = await client.xpending(eventStream, group, '-', '+', 10);
    assert.deepEqual(pending.map(entry => {
      assert.ok(Array.isArray(entry) && typeof entry[0] === 'string');
      return entry[0];
    }), [failedId], 'Only the failed entry must remain in the real PEL');
    observe('Redis Streams PEL', { held, afterSuccess: [], afterFailure: pending });

    const responses = await client.keys(`${namespace}:responses:*`);
    assert.equal(responses.length, 1);
    await app.close();
    assert.equal(await client.exists(...responses), 0);
    assert.equal(await client.ping(), 'PONG');
    observe('Redis Streams ownership', { responseStreamsDeleted: responses, borrowedClient: 'open' });
    await streamsCleanup(client, readers);
  });
}
