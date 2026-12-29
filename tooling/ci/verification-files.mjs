import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { checkDiagnostics } from './verification-next.mjs';

export { checkDiagnostics };

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const failure = (path) => new TypeError(`verification execution mismatch: file ownership ${path}`);
export const traceRoot = 'react-product/runner-regressions';

// Failed workers can leave readable originals without a completed result.
// Discover those only for diagnostics, never to satisfy a passing inventory.
export function receiptFiles(root, { directory, expected, partial }, onError) {
  const paths = new Set(expected);
  if (partial && existsSync(directory)) {
    try {
      if (!lstatSync(directory).isDirectory()) throw failure(directory);
      for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
        if (entry.isFile()) paths.add(join(entry.parentPath, entry.name));
      }
    } catch (error) {
      onError(error);
    }
  }
  const files = [];
  for (const path of paths) {
    try {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.nlink !== 1) throw failure(path);
      files.push({ path: relative(root, path), digest: digest(readFileSync(path)) });
    } catch (error) {
      onError(error);
    }
  }
  return files;
}

export function ownsTraces(command) {
  return (
    command.env?.FLUO_BACKGROUND_EVIDENCE === `/evidence/${traceRoot}` &&
    command.argv.includes('integration-apps/react-vite-ssr/tests/verify-background-starter.test.mjs')
  );
}

export function traceDigest(files) {
  if (!files.length || files.some(([path]) => !isTrace(path))) throw failure('regression traces');
  return digest(JSON.stringify(files));
}

export function resultInventory(root, workflow = false) {
  const files = [];
  if (!lstatSync(root).isDirectory()) throw failure(root);
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath, entry.name);
    if (!entry.isFile() || lstatSync(path).nlink !== 1) throw failure(path);
    const name = relative(root, path);
    if (workflow && name === 'producer.json') continue;
    files.push([name, digest(readFileSync(path))]);
  }
  return files.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

// verify-background-starter.test retains independent process traces. Only
// its own artifacts are incidental, never arbitrary files under that prefix.
function isTrace(path) {
  const [role, ...segments] = path.split('/');
  const file = segments.join('/');
  if (!/^(?:(?:parallel-)?process|descendants|production)-\w{6}$/u.test(role)) return false;
  if (/^(?:driver\.log|(?:socket-)?events\.json)$/u.test(file)) return true;
  if (
    /^production-/u.test(role) &&
    /^consumer\/(?:dist\/server\/main\.js|package\.json|playwright\.config\.ts|\.fluo-packed-production-[\da-f-]{36}\.config\.mjs)$/u.test(
      file,
    )
  )
    return true;
  const prefix = role.startsWith('production-')
    ? /^capture\//u
    : role.startsWith('descendants-')
      ? /^(?:inner|outer)\//u
      : /^/u;
  if (!prefix.test(file)) return false;
  const name = file.replace(prefix, '');
  return (
    name === '.evidence-owner.json' ||
    /^packed-production-config-[\da-f-]{36}\.mjs$/u.test(name) ||
    /^(?:first|second|later|(?:inner|owned)-\d+|packed-production-server)-[\da-f-]{36}\.(?:command-receipt\.json|(?:(?:stdout|stderr)\.raw\.)?log)$/u.test(
      name,
    )
  );
}

function ownsReport(task, path) {
  const id = task.taskId ?? 'host';
  if (id === 'host' && path === 'host-launch.json') return true;
  if (id === 'build' && path === 'build-outputs.json') return true;
  if (task.observations.some((item) => path === `${id}-${item.index}-events.json`)) return true;
  return task.commands.some(({ command: { argv } }, index) => {
    if (path === `${id}-${index}-command.json`) return true;
    if (argv.includes(`--outputFile=/evidence/${path}`)) return path === `${id}-vitest.json`;
    return (
      argv[0] === 'tooling/ci/react-product-acceptance.mjs' &&
      argv[1] === 'capture' &&
      path.startsWith(`react-product/${argv[2]}/`) &&
      !path.split('/').some((part) => !part || part === '.' || part === '..')
    );
  });
}

export function checkResultFiles(root, results, files = resultInventory(root)) {
  const expected = new Map();
  const claim = (path, hash) => {
    if (expected.has(path)) throw failure(path);
    expected.set(path, hash);
  };
  const trace = `${traceRoot}/`;
  const retained = [];
  let snapshot;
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
    for (const [index, { command }] of task.commands.entries()) {
      const owners = task.observations.filter((item) => item.index === index && item.traceDigest !== undefined);
      if (!ownsTraces(command) && !owners.length) continue;
      if (
        snapshot ||
        !ownsTraces(command) ||
        owners.length !== 1 ||
        owners[0].runner !== 'node' ||
        !/^[a-f0-9]{64}$/u.test(owners[0].traceDigest)
      )
        throw failure(trace);
      snapshot = owners[0].traceDigest;
    }
  }
  for (const [path, hash] of files) {
    if (snapshot && path.startsWith(trace)) {
      retained.push([path.slice(trace.length), hash]);
      continue;
    }
    if ((expected.get(path) !== null && expected.get(path) !== hash) || !expected.delete(path)) throw failure(path);
  }
  if (expected.size) throw failure(expected.keys().next().value);
  if (snapshot && traceDigest(retained) !== snapshot) throw failure(trace);
}
