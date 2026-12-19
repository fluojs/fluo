import assert from 'node:assert/strict';
import { Kafka, logLevel, type Consumer } from 'kafkajs';
import { KafkaMicroserviceTransport } from '@fluojs/microservices/kafka';
import { application, observe, requestOutcomes, resources, within } from './support.mjs';

export async function kafka() {
  await resources(async defer => {
    const kafka = new Kafka({
      clientId: 'native-fixture', brokers: [`127.0.0.1:${process.env.KAFKA_PORT}`],
      logLevel: logLevel.ERROR, connectionTimeout: 5_000, requestTimeout: 5_000,
      retry: { retries: 0 },
    });
    const admin = kafka.admin();
    defer('independent Kafka admin', () => admin.disconnect());
    await admin.connect();
    const producer = kafka.producer({ allowAutoTopicCreation: false });
    defer('borrowed Kafka producer', () => producer.disconnect());
    await producer.connect();
    const topics = { eventTopic: 'native.events', messageTopic: 'native.requests', responseTopic: 'native.responses' };
    await admin.createTopics({ topics: Object.values(topics).map(topic => ({ topic, numPartitions: 1, replicationFactor: 1 })) });
    const consumers = new Map<string, Consumer>();
    defer('borrowed Kafka consumers', async () => {
      const results = await Promise.allSettled([...consumers.values()].map(consumer => consumer.disconnect()));
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
      if (errors.length) {
        throw new AggregateError(errors, 'Kafka consumer cleanup');
      }
    });
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const failed = Promise.withResolvers<{ offset: string; error: unknown }>();
    const committed = Promise.withResolvers<string>();
    let attempt = 0;
    const transport = new KafkaMicroserviceTransport({
      ...topics, requestTimeoutMs: 8_000,
      producer: { async publish(topic, message) {
        await producer.send({ topic, acks: -1, messages: [{ value: message }] });
      } },
      consumer: {
        async subscribe(topic, handler) {
          const consumer = kafka.consumer({ groupId: `native-${topic}`, allowAutoTopicCreation: false });
          consumers.set(topic, consumer);
          await consumer.connect();
          await consumer.subscribe({ topic, fromBeginning: true });
          const joined = Promise.withResolvers<void>();
          const remove = consumer.on(consumer.events.GROUP_JOIN, () => joined.resolve());
          await consumer.run({ autoCommit: false, eachMessage: async ({ topic, partition, message }) => {
            assert.ok(message.value);
            try {
              await handler(message.value.toString());
            } catch (error) {
              consumer.pause([{ topic, partitions: [partition] }]);
              failed.resolve({ offset: message.offset, error });
              return;
            }
            const next = String(BigInt(message.offset) + 1n);
            await consumer.commitOffsets([{ topic, partition, offset: next }]);
            if (topic === topics.eventTopic) {
              committed.resolve(next);
            }
          } });
          await within(joined.promise, `Kafka group join ${topic}`);
          remove();
        },
        async unsubscribe(topic) {
          const consumer = consumers.get(topic);
          assert.ok(consumer);
          await consumer.stop();
        },
      },
    });
    const app = await application(transport, async payload => {
      assert.deepEqual(payload, { value: 31 });
      attempt++;
      if (attempt === 1) {
        entered.resolve();
        await release.promise;
        throw new Error('native Kafka failure');
      }
    });
    defer('Kafka application', () => app.close());
    defer('release Kafka event', () => release.resolve());
    await app.listen();
    await requestOutcomes(app);

    await app.emit('audit', { value: 31 });
    await within(entered.promise, 'held Kafka handler');
    const offsets = () => admin.fetchOffsets({ groupId: `native-${topics.eventTopic}`, topics: [topics.eventTopic] });
    const before = await offsets();
    assert.equal(before[0]?.partitions[0]?.offset, '-1');
    release.resolve();
    const failure = await within(failed.promise, 'Kafka consumer rejection');
    assert.ok(failure.error instanceof Error);
    assert.equal(failure.error.message, 'native Kafka failure');
    assert.deepEqual(await offsets(), before, 'Failed callback must not commit the record');
    const consumer = consumers.get(topics.eventTopic);
    assert.ok(consumer);
    consumer.seek({ topic: topics.eventTopic, partition: 0, offset: failure.offset });
    consumer.resume([{ topic: topics.eventTopic }]);
    const next = await within(committed.promise, 'replayed Kafka event commit');
    assert.equal((await offsets())[0]?.partitions[0]?.offset, next);
    assert.equal(attempt, 2);
    await app.close();
    await producer.send({ topic: topics.eventTopic, messages: [{ value: 'owner still connected' }] });
    observe('Kafka independent committed offsets', { held: before, failure: 'unchanged', replayedOffset: failure.offset, committed: next, borrowedProducer: 'open' });
  });
}
