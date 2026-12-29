import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { EventEmitter, once } from 'node:events';

import { parseRedisPort, redisReady, startRedisFixture } from './redis-native-fixture.mjs';
import { checkRedisOwner } from './redis-loopback.mjs';
import { taskNetwork } from '../ci/verification-loopback.mjs';

const lockedRedisImage = JSON.parse(readFileSync(new URL('../ci/environment.lock.json', import.meta.url), 'utf8')).redis
  .image;
const acquiredId = 'b'.repeat(64);

// These Docker doubles model a standalone host, including when the Node
// suite is itself nested in the extended test:verify container.
test.beforeEach((t) => t.mock.method(os, 'hostname', () => 'fluo-pkg-developer'));

test('Redis fixture: stale package command cannot start a server or fall back to a published port', async (t) => {
  const taskId = 'compatibility-floor-2';
  const files = ['packages/redis/src/redis-native.test.ts'];
  const suite = { taskId, index: 2, runner: 'vitest', scope: 'workspace', files };
  const command = { executable: 'pnpm', argv: ['vitest', 'run', '--project', 'packages'] };
  const plan = {
    semanticDigest: 'd'.repeat(64),
    executions: [suite],
    tasks: [{ id: taskId, commands: { 2: command } }],
  };
  const network = taskNetwork(plan, taskId, 'previous');
  const name = network[network.indexOf('--hostname') + 1];
  const label = network[network.indexOf('--label') + 1].split('=')[1];
  os.hostname.mock.mockImplementation(() => name);
  const environment = process.env;
  t.after(() => {
    process.env = environment;
  });
  process.env = {
    ...environment,
    FLUO_VERIFIED_BUILD_PLAN: plan.semanticDigest,
    FLUO_VERIFIED_BUILD: '/prepared',
    DOCKER_HOST: 'unix:///var/run/docker.sock',
    FLUO_TEST_OBSERVER: JSON.stringify({
      taskId,
      index: 2,
      planDigest: plan.semanticDigest,
      attempt: 'current',
      vitestFiles: { workspace: files },
    }),
  };
  const spawn = t.mock.fn(() => {
    throw new Error('unexpected server');
  });

  const starting = startRedisFixture({
    containerName: 'stale',
    spawn,
    execFile: async () => ({ stdout: `${acquiredId} /${name} ${name} true bridge ${label}` }),
  });

  await assert.rejects(starting, /namespace ownership mismatch/u);
  assert.equal(spawn.mock.callCount(), 0);
});

test('Redis fixture: another Redis answering PONG on the reserved port is rejected', async (t) => {
  const server = createServer((socket) =>
    socket.once('data', () => socket.end('+PONG\r\n*2\r\n$10\r\ndbfilename\r\n$8\r\ndump.rdb\r\n')),
  );
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const ready = checkRedisOwner({ port: server.address().port, filename: 'mine.rdb' }, 1000);

  await assert.rejects(ready, /loopback ownership mismatch/u);
});

function acquired(child) {
  return (_, args) => {
    writeFileSync(args[args.indexOf('--cidfile') + 1], acquiredId);
    return child;
  };
}

test('recognizes split Redis readiness output from either stream', () => {
  assert.equal(redisReady(['Ready to accept ', 'connections']), true);
  assert.equal(redisReady(['stderr: Ready to accept connections']), true);
  assert.equal(redisReady(['loading dataset']), false);
});

test('accepts only valid TCP Redis ports', () => {
  assert.equal(parseRedisPort('0.0.0.0:6379\n'), 6379);
  assert.throws(() => parseRedisPort('0.0.0.0:65536\n'), /port/u);
});

