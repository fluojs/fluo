import { spawnSync } from 'node:child_process';
import { accessSync, closeSync, constants, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, sep } from 'node:path';

const report = { cwd: process.cwd(), PATH: process.env.PATH ?? null, tools: {} };

function versionEnvironment(name, executable) {
  const env = { ...process.env, COREPACK_ENABLE_NETWORK: '0' };
  if (name !== 'pnpm' || env.npm_config_manage_package_manager_versions === 'false') { return env; }

  // A managed pnpm can install even from an offline cache. Only run it if its
  // interpreter can deny writes and subprocesses without replacing caller options.
  const shebang = Buffer.from('#!/usr/bin/env node\n');
  const header = Buffer.alloc(shebang.length);
  const fd = openSync(executable, 'r');
  try { readSync(fd, header); } finally { closeSync(fd); }
  if (!header.equals(shebang) || env.NODE_OPTIONS) {
    throw new Error('Cannot safely observe managed pnpm --version with this launcher or NODE_OPTIONS');
  }
  return { ...env, npm_config_offline: 'true', NODE_OPTIONS: '--permission --allow-fs-read=*' };
}

function probe(name, expected) {
  const tool = { expected, executable: null, observed: null };
  report.tools[name] = tool;
  if (report.PATH === null) { throw new Error('Child PATH is unset'); }
  for (const directory of report.PATH.split(delimiter)) {
    // Let the filesystem traverse symlinks before any subsequent ".." component.
    const base = isAbsolute(directory) ? directory : `${report.cwd}${sep}${directory}`;
    const candidate = `${base}${base.endsWith(sep) ? '' : sep}${name}`;
    try {
      accessSync(candidate, constants.X_OK);
      if (!statSync(candidate).isFile()) { continue; }
    } catch (error) {
      if (['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) { continue; }
      throw error;
    }
    tool.executable = candidate;
    break;
  }
  if (!tool.executable) { throw new Error(`${name}: not executable on child PATH`); }
  const run = spawnSync(tool.executable, ['--version'], {
    cwd: report.cwd, encoding: 'utf8', timeout: 10000, maxBuffer: 65536,
    env: versionEnvironment(name, tool.executable),
  });
  tool.observed = run.stdout?.trim() || null;
  if (run.error) { throw run.error; }
  if (run.status !== 0) {
    throw new Error(`${name}: --version exited ${run.status ?? run.signal}: ${run.stderr.trim()}`);
  }
  if (tool.observed !== (name === 'node' ? `v${expected}` : expected)) {
    throw new Error(`${name}: unexpected version output`);
  }
}

try {
  const [option, version] = process.argv.slice(2);
  if (process.argv.length !== 4 || option !== '--node-version' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Usage: node toolchain-preflight.mjs --node-version <version>');
  }
  const manifest = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8'));
  const pin = /^pnpm@(\d+\.\d+\.\d+)$/.exec(manifest.packageManager);
  if (!pin) { throw new Error('Expected an exact pnpm version in workspace packageManager'); }
  probe('node', version);
  probe('pnpm', pin[1]);
  report.status = 'passed';
} catch (error) {
  Object.assign(report, { kind: 'input-preparation', fix_back_eligible: false, reason: error.message });
  process.exitCode = 1;
}
process.stdout.write(`${JSON.stringify(report)}\n`);
