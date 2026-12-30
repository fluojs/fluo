import { AssertionError } from 'node:assert';
import { ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

const fixturesDirectory = join(dirname(fileURLToPath(import.meta.url)), '../fixtures');
const cliPath = join(fixturesDirectory, '../cli.ts');
const tsxImport = createRequire(import.meta.url).resolve('tsx');
const tempDirectories: string[] = [];
const pendingChildren = new Set<ChildProcess>();

function ownChild(child: ChildProcess) {
  pendingChildren.add(child);
  let closed = false;
  let spawnError: Error | undefined;
  const onError = (error: Error) => {
    spawnError ??= error;
  };
  child.on('error', onError);
  let exited = false;
  const onExit = () => {
    exited = true;
  };
  child.once('exit', onExit);
  const completion = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once('close', (exitCode, signal) => {
      closed = true;
      pendingChildren.delete(child);
      if (!exited && !spawnError) spawnError = new Error('Typegen process closed without reporting exit');
      child.off('error', onError);
      child.off('exit', onExit);
      resolve({ exitCode, signal });
    });
  });
  return {
    get failure() {
      return spawnError;
    },
    get closed() {
      return closed;
    },
    async wait(timeoutMs = 15_000) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          completion,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(spawnError ?? new Error('Typegen process timed out')), timeoutMs);
          }),
        ]);
        if (spawnError) throw spawnError;
        return result;
      } finally {
        clearTimeout(timer);
      }
    },
    async stop(preserveFailure = false) {
      if (!closed) {
        child.kill('SIGKILL');
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            completion,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('Typegen child did not close after termination')), 5_000);
            }),
          ]);
        } catch (error) {
          if (!preserveFailure) throw error;
          console.error('Typegen process cleanup failed:', error);
        } finally {
          clearTimeout(timer);
        }
      }
    },
  };
}

async function runTypegenProcess(
  argv: readonly string[],
  tsconfigPath: string,
): Promise<{
  readonly exitCode: number | null;
  readonly stderr: string;
  readonly stdout: string;
}> {
  const child = spawn(process.execPath, ['--import', tsxImport, cliPath, ...argv], {
    cwd: join(fixturesDirectory, '../../../..'),
    env: { ...process.env, TSX_TSCONFIG_PATH: tsconfigPath },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return collectOutput(child);
}

async function collectOutput(child: ChildProcess): Promise<{
  readonly exitCode: number | null;
  readonly stderr: string;
  readonly stdout: string;
}> {
  const owner = ownChild(child);
  const stderr: Buffer[] = [];
  const stdout: Buffer[] = [];
  const onStderr = (chunk: Buffer) => stderr.push(chunk);
  const onStdout = (chunk: Buffer) => stdout.push(chunk);
  child.stderr?.on('data', onStderr);
  child.stdout?.on('data', onStdout);
  let failed = false;
  try {
    const { exitCode } = await owner.wait();
    return {
      exitCode,
      stderr: Buffer.concat(stderr).toString(),
      stdout: Buffer.concat(stdout).toString(),
    };
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    await owner.stop(failed);
    child.stderr?.off('data', onStderr);
    child.stdout?.off('data', onStdout);
  }
}

function applicationSource(basePath: string): string {
  return [
    "import { defineModule } from '@fluojs/runtime';",
    "import { Path, ReactModule, Router } from '@fluojs/react';",
    '',
    `@Router(${JSON.stringify(basePath)})`,
    'class ProductRouter {',
    "  @Path('/:productId')",
    '  show(): void {}',
    '}',
    '',
    'export class AppModule {}',
    'defineModule(AppModule, { imports: [ReactModule.forRoot({ controllers: [ProductRouter] })] });',
    '',
  ].join('\n');
}

function importedApplicationSource(): string {
  return [
    "import { defineModule } from '@fluojs/runtime';",
    "import { ReactModule } from '@fluojs/react';",
    "import { ProductRouter } from './router.js';",
    '',
    'export class AppModule {}',
    'defineModule(AppModule, { imports: [ReactModule.forRoot({ controllers: [ProductRouter] })] });',
    '',
  ].join('\n');
}

function routerSource(basePath: string): string {
  return [
    "import { Path, Router } from '@fluojs/react';",
    '',
    `@Router(${JSON.stringify(basePath)})`,
    'export class ProductRouter {',
    "  @Path('/:productId')",
    '  show(): void {}',
    '}',
    '',
  ].join('\n');
}

function waitForOutput(
  child: ChildProcess,
  owner: ReturnType<typeof ownChild>,
  output: string[],
  expected: string,
  timeoutMs = 15_000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(owner.failure ?? new Error(`Timed out waiting for ${expected}. Output:\n${output.join('')}`));
    }, timeoutMs);
    const inspect = () => {
      if (output.join('').includes(expected)) {
        cleanup();
        resolve();
      }
    };
    const onExit = (code: number | null) => {
      cleanup();
      reject(
        owner.failure ??
          new Error(`Typegen process exited with ${String(code)} before ${expected}. Output:\n${output.join('')}`),
      );
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const cleanup = () => {
      clearTimeout(timeout);
      child.stdout?.off('data', inspect);
      child.stderr?.off('data', inspect);
      child.off('close', onExit);
      child.off('error', onError);
    };
    child.stdout?.on('data', inspect);
    child.stderr?.on('data', inspect);
    child.once('close', onExit);
    child.once('error', onError);
    inspect();
    if (!output.join('').includes(expected) && (owner.failure || owner.closed)) onExit(child.exitCode);
  });
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await once(child, 'exit', { signal: controller.signal });
    return true;
  } catch (error) {
    if (controller.signal.aborted) return false;
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function terminateChild(child: ChildProcess): Promise<number | null> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return child.exitCode;
  child.kill('SIGTERM');
  if (!(await waitForExit(child, 1_000))) {
    child.kill('SIGKILL');
    if (!(await waitForExit(child, 5_000))) {
      throw new Error('Typegen child did not exit after SIGKILL');
    }
  }
  return child.exitCode;
}

