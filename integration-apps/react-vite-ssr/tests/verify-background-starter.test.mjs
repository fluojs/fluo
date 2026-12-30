import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = process.env.FLUO_BACKGROUND_EVIDENCE;
if (!root) throw new Error('FLUO_BACKGROUND_EVIDENCE is required for subprocess regression evidence.');
const harness =
  process.env.FLUO_BACKGROUND_TEST_IMPLEMENTATION ??
  fileURLToPath(new URL('./verify-background-starter.mjs', import.meta.url));
const diagnostics = {
  'missing-module':
    '/consumer/src/app.ts:126:5: Browser module ./absent-page.tsx is not in the frozen tsconfig graph; use its build-mapped module literal.',
  'duplicate-route': 'Duplicate route registration detected for GET:/products/third:<none>.',
  'invalid-route':
    '@GET() path "/third/:" is invalid at segment ":": Parameter names must match /[a-zA-Z_][a-zA-Z0-9_]*/. Only literal segments and full-segment ":param" placeholders are supported.',
  'negative-types': 'src/acceptance-negative.ts(12,17): error TS2345: Argument is not assignable.',
};

async function productionLifecycle(t, mode) {
  mkdirSync(root, { recursive: true });
  const output = mkdtempSync(join(root, 'production-'));
  const directory = join(output, 'consumer');
  mkdirSync(join(directory, 'dist/server'), { recursive: true });
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({
      type: 'module',
      scripts: { start: 'node dist/server/main.js' },
    }),
  );
  writeFileSync(join(directory, 'playwright.config.ts'), 'export default {};\n');
  const events = [];
  let foreign;
  let foreignRequests = 0;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(new Error('Production lifecycle did not settle')),
    mode === 'malformed-readiness' ? 5_000 : 30_000,
  );
  let child;
  let terminalClosed;
  let raw;
  t.after(async () => {
    clearTimeout(timeout);
    child?.kill('SIGTERM');
    if (terminalClosed) await terminalClosed;
    if (raw) {
      raw.end();
      await finished(raw);
    }
    if (foreign?.listening) {
      const closed = once(foreign, 'close');
      foreign.close();
      await closed;
    }
    writeFileSync(join(output, 'events.json'), JSON.stringify({ mode, events, foreignRequests }, null, 2));
  });
  if (mode === 'occupied') {
    foreign = createServer((socket) => {
      foreignRequests++;
      socket.resume();
      socket.end('HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\nforeign');
    });
    const listening = once(foreign, 'listening', { signal: controller.signal });
    foreign.listen(44982, '127.0.0.1');
    await listening;
    events.push({ state: 'foreign-listening', port: foreign.address().port });
  }
  const source =
    mode === 'early-close'
      ? 'process.exit(0);\n'
      : mode === 'early-error'
        ? 'throw new Error("startup failure");\n'
        : `
      import { createServer } from 'node:http';
      const server = createServer((request, response) => {
        response.end('owned');
        if (request.url === '/exit') setImmediate(() => server.close(() => process.exit(0)));
      });
      process.on('SIGTERM', () => server.close(() => process.exit(0)));
      server.listen(Number(process.env.PORT), '127.0.0.1', () => {
        const url = ${JSON.stringify(mode)} === 'malformed-readiness'
          ? 'http://127.0.0.1:65536'
          : 'http://127.0.0.1:' + server.address().port;
        process.stdout.write('FLUO_REACT_RE');
        setImmediate(() => process.stdout.write('ADY ' + url + '\\n'));
      });
    `;
  writeFileSync(join(directory, 'dist/server/main.js'), source);
  const driver = `
    import assert from 'node:assert/strict';
    import cp from 'node:child_process';
    import { once } from 'node:events';
    import { readFileSync } from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const mode = ${JSON.stringify(mode)};
    const directory = ${JSON.stringify(directory)};
    const spawn = cp.spawn;
    let listenerClosed;
    cp.spawn = (executable, args, options) => {
      const child = spawn(mode === 'spawn-error' ? directory + '/absent-node' : executable, args, options);
      listenerClosed = new Promise((done) => child.once('close', done));
      return child;
    };
    syncBuiltinESMExports();
    const { createCommandRunner } = await import(${JSON.stringify(harness)});
    const commands = [];
    const runner = createCommandRunner(${JSON.stringify(join(output, 'capture'))}, commands);
    const binding = {};
    let consumed = false;
    let failure;
    try {
      await runner.withProductionServer(directory, binding, async ({ url, config }) => {
        consumed = true;
        assert.equal(new URL(url).hostname, '127.0.0.1');
        assert.notEqual(new URL(url).port, '0');
        if (mode === 'occupied') assert.notEqual(new URL(url).port, '44982');
        assert.equal(readFileSync(config, 'utf8'),
          "import config from './playwright.config.ts';\\n"
          + 'export default { ...config, metadata: { ...config.metadata, ownedProductionURL: '
          + JSON.stringify(url) + ' }, webServer: undefined, use: { ...config.use, baseURL: '
          + JSON.stringify(url) + ' } };\\n');
        if (mode === 'SIGINT' || mode === 'SIGTERM') {
          const received = once(process, mode);
          process.kill(process.pid, mode);
          await received;
        } else {
          const response = await fetch(url + (mode === 'close-after-ready' ? '/exit' : '/'));
          assert.equal(await response.text(), 'owned');
          if (mode === 'close-after-ready') await listenerClosed;
        }
      });
    } catch (error) { failure = error.message; }
    finally { runner.dispose(); }
    if (listenerClosed) await listenerClosed;
    process.send({ consumed, failure, binding, commands });
    process.disconnect();
  `;
  child = spawn(process.execPath, ['--input-type=module', '-e', driver], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  terminalClosed = new Promise((done) => child.once('close', done));
  const closed = once(child, 'close', { signal: controller.signal });
  const observed = new Promise((done, reject) => {
    child.once('message', done);
    child.once('error', reject);
    child.once('close', () => reject(new Error('Production driver closed without a lifecycle result')));
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
  });
  raw = createWriteStream(join(output, 'driver.log'));
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => raw.write(chunk));

  const [result, [exit, signal]] = await Promise.all([observed, closed]);

  events.push(result);
  assert.equal(exit, 0);
  assert.equal(signal, null);
  assert.deepEqual(result.commands, []);
  assert.equal(result.binding.close, true);
  assert.equal(result.binding.active, false);
  const success = mode === 'occupied' || mode === 'split';
  assert.equal(Boolean(result.failure), !success);
  assert.equal(result.consumed, !['early-close', 'early-error', 'spawn-error', 'malformed-readiness'].includes(mode));
  if (mode === 'malformed-readiness') {
    assert.equal(result.binding.ready, undefined);
    assert.equal(result.binding.config, undefined);
    assert.equal(result.binding.stopRequested, true);
    assert.equal(result.binding.forced, false);
  }
  if (success) {
    assert.equal(result.binding.ready.pid, result.binding.pid);
    assert.equal(result.binding.env.PORT, '0');
    assert.equal(result.binding.env.FLUO_REACT_TEST_READY, '1');
    assert.equal(result.binding.cancelled, false);
    assert.equal(result.binding.forced, false);
    assert.equal(result.binding.exit, 0);
  }
  if (foreign) {
    assert.equal(foreign.listening, true);
    assert.equal(foreignRequests, 0);
    const response = await fetch('http://127.0.0.1:44982');
    assert.equal(await response.text(), 'foreign');
    assert.equal(foreignRequests, 1);
  }
}

