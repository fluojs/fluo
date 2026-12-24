import { spawnSync } from 'node:child_process';
import { accessSync, closeSync, constants, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, sep } from 'node:path';

const report = { cwd: process.cwd(), PATH: process.env.PATH ?? null, tools: {} };
const stable = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;

// This probe runs before install. Only accept the workspace's bounded engine syntax.
function checkWorkspaceNode(version, range) {
  const bounds = typeof range === 'string' && /^>=(\d+\.\d+\.\d+) <([1-9]\d*)$/u.exec(range);
  if (!bounds || !stable.test(bounds[1])) {
    throw new Error('Expected workspace engines.node in the form >=x.y.z <major');
  }
  const [major, minor, patch] = version.split('.').map(Number);
  const [minMajor, minMinor, minPatch] = bounds[1].split('.').map(Number);
  if (major >= Number(bounds[2]) || major < minMajor ||
      (major === minMajor && (minor < minMinor || (minor === minMinor && patch < minPatch)))) {
    throw new Error(`Node ${version} is outside workspace engines.node ${range}`);
  }
}

function refuseManagedLauncher(reason) {
  const message = `Cannot safely observe managed pnpm --version: ${reason}. Use the trusted dev exec environment for both probe and command.`;
  // The strict worker retains execFileSync's message, not stdout. Only echo
  // our own diagnostics here, never the environment or child output.
  process.stderr.write(`${message}\n`);
  throw new Error(message);
}

function versionCommand(name, executable) {
  const env = { ...process.env, COREPACK_ENABLE_NETWORK: '0' };
  if (name !== 'pnpm' || env.npm_config_manage_package_manager_versions === 'false') {
    return { command: executable, args: ['--version'], env };
  }

  // A managed pnpm can install even from an offline cache. Only run it if its
  // interpreter can deny writes and subprocesses without replacing caller options.
  const shebang = Buffer.from('#!/usr/bin/env node\n');
  const header = Buffer.alloc(shebang.length);
  const fd = openSync(executable, 'r');
  try { readSync(fd, header); } finally { closeSync(fd); }
  if (!header.equals(shebang) || env.NODE_OPTIONS) {
    const reason = env.NODE_OPTIONS ? 'NODE_OPTIONS is set' : 'launcher is not a direct Node script';
    refuseManagedLauncher(reason);
  }
  const interpreter = statSync(report.tools.node.executable, { bigint: true });
  const runtime = statSync(process.execPath, { bigint: true });
  if (interpreter.dev !== runtime.dev || interpreter.ino !== runtime.ino) {
    refuseManagedLauncher('Node interpreter differs from the probe');
  }
  // Do not resolve PATH again or rely on a wrapper forwarding NODE_OPTIONS.
  return {
    command: process.execPath,
    args: ['--permission', '--allow-fs-read=*', executable, '--version'],
    env: { ...env, npm_config_offline: 'true' },
  };
}

function probe(name, expected, accepts = observed => observed === expected) {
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
  const { command, args, env } = versionCommand(name, tool.executable);
  const run = spawnSync(command, args, {
    cwd: report.cwd, encoding: 'utf8', timeout: 10000, maxBuffer: 65536, env,
  });
  tool.observed = run.stdout?.trim() || null;
  if (run.error) { throw run.error; }
  if (run.status !== 0) {
    throw new Error(`${name}: --version exited ${run.status ?? run.signal}: ${run.stderr.trim()}`);
  }
  if (!tool.observed || !accepts(tool.observed)) {
    throw new Error(`${name}: unexpected version output (expected ${expected}, observed ${JSON.stringify(tool.observed)})`);
  }
}

try {
  const args = process.argv.slice(2);
  const release = args.at(-1) === '--release';
  if (release) args.pop();
  const focused = args.at(-1) === '--focused';
  if (focused) args.pop();
  const useWorker = focused && args.length === 0;
  const version = useWorker ? process.versions.node : args[1];
  if ((!useWorker && (args.length !== 2 || args[0] !== '--node-version')) || !stable.test(version)) {
    throw new Error('Usage: node toolchain-preflight.mjs (--focused | --node-version <version> [--focused]) [--release]');
  }
  const manifest = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8'));
  const pin = typeof manifest.packageManager === 'string' && /^pnpm@(.+)$/u.exec(manifest.packageManager)?.[1];
  if (!pin || !stable.test(pin)) {
    throw new Error('Expected an exact pnpm version in workspace packageManager');
  }
  probe('node', version, observed => observed === `v${version}`);
  if (focused) {
    checkWorkspaceNode(version, manifest.engines?.node);
    probe('pnpm', '10.x (stable)', observed => stable.test(observed) && observed.startsWith('10.'));
  } else {
    probe('pnpm', pin);
  }
  if (release) probe('npm', 'stable version', observed => stable.test(observed));
  report.status = 'passed';
} catch (error) {
  Object.assign(report, { kind: 'input-preparation', fix_back_eligible: false, reason: error.message });
  process.exitCode = 1;
}
process.stdout.write(`${JSON.stringify(report)}\n`);
