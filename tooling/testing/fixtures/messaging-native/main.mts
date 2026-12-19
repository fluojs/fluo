import { eventBus } from './event-bus.mjs';
import { grpcStreams } from './grpc.mjs';
import { kafka } from './kafka.mjs';
import { mqtt } from './mqtt.mjs';
import { nats } from './nats.mjs';
import { rabbitmq } from './rabbitmq.mjs';
import { pubsub, streams } from './redis.mjs';
import { main } from './support.mjs';

await main({
  'event-bus': eventBus, kafka, mqtt, nats, rabbitmq, redis: pubsub, streams,
  ...Object.fromEntries([
    'unary', 'server-end', 'server-error', 'client-end', 'client-error',
    'bidi-end', 'bidi-error', 'client-writer-error', 'bidi-writer-error',
  ].map(mode => [`grpc-${mode}`, () => grpcStreams(mode)])),
});
