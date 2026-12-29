import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { startRedisFixture } from './redis-native-fixture.mjs';

const brokers = {
  nats: {
    image: 'nats:2.11.4-alpine@sha256:b8d6a01568a7837d5186f948a3ebfae1bdf5a602268273b50704655982596b22',
    port: 4222,
    ready: /Server is ready/,
  },
  rabbitmq: {
    image: 'rabbitmq:4.1.2-alpine@sha256:8f1a4555a52cb5bbd91fcacfed98f230a1762ef7a08cc05d7f711b8a31fb5ca5',
    port: 5672,
    ready: /Server startup complete/,
  },
  mqtt: {
    image: 'eclipse-mosquitto:2.0.22@sha256:81a6193ae693942a3231cd3ac52875b02b7e3a19da671b2fb4b55cc874c5b279',
    port: 1883,
    ready: /mosquitto version .* running/,
  },
  kafka: {
    image: 'redpandadata/redpanda:v25.2.9@sha256:bd6c35647153a4dbc19507c8037dcca0802484c23e6e5fbb97591a62539e313a',
    port: 9092,
    ready: /Successfully started Redpanda/,
  },
};

async function availablePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  if (!address || typeof address === 'string') throw new Error('Missing ephemeral Kafka address');
  return address.port;
}

export async function startBroker(kind, context) {
  const { execute, defer, directory } = context;
  const name = `fluo-messaging-${kind}-${randomUUID()}`;
  if (kind === 'redis') {
    const fixture = await startRedisFixture({
      containerName: name,
      diagnosticPath: resolve(directory, 'redis-startup.json'),
      execFile: execute,
      spawn,
    });
    defer(name, () => fixture.cleanup());
    return fixture.port;
  }
  const broker = brokers[kind];
  const hostPort = kind === 'kafka' ? await availablePort() : '';
  const args = ['create', '--name', name, '-p', `127.0.0.1:${hostPort}:${broker.port}`];
  if (kind === 'mqtt') {
    args.push(
      '-v',
      `${resolve('tooling/testing/fixtures/messaging-native/mosquitto.conf')}:/mosquitto/config/mosquitto.conf:ro`,
    );
  }
  args.push(broker.image);
  if (kind === 'kafka') {
    args.push(
      'redpanda',
      'start',
      '--mode',
      'dev-container',
      '--smp',
      '1',
      '--memory',
      '512M',
      '--kafka-addr',
      '0.0.0.0:9092',
      '--advertise-kafka-addr',
      `127.0.0.1:${hostPort}`,
    );
  }
  await execute('docker', ['pull', broker.image], { timeout: 120_000 });
  await execute('docker', args);
  defer(name, () => execute('docker', ['rm', '--force', name]));
  await execute('docker', ['start', name]);
  const logs = spawn('docker', ['logs', '--follow', name], { stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = new Promise((resolve) => logs.once('close', resolve));
  let timer;
  try {
    await new Promise((resolve, reject) => {
      let output = '';
      const receive = (chunk) => {
        output += chunk;
        if (broker.ready.test(output)) resolve();
      };
      logs.stdout.on('data', receive);
      logs.stderr.on('data', receive);
      logs.once('error', reject);
      logs.once('close', (code) => reject(new Error(`${kind} exited before readiness: ${code}\n${output}`)));
      timer = setTimeout(() => reject(new Error(`${kind} readiness exceeded 60s\n${output}`)), 60_000);
    });
  } finally {
    clearTimeout(timer);
    logs.kill();
    await closed;
    await execute('docker', ['logs', name]);
  }
  const result = await execute('docker', ['port', name, `${broker.port}/tcp`]);
  const port = Number(result.stdout.trim().split(':').at(-1));
  if (!Number.isInteger(port) || port < 1) throw new Error(`Invalid ${kind} port: ${result.stdout}`);
  return port;
}
