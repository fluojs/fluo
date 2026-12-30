import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { within, type Defer } from './scenario-resources.mjs';

type Command = 'release' | 'close';
type Signal = 'ready' | 'entered' | 'finished' | 'failed' | 'closed';

function createDeferred<T>() {
  let resolve: ((value: T | PromiseLike<T>) => void) | undefined;
  let reject: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  assert.ok(resolve && reject);
  return { promise, resolve, reject };
}

export function ownEventBusPeer(peer: ChildProcess, defer: Defer) {
  const signals = new Map(['ready', 'entered', 'finished', 'failed', 'closed'].map(kind =>
    [kind, createDeferred<Record<string, unknown>>()]));
  const received = new Set<string>();
  const writes = new Map<Command, Promise<void>>();
  const errors = new Set<unknown>();
  const failed = createDeferred<unknown>();
  type Exit = { readonly code: number | null; readonly signal: NodeJS.Signals | null };
  const exited = createDeferred<Exit>();
  let exit: Exit | undefined;

  const fail = (error: unknown) => {
    errors.add(error);
    failed.resolve(error);
  };
  peer.on('error', fail);
  peer.once('disconnect', () => {
    if (!received.has('closed')) {
      fail(new Error('Independent package subscriber disconnected before closed'));
    }
  });
  // `close` follows exit (or a spawn error) and IPC teardown.
  peer.once('close', (code, signal) => {
    exit = { code, signal };
    exited.resolve(exit);
  });
  peer.on('message', (message: unknown) => {
    if (message && typeof message === 'object' && 'kind' in message && typeof message.kind === 'string') {
      received.add(message.kind);
      signals.get(message.kind)?.resolve(message);
    }
  });

  function sendOnce(command: Command): Promise<void> {
    const existing = writes.get(command);
    if (existing) {
      return existing;
    }
    // Claim the command before writing; a failed or pending write is not safe to retry.
    const write = createDeferred<void>();
    writes.set(command, write.promise);
    try {
      peer.send(command, error => {
        if (error) {
          fail(error);
          write.reject(error);
        } else {
          write.resolve();
        }
      });
    } catch (error) {
      fail(error);
      write.reject(error);
    }
    return write.promise;
  }

  async function duringScenario<T>(work: Promise<T>, label: string) {
    try {
      return await within(Promise.race([
        work,
        failed.promise.then(error => { throw error; }),
      ]), label);
    } catch (error) {
      // resources() already records this error as a scenario failure.
      errors.delete(error);
      throw error;
    }
  }

  async function reap() {
    if (exit) {
      return;
    }
    try {
      peer.kill('SIGKILL');
    } catch (error) {
      errors.add(error);
    }
    try {
      await within(exited.promise, 'independent subscriber exit after SIGKILL', 2_000);
    } catch (error) {
      errors.add(error);
    }
  }

  function verifyCleanup() {
    if (exit) {
      try {
        assert.equal(exit.code, 0, `Independent package subscriber must close cleanly (signal: ${exit.signal})`);
      } catch (error) {
        errors.add(error);
      }
    }
    if (errors.size === 1) {
      throw [...errors][0];
    }
    if (errors.size) {
      throw new AggregateError(errors, 'Independent package subscriber cleanup failed');
    }
  }

  let forcedReap: Promise<void> | undefined;
  let recoveringAfterDeadline = false;
  defer('independent subscriber process', async () => {
    const acknowledged = received.has('closed');
    if (peer.connected && !acknowledged) {
      sendOnce('release');
      sendOnce('close');
    }
    // Failed writes are recorded independently of the exit wait.
    const completion = Promise.all([exited.promise, Promise.allSettled(writes.values())]);
    if (acknowledged) {
      // resources() owns the full 8-second graceful deadline on this path.
      await completion;
    } else {
      try {
        await within(completion, 'independent subscriber graceful exit', 4_000);
      } catch (error) {
        errors.add(error);
        await (forcedReap ??= reap());
      }
    }
    if (!recoveringAfterDeadline) {
      verifyCleanup();
    }
  }, async () => {
    recoveringAfterDeadline = true;
    await (forcedReap ??= reap());
    verifyCleanup();
  });

  return {
    send: (command: Command) => duringScenario(sendOnce(command), `independent subscriber IPC ${command}`),
    hasSignal: (kind: Signal) => received.has(kind),
    signal: (kind: Signal) => {
      const deferred = signals.get(kind);
      assert.ok(deferred);
      return duringScenario(deferred.promise, `independent subscriber ${kind}`);
    },
  };
}
