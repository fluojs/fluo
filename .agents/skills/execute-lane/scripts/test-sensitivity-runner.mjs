import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, constants, fstatSync, ftruncateSync, lstatSync, openSync, readdirSync,
  readFileSync, readlinkSync, realpathSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

import { reportPath, validateVitestProof, validateVitestTimeout } from './fix-back-vitest-reporter.mjs';

function requireProof(condition, message) {
  if (!condition) throw new TypeError(`test sensitivity: ${message}`);
}

const git = (cwd, ...args) => execFileSync('git', [
  '--no-optional-locks', '--no-replace-objects', '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.filemode=true', ...args,
], {
  cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
  env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
});

function checkIndex(checkout) {
  // Disabling fsmonitor can clear its valid bits in memory. Reject an enabled
  // monitor as well, without ever executing a checkout-supplied monitor hook.
  const monitors = git(checkout, 'config', '-z', '--get-all', 'core.fsmonitor').split('\0');
  const tracked = git(checkout, 'ls-files', '-v', '-f', '-z').split('\0');
  requireProof(monitors.every((mode) => !mode || /^(?:0|false|off|no)$/iu.test(mode))
    && tracked.every((entry) => !entry || entry.startsWith('H ')), 'hidden index flags or active fsmonitor');
}

function checkOutputTree(directory) {
  requireProof(lstatSync(directory).isDirectory(), `unsafe output directory ${directory}`);
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      checkOutputTree(path);
    } else {
      requireProof(stat.isFile() && stat.nlink === 1, `unsafe output alias ${path}`);
    }
  }
}

const preparerModules = new URL('../../../../node_modules', import.meta.url);
const runtimeCaches = ['.vite', '.vite-temp'];

// Bind link text, never recurse through dependency links. The sole external
// tree is the preparer's own installation, also used by the approved reporter.
function inputDigest(checkout, inputs, cache) {
  const hash = createHash('sha256');
  const record = (...fields) => hash.update(JSON.stringify(fields)).update('\0');
  function visit(path, label, modules = false) {
    const stat = lstatSync(path, { bigint: true });
    if (stat.isSymbolicLink()) {
      record(label, 'link', readlinkSync(path, 'buffer').toString('hex'));
    } else if (stat.isDirectory()) {
      record(label, 'directory', Number(stat.mode));
      for (const name of readdirSync(path).sort()) {
        if (modules && runtimeCaches.includes(name)) continue;
        visit(join(path, name), `${label}/${name}`);
      }
    } else {
      requireProof(stat.isFile(), `unsafe dependency input ${label}`);
      // Reuse bytes only within this matrix, including ctime so restoring
      // mtime after a same-size rewrite cannot hide a changed dependency.
      const stamp = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
      let cached = cache.get(path);
      if (cached?.stamp !== stamp) {
        const bytes = readFileSync(path, { flag: constants.O_RDONLY | constants.O_NOFOLLOW });
        cached = { stamp, digest: createHash('sha256').update(bytes).digest('hex') };
        cache.set(path, cached);
      }
      record(label, 'file', Number(stat.mode), cached.digest);
    }
  }
  for (const file of inputs.sort()) {
    const path = join(checkout, file);
    visit(path, file, basename(file) === 'node_modules');
    if (file === 'node_modules' && lstatSync(join(path, 'vitest'), { throwIfNoEntry: false })) {
      visit(realpathSync(preparerModules), 'preparer/node_modules', true);
    }
  }
  return hash.digest('hex');
}

