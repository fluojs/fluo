import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { constants } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import type { CliRuntimeOptions } from '../cli.js';

type TestCommandOptions = Required<Pick<CliRuntimeOptions, 'cwd' | 'env' | 'stderr' | 'stdout'>>;

type PnpLocator = { name: string; reference: string };
type PnpApi = {
  findPackageLocator(issuer: string): PnpLocator | null;
  getPackageInformation(locator: PnpLocator): {
    packageDependencies: ReadonlyMap<string, string | [string, string] | null>;
    packageLocation: string;
  } | null;
  resolveRequest(request: string, issuer: string): string | null;
};

function resolveVitestEntry(cwd: string): string | undefined {
  if (process.versions.pnp) {
    const issuer = join(cwd, 'package.json');
    const pnp: PnpApi = createRequire(issuer)('pnpapi');
    const locator = pnp.findPackageLocator(issuer);
    const project = locator && pnp.getPackageInformation(locator);
    // PnP can allow fallback dependencies; only accept this project's own dependency.
    if (project && resolve(project.packageLocation) === cwd && project.packageDependencies.get('vitest') != null) {
      const manifest = pnp.resolveRequest('vitest/package.json', issuer);
      return manifest ? join(dirname(manifest), 'vitest.mjs') : undefined;
    }
    return undefined;
  }

  return join(cwd, 'node_modules', 'vitest', 'vitest.mjs');
}

/**
 * Runs the Vitest executable installed in the selected project and waits for its output and exit.
 *
 * @param argv Arguments to pass to Vitest without shell interpretation.
 * @param options Project working directory, environment, and output streams.
 * @returns The child exit code, or the conventional numeric status for a signal exit.
 */
export async function runTestCommand(argv: string[], options: TestCommandOptions): Promise<number> {
  const { cwd, env, stderr, stdout } = options;
  // Run Vitest's Node entry point, not a PATH lookup or a platform-dependent .bin shim.
  const entry = resolveVitestEntry(cwd);
  if (!entry || !statSync(entry, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(
      `Vitest is not installed in ${cwd}. Install the project's dev dependencies and run fluo test from its root.`,
    );
  }

  const child = spawn(process.execPath, [entry, 'run', ...argv], {
    cwd,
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
