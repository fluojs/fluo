import { spawn } from 'node:child_process';
import { constants } from 'node:os';

import type { CliRuntimeOptions } from '../cli.js';
import { findProject, resolveProjectTool } from './project-tools.js';

type TestCommandOptions = Required<Pick<CliRuntimeOptions, 'cwd' | 'env' | 'stderr' | 'stdout'>>;

/**
 * Runs the Vitest executable installed in the selected project and waits for its output and exit.
 *
 * @param argv Arguments to pass to Vitest without shell interpretation.
 * @param options Project working directory, environment, and output streams.
 * @returns The child exit code, or the conventional numeric status for a signal exit.
 */
export async function runTestCommand(argv: string[], options: TestCommandOptions): Promise<number> {
  const { env, stderr, stdout } = options;
  const project = findProject(options.cwd, 'test');
  const { entry } = resolveProjectTool(project, 'vitest');

  const child = spawn(process.execPath, [entry, 'run', ...argv], {
    cwd: project.directory,
    env,
    stdio: ['inherit', stdout === process.stdout ? 'inherit' : 'pipe', stderr === process.stderr ? 'inherit' : 'pipe'],
  });
  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');

  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    return await new Promise<number>((resolve, reject) => {
      child.stdout?.on('data', (chunk) => stdout.write(String(chunk)));
      child.stderr?.on('data', (chunk) => stderr.write(String(chunk)));
      child.once('error', reject);
      child.once('close', (code, signal) => resolve(code ?? (signal ? 128 + constants.signals[signal] : 1)));
    });
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}
