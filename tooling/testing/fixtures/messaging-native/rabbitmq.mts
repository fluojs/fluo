import assert from 'node:assert/strict';
import { connect, type Channel } from 'amqplib';
import { RabbitMqMicroserviceTransport } from '@fluojs/microservices/rabbitmq';
import { application, observe, requestOutcomes, resources, within } from './support.mjs';
import { rabbitmqCleanup } from './rabbitmq-cleanup.mjs';

export async function rabbitmq() {
  await resources(async defer => {
    const connection = await connect(`amqp://guest:guest@127.0.0.1:${process.env.RABBITMQ_PORT}`, { timeout: 5_000 });
    defer('borrowed AMQP connection', () => connection.close());
    const publisher = await connection.createConfirmChannel();
    defer('borrowed AMQP publisher', () => publisher.close());
    const observer = await connection.createChannel();
    defer('independent AMQP observer', () => observer.close());
    const consumers = new Map<string, { channel: Channel; tag: string }>();
    defer('borrowed AMQP consumer channels', async () => {
      const results = await Promise.allSettled([...consumers.values()].map(({ channel }) => channel.close()));
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
      if (errors.length) {
        throw new AggregateError(errors, 'AMQP channel cleanup');
      }
    });
    const deliveries: { queue: string; redelivered: boolean; outcome: string }[] = [];
    const firstEntered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const retried = Promise.withResolvers<void>();
    const eventAcked = Promise.withResolvers<void>();
    let attempt = 0;
    const queues = { eventQueue: 'native.events', messageQueue: 'native.requests', responseQueue: 'native.responses' };
    const transport = new RabbitMqMicroserviceTransport({
      ...queues,
      publisher: {
        async publish(queue, message) {
          await publisher.assertQueue(queue, { durable: true });
          await new Promise<void>((resolve, reject) => publisher.sendToQueue(
            queue, Buffer.from(message), { persistent: true }, error => error ? reject(error) : resolve(),
          ));
        },
      },
      consumer: {
        async consume(queue, handler) {
          const channel = await connection.createChannel();
          // Register ownership before setup so a failed assertQueue/consume is still cleaned.
          const resource = { channel, tag: '' };
          consumers.set(queue, resource);
          await channel.assertQueue(queue, { durable: true });
          await channel.prefetch(1);
          const result = await channel.consume(queue, message => {
            if (!message) {
              return;
            }
            void (async () => {
              try {
                await handler(message.content.toString());
                channel.ack(message);
                await channel.checkQueue(queue);
                deliveries.push({ queue, redelivered: message.fields.redelivered, outcome: 'ack' });
                if (queue === queues.eventQueue) {
                  eventAcked.resolve();
                }
              } catch (error) {
                assert.equal(error instanceof Error ? error.message : error, 'native handler failure');
                channel.nack(message, false, true);
                deliveries.push({ queue, redelivered: message.fields.redelivered, outcome: 'nack/requeue' });
              }
            })().catch(error => eventAcked.reject(error));
          }, { noAck: false });
          resource.tag = result.consumerTag;
        },
        async cancel(queue) {
          const resource = consumers.get(queue);
          assert.ok(resource);
          await resource.channel.cancel(resource.tag);
        },
      },
    });
    const app = await application(transport, async payload => {
      assert.deepEqual(payload, { value: 29 });
      attempt++;
      if (attempt === 1) {
        firstEntered.resolve();
        await release.promise;
        throw new Error('native handler failure');
      }
      retried.resolve();
    });
    defer('RabbitMQ application', () => app.close());
    defer('release AMQP event', () => release.resolve());
    await app.listen();

    await requestOutcomes(app);
    await app.emit('audit', { value: 29 });
    await within(firstEntered.promise, 'AMQP held handler');
    assert.deepEqual(deliveries.filter(item => item.queue === queues.eventQueue), []);
    release.resolve();
    await within(retried.promise, 'broker redelivery after NACK');
    await within(eventAcked.promise, 'successful retry ACK');
    assert.deepEqual(deliveries.filter(item => item.queue === queues.eventQueue), [
      { queue: queues.eventQueue, redelivered: false, outcome: 'nack/requeue' },
      { queue: queues.eventQueue, redelivered: true, outcome: 'ack' },
    ]);
    await app.close();
    for (const { channel } of consumers.values()) {
      await channel.close();
    }
    consumers.clear();
    // Closing the owning channel requeues any accidentally unacknowledged entry.
    assert.equal(await observer.get(queues.eventQueue, { noAck: true }), false);
    assert.equal((await observer.checkQueue(queues.eventQueue)).consumerCount, 0);
    await publisher.checkQueue(queues.eventQueue);
    observe('RabbitMQ real ACK/NACK', { deliveries, afterOwnerClose: 'queue empty', borrowedPublisher: 'open' });
    await rabbitmqCleanup(connection);
  });
}