test('does not return after Redis log and docker port before host TCP accepts', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  let tcpSubscribed;
  let allowTcp;
  let readinessSubscribed;
  const tcpSubscribedSignal = new Promise((resolve) => {
    tcpSubscribed = resolve;
  });
  const readinessSubscribedSignal = new Promise((resolve) => {
    readinessSubscribed = resolve;
  });
  const stdoutOn = child.stdout.on.bind(child.stdout);
  child.stdout.on = (event, listener) => {
    if (event === 'data') readinessSubscribed();
    return stdoutOn(event, listener);
  };
  const fixture = startRedisFixture({
    containerName: 'fixture',
    execFile: async () => ({ stdout: '127.0.0.1:6379\n' }),
    spawn: acquired(child),
    waitForTcp: () => {
      tcpSubscribed();
      return new Promise((resolve) => {
        allowTcp = resolve;
      });
    },
  });
  await readinessSubscribedSignal;
  child.stdout.emit('data', Buffer.from('Ready to accept connections'));
  await tcpSubscribedSignal;
  let settled = false;
  fixture.then(() => {
    settled = true;
  });
  await Promise.resolve();
  assert.equal(settled, false);
  allowTcp();
  assert.equal((await fixture).port, 6379);
  child.emit('close', 0, null);
});

test('writes structured image-pull diagnostics before container startup', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'fluo-redis-diagnostic-'));
  const diagnosticPath = join(directory, 'redis.json');
  const failure = Object.assign(new Error('pull failed'), {
    code: 1,
    signal: null,
    stderr: 'registry unavailable',
    stdout: 'pulling image',
  });

  try {
    await assert.rejects(
      startRedisFixture({
        containerName: 'fixture',
        diagnosticPath,
        execFile: async () => {
          throw failure;
        },
        spawn: () => {
          throw new Error('container must not start');
        },
      }),
      /pull failed/u,
    );

    const diagnostic = JSON.parse(readFileSync(diagnosticPath, 'utf8'));
    assert.partialDeepStrictEqual(diagnostic.phases[0], {
      argv: ['pull', lockedRedisImage],
      command: 'docker',
      exitCode: 1,
      name: 'image-pull',
      status: 'failed',
      stderr: 'registry unavailable',
      stdout: 'pulling image',
    });
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test('bounds docker commands with the remaining shared startup budget', () => checkStartupBudget(false));
test('deducts elapsed time from the Docker and TCP startup budgets', () => checkStartupBudget(true));

async function checkStartupBudget(advancing) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  const timeouts = [];
  let clock = 0;
  let tcpBudget;
  let readinessSubscribed;
  const readinessSubscribedSignal = new Promise((resolve) => {
    readinessSubscribed = resolve;
  });
  const stdoutOn = child.stdout.on.bind(child.stdout);
  child.stdout.on = (event, listener) => {
    if (event === 'data') readinessSubscribed();
    return stdoutOn(event, listener);
  };
  const fixturePromise = startRedisFixture({
    budgetMs: 100,
    containerName: 'fixture',
    execFile: async (_command, args, options) => {
      timeouts.push(options.timeout);
      clock += args[0] === 'pull' ? 20 : 15;
      return { stderr: '', stdout: args[0] === 'port' ? '127.0.0.1:6379\n' : '' };
    },
    now: () => (advancing ? clock : 0),
    spawn: (...args) => {
      clock += 10;
      return acquired(child)(...args);
    },
    waitForTcp: async (_port, remaining) => {
      tcpBudget = remaining;
    },
  });
  await readinessSubscribedSignal;
  clock += 5;
  child.stdout.emit('data', Buffer.from('Ready to accept connections'));
  const fixture = await fixturePromise;
  assert.deepEqual(timeouts, advancing ? [100, 65] : [100, 100]);
  assert.equal(tcpBudget, advancing ? 50 : 100);
  child.emit('close', 0, null);
  await fixture.cleanup();
}

