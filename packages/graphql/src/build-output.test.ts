import { AssertionError } from 'node:assert';
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

const repoRootPath = fileURLToPath(new URL('../../..', import.meta.url));
const packagePath = fileURLToPath(new URL('..', import.meta.url));
const workspaceBuildClosurePath = fileURLToPath(
  new URL('../../../tooling/scripts/run-workspace-build-closure.mjs', import.meta.url),
);

type ProcessResult = {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
  readonly stdout: string;
};

async function runNodeProcess(
  args: readonly string[],
  cwd: string,
  timeoutMs = 120_000,
  exercise?: (child: ChildProcessWithoutNullStreams) => Promise<void>,
): Promise<ProcessResult> {
  const detached = process.platform !== 'win32';
  const child = spawn(process.execPath, args, { cwd, stdio: ['pipe', 'pipe', 'pipe', 'pipe'], detached });
  child.stdin.end();
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  const onStdout = (chunk: Buffer) => stdout.push(chunk);
  const onStderr = (chunk: Buffer) => stderr.push(chunk);
  child.stdout.on('data', onStdout);
  child.stderr.on('data', onStderr);
  let spawnError: Error | undefined;
  const onError = (error: Error) => { spawnError ??= error; };
  child.on('error', onError);
  let exited = false;
  const onExit = () => { exited = true; };
  child.once('exit', onExit);
  const terminate = (signal: NodeJS.Signals) => {
    try {
      if (detached && child.pid !== undefined) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) {
        console.error('Failed to terminate owned build process:', error);
      }
    }
  };
  let closed = false;
  const completion = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once('close', (exitCode, signal) => {
      closed = true;
      if (!exited && !spawnError) spawnError = new Error('Node process closed without reporting exit');
      resolve({ exitCode, signal });
    });
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      Promise.all([completion, exercise?.(child)]).then(([result]) => result),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(spawnError ?? new Error(`Node process timed out after ${timeoutMs}ms\n${Buffer.concat(stdout)}\n${Buffer.concat(stderr)}`)), timeoutMs);
      }),
    ]);
    if (spawnError) throw spawnError;
    return { ...result, stderr: Buffer.concat(stderr).toString(), stdout: Buffer.concat(stdout).toString() };
  } finally {
    clearTimeout(timer);
    if (!closed) {
      terminate('SIGTERM');
      const escalation = setTimeout(() => terminate('SIGKILL'), 500);
      let settlementTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          completion,
          new Promise<never>((_, reject) => {
            settlementTimer = setTimeout(() => reject(new Error('Owned build child did not close after termination')), 5_000);
          }),
        ]);
      } catch (error) {
        // Successful operations have already observed close.
        console.error('Build process cleanup failed:', error);
      } finally {
        clearTimeout(escalation);
        clearTimeout(settlementTimer);
      }
    }
    child.off('error', onError);
    child.off('exit', onExit);
    child.stdout.off('data', onStdout);
    child.stderr.off('data', onStderr);
  }
}

it('settles real Node process diagnostics, nonzero exit, signal and spawn error', async () => {
  let closed = false;
  const result = await runNodeProcess(['-e', 'process.stdout.write("out"); process.stderr.write("err"); process.exitCode = 7'], packagePath, 15_000, async (child) => {
    child.once('close', () => { closed = true; });
  });
  expect(closed).toBe(true);
  expect(result).toEqual({ exitCode: 7, signal: null, stdout: 'out', stderr: 'err' });
  expect(await runNodeProcess(['-e', 'process.kill(process.pid, "SIGTERM")'], packagePath, 15_000))
    .toEqual({ exitCode: null, signal: 'SIGTERM', stdout: '', stderr: '' });
  await expect(runNodeProcess([], `${packagePath}/nonexistent-build-directory`, 15_000)).rejects.toMatchObject({ code: 'ENOENT' });
}, 65_000);