function checkIgnored(checkout, requireFreshOutput) {
  const inputs = [];
  const ignored = git(checkout, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z')
    .split('\0').filter(Boolean);
  // Git collapses .omo/ when no file in it is tracked. Never admit that entire namespace.
  const paths = ignored.flatMap((entry) => entry === '.omo/'
    ? readdirSync(join(checkout, '.omo')).map((name) => `.omo/${name}`) : [entry]);
  for (const entry of paths) {
    const file = entry.replace(/\/$/u, '');
    if (!requireFreshOutput && file === reportPath) continue;
    const path = join(checkout, file);
    if (/^(?:(?:examples|packages)\/[\w.-]+\/)?node_modules$/u.test(file)) {
      const modules = realpathSync(path);
      requireProof((modules === path || (file === 'node_modules'
        && modules === realpathSync(preparerModules)))
        && lstatSync(modules).isDirectory(), `unsafe dependency directory ${file}`);
      for (const cache of runtimeCaches) {
        const target = join(modules, cache);
        if (lstatSync(target, { throwIfNoEntry: false })) checkOutputTree(target);
      }
      inputs.push(file);
      continue;
    }
    requireProof((file === '.omo/workspace-artifact-locks' || /^packages\/[\w.-]+\/dist$/u.test(file))
      && realpathSync(path) === path, `unexpected ignored entry ${file}`);
    checkOutputTree(path);
    if (file.endsWith('/dist')) inputs.push(file);
  }
  return inputs;
}

const identity = (stat) => `${stat.dev}:${stat.ino}:${stat.mode}`;
function localFile(path) {
  const stat = lstatSync(path);
  requireProof(realpathSync(path) === path && stat.isFile() && stat.nlink === 1, `unsafe file ${path}`);
  return identity(stat);
}

function source(checkout, file, original) {
  const path = resolve(checkout, file);
  requireProof(relative(checkout, path) === file && !file.startsWith('../')
    && git(checkout, '--literal-pathspecs', 'ls-files', '-z', '--', file) === `${file}\0`,
  'expected a tracked checkout source');
  const id = localFile(path);
  let current = original;
  const check = () => requireProof(localFile(path) === id && readFileSync(path).equals(current), `source drift: ${file}`);
  const replace = (next) => {
    if (current.equals(next)) return;
    check();
    const fd = openSync(path, constants.O_RDWR | constants.O_NOFOLLOW);
    try {
      const stat = fstatSync(fd);
      requireProof(identity(stat) === id && stat.nlink === 1 && readFileSync(fd).equals(current), `source drift: ${file}`);
      requireProof(writeSync(fd, next, 0, next.length, 0) === next.length, `short write: ${file}`);
      ftruncateSync(fd, next.length);
      current = next;
    } finally {
      closeSync(fd);
    }
  };
  return { check, replace, restore: () => replace(original), status: () => current.equals(original) ? [] : [` M ${file}`] };
}

export function runSensitivityMatrix({
  root, checkout, artifactRoot, previous, testFile, productFile, oldTest, newTest, product, cases, failure, run,
}) {
  requireProof(dirname(checkout) === join(root, '.worktrees') && /^sensitivity-[\w.-]+$/.test(basename(checkout))
    && realpathSync(checkout) === checkout
    && realpathSync(artifactRoot) === artifactRoot && artifactRoot !== checkout && !artifactRoot.startsWith(`${checkout}/`)
    && readdirSync(artifactRoot).length === 0, 'unsafe scratch or artifact directory');
  requireProof(testFile !== productFile && failure.file === testFile && !oldTest.equals(newTest)
    && cases.length > 0 && new Set(['healthy', ...cases.map(({ name }) => name)]).size === cases.length + 1
    && cases.every(({ bytes, message }) => !product.equals(bytes) && typeof message === 'string' && message.trim()),
  'invalid sensitivity matrix');
  const archiveID = identity(lstatSync(artifactRoot));
  const checkCheckout = () => {
    requireProof(realpathSync(checkout) === checkout
      && git(root, 'worktree', 'list', '--porcelain', '-z').split('\0\0')
        .includes(`worktree ${checkout}\0HEAD ${previous}\0detached`)
      && git(checkout, 'rev-parse', '--show-toplevel', 'HEAD') === `${checkout}\n${previous}\n`,
    'expected registered detached previous checkout');
  };
  checkCheckout();
  const test = source(checkout, testFile, oldTest);
  const implementation = source(checkout, productFile, product);
  const output = join(checkout, reportPath);
  const checkState = (requireFreshOutput = true) => {
    checkCheckout();
    test.check();
    implementation.check();
    checkIndex(checkout);
    const status = git(checkout, 'status', '--porcelain=v1', '-zuall', '--ignore-submodules=none')
      .split('\0').filter(Boolean).sort();
    requireProof(JSON.stringify(status) === JSON.stringify([...test.status(), ...implementation.status()].sort()),
      'unexpected checkout change');
    if (requireFreshOutput) {
      requireProof((!lstatSync(dirname(output), { throwIfNoEntry: false }) || realpathSync(dirname(output)) === dirname(output))
        && !lstatSync(output, { throwIfNoEntry: false }), 'unsafe or pre-existing reporter output');
    }
    return checkIgnored(checkout, requireFreshOutput);
  };
  const runs = [];
  const archive = (name, bytes) => {
    requireProof(realpathSync(artifactRoot) === artifactRoot && identity(lstatSync(artifactRoot)) === archiveID,
      'artifact directory changed');
    const path = `${runs.length}-${name}`;
    writeFileSync(join(artifactRoot, path), bytes, { flag: 'wx', mode: 0o600 });
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  };
  const cache = new Map();
  const inputsSha256 = inputDigest(checkout, checkState(), cache);
  const checkInputs = () => requireProof(inputDigest(checkout, checkState(), cache) === inputsSha256,
    'dependency or dist inputs changed; pre-warm builds before capture');
  for (const probe of [{ name: 'healthy', bytes: product }, ...cases]) {
    for (const variant of ['previous', 'corrected']) {
      const outcome = probe.name === 'healthy' ? 'pass' : variant === 'previous' ? 'timeout' : 'assertion';
      try {
        test.replace(variant === 'previous' ? oldTest : newTest);
        implementation.replace(probe.bytes);
        // The first previous/healthy run uses the unchanged initial snapshot.
        if (runs.length) checkInputs();
        const { result, runID, duration, report, completion } = run();
        const parsed = JSON.parse(report);
        const outputID = localFile(output);
        requireProof(Buffer.isBuffer(report) && report.equals(completion) && report.equals(readFileSync(output))
          && /^[a-f0-9]{64}$/.test(runID) && parsed.run_id === runID && !runs.some((row) => row.run_id === runID),
        'mismatched or replayed completion');
        const artifacts = {
          stdout: archive('stdout', result.stdout), stderr: archive('stderr', result.stderr),
          test_results: archive('report.json', report), completion: archive('completion', completion),
        };
        requireProof(localFile(output) === outputID && report.equals(readFileSync(output)), 'report changed');
        unlinkSync(output);
        checkInputs();
        requireProof(!result.error && result.signal === null && result.status === (outcome === 'pass' ? 0 : 1)
          && Number.isFinite(duration) && duration > 0, 'unexpected process outcome');
        if (outcome === 'timeout') {
          validateVitestTimeout(parsed, failure);
        } else {
          validateVitestProof(parsed, failure, outcome === 'pass' ? 'passed' : 'failed');
          if (outcome === 'assertion') {
            const [error] = parsed.tests.find((entry) => entry.test === failure.test).errors;
            requireProof(error.message?.startsWith(probe.message)
              && error.stack?.startsWith(`AssertionError: ${error.message}`), 'wrong probe assertion');
          }
        }
        runs.push({ variant, probe: probe.name, outcome, run_id: runID, duration_ms: duration,
          exit_code: result.status, signal: result.signal, ...artifacts });
      } finally {
        try { implementation.restore(); } finally { test.restore(); }
        checkState(false);
      }
    }
  }
  return { runs, inputs_sha256: inputsSha256 };
}