test('preserves primary and cleanup failures in the diagnostic artifact', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'fluo-redis-cleanup-'));
  const diagnosticPath = join(directory, 'redis.json');
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  let readinessSubscribed;
  const readinessSubscribedSignal = new Promise((resolve) => {
    readinessSubscribed = resolve;
  });
  const stdoutOn = child.stdout.on.bind(child.stdout);
  child.stdout.on = (event, listener) => {
    if (event === 'data') readinessSubscribed();
    return stdoutOn(event, listener);
  };
  const fixturePromise = startRedisFixture({
    containerName: 'fixture',
    diagnosticPath,
    execFile: async (_command, args) => {
      if (args[0] === 'stop') {
        throw Object.assign(new Error('stop failed'), { code: 1, stderr: 'daemon unavailable' });
      }
      return { stderr: '', stdout: args[0] === 'port' ? '127.0.0.1:6379\n' : '' };
    },
    spawn: acquired(child),
    waitForTcp: async () => {},
  });
  await readinessSubscribedSignal;
  child.stdout.emit('data', Buffer.from('Ready to accept connections'));
  const fixture = await fixturePromise;

  try {
    const primary = new Error('test failed');
    await assert.rejects(
      fixture.cleanup(primary),
      (error) =>
        error instanceof AggregateError && error.errors[0] === primary && error.errors[1]?.message === 'stop failed',
    );
    const diagnostic = JSON.parse(readFileSync(diagnosticPath, 'utf8'));
    assert.partialDeepStrictEqual(diagnostic.phases.at(-1), {
      exitCode: 1,
      name: 'cleanup',
      status: 'failed',
      stderr: 'daemon unavailable',
    });
  } finally {
    child.emit('close', 1, null);
    rmSync(directory, { force: true, recursive: true });
  }
});

function controlledChild() {
  const child = new EventEmitter();
  child.kill = () => false;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  const subscribed = Promise.withResolvers();
  const on = child.stdout.on.bind(child.stdout);
  child.stdout.on = (event, listener) => {
    const result = on(event, listener);
    if (event === 'data') subscribed.resolve();
    return result;
  };
  return { child, subscribed: subscribed.promise };
}

test('Redis fixture: fragments from different streams cannot authorize a port lookup', async () => {
  const { child, subscribed } = controlledChild();
  let queried = false;
  const starting = startRedisFixture({
    containerName: 'fixture',
    spawn: () => child,
    execFile: async (_, args) => {
      if (args[0] === 'port') queried = true;
      return { stdout: '127.0.0.1:6379' };
    },
    waitForTcp: async () => {},
  });

  await subscribed;
  child.stdout.emit('data', 'Ready to ');
  child.stderr.emit('data', 'accept connections');
  await new Promise((resolve) => setImmediate(resolve));
  child.emit('close', 1, null);

  await assert.rejects(starting, /exited code=1/u);
  assert.equal(queried, false);
});

test('Redis fixture: spawn failure before close never stops a namesake', async () => {
  const { child, subscribed } = controlledChild();
  const failure = new Error('docker unavailable');
  const stopped = [];
  const starting = startRedisFixture({
    containerName: 'occupied',
    spawn: () => child,
    execFile: async (_, args) => {
      if (args[0] === 'stop') stopped.push(args.at(-1));
      return { stdout: '' };
    },
  });

  await subscribed;
  child.emit('error', failure);
  setImmediate(() => child.emit('close', -1, null));

  await assert.rejects(starting, (error) => error === failure);
  assert.deepEqual(stopped, []);
});

