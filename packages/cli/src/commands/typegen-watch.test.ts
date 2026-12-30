import { mkdtemp, readFile, rm, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { writeTypegenArtifact } from './typegen-artifact.js';
import {
  runTypegenWatch,
  type TypegenWatcher,
  type TypegenWatchScheduler,
  type TypegenWatchSignalTarget,
} from './typegen-watch.js';

const tempDirectories: string[] = [];

function createDeferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolveResult: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out awaiting exact watch signal.')), 2500);
    resolveResult = (value) => {
      clearTimeout(timeout);
      resolve(value);
    };
  });
  return { promise, resolve: resolveResult };
}

function createScheduler(): TypegenWatchScheduler & { flush(): void } {
  let sequence = 0;
  const callbacks = new Map<number, () => void>();
  return {
    clear(handle) {
      callbacks.delete(handle);
    },
    flush() {
      const pending = [...callbacks.values()];
      callbacks.clear();
      for (const callback of pending) {
        callback();
      }
    },
    set(callback) {
      sequence += 1;
      callbacks.set(sequence, callback);
      return sequence;
    },
  };
}

function createSignalTarget(): TypegenWatchSignalTarget & { emit(signal: 'SIGINT' | 'SIGTERM'): void } {
  const listeners = new Map<'SIGINT' | 'SIGTERM', () => void>();
  return {
    emit(signal) {
      listeners.get(signal)?.();
    },
    off(signal, listener) {
      if (listeners.get(signal) === listener) {
        listeners.delete(signal);
      }
    },
    once(signal, listener) {
      listeners.set(signal, listener);
    },
  };
}

afterEach(async () => {
  for (const directory of tempDirectories.splice(0)) {
    await rm(directory, { force: true, recursive: true });
  }
});

