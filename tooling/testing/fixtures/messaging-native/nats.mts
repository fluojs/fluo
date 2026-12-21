import assert from 'node:assert/strict';
import { connect, StringCodec, type Subscription } from 'nats';
import { NatsMicroserviceTransport } from '@fluojs/microservices/nats';
import { application, observe, requestOutcomes, resources, within } from './support.mjs';

export async function nats() {
  await resources(async defer => {
    const connection = await connect({ servers: `127.0.0.1:${process.env.NATS_PORT}`, timeout: 5_000, reconnect: false });
    defer('borrowed NATS connection', () => connection.close());
    const subscriptions: Subscription[] = [];
    let cleanupFault = false;
    const client = {
      publish: connection.publish.bind(connection),
      request: connection.request.bind(connection),
      subscribe(subject: string, handler: (message: { data: Uint8Array; respond(data: Uint8Array): void }) => void) {
        const subscription = connection.subscribe(subject, {
          callback(error, message) {
            assert.equal(error, null);
            handler(message);
          },
        });
        subscriptions.push(subscription);
        return {
          unsubscribe() {
            if (cleanupFault && subject.endsWith('events')) {
              cleanupFault = false;
              throw new Error('native unsubscribe fault');
            }
            subscription.unsubscribe();
          },
        };
      },
    };
    const options = { client, codec: StringCodec(), eventSubject: 'native.events', messageSubject: 'native.messages' };
    const transport = new NatsMicroserviceTransport(options);
    const delivered = Promise.withResolvers<unknown>();
    const app = await application(transport, async payload => { delivered.resolve(payload); });
    defer('NATS application', () => app.close());
    await app.listen();
    await connection.flush();

    await requestOutcomes(app);
    await app.emit('audit', { value: 23 });
    assert.deepEqual(await within(delivered.promise, 'NATS event'), { value: 23 });
    await app.close();
    assert.equal(connection.isClosed(), false);
    assert.ok(subscriptions.every(subscription => subscription.isClosed()));
    observe('NATS request/event and borrowed ownership', { event: { value: 23 }, subscriptions: 'closed', connection: 'open' });

    const partial = new NatsMicroserviceTransport(options);
    defer('NATS retained subscription', () => partial.close());
    await partial.listen(async () => undefined);
    await connection.flush();
    cleanupFault = true;
    await assert.rejects(partial.close(), /native unsubscribe fault/);
    assert.deepEqual(subscriptions.slice(-2).map(subscription => subscription.isClosed()), [false, true]);
    await partial.close();
    assert.ok(subscriptions.every(subscription => subscription.isClosed()));
    await connection.flush();
    observe('NATS partial cleanup', { afterFault: ['retained', 'closed'], retry: 'all closed', connection: 'open' });
  });
}
