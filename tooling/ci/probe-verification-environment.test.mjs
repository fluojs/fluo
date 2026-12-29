import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import test from 'node:test';
import { redisProbe } from './probe-verification-environment.mjs';
import { loadEnvironmentLock } from './verification-environment.mjs';

const lock = loadEnvironmentLock();
const id = 'a'.repeat(64);
const startError = new Error('name in use');
const stopError = new Error('stop failed');

function docker(t, { logs, reply, failStop = false }) {
  const stopped = [];
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  t.mock.method(childProcess, 'execFileSync', (_, args) => {
    switch (args[0]) {
      case 'version':
        return '29.0.0';
      case 'run':
        if (!logs) throw startError;
        return id;
      case 'port':
        return '127.0.0.1:31234';
      case 'stop':
        stopped.push(args.at(-1));
        if (failStop) throw stopError;
        return id;
      default:
        assert.fail('unexpected Docker command');
    }
  });
  t.mock.method(childProcess, 'spawn', () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {
      queueMicrotask(() => child.emit('close', null, 'SIGTERM'));
      return true;
    };
    queueMicrotask(() => logs(child));
    return child;
  });
  t.mock.method(net, 'connect', () => {
    const socket = new net.Socket();
    socket.write = () => {
      reply(socket);
      return true;
    };
    queueMicrotask(() => socket.emit('connect'));
    return socket;
  });
  syncBuiltinESMExports();
  return stopped;
}

const ready = (child) => child.stdout.emit('data', 'Ready to accept connections');

test('Redis probe: split stderr signal succeeds before stopping the acquired ID', async (t) => {
  const stopped = docker(t, {
    logs(child) {
      child.stderr.emit('data', 'Ready to ');
      child.stdout.emit('data', 'loading');
      child.stderr.emit('data', 'accept connections');
      child.emit('close', 1, null);
    },
    reply(socket) {
      socket.emit('data', Buffer.from('+PONG\r\n'));
    },
  });

  const result = await redisProbe(lock);

  assert.equal(result.ping, 'PONG');
  assert.deepEqual(stopped, [id]);
});

test('Redis probe: the PONG terminator may arrive in a later packet', async (t) => {
  docker(t, {
    logs: ready,
    reply(socket) {
      socket.emit('data', Buffer.from('+PO'));
      socket.emit('data', Buffer.from('NG\r'));
      socket.emit('data', Buffer.from('\n'));
    },
  });

  const result = await redisProbe(lock);

  assert.equal(result.ping, 'PONG');
});

test('Redis probe: log exit before readiness and failed cleanup preserve both causes', async (t) => {
  docker(t, {
    logs(child) {
      child.stdout.emit('data', 'Ready to ');
      child.stderr.emit('data', 'accept connections');
      child.emit('close', 0, null);
    },
    failStop: true,
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const rejected = assert.rejects(redisProbe(lock), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.errors[0].message, /before readiness.*0/u);
    assert.equal(error.errors[1], stopError);
    return true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(30_000);
  await rejected;
});

test('Redis probe: EOF after an incomplete reply is not a valid PONG', async (t) => {
  docker(t, {
    logs: ready,
    reply(socket) {
      socket.emit('data', Buffer.from('+PONG'));
      socket.emit('end');
    },
  });

  await assert.rejects(redisProbe(lock), /before.*PONG/u);
});

test('Redis probe: failed creation leaves the existing owner untouched', async (t) => {
  const stopped = docker(t, {});

  await assert.rejects(redisProbe(lock), (error) => error === startError);

  assert.deepEqual(stopped, []);
});
