import { AssertionError } from 'node:assert';
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

const packageDirectory = join(dirname(fileURLToPath(import.meta.url)), '../..');
const fixtureModulePath = join(packageDirectory, 'src/fixtures/inspect-app.module.mjs');
const tsxImport = createRequire(import.meta.url).resolve('tsx');
const temporaryDirectories: string[] = [];
const pendingChildren = new Set<ChildProcessWithoutNullStreams>();
const mermaidSource = 'graph TD\n  PROCESS["components: 0"]';
const mermaidOutput = `${mermaidSource}\n`;

async function runProcess(
  executable: string,
  args: readonly string[],
  timeoutMs = 15_000,
  exercise?: (child: ChildProcessWithoutNullStreams) => Promise<void>,
) {
  const child = spawn(executable, args, {
    cwd: packageDirectory,
    stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
  });
  pendingChildren.add(child);
  child.stdin.end();
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  const collectStdout = (chunk: Buffer) => stdout.push(chunk);
  const collectStderr = (chunk: Buffer) => stderr.push(chunk);
  child.stdout.on('data', collectStdout);
  child.stderr.on('data', collectStderr);
  let processError: Error | undefined;
  const onError = (error: Error) => {
    processError ??= error;
  };
  child.on('error', onError);
  let exited = false;
  const onExit = () => {
    exited = true;
  };
  child.once('exit', onExit);
  let closed = false;
  const completion = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once('close', (exitCode, signal) => {
      closed = true;
      pendingChildren.delete(child);
      if (!exited && !processError) processError = new Error('Inspect process closed without reporting exit');
      resolve({ exitCode, signal });
    });
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      Promise.all([completion, exercise?.(child)]).then(([result]) => result),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              processError ??
                new Error(`Process timed out after ${timeoutMs}ms\n${Buffer.concat(stdout)}\n${Buffer.concat(stderr)}`),
            ),
          timeoutMs,
        );
      }),
    ]);
    if (processError) throw processError;
    return { ...result, stdout: Buffer.concat(stdout).toString(), stderr: Buffer.concat(stderr).toString() };
  } finally {
    clearTimeout(timer);
    if (!closed) {
      child.kill('SIGTERM');
      const escalation = setTimeout(() => child.kill('SIGKILL'), 500);
      let settlementTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          completion,
          new Promise<never>((_, reject) => {
            settlementTimer = setTimeout(
              () => reject(new Error('Inspect child did not close after termination')),
              5_000,
            );
          }),
        ]);
      } catch (error) {
        // This branch can only be reached after the operation has failed:
        // a successful result requires completion to have marked the child closed.
        console.error('Inspect process cleanup failed:', error);
      } finally {
        clearTimeout(escalation);
        clearTimeout(settlementTimer);
      }
    }
    child.off('error', onError);
    child.off('exit', onExit);
    child.stdout.off('data', collectStdout);
    child.stderr.off('data', collectStderr);
  }
}

async function runInspectProcess(
  argv: readonly string[],
  injectRenderer = true,
): Promise<{
  readonly exitCode: number | null;
  readonly stderr: string;
  readonly stdout: string;
}> {
  const cliUrl = pathToFileURL(join(packageDirectory, 'src/cli.ts')).href;
  const command = [
    `const { runCli } = await import(${JSON.stringify(cliUrl)});`,
    `process.exitCode = await runCli(${JSON.stringify(['inspect', fixtureModulePath, ...argv])}, {`,
    '  updateCheck: false,',
    ...(injectRenderer ? [`  loadStudioMermaidRenderer: async () => () => ${JSON.stringify(mermaidSource)},`] : []),
    '});',
  ].join(' ');
  return runProcess(process.execPath, ['--import', tsxImport, '--input-type=module', '--eval', command]);
}

it('settles a real process with both streams drained, including nonzero and signal exits', async () => {
  let closed = false;
  const result = await runProcess(
    process.execPath,
    ['-e', 'process.stdout.write("out"); process.stderr.write("err"); process.exitCode = 7'],
    15_000,
    async (child) => {
      child.once('close', () => {
        closed = true;
      });
    },
  );
  expect(closed).toBe(true);
  expect(result).toEqual({ exitCode: 7, signal: null, stdout: 'out', stderr: 'err' });
  const signaled = await runProcess(process.execPath, ['-e', 'process.kill(process.pid, "SIGTERM")']);
  expect(signaled).toEqual({ exitCode: null, signal: 'SIGTERM', stdout: '', stderr: '' });
  await expect(runProcess(join(packageDirectory, 'nonexistent-inspect-executable'), [])).rejects.toMatchObject({
    code: 'ENOENT',
  });
}, 65_000);