afterEach(async () => {
  expect(pendingChildren.size, 'Cannot remove scratch while an owned typegen child has not closed').toBe(0);
  for (const directory of tempDirectories.splice(0)) {
    await rm(directory, { force: true, recursive: true });
  }
});

it('settles a pending child and its output before removing a failed watch scratch root', async () => {
  for (const assertionFailure of [true, false]) {
    const cwd = await mkdtemp(join(fixturesDirectory, 'typegen-watch-settlement-'));
    tempDirectories.push(cwd);
    const child = spawn(
      process.execPath,
      [
        '-e',
        `
      process.stderr.write('diagnostic');
      process.stdout.write('ready');
      setInterval(() => {}, 1000);
    `,
      ],
      { cwd, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const owner = ownChild(child);
    let closed = false;
    child.once('close', () => {
      closed = true;
    });
    const output: string[] = [];
    const diagnostics: string[] = [];
    const onStdout = (chunk: Buffer) => output.push(chunk.toString());
    const onStderr = (chunk: Buffer) => diagnostics.push(chunk.toString());
    child.stdout.on('data', onStdout);
    child.stderr.on('data', onStderr);
    const primary = new AssertionError({ message: 'controlled assertion failure' });
    const action = async () => {
      let failed = false;
      try {
        await waitForOutput(child, owner, output, 'ready');
        if (assertionFailure) throw primary;
        await waitForOutput(child, owner, output, 'never', 100);
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        await owner.stop(failed);
        child.stdout.off('data', onStdout);
        child.stderr.off('data', onStderr);
      }
    };
    if (assertionFailure) await expect(action()).rejects.toBe(primary);
    else await expect(action()).rejects.toThrow('Timed out waiting for never');
    expect(closed).toBe(true);
    expect(child.signalCode).toBe('SIGKILL');
    expect(child.stdout.destroyed).toBe(true);
    expect(child.stderr.destroyed).toBe(true);
    expect(output.join('')).toBe('ready');
    expect(diagnostics.join('')).toBe('diagnostic');
    const pid = child.pid;
    if (pid !== undefined) expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
    await rm(cwd, { recursive: true, force: true });
    await expect(readFile(cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  }
}, 30_000);

it('settles a completed child only after inherited stdout and stderr have drained', async () => {
  const descendantSource = `
    process.stdin.once('data', () => {
      process.stdout.write('late stdout');
      process.stderr.write('late stderr');
      process.stdin.pause();
    });
  `;
  // The direct child exits while its owned descendant retains both output pipes.
  // The fourth pipe lets this test release the descendant after observing exit.
  const child = spawn(
    process.execPath,
    [
      '-e',
      `
    const { spawn } = require('node:child_process');
    const descendant = spawn(process.execPath, ['-e', ${JSON.stringify(descendantSource)}], {
      stdio: [3, 1, 2],
    });
    descendant.unref();
  `,
    ],
    { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] },
  );
  const owner = ownChild(child);
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(10_000) });
  const closed = once(child, 'close', { signal: AbortSignal.timeout(15_000) });
  const output: Buffer[] = [];
  const diagnostics: Buffer[] = [];
  child.stdout?.on('data', (chunk: Buffer) => output.push(chunk));
  child.stderr?.on('data', (chunk: Buffer) => diagnostics.push(chunk));
  const release = child.stdio[3];
  if (!release || !('end' in release)) throw new Error('Expected the owned release pipe');
  const result = owner.wait();
  let failed = false;
  try {
    expect(await exited).toEqual([0, null]);
    expect(
      await Promise.race([
        result.then(() => 'returned'),
        new Promise((resolve) => setImmediate(() => resolve('pending'))),
      ]),
    ).toBe('pending');
    release.end('release');
    expect(await result).toEqual({ exitCode: 0, signal: null });
    expect(Buffer.concat(output).toString()).toBe('late stdout');
    expect(Buffer.concat(diagnostics).toString()).toBe('late stderr');
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (!release.writableEnded) release.end('release');
    await owner.stop(failed);
    await closed;
  }
}, 20_000);

describe('fluo typegen process lifecycle', () => {
  it('collects both streams through close after exit', async () => {
    const child = new ChildProcess();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    Object.defineProperties(child, {
      stdout: { value: stdout },
      stderr: { value: stderr },
    });
    const result = collectOutput(child);
    let settled = false;
    void result.then(() => {
      settled = true;
    });
    try {
      child.emit('exit', 3, null);
      await new Promise<void>(queueMicrotask);
      expect(settled).toBe(false);
      stdout.end('late stdout');
      stderr.end('late stderr');
      await new Promise<void>(queueMicrotask);
      expect(settled).toBe(false);
    } finally {
      stdout.destroy();
      stderr.destroy();
      child.emit('close', 3, null);
    }
    await expect(result).resolves.toEqual({
      exitCode: 3,
      stdout: 'late stdout',
      stderr: 'late stderr',
    });
  });

  it('returns the documented stale exit code from a real non-mutating check process', async () => {
    // Given: a real CLI process has generated an artifact that is then made stale without changing its schema.
    const cwd = await mkdtemp(join(fixturesDirectory, 'typegen-check-process-'));
    tempDirectories.push(cwd);
    const modulePath = join(cwd, 'app.ts');
    const outputPath = join(cwd, 'generated', 'react-pages.ts');
    const tsconfigPath = join(cwd, 'tsconfig.json');
    await writeFile(modulePath, applicationSource('/products'), 'utf8');
    const fixtureTsconfig = await readFile(join(fixturesDirectory, 'tsconfig.json'), 'utf8');
    await writeFile(tsconfigPath, fixtureTsconfig.replaceAll('../../../../', '../../../../../'), 'utf8');
    const generated = await runTypegenProcess(
      ['typegen', modulePath, '--output', outputPath, '--no-update-check'],
      tsconfigPath,
    );
    expect(generated.exitCode).toBe(0);
    const stale = (await readFile(outputPath, 'utf8')).replaceAll('/products', '/stale-products');
    await writeFile(outputPath, stale, 'utf8');

    // When: CI invokes the binary-facing check mode.
    const checked = await runTypegenProcess(
      ['typegen', modulePath, '--output', outputPath, '--check', '--no-update-check'],
      tsconfigPath,
    );

    // Then: the process exits with STALE=3, writes only an actionable error, and preserves the target.
    expect(checked.exitCode).toBe(3);
    expect(checked.stdout).toBe('');
    expect(checked.stderr).toBe(
      `STALE ${outputPath}: generated React page types differ from the authoritative compiled catalog.\n`,
    );
    expect(await readFile(outputPath, 'utf8')).toBe(stale);
  }, 45_000);

  it('reloads changed page metadata and exits cleanly on SIGTERM', async () => {
    // Given: a standalone TypeScript application module watched by the real CLI process.
    const cwd = await mkdtemp(join(fixturesDirectory, 'typegen-watch-process-'));
    tempDirectories.push(cwd);
    const modulePath = join(cwd, 'app.ts');
    const outputPath = join(cwd, 'generated', 'react-pages.ts');
    const routerPath = join(cwd, 'router.ts');
    await writeFile(modulePath, importedApplicationSource(), 'utf8');
    await writeFile(routerPath, routerSource('/products'), 'utf8');
    const fixtureTsconfig = await readFile(join(fixturesDirectory, 'tsconfig.json'), 'utf8');
    await writeFile(join(cwd, 'tsconfig.json'), fixtureTsconfig.replaceAll('../../../../', '../../../../../'), 'utf8');
    const output: string[] = [];
    const child = spawn(
      process.execPath,
      ['--import', tsxImport, cliPath, 'typegen', modulePath, '--output', outputPath, '--watch', '--no-update-check'],
      {
        cwd: join(fixturesDirectory, '../../../..'),
        env: { ...process.env, TSX_TSCONFIG_PATH: join(cwd, 'tsconfig.json') },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const owner = ownChild(child);
    const collect = (chunk: Buffer) => output.push(chunk.toString());
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);

    let failed = false;
    try {
      await waitForOutput(child, owner, output, `WATCHING ${cwd}`);

      // When: the authoritative module changes and the parent sends terminal shutdown.
      await writeFile(routerPath, routerSource('/inventory'), 'utf8');
      await waitForOutput(child, owner, output, `UPDATE ${outputPath}`);
      await terminateChild(child);
      const { exitCode, signal } = await owner.wait();

      // Then: a fresh bootstrap publishes the changed catalog and the watcher exits successfully.
      expect(exitCode).toBe(0);
      expect(signal).toBeNull();
      expect(await readFile(outputPath, 'utf8')).toContain('/inventory/:productId');
      expect(await readFile(outputPath, 'utf8')).not.toContain('/products/:productId');
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      await owner.stop(failed);
      child.stdout?.off('data', collect);
      child.stderr?.off('data', collect);
    }
  }, 60_000);
});