const replacementId = 'a'.repeat(64);
for (const scenario of [
  { name: 'late ID', id: acquiredId, observed: acquiredId, stop: true },
  { name: 'missing ID' },
  { name: 'invalid ID', id: `${acquiredId}\n${replacementId}` },
  { name: 'already removed ID', id: acquiredId, observed: '' },
  { name: 'mismatched lookup', id: acquiredId, observed: replacementId, mismatch: true },
  { name: 'failed stop', id: acquiredId, observed: acquiredId, stop: true, failure: new Error('stop failed') },
]) {
  test(`Redis fixture: ${scenario.name} during shutdown preserves startup failure and stops only a confirmed ID`, async () => {
    const { child, subscribed } = controlledChild();
    const primary = new Error('startup failed');
    const calls = [];
    let cidPath;
    let clock = 0;
    child.kill = () => {
      calls.push('kill');
      queueMicrotask(() => {
        if (scenario.id) {
          writeFileSync(cidPath, scenario.id);
        }
        clock += 20;
        calls.push('close');
        child.emit('close', 0, null);
      });
      return true;
    };
    const starting = startRedisFixture({
      containerName: 'reusable-name',
      budgetMs: 100,
      now: () => clock,
      spawn: (_, args) => {
        cidPath = args[args.indexOf('--cidfile') + 1];
        return child;
      },
      execFile: async (_, args, { timeout }) => {
        if (args[0] === 'pull') return { stdout: '' };
        calls.push([args, timeout, readFileSync(cidPath, 'utf8')]);
        if (args[0] === 'ps') {
          clock += 30;
          return { stdout: scenario.observed };
        }
        if (scenario.failure) throw scenario.failure;
        return { stdout: acquiredId };
      },
    });
    await subscribed;

    child.emit('error', primary);

    await assert.rejects(starting, (error) => {
      if (scenario.mismatch || scenario.failure) {
        assert.ok(error instanceof AggregateError);
        assert.equal(error.errors[0], primary);
        if (scenario.mismatch) assert.match(error.errors[1].message, /unexpected container ID/u);
        else assert.equal(error.errors[1], scenario.failure);
      } else {
        assert.equal(error, primary);
      }
      return true;
    });
    const expected = ['kill', 'close'];
    if (scenario.id === acquiredId) {
      expected.push([['ps', '--all', '--quiet', '--no-trunc', '--filter', `id=${acquiredId}`], 80, acquiredId]);
    }
    if (scenario.stop) {
      expected.push([['stop', '--time', '1', acquiredId], 50, acquiredId]);
    }
    assert.deepEqual(calls, expected);
    assert.equal(existsSync(cidPath), false);
  });
}

test('Redis fixture: replacing the CID before cleanup and during lookup cannot transfer ownership', async () => {
  const { child, subscribed } = controlledChild();
  const primary = new Error('port failed');
  const calls = [];
  let cidPath;
  const starting = startRedisFixture({
    containerName: 'reusable-name',
    spawn: (command, args) => {
      cidPath = args[args.indexOf('--cidfile') + 1];
      return acquired(child)(command, args);
    },
    execFile: async (_, args) => {
      if (args[0] === 'pull') return { stdout: '' };
      if (args[0] === 'port') {
        writeFileSync(cidPath, replacementId);
        child.emit('close', 1, null);
        throw primary;
      }
      calls.push([args[0], args.at(-1)]);
      if (args[0] === 'ps') writeFileSync(cidPath, 'c'.repeat(64));
      return { stdout: acquiredId };
    },
  });
  await subscribed;

  child.stdout.emit('data', 'Ready to accept connections');

  await assert.rejects(starting, (error) => error === primary);
  assert.deepEqual(calls, [
    ['ps', `id=${acquiredId}`],
    ['stop', acquiredId],
  ]);
  assert.equal(existsSync(cidPath), false);
});

async function fixtureAfterCliLoss(execFile, now = () => 0) {
  const { child, subscribed } = controlledChild();
  const starting = startRedisFixture({
    containerName: 'reusable-name',
    budgetMs: 100,
    now,
    spawn: acquired(child),
    execFile: async (_, args, options) => {
      if (args[0] === 'pull') return { stdout: '' };
      if (args[0] === 'port') return { stdout: '127.0.0.1:6379' };
      return execFile(args, options.timeout);
    },
    waitForTcp: async () => {},
  });
  await subscribed;
  child.stdout.emit('data', 'Ready to accept connections');
  const fixture = await starting;
  child.emit('close', null, 'SIGKILL');
  return fixture;
}

