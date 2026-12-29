import { createConnection } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { loadEnvironmentLock } from '../ci/verification-environment.mjs';
import { subsequent, withCleanup } from '../ci/verification-failure.mjs';
import { packageNamespace } from '../ci/verification-loopback.mjs';
import { checkRedisOwner, reserveRedisPort } from './redis-loopback.mjs';

export const REDIS_NATIVE_FIXTURE_BUDGET_MS = 60_000;
export const REDIS_NATIVE_FIXTURE_IMAGE = loadEnvironmentLock().redis.image;

export function redisReady(chunks) {
  return chunks.join('').includes('Ready to accept connections');
}
export function parseRedisPort(output) {
  const value = Number(output.trim().split(':').at(-1));
  if (!Number.isInteger(value) || value <= 0 || value > 65535) {
    throw new TypeError(`Invalid Redis fixture port: ${output}`);
  }
  return value;
}

function waitForTcpPort(port, budgetMs) {
  return new Promise((resolve, reject) => {
    let socket;
    let retry;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(retry);
      socket?.destroy();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error(`Redis fixture TCP readiness exceeded ${budgetMs}ms`)), budgetMs);
    const attempt = () => {
      socket = createConnection({ host: '127.0.0.1', port });
      socket.once('connect', () => finish());
      socket.once('error', () => {
        socket.destroy();
        if (!settled) retry = setTimeout(attempt, 25);
      });
    };
    attempt();
  });
}