for (const mode of [
  'occupied',
  'split',
  'early-close',
  'early-error',
  'spawn-error',
  'malformed-readiness',
  'close-after-ready',
  'SIGINT',
  'SIGTERM',
]) {
  test(`withProductionServer: ${mode} -> authenticates readiness and closes only the owned direct listener`, (t) =>
    productionLifecycle(t, mode));
}

async function descendantLifecycle(t, signal, mode, afterSettlement = false) {
  mkdirSync(root, { recursive: true });
  const output = mkdtempSync(join(root, 'descendants-'));
  const controller = new AbortController();
  const timeout = setTimeout(
    () =>
      controller.abort(
        new assert.AssertionError({
          message: 'Owned grandchildren must release inherited pipes and sockets before command settlement',
        }),
      ),
    15_000,
  );
  const pids = new Set();
  const sockets = [];
  const socketClosures = [];
  const socketErrors = [];
  const ready = new Set();
  const exited = new Set();
  const registered = new Set();
  const nested = mode.startsWith('nested');
  let leader;
  let leaderKilled = false;
  let settled = false;
  const events = [];
  let child;
  let triggered = false;
  const count = mode === 'parallel' || nested ? 2 : 1;
  const trigger = () => {
    if (triggered || ready.size !== count || mode === 'normal') return;
    if ((mode === 'parent-exit' || mode === 'forced-exit') && exited.size !== count) return;
    if (mode === 'nested-forced') {
      if (registered.size !== count) return;
      if (!leaderKilled) {
        leaderKilled = true;
        process.kill(leader, 'SIGKILL');
        return;
      }
      if (!exited.has(0) || (afterSettlement && !settled)) return;
    }
    triggered = true;
    child.kill(signal);
  };
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', (error) => socketErrors.push(error.code));
    const closure = new Promise((done, reject) => {
      socket.once('close', done);
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    void closure.catch(() => {});
    socketClosures.push(closure);
    let pending = '';
    socket.on('data', (chunk) => {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        events.push(event);
        if (event.state === 'ready') {
          pids.add(event.pid);
          pids.add(event.parent);
          ready.add(event.id);
        }
        if (mode === 'normal' && event.state === 'stopped') socket.write('release\n');
      }
      trigger();
    });
    socket.resume();
  });
  const listening = once(server, 'listening', { signal: controller.signal });
  server.listen(0, '127.0.0.1');
  await listening;
  const grandchild = (id) => `
    const socket = require('node:net').connect(${server.address().port}, '127.0.0.1');
    const emit = (state) => socket.write(JSON.stringify({ id: ${JSON.stringify(id)}, pid: process.pid, parent: process.ppid, state }) + '\\n');
    let stopped = false;
    let released = false;
    const finish = () => { if (stopped && released) socket.end(() => process.exit(0)); };
    socket.on('data', () => { released = true; finish(); });
    process.on('SIGTERM', () => {
      ${mode === 'stubborn' ? '' : "if (stopped) return; stopped = true; emit('stopped'); finish();"}
    });
    socket.on('connect', () => { console.log('GRANDCHILD_READY ' + process.pid); emit('ready'); if (process.send) process.send('ready'); });
  `;
  const parent = (id) => `
    const cp = require('node:child_process');
    const script = ${JSON.stringify(grandchild(id))};
    if (${JSON.stringify(mode)} === 'active-sync' || ${JSON.stringify(mode)} === 'stubborn') {
      cp.spawnSync(process.execPath, ['-e', script], { stdio: 'inherit' });
    } else {
      const child = cp.spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
      child.on('message', () => {
        if (${JSON.stringify(mode)} === 'parent-exit' || ${JSON.stringify(mode)} === 'normal') process.exit(0);
        if (${JSON.stringify(mode)} === 'forced-exit') process.kill(process.pid, 'SIGTERM');
      });
      if (${JSON.stringify(mode)} !== 'forced-exit') process.on('SIGTERM', () => child.kill('SIGTERM'));
      child.on('close', () => process.exit(0));
    }
  `;
  const scripts = Array.from({ length: count }, (_, i) => parent(String(i)));
  const inner = `
    if (${JSON.stringify(mode)} === 'nested-late') {
      const send = process.send.bind(process);
      const pending = [];
      process.send = (message) => {
        if (message.action === 'register') { pending.push(message); return true; }
        return send(message);
      };
      process.on('SIGTERM', () => { for (const message of pending.splice(0)) send(message); });
    }
    import { createCommandRunner } from ${JSON.stringify(harness)};
    const commands = [];
    const { run, dispose } = createCommandRunner(${JSON.stringify(join(output, 'inner'))}, commands);
    const results = await Promise.allSettled(${JSON.stringify(scripts)}.map((script, i) =>
      run('inner-' + i, ['-e', script], process.cwd(), {}, process.execPath)));
    dispose();
    if (results.some(({ status }) => status === 'rejected')) process.exitCode = 1;
  `;
  const driver = `
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const spawn = cp.spawn;
    cp.spawn = (...args) => {
      const child = spawn(...args);
      process.send({ ownedLeader: child.pid });
      child.on('owned-descendant', (pid) => process.send({ registered: pid }));
      child.once('exit', () => process.send({ leaderExit: 0 }));
      return child;
    };
    syncBuiltinESMExports();
    const { createCommandRunner } = await import(${JSON.stringify(harness)});
    const listeners = [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')];
    const commands = [];
    const { run, dispose } = createCommandRunner(${JSON.stringify(join(output, 'outer'))}, commands);
    let cancellations = 0;
    let repeated;
    const repetition = new Promise((done) => { repeated = done; });
    const acknowledge = () => { process.send({ cancellation: ++cancellations }); if (cancellations === 2) repeated(); };
    process.on(${JSON.stringify(signal)}, acknowledge);
    process.channel.ref();
    const scripts = ${JSON.stringify(nested ? [inner] : scripts)};
    const results = await Promise.allSettled(scripts.map((script, i) =>
      run('owned-' + i, [${nested ? "'--input-type=module'," : ''} '-e', script], process.cwd(), {}, process.execPath)));
    if (${afterSettlement}) process.send({ settled: true });
    // A killed leader can settle before the parent receives its exit over IPC.
    // Keep both handlers installed until the parent completes the two-signal exchange.
    if (${mode !== 'normal'}) await repetition;
    let laterFailure;
    try { await run('later', ['-e', 'console.log("LATER")'], process.cwd(), {}, process.execPath); }
    catch (error) { laterFailure = error.message; }
    dispose(); process.off(${JSON.stringify(signal)}, acknowledge);
    process.send({ result: { commands, cancellations, results: results.map(({ status }) => status), laterFailure,
      listenersRestored: listeners.every((count, i) => count === process.listenerCount(['SIGINT', 'SIGTERM'][i])) } });
    process.disconnect();
  `;
  child = spawn(process.execPath, ['--input-type=module', '-e', driver], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const raw = createWriteStream(join(output, 'driver.log'));
  const terminalClosed = once(child, 'close');
  const closed = once(child, 'close', { signal: controller.signal });
  const observed = new Promise((resolveResult, rejectResult) => {
    child.on('message', (message) => {
      if (message.ownedLeader !== undefined) {
        leader = message.ownedLeader;
        pids.add(leader);
        trigger();
      } else if (message.registered !== undefined) {
        registered.add(message.registered);
        trigger();
      } else if (message.leaderExit !== undefined) {
        exited.add(message.leaderExit);
        trigger();
      } else if (message.settled) {
        settled = true;
        trigger();
      } else if (message.cancellation === 1) child.kill(signal);
      else if (message.cancellation === 2 && mode !== 'nested-forced') {
        for (const socket of sockets) socket.write('release\n');
      } else if (message.result) resolveResult(message.result);
    });
    controller.signal.addEventListener('abort', () => rejectResult(controller.signal.reason), { once: true });
  });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => raw.write(chunk));
  t.after(async () => {
    clearTimeout(timeout);
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
    child.kill('SIGKILL');
    await terminalClosed;
    for (const socket of sockets) socket.destroy();
    server.close();
    raw.end();
    await finished(raw);
    writeFileSync(
      join(output, 'socket-events.json'),
      JSON.stringify(
        { signal, mode, ready: [...ready], exited: [...exited], registered: [...registered], events },
        null,
        2,
      ),
    );
  });

  const [result, [exit, exitSignal]] = await Promise.all([observed, closed]);
  await Promise.all(socketClosures);

  assert.equal(exit, 0, JSON.stringify({ exitSignal, cancellations: result.cancellations, signal, mode }));
  assert.equal(exitSignal, null);
  assert.equal(result.cancellations, mode === 'normal' ? 0 : 2);
  assert.equal(ready.size, count);
  assert.equal(sockets.length, count);
  assert.deepEqual(
    socketErrors.filter((code) => mode !== 'nested-forced' || code !== 'ECONNRESET'),
    [],
  );
  assert.equal(result.listenersRestored, true);
  if (mode === 'nested-late' || mode === 'nested-forced') assert.equal(registered.size, 2);
  if (mode === 'nested-forced') assert.equal(result.commands[0].signal, 'SIGKILL');
  assert.equal(result.commands.length, mode === 'normal' ? 2 : nested ? 1 : scripts.length);
  assert.deepEqual(
    result.results,
    Array.from({ length: nested ? 1 : scripts.length }, () => (mode === 'normal' ? 'fulfilled' : 'rejected')),
  );
  if (mode === 'normal') assert.equal(result.laterFailure, undefined);
  else assert.match(result.laterFailure, /no command started/u);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`run descendants: ${signal} after nested group settlement -> acknowledges both signals before disposal`, (t) =>
    descendantLifecycle(t, signal, 'nested-forced', true));
  for (const mode of [
    'active-sync',
    'parallel',
    'parent-exit',
    'forced-exit',
    'stubborn',
    'nested',
    'nested-forced',
    'nested-late',
    'normal',
  ]) {
    test(`run descendants: ${signal} ${mode} -> settles real inherited pipes and owned sockets`, (t) =>
      descendantLifecycle(t, signal, mode));
  }
}