it('settles a completed Node child only after inherited stdout and stderr have drained', async () => {
  const descendantSource = `process.stdin.once('data', () => {
    process.stdout.write('late stdout');
    process.stderr.write('late stderr');
    process.stdin.pause();
  });`;
  let child!: ChildProcessWithoutNullStreams;
  const result = runNodeProcess(['-e', `
    const { spawn } = require('node:child_process');
    spawn(process.execPath, ['-e', ${JSON.stringify(descendantSource)}], { stdio: [3, 1, 2] }).unref();
  `], packagePath, 15_000, async (owned) => { child = owned; });
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(10_000) });
  const closed = once(child, 'close', { signal: AbortSignal.timeout(15_000) });
  const release = child.stdio[3];
  if (!release || !('end' in release)) throw new Error('Expected the owned release pipe');
  try {
    expect(await exited).toEqual([0, null]);
    expect(await Promise.race([
      result.then(() => 'returned'),
      new Promise((resolve) => setImmediate(() => resolve('pending'))),
    ])).toBe('pending');
    release.end('release');
    expect(await result).toEqual({ exitCode: 0, signal: null, stdout: 'late stdout', stderr: 'late stderr' });
  } finally {
    if (!release.writableEnded) release.end('release');
    await closed;
  }
}, 25_000);