it('settles an inspect child only after inherited stdout and stderr have drained', async () => {
  const descendantSource = `process.stdin.once('data', () => {
    process.stdout.write('late stdout');
    process.stderr.write('late stderr');
    process.stdin.pause();
  });`;
  let child!: ChildProcessWithoutNullStreams;
  const result = runProcess(
    process.execPath,
    [
      '-e',
      `
    const { spawn } = require('node:child_process');
    spawn(process.execPath, ['-e', ${JSON.stringify(descendantSource)}], { stdio: [3, 1, 2] }).unref();
  `,
    ],
    15_000,
    async (owned) => {
      child = owned;
    },
  );
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(10_000) });
  const closed = once(child, 'close', { signal: AbortSignal.timeout(15_000) });
  const release = child.stdio[3];
  if (!release || !('end' in release)) throw new Error('Expected the owned release pipe');
  try {
    expect(await exited).toEqual([0, null]);
    expect(
      await Promise.race([
        result.then(() => 'returned'),
        new Promise((resolve) => setImmediate(() => resolve('pending'))),
      ]),
    ).toBe('pending');
    release.end('release');
    expect(await result).toEqual({ exitCode: 0, signal: null, stdout: 'late stdout', stderr: 'late stderr' });
  } finally {
    if (!release.writableEnded) release.end('release');
    await closed;
  }
}, 25_000);

it('settles a pending real child before reporting an assertion failure or timeout', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'fluo-inspect-settlement-'));
  temporaryDirectories.push(directory);
  const primary = new AssertionError({ message: 'controlled assertion failure' });
  for (const assertionFailure of [true, false]) {
    let child!: ChildProcessWithoutNullStreams;
    let closed = false;
    const result = runProcess(
      process.execPath,
      [
        '-e',
        `
      process.on('SIGTERM', () => {});
      process.stdout.write('ready');
      process.stderr.write('diagnostic');
      setInterval(() => {}, 1000);
    `,
      ],
      2_000,
      async (owned) => {
        child = owned;
        child.once('close', () => {
          closed = true;
        });
        if (assertionFailure) {
          await new Promise<void>((resolve) => owned.stdout.once('data', () => resolve()));
          throw primary;
        }
      },
    );
    if (assertionFailure) await expect(result).rejects.toBe(primary);
    else await expect(result).rejects.toThrow('Process timed out after 2000ms\nready\ndiagnostic');
    expect(closed).toBe(true);
    expect(child.signalCode).toBe('SIGKILL');
    expect(child.stdout.destroyed).toBe(true);
    expect(child.stderr.destroyed).toBe(true);
    const pid = child.pid;
    expect(pid).toBeDefined();
    if (pid !== undefined) expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  }
  await rm(directory, { recursive: true, force: true });
  await expect(readFile(directory)).rejects.toMatchObject({ code: 'ENOENT' });
}, 20_000);

afterEach(async () => {
  expect(pendingChildren.size, 'Cannot remove scratch while an owned inspect child has not closed').toBe(0);
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })));
});

describe('inspect Mermaid process output', () => {
  it('keeps Mermaid stdout free of bootstrap diagnostics', async () => {
    const result = await runInspectProcess(['--mermaid']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toBe(mermaidOutput);
    expect(result.stderr).not.toBe('');
  }, 25_000);

  it('writes Mermaid only to an explicit artifact while diagnostics stay on stderr', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'fluo-inspect-mermaid-'));
    temporaryDirectories.push(directory);
    const outputPath = join(directory, 'artifacts', 'graph.mmd');
    const result = await runInspectProcess(['--mermaid', '--output', outputPath]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toBe('');
    expect(await readFile(outputPath, 'utf8')).toBe(mermaidOutput);
    expect(result.stderr).not.toBe('');
  }, 25_000);

  it('resolves the ESM-only Studio package entrypoint from a real process', async () => {
    const result = await runInspectProcess(['--mermaid'], false);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/^graph TD\n/);
    expect(result.stderr).not.toBe('');
  }, 25_000);
});
