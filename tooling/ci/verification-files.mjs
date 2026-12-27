import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const nextReport = /^(?:report\.json|(?:bootstrap-failure|build|dev|exports|second-process|server)\.log)$/u;
const failure = path => new TypeError(`verification execution mismatch: file ownership ${path}`);

// A passed task can retain Next server diagnostics. Failure-only captures
// (traces, partial results, shutdown debugging) cannot authorize a pass.
export function checkDiagnostics(result, root) {
  const paths = new Set();
  for (const file of result.diagnostics ?? []) {
    const [role, source, name, ...extra] = file.path.split('/');
    if (!result.taskId || role !== `${result.taskId}-diagnostics` || !/^source-(?:0|[1-9]\d*)$/u.test(source)
      || !nextReport.test(name) || extra.length || paths.has(file.path)
      || !Number.isSafeInteger(file.size) || file.size < 0 || !/^[a-f0-9]{64}$/u.test(file.digest)) {
      throw failure(`diagnostic ${file.path}`);
    }
    paths.add(file.path);
    if (!root) continue;
    const path = resolve(root, file.path);
    if (realpathSync(path) !== join(realpathSync(root), file.path)) throw failure(file.path);
    const bytes = readFileSync(path);
    if (bytes.length !== file.size || digest(bytes) !== file.digest) throw failure(file.path);
    if (name === 'report.json') {
      const report = JSON.parse(bytes);
      if (report.attempt || report.taskId || report.planDigest || report.status) throw failure(file.path);
    }
  }
}

export function resultInventory(root, workflow = false) {
  const files = [];
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath, entry.name);
    if (!entry.isFile()) throw failure(path);
    const name = relative(root, path);
    if (workflow && name === 'producer.json') continue;
    files.push([name, digest(readFileSync(path))]);
  }
  return files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}

// verify-background-starter.test retains independent process traces. Only
// its own artifacts are incidental, never arbitrary files under that prefix.
function isTrace(path) {
  const [role, ...segments] = path.split('/');
  const file = segments.join('/');
  if (!/^(?:(?:parallel-)?process|descendants|production)-\w{6}$/u.test(role)) return false;
  if (/^(?:driver\.log|(?:socket-)?events\.json)$/u.test(file)) return true;
  if (/^production-/u.test(role) && /^consumer\/(?:dist\/server\/main\.js|package\.json|playwright\.config\.ts|\.fluo-packed-production-[\da-f-]{36}\.config\.mjs)$/u.test(file)) return true;
  const prefix = role.startsWith('production-') ? /^capture\//u : role.startsWith('descendants-') ? /^(?:inner|outer)\//u : /^/u;
  if (!prefix.test(file)) return false;
  const name = file.replace(prefix, '');
  return name === '.evidence-owner.json' || /^packed-production-config-[\da-f-]{36}\.mjs$/u.test(name)
    || /^(?:first|second|later|(?:inner|owned)-\d+|packed-production-server)-[\da-f-]{36}\.(?:command-receipt\.json|(?:(?:stdout|stderr)\.raw\.)?log)$/u.test(name);
}

function ownsReport(task, path) {
  const id = task.taskId ?? 'host';
  if (task.observations.some(item => path === `${id}-${item.index}-events.json`)) return true;
  return task.commands.some(({ command: { argv } }) => {
    if (argv.includes(`--outputFile=/evidence/${path}`)) return path === `${id}-vitest.json`;
    return argv[0] === 'tooling/ci/react-product-acceptance.mjs' && argv[1] === 'capture'
      && path.startsWith(`react-product/${argv[2]}/`) && !path.split('/').some(part => !part || part === '.' || part === '..');
  });
}

export function checkResultFiles(root, results, files = resultInventory(root)) {
  const expected = new Map();
  const claim = (path, hash) => {
    if (expected.has(path)) throw failure(path);
    expected.set(path, hash);
  };
  const trace = 'react-product/runner-regressions/';
  let ownsTraces = false;
  for (const task of results) {
    checkDiagnostics(task, root);
    claim(`${task.taskId ?? 'host-checks'}.json`, null);
    for (const [index, file] of task.logs.entries()) {
      if (file.path !== `${task.taskId ?? 'host-check'}-${index}.log`) throw failure(file.path);
      claim(file.path, file.digest);
    }
    for (const file of task.reports) {
      if (!ownsReport(task, file.path)) throw failure(file.path);
      claim(file.path, file.digest);
    }
    for (const file of task.diagnostics ?? []) claim(file.path, file.digest);
    if (task.commands.some(({ command }) => command.env?.FLUO_BACKGROUND_EVIDENCE === `/evidence/${trace.slice(0, -1)}`
      && command.argv.includes('examples/react-vite-ssr/tests/verify-background-starter.test.mjs'))) {
      if (ownsTraces) throw failure(trace);
      ownsTraces = true;
    }
  }
  for (const [path, hash] of files) {
    if (ownsTraces && path.startsWith(trace) && isTrace(path.slice(trace.length))) continue;
    if (expected.get(path) !== null && expected.get(path) !== hash || !expected.delete(path)) throw failure(path);
  }
  if (expected.size) throw failure(expected.keys().next().value);
}