it('settles a real pending Node process before returning its timeout or assertion failure', async () => {
  const primary = new AssertionError({ message: 'controlled assertion failure' });
  for (const assertionFailure of [true, false]) {
    const directory = await mkdtemp(join(tmpdir(), 'fluo-graphql-build-settlement-'));
    let child!: ChildProcessWithoutNullStreams;
    let closed = false;
    try {
      const result = runNodeProcess(['-e', `
      process.on('SIGTERM', () => {});
      process.stdout.write('ready');
      process.stderr.write('diagnostic');
      setInterval(() => {}, 1000);
      `], directory, 2_000, async (owned) => {
        child = owned;
        child.once('close', () => { closed = true; });
        if (assertionFailure) {
          await new Promise<void>((resolve) => child.stdout.once('data', () => resolve()));
          throw primary;
        }
      });
      if (assertionFailure) await expect(result).rejects.toBe(primary);
      else await expect(result).rejects.toThrow('Node process timed out after 2000ms\nready\ndiagnostic');
      expect(closed).toBe(true);
      expect(child.signalCode).toBe('SIGKILL');
      expect(child.stdout.destroyed).toBe(true);
      expect(child.stderr.destroyed).toBe(true);
      const pid = child.pid;
      expect(pid).toBeDefined();
      if (pid !== undefined) expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
    } finally {
      if (!child || closed) await rm(directory, { recursive: true, force: true });
    }
    await expect(lstat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
  }
}, 20_000);

it('boots the built ESM runtime while patching the mutable GraphQL helper owner', async () => {
  // Given
  const buildResult = await runNodeProcess(
    [workspaceBuildClosurePath, '@fluojs/graphql'],
    repoRootPath,
  );
  expect(buildResult.exitCode, [buildResult.stdout, buildResult.stderr].filter(Boolean).join('\n')).toBe(0);
  expect(buildResult.signal).toBeNull();
  const driver = `
    import { createRequire } from 'node:module';
    import { Container } from '@fluojs/di';
    import { GraphQLObjectType, GraphQLSchema, GraphQLString } from 'graphql';
    import { installGraphqlInstanceOfPatch } from './dist/instance-of-patch.js';
    import { GraphqlLifecycleService } from './dist/service.js';

    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({
        fields: {
          value: {
            resolve: () => 'value',
            type: GraphQLString,
          },
        },
        name: 'Query',
      }),
    });
    const adapter = {
      close: async () => {},
      listen: async () => {},
    };
    const logger = {
      debug: () => {},
      error: () => {},
      log: () => {},
      warn: () => {},
    };
    const service = new GraphqlLifecycleService(new Container(), [], logger, adapter, { schema });

    await service.onApplicationBootstrap();
    await service.onApplicationShutdown();

    const runtimeRequire = createRequire(import.meta.url);
    const instanceOfModule = runtimeRequire('graphql/jsutils/instanceOf.js');
    const originalInstanceOf = instanceOfModule.instanceOf;

    for (const [firstRelease, secondRelease] of [['first', 'second'], ['second', 'first']]) {
      const firstCrossRealmSchema = { [Symbol.toStringTag]: 'GraphQLSchema' };
      const secondCrossRealmSchema = { [Symbol.toStringTag]: 'GraphQLSchema' };
      const releaseFirstPatch = installGraphqlInstanceOfPatch(
        instanceOfModule,
        new WeakSet([firstCrossRealmSchema]),
      );
      const capturedFluoPatch = instanceOfModule.instanceOf;
      const externalWrapper = (value, constructor) => capturedFluoPatch(value, constructor);

      instanceOfModule.instanceOf = externalWrapper;
      const releaseSecondPatch = installGraphqlInstanceOfPatch(
        instanceOfModule,
        new WeakSet([secondCrossRealmSchema]),
      );
      const releases = {
        first: releaseFirstPatch,
        second: releaseSecondPatch,
      };

      if (instanceOfModule.instanceOf({}, GraphQLSchema) !== false) {
        throw new Error('ordinary object must not recurse through the external wrapper');
      }
      if (
        !instanceOfModule.instanceOf(firstCrossRealmSchema, GraphQLSchema) ||
        !instanceOfModule.instanceOf(secondCrossRealmSchema, GraphQLSchema)
      ) {
        throw new Error('both active cross-realm allowlists must remain available');
      }

      releases[firstRelease]();
      const activeCrossRealmSchema = firstRelease === 'first'
        ? secondCrossRealmSchema
        : firstCrossRealmSchema;
      if (!instanceOfModule.instanceOf(activeCrossRealmSchema, GraphQLSchema)) {
        throw new Error('remaining active allowlist must stay patched');
      }
      if (instanceOfModule.instanceOf === externalWrapper) {
        throw new Error('external wrapper must not be restored while an owner remains');
      }

      releases[secondRelease]();
      if (instanceOfModule.instanceOf !== externalWrapper) {
        throw new Error('external wrapper identity must be restored after the final release');
      }
      instanceOfModule.instanceOf = originalInstanceOf;
    }

    for (const [firstRelease, secondRelease] of [['first', 'second'], ['second', 'first']]) {
      const firstManager = await import('./dist/instance-of-patch.js?module-copy=first');
      const secondManager = await import('./dist/instance-of-patch.js?module-copy=second');
      const copiedOwner = { instanceOf: () => false };
      const copiedOwnerOriginalInstanceOf = copiedOwner.instanceOf;
      const firstCrossRealmSchema = { [Symbol.toStringTag]: 'GraphQLSchema' };
      const secondCrossRealmSchema = { [Symbol.toStringTag]: 'GraphQLSchema' };
      const releaseFirstPatch = firstManager.installGraphqlInstanceOfPatch(
        copiedOwner,
        new WeakSet([firstCrossRealmSchema]),
      );
      const releaseSecondPatch = secondManager.installGraphqlInstanceOfPatch(
        copiedOwner,
        new WeakSet([secondCrossRealmSchema]),
      );
      const releases = {
        first: releaseFirstPatch,
        second: releaseSecondPatch,
      };

      releases[firstRelease]();
      const activeCrossRealmSchema = firstRelease === 'first'
        ? secondCrossRealmSchema
        : firstCrossRealmSchema;
      if (!copiedOwner.instanceOf(activeCrossRealmSchema, GraphQLSchema)) {
        throw new Error('remaining copied-manager owner must keep its allowlist');
      }

      releases[secondRelease]();
      if (copiedOwner.instanceOf !== copiedOwnerOriginalInstanceOf) {
        throw new Error('original owner identity must be restored after copied-manager releases');
      }
    }
  `;

  // When
  const driverResult = await runNodeProcess(
    ['--input-type=module', '--eval', driver],
    packagePath,
  );

  // Then
  expect(buildResult.exitCode, [buildResult.stdout, buildResult.stderr].filter(Boolean).join('\n')).toBe(0);
  expect(driverResult.exitCode, [driverResult.stdout, driverResult.stderr].filter(Boolean).join('\n')).toBe(0);
  expect(driverResult.signal).toBeNull();
}, 300_000);