describe('fluo typegen watch lifecycle', () => {
  it('arms configuration and shared type inputs before bootstrap and refreshes newly imported inputs', async () => {
    // Given: relevant config and a type-only dependency live outside the module directory.
    const ready = createDeferred<void>();
    const secondPublished = createDeferred<void>();
    const thirdPublished = createDeferred<void>();
    const scheduler = createScheduler();
    const signalTarget = createSignalTarget();
    const listeners = new Map<string, (event: string, filename: string | Buffer | null) => void>();
    const watchers = new Map<string, TypegenWatcher>();
    let inputs = ['/project/tsconfig.json', '/shared/input.ts'];
    let generations = 0;
    const run = runTypegenWatch({
      modulePath: '/project/src/app.ts',
      outputPath: '/project/src/generated/react-pages.ts',
      onReady: () => ready.resolve(),
      scheduler,
      signalTarget,
      refreshWatchInputs: () => inputs,
      async commit(source) {
        if (source === '2') secondPublished.resolve();
        if (source === '3') thirdPublished.resolve();
      },
      startGeneration() {
        generations++;
        expect(listeners.has('/project')).toBe(true);
        expect(listeners.has(generations === 1 ? '/shared' : '/next')).toBe(true);
        return { cancel() {}, result: Promise.resolve(String(generations)) };
      },
      watchTarget(path, _options, listener) {
        listeners.set(path, listener);
        const watcher: TypegenWatcher = { close: vi.fn(), on: vi.fn(() => watcher) };
        watchers.set(path, watcher);
        return watcher;
      },
    });
    await ready.promise;
    // When: an import changes, followed by an atomic save of the new type-only file.
    inputs = ['/project/tsconfig.json', '/next/input.ts'];
    listeners.get('/project')?.('rename', 'tsconfig.json');
    scheduler.flush();
    await secondPublished.promise;
    listeners.get('/next')?.('rename', 'input.ts');
    scheduler.flush();
    await thirdPublished.promise;
    signalTarget.emit('SIGTERM');
    // Then: every current dependency was watched before its corresponding bootstrap.
    await expect(run).resolves.toBe(0);
    expect(generations).toBe(3);
    for (const watcher of watchers.values()) expect(watcher.close).toHaveBeenCalledOnce();
  });

  it('withholds an invalidated generation until its requested rerun publishes current source', async () => {
    // Given: a ready watcher whose next generation holds a source snapshot while its inputs can change.
    const scheduler = createScheduler();
    const signalTarget = createSignalTarget();
    const ready = createDeferred<void>();
    const rerunStarted = createDeferred<void>();
    const staleGeneration = createDeferred<string>();
    const currentSourcePublished = createDeferred<void>();
    const publishedSources: string[] = [];
    let generationCount = 0;
    let listener: ((event: string, filename: string | Buffer | null) => void) | undefined;
    const watcher: TypegenWatcher = { close: vi.fn(), on: vi.fn(() => watcher) };
    const runPromise = runTypegenWatch({
      commit: async (source) => {
        publishedSources.push(source);
        if (source === 'current source') {
          currentSourcePublished.resolve();
        }
      },
      modulePath: '/project/src/app.ts',
      onReady: () => ready.resolve(),
      outputPath: '/project/src/generated/react-pages.ts',
      scheduler,
      signalTarget,
      startGeneration() {
        generationCount += 1;
        switch (generationCount) {
          case 1:
            return { cancel: () => undefined, result: Promise.resolve('initial source') };
          case 2:
            rerunStarted.resolve();
            return { cancel: () => undefined, result: staleGeneration.promise };
          case 3:
            return { cancel: () => undefined, result: Promise.resolve('current source') };
          default:
            throw new Error(`Unexpected generation ${String(generationCount)}`);
        }
      },
      watchTarget: (_target, _options, nextListener) => {
        listener = nextListener;
        return watcher;
      },
    });
    await ready.promise;
    if (listener === undefined) {
      throw new Error('Typegen watch listener was not installed.');
    }

    // When: another source event arrives after the active generation captured stale bytes.
    listener('change', 'page.tsx');
    scheduler.flush();
    await rerunStarted.promise;
    listener('change', 'page.tsx');
    staleGeneration.resolve('stale source');
    await currentSourcePublished.promise;
    signalTarget.emit('SIGTERM');

    // Then: only the successor generated from current inputs can replace the initial artifact.
    await expect(runPromise).resolves.toBe(0);
    expect(publishedSources).toEqual(['initial source', 'current source']);
  });

  it('aborts an owned asynchronous commit before it can publish during shutdown', async () => {
    // Given: a ready watcher whose regeneration has entered an asynchronous artifact commit.
    const scheduler = createScheduler();
    const signalTarget = createSignalTarget();
    const ready = createDeferred<void>();
    const commitStarted = createDeferred<void>();
    const releaseCommit = createDeferred<void>();
    const publishedSources: string[] = [];
    let generationCount = 0;
    let listener: ((event: string, filename: string | Buffer | null) => void) | undefined;
    const watcher: TypegenWatcher = { close: vi.fn(), on: vi.fn(() => watcher) };
    const runPromise = runTypegenWatch({
      async commit(source, signal?: AbortSignal) {
        if (source === 'initial source') {
          publishedSources.push(source);
          return;
        }
        commitStarted.resolve();
        await releaseCommit.promise;
        if (signal?.aborted !== true) {
          publishedSources.push(source);
        }
      },
      modulePath: '/project/src/app.ts',
      onReady: () => ready.resolve(),
      outputPath: '/project/src/generated/react-pages.ts',
      scheduler,
      signalTarget,
      startGeneration() {
        generationCount += 1;
        return {
          cancel: () => undefined,
          result: Promise.resolve(generationCount === 1 ? 'initial source' : 'next source'),
        };
      },
      watchTarget: (_target, _options, nextListener) => {
        listener = nextListener;
        return watcher;
      },
    });
    await ready.promise;
    if (listener === undefined) {
      throw new Error('Typegen watch listener was not installed.');
    }

    // When: shutdown begins after the commit has started but before its final publication boundary.
    listener('change', 'page.tsx');
    scheduler.flush();
    await commitStarted.promise;
    signalTarget.emit('SIGTERM');
    releaseCommit.resolve();

    // Then: shutdown owns the in-flight commit and the target remains at its last valid artifact.
    await expect(runPromise).resolves.toBe(0);
    expect(publishedSources).toEqual(['initial source']);
  });

  it('coalesces rapid changes, serializes regeneration, and shuts down cleanly', async () => {
    // Given: a successful startup generation and an injectable watcher lifecycle.
    const scheduler = createScheduler();
    const signalTarget = createSignalTarget();
    const close = vi.fn();
    let listener: ((event: string, filename: string | Buffer | null) => void) | undefined;
    const watcher: TypegenWatcher = { close, on: vi.fn(() => watcher) };
    const watchTarget = vi.fn((_target, _options, nextListener) => {
      listener = nextListener;
      return watcher;
    });
    const ready = createDeferred<void>();
    const secondStarted = createDeferred<void>();
    const thirdPublished = createDeferred<void>();
    const onReady = () => ready.resolve();
    let active = 0;
    let maximumActive = 0;
    let releaseSecondGeneration: (() => void) | undefined;
    let generationCount = 0;
    const generate = vi.fn(async () => {
      generationCount += 1;
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      if (generationCount === 2) {
        await new Promise<void>((resolve) => {
          releaseSecondGeneration = resolve;
          secondStarted.resolve();
        });
      }
      active -= 1;
      return `source ${String(generationCount)}`;
    });
    const runPromise = runTypegenWatch({
      commit: async (source) => {
        if (source === 'source 3') thirdPublished.resolve();
      },
      modulePath: '/project/src/app.ts',
      onReady,
      outputPath: '/project/src/generated/react-pages.ts',
      scheduler,
      signalTarget,
      startGeneration() {
        return { cancel: () => undefined, result: generate() };
      },
      watchTarget,
    });
    await ready.promise;
    listener?.('change', 'generated/react-pages.ts');
    scheduler.flush();
    expect(generate).toHaveBeenCalledOnce();

    // When: save bursts arrive before and during one pending regeneration.
    listener?.('change', 'page.tsx');
    listener?.('change', 'router.ts');
    scheduler.flush();
    await secondStarted.promise;
    listener?.('change', 'layout.tsx');
    listener?.('change', 'metadata.ts');
    scheduler.flush();
    releaseSecondGeneration?.();
    await thirdPublished.promise;
    signalTarget.emit('SIGTERM');

    // Then: bursts become one serialized rerun and shutdown releases every owned listener.
    await expect(runPromise).resolves.toBe(0);
    expect(maximumActive).toBe(1);
    expect(close).toHaveBeenCalledOnce();
  });

  it('preserves the last valid artifact after a watch regeneration failure and recovers later', async () => {
    // Given: startup publishes one valid artifact and the next authoritative bootstrap fails.
    const cwd = await mkdtemp(join(tmpdir(), 'fluo-typegen-watch-'));
    tempDirectories.push(cwd);
    const outputPath = join(cwd, 'generated', 'react-pages.ts');
    const scheduler = createScheduler();
    const signalTarget = createSignalTarget();
    const failed = createDeferred<void>();
    const recovered = createDeferred<void>();
    const onError = () => failed.resolve();
    let listener: ((event: string, filename: string | Buffer | null) => void) | undefined;
    const watcher: TypegenWatcher = { close: vi.fn(), on: vi.fn(() => watcher) };
    const watchTarget = vi.fn((_target, _options, nextListener) => {
      listener = nextListener;
      return watcher;
    });
    const ready = createDeferred<void>();
    const onReady = () => ready.resolve();
    let generationCount = 0;
    const generate = vi.fn(async () => {
      generationCount += 1;
      if (generationCount === 2) {
        throw new Error('application bootstrap failed');
      }
      return generationCount === 1 ? 'valid one\n' : 'valid two\n';
    });
    const runPromise = runTypegenWatch({
      commit: async (source) => {
        await writeTypegenArtifact(outputPath, source);
        if (source === 'valid two\n') recovered.resolve();
      },
      modulePath: join(cwd, 'src', 'app.ts'),
      onError,
      onReady,
      outputPath,
      scheduler,
      signalTarget,
      startGeneration() {
        return { cancel: () => undefined, result: generate() };
      },
      watchTarget,
    });
    await ready.promise;

    // When: one failed generation is followed by another source change.
    listener?.('change', 'page.tsx');
    scheduler.flush();
    await failed.promise;
    const artifactAfterFailure = await readFile(outputPath, 'utf8');
    listener?.('change', 'page.tsx');
    scheduler.flush();
    await recovered.promise;
    signalTarget.emit('SIGINT');

    // Then: failure never replaces the prior file and a later valid run commits normally.
    expect(artifactAfterFailure).toBe('valid one\n');
    await expect(runPromise).resolves.toBe(0);
  });

  it('does not rewrite an unchanged artifact after a watched source event', async () => {
    // Given: startup generated one artifact and its timestamp records the last meaningful catalog change.
    const cwd = await mkdtemp(join(tmpdir(), 'fluo-typegen-watch-unchanged-'));
    tempDirectories.push(cwd);
    const outputPath = join(cwd, 'generated', 'react-pages.ts');
    const scheduler = createScheduler();
    const signalTarget = createSignalTarget();
    let listener: ((event: string, filename: string | Buffer | null) => void) | undefined;
    const watcher: TypegenWatcher = { close: vi.fn(), on: vi.fn(() => watcher) };
    const watchTarget = vi.fn((_target, _options, nextListener) => {
      listener = nextListener;
      return watcher;
    });
    const ready = createDeferred<void>();
    const recommitted = createDeferred<void>();
    const onReady = () => ready.resolve();
    const generate = vi.fn(async () => {
      return 'stable artifact\n';
    });
    const runPromise = runTypegenWatch({
      commit: async (source) => {
        await writeTypegenArtifact(outputPath, source);
        if (generate.mock.calls.length === 2) recommitted.resolve();
      },
      modulePath: join(cwd, 'src', 'app.ts'),
      onReady,
      outputPath,
      scheduler,
      signalTarget,
      startGeneration() {
        return { cancel: () => undefined, result: generate() };
      },
      watchTarget,
    });
    await ready.promise;
    const oldTimestamp = new Date('2020-01-01T00:00:00.000Z');
    await utimes(outputPath, oldTimestamp, oldTimestamp);

    // When: a watched save produces the same authoritative catalog bytes.
    listener?.('change', 'page.tsx');
    scheduler.flush();
    await recommitted.promise;
    signalTarget.emit('SIGTERM');

    // Then: regeneration reports no write through the preserved filesystem timestamp.
    await expect(runPromise).resolves.toBe(0);
    expect((await stat(outputPath)).mtimeMs).toBe(oldTimestamp.getTime());
  });
});
