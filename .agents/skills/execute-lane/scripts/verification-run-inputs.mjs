import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync, closeSync, constants, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, readSync,
  realpathSync, statSync,
} from 'node:fs';
import { arch, platform, release } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PRODUCER = [
  '../scripts/verification-run.mjs', '../scripts/verification-run-inputs.mjs', '../scripts/toolchain-preflight.mjs',
  '../../../../tooling/ci/command-evidence.mjs', '../../../../package.json',
].map((path) => fileURLToPath(new URL(path, import.meta.url)));

export const SHA256 = /^[a-f0-9]{64}$/u;
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const fingerprint = (value) => digest(JSON.stringify(value));

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function fileDigest(path) {
  const fd = openSync(path, 'r');
  try {
    const hash = createHash('sha256');
    const chunk = Buffer.allocUnsafe(256 * 1024);
    for (let length; (length = readSync(fd, chunk)) !== 0;) {
      hash.update(chunk.subarray(0, length));
    }
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

function inputSnapshot(paths) {
  const hash = createHash('sha256');
  const observed = new Set();
  function visit(path) {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      hash.update(JSON.stringify([path, 'symlink', readlinkSync(path)]));
      visit(realpathSync(path));
      return;
    }
    if (observed.has(path)) { return; }
    observed.add(path);
    if (stat.isFile()) {
      hash.update(JSON.stringify([path, 'file', stat.mode, fileDigest(path)]));
    } else if (stat.isDirectory()) {
      hash.update(JSON.stringify([path, 'directory', stat.mode]));
      for (const name of readdirSync(path).sort()) { visit(join(path, name)); }
    } else {
      throw new Error(`Cannot fingerprint non-file input: ${path}`);
    }
  }
  for (const path of paths) {
    // Preserve both the spelling (including symlinks) and the observed target.
    hash.update(JSON.stringify([path, realpathSync(path)]));
    visit(path);
  }
  return hash.digest('hex');
}

function findTool(name, path) {
  const directories = path.split(delimiter);
  if (directories.some((directory) => !isAbsolute(directory))) {
    throw new Error('PATH must contain only absolute directories');
  }
  for (const directory of directories) {
    const executable = `${directory}/${name}`;
    try {
      accessSync(executable, constants.X_OK);
      if (statSync(executable).isFile()) { return executable; }
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) { throw error; }
    }
  }
  throw new Error(`${name}: not executable on declared PATH`);
}

export function snapshot({ worktree, contract_sha256, inputs, reuse }, env) {
  if (!isAbsolute(worktree) || !SHA256.test(contract_sha256) ||
      inputs.some((path) => !isAbsolute(path)) || (reuse && inputs.length === 0)) {
    throw new Error('Use an absolute worktree, a SHA-256 contract digest, and absolute inputs; --reuse requires --input');
  }
  const cwd = realpathSync(worktree);
  for (const key of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE']) {
    if (env[key] !== undefined) { throw new Error(`Unsupported checkout override: ${key}`); }
  }
  const gitExecutable = findTool('git', env.PATH ?? '');
  const git = (...args) => execFileSync(gitExecutable, args, {
    cwd, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  const tracked = git('ls-files', '-v', '-z').split('\0').filter(Boolean);
  if (git('rev-parse', '--show-prefix').trim() !== '' ||
      git('-c', 'core.fsmonitor=false', '-c', 'core.filemode=true',
        'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none') ||
      tracked.some((row) => /^[a-zS] /u.test(row))) {
    throw new Error('Use a clean worktree root without assumed-unchanged or skip-worktree paths');
  }
  const head_sha = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  const tree_sha = git('rev-parse', '--verify', `${head_sha}^{tree}`).trim();
  const { scripts, packageManager } = readJson(join(cwd, 'package.json'));
  const script = scripts?.['test:node'];
  // Only a direct Node test invocation with literal relative paths/simple repository globs.
  if (typeof script !== 'string' ||
      !/^node --test(?: (?![^\s]*\.\.)[.\w][\w./*-]*\.test\.mjs)+$/u.test(script) ||
      scripts['pretest:node'] !== undefined || scripts['posttest:node'] !== undefined ||
      !/^pnpm@\d+\.\d+\.\d+$/u.test(packageManager)) {
    throw new Error('Unsupported package.json test:node command, lifecycle hook, or package manager pin');
  }
  const nodeVersion = readJson(join(cwd, 'tooling/ci/environment.lock.json')).node?.primary?.version;
  if (typeof nodeVersion !== 'string' || !/^\d+\.\d+\.\d+$/u.test(nodeVersion)) {
    throw new Error('Expected a primary Node version in tooling/ci/environment.lock.json');
  }
  const paths = [...new Set(inputs)].sort();
  const toolPaths = { git: gitExecutable, node: findTool('node', env.PATH), pnpm: findTool('pnpm', env.PATH) };
  const toolchain = Object.fromEntries(Object.entries(toolPaths).map(([name, executable]) => {
    const target = realpathSync(executable);
    return [name, { executable, target, sha256: fileDigest(target) }];
  }));
  return {
    version: 1, worktree: cwd, head_sha, tree_sha, contract_sha256,
    command: ['pnpm', 'test:node'], script, path: env.PATH, toolchain, nodeVersion, packageManager,
    environment_sha256: fingerprint(Object.entries(env).sort()),
    host: { platform: platform(), arch: arch(), release: release() },
    producer_sha256: fingerprint(PRODUCER.map((path) => fileDigest(path))),
    inputs: paths,
    inputs_sha256: reuse || paths.length > 0 ? inputSnapshot(paths) : null,
    ...(paths.length > 0 ? {
      tracked_sha256: inputSnapshot(tracked.map((entry) => join(cwd, entry.slice(2)))),
      git_state_sha256: fingerprint([
        git('rev-parse', '--symbolic-full-name', 'HEAD'),
        git('for-each-ref', '--format=%(refname)%00%(objectname)'),
        git('config', '--null', '--list', '--show-origin'),
      ]),
    } : {}),
  };
}