test('Redis fixture: CLI loss still stops the acquired container once within the remaining budget', async () => {
  let clock = 0;
  const running = new Set([acquiredId, 'reusable-name']);
  const fixture = await fixtureAfterCliLoss(
    (args, timeout) => {
      if (args[0] === 'ps') {
        assert.equal(timeout, 100);
        assert.ok(args.includes(`id=${acquiredId}`));
        clock += 35;
        return { stdout: `${acquiredId}\n` };
      }
      assert.equal(args[0], 'stop');
      assert.equal(timeout, 65);
      assert.equal(running.delete(args.at(-1)), true);
      return { stdout: acquiredId };
    },
    () => clock,
  );
  clock = 500;

  await Promise.all([fixture.cleanup(), fixture.cleanup()]);
  await fixture.cleanup();

  assert.deepEqual([...running], ['reusable-name']);
});

test('Redis fixture: an already removed ID leaves a same-name replacement untouched', async () => {
  let observed = false;
  const fixture = await fixtureAfterCliLoss((args) => {
    assert.equal(args[0], 'ps', 'must not stop an absent ID or its namesake');
    assert.ok(args.includes(`id=${acquiredId}`));
    observed = true;
    return { stdout: '' };
  });

  await fixture.cleanup();

  assert.equal(observed, true);
});

test('Redis fixture: daemon lookup failure after CLI loss preserves the original error for each caller', async () => {
  const primary = new Error('consumer failed');
  const lookup = new Error('daemon unavailable');
  const fixture = await fixtureAfterCliLoss(() => {
    throw lookup;
  });

  const [consumer, teardown] = await Promise.allSettled([fixture.cleanup(primary), fixture.cleanup()]);

  assert.ok(consumer.reason instanceof AggregateError);
  assert.equal(consumer.reason.errors[0], primary);
  assert.equal(consumer.reason.errors[1], lookup);
  assert.equal(teardown.reason, lookup);
});

test('Redis fixture: unexpected lookup output is not proof of removal or ownership', async () => {
  const fixture = await fixtureAfterCliLoss((args) => {
    assert.equal(args[0], 'ps');
    return { stdout: 'a'.repeat(64) };
  });

  await assert.rejects(fixture.cleanup(), /unexpected container ID/u);
});

test('startup uses decreasing budgets and late cleanup gets its own deadline', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fluo-redis-success-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const diagnosticPath = join(directory, 'redis.json');
  const { child, subscribed } = controlledChild();
  const timeouts = [];
  let clock = 0;
  const starting = startRedisFixture({
    budgetMs: 100,
    containerName: 'fixture',
    diagnosticPath,
    now: () => clock,
    execFile: async (_command, args, options) => {
      timeouts.push([args[0], options.timeout]);
      if (args[0] === 'pull') clock = 20;
      if (args[0] === 'port') clock = 60;
      if (args[0] === 'stop') {
        clock += 30;
        child.emit('close', 0, null);
      }
      return { stdout: args[0] === 'port' ? '127.0.0.1:6379\n' : '' };
    },
    spawn: (...args) => {
      clock = 30;
      return acquired(child)(...args);
    },
    waitForTcp: async (_port, timeout) => {
      timeouts.push(['tcp', timeout]);
      clock = 80;
    },
  });
  await subscribed;
  clock = 40;
  child.stdout.emit('data', Buffer.from('Ready to accept connections'));
  const fixture = await starting;
  clock = 200;

  await assert.doesNotReject(fixture.cleanup());

  assert.equal(fixture.diagnostics.phases.at(-1).name, 'cleanup-close');
  assert.equal(fixture.diagnostics.phases.at(-1).status, 'passed');
  assert.throws(() => readFileSync(diagnosticPath), { code: 'ENOENT' });
  assert.deepEqual(timeouts, [
    ['pull', 100],
    ['port', 60],
    ['tcp', 40],
    ['stop', 100],
  ]);
  assert.equal(child.listenerCount('close'), 0);
  assert.equal(child.listenerCount('error'), 0);
  assert.equal(child.stdout.listenerCount('data'), 0);
  assert.equal(child.stderr.listenerCount('data'), 0);
});

