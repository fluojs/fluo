import assert from 'node:assert/strict';
import { connect, connectAsync, type IClientOptions } from 'mqtt';
import { MqttMicroserviceTransport } from '@fluojs/microservices/mqtt';
import { application, observe, requestOutcomes, resources, within } from './support.mjs';

export async function mqtt() {
  await resources(async defer => {
    const url = `mqtt://127.0.0.1:${process.env.MQTT_PORT}`;
    const peer = await connectAsync(url, { reconnectPeriod: 0, connectTimeout: 5_000 });
    defer('independent MQTT peer', () => peer.endAsync());
    await peer.subscribeAsync('native.events', { qos: 1 });
    const delivered = Promise.withResolvers<unknown>();
    const ownedEnd = Promise.withResolvers<void>();
    const transport = new MqttMicroserviceTransport({
      url, namespace: 'native', eventQos: 1, connectOptions: { reconnectPeriod: 0, connectTimeout: 5_000 },
      moduleLoader: async () => ({ default: {
        connect(url: string, options?: IClientOptions) {
          const client = connect(url, options);
          client.once('end', () => ownedEnd.resolve());
          defer('MQTT emergency owner cleanup', async () => {
            if (!client.disconnected) {
              await client.endAsync(true);
            }
          });
          return client;
        },
      } }),
    });
    const app = await application(transport, async payload => { delivered.resolve(payload); });
    defer('owned MQTT application', () => app.close());
    await app.listen();
    const wireEvent = new Promise<{ topic: string; payload: Buffer }>(resolve =>
      peer.once('message', (topic, payload) => resolve({ topic, payload })));

    await requestOutcomes(app);
    await app.emit('audit', { value: 37 });
    const { topic, payload } = await within(wireEvent, 'independent MQTT peer event');
    assert.equal(topic, 'native.events');
    assert.deepEqual(JSON.parse(payload.toString()), { kind: 'event', pattern: 'audit', payload: { value: 37 } });
    assert.deepEqual(await within(delivered.promise, 'MQTT app event'), { value: 37 });
    await app.close();
    await within(ownedEnd.promise, 'framework-owned MQTT client end');
    // A broker peer remains usable after framework-owned client cleanup.
    await peer.publishAsync('native.owner', 'alive', { qos: 1 });
    observe('MQTT request/event', { qos: 1, event: { value: 37 }, independentPeer: 'open' });

    const borrowed = new MqttMicroserviceTransport({ client: peer, namespace: 'borrowed' });
    defer('borrowed MQTT transport', () => borrowed.close());
    await borrowed.listen(async () => undefined);
    await borrowed.close();
    assert.equal(peer.connected, true);
    await peer.publishAsync('native.owner', 'still alive', { qos: 1 });
    observe('MQTT borrowed ownership', { connectedAfterTransportClose: peer.connected });
  });
}
