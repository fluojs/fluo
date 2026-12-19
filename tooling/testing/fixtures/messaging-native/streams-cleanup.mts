import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { RedisStreamsMicroserviceTransport } from '@fluojs/microservices/redis-streams';
import { streamsClient } from './redis-client.mjs';
import { observe } from './support.mjs';

export async function streamsCleanup(client: Redis, readers: Redis[]) {
  const namespace = `native-cleanup:${randomUUID()}`;
  const adapter = streamsClient(client, readers);
  const destroy = adapter.xgroupDestroy;
  const failure = new Error('native event-group teardown failure');
  let fault = true;
  adapter.xgroupDestroy = async (stream, group) => {
    if (fault && stream === `${namespace}:events`) {
      fault = false;
      throw failure;
    }
    await destroy(stream, group);
  };
  const transport = new RedisStreamsMicroserviceTransport({
    namespace, readerClient: adapter, writerClient: adapter,
    pollBlockMs: 20, pendingReclaimIdleMs: 0,
  });
  let closeAttempted = false;
  let eventGroup: string | undefined;
  try {
    await transport.listen(async () => undefined);
    const groups = await client.xinfo('GROUPS', `${namespace}:events`);
    assert.ok(Array.isArray(groups) && Array.isArray(groups[0]) && typeof groups[0][1] === 'string');
    eventGroup = groups[0][1];
    const response = await client.keys(`${namespace}:responses:*`);
    assert.equal(response.length, 1);

    closeAttempted = true;
    await assert.rejects(transport.close(), error => error === failure);

    assert.equal(await client.exists(...response), 0, 'Response stream cleanup must survive event-group teardown failure');
    assert.equal(await client.ping(), 'PONG');
    const eventGroups = await client.xinfo('GROUPS', `${namespace}:events`);
    assert.ok(Array.isArray(eventGroups));
    assert.equal(eventGroups.length, 1, 'The failed cleanup resource remains independently visible');
    observe('Redis Streams partial cleanup', { failure: failure.message, eventGroup: 'retained', responseStream: 'deleted', borrowedClient: 'open' });
  } finally {
    fault = false;
    if (!closeAttempted) {
      await transport.close();
    } else if (eventGroup) {
      // The package promises continued cleanup, not a retry of a failed stream group.
      await destroy(`${namespace}:events`, eventGroup);
    }
  }
}