for (const expired of [false, true]) {
  test(`startup ${expired ? 'expiry' : 'failure'} still stops and awaits the acquired child`, async () => {
    const { child, subscribed } = controlledChild();
    const failure = new Error('port failed');
    const stopping = Promise.withResolvers();
    const allowStop = Promise.withResolvers();
    const calls = [];
    let clock = 0;
    const starting = startRedisFixture({
      budgetMs: 100,
      containerName: 'fixture',
      now: () => clock,
      spawn: acquired(child),
      execFile: async (_command, args, options) => {
        calls.push([args[0], options.timeout]);
        if (args[0] === 'port') throw failure;
        if (args[0] === 'stop') {
          stopping.resolve();
          await allowStop.promise;
        }
        return { stdout: '' };
      },
    });
    let outcome;
    const settled = starting.then(
      (value) => {
        outcome = value;
      },
      (error) => {
        outcome = error;
      },
    );
    await subscribed;
    clock = expired ? 100 : 20;
    child.stdout.emit('data', Buffer.from('Ready to accept connections'));
    await stopping.promise;

    assert.equal(outcome, undefined);
    allowStop.resolve();
    await Promise.resolve();
    assert.equal(outcome, undefined);
    child.emit('close', 0, null);
    await settled;

    assert.deepEqual(
      calls,
      expired
        ? [
            ['pull', 100],
            ['stop', 100],
          ]
        : [
            ['pull', 100],
            ['port', 80],
            ['stop', 100],
          ],
    );
    if (expired) assert.match(outcome.message, /startup budget/u);
    else assert.equal(outcome, failure);
    assert.equal(child.listenerCount('close'), 0);
    assert.equal(child.stdout.listenerCount('data'), 0);
  });
}

test('an expired image pull cannot acquire a container', async () => {
  let clock = 0;
  let starts = 0;
  await assert.rejects(
    startRedisFixture({
      budgetMs: 100,
      containerName: 'fixture',
      now: () => clock,
      execFile: async () => {
        clock = 100;
        return { stdout: '' };
      },
      spawn: () => {
        starts += 1;
        throw new Error('expired container acquired');
      },
    }),
    /startup budget/u,
  );
  assert.equal(starts, 0);
});

test('cleanup bounds stop and child close with one fresh finite budget', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { child, subscribed } = controlledChild();
  const stopped = Promise.withResolvers();
  let clock = 0;
  const starting = startRedisFixture({
    budgetMs: 100,
    containerName: 'fixture',
    now: () => clock,
    spawn: acquired(child),
    waitForTcp: async () => {},
    execFile: async (_command, args) => {
      if (args[0] === 'stop') {
        clock += 70;
        t.mock.timers.tick(70);
        stopped.resolve();
      }
      return { stdout: args[0] === 'port' ? '127.0.0.1:6379\n' : '' };
    },
  });
  await subscribed;
  child.stdout.emit('data', Buffer.from('Ready to accept connections'));
  const fixture = await starting;
  clock = 200;
  const primary = new Error('consumer failed');
  const closing = fixture.cleanup(primary);
  let outcome;
  const settlement = closing.then(
    () => {
      outcome = 'fulfilled';
    },
    () => {
      outcome = 'rejected';
    },
  );
  await stopped.promise;
  // Drain the stop continuation so the close phase consumes only its remaining 30ms.
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  clock = 299;
  t.mock.timers.tick(29);
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(outcome, undefined);
    clock = 300;
    t.mock.timers.tick(1);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(outcome, 'rejected');
    await assert.rejects(
      closing,
      (error) =>
        error instanceof AggregateError &&
        error.errors[0] === primary &&
        /cleanup.*budget/u.test(error.errors[1]?.message),
    );
    assert.equal(child.listenerCount('close'), 0);
    assert.equal(child.listenerCount('error'), 0);
  } finally {
    child.emit('close', 0, null);
    await settlement;
  }
});

