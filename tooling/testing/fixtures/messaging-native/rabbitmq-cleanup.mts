import assert from 'node:assert/strict';
import type { ChannelModel } from 'amqplib';
import { RabbitMqMicroserviceTransport } from '@fluojs/microservices/rabbitmq';
import { observe } from './support.mjs';

export async function rabbitmqCleanup(connection: ChannelModel) {
  const channel = await connection.createChannel();
  const queues = ['native.cleanup.events', 'native.cleanup.messages', 'native.cleanup.responses'];
  const consumers = new Map<string, string>();
  const failure = new Error('native AMQP cancellation failure');
  let fault = true;
  const transport = new RabbitMqMicroserviceTransport({
    eventQueue: queues[0], messageQueue: queues[1], responseQueue: queues[2],
    publisher: { async publish(queue, message) { channel.sendToQueue(queue, Buffer.from(message)); } },
    consumer: {
      async consume(queue, handler) {
        await channel.assertQueue(queue, { durable: false });
        const consumer = await channel.consume(queue, message => {
          if (message) {
            void Promise.resolve(handler(message.content.toString())).then(() => channel.ack(message));
          }
        });
        consumers.set(queue, consumer.consumerTag);
      },
      async cancel(queue) {
        if (fault && queue === queues[0]) {
          fault = false;
          throw failure;
        }
        const tag = consumers.get(queue);
        assert.ok(tag);
        await channel.cancel(tag);
      },
    },
  });
  try {
    await transport.listen(async () => undefined);
    await assert.rejects(transport.close(), error => error === failure);
    const afterFault = await Promise.all(queues.map(queue => channel.checkQueue(queue)));
    assert.deepEqual(afterFault.map(result => result.consumerCount), [1, 0, 0]);
    await transport.close();
    const afterRetry = await Promise.all(queues.map(queue => channel.checkQueue(queue)));
    assert.deepEqual(afterRetry.map(result => result.consumerCount), [0, 0, 0]);
    observe('RabbitMQ partial cancellation', { afterFault: [1, 0, 0], afterRetry: [0, 0, 0], borrowedChannel: 'open' });
  } finally {
    fault = false;
    try {
      await transport.close();
    } finally {
      await channel.close();
    }
  }
}
