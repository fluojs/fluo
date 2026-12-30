import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { ownEventBusPeer } from './.generated/event-bus-peer-ipc.mjs';
import { resources } from './.generated/support.mjs';

class ControlledPeer extends EventEmitter {
  connected = true;
  sent = [];
  exited = false;
  exitCode = 0;
  sendErrors = new Map();
  closing = false;

  send(command, callback) {
    this.sent.push(command);
    queueMicrotask(() => {
      const error = this.sendErrors.get(command);
      callback?.(error ?? null);
      if (!error && command === 'close' && !this.closing) {
        this.closing = true;
        this.emit('message', { kind: 'closed', borrowed: 'open' });
        // Let work and deferred cleanup run after `closed` but before the IPC disconnect.
        setImmediate(() => this.exit());
      }
    });
    return false;
  }

  exit() {
    this.connected = false;
    this.emit('disconnect');
    this.exited = true;
    this.emit('exit', this.exitCode, null);
    this.emit('close', this.exitCode, null);
  }
}

test('Event Bus IPC: closed while still connected -> sends release and close exactly once', async () => {
  const peer = new ControlledPeer();

  await resources(async defer => {
    const ipc = ownEventBusPeer(peer, defer);
    await ipc.send('release');
    await ipc.send('close');
    assert.equal((await ipc.signal('closed')).borrowed, 'open');
    assert.equal(peer.connected, true);
  });

  assert.deepEqual(peer.sent, ['release', 'close']);
  assert.equal(peer.exited, true);
});

for (const releaseSent of [false, true]) {
  test(`Event Bus IPC: failure ${releaseSent ? 'after' : 'before'} release -> preserves error and closes peer and acquired resources`, async () => {
    const peer = new ControlledPeer();
    const original = new Error('injected failure before normal close');
    const cleaned = [];

    await assert.rejects(resources(async defer => {
      defer('publisher', () => {
        assert.equal(peer.exited, true, 'Resource teardown must await peer exit');
        cleaned.push('publisher');
      });
      const ipc = ownEventBusPeer(peer, defer);
      defer('context', () => cleaned.push('context'));
      if (releaseSent) {
        await ipc.send('release');
      }
      throw original;
    }), error => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.errors.length, 1);
      assert.equal(error.errors[0], original);
      return true;
    });

    assert.deepEqual(peer.sent, ['release', 'close']);
    assert.deepEqual(cleaned, ['context', 'publisher']);
  });
}

test('Event Bus IPC: release write fails -> reports the original IPC error and still closes the peer', async () => {
  const peer = new ControlledPeer();
  const original = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
  peer.sendErrors.set('release', original);

  await assert.rejects(resources(async defer => {
    const ipc = ownEventBusPeer(peer, defer);
    await ipc.send('release');
  }), error => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.errors[0], original);
    return true;
  });

  assert.deepEqual(peer.sent, ['release', 'close']);
  assert.equal(peer.exited, true);
});

test('Event Bus IPC: disconnect before closed -> reports failure even if exit code is zero', async () => {
  const peer = new ControlledPeer();

  await assert.rejects(resources(async defer => {
    ownEventBusPeer(peer, defer);
    peer.exit();
  }), error => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.errors[0].message, /disconnected before closed/);
    return true;
  });

  assert.deepEqual(peer.sent, []);
});

test('Event Bus IPC: nonzero exit after closed -> fails cleanup', async () => {
  const peer = new ControlledPeer();
  peer.exitCode = 7;

  await assert.rejects(resources(async defer => {
    const ipc = ownEventBusPeer(peer, defer);
    await ipc.send('release');
    await ipc.send('close');
    await ipc.signal('closed');
  }), error => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.errors[0].actual, 7);
    assert.equal(error.errors[0].expected, 0);
    return true;
  });
});

test('Event Bus IPC: real peer stalls during early failure cleanup -> keeps the original error and reaps the peer', {
  timeout: 10_000,
}, async t => {
  const peer = spawn(process.execPath, ['--eval', `
    process.on('message', () => {});
    process.send({ kind: 'ready' });
  `], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const closed = new Promise(resolve => peer.once('close', resolve));
  t.after(async () => {
    if (peer.exitCode === null && peer.signalCode === null) {
      peer.kill('SIGKILL');
    }
    await closed;
  });
  const original = new Error('injected failure before normal close');
  let closedBeforePublisherCleanup = false;

  await assert.rejects(resources(async defer => {
    defer('publisher', () => { closedBeforePublisherCleanup = peer.signalCode === 'SIGKILL'; });
    const ipc = ownEventBusPeer(peer, defer);
    await ipc.signal('ready');
    throw original;
  }), error => {
    assert.ok(error instanceof AggregateError);
    const [primary, cleanup] = error.errors;
    assert.equal(primary, original);
    assert.ok(cleanup instanceof AggregateError);
    assert.match(cleanup.errors[0].message, /Missing native completion: independent subscriber graceful exit/);
    assert.ok(cleanup.errors.some(error => error.actual === null && error.expected === 0));
    return true;
  });

  assert.equal(closedBeforePublisherCleanup, true);
});