test('startup and stop failures retain exact identities and ordered phase diagnostics', async () => {
  const { child, subscribed } = controlledChild();
  const primary = new Error('port discovery failed');
  const cleanupError = Object.assign(new Error('stop failed'), { code: 1, stderr: 'cannot stop' });
  const directory = mkdtempSync(join(tmpdir(), 'fluo-redis-primary-'));
  const diagnosticPath = join(directory, 'redis.json');
  const starting = startRedisFixture({
    containerName: 'fixture',
    diagnosticPath,
    spawn: acquired(child),
    execFile: async (_command, args) => {
      if (args[0] === 'port') throw primary;
      if (args[0] === 'stop') throw cleanupError;
      return { stdout: '' };
    },
  });
  const rejected = assert.rejects(starting, (error) => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [primary, cleanupError]);
    assert.equal(error.errors[0], primary);
    assert.equal(error.errors[1], cleanupError);
    return true;
  });
  try {
    await subscribed;
    child.stdout.emit('data', Buffer.from('Ready to accept connections'));
    await rejected;

    const diagnostic = JSON.parse(readFileSync(diagnosticPath, 'utf8'));
    assert.deepEqual(
      diagnostic.phases.map(({ name, status }) => [name, status]),
      [
        ['image-pull', 'passed'],
        ['container-start', 'passed'],
        ['readiness-signal', 'passed'],
        ['port-discovery', 'failed'],
        ['cleanup', 'failed'],
      ],
    );
    assert.equal(diagnostic.phases.at(-1).stderr, 'cannot stop');
    assert.equal(child.listenerCount('close'), 0);
    assert.equal(child.listenerCount('error'), 0);
    assert.equal(child.stdout.listenerCount('data'), 0);
    assert.equal(child.stderr.listenerCount('data'), 0);
  } finally {
    child.emit('close', 1, null);
    rmSync(directory, { recursive: true, force: true });
  }
});

test('spawn error and terminal close before startup continuation are observed without stopping an unacquired container', async () => {
  const { child } = controlledChild();
  const primary = new Error('docker could not spawn');
  const commands = [];

  await assert.rejects(
    startRedisFixture({
      containerName: 'fixture',
      execFile: async (_command, args) => {
        commands.push(args[0]);
        return { stdout: '' };
      },
      spawn: () => {
        queueMicrotask(() => {
          child.emit('error', primary);
          child.emit('close', -1, null);
        });
        return child;
      },
    }),
    (error) => error === primary,
  );

  assert.deepEqual(commands, ['pull']);
  assert.equal(child.listenerCount('close'), 0);
  assert.equal(child.listenerCount('error'), 0);
  assert.equal(child.stdout.listenerCount('data'), 0);
  assert.equal(child.stderr.listenerCount('data'), 0);
});

test('readiness expires at the shared startup deadline after pull and spawn consume time', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const { child, subscribed } = controlledChild();
  const commands = [];
  let outcome;
  const starting = startRedisFixture({
    budgetMs: 100,
    containerName: 'fixture',
    execFile: async (_command, args, options) => {
      commands.push([args[0], options.timeout]);
      if (args[0] === 'pull') t.mock.timers.tick(20);
      if (args[0] === 'stop') {
        assert.equal(args.at(-1), acquiredId);
        child.emit('close', 0, null);
      }
      return { stdout: '' };
    },
    spawn: (...args) => {
      t.mock.timers.tick(10);
      return acquired(child)(...args);
    },
  }).then(
    (value) => {
      outcome = value;
    },
    (error) => {
      outcome = error;
    },
  );
  try {
    await subscribed;
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(69);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(outcome, undefined);
    assert.deepEqual(commands, [['pull', 100]]);

    t.mock.timers.tick(1);
    await new Promise((resolve) => setImmediate(resolve));

    assert.match(outcome?.message ?? '', /readiness.*startup budget/u);
    assert.deepEqual(commands, [
      ['pull', 100],
      ['stop', 100],
    ]);
    assert.equal(child.listenerCount('close'), 0);
    assert.equal(child.stdout.listenerCount('data'), 0);
  } finally {
    child.emit('close', 0, null);
    await starting;
  }
});