export async function startRedisFixture({
  containerName,
  diagnosticPath,
  execFile,
  now = () => Date.now(),
  spawn,
  waitForTcp = waitForTcpPort,
  budgetMs = REDIS_NATIVE_FIXTURE_BUDGET_MS,
}) {
  const started = now();
  const diagnostics = { budgetMs, containerName, image: REDIS_NATIVE_FIXTURE_IMAGE, phases: [] };
  const writeDiagnostics = () => {
    if (!diagnosticPath) return;
    mkdirSync(dirname(resolve(diagnosticPath)), { recursive: true });
    writeFileSync(diagnosticPath, `${JSON.stringify({ ...diagnostics, elapsedMs: now() - started }, null, 2)}\n`);
  };
  const evidence = (value, error) => ({
    exitCode: Number.isInteger(error?.code) ? error.code : Number.isInteger(value?.code) ? value.code : null,
    signal: error?.signal ?? value?.signal ?? null,
    spawnError: error && !Number.isInteger(error.code) ? error.message : null,
    stderr: typeof (error?.stderr ?? value?.stderr) === 'string' ? (error?.stderr ?? value?.stderr) : '',
    stdout: typeof (error?.stdout ?? value?.stdout) === 'string' ? (error?.stdout ?? value?.stdout) : '',
  });
  const phase = async (name, command, argv, operation) => {
    const phaseStarted = now();
    try {
      const value = await operation();
      diagnostics.phases.push({
        argv,
        command,
        elapsedMs: now() - phaseStarted,
        ...evidence(value),
        name,
        status: 'passed',
      });
      return value;
    } catch (error) {
      diagnostics.phases.push({
        argv,
        command,
        elapsedMs: now() - phaseStarted,
        error: error instanceof Error ? error.message : String(error),
        ...evidence(null, error),
        name,
        status: 'failed',
      });
      throw error;
    }
  };
  const bounded = (name, deadline = started + budgetMs, boundary = 'startup') => {
    const timeout = deadline - now();
    if (timeout <= 0) throw new Error(`Redis fixture ${name} exceeded total ${budgetMs}ms ${boundary} budget`);
    return timeout;
  };
  const exec = (name, argv) => phase(name, 'docker', argv, () => execFile('docker', argv, { timeout: bounded(name) }));
  let child;
  let cidDirectory;
  let containerId;
  let reservation;
  const discardCid = () => {
    const path = cidDirectory;
    cidDirectory = undefined;
    if (path) rmSync(path, { recursive: true, force: true });
  };
  const acquiredId = () => {
    const path = resolve(cidDirectory, 'id');
    if (!existsSync(path)) return undefined;
    const id = readFileSync(path, 'utf8').trim();
    return /^[a-f0-9]{64}$/u.test(id) ? id : undefined;
  };
  const stdoutChunks = [];
  const stderrChunks = [];
  let closed = false;
  let closedSignal;
  let readinessSignal;
  let timer;
  let onClose;
  let removeReadinessListeners = () => {};
  const release = async () => {
    const deadline = now() + budgetMs;
    let cleanupTimer;
    try {
      if (child) {
        const timeout = bounded('cleanup', deadline, 'cleanup');
        const expired = new Promise((_, reject) => {
          cleanupTimer = setTimeout(
            () => reject(new Error(`Redis fixture cleanup exceeded total ${budgetMs}ms cleanup budget`)),
            timeout,
          );
        });
        const waitForClose = () =>
          phase('cleanup-close', 'docker', ['run', containerName], () => {
            bounded('cleanup-close', deadline, 'cleanup');
            return Promise.race([closedSignal, expired]);
          });
        let id = containerId ?? acquiredId();
        const shouldCloseFirst = !id && !closed;
        if (shouldCloseFirst) {
          child.kill();
          await waitForClose();
          id = acquiredId();
        }
        // A closed docker run client can leave the daemon's container running.
        let present = Boolean(id);
        if (closed && id) {
          const lookup = ['ps', '--all', '--quiet', '--no-trunc', '--filter', `id=${id}`];
          const result = await phase('cleanup-lookup', 'docker', lookup, async () => {
            const value = await Promise.race([
              execFile('docker', lookup, { timeout: bounded('cleanup-lookup', deadline, 'cleanup') }),
              expired,
            ]);
            const observed = value.stdout.trim();
            if (observed && observed !== id) throw new Error('Redis fixture lookup returned unexpected container ID');
            return value;
          });
          present = result.stdout.trim() === id;
        }
        if (present) {
          const stop = ['stop', '--time', '1', id];
          await phase('cleanup', 'docker', stop, () =>
            Promise.race([
              execFile('docker', stop, {
                timeout: bounded('cleanup', deadline, 'cleanup'),
              }),
              expired,
            ]),
          );
        }
        if (!shouldCloseFirst) {
          await waitForClose();
        }
      }
    } finally {
      clearTimeout(cleanupTimer);
      removeReadinessListeners();
      if (child && onClose) child.removeListener('close', onClose);
    }
  };
  let releasePromise;
  const cleanup = async (primaryError) => {
    let failure;
    try {
      releasePromise ??= release();
      await releasePromise;
    } catch (cleanupError) {
      failure =
        primaryError === undefined
          ? cleanupError
          : new AggregateError([primaryError, cleanupError], 'Redis fixture startup and cleanup failed');
    }
    if (failure || primaryError !== undefined) {
      try {
        writeDiagnostics();
      } catch (error) {
        throw subsequent(failure ?? primaryError, error);
      }
    }
    if (failure) throw failure;
  };
  try {
    const namespace = await packageNamespace(exec);
    await exec('image-pull', ['pull', REDIS_NATIVE_FIXTURE_IMAGE]);
    cidDirectory = mkdtempSync(resolve(tmpdir(), 'fluo-redis-'));
    if (namespace) {
      reservation = await phase('port-reservation', 'tcp', ['127.0.0.1'], () =>
        reserveRedisPort(bounded('port-reservation')),
      );
    }
    const runArgs = [
      'run',
      '--pull',
      'never',
      '--rm',
      '--name',
      containerName,
      '--cidfile',
      resolve(cidDirectory, 'id'),
      ...(namespace ? ['--network', `container:${namespace}`] : ['-p', '127.0.0.1::6379']),
      REDIS_NATIVE_FIXTURE_IMAGE,
      'redis-server',
      '--save',
      '',
      '--appendonly',
      'no',
      ...(reservation
        ? ['--bind', '127.0.0.1', '--port', String(reservation.port), '--dbfilename', reservation.filename]
        : []),
    ];
    await phase('container-start', 'docker', runArgs, () => {
      bounded('container-start');
      child = spawn('docker', runArgs);
      closedSignal = new Promise((resolve) => {
        onClose = (code, signal) => {
          closed = true;
          resolve({ code, signal });
        };
        child.once('close', onClose);
      });
      readinessSignal = new Promise((resolve, reject) => {
        const observe = (target) => (chunk) => {
          target.push(chunk.toString());
          if (redisReady(target))
            resolve({
              stderr: stderrChunks.join(''),
              stdout: stdoutChunks.join(''),
            });
        };
        const onStdout = observe(stdoutChunks);
        const onStderr = observe(stderrChunks);
        const onExit = (code, signal) =>
          reject(
            Object.assign(new Error(`Redis fixture exited code=${code} signal=${signal}`), {
              code,
              signal,
              stderr: stderrChunks.join(''),
              stdout: stdoutChunks.join(''),
            }),
          );
        child.stdout.on('data', onStdout);
        child.stderr.on('data', onStderr);
        child.once('error', reject);
        child.once('close', onExit);
        removeReadinessListeners = () => {
          child.stdout.removeListener('data', onStdout);
          child.stderr.removeListener('data', onStderr);
          child.removeListener('error', reject);
          child.removeListener('close', onExit);
        };
      });
    });
    await phase('readiness-signal', 'docker', runArgs, () =>
      Promise.race([
        readinessSignal,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Redis fixture readiness exceeded total ${budgetMs}ms startup budget`)),
            bounded('readiness-signal'),
          );
        }),
      ]),
    ).finally(() => {
      clearTimeout(timer);
      removeReadinessListeners();
    });
    containerId = acquiredId();
    if (!containerId) throw new Error('Redis fixture missing container ID after readiness');
    const port =
      reservation?.port ?? parseRedisPort((await exec('port-discovery', ['port', containerId, '6379/tcp'])).stdout);
    const readiness = reservation ? 'loopback-tcp-readiness' : 'host-tcp-readiness';
    await phase(readiness, 'tcp', ['127.0.0.1', String(port)], () =>
      reservation ? checkRedisOwner(reservation, bounded(readiness)) : waitForTcp(port, bounded(readiness)),
    );
    bounded(readiness);
    // A failure to release startup resources must still stop the acquired ID.
    discardCid();
    return {
      diagnostics,
      port,
      cleanup,
    };
  } catch (error) {
    const failure = await cleanup(error).then(
      () => error,
      (combined) => combined,
    );
    return withCleanup(() => {
      throw failure;
    }, discardCid);
  } finally {
    clearTimeout(timer);
    reservation?.release();
  }
}