async function exercise(t, options) {
  mkdirSync(root, { recursive: true });
  const output = mkdtempSync(join(root, 'process-'));
  const driver = `
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const spawn = cp.spawn;
    cp.spawn = (...args) => {
      const child = spawn(...args);
      let stdout = '';
      let ready = false;
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
        if (!ready && stdout.includes('READY\\n')) {
          ready = true;
          process.send('ready');
        }
      });
      return child;
    };
    syncBuiltinESMExports();
    import { once } from 'node:events';
    import { createCommandRunner, authoringRejections } from ${JSON.stringify(harness)};
    const options = ${JSON.stringify(options)};
    const commands = [];
    const { run, dispose } = createCommandRunner(${JSON.stringify(output)}, commands);
    const expected = options.kind ? authoringRejections[options.kind] : false;
    const failures = [];
    process.channel.ref();
    if (options.between) await run('first', ['-e', 'process.stdout.write("SUCCESS\\\\n")'], process.cwd(), {}, process.execPath);
    if (options.before || options.between) {
      const received = once(process, options.cancel);
      process.send('ready');
      await received;
    }
    if (!options.before && !options.between) {
      try { await run('first', ['-e', options.script], process.cwd(), {}, process.execPath, expected,
        options.kind === 'negative-types' ? 2 : 1); }
      catch (error) { failures.push(error.message); }
    }
    try { await run('later', ['-e', 'process.stdout.write("LATER\\\\n")'], process.cwd(), {}, process.execPath); }
    catch (error) { failures.push(error.message); }
    dispose();
    process.send({ failures, commands });
    process.disconnect();
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', driver], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  t.after(() => {
    clearTimeout(timeout);
    child.kill('SIGKILL');
  });
  const closed = once(child, 'close', { signal: controller.signal });
  const result = new Promise((resolve, reject) => {
    child.on('message', (message) => {
      if (message === 'ready') child.kill(options.cancel);
      else resolve(message);
    });
    controller.signal.addEventListener('abort', () => reject(new Error('Process result timeout')), { once: true });
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  child.stdout.resume();

  const observed = await result;
  const [exit, signal] = await closed;
  assert.equal(exit, 0, stderr);
  assert.equal(signal, null);
  return observed;
}

for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`run: child ${signal} with null exit -> rejects and cancels later commands`, async (t) => {
    const result = await exercise(t, {
      kind: 'duplicate-route',
      script: `process.kill(process.pid, ${JSON.stringify(signal)})`,
    });

    assert.equal(result.commands[0].exit, null);
    assert.equal(result.commands[0].signal, signal);
    assert.equal(result.failures.length, 2);
    assert.equal(result.commands.length, 1);
  });

  test(`run: parent ${signal} during child -> rejects even intended diagnostic and exit one`, async (t) => {
    const result = await exercise(t, {
      kind: 'duplicate-route',
      cancel: signal,
      script: `require('node:net').createServer().listen(0, () => console.log('READY'));
        process.on('SIGTERM', () => { console.error(${JSON.stringify(diagnostics['duplicate-route'])}); process.exit(1); });`,
    });

    assert.equal(result.commands[0].exit, 1);
    assert.equal(result.failures.length, 2);
    assert.equal(result.commands.length, 1);
  });

  for (const phase of ['before', 'between']) {
    test(`run: ${signal} ${phase} subprocesses -> no later command starts`, async (t) => {
      const result = await exercise(t, { [phase]: true, cancel: signal });

      assert.equal(result.failures.length, 1);
      assert.equal(result.commands.length, phase === 'between' ? 1 : 0);
    });
  }
}

for (const [kind, diagnostic] of Object.entries(diagnostics)) {
  const validationExit = kind === 'negative-types' ? 2 : 1;
  for (const [scenario, script, rejected] of [
    ['intended diagnostic', `console.error(${JSON.stringify(diagnostic)}); process.exit(${validationExit})`, false],
    ['unrelated failure', `console.error("unrelated tool failure"); process.exit(${validationExit})`, true],
    ['missing diagnostic', `process.exit(${validationExit})`, true],
    [
      'wrong exit code',
      `console.error(${JSON.stringify(diagnostic)}); process.exit(${validationExit === 1 ? 2 : 1})`,
      true,
    ],
    [
      'wrong identity',
      `console.error(${JSON.stringify(diagnostic.replaceAll('third', 'other').replaceAll('absent-page', 'other-page').replaceAll('(12,17)', '(11,17)'))}); process.exit(${validationExit})`,
      true,
    ],
    ['unexpected success', `console.error(${JSON.stringify(diagnostic)}); process.exit(0)`, true],
  ]) {
    test(`run: ${kind} ${scenario} -> ${rejected ? 'rejects' : 'accepts normal validation failure'}`, async (t) => {
      const result = await exercise(t, { kind, script });

      assert.equal(result.failures.length, rejected ? 1 : 0);
      assert.equal(result.commands.length, 2);
    });
  }
}

test('run: normal positive exit zero -> accepts and runs next command', async (t) => {
  const result = await exercise(t, { script: 'process.stdout.write("SUCCESS\\n")' });

  assert.deepEqual(result.failures, []);
  assert.equal(result.commands.length, 2);
  assert.equal(result.commands[0].exit, 0);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  for (const firstExit of [null, 'success', 'validation', 'failure', 'signal']) {
    test(`run: parallel children, first ${firstExit ?? 'still live'}, parent ${signal} -> terminates every owned child and blocks later commands`, async (t) => {
      mkdirSync(root, { recursive: true });
      const output = mkdtempSync(join(root, 'parallel-process-'));
      const leaf = (id) => `
        const emit = (state) => console.log('CHILD_EVENT ' + JSON.stringify({ id: ${JSON.stringify(id)}, pid: process.pid, state }));
        process.on('SIGTERM', () => { emit('stopped'); process.exit(0); });
        process.on('SIGUSR2', () => {
          emit('released');
          if (${JSON.stringify(firstExit)} === 'signal') {
            process.removeAllListeners('SIGTERM');
            process.kill(process.pid, 'SIGTERM');
          } else {
            if (${JSON.stringify(firstExit)} === 'validation') console.error(${JSON.stringify(diagnostics['duplicate-route'])});
            process.exit(${firstExit === 'validation' || firstExit === 'failure' ? 1 : 0});
          }
        });
        require('node:net').createServer().listen(0, () => emit('ready'));
      `;
      const driver = `
        import cp from 'node:child_process';
        import { syncBuiltinESMExports } from 'node:module';
        const spawn = cp.spawn;
        cp.spawn = (...args) => {
          const child = spawn(...args);
          let pending = '';
          child.stdout.on('data', (chunk) => {
            pending += chunk;
            const lines = pending.split('\\n');
            pending = lines.pop();
            for (const line of lines) {
              if (line.startsWith('CHILD_EVENT ')) {
                process.send({ event: JSON.parse(line.slice('CHILD_EVENT '.length)) });
              }
            }
          });
          return child;
        };
        syncBuiltinESMExports();
        import { createCommandRunner, authoringRejections } from ${JSON.stringify(harness)};
        const commands = [];
        const { run, dispose } = createCommandRunner(${JSON.stringify(output)}, commands);
        process.channel.ref();
        const first = run('first', ['-e', ${JSON.stringify(leaf('first'))}], process.cwd(), {}, process.execPath,
          ${firstExit === 'validation' ? "authoringRejections['duplicate-route']" : 'false'});
        const second = run('second', ['-e', ${JSON.stringify(leaf('second'))}], process.cwd(), {}, process.execPath);
        const completed = (result) => { process.send('first-complete'); return result; };
        const results = await Promise.allSettled([first.then(completed, (error) => { completed(); throw error; }), second]);
        let laterFailure;
        try { await run('later', ['-e', 'console.log("LATER")'], process.cwd(), {}, process.execPath); }
        catch (error) { laterFailure = error.message; }
        dispose();
        process.send({ commands, results: results.map(({ status }) => status), laterFailure });
        process.disconnect();
      `;
      const child = spawn(process.execPath, ['--input-type=module', '-e', driver], {
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      });
      const controller = new AbortController();
      const pids = new Map();
      const events = [];
      const timeout = setTimeout(() => controller.abort(), 10_000);
      const closed = once(child, 'close', { signal: controller.signal });
      // Subscribe to both terminal outcomes before releasing either process.
      const observed = new Promise((resolve, reject) => {
        child.on('message', (message) => {
          if (message.event) {
            const event = message.event;
            events.push(event);
            if (event.state !== 'ready') return;
            pids.set(event.id, event.pid);
            if (pids.size === 2) {
              if (firstExit === null) child.kill(signal);
              else process.kill(pids.get('first'), 'SIGUSR2');
            }
          } else if (message === 'first-complete') {
            if (firstExit !== null) child.kill(signal);
          } else resolve(message);
        });
        controller.signal.addEventListener(
          'abort',
          () => {
            reject(new assert.AssertionError({ message: 'Every owned child must close after parent cancellation' }));
          },
          { once: true },
        );
      });
      const outcome = Promise.all([observed, closed]);
      t.after(() => {
        clearTimeout(timeout);
        for (const pid of pids.values()) {
          try {
            process.kill(pid, 'SIGKILL');
          } catch (error) {
            if (error.code !== 'ESRCH') throw error;
          }
        }
        child.kill('SIGKILL');
      });
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += chunk;
      });
      child.stdout.resume();

      const [result, [exit, exitSignal]] = await outcome;

      assert.equal(exit, 0, stderr);
      assert.equal(exitSignal, null);
      assert.equal(result.commands.length, 2);
      assert.match(result.laterFailure, /no command started/u);
      assert.equal(result.results[1], 'rejected');
      assert.equal(result.results[0], firstExit === 'success' || firstExit === 'validation' ? 'fulfilled' : 'rejected');
      assert.deepEqual(
        events
          .filter(({ state }) => state === 'stopped')
          .map(({ id }) => id)
          .sort(),
        firstExit === null ? ['first', 'second'] : ['second'],
      );
      for (const pid of pids.values()) {
        assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      }
    });
  }
}
